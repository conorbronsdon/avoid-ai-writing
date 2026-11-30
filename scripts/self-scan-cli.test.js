#!/usr/bin/env node
/* Tests for scripts/self-scan.js CLI flag validation — run by `npm test` (#467). */
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { BUDGETS } = require('./self-scan.js');

// Run a copy of the CLI in a temp root that starts with no documents. A run
// that scans there crashes on the first missing file, so a clean exit proves
// the flag was handled before any file was read.
const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'self-scan-cli-'));
process.on('exit', () => fs.rmSync(fixtureRoot, { recursive: true, force: true }));
for (const file of ['scripts/self-scan.js', 'detector/patterns.js']) {
  fs.mkdirSync(path.dirname(path.join(fixtureRoot, file)), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', file), path.join(fixtureRoot, file));
}
const CLI = path.join(fixtureRoot, 'scripts/self-scan.js');

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

// Unknown arguments exit 2 with one stderr line naming the accepted flags.
for (const args of [['--chek'], ['--bogus'], ['README.md']]) {
  const label = args.join(' ');
  const res = run(args);
  assert.strictEqual(res.status, 2, `${label}: expected exit status 2, stderr: ${res.stderr}`);
  assert.strictEqual(res.stdout, '', `${label}: expected empty stdout`);
  assert.strictEqual(res.stderr.trim().split('\n').length, 1, `${label}: expected a one-line stderr message`);
  for (const flag of ['--json', '--markdown', '--check', '--help']) {
    assert.ok(res.stderr.includes(flag), `${label}: expected stderr to name ${flag}`);
  }
}

// --help and -h print usage and exit 0 without scanning.
for (const flag of ['--help', '-h']) {
  const res = run([flag]);
  assert.strictEqual(res.status, 0, `${flag}: expected exit status 0, stderr: ${res.stderr}`);
  assert.strictEqual(res.stderr, '', `${flag}: expected empty stderr`);
  assert.match(res.stdout, /^Usage:/, `${flag}: expected usage text`);
  for (const name of ['--json', '--markdown', '--check']) {
    assert.ok(res.stdout.includes(name), `${flag}: expected usage to name ${name}`);
  }
}

// Accepted flags keep their output and exit codes. The documents are short
// enough that the detector scores each one 0, so every budget holds.
for (const file of Object.keys(BUDGETS)) {
  fs.mkdirSync(path.dirname(path.join(fixtureRoot, file)), { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, file), 'This short note says the build passed today.\n');
}

const markdown = run(['--markdown']);
assert.strictEqual(markdown.status, 0, markdown.stderr);
assert.strictEqual(markdown.stderr, '');
const tableLines = markdown.stdout.trim().split('\n');
assert.strictEqual(tableLines[0], '| Document | Words | Raw score | Exempt score | Budget |');
assert.strictEqual(tableLines.length, 2 + Object.keys(BUDGETS).length);

const check = run(['--check']);
assert.strictEqual(check.status, 0, check.stderr);
assert.ok(check.stdout.includes('self-scan'), 'expected the score table on stdout');
assert.match(check.stderr, /PASS/);

// --check exits 1 when a document is over its budget. The fixture is dense
// with tier-1 vocabulary, filler transitions and em-dashes, so the detector
// scores it far above any ceiling in BUDGETS; the other documents stay short
// and clean, and the table still lists them.
const [overFile, ...otherFiles] = Object.keys(BUDGETS);
fs.writeFileSync(path.join(fixtureRoot, overFile), [
  "In today's fast-paced digital landscape, it's important to note that leveraging",
  "cutting-edge, state-of-the-art solutions is not just a game-changer — it's a",
  "paradigm shift. Let's delve into the ever-evolving tapestry of robust, seamless,",
  "holistic synergies that unlock unparalleled potential. Moreover, this",
  "comprehensive, meticulous approach underscores a pivotal, transformative journey.",
  "Furthermore, it is worth noting that these innovative, dynamic, bustling",
  "ecosystems foster a vibrant testament to excellence. Additionally, we navigate",
  "the intricate realm of multifaceted paradigms. In conclusion, embracing this",
  "revolutionary mindset is crucial, essential and vital — a beacon of hope that",
  "empowers stakeholders to harness the power of synergy and elevate outcomes.",
  '',
].join('\n'));

const over = run(['--check']);
assert.strictEqual(over.status, 1, `over budget: expected exit status 1, stderr: ${over.stderr}`);
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
assert.match(over.stderr, new RegExp(`^FAIL — 1 file\\(s\\) over budget: ${esc(overFile)}\\r?$`, 'm'), `over budget: expected stderr to name only ${overFile}`);
assert.doesNotMatch(over.stderr, /PASS/, 'over budget: expected no PASS line');
assert.match(over.stdout, new RegExp(`^  ${esc(overFile)} is over budget \\(`, 'm'), 'over budget: expected the diagnostic line under the table');
assert.match(over.stdout, new RegExp(`^  ${esc(overFile)}\\s.*  OVER\\r?$`, 'm'), 'over budget: expected the OVER flag on its own row');
for (const file of otherFiles) {
  assert.match(over.stdout, new RegExp(`^  ${esc(file)}\\s+\\d`, 'm'), `over budget: expected ${file} to stay in the table`);
  assert.doesNotMatch(over.stdout, new RegExp(`^  ${esc(file)}\\s.*  OVER\\r?$`, 'm'), `over budget: ${file} must not be flagged`);
}

console.log('self-scan cli: ok');
