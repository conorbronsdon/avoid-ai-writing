/**
 * Avoid AI Writing — CATEGORIES.md anti-drift contract test
 *
 * CATEGORIES.md is the map between SKILL.md rules and detector `type`s. A map
 * that nothing checks rots — so this test makes the contract executable:
 *
 *   - every detector `type` (TYPE_LABELS key) must be documented in CATEGORIES.md
 *   - every detector `type` referenced in the CATEGORIES.md tables must be real
 *
 * Add a detector type without documenting it → this fails. Rename/remove a type
 * and leave a stale row → this fails. Dependency-free; runs on node >= 18.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AIDetector = require('./patterns.js');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

const typeKeys = Object.keys(AIDetector.TYPE_LABELS);
const md = fs.readFileSync(path.join(__dirname, 'CATEGORIES.md'), 'utf8');

// Type tokens claimed in the first column of any table row, excluding the
// literal header token `type` and markdown separators. A stray mention in
// prose doesn't count — a type has to land in an actual mapping-table row.
const tableTypes = new Set();
for (const line of md.split('\n')) {
  if (!line.startsWith('|')) continue;
  const firstCell = line.split('|')[1] || '';
  if (/^[\s:-]+$/.test(firstCell)) continue; // separator row
  for (const m of firstCell.matchAll(/`([a-z0-9][a-z0-9-]*)`/g)) {
    if (m[1] !== 'type') tableTypes.add(m[1]);
  }
}

console.log('CATEGORIES.md anti-drift contract');
console.log(`  (${typeKeys.length} detector types, ${tableTypes.size} documented in tables)`);

test('every detector type is documented in a CATEGORIES.md table', () => {
  const missing = typeKeys.filter((k) => !tableTypes.has(k));
  assert.deepEqual(
    missing,
    [],
    `detector types missing from CATEGORIES.md tables: ${missing.join(', ')}`
  );
});

test('every type referenced in the tables is a real detector type', () => {
  const keySet = new Set(typeKeys);
  const stale = [...tableTypes].filter((t) => !keySet.has(t));
  assert.deepEqual(
    stale,
    [],
    `CATEGORIES.md references types that no longer exist: ${stale.join(', ')}`
  );
});

// #242 establishes a ratchet without taking the newcomer fixtures from #213
// or the phrase-level false-positive follow-ups. This is a name-presence guard,
// not proof of assertions or runtime coverage. Remove an exception when its
// fixture lands; new types must never be added to this historical list.
const LEGACY_UNCOVERED_TYPES = [
];

test('every detector type has a named fixture or an explicit legacy gap', () => {
  const fixtures = fs.readFileSync(path.join(__dirname, 'patterns.test.js'), 'utf8');
  const missing = typeKeys.filter(type =>
    !fixtures.includes(`'${type}'`) && !fixtures.includes(`"${type}"`)
  ).sort();
  assert.deepEqual(missing, LEGACY_UNCOVERED_TYPES,
    'Fixture coverage changed: add a fixture for a new/missing type, or remove ' +
    'a legacy exception whose fixture has landed. Do not expand the exception list.');
});

// The engine's `type` total is a DERIVED fact: the true value is
// TYPE_LABELS.length, and every sentence that states a number is a copy of it.
// Copies rot. The README sat at 45 through the two releases that took the real
// total to 47, because nothing compared the prose to the code. This test has
// the true value in hand already, so it is the cheapest place to compare.
//
// Each site is a file plus a regex with ONE capture group around the number.
// A regex that stops matching FAILS rather than passing: a reworded sentence
// has to re-register here instead of silently dropping its own guard. That is
// the same rule scripts/check-pattern-count.sh applies to its README bullets.
//
// Do not add a site that floors or approximates the number ("40+ categories").
// A floored number is a looser fact and would fail on every release.
const COUNT_SITES = [
  ['../README.md', /engine implements (\d+) `type` categories/],
  ['CATEGORIES.md', /engine exposes (\d+) issue `type`s/],
  ['CATEGORIES.md', /the engine's \*\*(\d+) `type`s\*\*/],
];

