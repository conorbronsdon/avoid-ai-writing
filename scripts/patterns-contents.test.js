'use strict';
// The contents list at the top of references/patterns.md must match its
// headings (#512), and its links must resolve in every flattened copy.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { headingsOutsideFences } = require('./reference-loading');
const { slug, anchors, apply, main, START, END } = require('./patterns-contents');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const patterns = read('references/patterns.md');
const LINK = /^ *- \[(.+)\]\(#([^)]+)\)$/;
const block = text => text.slice(text.indexOf(START), text.indexOf(END) + END.length);
const links = text => block(text).split('\n').map(l => l.match(LINK)).filter(Boolean).map(m => ({ title: m[1], anchor: m[2] }));

// 1. The committed list is current. Compare the lists line by line first so a
// failure shows only the stale entries, not the whole file.
const STALE = 'references/patterns.md contents list is stale; run bash scripts/sync-plugin-skill.sh && bash scripts/sync-cursor-rules.sh';
assert.deepEqual(block(apply(patterns)).split('\n'), block(patterns).split('\n'), STALE);
assert.ok(apply(patterns) === patterns, STALE);

// 2. It lists every ## and ### heading once, in order, at its level, and adds none.
const headings = headingsOutsideFences(patterns);
const listed = block(patterns).split('\n').filter(l => LINK.test(l));
assert.deepEqual(listed.map(l => l.match(LINK)[1]), headings.map(h => h.title));
assert.deepEqual(listed.map(l => (l.startsWith('  ') ? 3 : 2)), headings.map(h => h.level));
const shape = text => anchors(text).map(({ level, title }) => ({ level, title }));
assert.deepEqual(shape(patterns.replace(block(patterns), '')), shape(patterns), 'the list must not add or hide a heading');
assert.equal(new Set(links(patterns).map(l => l.anchor)).size, listed.length, 'anchors must be unique');

// 3. Anchors follow GitHub's rule. Expected values come from GitHub's own
// rendering of references/patterns.md.
for (const [title, anchor] of [
  ['"Real/actual" adjective inflation', 'realactual-adjective-inflation'],
  ['Treadmill effect / low information density (content test)', 'treadmill-effect--low-information-density-content-test'],
  ['Superficial -ing analyses', 'superficial--ing-analyses'],
  ['When to rewrite from scratch vs. patch', 'when-to-rewrite-from-scratch-vs-patch'],
  ['"Let\'s" constructions', 'lets-constructions'],
  ['Generic conclusions (P2)', 'generic-conclusions-p2'],
]) assert.equal(slug(title), anchor);
// Repeats share one numbering across levels, as on GitHub. This case is not
// taken from a GitHub rendering; the catalog has no repeated headings.
assert.deepEqual(anchors('## A\n### A\n#### A\n```\n## A\n```\n## A-1\n').map(h => h.anchor), ['a', 'a-1', 'a-2', 'a-1-1']);

// 4. Mutation controls: renaming, adding or removing a heading without
// regenerating makes the list stale, and so does a hand edit to the list.
const mutations = [
  ['rename', patterns.replace('\n### Hashtag stuffing\n', '\n### Hashtag overuse\n')],
  ['add', patterns.replace('\n## Voice profiles\n', '\n### Added rule\nText.\n\n## Voice profiles\n')],
  ['remove', patterns.replace('\n### Auto-detection cues\n', '\n')],
  ['hand edit', patterns.replace('- [Formatting](#formatting)\n', '')],
];
for (const [name, mutated] of mutations) {
  assert.notEqual(mutated, patterns, `${name} mutation did not apply`);
  assert.notEqual(apply(mutated), mutated, `${name} mutation must make the list stale`);
}
// The CLI check fails on a stale copy and passes once regenerated.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'patterns-contents-'));
try {
  const file = path.join(dir, 'patterns.md');
  fs.writeFileSync(file, mutations[0][1]);
  // Unknown flags and positional args reject before reading/writing so a typo cannot skip --check.
  for (const args of [['--chek'], ['--check', '--bogus'], ['--help', '--bogus'], ['README.md']]) {
    assert.throws(() => main(args, file), err => err.exitCode === 2 && /--check/.test(err.message) && /--help/.test(err.message));
  }
  assert.equal(fs.readFileSync(file, 'utf8'), mutations[0][1], 'unknown argument must not modify the file');
  assert.throws(() => main(['--check'], file), /contents list is stale/);
  main([], file);
  main(['--check'], file);
  assert.match(fs.readFileSync(file, 'utf8'), /- \[Hashtag overuse\]\(#hashtag-overuse\)/);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
// Direct CLI invocation checks exit codes and stdout/stderr for unknown flags and --help.
const script = path.join(__dirname, 'patterns-contents.js');
const helpRun = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
assert.equal(helpRun.status, 0, helpRun.stderr);
assert.match(helpRun.stdout, /Usage:.*--check.*--help/);
assert.equal(helpRun.stderr, '');
for (const args of [['--chek'], ['--check', '--bogus'], ['--help', '--bogus'], ['README.md']]) {
  const bad = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  assert.equal(bad.status, 2, `expected exit 2 for ${args.join(' ')}, got ${bad.status}`);
  assert.equal(bad.stdout, '');
  assert.match(bad.stderr, /Unknown argument:.*Accepted flags: --check, --help/);
}
assert.equal(read('references/patterns.md'), patterns, 'CLI errors must not modify references/patterns.md');
// Missing or repeated markers are an error, not an empty list.
assert.throws(() => apply(patterns.replace(START, '')), /exactly one/);
assert.throws(() => apply(`${patterns}\n${START}\n${END}\n`), /exactly one/);

// 5. Every copy that carries the list resolves each link to the heading it
// names, numbered within that whole document (a SKILL.md heading with the
// same name would shift the anchor).
const copies = ['SKILL.full.md', 'dist/avoid-ai-writing.md', 'cursor-rules/avoid-ai-writing.mdc',
  'plugins/avoid-ai-writing/skills/avoid-ai-writing/references/patterns.md',
  'plugins/avoid-ai-writing-directory/skills/avoid-ai-writing/references/patterns.md',
  'skills/avoid-ai-writing/references/patterns.md'];
for (const copy of copies) {
  const text = read(copy);
  assert.equal(block(text), block(patterns), `${copy} carries a different contents list`);
  const byAnchor = new Map(anchors(text).map(h => [h.anchor, h.title]));
  for (const link of links(text)) {
    assert.equal(byAnchor.get(link.anchor), link.title, `${copy}: #${link.anchor} does not reach "${link.title}"`);
  }
}
console.log(`Patterns contents: ${listed.length} headings listed in order, 4 stale-list mutations caught, links resolve in ${copies.length} copies`);
