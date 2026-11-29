/**
 * Committed snapshots of whole analyzeText() results (#351, #481, #530).
 *
 * detector/patterns.test.js compares the #351 and #481 corpora against
 * detector/fixtures/differential-snapshots.json, so that coverage needs no
 * git history and runs in shallow CI clones. Each entry is the full result,
 * with object keys sorted so the file is stable; numbers are kept as the
 * detector emits them.
 *
 * REGENERATE_DETECTOR_SNAPSHOTS=1 rewrites the file instead of checking it
 * (scripts/regenerate-detector-snapshots.js sets it). Regenerating is a
 * deliberate change that the PR must explain. It is refused whenever CI is
 * set, before the file is read or written: an inherited variable must
 * never let CI accept a changed baseline.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

// A copy of `value` with every object's keys in sorted order.
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}

// JSON drops a property whose value is undefined and writes NaN and
// Infinity as null, so a snapshot could not tell a missing field from one
// set to undefined. Encode those values explicitly before comparing.
const escapedLiterals = new WeakSet();
function encodeUnrepresentable(key, value) {
  if (value === undefined) return { $undefined: true };
  if (typeof value === 'number' && !Number.isFinite(value)) return { $number: String(value) };
  // A real object that already uses one of these marker keys is wrapped,
  // so it can never be read as a marker.
  if (value && typeof value === 'object' && !Array.isArray(value) && !escapedLiterals.has(value)
    && ['$undefined', '$number', '$literal'].some((k) => Object.prototype.hasOwnProperty.call(value, k))) {
    const copy = Object.assign({}, value);
    escapedLiterals.add(copy);
    return { $literal: copy };
  }
  return value;
}

// The text of a snapshot file: groups and entries sorted, one entry a line.
function formatSnapshots(snapshots) {
  const groups = Object.keys(snapshots).sort().map((group) => `  ${JSON.stringify(group)}: {\n`
    + Object.keys(snapshots[group]).sort()
      .map((key) => `    ${JSON.stringify(key)}: ${JSON.stringify(snapshots[group][key])}`).join(',\n')
    + '\n  }');
  return `{\n${groups.join(',\n')}\n}\n`;
}

// `env` is process.env or a stand-in (the CI-refusal test passes its own).
function createSnapshotChecker(file, env) {
  const requested = env.REGENERATE_DETECTOR_SNAPSHOTS === '1';
  const underCi = env.CI !== undefined && env.CI !== '' && env.CI !== 'false' && env.CI !== '0';
  const regenerate = requested && !underCi;
  const refusedUnderCi = requested && underCi;
  const snapshots = regenerate ? {} : JSON.parse(fs.readFileSync(file, 'utf8'));
  const used = {};
  return {
    regenerate,
    refusedUnderCi,
    // The entry's key when `result` differs from its snapshot or has none,
    // else null, so a test can list every mismatch at once.
    check(group, name, sourceMode, result) {
      const key = `${name} (${sourceMode})`;
      (used[group] = used[group] || new Set()).add(key);
      const view = sortKeys(JSON.parse(JSON.stringify(result, encodeUnrepresentable)));
      if (regenerate) {
        (snapshots[group] = snapshots[group] || {})[key] = view;
        return null;
      }
      const want = snapshots[group] && snapshots[group][key];
      return want !== undefined && JSON.stringify(view) === JSON.stringify(want) ? null : key;
    },
    // Stored entries no check() call asked for.
    unchecked() {
      const stale = [];
      for (const group of Object.keys(snapshots)) {
        for (const key of Object.keys(snapshots[group])) {
          if (!(used[group] && used[group].has(key))) stale.push(`${group}: ${key}`);
        }
      }
      return stale;
    },
    write() {
      if (!regenerate) throw new Error('snapshots are written only in regenerate mode, never under CI');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, formatSnapshots(snapshots));
    },
  };
}

module.exports = { createSnapshotChecker, formatSnapshots, sortKeys, encodeUnrepresentable };
