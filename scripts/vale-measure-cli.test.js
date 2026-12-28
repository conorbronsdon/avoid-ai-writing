#!/usr/bin/env node
/* Tests for scripts/vale-measure.js CLI options, run by `npm test`. Needs neither the corpus nor Vale. */
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, 'vale-measure.js');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vale-measure-cli-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));
const noVale = path.join(work, 'no-such-vale');
const tmp = path.join(work, 'tmp');
fs.mkdirSync(tmp);

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, VALE_BIN: noVale, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
  });
}

// An unknown argument exits 2 and names itself, also next to valid flags and --help.
for (const [args, name] of [
  [['--doc'], '--doc'],
  [['--docs=1'], '--docs=1'],
  [['docs'], 'docs'],
  [['--docs', '--jsn'], '--jsn'],
  [['--bogus', '--help'], '--bogus'],
]) {
  const res = run(args);
  const label = args.join(' ');
  assert.strictEqual(res.status, 2, `${label}: expected exit status 2, stderr: ${res.stderr}`);
  assert.strictEqual(res.stdout, '', `${label}: expected empty stdout`);
  assert.strictEqual(res.stderr.trim(), `Error: Unknown argument: ${name}. Use --json, --docs, or --help.`, label);
}

// --help and -h list the options and exit 0, also next to valid flags.
for (const args of [['--help'], ['-h'], ['--docs', '--json', '--help']]) {
  const res = run(args);
  const label = args.join(' ');
  assert.strictEqual(res.status, 0, `${label}: expected exit status 0, stderr: ${res.stderr}`);
  assert.strictEqual(res.stderr, '', `${label}: expected empty stderr`);
  assert.ok(res.stdout.startsWith('Usage:'), `${label}: expected usage text`);
  for (const option of ['--json', '--docs', '--help']) {
    assert.ok(res.stdout.includes(option), `${label}: expected usage to name ${option}`);
  }
}

// None of the runs above wrote the files that a measurement hands to Vale.
assert.deepStrictEqual(fs.readdirSync(tmp), [], 'expected no measurement to start');

// The valid flags still get as far as starting Vale.
const docs = run(['--docs', '--json']);
assert.notStrictEqual(docs.status, 0, '--docs --json: expected a failure without Vale');
assert.match(docs.stderr, /ENOENT/, '--docs --json: expected the failure to be the missing Vale binary');
assert.strictEqual(fs.readdirSync(tmp).length, 1, '--docs --json: expected a measurement to start');

console.log('vale-measure cli: ok');