// One test per site, so breaking three sites reports three failures rather
// than aborting on the first.
for (const [rel, regex] of COUNT_SITES) {
  test(`${rel} states the engine type total, and it matches TYPE_LABELS (${regex.source.slice(0, 28)}…)`, () => {
    const text = fs.readFileSync(path.join(__dirname, rel), 'utf8');
    const matches = [...text.matchAll(new RegExp(regex.source, 'g'))];
    assert.ok(
      matches.length,
      `${rel}: ${regex} no longer matches — the sentence was reworded or ` +
        'removed. Re-point COUNT_SITES in this file at the new wording, or ' +
        'drop the entry only if the number is gone from that file entirely.'
    );
    // Deliberately NOT asserting the regex matches exactly once. This repo
    // records corrections by quoting the superseded wording (see the 3.22.0
    // CHANGELOG entry), so a quoted historical number is an expected, correct
    // thing to find in a guarded file — and README.md's live statement is
    // itself inside a blockquote, so filtering quotes out removes the site.
    // A uniqueness assert therefore reddens a repo with no drift in it, which
    // is worse than the hole it closes: each regex is anchored on distinctive
    // backtick-and-bold syntax, and the value assertion below is the real
    // check. Keep new sites specific enough that the first match is the live
    // one.
    assert.equal(
      Number(matches[0][1]),
      typeKeys.length,
      `${rel} (${regex.source}) says ${matches[0][1]} detector types, ` +
        `TYPE_LABELS has ${typeKeys.length}`
    );
  });
}

// The README's "Severity and P-tiers" table is the public map of which `type`
// emits which severity, and a map nothing checks rots in both directions: add
// a type and the table silently omits it; rename one and the table keeps a
// dead name. The third column lists the types themselves, sometimes more than
// once with a parenthetical reason (e.g. `normalization-flag` (roleplay
// markers)), so this is a name-presence contract only — it does not assert
// which severity row a type sits in.
const SEVERITY_HEADING = '### Severity and P-tiers';

// Backticked type names in the third column of the severity table, with
// parenthetical annotations ignored. Returns a Set, so a type that emits two
// severities counts once.
function severityTableTypes(readme) {
  const lines = readme.split('\n');
  const start = lines.findIndex((line) => line.trim() === SEVERITY_HEADING);
  assert.notEqual(
    start,
    -1,
    `detector/README.md: heading "${SEVERITY_HEADING}" not found`
  );

  // The table lives inside this section: stop at the next heading of the same
  // or a higher level so a later table's types cannot satisfy this contract.
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,3}(\s|$)/.test(lines[i])) {
      end = i;
      break;
    }
  }

  const types = new Set();
  for (const line of lines.slice(start + 1, end)) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|');
    if (cells.length < 5) continue; // not a full three-column row
    if (/^[\s:-]+$/.test(cells[1])) continue; // separator row
    if (/`?severity`?/i.test(cells[1])) continue; // header row
    const typeCell = cells[3] || '';
    for (const m of typeCell.replace(/\([^)]*\)/g, '').matchAll(/`([^`]+)`/g)) {
      types.add(m[1].trim());
    }
  }
  return types;
}

test('the README severity table names every detector type', () => {
  const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
  const documented = severityTableTypes(readme);

  assert.ok(
    documented.size > 0,
    `detector/README.md: no backticked types parsed from the third column of the ` +
      `"${SEVERITY_HEADING}" table — the table moved or changed shape`
  );

  const keySet = new Set(typeKeys);
  const missing = typeKeys.filter((t) => !documented.has(t)).sort();
  assert.deepEqual(
    missing,
    [],
    `detector types missing from the README severity table: ${missing.join(', ')}`
  );
  const stale = [...documented].filter((t) => !keySet.has(t)).sort();
  assert.deepEqual(
    stale,
    [],
    `README severity table names types that no longer exist: ${stale.join(', ')}`
  );
});

if (failed > 0) {
  console.error(`\n${failed} contract check(s) failed.`);
  process.exit(1);
}
console.log('\nCATEGORIES.md contract holds.');
