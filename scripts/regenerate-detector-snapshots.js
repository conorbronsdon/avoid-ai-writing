#!/usr/bin/env node
/**
 * Regenerate detector/fixtures/differential-snapshots.json.
 *
 * The snapshots pin the detector's whole verdict on the #351 and #481
 * corpora (refused glossary inputs, list-item fence shapes and their review
 * reproductions), in both source modes. detector/patterns.test.js compares
 * against them exactly.
 *
 * Regenerating is a deliberate act. Run it only when a change is meant to
 * alter those verdicts, and explain in the PR which entries changed and
 * why; review the diff of the JSON file entry by entry. Never regenerate to
 * make a failing test pass without that explanation.
 *
 * It refuses to run under CI: a baseline is never rewritten there.
 *
 * Usage: node scripts/regenerate-detector-snapshots.js
 */
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ci = process.env.CI;
if (ci !== undefined && ci !== '' && ci !== 'false' && ci !== '0') {
  console.error('regenerate-detector-snapshots: refusing to run under CI (CI is set). Regenerate locally and explain the change in the PR.');
  process.exit(1);
}

const test = path.join(__dirname, '..', 'detector', 'patterns.test.js');
const r = spawnSync(process.execPath, [test], {
  env: { ...process.env, REGENERATE_DETECTOR_SNAPSHOTS: '1' },
  stdio: 'inherit',
});
if (r.error) throw r.error;
process.exit(r.status === null ? 1 : r.status);
