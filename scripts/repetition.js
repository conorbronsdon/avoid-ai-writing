#!/usr/bin/env node
/* Optional editorial experiment for #546. No edits, authorship weight or gate. */
'use strict';

const fs = require('node:fs');
const { markdownProse } = require('./markdown-prose');

const SIZES = [3, 4, 5];
const STOP = new Set(('a an and are as at be been but by for from had has have he her his i if in into is it its of on or our she so that the their them they this to was we were will with you your').split(' '));
const SUMMARY = /^(?:abstract|(?:executive )?summary|recap|key takeaways|learning objectives|quick ?start|installation|tl;?dr)\b/i;
const MIN_WORDS = 400;

function splitSections(text) {
  const lines = markdownProse(text.replace(/\r\n?/g, '\n')).masked.split('\n');
  const sections = [];
  let current = { title: 'Opening', tokens: [] };
  let block = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^ {0,3}>/.test(line) || line.includes('|')) {
      block++;
      continue;
    }
    const atx = /^ {0,3}#{1,6}[ \t]+(.+)/.exec(line);
    const setext = !atx && !line.includes('\0') && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1] || '');
    if (atx || setext) {
      if (current.tokens.length) sections.push(current);
      current = { title: (atx ? atx[1] : line).replace(/\0/g, '').trim(), tokens: [] };
      if (setext) i++;
      block++;
      continue;
    }
    // Do not join phrases across code or quoted examples.
    const prose = line.replace(/"[^"]*"|“[^”]*”/g, '\0');
    for (const match of prose.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*|\0+/gu)) {
      if (match[0][0] === '\0') block++;
      else current.tokens.push({ word: match[0].toLowerCase(), line: i + 1, block });
    }
  }
  if (current.tokens.length) sections.push(current);
  if (sections.length > 1) return { split: 'headings', sections };
  if (!sections.length || SUMMARY.test(sections[0].title)) return { split: 'none', sections };
  const words = sections[0].tokens;
  return { split: 'thirds', sections: [0, 1, 2].map((i) => ({
    title: ['First third', 'Middle third', 'Last third'][i],
    tokens: words.slice(Math.floor(i * words.length / 3), Math.floor((i + 1) * words.length / 3)),
  })) };
}

function phrases(tokens, n) {
  const grams = new Map();
  for (let i = n - 1; i < tokens.length; i++) {
    const start = i - n + 1;
    if (tokens[start].block !== tokens[i].block) continue;
    const words = tokens.slice(start, i + 1).map((t) => t.word);
    if (words.every((w) => STOP.has(w))) continue;
    const phrase = words.join(' ');
    if (!grams.has(phrase)) grams.set(phrase, tokens[start].line);
  }
  return grams;
}

// A review threshold for the pilot only. Requiring multiple distinct phrases
// prevents one recurrent technical term from dominating a tiny section.
function passes({ shared, overlap }) {
  return shared >= 8 && overlap >= 0.1;
}

function compare(earlier, later, index) {
  const examples = [];
  const metrics = {};
  for (const n of SIZES) {
    const first = earlier.grams[n], last = later.grams[n];
    let shared = 0;
    for (const [phrase, line] of last) {
      if (!first.has(phrase)) continue;
      shared++;
      if (n === 5 && examples.length < 3 && !examples.some((e) => e.laterLine === line)) {
        examples.push({ phrase, earlierLine: first.get(phrase), laterLine: line });
      }
    }
    metrics[n] = { shared, total: last.size, overlap: last.size ? shared / last.size : null };
  }
  const summary = SUMMARY.test(earlier.title) || SUMMARY.test(later.title);
  return { ...index, metrics, examples, summary, review: !summary && passes(metrics[5]) };
}

function analyze(text) {
  const { split, sections } = splitSections(text);
  const words = sections.reduce((total, s) => total + s.tokens.length, 0);
  const result = { words, split, sections: sections.map((s) => ({
    title: s.title, words: s.tokens.length, line: s.tokens[0]?.line,
  })), pairs: [] };
  if (words < MIN_WORDS) return { ...result, skipped: 'under-400-words' };
  if (sections.length < 2) return { ...result, skipped: 'no-comparable-sections' };
  for (const s of sections) s.grams = Object.fromEntries(SIZES.map((n) => [n, phrases(s.tokens, n)]));
  for (let i = 1; i < sections.length; i++) {
    result.pairs.push(compare(sections[i - 1], sections[i], { from: i - 1, to: i }));
  }
  const end = sections.length - 1;
  if (end > 1) result.pairs.push(compare(sections[0], sections[end], { from: 0, to: end }));
  return result;
}

function format(result) {
  if (result.skipped) return 'Skipped: ' + result.skipped;
  const rows = [`${result.words} words, ${result.split}, ${result.pairs.length} comparisons`];
  for (const p of result.pairs.filter((p) => p.review)) {
    const m = p.metrics[5];
    rows.push(`${result.sections[p.from].title} → ${result.sections[p.to].title}: ${m.shared}/${m.total} shared five-word phrases`);
    for (const e of p.examples) rows.push(`  Lines ${e.earlierLine} and ${e.laterLine}: ${e.phrase}`);
  }
  rows.push(rows.length > 1
    ? 'Check what the later section adds. Keep new results, qualifications and necessary recaps.'
    : 'No pairs to review. Reworded repetition can still be present.');
  return rows.join('\n');
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const json = args[0] === '--json';
    if (json) args.shift();
    if (args.length !== 1 || (args[0].startsWith('-') && args[0] !== '-')) {
      throw new Error('usage: node scripts/repetition.js [--json] <file.md|->');
    }
    const result = analyze(fs.readFileSync(args[0] === '-' ? 0 : args[0], 'utf8'));
    console.log(json ? JSON.stringify(result, null, 2) : format(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

module.exports = { analyze, format, passes, SIZES };
