/**
 * Avoid AI Writing — CATEGORIES.md anti-drift contract test
 *
 * CATEGORIES.md is the map between SKILL.md rules and detector `type`s. A map
 * that nothing checks rots — so this test makes the contract executable:
 *
 *   - every detector `type` (TYPE_LABELS key) must be documented in CATEGORIES.md
 *   - every detector `type` referenced in the CATEGORIES.md tables must be real
 *   - every `###` heading in references/patterns.md is mapped (section D1) or
 *     excluded with a reason (D4), every tolerance-matrix row is mapped (D2),
 *     and every editorial card's detector types match D3 (#206)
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

// Type tokens claimed in the first column of any table row in sections A to
// C, excluding the literal header token `type` and markdown separators. A
// stray mention in prose doesn't count — a type has to land in an actual
// mapping-table row. Section D's tables key on headings and editorial IDs and
// are checked by checkCatalogCoverage() below.
const sectionD = md.search(/^## D\./m);
const tableTypes = new Set();
for (const line of (sectionD === -1 ? md : md.slice(0, sectionD)).split('\n')) {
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

// The list is empty and must stay empty. This is a name-presence guard that
// every detector type appears in patterns.test.js — not proof that a fixture
// asserts anything. New types must never be added to this historical list.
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

// ── Catalog coverage (#206) ──────────────────────────────────────────
// CATEGORIES.md section D is the single mapping source between the catalog
// in references/patterns.md and the detector. checkCatalogCoverage() takes
// the three file texts and returns a list of errors, so the controls below
// can run it on mutated copies: each one breaks the mapping in one way and
// must produce an error naming what broke.

const normalize = (text) => text.replace(/\r\n?/g, '\n');
const backticked = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
// Text in a list cell outside its backticked items and commas. A list cell
// holds only backticked items, so any leftover is an error (a plain-text
// type would otherwise be dropped silently).
const strayText = (cell) => (cell || '').replace(/`[^`]+`/g, '').replace(/[,\s]/g, '');
// A list cell is empty or backticked items joined by ", ". Without the comma,
// adjacent spans render as one code span on GitHub.
const badSeparators = (cell) => !/^(?:`[^`]+`(?:, `[^`]+`)*)?$/.test((cell || '').trim());

// The first Markdown table after `startRe`, before the next heading: a
// header row, a separator row of the same width directly under it, then
// contiguous body rows. A row starts with a pipe after up to three spaces,
// as GitHub renders it, and ends with a pipe; cells split on unescaped pipes.
// With `columns`, the header must have exactly those labels, in order, and
// every body row the same number of cells.
// Returns null when `startRe` is not found, { error } when the table is
// broken, and otherwise { rows } without the first two.
function tableAfter(text, startRe, columns) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => startRe.test(line));
  if (start === -1) return null;
  let end = lines.findIndex((line, i) => i > start && (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line) || boundaryAt(lines, i) > start));
  if (end === -1) end = lines.length;
  const body = lines.slice(start + 1, end);
  const isRow = (line) => /^ {0,3}\|/.test(line);
  const first = body.findIndex(isRow);
  if (first === -1) return { rows: [] };
  let last = first;
  while (last + 1 < body.length && isRow(body[last + 1])) last += 1;
  if (body.slice(last + 1).some(isRow)) {
    return { error: 'is split by a non-table line between its rows' };
  }
  // GitHub keeps reading table rows until a blank line, so a line right
  // after the last piped row (with or without a leading pipe) is a row too.
  const next = body[last + 1];
  if (next !== undefined && next.trim() !== '') {
    return { error: `has a row without a leading pipe: "${next.slice(0, 40)}"` };
  }
  const raw = body.slice(first, last + 1).map((line) => line.trimStart());
  const open = raw.find((line) => !/(?<!\\)\|\s*$/.test(line));
  if (open) return { error: `has text after the final pipe of "${open.slice(0, 40)}"` };
  const rows = raw.map((line) => line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim()));
  const [header, separator] = rows;
  const isSeparator = separator && separator.length > 0
    && separator.length === header.length
    && separator.every((cell) => /^:?-+:?$/.test(cell));
  if (!isSeparator) return { error: 'does not open with a header row and a separator row' };
  if (columns !== undefined && header.length !== columns.length) {
    return { error: `has ${header.length} columns; it needs ${columns.length}` };
  }
  if (columns !== undefined && header.some((label, k) => label !== columns[k])) {
    return { error: `has columns [${header.join(' | ')}]; they must be [${columns.join(' | ')}]` };
  }
  const uneven = rows.slice(2).find((row) => row.length !== header.length);
  if (uneven) return { error: `row "${uneven[0]}" has ${uneven.length} cells; the header has ${header.length}` };
  return { rows: rows.slice(2) };
}

// The text of the `## ` section whose heading matches `re`, up to the next
// `## ` heading, or '' when there is none.
// A level-one or level-two heading ends a section (#484): an ATX "#" or
// "##" line with up to three spaces of indent, with or without text, or a
// Setext underline ("===" or "---") under paragraph text. One pass in
// document order tracks the paragraph a line could close: blank lines,
// headings and thematic breaks end it; a list item or quote starts a
// container whose lazy lines an underline cannot close; a delimiter row
// under it makes it a table until the next blank line; a first line
// indented four columns is indented code. A heading inside a list item
// ("- Example", a blank line, "  # Sample title") is not a boundary: the pass
// keeps the content column of each open item, and a line indented to an
// item's column, or a lazy paragraph line, stays inside it (#502).
// scripts/check-pattern-count.sh runs the same state machine.
const ATX_BOUNDARY_RE = /^ {0,3}#{1,2}(?:[ \t]|$)/;
const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const SETEXT_UNDERLINE_RE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const THEMATIC_BREAK_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const TABLE_DELIMITER_RE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const CONTAINER_START_RE = /^ {0,3}(?:>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$))/;
const LIST_MARKER_RE = /^( {0,3}(?:[-*+]|\d{1,9}[.)]))([ \t]*)(.*)$/s;
const FENCE_START_RE = /^ {0,3}(?:`{3,}|~{3,})/;
// The start of an HTML block that can interrupt a paragraph (CommonMark
// types 1 to 6), so it is never a lazy continuation line.
const HTML_INTERRUPT_RE = new RegExp('^ {0,3}(?:<(?:script|pre|style|textarea)(?:[ \\t>]|$)|<!--|<\\?|<![a-z]|<!\\[CDATA\\['
  + '|</?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt'
  + '|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu'
  + '|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr'
  + '|track|ul)(?:[ \\t>]|/>|$))', 'i');
// Columns taken by `prefix`, with tabs stopping every 4 columns.
function columnWidth(prefix) {
  let width = 0;
  for (const ch of prefix) width += ch === '\t' ? 4 - (width % 4) : 1;
  return width;
}
// The column a list item's content starts at: after the marker and the
// spaces that follow it, or one column after the marker when nothing or
// more than 4 columns of space follow it.
function itemContentColumn(line) {
  const [, marker, spaces, rest] = LIST_MARKER_RE.exec(line);
  const markerEnd = columnWidth(marker);
  const content = columnWidth(marker + spaces);
  return rest === '' || content - markerEnd > 4 ? markerEnd + 1 : content;
}
// Whether `text`, the content of a list item or block quote, starts a
// paragraph that a later lazy line could continue. A quote or a list marker
// is looked through to the content it holds.
function startsParagraph(text) {
  if (/^[ \t]*$/.test(text) || /^(?: {0,3}\t| {4})/.test(text)) return false;
  if (ATX_HEADING_RE.test(text) || THEMATIC_BREAK_RE.test(text) || FENCE_START_RE.test(text)
    || HTML_INTERRUPT_RE.test(text)) return false;
  const quote = /^ {0,3}> ?/.exec(text);
  if (quote) return startsParagraph(text.slice(quote[0].length));
  if (CONTAINER_START_RE.test(text)) {
    const [, marker, spaces, rest] = LIST_MARKER_RE.exec(text);
    return rest !== '' && columnWidth(marker + spaces) - columnWidth(marker) <= 4 && startsParagraph(rest);
  }
  return true;
}
// Whether a list item or quote opened by `line` may interrupt a paragraph.
// CommonMark lets a list item do that only when it is a bullet or starts at
// 1, and is not empty.
function canInterrupt(line) {
  if (/^ {0,3}>/.test(line)) return true;
  const [, marker, , rest] = LIST_MARKER_RE.exec(line);
  return rest !== '' && (/[-*+]$/.test(marker) || Number(marker.trim().slice(0, -1)) === 1);
}
const boundaryCache = new WeakMap();
// For each line, the index where the level-one or level-two heading that
// ends on it starts (the text line of a Setext heading), or -1.
function levelTwoBoundaries(lines) {
  if (boundaryCache.has(lines)) return boundaryCache.get(lines);
  const out = new Array(lines.length).fill(-1);
  let para = 0;
  let setextOk = true;
  let table = false;
  // Content columns of the open list items, outermost first, and whether the
  // previous line was paragraph text (an item's first line counts).
  const items = [];
  let prose = false;
  const { openers, hidden } = blockOpeners.get(lines.join('\n')) || {};
  lines.forEach((line, i) => {
    // A line inside a comment that opened on an earlier line is not a blank
    // line: the paragraph around the comment goes on, as in the count script.
    if (hidden && hidden[i]) { para = 0; setextOk = true; table = false; return; }
    if (/^[ \t]*$/.test(line)) {
      // A fence or comment that blankFencedLines() hid still starts a block,
      // so it closes the items whose content it starts left of.
      const opener = openers && openers[i];
      if (opener !== undefined) while (items.length > 0 && opener < items[items.length - 1]) items.pop();
      para = 0; setextOk = true; table = false; prose = false; return;
    }
    // A line indented less than an item's content closes it, unless it is
    // a lazy line continuing that item's paragraph.
    const lazy = prose && !ATX_HEADING_RE.test(line) && !SETEXT_UNDERLINE_RE.test(line)
      && !THEMATIC_BREAK_RE.test(line) && !CONTAINER_START_RE.test(line) && !HTML_INTERRUPT_RE.test(line);
    const indent = columnWidth(/^[ \t]*/.exec(line)[0]);
    // A marker that may not interrupt the paragraph it would otherwise continue
    // is paragraph text (#579 review).
    const continues = (para > 0 || prose) && (items.length === 0 || indent >= items[items.length - 1])
      && CONTAINER_START_RE.test(line) && !canInterrupt(line);
    while (items.length > 0 && indent < items[items.length - 1] && !lazy) items.pop();
    const inItem = items.length > 0;
    prose = false;
    // An ATX heading ends a table as well as a paragraph.
    if (ATX_BOUNDARY_RE.test(line)) { if (!inItem) out[i] = i; para = 0; setextOk = true; table = false; return; }
    if (ATX_HEADING_RE.test(line)) { para = 0; setextOk = true; table = false; return; }
    if (table) return;
    if (SETEXT_UNDERLINE_RE.test(line) && para > 0 && setextOk) { if (!inItem) out[i] = i - para; para = 0; return; }
    if (SETEXT_UNDERLINE_RE.test(line) || THEMATIC_BREAK_RE.test(line)) {
      para = 0; setextOk = true; return;
    }
    if (para > 0 && line.includes('|') && TABLE_DELIMITER_RE.test(line)) { table = true; return; }
    if (CONTAINER_START_RE.test(line) && !continues) {
      if (LIST_MARKER_RE.test(line) && !/^ {0,3}>/.test(line)) {
        items.push(itemContentColumn(line));
        prose = startsParagraph(line.trimStart());
      } else {
        prose = startsParagraph(line);
      }
      para = 0; setextOk = false; return;
    }
    // Four columns of indent, a tab reaching the next stop of four.
    if (para === 0 && /^(?: {0,3}\t| {4})/.test(line)) return;
    para += 1;
    prose = true;
  });
  boundaryCache.set(lines, out);
  return out;
}
const boundaryAt = (lines, i) => levelTwoBoundaries(lines)[i];

