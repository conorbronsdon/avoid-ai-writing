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
 * fence or table is.
 *
 * Dependency-free. Runs on node >= 18.
 */

const fs = require('node:fs');
const path = require('node:path');
const { protectedRegions } = require('../detector/validate.js');

const USAGE = `Usage: diff-spans.js <source> <final>

Compares two UTF-8 files word by word and prints the hunks as JSON, grouped by
the source sentence each hunk starts in. Read-only: nothing is modified.
Exits 0 after a successful comparison, 2 on usage or I/O errors.

Output:
  hunkCount, protectedHunkCount
  sentences[]: { sentence, line, source, final, hunks[] }
    sentence  1-based index of the source sentence
    source    that sentence in the source; final: what the final text has there
    hunks[]:  { before, after, sourceLine, finalLine, protected, regions }
              before is "" for an insertion, after is "" for a deletion.
              protected is true when the hunk touches frontmatter, fenced or
              inline code, a blockquote, a table or a URL (listed in regions).

CRLF and LF compare equal, a leading BOM is ignored, and whitespace-only
changes such as rewrapped lines make no hunk.

Example:
  node scripts/diff-spans.js original.md final.md
`;

function normalize(text) {
  return text.replace(/\r\n/g, '\n').replace(/^﻿/, '');
}

function tokenize(text) {
  const tokens = [];
  for (const m of text.matchAll(/\S+/g)) {
    tokens.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  return tokens;
}

/**
 * Myers' O(ND) diff with a linear-space middle snake, over arrays of token
 * ids. Appends [op, aIndex, bIndex] triples to `ops` in document order, where
 * op is '=' (kept), '-' (deleted from a) or '+' (inserted from b).
 */
function diffRange(a, aLo, aHi, b, bLo, bHi, ops) {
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
  if (aLo === aHi || bLo === bHi) {
    replaceAll();
  } else {
    const split = middleSnake(a, aLo, aHi, b, bLo, bHi);
    const degenerate = split === null
      || (split[0] === aLo && split[1] === bLo)
      || (split[0] === aHi && split[1] === bHi);
    if (degenerate) {
      replaceAll();
    } else {
      diffRange(a, aLo, split[0], b, bLo, split[1], ops);
      diffRange(a, split[0], aHi, b, split[1], bHi, ops);
    }
  }
  for (let k = tail.length - 1; k >= 0; k -= 1) ops.push(tail[k]);
}

/** Returns the [x, y] where the forward and reverse paths meet, or null. */
function middleSnake(a, aLo, aHi, b, bLo, bHi) {
  const n = aHi - aLo;
  const m = bHi - bLo;
  const maxD = Math.ceil((n + m) / 2);
  const offset = maxD;
  const size = 2 * maxD + 2;
  const forward = new Array(size).fill(-1);
  const reverse = new Array(size).fill(-1);
  forward[offset + 1] = 0;
  reverse[offset + 1] = 0;
  const delta = n - m;
  const odd = delta % 2 !== 0;
  let fStart = 0;
  let fEnd = 0;
  let rStart = 0;
  let rEnd = 0;
  for (let d = 0; d < maxD; d += 1) {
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

const TERMINAL = /[.!?]["'”’)\]]*$/;
const ABBREVIATION = /^(?:e\.g|i\.e|etc|vs|cf|Mr|Mrs|Ms|Dr|St|No)\.$/i;
const BLOCK_START = /^(?:#{1,6}|>|[-*+]|\d+[.)]|\||```|~~~)/;

/** Sentence number (0-based) for each token of `text`. */
function sentenceIndexes(text, tokens) {
  const out = [];
  let sentence = 0;
  for (let t = 0; t < tokens.length; t += 1) {
    if (t > 0) {
      const prev = tokens[t - 1];
      const gap = text.slice(prev.end, tokens[t].start);
      const ends = TERMINAL.test(prev.text) && !ABBREVIATION.test(prev.text);
      const paragraph = /\n[ \t]*\n/.test(gap);
      const block = gap.includes('\n') && BLOCK_START.test(tokens[t].text);
      if (ends || paragraph || block) sentence += 1;
    }
    out.push(sentence);
  }
  return out;
}

function lineAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) if (text[i] === '\n') line += 1;
  return line;
}

function spanText(text, tokens, from, to) {
  return to > from ? text.slice(tokens[from].start, tokens[to - 1].end) : '';
}

/** Region kinds that touch [start, end), or contain `start` when the span is empty. */
function touchedRegions(regions, start, end) {
  const kinds = new Set();
  for (const r of regions) {
    const hit = end > start ? r.start < end && start < r.end : r.start < start && start < r.end;
    if (hit) kinds.add(r.kind);
  }
  return [...kinds];
}

/**
 * @param {string} source  text as the writer supplied it
 * @param {string} final   text the skill delivered
 * @returns {{hunkCount: number, protectedHunkCount: number, sentences: Array}}
 */
function diffSpans(source, final) {
  if (typeof source !== 'string' || typeof final !== 'string') {
    throw new TypeError('diffSpans(source, final): both arguments must be strings');
  }
  const src = normalize(source);
  const dst = normalize(final);
  const sa = tokenize(src);
  const fb = tokenize(dst);
  const ids = new Map();
  const id = (token) => {
    if (!ids.has(token.text)) ids.set(token.text, ids.size);
    return ids.get(token.text);
  };
  const a = sa.map(id);
  const b = fb.map(id);
  const ops = [];
  diffRange(a, 0, a.length, b, 0, b.length, ops);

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

  const srcRegions = protectedRegions(src);
  const dstRegions = protectedRegions(dst);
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
    const srcEnd = h.i1 > h.i0 ? sa[h.i1 - 1].end : srcStart;
    const dstStart = h.j0 < fb.length ? fb[h.j0].start : dst.length;
    const dstEnd = h.j1 > h.j0 ? fb[h.j1 - 1].end : dstStart;
    const regions = [...new Set([
      ...touchedRegions(srcRegions, srcStart, srcEnd),
      ...touchedRegions(dstRegions, dstStart, dstEnd),
    ])].sort();
    if (regions.length) protectedHunkCount += 1;
    const s = sa.length === 0 ? 0 : sentenceOf[Math.min(h.i0, sa.length - 1)];
    if (!groups.has(s)) {
      const ts = sentenceStart.has(s) ? sentenceStart.get(s) : 0;
      const te = sentenceEnd.has(s) ? sentenceEnd.get(s) : 0;
      groups.set(s, {
        sentence: s + 1,
        line: lineAt(src, ts < sa.length ? sa[ts].start : src.length),
        source: spanText(src, sa, ts, te),
        final: spanText(dst, fb, finalAt[ts], finalAt[te]),
        hunks: [],
      });
    }
    groups.get(s).hunks.push({
      before: spanText(src, sa, h.i0, h.i1),
      after: spanText(dst, fb, h.j0, h.j1),
      sourceLine: lineAt(src, srcStart),
      finalLine: lineAt(dst, dstStart),
      protected: regions.length > 0,
      regions,
    });
  }

  return {
    hunkCount: hunks.length,
    protectedHunkCount,
    sentences: [...groups.values()],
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
  process.stdout.write(JSON.stringify(diffSpans(texts[0], texts[1]), null, 2) + '\n');
  return 0;
}

module.exports = { diffSpans };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
