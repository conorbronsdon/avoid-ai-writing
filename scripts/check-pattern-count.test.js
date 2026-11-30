#!/usr/bin/env node
/* Tests for the mawk compatibility of scripts/check-pattern-count.sh — run by `npm test`. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'scripts', 'check-pattern-count.sh');

let passed = 0;
const t = (name, fn) => { fn(); passed += 1; process.stdout.write(`  ✓ ${name}\n`); };

// mawk (the default awk on Debian/Ubuntu) rejects interval expressions such as
// `{0,3}` in EREs. The counter script runs under CI's gawk but is also used
// locally, so every quantifier in its awk programs must use only ?, * and +.
t('check-pattern-count.sh contains no interval expressions', () => {
  const source = fs.readFileSync(script, 'utf8');
  const intervals = source.match(/\{\d+(?:,\d*)?\}/g) || [];
  assert.deepStrictEqual(intervals, [], `found unsupported interval expressions: ${intervals.join(', ')}`);
});

process.stdout.write(`${passed} tests passed\n`);
