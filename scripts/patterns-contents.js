#!/usr/bin/env node
'use strict';

// Writes the contents list at the top of references/patterns.md (#512): every
// `##` and `###` heading, in order, linked to its GitHub anchor. A host that
// previews the file with `head` sees every rule family and profile.
//   node scripts/patterns-contents.js           regenerate the list in place
//   node scripts/patterns-contents.js --check   exit 1 if the list is stale
const fs = require('node:fs');
const path = require('node:path');
const { headingsOutsideFences } = require('./reference-loading');

const START = '<!-- contents:start -->';
const END = '<!-- contents:end -->';
const BLOCK = /^<!-- contents:start -->\n[\s\S]*?^<!-- contents:end -->$/gm;
const FILE = path.resolve(__dirname, '..', 'references', 'patterns.md');

// GitHub's rule: lowercase, keep letters, numbers, spaces, hyphens and
// underscores, then turn each space into a hyphen. Runs are not collapsed, so
// "Superficial -ing analyses" becomes "superficial--ing-analyses".
const slug = title => title.trim().toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');

// Anchors for every heading in a document, numbered as GitHub numbers repeats
// ("x", "x-1", "x-2"). Headings at every level share one namespace.
function anchors(text) {
  const used = new Set();
  return headingsOutsideFences(text, 1, 6).map(h => {
    const base = slug(h.title);
    let id = base;
    for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return { ...h, anchor: id };
  });
}

function contents(text) {
  const entries = anchors(text.replace(/\r\n/g, '\n')).filter(h => h.level === 2 || h.level === 3);
  const lines = entries.map(h => `${h.level === 3 ? '  ' : ''}- [${h.title}](#${h.anchor})`);
  return `${START}\nContents:\n\n${lines.join('\n')}\n${END}`;
}

function apply(text) {
  const source = text.replace(/\r\n/g, '\n');
  const blocks = source.match(BLOCK) || [];
  if (blocks.length !== 1 || source.split(START).length !== 2 || source.split(END).length !== 2) {
    throw new Error(`references/patterns.md needs exactly one ${START} ... ${END} block`);
  }
  return source.replace(BLOCK, () => contents(source));
}

function main(argv, file = FILE) {
  const current = fs.readFileSync(file, 'utf8');
  const next = apply(current);
  if (argv.includes('--check')) {
    if (current.replace(/\r\n/g, '\n') !== next) {
      throw new Error('references/patterns.md contents list is stale; run bash scripts/sync-plugin-skill.sh && bash scripts/sync-cursor-rules.sh');
    }
  } else if (current !== next) fs.writeFileSync(file, next);
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { slug, anchors, contents, apply, main, START, END };