// The text of the section whose heading line matches `re`, up to the next
// level-one or level-two heading, or '' when there is none.
function sectionText(text, re) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => re.test(line));
  if (start === -1) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const b = boundaryAt(lines, i);
    if (b !== -1 && b > start) { end = b; break; }
  }
  return lines.slice(start, end).join('\n');
}

// `###` headings (not `####`), each marked as a detection category or not
// by the rule scripts/check-pattern-count.sh uses for the README count: under
// "## What to remove or fix", minus the two writer-side tests and the
// rewrite-vs-patch procedure. D1 must hold exactly the detection headings.
const WRITER_SIDE = [/\(structure test\)/, /\(content test\)/, /^When to rewrite from scratch/];
function catalogHeadings(patterns) {
  const out = [];
  let inCatalog = false;
  const lines = patterns.split('\n');
  for (const [i, line] of lines.entries()) {
    // Same boundary as scripts/check-pattern-count.sh: the catalog starts at
    // a "## " heading that starts with "What to remove or fix" and ends at
    // the next level-one or level-two heading of any form.
    if (boundaryAt(lines, i) !== -1) inCatalog = /^ {0,3}##[ \t]+What to remove or fix/.test(line);
    const m = line.match(/^ {0,3}###[ \t]+(.+?)\s*$/);
    if (m) out.push({ name: m[1], detection: inCatalog && !WRITER_SIDE.some((re) => re.test(m[1])) });
  }
  return out;
}

// A card or Detector-types label in bold with its colon inside the bold or
// right after it, spaces allowed before the colon (#484). Only the
// colon-inside form is valid; the others are reported. Bold prose that
// starts with the label words but has no colon there is not a label, and
// for Detector types the bold must end right after the colon, so
// "**Detector types: a guide**" is prose too.
const CARD_LABEL_RE = /^ {0,3}\*\*[ \t]*Editorial decision card[ \t]*(?::|\*\*[ \t]*:)/;
const CARD_RE = /^ {0,3}\*\*Editorial decision card: `([^`]*)`\*\*/;
const TYPES_LABEL_RE = /^ {0,3}\*\*[ \t]*Detector types[ \t]*(?::[ \t]*\*\*|\*\*[ \t]*:)/;
const TYPES_RE = /^ {0,3}\*\*Detector types:\*\*/;

// Editorial cards with the `###` heading they sit under and the types their
// **Detector types:** line names. "none (...)" names no type, even when the
// parenthetical mentions one.
function editorialCards(patterns) {
  const cards = [];
  let heading = null;
  const lines = patterns.split('\n');
  lines.forEach((line, i) => {
    const h = line.match(/^ {0,3}###[ \t]+(.+?)\s*$/);
    if (h) heading = h[1];
    else if (boundaryAt(lines, i) !== -1) heading = null;
    // 3. Recognize any card declaration, then check its ID, so a mistyped ID
    // is reported instead of the card being skipped.
    if (!CARD_LABEL_RE.test(line)) return;
    const c = line.match(CARD_RE);
    if (!c) {
      cards.push({ id: (line.match(/`([^`]*)`/) || [])[1] || line.trim(), heading, types: [], found: true,
        malformed: false, typesLineCount: 1, badForm: line.trim() });
      return;
    }
    if (!/^ec-[a-z-]+$/.test(c[1])) {
      cards.push({ id: c[1], heading, types: [], found: true, malformed: false, typesLineCount: 1, badId: true });
      return;
    }
    // The card's body runs to the next card or heading. It must hold exactly
    // one **Detector types:** line; a second one could contradict the first.
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const b = boundaryAt(lines, j);
      if (/^ {0,3}#{2,3}[ \t]/.test(lines[j]) || CARD_LABEL_RE.test(lines[j])) { end = j; break; }
      if (b !== -1) { end = Math.max(b, i + 1); break; }
    }
    // Indented up to three spaces, the line still renders as a paragraph.
    const typesLines = lines.slice(i + 1, end).filter((l) => TYPES_LABEL_RE.test(l));
    const typesLine = typesLines[0] || '';
    const misplacedColon = !!typesLine && !TYPES_RE.test(typesLine);
    const value = misplacedColon ? '' : typesLine.replace(TYPES_RE, '').trim();
    // Either "none" or a comma-separated list of backticked types, each
    // optionally followed by a parenthetical note and a final period.
    const none = /^none(?:\s*\([^)]*\))?\.?$/.test(value);
    const list = value.match(/^((?:`[^`]+`)(?:,\s*`[^`]+`)*)(?:\s*\([^)]*\))?\.?$/);
    cards.push({
      id: c[1], heading, types: list ? backticked(list[1]) : [], found: !!typesLine,
      malformed: misplacedColon || (!!typesLine && !none && !list), typesLineCount: typesLines.length,
    });
  });
  return cards;
}

// Membership equality: same distinct types, ignoring order. Repeats are
// reported separately, so [tier1, tier1] never stands in for [tier1, tier2].
const sameSet = (a, b) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((t) => y.has(t));
};
const repeats = (list) => list.filter((t, i) => list.indexOf(t) !== i);

// Text with fenced code lines and HTML comments blanked (line count kept),
// so a heading, table or card quoted in a fence or hidden in a comment is not
// read as part of the mapping. scripts/check-pattern-count.sh skips the same
// two constructs when it counts catalog headings.
// For each text blankFencedLines() returns, by line number: `openers`, the
// indent of every line it blanked that opened a fence or an HTML comment, and
// `hidden`, the lines inside a comment that opened on an earlier line.
// levelTwoBoundaries() reads both: an opener still ends the list items it
// starts left of, and a hidden line does not end a paragraph.
const blockOpeners = new Map();

function blankFencedLines(text) {
  // One pass in document order, the same order scripts/check-pattern-count.sh
  // uses: an open fence or comment hides its lines first, so a fence marker
  // inside a comment opens nothing, and a comment marker inside a fence
  // opens nothing. Inline comments become spaces, so a heading or table row
  // written after one on the same line is indented past where it would
  // render (the line is an HTML block); an unclosed comment hides the rest
  // of its line and the lines after it, up to a line holding "-->".
  let fence = null;
  let inComment = false;
  const openers = [];
  const hidden = [];
  const out = text.split('\n').map((line, i) => {
    if (fence) {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return '';
    }
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      hidden[i] = true;
      return '';
    }
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) {
      fence = f[1];
      openers[i] = columnWidth(/^[ \t]*/.exec(line)[0]);
      return '';
    }
    let out = line;
    for (let at = out.indexOf('<!--'); at !== -1; at = out.indexOf('<!--')) {
      const close = out.indexOf('-->', at + 4);
      // Right after a heading marker or a run of underline or break
      // characters ("###<!-- x -->Title", "---<!-- x -->"), the comment is
      // filled with "x" rather than spaces: the line renders as paragraph
      // text, and spaces there would make it a heading, an underline or a
      // break (#484). A comment left open there leaves an "x" too.
      const fill = /^ {0,3}(?:#{1,6}|[-=*_][-=*_ \t]*)$/.test(out.slice(0, at)) ? 'x' : ' ';
      if (close === -1) { out = out.slice(0, at) + (fill === 'x' ? 'x' : ''); inComment = true; break; }
      out = out.slice(0, at) + fill.repeat(close + 3 - at) + out.slice(close + 3);
    }
    if (/^[ \t]*$/.test(out) && !/^[ \t]*$/.test(line)) openers[i] = columnWidth(/^[ \t]*/.exec(line)[0]);
    return out;
  }).join('\n');
  blockOpeners.set(out, { openers, hidden });
  return out;
}

// The header labels of D1 to D4. A swapped label would show a column under
// the wrong name.
const D_COLUMNS = {
  D1: ['references/patterns.md heading', 'Editorial IDs', 'Detector types', 'Status'],
  D2: ['Tolerance-matrix rule', 'references/patterns.md headings', 'Alias reason'],
  D3: ['Editorial ID', 'Detector types'],
  D4: ['references/patterns.md heading', 'Reason'],
};

// The tolerance matrix's labels: the rule column, then one per profile.
const MATRIX_COLUMNS = ['Rule', 'linkedin', 'blog', 'technical-blog', 'investor-email', 'docs', 'casual'];

// 4. A comment inside a table row would be blanked before its cells are
// split, hiding any pipe it holds; GitHub splits on that pipe. Such rows
// are reported instead of read.
const commentedRows = (text) => text.split('\n').filter((line) => /^ {0,3}\|/.test(line) && line.includes('<!--'));

function checkCatalogCoverage(patternsText, categoriesText, readmeText) {
  const patterns = blankFencedLines(normalize(patternsText));
  const categories = blankFencedLines(normalize(categoriesText));
  const errors = [];
  for (const [file, text] of [['references/patterns.md', patternsText], ['CATEGORIES.md', categoriesText]]) {
    for (const row of commentedRows(normalize(text))) {
      errors.push(`${file} has an HTML comment inside a table row: "${row.slice(0, 60)}"`);
    }
  }
  const keySet = new Set(typeKeys);

  // D1 to D4 are read only inside "## D.", so a same-named table elsewhere
  // in the file cannot stand in for them.
  const sectionD = sectionText(categories, /^ {0,3}##[ \t]+D\./);
  if (!sectionD) errors.push('CATEGORIES.md has no "## D." section');
  for (const name of ['D1', 'D2', 'D3', 'D4']) {
    const count = (sectionD.match(new RegExp(`^ {0,3}###[ \\t]+${name}\\.`, 'gm')) || []).length;
    if (count > 1) errors.push(`CATEGORIES.md section D has ${count} "### ${name}." headings`);
  }
  const load = (where, text, re, columns) => {
    const table = tableAfter(text, re, columns);
    if (!table) errors.push(`${where} is missing`);
    else if (table.error) errors.push(`${where} ${table.error}`);
    else if (!table.rows.length) errors.push(`${where} is empty`);
    return table && !table.error ? table.rows : [];
  };
  const d1 = load('CATEGORIES.md section D1', sectionD, /^### D1\./, D_COLUMNS.D1);
  const d2 = load('CATEGORIES.md section D2', sectionD, /^### D2\./, D_COLUMNS.D2);
  const d3 = load('CATEGORIES.md section D3', sectionD, /^### D3\./, D_COLUMNS.D3);
  const d4 = load('CATEGORIES.md section D4', sectionD, /^### D4\./, D_COLUMNS.D4);
  // The matrix is the rule column plus one column per context profile.
  const matrix = load('the references/patterns.md tolerance matrix', patterns, /^### Tolerance matrix\s*$/, MATRIX_COLUMNS);
  if (errors.length) return errors;

  const headings = catalogHeadings(patterns);
  const headingNames = new Set(headings.map((h) => h.name));
  for (const dup of repeats(headings.map((h) => h.name))) errors.push(`references/patterns.md has two ### headings named "${dup}"`);

  // D1: one row per detection heading.
  const mapped = new Map();
  for (const [heading, ids, types, status] of d1) {
    if (mapped.has(heading)) errors.push(`D1 lists "${heading}" twice`);
    const row = { ids: backticked(ids || ''), types: backticked(types || ''), status };
    mapped.set(heading, row);
    if (!headingNames.has(heading)) errors.push(`D1 row "${heading}" matches no ### heading in references/patterns.md`);
    else if (!headings.find((h) => h.name === heading).detection) errors.push(`D1 row "${heading}" is not a detection heading; exclude it in D4`);
    for (const type of row.types) {
      if (!keySet.has(type)) errors.push(`D1 row "${heading}" names unknown detector type \`${type}\``);
    }
    for (const dup of repeats(row.types)) errors.push(`D1 row "${heading}" lists \`${dup}\` twice`);
    if (strayText(types)) errors.push(`D1 row "${heading}" has unbackticked text in its types cell: "${strayText(types)}"`);
    else if (badSeparators(types)) errors.push(`D1 row "${heading}" types cell must separate items with ", ": "${types}"`);
    if (strayText(ids)) errors.push(`D1 row "${heading}" has unbackticked text in its editorial IDs cell: "${strayText(ids)}"`);
    else if (badSeparators(ids)) errors.push(`D1 row "${heading}" editorial IDs cell must separate items with ", ": "${ids}"`);
    for (const dup of repeats(row.ids)) errors.push(`D1 row "${heading}" lists ${dup} twice`);
    if (!['detector', 'judgment'].includes(status)) errors.push(`D1 row "${heading}" has unknown status "${status}"`);
    else if ((status === 'judgment') !== (row.types.length === 0)) {
      errors.push(`D1 row "${heading}": status "${status}" does not match its ${row.types.length} detector type(s)`);
    }
  }

  // D4: exclusions, each with a reason.
  const excluded = new Map();
  for (const [heading, reason] of d4) {
    if (excluded.has(heading)) errors.push(`D4 lists "${heading}" twice`);
    excluded.set(heading, reason);
    if (!headingNames.has(heading)) errors.push(`D4 row "${heading}" matches no ### heading in references/patterns.md`);
    else if (headings.find((h) => h.name === heading).detection) errors.push(`D4 excludes detection heading "${heading}"; map it in D1`);
    if (!reason) errors.push(`D4 exclusion "${heading}" has no reason`);
    if (mapped.has(heading)) errors.push(`"${heading}" is both mapped (D1) and excluded (D4)`);
  }

  // Every ### heading is mapped or excluded.
  for (const { name } of headings) {
    if (!mapped.has(name) && !excluded.has(name)) {
      errors.push(`references/patterns.md heading "${name}" is neither mapped in D1 nor excluded in D4`);
    }
  }

  // The mapped detection headings are the README's pattern categories.
  const readmeCount = Number((normalize(readmeText).match(/\*\*(\d+) pattern categories\*\*/) || [])[1]);
  const detectionMapped = headings.filter((h) => h.detection && mapped.has(h.name)).length;
  if (detectionMapped !== readmeCount) {
    errors.push(`D1 maps ${detectionMapped} detection headings; README states ${readmeCount} pattern categories`);
  }

  // Types: every engine type belongs to a heading or is detector-only (B),
  // and every section A type is placed on a heading.
  const sectionOf = (re) => {
    const start = categories.search(re);
    if (start === -1) return '';
    const rest = categories.slice(start + 1);
    const end = rest.search(/^ {0,3}##[ \t]/m);
    return end === -1 ? rest : rest.slice(0, end);
  };
  const firstColumnTypes = (section) => new Set(section.split('\n')
    .filter((l) => l.startsWith('|'))
    .flatMap((l) => backticked(l.split(/(?<!\\)\|/)[1] || ''))
    .filter((t) => keySet.has(t)));
  const sectionA = firstColumnTypes(sectionText(categories, /^ {0,3}##[ \t]+A\./));
  // 3. Section B's rows exempt types from the D1 check, so they count only
  // when section B is a real table (header row and separator, contiguous).
  const tableB = tableAfter(sectionText(categories, /^ {0,3}##[ \t]+B\./), /^ {0,3}##[ \t]+B\./);
  if (!tableB) errors.push('CATEGORIES.md has no "## B." section');
  else if (tableB.error) errors.push(`CATEGORIES.md section B table ${tableB.error}`);
  const sectionB = new Set(tableB && !tableB.error
    ? tableB.rows.flatMap((row) => backticked(row[0] || '')).filter((t) => keySet.has(t))
    : []);
  const d1Types = new Set([...mapped.values()].flatMap((r) => r.types));
  for (const type of typeKeys) {
    if (!d1Types.has(type) && !sectionB.has(type)) errors.push(`detector type \`${type}\` is on no D1 heading and not detector-only (section B)`);
    if (d1Types.has(type) && sectionB.has(type)) errors.push(`detector-only type \`${type}\` is also mapped to a D1 heading`);
    if (sectionA.has(type) && !d1Types.has(type)) errors.push(`section A type \`${type}\` is on no D1 heading`);
  }

  // D2: one row per tolerance-matrix rule; aliases need a reason.
  const matrixRules = matrix.map((row) => row[0]);
  for (const dup of repeats(matrixRules)) errors.push(`the tolerance matrix has two rows named "${dup}"`);
  const aliased = new Map();
  for (const [rule, targets, reason] of d2) {
    if (aliased.has(rule)) errors.push(`D2 lists "${rule}" twice`);
    const list = (targets || '').split(';').map((t) => t.trim()).filter(Boolean);
    aliased.set(rule, list);
    if (!matrixRules.includes(rule)) errors.push(`D2 row "${rule}" matches no tolerance-matrix row`);
    if (!list.length) errors.push(`D2 row "${rule}" names no heading`);
    for (const target of list) {
      if (!mapped.has(target)) errors.push(`D2 row "${rule}" points at "${target}", which is not a D1 heading`);
    }
    if (!list.includes(rule) && !reason) errors.push(`D2 alias "${rule}" has no reason`);
  }
  for (const rule of matrixRules) {
    if (!aliased.has(rule)) errors.push(`tolerance-matrix row "${rule}" has no D2 mapping`);
  }

  // D3 and the cards: same IDs, same types, listed on the card's heading.
  const cardRows = new Map();
  for (const [idCell, types] of d3) {
    const id = backticked(idCell)[0] || idCell;
    if (backticked(idCell).length !== 1 || strayText(idCell)) errors.push(`D3 key cell "${idCell}" must hold exactly one editorial ID`);
    if (cardRows.has(id)) errors.push(`D3 lists ${id} twice`);
    cardRows.set(id, backticked(types || ''));
    for (const type of cardRows.get(id)) {
      if (!keySet.has(type)) errors.push(`D3 row ${id} names unknown detector type \`${type}\``);
    }
    for (const dup of repeats(cardRows.get(id))) errors.push(`D3 row ${id} lists \`${dup}\` twice`);
    if (strayText(types)) errors.push(`D3 row ${id} has unbackticked text in its types cell: "${strayText(types)}"`);
    else if (badSeparators(types)) errors.push(`D3 row ${id} types cell must separate items with ", ": "${types}"`);
  }
  const cards = editorialCards(patterns);
  const cardIds = new Set(cards.map((c) => c.id));
  for (const dup of repeats(cards.map((c) => c.id))) errors.push(`references/patterns.md has two editorial cards with ID ${dup}`);
  for (const card of cards.filter((c) => c.badForm)) {
    errors.push(`card declaration "${card.badForm.slice(0, 60)}" is not written as **Editorial decision card: \`ec-...\`**`);
  }
  for (const card of cards.filter((c) => c.badId)) {
    errors.push(`editorial card ID "${card.id}" is not lowercase "ec-" plus letters and hyphens`);
  }
  for (const card of cards.filter((c) => !c.badId && !c.badForm)) {
    if (!card.found) errors.push(`card ${card.id} has no **Detector types:** line`);
    if (card.malformed) errors.push(`card ${card.id} has a malformed **Detector types:** line`);
    if (card.typesLineCount > 1) errors.push(`card ${card.id} has ${card.typesLineCount} **Detector types:** lines`);
    for (const dup of repeats(card.types)) errors.push(`card ${card.id} lists \`${dup}\` twice`);
    if (!cardRows.has(card.id)) {
      errors.push(`card ${card.id} has no D3 row`);
    } else if (!sameSet(card.types, cardRows.get(card.id))) {
      errors.push(`card ${card.id} lists [${card.types.join(', ')}] but D3 lists [${cardRows.get(card.id).join(', ')}]`);
    }
    const row = mapped.get(card.heading);
    if (card.heading === null) {
      errors.push(`card ${card.id} is not under a ### heading in its section`);
    } else if (!row || !row.ids.includes(card.id)) {
      errors.push(`card ${card.id} sits under "${card.heading}", but that D1 row does not list it`);
    } else {
      for (const type of cardRows.get(card.id) || []) {
        if (!row.types.includes(type)) errors.push(`card ${card.id} type \`${type}\` is missing from its D1 row "${card.heading}"`);
      }
    }
  }
  for (const id of cardRows.keys()) {
    if (!cardIds.has(id)) errors.push(`D3 row ${id} matches no editorial card`);
  }
  for (const [heading, row] of mapped) {
    for (const id of row.ids) {
      const card = cards.find((c) => c.id === id);
      if (!card) errors.push(`D1 row "${heading}" lists ${id}, which is not an editorial card`);
      else if (card.heading !== heading) errors.push(`D1 row "${heading}" lists ${id}, but the card sits under "${card.heading}"`);
    }
  }
  return errors;
}

const patternsSource = fs.readFileSync(path.join(__dirname, '../references/patterns.md'), 'utf8');
const readmeSource = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');

test('catalog coverage: every ### heading, matrix row and card is mapped in section D', () => {
  assert.deepEqual(checkCatalogCoverage(patternsSource, md, readmeSource), []);
  // The catalog boundary matches scripts/check-pattern-count.sh, which reads
  // any "## " heading that starts with "What to remove or fix".
  const suffixed = normalize(patternsSource).replace(/^## What to remove or fix$/m, '## What to remove or fix (catalog)');
  assert.notEqual(suffixed, normalize(patternsSource), 'control setup: catalog heading not found');
  assert.deepEqual(checkCatalogCoverage(suffixed, md, readmeSource), []);
});

// A minimal synthetic catalog that uses every legitimate mapping shape: a
// type on two headings, a heading with two types, a matrix row on two
// headings, an alias with a reason, and a judgment-only card. The checker
// must accept it; one-to-one mappings are not required.
function syntheticCatalog() {
  const shared = ['tier1', 'tier2', 'uniformity'];
  const detectorOnly = typeKeys.filter((t) => !shared.includes(t));
  const patterns = [
    '## What to remove or fix', '',
    '### Alpha rule', '- Text.', '',
    '**Editorial decision card: `ec-alpha`**', '',
    '**Detector types:** `tier1` (partial).', '',
    '### Beta rule', '- Text.', '',
    '**Editorial decision card: `ec-beta`**', '',
    '**Detector types:** none (judgment only).', '',
    '### Gamma rule', '- Text.', '',
    '## Context profiles', '',
    '### Tolerance matrix', '',
    '| Rule | linkedin | blog | technical-blog | investor-email | docs | casual |', '|---|---|---|---|---|---|---|',
    '| Alpha rule | strict | strict | strict | strict | strict | strict |',
    '| Alpha and beta | strict | strict | strict | strict | strict | strict |', '',
  ].join('\n');
  const categories = [
    '## A. Direct mapping', '',
    '| Detector `type` | Label | Section |', '|---|---|---|',
    '| `tier1` / `tier2` | Words | Alpha rule |', '| `uniformity` | Rhythm | Beta rule |', '',
    '## B. Detector-only', '',
    '| Detector `type` | Label | Why |', '|---|---|---|',
    ...detectorOnly.map((t) => `| \`${t}\` | x | y |`), '',
    '## D. Catalog coverage', '',
    '### D1. Detection headings', '',
    '| references/patterns.md heading | Editorial IDs | Detector types | Status |', '|---|---|---|---|',
    '| Alpha rule | `ec-alpha` | `tier1`, `tier2` | detector |',
    '| Beta rule | `ec-beta` | `tier1`, `uniformity` | detector |',
    '| Gamma rule | | | judgment |', '',
    '### D2. Tolerance-matrix rows', '',
    '| Tolerance-matrix rule | references/patterns.md headings | Alias reason |', '|---|---|---|',
    '| Alpha rule | Alpha rule | |',
    '| Alpha and beta | Alpha rule; Beta rule | Covers both headings. |', '',
    '### D3. Editorial cards', '',
    '| Editorial ID | Detector types |', '|---|---|',
    '| `ec-alpha` | `tier1` |', '| `ec-beta` | |', '',
    '### D4. Excluded headings', '',
    '| references/patterns.md heading | Reason |', '|---|---|',
    '| Tolerance matrix | Configuration. |', '',
  ].join('\n');
  return { patterns, categories, readme: '- **3 pattern categories** -' };
}

test('catalog coverage: many-to-many mappings and aliases are accepted', () => {
  const { patterns, categories, readme } = syntheticCatalog();
  assert.deepEqual(checkCatalogCoverage(patterns, categories, readme), []);
  // The fixture is live: breaking it one way reports that break.
  assert.ok(checkCatalogCoverage(patterns.replace('### Gamma rule', '### Delta rule'), categories, readme)
    .some((e) => /"Delta rule" is neither mapped/.test(e)));
});

// Must-fail controls. Each mutation breaks the mapping one way; the check
// must report an error that names the broken item, so a parse failure that
// happens to return errors cannot pass for a real detection.
const replaceOnce = (text, from, to) => {
  const n = normalize(text);
  if (from instanceof RegExp) {
    assert.equal((n.match(new RegExp(from.source, 'gm')) || []).length, 1, `control setup: ${from} must match one line`);
    return n.replace(new RegExp(from.source, 'm'), to);
  }
  const at = n.indexOf(from);
  assert.ok(at !== -1, `control setup: "${from.slice(0, 60)}" not found`);
  return n.slice(0, at) + to + n.slice(at + from.length);
};
// A judgment-only D1 row with no IDs or types, read from the live table so
// renaming one heading does not break the controls that need such a row.
const J = (() => {
  const d1 = normalize(md).split('\n### D1.')[1].split('\n### D2.')[0];
  const m = d1.match(/^\| ([^|]+?) \| \| \| judgment \|$/m);
  assert.ok(m, 'control setup: no judgment-only D1 row');
  return m[1];
})();
const J_RE = J.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const J_ROW = `| ${J} | | | judgment |`;
const COVERAGE_CONTROLS = [
  ['an unmapped detection heading', 'patterns', '### Formatting\n', '### Brand-new rule\n- A rule nobody mapped.\n\n### Formatting\n', /"Brand-new rule" is neither mapped/],
  ['an unmapped excluded-section heading', 'patterns', '### Auto-detection cues\n', '### Brand-new profile table\n\n### Auto-detection cues\n', /"Brand-new profile table" is neither mapped/],
  ['an unmapped tolerance-matrix row', 'patterns', '| Em dashes |', '| Brand-new matrix rule | strict | strict | strict | strict | strict | strict |\n| Em dashes |', /tolerance-matrix row "Brand-new matrix rule" has no D2 mapping/],
  ['a removed D1 row', 'categories', '| Hashtag stuffing | | `hashtag-stuff` | detector |\n', '', /"Hashtag stuffing" is neither mapped/],
  ['a removed D2 row', 'categories', /^\| Bold overuse \|[^\n]*\n/, '', /tolerance-matrix row "Bold overuse" has no D2 mapping/],
  ['a D1 table without its separator row', 'categories',
    /^\|---\|---\|---\|---\|\n(?=\| Formatting \|)/, '| Placeholder | | | judgment |\n',
    /CATEGORIES\.md section D1 does not open with a header row and a separator row/],
  ['prose between the D1 header and separator', 'categories',
    /^\|---\|---\|---\|---\|$/, 'A stray note.\n|---|---|---|---|',
    /CATEGORIES\.md section D1 is split by a non-table line between its rows/],
  ['prose between two D1 body rows', 'categories',
    new RegExp(`^\\| ${J_RE} \\| \\| \\| judgment \\|$`), `A stray note.\n${J_ROW}`,
    /CATEGORIES\.md section D1 is split by a non-table line between its rows/],
  ['a D1 header with a cell after its final pipe', 'categories',
    /^(\| references\/patterns\.md heading \| Editorial IDs \| Detector types \| Status \|)$/, '$1 extra',
    /CATEGORIES\.md section D1 has text after the final pipe/],
  ['an H1 heading cutting section D short', 'categories', /^### D2\. Tolerance-matrix rows$/, '# Appendix\n\n### D2. Tolerance-matrix rows',
    /CATEGORIES\.md section D2 is missing/],
  ['a bare "##" cutting section D short', 'categories', /^### D2\. Tolerance-matrix rows$/, '##\n\n### D2. Tolerance-matrix rows',
    /CATEGORIES\.md section D2 is missing/],
  ['a Setext H2 cutting section D short', 'categories', /^### D2\. Tolerance-matrix rows$/, 'Appendix\n--------\n\n### D2. Tolerance-matrix rows',
    /CATEGORIES\.md section D2 is missing/],
  ['a Setext H1 cutting section D short', 'categories', /^### D2\. Tolerance-matrix rows$/, 'Appendix\n========\n\n### D2. Tolerance-matrix rows',
    /CATEGORIES\.md section D2 is missing/],
  ['a bare "#" ending the catalog early', 'patterns', '### Formatting\n', '#\n\n### Formatting\n',
    /D1 row "Formatting" is not a detection heading/],
  ['a Setext H2 ending the catalog early', 'patterns', '### Formatting\n', 'Appendix\n---\n\n### Formatting\n',
    /D1 row "Formatting" is not a detection heading/],
  ['a card label with a space before the colon', 'patterns', '**Editorial decision card: `ec-copula-sense`**', '**Editorial decision card** : `ec-copula-sense`',
    /card declaration "\*\*Editorial decision card\*\* : `ec-copula-sense`" is not written as/],
  ['a second Detector types line with a space before the colon', 'patterns',
    '**Detector types:** `hedge-stack` (partial).\n',
    '**Detector types:** `hedge-stack` (partial).\n\n**Detector types** : `uniformity`.\n',
    /card ec-necessary-uncertainty has 2 \*\*Detector types:\*\* lines/],
  ['a comment between "###" and the heading text', 'patterns', '### Formatting\n', '###<!-- note -->Formatting\n',
    /D1 row "Formatting" matches no ### heading/],
  ['a Setext H2 whose text starts with "###<!-- -->"', 'patterns', '### Formatting\n', '###<!-- note -->Appendix\n---\n\n### Formatting\n',
    /D1 row "Formatting" is not a detection heading/],
  ['an indented "## " heading cutting section D short', 'categories', /^### D2\. Tolerance-matrix rows$/, '  ## Appendix\n\n### D2. Tolerance-matrix rows',
    /CATEGORIES\.md section D2 is missing/],
  ['a card label with the colon after the bold', 'patterns', '**Editorial decision card: `ec-copula-sense`**', '**Editorial decision card:** `ec-copula-sense`',
    /card declaration "\*\*Editorial decision card:\*\* `ec-copula-sense`" is not written as/],
  ['a second Detector types line with the colon after the bold', 'patterns',
    '**Detector types:** `hedge-stack` (partial).\n',
    '**Detector types:** `hedge-stack` (partial).\n\n**Detector types**: `uniformity`.\n',
    /card ec-necessary-uncertainty has 2 \*\*Detector types:\*\* lines/],
  ['an extra ** after a valid Detector types label', 'patterns',
    '**Detector types:** none (judgment only; `hollow-intensifier`', '**Detector types:**** none (judgment only; `hollow-intensifier`',
    /card ec-meaningful-actually has a malformed \*\*Detector types:\*\* line/],
  ['a comment written before the D3 heading on its line', 'categories', /^### D3\. Editorial cards$/, '<!-- Editorial-card mapping -->### D3. Editorial cards',
    /CATEGORIES\.md section D3 is missing/],
  ['a comment written before section B\'s header row', 'categories', /^(\| Detector `type` \| Label \| Why it's engine-only \|)$/, '<!-- Detector-only table --> $1',
    /CATEGORIES\.md section B table/],
  ['a Detector types line with the colon after the bold', 'patterns',
    '**Detector types:** `hedge-stack` (partial).', '**Detector types**: `hedge-stack` (partial).',
    /card ec-necessary-uncertainty has a malformed \*\*Detector types:\*\* line/],
  ['section B without its separator row', 'categories', /^\|---\|---\|---\|\n(?=\| `punct-distribution` \|)/, '',
    /CATEGORIES\.md section B table does not open with a header row and a separator row/],
  ['section D tables moved out of section D', 'categories', /^### D1\. Detection headings$/, '## Appendix\n\n### D1. Detection headings',
    /CATEGORIES\.md section D1 is missing/],
  ['a removed D4 exclusion', 'categories', /^\| Profile definitions \|[^\n]*\n/, '', /"Profile definitions" is neither mapped/],
  ['an exclusion without a reason', 'categories', /^\| Profile definitions \|[^\n]*$/, '| Profile definitions | |', /D4 exclusion "Profile definitions" has no reason/],
  ['a matrix row without a leading pipe', 'patterns', /^(\| Subjectless fragments and agentless passives \|[^\n]*)$/,
    '$1\nBrand-new matrix rule | strict | strict | strict | strict | strict | strict |',
    /tolerance matrix has a row without a leading pipe: "Brand-new matrix rule/],
  ['the D1 table inside a code fence', 'categories',
    [[/^(\| references\/patterns\.md heading \| Editorial IDs \| Detector types \| Status \|)$/, '```markdown\n$1'],
      [/^(\| Vocabulary diversity \(stylometric\) \|[^\n]*)$/, '$1\n```']],
    null, /CATEGORIES\.md section D1 is empty/],
  ['a card detached from its heading by a new section', 'patterns',
    /^\*\*Editorial decision card: `ec-copula-sense`\*\*$/, '## Aside\n\n**Editorial decision card: `ec-copula-sense`**',
    /card ec-copula-sense is not under a ### heading in its section/],
  ['a second D1 subsection', 'categories', /^### D2\. Tolerance-matrix rows$/,
    '### D1. Detection headings, again\n\n| Heading | IDs | Types | Status |\n|---|---|---|---|\n\n### D2. Tolerance-matrix rows',
    /section D has 2 "### D1\." headings/],
  ['an indented, unmapped tolerance-matrix row', 'patterns', /^(\| Subjectless fragments and agentless passives \|[^\n]*)$/,
    '$1\n  | Brand-new matrix rule | strict | strict | strict | strict | strict | strict |',
    /tolerance-matrix row "Brand-new matrix rule" has no D2 mapping/],
  ['a D1 table narrowed to two columns', 'categories',
    [[/^\| references\/patterns\.md heading \| Editorial IDs \| Detector types \| Status \|$/, '| references/patterns.md heading | Editorial IDs |'],
      [/^\|---\|---\|---\|---\|$/, '|---|---|']],
    null, /CATEGORIES\.md section D1 has 2 columns; it needs 4/],
  ['a D1 body row with an extra cell', 'categories', new RegExp(`^(\\| ${J_RE} \\| \\| \\| judgment \\|)$`), '$1 extra |',
    new RegExp(`CATEGORIES\\.md section D1 row "${J_RE}" has 5 cells; the header has 4`)],
  ['swapped D2 column labels', 'categories',
    /^\| Tolerance-matrix rule \| references\/patterns\.md headings \| Alias reason \|$/,
    '| Tolerance-matrix rule | Alias reason | references/patterns.md headings |',
    /CATEGORIES\.md section D2 has columns \[Tolerance-matrix rule \| Alias reason \| references\/patterns\.md headings\]/],
  ['an unmapped heading with a tab after ###', 'patterns', '### Formatting\n', '###\tForgotten catalog rule\n- A rule nobody mapped.\n\n### Formatting\n',
    /"Forgotten catalog rule" is neither mapped/],
  ['swapped tolerance-matrix labels', 'patterns', '| Rule | linkedin | blog |', '| linkedin | Rule | blog |',
    /tolerance matrix has columns \[linkedin \| Rule \| blog/],
  ['a card with a mistyped ID', 'patterns', '**Editorial decision card: `ec-copula-sense`**', '**Editorial decision card: `ec-copula-sense2`**',
    /editorial card ID "ec-copula-sense2" is not lowercase/],
  ['a comment with a pipe inside a table row', 'categories', '| Uniform paragraph length |', '| Uniform paragraph length <!-- TODO: check profile | heading wording --> |',
    /CATEGORIES\.md has an HTML comment inside a table row/],
  ['an unmapped heading indented one space', 'patterns', '### Formatting\n', ' ### Brand-new rule\n- A rule nobody mapped.\n\n### Formatting\n',
    /"Brand-new rule" is neither mapped/],
  ['an unmapped heading indented three spaces', 'patterns', '### Formatting\n', '   ### Brand-new rule\n- A rule nobody mapped.\n\n### Formatting\n',
    /"Brand-new rule" is neither mapped/],
  ['a second Detector types line indented two spaces', 'patterns',
    '**Detector types:** `hedge-stack` (partial).\n',
    '**Detector types:** `hedge-stack` (partial).\n\n  **Detector types:** `uniformity`.\n',
    /card ec-necessary-uncertainty has 2 \*\*Detector types:\*\* lines/],
  ['adjacent types without a comma', 'categories', '`negative-parallelism`, `hollow-intensifier`', '`negative-parallelism``hollow-intensifier`',
    /D1 row "Sentence structure" types cell must separate items with ", "/],
  ['an alias without a reason', 'categories', /^\| Em dashes \|([^|]*)\|[^|]*\|$/, '| Em dashes |$1| |', /D2 alias "Em dashes" has no reason/],
  ['an alias whose second heading is missing', 'categories', /^(\| Excessive bullets \| [^;|]+); [^|]+\|/, '$1; Excessive structures |', /D2 row "Excessive bullets" points at "Excessive structures"/],
  ['a plain-text type beside a real one', 'categories', /^(\| Structural issues \| \| `formulaic-opener`), `uniformity`/, '$1, typo-uniformity', /D1 row "Structural issues" has unbackticked text in its types cell: "typo-uniformity"/],
  ['a heading matched by prefix only', 'categories', '| Generic conclusions (P2) |', '| Generic conclusions |', /D1 row "Generic conclusions" matches no ### heading/],
  ['a stale tolerance mapping', 'categories', '| Hedging | Sentence structure |', '| Hedging stuff | Sentence structure |', /D2 row "Hedging stuff" matches no tolerance-matrix row/],
  ['an alias pointing at a missing heading', 'categories', '| Hedging | Sentence structure |', '| Hedging | Sentence structures |', /points at "Sentence structures"/],
  ['an unknown detector type', 'categories', '| Hashtag stuffing | | `hashtag-stuff` |', '| Hashtag stuffing | | `hashtag-stuffing` |', /unknown detector type `hashtag-stuffing`/],
  ['a status that contradicts the types', 'categories', J_ROW, `| ${J} | | | detector |`, new RegExp(`"${J_RE}": status "detector"`)],
  ['a type on no heading', 'categories', '| Title case headings | | `title-case-header` | detector |', '| Title case headings | | | judgment |',
    /^detector type `title-case-header` is on no D1 heading and not detector-only \(section B\)$/],
  ['a section A type on no heading', 'categories', '| Title case headings | | `title-case-header` | detector |', '| Title case headings | | | judgment |',
    /^section A type `title-case-header` is on no D1 heading$/],
  ['the D1 table inside an HTML comment', 'categories',
    [[/^(\| references\/patterns\.md heading \| Editorial IDs \| Detector types \| Status \|)$/, '<!--\n$1'],
      [/^(\| Vocabulary diversity \(stylometric\) \|[^\n]*)$/, '$1\n-->']],
    null, /CATEGORIES\.md section D1 is empty/],
  ['a card whose types differ from D3', 'patterns', '**Detector types:** `hedge-stack` (partial).', '**Detector types:** `uniformity` (partial).', /card ec-necessary-uncertainty lists \[uniformity\] but D3 lists \[hedge-stack\]/],
  ['a card missing from its D1 row', 'categories', '| Copula avoidance | `ec-copula-sense` |', '| Copula avoidance | |', /card ec-copula-sense sits under "Copula avoidance", but that D1 row does not list it/],
  ['a D1/D4 swap that keeps the total', 'categories',
    [[J_ROW + '\n', '| Paragraph-reshuffle immunity (structure test) | | | judgment |\n'],
      // The D4 row: two cells, so the D1 row the first step just wrote does
      // not match.
      [/^\| Paragraph-reshuffle immunity \(structure test\) \|( [^|]+ \|)$/, `| ${J} |$1`]],
    null,
    /D1 row "Paragraph-reshuffle immunity \(structure test\)" is not a detection heading/],
  ['a card type list with plain text after it', 'patterns', '**Detector types:** `hedge-stack` (partial).', '**Detector types:** `hedge-stack` uniformity (partial).', /card ec-necessary-uncertainty has a malformed \*\*Detector types:\*\* line/],
  ['a "none" card that also names a type', 'patterns', '**Detector types:** none (judgment only).\n\n- **Apply:** Check whether different labels', '**Detector types:** none, `hollow-intensifier`.\n\n- **Apply:** Check whether different labels', /card ec-stable-terms has a malformed/],
  ['a D3 key cell with two IDs', 'categories', /^\| `ec-stable-terms` \| \|$/, '| `ec-stable-terms`, `ec-fake` | |', /D3 key cell "`ec-stable-terms`, `ec-fake`" must hold exactly one editorial ID/],
  ['a card duplicated under the same heading', 'patterns',
    '**Editorial decision card: `ec-copula-sense`**\n',
    '**Editorial decision card: `ec-copula-sense`**\n\n**Detector types:** `tier1-clarity` (partial).\n\n**Editorial decision card: `ec-copula-sense`**\n',
    /two editorial cards with ID ec-copula-sense/],
  ['a second, conflicting Detector types line', 'patterns',
    '**Detector types:** `hedge-stack` (partial).\n',
    '**Detector types:** `hedge-stack` (partial).\n\n**Detector types:** `uniformity`.\n',
    /card ec-necessary-uncertainty has 2 \*\*Detector types:\*\* lines/],
  ['a duplicated catalog heading', 'patterns', '### Detector mode mapping\n', '### Profile definitions\n\n### Detector mode mapping\n', /two ### headings named "Profile definitions"/],
  ['a duplicated tolerance-matrix row', 'patterns', '| Bold overuse |', '| Em dashes | strict | strict | strict | strict | strict | strict |\n| Bold overuse |', /tolerance matrix has two rows named "Em dashes"/],
  ['a detection heading moved to D4', 'categories',
    '| Paragraph-reshuffle immunity (structure test) | A writer-side test of the whole draft, with no text pattern to match. |',
    `| ${J} | A writer-side test of the whole draft, with no text pattern to match. |`,
    new RegExp(`D4 excludes detection heading "${J_RE}"`)],
  ['a removed D3 row', 'categories', '| `ec-stable-terms` | |\n', '', /card ec-stable-terms has no D3 row/],
  ['a card type repeated in place of another', 'patterns', '**Detector types:** `tier1`, `tier2` (partial;', '**Detector types:** `tier1`, `tier1` (partial;', /card ec-technical-vocabulary lists `tier1` twice/],
  ['a D3 type repeated in place of another', 'categories', '| `ec-technical-vocabulary` | `tier1`, `tier2` |', '| `ec-technical-vocabulary` | `tier1`, `tier1` |', /D3 row ec-technical-vocabulary lists `tier1` twice/],
  ['the retired partial status', 'categories', J_ROW, `| ${J} | | | partial |`, new RegExp(`"${J_RE}" has unknown status "partial"`)],
  ['a fenced example heading in the catalog', 'patterns', '### Formatting\n', '```markdown\n### Sample title\n```\n\n### Formatting\n', null],
  ['a commented-out heading in the catalog', 'patterns', '### Formatting\n', '<!--\n### Sample title\n-->\n\n### Formatting\n', null],
  // scripts/check-pattern-count.sh reads these the same way.
  ['a thematic break after a blank line in the catalog', 'patterns', '### Formatting\n', '---\n\n### Formatting\n', null],
  ['a thematic break after a list item in the catalog', 'patterns', '### Formatting\n', '- an item\n---\n\n### Formatting\n', null],
  ['a thematic break after a lazy list line in the catalog', 'patterns', '### Formatting\n', '- an item\nlazy text\n---\n\n### Formatting\n', null],
  ['a comment after "### " and its space', 'patterns', '### Formatting\n', '### <!-- note -->Formatting\n', null],
  ['two thematic breaks in a row in the catalog', 'patterns', '### Formatting\n', '***\n---\n\n### Formatting\n', null],
  ['a comment left open after "##"', 'patterns', '### Formatting\n', '##<!-- note\n-->\n\n### Formatting\n', null],
  ['bold prose that starts with "Detector types"', 'patterns', '**Detector types:** `tier1-clarity` (partial).',
    '**Detector types vary by profile.**\n\n**Detector types:** `tier1-clarity` (partial).', null],
  ['bold prose that starts with "Editorial decision card"', 'patterns', '### Formatting\n',
    '**Editorial decision card examples**\n\n### Formatting\n', null],
  ['bold prose with a colon after "Detector types"', 'patterns', '**Detector types:** `tier1-clarity` (partial).',
    '**Detector types: a short guide** explains these names.\n\n**Detector types:** `tier1-clarity` (partial).', null],
  ['a table row followed by "---" in D4', 'categories', '| Auto-detection cues | Context-profile configuration, not a rule. |',
    '| Auto-detection cues | Context-profile configuration, not a rule. |\nExtra row\n---', /has a row without a leading pipe: "Extra row/],
  ['a "###" inside a list between two Detector types lines', 'patterns',
    '**Detector types:** `hedge-stack` (partial).\n',
    '**Detector types:** `hedge-stack` (partial).\n\n- Example\n\n  ###\n\n**Detector types:** `uniformity`.\n',
    /card ec-necessary-uncertainty has 2 \*\*Detector types:\*\* lines/],
  ['indented code then a thematic break in the catalog', 'patterns', '### Formatting\n', '    Example\n---\n\n### Formatting\n', null],
  ['space-and-tab indented code then a thematic break', 'patterns', '### Formatting\n', ' \tExample\n---\n\n### Formatting\n', null],
  ['an H2 right after the D1 table', 'categories', '|\n\n### D2. Tolerance-matrix rows\n', '|\n## Appendix\n\n### D2. Tolerance-matrix rows\n',
    /CATEGORIES\.md section D2 is missing/],
  ['an underline followed by a comment', 'patterns', '### Formatting\n', 'Note\n---<!-- note -->\n\n### Formatting\n', null],
  ['a Setext H1 whose text starts with "|"', 'patterns', '### Formatting\n', '| Appendix\n===\n\n### Formatting\n',
    /D1 row "Formatting" is not a detection heading/],
  ['a bare "##" ended by a lone CR', 'patterns', '### Formatting\n', '##\rAppendix\n\n### Formatting\n',
    /D1 row "Formatting" is not a detection heading/],
  ['a fence marker inside an HTML comment', 'patterns', '### Formatting\n', '<!--\n```md\n-->\n\n### Formatting\n', null],
  ['an unmapped heading after a commented fence marker', 'patterns', '### Formatting\n', '<!--\n```md\n-->\n\n### Brand-new rule\n- A rule nobody mapped.\n\n### Formatting\n',
    /"Brand-new rule" is neither mapped/],
  ['a "(structure test)" note inside a comment on a heading', 'patterns', '### Formatting\n', '### Formatting <!-- (structure test) is a separate category -->\n', null],
  ['a "### " line indented four spaces (indented code)', 'patterns', '### Formatting\n', '    ### Indented code, not a heading\n\n### Formatting\n', null],
  // A heading inside a list item stays inside the item (#502).
  ['an H1 inside a list item', 'patterns', '### Formatting\n', '- Example\n\n  # Sample title\n\n### Formatting\n', null],
  ['a Setext H2 inside a list item', 'patterns', '### Formatting\n', '- Example\n\n  Sample title\n  ---\n\n### Formatting\n', null],
  ['an H1 after a list item closes', 'patterns', '### Formatting\n', '- Example\n\n# Appendix\n\n### Formatting\n',
    /D1 row "Formatting" is not a detection heading/],
];

for (const [name, target, from, to, expected] of COVERAGE_CONTROLS) {
  test(`catalog coverage control: ${name} ${expected === null ? 'is accepted' : 'fails the check'}`, () => {
    // `from` is one search (string or line regex) or a list of [from, to] pairs.
    const apply = (text) => (Array.isArray(from)
      ? from.reduce((t, [f, r]) => replaceOnce(t, f, r), text)
      : replaceOnce(text, from, to));
    const patterns = target === 'patterns' ? apply(patternsSource) : patternsSource;
    const categories = target === 'categories' ? apply(md) : md;
    const errors = checkCatalogCoverage(patterns, categories, readmeSource);
    if (expected === null) {
      assert.deepEqual(errors, [], 'a fenced example heading is not a catalog heading');
      return;
    }
    assert.ok(errors.some((e) => expected.test(e)),
      `expected an error matching ${expected}; got:\n      ${errors.join('\n      ') || '(none)'}`);
  });
}

// scripts/check-pattern-count.sh must count the catalog exactly as
// catalogHeadings() reads it (#484). Each case edits references/patterns.md
// in a temporary copy, runs the script there, and compares its count with
// the contract's; `relation` says how the count compares with the
// unedited file's.
const SHELL_CONTROLS = [
  ['an H1 heading', '#\n\n', 'less'],
  ['a bare "##"', '##\n\n', 'less'],
  ['a bare "##" with a CRLF line end', '##\r\n\n', 'less'],
  ['a Setext H2', 'Appendix\n---\n\n', 'less'],
  ['a Setext H1', 'Appendix\n===\n\n', 'less'],
  ['a Setext H2 whose text starts with "###<!-- -->"', '###<!-- note -->Appendix\n---\n\n', 'less'],
  ['a thematic break after a blank line', '---\n\n', 'same'],
  ['two thematic breaks in a row', '***\n---\n\n', 'same'],
  ['a thematic break after a list item', '- an item\n---\n\n', 'same'],
  ['a thematic break after a lazy list line', '- an item\nlazy text\n---\n\n', 'same'],
  ['a comment left open after "##"', '##<!-- note\n-->\n\n', 'same'],
  ['indented code then a thematic break', '    Example\n---\n\n', 'same'],
  ['space-and-tab indented code then a thematic break', ' \tExample\n---\n\n', 'same'],
  ['an H2 right after a table', '| a | b |\n|---|---|\n| c | d |\n## Appendix\n\n', 'less'],
  ['an underline followed by a comment', 'Note\n---<!-- note -->\n\n', 'same'],
  ['a Setext H1 whose text starts with "|"', '| Appendix\n===\n\n', 'less'],
  ['a bare "##" ended by a lone CR', '##\rAppendix\n\n', 'less'],
  ['a table with a row then "---"', '| a | b |\n|---|---|\n| c | d |\nExtra row\n---\n\n', 'same'],
  ['an H4 then a thematic break', '#### Note\n---\n\n', 'same'],
  ['an H1 inside a list item', '- Example\n\n  # Sample title\n\n', 'same'],
  ['an H2 inside an ordered list item', '1. Example\n\n   ## Sample title\n\n', 'same'],
  ['an H1 inside a list item after a lazy line', '- Example\nlazy text\n\n  # Sample title\n\n', 'same'],
  ['an H1 inside a nested list item', '- Parent\n  - Child\n\n    Text\n\n   # Sample title\n\n', 'same'],
  ['a Setext H2 inside a list item', '- Example\n\n  Sample title\n  ---\n\n', 'same'],
  ['an H1 after a list item closes', '- Example\n\n# Appendix\n\n', 'less'],
  ['an H1 after a list item that opens with indented code closes', '-     code\noutside\n\n  # Appendix\n\n', 'less'],
  ['an H1 inside a list item that opens with indented code', '-     code\n  # Appendix\n\n', 'same'],
  ['an H1 after a top-level fence closes a list item', '- Example\n\n```\ncode\n```\n\n  # Appendix\n\n', 'less'],
  ['an H1 after a top-level comment closes a list item', '- Example\n\n<!-- note -->\n\n  # Appendix\n\n', 'less'],
  ['an H1 after a top-level comment over two lines', '- Example\n\n<!-- note\nmore -->\n\n  # Appendix\n\n', 'less'],
  ['an H1 inside a list item after a fence in the item', '- Example\n\n  ```\n  code\n  ```\n\n  # Sample title\n\n', 'same'],
  // A list item's first line is paragraph text only when its content starts a
  // paragraph; a line that opens an HTML block is never lazy (#579 review).
  ['an H1 after a list item that opens with a heading closes', '- # Heading\noutside\n\n  # Appendix\n\n', 'less'],
  ['an H1 after a list item that opens with a thematic break closes', '- ***\noutside\n\n  # Appendix\n\n', 'less'],
  ['an H1 after a list item that opens with a fence closes', '- ```\n  x\n  ```\noutside\n\n  # Appendix\n\n', 'less'],
  ['an H1 after a <div> closes a list item', '- item\n<div>\n\n  # Appendix\n\n', 'less'],
  ['an H1 inside a list item after a lazy <span> line', '- item\n<span>x</span>\n\n  # Appendix\n\n', 'same'],
  ['an H1 inside a list item that opens with a quote, after a lazy line', '- > Quote\noutside\n\n  # Appendix\n\n', 'same'],
  ['an H1 inside a list item after a lazy line in a nested quote', '- a\n\n  > q\nlazy\n\n  # Appendix\n\n', 'same'],
  ['an H1 inside a nested list item after a lazy line', '- - x\nlazy\n\n    # Appendix\n\n', 'same'],
  ['an H1 inside a list item after a comment over two lines in its text', '- Example\n  text <!-- open\n  more -->\nlazy\n  # Title\n\n', 'same'],
  ['an H1 after a comment block in a list item and a line outside it', '- a\n  <!-- x\n  y -->\nlazy\n\n  # Appendix\n\n', 'less'],
  ['an H1 inside a list item whose text has a U+2028', '- a\u2028b\n\n  # Title\n\n', 'same'],
  // Only a bullet or an item starting at 1, and not empty, may interrupt a
  // paragraph; any other marker continues it (#579 review).
  ['an H1 after "2." continues a paragraph', 'Supported in versions 1 and\n2. Later ones differ.\n\n   # Appendix\n\n', 'less'],
  ['an H1 after an empty "*" continues a paragraph', 'Text\n*\n\n  # Appendix\n\n', 'less'],
  ['an H1 after an empty "1." continues a paragraph', 'Text\n1.\n\n   # Appendix\n\n', 'less'],
  ['an H1 inside a "1." item that interrupts a paragraph', 'Text\n1. x\n\n   # Appendix\n\n', 'same'],
  ['an H1 inside a "1)" item that interrupts a paragraph', 'Text\n1) x\n\n   # Appendix\n\n', 'same'],
  ['an H1 inside a list item with "2." in its paragraph', '- a\n  2. b\n\n  # Appendix\n\n', 'same'],
  ['an H1 after "2." at column 0 opens a new list', '- a\n2. b\n\n  # Appendix\n\n', 'less'],
];
const SHELL_HEADING_CONTROLS = [
  ['"###<!-- note -->Formatting"', '###<!-- note -->Formatting\n', 'one fewer'],
  ['"### <!-- note -->Formatting"', '### <!-- note -->Formatting\n', 'same'],
];
test('scripts/check-pattern-count.sh counts the catalog as the contract does', () => {
  const { spawnSync } = require('node:child_process');
  const os = require('node:os');
  let gitBash = 'bash';
  if (process.platform === 'win32') {
    const found = spawnSync('where.exe', ['bash.exe'], { encoding: 'utf8' });
    // Skip the WSL launcher (System32), which cannot run a script from a
    // Windows temp path, and the Store alias (WindowsApps).
    const onPath = (found.stdout || '').split(/\r?\n/).map(p => p.trim()).find(p => p && !/\\(?:System32|WindowsApps)\\/i.test(p));
    gitBash = onPath || path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  }
  const probe = spawnSync(gitBash, ['-c', 'exit 0']);
  if (probe.error || probe.status !== 0) {
    console.log(`    SKIP count-script parity: bash is not available (${probe.error ? probe.error.code : `exit ${probe.status}`})`);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pattern-count-'));
  try {
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.mkdirSync(path.join(dir, 'references'));
    fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'check-pattern-count.sh'), path.join(dir, 'scripts', 'check-pattern-count.sh'));
    for (const f of ['README.md', 'AGENTS.md']) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
    const scriptCount = (patterns) => {
      fs.writeFileSync(path.join(dir, 'references', 'patterns.md'), patterns);
      const r = spawnSync(gitBash, ['scripts/check-pattern-count.sh'], { cwd: dir, encoding: 'utf8' });
      const m = /has (\d+) detection categories|pattern count in sync: (\d+)/.exec(r.stdout + r.stderr);
      assert.ok(m, `no count in the script output:\n${r.stdout}${r.stderr}`);
      return Number(m[1] || m[2]);
    };
    const contractCount = (patterns) => catalogHeadings(blankFencedLines(normalize(patterns))).filter((h) => h.detection).length;
    const base = scriptCount(patternsSource);
    assert.equal(base, contractCount(patternsSource), 'unedited file');
    const cases = [
      ...SHELL_CONTROLS.map(([name, insert, relation]) => [name, replaceOnce(patternsSource, '### Formatting\n', insert + '### Formatting\n'), relation]),
      ...SHELL_HEADING_CONTROLS.map(([name, heading, relation]) => [name, replaceOnce(patternsSource, '### Formatting\n', heading), relation]),
      // A table right before the catalog heading does not hide it.
      ['a table right before "## What to remove or fix"',
        replaceOnce(patternsSource, '## What to remove or fix', '| a | b |\n|---|---|\n| c | d |\n## What to remove or fix'), 'same'],
    ];
    for (const [name, patterns, relation] of cases) {
      const count = scriptCount(patterns);
      assert.equal(count, contractCount(patterns), `${name}: script and contract disagree`);
      const want = { less: count < base, same: count === base, 'one fewer': count === base - 1 }[relation];
      assert.ok(want, `${name}: count ${count} is not ${relation} than ${base}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// mawk (the default awk on Debian and Ubuntu) rejects interval quantifiers in
// some versions. A portable script must express bounded repeats with optional
// atoms instead, or the count guard fails for contributors before it counts.
// See #537.
test('scripts/check-pattern-count.sh awk programs are portable to mawk', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'check-pattern-count.sh'), 'utf8');
  const programs = [...source.matchAll(/awk '[\s\S]*?'\s/gm)].map((m) => m[0]);
  assert.equal(programs.length, 2, 'expected both awk programs in the count script');
  const interval = /\{[0-9]+(,[0-9]*)?\}/;
  for (const program of programs) {
    assert.ok(!interval.test(program), `awk program uses an interval quantifier unsupported by mawk:\n${program}`);
  }
});

if (failed > 0) {
  console.error(`\n${failed} contract check(s) failed.`);
  process.exit(1);
}
console.log('\nCATEGORIES.md contract holds.');
