/**
 * Avoid AI Writing — detection engine (canonical source of truth)
 * Implements regex, structural, and stylometric pattern detection. This repo's SKILL.md
 * catalogs the human-editable pattern rules; this engine is the executable
 * expression of the regex-detectable subset and extends it with stylometric and
 * AI-tool-fingerprint detectors that don't make sense as skill prose
 * (cross-paragraph burstiness, smart-punct signatures, function-word
 * trigram entropy, low type-token ratio, AI-tool URL parameters,
 * chatbot citation markup leaks, unfilled placeholders).
 *
 * Scoring model:
 *   Each category has a weight in the ISSUE_WEIGHTS table. Detection runs
 *   produce raw (possibly duplicate) issues which are then deduplicated by
 *   (type, text) pair. rawScore is the sum of category weights across the
 *   deduped list — so the number reflects the same distinct signals the
 *   user sees in the issue list.
 *
 *   Weights are deliberately non-flat across severity tags. Cutoff
 *   disclaimers (10) and chatbot artifacts (8) weigh more than vague
 *   attributions (5), even though all three are tagged `critical`, because
 *   the skill treats them as stronger or weaker AI-origin signals.
 *
 *   rawScore is then normalized to 0-100 via `log2(wordCount/50)` so longer
 *   texts don't accumulate unboundedly on the same density of patterns.
 */

