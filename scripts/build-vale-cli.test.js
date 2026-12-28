#!/usr/bin/env node
/* Tests for scripts/build-vale.js CLI flag validation — run by `npm test`. */
'use strict';

const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const root = path.join(__dirname, '..');
const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'build-vale-cli-'));
process.on('exit', () => fs.rmSync(fixtureRoot, { recursive: true, force: true }));
for (const rel of ['scripts/build-vale.js', 'detector/patterns.js']) {
  fs.mkdirSync(path.dirname(path.join(fixtureRoot, rel)), { recursive: true });
  fs.copyFileSync(path.join(root, rel), path.join(fixtureRoot, rel));
}
const CLI = path.join(fixtureRoot, 'scripts', 'build-vale.js');

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: fixtureRoot });
}

// Unknown arguments exit 2 with one stderr line naming the accepted flags,
// and write nothing.
for (const args of [['--chekc'], ['--bogus'], ['--foo'], ['README.md']]) {
  const label = args.join(' ');
  const res = run(args);
  assert.strictEqual(res.status, 2, `${label}: expected exit status 2, stderr: ${res.stderr}`);
  assert.strictEqual(res.stdout, '', `${label}: expected empty stdout`);
  assert.strictEqual(res.stderr.trim().split('\n').length, 1, `${label}: expected a one-line stderr message`);
  for (const flag of ['--check', '--help']) {
    assert.ok(res.stderr.includes(flag), `${label}: expected stderr to name ${flag}`);
  }
}

// --help and -h print usage and exit 0 without building.
for (const flag of ['--help', '-h']) {
  const res = run([flag]);
  assert.strictEqual(res.status, 0, `${flag}: expected exit status 0, stderr: ${res.stderr}`);
  assert.strictEqual(res.stderr, '', `${flag}: expected empty stderr`);
  assert.match(res.stdout, /^Usage:/, `${flag}: expected usage text`);
  for (const name of ['--check', '--help']) {
    assert.ok(res.stdout.includes(name), `${flag}: expected usage to name ${name}`);
  }
}

console.log('build-vale-cli: all assertions passed');