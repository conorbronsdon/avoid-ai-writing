#!/usr/bin/env node
'use strict';

/**
 * Word-level diff between a source text and the text a rewrite delivered
 * (#511). The skill writes its Changes list from these hunks, so a reported
 * change is one the delivered text contains. #322 recorded a response that kept
 * "Moreover, the rollout finished Friday." unchanged and still listed
 * `Removed "Moreover, "` under Changes.
 *
 * Protected regions come from detector/validate.js, the same extractors the
 * preservation validator compares, so the two tools agree on what a quote,
 * fence, table or link destination is.
 *
 * Dependency-free. Runs on node >= 18.
 */

const fs = require('node:fs');
const path = require('node:path');
const { protectedRegions } = require('../detector/validate.js');

const USAGE = `Usage: diff-spans.js <source> <final>

Compares two UTF-8 files word by word and prints the hunks as JSON, grouped by
the source sentence each hunk starts in. Read-only: nothing is modified.
Exits 0 after a successful comparison, 3 when the texts differ too much to
diff within the work limit (status "too-large": write Changes model-only),
and 2 on usage or I/O errors.

Output:
  status ("ok" or "too-large"), hunkCount, protectedHunkCount
  sentences[]: { sentence, line, source, final, hunks[] }
    sentence  1-based index of the source sentence
    source    that sentence in the source; final: what the final text has there
    hunks[]:  { before, after, sourceLine, finalLine, whitespace, protected, regions }
              before is "" for an insertion, after is "" for a deletion.
              whitespace is true when only significant whitespace changed.
              protected is true when the hunk touches frontmatter, fenced,
              indented or inline code, a blockquote, a table, a URL or a
              Markdown link destination (listed in regions). A hunk on a
              boundary between two regions lists every region it touches,
              so callers should not assume one region per hunk.

Whitespace is compared exactly, including indentation, blank lines, hard
breaks and frontmatter, except a soft line break inside a prose paragraph,
including the break after a list item's first line, which counts as one
space: a rewrapped paragraph or list item makes no hunk. Whitespace
after the last word, including trailing spaces and blank lines, is ignored.
CRLF and LF compare equal, and a leading BOM is ignored.

Words split at spaces and protected-region edges. Chinese, Japanese, Thai,
Lao, Khmer and Myanmar characters compare one at a time. The last four
keep their combining marks. Sentences end at . ! ? 。！？, the Devanagari । ॥ (also used
for Bengali), Arabic ؟, Urdu ۔, Armenian ։, Ethiopic ። ፧, Khmer ។ ៕ and
Myanmar ။, at a blank line or at a new block. The space that ends a Thai or
Lao sentence is not recognized, and the Tibetan shad is not read as a
boundary. If a long Southeast Asian replacement exceeds the default search
budget, the diff retries once with whole runs and a smaller work limit.

Example:
  node scripts/diff-spans.js original.md final.md
`;

const DEFAULT_MAX_WORK = 50000000;
const TOO_LARGE = 'diff too large; Changes model-only';

class TooLarge extends Error {}

function normalize(text) {
  return text.replace(/\r\n/g, '\n').replace(/^﻿/, '');
}

/** Sorted, possibly overlapping ranges with a running max end, for lookups. */
function indexRegions(regions) {
  const sorted = regions.slice().sort((a, b) => a.start - b.start);
  const maxEnd = [];
  let max = -1;
  for (const r of sorted) {
    max = Math.max(max, r.end);
    maxEnd.push(max);
  }
  return { sorted, maxEnd };
}

/** Kinds of the regions with start < qEnd and end > qStart. */
function regionsTouching(index, qStart, qEnd) {
  const { sorted, maxEnd } = index;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].start < qEnd) lo = mid + 1;
    else hi = mid;
  }
  const kinds = new Set();
  for (let k = lo - 1; k >= 0 && maxEnd[k] > qStart; k -= 1) {
    if (sorted[k].end > qStart) kinds.add(sorted[k].kind);
  }
  return kinds;
}

function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

// Chinese, Japanese, Thai, Lao, Khmer and Myanmar are written without spaces
// between words, so each of their characters is its own token. A CJK token is
// one code point (or CJK punctuation mark). A Thai, Lao, Khmer or Myanmar
// token is a character with its combining vowel and tone marks, the Thai and
// Lao sara am (U+0E33, U+0EB3, letters that follow a consonant like a vowel
// sign), and any consonant stacked under it by a Khmer coeng or Myanmar virama
// (U+17D2, U+1039). A zero-width joiner or non-joiner (U+200D, U+200C) before
// any of these stays in the token too, so a hunk never starts on a bare mark.
const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\u3000-\\u303f\\uff01-\\uff60';
const SOUTHEAST_ASIAN = '\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
// Split these stops even when there is no space before the next word.
// Consume consecutive marks and closing quotes with the sentence they end.
const STOPS = '।॥؟۔։።፧។៕။。！？';
const CLOSERS = '["\\x27”’»›)\\]」』】）]*';
const STOP_RUN = '[' + STOPS + '][.!?' + STOPS + ']*' + CLOSERS;
const MARK = '\\p{M}|[\\u0e33\\u0eb3]';
function cluster(script, stack) {
  const letter = '\\p{Script=' + script + '}';
  const subscript = stack ? stack + '(?=' + letter + ')\\p{L}|' : '';
  return letter + '(?:[\\u200c\\u200d]?(?:' + subscript + MARK + '))*';
}
const CHARACTER = [cluster('Myanmar', '\u1039'), cluster('Khmer', '\u17d2'),
  cluster('Thai'), cluster('Lao')].join('|');
