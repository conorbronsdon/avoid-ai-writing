/**
 * Avoid AI Writing — preservation validator
 *
 * SKILL.md promises that a rewrite leaves certain things alone: "Don't edit
 * quoted material, code blocks, tables, or text attributed to someone else"
 * (edit mode), "Preserve the original structure, intent, and all specific
 * technical details" (rewrite mode). Nothing enforced those promises. This does.
 *
 * Usage:
 *   const { validate } = require('./validate.js');
 *   const result = validate(originalText, rewrittenText);
 *   if (!result.ok) { console.error(result.errors); }
 *
 * Preservation errors block mechanical content damage. Residual pattern growth
 * also blocks by default for compatibility; residualPolicy: "warn" makes that
 * quality diagnostic advisory. Neither result proves semantic fidelity.
 *
 * Two carve-outs exist because this skill *documents* the edit in question,
 * and a validator that fires on its own skill's instructions is worse than no
 * validator:
 *
 *   1. AI-tool URL parameters (`utm_source=chatgpt.com` and friends). SKILL.md
 *      says "strip the AI-referrer tracking parameter from every URL that
 *      carries one." So URLs are compared with those parameters removed from
 *      both sides.
 *   2. Heading text. SKILL.md says to convert Title Case headings to sentence
 *      case, and to cut emoji from headings. So heading *text* changing is a
 *      warning; heading count and nesting sequence changing is an error.
 *
 * Dependency-free. Runs on node >= 18. Mirrors the IIFE + module.exports shape
 * of patterns.js so it can be loaded in a browser too.
 */

