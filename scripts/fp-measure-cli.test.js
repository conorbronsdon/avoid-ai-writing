#!/usr/bin/env node
/* Tests for scripts/fp-measure.js CLI option validation — run by `npm test`. */
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { sha256 } = require('./corpus.js');

// Exercise the real CLI against a tiny verified cache, independent of local
// downloads. Populating the full corpus must not make npm test run it repeatedly.
const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-measure-cli-'));
process.on('exit', () => fs.rmSync(fixtureRoot, { recursive: true, force: true }));
for (const directory of ['scripts', 'detector', 'corpus/cache']) fs.mkdirSync(path.join(fixtureRoot, directory), { recursive: true });
for (const file of ['scripts/fp-measure.js', 'scripts/fp-preprocess.js', 'scripts/corpus.js', 'detector/patterns.js']) {
  fs.copyFileSync(path.join(__dirname, '..', file), path.join(fixtureRoot, file));
}
const fixtureText = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
fs.writeFileSync(path.join(fixtureRoot, 'corpus/cache/fixture.txt'), fixtureText);
fs.writeFileSync(path.join(fixtureRoot, 'corpus/manifest.json'), JSON.stringify({ documents: [
  { id: 'fixture', class: 'human', register: 'docs', source: { type: 'url' }, sha256: sha256(fixtureText) },
] }));
const CLI = path.join(fixtureRoot, 'scripts/fp-measure.js');

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

// Invalid invocations must exit with code 2, write stderr naming accepted values, and emit no stdout JSON
const invalidCases = [
  ['--unit typo', ['--unit', 'typo']],
  ['--unit typo --json', ['--unit', 'typo', '--json']],
  ['trailing --unit', ['--unit']],
  ['--unit --json', ['--unit', '--json']],
  ['--unit=document equals syntax', ['--unit=document']],
  ['--unit paragraph --unit typo', ['--unit', 'paragraph', '--unit', 'typo']],
  ['--unit paragraph --unit document', ['--unit', 'paragraph', '--unit', 'document']],
  ['--unit paragraph --unit trailing', ['--unit', 'paragraph', '--unit']],
];

for (const [label, args] of invalidCases) {
  const res = run(args);
  assert.strictEqual(res.status, 2, `${label}: expected exit status 2`);
  assert.strictEqual(res.stdout, '', `${label}: expected empty stdout`);
  assert.ok(res.stderr.includes('paragraph'), `${label}: expected stderr to name "paragraph"`);
  assert.ok(res.stderr.includes('document'), `${label}: expected stderr to name "document"`);
}

// Valid invocations exit with code 0 and report correct unit in JSON
const validCases = [
  ['default unit (omitted)', ['--json'], 'paragraph'],
  ['explicit paragraph', ['--unit', 'paragraph', '--json'], 'paragraph'],
  ['explicit document', ['--unit', 'document', '--json'], 'document'],
];

for (const [label, args, expectedUnit] of validCases) {
  const res = run(args);
  assert.strictEqual(res.status, 0, `${label}: expected exit status 0, stderr: ${res.stderr}`);
  const parsed = JSON.parse(res.stdout);
  assert.strictEqual(parsed.unit, expectedUnit, `${label}: expected unit ${expectedUnit}`);
}

const dumpPath = path.join(fixtureRoot, 'units.jsonl');
const dumped = run(['--json', '--dump-units', dumpPath]);
assert.strictEqual(dumped.status, 0, dumped.stderr);
const records = fs.readFileSync(dumpPath, 'utf8').trim().split('\n').map(JSON.parse);
assert.strictEqual(records[0].recordKind, 'meta');
assert.strictEqual(records[0].sources[0].status, 'verified');
assert.strictEqual(records[1].status, 'selected');
assert.strictEqual(records[1].inputWords, 60);
assert.ok(!fs.readFileSync(dumpPath, 'utf8').includes('word0'), 'dump must omit source text');
const original = fs.readFileSync(dumpPath, 'utf8');
const overwrite = run(['--dump-units', dumpPath]);
assert.strictEqual(overwrite.status, 2);
assert.strictEqual(overwrite.stdout, '');
assert.strictEqual(fs.readFileSync(dumpPath, 'utf8'), original);
for (const args of [['--dump-units'], ['--dump-units', '--json'], ['--dump-units=x'], ['--dump-units', 'x', '--dump-units', 'y'], ['--typo']]) {
  const result = run(args);
  assert.strictEqual(result.status, 2, JSON.stringify(args));
  assert.strictEqual(result.stdout, '');
}
fs.writeFileSync(path.join(fixtureRoot, 'corpus/cache/fixture.txt'), fixtureText + ' changed');
const mismatch = run(['--json']);
assert.strictEqual(mismatch.status, 2);
assert.strictEqual(mismatch.stdout, '');
assert.match(mismatch.stderr, /hash mismatch/);

