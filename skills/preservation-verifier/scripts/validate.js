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
  // Lines that end the inline text before them, at any indent, and lines whose
  // inline text never wraps. Same rules as findIgnoreMarkers() in patterns.js,
  // except that a line may drop its quote markers, and that a `<` line ends it
  // only when it opens an HTML block: wrapped commands often continue with a
  // placeholder such as `<path>`.
  const INLINE_TEXT_BREAK = /^\s*(?:$|[>|]|#{1,6}(?:\s|$)|[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$)|[-=*_](?:[ \t]*[-=*_])*[ \t]*$|`{3,}[^`]*$|~{3,})/;
  const ONE_LINE_TEXT = /^\s*(?:(?:[-*+>]|\d{1,9}[.)])\s*)*(?:#{1,6}(?:\s|$)|\|)/;
  const QUOTE_PREFIX = /^(?:[ \t]*>)*/;
  const ORDERED_ITEM = /^\s*(\d{1,9})[.)](?:\s|$)/;
  // The row under a table's header. It needs a pipe, or it is a heading underline.
  const TABLE_DELIMITER = /^(?=[^|]*\|)[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

  /**
   * Inline code spans outside fences as [start, end], delimiters included.
   * Pairs backtick runs of equal length, as CommonMark does, so a span may hold
   * a backtick or wrap onto the next line of its paragraph. It never crosses
   * into another block: one unmatched backtick would misread the text below.
   * In an indented block, whose edits are not errors, only spans on one line count.
   */
  function inlineCodeSpans(text, fences = fenceSpans(text)) {
    const spans = [];
    if (!text.includes('`')) return spans;
    let runs = [];
    const pairRuns = () => {
      const nextByLength = new Map();
      for (let i = runs.length - 1; i >= 0; i -= 1) {
        // A backslash escapes a run's first backtick, so a shorter run opens.
        runs[i].close = nextByLength.get(runs[i].length - (runs[i].escaped ? 1 : 0));
        nextByLength.set(runs[i].length, i);
      }
      for (let i = 0; i < runs.length; i += 1) {
        const { start, escaped, close } = runs[i];
        if (close === undefined) continue;
        spans.push([start + (escaped ? 1 : 0), runs[close].start + runs[close].length]);
        i = close;
      }
      runs = [];
    };

    const indented = indentedBlocks(text);
    let f = 0;
    let b = 0;
    let offset = 0;
    let depth = -1; // Quote depth of the open paragraph, or -1 when none is open.
    let inTable = false; // Every table row is its own inline text, outer pipes or not.
    let afterBlank = true;
    let inOrderedList = false; // Outside one, only an item numbered 1 can cut a paragraph short.
    for (const line of text.split('\n')) {
      const start = offset;
      offset += line.length + 1;
      while (f < fences.length && fences[f][1] <= start) f += 1;
      if (f < fences.length && fences[f][0] <= start) {
        depth = -1;
        inTable = false;
        continue;
      }
      while (b < indented.length && indented[b].end <= start) b += 1;
      const inIndented = b < indented.length && indented[b].start <= start;
      const quote = QUOTE_PREFIX.exec(line)[0];
      const lineDepth = quote.split('>').length - 1;
      const body = line.slice(quote.length).trimEnd();
      // A line with fewer `>` than the paragraph it continues is still part of it.
      const item = ORDERED_ITEM.exec(body);
      const wrappedNumber = item && Number(item[1]) !== 1 && !inOrderedList;
      if (TABLE_DELIMITER.test(body) && depth >= 0) inTable = true;
      else if (body === '') inTable = false;
      const continues = lineDepth <= depth && !inTable
        && (wrappedNumber || !INLINE_TEXT_BREAK.test(body)) && !interruptsParagraph(body);
      if (item && !continues) inOrderedList = true;
      else if (afterBlank && body !== '' && !/^\s/.test(body) && !item) inOrderedList = false;
      afterBlank = body === '';
      if (!continues) pairRuns();
      for (const { 0: run, index } of line.matchAll(/`+/g)) {
        let slashes = 0;
        while (line[index - 1 - slashes] === '\\') slashes += 1;
        runs.push({ start: start + index, length: run.length, escaped: slashes % 2 === 1 });
      }
      if (inIndented || ONE_LINE_TEXT.test(line)) depth = -1;
      else if (!continues) depth = lineDepth;
    }
    pairRuns();
    return spans;
  }

  /**
   * Each span's code as rendered: a line break is a space, the next line's
   * indent and quote markers are dropped, and so is padding.
   */
  function inlineCodeTexts(text) {
    return inlineCodeSpans(text).map(([start, end]) => {
      let ticks = 0;
      while (text[start + ticks] === '`') ticks += 1;
      const code = text.slice(start + ticks, end - ticks).split('\n')
        .map((line, i) => (i > 0 ? line.slice(QUOTE_PREFIX.exec(line)[0].length).trimStart() : line))
        .join(' ');
      const padded = code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '';
      return `\`${padded ? code.slice(1, -1) : code}\``;
    });
  }
  const YAML_FRONTMATTER = /^---\n[\s\S]*?\n---(?=\n|$)/;
  const BLOCKQUOTE_BLOCK = /(?:^[ \t]*>[^\n]*(?:\n[ \t]*>[^\n]*)*)/gm;
  const MD_HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*$/gm;
  const URL = /https?:\/\/[^\s)>\]"'`]+/g;
  const PATH = /(?:^|[\s(])((?:\.{0,2}\/)[A-Za-z0-9._~\-]+(?:\/[A-Za-z0-9._~\-]+)*|[A-Za-z]:\\[A-Za-z0-9._\\~\-]+)/g;
  // The digits and any exponent ("1e6"), without the unit, so "200ms" and
  // "200 ms" give the same figure. A trailing \b would skip every figure with
  // letters attached ("200ms", "$5M").
  const NUMBER = /\b\d+(?:,\d+)*(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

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
    // Blank out everything inside code spans so fenced content reads as empty
    // interior lines (their newlines are kept as line separators).
    const blank = (start, end) => {
      // Keep newlines so downstream offsets stay aligned.
      for (let i = start; i < end; i += 1) {
        if (out[i] !== '\n') out[i] = ' ';
      }
    };
    const fences = fenceSpans(text);
    for (const [start, end] of fences) blank(start, end);
    for (const [start, end] of inlineCodeSpans(text, fences)) {
      // Keep the quote markers of a wrapped span, or the quote would end there.
      let offset = start;
      for (const line of text.slice(start, end).split('\n')) {
        blank(offset + (offset > start ? QUOTE_PREFIX.exec(line)[0].length : 0), offset + line.length);
        offset += line.length + 1;
      }
    }
    return out.join('');
  }

  // Return UTF-16 offsets for both preservation and protectedRegions. A
  // destination can include balanced parentheses or, inside <...>, spaces.
  // Keep titles editable. Limit nesting to bound rescans of malformed input.
  function markdownTargets(prose) {
    const targets = [];
    let offset = 0;
    for (const line of prose.split('\n')) {
      const destination = (from, definition) => {
        let i = from;
        while (line[i] === ' ' || line[i] === '\t') i++;
        const angled = line[i] === '<';
        if (angled) i++;
        const start = i;
        let depth = 0;
        for (; i < line.length; i++) {
          const ch = line[i];
          if (ch === '\\' && /[!-/:-@[-`{-~]/.test(line[i + 1] || '')) {
            i++;
            continue;
          }
          if (angled) {
            if (ch === '<') return;
            if (ch === '>') break;
          } else {
            if (/\s/.test(ch)) break;
            if (ch === '(' && ++depth > 32) return;
            if (ch === ')' && --depth < 0) break;
          }
        }
        if (start === i || depth > 0 || (angled && line[i] !== '>')) return;
        const end = i;
        if (angled) i++;
        const sep = i;
        while (line[i] === ' ' || line[i] === '\t') i++;
        if (i > sep && (line[i] === '"' || line[i] === "'" || line[i] === '(')) {
          const close = line[i] === '(' ? ')' : line[i];
          for (i++; i < line.length && line[i] !== close; i++) {
            if (line[i] === '\\') i++;
          }
          if (line[i] !== close) return;
          i++;
          while (line[i] === ' ' || line[i] === '\t') i++;
        }
        if (definition ? i < line.length && line[i] !== '\r' : line[i] !== ')') return;
        targets.push([offset + start, offset + end]);
        return i;
      };

      const ref = /^ {0,3}\[(?:\\.|[^\[\]\\])+\]:/.exec(line);
      if (!ref || destination(ref[0].length, true) === undefined) {
        let labels = 0;
        for (let i = 0; i < line.length; i++) {
          if (line[i] === '\\') {
            i++;
          } else if (line[i] === '[') {
            labels++;
          } else if (line[i] === ']' && labels) {
            labels--;
            if (line[i + 1] === '(') i = destination(i + 2, false) ?? i;
          }
        }
      }
      offset += line.length + 1;
    }
    return targets;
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
    return indentedBlocks(text).map((block) => block.text);
  }

  /**
   * The parser behind extractIndentedBlocks(), which also keeps where each
   * block sits: [{ text, start, end }], where `start` is the offset of the
   * block's first line and `end` (exclusive) the end of its last line.
   */
  function indentedBlocks(text) {
    // Fenced lines are skipped so their indented content doesn't count. A tab
    // before the marker makes the line indented code, so that span is kept.
    const spans = fenceSpans(text).filter(([start]) => !/^ {0,3}\t/.test(text.slice(start, start + 4)));
    const lines = text.split('\n');
    const blocks = [];
    const close = ({ lines: blockLines, start, end }) => ({ text: blockLines.join('\n'), start, end });
    const columns = (value) => [...value].reduce((col, char) => char === '\t' ? col + 4 - col % 4 : col + 1, 0);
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
        if (current !== null) blocks.push(close(current));
        current = null;
        prevBlank = true;
        continue;
      }
      // Four columns or more: a nested line ("        return 1") is still
      // part of its block.
      const isIndented = /^(?: {4}|\t)[ \t]*\S/.test(line);
      const isBlank = /^\s*$/.test(line);
      const listMarker = line.match(/^([ \t]*(?:[-*+]|\d+[.)]))([ \t]+)/);
      if (listMarker) {
        const markerEnd = columns(listMarker[1]);
        const padding = columns(listMarker[0]) - markerEnd;
        const contentIndent = markerEnd + (padding > 4 ? 1 : padding);
        const markerIndent = columns(line.match(/^[ \t]*/)[0]);
        if (!inList || markerIndent <= listMarkerIndent) {
          listContentIndent = contentIndent;
          listMarkerIndent = markerIndent;
        }
        inList = true;
      } else if (!isBlank && columns(line.match(/^[ \t]*/)[0]) < listContentIndent) {
        // A paragraph at the item's content indentation continues the list;
        // only a line to its left ends it, however far it is indented
        // ("100. item" has its content at column five).
        inList = false;
        listContentIndent = 0;
      }
      const wasBlank = prevBlank;
      prevBlank = isBlank;

      if (isIndented && !inList && (current !== null || wasBlank)) {
        if (current === null) current = { lines: [], start };
        current.lines.push(line);
        current.end = start + line.length;
      } else if (!isBlank && current !== null) {
        blocks.push(close(current));
        current = null;
      }
    }
    if (current !== null) blocks.push(close(current));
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
   * claim, and dropping its only "may" turns a guess into a fact. These checks
   * work per claim: each original sentence that carries a negation or hedge is
   * aligned to the rewritten sentence that shares most of its content words,
   * plus that sentence's neighbours, since rewrites merge and split sentences.
   * They fire only when the claim survived and its polarity or uncertainty did
   * not. A sentence with no match was deleted, which is not a flip, so it
   * stays silent. Every finding is a warning: a heuristic over word sets can't
   * tell "no more than $50" from "at most $50" reliably enough to block.
   *
   * The lexicons are asymmetric on purpose. The original side triggers on a
   * narrow list; the rewritten side accepts a broad one ("fails", "lacks",
   * "unavailable", "seems", "typically", "if"), because "does not work" →
   * "fails" and "may help" → "helps when the set fits" are correct edits. A
   * broad accept list costs recall only, matching the detector's FN bias.
   *
   * Polarity is compared per clause. A negation's scope is the content words
   * after it in its clause (a clause ends at , ; : a dash, a parenthesis or
   * "but"). The claim survived when half its scope is in the matched text, and
   * it kept its polarity only when a matched clause holding a negation, or a
   * new negative equivalent, also holds half that scope. So an unrelated "not"
   * elsewhere in the sentence does not hide a flip.
   *
   * Edits this skill documents as correct stay silent:
   *   - Contrast frames ("It's not X, it's Y", "isn't just X", "not X but
   *     Y"): the rewrite drops the dismissed X, so the negation's scope is gone.
   *   - Hedge stacks ("might possibly perhaps" → "might"): a sentence fires
   *     only when it loses every hedge, never for a reduced count.
   *   - "You can run X" → "Run X": modals after "you", modal-led questions,
   *     and weak modals (can, would, should) in a sentence without a number.
   *
   * Linear time: one pass to split and tokenize each side, an inverted index
   * from content stems to rewritten sentences, capped posting lists so a
   * document of repeated sentences can't go quadratic, and capped scope
   * windows so a run-on sentence can't either.
   */
  const NEGATIONS = new Set(['not', 'no', 'never', 'none', 'nor', 'nobody', 'nothing', 'nowhere', 'neither', 'without']);
  // Rewritten-side words that keep a claim's negative polarity in other words.
  const NEGATIVE_EQUIVALENTS = new Set([
    'fail', 'fails', 'failed', 'failing', 'failure', 'failures', 'lack', 'lacks', 'lacked', 'lacking',
    'miss', 'misses', 'missed', 'missing', 'absent', 'absence', 'unable', 'impossible', 'zero', '0',
    'rarely', 'seldom', 'hardly', 'barely', 'scarcely', 'avoid', 'avoids', 'avoided', 'prevent',
    'prevents', 'prevented', 'stop', 'stops', 'stopped', 'cease', 'ceased', 'refuse', 'refuses',
    'refused', 'deny', 'denies', 'denied', 'reject', 'rejects', 'rejected', 'decline', 'declines',
    'declined', 'exclude', 'excludes', 'excluded', 'except', 'omit', 'omits', 'omitted', 'instead',
    'rather', 'few', 'fewer', 'less', 'only', 'anymore', 'false', 'wrong', 'broken',
    'unless', 'against', 'contrary', 'free', 'drop', 'drops', 'dropped', 'remove', 'removes', 'removed',
    'deprecated', 'discontinued', 'retired', 'former', 'formerly', 'ended', 'outside', 'earliest', 'latest', 'until',
    'lose', 'loses', 'losing', 'lost', 'closed', 'off', 'blocked', 'banned', 'forbidden', 'prohibited',
  ]);
  // Original-side "not" uses that are minimizers the skill rewrites on purpose.
  // The negation is ignored when the next word is one.
  const NOT_MINIMIZERS = new Set(['just', 'only', 'merely', 'simply', 'solely', 'least']);
  // Idioms whose negation is not a claim's polarity. Bounds ("no more than
  // $50") are handled by UPPER_TAIL and LOWER_TAIL below.
  const NEGATION_IDIOMS = [
    ['if', 'not'], ['or', 'not'], ['not', 'to', 'mention'], ['no', 'doubt'], ['no', 'question'],
    ['no', 'wonder'], ['no', 'matter'], ['nothing', 'but'], ['none', 'other'], ['not', 'until'],
    ['no', 'sooner'], ['not', 'before'], ['not', 'after'],
  ];
  const STRONG_HEDGES = new Set(['may', 'might', 'could', 'likely', 'unlikely', 'possibly', 'perhaps', 'probably', 'maybe', 'potentially']);
  const WEAK_MODALS = new Set(['can', 'would', 'should']);
  // "appears to" and "seems to" qualify a claim; bare "appears" may not.
  const HEDGE_VERBS = new Set(['appear', 'appears', 'appeared', 'seem', 'seems', 'seemed']);
  const APPROXIMATORS = new Set(['approximately', 'approx', 'about', 'around', 'roughly', 'estimated', 'nearly', 'almost']);
  // "about" after these is a topic, not an approximation ("questions about 5G").
  const TOPICAL = new Set([
    'talk', 'talks', 'talked', 'talking', 'think', 'thinking', 'ask', 'asked', 'asking', 'question',
    'questions', 'know', 'learn', 'read', 'write', 'wrote', 'care', 'worry', 'worried', 'news',
    'details', 'information', 'post', 'article', 'story', 'concerns', 'complaints', 'say', 'said',
  ]);
  // Rewritten-side words that keep a claim uncertain or conditional.
  const HEDGE_EQUIVALENTS = new Set([
    'presumably', 'apparently', 'seem', 'seems', 'seemed', 'appear', 'appears', 'appeared',
    'suggest', 'suggests', 'suggested', 'tend', 'tends', 'tended', 'typically', 'usually', 'often',
    'sometimes', 'generally', 'mostly', 'expected', 'expect', 'expects', 'estimate', 'estimates',
    'some', 'if', 'unless', 'whether', 'possible', 'possibility', 'probable', 'chance', 'potential',
    'risk', 'risks', 'uncertain', 'unclear', 'unknown', 'believed', 'thought', 'reportedly',
    'projected', 'forecast', 'predicted',
  ]);
  // Rewritten-side words before a figure that keep it approximate or bounded
  // ("under 40 ms", "on the order of 500", "a projected $40 million").
  const FIGURE_QUALIFIERS = new Set([
    ...APPROXIMATORS, 'approx', 'circa', 'ca', 'some', 'up', 'under', 'over', 'below', 'above',
    'within', 'least', 'most', 'less', 'more', 'fewer', 'than', 'order', 'like', 'projected',
    'expected', 'estimate', 'estimates', 'est', 'predicted', 'forecast', 'potential',
  ]);
  const NUMBER_WORDS = new Set([
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
    'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
    'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'millions', 'billion', 'billions',
    'dozen', 'dozens', 'half', 'third', 'quarter', 'twice', 'double', 'triple',
  ]);
  const MONTHS = new Set(['january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december']);
  const STOPWORDS = new Set((
    'a an the and or but if then than so as at by for from in into of on onto to within over under '
    + 'up down out off about around through across during between among per via '
    + 'is are was were be been being am do does did done has have had having will shall would should can could '
    + 'may might must it its this that these those there here they them their theirs he him his she her hers '
    + 'we us our ours you your yours i me my mine who whom whose which what when where why how '
    + "it's that's there's they're we're you're i'm he's she's let's what's "
    + 'also just very really too more most much many such some any each every all both either other '
    + 'own same only even still yet again further once now'
  ).split(' '));
  const APOSTROPHE = /[‘’ʼ]/g;
  // Words, with internal ' - . kept and digit groups ("1,200") joined.
  const WORD = /[\p{L}\p{N}]+(?:['\-.][\p{L}\p{N}]+|,\d{3}(?!\d))*/gu;
  const ABBREVIATION = /(?:^|\s)(?:e\.g|i\.e|etc|vs|cf|approx|est|no|nos|fig|dr|mr|mrs|ms|st|jr|sr|inc|ltd|co|corp|u\.s|a\.m|p\.m)\.$/i;
  // The corrective half of a contrast frame: "It's Y", "This is Y", "The real story is Y".
  // A comparison bound after a negation: "not more than 5" is "at most 5".
  // "not more than N" is an upper bound on N, "not less than N" a lower one.
  const UPPER_TAIL = new Set(['more', 'greater', 'longer', 'later', 'higher', 'over']);
  const LOWER_TAIL = new Set(['less', 'fewer', 'earlier', 'shorter', 'lower', 'under']);
  // Rewritten-side words that state a bound on the figure after them.
  const UPPER_LEAD = new Set(['maximum', 'max', 'within', 'under', 'below', 'capped']);
  // Nouns that bound only a figure right after them ("a limit of $50",
  // "a cap of 10"); "limit the damage" states no bound.
  const LIMIT_LEAD = new Set(['limit', 'limits', 'cap', 'ceiling']);
  // Clock suffixes, which are never the figure ("5 a.m. or earlier").
  const CLOCK_SUFFIX = /^(?:a\.m|p\.m|am|pm)$/;
  // "by" and "before" bound only a date or time ("by June 1"); "rose by 10"
  // is a change, not a limit.
  const DEADLINE_LEAD = new Set(['by', 'before']);
  const DEADLINES = new Set([
    'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
    'noon', 'midnight', 'tomorrow', 'tonight', 'today', 'end',
  ]);
  const LOWER_LEAD = new Set(['minimum', 'min']);
  const FRAME_OPENER = /^(?:it's|it is|it was|this is|that's|that is|they're|they are|the real|what matters)\b/i;
  const CLOSING_MARKS =/[*_)\]"'”’»]/;
  const POSTING_CAP = 64;
  const MIN_OVERLAP = 0.5;
  const SCOPE_WINDOW = 12;

  /** Crude suffix stripping so "fix"/"fixes"/"fixed" and "reduce"/"reduces" compare equal. */
  function stem(word) {
    const w = word.replace(/'s$/, '');
    for (const suffix of ['ies', 'ing', 'ed', 'es', 's', 'e']) {
      if (w.endsWith(suffix) && !(suffix === 's' && w.endsWith('ss')) && w.length - suffix.length >= 3) {
        return suffix === 'ies' ? w.slice(0, -3) + 'y' : w.slice(0, -suffix.length);
      }
    }
    return w;
  }

  /**
   * Lowercase tokens with "n't" and "cannot" split into a base word and "not".
   * Each token records the body offset where it ends, for clause breaks.
   */
  function claimTokens(body) {
    const out = [];
    for (const m of body.matchAll(WORD)) {
      const raw = m[0];
      const end = m.index + raw.length;
      const lower = raw.toLowerCase();
      if (lower === 'cannot') {
        out.push({ word: 'can', raw, start: m.index, end }, { word: 'not', raw, start: m.index, end });
      } else if (/n't$/.test(lower) && lower.length > 3) {
        const base = lower.slice(0, -3);
        out.push({ word: { wo: 'will', ca: 'can', sha: 'shall', ai: 'is' }[base] || base, raw, start: m.index, end },
          { word: 'not', raw, start: m.index, end });
      } else {
        out.push({ word: lower, raw, start: m.index, end });
      }
    }
    return out;
  }

  const isNumberToken = (word) => /^\d/.test(word) || NUMBER_WORDS.has(word)
    || /^(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-/.test(word);
  const isContent = (word) => !STOPWORDS.has(word) && !NEGATIONS.has(word)
    && !STRONG_HEDGES.has(word) && !APPROXIMATORS.has(word) && (word.length > 1 || /\d/.test(word));

  // Markup inside an HTML block is not prose: mask the tags and the comment
  // delimiters, so a `>` before a digit cannot read as a "greater than" bound
  // and tag names cannot join a sentence's content words — while the text of a
  // comment stays visible, because a comment's words are still claims.
  const HTML_BLOCK_MARKUP = /<[!?/]?[A-Za-z][^>]*>|<!--|--!?>/g;

  /**
   * Mask protected regions, headings (ATX up to three spaces in, and Setext),
   * keeping offsets and newlines.
   */
  function claimProse(text) {
    const chars = text.split('');
    const blank = (from, to) => {
      for (let i = from; i < to; i += 1) if (chars[i] !== '\n') chars[i] = ' ';
    };
    for (const { kind, start, end } of protectedRegions(text)) {
      // Masking hides a region from the claim checks. Fences and frontmatter
      // have a preservation check of their own, so their claims stay hidden
      // here. Indented code and HTML blocks have none: diff-spans protects a
      // block's bytes, not its meaning, so a dropped "not" inside one would go
      // unreported if the text were masked.
      if (kind === 'indented-code') continue;
      if (kind === 'html-block') {
        for (const m of text.slice(start, end).matchAll(HTML_BLOCK_MARKUP)) {
          blank(start + m.index, start + m.index + m[0].length);
        }
        continue;
      }
      blank(start, end);
    }
    // Line by line: a regex spanning two lines backtracks quadratically on
    // one long line.
    const lines = chars.join('').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const setext = i + 1 < lines.length && /\S/.test(lines[i]) && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1]);
      if (setext || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(lines[i])) lines[i] = ' '.repeat(lines[i].length);
      if (setext) lines[i + 1] = ' '.repeat(lines[i + 1].length);
    }
    return lines.join('\n');
  }

  /**
   * Prose sentences. Boundaries: . ! ? (and any closing emphasis, bracket or
   * quote) before whitespace, unless after a known abbreviation; a blank line;
   * or a line that opens a list item, heading or table row. A soft line break
   * inside a paragraph is a space.
   */
  function claimSentences(text) {
    const masked = claimProse(text);
    const bodies = [];
    let start = 0;
    const push = (end) => {
      const body = masked.slice(start, end).replace(/\s+/g, ' ').trim();
      if (body) bodies.push(body);
      start = end;
    };
    for (let i = 0; i < masked.length; i += 1) {
      const c = masked[i];
      if (c === '\n') {
        if (/^[ \t]*(?:\n|[-*+][ \t]|\d+[.)][ \t]|\||#)/.test(masked.slice(i + 1, i + 41))) push(i + 1);
      } else if (c === '.' || c === '!' || c === '?') {
        let j = i + 1;
        while (j < masked.length && CLOSING_MARKS.test(masked[j])) j += 1;
        if (!/\s/.test(masked[j] || ' ')) continue;
        if (c === '.' && j === i + 1 && ABBREVIATION.test(masked.slice(Math.max(0, i - 6), i + 1))) continue;
        push(j);
        i = j - 1;
      }
    }
    push(masked.length);
    return bodies.map((raw, index) => {
      const body = raw.replace(APOSTROPHE, "'");
      const tokens = claimTokens(body);
      const words = tokens.map((t) => t.word);
      const stemList = words.filter(isContent).map(stem);
      const stems = new Set(stemList);
      const stemCounts = new Map();
      for (const st of stemList) stemCounts.set(st, (stemCounts.get(st) || 0) + 1);
      const sentence = { index, body, tokens, words, stems, stemCounts };
      addClauses(sentence);
      return sentence;
    });
  }

  /**
   * For each token, the index where its clause starts and ends. A clause
   * breaks before a token that follows , ; : a dash or a parenthesis, and
   * before "but", so "not X but Y" scopes the negation to X. Linear passes.
   */
  function addClauses(sentence) {
    const { words, tokens, body } = sentence;
    const breakBefore = new Array(words.length).fill(false);
    for (let i = 1; i < tokens.length; i += 1) {
      if (tokens[i].start === tokens[i - 1].start) continue; // the "not" of "doesn't"
      if (words[i] === 'but' || /[,;:–—()]|\s-\s/.test(body.slice(tokens[i - 1].end, tokens[i].start))) breakBefore[i] = true;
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
      if (breakBefore[i]) end = i;
    }
  }

  const startsWith = (words, i, seq) => seq.every((w, k) => words[i + k] === w);

  /** The figure a bound applies to: the first number or content word in the next three tokens. */
  function boundFigure(words, from) {
    for (let k = from; k < Math.min(words.length, from + 3); k += 1) {
      if (isNumberToken(words[k]) || isContent(words[k])) return stem(words[k]);
    }
    return null;
  }

  /** "17:00": a 24-hour time, which the tokenizer splits at the colon. */
  const isClockTime = (sentence, i) => /^(?:[01]?\d|2[0-3])$/.test(sentence.words[i] || '')
    && /^[0-5]\d$/.test(sentence.words[i + 1] || '')
    && sentence.body.slice(sentence.tokens[i].end, sentence.tokens[i + 1].start) === ':';

  /**
   * Every "direction|figure" bound a sentence states, found in one pass,
   * mapped to the content stems of each clause that states it, so a cap in
   * one clause can't stand in for a negated bound in another.
   */
  function statedBounds(sentence, clauseOf) {
    const { words } = sentence;
    const bounds = new Map();
    const add = (dir, from, at) => {
      const figure = boundFigure(words, from);
      if (!figure) return;
      const key = `${dir}|${figure}`;
      if (!bounds.has(key)) bounds.set(key, []);
      const clauses = bounds.get(key);
      if (clauses.length < POSTING_CAP) clauses.push(clauseOf(at));
    };
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      const next = words[i + 1];
      if (w === 'up' && next === 'to') add('upper', i + 2, i);
      else if (w === 'at' && next === 'most') add('upper', i + 2, i);
      else if (w === 'at' && next === 'least') add('lower', i + 2, i);
      else if (w === 'at' && next === 'the' && words[i + 2] === 'most') add('upper', i + 3, i);
      else if (w === 'at' && next === 'the' && words[i + 2] === 'least') add('lower', i + 3, i);
      else if (UPPER_LEAD.has(w)) add('upper', i + 1, i);
      else if (LIMIT_LEAD.has(w) && (isNumberToken(next || '') || next === 'of' && isNumberToken(words[i + 2] || ''))) add('upper', i + 1, i);
      else if (w === 'limited' && next === 'to' && isNumberToken(words[i + 2] || '')) add('upper', i + 2, i);
      else if (DEADLINE_LEAD.has(w) && (MONTHS.has(next) || next === 'may' || DEADLINES.has(next) || isClockTime(sentence, i + 1)
        || /^\d{1,2}$/.test(next || '') && CLOCK_SUFFIX.test(words[i + 2] || ''))) add('upper', i + 1, i);
      else if (LOWER_LEAD.has(w)) add('lower', i + 1, i);
      else if (w === 'or' && i > 0 && ['fewer', 'less', 'earlier', 'sooner', 'more', 'greater', 'later', 'longer'].includes(next)) {
        // The figure before "or": "5 a.m. or earlier" bounds 5, not "a.m".
        const at = CLOCK_SUFFIX.test(words[i - 1]) && i > 1 ? i - 2 : i - 1;
        add(['fewer', 'less', 'earlier', 'sooner'].includes(next) ? 'upper' : 'lower', at, i);
      }
    }
    return bounds;
  }

  /**
   * Negations in an original sentence that state a claim: not minimizers
   * ("not just"), idioms or bounds ("if not", "no more than"), number
   * abbreviations ("no. 5"), or a leading contraction in a rhetorical
   * question ("Isn't it fast?").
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
      if (w === 'no' && /^\d/.test(words[i + 1] || '') && sentence.body[tokens[i].end] === '.') continue;
      if (question && i === 1 && /n't$/i.test(tokens[0].raw)) continue;
      // The negated claim: content words after the negation in its clause, or
      // before it when nothing follows ("Nobody does."). Windows are capped so
      // a run-on sentence of negations stays linear.
      const clauseEnd = Math.min(sentence.clauseEnd[i], i + 1 + SCOPE_WINDOW);
      // A bound later in the clause ("may not carry more than 5 days") is a
      // limit, which "up to 5 days" states without a negation. Such a
      // negation counts as kept when the rewrite bounds the same figure in the
      // same direction ("at most 5", "5 or fewer"), never the opposite one
      // ("at least 5").
      let bound = null;
      let boundScope = null;
      for (let t = i + 1; t + 1 < clauseEnd; t += 1) {
        if (words[t + 1] !== 'than' || !(UPPER_TAIL.has(words[t]) || LOWER_TAIL.has(words[t]))) continue;
        const figure = boundFigure(words, t + 2);
        if (figure) {
          bound = `${UPPER_TAIL.has(words[t]) ? 'upper' : 'lower'}|${figure}`;
          // The rewritten bound must sit in a clause that shares a word only
          // this clause uses ("overnight" in "the daytime rate is at the most
          // $100, but the overnight rate is not higher than $100").
          const clause = words.slice(Math.max(sentence.clauseStart[i], i - SCOPE_WINDOW), clauseEnd)
            .filter((x) => isContent(x) && x !== words[t]).map(stem);
          const counts = new Map();
          for (const st of clause) counts.set(st, (counts.get(st) || 0) + 1);
          const own = [...counts.keys()].filter((st) => (sentence.stemCounts.get(st) || 0) <= counts.get(st));
          boundScope = own.length ? own : [...counts.keys()];
        }
        break;
      }
      let scope = words.slice(i + 1, clauseEnd).filter(isContent).slice(0, 6).map(stem);
      if (scope.length === 0) {
        scope = words.slice(Math.max(sentence.clauseStart[i], i - SCOPE_WINDOW), i).filter(isContent).map(stem);
      }
      // A scope word the sentence also uses outside the scope ("steady" in
      // "it was steady and ... not having something steady") is no evidence
      // that this claim survived, unless it is all the scope has.
      const inScope = new Map();
      for (const st of scope) inScope.set(st, (inScope.get(st) || 0) + 1);
      const distinct = [...inScope.keys()].filter((st) => (sentence.stemCounts.get(st) || 0) <= inScope.get(st));
      if (scope.length) found.push({ index: i, word: w, bound, boundScope, scope: distinct.length ? distinct : [...inScope.keys()] });
    }
    return found;
  }

  /** "May" the month, not the modal: capitalized and not opening a "May I" request. */
  function isMonthMay(tokens, i) {
    const next = tokens[i + 1] ? tokens[i + 1].word : '';
    return tokens[i].raw === 'May' && !['i', 'we', 'you'].includes(next)
      || /^\d/.test(next) || MONTHS.has(next);
  }

  /** Hedge words that qualify a claim, as opposed to an instruction or a request. */
  function isHedge(tokens, i, numbered) {
    const w = tokens[i].word;
    const prev = i > 0 ? tokens[i - 1].word : '';
    if (w === 'may' && isMonthMay(tokens, i)) return false;
    if (HEDGE_VERBS.has(w)) return tokens[i + 1] !== undefined && tokens[i + 1].word === 'to';
    const modal = WEAK_MODALS.has(w) || ['may', 'could'].includes(w);
    if (modal && (prev === 'you' || i === 0 && tokens.length > 1 && ['i', 'we', 'you'].includes(tokens[1].word))) return false;
    if (STRONG_HEDGES.has(w)) return !(w === 'could' && tokens[i + 1] && tokens[i + 1].word === 'not');
    return WEAK_MODALS.has(w) && numbered && !(tokens[i + 1] && tokens[i + 1].word === 'not');
  }

  /** Hedges and approximated figures an original sentence uses to qualify a claim. */
  function claimHedges(sentence) {
    const { words, tokens } = sentence;
    const hedges = [];
    const figures = [];
    const numbered = words.some((w) => /\d/.test(w));
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (isHedge(tokens, i, numbered)) hedges.push(w);
      if (APPROXIMATORS.has(w) && !(w === 'about' && TOPICAL.has(words[i - 1]))) {
        for (let k = i + 1; k < Math.min(words.length, i + 4); k += 1) {
          if (isNumberToken(words[k])) {
            figures.push(words[k]);
            break;
          }
        }
      }
    }
    for (const m of sentence.body.matchAll(/[~≈]\s?(\d[\d,.]*)/g)) figures.push(m[1].replace(/\.$/, ''));
    return { hedges, figures };
  }

  /**
   * Per-sentence facts for the rewritten side, computed once: content stems
   * of each clause holding a negation, of each clause holding a negative
   * equivalent (with prefixed words like "incomplete" kept apart, since they
   * count only on a stem the original used), the hedge words, and the figures
   * a qualifier or bound sits next to.
   */
  function claimProfile(sentence) {
    if (sentence.profile) return sentence.profile;
    const { words, tokens } = sentence;
    const clauseStems = new Map();
    const clauseOf = (i) => {
      const at = sentence.clauseStart[i];
      if (!clauseStems.has(at)) {
        clauseStems.set(at, new Set(words.slice(at, sentence.clauseEnd[i]).filter(isContent).map(stem)));
      }
      return clauseStems.get(at);
    };
    const p = {
      negations: clauseIndex(), equivalents: clauseIndex(), equivalentCount: 0, affixes: [],
      hedge: false, hedgeLike: 0, qualified: new Set(), bounds: statedBounds(sentence, clauseOf),
    };
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (NEGATIONS.has(w)) {
        indexClause(p.negations, sentence.clauseStart[i], clauseOf(i));
      } else if (NEGATIVE_EQUIVALENTS.has(w) || /^non-/.test(w) || /-(?:free|less)$/.test(w) || (/^(?:un|non)/.test(w) && w.length > 5)) {
        p.equivalentCount += 1;
        indexClause(p.equivalents, sentence.clauseStart[i], clauseOf(i));
      } else if (p.affixes.length < POSTING_CAP) {
        const m = w.match(/^(?:un|in|im|ir|il|dis|non)(.{3,})$/);
        if (m) p.affixes.push({ stem: stem(m[1]), clause: clauseOf(i) });
      }
      if (STRONG_HEDGES.has(w) && !(w === 'may' && isMonthMay(tokens, i)) || WEAK_MODALS.has(w)
        || (HEDGE_VERBS.has(w) && words[i + 1] === 'to')) p.hedge = true;
      if (HEDGE_EQUIVALENTS.has(w)) p.hedgeLike += 1;
      if (isNumberToken(w)) {
        const before = words.slice(Math.max(0, i - 3), i);
        // After the figure, past a unit: "20 kg or so", "80 kg, give or take".
        const after = words.slice(i + 1, i + 5).join(' ');
        if (before.some((x) => FIGURE_QUALIFIERS.has(x)) || /^(?:\S+ )?(?:or (?:more|less|fewer|so)|give or take|ish)\b/.test(after)
          || /\bshy of$/.test(before.join(' '))) p.qualified.add(w);
      }
    }
    for (const m of sentence.body.matchAll(/[~≈<>≤≥]\s?(\d[\d,.]*)/g)) p.qualified.add(m[1].replace(/\.$/, ''));
    sentence.profile = p;
    return p;
  }

  /** Clause stem sets, indexed by stem with capped postings, for scope lookups. */
  const clauseIndex = () => ({ ids: new Set(), byStem: new Map() });
  function indexClause(index, id, stems) {
    if (index.ids.has(id)) return;
    index.ids.add(id);
    for (const st of stems) {
      const list = index.byStem.get(st);
      if (!list) index.byStem.set(st, [id]);
      else if (list.length <= POSTING_CAP) list.push(id);
    }
  }

  /**
   * True when one indexed clause holds half of `scope` (more than half when
   * `strict`, used for negative equivalents such as "remove", which a
   * neighbouring sentence can hold for its own reasons). A stem in more than
   * POSTING_CAP clauses counts as present in all of them: that can only hide a
   * finding, never invent one.
   */
  function coversHalf(index, scope, strict = false) {
    if (index.ids.size === 0) return false;
    const counts = new Map();
    let common = 0;
    for (const st of scope) {
      const list = index.byStem.get(st);
      if (!list) continue;
      if (list.length > POSTING_CAP) common += 1;
      else for (const id of list) counts.set(id, (counts.get(id) || 0) + 1);
    }
    let best = 0;
    for (const n of counts.values()) best = Math.max(best, n);
    return strict ? (best + common) * 2 > scope.length : (best + common) * 2 >= scope.length;
  }

  /** The rewritten sentences that carry an original sentence's claim, or null if it was deleted. */
  function alignedSentences(sentence, total, rewritten, postings, used) {
    const scores = new Map();
    for (const s of sentence.stems) {
      const list = postings.get(s);
      if (!list || list.length > POSTING_CAP) continue;
      for (const id of list) if (!used.has(id)) scores.set(id, (scores.get(id) || 0) + 1);
    }
    let best = -1;
    let bestScore = 0;
    const expected = rewritten.length * (sentence.index / Math.max(1, total));
    for (const [id, shared] of scores) {
      const score = shared / sentence.stems.size;
      if (score > bestScore || (score === bestScore && Math.abs(id - expected) < Math.abs(best - expected))) {
        best = id;
        bestScore = score;
      }
    }
    if (best === -1 || bestScore < MIN_OVERLAP) return null;
    const aligned = [rewritten[best]];
    const close = [rewritten[best]];
    for (const id of [best - 1, best + 1]) {
      if (!scores.has(id)) continue;
      aligned.push(rewritten[id]);
      if (scores.get(id) / sentence.stems.size >= MIN_OVERLAP) close.push(rewritten[id]);
    }
    return { best: rewritten[best], aligned, close };
  }

  const halfOf = (scope, stems) => scope.filter((s) => stems.has(s)).length * 2 >= scope.length;

  // Index exact frames only on unmatched sentences. Refuse ambiguous frames
  // instead of guessing which replica a replacement belongs to. Each sentence
  // contributes at most one key to each index, even with repeated figures.
  function uniqueFrame(map, frame, value) {
    map.set(frame, map.has(frame) ? null : value);
  }

  const UNITS = new Map([
    ['ms', 'millisecond', 'milliseconds'], ['s', 'sec', 'secs', 'second', 'seconds'],
    ['min', 'mins', 'minute', 'minutes'], ['h', 'hr', 'hrs', 'hour', 'hours'],
    ['day', 'days'], ['week', 'weeks'], ['month', 'months'], ['year', 'years'],
    ['mg', 'milligram', 'milligrams'], ['g', 'gram', 'grams'], ['kg', 'kilogram', 'kilograms'],
    ['mm', 'millimeter', 'millimeters'], ['cm', 'centimeter', 'centimeters'],
    ['km', 'kilometer', 'kilometers'], ['%', 'percent'], ['percentage point', 'percentage points'],
    ['kb', 'kilobyte', 'kilobytes'], ['mb', 'megabyte', 'megabytes'], ['gb', 'gigabyte', 'gigabytes'],
    ['thousand'], ['million'], ['billion'], ['trillion'],
  ].flatMap((group) => group.map((unit) => [unit, group[0]])));
  const UNIT = /^(%|percentage points?\b|[a-z]+\b)/;
  const LIMIT = /\b(at least|at most|up to|no more than|no less than|more than|less than|fewer than) (?=[$€£]?\d)/;
  const LIMIT_KIND = {
    'at least': '>=', 'no less than': '>=', 'more than': '>',
    'at most': '<=', 'up to': '<=', 'no more than': '<=', 'less than': '<', 'fewer than': '<',
  };
  const ATTRIBUTION = /^(?:According to ([A-Z][\w'-]*), |([A-Z][\w'-]*) (?:said|reported|claimed|confirmed|estimated) (?:that )?)(.+)$/;
  const ENDORSEMENT = /^(?:our |the )?(?:customers|users|clients|reviewers|critics|participants|investors) (?:loved|praised|endorsed|recommended|applauded|welcomed) .+/;

  // Match only a complete standalone result, not a substring that might
  // still have its own restriction. Moving the condition stays silent.
  function conditionParts(text) {
    const front = /^(only if|if|unless|provided that|as long as) ([^,]+), (.+)$/.exec(text);
    if (front) return { marker: front[1], condition: front[2], result: front[3] };
    const tail = /,? (only if|if|unless|provided that|as long as) (.+)$/.exec(text);
    return tail && { marker: tail[1], condition: tail[2], result: text.slice(0, tail.index) };
  }

  function indexClaims(sentences, skip) {
    const frames = { roles: new Set(), figures: new Map(), units: new Map(), limits: new Map(),
      speakers: new Map(), results: new Map(), conditions: new Map(), bodies: new Set() };
    for (const { index, body } of sentences) {
      if (skip.has(index)) continue;
      const text = body.toLowerCase().replace(/[.!]$/, '');
      frames.bodies.add(text);
      const parts = conditionParts(text);
      if (parts) {
        const { marker, condition, result } = parts;
        uniqueFrame(frames.results, result, body);
        uniqueFrame(frames.conditions, JSON.stringify([condition, result]), { value: marker === 'unless', body });
      }
      const speaker = ATTRIBUTION.exec(body);
      if (speaker && !STOPWORDS.has((speaker[1] || speaker[2]).toLowerCase())) {
        uniqueFrame(frames.speakers, speaker[3].toLowerCase().replace(/[.!]$/, ''),
          { value: speaker[1] || speaker[2], body });
      }
      const role = /^([A-Z][\w'-]*) (paid|hired|sued|acquired|owes|owns|bought|sold|lent|sent) ([A-Z][\w'-]*)(?=[ .!?]|$)(.*)$/.exec(body);
      if (role && role[1] !== role[3]) {
        const [, subject, verb, object, rest] = role;
        frames.roles.add(`${object} ${verb} ${subject}${rest}`.replace(/[.!]$/, ''));
      }
      const numbers = [...text.matchAll(NUMBER)];
      if (numbers.length !== 1 || !/[a-z]/.test(text)) continue;
      const number = numbers[0][0];
      uniqueFrame(frames.figures, text.replace(NUMBER, '#'), { number, body });
      const limit = LIMIT.exec(text);
      const bare = limit ? text.slice(0, limit.index) + text.slice(limit.index + limit[0].length) : text;
      const value = limit ? LIMIT_KIND[limit[1]] : null;
      uniqueFrame(frames.limits, bare, { value, body });

      const end = numbers[0].index + number.length;
      const tail = text.slice(end).trimStart();
      const unit = UNIT.exec(tail);
      if (unit && UNITS.has(unit[0])) {
        uniqueFrame(frames.units, text.slice(0, end) + '#' + tail.slice(unit[0].length),
          { value: UNITS.get(unit[0]), body });
      }
    }
    return frames;
  }

  function changedValues(source, target) {
    const changes = [];
    for (const [frame, old] of source) {
      const next = target.get(frame);
      if (old && next && old.value !== next.value) {
        changes.push(`"${old.body}" → "${next.body}"`);
      }
    }
    return changes;
  }

  function claimChanges(before, after, kept, used) {
    const source = indexClaims(before, kept);
    const target = indexClaims(after, used);
    const reversed = before.filter(s => !kept.has(s.index) && target.roles.has(s.body.replace(/[.!]$/, ''))).map(s => s.body);
    const moves = new Set();
    const swapped = [];
    for (const [frame, old] of source.figures) {
      const next = target.figures.get(frame);
      if (old && next && old.number !== next.number) moves.add(`${old.number}:${next.number}`);
    }
    for (const [frame, old] of source.figures) {
      const next = target.figures.get(frame);
      if (old && next && moves.has(`${next.number}:${old.number}`)) swapped.push(old.body);
    }
    const droppedConditions = [];
    for (const [result, body] of source.results) {
      if (body && target.bodies.has(result) && !target.results.has(result)) droppedConditions.push(body);
    }
    // Require every source sentence to survive. A reviewer's paraphrase
    // or a sentence split is not sufficient evidence of a new endorsement.
    const endorsements = [];
    if (before.length && kept.size === before.length && after.length > before.length) {
      const existing = new Set(before.map(s => s.body.toLowerCase().replace(/[.!]$/, '')));
      for (const s of after) {
        const text = s.body.toLowerCase().replace(/[.!]$/, '');
        if (!used.has(s.index) && !existing.has(text) && ENDORSEMENT.test(text) && !text.endsWith('?')) {
          endorsements.push(s.body);
        }
      }
    }
    return { reversed, swapped, droppedConditions, endorsements,
      reversedConditions: changedValues(source.conditions, target.conditions),
      speakers: changedValues(source.speakers, target.speakers),
      units: changedValues(source.units, target.units),
      limits: changedValues(source.limits, target.limits) };
  }

  // ═══ Added commitments and first-person history ═══════════════════
  /**
   * The mirror of the checks above: a narrow trigger on the rewritten side and
   * a broad accept list on the source. A sentence is new only when no source
   * sentence, or pair of neighbours, holds half its content words, so a
   * contraction, split, merge or reorder stays silent. Ambiguity costs recall.
   */
  const PROMISE = new Set(['promise', 'guarantee', 'pledge', 'vow']);
  // Source words that already carry a promise.
  const PROMISE_SOURCE = /^(?:promis|guarant|pledg|vow|commit|assur|ensur|warrant|swear|sworn)/;
  // Source words that already look ahead, whoever the subject is.
  const FUTURE_SOURCE = new Set(['will', 'shall', 'going', 'plan', 'plans', 'planning', 'intend', 'intends',
    'aim', 'aims', 'expect', 'expects', 'hope', 'hopes', 'try', 'tries', 'promise', 'promises', 'guarantee',
    'guarantees', 'pledge', 'pledges', 'commit', 'commits', 'committed']);
  const SKIPPED_ADVERBS = new Set(['also', 'always', 'gladly', 'happily', 'personally', 'still', 'then', 'now',
    'even', 'just', 'once', 'recently', 'first', 'really', 'actually', 'simply', 'never', 'not', 'only', 'absolutely']);
  // "We'll cover three options" steers the reader and "we'll need a key"
  // predicts; neither commits the writer to anything. "We will be billed" and
  // "we'll hear back" are things that happen to the writer. "Be" also covers
  // "we will be available", a real offer this gives up.
  const NOT_A_PROMISE = new Set(['cover', 'see', 'look', 'explore', 'discuss', 'walk', 'show', 'explain', 'start',
    'begin', 'use', 'learn', 'dive', 'examine', 'focus', 'return', 'assume', 'call', 'describe', 'compare', 'admit',
    'say', 'take', 'go', 'break', 'talk', 'touch', 'skip', 'leave', 'need', 'have', 'know', 'find', 'lose', 'miss',
    'become', 'end', 'win', 'fail', 'want', 'get', 'turn', 'set', 'consider', 'review', 'outline', 'share', 'list',
    'be', 'hear']);
  const OPINION = new Set(['think', 'hope', 'doubt', 'believe', 'expect', 'guess', 'suspect', 'whether', 'wonder']);
  const NOT_PAST = new Set(['need', 'feed', 'succeed', 'proceed', 'speed', 'exceed', 'embed', 'wanted']);
  // "As I mentioned", "I've listed the steps": about the text, not a life.
  const ABOUT_THE_TEXT = new Set(['mentioned', 'noted', 'said', 'described', 'listed', 'included', 'attached',
    'covered', 'outlined', 'linked', 'added', 'summarized', 'explained', 'got']);
  const IRREGULAR_PAST = new Set(['was', 'been', 'had', 'did', 'done', 'spent', 'built', 'ran', 'wrote', 'written', 'made',
    'saw', 'seen', 'went', 'gone', 'took', 'taken', 'got', 'gave', 'given', 'found', 'left', 'led', 'lost', 'met', 'sold',
    'bought', 'taught', 'thought', 'heard', 'held', 'kept', 'knew', 'known', 'grew', 'began', 'begun', 'broke', 'came', 'felt',
    'fell', 'sat', 'spoke', 'spoken', 'told', 'won', 'paid', 'sent', 'learnt', 'broken', 'grown', 'shown', 'chose', 'chosen',
    'drove', 'driven', 'flew', 'flown', 'fought', 'caught', 'stood', 'slept', 'dealt', 'threw', 'thrown', 'quit']);
  // Past only after "have": "I run a shop" is present, "I've run a shop" is not.
  const PAST_AFTER_HAVE = new Set(['run', 'read', 'come', 'become', 'put', 'set', 'cut', 'hit']);
  const NARRATOR = /^(?:i|me|my|mine|myself)$|^i'(?:m|ve|d|ll)$/;
  const PAST_MOMENT = /\b(?:last (?:year|month|week|summer|winter|spring|fall|autumn|night)|(?:years?|months?|weeks?|decades?) ago|back in|in (?:19|20)\d\d)\b/;
  const PAST_SPAN = /\b(?:spent|for|over) (?:[\w-]+ ){1,3}(?:years|months|decades|decade)\b/;
  const TIME_WORD = /^(?:years?|months?|weeks?|decades?|ago|summer|winter|autumn|(?:19|20)\d\d)$/;

  /** For each sentence, a test of whether a token sits inside a quotation. */
  function quotedTokens(sentences) {
    const out = new Map();
    // A quotation can run over a few sentences. The carry is capped so one
    // stray mark cannot hide the rest of a document.
    let open = false;
    let carried = 0;
    for (const s of sentences) {
      if (open && carried >= 4) open = false;
      const flags = [];
      let t = 0;
      for (let i = 0; i <= s.body.length && t < s.tokens.length; i += 1) {
        while (t < s.tokens.length && s.tokens[t].start === i) { flags.push(open); t += 1; }
        const c = s.body[i];
        if (c === '“') open = true;
        else if (c === '”') open = false;
        // After a digit a straight mark closes a quotation but never opens one (6").
        else if (c === '"') open = !open && !/\d/.test(s.body[i - 1] || '');
      }
      const last = s.tokens.length ? s.tokens[s.tokens.length - 1].end : 0;
      for (const c of s.body.slice(last)) if (open && (c === '"' || c === '”')) open = false;
      carried = open ? carried + 1 : 0;
      out.set(s.index, flags);
    }
    return out;
  }

  const skipAdverbs = (words, i) => {
    while (SKIPPED_ADVERBS.has(words[i])) i += 1;
    return i;
  };

  /**
   * True when a promise is of not doing something: "never to sell". A negation
   * after the promised thing ("refunds with no questions") leaves it standing.
   */
  function promisesNot(words, from, to) {
    for (let i = from; i < to && !isContent(words[i]); i += 1) if (NEGATIONS.has(words[i])) return true;
    return false;
  }

  /**
   * First-person commitments in a sentence: "I promise", "we can guarantee",
   * "we will refund", "we'll never sell". Scope is the content words after it
   * in its clause.
   */
  function commitments(sentence, quoted) {
    const { words } = sentence;
    const found = [];
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      const contracted = w === "we'll" || w === "i'll";
      if (!contracted && !['i', 'we', "i'm", "we're"].includes(w) || quoted[i]) continue;
      let at = skipAdverbs(words, i + 1);
      let future = contracted;
      if (!contracted && ['will', 'shall'].includes(words[at])) { future = true; at += 1; }
      else if (['going', 'am', 'are'].includes(words[at])) {
        if (words[at] !== 'going') at = skipAdverbs(words, at + 1);
        if (words[at] !== 'going' || words[at + 1] !== 'to') continue;
        future = true;
        at += 2;
      } else if (!contracted && ['can', 'do'].includes(words[at])) at += 1;
      const verb = skipAdverbs(words, at);
      const negated = words.slice(i, verb).some((x) => x === 'not' || x === 'never');
      const end = Math.min(sentence.clauseEnd[i], i + SCOPE_WINDOW);
      if (verb >= end) continue;
      const explicit = PROMISE.has(words[verb]) && !negated;
      if (!explicit && (!future || PROMISE.has(words[verb]) || NOT_A_PROMISE.has(words[verb]))) continue;
      const clause = words.slice(Math.max(sentence.clauseStart[i], i - SCOPE_WINDOW), end);
      if (!explicit && clause.some((x) => STRONG_HEDGES.has(x) || OPINION.has(x))) continue;
      let promise = words.slice(explicit ? verb + 1 : verb, end);
      // "Refunds with no questions asked" still promises refunds.
      const terms = promise.findIndex((x, k) => (x === 'no' || x === 'without') && promise.slice(0, k).some(isContent));
      if (explicit && terms !== -1) promise = promise.slice(0, terms);
      const scope = promise.filter(isContent).map(stem);
      found.push({ explicit, negated: promisesNot(words, verb + 1, end), scope: [...new Set(scope)] });
    }
    return found;
  }

  /** True when the sentence reports something the writer did or lived through. */
  function personalPast(sentence, quoted, subjects) {
    const { words } = sentence;
    for (let i = 0; i < words.length; i += 1) {
      const [subject, have] = words[i].split("'");
      if (!subjects.includes(subject) || quoted[i] || have && !['ve', 'd'].includes(have) || words[i - 1] === 'if') continue;
      let at = skipAdverbs(words, i + 1);
      const perfect = have === 've' || words[at] === 'have';
      if (words[at] === 'have') at = skipAdverbs(words, at + 1);
      const verb = words[at] || '';
      if (ABOUT_THE_TEXT.has(verb) || NOT_PAST.has(verb)) continue;
      // "I was wondering if you could" is a request.
      if (['was', 'were'].includes(verb) && ['wondering', 'hoping'].includes(words[skipAdverbs(words, at + 1)])) continue;
      // "I had better call" is advice about now.
      if (verb === 'had' && words[at + 1] === 'better') continue;
      if (IRREGULAR_PAST.has(verb) || /..ed$/.test(verb) || perfect && PAST_AFTER_HAVE.has(verb)) return true;
    }
    return false;
  }

  /** Each source sentence joined with the next, so a merged rewrite still matches. */
  function neighbourIndex(sentences) {
    const index = clauseIndex();
    sentences.forEach((s, i) => {
      indexClause(index, i, new Set([...s.stems, ...(sentences[i + 1] ? sentences[i + 1].stems : [])]));
    });
    return index;
  }

  function addedClaims(before, after, kept, used) {
    const fresh = after.filter((s) => !used.has(s.index) && !/\?\W*$/.test(s.body));
    const out = { commitments: [], history: [] };
    if (before.length === 0 || fresh.length === 0) return out;
    const quoted = quotedTokens(after);
    const quotedBefore = quotedTokens(before);
    let sourceIndex = null;
    const inSource = (stems) => coversHalf(sourceIndex || (sourceIndex = neighbourIndex(before)), stems);

    const candidates = fresh.map((s) => ({ s, found: commitments(s, quoted.get(s.index)) })).filter((c) => c.found.length);
    if (candidates.length) {
      const promised = clauseIndex();
      const promisedNot = clauseIndex();
      const sourcePromises = [];
      for (const s of before) {
        const flags = quotedBefore.get(s.index);
        const { words, clauseStart, clauseEnd } = s;
        for (let i = 0; i < words.length; i += 1) {
          // "We do not guarantee refunds" and a quoted guarantee promise nothing here.
          if (!PROMISE_SOURCE.test(words[i]) || flags[i]
            || words.slice(Math.max(clauseStart[i], i - 4), i).some((x) => NEGATIONS.has(x))) continue;
          // Only this promise's own clause, on either side ("Refunds are guaranteed").
          const from = Math.max(clauseStart[i], i - SCOPE_WINDOW);
          const to = Math.min(clauseEnd[i], i + 1 + SCOPE_WINDOW);
          const own = new Set();
          for (let k = from; k < to; k += 1) if (!flags[k] && isContent(words[k])) own.add(stem(words[k]));
          const id = `${s.index}:${i}`;
          // "Guarantee never to sell" is no cover for "guarantee to sell".
          indexClause(promisesNot(words, i + 1, to) ? promisedNot : promised, id, own);
          if (!kept.has(s.index)) sourcePromises.push([...own]);
        }
      }
      const explicit = new Set();
      const plain = new Set();
      for (const { s, found } of candidates) {
        for (const { explicit: strong, negated, scope } of found) {
          if (strong) { if (!coversHalf(negated ? promisedNot : promised, scope)) explicit.add(s); }
          else if (scope.length && !inSource(scope)) plain.add(s);
        }
      }
      if (explicit.size && sourcePromises.length) {
        // "We guarantee a complete reimbursement" → "We promise a full refund":
        // a source promise whose words are gone can account for one new one.
        const target = neighbourIndex(after);
        if (explicit.size <= sourcePromises.filter((own) => !coversHalf(target, own)).length) explicit.clear();
      }
      if (plain.size) {
        // A source plan whose words are gone was cut or paraphrased ("we will
        // look at each request" → "we'll answer everyone"). Each one can
        // account for one new-looking commitment.
        const target = neighbourIndex(after);
        let paraphrased = 0;
        for (const s of before) {
          if (kept.has(s.index)) continue;
          const i = s.words.findIndex((w) => FUTURE_SOURCE.has(w) || /'ll$/.test(w));
          if (i === -1) continue;
          const scope = [...new Set(s.words.slice(i + 1, Math.min(s.clauseEnd[i], i + SCOPE_WINDOW)).filter(isContent).map(stem))];
          if (!coversHalf(target, scope)) paraphrased += 1;
        }
        if (plain.size <= paraphrased) plain.clear();
      }
      out.commitments = fresh.filter((s) => explicit.has(s) || plain.has(s)).map((s) => s.body);
    }

    // With no "I" in the source, any past-tense "I" is new. Where the source
    // already has a narrator or a "we", a paraphrase looks the same, so only
    // a dated claim counts, and only when the source mentions no dates.
    const narrated = before.some((s) => s.words.some((w, i) => NARRATOR.test(w) && !quotedBefore.get(s.index)[i]));
    const dated = before.some((s) => s.words.some((w) => TIME_WORD.test(w)));
    if (narrated && dated) return out;
    for (const s of fresh) {
      const flags = quoted.get(s.index);
      // A date inside a quotation dates the quoted words, not the writer's.
      const lower = s.body.toLowerCase();
      let text = '';
      let at = 0;
      s.tokens.forEach((t, i) => {
        if (!flags[i]) return;
        text += `${lower.slice(at, t.start)}_`;
        at = Math.max(at, t.end);
      });
      text += lower.slice(at);
      const moment = PAST_MOMENT.test(text);
      const speaks = (list) => s.words.some((w, i) => list.includes(w) && !flags[i]);
      const hit = !narrated && (personalPast(s, flags, ['i']) || moment && speaks(['me', 'my']))
        || !dated && ((moment || PAST_SPAN.test(text)) && personalPast(s, flags, ['i', 'we'])
          || moment && speaks(['me', 'my', 'us']));
      if (hit && !inSource([...s.stems])) out.history.push(s.body);
    }
    return out;
  }

  // Base form → past forms, for verbs that don't just take -ed.
  const IRREGULAR_VERBS = new Map(('make made,send sent,build built,write wrote written,run ran,do did done,give gave given,'
    + 'take took taken,get got gotten,find found,buy bought,sell sold,pay paid,teach taught,bring brought,think thought,'
    + 'hold held,keep kept,leave left,lead led,lose lost,meet met,tell told,spend spent,win won,begin began begun,'
    + 'break broke broken,choose chose chosen,draw drew drawn,drive drove driven,grow grew grown,rebuild rebuilt,'
    + 'rewrite rewrote rewritten,see saw seen,show showed shown,speak spoke spoken,go went gone,become became become,'
    + 'come came come,hear heard,feel felt,fight fought,deal dealt,lend lent,catch caught,seek sought,'
    + 'eat ate eaten,drink drank drunk,know knew known,fly flew flown,hide hid hidden,ride rode ridden,rise rose risen,'
    + 'stand stood,understand understood,throw threw thrown,wear wore worn,wake woke woken,sleep slept,sit sat,say said,'
    + 'steal stole stolen,swim swam swum,sing sang sung,forget forgot forgotten,freeze froze frozen,feed fed,bend bent,'
    + 'bind bound,stick stuck,strike struck,spin spun,lay laid,sweep swept,undergo underwent undergone,'
    + 'undertake undertook undertaken,overcome overcame overcome,withdraw withdrew withdrawn,hit hit,split split,let let,'
    + 'cut cut,put put,set set,read read,shut shut').split(',').map((row) => {
    const [base, ...pasts] = row.split(' ');
    return [base, pasts];
  }));

  // "The result is surprising" describes; it reports no work under way.
  const DESCRIPTIVE_ING = new Set(['surpris', 'interest', 'promis', 'excit', 'amaz', 'disappoint', 'confus', 'mislead',
    'encourag', 'demand', 'challeng', 'convinc', 'compell', 'bor', 'annoy', 'frustrat', 'worry', 'alarm', 'satisfy', 'tir', 'reward']);

  /** Past forms of the verb behind an "-ing" stem ("mak", "runn") or a base form. */
  function pastForms(verb, ing) {
    const doubled = verb.length > 2 && verb[verb.length - 1] === verb[verb.length - 2];
    const bases = ing ? [verb, `${verb}e`, ...(doubled ? [verb.slice(0, -1)] : [])] : [verb];
    for (const base of bases) if (IRREGULAR_VERBS.has(base)) return IRREGULAR_VERBS.get(base);
    return ing ? [`${verb}ed`, ...(verb.endsWith('y') ? [`${verb.slice(0, -1)}ied`] : [])]
      : [`${verb}ed`, `${verb}d`, `${verb}${verb.slice(-1)}ed`, verb.replace(/y$/, 'ied')];
  }

  /**
   * A sentence that is word for word the same except that "can" became "will",
   * or that work under way or planned ("are testing", "will ship", "plan to
   * ship") became finished ("tested", "shipped"). Exact frames only: any
   * other edit to the sentence keeps this silent.
   */
  function changedForce(before, after, kept, used) {
    const normal = (s) => s.body.toLowerCase().replace(/[.!]$/, '').replace(/'re\b/g, ' are').replace(/'ll\b/g, ' will')
      .replace(/'ve\b/g, ' have').replace(/\bi'm\b/g, 'i am');
    // "can" and "will" share a frame, so one changed "can" among several shows.
    const MODAL = /\b(?:can|will)\b(?!')/g;
    const targets = new Map();
    const frames = new Map();
    for (const s of after) {
      if (used.has(s.index)) continue;
      const text = normal(s);
      targets.set(text, s.body);
      if (!/\bwill\b/.test(text)) continue;
      const frame = text.replace(MODAL, '#');
      // Sentences can share a frame with different modals. Keep each distinct
      // one, capped so a crowded frame stays linear.
      if (!frames.has(frame)) frames.set(frame, new Map());
      const variants = frames.get(frame);
      const modals = text.match(MODAL) || [];
      if (variants.size < 16 && !variants.has(modals.join(' '))) variants.set(modals.join(' '), { modals, body: s.body });
    }
    const out = { modals: [], finished: [] };
    if (targets.size === 0) return out;
    for (const s of before) {
      if (kept.has(s.index)) continue;
      const text = normal(s);
      const modals = text.match(MODAL) || [];
      if (modals.includes('can')) {
        // A swap ("can print and will save" → "will print and can save") is another edit.
        const next = [...(frames.get(text.replace(MODAL, '#')) || new Map()).values()].find((variant) => {
          const changed = modals.filter((w, i) => w !== variant.modals[i]);
          return changed.length && changed.every((w) => w === 'can');
        });
        if (next) out.modals.push(`"${s.body}" → "${next.body}"`);
      }
      // Each verb is tried on its own. Capped so a run-on sentence stays linear.
      let tried = 0;
      let found;
      for (const m of text.matchAll(/\b(?:(?:am|is|are) ([a-z]{2,})ing|(?:will|(?:plan|plans|intend|intends|are going|is going|am going) to) ([a-z]{2,}))\b/g)) {
        if (found !== undefined || (tried += 1) > 4) break;
        if (DESCRIPTIVE_ING.has(m[1])) continue;
        for (const past of pastForms(m[1] || m[2], Boolean(m[1]))) {
          for (const lead of ['', 'have ', 'has ']) {
            if (found === undefined) found = targets.get(text.slice(0, m.index) + lead + past + text.slice(m.index + m[0].length));
          }
        }
      }
      if (found !== undefined) out.finished.push(`"${s.body}" → "${found}"`);
    }
    return out;
  }

  function claimInvariants(original, rewritten) {
    const before = claimSentences(original);
    const after = claimSentences(rewritten);
    const postings = new Map();
    const verbatim = new Map();
    // Rewritten sentences a verbatim source sentence already claimed; they
    // can't also stand in for a reworded copy.
    const used = new Set();
    for (const s of after) {
      const key = s.body.toLowerCase();
      if (!verbatim.has(key)) verbatim.set(key, { ids: [], next: 0 });
      verbatim.get(key).ids.push(s.index);
      for (const st of s.stems) {
        const list = postings.get(st);
        if (!list) postings.set(st, [s.index]);
        else if (list.length <= POSTING_CAP) list.push(s.index);
      }
    }
    // A sentence that survived word for word kept its claim, wherever it
    // moved. Each rewritten copy vouches for one source copy, claimed before
    // any alignment so a reworded copy can't borrow it.
    const kept = new Set();
    for (const sentence of before) {
      // A cursor, not shift(): thousands of identical copies stay linear.
      const copies = verbatim.get(sentence.body.toLowerCase());
      if (copies && copies.next < copies.ids.length) {
        used.add(copies.ids[copies.next]);
        copies.next += 1;
        kept.add(sentence.index);
      }
    }
    const out = { ...claimChanges(before, after, kept, used), added: addedClaims(before, after, kept, used),
      force: changedForce(before, after, kept, used), flipped: [], dropped: [], hedges: [], approximations: [] };
    for (const sentence of before) {
      if (sentence.stems.size === 0 || kept.has(sentence.index)) continue;
      const negations = claimNegations(sentence);
      const { hedges, figures } = claimHedges(sentence);
      if (negations.length === 0 && hedges.length === 0 && figures.length === 0) continue;
      const match = alignedSentences(sentence, before.length, after, postings, used);
      if (!match) continue;
      const has = (st) => match.aligned.some((s) => s.stems.has(st));
      const quote = sentence.body.length > 90 ? `${sentence.body.slice(0, 87)}...` : sentence.body;
      const own = claimProfile(sentence);
      const profiles = match.aligned.map(claimProfile);

      // A negation survived when half its scope is in the matched text; one
      // whose scope is gone was dropped with that claim (the dismissed half of
      // a contrast frame). It kept its polarity when a matched clause holding
      // a negation, or a negative equivalent the original sentence didn't
      // already have, also holds half its scope.
      // In a contrast frame ("It isn't X. It's Y." or "isn't X, it's Y") the
      // rewrite keeps Y, which often repeats a word of X, so the dismissed
      // claim must keep more than half its scope to count as surviving.
      const next = before[sentence.index + 1];
      const framed = (n) => FRAME_OPENER.test(next && sentence.clauseEnd[n.index] === sentence.words.length ? next.body : '')
        || FRAME_OPENER.test(sentence.words.slice(sentence.clauseEnd[n.index], sentence.clauseEnd[n.index] + 3).join(' '));
      const flips = negations.filter((n) => {
        const { scope } = n;
        const kept = scope.filter(has).length * 2;
        if (framed(n) ? kept <= scope.length : kept < scope.length) return false;
        if (n.bound && match.close.some((s) => (claimProfile(s).bounds.get(n.bound) || [])
          .some((clause) => n.boundScope.some((st) => clause.has(st))))) return false;
        // profiles[0] is the best match; a neighbour's equivalent must cover
        // more than half the scope ("Staff can remove records" is not "does
        // not retain records").
        return !profiles.some((p, k) => coversHalf(p.negations, scope)
          || (p.equivalentCount > own.equivalentCount && coversHalf(p.equivalents, scope, k > 0))
          || p.affixes.some((a) => sentence.stems.has(a.stem) && halfOf(scope, a.clause)));
      });
      if (flips.length) {
        const same = match.best.stems.size === sentence.stems.size
          && [...sentence.stems].every((s) => match.best.stems.has(s));
        (same ? out.flipped : out.dropped).push(quote);
      }

      // A hedge trigger in the best match, or in a neighbour that carries half
      // the claim (a split), keeps it; "Staff can reset it" next door does
      // not. Another equivalent keeps it only when that sentence has more of
      // them than the original did, so "may fail if X" → "fails if X" fires.
      if (hedges.length && !match.close.map(claimProfile).some((p) => p.hedge || p.hedgeLike > own.hedgeLike)) out.hedges.push(quote);

      // Each approximated figure must stay qualified. A figure that changed is
      // number-missing's to report, not this check's.
      const exact = figures.filter((f) => (has(stem(f)) || has(f)) && !profiles.some((p) => p.qualified.has(f)));
      if (exact.length) out.approximations.push(quote);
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
    const lostInline = missingFrom(inlineCodeTexts(original), inlineCodeTexts(rewritten));
    if (lostInline.length) {
      err('inline-code-missing', `Inline code removed: ${sample(lostInline)}`);
    }

    // ── URLs, compared with AI tracking parameters stripped from both sides. ──
    const origUrls = [
      ...extractAll(URL, origProse),
      ...markdownTargets(origProse).map(([start, end]) => origProse.slice(start, end)),
    ].map(normalizeUrl);
    const newUrls = [
      ...extractAll(URL, newProse),
      ...markdownTargets(newProse).map(([start, end]) => newProse.slice(start, end)),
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
    if (claims.reversed.length) {
      warn('roles-reversed', `Possible subject and object reversal. Check who did what in the source: ${quoteSample(claims.reversed)}.`);
    }
    if (claims.swapped.length) {
      warn('figures-swapped', `Two figures appear to have traded places. Check the source: ${quoteSample(claims.swapped)}.`);
    }
    if (claims.droppedConditions.length) {
      warn('condition-dropped', `A result now appears without its original condition. Check the source: ${quoteSample(claims.droppedConditions)}.`);
    }
    if (claims.reversedConditions.length) {
      warn('condition-reversed', `Check whether the condition now has the opposite meaning: ${sample(claims.reversedConditions, 3)}.`);
    }
    if (claims.endorsements.length) {
      warn('endorsement-added', `The rewrite adds a possible endorsement. Check for supporting evidence: ${quoteSample(claims.endorsements)}.`);
    }
    if (claims.added.commitments.length) {
      warn('commitment-added', `The rewrite may add a promise the source doesn't make: ${quoteSample(claims.added.commitments)}. Check that the writer agreed to it.`);
    }
    if (claims.added.history.length) {
      warn('history-added', `The rewrite may add first-person history the source doesn't give: ${quoteSample(claims.added.history)}. Check that it happened.`);
    }
    if (claims.force.modals.length) {
      warn('modal-changed', `"can" became "will", which turns an option or ability into a certainty: ${sample(claims.force.modals, 3)}.`);
    }
    if (claims.force.finished.length) {
      warn('progress-changed', `Planned or ongoing work now reads as finished: ${sample(claims.force.finished, 3)}.`);
    }
    if (claims.speakers.length) {
      warn('attribution-changed', `Check who made the claim: ${sample(claims.speakers, 3)}.`);
    }
    if (claims.units.length) {
      warn('unit-changed', `A figure kept its digits but changed units or scale: ${sample(claims.units, 3)}.`);
    }
    if (claims.limits.length) {
      warn('limit-changed', `Check the changed numeric bound: ${sample(claims.limits, 3)}.`);
    }
    if (claims.flipped.length) {
      warn('negation-flipped', `Possible reversed claim: the matching rewritten sentence uses the same content words with no negation over them: ${quoteSample(claims.flipped)}. Verify against the source; a bound such as "at most" or an antonym can be correct.`);
    }
    if (claims.dropped.length) {
      warn('negation-dropped', `Possible reversed claim: no negation or negative equivalent covers the negated words in the matching rewritten text: ${quoteSample(claims.dropped)}. Verify against the source; an antonym such as "remember" for "don't forget" is correct.`);
    }
    if (claims.hedges.length) {
      warn('hedge-dropped', `Possible certainty change: no hedge is left in the matching rewritten text: ${quoteSample(claims.hedges)}. Verify against the source; cutting a stacked hedge or a permission "may" is fine.`);
    }
    if (claims.approximations.length) {
      warn('approximation-dropped', `Possible precision change: an approximate figure has no qualifier in the matching rewritten text: ${quoteSample(claims.approximations)}. Verify against the source.`);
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

  // CommonMark HTML blocks that end at a marker line rather than a blank line.
  // These are CommonMark's end conditions, not an HTML tokenizer: a comment
  // block (type 2) ends only at a line containing `-->`. A browser also closes
  // a comment at `--!>`, but a CommonMark renderer keeps the block open past
  // it, so this list does too.
  const HTML_MARK_ENDS = [
    [/^ {0,3}<(?:script|pre|style|textarea)(?:[\s>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
    [/^ {0,3}<!--/, /-->/],
    [/^ {0,3}<\?/, /\?>/],
    [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
    [/^ {0,3}<![A-Za-z]/, />/],
  ];
  // CommonMark's seventh type: a complete tag alone on its line. A tag that is
  // not complete on its own line stays inline prose, which keeps an autolink
  // such as `<https://example.com>` from swallowing the paragraph under it.
  const HTML_TAG_ALONE = /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)[ \t]*$/;

  // CommonMark's sixth type: block-level tag names. A line that is one of these,
  // alone, opens a block even inside a paragraph; every other tag alone on its
  // line is type 7, which cannot interrupt one.
  const TYPE6_TAGS = new Set(['address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body',
    'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt',
    'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4',
    'h5', 'h6', 'head', 'header', 'hr', 'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu',
    'menuitem', 'nav', 'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'search', 'section', 'source',
    'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul']);

  /** Whether a line opens an HTML block that can cut a paragraph short (types 1 to 6). */
  const interruptsParagraph = (line) => {
    const match = line.match(/^\s*<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>|$)/);
    return Boolean(match && TYPE6_TAGS.has(match[1].toLowerCase()))
      || HTML_MARK_ENDS.some(([open]) => open.test(line));
  };

  /** Lowercased name of the first tag on a line, or '' when the line has none. */
  const tagName = (line) => {
    const match = line.match(/^ {0,3}<\/?([A-Za-z][A-Za-z0-9-]*)/);
    return match ? match[1].toLowerCase() : '';
  };

  // A line that ends its block: an ATX heading, a setext underline, a thematic
  // break, or a table row. A list item does not end one — its paragraph can
  // continue on the next line.
  const ENDS_BLOCK = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|(?:=+|-+)[ \t]*$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$|\|)/;

  /**
   * HTML blocks as [start, end] ranges, so a re-indent inside one is protected
   * the way a re-indent inside a fence already is. Fenced and indented code win
   * over a block: a `<` line inside them is code, not HTML.
   *
   * A type-7 block (a complete tag alone on its line) cannot interrupt a
   * paragraph in CommonMark: `<br>` on its own line inside a paragraph is
   * inline HTML, and reading it as a block start would protect the rest of the
   * paragraph. Types 1-6 still interrupt: the marker types, and the block-level
   * tag names of type 6 (`<div>`, `<table>` and the rest).
   */
  function htmlBlocks(text, fences, blocks) {
    const lines = text.split('\n');
    const starts = [];
    let at = 0;
    for (const line of lines) { starts.push(at); at += line.length + 1; }
    const out = [];
    // Fences and indented blocks arrive sorted, and lines are visited in order,
    // so one cursor per list keeps this linear on documents full of both.
    let fi = 0;
    let bi = 0;
    // Whether an unfinished paragraph precedes the current line.
    let paragraphOpen = false;
    for (let i = 0; i < lines.length; i += 1) {
      const start = starts[i];
      while (fi < fences.length && fences[fi][1] <= start) fi += 1;
      while (bi < blocks.length && blocks[bi].end <= start) bi += 1;
      const inFence = fi < fences.length && fences[fi][0] <= start;
      const inCode = bi < blocks.length && blocks[bi].start <= start;
      if (inFence || inCode) { paragraphOpen = false; continue; }
      const line = lines[i];
      if (line.trim() === '') { paragraphOpen = false; continue; }
      const mark = HTML_MARK_ENDS.find(([open]) => open.test(line));
      const alone = HTML_TAG_ALONE.test(line);
      // `<div>`, `<table>` and the rest of type 6 open a block wherever they
      // stand, paragraph or not; any other tag alone on its line needs a
      // paragraph boundary first (type 7).
      const type6 = alone && TYPE6_TAGS.has(tagName(line));
      if (!mark && !type6 && !(alone && !paragraphOpen)) {
        paragraphOpen = !ENDS_BLOCK.test(line);
        continue;
      }
      // A block opened inside a list item ends with the item: a non-blank line
      // indented less than the opener is outside it, so it is not protected.
      const openIndent = line.length - line.trimStart().length;
      const outdented = (l) => openIndent > 0 && l.trim() !== ''
        && l.length - l.trimStart().length < openIndent;
      let end = lines.length - 1;
      if (mark) {
        let j = i;
        // Outdent is checked before the closer: a closer on a line outside the
        // item belongs to that line, not to this block.
        while (j < lines.length) {
          if (j > i && outdented(lines[j])) { j -= 1; break; }
          if (mark[1].test(lines[j])) break;
          j += 1;
        }
        end = Math.min(j, lines.length - 1);
      } else {
        let j = i + 1;
        while (j < lines.length && lines[j].trim() !== '' && !outdented(lines[j])) j += 1;
        end = j - 1;
      }
      out.push([start, starts[end] + lines[end].length]);
      i = end;
      paragraphOpen = false;
    }
    return out;
  }

  /**
   * Character ranges of the regions a rewrite must leave alone, found with the
   * extractors validate() compares: YAML frontmatter, fenced code, indented
   * code blocks, HTML blocks, inline code, blockquotes, tables, URLs and
   * Markdown link destinations (the targets validate() reports as url-missing).
   * Returns [{ kind, start, end }] sorted by start; `end` is exclusive and
   * ranges may overlap. Offsets index the text as given, so normalize CRLF and
   * a leading BOM first, as validate() does.
   */
  function protectedRegions(text) {
    const regions = [];
    const add = (kind, start, end) => { if (end > start) regions.push({ kind, start, end }); };
    const frontmatter = text.match(YAML_FRONTMATTER);
    if (frontmatter) add('frontmatter', 0, frontmatter[0].length);
    const fences = fenceSpans(text);
    for (const [start, end] of fences) add('fenced-code', start, end);
    const blocks = indentedBlocks(text);
    for (const { start, end } of blocks) add('indented-code', start, end);
    for (const [start, end] of htmlBlocks(text, fences, blocks)) add('html-block', start, end);
    for (const [start, end] of inlineCodeSpans(text, fences)) add('inline-code', start, end);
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
    for (const [start, end] of markdownTargets(prose)) add('link-target', start, end);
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