const AIDetectorValidate = (() => {
  // ═══ Block extractors ══════════════════════════════════════════════
/**
   * A small line-scanner walked over the text once and remembers the opening
   * fence marker and its run length. A fence closes only on a line whose
   * marker matches the opener, is at least as long, and carries no payload
   * (just a closing fence, whitespace allowed). All fence content is captured
   * as one span. An unclosed fence runs to end of document.
   *
   * Replaces the FENCED_CODE regex (GH-236): it closed on any single ~~~ or
   * ``` line regardless of what opened the block, and it mis-respected
   * markers shorter vs longer run-length. Regex can't express run lengths
   * reliably, so this is a plain scan.
   *
   * The algorithm mirrors fenceRanges() in detector/patterns.js so both
   * report the same boundaries for the same input.
   */
  function fenceSpans(text) {
    const spans = [];
    const lines = text.split('\n');
    let cursor = 0;
    let open = null; // { marker, len, start }

    for (const line of lines) {
      const markerMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})/);
      if (!open) {
        // CommonMark forbids backticks in the info string of a backtick fence.
        // Without this guard a prose line that starts with an inline span such
        // as ```npm test``` opens a fence that never closes, and every later
        // prose edit reports as code-block-modified.
        const isOpen =
          markerMatch &&
          !(markerMatch[1][0] === '`' && line.slice(markerMatch[0].length).includes('`'));
        if (isOpen) {
          open = { marker: markerMatch[1][0], len: markerMatch[1].length, start: cursor };
        }
      } else {
        const isClose =
          markerMatch &&
          markerMatch[1][0] === open.marker &&
          markerMatch[1].length >= open.len &&
          /^[ \t]*\r?$/.test(line.slice(markerMatch[0].length));
        if (isClose) {
          spans.push([open.start, cursor + line.length]);
          open = null;
        }
      }
      cursor += line.length + 1; // +1 for the newline
    }

    if (open) spans.push([open.start, text.length]);
    return spans;
  }

  /** The full text of each fenced code block, in document order. */
  function fenceBlockTexts(text) {
    return fenceSpans(text).map(([start, end]) => text.slice(start, end));
  }
  const INLINE_CODE = /`[^`\n]+`/g;
  const YAML_FRONTMATTER = /^---\n[\s\S]*?\n---(?=\n|$)/;
  const BLOCKQUOTE_BLOCK = /(?:^[ \t]*>[^\n]*(?:\n[ \t]*>[^\n]*)*)/gm;
  const MD_HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*$/gm;
  const URL = /https?:\/\/[^\s)>\]"'`]+/g;
  const MD_LINK_TARGET = /\[[^\]\n]*\]\(([^)\s]+)[^)]*\)/g;
  const PATH = /(?:^|[\s(])((?:\.{0,2}\/)[A-Za-z0-9._~\-]+(?:\/[A-Za-z0-9._~\-]+)*|[A-Za-z]:\\[A-Za-z0-9._\\~\-]+)/g;
  const NUMBER = /\b\d[\d,]*(?:\.\d+)?%?\b/g;

  // Tracking parameters this skill is documented to strip (SKILL.md,
  // "AI-tool URL parameters"). Kept in sync with the `ai-utm-source`
  // detector category in patterns.js.
  const AI_URL_PARAM = /^(?:utm_source=(?:chatgpt\.com|openai(?:\.com)?|copilot\.com|claude\.ai|perplexity\.ai|gemini\.google\.com|grok\.com)|referrer=grok\.com)$/i;

  function extractAll(re, text) {
    const out = [];
    const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m;
    while ((m = rx.exec(text)) !== null) {
      out.push(m[1] !== undefined ? m[1] : m[0]);
      if (m.index === rx.lastIndex) rx.lastIndex++;
    }
    return out;
  }

  /**
   * Blank out fenced code and inline code before scanning prose-level
   * constructs. Without this, a URL inside a code sample counts twice and a
   * `|` in a code block reads as a table row.
   */
  function maskCode(text) {
    const out = text.split('');
    // Blank out everything inside fenced code spans so fenced content reads as
    // empty interior lines (their newlines are kept as line separators).
    for (const [start, end] of fenceSpans(text)) {
      // Fill the opened block inside the fence markers; keep newlines so
      // downstream offsets stay aligned.
      for (let i = start; i < end; i += 1) {
        if (out[i] !== '\n') out[i] = ' ';
      }
    }
    return out.join('').replace(INLINE_CODE, (span) => ' '.repeat(span.length));
  }

  function normalizeUrl(u) {
    const queryStart = u.indexOf('?');
    const fragmentStart = u.indexOf('#');
    if (queryStart === -1 || (fragmentStart !== -1 && fragmentStart < queryStart)) return u;

    const queryEnd = fragmentStart === -1 ? u.length : fragmentStart;
    let query = u.slice(queryStart + 1, queryEnd);
    let suffix = u.slice(queryEnd);

    // A terminal question mark is ambiguous with sentence punctuation because
    // the bare-URL extractor captures it. Preserve it for symmetric comparison.
    if (queryStart === u.length - 1) return u;

    // Bare-URL extraction includes adjacent sentence punctuation. Treat it as
    // prose only when removing it exposes an exact tracker in the final field.
    if (queryEnd === u.length) {
      // The extractor also keeps emphasis markers, and a dash or ellipsis plus
      // prose follows it without a space. Query separators or escapes in that suffix
      // keep it inside the URL, so functional fields cannot become prose.
      const punctuation = query.match(/(?:[–—…][^&=%]*|[.,;:!?*_~|]+)$/)?.[0] || '';
      const withoutPunctuation = query.slice(0, query.length - punctuation.length);
      const finalParam = withoutPunctuation.slice(withoutPunctuation.lastIndexOf('&') + 1);
      if (punctuation && AI_URL_PARAM.test(finalParam)) {
        query = withoutPunctuation;
        suffix = punctuation;
      }
    }

    const params = query.split('&');
    const kept = params.filter((param) => param !== '' && !AI_URL_PARAM.test(param));
    if (kept.length === params.length) return u;

    return kept.length > 0
      ? `${u.slice(0, queryStart)}?${kept.join('&')}${suffix}`
      : `${u.slice(0, queryStart)}${suffix}`;
  }

  // Keep table-row semantics in sync with scripts/self-scan.js. Four-space
  // and tab-indented lines are top-level code, not tables. Escaped pipes stay
  // inside their cells rather than creating separators.
  function tableCells(line) {
    if (/^(?: {4}|\t)/.test(line)) return null;
    const trimmed = line.trim();
    const separators = [];
    for (let i = 0; i < trimmed.length; i += 1) {
      if (trimmed[i] !== '|') continue;
      let slashes = 0;
      for (let j = i - 1; j >= 0 && trimmed[j] === '\\'; j -= 1) slashes++;
      if (slashes % 2 === 0) separators.push(i);
    }
    if (separators.length === 0) return null;

    const cells = [];
    let start = separators[0] === 0 ? 1 : 0;
    for (const separator of separators) {
      if (separator < start) continue;
      cells.push(trimmed.slice(start, separator));
      start = separator + 1;
    }
    if (start < trimmed.length) cells.push(trimmed.slice(start));
    return cells;
  }

  function isTableDelimiter(line) {
    const cells = tableCells(line);
    return cells !== null && cells.length > 0
      && cells.every((cell) => /^:?-+:?$/.test(cell.trim()));
  }

  /**
   * Extract GFM tables with or without outer pipes. A delimiter row is
   * required, so ordinary prose such as `use a | b in the shell` stays prose.
   * Scanning once by line avoids backtracking on long whitespace runs.
   */
  function tableLineRanges(lines) {
    const ranges = [];
    for (let i = 1; i < lines.length; i++) {
      const headerCells = tableCells(lines[i - 1]);
      const delimiterCells = tableCells(lines[i]);
      if (!headerCells || !isTableDelimiter(lines[i])
        || headerCells.length !== delimiterCells.length) continue;
      let end = i;
      while (end + 1 < lines.length && tableCells(lines[end + 1])) end++;
      ranges.push([i - 1, end]); // first and last line index, inclusive
      i = end;
    }
    return ranges;
  }

  function extractTableBlocks(text) {
    const lines = text.split('\n');
    return tableLineRanges(lines).map(([first, last]) => lines.slice(first, last + 1).join('\n'));
  }

  /** Collapse cell padding so a re-aligned table isn't reported as edited. */
  function normalizeTable(block) {
    return block
      .split('\n')
      .map((row, index) => {
        const normalized = row.trim().replace(/\s*\|\s*/g, '|');
        return index === 1 ? normalized.replace(/-{2,}/g, '-') : normalized;
      })
      .join('\n');
  }

  function normalizeQuote(block) {
    return block
      .split('\n')
      .map((line) => line.replace(/^[ \t]*>[ \t]?/, '').trimEnd())
      .join('\n')
      .trimEnd();
  }

  /**
   * Indented code blocks are deliberately warning-level, not error-level.
   * Four-space indentation is also how markdown continues a list item, and a
   * validator that blocks a legitimate rewrite is worse than one that reports
   * a soft signal. Only blocks that follow a blank line and are not inside a
   * list are counted.
   */
  function extractIndentedBlocks(text) {
    // Fenced lines are skipped so their indented content doesn't count. A tab
    // before the marker makes the line indented code, so that span is kept.
    const spans = fenceSpans(text).filter(([start]) => !/^ {0,3}\t/.test(text.slice(start, start + 4)));
    const lines = text.split('\n');
    const blocks = [];
    let current = null;
    let inList = false;
    let listContentIndent = 0;
    let listMarkerIndent = 0;
    let prevBlank = true;
    let lineStart = 0;
    let s = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const start = lineStart;
      lineStart += line.length + 1;
      while (s < spans.length && spans[s][1] < start) s++;
      // A fence ends any open block and, like a blank line, may precede a new one.
      if (s < spans.length && spans[s][0] <= start) {
        // A fence outside the list's content indentation ends that list.
        // Inspect only the opener: code inside a nested fence is not prose.
        if (start === spans[s][0] && line.match(/^ */)[0].length < listContentIndent) {
          inList = false;
          listContentIndent = 0;
        }
        if (current !== null) blocks.push(current.join('\n'));
        current = null;
        prevBlank = true;
        continue;
      }
      const isIndented = /^(?: {4}|\t)\S/.test(line);
      const isBlank = /^\s*$/.test(line);
      const listMarker = line.match(/^([ \t]*(?:[-*+]|\d+[.)]))([ \t]+)/);
      if (listMarker) {
        const columns = (value) => [...value].reduce((col, char) => char === '\t' ? col + 4 - col % 4 : col + 1, 0);
        const markerEnd = columns(listMarker[1]);
        const padding = columns(listMarker[0]) - markerEnd;
        const contentIndent = markerEnd + (padding > 4 ? 1 : padding);
        const markerIndent = columns(line.match(/^[ \t]*/)[0]);
        if (!inList || markerIndent <= listMarkerIndent) {
          listContentIndent = contentIndent;
          listMarkerIndent = markerIndent;
        }
        inList = true;
      } else if (!isBlank && !isIndented) {
        inList = false;
        listContentIndent = 0;
      }
      const wasBlank = prevBlank;
      prevBlank = isBlank;

      if (isIndented && !inList && (current !== null || wasBlank)) {
        if (current === null) current = [];
        current.push(line);
      } else if (!isBlank && current !== null) {
        blocks.push(current.join('\n'));
        current = null;
      }
    }
    if (current !== null) blocks.push(current.join('\n'));
    return blocks;
  }

  function counts(list) {
    const map = new Map();
    for (const item of list) map.set(item, (map.get(item) || 0) + 1);
    return map;
  }

  /** Items present in `a` more often than in `b`. */
  function missingFrom(a, b) {
    const have = counts(b);
    const out = [];
    for (const item of a) {
      const n = have.get(item) || 0;
      if (n === 0) out.push(item);
      else have.set(item, n - 1);
    }
    return out;
  }

  function sample(list, n = 5) {
    const shown = list.slice(0, n);
    return shown.join(', ') + (list.length > n ? ` (+${list.length - n} more)` : '');
  }

  function quoteSample(list, n = 3) {
    return sample(list.map((s) => `"${s}"`), n);
  }

  function wordCount(text) {
    const words = maskCode(text).trim().match(/\S+/g);
    return words ? words.length : 0;
  }

  // ═══ Claim polarity and certainty ═════════════════════════════════
  /**
   * A rewrite may reword a sentence freely, but dropping its "not" flips the
   * claim, and dropping its only "may" turns a guess into a fact. Both checks
   * work per claim: each original sentence that carries a negation or hedge is
   * aligned to the rewritten sentence that shares most of its content words
   * (plus that sentence's neighbours, since rewrites merge and split
   * sentences). They fire only when the claim survived and every trace of its
   * polarity or uncertainty did not. A sentence with no match was deleted,
   * which is not a flip, so it stays silent.
   *
   * The lexicons are asymmetric on purpose. The original side triggers on a
   * narrow list; the rewritten side accepts a broad one ("fails", "lacks",
   * "unavailable", "seems", "typically", "if"), because "does not work" →
   * "fails" and "may help" → "helps when the set fits" are correct edits. A
   * broad accept list costs recall only, matching the detector's FN bias.
   *
   * Edits this skill documents as correct stay silent:
   *   - Contrast frames ("It's not X, it's Y", "isn't just X", "not only X
   *     but also Y"): the rewrite drops the dismissed half. A negation whose
   *     own clause (its scope) is gone from the matched text is treated as a
   *     dropped claim, not a flip.
   *   - Hedge stacks ("might possibly perhaps" → "might"): a sentence fires
   *     only when it loses every hedge, never for a reduced count.
   *   - "You can run X" → "Run X": weak modals (can, would, should) count only
   *     in a sentence that carries a number or a named entity.
   *
   * Linear time: one pass to split and tokenize each side, an inverted index
   * from content stems to rewritten sentences, and capped posting lists so a
   * document of repeated sentences can't go quadratic.
   */
  const NEGATIONS = new Set(['not', 'no', 'never', 'none', 'nor', 'nobody', 'nothing', 'nowhere', 'neither', 'without']);
  // Rewritten-side words that keep a claim's negative polarity in other words.
  const NEGATIVE_EQUIVALENTS = new Set([
    'fail', 'fails', 'failed', 'failing', 'failure', 'failures', 'lack', 'lacks', 'lacked', 'lacking',
    'miss', 'misses', 'missed', 'missing', 'absent', 'absence', 'unable', 'impossible', 'zero',
    'rarely', 'seldom', 'hardly', 'barely', 'scarcely', 'avoid', 'avoids', 'avoided', 'prevent',
    'prevents', 'prevented', 'stop', 'stops', 'stopped', 'cease', 'ceased', 'refuse', 'refuses',
    'refused', 'deny', 'denies', 'denied', 'reject', 'rejects', 'rejected', 'decline', 'declines',
    'declined', 'exclude', 'excludes', 'excluded', 'except', 'omit', 'omits', 'omitted', 'instead',
    'rather', 'few', 'fewer', 'less', 'least', 'only', 'anymore', 'false', 'wrong', 'broken',
    'unless', 'against', 'contrary', 'free', 'drop', 'drops', 'dropped', 'remove', 'removes', 'removed',
    'deprecated', 'discontinued', 'retired', 'former', 'formerly', 'ended', 'outside',
  ]);
  // Original-side "not" uses that are minimizers, idioms or correlatives the
  // skill rewrites on purpose. The negation is ignored when the next word is one.
  const NOT_MINIMIZERS = new Set(['just', 'only', 'merely', 'simply', 'solely', 'least']);
  const NEGATION_IDIOMS = [
    ['if', 'not'], ['or', 'not'], ['not', 'to', 'mention'], ['no', 'doubt'], ['no', 'question'],
    ['no', 'wonder'], ['no', 'matter'], ['nothing', 'but'], ['none', 'other'], ['not', 'until'],
  ];
  const STRONG_HEDGES = new Set(['may', 'might', 'could', 'likely', 'unlikely', 'possibly', 'perhaps', 'probably', 'maybe']);
  const WEAK_MODALS = new Set(['can', 'would', 'should']);
  const APPROXIMATORS = new Set(['approximately', 'about', 'around', 'roughly', 'estimated']);
  // Rewritten-side words that keep a claim uncertain, conditional or approximate.
  const HEDGE_EQUIVALENTS = new Set([
    ...STRONG_HEDGES, ...WEAK_MODALS, ...APPROXIMATORS, 'potentially', 'presumably', 'apparently',
    'seem', 'seems', 'seemed', 'appear', 'appears', 'appeared', 'suggest', 'suggests', 'suggested',
    'tend', 'tends', 'tended', 'typically', 'usually', 'often', 'sometimes', 'generally', 'mostly',
    'expected', 'expect', 'expects', 'estimate', 'estimates', 'est', 'nearly', 'almost', 'some',
    'if', 'unless', 'whether', 'possible', 'possibility', 'probable', 'chance',
    'risk', 'risks', 'uncertain', 'unclear', 'unknown', 'believed', 'thought', 'reportedly',
    'approx', 'circa',
  ]);
  // An approximate figure can also be restated as a bound ("under 40 ms", "40 or more").
  const BOUND_EQUIVALENTS = new Set(['up', 'under', 'over', 'below', 'above', 'within', 'or', 'least', 'most', 'less', 'more']);
  const NUMBER_WORDS = new Set([
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'fifteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
    'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'millions', 'billion', 'billions',
    'dozen', 'dozens', 'half', 'third', 'quarter', 'twice', 'double', 'triple',
  ]);
  const STOPWORDS = new Set((
    'a an the and or but if then than so as at by for from in into of on onto to with within over under '
    + 'up down out off about around through across after before during between among per via '
    + 'is are was were be been being am do does did done has have had having will shall would should can could '
    + 'may might must it its this that these those there here they them their theirs he him his she her hers '
    + 'we us our ours you your yours i me my mine who whom whose which what when where why how '
    + "it's that's there's they're we're you're i'm he's she's let's what's "
    + 'also just very really too more most much many such some any each every all both either other '
    + 'own same only even still yet again further once now'
  ).split(' '));
  const APOSTROPHE = /[’ʼ]/g;
  const WORD = /[\p{L}\p{N}]+(?:['\-.][\p{L}\p{N}]+)*/gu;
  const ABBREVIATION = /(?:^|\s)(?:e\.g|i\.e|etc|vs|cf|approx|est|no|nos|fig|dr|mr|mrs|ms|st|jr|sr|inc|ltd|co|corp|u\.s)\.$/i;
  const POSTING_CAP = 64;
  const MIN_OVERLAP = 0.5;

  /** Crude suffix stripping so "fix"/"fixes"/"fixed" and "reduce"/"reduces" compare equal. */
  function stem(word) {
    let w = word.replace(/'s$/, '');
    for (const suffix of ['ies', 'ing', 'ed', 'es', 's', 'e']) {
      if (w.endsWith(suffix) && !(suffix === 's' && w.endsWith('ss')) && w.length - suffix.length >= 3) {
        return suffix === 'ies' ? w.slice(0, -3) + 'y' : w.slice(0, -suffix.length);
      }
    }
    return w;
  }

  /** Lowercase tokens with "n't" and "cannot" split into a base word and "not". */
  function claimTokens(sentence) {
    const out = [];
    for (const [raw] of sentence.replace(APOSTROPHE, "'").matchAll(WORD)) {
      const lower = raw.toLowerCase();
      if (lower === 'cannot') {
        out.push({ word: 'can', raw }, { word: 'not', raw });
      } else if (/n't$/.test(lower) && lower.length > 3) {
        const base = lower.slice(0, -3);
        out.push({ word: { wo: 'will', ca: 'can', sha: 'shall', ai: 'is' }[base] || base, raw }, { word: 'not', raw });
      } else {
        out.push({ word: lower, raw });
      }
    }
    return out;
  }

  const isNumberToken = (word) => /\d/.test(word) || NUMBER_WORDS.has(word);
  const isContent = (word) => !STOPWORDS.has(word) && !NEGATIONS.has(word)
    && !STRONG_HEDGES.has(word) && !APPROXIMATORS.has(word) && word.length > 1;

  /**
   * Prose sentences with protected regions and headings blanked out.
   * Boundaries: . ! ? before whitespace (not after a known abbreviation), a
   * blank line, or a line that opens a list item, heading or table row. A soft
   * line break inside a paragraph is a space.
   */
  function claimSentences(text) {
    const chars = text.split('');
    for (const { start, end } of protectedRegions(text)) {
      for (let i = start; i < end; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
    }
    const masked = chars.join('').replace(/^#{1,6}[ \t].*$/gm, (line) => ' '.repeat(line.length));
    const sentences = [];
    let start = 0;
    const push = (end) => {
      const body = masked.slice(start, end).replace(/\s+/g, ' ').trim();
      if (body) sentences.push(body);
      start = end;
    };
    for (let i = 0; i < masked.length; i += 1) {
      const c = masked[i];
      if (c === '\n') {
        const rest = masked.slice(i + 1, i + 12);
        if (/^[ \t]*(?:\n|[-*+][ \t]|\d+[.)][ \t]|\|)/.test(rest)) push(i + 1);
      } else if ((c === '.' || c === '!' || c === '?') && /\s/.test(masked[i + 1] || ' ')) {
        let end = i + 1;
        if (c === '.' && ABBREVIATION.test(masked.slice(Math.max(0, i - 6), i + 1))) continue;
        push(end);
      }
    }
    push(masked.length);
    return sentences.map((body, index) => {
      const tokens = claimTokens(body);
      const words = tokens.map((t) => t.word);
      const stems = new Set(words.filter(isContent).map(stem));
      return { index, body, tokens, words, stems };
    });
  }

  /**
   * For each token, the index where its clause starts and ends. A clause
   * breaks before a token that follows , ; : a dash or a parenthesis, and
   * "but" ends a clause too, so "not X but Y" scopes the negation to X. Two
   * linear passes, so a long run-on sentence stays linear.
   */
  function addClauses(sentence) {
    const { words } = sentence;
    const breakBefore = new Array(words.length).fill(false);
    let pos = 0;
    let n = 0;
    const body = sentence.body.replace(APOSTROPHE, "'");
    for (const m of body.matchAll(WORD)) {
      if (n > 0 && n < words.length && /[,;:–—]|\s-\s|\(|\)/.test(body.slice(pos, m.index))) breakBefore[n] = true;
      pos = m.index + m[0].length;
      // "n't" and "cannot" each became two tokens.
      n += /n't$/i.test(m[0]) && m[0].length > 3 || /^cannot$/i.test(m[0]) ? 2 : 1;
    }
    sentence.clauseStart = new Array(words.length);
    sentence.clauseEnd = new Array(words.length);
    let begin = 0;
    for (let i = 0; i < words.length; i += 1) {
      if (breakBefore[i]) begin = i;
      sentence.clauseStart[i] = begin;
    }
    let end = words.length;
    for (let i = words.length - 1; i >= 0; i -= 1) {
      sentence.clauseEnd[i] = end;
      if (breakBefore[i] || words[i] === 'but') end = i;
    }
  }

  const startsWith = (words, i, seq) => seq.every((w, k) => words[i + k] === w);

  /**
   * Negations in an original sentence that state a claim: not minimizers
   * ("not just"), idioms ("if not", "no doubt"), number abbreviations
   * ("No. 5"), or a leading contraction in a rhetorical question ("Isn't it
   * fast?").
   */
  function claimNegations(sentence) {
    const { words, tokens } = sentence;
    const found = [];
    const question = /\?\s*$/.test(sentence.body);
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (!NEGATIONS.has(w)) continue;
      if (w === 'not' && NOT_MINIMIZERS.has(words[i + 1])) continue;
      if (NEGATION_IDIOMS.some((seq) => seq.some((s, k) => s === w && startsWith(words, i - k, seq)))) continue;
      if (w === 'no' && tokens[i].raw === 'No' && /^\d/.test(words[i + 1] || '')) continue;
      if (question && i === 1 && /n't$/i.test(tokens[0].raw)) continue;
      // The negated claim: content words after the negation in its clause,
      // or before it when nothing follows ("Nobody does."). A clause ends at
      // , ; : or a dash, and "not X but Y" ends at "but", so a contrast
      // frame's scope is only the dismissed X: a rewrite that drops X with
      // the frame stays silent, one that keeps X as the claim does not.
      // Windows are capped so a run-on sentence of negations stays linear.
      let scope = words.slice(i + 1, Math.min(sentence.clauseEnd[i], i + 13)).filter(isContent).slice(0, 6).map(stem);
      if (scope.length === 0) {
        scope = words.slice(Math.max(sentence.clauseStart[i], i - 12), i).filter(isContent).map(stem);
      }
      found.push({ index: i, word: w, scope });
    }
    return found;
  }

  /** Hedges an original sentence uses to qualify a claim. */
  function claimHedges(sentence) {
    const { words, tokens } = sentence;
    const found = [];
    const anchored = words.some(isNumberToken)
      || tokens.some((t, i) => i > 0 && /^\p{Lu}/u.test(t.raw) && t.raw !== 'I');
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (w === 'may' && (/^May$/.test(tokens[i].raw) && i > 0 || /^\d/.test(words[i + 1] || ''))) continue; // the month
      if (STRONG_HEDGES.has(w) && !(w === 'could' && words[i + 1] === 'not')) {
        found.push({ kind: 'hedge', word: tokens[i].raw.toLowerCase() });
      } else if (WEAK_MODALS.has(w) && anchored && words[i + 1] !== 'not') {
        found.push({ kind: 'hedge', word: w });
      } else if (APPROXIMATORS.has(w)) {
        const ahead = words.slice(i + 1, i + 4);
        const n = ahead.findIndex((x, k) => isNumberToken(x) || (x === 'a' && NUMBER_WORDS.has(ahead[k + 1])));
        if (n !== -1) found.push({ kind: 'approximation', word: w, number: stem(ahead[n] === 'a' ? ahead[n + 1] : ahead[n]) });
      }
    }
    return found;
  }

  /** The rewritten sentences that carry an original sentence's claim, or null if it was deleted. */
  function alignedSentences(sentence, rewritten, postings) {
    const scores = new Map();
    for (const s of sentence.stems) {
      const list = postings.get(s);
      if (!list || list.length > POSTING_CAP) continue;
      for (const id of list) scores.set(id, (scores.get(id) || 0) + 1);
    }
    let best = -1;
    let bestScore = 0;
    const expected = rewritten.length * (sentence.index / Math.max(1, sentence.total));
    for (const [id, shared] of scores) {
      const score = shared / sentence.stems.size;
      if (score > bestScore || (score === bestScore && Math.abs(id - expected) < Math.abs(best - expected))) {
        best = id;
        bestScore = score;
      }
    }
    if (best === -1 || bestScore < MIN_OVERLAP) return null;
    const aligned = [rewritten[best]];
    for (const id of [best - 1, best + 1]) if (scores.has(id)) aligned.push(rewritten[id]);
    return { best: rewritten[best], aligned };
  }

  const NEGATIVE_AFFIX = /^(?:un|in|im|ir|il|dis|non)(.{3,})$/;
  // "non-", "-free", "-less", and un-/non- words are negative on their own.
  const negativeWord = (w) => NEGATIVE_EQUIVALENTS.has(w) || /^non-|-(?:free|less)$/.test(w) || (/^(?:un|non)/.test(w) && w.length > 5);
  const hedgeTrigger = (w) => STRONG_HEDGES.has(w) || WEAK_MODALS.has(w) || APPROXIMATORS.has(w);
  const hedgeWord = (w) => HEDGE_EQUIVALENTS.has(w) && !hedgeTrigger(w);

  /**
   * Counts that decide whether a sentence carries polarity or uncertainty,
   * computed once per sentence. `affixes` counts the stems a negative prefix
   * was put on ("incomplete" → complete), which keep a claim negative only
   * when the original sentence used that stem.
   */
  function claimProfile(sentence) {
    if (sentence.profile) return sentence.profile;
    const affixes = new Map();
    const p = { negation: false, trigger: false, negative: 0, hedge: 0, bound: 0, affixes };
    for (const w of sentence.words) {
      if (NEGATIONS.has(w)) p.negation = true;
      if (hedgeTrigger(w)) p.trigger = true;
      if (negativeWord(w)) {
        p.negative += 1;
      } else {
        const m = w.match(NEGATIVE_AFFIX);
        if (m) affixes.set(stem(m[1]), (affixes.get(stem(m[1])) || 0) + 1);
      }
      if (hedgeWord(w)) p.hedge += 1;
      if (BOUND_EQUIVALENTS.has(w)) p.bound += 1;
    }
    p.symbol = /[~≈<>≤≥]/.test(sentence.body);
    sentence.profile = p;
    return p;
  }

  /** Negative words in `profile`, counting prefixed words only on stems in `stems`. */
  function negativeCount(profile, stems) {
    let n = profile.negative;
    if (profile.affixes.size <= stems.size) {
      for (const [st, k] of profile.affixes) if (stems.has(st)) n += k;
    } else {
      for (const st of stems) n += profile.affixes.get(st) || 0;
    }
    return n;
  }

  /**
   * @returns {{flipped: string[], dropped: string[], hedges: string[], approximations: string[]}}
   *   original sentences whose negation, hedge or approximation was lost
   */
  function claimInvariants(original, rewritten) {
    const before = claimSentences(original);
    const after = claimSentences(rewritten);
    const postings = new Map();
    for (const s of after) {
      for (const st of s.stems) {
        const list = postings.get(st);
        if (!list) postings.set(st, [s.index]);
        else if (list.length <= POSTING_CAP) list.push(s.index);
      }
    }
    const out = { flipped: [], dropped: [], hedges: [], approximations: [] };
    for (const sentence of before) {
      if (sentence.stems.size === 0) continue;
      sentence.total = before.length;
      addClauses(sentence);
      const negations = claimNegations(sentence);
      const hedges = claimHedges(sentence);
      if (negations.length === 0 && hedges.length === 0) continue;
      const match = alignedSentences(sentence, after, postings);
      if (!match) continue;
      const has = (st) => match.aligned.some((s) => s.stems.has(st));
      const quote = sentence.body.length > 90 ? `${sentence.body.slice(0, 87)}...` : sentence.body;
      const own = claimProfile(sentence);
      const ownNegative = negativeCount(own, sentence.stems);
      const profiles = match.aligned.map(claimProfile);

      // A trigger word anywhere in the matched text keeps the claim. Another
      // equivalent keeps it only when one matched sentence has more of them
      // than the original sentence did, so "may fail if X" → "fails if X"
      // still fires and a neighbour's unrelated "drop" can't add up.
      const keepsPolarity = profiles.some((p) => p.negation || negativeCount(p, sentence.stems) > ownNegative);
      if (negations.length && !keepsPolarity) {
        // A negation whose own clause is gone was dropped with that claim (the
        // dismissed half of a contrast frame); only a surviving one flipped.
        const survived = negations.some(({ scope }) => scope.length > 0
          && scope.filter(has).length * 2 >= scope.length);
        if (survived) {
          const same = match.best.stems.size === sentence.stems.size
            && [...sentence.stems].every((s) => match.best.stems.has(s));
          (same ? out.flipped : out.dropped).push(quote);
        }
      }

      const keepsHedge = profiles.some((p) => p.trigger || p.hedge > own.hedge);
      if (hedges.length && !keepsHedge && hedges.some((h) => h.kind === 'hedge')) {
        out.hedges.push(quote);
      } else if (hedges.length && !keepsHedge) {
        const keepsBound = profiles.some((p) => p.symbol || p.bound > own.bound);
        // A figure that changed is number-missing's to report, not this check's.
        if (!keepsBound && hedges.some((h) => has(h.number))) {
          out.approximations.push(quote);
        }
      }
    }
    return out;
  }

  /**
   * @param {string} original   text as the writer supplied it
   * @param {string} rewritten  text the skill produced
   * @param {object} [options]
   * @param {object} [options.detector]   AIDetector instance; defaults to
   *                                      requiring ./patterns.js when available
   * @param {boolean} [options.skipResidual]  skip residual pattern analysis
   * @param {"error"|"warn"} [options.residualPolicy]  growth handling (default "error")
   * @param {number} [options.maxShrinkRatio]  warn when the rewrite drops more
   *                                      than this fraction of words (default 0.4)
   * @returns {{ok: boolean, errors: Array, warnings: Array, stats: object, preservation: object, quality: object}}
   */
  function validate(original, rewritten, options = {}) {
    const errors = [];
    const warnings = [];
    const err = (code, message) => errors.push({ code, message });
    const warn = (code, message) => warnings.push({ code, message });

    if (typeof original !== 'string' || typeof rewritten !== 'string') {
      throw new TypeError('validate(original, rewritten): both arguments must be strings');
    }

    const residualPolicy = options.residualPolicy === undefined ? 'error' : options.residualPolicy;
    if (!['error', 'warn'].includes(residualPolicy)) {
      throw new TypeError('validate: residualPolicy must be error or warn');
    }

    // The regex-backed extractors above anchor on a bare \n. A Windows-authored
    // document arrives with CRLF, so protected content can become invisible:
    // frontmatter could be rewritten and validate() still returned ok. See the
    // CRLF must-fire cases in validate.test.js. Normalize once, up front, so
    // extraction sees one line-ending shape. A rewrite that only re-terminates
    // CRLF lines is not a preservation failure, but a lone carriage return can
    // be meaningful code content and must remain visible to exact comparisons.
    // A leading UTF-8 BOM (kept by readFileSync(path, 'utf8')) is dropped for
    // the same reason: it hid frontmatter from the `^---` anchor.
    original = original.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
    rewritten = rewritten.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');

    // ── Fenced code: exact, in order. Code is never the skill's business. ──
    const origFenced = fenceBlockTexts(original);
    const newFenced = fenceBlockTexts(rewritten);
    if (origFenced.length !== newFenced.length) {
      err('code-block-count', `Fenced code blocks changed in number: ${origFenced.length} → ${newFenced.length}.`);
    } else if (origFenced.some((block, i) => block !== newFenced[i])) {
      const changed = origFenced.findIndex((block, i) => block !== newFenced[i]);
      err('code-block-modified', `Fenced code block #${changed + 1} was modified.`);
    }

    // ── YAML frontmatter: exact. ──
    const origYaml = original.match(YAML_FRONTMATTER);
    const newYaml = rewritten.match(YAML_FRONTMATTER);
    if ((origYaml ? origYaml[0] : null) !== (newYaml ? newYaml[0] : null)) {
      err('frontmatter-modified', 'YAML frontmatter was modified, added, or removed.');
    }

    const origProse = maskCode(original);
    const newProse = maskCode(rewritten);

    // ── Blockquotes: someone else's words. ──
    const origQuotes = extractAll(BLOCKQUOTE_BLOCK, origProse).map(normalizeQuote);
    const newQuotes = extractAll(BLOCKQUOTE_BLOCK, newProse).map(normalizeQuote);
    const lostQuotes = missingFrom(origQuotes, newQuotes);
    if (lostQuotes.length) {
      err('blockquote-modified', `Blockquote content was modified or removed (${lostQuotes.length} block(s)). Quoted material is attributed to someone else.`);
    }

    // ── Tables: reference content, not prose. ──
    const origTables = extractTableBlocks(origProse).map(normalizeTable);
    const newTables = extractTableBlocks(newProse).map(normalizeTable);
    const lostTables = missingFrom(origTables, newTables);
    if (lostTables.length) {
      err('table-modified', `Markdown table content was modified or removed (${lostTables.length} table(s)).`);
    }

    // ── Inline code: identifiers, flags, filenames. ──
    const lostInline = missingFrom(extractAll(INLINE_CODE, original), extractAll(INLINE_CODE, rewritten));
    if (lostInline.length) {
      err('inline-code-missing', `Inline code removed: ${sample(lostInline)}`);
    }

    // ── URLs, compared with AI tracking parameters stripped from both sides. ──
    const origUrls = [
      ...extractAll(URL, origProse),
      ...extractAll(MD_LINK_TARGET, origProse),
    ].map(normalizeUrl);
    const newUrls = [
      ...extractAll(URL, newProse),
      ...extractAll(MD_LINK_TARGET, newProse),
    ].map(normalizeUrl);
    const lostUrls = missingFrom(origUrls, newUrls);
    if (lostUrls.length) {
      err('url-missing', `URL removed or altered: ${sample(lostUrls)}`);
    }

    // ── Filesystem paths. ──
    const lostPaths = missingFrom(extractAll(PATH, origProse), extractAll(PATH, newProse));
    if (lostPaths.length) {
      err('path-missing', `File path removed or altered: ${sample(lostPaths)}`);
    }

    // ── Headings: structure is an error, wording is a warning. ──
    const origHeadings = [];
    const newHeadings = [];
    for (const [, hashes, text] of original.matchAll(MD_HEADING)) origHeadings.push({ level: hashes.length, text });
    for (const [, hashes, text] of rewritten.matchAll(MD_HEADING)) newHeadings.push({ level: hashes.length, text });
    if (origHeadings.length !== newHeadings.length) {
      err('heading-count', `Heading count changed: ${origHeadings.length} → ${newHeadings.length}. Restructuring the document is out of scope for a rewrite.`);
    } else {
      const levelDrift = origHeadings.findIndex((h, i) => h.level !== newHeadings[i].level);
      if (levelDrift !== -1) {
        err('heading-level', `Heading nesting changed at heading #${levelDrift + 1}: h${origHeadings[levelDrift].level} → h${newHeadings[levelDrift].level}.`);
      }
      const reworded = origHeadings.filter((h, i) => h.text !== newHeadings[i].text);
      if (reworded.length) {
        warn('heading-text', `${reworded.length} heading(s) reworded. Expected when fixing Title Case or removing emoji; check nothing else moved.`);
      }
    }

    // ── Numbers: SKILL.md says preserve specific technical details. ──
    const lostNumbers = missingFrom(extractAll(NUMBER, origProse), extractAll(NUMBER, newProse));
    if (lostNumbers.length) {
      warn('number-missing', `Figures present in the original are absent from the rewrite: ${sample(lostNumbers)}. Legitimate when a numeral was spelled out; a fabrication risk otherwise.`);
    }

    const addedNumbers = missingFrom(extractAll(NUMBER, newProse), extractAll(NUMBER, origProse));
    if (addedNumbers.length) {
      warn('number-added', `New numeric literals in the rewrite: ${sample(addedNumbers)}. Check against the source; spelling out or digitizing a number can be legitimate.`);
    }

    // ── Volume: a rewrite that halves the text probably dropped content. ──
    const origWords = wordCount(original);
    const newWords = wordCount(rewritten);
    const maxShrink = options.maxShrinkRatio == null ? 0.4 : options.maxShrinkRatio;
    if (origWords > 0 && newWords / origWords < 1 - maxShrink) {
      warn('large-shrink', `Rewrite dropped ${Math.round((1 - newWords / origWords) * 100)}% of the words (${origWords} → ${newWords}). Check for lost content.`);
    }

    // ── Claim polarity and certainty, per aligned sentence. ──
    const claims = claimInvariants(original, rewritten);
    if (claims.flipped.length) {
      err('negation-flipped', `A sentence kept every content word but lost its negation, which reverses the claim: ${quoteSample(claims.flipped)}.`);
    }
    if (claims.dropped.length) {
      warn('negation-dropped', `The matching rewritten sentence has no negation or negative equivalent: ${quoteSample(claims.dropped)}. Check that the claim was not reversed.`);
    }
    if (claims.hedges.length) {
      warn('hedge-dropped', `A sentence lost every hedge, so an uncertain claim now reads as fact: ${quoteSample(claims.hedges)}. Cutting a stacked hedge is fine; keep one when the uncertainty is real.`);
    }
    if (claims.approximations.length) {
      warn('approximation-dropped', `An approximate figure now reads as exact: ${quoteSample(claims.approximations)}.`);
    }

    // Keep mechanical preservation independent of the residual policy.
    const preservation = { ok: errors.length === 0, errors: errors.slice(), warnings: warnings.slice() };
    const quality = { status: options.skipResidual ? 'skipped' : 'unavailable', policy: residualPolicy, findings: [], residual: null };
    let residual = null;
    if (!options.skipResidual) {
      let detector = options.detector;
      if (!detector && typeof require === 'function') {
        try {
          detector = require('./patterns.js');
        } catch (_) {
          detector = null;
        }
      }
      if (detector && typeof detector.analyzeText === 'function') {
        const before = detector.analyzeText(original);
        const after = detector.analyzeText(rewritten);
        residual = {
          issuesBefore: before.issues.length,
          issuesAfter: after.issues.length,
          scoreBefore: before.score,
          scoreAfter: after.score,
        };
        const declined = (r) => r.document_classification === 'UNSCORED' || r.tooShort || r.tooLong || r.unsupportedScript;
        quality.status = declined(before) || declined(after) ? 'unscored' : 'checked';
        quality.residual = residual;
        if (after.issues.length > before.issues.length) {
          const message = `Residual pattern count increased: ${before.issues.length} to ${after.issues.length} flagged issues. Review applicability; this does not establish content damage.`;
          quality.findings.push({ code: 'residual-grew', message });
          (residualPolicy === 'warn' ? warn : err)('residual-grew', message);
        }
      }
    }

    return {
      ok: errors.length === 0,
      errors,
      warnings,
      preservation,
      quality,
      stats: {
        wordsBefore: origWords,
        wordsAfter: newWords,
        fencedBlocks: origFenced.length,
        headings: origHeadings.length,
        indentedBlocks: extractIndentedBlocks(original).length,
        residual,
      },
    };
  }

  /**
   * Character ranges of the regions a rewrite must leave alone, found with the
   * extractors validate() compares: YAML frontmatter, fenced code, inline code,
   * blockquotes, tables, URLs and Markdown link destinations (the targets
   * validate() reports as url-missing). Returns [{ kind, start, end }] sorted by
   * start; `end` is exclusive and ranges may overlap. Offsets index the text as
   * given, so normalize CRLF and a leading BOM first, as validate() does.
   */
  function protectedRegions(text) {
    const regions = [];
    const add = (kind, start, end) => { if (end > start) regions.push({ kind, start, end }); };
    const frontmatter = text.match(YAML_FRONTMATTER);
    if (frontmatter) add('frontmatter', 0, frontmatter[0].length);
    const fences = fenceSpans(text);
    for (const [start, end] of fences) add('fenced-code', start, end);
    const inFence = (i) => fences.some(([start, end]) => i >= start && i < end);
    for (const m of text.matchAll(INLINE_CODE)) {
      if (!inFence(m.index)) add('inline-code', m.index, m.index + m[0].length);
    }
    // maskCode keeps offsets, so matches on it index the original text.
    const prose = maskCode(text);
    for (const m of prose.matchAll(BLOCKQUOTE_BLOCK)) add('blockquote', m.index, m.index + m[0].length);
    const lines = prose.split('\n');
    const lineStarts = [];
    let offset = 0;
    for (const line of lines) {
      lineStarts.push(offset);
      offset += line.length + 1;
    }
    for (const [first, last] of tableLineRanges(lines)) {
      add('table', lineStarts[first], lineStarts[last] + lines[last].length);
    }
    for (const m of prose.matchAll(URL)) add('url', m.index, m.index + m[0].length);
    for (const m of prose.matchAll(new RegExp(MD_LINK_TARGET.source, 'gd'))) {
      add('link-target', m.indices[1][0], m.indices[1][1]);
    }
    return regions.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  /** Human-readable one-liner per finding, for CLI and skill output. */
  function formatResult(result) {
    const lines = [];
    const mechanical = result.preservation || result;
    lines.push(!mechanical.ok
      ? `FAIL - ${mechanical.errors.length} mechanical preservation error(s)`
      : result.ok ? 'PASS - no mechanical preservation errors found'
        : 'FAIL - residual policy blocked; no mechanical preservation errors found');
    if (result.quality) lines.push(`  residual ${result.quality.status} (policy: ${result.quality.policy})`);
    for (const e of result.errors) lines.push(`  error   [${e.code}] ${e.message}`);
    for (const w of result.warnings) lines.push(`  warning [${w.code}] ${w.message}`);
    return lines.join('\n');
  }

  return { validate, formatResult, maskCode, extractIndentedBlocks, protectedRegions };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AIDetectorValidate;
}

// CLI: node detector/validate.js [--residual-policy error|warn] <original> <rewritten>
// Exits 1 on mechanical errors or residual growth under the default error policy.
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const fs = require('node:fs');
  const args = process.argv.slice(2);
  let residualPolicy = 'error';
  if (args[0] === '--residual-policy') {
    args.shift();
    residualPolicy = args.shift();
  }
  if (args[0] === '--') args.shift();
  const [origPath, newPath] = args;
  if (!origPath || !newPath || args.length !== 2 || !['error', 'warn'].includes(residualPolicy)) {
    console.error('usage: node detector/validate.js [--residual-policy error|warn] <original-file> <rewritten-file>');
    process.exit(2);
  }
  const result = AIDetectorValidate.validate(
    fs.readFileSync(origPath, 'utf8'),
    fs.readFileSync(newPath, 'utf8'),
    { residualPolicy },
  );
  console.log(AIDetectorValidate.formatResult(result));
  process.exit(result.ok ? 0 : 1);
}