const SPLIT = CJK + SOUTHEAST_ASIAN + STOPS;
const PIECE = new RegExp(STOP_RUN + '|[' + CJK + ']|' + CHARACTER + '|[^' + SPLIT + ']+', 'gu');
const RUN = '(?:(?![' + STOPS + '])[' + SOUTHEAST_ASIAN + '])+';
const COARSE = new RegExp(STOP_RUN + '|[' + CJK + ']|' + RUN + '|[^' + SPLIT + ']+', 'gu');
const SEA_TEXT = new RegExp('[' + SOUTHEAST_ASIAN + ']', 'u');
const HAS_SPLITS = new RegExp('[' + SPLIT + ']', 'u');

// A line that starts a Markdown block: list item, quote, fence, ATX
// heading, HTML, table row, setext underline or thematic break.
const BLOCK_LINE = /^[ \t]*(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|```|~~~|#{1,6}(?:[ \t]|$)|<[A-Za-z!/?]|\||(?:=+|-+)[ \t]*$|([*_-])(?:[ \t]*\1){2,}[ \t]*$)/;
// Regions whose internal line breaks are hard breaks for the text around them.
// `html-block` belongs here: joining two lines inside a block changes what
// renders (`<pre>` most of all), so it must produce a hunk like any other edit.
const BLOCK_REGIONS = new Set(['frontmatter', 'fenced-code', 'blockquote', 'table', 'html-block']);

function indentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

/** Columns taken by `prefix`, with tabs stopping every 4 columns. */
function columnWidth(prefix) {
  let width = 0;
  for (const ch of prefix) width += ch === '\t' ? 4 - (width % 4) : 1;
  return width;
}

// The start of a list item's first line: indentation, marker, then the spaces
// before its text.
const LIST_OPENER = /^([ \t]*(?:[-*+]|\d{1,9}[.)]))([ \t]+)(?=\S)/;

/**
 * For a list item's first line, the column its text starts at, or -1 when
 * that text is not a paragraph: it opens another block (a nested item, a
 * heading, a quote, a fence), or 5 or more columns of space follow the marker,
 * which starts an indented code block inside the item.
 */
function itemContentColumn(line) {
  const m = LIST_OPENER.exec(line);
  if (!m) return -1;
  const markerEnd = columnWidth(m[1]);
  const content = columnWidth(m[0]);
  if (content - markerEnd > 4 || BLOCK_LINE.test(line.slice(m[0].length))) return -1;
  return content;
}

// Reference labels can wrap and can start inside list items. Mark the actual
// definition, leaving any following paragraph free to wrap without a blank.
function markDefinitions(text, blocks) {
  if (!text.includes(']:')) return;
  const label = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?\[(?:\\.|[^\[\]\\]){1,999}\]:[ \t]*/gm;
  function lineEnd(at) {
    const nl = text.indexOf('\n', at);
    return nl < 0 ? text.length : nl;
  }
  for (const m of text.matchAll(label)) {
    if (blocks[m.index] || /\n[ \t]*\n/.test(m[0])) continue;
    let at = m.index + m[0].length;
    if (text[at] === '\n') at++;
    let end = lineEnd(at);
    const dest = text.slice(at, end).trim();
    const title = /^(?:<[^>]*>|\S+)[ \t]+(["'(].*)$/.exec(dest);
    let rest = title ? title[1] : '';
    if (!rest && dest && end < text.length) {
      const next = lineEnd(end + 1);
      const line = text.slice(end + 1, next).trim();
      if (/^["'(]/.test(line)) {
        rest = line;
        end = next;
      }
    }
    if (rest) {
      const closer = rest[0] === '(' ? ')' : rest[0];
      while (end < text.length && !(rest.length > 1 && rest.endsWith(closer))) {
        const next = lineEnd(end + 1);
        const line = text.slice(end + 1, next).trim();
        if (!line) break;
        rest = ' ' + line;
        end = next;
      }
    }
    blocks.fill(1, m.index, end + 1);
  }
}

// Preserve literal spacing across newlines inside equal-width backtick runs.
// Index the next matching delimiter so unmatched openers never rescan a file.
function markCodeBreaks(text, blocks) {
  if (!text.includes('`')) return;
  const runs = [...text.matchAll(/`+|\n[ \t]*\n/g)];
  const next = new Map();
  const pairs = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const { index, 0: run } = runs[i];
    if (blocks[index] || run[0] === '\n') {
      next.clear();
      continue;
    }
    if (next.has(run.length)) pairs.set(i, next.get(run.length));
    next.set(run.length, i);
  }
  for (let i = 0; i < runs.length; i++) {
    if (!pairs.has(i)) continue;
    let slashes = 0;
    for (let j = runs[i].index - 1; j >= 0 && text[j] === '\\'; j--) slashes++;
    if (slashes % 2) continue;
    const end = pairs.get(i);
    for (let j = runs[i].index; j < runs[end].index; j++) {
      if (text[j] === '\n') blocks[j] = 1;
    }
    i = end;
  }
}

/**
 * True when the line at `lineStart` is paragraph text: not blank, not the
 * start of a block, and outside frontmatter, fences, quotes, tables and HTML
 * blocks. A link reference definition is not paragraph text either, nor any
 * line of its title or destination (see markDefinitions), since joining the
 * next line onto it can break the definition. A line indented 4 or
 * more columns is paragraph text only when it continues one, since indented
 * code cannot interrupt a paragraph: the line above must be paragraph text, or
 * a list item's first line, indented less than 4 columns, whose text starts
 * less than 4 columns to its left. A line of an indented code block never
 * qualifies, because a blank line or another block comes before the block.
 * `memo` caches answers by line start.
 */
function isParagraphLine(text, lineStart, blocks, memo) {
  // Lines indented 4 or more columns whose answer is the one for the line above.
  const pending = [];
  let at = lineStart;
  let prose;
  for (;;) {
    if (memo.has(at)) {
      prose = memo.get(at);
      break;
    }
    const end = text.indexOf('\n', at);
    const line = text.slice(at, end === -1 ? text.length : end);
    if (line.trim() === '' || blocks[at] || BLOCK_LINE.test(line)) prose = false;
    else if (indentWidth(line) < 4) prose = true;
    else if (at === 0) prose = false;
    else {
      const prevStart = at === 1 ? 0 : text.lastIndexOf('\n', at - 2) + 1;
      const prevLine = text.slice(prevStart, at - 1);
      const itemColumn = !blocks[prevStart] && indentWidth(prevLine) < 4 ? itemContentColumn(prevLine) : -1;
      if (itemColumn !== -1) prose = indentWidth(line) < itemColumn + 4;
      else {
        pending.push(at);
        at = prevStart;
        continue;
      }
    }
    memo.set(at, prose);
    break;
  }
  for (const line of pending) memo.set(line, prose);
  return prose;
}

/**
 * True for the one kind of whitespace that does not matter: a soft line
 * break after a line of paragraph text (see isParagraphLine), with at most one
 * trailing space, where the next line does not start a block and the break is
 * outside frontmatter, fences, quotes and tables. Markdown renders it as a
 * space, so a rewrap compares equal. The next line may be indented any amount,
 * because indented code cannot interrupt a paragraph. The break after a list
 * item's first line counts too, when the item's text is a paragraph and the
 * next line is indented less than 4 columns past where that text starts.
 */
function isSoftBreak(text, start, gap, blocks, memo) {
  const nl = gap.indexOf('\n');
  if (nl === -1 || gap.indexOf('\n', nl + 1) !== -1) return false;
  if (!/^ ?$/.test(gap.slice(0, nl))) return false;
  const at = start + nl;
  // A break that ends just before a block (a table header row, say) is part of it.
  if (blocks[at] || blocks[at + 1]) return false;
  const prevLine = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  // A backslash before the newline is a hard break, which renders.
  if (endsWithHardBreak(prevLine)) return false;
  const nextEnd = text.indexOf('\n', at + 1);
  const nextLine = text.slice(at + 1, nextEnd === -1 ? text.length : nextEnd);
  if (BLOCK_LINE.test(nextLine)) return false;
  const itemColumn = indentWidth(prevLine) < 4 ? itemContentColumn(prevLine) : -1;
  if (itemColumn !== -1) return indentWidth(nextLine) < itemColumn + 4;
  if (indentWidth(prevLine) < 4 && indentWidth(nextLine) < 4) return !BLOCK_LINE.test(prevLine);
  // A line indented 4 or more columns: the break is soft only after paragraph text.
  return isParagraphLine(text, at - prevLine.length, blocks, memo);
}

const QUOTE_PREFIX = /^[ \t]*(?:>[ \t]?)+/;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
// HTML and table blocks run until a blank line.
const RAW_OPEN = /^ {0,3}(?:<[A-Za-z!/?]|\|)/;

// A GFM table delimiter row, such as `--- | :---:`; a row without a pipe is a setext underline.
function isDelimiterRow(content) {
  const row = content.trim();
  return row.includes('|') && /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/.test(row);
}

// Regions whose `>` characters are code or data, never quote markers.
const NOT_QUOTE_REGIONS = new Set(['frontmatter', 'fenced-code', 'indented-code', 'table']);

/** True when a line ends in a hard break: an odd run of backslashes, or two or more spaces. */
function endsWithHardBreak(line) {
  return /(?:^|[^\\])(?:\\\\)*\\$| {2,}$/.test(line);
}

// CommonMark HTML blocks that end at a marker rather than a blank line.
const HTML_ENDS = [
  [/^ {0,3}<(?:script|pre|style|textarea)(?:[\s>]|$)/i, (t) => /<\/(?:script|pre|style|textarea)>/i.test(t)],
  [/^ {0,3}<!--/, (t) => t.includes('-->')],
  [/^ {0,3}<\?/, (t) => t.includes('?>')],
  [/^ {0,3}<!\[CDATA\[/, (t) => t.includes(']]>')],
  [/^ {0,3}<![A-Za-z]/, (t) => t.includes('>')],
];

/**
 * The fence, HTML block or table that a quoted line opens, looking past a
 * list marker, or null. An HTML block that ends at a marker (a comment,
 * `<script>` and the like) and closes on its opening line opens nothing.
 */
function rawBlockOpened(content, depth) {
  const opener = LIST_OPENER.exec(content);
  const text = opener ? content.slice(opener[0].length) : content;
  const fence = FENCE_OPEN.exec(text);
  if (fence) return { depth, fence: fence[1] };
  const html = HTML_ENDS.find(([start]) => start.test(text));
  if (html) {
    const rest = text.slice(text.indexOf('<') + 1);
    return html[1](rest) ? null : { depth, ends: html[1] };
  }
  return RAW_OPEN.test(text) ? { depth } : null;
}

/**
 * Text that continues a paragraph: not blank, not the start of a block, and
 * indented less than `limit` columns (4 for a plain paragraph; for a list
 * item, 4 past where the item's text starts).
 */
function isContinuationText(content, limit) {
  return content.trim() !== '' && indentWidth(content) < limit && !BLOCK_LINE.test(content);
}

/**
 * Blockquote structure, line by line. A quoted line that continues the
 * paragraph above (plain or in a list item, after a soft break) renders its
 * `>` markers as nothing, so they are dropped and the break before it
 * compares as a space. So is a lazy continuation: a line that CommonMark
 * folds into the quoted paragraph above with fewer markers or none. Every
 * other quoted line keeps its markers as tokens, so adding or removing a
 * quote, changing its depth, or starting a list, heading, code block or new
 * paragraph inside one is a content change. Lines inside a quoted fence, HTML
 * block or table never continue anything. Returns the marker offsets (`kept`
 * and `dropped`), the newline offsets of the soft breaks, and each line's
 * quote depth for its words (`depthAt`).
 */
function quoteStructure(text, regions) {
  const byStart = (a, b) => a.start - b.start;
  const quotes = regions.filter((r) => r.kind === 'blockquote').sort(byStart);
  const others = regions.filter((r) => NOT_QUOTE_REGIONS.has(r.kind)).sort(byStart);
  const kept = new Set();
  const dropped = new Set();
  const softBreaks = new Set();
  const lineDepths = [];
  const lineStarts = [];
  const closed = { depth: 0, para: false, itemCol: -1, hard: false, raw: null };
  let prev = closed;
  let q = 0;
  let o = 0;
  for (let lineStart = 0; lineStart <= text.length;) {
    const nl = text.indexOf('\n', lineStart);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(lineStart, lineEnd);
    while (q < quotes.length && quotes[q].end <= lineStart) q += 1;
    while (o < others.length && others[o].end <= lineStart) o += 1;
    // Inside frontmatter, code or a table, a `>` is content, as on main.
    const excluded = o < others.length && others[o].start <= lineStart;
    // Inside an HTML block outside any quote, a `>` is HTML content, as on main.
    const inTopRaw = Boolean(prev.raw) && prev.raw.depth === 0;
    const prefix = !excluded && !inTopRaw && q < quotes.length && quotes[q].start <= lineStart ? QUOTE_PREFIX.exec(line) : null;
    const content = prefix ? line.slice(prefix[0].length) : line;
    const depth = prefix ? (prefix[0].match(/>/g) || []).length : 0;
    // A quoted line with a pipe, followed by a delimiter row at the same depth, heads a table.
    let tableHeader = false;
    if (prefix && nl !== -1 && content.includes('|')) {
      const nextEnd = text.indexOf('\n', nl + 1);
      const next = text.slice(nl + 1, nextEnd === -1 ? text.length : nextEnd);
      const nextPrefix = QUOTE_PREFIX.exec(next);
      tableHeader = Boolean(nextPrefix) && (nextPrefix[0].match(/>/g) || []).length === depth &&
        isDelimiterRow(next.slice(nextPrefix[0].length));
    }
    // Where a paragraph above could continue onto this line.
    const limit = prev.itemCol !== -1 ? prev.itemCol + 4 : 4;
    const canContinue = prev.para && !prev.hard && prev.depth > 0 && isContinuationText(content, limit);
    let cur;
    let continues = false;
    if (excluded && !prev.raw) {
      cur = closed;
    } else if (excluded || inTopRaw) {
      // A fence or table the validator finds inside an HTML block is HTML
      // content, so the block stays open until its own end condition.
      const ends = prev.raw.ends ? prev.raw.ends(line) : line.trim() === '';
      cur = { ...closed, raw: ends ? null : prev.raw };
    } else if (prefix && prev.raw && depth >= prev.raw.depth) {
      // Inside a quoted fence, HTML block or table: nothing here is prose,
      // and a `>` past the block's own markers is its content.
      const raw = prev.raw;
      const fence = depth === raw.depth && FENCE_OPEN.exec(content);
      const ends = raw.fence
        ? Boolean(fence) && fence[1][0] === raw.fence[0] && fence[1].length >= raw.fence.length && content.slice(fence[0].length).trim() === ''
        // A deeper `>` is content, so that line is never blank.
        : raw.ends ? raw.ends(content) : depth === raw.depth && content.trim() === '';
      cur = { ...closed, depth: raw.depth, raw: ends ? null : raw };
    } else if (tableHeader) {
      cur = { ...closed, depth, raw: { depth } };
    } else if (prefix && canContinue && depth <= prev.depth) {
      // Same depth, or a lazy line that drops some inner markers.
      cur = { ...prev, hard: endsWithHardBreak(content) };
      continues = true;
    } else if (prefix) {
      const itemCol = itemContentColumn(content);
      cur = {
        depth,
        para: itemCol !== -1 || isContinuationText(content, 4),
        itemCol,
        hard: endsWithHardBreak(content),
        raw: rawBlockOpened(content, depth),
      };
    } else if (canContinue) {
      // A lazy continuation line with no markers at all.
      cur = { ...prev, hard: endsWithHardBreak(content) };
      continues = true;
    } else {
      // An HTML block outside a quote runs to its end marker or a blank line.
      cur = /^ {0,3}</.test(line) ? { ...closed, raw: rawBlockOpened(line, 0) } : closed;
    }
    if (prefix) {
      const markers = continues ? dropped : kept;
      for (let i = 0; i < prefix[0].length; i += 1) if (line[i] === '>') markers.add(lineStart + i);
    }
    if (continues) softBreaks.add(lineStart - 1);
    lineStarts.push(lineStart);
    lineDepths.push(cur.depth);
    prev = cur;
    if (nl === -1) break;
    lineStart = nl + 1;
  }
  const depthAt = (offset) => {
    let lo = 0;
    let hi = lineStarts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid + 1;
      else hi = mid;
    }
    return lineDepths[lo - 1];
  };
  return { kept, dropped, softBreaks, depthAt };
}

/** A single line break, after at most one trailing space, that quoteStructure marked soft. */
function isQuoteSoftBreak(start, gap, softBreaks) {
  const nl = gap.indexOf('\n');
  if (nl === -1 || gap.indexOf('\n', nl + 1) !== -1) return false;
  return /^ ?$/.test(gap.slice(0, nl)) && softBreaks.has(start + nl);
}

/**
 * Split runs of non-space text at character and protected-region edges,
 * so `docs](target)` compares the link text
 * and its destination separately. Whitespace is compared exactly: every gap
 * other than one space becomes a token, including indentation and blank
 * lines. Character-level diffs also tokenize single spaces on both sides.
 * Soft line breaks inside prose count as one space (see isSoftBreak).
 * Whitespace after the last word, including trailing spaces and blank lines,
 * is ignored.
 */
function tokenize(text, regions, pieces, keepSpaces) {
  const edges = [...new Set(regions.flatMap((r) => [r.start, r.end]))].sort((x, y) => x - y);
  let e = 0;
  const words = [];
  const quote = quoteStructure(text, regions);
  // A quote marker is its own token, or nothing when it only continues a
  // quoted paragraph; CommonMark allows `>word`, so split it off the word.
  // Words carry their quote depth, so text moving into or out of a quote
  // changes even when no marker token does.
  const pushWord = (start, end) => {
    const depth = quote.depthAt(start);
    const body = text.slice(start, end);
    words.push({ key: depth ? `q${depth}:${body}` : `w${body}`, text: body, start, end, word: true });
  };
  const push = (start, end) => {
    let from = start;
    for (let i = start; i < end; i += 1) {
      if (!quote.kept.has(i) && !quote.dropped.has(i)) continue;
      if (i > from) pushWord(from, i);
      if (quote.kept.has(i)) words.push({ key: 'm>', text: '>', start: i, end: i + 1, word: true });
      from = i + 1;
    }
    if (end > from) pushWord(from, end);
  };
  for (const m of text.matchAll(/\S+/g)) {
    for (const piece of m[0].matchAll(pieces)) {
      let start = m.index + piece.index;
      const end = start + piece[0].length;
      while (e < edges.length && edges[e] <= start) e += 1;
      for (let k = e; k < edges.length && edges[k] < end; k += 1) {
        push(start, edges[k]);
        start = edges[k];
      }
      push(start, end);
    }
  }
  // blocks[i] is 1 when offset i is inside frontmatter, a fence, a quote or a table.
  const blocks = new Uint8Array(text.length);
  for (const r of regions) if (BLOCK_REGIONS.has(r.kind)) blocks.fill(1, r.start, r.end);
  markDefinitions(text, blocks);
  markCodeBreaks(text, blocks);
  const paragraphLines = new Map();
  const tokens = [];
  for (let w = 0; w < words.length; w += 1) {
    const start = w > 0 ? words[w - 1].end : 0;
    const end = words[w].start;
    const gap = text.slice(start, end);
    const soft = w > 0 &&
      (isQuoteSoftBreak(start, gap, quote.softBreaks) || isSoftBreak(text, start, gap, blocks, paragraphLines));
    // At a character boundary, adjacency and a single space would
    // otherwise have identical tokens. Keep a prose wrap equal to a space.
    if (keepSpaces && (gap === ' ' || soft)) {
      tokens.push({ key: 's ', text: gap, start, end, word: false });
    } else if (gap && (w === 0 || gap !== ' ') && !soft) {
      tokens.push({ key: `s${gap}`, text: gap, start, end, word: false });
    }
    tokens.push(words[w]);
  }
  return tokens;
}

/**
 * Myers' O(ND) diff with a linear-space middle snake, over arrays of token
 * ids. Appends [op, aIndex, bIndex] triples to `ops` in document order, where
 * op is '=' (kept), '-' (deleted from a) or '+' (inserted from b). Throws
 * TooLarge when the search exceeds budget.max steps.
 */
function diffRange(a, aLo, aHi, b, bLo, bHi, ops, budget) {
  while (aLo < aHi && bLo < bHi && a[aLo] === b[bLo]) {
    ops.push(['=', aLo, bLo]);
    aLo += 1;
    bLo += 1;
  }
  const tail = [];
  while (aLo < aHi && bLo < bHi && a[aHi - 1] === b[bHi - 1]) {
    aHi -= 1;
    bHi -= 1;
    tail.push(['=', aHi, bHi]);
  }
  const replaceAll = () => {
    for (let i = aLo; i < aHi; i += 1) ops.push(['-', i, bLo]);
    for (let j = bLo; j < bHi; j += 1) ops.push(['+', aHi, j]);
  };
  const shared = () => {
    const seen = new Set();
    for (let i = aLo; i < aHi; i += 1) seen.add(a[i]);
    for (let j = bLo; j < bHi; j += 1) if (seen.has(b[j])) return true;
    return false;
  };
  if (aLo === aHi || bLo === bHi || !shared()) {
    replaceAll();
  } else {
    const split = middleSnake(a, aLo, aHi, b, bLo, bHi, budget);
    const degenerate = split === null
      || (split[0] === aLo && split[1] === bLo)
      || (split[0] === aHi && split[1] === bHi);
    if (degenerate) {
      replaceAll();
    } else {
      diffRange(a, aLo, split[0], b, bLo, split[1], ops, budget);
      diffRange(a, split[0], aHi, b, split[1], bHi, ops, budget);
    }
  }
  for (let k = tail.length - 1; k >= 0; k -= 1) ops.push(tail[k]);
}

/** Returns the [x, y] where the forward and reverse paths meet, or null. */
function middleSnake(a, aLo, aHi, b, bLo, bHi, budget) {
  const n = aHi - aLo;
  const m = bHi - bLo;
  const maxD = Math.ceil((n + m) / 2);
  const offset = maxD;
  const size = 2 * maxD + 2;
  const forward = new Int32Array(size).fill(-1);
  const reverse = new Int32Array(size).fill(-1);
  forward[offset + 1] = 0;
  reverse[offset + 1] = 0;
  const delta = n - m;
  const odd = delta % 2 !== 0;
  let fStart = 0;
  let fEnd = 0;
  let rStart = 0;
  let rEnd = 0;
  for (let d = 0; d < maxD; d += 1) {
    budget.used += 2 * d + 2;
    if (budget.used > budget.max) throw new TooLarge(TOO_LARGE);
    for (let k = -d + fStart; k <= d - fEnd; k += 2) {
      const ki = offset + k;
      let x = k === -d || (k !== d && forward[ki - 1] < forward[ki + 1]) ? forward[ki + 1] : forward[ki - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[aLo + x] === b[bLo + y]) {
        x += 1;
        y += 1;
      }
      forward[ki] = x;
      if (x > n) fEnd += 2;
      else if (y > m) fStart += 2;
      else if (odd) {
        const ri = offset + delta - k;
        if (ri >= 0 && ri < size && reverse[ri] !== -1 && x >= n - reverse[ri]) return [aLo + x, bLo + y];
      }
    }
    for (let k = -d + rStart; k <= d - rEnd; k += 2) {
      const ki = offset + k;
      let x = k === -d || (k !== d && reverse[ki - 1] < reverse[ki + 1]) ? reverse[ki + 1] : reverse[ki - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[aHi - 1 - x] === b[bHi - 1 - y]) {
        x += 1;
        y += 1;
      }
      reverse[ki] = x;
      if (x > n) rEnd += 2;
      else if (y > m) rStart += 2;
      else if (!odd) {
        const fi = offset + delta - k;
        if (fi >= 0 && fi < size && forward[fi] !== -1) {
          const fx = forward[fi];
          const fy = offset + fx - fi;
          if (fx >= n - x) return [aLo + fx, bLo + fy];
        }
      }
    }
  }
  return null;
}

// Sentence-final marks beyond . ! ? and the CJK ones: the Devanagari danda
// and double danda (also used for Bengali and other Indic scripts), the Arabic
// question mark, the Urdu full stop, the Armenian full stop, the Ethiopic full
// stop and question mark, the Khmer ។ and ៕ and the Myanmar ။. Thai and Lao
// mark sentences with a space, which is not read as a boundary. The Tibetan
// shad ། and double shad ༎ mark clauses as well as sentences, so they are not
// read as a boundary either.
const TERMINAL = new RegExp('[.!?' + STOPS + ']' + CLOSERS + '$', 'u');
const MORE_STOPS = new RegExp('^[.!?' + STOPS + ']', 'u');
const ABBREVIATION = /^(?:e\.g|i\.e|etc|vs|cf|Mr|Mrs|Ms|Dr|St|No)\.$/i;
const BLOCK_START = /^(?:#{1,6}|>|[-*+]|\d+[.)]|\||```|~~~)/;

/**
 * Sentence number (0-based) for each token. A whitespace token belongs to
 * the sentence before it.
 */
function sentenceIndexes(text, tokens) {
  const out = [];
  let sentence = 0;
  let prev = null;
  for (const token of tokens) {
    if (token.word) {
      if (prev) {
        const gap = text.slice(prev.end, token.start);
        const ends = TERMINAL.test(prev.text) && !ABBREVIATION.test(prev.text)
          && (gap.length > 0 || !MORE_STOPS.test(token.text));
        const paragraph = /\n[ \t]*\n/.test(gap);
        const block = gap.includes('\n') && BLOCK_START.test(token.text);
        if (ends || paragraph || block) sentence += 1;
      }
      prev = token;
    }
    out.push(sentence);
  }
  return out;
}

/**
 * The span a hunk covers for region lookups. A hunk that starts or ends with
 * whitespace also touches the character beside it, so a line break removed
 * just before a quote, or the indentation in front of a fence, counts as an
 * edit to that block.
 */
function edgeSpan(tokens, from, to) {
  const start = tokens[from].start - (tokens[from].word ? 0 : 1);
  const end = tokens[to - 1].end + (tokens[to - 1].word ? 0 : 1);
  return [start, end];
}

function spanText(text, tokens, from, to) {
  return to > from ? text.slice(tokens[from].start, tokens[to - 1].end) : '';
}

/**
 * @param {string} source  text as the writer supplied it
 * @param {string} final   text the skill delivered
 * @param {{maxWork?: number}} [options]  diff search budget, in steps
 * @returns {{status: string, hunkCount: number|null, protectedHunkCount: number|null, sentences: Array}}
 */
function diffSpans(source, final, options = {}) {
  if (typeof source !== 'string' || typeof final !== 'string') {
    throw new TypeError('diffSpans(source, final): both arguments must be strings');
  }
  const src = normalize(source);
  const dst = normalize(final);
  const srcRegions = protectedRegions(src);
  const dstRegions = protectedRegions(dst);
  return compareTokens(src, dst, srcRegions, dstRegions, options, PIECE);
}

function compareTokens(src, dst, srcRegions, dstRegions, options, pieces) {
  // Use one whitespace policy on both sides. A language change must not
  // turn an unchanged space beside a protected span into a protected edit.
  const keepSpaces = HAS_SPLITS.test(src) || HAS_SPLITS.test(dst);
  const sa = tokenize(src, srcRegions, pieces, keepSpaces);
  const fb = tokenize(dst, dstRegions, pieces, keepSpaces);
  const ids = new Map();
  const id = (token) => {
    if (!ids.has(token.key)) ids.set(token.key, ids.size);
    return ids.get(token.key);
  };
  const a = sa.map(id);
  const b = fb.map(id);
  const ops = [];
  const budget = { used: 0, max: options.maxWork === undefined ? DEFAULT_MAX_WORK : options.maxWork };
  try {
    diffRange(a, 0, a.length, b, 0, b.length, ops, budget);
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error;
    // One bounded retry at run granularity retains protected-region edges
    // for long replacements. Honor explicit caller budgets without retry.
    if (pieces === PIECE && options.maxWork === undefined && (SEA_TEXT.test(src) || SEA_TEXT.test(dst))) {
      return compareTokens(src, dst, srcRegions, dstRegions, { maxWork: 1000000 }, COARSE);
    }
    return { status: 'too-large', message: TOO_LARGE, hunkCount: null, protectedHunkCount: null, sentences: [] };
  }

  // Collect hunks: maximal runs of '-' and '+' between kept tokens.
  // finalAt[i] is the final-token position where source token i's material
  // begins, so each source sentence maps to the final text that replaced it.
  const hunks = [];
  const finalAt = new Array(sa.length + 1).fill(-1);
  let open = null;
  let i = 0;
  let j = 0;
  const close = () => {
    if (!open) return;
    open.i1 = i;
    open.j1 = j;
    for (let k = open.i0 + 1; k < open.i1; k += 1) finalAt[k] = open.j1;
    hunks.push(open);
    open = null;
  };
  for (const [op] of ops) {
    if (op === '=') {
      close();
      if (finalAt[i] === -1) finalAt[i] = j;
      i += 1;
      j += 1;
      continue;
    }
    if (!open) {
      open = { i0: i, j0: j };
      if (finalAt[i] === -1) finalAt[i] = j;
    }
    if (op === '-') i += 1;
    else j += 1;
  }
  close();
  if (finalAt[sa.length] === -1) finalAt[sa.length] = fb.length;

  const srcIndex = indexRegions(srcRegions);
  const dstIndex = indexRegions(dstRegions);
  const srcLine = lineIndex(src);
  const dstLine = lineIndex(dst);
  const sentenceOf = sentenceIndexes(src, sa);
  const sentenceStart = new Map();
  const sentenceEnd = new Map();
  sentenceOf.forEach((s, t) => {
    if (!sentenceStart.has(s)) sentenceStart.set(s, t);
    sentenceEnd.set(s, t + 1);
  });

  const groups = new Map();
  let protectedHunkCount = 0;
  for (const h of hunks) {
    const srcStart = h.i0 < sa.length ? sa[h.i0].start : src.length;
    const dstStart = h.j0 < fb.length ? fb[h.j0].start : dst.length;
    const kinds = new Set();
    if (h.i1 > h.i0) {
      for (const k of regionsTouching(srcIndex, ...edgeSpan(sa, h.i0, h.i1))) kinds.add(k);
    } else if (h.i0 > 0 && h.i0 < sa.length) {
      // An insertion is protected on the source side only when one region
      // holds the tokens on both sides of it.
      for (const k of regionsTouching(srcIndex, sa[h.i0].start, sa[h.i0 - 1].end)) kinds.add(k);
    }
    if (h.j1 > h.j0) {
      for (const k of regionsTouching(dstIndex, ...edgeSpan(fb, h.j0, h.j1))) kinds.add(k);
    }
    const regions = [...kinds].sort();
    if (regions.length) protectedHunkCount += 1;
    const s = sa.length === 0 ? 0 : sentenceOf[Math.min(h.i0, sa.length - 1)];
    if (!groups.has(s)) {
      const ts = sentenceStart.has(s) ? sentenceStart.get(s) : 0;
      const te = sentenceEnd.has(s) ? sentenceEnd.get(s) : 0;
      groups.set(s, {
        out: {
          sentence: s + 1,
          line: srcLine(ts < sa.length ? sa[ts].start : src.length),
          source: spanText(src, sa, ts, te).trim(),
          final: '',
          hunks: [],
        },
        jStart: finalAt[ts],
        jEnd: finalAt[te],
      });
    }
    const group = groups.get(s);
    // A hunk at the sentence's edge, such as text appended at the end of the
    // document, widens the final span to include it.
    group.jStart = Math.min(group.jStart, h.j0);
    group.jEnd = Math.max(group.jEnd, h.j1);
    const changed = [...sa.slice(h.i0, h.i1), ...fb.slice(h.j0, h.j1)];
    group.out.hunks.push({
      before: spanText(src, sa, h.i0, h.i1),
      after: spanText(dst, fb, h.j0, h.j1),
      sourceLine: srcLine(srcStart),
      finalLine: dstLine(dstStart),
      whitespace: changed.every((t) => !t.word),
      protected: regions.length > 0,
      regions,
    });
  }
  for (const group of groups.values()) group.out.final = spanText(dst, fb, group.jStart, group.jEnd).trim();

  return {
    status: 'ok',
    hunkCount: hunks.length,
    protectedHunkCount,
    sentences: [...groups.values()].map((g) => g.out),
  };
}

function main(argv) {
  if (argv.includes('-h') || argv.includes('--help')) {
    process.stdout.write(USAGE);
    return 0;
  }
  const unknown = argv.find((arg) => arg.startsWith('-'));
  if (unknown || argv.length !== 2) {
    const reason = unknown ? `unknown argument: ${unknown}` : 'expected <source> and <final>';
    process.stderr.write(`diff-spans.js: ${reason}\n\n${USAGE}`);
    return 2;
  }
  const texts = [];
  for (const file of argv) {
    try {
      texts.push(fs.readFileSync(path.resolve(file), 'utf8'));
    } catch (error) {
      process.stderr.write(`diff-spans.js: cannot read ${file}: ${error.message}\n\n${USAGE}`);
      return 2;
    }
  }
  const result = diffSpans(texts[0], texts[1]);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.status === 'too-large') {
    process.stderr.write(`diff-spans.js: ${TOO_LARGE}\n`);
    return 3;
  }
  return 0;
}

module.exports = { diffSpans };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