// Unknown flags must still exit 2 with the current message
const bogus = run(['--bogus']);
assert.strictEqual(bogus.status, 2, '--bogus: expected exit status 2');
assert.strictEqual(bogus.stdout, '', '--bogus: expected empty stdout');
assert.match(
  bogus.stderr,
  /Unknown argument\. Use --json, --unit paragraph\|document, or --dump-units PATH\./,
  '--bogus: expected current error message',
);

// --help and -h must exit 0, print usage naming all three flags, and not need corpus/cache/
fs.rmSync(path.join(fixtureRoot, 'corpus'), { recursive: true, force: true });
for (const flag of ['--help', '-h']) {
  const help = run([flag]);
  assert.strictEqual(help.status, 0, `${flag}: expected exit status 0, stderr: ${help.stderr}`);
  assert.strictEqual(help.stderr, '', `${flag}: expected empty stderr`);
  assert.ok(help.stdout.includes('--json'), `${flag}: expected usage to name --json`);
  assert.ok(help.stdout.includes('--unit'), `${flag}: expected usage to name --unit`);
  assert.ok(help.stdout.includes('paragraph'), `${flag}: expected usage to mention paragraph`);
  assert.ok(help.stdout.includes('document'), `${flag}: expected usage to mention document`);
  assert.ok(help.stdout.includes('--dump-units'), `${flag}: expected usage to name --dump-units`);
  assert.ok(help.stdout.includes('--unit paragraph|document'), `${flag}: expected --unit syntax`);
  assert.ok(help.stdout.includes('default: paragraph'), `${flag}: expected the --unit default`);
  assert.ok(help.stdout.includes('--dump-units PATH'), `${flag}: expected --dump-units syntax`);
}

// --help/-h given as the value of --unit or --dump-units is still an invalid value, not a help request
for (const [args, message] of [
  [['--unit', '-h'], /Invalid --unit option/],
  [['--unit', '--help'], /Invalid --unit option/],
  [['--dump-units', '-h'], /Invalid --dump-units option/],
  [['--dump-units', '--help'], /Invalid --dump-units option/],
]) {
  const res = run(args);
  assert.strictEqual(res.status, 2, `${args.join(' ')}: expected exit status 2`);
  assert.strictEqual(res.stdout, '', `${args.join(' ')}: expected empty stdout`);
  assert.match(res.stderr, message, `${args.join(' ')}: expected the existing validation error`);
}

// A bad option value still wins over a separate help flag; valid flags plus help still print help
for (const [args, message] of [
  [['--unit', 'typo', '--help'], /Invalid --unit option/],
  [['--dump-units', '--json', '-h'], /Invalid --dump-units option/],
  [['--bogus', '--help'], /Unknown argument/],
]) {
  const res = run(args);
  assert.strictEqual(res.status, 2, `${args.join(' ')}: expected exit status 2`);
  assert.strictEqual(res.stdout, '', `${args.join(' ')}: expected empty stdout`);
  assert.match(res.stderr, message, `${args.join(' ')}: expected the existing validation error`);
}
const jsonHelp = run(['--json', '--unit', 'document', '-h']);
assert.strictEqual(jsonHelp.status, 0, `--json --unit document -h: expected exit 0, stderr: ${jsonHelp.stderr}`);
assert.ok(jsonHelp.stdout.startsWith('Usage:'), '--json --unit document -h: expected usage text');

console.log('fp-measure cli: ok');
