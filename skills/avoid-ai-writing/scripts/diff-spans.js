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
              Markdown link destination (listed in regions).

Whitespace is compared exactly, including indentation, blank lines, hard
breaks and frontmatter, except a soft line break inside a prose paragraph,
including the break after a list item's first line, which counts as one
space: a rewrapped paragraph or list item makes no hunk. Whitespace
after the last word is ignored. CRLF and LF compare equal, and a leading BOM
is ignored.

Words split at spaces and protected-region edges; Chinese and Japanese
characters compare one at a time. Sentences end at . ! ? 。！？, a blank line
or a new block; other scripts' sentence marks are not recognized.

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

// Chinese and Japanese are written without spaces, so each of these
// characters (and each CJK punctuation mark) is its own token.
const PIECE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff01-\uff60]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff01-\uff60]+/gu;

// A line that starts a Markdown block: list item, quote, fence, ATX
// heading, HTML, table row, setext underline or thematic break.
const BLOCK_LINE = /^[ \t]*(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|```|~~~|#{1,6}(?:[ \t]|$)|<[A-Za-z!/?]|\||(?:=+|-+)[ \t]*$|([*_-])(?:[ \t]*\1){2,}[ \t]*$)/;
const BLOCK_REGIONS = new Set(['frontmatter', 'fenced-code', 'table']);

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

/**
 * True for soft line breaks in ordinary paragraphs, blockquotes and eligible
 * list-item paragraphs. Structural boundaries remain exact.
 */
function isSoftBreak(text, start, gap, blocks) {
  const nl = gap.indexOf('\n');
  if (nl === -1 || gap.indexOf('\n', nl + 1) !== -1) return false;
  if (!/^ ?$/.test(gap.slice(0, nl))) return false;

  const at = start + nl;
  if (blocks[at] || blocks[at + 1]) return false;

  const prevLine = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
  const nextEnd = text.indexOf('\n', at + 1);
  const nextLine = text.slice(at + 1, nextEnd === -1 ? text.length : nextEnd);

  if (indentWidth(prevLine) >= 4) return false;

  const quotePrefix = /^[ \t]*(?:>[ \t]?)+/;
  const prevQuoted = quotePrefix.test(prevLine);
  const nextQuoted = quotePrefix.test(nextLine);

  if (indentWidth(nextLine) < 4 && prevQuoted && nextQuoted) return true;
  if (indentWidth(nextLine) < 4 && prevQuoted &&
      !nextQuoted && !BLOCK_LINE.test(nextLine)) return true;

  if (BLOCK_LINE.test(nextLine)) return false;

  const itemColumn = itemContentColumn(prevLine);
  if (itemColumn !== -1) return indentWidth(nextLine) < itemColumn + 4;

  return indentWidth(nextLine) < 4 && !BLOCK_LINE.test(prevLine);
}

/**
 * Words are runs of non-space characters, split into single CJK characters
 * and at protected-region edges, so `docs](target)` compares the link text
 * and its destination separately. Whitespace is compared exactly: every gap
 * other than one space becomes a token, including indentation and blank
 * lines. The exception is a soft line break inside a prose paragraph (see
 * isSoftBreak), which counts as one space. Whitespace after the last word is
 * ignored.
 */
function tokenize(text, regions) {
  const edges = [...new Set(regions.flatMap((r) => [r.start, r.end]))].sort((x, y) => x - y);
  let e = 0;
  let words = [];
  const push = (start, end) => words.push({ key: `w${text.slice(start, end)}`, text: text.slice(start, end), start, end, word: true });
  for (const m of text.matchAll(/\S+/g)) {
    for (const piece of m[0].matchAll(PIECE)) {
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
  // Ignore repeated blockquote markers within a quoted paragraph.
  // Compare continuation depth relative to the paragraph's opening depth.
  const quoteBases = new Map();
  words = words.flatMap((word) => {
    const lineStart = text.lastIndexOf('\n', word.start - 1) + 1;
    const lineEnd = text.indexOf('\n', lineStart);
    const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd);
    const quotePrefix = /^[ \t]*(?:>[ \t]?)+/;
    const currentQuote = line.match(quotePrefix);

    const previousLineEnd = lineStart - 1;
    const previousLineStart = text.lastIndexOf('\n', previousLineEnd - 1) + 1;
    const previousLine = text.slice(previousLineStart, previousLineEnd);
    const previousQuote = previousLine.match(quotePrefix);

    if (!currentQuote && !previousQuote) return [word];

    // Find the first line in this contiguous quoted paragraph.
    let baseStart = currentQuote ? lineStart : previousLineStart;
    let baseLine = currentQuote ? line : previousLine;
    let baseQuote = baseLine.match(quotePrefix);

    // Cache the opening line for each continuation line. Words are visited
    // in document order, so the preceding line's cached base makes this pass
    // linear for long blockquotes instead of rescanning the whole paragraph
    // for every word.
    const cachedBase = quoteBases.get(baseStart);
    if (cachedBase) {
      baseStart = cachedBase.baseStart;
      baseQuote = cachedBase.baseQuote;
    } else {
      while (baseStart > 0) {
        const priorEnd = baseStart - 1;
        const priorStart = text.lastIndexOf('\n', priorEnd - 1) + 1;
        const priorLine = text.slice(priorStart, priorEnd);
        const priorQuote = priorLine.match(quotePrefix);
        if (!priorQuote || priorLine.slice(priorQuote[0].length).trim() === '') break;
        const priorBase = quoteBases.get(priorStart);
        if (priorBase) {
          baseStart = priorBase.baseStart;
          baseQuote = priorBase.baseQuote;
          break;
        }
        baseStart = priorStart;
        baseQuote = priorQuote;
      }
    }

    let baseInfo = quoteBases.get(lineStart);
    if (!baseInfo) {
      const inBlockquote = regions.some((region) =>
        region.kind === 'blockquote' && baseStart >= region.start && baseStart < region.end);
      baseInfo = { baseStart, baseQuote, inBlockquote };
      quoteBases.set(lineStart, baseInfo);
    }
    if (!baseInfo.inBlockquote) return [word];

    baseStart = baseInfo.baseStart;
    baseQuote = baseInfo.baseQuote;
    const baseDepth = (baseQuote[0].match(/>/g) || []).length;
    const currentDepth = currentQuote ? (currentQuote[0].match(/>/g) || []).length : baseDepth;

    const markerPositions = currentQuote
      ? [...currentQuote[0].matchAll(/>/g)].map((marker) => lineStart + marker.index)
      : [];

    const containsQuoteMarker = markerPositions.some(
      (position) => position >= word.start && position < word.end);
    if (containsQuoteMarker) {
      const previousDepth = previousQuote ? (previousQuote[0].match(/>/g) || []).length : 0;
      const keepMarkers = currentDepth !== previousDepth;
      // CommonMark permits >word with no separating space. A marker and its
      // first word can share one token, so split every marker from the text.
      // Preserve every marker when quote depth changes; otherwise ignore the
      // repeated marker used to continue the same quoted paragraph.
      const markerOffsets = new Set(markerPositions
        .filter((position) => position >= word.start && position < word.end)
        .map((position) => position - word.start));
      const out = [];
      if (keepMarkers) {
        for (const position of markerPositions) {
          if (position < word.start || position >= word.end) continue;
          const marker = text.slice(position, position + 1);
          out.push({ key: 'w' + marker, text: marker, start: position, end: position + 1, word: true });
        }
      }
      const content = word.text.split('').filter((_, offset) => !markerOffsets.has(offset)).join('');
      if (content) {
        const firstContentOffset = word.text.split('').findIndex((_, offset) => !markerOffsets.has(offset));
        const contentStart = word.start + firstContentOffset;
        out.push({ key: 'w' + content, text: content, start: contentStart, end: word.end, word: true });
      }
      return out;
    }

    const relativeDepth = currentDepth - baseDepth;
    return relativeDepth === 0
      ? [word]
      : [{ ...word, key: `q${relativeDepth}:${word.key}` }];
  });
  // blocks[i] is 1 when offset i is inside frontmatter, a fence or a table.
  const blocks = new Uint8Array(text.length);
  for (const r of regions) if (BLOCK_REGIONS.has(r.kind)) blocks.fill(1, r.start, r.end);
  const tokens = [];
  for (let w = 0; w < words.length; w += 1) {
    const start = w > 0 ? words[w - 1].end : 0;
    const end = words[w].start;
    const gap = text.slice(start, end);
    if (gap && gap !== ' ' && !(w > 0 && isSoftBreak(text, start, gap, blocks))) {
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

const TERMINAL = /[.!?。！？]["'”’)\]」』]*$/;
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
        const ends = TERMINAL.test(prev.text) && !ABBREVIATION.test(prev.text);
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
  const sa = tokenize(src, srcRegions);
  const fb = tokenize(dst, dstRegions);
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