const AIDetector = (() => {
  // ═══ Tier 1 pre-pass: normalize bypass tricks ══════════════════════
  //
  // Humanizer tools and prompt-injection bypass techniques insert
  // invisible / lookalike chars to defeat exact-string detectors. Strip
  // them BEFORE pattern matching so "delve" with a Cyrillic 'е' still
  // hits the Tier 1 list. Unicode ranges sourced from
  // It-s-AI/llm-detection/detection/attacks/.
  //
  // Tracks what was stripped so the trinary classifier can use
  // "normalization triggered" as a corroborating AI signal — humans don't
  // paste ZWSPs into their own writing.
  const CYRILLIC_LOOKALIKES = {
    'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x',
    'у': 'y', 'к': 'k', 'м': 'm', 'н': 'h', 'в': 'b', 'т': 't',
    'А': 'A', 'Е': 'E', 'О': 'O', 'Р': 'P', 'С': 'C', 'Х': 'X',
    'У': 'Y', 'К': 'K', 'М': 'M', 'Н': 'H', 'В': 'B', 'Т': 'T',
  };
  const GREEK_LOOKALIKES = { 'ο': 'o', 'Ο': 'O', 'α': 'a', 'Α': 'A', 'ρ': 'p', 'Ρ': 'P' };

  // ─── Source-coordinate mapping (issue #189) ─────────────────────────
  //
  // Each entry maps one code unit in the working string to the matching
  // code unit in the caller's source. Deletion passes copy the entries for
  // retained characters once, so interleaved or overlapping removals cannot
  // double-count offsets. Masking and homoglyph replacement keep their input
  // length and therefore keep the current map unchanged.
  function identitySourceMap(length) {
    return Array.from({ length }, (_, index) => index);
  }

  function appendMapRange(target, source, start, end) {
    for (let index = start; index < end; index += 1) target.push(source[index]);
  }

  function remapFindingsToSource(issues, regions, sourceMap) {
    for (const issue of issues) {
      if (Number.isInteger(issue.index)) issue.index = sourceMap[issue.index];
    }
    for (const region of regions) {
      region.start = sourceMap[region.start];
      region.end = sourceMap[region.end - 1] + 1;
    }
  }

  const ZERO_WIDTH_RE = /[​-‍﻿⁠]/u;
  const ZERO_WIDTH_GLOBAL_RE = /[​-‍﻿⁠]/gu;
  const HOMOGLYPH_RE = /[Ѐ-ӿͰ-Ͽ]/u;
  const HOMOGLYPH_GLOBAL_RE = /[Ѐ-ӿͰ-Ͽ]/gu;
  const LATIN_LETTER_RE = /\p{Script=Latin}/u;
  // Dates, versions and ASCII filenames keep internal dots; prose may hard-wrap.
  // Other sentence punctuation and Markdown/HTML block starts separate units, even
  // without a space, so unrelated Russian text cannot hide an English word.
  const SENTENCE_UNIT_GLOBAL_RE = /(?:[^.!?\r\n]|(?<=[A-Za-z0-9_])\.(?=[A-Za-z0-9_])|\r?\n(?![ \t]*(?:\r?\n|(?:[-*+]|#{1,6}|\d+[.)])\s|[><|]|`{3}|~{3}|(?:(?:-+|=+)[\t ]*|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})(?:\r?\n|$)|:?-+:?[\t ]*(?:\|[\t ]*:?-+:?[\t ]*)+(?:\|[\t ]*)?(?:\r?\n|$))))+/g;
  // Words are letter runs; a hyphen splits them, so "API-сервис" stays two
  // words and its Russian half is not swapped.
  const LETTER_RUN_GLOBAL_RE = /[\p{L}\p{M}]+/gu;
  const ROLEPLAY_VERBS_RE = /^(?:nods|sighs|laughs|smiles|frowns|shrugs|grins|winks|chuckles|gasps|pauses|thinks|wonders|whispers|shouts|gestures|raises|leans|turns|looks|glances|smirks|blinks|nodding|sighing|laughing|smiling|thinking|gesturing)\b/i;
  const ROLEPLAY_MARKER_RE = /(?<!\*)\*([^*\n]{1,80}?)\*(?!\*)/gu;

  // A word joiner (U+2060) only counts as a bypass character when it splits a
  // word: letters on both sides, the shape a humanizer uses to break "delve"
  // apart. Show-notes and CMS editors insert word joiners next to URLs and
  // punctuation to control line breaking (#351); those are still stripped so
  // matching sees clean text, but they are typesetting, not AI evidence.
  // Neighbours are read past a short adjacent zero-width run, so a doubled
  // joiner inside a word still counts. The bound keeps a long run linear.
  const LETTER_END_RE = /\p{L}$/u;
  const LETTER_START_RE = /^\p{L}/u;
  const MAX_ZERO_WIDTH_SKIP = 8;
  function countsAsBypass(chars, i) {
    if (chars[i] !== '\u2060') return true;
    let before = i - 1;
    while (before >= 0 && i - before <= MAX_ZERO_WIDTH_SKIP && ZERO_WIDTH_RE.test(chars[before])) before -= 1;
    let after = i + 1;
    while (after < chars.length && after - i <= MAX_ZERO_WIDTH_SKIP && ZERO_WIDTH_RE.test(chars[after])) after += 1;
    // A two-unit slice lets the Unicode regex see a supplementary-plane letter.
    return LETTER_END_RE.test(chars.slice(Math.max(0, before - 1), before + 1))
      && LETTER_START_RE.test(chars.slice(after, after + 2));
  }
  // The normalization flag counts only zero-width characters inside a word,
  // the place humanizers put them to break up "delve". A ZWJ in an emoji
  // sequence and a stray BOM from copy-paste have no letters on both sides,
  // and a ZWNJ or ZWJ between non-Latin letters is ordinary Persian or Indic
  // spelling, so none of those count (per-rule FP audit, #528). The
  // normalization stats still count every stripped character.
  // Scans whole zero-width runs, so a long run inside a word counts every
  // character. The neighbours are the base letters on either side of the
  // run, skipping combining marks (a decomposed "e\u0301" is a letter).
  // A ZWNJ or ZWJ counts only when a neighbour is Latin or a Latin
  // lookalike, so Persian and Indic spelling stays clear.
  const MARK_RE = /\p{M}/u;
  const LOOKALIKE_CHARS = new Set([...Object.keys(CYRILLIC_LOOKALIKES), ...Object.keys(GREEK_LOOKALIKES)]);
  const latinish = (c) => c !== undefined && (LATIN_LETTER_RE.test(c) || LOOKALIKE_CHARS.has(c));
  function baseLetterBefore(text, i) {
    let j = i;
    while (j >= 0 && MARK_RE.test(text[j])) j -= 1;
    if (j < 0) return undefined;
    const unit = /[\uDC00-\uDFFF]/.test(text[j]) && j > 0 ? text.slice(j - 1, j + 1) : text[j];
    return /^\p{L}$/u.test(unit) ? unit : undefined;
  }
  function baseLetterAfter(text, i) {
    if (i >= text.length) return undefined;
    const unit = /[\uD800-\uDBFF]/.test(text[i]) ? text.slice(i, i + 2) : text[i];
    return /^\p{L}$/u.test(unit) ? unit : undefined;
  }
  function zeroWidthInWordCount(text) {
    let count = 0;
    let i = 0;
    while (i < text.length) {
      if (!ZERO_WIDTH_RE.test(text[i])) { i += 1; continue; }
      let end = i;
      while (end < text.length && ZERO_WIDTH_RE.test(text[end])) end += 1;
      const left = baseLetterBefore(text, i - 1);
      const right = baseLetterAfter(text, end);
      if (left && right) {
        const latinSide = latinish(left) || latinish(right);
        for (let k = i; k < end; k += 1) {
          const joiner = text[k] === '\u200C' || text[k] === '\u200D';
          if (!joiner || latinSide) count += 1;
        }
      }
      i = end;
    }
    return count;
  }

  function normalizeText(text, sourceMap) {
    const flags = { zeroWidth: 0, homoglyph: 0, roleplay: 0 };
    let out = text;
    let map = Array.isArray(sourceMap) ? sourceMap : null;

    // 1. Strip zero-width chars (ZWSP U+200B, ZWNJ U+200C, ZWJ U+200D,
    //    BOM U+FEFF, word joiner U+2060). Word joiners outside a word are
    //    stripped without being counted; see countsAsBypass.
    if (map) {
      const chars = [];
      const nextMap = [];
      for (let i = 0; i < out.length; i += 1) {
        if (ZERO_WIDTH_RE.test(out[i])) {
          if (countsAsBypass(out, i)) flags.zeroWidth += 1;
          continue;
        }
        chars.push(out[i]);
        nextMap.push(map[i]);
      }
      out = chars.join('');
      map = nextMap;
    } else {
      out = out.replace(ZERO_WIDTH_GLOBAL_RE, (_, offset, whole) => {
        if (countsAsBypass(whole, offset)) flags.zeroWidth += 1;
        return '';
      });
    }

    // 2. Swap Cyrillic / Greek Latin-lookalike chars back to Latin so
    //    pattern matching catches obfuscated tokens. Swapping every а, е, о
    //    reported thousands of "homoglyph swaps" on plain Russian text, and
    //    swapping inside ordinary Russian words flagged bilingual technical
    //    text, so only two word shapes are swapped:
    //    - mixed-script words ("pаypal", "dеlve"), anywhere;
    //    - words of two or more letters spelled entirely in lookalike
    //      letters ("аст" for "act"), when the sentence around them has no
    //      Russian or Greek in it: every Cyrillic and Greek letter in the
    //      sentence is a lookalike. Deciding per sentence, not per document,
    //      keeps Russian padding from hiding such a word in an English
    //      sentence.
    //    Sentence punctuation, blank lines and Markdown block starts separate units.
    //    Internal ASCII-token dots ("07.10", "v1.2", "report.pdf") and a prose
    //    hard wrap do not end it: cutting there left pieces such as "поста в
    //    r/StableDiffusion от 07" that looked like Latin text.
    //    Ordinary Russian words contain non-lookalike letters (з, п, и, л),
    //    so short Russian words in Russian technical prose ("на Enum",
    //    "от 07.10") stay put, and one-letter prepositions (с, о, у) are too
    //    short.
    //    Known limits, because no letter-level rule separates these from
    //    real Russian: a fully substituted word inside or next to Russian
    //    words ("МЕТА поможет", "пароль: аст"), including across prose hard wraps,
    //    is left alone; a one-letter
    //    lookalike split off by a hyphen ("а-ct") is left alone; and a short
    //    Russian sentence spelled only in lookalike letters ("Он сам.") is
    //    swapped.
    const lookalikeFor = (m) => CYRILLIC_LOOKALIKES[m] ?? GREEK_LOOKALIKES[m];
    const swapLookalike = (m) => {
      const swap = lookalikeFor(m);
      if (swap) { flags.homoglyph++; return swap; }
      return m;
    };
    const letterCount = (word) => (word.match(/\p{L}/gu) || []).length;
    const allLookalike = (word) => letterCount(word) >= 2
      && [...word].every((ch) => lookalikeFor(ch) || !/\p{L}/u.test(ch));
    out = out.replace(SENTENCE_UNIT_GLOBAL_RE, (unit) => {
      const scriptLetters = unit.match(HOMOGLYPH_GLOBAL_RE) || [];
      const onlyLookalikes = scriptLetters.length > 0 && scriptLetters.every((ch) => lookalikeFor(ch));
      const words = [...unit.matchAll(LETTER_RUN_GLOBAL_RE)];
      let result = '';
      let last = 0;
      words.forEach((match) => {
        const word = match[0];
        let next = word;
        if (HOMOGLYPH_RE.test(word)) {
          if (LATIN_LETTER_RE.test(word) || (allLookalike(word) && onlyLookalikes)) {
            next = word.replace(HOMOGLYPH_GLOBAL_RE, swapLookalike);
          }
        }
        result += unit.slice(last, match.index) + next;
        last = match.index + word.length;
      });
      return result + unit.slice(last);
    });

    // 3. Strip *roleplay-action* markers — paired *...* containing an
    //    action verb (nods, sighs, laughs, smiles, etc.) anchored to
    //    the start of the inner phrase. This is the actual chat-model
    //    artifact shape. Markdown `**bold**` is rejected by the
    //    lookbehind/lookahead; legitimate multi-word `*italic*` is
    //    preserved because the verb whitelist is narrow.
    if (map) {
      const chars = [];
      const nextMap = [];
      const matcher = new RegExp(ROLEPLAY_MARKER_RE.source, ROLEPLAY_MARKER_RE.flags);
      let cursor = 0;
      let match;
      while ((match = matcher.exec(out)) !== null) {
        if (!ROLEPLAY_VERBS_RE.test(match[1])) continue;
        chars.push(out.slice(cursor, match.index));
        appendMapRange(nextMap, map, cursor, match.index);
        flags.roleplay += 1;
        cursor = match.index + match[0].length;
      }
      chars.push(out.slice(cursor));
      appendMapRange(nextMap, map, cursor, map.length);
      out = chars.join('');
      map = nextMap;
    } else {
      out = out.replace(ROLEPLAY_MARKER_RE, (m, inner) => {
        if (ROLEPLAY_VERBS_RE.test(inner)) {
          flags.roleplay += 1;
          return '';
        }
        return m;
      });
    }

    return map ? { text: out, flags, sourceMap: map } : { text: out, flags };
  }

  // Terms with legitimate technical meaning that are suppressed when contextMode === 'technical'.
  // See references/patterns.md and issue #237.
  const TECHNICAL_EXEMPT = new Set([
    'robust',
    'comprehensive',
    'seamless',
    'seamlessly',
    'ecosystem',
    'leverage',
    'leverages',
    'leveraging',
    'leveraged',
    'facilitate',
    'facilitates',
    'underpin',
    'underpinning',
    'underpinnings',
    'streamline',
  ]);

  // ─── Tier 1: Always flag ───────────────────────────────────────────
  const TIER1 = {
    'delve': 'explore, dig into, look at',
    'tapestry': 'complex structure, rich history',
    'paradigm': 'model, approach, framework',
    'beacon': 'rewrite entirely',
    'robust': 'strong, reliable, solid',
    'cutting-edge': 'latest, newest, advanced',
    'pivotal': 'important, key, critical',
    'meticulous': 'careful, detailed, precise',
    'meticulously': 'carefully, precisely',
    'seamless': 'smooth, easy, without friction',
    'seamlessly': 'smoothly, easily',
    'game-changer': 'changes how [X] works',
    'game-changing': 'changes how [X] works',
    'nestled': 'is located, sits',
    'vibrant': 'lively, active',
    'thriving': 'growing, active',
    'bustling': 'busy, active',
    'intricate': 'complex, detailed',
    'intricacies': 'complexities, details',
    'ever-evolving': 'changing, growing',
    'enduring': 'lasting, long-running',
    'daunting': 'hard, difficult',
    'holistic': 'complete, full, whole',
    'holistically': 'completely, fully',
    'actionable': 'concrete, specific, useful',
    'impactful': 'effective, significant',
    'learnings': 'lessons, findings, takeaways',
    'synergy': 'combined effect, benefit of working together',
    'synergies': 'combined effect, benefit of working together',
    'interplay': 'relationship, connection',
    'symphony': 'coordination, balance',
    'embrace': 'adopt, accept, use',
  };

  // Multi-word tier 1 phrases
  // "features" is copula avoidance only as a verb: "the app features a
  // dashboard". The plural noun ("three new features", a "Features" heading,
  // "the features we shipped") is ordinary product and technical writing, and
  // it is most of what the word does in corpus/ (#351). A verb needs a subject
  // before it and an object after it, so the word counts as a noun when it
  // opens a sentence, line or list item; follows a determiner, number,
  // possessive, quantifier, "of", "or" or a compound modifier; or comes
  // before punctuation, a line break, a preposition, a conjunction, a pronoun
  // or a verb.
  // Singular "this", "that" and "each" cannot determine the plural noun:
  // here they are subjects ("each features a...") or a relative pronoun.
  const FEATURES_NOUN_BEFORE_RE = /(?:^|[.!?:;(]\s*|(?:^|\n)[ \t]*(?:[-*+>#]+[ \t]*)?|\b(?:the|a|an|these|those|its|their|our|your|my|his|her|of|or|new|key|main|core|top|other|more|most|many|several|some|all|any|few|no|both|only|about|over|just|free|similar|common|specific|distinct|additional|extra|premium|advanced|basic|best|unique|missing|upcoming|existing|latest|major|minor|useful|important|various|different|certain|such|\d+|two|three|four|five|six|seven|eight|nine|ten|whose)\s+|\w['’]s\s+|\w[-/]\w+\s+)$/i;
  // "on-device" is an object modifier, not the preposition "on".
  const FEATURES_NOUN_AFTER_RE = /^(?:[ \t]*(?:[.,;:!?()[\]"'’”\n]|$)|\s+(?:of|for|in|on|at|into|and|or|but|nor|are|were|is|was|be|been|being|that|which|who|whose|like|such|to|from|with|without|than|help|helps|helped|let|allow|make|keep|give|provide|enable|offer|save|protect|ensure|improve|reduce|support|remain|vary|need|unlock|bring|include|includes|included|work|works|worked|will|can|could|should|would|may|might|must|do|did|does|have|has|had|we|you|they|i|it)(?![\w-]))/i;
  // Bare product objects: "we ship features", "teams build features".
  // A subject is required so noun subjects such as "the ship"/"the build"
  // still flag. One optional modifier preserves "we ship GPT-5 features".
  const FEATURES_NOUN_OBJECT_RE = /\b(?:i|we|you|they|teams?|developers?|engineers?|users?|companies|vendors|the\s+(?:release|update))\s+(?:(?:can|could|will|would|should|must)\s+)?(?:ship|ships|shipped|shipping|build|builds|built|building|add|adds|added|adding)\s+(?:[\w./-]+\s+)?$/i;
  // Leads that make "which/what features" an indirect question (#384): a question
  // verb that opens its clause ("Decide which...", "we should check which..."),
  // or which/what at the start of a sentence or list item. A lead word inside a
  // noun phrase ("a security check which features...") does not count.
  const FEATURES_QUESTION_LEAD_RE = /(?:^|[.!?:;]\s*|(?:^|\n)[ \t]*(?:[-*+>#]+[ \t]*)?|(?:^|[.!?:;,]\s*|(?:^|\n)[ \t]*(?:[-*+>#]+[ \t]*)?|\b(?:i|we|you|they|he|she|let['’]?s|to|can|could|should|must|will|would|please|just|then|first|now|and|or|but|so)\s+)(?:decide|decides|deciding|choose|choosing|pick|check|checking|see|know|knowing|learn|find\s+out|figure\s+out|work\s+out|identify|determine|ask|asking|asked|tell\s+(?:me|us|them|you)|show\s+(?:me|us|them|you)|understand|explain|wonder|discover|confirm|consider|evaluate|prioritize|about)\s+)(?:which|what)\s+$/i;

  // A lead word after a determiner is a noun ("a track which features...",
  // "the review which features..."), not a question verb.
  const FEATURES_LEAD_AS_NOUN_RE = /\b(?:a|an|the|this|that|these|those|my|our|your|their|its|his|her|each|every)\s+[\w-]+\s+(?:which|what)\s+$/i;

  // Subjects that definitively make "features" a verb, avoiding ambiguity with
  // plural-noun subjects like "The experimental features" or "Security features".
  const FEATURES_VERB_SUBJECTS = /\b(?:library|tool|app|application|platform|system|language|service|product|update|release|version|site|website|game|device|model|framework|package|plugin|extension|which|what|that|who|it|he|she)\s+$/i;

  function featuresIsNoun(text, index) {
    const end = index + 'features'.length;
    const before = text.slice(Math.max(0, index - 40), index);
    const after = text.slice(end, end + 40);
    if (FEATURES_NOUN_OBJECT_RE.test(before)) return true;
    // A recognizable model/version followed by an object article is a
    // subject: "GPT-5 features a...", "Windows 11 features a...".
    // Determiner-led counts ("These 3 features a customer requested") and
    // the explicit object contexts above remain nouns. This is a bounded
    // context heuristic, not a grammatical parse of every use of the word.
    const product = /\b([A-Z][\w]*)(?:[-/]\d[\w.-]*|[ \t]+\d+(?:\.\d+)*)[ \t]+$/.exec(before);
    if (product && !FEATURES_NOUN_BEFORE_RE.test(`${product[1]} `)
      && /^\s+(?:a|an|the)(?![\w-])/i.test(after)) return false;
    // A short comma-delimited aside can precede the verb's article-led
    // object. Strong noun contexts still take priority over punctuation.
    if (!FEATURES_NOUN_BEFORE_RE.test(before)
      && /^[ \t]*,[^,\n]{1,80},\s*(?:a|an|the)(?![\w-])/i.test(text.slice(end, end + 110))) return false;

    // "which/what features" is a noun in an indirect question: right after a
    // question verb ("Decide which features matter") or at the start of a
    // sentence ("Which features matter most..."). Every other context falls
    // through to the checks below unchanged, so relative clauses ("a library
    // which features dashboards") keep their verb finding (#384).
    if (FEATURES_QUESTION_LEAD_RE.test(before) && !FEATURES_LEAD_AS_NOUN_RE.test(before)) {
      // If there is no trailing verb (e.g. end of clause), it's the verb case ("Check what features a dashboard and export tools.").
      // Look past a compound subject and optional appositive for a trailing verb before returning the verb classification.
      const match = /^\s+(?:a|an|the)\s+[\w-]+\s*(?:(?:and\b|or\b)\s+(?:a\s+|an\s+|the\s+)?(?:[\w-]+\s+){0,2}[\w-]+\s*)?(?:([,.!?;])|$)/i.exec(after);
      if (match) {
        const predicateRe = /\b(?:can|could|should|will|would|may|might|must|is|are|was|were|has|have|had|do|does|did|include|includes|disable|disables|reject|accept|allow|deny|provide|require|use|make|work|help|give|take|need|become|seem|look|show|offer|support|supports|fail|pass|lack|prefer|choose|prevent|stop)\b/i;

        // If the matched subject ends with a predicate right before the punctuation, 
        // the predicate was consumed as part of the compound subject.
        const subjectText = match[0].slice(0, match[1] ? -match[1].length : undefined).trim();
        const lastWord = subjectText.split(/\s+/).pop();
        if (predicateRe.test(lastWord)) {
          return true;
        }

        if (match[1] === ',') {
          // If the comma leads into a phrase, limit noun classification to a predicate 
          // belonging to the article-led subject (after the next comma), excluding predicates inside subordinate clauses.
          const remainder = text.slice(end + match[0].length, end + 120);
          // An adverb can sit between the closing comma and the predicate.
          const remainderPredicateRe = new RegExp(`^[^,]+,\\s*(?:(?:[\\w-]+ly|also|not|never)\\s+){0,2}${predicateRe.source}`, 'i');
          if (remainderPredicateRe.test(remainder)) {
            return true;
          }
        }
        return false;
      }
      return true;
    }

    // "The library features support for..." is a verb.
    // "Security features support for..." is a plural noun subject + verb.
    if (FEATURES_VERB_SUBJECTS.test(before) && /^\s+support\s+for\b/i.test(after)) {
      // A nearby quantifier in an earlier clause cannot make a singular pronoun plural.
      if (/\b(?:it|he|she)\s+$/i.test(before)) return false;
      const hasPluralDeterminer = /\b(?:these|those|all|some|many|few|various|multiple|several|both)\s+(?:[\w-]+\s+){1,2}$/i.test(before);
      // Count words modify "features" only when they follow its determiner.
      // A digit inside a product name ("This Windows 11 app") or a date before
      // the subject ("In 2024 the library") is not a plural count.
      const hasPluralCount = /\b(?:the|a|an|this|that|my|our|your|their|its|his|her|each|every)\s+(?:(?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|dozen)\s+(?:[\w-]+\s+){1,2}|(?!(?:19|20)\d{2}\s)\d{3,}\s+(?!(?:[\w-]+\s+)?(?:app|release|model|version|update)\s+$)(?:[\w-]+\s+){1,2})$/i.test(before);
      const extendedAfter = text.slice(end, end + 100);
      // A predicate inside a relative clause modifying the object (e.g. "teams that connect and remain online")
      // is not coordinated with the main subject. Limit predicate search to the direct prepositional object.
      const hasPartitivePlural = /\b(?:all|some|many|most|few|several|both|\d+|two|three|four|five|six|seven|eight|nine|ten)\s+of\s+(?:the|my|our|your|their|its|his|her)\s+(?:[\w-]+\s+){1,3}$/i.test(before);
      const hasPluralPredicate = /^\s+support\s+for(?:(?!\b(?:that|which|who|whom|whose|where|when)\b)[^.?!;]){0,80}?\b(?:and|but|or|nor)\s+(?:are|were|have|do|reject|accept|allow|deny|provide|require|use|make|work|help|give|take|need|become|seem|look|show|include|offer|support|remain|fail|pass|lack|prefer|choose|prevent|stop)\b/i.test(extendedAfter);
      const hasForObject = /^\s+support\s+for(?:-|\s+)(?:profit|loops?)\b/i.test(after);
      // Numeric modifiers and plural cues exclude a singular-subject reading:
      // "The two platform features..." has plural noun "features".
      // Do not borrow a determiner across a preposition or conjunction:
      // "a suite of system features" still has plural noun "features".
      // "that" can introduce a clause and "which" can determine plural nouns.
      // A relative pronoun needs its own determiner-led subject evidence.
      const hasUnambiguousSingular = /\b(?:a|an|this|that|every|each|one)\s+(?:(?!(?:of|for|in|with|and|or|which|what|that|who|two|three|four|five|six|seven|eight|nine|ten|multiple|several|many|few|both|various)\b)[\w-]+\s+){1,3}$/i.test(before)
        || /\b(?:it|he|she)\s+$/i.test(before)
        || /\b(?:a|an|this|that|each|every|one)\s+[\w-]+\s+(?:which|that|who)\s+$/i.test(before);

      const hasSingularEvidence = hasUnambiguousSingular
        || /\b(?:the|my|our|your|their|its|his|her)\s+(?:(?!(?:of|for|in|with|and|or|which|what|that|who|two|three|four|five|six|seven|eight|nine|ten|multiple|several|many|few|both|various)\b)[\w-]+\s+){1,3}$/i.test(before)
        || /\b(?:the|my|our|your|their|its|his|her)\s+[\w-]+\s+(?:which|that|who)\s+$/i.test(before);

      // Unambiguous singular subjects ("It", "This app") cannot be plural-noun phrases,
      // so hasForObject ("support for loops") only suppresses ambiguous determiners ("The library").
      if (!hasPluralDeterminer && !hasPluralCount && !hasPartitivePlural && !hasPluralPredicate && (hasUnambiguousSingular || (!hasForObject && hasSingularEvidence))) {
        return false;
      }
    }

    return FEATURES_NOUN_BEFORE_RE.test(before) || FEATURES_NOUN_AFTER_RE.test(after);
  }

  // Two Tier 1 words are also terms of art in financial reports (#662). The
  // checks are lookarounds, not a `skip` function, so the Vale style built
  // from these tables gets them too. `sense` marks a pattern that passes over
  // some uses of its word; only the uses it matched are highlighted.
  //
  // "Comprehensive income" and "comprehensive loss" are defined accounting
  // terms, also written "comprehensive (loss) income". In "a comprehensive
  // income tax guide" the word is an ordinary adjective and flags. The outer
  // lookarounds keep the whole-token match the single-word table uses.
  const COMPREHENSIVE_RE = /(?<![\w'-])comprehensive(?![\w'-]|(?:\s{1,4}|[ \t]{0,4}\r?\n[ \t]{1,40})\(?(?:income(?!\s{1,4}tax)|loss(?:es)?(?!\s{1,4}(?:prevention|control|mitigation|reduction|recovery|assessment)))\b)/gi;
  // The catalog flags "leverage" as a verb. It is a noun after one of these
  // words ("the leverage", "covenant leverage", "reduce leverage"), before
  // "ratio", "covenant" or "point", and in a compound ("high-leverage"). The
  // verb takes an object, so it is also a noun when punctuation, a
  // preposition, a conjunction, a finite verb or a subject pronoun ("the power
  // and leverage you can create") comes next, unless a subject, modal or "to"
  // in front makes it a verb whose object came earlier ("tools you can
  // leverage."). "Teams leverage and extend the tool" is missed on purpose:
  // the same shape is a noun in "lowered leverage and raised its dividend". A
  // line break is not evidence, because hard-wrapped prose breaks between a
  // verb and its object. Anything else still flags.
  const LEVERAGE_NOUN_BEFORE = "the|an?|this|its|their|our|your|my|his|her|(?!let['\u2019])\\w+['\u2019]s|of|in|on|with|without|by|from|for|under|"
    + 'some|any|no|more|less|much|enough|high|higher|low|lower|excess|excessive|maximum|significant|additional|greater|'
    + 'financial|operating|debt|corporate|household|covenant|net|gross|total|economic|negotiating|bargaining|political|'
    + 'ha(?:ve|s|d)|us(?:e[sd]?|ing)|gains?|gained|gives?|gave|reduc(?:e[sd]?|ing)|increas(?:e[sd]?|ing)|manag(?:e[sd]?|ing)|measur(?:e[sd]?|ing)|'
    + '(?:due|subject|exposed|exposure|attributable|relat(?:ed|ing)|respect)\\s{1,4}to';
  const LEVERAGE_VERB_BEFORE = "to|i|we|you|they|who|can|could|will|would|shall|should|must|may|might|let['\u2019]?s|don['\u2019]?t|not|help|helps";
  const LEVERAGE_NOUN_AFTER = '\\s{0,4}(?:[.,;:!?)\\]|]|$)|\\s{1,4}(?:of|in|on|at|for|from|by|with|to|as|than|across|over|under|between|during|and|or|i|we|you|they|'
    + 'is|are|was|were|has|had|will|would|can|could|may|might|should|which|remain(?:s|ed)?|reflect(?:s|ed)|stood|increased|decreased|declined|improved|rose|fell|grew|climbed|dropped|doubled)(?![\\w-])';
  const LEVERAGE_VERB_RE = new RegExp(
    `(?<!\\b(?:${LEVERAGE_NOUN_BEFORE})\\s{1,4})(?<![\\w-])leverage(?![\\w-]|['\u2019]s|(?<!\\b(?:i|we|you|they)\\s{1,4}leverage)\\s{1,4}(?:ratio|covenant|point)s?\\b)`
    + `(?:(?<=\\b(?:${LEVERAGE_VERB_BEFORE})\\s{1,4}leverage)|(?!${LEVERAGE_NOUN_AFTER}))`, 'gi');

  const TIER1_PHRASES = [
    { pattern: COMPREHENSIVE_RE, replace: 'thorough, complete, full', sense: true },
    { pattern: /\bdelve\s+into\b/gi, replace: 'explore, dig into' },
    { pattern: /\blandscape\b/gi, replace: 'field, space, industry', filter: true },
    { pattern: /\brealm\b/gi, replace: 'area, field, domain' },
    { pattern: /\btestament\s+to\b/gi, replace: 'shows, proves' },
    { pattern: LEVERAGE_VERB_RE, replace: 'use', sense: true },
    { pattern: /\bleverag(?:es|ing|ed)\b/gi, replace: 'use' },
    { pattern: /\bwatershed\s+moment\b/gi, replace: 'turning point, shift' },
    { pattern: /\bmarking\s+a\s+pivotal\s+moment\b/gi, replace: 'changing [X], leading to [Y]' },
    { pattern: /\bthe\s+future\s+looks\s+bright\b/gi, replace: 'cut or say something specific' },
    { pattern: /\bonly\s+time\s+will\s+tell\b/gi, replace: 'cut or say something specific' },
    { pattern: /\bdespite\s+challenges[^.]*continues?\s+to\s+thrive\b/gi, replace: 'keeps growing despite [named difficulty], continues to succeed despite [named difficulty]' },
    { pattern: /\bdeep\s+dive\b/gi, replace: 'look at, examine' },
    { pattern: /\bdive\s+into\b/gi, replace: 'look at, examine' },
    { pattern: /\bunpack(?:ing)?\b/gi, replace: 'explain, break down' },
    { pattern: /\bcomplexities\b/gi, replace: 'problems, details' },
    { pattern: /\bthought\s+leader(?:ship)?\b/gi, replace: 'expert, authority' },
    { pattern: /\bbest\s+practices\b/gi, replace: 'what works, proven methods' },
    { pattern: /\bat\s+its\s+core\b/gi, replace: 'cut, just state it' },
    { pattern: /\bin\s+order\s+to\b/gi, replace: 'to', clarity: true },
    { pattern: /\bdue\s+to\s+the\s+fact\s+that\b/gi, replace: 'because', clarity: true },
    { pattern: /\bserves\s+as\b/gi, replace: 'is', clarity: true },
    { pattern: /\bfeatures\b/gi, replace: 'has, includes', filter: true, clarity: true, skip: featuresIsNoun },
    { pattern: /\bboasts\b/gi, replace: 'has', clarity: true },
    { pattern: /\butiliz(?:e|es|ing|ed)\b/gi, replace: 'use', clarity: true },
    { pattern: /\bshowcas(?:e|es|ing|ed)\b/gi, replace: 'show, demonstrate' },
    { pattern: /\bembark(?:s|ing|ed)?\b/gi, replace: 'start, begin' },
    { pattern: /\bcommenc(?:e|es|ing|ed)\b/gi, replace: 'start, begin', clarity: true },
    { pattern: /\bascertain(?:s|ing|ed)?\b/gi, replace: 'find out, determine', clarity: true },
    { pattern: /\bendeavou?r(?:s|ing|ed)?\b/gi, replace: 'effort, attempt, try', clarity: true },
    { pattern: /\bunderscor(?:es|ing|ed)\b/gi, replace: 'highlights, shows' },
    // Hyphen required. The unhyphenated "load bearing" is ordinary English —
    // "the load bearing down on the bridge" — where `bearing` is a participle,
    // not part of a compound modifier. The tell is always hyphenated.
    //
    // Only match an immediately following abstract noun from this seed list.
    // Unknown nouns, mixed physical/abstract nouns, and predicative uses pass:
    // precision over recall (#56). Keep the lookahead out of the matched span.
    { pattern: /\bload-bearing\b(?=[ \t]+(?:assumptions?|claims?|invariants?|premises?|constraints?|dependenc(?:y|ies)|arguments?|abstractions?)\b)/gi, replace: 'essential, critical, or say what breaks if you remove it' },
  ];

  // ─── Tier 2: Flag in clusters (2+ per paragraph) ──────────────────
  const TIER2 = {
    'harness': 'use, take advantage of',
    'navigate': 'work through, handle',
    'navigating': 'working through, handling',
    'foster': 'encourage, support, build',
    'elevate': 'improve, raise, strengthen',
    'unleash': 'release, enable, unlock',
    'streamline': 'simplify, speed up',
    'empower': 'enable, let, allow',
    'bolster': 'support, strengthen',
    'spearhead': 'lead, drive, run',
    'resonate': 'connect with, appeal to',
    'resonates': 'connects with, appeals to',
    'revolutionize': 'change, transform',
    'facilitate': 'enable, help, allow',
    'facilitates': 'enables, helps, allows',
    'underpin': 'support, form the basis of',
    'nuanced': 'specific, subtle, detailed',
    'crucial': 'important, key, necessary',
    'multifaceted': 'having several parts, with several aspects',
    'ecosystem': 'system, community, network',
    'myriad': 'many, numerous',
    'plethora': 'many, a lot of',
    'encompass': 'include, cover, span',
    'catalyze': 'start, trigger, accelerate',
    'reimagine': 'rethink, redesign, rebuild',
    'galvanize': 'motivate, rally, push',
    'augment': 'add to, expand, supplement',
    'cultivate': 'build, develop, grow',
    'illuminate': 'clarify, explain, show',
    'elucidate': 'explain, clarify',
    'juxtapose': 'compare, contrast',
    'transformative': 'changes how [X] works',
    'transformation': 'major change, overhaul',
    'cornerstone': 'foundation, basis, key part',
    'paramount': 'most important, top priority',
    'poised': 'ready, set, about to',
    'burgeoning': 'growing, emerging',
    'nascent': 'new, early-stage',
    'quintessential': 'typical, classic, defining',
    'overarching': 'main, central, broad',
    'quietly': 'cut, or name the concrete contrast',
    'underpinning': 'basis, foundation',
    'underpinnings': 'basis, foundations',
    'paradigm-shifting': 'changes the basic model, changes how [X] is understood',
    // Evaluative adjectives (#547): Graphite "AI Tells" (2026, industry study,
    // not peer reviewed) measured these exact forms in GPT and Claude 2025-2026
    // models. Exact tokens only: "practically" (almost) and "clear" never count.
    'dependable': 'reliable, consistent (or name the record)',
    'clearer': 'easier to read, easier to follow (or say what changed)',
    'practical': 'workable, usable (or name what makes it work)',
    'steady': 'constant, even, regular (or give the rate)',
  };

  // Conditional Tier 2 entries: everyday words whose AI tell is a specific
  // significance collocation, not the word itself. They join a paragraph's
  // Tier 2 cluster only when the collocation matches — bare uses ("deeply
  // nested JSON", "cares deeply") never count, because the base rate of
  // these words in innocent prose is far higher than the rest of the table
  // and an unconditional entry measurably flags clean human writing.
  const TIER2_CONDITIONAL = [
    {
      word: 'deeply',
      pattern: /\bdeeply\s+(?:integrated|committed|rooted|personal|human|flawed|resonant|transformative|interconnected|ingrained|embedded|meaningful)\b/i,
      suggestion: 'cut, or name what specifically runs deep',
    },
  ];

  // ─── Tier 3: Flag by density ───────────────────────────────────────
  const TIER3 = [
    'significant', 'significantly', 'innovative', 'innovation',
    'effective', 'effectively', 'dynamic', 'dynamics',
    'scalable', 'scalability', 'compelling', 'unprecedented',
    'exceptional', 'exceptionally', 'remarkable', 'remarkably',
    'sophisticated', 'instrumental',
    'world-class', 'state-of-the-art', 'best-in-class',
    // `verbatim` is usually redundant with the verb it modifies ("copies X
    // verbatim" = "copies X"). It has a genuine term-of-art sense in legal,
    // research, and QA registers ("verbatim transcript"), so it lives at Tier 3:
    // density-gated, it only fires on overuse, not on a single legitimate use.
    'verbatim',
  ];

  // Multi-word Tier 3 phrases. Density-gated like single Tier 3 words because
  // these legitimately show up in human crypto/web3/dev writing. Threshold is
  // intentionally lower than single-word Tier 3 (≥2 occurrences of the same
  // phrase) — repeating the same multi-word boilerplate is a stronger AI tell
  // than re-using "significant."
  const TIER3_PHRASES = [
    /\bemerging\s+(?:sector|space|category|industry)\b/gi,
    /\bthe\s+integration\s+of\b/gi,
    /\bthe\s+intersection\s+of\b/gi,
    /\bcommunity-?driven\b/gi,
    /\blong-?term\s+sustainability\b/gi,
    /\buser\s+engagement\b/gi,
    /\bdecentralized\s+compute\b/gi,
    /\b(?:sustainable\s+)?reward\s+emissions?\b/gi,
    /\btokenized\s+incentive\s+structures?\b/gi,
    /\bdesigned\s+for\s+long-?term\b/gi,
  ];

  // O(1) lookup from any token form (hyphenated or dashless) to its canonical
  // Tier 3 word. Counting originally did nested-loop word matching which was
  // O(tokens × TIER3) — slow on long pastes.
  const TIER3_LOOKUP = new Map();
  for (const word of TIER3) {
    TIER3_LOOKUP.set(word, word);
    const dashless = word.replace(/-/g, '');
    if (dashless !== word) TIER3_LOOKUP.set(dashless, word);
  }

  // Per-category score weights. Applied to distinct (deduplicated) issues so
  // the score reflects the same signals the user sees in the issue list.
  // Non-uniform on purpose: critical rules like cutoff disclaimers (×10) and
  // chatbot artifacts (×8) weigh more than vague attributions (×5), even
  // though all three are tagged `critical`.
  const ISSUE_WEIGHTS = {
    tier1: 5,
    // Wordiness, not an AI-frequency marker. Weighted like tier2 so a
    // clarity fix cannot push a document toward an AI classification.
    'tier1-clarity': 3,
    tier2: 3,
    tier3: 2,
    transition: 2,
    chatbot: 8,
    sycophantic: 8,
    filler: 2,
    'generic-conclusion': 3,
    'lets-construction': 2,
    'reasoning-artifact': 6,
    'significance-inflation': 4,
    // "plays a vital role" / "played a crucial role". Academic and medical
    // prose uses it legitimately, so it carries the lowest nonzero weight
    // (#529).
    'role-inflation': 2,
    'vague-attribution': 5,
    'hollow-intensifier': 2,
    // Issue #82 evidence boundary: this style pattern produced no detector hits
    // in either corpus class, so it has no measured authorship direction. Keep
    // the finding visible, but do not move authorship scores or probabilities
    // until a relevant positive evaluation set supports a direction.
    'emotional-flatline': 0,
    'lingering-attention': 3,
    'novelty-inflation': 3,
    'cutoff-disclaimer': 10,
    'template-phrase': 3,
    'false-concession': 2,
    'rhetorical-question': 2,
    'confidence-calibration': 2,
    // Writing-quality guidance whose authorship polarity changes across model
    // generations. Keep the flag visible without moving authorship outputs.
    'em-dash': 0,
    uniformity: 5,
    formatting: 3,
    'tier3-phrase': 3,
    // Structural / cluster signals are deliberately weighted high. Unlike
    // single-vocabulary hits they're near-dispositive on social-length
    // posts (a 15-hashtag block, a 6-item bullet-NP list, three distinct
    // crypto-shill phrases stacked) and would otherwise be suppressed by
    // the log2(words/50) length divisor on short pastes.
    'tier3-phrase-cluster': 12,
    'hashtag-stuff': 12,
    'bullet-np-list': 10,
    'hedge-stack': 6,
    'future-narrative': 12,
    'real-actual-inflation': 5,
    // Social endorsement / CTA closer. Weighted like formulaic-opener so the
    // length divisor does not wash out a single hit on a short
    // LinkedIn-length post. How often models or people write these closers
    // is unmeasured (references/patterns.md), so this weight is a design
    // choice, not a measured rate.
    'social-cta-closer': 8,
    // Performed-insight tics: single hits are common in human essays, so
    // weighted like tier2 vocabulary — density does the classifying.
    'performed-insight': 3,
    // Negation chains are a strong single-hit structural tell.
    'negation-chain': 5,
    // Negative parallelism ("It's not just X, it's Y"). The frame is also
    // how people state a real correction, so it is weighted below the
    // negation chain; the per-piece gate in analyzeText does the rest.
    'negative-parallelism': 4,
    'dev-blog-boilerplate': 3,
    // Tradeoff-free promise ("without sacrificing quality"). Human marketing
    // copy makes the same promise, and the measured model lift is small
    // (2.6x to 7.8x), so it is an edit, not authorship evidence (#506).
    'tradeoff-free-promise': 0,
    // Trailing significance participle ("..., highlighting its commitment to
    // growth"). Human prose ends clauses this way too, and the cited study
    // counts every participial clause, so it is an edit, not authorship
    // evidence (#542).
    'trailing-significance-participle': 0,
    // "Less like X, more like Y" reframe. It rests on one study of one model
    // family, and human technical, legal and philosophical prose uses the
    // frame, so it is style guidance with no authorship weight (#507, #520).
    'less-more-reframe': 0,
    'formulaic-opener': 8,
    // Speculative scenario opener ("Imagine a world where…"). Weighted like
    // formulaic-opener: a single strong opener tell the length divisor would
    // otherwise wash out on a short post.
    'speculative-opener': 8,
    // Launch-copy introduction ("Enter X.", "Meet X, your new...").
    // Weighted like the other single-hit opener tells: strong on the
    // short launch posts where it actually appears.
    'launch-intro': 8,
    // Dramatized crowd contrast. Gated hard on the dismissive verb, so
    // a hit is meaningful, but the surface shares words with ordinary
    // narrative — weighted below the opener tells on purpose.
    'crowd-contrast': 6,
    // Fake-casual props (stage directions, wink asides). Near-costume
    // when present; same class as the opener tells on short posts.
    'fake-casual-prop': 8,
    'title-case-header': 4,
    'parenthetical-hedge': 3,
    // House-style typography is a style review prompt, not authorship
    // evidence. Keep it neutral in both the score and classifier (#351).
    'smart-punct-signature': 0,
    // Destination-aware hard wrap (#122): a style/layout finding that only
    // runs when the caller says the destination renders newlines literally.
    // Weight 0 like smart-punct-signature — the wrap shape is not evidence
    // of AI authorship, so it changes no score, probability, or label.
    'hard-wrap-artifact': 0,
    'punct-distribution': 6,
    'fnword-trigram-entropy': 5,
    'cross-para-burstiness': 5,
    'normalization-flag': 9,
    // Vocabulary-diversity signal (type-token ratio). Weighted modestly
    // because the threshold (>=200 tokens AND TTR<0.4) is conservative;
    // it stacks with structural signals to push borderline scores up.
    'low-ttr': 3,
    // AI-tool fingerprints. Weighted higher than statistical patterns
    // because each is a near-definitive single-hit signal — the AI tool
    // literally left its mark in the text. citation-markup ranks highest
    // (smoking gun: the literal internal markup of ChatGPT/Grok/etc.),
    // UTM tracking second (auto-appended by the tool to URLs it writes),
    // placeholders third (strong but humans use bracketed slots in
    // templates legitimately and forget them — still a publishing bug
    // but slightly less definitive AI evidence).
    'ai-placeholder': 10,
    'ai-citation-markup': 15,
    'ai-utm-source': 12,
    // Curated P2 copyedits, not authorship evidence. Keep them visible in the
    // issue list without moving the AI score, label, probabilities, or
    // trinary classification on short documents.
    'unnecessary-hyphenation': 0,
  };

  // ─── Transition phrases ────────────────────────────────────────────
  const TRANSITIONS = [
    /\bmoreover\b/gi,
    /\bfurthermore\b/gi,
    /\badditionally\b/gi,
    /\bin\s+today'?s\b/gi,
    /\bin\s+an\s+era\s+where\b/gi,
    /\bit'?s\s+worth\s+noting\s+that\b/gi,
    /\bnotably\b/gi,
    /\bin\s+conclusion\b/gi,
    /\bin\s+summary\b/gi,
    /\bto\s+summarize\b/gi,
    /\bwhen\s+it\s+comes\s+to\b/gi,
    /\bat\s+the\s+end\s+of\s+the\s+day\b/gi,
    /\bthat\s+(?:being\s+)?said\b/gi,
  ];

  // ─── Chatbot artifacts ─────────────────────────────────────────────
  const CHATBOT_ARTIFACTS = [
    /\bi\s+hope\s+this\s+helps\b/gi,
    /\bcertainly!/gi,
    /\babsolutely!/gi,
    /\bgreat\s+question!/gi,
    /\bexcellent\s+point!/gi,
    /\bfeel\s+free\s+to\s+reach\s+out\b/gi,
    /\blet\s+me\s+know\s+if\s+you\s+need\s+anything\b/gi,
    /\bin\s+this\s+article,?\s+we\s+will\s+explore\b/gi,
    /\blet'?s\s+dive\s+in!?\b/gi,
  ];

  // ─── Sycophantic tone ──────────────────────────────────────────────
  const SYCOPHANTIC = [
    /\byou'?re\s+absolutely\s+right\b/gi,
    /\bthat'?s\s+a\s+really\s+insightful\b/gi,
    /\bthat'?s\s+a\s+great\s+question\b/gi,
    /\bexcellent\s+question\b/gi,
  ];

  // ─── Filler phrases ────────────────────────────────────────────────
  const FILLERS = [
    /\bit\s+is\s+important\s+to\s+note\s+that\b/gi,
    /\bin\s+terms\s+of\b/gi,
    /\bthe\s+reality\s+is\s+that\b/gi,
    /\bit'?s\s+important\s+to\s+note\s+that\b/gi,
  ];

  // ─── Generic conclusions ───────────────────────────────────────────
  const GENERIC_CONCLUSIONS = [
    /\bthe\s+future\s+looks\s+bright\b/gi,
    /\bonly\s+time\s+will\s+tell\b/gi,
    /\bone\s+thing\s+is\s+certain\b/gi,
    /\bas\s+we\s+move\s+forward\b/gi,
  ];

  // ─── "Let's" constructions ─────────────────────────────────────────
  const LETS_PATTERNS = [
    /\blet'?s\s+explore\b/gi,
    /\blet'?s\s+take\s+a\s+look\b/gi,
    /\blet'?s\s+break\s+this\s+down\b/gi,
    /\blet'?s\s+examine\b/gi,
    /\blet'?s\s+(?:consider|discuss|delve|unpack|walk\s+through)\b/gi,
  ];

  // ─── Reasoning chain artifacts ─────────────────────────────────────
  const REASONING_ARTIFACTS = [
    /\blet\s+me\s+think\s+step\s+by\s+step\b/gi,
    /\bbreaking\s+this\s+down\b/gi,
    /\bto\s+approach\s+this\s+systematically\b/gi,
    /\bhere'?s\s+my\s+thought\s+process\b/gi,
    /\bfirst,?\s+let'?s\s+consider\b/gi,
    /\bworking\s+through\s+this\s+logically\b/gi,
  ];

  // NOTE: Acknowledgment loops are judgment-only (#239). The three phrases the
  // detector matched ("you're asking about", "the question of whether", "to answer
  // your question") are also how people open an ordinary reply and standard
  // analytical English. The tell is a restatement that adds nothing, which a
  // regex cannot see. See detector/CATEGORIES.md §C.

  // ─── Significance inflation ────────────────────────────────────────
  const SIGNIFICANCE_INFLATION = [
    /\bmarking\s+a\s+(?:pivotal|significant|important)\s+moment\b/gi,
    /\ba\s+watershed\s+moment\s+for\b/gi,
    // Require an inflating word before "in the evolution of" (the bare phrase
    // is allowed for literal uses like "a key stage in the evolution of the
    // vertebrate eye"). See issue #212.
    /\b(?:moment|milestone|chapter|era|turning\s+point|watershed|inflection\s+point|leap|role|new\s+phase)\s+in\s+the\s+evolution\s+of\b/gi,
    /\ba\s+(?:pivotal|defining)\s+moment\s+in\b/gi,
  ];

  // ─── Role inflation (#529) ─────────────────────────────────────────
  // "Embedded systems play a vital role in daily life." Only "vital" and
  // "crucial" are listed: "key", "important", "significant" and "major" are
  // the plain way to rank a cause or a contributor. The article must be
  // singular "a", so "plays the crucial role of Iago" stays clean. A hyphen after the
  // noun means a longer word ("a crucial role-playing character").
  // Each gap may hold one line wrap but not a blank line, so a match never
  // spans two paragraphs.
  const ROLE_INFLATION = [
    /\bplay(?:s|ed|ing)?(?:[^\S\r\n]+(?:(?:\r\n?|\n)[^\S\r\n]*)?|(?:\r\n?|\n)[^\S\r\n]*)a(?:[^\S\r\n]+(?:(?:\r\n?|\n)[^\S\r\n]*)?|(?:\r\n?|\n)[^\S\r\n]*)(?:vital|crucial)(?:[^\S\r\n]+(?:(?:\r\n?|\n)[^\S\r\n]*)?|(?:\r\n?|\n)[^\S\r\n]*)(?:role|part)\b(?!-)/gi,
  ];

  // ─── Vague attributions ────────────────────────────────────────────
  const VAGUE_ATTRIBUTIONS = [
    /\bexperts\s+(?:believe|say|suggest|agree)\b/gi,
    /\bstudies\s+(?:show|suggest|indicate)\b/gi,
    /\bresearch\s+(?:shows|suggests|indicates)\b/gi,
    /\bindustry\s+leaders\s+(?:agree|believe|say)\b/gi,
    // An unnamed industry source in subject position (#529). The verb list
    // keeps an industry that reports something ("the industry reports
    // earnings") clean. A source between noun and verb ("reports from the
    // energy office show") also stays clean, but an owner or date in front
    // ("Acme's industry analysts say") still flags: no lookbehind, because
    // these regexes also build the RE2-based Vale style.
    /\bindustry\s+(?:reports|analysts|observers|insiders)\s+(?:suggest|say|show|indicate|believe|agree)\b/gi,
  ];

  // ─── Hollow intensifiers ──────────────────────────────────────────
  const HOLLOW_INTENSIFIERS = [
    /\bgenuine(?:ly)?\b/gi,
    /\btruly\b/gi,
    /\bquite\s+frankly\b/gi,
    /\bto\s+be\s+honest\b/gi,
    /\blet'?s\s+be\s+clear\b/gi,
  ];

  // ─── Emotional flatline ────────────────────────────────────────────
  // The "interesting (part|thing|aspect|piece)" family is matched in two
  // shapes: (1) "the most interesting X" inline (the canonical AI list
  // intro), and (2) bare "Interesting X:" used as a section-header opener,
  // which is the section-break variant that slipped past v3.3.x.
  const EMOTIONAL_FLATLINE = [
    /\bwhat\s+surprised\s+me\s+most\b/gi,
    /\bi\s+was\s+fascinated\s+to\b/gi,
    /\bwhat\s+struck\s+me\s+was\b/gi,
    /\bi\s+was\s+excited\s+to\s+learn\b/gi,
    /\bthe\s+most\s+interesting\s+(?:part|thing|aspect|piece)\b/gi,
    // Multiline flag (/m) so `^` matches at every line start, including
    // position 0 of a pasted text that has no leading newline. The earlier
    // `(?:^|\n)` form silently missed bare openers at the very start of
    // input — caught by silent-failure audit 2026-05-16. Leading whitespace
    // is `[ \t]*`, not `\s*`: with /m every line start is a match attempt,
    // and a `\s*` that can cross newlines rescans the whole blank run from
    // each of them, which made a long masked block quadratic (#235).
    /^[ \t]*interesting\s+(?:part|thing|aspect|piece)(?:\s+of\s+(?:the\s+)?\w+)?\s*:/gim,
  ];

  // ─── Lingering-attention claims ────────────────────────────────────
  // The share-post opener that claims duration of attention instead of
  // saying anything about the thing ("the line I keep coming back to").
  //
  // Precision note: the bare verb phrase "I keep coming back to X" is NOT
  // matched on its own, because it is legitimate whenever a reason follows
  // ("I keep coming back to Hirschman because it predicts who quits"), and
  // the reason clause is not reliably detectable by regex. Only the
  // noun-anchored frame ("the line/quote/bit ... I keep coming back to")
  // fires, which is the shape that introduces a subject rather than
  // asserting something about it. The bare form stays a skill-prose
  // judgment call. See SKILL.md §Lingering-attention claims carve-out.
  const LINGERING_ATTENTION = [
    // "the line I keep coming back to", "the one quote that I keep coming back to"
    // Noun-anchored frame only. "can't stop thinking about" is deliberately
    // left to its own pattern below rather than folded into this alternation,
    // so "the line I can't stop thinking about" scores once, not twice.
    /\b(?:the|that|this)\s+(?:one\s+)?(?:line|quote|bit|part|idea|point|framing|comment|thing)\s+(?:that\s+)?i\s+keep\s+(?:coming\s+back\s+to|thinking\s+about)\b/gi,
    /\bi\s+can'?t\s+stop\s+thinking\s+about\b/gi,
    /\bstill\s+thinking\s+about\s+(?:this|that)\s+one\b/gi,
    /\b(?:been|be)\s+rattling\s+around\s+(?:in\s+)?my\s+(?:head|brain)\b/gi,
    /\bi'?ve\s+been\s+chewing\s+on\s+(?:this|that)\b/gi,
  ];

  // ─── Novelty inflation ─────────────────────────────────────────────
  const NOVELTY_INFLATION = [
    /\bthe\s+failure\s+mode\s+nobody'?s?\s+naming\b/gi,
    /\ba\s+problem\s+nobody\s+talks\s+about\b/gi,
    /\bthe\s+insight\s+everyone'?s?\s+missing\b/gi,
    /\bwhat\s+nobody\s+tells\s+you\b/gi,
  ];

  // ─── Cutoff disclaimers ────────────────────────────────────────────
  // Includes the canonical LLM self-identification phrases — these are
  // near-dispositive on their own (real humans don't write "as an AI
  // language model" in first person). Patterns cover the major model
  // families' default disclaimer language.
  const CUTOFF_DISCLAIMERS = [
    /\bas\s+of\s+my\s+last\s+update\b/gi,
    /\bas\s+of\s+my\s+(?:knowledge\s+)?(?:cut-?off|last\s+training)\b/gi,
    /\bi\s+don'?t\s+have\s+access\s+to\s+real-?time\s+(?:data|information)\b/gi,
    /\bbased\s+on\s+available\s+information\b/gi,
    /\bas\s+an?\s+(?:ai|artificial\s+intelligence|large\s+language|ai\s+language)\s+(?:language\s+)?model\b/gi,
    /\bi\s+(?:am|'m)\s+an?\s+(?:ai|artificial\s+intelligence|large\s+language)\s+(?:assistant|model)?\b/gi,
    /\bi\s+cannot\s+(?:provide|give|offer)\s+(?:legal|medical|financial|professional)\s+advice\b/gi,
    /\bmy\s+training\s+data\s+(?:only\s+)?(?:goes\s+up\s+to|extends\s+to|ends\s+(?:in|at))\b/gi,
  ];

  // ─── AI-tool fingerprints ──────────────────────────────────────────
  // Three near-definitive AI-origin signals adapted from
  // Aboudjem/humanizer-skill P33-P35 (see docs/competitive/audits/
  // 2026-05-17-aboudjem-humanizer-skill.md). Unlike the statistical
  // patterns above, single hit on any of these is strong evidence —
  // the AI tool literally left its fingerprint in the text.

  // Unfilled slot-fill placeholders. Catches the canonical "[Your Name]"
  // family plus dated stubs and HTML/MD comments with placeholder verbs.
  // The text of a Markdown link ("[Add a plugin](docs/plugins.md)") is real
  // content, so the bracket forms skip a bracket followed by a link target.
  // A target that is itself a stub ("[Insert source](URL)") or a bare dummy
  // address ("[Your Name](https://example.com)", "https://URL") still flags.
  const AI_PLACEHOLDERS = [
    // Directive stubs ("[Your Name]", "[INSERT SOURCE URL]",
    // "[Describe the specific section]") — verb-led, the user was
    // told to fill in.
    /\[(?:Your|Insert|Add|Enter|Describe|Specify|Choose|Pick)[^\]\n]{1,80}\](?!\((?!<?(?:https?:\/\/(?!localhost\b)[^)\s\/.:>]{1,100}|(?:https?:\/\/|mailto:)?[^)\s\/]{0,100}\b(?:example\.(?:com|org|net)|your[\w-]{0,60}\.\w{1,20}))\/?>?(?:\s{1,3}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\))(?=[^)\s]{0,500}?[./:#][^)\s>./:#])[^)\s]{1,2000}(?:\s{1,3}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\))/gi,
    // Noun-only template variables common in AI-generated email or
    // letter boilerplate. Match the bare noun OR noun + qualifier.
    // Conservative list: only nouns that almost never appear as
    // bracketed real content (citation refs, code identifiers, etc.
    // are excluded because they typically contain dots, slashes,
    // hyphens, or version numbers).
    /\[(?:Recipient|Sender|Topic|Subject|Salutation|Closing|Position|Department|Project Name|Company Name|Date)(?:\s+[^\]\n]{0,60})?\](?!\((?!<?(?:https?:\/\/(?!localhost\b)[^)\s\/.:>]{1,100}|(?:https?:\/\/|mailto:)?[^)\s\/]{0,100}\b(?:example\.(?:com|org|net)|your[\w-]{0,60}\.\w{1,20}))\/?>?(?:\s{1,3}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\))(?=[^)\s]{0,500}?[./:#][^)\s>./:#])[^)\s]{1,2000}(?:\s{1,3}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\))/gi,
    // All-caps directive forms ("[INSERT X]", "[FILL IN]") — the
    // uppercase tells you it's a slot, not real content.
    /\[(?:INSERT|FILL\s+IN|ADD|TODO|TBD|PLACEHOLDER)[^\]\n]{0,80}\](?!\((?!<?(?:[Hh][Tt][Tt][Pp][Ss]?:\/\/(?!localhost\b)[^)\s\/.:>]{1,100}|(?:[Hh][Tt][Tt][Pp][Ss]?:\/\/|mailto:)?[^)\s\/]{0,100}\b(?:[Ee][Xx][Aa][Mm][Pp][Ll][Ee]\.(?:[Cc][Oo][Mm]|[Oo][Rr][Gg]|[Nn][Ee][Tt])|[Yy][Oo][Uu][Rr][\w-]{0,60}\.\w{1,20}))\/?>?(?:\s{1,3}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\))(?=[^)\s]{0,500}?[./:#][^)\s>./:#])[^)\s]{1,2000}(?:\s{1,3}(?:"[^"\n]{0,200}"|'[^'\n]{0,200}'))?\))/g,
    // Date stubs.
    /\b(?:19|20)\d{2}-XX-XX\b/g,
    /\bXX\/XX\/(?:19|20)\d{2}\b/g,
    // HTML/Markdown comment placeholders with placeholder verbs.
    /<!--\s*(?:add|fill\s+in|insert|todo|placeholder)[^>]{0,120}-->/gi,
  ];

  // Chatbot citation/markup tokens that leak through copy-paste.
  // `citeturn0search0` / `citeturn0news5` from ChatGPT, contentReference
  // tokens, oai_citation, attached_file references, grok_card markers.
  // Each is a near-definitive signature of a specific tool.
  const AI_CITATION_MARKUP = [
    /\bcite(?:turn|news|search|navigation)\d+(?:search|turn|news|navigation)\d+/gi,
    /contentReference\s*\[oaicite:[^\]]+\]\s*\{[^}]*\}/gi,
    /\boai_citation\b/gi,
    /\[attached_file:\d+\]/gi,
    /\bgrok_card\b/gi,
  ];

  // UTM/tracking parameters auto-appended by AI tools to URLs they
  // generate. Survives copy-paste even when nothing else does.
  const AI_UTM_SOURCE = [
    /[?&]utm_source=(?:chatgpt|openai|copilot|claude|grok|gemini|perplexity)(?:\.com|\.ai)?\b/gi,
    /[?&]referrer=(?:chatgpt|copilot|grok|claude|gemini|perplexity)\.(?:com|ai)\b/gi,
  ];

  // ─── Template phrases ──────────────────────────────────────────────
  const TEMPLATE_PHRASES = [
    // template-phrase: only vague-praise adjectives. "a first step towards the full API",
    // "a small step towards cutting our storage bill" stay clean.
    /\ban?\s+(?:meaningful|significant|major|crucial|important|big|huge|bold|giant|monumental|pivotal|critical|key|vital|massive|tremendous|substantial|decisive|landmark|historic|exciting|transformative)\s+step\s+(?:towards?|forward)\b/gi,
    /\bwhether\s+you'?re\s+\w+\s+or\s+\w+/gi,
    /\bi\s+recently\s+had\s+the\s+pleasure\s+of\b/gi,
  ];

  // ─── False concession ──────────────────────────────────────────────
  // "While X is impressive, Y remains a challenge" and "Although X has made
  // strides, Y is still an open question" only read as the AI tell when both
  // halves are vague: an opener that concedes nothing specific, paired with a
  // close that names no actual gap. The subject (X) is widened past a single
  // word — "while the underlying model architecture is impressive" is as
  // hollow as "while it is impressive" — but stays inside one clause (no
  // comma or sentence punctuation) so the opener cannot reach across clauses.
  // The close is required in the same sentence: a bare opener followed by a
  // concrete, specific continuation ("...at this scale, our write pattern is
  // append-only, so we moved the hot table to a log-structured store
  // instead") is ordinary technical writing, not the empty frame. See #211.
  // "Despite X challenges" is dropped entirely: alone it is too common a
  // shape in ordinary prose to carry the tell.
  // The close must also follow a clause separator (comma, semicolon or
  // colon): without one, "While the model is impressive and remains a
  // challenge to maintain, we plan to replace it next month" matched both
  // phrases inside the opening clause and never looked at the concrete main
  // clause that followed. See #359.
  // Stop at the next clause separator too: a concrete continuation followed
  // by a later vague phrase is not the empty two-half frame.
  const FALSE_CONCESSION_SUBJECT = "[^,;:.!?\\n]{1,60}?";
  // Known limit: a period inside an abbreviation ("U.S.", "e.g.") ends the
  // gap the same as a real sentence boundary would, so a close on the far
  // side of one is deliberately missed to keep that boundary guarantee;
  // only a comma, semicolon or colon counts as the clause separator #359
  // requires.
  const FALSE_CONCESSION_GAP = "[^,;:.!?\\n]{0,80}?[,;:]\\s*[^,;:.!?\\n]{0,80}?";
  const FALSE_CONCESSION_VAGUE_CLOSE =
    "(?:remains?\\s+a\\s+challenge" +
    "|(?:is|are)\\s+still\\s+an?\\s+open\\s+questions?" +
    "|there\\s+(?:is|are)\\s+still\\s+work\\s+to\\s+do" +
    "|remains?\\s+unanswered)\\b";
  const FALSE_CONCESSION = [
    new RegExp("\\bwhile\\s+" + FALSE_CONCESSION_SUBJECT + "\\s+is\\s+impressive\\b" +
      FALSE_CONCESSION_GAP + FALSE_CONCESSION_VAGUE_CLOSE, 'gi'),
    new RegExp("\\balthough\\s+" + FALSE_CONCESSION_SUBJECT + "\\s+has\\s+made\\s+strides\\b" +
      FALSE_CONCESSION_GAP + FALSE_CONCESSION_VAGUE_CLOSE, 'gi'),
  ];

  // ─── Rhetorical question openers ───────────────────────────────────
  const RHETORICAL_QUESTIONS = [
    /\bbut\s+what\s+does\s+this\s+mean\s+for\b/gi,
    /\bso\s+why\s+should\s+you\s+care\b/gi,
    /\bwhat'?s\s+next\?\s*/gi,
  ];

  // ─── Hedge-stacked predictions ─────────────────────────────────────
  // Stacks a modal with a hedge adverb: "could potentially create new
  // opportunities", "may eventually unlock value." Either word alone is
  // fine; the stack is the tell.
  const HEDGE_STACK = [
    // At most one intervening word, and never a negator. The old {0,2} gap
    // matched ordinary English: "could not possibly" (plain emphatic
    // negation) and inverted questions like "could a savage possibly" both
    // fired. Measured on the human-control corpus, 3 of 4 hedge-stack flags
    // were this over-match. See issue #69.
    /\b(?:could|may|might)\s+(?:(?!not\b|never\b|hardly\b|scarcely\b|barely\b)\w+\s+)?(?:potentially|eventually|ultimately|possibly|conceivably)\b/gi,
    /\b(?:potentially|eventually|ultimately)\s+(?:could|may|might)\b/gi,
  ];

  // ─── Generic future-narrative closers ──────────────────────────────
  // The "may become one of the most important narratives" template — vague
  // future significance with no falsifiable claim. Covers narratives /
  // stories / trends / themes / chapters / movements.
  const FUTURE_NARRATIVE = [
    /\b(?:may|could|will|is\s+(?:poised|set)\s+to)\s+become\s+(?:one\s+of\s+)?(?:the\s+)?(?:most\s+)?\w+\s+(?:narratives?|stories|developments?|trends?|movements?|chapters?|themes?|forces?)\b/gi,
    /\bone\s+of\s+the\s+most\s+important\s+(?:narratives?|stories|trends?|themes?)\s+of\s+the\s+(?:next|coming)\s+\w+\b/gi,
  ];

  // ─── "Real/actual" adjective inflation ─────────────────────────────
  // "Real on-chain tokenomics", "actual reward sustainability" — using
  // real/actual/genuine/true as an empty intensifier on an abstract noun
  // to imply the rest of the field is fake/superficial.
  const REAL_ACTUAL_INFLATION = [
    /\b(?:real|actual|genuine|true)\s+(?:on-?chain\s+)?(?:tokenomics|economics|utility|adoption|sustainability|impact|revenue|fundamentals|demand|value|innovation|traction)\b/gi,
  ];

  // ─── Formulaic openers ─────────────────────────────────────────────
  // The "In the rapidly evolving world of X, Y has emerged as..." family
  // — LLM-default essay openers.
  const FORMULAIC_OPENERS = [
    /\bin\s+the\s+(?:rapidly\s+|ever-?\s*)?(?:evolving|changing|expanding|growing|shifting)\s+(?:world|landscape|realm|space|field|domain|era)\s+of\b/gi,
    /\bin\s+(?:an?|the)\s+(?:digital\s+)?age\s+(?:where|of)\b/gi,
    /\bas\s+(?:we|the\s+world|society|industries?)\s+(?:continue|move|navigate|enter)\s+(?:to\s+)?(?:evolve|forward|into|through)\b/gi,
    // "has emerged as a leader/force/category" — gated to the inflated
    // nouns that signal pseudo-significance, since bare "has emerged as
    // a" matches normal English ("Rust has emerged as a serious systems
    // language"). Same gating for "has become increasingly".
    /\bhas\s+emerged\s+as\s+(?:a|the|one\s+of)\s+(?:leading|key|major|critical|essential|fundamental|pivotal|prominent|dominant|important)\s+\w+/gi,
    /\bhas\s+become\s+increasingly\s+(?:important|critical|popular|relevant|prominent|essential)\b/gi,
  ];

  // ─── Speculative scenario openers ──────────────────────────────────
  // "Imagine a world where...", "Picture a future in which...", "Envision
  // a world where..." — the LLM habit of opening an argument with a
  // hypothetical that lists desirable outcomes instead of making a claim.
  // Gated to the world/future/reality object plus where/in-which so it
  // stays off instructional "imagine you have an array" (a teaching device
  // pointing at a concrete example, not a speculative world) and bare
  // "imagine that" asides. "consider a scenario where…" is deliberately
  // excluded: that is analytical framing common in technical reasoning,
  // not the marketing-opener tell. An optional short comma interrupter
  // catches the equally common "Imagine, for a moment, a world where…"
  // cadence. Known accepted false positive: fiction openings and staged
  // thought experiments match too — the engine has no fiction context
  // mode, so that call is left to the skill's carve-out (highlight-only;
  // a lone hit cannot flip a document's classification).
  const SPECULATIVE_OPENERS = [
    /\b(?:imagine|picture|envision)(?:\s*,[^,\n]{1,30},)?\s+a\s+(?:world|future|reality)\s+(?:where|in\s+which)\b/gi,
  ];

  // ─── Launch-copy dramatic introductions ────────────────────────────
  // "Meet Flowdesk, your new favorite treasury dashboard" / "Think
  // Notion meets Figma" — the LLM-default product-introduction move
  // in launch and announcement copy. Both surfaces are gated to the
  // sentence-initial imperative followed by ONE capitalized token of 2
  // to 30 characters, which is a recall limit: a two-token product name
  // ("Meet North Star", "Think Google Docs meets Microsoft Word") is a
  // deliberate miss. The Meet surface additionally requires one of four
  // launch-copy heads — "your new favorite", "your new go-to", and
  // "the new home/way/standard", the last three only when followed by
  // "of" / "to" / "in|for" or by end-of-clause punctuation. Without
  // that tail the head noun swallows a compound noun and ordinary prose
  // fires: "Meet Rosa, the new home secretary" and "Meet Emma, the new
  // way station manager" both matched before the tail was required.
  // Bare "Meet Sarah, your new account manager" is how humans introduce
  // colleagues, pets, and babies, so that form stays with the skill's
  // judgment side. Two surfaces from
  // the same family are deliberately NOT detected. "Say hello to X",
  // because "Say hello to Grandma." is ordinary human prose. And bare
  // "Enter X.", because the sentence-initial capitalized-noun form is
  // how UI and doc instructions are written: "Enter Password.", "Enter
  // Amount.", "Enter Username — your work email." Dropping the dash
  // terminator does not reach the period-terminated class, and neither
  // does a field-name denylist, so that surface stays with the skill's
  // judgment side and the UI forms are pinned as must-not-fire
  // fixtures. The anchors are lookbehinds so adjacent intros each
  // count and the reported span starts at the tell itself.
  const LAUNCH_INTROS = [
    /(?<=^|[.!?]\s|\n)Meet\s+[A-Z][\w'-]{1,29}\s*,\s*(?:your\s+new\s+(?:favorite|go-to)\b|the\s+new\s+(?:home\s+of\b|way\s+to\b|standard\s+(?:in|for)\b|(?:standard|way|home)(?=\s*(?:[.!?,;:\u2013\u2014]|$))))/g,
    /(?<=^|[.!?]\s|\n)[Tt]hink\s+[A-Z][\w'-]{1,29}\s+meets\s+[A-Z][\w'-]{1,29}\b/g,
  ];

  // ─── Dramatized contrast against the crowd ─────────────────────────
  // "shipped it in 2022, while everyone else was still debating
  // timelines" — a claim propped on an implied lagging crowd. The gate
  // is a dismissive verb PLUS the "was still" dramatization marker,
  // because bare "while everyone else" is ordinary simultaneity ("she
  // read while everyone else watched the movie") and even the
  // dismissive verbs are ordinary English in literal use ("others
  // debated the amendment" in wire copy). That gate is on this FIRST
  // branch only. Its stems are restricted to the -ing form, so the
  // adjective ("was still deliberate about the tradeoff"), the passive
  // ("was still debated by pundits") and the bare present ("was still
  // debates timelines") all stay clean — allowing e/es/ed let all
  // three through. The other two branches carry no "was still"
  // requirement: they match their own stereotyped wording ("writing
  // think-pieces", "playing catch-up"), and the skill entry scopes the
  // claim the same way. Verb stems carry explicit inflection tails so
  // agent nouns ("the market speculators") and adverbs ("deliberately
  // ignored") never match. Measured residue, all accepted: branch one
  // fires on ANY literal progressive use of its verbs ("while the
  // market was still speculating about the price"), not only on "was
  // still debating"; branches two and three fire on literal contrasts
  // of their own ("while everyone else wrote think-pieces from
  // Washington", "while everyone else played catch-up in the spring").
  // Recall is deliberately sacrificed: "was busy debating" without
  // "still" stays a miss, per precision-over-recall.
  const CROWD_CONTRAST = [
    /\bwhile\s+(?:everyone\s+else|the\s+(?:industry|market|competition)|others)\s+(?:was|were|is|are)\s+still\s+(?:busy\s+)?(?:(?:debat|deliberat|hesitat|theoriz|philosophiz|pontificat|speculat|argu)ing|(?:dither|bicker)ing)\b/gi,
    /\bwhile\s+(?:everyone\s+else|the\s+(?:industry|market|competition)|others)\s+(?:was\s+|were\s+)?(?:busy\s+)?(?:writing|wrote)\s+think-?\s?pieces\b/gi,
    /\bwhile\s+(?:everyone\s+else|the\s+(?:industry|market|competition)|others)\s+(?:was\s+|were\s+|is\s+|are\s+)?(?:still\s+)?play(?:ed|ing|s)?\s+catch[-\s]?up\b/gi,
  ];

  // ─── Fake-casual props (stage directions and wink asides) ──────────
  // The regexable props from the fake-casual register: theatrical
  // asterisk stage directions ("*checks notes*", "*chef's kiss*",
  // "*mic drop*") and wink asides. Both lists are closed and short, and
  // that is a recall limit: exactly six stage directions ("checks
  // notes", "chef's kiss", "mic drop", "takes a deep breath", "sips
  // coffee|tea", "nervous laughter") and exactly four parentheticals,
  // the full (yes|no) x (really|seriously) grid. Neighbours in the same
  // register are deliberate misses: "*checks calendar*" and "(yes,
  // honestly)" do not fire. The kiss pattern requires the apostrophe —
  // making it optional matched the ordinary sentence "At midnight,
  // *chefs kiss* their spouses goodbye".
  // The rest of the register (one-word verdict closers, label-prefix
  // openers, the self-QA volley) needs register judgment and stays
  // skill-only — "wild." is a word, not a regex target. "because of
  // course …" joins them: a tense gate does not separate the wink from
  // the ordinary human grumble, because "The build failed because of
  // course it did." is that grumble in the same present-tense-plus-did
  // form the wink uses. Under precision-over-recall the surface is
  // judgment-only, and the grumble is pinned as a fixture. The kiss
  // pattern accepts the curly apostrophe (U+2019) — the form smart
  // punctuation and LLMs actually emit. Known accepted false positive:
  // a human writer using a wink aside on purpose; the props are
  // weighted as a strong single hit, not a classification by
  // themselves.
  const FAKE_CASUAL_PROPS = [
    /\*\s?(?:checks\s+notes|chef['\u2019]s\s+kiss|mic\s+drop|takes\s+a\s+deep\s+breath|sips\s+(?:coffee|tea)|nervous\s+laughter)\s?\*/gi,
    /\(\s?(?:yes|no)\s?,\s?(?:really|seriously)\s?\)/gi,
  ];

  // ─── Performed-insight phrases ─────────────────────────────────────
  // Essayist tics that announce profundity instead of delivering it.
  // Curated noun/complement lists keep precision high: "the whole family"
  // and "sit with him" are ordinary English and must not fire. Adapted
  // from Simon Willison's LLM cliché highlighter
  // (tools.simonwillison.net/llm-cliche-highlighter).
  const PERFORMED_INSIGHT = [
    /\bsit(?:s|ting)?\s+with\s+(?:that|this)(?=\s*(?:[.!?,;:)\u2013\u2014\u2019"']|for\s+a\s+(?:moment|minute|second|beat)\b|$))(?:\s+for\s+a\s+(?:moment|minute|second|beat))?/gi,
    /\bsit(?:s|ting)?\s+with\s+(?:the|your)\s+(?:discomfort|tension|uncertainty|ambiguity|grief|unease)\b/gi,
    /\b(?:that|this|it|which)(?:['\u2019]s|\s+(?:is|was))\s+not\s+nothing\b/gi,
    /\byou\s+already\s+know\s+the\s+answer\b/gi,
    /\b(?:do\s+not|don['\u2019]t)\s+(?:have\s+to\s+)?take\s+my\s+word\s+for\s+it\b/gi,
    /(?<=^|[.!?]\s|\n)Turns\s+out\b/g,
    /(?:['\u2019]s|\b(?:is|was|are|were))\s+the\s+(?:whole|entire)\s+(?:point|game|ballgame|trick|pitch|idea|play|business\s+model|value\s+proposition)\b/gi,
    /\b(?:that|this)(?:['\u2019]s|\s+(?:is|was))\s+the\s+part\s+(?:that|I|you|we|nobody|no\s+one|most\s+people)\b/gi,
    /\bthe\s+only\s+[\w'\u2019-]+\s+that\s+(?:matters|counts)\b/gi,
    // "X is dead; long live Y" also names an essay or a literal succession
    // announcement. Whether the contrast earns its place needs reading (#351).
    /\b(?:that|this)(?:['\u2019]s|\s+(?:is|was))\s+why\s+[^.!?\n]{0,60}\s+mattered\b/gi,
  ];

  const STAGED_DISCOVERY = [
    // Staged discovery: a judgment framed as a twist the writer found ("the recording
    // turned out to be the least interesting part"). Superlative + insight noun keeps
    // ordinary "turned out to be the most expensive option" clean.
    /\b(?:turned|turns|turning)\s+out\s+to\s+be\s+the\s+(?:least|most)\s+(?:interesting|important|surprising|revealing|valuable|useful)\s+(?:part|thing|piece|bit)\b/gi,
    // Require a reveal-style continuation; "the real story was covered by..."
    // describes a literal story and is not a staged discovery.
    /\bthe\s+real\s+story\s+(?:here\s+)?(?:is|was)\b(?=\s+(?:the|that|how|why|what)\b)/gi,
  ];

  // ─── Negation chains ───────────────────────────────────────────────
  // "No fluff, no filler, no jargon" / "It didn't ask, didn't wait" /
  // "Don't call it X. Call it Y." Precision guards, in order: the
  // "no …" chain must open its sentence (mid-sentence inventories like
  // "takes no arguments, no headers, and no body" are factual, not
  // rhetorical); the "did not" chain must be comma-joined with the
  // subject elided ("I did not sleep. I did not eat" is ordinary
  // narration and stays clean); the stop-list keeps idiomatic pairs
  // ("no more, no less", "no matter what") from firing. Adapted from
  // Simon Willison's LLM cliché highlighter.
  const NO_ITEM_STOP = "(?!matter\\b|one\\b|doubt\\b|longer\\b|way\\b|less\\b|more\\b|such\\b|other\\b|means\\b)";
  const NO_ITEM_SECOND_STOP = "(?!(?:in|on|at|of|to|for|with|from|by|is|are|was|were|be|been|being|will|would|can|could|should|shall|may|might|must|have|has|had|do|does|did)\\b)";
  const NEGATION_CHAIN = [
    new RegExp(
      "(?<=^|[.!?]\\s|\\n|[:\\u2013\\u2014]\\s)No\\s+" + NO_ITEM_STOP + "[a-z'\u2019-]+(?:\\s+" + NO_ITEM_SECOND_STOP + "[a-z'\u2019-]+)?" +
      "(?:\\s*,\\s*(?:and\\s+|or\\s+|just\\s+)?no\\s+" + NO_ITEM_STOP + "[a-z'\u2019-]+(?:\\s+" + NO_ITEM_SECOND_STOP + "[a-z'\u2019-]+)?){2,}",
      'gm'
    ),
    /\b(?:did\s+not|didn['\u2019]t)\s+[a-z]+[^,.;!?\n]{0,20},\s*(?:did\s+not|didn['\u2019]t)\s+[a-z]+/gi,
    /\b(?:do\s+not|don['\u2019]t)\s+(?:just\s+)?(\w+)\s+it\b[^.!?\n]{0,60}[.!?;:,][\s'"\u201d\u2019]*(?:just\s+)?\1\s+it\b/gi,
  ];

  // ─── Negative parallelism ──────────────────────────────────────────
  // "It's not just a search index, it's a foundation for trust." A frame is
  // a negated copula, a body X, then a restatement: "it / this / that /
  // they" + be. The engine splits frames in two (#351):
  //
  //   reveal    a minimizer (just / merely / simply), then a comma,
  //             semicolon, colon, or dash and the restatement ("isn't just
  //             raining, it's pouring"). The minimizer-then-upgrade move is
  //             the tell itself, so a reveal flags on its own.
  //   contrast  the same joined frame without the minimizer ("isn't X, it's
  //             Y", "isn't about X, it's about Y", "are not only X, they're
  //             Y") and the split-sentence reveal ("isn't just X. It's Y.").
  //             A single plain correction ("It isn't raining, it's
  //             snowing.") is ordinary English, and references/patterns.md
  //             allows one frame per piece, so a contrast flags only when
  //             another frame of either kind starts within
  //             NP_WINDOW_SENTENCES sentences of it. The stacked cadence is
  //             the tell; two unrelated corrections paragraphs apart are
  //             ordinary prose. "only" is not a reveal minimizer: the human
  //             control corpus holds "fossil fuels are not only bad for our
  //             environment, they're a losing bet".
  //
  // The restated pronoun is the gate. "not only X but (also) Y" and "not X
  // but Y" are ordinary correlatives and are not matched: on the human
  // control corpus "not only ... but" appeared 16 times in 143k human words
  // against 5 in 115k machine words. X starts on a non-space, so the gap
  // before it cannot make the scan quadratic, and is capped at 80 characters
  // with no comma or sentence punctuation, so a frame cannot reach across
  // clauses.
  const NP_NEG = "(?:\\b(?:is|are|was|were)(?:n['\\u2019]t|\\s+not)|\\b(?:it|this|that|they|he|she|we|you)['\\u2019](?:s|re)\\s+not)";
  const NP_MINIMIZER = "(?:just|merely|simply)";
  const NP_BODY = "(?=\\S)[^,;:.!?\\n\\u2014\\u2013]{1,80}?";
  const NP_JOIN = "(?:\\s*[,;:]|\\s*[\\u2014\\u2013]|\\s+--)\\s*";
  const NP_RESTATE = "(?:it|this|that|they)(?:['\\u2019](?:s|re)|\\s+(?:is|are|was|were))\\b";
  const NEGATIVE_PARALLELISM_REVEAL = [
    new RegExp(NP_NEG + "\\s+" + NP_MINIMIZER + "\\s+" + NP_BODY + NP_JOIN + NP_RESTATE, 'gi'),
  ];
  const NEGATIVE_PARALLELISM_CONTRAST = [
    // "just" is a minimizer only when an X follows it (#532): the reveal above takes that case.
    // "isn't just, it's ..." and "isn't just-in-time X, it's ..." are plain contrast frames.
    new RegExp(NP_NEG + "\\s+(?!" + NP_MINIMIZER + "\\s+[^\\s,;:.!?\\u2014\\u2013])" + NP_BODY + NP_JOIN + NP_RESTATE, 'gi'),
    // Split-sentence reveal: the restatement opens the next sentence.
    new RegExp(NP_NEG + "\\s+" + NP_MINIMIZER + "\\s+" + NP_BODY + "[.!]\\s+" + NP_RESTATE, 'gi'),
  ];
  // Minimizer contrasts (#505): "rather than merely / simply / just" and the
  // copular "is not simply". Each can dismiss a weaker reading nobody
  // proposed, but technical, legal and philosophical prose uses one for a real
  // contrast ("the compiler emits a warning rather than simply aborting"), so
  // a minimizer is gated like a contrast: it flags only when another frame
  // starts nearby or when the text holds two or more minimizers. A single one
  // passes. Bare "rather than" and "X, not Y" are not matched at all. A "not
  // simply" that starts a full reveal or contrast frame is that frame.
  //
  // The copular form skips:
  //   correlatives  "is not simply X but / nor / yet / though Y", ", rather Y" or a
  //                 semicolon later in the clause (within 160 characters; one
  //                 line break, a dot inside a token such as "U.S", and a
  //                 dot after a listed abbreviation such as "Sec." do not end
  //                 the clause). The human
  //                 control corpus holds "The luxuriously rich are not simply
  //                 kept comfortably warm, but unnaturally hot" (Thoreau, 1854).
  //   idioms        "simply connected / typed / supported / transitive ...",
  //                 where "simply" is a technical term, not a minimizer.
  const NP_SIMPLY_IDIOM = "(?:connected|typed|supported|transitive|transitively|ordered|closed|normal|solvable|laced|reducible|graded|periodic|generated|convergent)";
  const NP_ABBREV = "(?:u\\.s\\.c|u\\.s|u\\.k|e\\.g|i\\.e|etc|vs|v|sec|secs|art|no|nos|cf|inc|ltd|co|corp|mr|mrs|ms|dr|prof|st|ch|para|fig|al|approx|dept|ed|eds|vol|pp|p)";
  // A clause character: anything but sentence or clause punctuation and line
  // ends; a dot before a letter or digit ("U.S", "v1.2", not ".)" or ".**");
  // any other dot after a listed abbreviation; a colon between digits ("10:30");
  // and one line break in LF, CRLF or CR-only text, but not a blank line.
  // No two branches may match the same character, or scan time doubles with
  // each one.
  const NP_CLAUSE_CHAR = "(?:[^.!?;:\\r\\n]|\\.(?=[a-z0-9])|(?<=\\b" + NP_ABBREV + ")\\.(?![a-z0-9])|(?<=\\d):(?=\\d)|(?:\\r\\n|\\r|\\n)(?![ \\t]*(?:\\r\\n|\\r|\\n)))";
  // "rather" is a correlative only at the head of a clause and never in
  // "rather than", which is the other minimizer form.
  const NP_CORRELATIVE = "(?:\\b(?:but|nor|though|yet)\\b|;|[,\\u2014\\u2013]\\s*rather\\b(?!\\s+than\\b))";
  const NEGATIVE_PARALLELISM_MINIMIZER = [
    /\brather\s+than\s+(?:merely|simply|just)\b/gi,
    new RegExp(
      NP_NEG + "\\s+simply\\b(?![\\s-]+" + NP_SIMPLY_IDIOM + "\\b)" +
      // X must hold a word character (#532): a masked HTML comment leaves only blanks.
      "(?=[^,;:.!?\\u2014\\u2013]{0,160}?\\w)" +
      "(?!" + NP_CLAUSE_CHAR + "{0,160}" + NP_CORRELATIVE + ")",
      'gi'
    ),
  ];
  // Two frames pair when their starting sentences are at most this many
  // sentences apart: the same sentence, the next, or the one after.
  const NP_WINDOW_SENTENCES = 2;
  // A blank line in LF, CRLF, or CR-only text.
  const NP_PARAGRAPH_BREAK = /(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r|\n)/;

  // Reveals always flag. A contrast or a minimizer flags only when another
  // frame with different text (a distinct finding) starts nearby; minimizers
  // also flag when the text holds two or more of them. Pairing runs on every
  // raw match position, and only the output is deduplicated, so a repeated
  // frame earlier in the text cannot hide a later pair (#520). Every kept
  // position is recorded in highlightAt, so highlights use the matched spans
  // rather than every later occurrence of a short string. Sentence indexes come
  // from the same coarse splitter the highlight regions use.
  function negativeParallelismIssues(text, reveals, contrasts, minimizers = [], highlightAt = null) {
    const frames = [
      ...reveals.map((issue) => ({ issue, kind: 'reveal' })),
      ...contrasts.map((issue) => ({ issue, kind: 'contrast' })),
      ...minimizers.map((issue) => ({ issue, kind: 'minimizer' })),
    ];
    if (frames.length === 0) return [];
    const starts = splitSentenceSpans(text).map(([start]) => start);
    const sentenceOf = (index) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= index) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const sentences = frames.map((frame) => sentenceOf(frame.issue.index));
    // Paired frames must also share a paragraph: no blank line between them.
    const sameParagraph = (a, b) => !NP_PARAGRAPH_BREAK.test(text.slice(Math.min(a, b), Math.max(a, b)));
    const key = (issue) => issue.text.toLowerCase();
    const paired = (i) => frames.some((other, j) =>
      j !== i
      && key(other.issue) !== key(frames[i].issue)
      && Math.abs(sentences[j] - sentences[i]) <= NP_WINDOW_SENTENCES
      && sameParagraph(other.issue.index, frames[i].issue.index));
    const repeatedMinimizers = minimizers.length >= 2;
    const kept = frames
      .filter((frame, i) => frame.kind === 'reveal'
        || (frame.kind === 'minimizer' && repeatedMinimizers)
        || paired(i))
      .map((frame) => frame.issue)
      .sort((a, b) => a.index - b.index);
    const out = [];
    const firstByKey = new Map();
    for (const issue of kept) {
      const k = key(issue);
      const first = firstByKey.get(k);
      if (first) {
        if (highlightAt) highlightAt.get(first).push(issue.index);
        continue;
      }
      firstByKey.set(k, issue);
      if (highlightAt) highlightAt.set(issue, [issue.index]);
      out.push(issue);
    }
    return out;
  }

  // ─── Tradeoff-free promises (#506) ─────────────────────────────────
  // "Ship faster without sacrificing quality." A benefit with a denial of
  // cost that never says what the cost was or how it was avoided. Only
  // "sacrificing" and "compromising" are matched, and only before one of a
  // closed list of abstract qualities, so a concrete object ("without
  // compromising the confidentiality obligations in section 4") stays clean.
  // The quality noun must end its phrase: a following word has to be a
  // conjunction or preposition, so a listed noun that modifies a concrete
  // head ("security deposit", "control panel") does not match. "without
  // losing" and "without requiring" have too many literal uses (data,
  // downtime) and stay judgment-only.
  const TFP_QUALITY = "(?:quality|performance|security|flexibility|speed|control|accuracy|reliability)";
  const TFP_NEXT_OK = "(?:and|or|nor|of|for|in|on|at|as|to|by|from|with|while|when|whether|even|across|under|over|during|through|so|because|since)";
  // One line break counts as a space, so a hard-wrapped "security\ndeposit"
  // stays clean; a blank line ends the paragraph and the phrase.
  const TFP_GAP = "(?:[ \\t]+|[ \\t]*(?:\\r\\n|\\r|\\n)[ \\t]*)";
  const TRADEOFF_FREE_PROMISE = [
    new RegExp(
      "\\bwithout\\s+(?:sacrificing|compromising)\\s+(?:on\\s+)?(?:(?:the|its|your|their|our|any)\\s+)?" +
      TFP_QUALITY + "(?![\\w'\\u2019-])(?!" + TFP_GAP + "(?!" + TFP_NEXT_OK + "\\b)[a-z])",
      'gi'
    ),
  ];

  // ─── Trailing significance participle (#542) ───────────────────────
  // "The city opened a second rail line in 2019, highlighting its commitment
  // to sustainable growth." One participle clause tacked onto a fact to say
  // what the fact means. Swapping the participle ("showcasing" -> "showing")
  // leaves the shape. The match is the comma, one of a closed list of
  // participles, and an abstract significance noun within five words with no
  // clause punctuation between them. The noun must end its phrase, as for
  // tradeoff-free promises: "importance sampling", "role identifier" and
  // "legacy field" name a concrete head and stay clean. The noun is the test: "ensuring that two
  // workers never claim the same job", "closing the door quietly" and
  // "highlighting lines that contain the word error" name a concrete
  // consequence or action and never reach a listed noun. "ensuring" and
  // "fostering" are too often literal to list.
  const TSP_VERB = "(?:highlighting|underscoring|underlining|emphasi[sz]ing|reflecting|showcasing|symboli[sz]ing|signall?ing|showing|demonstrating|illustrating|providing" + TFP_GAP + "evidence" + TFP_GAP + "of)";
  const TSP_NOUN = "(?:commitment|importance|significance|influence|legacy|role|appeal|dedication)";
  // "reflecting on his role as captain", "showing no interest in the role",
  // "demonstrating how the role works" are literal, not significance glosses.
  const TSP_NOT_LITERAL = "(?!(?:on|upon|about|that|how|whether|what|why|when|where|no|little|any|not)\\b)";
  const TSP_WORD = "[^\\s,;:.!?()\\u2014\\u2013]+";
  const TRAILING_SIGNIFICANCE_PARTICIPLE = [
    new RegExp(
      "," + TFP_GAP + TSP_VERB + TFP_GAP + TSP_NOT_LITERAL + "(?:" + TSP_WORD + TFP_GAP + "){0,5}?" + TSP_NOUN +
      "(?![\\w'\\u2019-])(?!" + TFP_GAP + "(?!" + TFP_NEXT_OK + "\\b)[a-z])",
      'gi'
    ),
  ];

  // ─── "Less like X, more like Y" reframes (#507) ────────────────────
  // "Onboarding now feels less like a checklist and more like a guided tour."
  // The joined frame moves a thing from a plain category into a flattering
  // one without saying what changed. X is capped at 40 characters with no
  // clause punctuation or line break: the stock frame swaps two short
  // categories, and a longer X is usually a real argument. Both halves use
  // the same preposition (like / like, about / about, as / as), so "less
  // about the score and more like fans" is not the frame. Each gap is at most
  // three whitespace characters, so a long space run cannot make the scan
  // quadratic. Quoted speech is masked before matching. A real comparison
  // followed by its concrete difference ("less like teaching and more like
  // crowd control: forty students, one room, no aide") still matches; that
  // residue is accepted and left to the skill's judgment. No backreference:
  // the Vale port joins tokens, which would renumber a capture group.
  const LMR_X = "\\s{1,3}[^,.;:!?\\n]{1,40}?,?\\s{1,3}(?:and|but)\\s{1,3}more\\s{1,3}";
  const LESS_MORE_REFRAME = [
    new RegExp("\\bless\\s{1,3}(?:like" + LMR_X + "like|about" + LMR_X + "about|as" + LMR_X + "as)\\b", 'gi'),
  ];

  // ─── Dev-blog boilerplate ──────────────────────────────────────────
  // Stock simplicity slogans from developer marketing. Adapted from
  // Simon Willison's LLM cliché highlighter.
  const DEV_BLOG_BOILERPLATE = [
    // Separators inside "out of the box": ASCII hyphen or whitespace, plus the
    // Unicode hyphens U+2010 and U+2011 and the en dash U+2013 that editors
    // and autocorrect substitute for a hyphen (#140). The em dash and U+2015
    // mark a break ("…works out—of the box office take…"), not a compound, and
    // U+2012 is a figure dash for digit groups, so those stay excluded.
    /\bit\s+just\s+works\b(?!\s+out\b(?![-\s‐‑–]+of[-\s‐‑–]+the[-\s‐‑–]+box\b))/gi,
    /\bzero[-\s]config(?:uration)?\b/gi,
    /\bsane\s+defaults\b/gi,
    /\b(?:hold|fit|fits|holds)\s+in\s+your\s+head\b/gi,
  ];

  // Function words whose presence MID-title marks the AI section-header shape.
  // Word-anchored: without \b the "A" alternative matches inside any word and
  // the guard silently degrades to "four tokens".
  const FUNCTION_WORD = /\b(?:And|Or|Of|The|In|For|To|A|An)\b/;

  // Must accept exactly what TITLE_CASE_HEADER accepts, or the prefix survives
  // into the token count and reintroduces the ##-as-token bug.
  const MD_HEADING_PREFIX = /^#{1,6}[ \t]+/;

  // A fenced code block opened on a list item's own line (#481), read
  // fail-closed. CommonMark's block structure is not modelled here; only one
  // unambiguous shape is recognized, and any document with a construct that
  // could change how that shape renders gets no list-item fences at all, so
  // every pass reads it exactly as it did before #481.
  //
  // The shape: an opener line of 0-3 spaces, a bullet ("-", "*", "+") or
  // ordered marker ("1." / "1)", up to nine digits), 1-4 spaces, then a
  // backtick or tilde run (a backtick fence's info string may not hold a
  // backtick). It is the first line of the text, follows a blank line, follows
  // another item line of the same simple list: the same indent and
  // the same marker (bullet character, or ordered delimiter), in a run of
  // item lines that itself began at the start of the text or after a blank
  // line (a deeply nested item-shaped line, four or more columns of spaces
  // inside an open parent item and 0-3 columns past that parent's content
  // column, stays in the parent list rather than breaking its run), follows an ATX heading (0-3 spaces, 1-6 "#" characters, then a
  // space or line end; CommonMark terminates an ATX heading on its own line,
  // so a list on the next line interrupts nothing), follows indented code:
  // a line of four or more columns of spaces
  // then text, in a run that itself began at the start of the text or after a
  // blank line, which CommonMark ends at the opener (a list there needs no
  // "1." to interrupt, because the block it interrupts is code), or interrupts
  // a top-level paragraph (CommonMark 5.2: a bullet "-", "*", "+" or ordered
  // "1."/"1)" marker with non-empty content may interrupt a paragraph; blocks
  // containing a line that opens with 0-3 spaces and "[" stay refused as a
  // conservative scope limit around link-reference-shaped lines). The item's
  // content column is the end of those spaces. Body lines
  // are blank or indented to at least that column; the closer is a run of
  // the same character, at least as long, indented at most three columns
  // past it, with only spaces and tabs after.
  //
  // Refusal (no list-item fences anywhere): NEL or any tab character; any line
  // where U+2028/U+2029/U+FEFF changes blank, list-marker, or indented-code
  // checks under JS ".trim()"/"\s" versus CommonMark; and, outside accepted
  // list-item fence bodies, top-level fences, standalone complete single-line
  // HTML comments, and standalone well-formed ignore-marker pairs, any "<"
  // (HTML, including inline, multiline, malformed, 4+-space indented, or
  // non-blank-bounded comments and tags that the ignore scan skips across
  // lines), a line of only "-",
  // "=", "*", "_", spaces and tabs (a Setext underline, thematic break,
  // frontmatter delimiter or empty item), any line that looks like a fence
  // line, at any indent, other than a top-level fence line at column 0: a
  // fence run, or one or more list markers and spaces before a fence run
  // (an opener the scan declines for any reason may still open a fence in
  // CommonMark, and its body may hold what looks like another opener; an
  // indented run may sit inside an item or in indented code), a top-level
  // backtick fence line whose info string holds a backtick (the passes read
  // that line differently), any line where stripping zero-width characters
  // would create or alter a fence opener/closer, refusal line, line-start
  // Markdown construct (ATX heading, list marker, blockquote, 4-space indented
  // code, table delimiter, or link-reference definition), inline backtick or
  // backslash-escape boundary, or ambiguous separator line, and a top-level
  // fence closer followed by non-ASCII
  // whitespace when a later ignore-marker line appears in the document
  // (findIgnoreMarkers closes on trim() === '' while other passes require
  // ASCII spaces or tabs, so they can only disagree when an ignore marker
  // follows that line). Inside an accepted list-item fence body
  // these lines are code, as CommonMark reads them, so they do not refuse. A
  // standalone single-line HTML comment ("^ {0,3}<!--[^<>]*--> *$", not an
  // ignore marker) or a standalone paired ignore-start/ignore-end block (no
  // "<", underline-only, or fence-like lines in its body) is accepted only
  // when bounded on both sides by start/end of text or an ordinary blank line.
  // A list-item opener whose closer
  // does not come before the item ends refuses too, and so does a closer
  // followed by a line that is neither blank nor a list item's line (later
  // passes would read that line differently once the fence is blanked).
  //
  // analyzeText() runs the scan once, on the input as given (before
  // normalizeText() strips zero-width characters, so a line holding only
  // U+200B or another stripped zero-width character is never read as blank
  // when deciding where a list item ends), and also refuses any input that a
  // preprocessing pass would change other than by same-length masking, plain
  // mode's CRLF-to-LF line-ending conversion, or zero-width removal: a line
  // that starts with ">" after any whitespace (blockquote masking), or
  // non-zero-width normalizeText() rewrites (homoglyphs and *roleplay*
  // markers, including potential *roleplay* markers that quote, comment, or
  // ignore masking could expose in zero-width-bearing inputs). Inputs without
  // zero-width characters keep the exact pre-#501 decision and pass behavior;
  // same-length homoglyph swaps never invalidate remapped fence coordinates.
  // (Frontmatter opens with a "---" line, which the scan already
  // refuses.) Every pass then uses those same ranges (in input coordinates
  // before stripBlockquotes and throughout rendered-markdown before
  // normalizeText(), in post-blockquote coordinates after stripBlockquotes in
  // plain mode where blanked CRLF lines inside an accepted ignore region keep
  // their length because maskIgnoreRegions turns their "\r" into a space
  // first, and remapped through sourceMap after normalizeText() removes
  // zero-width characters), so the passes cannot disagree about where a
  // list-item fence is.
  const SIMPLE_LIST_FENCE_RE = /^( {0,3})([-*+]|\d{1,9}[.)])( {1,4})(`{3,}|~{3,})([\s\S]*)$/;
  const SIMPLE_ITEM_RE = /^( {0,3})([-*+]|\d{1,9}[.)])(?: |$)/;
  // An item-shaped line indented four or more columns: checked against the
  // open parent item's content column below (a deeply nested item).
  const DEEP_ITEM_RE = /^( {4,})([-*+]|\d{1,9}[.)])(?: |$)/;
  const TOP_FENCE_RE = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/;
  // A line that looks like a fence line: list markers and spaces, if any,
  // before a fence run, at any indent.
  const FENCE_LIKE_LINE_RE = /^ *(?:(?:[-*+]|\d{1,9}[.)]) +)*(?:`{3,}|~{3,})/;
  const COLUMN_ZERO_FENCE_RE = /^(?:`{3,}|~{3,})/;
  const LIST_FENCE_REFUSE_TEXT_RE = /[\t\u0085]/;
  const LIST_FENCE_REFUSE_LINE_RE = /<|^ {0,3}[-=*_](?:[ \t]*[-=*_])*[ \t]*$/;
  // U+2028/U+2029 and U+FEFF are ordinary characters in CommonMark, but JS
  // ".trim()" and "\s"/"\S" treat them as whitespace. Refuse lines where that
  // changes blank, list-marker, or indented-code detection across passes.
  const AMBIGUOUS_UNICODE_SEP_LINE_RE = /^ *[\u2028\u2029\uFEFF][ \u2028\u2029\uFEFF]*$|^ {0,3}(?:[-*+]|\d{1,9}[.)])[\u2028\u2029\uFEFF]|^ {4,}[\u2028\u2029\uFEFF]/;
  // CommonMark 2.1 ("Characters and lines") line endings: CRLF, LF, or bare CR
  // (never U+2028/U+2029).
  function splitCommonMarkLines(text) {
    const lines = [];
    const n = text.length;
    let start = 0;
    for (let i = 0; i < n; i += 1) {
      const ch = text[i];
      if (ch === '\n' || ch === '\r') {
        const crlf = ch === '\r' && i + 1 < n && text[i + 1] === '\n';
        lines.push({ start, end: i, next: crlf ? i + 2 : i + 1, crlf });
        if (crlf) i += 1;
        start = i + 1;
      }
    }
    lines.push({ start, end: n, next: n, crlf: false });
    return lines;
  }
  // An indented code line, per CommonMark 4.4: four or more columns of spaces,
  // then text. Tabs are refused for the whole input, so spaces alone decide it.
  const INDENTED_CODE_LINE_RE = /^ {4,}\S/;
  // An ATX heading line, per CommonMark 4.2: 0-3 spaces, 1-6 "#", then a space
  // or end of line (tabs are refused for the whole input).
  const ATX_HEADING_LINE_RE = /^ {0,3}#{1,6}(?: |$)/;
  // Structural line-start and inline-backtick signatures used only on lines
  // that contain zero-width characters, so normalizeText() cannot synthesize
  // headings, list markers, blockquotes, indented code, table delimiters,
  // link-reference definitions, or altered backtick/backslash-escape runs.
  const JS_LINE_SEP_RE = /[\u2028\u2029]/;
  const ATX_HEADING_SIG_RE = /^( {0,3})(#{1,6})(?:( )|(?![\uFEFF])([^\S\r\n])|$)/;
  const atxHeadingPartSig = (s) => {
    const m = ATX_HEADING_SIG_RE.exec(s);
    if (!m) return '';
    return `${m[1].length}:${m[2]}:${m[3] ? ' ' : m[4] ? 'u' : ''}`;
  };
  const atxHeadingSig = (s) => (
    JS_LINE_SEP_RE.test(s) ? s.split(JS_LINE_SEP_RE).map(atxHeadingPartSig).join('\n') : atxHeadingPartSig(s)
  );
  const LIST_MARKER_SIG_RE = /^([^\S\n\r\u2028\u2029]*)([-*+•]|\d+[.)])(?:(?![\uFEFF])[^\S\r\n]|$)/;
  const listMarkerPartSig = (s) => {
    const m = LIST_MARKER_SIG_RE.exec(s);
    return m ? `${m[1].length}:${m[2]}` : '';
  };
  const listMarkerSig = (s) => (
    JS_LINE_SEP_RE.test(s) ? s.split(JS_LINE_SEP_RE).map(listMarkerPartSig).join('\n') : listMarkerPartSig(s)
  );
  // Shared with maskMarkdownTables() so the list-fence scanner and table
  // masker agree on every delimiter row. Tested against the trimmed line
  // because adjacent `\s*` groups backtrack quadratically on long whitespace
  // runs (#235).
  const TABLE_DELIMITER_LINE_RE = /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?$/;
  const isTableDelimiterLine = (s) => {
    const candidate = s.trim();
    return candidate.includes('|') && candidate.includes('---') && TABLE_DELIMITER_LINE_RE.test(candidate);
  };
  const LINK_REF_DEF_LINE_RE = /^ {0,3}\[[^\]]+\]:[ \t]+\S/;
  function backtickRunSig(line) {
    let sig = '';
    let slashes = 0;
    for (let i = 0; i < line.length;) {
      const ch = line[i];
      if (ch === '\\') {
        slashes += 1;
        i += 1;
      } else if (ch === '`') {
        const start = i;
        while (i < line.length && line[i] === '`') i += 1;
        sig += `${slashes}:${i - start},`;
        slashes = 0;
      } else {
        slashes = 0;
        i += 1;
      }
    }
    return sig;
  }
  // List markers permitted to interrupt a paragraph per CommonMark 5.2: any
  // bullet or an ordered list starting at 1 (including leading zeros).
  const CAN_INTERRUPT_PARAGRAPH_RE = /^(?:[-*+]|0*1[.)])$/;
  // Shared with maskIgnoreRegions() and findIgnoreMarkers() so the list-fence
  // scanner and ignore pass agree on every ignore-marker line by construction.
  const IGNORE_MARKER_PRECHECK_RE = /avoid-ai-writing:ignore-/i;
  const IGNORE_MARKER_LINE_RE = /^ {0,3}<!--[ \t]*avoid-ai-writing:ignore-(start|end)[ \t]*-->[ \t]*$/i;
  // A complete single-line HTML comment at 0-3 spaces indent with no nested "<"
  // or ">" (excluding abbreviated "<!-->"/"<!--->", "--!>", multi-comment
  // lines, and tags inside the comment).
  const STANDALONE_HTML_COMMENT_RE = /^ {0,3}<!--[^<>]*--> *$/;
  const listFamily = (marker) => (/\d/.test(marker) ? marker[marker.length - 1] : marker);
  let simpleListCache = { text: null, result: null };

  // The list-item fences of `text` as
  // { raw, lf, lfLength, htmlComments, ignoredRegions }, where `raw` and `lf`
  // hold [{ start, end, closerStart }] in input and plain-mode
  // post-stripBlockquotes coordinates (end is the end of the closer line,
  // before its line break), empty arrays when there are none, or null when the
  // text is refused.
  function simpleListFences(text) {
    if (simpleListCache.text === text) return simpleListCache.result;
    const result = scanSimpleListFences(text);
    simpleListCache = { text, result };
    return result;
  }

  function scanSimpleListFences(text) {
    if (LIST_FENCE_REFUSE_TEXT_RE.test(text)) return null;
    const entries = splitCommonMarkLines(text);
    const starts = [];
    const lfStarts = [];
    let lfAt = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i];
      starts.push(e.start);
      lfStarts.push(lfAt);
      lfAt += (e.end - e.start) + (e.next - e.end) - (e.crlf ? 1 : 0);
    }
    const line = (i) => text.slice(entries[i].start, entries[i].end);
    let lastIgnoreMarkerLine = -1;
    if (IGNORE_MARKER_PRECHECK_RE.test(text)) {
      for (let j = entries.length - 1; j >= 0; j -= 1) {
        if (IGNORE_MARKER_LINE_RE.test(line(j))) {
          lastIgnoreMarkerLine = j;
          break;
        }
      }
    }
    const out = [];
    const lfOut = [];
    let top = null;
    let prevBlank = true;
    let ignoredCrCount = 0;
    let htmlComments = 0;
    let ignoredRegions = 0;
    // The simple list the previous line belongs to, while it is a run of
    // item lines that began at the start of the text or after a blank line.
    let run = null;
    // The previous line is an indented code line that starts or continues a
    // run beginning at the start of the text or after a blank line: the
    // "    echo hi" in "    echo hi\n2. ~~~". CommonMark ends indented code at
    // the first line indented under four columns, and the list that starts
    // there needs no "1." to interrupt, because the block it interrupts is
    // code. A four-space line that continues a paragraph is not code (it is
    // lazy continuation text, where only "1." may start a list), so the run
    // must begin at a blank line or the start of the text to count.
    let prevIndentedCode = false;
    // The indent of the line that began the current indented run, so the
    // opener below can tell real code from a four-space line that is only a
    // list item's own paragraph: inside "- item" the content column is two, so
    // "    text" is two columns past it and never reaches code indentation. A
    // deeper continuation line stays part of the same paragraph, so it must not
    // move this reading.
    let prevIndentedColumn = 0;
    // The content column of the list item most recently opened, 0 when no item
    // is open. An opener at or past this column sits inside that item, where an
    // ordered list needs "1." to interrupt a paragraph.
    let openItemContent = 0;
    // The previous line is an ATX heading, which always ends on its own line
    // in CommonMark, so a bullet or ordered item on the next line starts a
    // list without needing a blank line or "1.".
    let prevAtxHeading = false;
    // The previous line is an unindented or paragraph-continuing prose line
    // (not blank, list item, tracked indented code, ATX heading, comment, or
    // fence, with no open list item). This is also true for a 4-space line
    // directly after an ATX heading or closed top-level fence (which CommonMark
    // reads as indented code, where a bullet or "1."/"1)" opener is likewise
    // valid), so future changes must not assume this flag means strictly
    // paragraph-only. Any block with a "^ {0,3}[" line sets paraHasBracketStart
    // and stays refused as a conservative scope limit.
    let prevParagraph = false;
    let paraHasBracketStart = false;
    for (let i = 0; i < entries.length; i += 1) {
      const l = line(i);
      // A line at column 0 leaves every open item behind: whatever follows is
      // no longer inside that container's content column.
      if (l.length > 0 && l[0] !== ' ') openItemContent = 0;
      if (top) {
        const c = TOP_FENCE_RE.exec(l);
        if (c && c[1][0] === top.char && c[1].length >= top.len) {
          if (/^[ \t]*$/.test(c[2])) top = null;
          else if (i < lastIgnoreMarkerLine && c[2].trim() === '') return null;
        }
        if (top && ZERO_WIDTH_RE.test(l)) {
          // Removing zero-width characters in normalizeText() must not turn a
          // non-closing body line into a closer in topLevelFenceRanges().
          const sc = TOP_FENCE_RE.exec(l.replace(ZERO_WIDTH_GLOBAL_RE, ''));
          if (sc && sc[1][0] === top.char && sc[1].length >= top.len && /^[ \t]*$/.test(sc[2])) return null;
        }
        prevBlank = false;
        run = null;
        prevIndentedCode = false;
        prevAtxHeading = false;
        prevParagraph = false;
        paraHasBracketStart = false;
        continue;
      }
      const op = SIMPLE_LIST_FENCE_RE.exec(l);
      if (op && !(op[4][0] === '`' && op[5].includes('`'))) {
        const [, indent, marker, spaces, fenceRun] = op;
        const family = listFamily(marker);
        // The opener sits inside an open item and the line before it was that
        // item's own paragraph rather than code: the marker can only continue
        // the paragraph, because an ordered list needs "1." to interrupt one.
        // A marker that dedents out of the item starts a new list and is
        // unaffected.
        const itemProsePredecessor = prevIndentedCode && openItemContent > 0
          && indent.length >= openItemContent && prevIndentedColumn < openItemContent + 4;
        const interruptsParagraph = prevParagraph && !paraHasBracketStart
          && CAN_INTERRUPT_PARAGRAPH_RE.test(marker);
        if (!itemProsePredecessor
          && (prevBlank || prevIndentedCode || prevAtxHeading || interruptsParagraph
            || (run && run.indent === indent.length && run.family === family))) {
          if (ZERO_WIDTH_RE.test(l)) {
            const sop = SIMPLE_LIST_FENCE_RE.exec(l.replace(ZERO_WIDTH_GLOBAL_RE, ''));
            if (!sop || sop[4] !== fenceRun) return null;
          }
          const content = indent.length + marker.length + spaces.length;
          let close = -1;
          for (let j = i + 1; j < entries.length; j += 1) {
            const b = line(j);
            if (/^ *$/.test(b)) continue;
            const width = /^ */.exec(b)[0].length;
            if (width < content) return null;
            const c = /^ *(`{3,}|~{3,})[ \t]*$/.exec(b);
            if (c && width <= content + 3 && c[1][0] === fenceRun[0] && c[1].length >= fenceRun.length) { close = j; break; }
          }
          if (close === -1) return null;
          if (close + 1 < entries.length && !/^ *$/.test(line(close + 1)) && !SIMPLE_ITEM_RE.test(line(close + 1))) return null;
          const closeLen = line(close).length;
          out.push({ start: starts[i], end: starts[close] + closeLen, closerStart: starts[close] });
          lfOut.push({
            start: lfStarts[i] + ignoredCrCount,
            end: lfStarts[close] + ignoredCrCount + closeLen,
            closerStart: lfStarts[close] + ignoredCrCount,
          });
          run = { indent: indent.length, family };
          openItemContent = content;
          prevBlank = false;
          prevIndentedCode = false;
          prevAtxHeading = false;
          prevParagraph = false;
          paraHasBracketStart = false;
          i = close;
          continue;
        }
      }
      const ignore = IGNORE_MARKER_LINE_RE.exec(l);
      if (ignore) {
        if (ignore[1].toLowerCase() !== 'start' || !prevBlank) return null;
        let close = -1;
        let regionCr = entries[i].crlf ? 1 : 0;
        for (let j = i + 1; j < entries.length; j += 1) {
          const b = line(j);
          const endMarker = IGNORE_MARKER_LINE_RE.exec(b);
          if (endMarker) {
            if (endMarker[1].toLowerCase() !== 'end') return null;
            close = j;
            break;
          }
          if (LIST_FENCE_REFUSE_LINE_RE.test(b) || AMBIGUOUS_UNICODE_SEP_LINE_RE.test(b) || FENCE_LIKE_LINE_RE.test(b)) return null;
          if (entries[j].crlf) regionCr += 1;
        }
        if (close === -1) return null;
        if (close + 1 < entries.length && !/^ *$/.test(line(close + 1))) return null;
        ignoredCrCount += regionCr;
        ignoredRegions += 1;
        run = null;
        prevBlank = false;
        prevIndentedCode = false;
        prevAtxHeading = false;
        prevParagraph = false;
        paraHasBracketStart = false;
        i = close;
        continue;
      }
      if (STANDALONE_HTML_COMMENT_RE.test(l)) {
        if (!prevBlank || (i + 1 < entries.length && !/^ *$/.test(line(i + 1)))) return null;
        if (ZERO_WIDTH_RE.test(l)) {
          const strippedComment = l.replace(ZERO_WIDTH_GLOBAL_RE, '');
          if (IGNORE_MARKER_LINE_RE.test(strippedComment)) return null;
          if (l.includes('`') && backtickRunSig(l) !== backtickRunSig(strippedComment)) return null;
        }
        htmlComments += 1;
        run = null;
        prevBlank = false;
        prevIndentedCode = false;
        prevAtxHeading = false;
        prevParagraph = false;
        paraHasBracketStart = false;
        continue;
      }
      if (LIST_FENCE_REFUSE_LINE_RE.test(l) || AMBIGUOUS_UNICODE_SEP_LINE_RE.test(l)) return null;
      if (FENCE_LIKE_LINE_RE.test(l) && !COLUMN_ZERO_FENCE_RE.test(l)) return null;
      const stripped = ZERO_WIDTH_RE.test(l) ? l.replace(ZERO_WIDTH_GLOBAL_RE, '') : l;
      if (stripped !== l) {
        if (
          LIST_FENCE_REFUSE_LINE_RE.test(stripped)
          || AMBIGUOUS_UNICODE_SEP_LINE_RE.test(stripped)
          || (!COLUMN_ZERO_FENCE_RE.test(l) && FENCE_LIKE_LINE_RE.test(stripped))
          || /^[^\S\r\n]*>/.test(stripped)
          || /(?:^|[\u2028\u2029]) {0,3}#{1,6}\uFEFF/.test(l)
          || atxHeadingSig(l) !== atxHeadingSig(stripped)
          || listMarkerSig(l) !== listMarkerSig(stripped)
          || (INDENTED_CODE_LINE_RE.test(stripped) && !INDENTED_CODE_LINE_RE.test(l))
          || (isTableDelimiterLine(stripped) && !isTableDelimiterLine(l))
          || (LINK_REF_DEF_LINE_RE.test(stripped) && !LINK_REF_DEF_LINE_RE.test(l))
          || (l.includes('`') && backtickRunSig(l) !== backtickRunSig(stripped))
        ) return null;
      }
      const f = TOP_FENCE_RE.exec(l);
      if (f) {
        if (f[1][0] === '`' && f[2].includes('`')) return null;
        if (stripped !== l) {
          const sf = TOP_FENCE_RE.exec(stripped);
          if (!sf || sf[1] !== f[1]) return null;
        }
        top = { char: f[1][0], len: f[1].length };
        prevBlank = false;
        run = null;
        prevIndentedCode = false;
        prevAtxHeading = false;
        prevParagraph = false;
        paraHasBracketStart = false;
        continue;
      }
      const blank = /^ *$/.test(l);
      const item = blank ? null : SIMPLE_ITEM_RE.exec(l);
      let itemStartsBlock = false;
      if (item) {
        const family = listFamily(item[2]);
        const itemInterruptsPara = prevParagraph && !paraHasBracketStart
          && CAN_INTERRUPT_PARAGRAPH_RE.test(item[2]) && /[^ ]/.test(l.slice(item[0].length));
        if (prevParagraph && !itemInterruptsPara) {
          // CommonMark 5.2: a non-1 ordered marker or empty item cannot
          // interrupt a paragraph, so the line continues the paragraph rather
          // than opening a list item. When paraHasBracketStart is set, keep
          // the bracket-led paragraph state intact across item-shaped lines so
          // a subsequent line cannot clear the scope guard without a blank line.
          run = null;
        } else {
          itemStartsBlock = true;
          run = prevBlank || prevAtxHeading || itemInterruptsPara
            || (run && run.indent === item[1].length && run.family === family)
            ? { indent: item[1].length, family } : null;
          openItemContent = item[0].length;
        }
      } else {
        const nested = blank ? null : DEEP_ITEM_RE.exec(l);
        if (nested && openItemContent > 0
          && nested[1].length >= openItemContent && nested[1].length < openItemContent + 4) {
          itemStartsBlock = true;
        } else {
          run = null;
        }
      }
      // An indented code line: four or more columns of spaces, then text, in a
      // run that starts at the start of the text or after a blank line. A run
      // directly after a closed top-level fence stays refused as a scope limit
      // rather than a CommonMark reading.
      const continuingCodeRun = prevIndentedCode;
      prevIndentedCode = !blank && INDENTED_CODE_LINE_RE.test(l) && (prevBlank || prevIndentedCode);
      if (prevIndentedCode && !continuingCodeRun) {
        prevIndentedColumn = /^ */.exec(l)[0].length;
      }
      const atxHeading = !blank && ATX_HEADING_LINE_RE.test(l);
      if (atxHeading && /^ */.exec(l)[0].length < openItemContent) {
        openItemContent = 0;
      }
      prevAtxHeading = atxHeading;
      const isParaLine = !blank && !itemStartsBlock && !prevIndentedCode && !atxHeading && openItemContent === 0;
      if (isParaLine) {
        if (!prevParagraph) paraHasBracketStart = /^ {0,3}\[/.test(l);
        else if (/^ {0,3}\[/.test(l)) paraHasBracketStart = true;
      } else {
        paraHasBracketStart = false;
      }
      prevParagraph = isParaLine;
      prevBlank = blank;
    }
    return {
      raw: out,
      lf: lfOut,
      lfLength: lfAt + ignoredCrCount,
      htmlComments,
      ignoredRegions,
    };
  }

  // Set by analyzeText() from the caller's input: the list-item fences every
  // pass uses, and the length they are valid for. Passes before
  // stripBlockquotes (and every pass in rendered-markdown before
  // normalizeText()) keep input.length; in plain mode stripBlockquotes turns
  // remaining CRLF breaks into LF without stripping lines on an accepted input,
  // so analyzeText() switches to the precomputed post-blockquote ranges there;
  // after normalizeText() removes zero-width characters,
  // syncNormalizedListFences() remaps the input ranges through sourceMap. A
  // pass on text of another length reads no list-item fences.
  let inputHasZeroWidth = false;
  let inputRawListFences = [];
  let inputListFences = [];
  let inputListLength = -1;
  let inputLfListFences = [];
  let inputLfListLength = -1;
  let inputExpectedComments = 0;
  let inputExpectedIgnored = 0;
  const listFencesIn = (text) => (text.length === inputListLength ? inputListFences : []);
  // Conservative precheck for zero-width-bearing inputs: matches any *verb...*
  // span that could trigger ROLEPLAY_MARKER_RE after quote, comment, or ignore
  // masking blanks an earlier or interior asterisk (e.g. `"*" *no\u200Bds*`).
  // Uses `gu` for code-point span length (matching ROLEPLAY_MARKER_RE) and
  // tests each slice with ROLEPLAY_VERBS_RE (`i`, not `iu`) so word boundaries
  // before Unicode case-folding characters such as U+017F / U+212A match
  // normalizeText() exactly.
  const ROLEPLAY_STAR_RE = /(?<!\*)\*(?=([^\n]{1,80})\*(?!\*))/gu;
  function hasPotentialRoleplay(text) {
    ROLEPLAY_STAR_RE.lastIndex = 0;
    let m;
    while ((m = ROLEPLAY_STAR_RE.exec(text)) !== null) {
      if (ROLEPLAY_VERBS_RE.test(m[1])) return true;
    }
    return false;
  }
  function hasNonZeroWidthNormalization(input) {
    const hasStar = input.includes('*');
    if (!HOMOGLYPH_RE.test(input) && !hasStar) return false;
    const { text, flags } = normalizeText(input);
    return flags.homoglyph > 0 || flags.roleplay > 0 || (hasStar && hasPotentialRoleplay(text));
  }
  function decideListFences(input) {
    const hasZeroWidth = ZERO_WIDTH_RE.test(input);
    const lists = simpleListFences(input);
    const refused = lists === null
      || /(?:^|[\r\n])[^\S\r\n]*>/.test(input)
      || (hasZeroWidth ? hasNonZeroWidthNormalization(input) : normalizeText(input).text !== input);
    inputHasZeroWidth = !refused && hasZeroWidth;
    inputRawListFences = refused ? [] : lists.raw;
    inputListFences = inputRawListFences;
    inputListLength = refused ? -1 : input.length;
    inputLfListFences = refused ? [] : lists.lf;
    inputLfListLength = refused ? -1 : lists.lfLength;
    inputExpectedComments = refused ? 0 : lists.htmlComments;
    inputExpectedIgnored = refused ? 0 : lists.ignoredRegions;
  }
  function syncListFences(text, sourceMode, {
    ignoredRegions,
    maskedFrontmatter,
    maskedHtmlComments,
    quotedLines,
  }) {
    const expectedComments = sourceMode === 'rendered-markdown' ? inputExpectedComments : 0;
    const expected = maskedFrontmatter === 0
      && quotedLines === 0
      && ignoredRegions === inputExpectedIgnored
      && maskedHtmlComments === expectedComments;
    if (!expected) {
      inputHasZeroWidth = false;
      inputRawListFences = [];
      inputListFences = [];
      inputListLength = -1;
      return;
    }
    if (sourceMode !== 'rendered-markdown') {
      if (text.length === inputLfListLength) {
        inputListFences = inputLfListFences;
        inputListLength = inputLfListLength;
      } else {
        inputHasZeroWidth = false;
        inputRawListFences = [];
        inputListFences = [];
        inputListLength = -1;
      }
    }
  }
  function syncNormalizedListFences(text, sourceMap, normFlags) {
    if (!inputHasZeroWidth || inputListLength === -1) return;
    if (normFlags.roleplay > 0) {
      inputHasZeroWidth = false;
      inputRawListFences = [];
      inputListFences = [];
      inputListLength = -1;
      return;
    }
    if (text.length === inputListLength) return;
    if (inputRawListFences.length === 0) {
      inputListLength = text.length;
      return;
    }
    const mapped = [];
    let k = 0;
    const n = sourceMap.length;
    for (const r of inputRawListFences) {
      while (k < n && sourceMap[k] < r.start) k += 1;
      if (k >= n || sourceMap[k] !== r.start) {
        inputHasZeroWidth = false;
        inputRawListFences = [];
        inputListFences = [];
        inputListLength = -1;
        return;
      }
      const start = k;
      while (k < n && sourceMap[k] < r.closerStart) k += 1;
      if (k >= n || sourceMap[k] !== r.closerStart) {
        inputHasZeroWidth = false;
        inputRawListFences = [];
        inputListFences = [];
        inputListLength = -1;
        return;
      }
      const closerStart = k;
      const last = r.end - 1;
      while (k < n && sourceMap[k] < last) k += 1;
      if (k >= n || sourceMap[k] !== last) {
        inputHasZeroWidth = false;
        inputRawListFences = [];
        inputListFences = [];
        inputListLength = -1;
        return;
      }
      mapped.push({ start, end: k + 1, closerStart });
    }
    inputListFences = mapped;
    inputListLength = text.length;
  }

  // HTML blocks (#501), CommonMark 4.6 start and end conditions 1-6. Inside
  // one, a line such as "~~~" is raw HTML text and opens no fence. A null end
  // is a blank line, so a fence after a blank line inside <details> is still a
  // fence.
  // Whitespace is a space or tab only: a no-break space ends no tag name.
  const HTML_CODE_END_RE = /<\/(?:script|pre|textarea|style)>/i;
  const HTML_BLOCK_TYPES = [
    [/^<(?:script|pre|textarea|style)(?:[ \t]|>|$)/i, HTML_CODE_END_RE],
    [/^<!--/, '-->'],
    [/^<\?/, '?>'],
    [/^<![A-Za-z]/, '>'],
    [/^<!\[CDATA\[/, ']]>'],
    [/^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[ \t]|\/?>|$)/i, null],
  ];
  // Condition 7: any other complete tag alone on its line. It cannot interrupt
  // a paragraph, so it counts only at the start or after a
  // blank line, a heading, a thematic break, a closed fence or an HTML block.
  const HTML_LONE_TAG_RE = /^<(?:[a-z][a-z0-9-]*(?:[ \t]+[a-z_:][a-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?|\/[a-z][a-z0-9-]*[ \t]*)>[ \t]*$/i;
  const LIST_ITEM_LINE_RE = /^[ \t>]*(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;
  // An ATX heading or a thematic break (or "---" heading underline). No
  // paragraph is open after one.
  const HEADING_OR_BREAK_RE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$)/;
  const endsHtmlBlock = (line, end) => {
    if (end === null) return /^[ \t]*$/.test(line);
    return typeof end === 'string' ? line.includes(end) : end.test(line);
  };
  const FENCE_LINE_RE = /^[ \t]{0,3}(`{3,}|~{3,})([\s\S]*)$/;
  const opensFence = (m) => !(m[1][0] === '`' && m[2].includes('`'));
  const closesFence = (m, open) => m[1][0] === open.char && m[1].length >= open.len && /^[ \t]*$/.test(m[2]);

  // The [start, end) ranges of `text` where a fence line opens nothing: in each
  // HTML block, from the first fence line that has no closer in that block to
  // the end of the block. A fence that opens and closes inside one block stays
  // masked: it hides nothing past the block, and what it holds is usually code.
  // Initial frontmatter is metadata, as findIgnoreMarkers() reads it, so a tag
  // in it starts no block. With `skipComments`, a fence line inside a comment
  // in a block is not read as one: those passes blank or skip the comment. Only
  // a comment that starts its line counts, since a "<!--" later in a line may be
  // inside code.
  function inertFenceRanges(text, skipComments) {
    const ranges = [];
    if (!/(?:^|[\r\n]) {0,3}<[!?/a-z]/i.test(text)) return ranges;
    const frontmatter = initialFrontmatterRange(text);
    let open = null;
    let block = null;
    let inComment = false;
    let previousBlank = true;
    let paragraphEnded = false;
    // Whether a list item may still be open. Unindented text after a blank
    // line, or an unindented heading, fence or HTML block, is outside every list
    // item. Lines inside a top-level fence or HTML block open none.
    let maybeInList = false;
    for (const entry of splitCommonMarkLines(text)) {
      if (frontmatter && entry.start < frontmatter.end) continue;
      const line = text.slice(entry.start, entry.end);
      const headingOrBreak = HEADING_OR_BREAK_RE.test(line);
      if (!(open && open.topLevel) && !(block && block.topLevel)) {
        if (LIST_ITEM_LINE_RE.test(line) && !headingOrBreak) maybeInList = true;
        else if ((previousBlank || headingOrBreak) && /^[^ \t]/.test(line)) maybeInList = false;
      }
      if (!block && !open) {
        const [indent] = /^ {0,3}(?=<|$)/.exec(line) || [];
        const tag = indent === undefined ? '' : line.slice(indent.length);
        let type = tag ? HTML_BLOCK_TYPES.find(([start]) => start.test(tag)) : null;
        const topLevel = indent === '' || !maybeInList;
        if (!type && topLevel && (previousBlank || paragraphEnded) && HTML_LONE_TAG_RE.test(tag)) type = [null, null];
        // An indented start that may belong to a list item is only tracked: its
        // fences keep their usual reading, and a tag inside it does not start a
        // block of its own.
        if (type) block = { end: type[1], topLevel };
        if (type && indent === '') maybeInList = false;
      }
      previousBlank = /^[ \t]*$/.test(line);
      paragraphEnded = headingOrBreak;
      const commented = inComment;
      if (skipComments && block && !open) {
        let at = 0;
        if (!inComment) at = /^ {0,3}(?=<!--)/.test(line) ? line.indexOf('<') : line.length;
        while (at < line.length) {
          if (inComment) {
            const close = line.indexOf('-->', at);
            if (close === -1) break;
            inComment = false;
            at = close + 3;
          }
          while (line[at] === ' ') at += 1;
          if (!line.startsWith('<!--', at)) break;
          inComment = true;
          at += 2;
        }
      }
      const m = commented ? null : FENCE_LINE_RE.exec(line);
      if (m && open) {
        if (closesFence(m, open)) {
          open = null;
          paragraphEnded = true;
        }
      } else if (m && opensFence(m)) {
        if (/^[`~]/.test(line)) maybeInList = false;
        open = { char: m[1][0], len: m[1].length, start: entry.start, topLevel: !maybeInList };
      }
      if (block && endsHtmlBlock(line, block.end)) {
        if (open && block.topLevel) {
          ranges.push([open.start, entry.end]);
          open = null;
        }
        block = null;
        paragraphEnded = true;
        inComment = false;
      }
    }
    if (block && block.topLevel && open) ranges.push([open.start, text.length]);
    return ranges;
  }

  // Set by analyzeText(), in the caller's coordinates. Later passes blank or
  // drop comments, quotes and ignore regions, and a blanked line would look
  // like the blank line that ends a block, so they map back to the source
  // instead of finding the blocks again.
  let inputInertFences = [];
  let workingSourceMap = null;

  // Whether a fence line at a source offset is inert. Call with ascending
  // offsets: the cursor only moves forward.
  function inertFenceTest() {
    let i = 0;
    return (offset) => {
      while (i < inputInertFences.length && inputInertFences[i][1] <= offset) i += 1;
      return i < inputInertFences.length && offset >= inputInertFences[i][0];
    };
  }

  // The input with each ignored line that held text replaced by filler, so
  // markup in an ignore region opens no block and its text still is not blank.
  function fillIgnored(input, masked) {
    let out = '';
    for (let i = 0; i < input.length; i += 1) {
      out += masked[i] === ' ' && !/[ \t]/.test(input[i]) ? 'x' : masked[i];
    }
    return out;
  }

  // Main's fence ranges plus the list-item fences: main's pass reads the
  // text with the list-item fences blanked, so their lines open nothing.
  function fenceRanges(text) {
    const lists = listFencesIn(text);
    if (lists.length === 0) return topLevelFenceRanges(text);
    const chars = text.split('');
    for (const r of lists) blankRange(chars, r.start, r.end);
    return topLevelFenceRanges(chars.join(''))
      .concat(lists.map((r) => [r.start, r.end]))
      .sort((a, b) => a[0] - b[0]);
  }

  /** Byte ranges covered by fenced code blocks, computed once per scan.
   *
   * A document that documents Markdown is the normal case for this rule -- a
   * fenced `## Heading` example is illustration, not the author's own section
   * header, and flagging it makes every docs page flag itself.
   *
   * This tracks the opening delimiter instead of counting them, because a
   * parity count is wrong on the very case the rule exists for. CommonMark
   * closes a fence only on the same character at the same length or longer, so
   * a four-backtick fence wrapping a three-backtick example -- exactly how you
   * document fences -- nests in practice, and counting delimiters inverts on
   * it. Up to three spaces of indent are legal. An unclosed fence runs to end
   * of document, matching how renderers treat it.
   *
   * Computed once per scan rather than rescanned per hit: the previous version
   * sliced the whole document for every candidate, which is quadratic on a
   * heading-dense file. */
  function topLevelFenceRanges(text) {
    const ranges = [];
    const inert = inertFenceTest();
    let open = null;
    for (const entry of splitCommonMarkLines(text)) {
      const m = FENCE_LINE_RE.exec(text.slice(entry.start, entry.end));
      if (!m) continue;
      const marker = m[1];
      if (!open) {
        // A backtick fence's info string cannot contain a backtick
        // (CommonMark 4.5), so "```npm install``` is ..." is inline code.
        if (!opensFence(m)) continue;
        const at = entry.start + m[0].indexOf(marker);
        if (inert(workingSourceMap ? workingSourceMap[at] : at)) continue;
        open = { char: marker[0], len: marker.length, start: entry.start };
      } else if (closesFence(m, open)) {
        ranges.push([open.start, entry.end]);
        open = null;
      }
    }
    if (open) ranges.push([open.start, text.length]);

    return ranges;
  }

  function inFenceRange(ranges, index) {
    return typeof index === 'number' && ranges.some(([a, b]) => index >= a && index < b);
  }

  function blankRange(chars, start, end) {
    for (let i = start; i < end && i < chars.length; i += 1) {
      if (chars[i] !== '\n') chars[i] = ' ';
    }
  }

  function inlineCodeRanges(text) {
    const runs = [];
    for (let i = 0; i < text.length;) {
      if (text[i] === '\n' || text[i] === '\r') {
        runs.push(null);
        i += 1;
        continue;
      }
      if (text[i] !== '`') {
        i += 1;
        continue;
      }
      const start = i;
      while (i < text.length && text[i] === '`') i += 1;
      // CommonMark 2.4/6.1: a backslash escapes the run's first backtick, so it
      // cannot open a span (the rest of the run still can). Inside a span a
      // backslash is literal, so an escaped run still closes one.
      let slashes = 0;
      for (let j = start - 1; j >= 0 && text[j] === '\\'; j -= 1) slashes += 1;
      runs.push({ start, end: i, length: i - start, escaped: slashes % 2 === 1 });
    }

    const ranges = [];
    let lineStart = 0;
    while (lineStart < runs.length) {
      let lineEnd = runs.indexOf(null, lineStart);
      if (lineEnd === -1) lineEnd = runs.length;
      const nextByLength = new Map();
      const nextSame = new Array(lineEnd - lineStart);
      // An escaped opener looks for a run one backtick shorter; index it in the
      // same backward pass so the scan stays linear.
      const nextShorter = new Array(lineEnd - lineStart);
      for (let i = lineEnd - 1; i >= lineStart; i -= 1) {
        nextSame[i - lineStart] = nextByLength.get(runs[i].length);
        if (runs[i].escaped) nextShorter[i - lineStart] = nextByLength.get(runs[i].length - 1);
        nextByLength.set(runs[i].length, i);
      }
      for (let i = lineStart; i < lineEnd;) {
        let open = runs[i].start;
        let close = nextSame[i - lineStart];
        if (runs[i].escaped) {
          open += 1;
          close = nextShorter[i - lineStart];
        }
        if (close === undefined) {
          i += 1;
          continue;
        }
        ranges.push([open, runs[close].end]);
        i = close + 1;
      }
      lineStart = lineEnd + 1;
    }
    return ranges;
  }

  // Copy of the text with fenced blocks and inline code spans blanked out.
  // Index-preserving: each masked character becomes a space and newlines are
  // kept, so offsets into the result still address the same position in the
  // original. For rules where a character inside code is something the author
  // is quoting rather than using — a `#fff` in a CSS sample is not a tag.
  // Fences are blanked first so their backticks cannot pair with a later
  // inline span and swallow the prose between them.
  function maskCode(text) {
    const chars = text.split('');
    for (const [a, b] of fenceRanges(text)) blankRange(chars, a, b);
    // Indented code blocks are deliberately NOT masked. Four spaces is a code
    // block only at top level; under a list marker it is a paragraph
    // continuation, so blanking it silences real tag blocks. #90 reports
    // fences and inline spans, and those are what this masks.
    const withoutFences = chars.join('');
    for (const [start, end] of inlineCodeRanges(withoutFences)) blankRange(chars, start, end);
    return chars.join('');
  }

  function initialFrontmatterRange(text) {
    const lines = [];
    const lineRe = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
    let match;
    while ((match = lineRe.exec(text)) !== null && match[0]) {
      const body = match[0].replace(/(?:\r\n|\n|\r)$/, '');
      lines.push({ body, start: match.index, end: match.index + body.length });
    }

    if (lines.length < 3 || !/^---[ \t]*$/.test(lines[0].body.replace(/^\uFEFF/, ''))) return null;

    let closingLine = -1;
    for (let i = 1; i < lines.length; i += 1) {
      if (/^---[ \t]*$/.test(lines[i].body)) {
        closingLine = i;
        break;
      }
    }
    if (closingLine === -1) return null;

    // A pair of thematic breaks can also surround ordinary Markdown prose.
    // Require the first substantive line to begin like a YAML mapping entry
    // before treating the delimited block as frontmatter. Leading blank lines
    // and YAML comments are valid, and the line parser accepts LF, CRLF, or CR.
    const yamlKey = /^[ \t]*(?:[A-Za-z0-9_.-]+|"[^"\r\n]+"|'[^'\r\n]+')[ \t]*:/;
    const firstContent = lines
      .slice(1, closingLine)
      .find((line) => line.body.trim() && !/^[ \t]*#/.test(line.body));
    if (!firstContent || !yamlKey.test(firstContent.body)) return null;

    return { start: 0, end: lines[closingLine].end };
  }

  // Mask HTML comments in source order while tracking the Markdown constructs
  // that protect a literal `<!--`. A comment wins over code delimiters that
  // occur inside it; a fence, code span, or top-level indented block that
  // starts first wins over comment-looking text inside that code. Each source
  // character participates in a bounded number of forward scans.
  function maskHtmlCommentsOutsideCode(chars) {
    const source = chars.join('');
    const entries = splitCommonMarkLines(source);
    let openFence = null;
    let inIndentedBlock = false;
    let previousBlank = true;
    let listContext = false;
    let maskedHtmlComments = 0;
    const commentClosings = [];
    let closingCursor = 0;

    for (let i = 0; i <= source.length - 3; i += 1) {
      if (source[i] === '-' && source[i + 1] === '-' && source[i + 2] === '>') {
        commentClosings.push(i);
      }
    }

    const backtickRuns = (line) => {
      const runs = [];
      for (let i = 0; i < line.length;) {
        if (line[i] !== '`') {
          i += 1;
          continue;
        }
        const start = i;
        while (i < line.length && line[i] === '`') i += 1;
        runs.push({ start, end: i, length: i - start, next: -1 });
      }
      const nextByLength = new Map();
      for (let i = runs.length - 1; i >= 0; i -= 1) {
        runs[i].next = nextByLength.get(runs[i].length) ?? -1;
        nextByLength.set(runs[i].length, i);
      }
      return runs;
    };

    // List-item fences (#481): their lines are code, read as fenced lines.
    const lists = listFencesIn(source);
    let listIndex = 0;
    const inert = inertFenceTest();

    for (const entry of entries) {
      const offset = entry.start;
      const lineEnd = entry.end;
      let visibleLine = chars.slice(offset, lineEnd).join('');
      const fenceMatch = FENCE_LINE_RE.exec(visibleLine);
      let fencedLine = false;
      while (listIndex < lists.length && lists[listIndex].end < offset) listIndex += 1;
      const list = lists[listIndex];

      if (list && offset >= list.start && offset <= list.end) {
        fencedLine = true;
        // The opener is a list item's line, as main reads it.
        if (offset === list.start) listContext = true;
      } else if (openFence) {
        fencedLine = true;
        if (fenceMatch && closesFence(fenceMatch, openFence)) openFence = null;
      } else if (fenceMatch && opensFence(fenceMatch) && !inert(offset)) {
        fencedLine = true;
        openFence = { char: fenceMatch[1][0], len: fenceMatch[1].length };
      }

      const indented = /^(?: {4}|\t)\S/.test(visibleLine);
      const indentedCode = !fencedLine
        && indented
        && (inIndentedBlock || (previousBlank && !listContext));

      if (!fencedLine && !indentedCode) {
        const runs = backtickRuns(visibleLine);
        let runIndex = 0;
        let cursor = 0;

        while (cursor < visibleLine.length) {
          while (runIndex < runs.length && runs[runIndex].start < cursor) runIndex += 1;
          const commentIndex = visibleLine.indexOf('<!--', cursor);
          const run = runs[runIndex];

          if (run && (commentIndex === -1 || run.start < commentIndex)) {
            if (run.next !== -1) {
              cursor = runs[run.next].end;
              runIndex = run.next + 1;
            } else {
              cursor = run.end;
              runIndex += 1;
            }
            continue;
          }
          if (commentIndex === -1) break;

          const openingIndex = offset + commentIndex;
          while (
            closingCursor < commentClosings.length
            && commentClosings[closingCursor] < openingIndex + 2
          ) closingCursor += 1;
          const closingIndex = commentClosings[closingCursor] ?? -1;
          const end = closingIndex === -1 ? source.length : closingIndex + 3;
          if (closingIndex !== -1) closingCursor += 1;
          blankRange(chars, openingIndex, end);
          maskedHtmlComments += 1;
          cursor = Math.min(visibleLine.length, end - offset);
        }
      }

      visibleLine = chars.slice(offset, lineEnd).join('');
      const layoutChars = visibleLine.split('');
      if (fencedLine) {
        blankRange(layoutChars, 0, layoutChars.length);
      } else {
        const inlineRe = /(`+)(?:(?!\1)[\s\S])+\1/g;
        let inlineMatch;
        while ((inlineMatch = inlineRe.exec(visibleLine)) !== null) {
          blankRange(layoutChars, inlineMatch.index, inlineMatch.index + inlineMatch[0].length);
        }
      }
      const layoutLine = layoutChars.join('');
      // Note: JS `.trim()` treats U+2028/U+2029 as whitespace unlike CommonMark,
      // so blank-line detection here is not aligned with scanSimpleListFences
      // (which refuses those lines via AMBIGUOUS_UNICODE_SEP_LINE_RE).
      const blank = layoutLine.trim() === '';

      if (indentedCode) inIndentedBlock = true;
      else if (!blank) inIndentedBlock = false;

      if (!blank && !indentedCode && !fencedLine) {
        if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/.test(layoutLine)) listContext = true;
        else if (/^\S/.test(layoutLine)) listContext = false;
      }
      previousBlank = blank;
    }

    return maskedHtmlComments;
  }

  // Mask source-only Markdown spans while preserving source offsets. The
  // detector can then score what a reader sees without making later issue
  // indexes or sentence highlights point at the wrong source location.
  function maskRenderedMarkdown(text) {
    const chars = text.split('');

    let maskedFrontmatter = 0;
    const frontmatter = initialFrontmatterRange(text);
    if (frontmatter) {
      blankRange(chars, frontmatter.start, frontmatter.end);
      maskedFrontmatter = 1;
    }

    const maskedHtmlComments = maskHtmlCommentsOutsideCode(chars);

    return { text: chars.join(''), maskedFrontmatter, maskedHtmlComments };
  }

  // Ignore regions (#351): an author can exclude a passage from scoring, such
  // as a specimen of AI prose quoted on purpose, by wrapping it in
  //   <!-- avoid-ai-writing:ignore-start --> … <!-- avoid-ai-writing:ignore-end -->
  // A marker counts only as a whole line: the full comment, at most three
  // spaces of indent, nothing else on the line. Starts nest: each start needs
  // its own end, and the region runs from the outermost start to its matching
  // end. An unclosed start runs to the end of the text; an end with no open
  // start is ignored. The region is blanked in place, so offsets still
  // address the source.
  //
  // Markers are found by ONE left-to-right scan rather than a stack of masks,
  // because separate masks disagree about who owns overlapping text: a fence
  // inside a comment would swallow the comment's `-->`, and a `<pre>` inside
  // a comment would open a container. After skipping initial YAML
  // frontmatter, the scan recognizes, in order of appearance, an HTML
  // comment, a Markdown fence, a top-level indented code line, an inline code
  // span, and an HTML <pre>, <code>, <script>, or <style> element. Whichever
  // construct opens first owns the text until its own close, so a marker, a
  // fence, a tag, or a comment inside another construct is inert. Anything
  // unclosed runs to the end of the text: when in doubt, the marker does
  // nothing and the prose stays scored. Every character is visited a bounded
  // number of times.
  // IGNORE_MARKER_LINE_RE is declared alongside the list-fence scanner above.
  const MARKER_FENCE_RE = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/;
  // Lines that end the inline text before them, at any indent: a blank line,
  // HTML, a heading or its underline, a thematic break, a deeper or shallower
  // block quote, a list item, a table row and a fence. Some of these only continue a paragraph in
  // CommonMark; they still end it here, which keeps the narrower reading.
  const INLINE_TEXT_BREAK_RE = /^\s*(?:$|[<>|]|#{1,6}(?:\s|$)|[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$)|[-=*_](?:[ \t]*[-=*_])*[ \t]*$|`{3,}[^`]*$|~{3,})/;
  const QUOTE_PREFIX_RE = /^(?:[ \t]*>)*/;
  // Lines whose inline text never wraps: a heading and a table row.
  const ONE_LINE_TEXT_RE = /^\s*(?:(?:[-*+>]|\d{1,9}[.)])\s*)*(?:#{1,6}(?:\s|$)|\|)/;
  const HTML_CODE_OPEN_RE = /<(pre|code|script|style)\b[^>]*>/iy;
  const HTML_CODE_CLOSE_RE = {
    pre: /<\/pre/gi,
    code: /<\/code/gi,
    script: /<\/script/gi,
    style: /<\/style/gi,
  };

  function findIgnoreMarkers(text) {
    const n = text.length;
    const markers = [];
    const lineEndAt = (from) => {
      let i = from;
      while (i < n && text[i] !== '\n' && text[i] !== '\r') i += 1;
      return i;
    };
    const nextLineAt = (end) => (text[end] === '\r' && text[end + 1] === '\n' ? end + 2 : end + 1);
    const isLineStart = (i) => i === 0 || text[i - 1] === '\n' || (text[i - 1] === '\r' && text[i] !== '\n');

    // Where the inline text of the line ending at `lineStop` ends: a code span may wrap onto the next
    // lines of its paragraph (CommonMark 6.1) but never into another block
    // (#619). A line that starts a block, or might, ends the text here, so an
    // unclear shape pairs only within its own line. An ignore marker on its
    // own line is such a line: an HTML block interrupts a paragraph, so the
    // marker acts even between two backticks.
    const quoteDepth = (prefix) => prefix.split('>').length - 1;
    const inlineEnd = (lineStop, wraps, depth) => {
      let end = lineStop;
      while (wraps && end < n) {
        const next = nextLineAt(end);
        const stop = lineEndAt(next);
        const line = text.slice(next, stop);
        const quote = QUOTE_PREFIX_RE.exec(line)[0];
        if (quoteDepth(quote) !== depth || INLINE_TEXT_BREAK_RE.test(line.slice(quote.length))) break;
        end = stop;
      }
      return end;
    };
    // Backtick runs in [from, to), keyed by start, each with the end of the
    // next run of the same length in that text (-1 when unmatched). Built at
    // most once per stretch of inline text and never rebuilt after a comment
    // or HTML element closes inside it: rebuilding made a long line that
    // alternates code spans and <code> elements quadratic. Runs inside a
    // construct the scan jumps over are simply never visited.
    const backtickRuns = (from, to) => {
      const list = [];
      for (let i = from; i < to;) {
        if (text[i] !== '`') { i += 1; continue; }
        const start = i;
        while (i < to && text[i] === '`') i += 1;
        list.push({ start, end: i, length: i - start, closeEnd: -1 });
      }
      const nextByLength = new Map();
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const next = nextByLength.get(list[i].length);
        if (next) list[i].closeEnd = next.end;
        nextByLength.set(list[i].length, list[i]);
      }
      return new Map(list.map((run) => [run.start, run]));
    };

    let pos = 0;
    const frontmatter = initialFrontmatterRange(text);
    if (frontmatter) pos = frontmatter.end;

    let lineEnd = -1;
    let runs = null;
    let runsEnd = -1;
    // Whether a code span on the current line may wrap onto the next one.
    let wraps = false;
    let depth = 0;
    let inHtmlBlock = false;
    let prevBlank = true;
    let inIndented = false;
    let listContext = false;
    const lists = listFencesIn(text);
    let listIndex = 0;
    const inert = inertFenceTest();

    while (pos < n) {
      if (pos > lineEnd) {
        // Entering a new line, or resuming mid-line after a construct that
        // spanned lines. Only a true line start gets the line-level checks.
        lineEnd = lineEndAt(pos);
        if (isLineStart(pos)) {
          while (listIndex < lists.length && lists[listIndex].end < pos) listIndex += 1;
          const list = lists[listIndex];
          if (list && pos === list.start) {
            // A list-item fence (#481): its lines are code, and the opener
            // is a list item's line, as main reads it.
            pos = lineEndAt(list.closerStart);
            prevBlank = false;
            inIndented = false;
            listContext = true;
            continue;
          }
          const line = text.slice(pos, lineEnd);
          const blank = line.trim() === '';
          const fence = MARKER_FENCE_RE.exec(line);
          if (fence && opensFence(fence) && !inert(pos)) {
            let close = n;
            for (let scan = nextLineAt(lineEnd); scan < n;) {
              const end = lineEndAt(scan);
              const closing = MARKER_FENCE_RE.exec(text.slice(scan, end));
              if (closing && closesFence(closing, { char: fence[1][0], len: fence[1].length })) {
                close = end;
                break;
              }
              scan = nextLineAt(end);
            }
            pos = close;
            prevBlank = false;
            inIndented = false;
            continue;
          }
          const indented = !blank && /^(?: {4}|\t)/.test(line);
          if (indented && (inIndented || (prevBlank && !listContext))) {
            inIndented = true;
            prevBlank = false;
            pos = lineEnd;
            continue;
          }
          if (!blank) {
            inIndented = false;
            if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/.test(line)) listContext = true;
            else if (/^\S/.test(line)) listContext = false;
          }
          prevBlank = blank;
          // Backticks in an HTML block, a heading or a table row do not pair
          // with those on the next line.
          // A comment, <pre>, <script> or <style> ends at its own close, which
          // the scan jumps to; other HTML runs to a blank line.
          const quote = QUOTE_PREFIX_RE.exec(line)[0];
          const content = line.slice(quote.length);
          const html = /^[ \t]*</.test(content);
          depth = quoteDepth(quote);
          if (content.trim() === '') inHtmlBlock = false;
          else if (html && !/^[ \t]*<(?:!--|(?:pre|script|style)\b)/i.test(content)) inHtmlBlock = true;
          wraps = !html && !inHtmlBlock && !ONE_LINE_TEXT_RE.test(content);
          const marker = IGNORE_MARKER_LINE_RE.exec(line);
          if (marker) {
            markers.push({ kind: marker[1].toLowerCase(), start: pos, end: lineEnd });
            pos = lineEnd;
            continue;
          }
        }
      }

      const ch = text[pos];
      if (ch === '<') {
        if (text.startsWith('<!--', pos)) {
          const close = text.indexOf('-->', pos + 4);
          pos = close === -1 ? n : close + 3;
          continue;
        }
        HTML_CODE_OPEN_RE.lastIndex = pos;
        const open = HTML_CODE_OPEN_RE.exec(text);
        if (open) {
          const closeRe = HTML_CODE_CLOSE_RE[open[1].toLowerCase()];
          closeRe.lastIndex = pos + open[0].length;
          const close = closeRe.exec(text);
          pos = close === null ? n : close.index;
          continue;
        }
      } else if (ch === '`') {
        if (pos >= runsEnd) {
          runsEnd = inlineEnd(lineEnd, wraps, depth);
          runs = backtickRuns(pos, runsEnd);
        }
        const run = runs.get(pos);
        if (run && run.closeEnd !== -1) {
          pos = run.closeEnd;
          continue;
        }
        pos += run ? run.length : 1;
        continue;
      }
      pos += 1;
    }
    return markers;
  }

  function maskIgnoreRegions(text) {
    if (!IGNORE_MARKER_PRECHECK_RE.test(text)) return { text, ignoredRegions: 0 };
    const chars = text.split('');
    let ignoredRegions = 0;
    let depth = 0;
    let openAt = -1;
    for (const marker of findIgnoreMarkers(text)) {
      if (marker.kind === 'start') {
        if (depth === 0) openAt = marker.start;
        depth += 1;
      } else if (depth > 0) {
        depth -= 1;
        if (depth === 0) {
          blankRange(chars, openAt, marker.end);
          ignoredRegions += 1;
        }
      }
    }
    if (depth > 0) {
      blankRange(chars, openAt, chars.length);
      ignoredRegions += 1;
    }
    return { text: chars.join(''), ignoredRegions };
  }

  // Blank the content of double-quoted spans and keep the quote marks, so
  // offsets and the curly-quote signal survive. Based on QUOTED_SPAN in
  // scripts/self-scan.js minus its single-quote branch: apostrophes in
  // contractions and possessives would pair up across ordinary prose. A
  // straight quote touching a letter or digit on its outer side is an inch
  // mark, not a quotation. Empty `""` pairs are consumed so they cannot
  // shift the pairing, and a span never crosses a backtick into code. A
  // nested quotation escaped as a pair (`\"…\"`) stays inside the span. A
  // lone `\"` still closes it, so a path such as `"C:\Temp\"` cannot run on
  // into the next quotation.
  const QUOTED_SPAN_RE = /(?<![\p{L}\p{N}])"(?:\\"[^"`\n]{0,300}\\"|[^"`\n]){0,300}"(?![\p{L}\p{N}])|“[^“”`\n]{0,300}”/gu;
  function maskQuotedSpans(text) {
    let maskedQuotes = 0;
    const masked = text.replace(QUOTED_SPAN_RE, (span) => {
      // Escaped pairs can chain past the 300-character cap; score those.
      // Count code points, as the `u` regex does, so emoji do not trip it.
      if (span.length === 2 || [...span].length > 302) return span;
      maskedQuotes += 1;
      // Keep sentence punctuation so getSentences splits where it did before.
      return span[0] + span.slice(1, -1).replace(/[^.!?]/g, ' ') + span[span.length - 1];
    });
    return { text: masked, maskedQuotes };
  }

  // A `>` opens a blockquote line when a space, the line end, a letter, a
  // nested `>`, an opening double quote, emphasis, a link, or a list marker
  // (`- `, `+ `, `1. `) follows it. That covers compact Markdown (`>text`)
  // without swallowing comparisons such as `>=5` or `>-1`. A single quote is
  // left out, as in the inline quote pass.
  const BLOCKQUOTE_LINE_RE = /^\s*>(?:$|[\s\p{L}>"“*_[]|[-+]\s|\d{1,9}[.)]\s)/u;

  function maskBlockquotes(text) {
    const chars = text.split('');
    const lines = [];
    const lineRe = /[^\r\n]*(?:\r\n|\n|\r|$)/g;
    let match;
    while ((match = lineRe.exec(text)) !== null && match[0]) {
      const body = match[0].replace(/(?:\r\n|\n|\r)$/, '');
      lines.push({ text: body, start: match.index, end: match.index + body.length });
    }

    let quotedLines = 0;
    for (const line of lines) {
      if (BLOCKQUOTE_LINE_RE.test(line.text)) {
        blankRange(chars, line.start, line.end);
        quotedLines += 1;
      }
    }

    return { text: chars.join(''), quotedLines };
  }

  // Keep the historical deletion behavior for default plain mode. Paragraph-
  // scoped rules depend on the surrounding lines being rejoined exactly this
  // way, so changing this prepass would change scores for existing callers.
  function stripBlockquotes(text, sourceMap) {
    const rawLines = text.split(/\r?\n/);
    const stripIndexes = new Set();
    let blankedLines = 0;
    for (let i = 0; i < rawLines.length; i += 1) {
      // A bare CR is not split here, so a CR-only document is one element.
      // Deleting it would take the unquoted lines after the quote with it,
      // so blank each quoted CR-separated line in place instead. Blanking
      // keeps the element length, so the offsets below still line up.
      if (rawLines[i].includes('\r')) {
        rawLines[i] = rawLines[i].split('\r').map((line) => {
          if (!BLOCKQUOTE_LINE_RE.test(line)) return line;
          blankedLines += 1;
          return ' '.repeat(line.length);
        }).join('\r');
      } else if (BLOCKQUOTE_LINE_RE.test(rawLines[i])) {
        stripIndexes.add(i);
      }
    }
    const kept = rawLines
      .map((_, index) => index)
      .filter((index) => !stripIndexes.has(index));
    const blockquoteBreaks = new Set();
    for (let i = 0; i < kept.length - 1; i += 1) {
      if (kept[i + 1] - kept[i] > 1) {
        blockquoteBreaks.add(i);
      }
    }
    const result = {
      text: kept.map((index) => rawLines[index]).join('\n'),
      quotedLines: stripIndexes.size + blankedLines,
      blockquoteBreaks,
    };
    if (!Array.isArray(sourceMap)) return result;

    const lineStarts = [];
    let offset = 0;
    for (let i = 0; i < rawLines.length; i += 1) {
      lineStarts.push(offset);
      offset += rawLines[i].length;
      if (i < rawLines.length - 1) {
        if (text[offset] === '\r') offset += 1;
        if (text[offset] === '\n') offset += 1;
      }
    }

    const mapped = [];
    for (let i = 0; i < kept.length; i += 1) {
      const lineIndex = kept[i];
      const start = lineStarts[lineIndex];
      appendMapRange(mapped, sourceMap, start, start + rawLines[lineIndex].length);
      if (i < kept.length - 1) {
        const separatorStart = start + rawLines[lineIndex].length;
        const newlineIndex = text[separatorStart] === '\r' ? separatorStart + 1 : separatorStart;
        mapped.push(sourceMap[newlineIndex]);
      }
    }
    return { ...result, sourceMap: mapped };
  }

  function maskTopLevelIndentedCode(chars, { listAware = false } = {}) {
    const lines = chars.join('').split('\n');
    let offset = 0;
    let inBlock = false;
    let previousBlank = true;
    let listContext = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const indented = /^(?: {4}|\t)\S/.test(line);
      const blank = line.trim() === '';
      const isCode = indented && (inBlock || (previousBlank && (!listAware || !listContext)));
      if (isCode) {
        blankRange(chars, offset, offset + line.length);
        inBlock = true;
      } else if (!blank) {
        inBlock = false;
      }
      if (listAware && !blank && !isCode) {
        if (/^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/.test(line)) listContext = true;
        else if (/^\S/.test(line)) listContext = false;
      }
      previousBlank = blank;
      offset += line.length + 1;
    }
  }

  function maskYamlFrontmatter(chars) {
    const lines = chars.join('').split('\n');
    const bare = (line) => line.replace(/\r$/, '');
    const first = bare(lines[0]).replace(/^\uFEFF/, '');
    if (first !== '---' || lines.length < 2 || /^\s*$/.test(bare(lines[1]))) return;

    let closingLine = -1;
    for (let i = 1; i < lines.length; i += 1) {
      if (bare(lines[i]) === '---') {
        closingLine = i;
        break;
      }
    }
    if (closingLine === -1) return;

    let end = 0;
    for (let i = 0; i <= closingLine; i += 1) {
      end += lines[i].length;
      if (i < lines.length - 1) end += 1;
    }
    blankRange(chars, 0, end);
  }

  function maskYamlMetadata(chars) {
    const lines = chars.join('').split('\n');
    let offset = 0;
    let nestedAfterIndent = null;
    for (const line of lines) {
      const bare = line.replace(/\r$/, '');
      // Lowercase keys are the common unfenced-YAML shape. Keeping this
      // case-sensitive prevents prose labels such as "Note: ..." from being
      // mistaken for metadata and silencing a real copyedit on the line.
      const key = bare.match(/^([ \t]*)(?:-[ \t]+)?[a-z_][a-z0-9_.-]*[ \t]*:(.*)$/);
      const indentation = (bare.match(/^[ \t]*/) || [''])[0].length;
      let shouldMask = false;

      if (key) {
        shouldMask = true;
        nestedAfterIndent = key[2].trim() === '' ? key[1].length : null;
      } else if (nestedAfterIndent !== null && bare.trim() !== '' && indentation > nestedAfterIndent) {
        shouldMask = true;
      } else if (bare.trim() === '') {
        nestedAfterIndent = null;
      } else {
        nestedAfterIndent = null;
      }

      if (shouldMask) blankRange(chars, offset, offset + line.length);
      offset += line.length + 1;
    }
  }

  function maskMarkdownTables(chars) {
    const lines = chars.join('').split('\n');
    const rows = new Set();
    for (let i = 0; i < lines.length; i += 1) {
      if (!isTableDelimiterLine(lines[i])) continue;
      if (i > 0 && lines[i - 1].includes('|')) rows.add(i - 1);
      rows.add(i);
      for (let j = i + 1; j < lines.length && lines[j].includes('|'); j += 1) rows.add(j);
    }

    let offset = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (rows.has(i)) blankRange(chars, offset, offset + lines[i].length);
      offset += lines[i].length + 1;
    }
  }

  function maskDelimitedQuotes(chars, open, close, apostropheAware = false) {
    const isWord = (char) => char !== undefined && /[a-z0-9]/i.test(char);
    const isEscaped = (index) => {
      let slashes = 0;
      for (let i = index - 1; i >= 0 && chars[i] === '\\'; i -= 1) slashes += 1;
      return slashes % 2 === 1;
    };
    let start = -1;
    for (let i = 0; i < chars.length; i += 1) {
      if (start === -1) {
        if (chars[i] === open && !isEscaped(i) && (!apostropheAware || !isWord(chars[i - 1]))) start = i;
      } else if (chars[i] === close && !isEscaped(i) && (!apostropheAware || !isWord(chars[i + 1]))) {
        blankRange(chars, start, i + 1);
        start = -1;
      }
    }
  }

  // Additional protected spans for the hyphenation copyedit. Unlike general
  // AI-tell matching, this rule must not "correct" a literal spelling in a
  // quote, URL, path, filename, command flag, or Markdown blockquote.
  function maskHyphenationProtected(text) {
    const chars = maskCode(text).split('');
    maskTopLevelIndentedCode(chars);
    maskYamlFrontmatter(chars);
    maskYamlMetadata(chars);
    maskMarkdownTables(chars);
    maskDelimitedQuotes(chars, '"', '"');
    maskDelimitedQuotes(chars, '“', '”');
    maskDelimitedQuotes(chars, "'", "'", true);
    maskDelimitedQuotes(chars, '‘', '’', true);
    const maskMatches = (regex) => {
      const source = chars.join('');
      let match;
      while ((match = regex.exec(source)) !== null) {
        blankRange(chars, match.index, match.index + match[0].length);
      }
    };

    maskMatches(/^[ \t]*>[^\n]*$/gm);
    maskMatches(/\b(?:https?:\/\/|www\.)[^\s<>]+/gi);
    maskMatches(/<[!?/]?[a-z][^<>\n]*>/gi);
    maskMatches(/(?<![a-z0-9_-])--?[a-z0-9][a-z0-9-]{0,127}/gi);

    // Paths and filenames use bounded components. Besides preventing
    // superlinear backtracking on long kebab blobs, the explicit prefix and
    // trailing-slash forms cover single-component paths such as C:\\code-base,
    // ~/code-base, /code-base, and code-base/.
    maskMatches(/(?:[a-z]:[\\/]|\.{1,2}[\\/]|~[\\/]|[\\/])[a-z0-9_.-]{1,255}/gi);
    maskMatches(/(?:[a-z]:[\\/]|(?:\.\.?[\\/])?)(?:[a-z0-9_.-]{1,64}[\\/]){1,128}[a-z0-9_.-]{1,64}/gi);
    maskMatches(/\b[a-z0-9_.]{0,63}-[a-z0-9_.-]{1,64}[\\/]/gi);
    maskMatches(/\b[a-z0-9_.-]{1,64}-[a-z0-9_.-]{1,64}\.[a-z0-9]{1,16}\b/gi);

    // Technical identifiers that are distinguishable from ordinary prose:
    // selectors, scoped packages, versioned tokens, assignments, and kebab
    // names next to an explicit identifier cue. Plain lowercase compounds
    // remain visible to the curated copyedit patterns below.
    maskMatches(/[.#][a-z_][a-z0-9_.-]{0,63}-[a-z0-9_.-]{1,64}\b/gi);
    maskMatches(/@[a-z0-9_.-]{1,64}\/[a-z0-9_.-]{1,64}-[a-z0-9_.-]{1,64}(?:@[^\s,;)\]}]{1,32})?/gi);
    maskMatches(/\b[a-z0-9_.-]{1,64}-[a-z0-9_.-]{1,64}@[~^]?v?\d[a-z0-9*_.+-]{0,31}\b/gi);
    maskMatches(/\b(?:[a-z0-9_.-]{0,64}\d[a-z0-9_.-]{0,64}-[a-z0-9_.-]{1,64}|[a-z0-9_.-]{1,64}-[a-z0-9_.-]{0,64}\d[a-z0-9_.-]{0,64})\b/gi);
    maskMatches(/\b[a-z_][a-z0-9_.]{0,63}(?:-[a-z0-9_.]{1,64}){1,8}(?=[ \t]*[=:])/gi);
    maskMatches(/\b[a-z_][a-z0-9_.]{0,63}(?:-[a-z0-9_.]{1,64}){1,8}(?=[ \t]+(?:npm[ \t]+)?(?:package|module|class|selector|config(?:uration)?[ \t]+key|key|identifier|property|setting|token|slug|command|option)\b)/gi);
    maskMatches(/\b(?:(?:file(?:name)?|directory|folder|package|module|class|selector|config(?:uration)?[ \t]+key|identifier|property|setting|token|slug|command|option)(?:[ \t]+(?:named|called|is|was))?|key[ \t]+(?:named|called|is|was))[ \t]+(?:@[a-z0-9_.-]{1,64}\/)?[a-z_][a-z0-9_.]{0,63}(?:-[a-z0-9_.]{1,64}){1,8}\b/gi);
    maskMatches(/\b(?:npm|pnpm|yarn)[ \t]+(?:add|install)[ \t]+(?:@[a-z0-9_.-]{1,64}\/)?[a-z0-9_.]{1,64}(?:-[a-z0-9_.]{1,64}){1,8}/gi);

    return chars.join('');
  }

  function findUnnecessaryHyphenation(text) {
    const scanText = maskHyphenationProtected(text);
    const issues = [];
    for (const entry of UNNECESSARY_HYPHENATION) {
      const regex = new RegExp(entry.pattern.source, entry.pattern.flags);
      let match;
      while ((match = regex.exec(scanText)) !== null) {
        issues.push({
          type: 'unnecessary-hyphenation',
          text: match[0],
          severity: 'medium',
          suggestion: typeof entry.suggestion === 'function'
            ? entry.suggestion(match[0])
            : entry.suggestion,
        });
      }
    }
    return issues;
  }

  // ─── Forms that open with `#` but are not social tags ──────────────
  // `#` is overloaded in technical prose and the hashtag rule counts every
  // `#word` it sees, so these are subtracted before the threshold applies:
  //   #88, #1234         issue and PR references
  //   #1a2b3c            CSS hex colours, 6 or 8 chars AND containing a digit
  //   #include, #ifndef  C preprocessor directives
  // Deliberately NOT carving out 3- and 4-digit hex: #dad, #cafe, #b2b, #e2e,
  // #ace, #face and #bad are real tags, and subtracting them cost true
  // positives on exactly the stuffed-block shape this rule exists to catch.
  // Real palettes are dominated by 6-digit values, so a CSS paragraph still
  // lands under the threshold without the short forms.
  // `owner/repo#88` and URL fragments need no carve-out: the char before `#`
  // is a word char, so the rule's own anchor already rejects them.
  // Ambiguous word tags stay counted on purpose. `#general` as a channel and
  // `#general` as a tag are the same token, and separating them needs a guess
  // that costs more precision on real tag blocks than the carve-out buys.
  // Requires at least one digit: #decade, #facade, #deadbeef are a-f words and
  // real tags. Every actual palette value in the wild carries a digit.
  const HEX_COLOUR = /^(?=[0-9a-f]*\d)(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const CPP_DIRECTIVE = /^(?:include|define|undef|if|ifdef|ifndef|elif|else|endif|pragma|error|warning|line)$/;

  // The start of a link to a heading on the same page, up to its `#`:
  // `[Usage](#usage)` or `<a href="#usage">`. A table of contents has one per
  // section, which used to read as a tag block.
  const ANCHOR_LINK_START = /(?:\]\(\s*<?|\bhref\s*=\s*["']?)$/i;

  function isSocialTag(tag) {
    return !/^\d+$/.test(tag) && !HEX_COLOUR.test(tag) && !CPP_DIRECTIVE.test(tag);
  }

  // ─── Title Case Section Headers in non-technical prose ─────────────
  // "Strategic Negotiations And Key Partnerships" — every content word
  // capitalized. Acceptable in API docs, ML papers, news headlines. Tell
  // in marketing/personal/blog prose. Skipped when contextMode is
  // 'technical'; runs for general, marketing, and personal.
  //
  // The optional `#{1,6}` prefix is load-bearing (#62): without it the `^[A-Z]`
  // anchor required the line to START with a capital, so `## Benefits And
  // Strategic Considerations` never matched — the first character is `#`. The
  // rule missed the single most common way a heading is actually written, while
  // catching the bare-line form it is usually converted from. Reported by a
  // downstream vendoring the detector.
  //
  // Setext headings (`Title`/`=====`) need no prefix: their text line is bare
  // and already matched by this same pattern.
  // Interior tokens accept Title Case words, acronyms (`AI`, `API`, `CLI`) and
  // the capitalised single-letter words `A` and `I`. The first and last tokens
  // stay ordinary `[A-Z][a-z]+` words, which also excludes all-caps banner
  // lines (`## HTTP API REFERENCE`) whose leading token is not Title Case.
  //
  // Separators and trailing whitespace are horizontal only (`[ \t]`), so a
  // match can never run past one physical line: `\s` also eats newlines, which
  // let two unrelated lines or a blank-line-separated fragment combine into a
  // single heading match (GH-291).
  const TITLE_CASE_HEADER = /^(?:#{1,6}[ \t]+)?([A-Z][a-z]+(?:[ \t]+(?:[A-Z][a-z]+|A|I|[A-Z]{2,}|and|or|of|the|in|for|to|a|an))+[ \t]+[A-Z][a-z]+)[ \t]*$/gm;

  // ─── Parenthetical hedging asides ──────────────────────────────────
  // "(and increasingly, X)", "(or more precisely, Y)", "(though to be
  // fair, Z)" — pseudo-aside that adds no information but performs
  // thoughtfulness. Different from genuine human parentheticals which
  // tend to be tangents or clarifications, not hedges.
  const PARENTHETICAL_HEDGE = [
    /\(\s*(?:and\s+)?(?:increasingly|notably|importantly|crucially|interestingly|perhaps)[,]?\s+[^)]{3,60}\)/gi,
    /\(\s*or\s+more\s+(?:precisely|accurately|specifically)[,]?\s+[^)]{3,60}\)/gi,
    /\(\s*though\s+to\s+be\s+fair[,]?\s+[^)]{3,60}\)/gi,
    /\(\s*at\s+least\s+(?:in\s+)?(?:theory|principle|part)[,]?\s+[^)]{0,60}\)/gi,
  ];

  // ─── Confidence calibration ────────────────────────────────────────
  const CONFIDENCE_CALIBRATION = [
    /\binterestingly\b/gi,
    /\bsurprisingly\b/gi,
    /\bimportantly\b/gi,
    /\bsignificantly\b/gi,
    /\bcertainly\b/gi,
    /\bundoubtedly\b/gi,
    /\bwithout\s+a\s+doubt\b/gi,
  ];

  // ─── Social endorsement / CTA closers ──────────────────────────────
  // The curatorial sign-off appended to LinkedIn / X posts that share
  // or recommend something — usually a colon teeing up a link. Distinct
  // from the bare "worth reading" word-table entry (a single weak word)
  // and from infomercial hooks (mid-flow teasers): this is the
  // demonstrative-anchored endorsement — "THIS one is worth your time:",
  // "do yourself a favor and read this", "thank me later" — that performs
  // a recommendation without giving the reader a reason to click.
  //
  // Precision-first: each pattern carries an anchor so it stays off the
  // literal-verb prose a human writes. The demonstrative object ("read
  // THIS", not "read the runbook"), the trailing-terminal lookahead on
  // "miss this" / "bookmark this" (the closing-line shape, not "miss this
  // meeting" / "bookmark this page"), and the sentence-initial lookbehind
  // on "thank me later" / "save this for later" (the imperative CTA, not
  // "she will thank me later") all exist to suppress false positives on
  // ordinary instructional/conversational text. Apostrophe classes admit
  // the curly ' (U+2019) because LinkedIn / Word / macOS auto-curl it —
  // the straight-only form would miss the canonical "you won't" closer.
  const SOCIAL_CTA_CLOSER = [
    /\bthis\s+one['’]?s?\s+(?:is\s+)?(?:well\s+|totally\s+|absolutely\s+|definitely\s+|really\s+|truly\s+|easily\s+|more\s+than\s+)?worth\s+(?:your\s+time|the\s+read|a\s+read|every\s+(?:minute|second)|reading|watching|a\s+listen|a\s+watch|a\s+look|it)\b/gi,
    /\bthis\s+one['’]?s?\s+(?:is\s+)?a\s+must[-\s]?(?:read|watch|listen|see)\b/gi,
    /\b(?:highly|strongly|can['’]?t|cannot)\s+recommend\w*\s+(?:giving\s+)?(?:this|it)\s+(?:one\s+)?a\s+(?:read|listen|watch|look|go)\b/gi,
    /\bdo\s+yourself\s+a\s+favou?r\s+and\s+(?:read|watch|check\s+out)\s+(?:this|it)\b/gi,
    /\byou\s+(?:really\s+)?(?:won['’]?t|do\s*n['’]?t|will\s+not|do\s+not)\s+want\s+to\s+miss\s+this(?:\s+one)?(?=\s*(?:[:.!\n]|$))/gi,
    /(?<=^|[,.!?:\n]\s{0,4})(?:you\s+can\s+)?thank\s+me\s+later\b/gim,
    /(?<=^|[.!?:\n]\s{0,4})save\s+this\s+(?:one\s+)?for\s+later\b/gim,
    /\bbookmark\s+this(?:\s+(?:one|post|thread))?(?=\s*(?:[:.!\n]|$))/gi,
    /\bdo\s*n['’]?t\s+sleep\s+on\s+this\b/gi,
    /\btrust\s+me,?\s+(?:on\s+this|you['’]?ll)\b/gi,
  ];

  // ─── Unnecessary hyphenation (#107) ───────────────────────────────
  // Precision-first subclasses only. The general question of whether a
  // compound modifier is established English needs editorial judgment and
  // remains in SKILL.md; the engine covers only curated open/closed forms and
  // compounds whose surrounding syntax makes the unhyphenated form clear.
  const UNNECESSARY_HYPHENATION = [
    // Welded open noun phrases reported in #107. Match the complete phrase so
    // a project-specific spelling of the pair in another role is not swept in.
    { pattern: /\bresearch-impact\s+aggregat(?:or|ion)s?\b/g, suggestion: (match) => match.replace('research-impact', 'research impact') },
    { pattern: /\bdata-source\s+strateg(?:y|ies)\b/g, suggestion: (match) => match.replace('data-source', 'data source') },
    { pattern: /\bPython-package\s+usage\b/g, suggestion: (match) => match.replace('Python-package', 'Python package') },
    { pattern: /\bRust-crate\s+usage\b/g, suggestion: (match) => match.replace('Rust-crate', 'Rust crate') },
    { pattern: /\bsingle-Project\s+Manifest\b/g, suggestion: (match) => match.replace('single-Project', 'single Project') },
    { pattern: /\btotal-downloads\s+figures?\b/g, suggestion: (match) => match.replace('total-downloads', 'total downloads') },
    { pattern: /\blife-sciences-native\s+citation\s+count\b/g, suggestion: 'citation count from a life sciences source' },

    // Compounds whose standard spelling is closed. Kept as a small curated
    // list rather than guessing that every noun-noun pair should close up.
    { pattern: /\bcode-base\b/g, suggestion: (match) => match.replace('-', '') },
    { pattern: /\bdata-set\b/g, suggestion: (match) => match.replace('-', '') },
    { pattern: /\btime-frame\b/g, suggestion: (match) => match.replace('-', '') },
    { pattern: /\broad-map\b/g, suggestion: (match) => match.replace('-', '') },

    // Attributive-only forms used adverbially or as nouns. The boundary after
    // real-time / long-term is intentionally narrow: "real-time analytics"
    // and "long-term plan" must not fire.
    {
      pattern: /\bin\s+real-time(?=\s*(?:[,.!?;:]|$)|\s+(?:(?:across|as|automatically|because|but|continuously|during|dynamically|every|for|from|immediately|instantly|on|simultaneously|through|throughout|until|via|when|while|with|without)\b))/gi,
      suggestion: 'in real time',
    },
    {
      pattern: /\b(?:for|over)\s+the\s+long-term(?=\s*(?:[,.!?;:]|$)|\s+(?:across|because|but|by|during|for|from|on|through|throughout|until|via|when|while|with|without)\b)/gi,
      suggestion: (match) => match.replace(/long-term/i, 'long term'),
    },
    {
      // Hyphen: ASCII, U+2010, U+2011, or the en dash U+2013 (#140).
      pattern: /\b(?:functions?|functioned|functioning|operates?|operated|operating|runs?|ran|running|works?|worked|working)\s+out[-‐‑–]of[-‐‑–]the[-‐‑–]box\b/gi,
      suggestion: (match) => match.replace(/out[-‐‑–]of[-‐‑–]the[-‐‑–]box/i, 'out of the box'),
    },
  ];

  // ═══ Helpers ═══════════════════════════════════════════════════════

  function tokenize(text) {
    return text.toLowerCase().match(/[\w'-]+/g) || [];
  }

  // Moving-average type-token ratio (MATTR; Covington & McFall 2010,
  // doi:10.1080/09296171003643098): the share of distinct tokens in each
  // run of `size` consecutive tokens, averaged over every such run. Plain
  // TTR falls as a text grows, because common words keep recurring while
  // new ones arrive more slowly, so a fixed threshold on it measures length.
  // The windowed mean does not drift with length, and on a text of exactly
  // `size` tokens it equals plain TTR.
  function movingAverageTTR(tokens, size) {
    const counts = new Map();
    let distinct = 0;
    const add = (token) => {
      const n = (counts.get(token) || 0) + 1;
      counts.set(token, n);
      if (n === 1) distinct += 1;
    };
    const drop = (token) => {
      const n = counts.get(token) - 1;
      if (n === 0) {
        counts.delete(token);
        distinct -= 1;
      } else {
        counts.set(token, n);
      }
    };
    for (let i = 0; i < size; i += 1) add(tokens[i]);
    let sum = distinct;
    for (let i = size; i < tokens.length; i += 1) {
      drop(tokens[i - size]);
      add(tokens[i]);
      sum += distinct;
    }
    return sum / ((tokens.length - size + 1) * size);
  }

  function countWords(text) {
    return (text.match(/\S+/g) || []).length;
  }

  function getParagraphs(text) {
    return text.split(/\n\s*\n/).filter(p => p.trim().length > 0);
  }

  // A Markdown definition entry: optional list marker, then a bold lead term
  // closed by a colon ("**Term:**" or "**Term**:") or followed by an em
  // dash, plus any wrapped continuation lines up to a blank line, list item,
  // bold lead, heading, or blockquote. Group 1 is the term. Used only to
  // keep glossary entries out of the sentence-length uniformity sample.
  const DEFINITION_ENTRY_RE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?\*\*([^*\n]+?):?\*\*(?:(?<=:\*\*)|[ \t]*[:—])[^\n]*(?:\n(?![ \t]*(?:$|[-*+][ \t]|\d+[.)][ \t]|\*\*|#|>))[^\n]*)*/gm;
  // A glossary is at least this many entries with distinct terms. A label
  // repeated as a lead ("**Note:**" on every line) is not a glossary term,
  // and its lines stay in the sample.
  const GLOSSARY_MIN_ENTRIES = 3;

  // Text with glossary entries replaced by sentence breaks, or null when the
  // text has no glossary.
  function withoutGlossaryEntries(text) {
    if (!text.includes('**')) return null;
    const entries = [...text.matchAll(DEFINITION_ENTRY_RE)];
    const counts = new Map();
    for (const m of entries) {
      const term = m[1].trim().toLowerCase();
      counts.set(term, (counts.get(term) || 0) + 1);
    }
    const unique = entries.filter((m) => counts.get(m[1].trim().toLowerCase()) === 1);
    if (unique.length < GLOSSARY_MIN_ENTRIES) return null;
    let out = '';
    let last = 0;
    for (const m of unique) {
      out += text.slice(last, m.index) + '.';
      last = m.index + m[0].length;
    }
    return out + text.slice(last);
  }

  // Glossary lead terms in the bold-overuse count (#351). The exemption
  // accepts one shape and fails closed: when anything about a block is
  // ambiguous, it exempts nothing there and the count is the plain one.
  //
  // Accepted: a block of three or more consecutive lines, each one entry
  // with a distinct term. An entry is up to three spaces, an optional list
  // marker and one space, a bold lead ("**Term:**", "**Term**:" or
  // "**Term** —"), a space, and a gloss with a letter or digit. Every line
  // of the block has a list marker or none does. A block is a maximal run of
  // non-blank lines, so blank lines or the ends of the text bound it; blank
  // means empty or spaces only, so a whitespace line holding a tab joins the
  // block and refuses it.
  //
  // Refused for the whole input, judged before any masking: a fence marker
  // or blockquote marker at the start of any line, after any whitespace the
  // maskers accept (a no-break space included), anything that opens an HTML
  // tag or comment ("<" before a letter, "/", "!" or "?"; ignore markers
  // included), a bare CR, NEL (U+0085), U+2028, U+2029, vertical tab or form
  // feed (CRLF is read as LF),
  // and any preprocessing other than masking: every character of the masked
  // text must equal the input's (or its CRLF-as-LF form's) at the same
  // offset, or be a space a mask wrote there. Refused for a block: any
  // difference between the masked text and the input inside it, a tab,
  // backtick or backslash in a line, any "**" in a gloss, and a line that is
  // not an entry. Every block check reads the input, not the masked text.
  //
  // Check 25 skips only a plain-count span that starts at an accepted lead.
  // A stray "**" earlier in the text shifts every later span off its lead,
  // so nothing is skipped and the count is the plain one; a shift that
  // starts inside a block would need an odd "**" in one of its lines.
  const GLOSSARY_LINE_RE = /^ {0,3}((?:[-*+]|\d{1,9}[.)]) )?\*\*([^\s*](?:[^*\n]*[^\s*])?)(?::\*\*|\*\*:|\*\* —) +(\S.*)$/;
  const GLOSSARY_REFUSE_RE = /\r(?!\n)|[\u0085\u000b\u000c\u2028\u2029]|<[A-Za-z!?/]|^[^\S\r\n]*>|^[^\S\r\n]*(?:(?:[-*+>]|\d{1,9}[.)])[^\S\r\n]*)*(?:`{3,}|~{3,})/m;
  const isPlainBlank = (line) => line === undefined || /^ *$/.test(line);

  // Start offsets of the glossary lead spans the bold count may skip.
  // `input` is the text as given; `text` is what check 25 counts in. Plain
  // mode reads CRLF as LF, so the input is compared in that form when its
  // own length does not match.
  function glossaryLeadStarts(input, text) {
    const starts = new Set();
    if (!text.includes('**') || GLOSSARY_REFUSE_RE.test(input)) return starts;
    const lf = input.replace(/\r\n/g, '\n');
    // Masks overwrite characters with spaces and keep every offset. Any other
    // change (a removed zero-width character, a kept CR) shows up as a
    // mismatch that is not a space, and refuses the text.
    const maskedFrom = (candidate) => {
      if (candidate.length !== text.length) return false;
      for (let k = 0; k < text.length; k++) {
        if (text[k] !== candidate[k] && text[k] !== ' ') return false;
      }
      return true;
    };
    const source = maskedFrom(input) ? input : maskedFrom(lf) ? lf : null;
    if (source === null) return starts;
    const raw = source.split('\n');
    const offsets = [];
    for (let i = 0, at = 0; i < raw.length; i++) { offsets.push(at); at += raw[i].length + 1; }
    const lines = raw.map((line) => line.replace(/\r$/, ''));
    for (let i = 0; i < lines.length;) {
      if (isPlainBlank(lines[i])) { i++; continue; }
      let j = i;
      while (j < lines.length && !isPlainBlank(lines[j])) j++;
      const block = lines.slice(i, j).map((line, k) => ({ line, at: offsets[i + k], m: GLOSSARY_LINE_RE.exec(line) }));
      const from = offsets[i];
      const to = offsets[j - 1] + raw[j - 1].length;
      const ok = block.length >= GLOSSARY_MIN_ENTRIES
        && text.slice(from, to) === source.slice(from, to)
        && block.every(({ line, m }) => m && !/[\t`\\]/.test(line)
          && /[\p{L}\p{N}]/u.test(m[3]) && !m[3].includes('**'))
        && new Set(block.map(({ m }) => !!m[1])).size === 1
        && new Set(block.map(({ m }) => m[2])).size === block.length;
      if (ok) for (const { line, at } of block) starts.add(at + line.indexOf('**'));
      i = j;
    }
    return starts;
  }

  function getSentences(text) {
    return text.split(/[.!?]+/).filter(s => s.trim().length > 5);
  }

  function matchPatterns(text, patterns, category, severity) {
    const issues = [];
    for (const pat of patterns) {
      const regex = new RegExp(pat.source, pat.flags);
      let match;
      while ((match = regex.exec(text)) !== null) {
        issues.push({
          type: category,
          text: match[0],
          index: match.index,
          severity,
          suggestion: null,
        });
      }
    }
    return issues;
  }

  // ═══ Main analysis ═════════════════════════════════════════════════

  // Upper bound for one scan. Above this we bail rather than running all
  // regex passes over a huge buffer — protects page perf on pasted novels.
  const MAX_WORDS = 10000;

  // V2 contract defaults so early-exit paths (Empty/tooShort/tooLong)
  // still return the same field shape a v2 consumer expects. Without
  // this, `result.document_classification === 'AI_ONLY'` is `undefined`
  // on edge inputs and fails open.
  // UNSCORED is returned on empty / too-short / too-long inputs where
  // we declined to score. Distinct from HUMAN_ONLY (which is a positive
  // classification) so a caller can't mistake a refused scan for a
  // confident human verdict — a 50k-word LLM-generated document is
  // not "human", it's just outside our scoring window.
  function buildV2Defaults(classification, confidence) {
    const probs = classification === 'HUMAN_ONLY'
      ? { human: 1, mixed: 0, ai: 0 }
      : classification === 'AI_ONLY'
        ? { human: 0, mixed: 0, ai: 1 }
        : { human: 0.333, mixed: 0.334, ai: 0.333 };
    return {
      document_classification: classification,
      class_probabilities: probs,
      confidence_category: confidence,
      highlight_sentence_for_ai: [],
    };
  }

  // The analysis contexts and source modes analyzeText() accepts. The CLIs
  // import these lists instead of keeping their own copies.
  const CONTEXT_MODES = Object.freeze(['general', 'technical', 'marketing', 'personal']);
  const SOURCE_MODES = Object.freeze(['plain', 'rendered-markdown']);
  // Destinations where a single newline renders literally. Only this exact
  // value arms the hard-wrap-artifact scan (#122); anything else — including
  // unset — leaves it off.
  const DESTINATIONS = Object.freeze(['literal-newlines']);

  function analyzeText(text, options = {}) {

    if (typeof text !== 'string') {
      throw new TypeError('analyzeText(text): argument must be a string');
    }
    // The input as given, before any masking; the glossary exemption in
    // check 25 refuses on what this contains (#351).
    const inputText = text;
    // List-item fences (#481) are read only when the input as given has no
    // construct that could change how they render.
    decideListFences(inputText);
    // HTML blocks (#501) are found in the input too, for the same reason.
    // The ignore-marker scan skips comments in every mode.
    inputInertFences = inertFenceRanges(inputText, true);
    workingSourceMap = null;

    const VALID_CONTEXT_MODES = new Set(CONTEXT_MODES);
    const requestedMode = options.contextMode === undefined ? 'general' : options.contextMode;
    const contextMode = VALID_CONTEXT_MODES.has(requestedMode) ? requestedMode : 'general';
    const contextModeFallback = requestedMode !== contextMode ? requestedMode : null;

    // Source mode controls which parts of a Markdown file count as prose.
    // Plain remains the compatibility default. Rendered Markdown masks only
    // initial YAML frontmatter and HTML comments; source-hygiene checks for
    // hidden TODO/placeholder comments remain available through plain mode.
    const VALID_SOURCE_MODES = new Set(SOURCE_MODES);
    const requestedSourceMode = options.sourceMode === undefined ? 'plain' : options.sourceMode;
    const sourceMode = VALID_SOURCE_MODES.has(requestedSourceMode) ? requestedSourceMode : 'plain';
    const sourceModeFallback = requestedSourceMode !== sourceMode ? requestedSourceMode : undefined;

    // Destination is where the text is going, not how it is formatted (#122),
    // so it is a separate opt-in from SOURCE_MODES and is never inferred from
    // the bytes: only the exact string 'literal-newlines' arms the hard-wrap
    // scan below. Unset or unknown, nothing fires, so ordinary hard-wrapped
    // Markdown and unknown-destination layout are never called defective.
    // The destination arms the scan independently of sourceMode: a caller can
    // hand over Markdown source (rendered-markdown) for a destination that
    // still renders single newlines literally, and the layout defect is the
    // same one. Line endings are not a gate either — LF and CRLF both count
    // as one line break inside the scan, and the caller's source bytes are
    // never rewritten (sourceMap keeps every reported offset aligned).
    const requestedDestination = options.destination === undefined ? null : options.destination;
    const destination = DESTINATIONS.includes(requestedDestination) ? requestedDestination : null;
    const destinationFallback = requestedDestination !== destination ? requestedDestination : undefined;

    if (!text || text.trim().length === 0) {
      return {
        ...buildV2Defaults('UNSCORED', 'low'),
        score: 0,
        label: 'Empty',
        issues: [],
        stats: {
          wordCount: 0,
          contextMode,
          contextModeFallback,
          sourceMode,
          sourceModeFallback,
          destination,
          destinationFallback,
          maskedFrontmatter: 0,
          maskedHtmlComments: 0,
          ignoredRegions: 0,
          quotedLines: 0,
          maskedQuotes: 0,
        },
        tooShort: true,
      };
    }

    // Map each working-string code unit back to the caller's source. Every
    // length-changing preprocessing stage composes this map as it removes
    // characters, and results are translated before they leave the function.
    let sourceMap = identitySourceMap(text.length);

    // Context mode selects context-appropriate flagging. Accepted values:
    //   'general' (default) — full ruleset
    //   'technical' — skip title-case headers; individual prose-only rules
    //                 apply their own technical-context gates (only mode
    //                 that currently changes scoring)
    //   'marketing' — accepted; recorded in stats; scores same as general
    //   'personal'  — accepted; recorded in stats; scores same as general
    // Invalid values fall back to 'general' with stats.contextModeFallback set.
    // Mode validation: an unknown string (e.g. typo "tecnical") would
    // otherwise silently downgrade to general-mode behavior. Coerce to
    // 'general' and surface the original value in stats for traceability.
    let maskedFrontmatter = 0;
    let maskedHtmlComments = 0;

    // Author-marked ignore regions go first, in every source mode, so no
    // later pass sees the excluded passage. Masking keeps the length, so the
    // source map needs no update.
    const ignored = maskIgnoreRegions(text);
    text = ignored.text;
    const { ignoredRegions } = ignored;
    if (ignoredRegions > 0 || sourceMode !== 'rendered-markdown') {
      inputInertFences = inertFenceRanges(
        ignoredRegions > 0 ? fillIgnored(inputText, text) : inputText,
        sourceMode === 'rendered-markdown',
      );
    }

    if (sourceMode === 'rendered-markdown') {
      const rendered = maskRenderedMarkdown(text);
      text = rendered.text;
      maskedFrontmatter = rendered.maskedFrontmatter;
      maskedHtmlComments = rendered.maskedHtmlComments;
    }

    // Pre-pass: mask Markdown blockquotes before scoring. A human
    // reacting to AI text by quoting it shouldn't have the quoted block
    // counted against their own writing. A single `> ` line counts too
    // (#238). Masking instead of deleting keeps later issue and highlight
    // offsets aligned with the source file.
    const blockquotes = sourceMode === 'rendered-markdown'
      ? maskBlockquotes(text)
      : stripBlockquotes(text, sourceMap);
    text = blockquotes.text;
    if (blockquotes.sourceMap) sourceMap = blockquotes.sourceMap;
    const { quotedLines } = blockquotes;
    const blockquoteBreaks = blockquotes.blockquoteBreaks || new Set();
    syncListFences(text, sourceMode, {
      ignoredRegions,
      maskedFrontmatter,
      maskedHtmlComments,
      quotedLines,
    });

    // Pre-pass: the inline half of the blockquote escape hatch. Words inside
    // a double-quoted span belong to whoever is quoted (#238). Masking runs
    // before normalization, as blockquotes do, so bypass characters inside a
    // quotation raise no normalization flag. Masking keeps the length, so
    // the source map needs no update. The smart-punctuation check below
    // reads the unmasked text, because the blanked span would otherwise
    // count as a double space.
    const unquotedText = normalizeText(text).text;
    const quotes = maskQuotedSpans(text);
    text = quotes.text;
    const { maskedQuotes } = quotes;

    // Pre-pass: strip bypass-trick chars before pattern matching so
    // "delve" with a Cyrillic 'е' still hits Tier 1. Compose the map while
    // deleting characters so later offsets still address the source.
    // Counted on the quote-masked text, before normalization strips them.
    const zeroWidthInWord = zeroWidthInWordCount(text);
    const norm = normalizeText(text, sourceMap);
    text = norm.text;
    sourceMap = norm.sourceMap;
    workingSourceMap = sourceMap;
    syncNormalizedListFences(text, sourceMap, norm.flags);

    const wordCount = countWords(text);
    // Unsegmented-script check (GH-241): Chinese and Japanese carry no
    // inter-word spaces, so word segmentation cannot measure them — a long
    // document counts as one \S+ run and would misreport as "Too short",
    // while newline-wrapped lines each count as a word and would score
    // without segmentation. The check therefore runs before the word gate
    // and declines only when CJK characters dominate the non-whitespace
    // text, so short English documents with an incidental place name or
    // single Han character stay scorable. Unicode script properties cover
    // the complete Han, Hiragana, and Katakana repertoires (including
    // supplementary-plane and halfwidth forms); Hangul is space-separated
    // and segments fine, so it is excluded. Both counts use Unicode mode so
    // supplementary characters count as one code point rather than two UTF-16
    // code units.
    const cjkChars = (text.match(/[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]/gu) || []).length;
    const nonSpaceChars = (text.match(/\S/gu) || []).length;
    if (cjkChars > 0 && cjkChars * 2 >= nonSpaceChars) {
      return {
        ...buildV2Defaults('UNSCORED', 'low'),
        score: 0,
        label: 'Unsupported script',
        issues: [],
        stats: { wordCount, cjkChars, reason: 'unsegmented-script document: no inter-word spaces to count', contextMode, contextModeFallback, sourceMode, sourceModeFallback, destination, destinationFallback, maskedFrontmatter, maskedHtmlComments, ignoredRegions, quotedLines, maskedQuotes },
        unsupportedScript: true,
      };
    }
    if (wordCount < 10) {
      return {
        ...buildV2Defaults('UNSCORED', 'low'),
        score: 0,
        label: 'Too short',
        issues: [],
        stats: { wordCount, contextMode, contextModeFallback, sourceMode, sourceModeFallback, destination, destinationFallback, maskedFrontmatter, maskedHtmlComments, ignoredRegions, quotedLines, maskedQuotes },
        tooShort: true,
      };
    }
    if (wordCount > MAX_WORDS) {
      return {
        ...buildV2Defaults('UNSCORED', 'low'),
        score: 0,
        label: 'Text too long',
        issues: [],
        stats: { wordCount, contextMode, contextModeFallback, sourceMode, sourceModeFallback, destination, destinationFallback, maskedFrontmatter, maskedHtmlComments, ignoredRegions, quotedLines, maskedQuotes },
        tooLong: true,
      };
    }

    const tokens = tokenize(text);
    const paragraphs = getParagraphs(text);
    const sentences = getSentences(text);
    const issues = [];
    let rawScore = 0;

    // ── 1. Tier 1 words ──────────────────────────────────────────
    const tier1Found = new Set();
    // Maps an issue to the match positions its highlights may use, for checks
    // that pass over some matches of the same text (buildSentenceRegions).
    const highlightAt = new Map();
    for (const token of tokens) {
      if (contextMode === 'technical' && TECHNICAL_EXEMPT.has(token)) continue;
      if (Object.hasOwn(TIER1, token) && !tier1Found.has(token)) {
        tier1Found.add(token);
        issues.push({
          type: 'tier1',
          text: token,
          severity: 'high',
          suggestion: TIER1[token],
        });
      }
    }

    // Tier 1 multi-word phrases. Adds each distinct phrase (lowercased) to
    // `tier1Found` so the same phrase hit multiple times only produces one
    // issue — matches the downstream dedup behavior.
    for (const phrase of TIER1_PHRASES) {
      const regex = new RegExp(phrase.pattern.source, phrase.pattern.flags);
      const positions = [];
      let match;
      while ((match = regex.exec(text)) !== null) {
        const lower = match[0].toLowerCase();
        if (contextMode === 'technical' && TECHNICAL_EXEMPT.has(lower)) continue;
        if (phrase.skip && phrase.skip(text, match.index)) continue;
        positions.push(match.index);
        if (tier1Found.has(lower)) continue;
        tier1Found.add(lower);
        const issue = {
          // Clarity-band entries are wordiness edits, not frequency evidence.
          // Same fix, weaker claim — see the Tier 1A/1B split in SKILL.md.
          type: phrase.clarity ? 'tier1-clarity' : 'tier1',
          text: match[0],
          severity: phrase.clarity ? 'medium' : 'high',
          suggestion: phrase.replace,
        };
        if (phrase.sense) highlightAt.set(issue, positions);
        issues.push(issue);
      }
    }

    // ── 2. Tier 2 clusters ───────────────────────────────────────
    let tier2Clusters = 0;
    for (const para of paragraphs) {
      const paraTokens = tokenize(para);
      const found = [];
      const suggestions = {};
      for (const token of paraTokens) {
        if (contextMode === 'technical' && TECHNICAL_EXEMPT.has(token)) continue;
        if (Object.hasOwn(TIER2, token) && !found.includes(token)) {
          found.push(token);
          suggestions[token] = TIER2[token];
        }
      }
      for (const cond of TIER2_CONDITIONAL) {
        if (contextMode === 'technical' && TECHNICAL_EXEMPT.has(cond.word)) continue;
        if (!found.includes(cond.word) && cond.pattern.test(para)) {
          found.push(cond.word);
          suggestions[cond.word] = cond.suggestion;
        }
      }
      if (found.length >= 2) {
        tier2Clusters++;
        for (const word of found) {
          issues.push({
            type: 'tier2',
            text: word,
            severity: 'medium',
            suggestion: suggestions[word],
          });
        }
      }
    }

    // ── 3. Tier 3 density ────────────────────────────────────────
    const tier3Counts = {};
    for (const token of tokens) {
      const canonical = TIER3_LOOKUP.get(token);
      if (canonical) tier3Counts[canonical] = (tier3Counts[canonical] || 0) + 1;
    }
    // Flag at 3% of word count, but never below 3 occurrences. Previous
    // floor of 1 meant a 50-word text with one "significant" got flagged
    // as Tier 3 overuse, which was noise.
    const densityThreshold = Math.max(3, Math.floor(wordCount * 0.03));
    let tier3Flags = 0;
    for (const [word, count] of Object.entries(tier3Counts)) {
      if (count >= densityThreshold) {
        tier3Flags++;
        issues.push({
          type: 'tier3',
          text: `"${word}" x${count}`,
          severity: 'low',
          suggestion: `Overused (${count} times in ${wordCount} words)`,
        });
      }
    }

    // ── 4–21. Pattern categories ─────────────────────────────────
    issues.push(...matchPatterns(text, TRANSITIONS, 'transition', 'medium'));
    issues.push(...matchPatterns(text, CHATBOT_ARTIFACTS, 'chatbot', 'critical'));
    issues.push(...matchPatterns(text, SYCOPHANTIC, 'sycophantic', 'critical'));
    issues.push(...matchPatterns(text, FILLERS, 'filler', 'medium'));
    issues.push(...matchPatterns(text, GENERIC_CONCLUSIONS, 'generic-conclusion', 'medium'));
    issues.push(...matchPatterns(text, LETS_PATTERNS, 'lets-construction', 'medium'));
    issues.push(...matchPatterns(text, REASONING_ARTIFACTS, 'reasoning-artifact', 'critical'));
    issues.push(...matchPatterns(text, SIGNIFICANCE_INFLATION, 'significance-inflation', 'high'));
    issues.push(...matchPatterns(text, ROLE_INFLATION, 'role-inflation', 'medium'));
    issues.push(...matchPatterns(text, VAGUE_ATTRIBUTIONS, 'vague-attribution', 'critical'));
    issues.push(...matchPatterns(text, HOLLOW_INTENSIFIERS, 'hollow-intensifier', 'medium'));
    issues.push(...matchPatterns(text, EMOTIONAL_FLATLINE, 'emotional-flatline', 'low'));
    issues.push(...matchPatterns(text, LINGERING_ATTENTION, 'lingering-attention', 'medium'));
    issues.push(...matchPatterns(text, NOVELTY_INFLATION, 'novelty-inflation', 'medium'));
    issues.push(...matchPatterns(text, CUTOFF_DISCLAIMERS, 'cutoff-disclaimer', 'critical'));
    issues.push(...matchPatterns(text, AI_PLACEHOLDERS, 'ai-placeholder', 'critical'));
    issues.push(...matchPatterns(text, AI_CITATION_MARKUP, 'ai-citation-markup', 'critical'));
    issues.push(...matchPatterns(text, AI_UTM_SOURCE, 'ai-utm-source', 'critical'));
    issues.push(...matchPatterns(text, TEMPLATE_PHRASES, 'template-phrase', 'high'));
    issues.push(...matchPatterns(text, FALSE_CONCESSION, 'false-concession', 'medium'));
    issues.push(...matchPatterns(text, RHETORICAL_QUESTIONS, 'rhetorical-question', 'medium'));
    issues.push(...matchPatterns(text, HEDGE_STACK, 'hedge-stack', 'high'));
    issues.push(...matchPatterns(text, FUTURE_NARRATIVE, 'future-narrative', 'high'));
    issues.push(...matchPatterns(text, REAL_ACTUAL_INFLATION, 'real-actual-inflation', 'medium'));
    issues.push(...matchPatterns(text, SOCIAL_CTA_CLOSER, 'social-cta-closer', 'high'));
    issues.push(...matchPatterns(text, PERFORMED_INSIGHT, 'performed-insight', 'medium'));
    const stagedDiscoveryIssues = matchPatterns(text, STAGED_DISCOVERY, 'performed-insight', 'medium');
    issues.push(...stagedDiscoveryIssues);
    issues.push(...matchPatterns(text, NEGATION_CHAIN, 'negation-chain', 'high'));
    // Reveals flag alone; contrasts and minimizers need a nearby frame. See
    // NEGATIVE_PARALLELISM_*. highlightAt maps a reported issue to the match
    // positions buildSentenceRegions should highlight instead of a text search.
    // A minimizer that starts a full frame is that frame, not a second one. One
    // nested later inside a frame stays a minimizer of its own, so a frame that
    // fails its gate cannot take an independent minimizer down with it.
    const npReveals = matchPatterns(text, NEGATIVE_PARALLELISM_REVEAL, 'negative-parallelism', 'high');
    const npContrasts = matchPatterns(text, NEGATIVE_PARALLELISM_CONTRAST, 'negative-parallelism', 'high');
    const npFrames = [...npReveals, ...npContrasts];
    const npMinimizers = matchPatterns(text, NEGATIVE_PARALLELISM_MINIMIZER, 'negative-parallelism', 'high')
      .filter((m) => !npFrames.some((f) => m.index === f.index));
    issues.push(...negativeParallelismIssues(text, npReveals, npContrasts, npMinimizers, highlightAt));
    issues.push(...matchPatterns(text, TRADEOFF_FREE_PROMISE, 'tradeoff-free-promise', 'medium'));
    issues.push(...matchPatterns(text, TRAILING_SIGNIFICANCE_PARTICIPLE, 'trailing-significance-participle', 'medium'));
    issues.push(...matchPatterns(text, LESS_MORE_REFRAME, 'less-more-reframe', 'medium'));
    issues.push(...matchPatterns(text, DEV_BLOG_BOILERPLATE, 'dev-blog-boilerplate', 'medium'));
    issues.push(...findUnnecessaryHyphenation(text));

    // ── Tier 1 v2: formulaic openers + parenthetical hedges ──────────
    issues.push(...matchPatterns(text, FORMULAIC_OPENERS, 'formulaic-opener', 'high'));
    issues.push(...matchPatterns(text, SPECULATIVE_OPENERS, 'speculative-opener', 'high'));
    issues.push(...matchPatterns(text, LAUNCH_INTROS, 'launch-intro', 'high'));
    issues.push(...matchPatterns(text, CROWD_CONTRAST, 'crowd-contrast', 'medium'));
    issues.push(...matchPatterns(text, FAKE_CASUAL_PROPS, 'fake-casual-prop', 'high'));
    issues.push(...matchPatterns(text, PARENTHETICAL_HEDGE, 'parenthetical-hedge', 'medium'));

    // Title-case headers — gated to marketing/personal/general modes
    // (technical mode legitimately uses Title Case section headers).
    if (contextMode !== 'technical') {
      const titleHits = matchPatterns(text, [TITLE_CASE_HEADER], 'title-case-header', 'medium');
      // Drop matches that look like proper-noun titles (single line, all
      // tokens capitalized incl. function words) — that's headline style,
      // not the AI-section-header tell which has mid-sentence "And".
      //
      // The prefix strip is load-bearing. matchPatterns reports match[0], so a
      // Markdown hit arrives as "## Terms Of Service" and `##` counts as a
      // token — silently lowering this guard from four content words to three
      // for headings only, which is exactly the class it exists to protect.
      // "## Terms Of Service", "## Bank Of America" and "## Table Of Contents"
      // all flagged as a result: ordinary human headings, on a detector whose
      // stated first priority is not firing on human writing.
      const filtered = titleHits.filter((h) => {
        const title = h.text.replace(MD_HEADING_PREFIX, '');
        const tokens = title.trim().split(/\s+/);
        if (tokens.length < 4) return false;

        // The function word must be MID-title, which is what the comment above
        // has always said and what the test never enforced. A leading "The"
        // satisfied a bare /\bThe\b/, so ordinary human headings flagged:
        // "## The New Security Landscape", "## The Microsoft Approach to
        // Identity", "### The Four Keys to a Successful and Secure Modern
        // Workplace". Measured across 81 files that provably predate LLMs
        // (2018-19 eBooks, 2020 posts): 13 false positives, every one opening
        // with "The", against zero on main.
        //
        // "## Benefits And Strategic Considerations" -- the actual tell, and
        // this rule's own fixture -- is untouched: its "And" is interior.
        return FUNCTION_WORD.test(tokens.slice(1).join(' '));
      });
      const fences = filtered.length ? fenceRanges(text) : [];
      issues.push(...filtered.filter((h) => !inFenceRange(fences, h.index)));
    }

    // ── Normalization-trigger flag ───────────────────────────────────
    // ZWSPs or homoglyphs in pasted prose are near-dispositive: humans
    // don't insert these into their own writing. Single roleplay marker
    // can be a false positive on Markdown emphasis (filtered to multi-
    // word inner already), so requires ≥2.
    if (zeroWidthInWord > 0 || norm.flags.homoglyph >= 2) {
      issues.push({
        type: 'normalization-flag',
        text: `${zeroWidthInWord} zero-width + ${norm.flags.homoglyph} homoglyph swap${norm.flags.homoglyph === 1 ? '' : 's'}`,
        severity: 'critical',
        suggestion: 'Text contains invisible/lookalike chars typical of AI-humanizer bypass tools. Re-type from your own keyboard.',
      });
    }
    if (norm.flags.roleplay >= 2) {
      issues.push({
        type: 'normalization-flag',
        text: `${norm.flags.roleplay} *roleplay-action* markers stripped`,
        severity: 'high',
        suggestion: 'Paired *action* markers are a chat-model artifact.',
      });
    }

    // Em dashes in list-item separator position — a bulleted or numbered
    // list item opening with a bolded lead term or markdown link, then the
    // dash ("- **Term** — desc", "- [label](url) — desc") — are
    // definition-list typography, not prose punctuation. Shared by the
    // smart-punct signature below and the em-dash frequency check (§22).
    // An optional parenthetical or inline-code span may sit between the bold
    // lead term and the dash — "- **Lingering-attention claims**
    // (`lingering-attention`) — the share-post frame…" is the same definition
    // typography as the bare form. Found by the self-scan (see PROOF.md, #67).
    // The leading indent is \s minus line terminators: a bare ^\s* under the
    // m flag rescanned every following blank line from each line start, so a
    // long run of U+2028/U+2029 (line terminators that \s also matches) took
    // quadratic time. Every match still ends at the same dash, so the count is
    // unchanged.
    const SEPARATOR_DASH_RE = /^[^\S\n\r\u2028\u2029]*(?:[-*+]|\d+[.)])\s+(?:\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\n]*\))(?:[ \t]*(?:\([^)\n]*\)|`[^`\n]+`))?[ \t]*—/gm;
    // The same typography in HTML source: an <li> that opens with a
    // <strong>/<b> lead term or an <a> link of at most five words, then the
    // dash (#351). A longer bold span is a clause, not a term. Only the
    // first child of the item counts, so a prose dash later in a list item,
    // or any dash outside <li>, still counts. `&mdash;` entities are never
    // counted as em dashes, so they need no carve-out.
    const SEPARATOR_DASH_HTML_RE = /^[ \t]*<li\b[^>\n]*>[ \t]*(?:<(strong|b)\b[^>\n]*>[ \t]*[^<\s]+(?:[ \t]+[^<\s]+){0,4}[ \t]*<\/\1>|<a\b[^>\n]*>[ \t]*[^<\s]+(?:[ \t]+[^<\s]+){0,4}[ \t]*<\/a>)(?:[ \t]*(?:\([^)\n]*\)|<code\b[^>\n]*>[^<\n]+<\/code>))?[ \t]*—/gim;
    // Minified or single-line HTML puts several <li> items on one line, and
    // the regex above is line-anchored. Starting each <li> that directly
    // follows a closing `>` (`<ul><li>`, `</li> <li>`) on its own line gives
    // every item the same check; each scan then ends at the next item, so it
    // stays linear. An `<li>` quoted mid-sentence is not split off, so its dash
    // still counts; inline code is masked before the count, so an `<li>` quoted
    // there adds no dash at all. This copy is used only for the count.
    const LI_AFTER_TAG_RE = /(>[ \t]*)(<li\b)/gi;
    function countSeparatorDashes(value) {
      const html = /<li\b/i.test(value) ? value.replace(LI_AFTER_TAG_RE, '$1\n$2') : value;
      return (value.match(SEPARATOR_DASH_RE) || []).length
        + (html.match(SEPARATOR_DASH_HTML_RE) || []).length
        + countVersionHeadingDashes(value);
    }

    // Keep-a-Changelog version headings (`## [3.21.0] — 2026-07-30`) join a
    // label to a value exactly as a list separator does. Deliberately narrow:
    // a bracketed or bare semver token, then a dash, then an ISO date, and
    // nothing else on the line. Ordinary prose dashes in headings still count,
    // because SKILL.md applies the em-dash rule to headings too.
    function countVersionHeadingDashes(value) {
      let count = 0;
      for (const rawLine of value.split(/\r\n|\n|\r/)) {
        let end = rawLine.length;
        while (end > 0 && (rawLine[end - 1] === ' ' || rawLine[end - 1] === '\t')) end -= 1;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawLine.slice(Math.max(0, end - 10), end))) continue;
        let cursor = end - 10;
        while (cursor > 0 && (rawLine[cursor - 1] === ' ' || rawLine[cursor - 1] === '\t')) cursor -= 1;
        if (rawLine[cursor - 1] !== '\u2014') continue;
        cursor -= 1;
        while (cursor > 0 && (rawLine[cursor - 1] === ' ' || rawLine[cursor - 1] === '\t')) cursor -= 1;
        const prefix = rawLine.slice(0, cursor);
        const heading = /^#{1,6}[ \t]+/.exec(prefix);
        if (!heading) continue;
        let version = prefix.slice(heading[0].length);
        if (version.startsWith('[')) {
          if (!version.endsWith(']')) continue;
          version = version.slice(1, -1);
        } else if (version.endsWith(']')) {
          version = version.slice(0, -1);
        }
        if (version.includes(']')) continue;
        if (/^v?\d+\.\d+\.\d+/.test(version)) count += 1;
      }
      return count;
    }

    // ── Smart-punctuation co-occurrence signature ────────────────────
    // Curly punctuation + prose em dash + Oxford comma, with no sampled
    // spacing or common-contraction anomalies,
    // can also come from house style or editor settings. Keep the existing
    // narrow shape as a low-priority style check in plain source only.
    // Rendered Markdown deliberately preserves publication typography.
    // This finding has no weight or classifier corroborator. Separator-only
    // dashes do not complete the shape, and the spacing/contraction checks
    // below are limited heuristics, not proof that a document has no typos.
    if (sourceMode === 'plain') {
      const hasCurly = /[“”‘’]/.test(text);
      const totalEmDashes = (text.match(/—/g) || []).length;
      const separatorEmDashes = countSeparatorDashes(text);
      const hasEmDash = totalEmDashes > separatorEmDashes;
      const oxfordHit = text.match(/\b\w+,\s+\w+,\s+and\s+\w+/g);
      const hasOxford = (oxfordHit?.length || 0) >= 1;
      const doubleSpaces = (unquotedText.match(/[^.!?]  +/g) || []).length;
      const missingApos = /\b(?:dont|wont|cant|isnt|wasnt|shouldnt|wouldnt|couldnt|youre|theyre|its\s+a\s+\w+ing)\b/i.test(text);
      const clean = doubleSpaces === 0 && !missingApos;
      const signals = [hasCurly, hasEmDash, hasOxford, clean].filter(Boolean).length;
      if (signals >= 4 && wordCount >= 80) {
        issues.push({
          type: 'smart-punct-signature',
          text: 'curly punctuation + prose em dash + Oxford comma',
          severity: 'low',
          suggestion: 'Check destination style before changing punctuation. Preserve house-style typography; this combination is not evidence of AI authorship.',
        });
      }
    }

    // ── Punctuation distribution mode ────────────────────────────────
    // Humans cluster trimodal across paragraphs (some paras heavy, some
    // light, some none). AI converges on a normal distribution. We can't
    // run a real modality test client-side, but we can flag the AI
    // signature: low variance of per-paragraph punctuation density.
    // Requires ≥4 paragraphs to be meaningful.
    if (paragraphs.length >= 4) {
      const densities = paragraphs.map((p) => {
        const words = (p.match(/\S+/g) || []).length;
        if (words < 5) return null;
        const puncts = (p.match(/[,;:—()]/g) || []).length;
        return puncts / words;
      }).filter((d) => d !== null);
      if (densities.length >= 4) {
        const mean = densities.reduce((a, b) => a + b, 0) / densities.length;
        const variance = densities.reduce((s, d) => s + (d - mean) ** 2, 0) / densities.length;
        const cv = mean > 0 ? Math.sqrt(variance) / mean : 0;
        // CV < 0.25 across paragraphs means each paragraph has the same
        // punctuation density — the AI signature. Humans usually swing
        // wider. Threshold derived from stylometry papers (arxiv 2507.00838).
        if (cv < 0.25 && mean >= 0.04) {
          issues.push({
            type: 'punct-distribution',
            text: `Punctuation density uniform across paragraphs (CV=${cv.toFixed(2)})`,
            severity: 'medium',
            suggestion: 'AI text holds punctuation density steady; human writers swing between dense and sparse paragraphs.',
          });
        }
      }
    }

    // ── Function-word trigram entropy ────────────────────────────────
    // POS-trigram entropy is the academic signal; function-word trigram
    // entropy approximates it without a tagger (function words ARE the
    // closed-class POS classes). AI text has lower entropy because LLM
    // sampling collapses onto a narrower set of grammatical templates.
    //
    // Method: extract function-word indicators per sentence, build
    // trigrams over the sequence, compute Shannon entropy. Bins below
    // threshold flag.
    if (wordCount >= 150) {
      const FUNC_WORDS = new Set([
        'the', 'a', 'an', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'with',
        'from', 'as', 'is', 'was', 'are', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
        'do', 'does', 'did', 'will', 'would', 'should', 'could', 'may', 'might', 'must', 'can',
        'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'there', 'here',
        'we', 'our', 'us', 'i', 'you', 'your', 'he', 'she', 'his', 'her', 'him', 'not', 'no', 'so',
        'if', 'then', 'than', 'when', 'where', 'which', 'who', 'what', 'how', 'why', 'because',
      ]);
      const seq = tokens.map((t) => FUNC_WORDS.has(t) ? t : '_').filter((_, i, arr) => arr[i] !== '_' || (i > 0 && arr[i - 1] !== '_'));
      if (seq.length >= 50) {
        const trigrams = {};
        for (let i = 0; i < seq.length - 2; i++) {
          const tg = `${seq[i]}|${seq[i + 1]}|${seq[i + 2]}`;
          trigrams[tg] = (trigrams[tg] || 0) + 1;
        }
        const total = seq.length - 2;
        let entropy = 0;
        for (const c of Object.values(trigrams)) {
          const p = c / total;
          entropy -= p * Math.log2(p);
        }
        // Normalize by log2(distinct trigrams) so entropy ranges roughly
        // 0..1 and threshold is interpretable. Empirical threshold: human
        // prose ~0.85-0.95 normalized, AI prose ~0.70-0.82.
        const distinctCount = Object.keys(trigrams).length;
        const normalized = distinctCount > 1 ? entropy / Math.log2(distinctCount) : 1;
        if (normalized < 0.82 && total >= 50) {
          issues.push({
            type: 'fnword-trigram-entropy',
            text: `Function-word trigram entropy ${normalized.toFixed(2)} (low)`,
            severity: 'medium',
            suggestion: 'Grammatical structure is unusually repetitive. AI sampling collapses onto narrower templates than human writing.',
          });
        }
        // Degenerate case: single distinct trigram repeated across the
        // whole document is the strongest possible AI signal but the
        // normalized fallback returns 1.0 (= "fully human"), inverting
        // the signal. Catch it explicitly.
        if (distinctCount === 1 && total >= 50) {
          issues.push({
            type: 'fnword-trigram-entropy',
            text: 'Single function-word trigram repeated across document',
            severity: 'high',
            suggestion: 'Grammatical structure is fully degenerate — every clause uses the same function-word skeleton.',
          });
        }
      }
    }

    // ── Cross-paragraph burstiness ───────────────────────────────────
    // We already check within-paragraph sentence-length uniformity. AI
    // is also flat ACROSS paragraphs — every paragraph has roughly the
    // same sentence-length variance. Humans vary: terse paras next to
    // discursive paras. Measure variance of CV across paragraphs.
    if (paragraphs.length >= 4) {
      const cvs = paragraphs.map((p) => {
        const sents = getSentences(p);
        if (sents.length < 3) return null;
        const lens = sents.map(countWords);
        const m = lens.reduce((a, b) => a + b, 0) / lens.length;
        if (m === 0) return null;
        const v = lens.reduce((s, l) => s + (l - m) ** 2, 0) / lens.length;
        return Math.sqrt(v) / m;
      }).filter((c) => c !== null);
      if (cvs.length >= 4) {
        const cvMean = cvs.reduce((a, b) => a + b, 0) / cvs.length;
        const cvVar = cvs.reduce((s, c) => s + (c - cvMean) ** 2, 0) / cvs.length;
        const cvStd = Math.sqrt(cvVar);
        // Std-of-CV below 0.08 means every paragraph has roughly the same
        // internal rhythm — AI signature. Human prose typically swings
        // 0.15-0.40 across paragraphs of mixed purpose.
        if (cvStd < 0.08 && cvMean < 0.45) {
          issues.push({
            type: 'cross-para-burstiness',
            text: `Sentence-rhythm uniform across paragraphs (σCV=${cvStd.toFixed(2)})`,
            severity: 'medium',
            suggestion: 'Every paragraph has the same internal rhythm. Humans vary cadence between terse and discursive paragraphs.',
          });
        }
      }
    }

    // ── Tier 3 multi-word phrase density ─────────────────────────
    // Two complementary rules:
    //   (a) Per-phrase density — same gating as single-word Tier 3: each
    //       phrase fine alone, repetition is the tell. Threshold = 2.
    //   (b) Cross-phrase clustering — ≥3 *distinct* boilerplate phrases
    //       in one piece. LLMs varying their own boilerplate often use
    //       each phrase only once but stack 5-10 across the text. The
    //       per-phrase rule misses this; the cluster rule catches it.
    // Track non-overlapping match spans so a longer phrase swallowing a
    // shorter one (e.g., "designed for long-term sustainability" matches
    // both "designed for long-term" AND "long-term sustainability") only
    // contributes one distinct hit. Without dedup the cluster threshold
    // can be reached by a single sentence stacking overlapping regexes.
    const claimedSpans = [];
    function spanOverlaps(start, end) {
      for (const [s, e] of claimedSpans) {
        if (start < e && end > s) return true;
      }
      return false;
    }
    let distinctPhrasesHit = 0;
    for (const phrase of TIER3_PHRASES) {
      const regex = new RegExp(phrase.source, phrase.flags);
      const phraseSpans = [];
      let phraseMatch;
      while ((phraseMatch = regex.exec(text)) !== null) {
        const start = phraseMatch.index;
        const end = start + phraseMatch[0].length;
        if (!spanOverlaps(start, end)) {
          phraseSpans.push([start, end, phraseMatch[0]]);
        }
      }
      if (phraseSpans.length === 0) continue;
      for (const [s, e] of phraseSpans) claimedSpans.push([s, e]);
      distinctPhrasesHit++;
      if (phraseSpans.length >= 2) {
        issues.push({
          type: 'tier3-phrase',
          text: `"${phraseSpans[0][2].toLowerCase()}" x${phraseSpans.length}`,
          severity: 'medium',
          suggestion: `Boilerplate phrase repeated ${phraseSpans.length}× — replace at least one with specifics`,
        });
      }
    }
    if (distinctPhrasesHit >= 3) {
      issues.push({
        type: 'tier3-phrase-cluster',
        text: `${distinctPhrasesHit} distinct boilerplate phrases`,
        severity: 'high',
        suggestion: 'Several stock crypto/web3 phrases stacked in one piece. Rewrite around one specific claim or observation.',
      });
    }

    // ── Hashtag stuffing ─────────────────────────────────────────
    // 6+ hashtags in a single post is rare for thoughtful humans and
    // near-universal for LLM-generated social posts. Counted globally,
    // not per-paragraph, since the trailing hashtag block is the shape
    // we care about.
    // Match #tag at start of text or after any non-word char (whitespace,
    // punctuation, line breaks). URL fragments are already excluded
    // because the char immediately before `#` in a URL path is always
    // a word char (e.g. `example.com/page#section` — `e` before `#`).
    // Earlier char class `[\s\\]` had a literal backslash and silently
    // missed hashtags after sentence punctuation; an interim `[\s]` fix
    // on origin only caught whitespace-preceded tags.
    // Code is masked, and non-tag `#` forms and links to a heading are
    // subtracted first — see maskCode, isSocialTag and ANCHOR_LINK_START.
    // Without them a changelog paragraph citing six issue numbers, or a
    // palette listing six hex colours, scored as a tag block.
    const hashtagText = maskCode(text);
    const hashtagMatches = [...hashtagText.matchAll(/(?:^|\W)#(\w[\w-]*)/g)]
      .filter((m) => isSocialTag(m[1])
        && !ANCHOR_LINK_START.test(hashtagText.slice(Math.max(0, m.index - 12), m.index + 1)));
    if (hashtagMatches.length >= 6) {
      issues.push({
        type: 'hashtag-stuff',
        text: `${hashtagMatches.length} hashtags`,
        severity: 'medium',
        suggestion: 'Cut to 2-3 specific tags or none. Long hashtag blocks read as bot output.',
      });
    }

    // ── Bullet list of bare noun phrases ─────────────────────────
    // ≥5 consecutive bullet items that are short (≤6 words) and contain
    // no finite-verb / modal token. Catches the "Stable mining efficiency
    // / Reliable pool connectivity / Optimized RandomX performance ..."
    // shape LLMs default to. Markdown bullets, escaped Markdown bullets,
    // unicode bullets, and dashes are all matched. Numbered lists are
    // excluded — those have a separate "numbered list inflation" rule.
    //
    // Note: verbRe covers auxiliaries and modals ("was", "will", "can",
    // etc.). Regular past-tense verbs ("fixed", "removed") are not
    // matched here; instead, the ≤6-word length gate excludes most
    // real-world changelog lines, which tend to read "fixed the X that
    // was doing Y" (>6 words). Short two-word action items ("* fixed
    // bug") would pass both gates — an acceptable trade-off to avoid
    // false-negative risk from adjectives ending in -ed ("skilled",
    // "advanced") that share the same surface form.
    const lines = text.split(/\r?\n/);
    const parseBullet = (line) => {
      let cursor = 0;
      while (cursor < line.length && /\s/.test(line[cursor])) cursor += 1;
      if (!['*', '-', '•', '+'].includes(line[cursor])) return null;
      cursor += 1;
      const spacingStart = cursor;
      while (cursor < line.length && /\s/.test(line[cursor])) cursor += 1;
      if (cursor === spacingStart) return null;
      if (cursor >= line.length) return cursor - spacingStart >= 2 ? '' : null;
      return line.slice(cursor).trim();
    };
    const verbRe = /\b(?:is|are|was|were|has|have|had|will|would|should|must|do|does|did|can|could|may|might|am|been|being)\b/i;
    const fenceRe = /^\s*(?:```|~~~)/;
    let run = [];
    let blankStreak = 0;
    let inFence = false;
    function flushRun() {
      if (run.length >= 5) {
        const bareNP = run.filter((it) => {
          const wc = (it.match(/\S+/g) || []).length;
          return wc > 0 && wc <= 6 && !verbRe.test(it);
        });
        if (bareNP.length >= 5 && bareNP.length / run.length >= 0.75) {
          issues.push({
            type: 'bullet-np-list',
            text: `${run.length}-item bullet list of bare noun phrases`,
            severity: 'high',
            suggestion: 'Convert to a prose paragraph or merge items. Long lists of bare adj+noun pairs read as AI scaffolding.',
          });
        }
      }
      run = [];
      blankStreak = 0;
    }
    for (const line of lines) {
      if (fenceRe.test(line)) {
        // Code-fence toggle. Bullets inside fences are CLI flag docs or
        // option dumps, not prose AI scaffolding — flush any prose run
        // we were tracking and skip until the fence closes.
        flushRun();
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const bullet = parseBullet(line);
      if (bullet !== null) {
        run.push(bullet);
        blankStreak = 0;
      } else if (line.trim() === '') {
        // A single blank line inside a list is normal Markdown spacing;
        // two or more blank lines break the run, since visually-disjoint
        // bullet sections shouldn't merge into one logical list.
        blankStreak++;
        if (blankStreak >= 2) flushRun();
      } else {
        flushRun();
      }
    }
    flushRun();

    // NOTE: "Wall-of-text replies" (SKILL.md) is deliberately NOT a
    // detector rule here. A first pass tried "reply-length text, >=4
    // sentences, zero newlines" as a structural gate — it broke the
    // "repeated Tier 1 phrase does not inflate score linearly" fixture
    // and, on reflection, would fire on any ordinary short paragraph
    // (a blog intro, a single-paragraph email) since "one paragraph with
    // no internal line break" is simply what continuous prose looks
    // like, not an AI-specific shape. The tell in SKILL.md depends on
    // knowing the text is conversational-reply register in the first
    // place, which the engine can't reliably infer from the bytes alone
    // (CONTRIBUTING.md: "a signal that fires on most normal prose is not
    // worth adding"). Left as an LLM-judgment rule; see CATEGORIES.md §C.

    // ── Destination-aware hard wrap (#122) ────────────────────────
    // A run of prose lines hard-wrapped inside the 60-90 column band that
    // ends mid-clause is an editor wrap, which a literal-newline destination
    // (GitHub PR/issue bodies, plain-text fields) renders as ragged
    // mid-sentence breaks. The caller must opt in: with destination unset or
    // unknown nothing here fires, so unknown-destination layout is never
    // called defective. The armed scan runs in both source modes and on both
    // line endings — LF and CRLF each split as one line break, and the
    // source bytes are never rewritten (sourceMap keeps reported offsets
    // aligned with the caller's text). Quoted and ignored material already
    // left `text` above (stripBlockquotes / maskQuotedSpans /
    // maskIgnoreRegions); maskCode blanks fenced and inline code here, the
    // same per-check call the hashtag and em-dash checks make. Indented
    // code, list continuations, headings, tables, thematic breaks, and
    // explicit hard-break syntax are excluded by line class below, plus the
    // narrow shape exclusions in every source mode: URI-only lines,
    // sign-off blocks, YAML front matter (scan-local, same three legs as
    // initialFrontmatterRange — the rendered pipeline's maskRenderedMarkdown
    // already blanks it there), and raw HTML blocks (tag-pair skip). Both
    // shape rules are computed from the scan's own lines inside this armed
    // block, so no other check's plain-mode masking changes. Style-only:
    // weight 0, so it changes no score, probability, confidence, or
    // classification (the paired fixture asserts that directly).
    if (destination !== null) {
      // Line endings are not part of the source contract: \r\n and a lone
      // \r each count as one break, matching the rest of the engine.
      const scanLines = maskCode(text).split(/\r\n|\r|\n/);
      const scanCount = scanLines.length;
      // maskQuotedSpans blanks "…" inside double quotes (keeping only .!?),
      // so keep the aligned pre-quote-mask lines to recognize quoted ellipses.
      const unquotedLines = maskedQuotes > 0 ? unquotedText.split(/\r\n|\r|\n/) : null;
      const lineStarts = [0];
      const lineBreakRe = /\r\n|\r|\n/g;
      let lineBreakMatch;
      while ((lineBreakMatch = lineBreakRe.exec(text)) !== null) {
        lineStarts.push(lineBreakMatch.index + lineBreakMatch[0].length);
      }

      // Narrow shape exclusions (#122), computed only when the scan is armed.
      // Each is a conjunction of cheap line tests, not a document parser:
      //   URI-only  — the line is nothing but scheme-prefixed tokens. It is
      //               structure (a link list), and it must flush the run so
      //               prose cannot read through it.
      //   sign-off  — a closed opener list at a paragraph start, ending at
      //               the first blank line, the document end, or eight
      //               lines, and only when some line in that window carries
      //               an email address. The contact leg keeps an ordinary
      //               paragraph ("Thanks again for the review — mail me at
      //               …") from ever qualifying.
      //   front matter — line 0 opens with `---`, a closing `---` follows,
      //               and the first substantive line looks like a YAML
      //               mapping entry: the same three legs as
      //               initialFrontmatterRange, so a pair of thematic breaks
      //               around ordinary prose never qualifies.
      //   HTML block — a tag alone on its line
      //               opens a skip to the matching closing tag, capped at
      //               100 lines; no closer in range means no skip, so an
      //               unclosed tag fails open to scanning instead of
      //               swallowing the rest of the document.
      // Both shape rules run in every source mode (confirmed with the
      // maintainer): markup lines are not the author's prose either way,
      // and the finding's own advice — unwrap this paragraph — would
      // corrupt YAML or read as markup.
      const isUriOnlyLine = (l) => {
        const trimmed = l.trim();
        if (trimmed === '') return false;
        const tokens = trimmed.split(/\s+/);
        return tokens.every((token) => /^(?:https?:\/\/|mailto:|www\.)\S+$/i.test(token));
      };
      const isParagraphProseLine = (idx) => {
        if (idx < 0 || idx >= scanCount) return false;
        const l = scanLines[idx];
        if (l.trim() === '') return false;
        if (excludedLines.has(idx)) return false;
        if (/^\s/.test(l)) return false;
        if (/^#{1,6}(?:\s|$)/.test(l)) return false;
        if (/^(?:[-*+]|\d{1,9}[.)])(?:\s|$)/.test(l)) return false;
        if (l.startsWith('>')) return false;
        if (/^\|.*\|\s*$/.test(l) || l.includes(' | ')) return false;
        if (/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(l)) return false;
        if (/^\[[^\]]+\]:\s+\S/.test(l)) return false;
        if (isUriOnlyLine(l)) return false;
        return true;
      };
      const SIGN_OFF = /^[ \t]*(?:best regards|kind regards|warm regards|regards|many thanks|thanks again|cheers|sincerely|yours(?:\s+(?:truly|sincerely|faithfully))?|signed|on behalf of)(?:[,.:;!—–-]?|\s*--*)[ \t]*$/i;
      const EMAIL = /[\w.+-]+@[\w-]+\.[A-Za-z]{2,}/;
      const parseHtmlOpenTag = (l) => {
        const trimmed = l.trim();
        if (!trimmed.startsWith('<') || !trimmed.endsWith('>') || trimmed.startsWith('</') || trimmed.startsWith('<!--') || trimmed.startsWith('<!') || trimmed.endsWith('/>')) return null;
        const inner = trimmed.slice(1, -1).trim();
        const tagMatch = /^([A-Za-z][\w-]*)(?:\s+([\s\S]*))?$/.exec(inner);
        if (!tagMatch) return null;
        const tagName = tagMatch[1];
        const attrs = tagMatch[2];
        if (!attrs) return tagName.toLowerCase();
        let inDouble = false;
        let inSingle = false;
        for (let idx = 0; idx < attrs.length; idx += 1) {
          const ch = attrs[idx];
          if (ch === '"' && !inSingle) inDouble = !inDouble;
          else if (ch === "'" && !inDouble) inSingle = !inSingle;
          else if (!inDouble && !inSingle && (ch === '<' || ch === '>')) return null;
        }
        if (inDouble || inSingle) return null;
        return tagName.toLowerCase();
      };
      const parseHtmlCloseTag = (l) => {
        const m = /^<\/([A-Za-z][\w-]*)\s*>\s*$/.exec(l);
        return m ? m[1].toLowerCase() : null;
      };
      const excludedLines = new Set();
      // Initial YAML front matter, computed here from the scan's own lines
      // so no other check's plain-mode masking changes. In rendered-markdown
      // the pipeline's maskRenderedMarkdown already blanked these lines and
      // this is a no-op; in plain mode it is the only place they are skipped.
      // Both paths use initialFrontmatterRange's three legs, so they agree
      // by construction on what counts as front matter.
      if (scanLines.length >= 3 && /^---[ \t]*$/.test((scanLines[0] || '').replace(/^\uFEFF/, ''))) {
        let frontClose = -1;
        for (let j = 1; j < scanLines.length; j += 1) {
          if (/^---[ \t]*$/.test(scanLines[j])) {
            frontClose = j;
            break;
          }
        }
        if (frontClose > 0) {
          const yamlKey = /^[ \t]*(?:[A-Za-z0-9_.-]+|"[^"\r\n]+"|'[^'\r\n]+')[ \t]*:/;
          const firstContent = scanLines
            .slice(1, frontClose)
            .find((line) => line.trim() && !/^[ \t]*#/.test(line));
          if (firstContent && yamlKey.test(firstContent)) {
            for (let k = 0; k <= frontClose; k += 1) excludedLines.add(k);
          }
        }
      }
      {
        let openAt = 0;
        while (openAt < scanCount) {
          const tag = parseHtmlOpenTag(scanLines[openAt]);
          if (!tag) {
            openAt += 1;
            continue;
          }
          let depth = 1;
          let closeAt = -1;
          for (let j = openAt + 1; j < scanCount && j - openAt <= 100; j += 1) {
            const nextOpen = parseHtmlOpenTag(scanLines[j]);
            if (nextOpen === tag) depth += 1;
            const nextClose = parseHtmlCloseTag(scanLines[j]);
            if (nextClose === tag) {
              depth -= 1;
              if (depth === 0) {
                closeAt = j;
                break;
              }
            }
          }
          if (closeAt === -1) {
            openAt += 1;
            continue;
          }
          for (let k = openAt; k <= closeAt; k += 1) excludedLines.add(k);
          openAt = closeAt + 1;
        }
      }
      for (let i = 0; i < scanCount; i += 1) {
        if (!SIGN_OFF.test(scanLines[i]) || (i > 0 && scanLines[i - 1].trim() !== '')) {
          continue;
        }
        let end = i;
        while (end < scanCount && end - i < 8 && scanLines[end].trim() !== '') end += 1;
        if (scanLines.slice(i, end).some((line) => EMAIL.test(line))) {
          for (let k = i; k < end; k += 1) excludedLines.add(k);
        }
      }

      // Terminal punctuation closes a sentence, so the line is not a wrap;
      // clause punctuation, a lowercase continuation, or an unpunctuated
      // letter/digit/closing-bracket/quote ending before another paragraph line
      // marks a mid-clause break (#574).
      // Common abbreviations (e.g., i.e., etc.) before a lowercase continuation
      // do not terminate the sentence.
      // A sentence-ended line (".", "?", or "!") inside a continuing paragraph
      // continues the run (#572), provided the run contains mid-clause evidence
      // (to exclude one-sentence-per-line prose) and either would have fired
      // under the legacy rules (comma/sentence-end/lowercase) or includes at
      // least one lowercase-start continuation (to exclude all-capitalized
      // verse and address blocks). Ellipses always terminate a run.
      const ellipsisTerminal = /(?:…|\.{3,})[!?)"'”’\]]*$/;
      const sentenceEnd = /(?:(?<!\.)\.|[!?])[)"'”’\]]*$/;
      const abbreviationEnd = /\b(?:e\.g\.|i\.e\.|etc\.)[)"'”’\]]*$/i;
      const clauseEnd = /[,;:—–-]$/;
      const startsLower = (s) => /^\p{Ll}/u.test(s.trimStart().replace(/^[*_`\[]+/, ''));
      let runLength = 0;
      let runStartLine = -1;
      let runHasMidClause = false;
      let runAllClauseEnded = false;
      let runHasLowerContinuation = false;
      let legacyRunLength = 0;
      let legacyHasMidClause = false;
      let runHasMainEquivalent = false;
      const flushHardWrap = () => {
        // A run whose every line ends in clause punctuation is a block
        // written one clause per line — long-line verse, a postal address —
        // not an editor's column wrap, whose lines land mid-phrase and end
        // on a bare word. Unwrapping it would destroy the author's lineation
        // (#570). At least one bare-word line keeps ordinary wrapped prose
        // firing, and a sentence-ended line (".", "?", or "!") also counts
        // against the exclusion.
        if (
          runLength >= 3 &&
          runHasMidClause &&
          !runAllClauseEnded &&
          (runHasLowerContinuation || runHasMainEquivalent)
        ) {
          const runIndex = runStartLine >= 0 && runStartLine < lineStarts.length ? lineStarts[runStartLine] : undefined;
          issues.push({
            type: 'hard-wrap-artifact',
            text: `${runLength} consecutive prose lines hard-wrapped at 60–90 columns`,
            ...(runIndex !== undefined ? { index: runIndex } : {}),
            severity: 'low',
            suggestion: 'Unwrap this paragraph if the destination renders single newlines literally; keep intentional line breaks. Style-only — not evidence of AI authorship.',
          });
        }
        runLength = 0;
        runStartLine = -1;
        runHasMidClause = false;
        runAllClauseEnded = false;
        runHasLowerContinuation = false;
        legacyRunLength = 0;
        legacyHasMidClause = false;
        runHasMainEquivalent = false;
      };
      for (let i = 0; i < scanCount; i += 1) {
        const line = scanLines[i];
        let prose = false;
        if (isParagraphProseLine(i)) {
          const width = [...line.trimEnd()].length;
          // Below 60 columns is a short line (poetry, addresses); above 90
          // is not the narrow band editor wraps land in.
          if (width >= 60 && width <= 90 && !/(?:[ ]{2,}|\\)$/.test(line)) {
            prose = true;
          }
        }
        const trimmed = prose ? line.trimEnd() : line;
        const hasNextLower = i + 1 < scanCount && startsLower(scanLines[i + 1]);
        const hasNextParagraphLine = i + 1 < scanCount && !blockquoteBreaks.has(i) && isParagraphProseLine(i + 1);
        const isAbbrev = abbreviationEnd.test(trimmed) && hasNextLower;
        const isSentenceEnd = sentenceEnd.test(trimmed) && !isAbbrev;
        const isEllipsis =
          ellipsisTerminal.test(trimmed) ||
          (prose &&
            unquotedLines !== null &&
            unquotedLines.length === scanCount &&
            /["”][!?)"'”’\]]*$/.test(trimmed) &&
            ellipsisTerminal.test(unquotedLines[i].slice(0, trimmed.length)));
        const isTerminal = isEllipsis || (isSentenceEnd && !hasNextParagraphLine);
        const unpunctuatedWordOrBracketEnd = /[\p{L}\p{N})\]"'”’`]$/u.test(trimmed);
        const isLegacyMidClause = (!isSentenceEnd && hasNextLower) || clauseEnd.test(trimmed);
        const isMidClause =
          isLegacyMidClause ||
          (!isSentenceEnd && !isTerminal && hasNextParagraphLine && unpunctuatedWordOrBracketEnd);
        const qualifiesLegacy =
          prose &&
          !isTerminal &&
          (isLegacyMidClause || (isSentenceEnd && hasNextParagraphLine));
        const qualifies =
          qualifiesLegacy ||
          (prose && !isTerminal && isMidClause);
        if (qualifies) {
          if (runLength === 0) {
            runStartLine = i;
            runAllClauseEnded = true;
          }
          if ((hasNextLower && hasNextParagraphLine) || (runLength > 0 && startsLower(scanLines[i]))) {
            runHasLowerContinuation = true;
          }
          if (qualifiesLegacy) {
            legacyRunLength += 1;
            if (isLegacyMidClause) legacyHasMidClause = true;
            if (legacyRunLength >= 3 && legacyHasMidClause) runHasMainEquivalent = true;
          } else {
            legacyRunLength = 0;
            legacyHasMidClause = false;
          }
          if (isMidClause) runHasMidClause = true;
          if (!clauseEnd.test(trimmed)) runAllClauseEnded = false;
          runLength += 1;
          if (blockquoteBreaks.has(i)) flushHardWrap();
        } else flushHardWrap();
      }
      flushHardWrap();
    }

    // Confidence calibration is only flagged when it stacks (3+ instances).
    // Gating happens pre-dedup on raw match count, since that signals actual
    // stacking, not just vocabulary use.
    const confIssues = matchPatterns(text, CONFIDENCE_CALIBRATION, 'confidence-calibration', 'low');
    if (confIssues.length >= 3) issues.push(...confIssues);

    // ── 22. Em dash frequency ────────────────────────────────────
    // Match real em dashes, plus `--` only when surrounded by whitespace on at
    // least one side (skips CLI flags like --save-dev and YAML `---` blocks).
    // Separator-position em dashes (SEPARATOR_DASH_RE above) are excluded
    // from the rate. The list marker is required on purpose: a line-initial
    // "**Bold lead** — full sentence" outside a list is itself an AI tell
    // and still counts, as does a mid-sentence "**bold** — like this"
    // splice. Em dash only — the `--` substitute is never carved out.
    // Dashes inside fenced and inline code do not count (see maskCode): a
    // `--` in a shell command such as `git checkout -- file` is an argument
    // separator, and a dash inside a quoted sample is not the author's
    // punctuation. The `--` boundaries are read from the original text, since
    // masked code turns into spaces and would make `8000`--`8080` look spaced.
    const emDashText = maskCode(text);
    const rawEmDashCount = [...text.matchAll(/—|(?<=\s)--(?=\s|$)|(?<=^|\s)--(?=\s)/gm)]
      .filter((m) => emDashText[m.index] !== ' ').length;
    const separatorDashCount = countSeparatorDashes(emDashText);
    const emDashCount = rawEmDashCount - separatorDashCount;
    const emDashRate = emDashCount / (wordCount / 1000);
    if (emDashRate > 1) {
      issues.push({
        type: 'em-dash',
        text: `${emDashCount} em dashes in ${wordCount} words`,
        severity: 'medium',
        suggestion: 'Replace with commas, periods, or rewrite',
      });
    }

    // ── 23. Sentence length uniformity ───────────────────────────
    // Glossary entries ("**Term:** gloss", "- **Term** — gloss"; three or
    // more distinct terms, wrapped lines included) are glossary typography: their lengths are parallel by convention, so
    // they say nothing about prose rhythm. They leave the sample here and
    // nowhere else; the five-sentence gate and the 0.25 threshold stay as
    // they are, so prose around a glossary is still measured (#351).
    const glosslessText = withoutGlossaryEntries(text);
    const rhythmSentences = glosslessText === null ? sentences : getSentences(glosslessText);
    if (rhythmSentences.length >= 5) {
      const lengths = rhythmSentences.map(s => countWords(s));
      const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length;
      const variance = lengths.reduce((sum, l) => sum + Math.pow(l - avg, 2), 0) / lengths.length;
      const stdDev = Math.sqrt(variance);
      const cv = avg > 0 ? stdDev / avg : 0;

      if (cv < 0.25 && avg > 10) {
        issues.push({
          type: 'uniformity',
          text: `Sentence lengths cluster around ${Math.round(avg)} words (low variation)`,
          severity: 'medium',
          suggestion: 'Mix short punchy sentences with longer flowing ones',
        });
      }
    }

    // ── Type-token ratio (stylometric — vocabulary diversity) ────
    // TTR = distinct word types / total tokens, taken over each 200-token
    // window and averaged (movingAverageTTR). Whole-text TTR falls with
    // length whoever wrote the text: on the human documents in corpus/ its
    // median is 0.63 at 200 tokens, 0.37 at 2,000 and 0.28 at 6,000, so a
    // fixed threshold on it flagged every 6,000-word public-domain slice.
    // The windowed median stays between 0.62 and 0.64 at every length.
    // Within a window, human prose typically sits around 0.50–0.65 for
    // English; AI prose tends flatter (0.55–0.75 looks normal, but the
    // lower end of the *too-flat* tail at >=200 words is where the signal
    // lives — too FEW unique words for the length). This is the simplest
    // of the four stylometric signals identified in the May 2026 detection-
    // research review: no POS tagger required, no model, pure JS.
    //
    // Threshold tuning: flag only when the sample is large enough
    // that low TTR is meaningfully suspicious (>=200 tokens) AND TTR
    // is below 0.40 (very vocabulary-poor). Conservative on purpose;
    // false positives on short or topic-narrow human prose are easy
    // to trigger and would drown out other signals. The detector-
    // research lens flagged TTR as one of four stylometric add-ons.
    // One of the other three has since shipped in approximated form:
    // `cross-para-burstiness` covers sentence-length burstiness across
    // paragraphs. `fnword-trigram-entropy` is a related tagger-free
    // signal (it approximates POS-trigram entropy, not one of the
    // three). POS-bigram log-odds and function-word z-scores are
    // still TODO.
    if (tokens.length >= 200) {
      const diversity = movingAverageTTR(tokens, 200);
      if (diversity < 0.4) {
        issues.push({
          type: 'low-ttr',
          text: `Vocabulary diversity ${(diversity * 100).toFixed(1)}% (distinct words per 200-token window, ${tokens.length} tokens)`,
          severity: 'low',
          suggestion: 'Check whether a passage repeats an idea without adding detail. Keep precise terms. Limited vocabulary alone cannot establish authorship, especially in second-language writing.',
        });
      }
    }

    // ── 24. Paragraph length uniformity ──────────────────────────
    if (paragraphs.length >= 4) {
      const paraLengths = paragraphs.map(p => getSentences(p).length);
      const avg = paraLengths.reduce((a, b) => a + b, 0) / paraLengths.length;
      const allSimilar = paraLengths.every(l => Math.abs(l - avg) <= 1);
      if (allSimilar && avg >= 3) {
        issues.push({
          type: 'uniformity',
          text: `All paragraphs are ~${Math.round(avg)} sentences`,
          severity: 'low',
          suggestion: 'Vary paragraph length deliberately',
        });
      }
    }

    // ── 25. Bold overuse ─────────────────────────────────────────
    // A glossary's bold lead terms are its layout, not emphasis, and do not
    // count; see glossaryLeadStarts() for the one accepted shape (#351).
    const boldMatches = [...text.matchAll(/\*\*[^*]+\*\*/g)];
    const leads = glossaryLeadStarts(inputText, text);
    const boldCount = boldMatches.filter((m) => !leads.has(m.index)).length;
    if (boldCount > 3) {
      issues.push({
        type: 'formatting',
        text: `${boldCount} bold phrases`,
        severity: 'medium',
        suggestion: 'Strip bold from most; restructure to lead with key info',
      });
    }

    // ── Score from the deduped issue list ───────────────────────
    // Previously rawScore was accumulated inline per pattern hit, so
    // repeated hits of the same phrase (or overlapping matches) inflated
    // the score while the displayed issue list was deduplicated. That
    // produced the UX regression where a "heavy AI patterns" label sat
    // above a list of two items. Now the dedup runs first, then each
    // distinct issue contributes its category weight — so the number
    // reflects the same signals the user actually sees.
    // The staged-discovery phrase can contain the older "the most interesting
    // part" flatline match or sentence-initial "Turns out". Report the
    // enclosing signal once while leaving unrelated findings intact.
    const stagedDiscoverySpans = stagedDiscoveryIssues
      .map((issue) => ({ start: issue.index, end: issue.index + issue.text.length }));
    const nonOverlappingIssues = issues.filter((issue) =>
      (issue.type !== 'emotional-flatline' && issue.type !== 'performed-insight') ||
      stagedDiscoveryIssues.includes(issue) ||
      !Number.isInteger(issue.index) ||
      !stagedDiscoverySpans.some((span) =>
        issue.index >= span.start && issue.index + issue.text.length <= span.end
      )
    );
    const deduped = deduplicateIssues(nonOverlappingIssues);
    for (const issue of deduped) {
      rawScore += ISSUE_WEIGHTS[issue.type] ?? 2;
    }

    // Scale by text length: longer text gets more chances to trigger.
    const lengthFactor = Math.max(1, Math.log2(wordCount / 50));
    const normalizedScore = Math.min(100, Math.round(rawScore / lengthFactor));

    const label = getLabel(normalizedScore);

    // ── Sentence-region smoothing (HMM-style without an HMM) ─────────
    // Map each text-bearing issue back to its sentence indexes, then
    // merge adjacent flagged sentences into contiguous regions for UI
    // highlighting. Borrowed from GPTZero's sentence-highlighting model
    // — gives users "this paragraph is AI" rather than scattered hits.
    const regions = buildSentenceRegions(text, deduped, highlightAt);

    // Stats derived from the same deduped list so tier counts + patternCount
    // sum to `deduped.length`. Previously patternCount subtracted
    // `tier2Clusters` (a paragraph count) which produced inconsistent totals.
    const tier1Count = deduped.filter((i) => i.type === 'tier1').length;
    const tier2Count = deduped.filter((i) => i.type === 'tier2').length;
    const tier3Count = deduped.filter((i) => i.type === 'tier3').length;

    // ── Trinary classification (GPTZero-shaped) ──────────────────────
    // Decouples confidence from AI-proportion. Maps the 0-100 score plus
    // structural signals into HUMAN_ONLY / MIXED / AI_ONLY with a
    // confidence band. Thresholds are FN-biased: ambiguity routes to
    // MIXED, never AI_ONLY. Quote from GPTZero's design principle:
    // "biases the detector to prefer making less-harmful false-negative
    // errors over false-positive errors."
    // Dense-AI-vocab trifecta: ≥5 distinct tier1 hits + ≥2 tier2 cluster
    // paragraphs + ≥1 transition phrase, AND ≥150 words. Catches
    // saturated ChatGPT prose without firing on dense-jargon human
    // technical writing where the tier1 vocabulary (robust,
    // comprehensive, leverage, ecosystem) legitimately overlaps with
    // systems-programming idiom. Word-count gate prevents short ESL or
    // contrived adversarial sentences from tripping the corroborator.
    const tier1Distinct = new Set(deduped.filter((i) => i.type === 'tier1').map((i) => (i.text || '').toLowerCase())).size;
    const hasTier2Cluster = tier2Clusters >= 2;
    const hasTransition = deduped.some((i) => i.type === 'transition');
    const denseAIVocab = wordCount >= 150 && tier1Distinct >= 5 && hasTier2Cluster && hasTransition;

    const trinary = classifyTrinary({
      score: normalizedScore,
      issues: deduped,
      regions,
      normFlags: { ...norm.flags, zeroWidth: zeroWidthInWord },
      wordCount,
      denseAIVocab,
    });

    // Translate both dense issue indexes and half-open highlight boundaries.
    // Mapping the region end from its final retained code unit avoids pulling
    // a later removed roleplay marker into the highlighted source slice.
    remapFindingsToSource(deduped, regions, sourceMap);

    return {
      // Legacy fields preserved for existing callers.
      score: normalizedScore,
      label,
      issues: deduped,
      stats: {
        wordCount,
        tier1Count,
        tier2Count,
        tier2Clusters,
        tier3Count,
        tier3Flags,
        patternCount: deduped.length - tier1Count - tier2Count - tier3Count,
        contextMode,
        contextModeFallback,
        sourceMode,
        sourceModeFallback,
        destination,
        destinationFallback,
        maskedFrontmatter,
        maskedHtmlComments,
        ignoredRegions,
        normalization: norm.flags,
        quotedLines,
        maskedQuotes,
        unmappedHighlights: regions._unmapped ?? 0,
        denseAIVocab,
        tier1Distinct,
      },
      // Trinary API — shape mirrors GPTZero so integrators can swap.
      document_classification: trinary.classification,
      class_probabilities: trinary.probabilities,
      confidence_category: trinary.confidence,
      highlight_sentence_for_ai: regions,
    };
  }

  // ═══ Sentence regions + trinary classifier ═════════════════════════

  // Coarse sentence spans over the whole text, as [start, end) offsets.
  // Produces the same spans as the former /[^.!?]+[.!?]+|\S[^.!?]*$/g scan:
  // each span runs from the end of the previous one through the next run of
  // terminators, and a trailing fragment with no terminator starts at its
  // first non-space character. The regex version backtracked to the end of
  // the input at every position of a long terminator-free run, so a document
  // that ended in blank lines, or whose masked comments became whitespace,
  // cost O(n^2) (#235). This scan touches each character a bounded number
  // of times.
  const SENTENCE_TERMINATOR_RUN = /[.!?]+/g;
  const FIRST_NON_SPACE = /\S/g;
  function splitSentenceSpans(text) {
    const spans = [];
    const length = text.length;
    let pos = 0;
    while (pos < length) {
      SENTENCE_TERMINATOR_RUN.lastIndex = pos;
      const run = SENTENCE_TERMINATOR_RUN.exec(text);
      if (run === null) {
        FIRST_NON_SPACE.lastIndex = pos;
        const head = FIRST_NON_SPACE.exec(text);
        if (head !== null) spans.push([head.index, length]);
        break;
      }
      if (run.index === pos) {
        // Skip the entire bodyless run, not one character at a time: matching
        // every remaining suffix would make a long punctuation run quadratic.
        // If no later sentence terminator exists, the former regex's trailing
        // alternative starts at the LAST terminator of this run.
        const runEnd = pos + run[0].length;
        SENTENCE_TERMINATOR_RUN.lastIndex = runEnd;
        if (SENTENCE_TERMINATOR_RUN.exec(text) === null) {
          spans.push([runEnd - 1, length]);
          break;
        }
        pos = runEnd;
        continue;
      }
      const end = run.index + run[0].length;
      spans.push([pos, end]);
      pos = end;
    }
    return spans;
  }

  function buildSentenceRegions(text, issues, highlightAt = null) {
    // Split text into sentences with source offsets preserved so the UI
    // can highlight spans accurately. Sentence boundaries are coarse
    // (.!?) — fine for highlighting, not for linguistic correctness.
    const sentences = [];
    for (const [spanStart, spanEnd] of splitSentenceSpans(text)) {
      const raw = text.slice(spanStart, spanEnd);
      const sentenceText = raw.trim();
      if (sentenceText.length < 4) continue;
      // Trim boundary whitespace in both source modes, so a highlight starts
      // at its sentence rather than at the separators, stripped blockquote
      // lines or masked regions before it (avoid-ai-writing-mcp #16).
      // trimStart/trimEnd, not `\s*$`: that regex retries from every
      // position of a leading whitespace run and was quadratic on a span
      // that began with a masked comment block (#235).
      const start = spanStart + raw.length - raw.trimStart().length;
      const end = spanEnd - (raw.length - raw.trimEnd().length);
      sentences.push({ start, end, text: sentenceText });
    }
    if (sentences.length === 0) return [];

    // Map issue.text back to sentence indexes via substring search. Two
    // kinds of issue stay out of the AI-highlight regions. Summary signals
    // like "Punctuation density uniform across paragraphs" have no sentence
    // anchor — they contribute to the document-level signal but not to
    // highlights. Any category with authorship weight 0 is style-only by
    // definition, so it belongs in issues[] but never in a field reserved
    // for AI sentence highlights.
    // Filter by issue TYPE not text-regex: text-based filtering used to
    // drop legitimate phrase issues containing "across" / "density".
    const NON_HIGHLIGHT_TYPES = new Set([
      'punct-distribution',
      'cross-para-burstiness',
      'fnword-trigram-entropy',
      'smart-punct-signature',
      'hard-wrap-artifact',
      'normalization-flag',
      'uniformity',
      'em-dash',
      'formatting',
      'tier3',
      'tier3-phrase',
      'tier3-phrase-cluster',
      'hashtag-stuff',
      'bullet-np-list',
      'unnecessary-hyphenation',
    ]);
    const hits = sentences.map(() => ({ count: 0, weight: 0 }));
    const lowerText = text.toLowerCase();
    let unmappedHighlights = 0;
    for (const issue of issues) {
      if (!issue.text || issue.text.length > 200) continue;
      if (NON_HIGHLIGHT_TYPES.has(issue.type)) continue;
      if ((ISSUE_WEIGHTS[issue.type] ?? 2) === 0) continue;
      const needle = issue.text.toLowerCase();
      // A gated finding highlights only the positions that passed its gate.
      // A text search would also hit exempted matches of the same short
      // string ("is not simply X, but Y").
      const fixed = highlightAt && highlightAt.get(issue);
      if (fixed) {
        for (const at of fixed) {
          for (let i = 0; i < sentences.length; i++) {
            if (at >= sentences[i].start && at < sentences[i].end) {
              hits[i].count++;
              hits[i].weight += ISSUE_WEIGHTS[issue.type] ?? 2;
              break;
            }
          }
        }
        continue;
      }
      let idx = 0;
      let matched = false;
      while ((idx = lowerText.indexOf(needle, idx)) !== -1) {
        // Deduplicated verb issues must not highlight skipped noun matches.
        // Reuse the same predicate and retain all qualifying verb locations.
        if (issue.type === 'tier1-clarity' && needle === 'features' && featuresIsNoun(text, idx)) {
          idx += needle.length;
          continue;
        }
        matched = true;
        for (let i = 0; i < sentences.length; i++) {
          if (idx >= sentences[i].start && idx < sentences[i].end) {
            hits[i].count++;
            hits[i].weight += ISSUE_WEIGHTS[issue.type] ?? 2;
            break;
          }
        }
        idx += needle.length;
      }
      if (!matched) unmappedHighlights++;
    }

    // Window-merge contiguous flagged sentences. Allow 1 unflagged
    // sentence gap between two flagged ones (the "smoothing" — keeps
    // a single boring sentence from breaking what's clearly an AI
    // passage). A sentence is "flagged" if it has ≥1 hit.
    const regions = [];
    let cur = null;
    for (let i = 0; i < sentences.length; i++) {
      if (hits[i].count > 0) {
        if (cur === null) {
          cur = { startSentence: i, endSentence: i, start: sentences[i].start, end: sentences[i].end, hitCount: hits[i].count, weight: hits[i].weight };
        } else {
          cur.endSentence = i;
          cur.end = sentences[i].end;
          cur.hitCount += hits[i].count;
          cur.weight += hits[i].weight;
        }
      } else if (cur !== null) {
        // Allow one-sentence gap.
        const next = hits[i + 1];
        if (next && next.count > 0) {
          cur.endSentence = i;
          cur.end = sentences[i].end;
          continue;
        }
        regions.push(finalizeRegion(cur));
        cur = null;
      }
    }
    if (cur !== null) regions.push(finalizeRegion(cur));
    // Expose the unmapped-highlight count via a non-enumerable property
    // so the array length still reads naturally for consumers; the
    // analyzer pulls it into stats.unmappedHighlights for diagnostics.
    Object.defineProperty(regions, '_unmapped', { value: unmappedHighlights, enumerable: false });
    return regions;
  }

  function finalizeRegion(r) {
    // Map cumulative weight inside the region to a 0-1 score. Cap at 20
    // weight = 1.0 (matches Heavy threshold density).
    const score = Math.min(1, r.weight / 20);
    return {
      startSentence: r.startSentence,
      endSentence: r.endSentence,
      start: r.start,
      end: r.end,
      hitCount: r.hitCount,
      score: Math.round(score * 100) / 100,
    };
  }

  // FN-biased: false positives damage trust more than false negatives,
  // so MIXED is wide and AI_ONLY requires multiple signals. Quote from
  // GPTZero: "biases the detector to prefer making less-harmful
  // false-negative errors over false-positive errors."
  function classifyTrinary({ score, issues, regions, normFlags, wordCount, denseAIVocab }) {
    // Strong corroborators — each is near-dispositive on its own:
    //   - cutoff-disclaimer (LLM self-identifies as an AI)
    //   - reasoning-artifact + chatbot-artifact co-occurrence
    //   - normalization-flag at threshold (≥2 ZWSP or homoglyphs).
    //     Threshold parity prevents a single stray ZWSP in copy-paste
    //     from Word/Notion from flipping to AI_ONLY at score 0.
    //   - denseAIVocab: ≥4 distinct tier1 hits AND ≥1 tier2 cluster AND
    //     ≥1 transition phrase — the trifecta that saturated ChatGPT
    //     prose triggers without needing whitelisted stylometric hits.
    const hasCutoff = issues.some((i) => i.type === 'cutoff-disclaimer');
    const hasNormFlag = normFlags.zeroWidth >= 2 || normFlags.homoglyph >= 2;
    const hasReasoning = issues.some((i) => i.type === 'reasoning-artifact');
    const hasChatbot = issues.some((i) => i.type === 'chatbot');
    const strongCorrob =
      (hasCutoff ? 1 : 0) +
      (hasNormFlag ? 1 : 0) +
      (hasReasoning && hasChatbot ? 1 : 0) +
      (denseAIVocab ? 1 : 0);

    // Weak stylometric corroborators. The style-only smart-punct finding
    // must not alter classification, probabilities, or confidence even when
    // other findings already put the score near a classification boundary.
    const stylometricHits = ['punct-distribution', 'cross-para-burstiness', 'fnword-trigram-entropy']
      .filter((t) => issues.some((i) => i.type === t)).length;
    const weakCorrob = stylometricHits >= 2 ? 1 : 0;

    // Thresholds:
    //   score < 15 with no strong → HUMAN_ONLY
    //   strong ≥ 1 OR score ≥ 70 → AI_ONLY (lowered from 80; high
    //     density of AI vocab is sufficient evidence)
    //   score ≥ 40 with any corroborator → AI_ONLY
    //   everything else with score ≥ 15 → MIXED
    const totalCorrob = strongCorrob + weakCorrob;
    let classification;
    if (score < 15 && strongCorrob === 0) classification = 'HUMAN_ONLY';
    else if (strongCorrob >= 1 || score >= 70) classification = 'AI_ONLY';
    else if (score >= 40 && totalCorrob >= 1) classification = 'AI_ONLY';
    else classification = 'MIXED';

    // Humanizer-flag escalation: presence of bypass-trick chars is
    // adversarial signal. If a normalization-flag fired we already
    // counted it in strongCorrob → AI_ONLY. Confidence also gets a
    // floor of 'medium' in that case (an adversary actively evading
    // detection should never read as low-confidence noise).

    // Soft probability distribution. Hand-tuned, not calibrated
    // against the labeled corpora the repo now samples
    // (`scripts/dataset-hc3.js`, `scripts/dataset-raid.js`). Largest
    // class is computed as `1 - others` after rounding to guarantee
    // sum=1 exactly. Sub-1% drift would otherwise hide in toFixed.
    const aiSoft = Math.min(0.97, score / 100 + totalCorrob * 0.06 + strongCorrob * 0.08);
    let p;
    if (classification === 'HUMAN_ONLY') p = { human: Math.max(0.6, 1 - aiSoft), mixed: Math.min(0.35, aiSoft * 0.8), ai: Math.min(0.1, aiSoft * 0.3) };
    else if (classification === 'AI_ONLY') p = { human: Math.max(0.02, 1 - aiSoft - 0.05), mixed: 0.1, ai: aiSoft };
    else p = { human: Math.max(0.15, 0.6 - aiSoft * 0.5), mixed: 0.5, ai: aiSoft * 0.7 };
    const rawSum = p.human + p.mixed + p.ai;
    p.human = +(p.human / rawSum).toFixed(3);
    p.mixed = +(p.mixed / rawSum).toFixed(3);
    // Assign ai as the remainder so the three values sum to exactly 1.
    // Clamp to >= 0 in case rounding pushes human+mixed above 1 (the
    // remainder would otherwise show as -0 or -0.001 — surfaces as a
    // negative percentage in any UI doing Math.round(p.ai * 100)).
    p.ai = Math.max(0, +(1 - p.human - p.mixed).toFixed(3));
    const probabilities = p;

    // Confidence band:
    //   high   — strongCorrob ≥ 2, OR cutoff-disclaimer, OR score < 8 (clean long doc)
    //   medium — strongCorrob ≥ 1, OR score ≥ 45 with weak corroborator, OR score < 20
    //   low    — everything else
    let confidence;
    if (strongCorrob >= 2 || hasCutoff || (score < 8 && wordCount >= 100)) confidence = 'high';
    else if (strongCorrob >= 1 || (score >= 45 && weakCorrob >= 1) || score < 20) confidence = 'medium';
    else confidence = 'low';

    return { classification, probabilities, confidence };
  }

  function getLabel(score) {
    if (score === 0) return 'Clean';
    if (score <= 15) return 'Minimal AI signals';
    if (score <= 35) return 'Some AI patterns';
    if (score <= 60) return 'Moderate AI signals';
    if (score <= 80) return 'Strong AI signals';
    return 'Heavy AI patterns';
  }

  function getColor(score) {
    if (score <= 15) return '#44bb66';
    if (score <= 35) return '#88bb44';
    if (score <= 60) return '#ddaa00';
    if (score <= 80) return '#ff8833';
    return '#ff4444';
  }

  function deduplicateIssues(issues) {
    const seen = new Set();
    return issues.filter(issue => {
      const key = issue.type === 'hard-wrap-artifact' && Number.isInteger(issue.index)
        ? `${issue.type}:${issue.index}`
        : `${issue.type}:${issue.text.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // ─── Severity labels ──────────────────────────────────────────
  const SEVERITY_LABELS = {
    critical: 'P0',
    high: 'P1',
    medium: 'P2',
    low: 'P3',
  };

  const TYPE_LABELS = {
    'tier1': 'AI vocabulary',
    'tier1-clarity': 'Wordiness',
    'tier2': 'Word cluster',
    'tier3': 'Overused word',
    'transition': 'AI transition',
    'chatbot': 'Chatbot artifact',
    'sycophantic': 'Sycophantic tone',
    'filler': 'Filler phrase',
    'generic-conclusion': 'Generic conclusion',
    'lets-construction': '"Let\'s" opener',
    'reasoning-artifact': 'Reasoning artifact',
    'significance-inflation': 'Significance inflation',
    'role-inflation': 'Role inflation',
    'vague-attribution': 'Vague attribution',
    'hollow-intensifier': 'Hollow intensifier',
    // Keep the public type stable for API consumers; the user-facing name now
    // describes the stock framing that the regexes actually match.
    'emotional-flatline': 'Stock reaction framing',
    'lingering-attention': 'Lingering-attention claim',
    'novelty-inflation': 'Novelty inflation',
    'cutoff-disclaimer': 'Cutoff disclaimer',
    'template-phrase': 'Template phrase',
    'false-concession': 'False concession',
    'rhetorical-question': 'Rhetorical question',
    'confidence-calibration': 'Confidence stacking',
    'em-dash': 'Em dash overuse',
    'uniformity': 'Rhythm uniformity',
    'formatting': 'Formatting',
    'tier3-phrase': 'Boilerplate phrase',
    'tier3-phrase-cluster': 'Boilerplate cluster',
    'hashtag-stuff': 'Hashtag stuffing',
    'bullet-np-list': 'Bullet-NP list',
    'hedge-stack': 'Hedge-stacked prediction',
    'future-narrative': 'Generic future narrative',
    'real-actual-inflation': '"Real/actual" inflation',
    'social-cta-closer': 'Engagement-bait closer',
    'formulaic-opener': 'Formulaic opener',
    'speculative-opener': 'Speculative scenario opener',
    'launch-intro': 'Launch-copy introduction',
    'crowd-contrast': 'Dramatized crowd contrast',
    'fake-casual-prop': 'Fake-casual prop',
    'title-case-header': 'Title Case header',
    'parenthetical-hedge': 'Parenthetical hedge',
    'smart-punct-signature': 'Smart-punct signature',
    'punct-distribution': 'Punctuation distribution',
    'fnword-trigram-entropy': 'Grammar repetition',
    'cross-para-burstiness': 'Cross-paragraph rhythm',
    'normalization-flag': 'Bypass-trick chars',
    'low-ttr': 'Low vocabulary diversity',
    'ai-placeholder': 'Unfilled placeholder',
    'ai-citation-markup': 'Chatbot citation markup leak',
    'ai-utm-source': 'AI-tool URL parameter',
    'unnecessary-hyphenation': 'Unnecessary hyphenation',
    'performed-insight': 'Performed-insight phrase',
    'negation-chain': 'Negation chain',
    'negative-parallelism': 'Negative parallelism',
    'dev-blog-boilerplate': 'Dev-blog boilerplate',
    'hard-wrap-artifact': 'Hard-wrapped prose run',
    'tradeoff-free-promise': 'Tradeoff-free promise',
    'trailing-significance-participle': 'Trailing significance participle',
    'less-more-reframe': '"Less like X, more like Y" reframe',
  };

  // The pattern tables as plain data, keyed by issue type, for tooling that
  // re-emits them in another format (scripts/build-vale.js generates the Vale
  // style in `vale/` from this). Regexes are `{ source, flags }` strings, not
  // the live objects, so no `lastIndex` state is shared. A `gate` names logic
  // analyzeText applies on top of the table, so the table alone does not
  // reproduce a gated finding. Function fields (the `features` noun check,
  // computed hyphenation fixes) cannot be data: they become a `gate` note or
  // are left out. Not used by analyzeText. Bump `schemaVersion` on a change
  // to this shape, not on a change to the patterns.
  const PATTERN_TABLES = (() => {
    const re = (r) => ({ source: r.source, flags: r.flags });
    const list = (patterns) => patterns.map(re);
    const freeze = (value) => {
      if (value && typeof value === 'object') {
        for (const v of Object.values(value)) freeze(v);
        Object.freeze(value);
      }
      return value;
    };
    const NP_GATE = 'Reported only when another negative-parallelism frame starts within two sentences in the same paragraph.';
    const NP_MINIMIZER_GATE = 'Reported only when another negative-parallelism frame starts within two sentences in the same paragraph, or when the text holds two or more minimizers.';
    return freeze({
      schemaVersion: '0.1.0',
      types: {
        'tier1': {
          words: Object.entries(TIER1).map(([word, replace]) => ({ word, replace })),
          patterns: TIER1_PHRASES.filter((p) => !p.clarity).map((p) => ({ ...re(p.pattern), replace: p.replace })),
          gate: "`words` match whole lowercase tokens split on [\\w'-]+, so hyphenated and possessive forms do not count. The `technical` context skips TECHNICAL_EXEMPT terms.",
        },
        'tier1-clarity': {
          patterns: TIER1_PHRASES.filter((p) => p.clarity).map((p) => ({
            ...re(p.pattern),
            replace: p.replace,
            ...(p.skip ? { gate: 'Skipped where "features" reads as a noun (featuresIsNoun).' } : {}),
          })),
        },
        'tier2': {
          words: Object.entries(TIER2).map(([word, replace]) => ({ word, replace })),
          patterns: TIER2_CONDITIONAL.map((c) => ({ ...re(c.pattern), word: c.word, replace: c.suggestion })),
          gate: 'Reported only when two or more distinct listed words share a paragraph. The `technical` context skips TECHNICAL_EXEMPT terms.',
        },
        'tier3': {
          words: [...TIER3],
          gate: 'Reported only at max(3, floor(words * 0.03)) uses of one word; hyphenated words also match their dashless form.',
        },
        'tier3-phrase': {
          patterns: list(TIER3_PHRASES),
          gate: 'Reported only at the second non-overlapping use of one phrase.',
        },
        'tier3-phrase-cluster': {
          patterns: list(TIER3_PHRASES),
          gate: 'Reported only when three or more distinct phrases appear.',
        },
        'transition': { patterns: list(TRANSITIONS) },
        'chatbot': { patterns: list(CHATBOT_ARTIFACTS) },
        'sycophantic': { patterns: list(SYCOPHANTIC) },
        'filler': { patterns: list(FILLERS) },
        'generic-conclusion': { patterns: list(GENERIC_CONCLUSIONS) },
        'lets-construction': { patterns: list(LETS_PATTERNS) },
        'reasoning-artifact': { patterns: list(REASONING_ARTIFACTS) },
        'significance-inflation': { patterns: list(SIGNIFICANCE_INFLATION) },
        'role-inflation': { patterns: list(ROLE_INFLATION) },
        'vague-attribution': { patterns: list(VAGUE_ATTRIBUTIONS) },
        'hollow-intensifier': { patterns: list(HOLLOW_INTENSIFIERS) },
        'emotional-flatline': { patterns: list(EMOTIONAL_FLATLINE) },
        'lingering-attention': { patterns: list(LINGERING_ATTENTION) },
        'novelty-inflation': { patterns: list(NOVELTY_INFLATION) },
        'cutoff-disclaimer': { patterns: list(CUTOFF_DISCLAIMERS) },
        'ai-placeholder': { patterns: list(AI_PLACEHOLDERS) },
        'ai-citation-markup': { patterns: list(AI_CITATION_MARKUP) },
        'ai-utm-source': { patterns: list(AI_UTM_SOURCE) },
        'template-phrase': { patterns: list(TEMPLATE_PHRASES) },
        'false-concession': { patterns: list(FALSE_CONCESSION) },
        'rhetorical-question': { patterns: list(RHETORICAL_QUESTIONS) },
        'hedge-stack': { patterns: list(HEDGE_STACK) },
        'future-narrative': { patterns: list(FUTURE_NARRATIVE) },
        'real-actual-inflation': { patterns: list(REAL_ACTUAL_INFLATION) },
        'social-cta-closer': { patterns: list(SOCIAL_CTA_CLOSER) },
        'performed-insight': { patterns: list([...PERFORMED_INSIGHT, ...STAGED_DISCOVERY]) },
        'negation-chain': { patterns: list(NEGATION_CHAIN) },
        'negative-parallelism': {
          patterns: [
            ...list(NEGATIVE_PARALLELISM_REVEAL),
            ...NEGATIVE_PARALLELISM_MINIMIZER.map((r) => ({ ...re(r), gate: NP_MINIMIZER_GATE })),
            ...NEGATIVE_PARALLELISM_CONTRAST.map((r) => ({ ...re(r), gate: NP_GATE })),
          ],
        },
        'tradeoff-free-promise': { patterns: list(TRADEOFF_FREE_PROMISE) },
        'trailing-significance-participle': { patterns: list(TRAILING_SIGNIFICANCE_PARTICIPLE) },
        'less-more-reframe': { patterns: list(LESS_MORE_REFRAME) },
        'dev-blog-boilerplate': { patterns: list(DEV_BLOG_BOILERPLATE) },
        'unnecessary-hyphenation': {
          patterns: UNNECESSARY_HYPHENATION.map((e) => ({
            ...re(e.pattern),
            ...(typeof e.suggestion === 'string' ? { replace: e.suggestion } : {}),
          })),
          gate: 'Runs on text with file paths, package names and code identifiers masked (maskHyphenationProtected).',
        },
        'formulaic-opener': { patterns: list(FORMULAIC_OPENERS) },
        'speculative-opener': { patterns: list(SPECULATIVE_OPENERS) },
        'launch-intro': { patterns: list(LAUNCH_INTROS) },
        'crowd-contrast': { patterns: list(CROWD_CONTRAST) },
        'fake-casual-prop': { patterns: list(FAKE_CASUAL_PROPS) },
        'parenthetical-hedge': { patterns: list(PARENTHETICAL_HEDGE) },
        'confidence-calibration': {
          patterns: list(CONFIDENCE_CALIBRATION),
          gate: 'Reported only when three or more matches occur in one text.',
        },
      },
    });
  })();

  return {
    analyzeText,
    normalizeText,
    getLabel,
    getColor,
    SEVERITY_LABELS,
    TYPE_LABELS,
    CONTEXT_MODES,
    SOURCE_MODES,
    DESTINATIONS,
    PATTERN_TABLES,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIDetector;
}
