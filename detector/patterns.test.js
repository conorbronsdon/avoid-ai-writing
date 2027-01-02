/**
 * Avoid AI Writing — detector fixtures
 *
 * Node-runnable smoke tests for the detection engine. Intentionally small and
 * dependency-free so they run on any `node >= 18` without installing
 * anything. Run by `npm test`, by `node scripts/run-tests.js
 * detector/patterns.test.js` for this suite alone, or directly as
 * `node detector/patterns.test.js`. CI runs `npm test`.
 *
 * Failure modes worth catching:
 *   - AI-heavy text scoring as human (regression in pattern coverage)
 *   - Plain prose scoring above "minimal" (false-positive drift)
 *   - Length gates (too-short / too-long) not firing
 *   - Stats failing to sum to issue count (dedup math drift)
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AIDetector = require('./patterns.js');

let failed = 0;

// Snapshots of the whole detector result for the #351 and #481 corpora,
// in detector/fixtures/differential-snapshots.json (see
// detector/fixtures/snapshots.js). They replace comparing with
// origin/main, so the coverage does not depend on git history and runs in
// shallow CI clones too. scripts/regenerate-detector-snapshots.js rewrites
// the file; doing so is a deliberate change that the PR must explain, and
// it is refused under CI.
const { createSnapshotChecker } = require('./fixtures/snapshots.js');
const SNAPSHOT_PATH = path.join(__dirname, 'fixtures', 'differential-snapshots.json');
const snapshotChecker = createSnapshotChecker(SNAPSHOT_PATH, process.env);
if (snapshotChecker.refusedUnderCi) {
  console.log('    REGENERATE_DETECTOR_SNAPSHOTS is set under CI: refused; checking the committed snapshots instead');
}
const checkSnapshot = (...args) => snapshotChecker.check(...args);
const SNAPSHOT_HINT = 'differs from detector/fixtures/differential-snapshots.json; if the change is intended, regenerate deliberately (scripts/regenerate-detector-snapshots.js) and explain it in the PR';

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

/**
 * Time `build(n)` at `base` and at 4x `base` (#208).
 *
 * Returns the best-of-three totals for an identical batch of scans at each
 * size, so the assertion compares how the work scales rather than how fast the
 * machine is. The batch is sized from the base input to lift both totals clear
 * of timer noise; clamping the small total instead — as an earlier revision
 * did — turns the ratio into a fixed millisecond allowance, and a quadratic
 * regression then passes whenever the machine is fast enough to stay under it.
 *
 * On a shared runner, load skewed the ratio when the two sizes were timed in
 * separate windows (#526). So the runs alternate sizes, and the base input
 * runs four times the batch, so both sides take about as long and share the
 * same load; `small` is its time per batch. A ratio at or over `limit` is
 * measured up to three times in total, and the lowest is returned: noise rarely
 * repeats, while the quadratic each caller guards against (13-16x at 4x the
 * input) stays over the limit every time.
 */
function timeScaling(build, base, options, limit = 8) {
  const small = build(base);
  const large = build(base * 4);
  const time = (text, batch) => {
    const started = performance.now();
    for (let i = 0; i < batch; i += 1) AIDetector.analyzeText(text, options);
    return performance.now() - started;
  };

  const single = Math.max(Math.min(time(small, 1), time(small, 1), time(small, 1)), 0.05);
  const batch = Math.min(2000, Math.max(1, Math.ceil(20 / single)));
  let best = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const totals = { small: Infinity, large: Infinity, batch };
    for (let run = 0; run < 3; run += 1) {
      totals.small = Math.min(totals.small, time(small, batch * 4) / 4);
      totals.large = Math.min(totals.large, time(large, batch));
    }
    if (!best || totals.large / totals.small < best.large / best.small) best = totals;
    if (best.large < best.small * limit) break;
  }
  return best;
}

console.log('Detector fixtures');

test('empty text returns Empty label', () => {
  const r = AIDetector.analyzeText('');
  assert.equal(r.label, 'Empty');
  assert.equal(r.issues.length, 0);
});

test('text under 10 words returns tooShort flag', () => {
  const r = AIDetector.analyzeText('Short unscorable text snippet.');
  assert.equal(r.tooShort, true);
  assert.equal(r.label, 'Too short');
});

test('text over 10k words returns tooLong flag', () => {
  const r = AIDetector.analyzeText('word '.repeat(10001));
  assert.equal(r.tooLong, true);
  assert.equal(r.label, 'Text too long');
});

test('#234: unscored labels return stats with the same keys', () => {
  const empty = AIDetector.analyzeText('');
  const tooShort = AIDetector.analyzeText('Short unscorable text snippet.');
  const tooLong = AIDetector.analyzeText('word '.repeat(10001));

  const expectedKeys = Object.keys(empty.stats).sort();

  assert.deepEqual(Object.keys(tooShort.stats).sort(), expectedKeys);
  assert.deepEqual(Object.keys(tooLong.stats).sort(), expectedKeys);
});

test('#234: analyzeText throws TypeError for non-string input', () => {
  assert.throws(() => AIDetector.analyzeText(123), TypeError);
});

test('AI-heavy paragraph scores in Strong/Heavy range', () => {
  const text = [
    "In today's ever-evolving landscape, we delve into the intricate",
    'tapestry of innovation. This seamless, robust paradigm showcases a',
    'comprehensive framework. Moreover, it truly is a game-changer.',
    'Furthermore, this pivotal moment underscores how we navigate the',
    'complexities of modern AI.',
  ].join(' ');
  const r = AIDetector.analyzeText(text);
  assert.ok(r.score >= 60, `expected score ≥60, got ${r.score}`);
  assert.ok(['Strong AI signals', 'Heavy AI patterns'].includes(r.label), `got label: ${r.label}`);
});

test('plain human bug-report prose stays in Minimal range', () => {
  const text = [
    'The build broke again this morning. Rolled back the auth refactor',
    'and tests pass now. Still need to figure out why the token refresh',
    'path hits a 401 for users on Safari but not Firefox — probably a',
    'cookie scope issue but I want to confirm before shipping a fix.',
  ].join(' ');
  const r = AIDetector.analyzeText(text);
  assert.ok(r.score <= 20, `expected score ≤20, got ${r.score}`);
});

test('stats fields sum to issues length', () => {
  const text = [
    "In today's landscape of innovation, we leverage seamless paradigms",
    'to harness the power of transformation. It is important to note',
    'that experts believe this is pivotal. Let me think step by step.',
  ].join(' ');
  const r = AIDetector.analyzeText(text);
  const sum = r.stats.tier1Count + r.stats.tier2Count + r.stats.tier3Count + r.stats.patternCount;
  assert.equal(sum, r.issues.length, `stats sum (${sum}) != issues (${r.issues.length})`);
});

test('#123: rendered Markdown ignores frontmatter and multiline HTML comments', () => {
  const prose = [
    'A clerk opened the file before sunrise. The names filled three pages.',
    'He read them twice, signed the order, and passed it down the corridor.',
  ].join(' ');
  const comment = [
    '<!-- ARCHITECTURE',
    'Furthermore, this is a load-bearing transition. Add comprehensive and pivotal context here.',
    '-->',
    prose,
  ].join('\n');
  const frontmatter = [
    '---',
    'title: Draft',
    'description: A comprehensive and pivotal exploration of a robust ecosystem',
    '---',
    prose,
  ].join('\n');
  const baseline = AIDetector.analyzeText(prose);

  for (const [name, text, expected] of [
    ['comment', comment, { maskedFrontmatter: 0, maskedHtmlComments: 1 }],
    ['frontmatter', frontmatter, { maskedFrontmatter: 1, maskedHtmlComments: 0 }],
  ]) {
    const plain = AIDetector.analyzeText(text);
    const rendered = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });

    assert.ok(plain.score > baseline.score, `${name}: plain mode must keep inspecting source text`);
    assert.equal(rendered.score, baseline.score, `${name}: rendered score must match visible prose`);
    assert.deepEqual(
      rendered.issues.map((issue) => [issue.type, issue.text]),
      baseline.issues.map((issue) => [issue.type, issue.text]),
      `${name}: rendered findings must match visible prose`,
    );
    assert.equal(rendered.stats.sourceMode, 'rendered-markdown');
    assert.equal(rendered.stats.maskedFrontmatter, expected.maskedFrontmatter);
    assert.equal(rendered.stats.maskedHtmlComments, expected.maskedHtmlComments);
  }
});

test('#123: same-line and unclosed HTML comments are source-only', () => {
  const prose = [
    'The carpenter measured the door twice before cutting the oak board.',
    'He shaved one edge, reset the hinges, and checked the latch again.',
  ].join(' ');
  const hidden = 'Moreover, this seamless and robust paradigm is a testament to progress.';
  const baseline = AIDetector.analyzeText(prose);

  for (const [name, text] of [
    ['same-line', `${prose}\n<!-- ${hidden} -->`],
    ['unclosed', `${prose}\n<!-- ${hidden}`],
  ]) {
    const rendered = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });
    assert.equal(rendered.score, baseline.score, `${name}: hidden text must not affect the score`);
    assert.equal(rendered.stats.maskedHtmlComments, 1);
    assert.equal(rendered.issues.some((issue) => /seamless|robust|testament/i.test(issue.text || '')), false);
  }
});

test('#123: comment markers inside fenced and inline code remain visible', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const cases = [
    ['fenced-unclosed', ['```html', '<!-- example marker stays open', '```', prose].join('\n')],
    ['inline-unclosed', `The guide shows \`<!-- example marker\` in code before the sample. ${prose}`],
    ['inline-closed', `The guide shows \`<!-- example -->\` in code before the sample. ${prose}`],
  ];

  for (const [name, text] of cases) {
    const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });
    assert.notEqual(result.label, 'Too short', `${name}: code must not hide later prose`);
    assert.equal(result.stats.maskedHtmlComments, 0, `${name}: code markers are not comments`);
    assert.ok(result.issues.some((issue) => issue.type === 'transition'), `${name}: later prose must be analyzed`);
  }
});

test('#123: comment markers in top-level indented code remain visible', () => {
  const text = [
    '    <!-- seamless robust pivotal -->',
    '',
    'Moreover, the editor checked the original document before changing the published account for the morning edition.',
  ].join('\n');
  const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });

  assert.equal(result.stats.maskedHtmlComments, 0, 'an indented code marker is not an HTML comment');
  assert.deepEqual(
    result.issues.filter((issue) => issue.type === 'tier1').map((issue) => issue.text),
    ['seamless', 'robust', 'pivotal'],
    'reader-visible indented code must still be analyzed',
  );
  assert.ok(result.issues.some((issue) => issue.type === 'transition' && issue.text === 'Moreover'));
});

test('#123: an indented HTML comment under a list item stays hidden', () => {
  const text = [
    '- Keep this item.',
    '',
    '    <!-- seamless robust pivotal -->',
    '',
    'Moreover, the editor checked the original document before changing the published account for the morning edition.',
  ].join('\n');
  const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });

  assert.equal(result.stats.maskedHtmlComments, 1);
  assert.equal(result.issues.some((issue) => /seamless|robust|pivotal/i.test(issue.text || '')), false);
  assert.ok(result.issues.some((issue) => issue.type === 'transition' && issue.text === 'Moreover'));
});

test('#123: list syntax inside a comment cannot hide later indented code', () => {
  const text = [
    '<!--',
    '- hidden list item',
    '  hidden continuation -->',
    '',
    '    <!-- seamless robust pivotal -->',
    '',
    'Moreover, the editor checked the original document before changing the published account for the morning edition.',
  ].join('\n');
  const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });

  assert.equal(result.stats.maskedHtmlComments, 1, 'the indented code marker is not a real comment');
  assert.deepEqual(
    result.issues.filter((issue) => issue.type === 'tier1').map((issue) => issue.text),
    ['seamless', 'robust', 'pivotal'],
  );
  assert.ok(result.issues.some((issue) => issue.type === 'transition' && issue.text === 'Moreover'));
});

test('#123: backticks inside an HTML comment do not protect its closing delimiter', () => {
  const commentPrefix = '<!-- plan `-->';
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const visibleText = `\` Furthermore, seamless robust and pivotal notes stay hidden -->\n${prose}`;
  const baseline = AIDetector.analyzeText(visibleText);
  const source = commentPrefix + visibleText;
  const result = AIDetector.analyzeText(source, { sourceMode: 'rendered-markdown' });

  assert.equal(result.stats.maskedHtmlComments, 1);
  assert.equal(result.score, 19, 'all reader-visible findings must contribute to the rendered score');
  assert.equal(result.score, baseline.score, 'the first literal --> must close the comment');
  assert.ok(result.issues.some((issue) => issue.type === 'transition' && issue.text === 'Furthermore'));
  assert.deepEqual(
    result.issues.filter((issue) => issue.type === 'tier1').map((issue) => issue.text),
    ['seamless', 'robust', 'pivotal'],
  );
  assert.deepEqual(
    result.issues.map((issue) => [issue.type, issue.text]),
    baseline.issues.map((issue) => [issue.type, issue.text]),
  );
  assert.deepEqual(
    result.issues.filter((issue) => Number.isInteger(issue.index)).map((issue) => issue.index),
    baseline.issues
      .filter((issue) => Number.isInteger(issue.index))
      .map((issue) => issue.index + commentPrefix.length),
  );
  for (const issue of result.issues.filter((candidate) => Number.isInteger(candidate.index))) {
    assert.equal(issue.index, source.indexOf(issue.text), `${issue.text}: source offset must survive masking`);
  }
});

test('#123: code delimiters in one comment cannot hide a later comment', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const hidden = 'Furthermore, this seamless robust paradigm is a testament to progress.';
  const text = ['<!--', '```', '-->', prose, `<!-- ${hidden} -->`].join('\n');
  const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });

  assert.equal(result.stats.maskedHtmlComments, 2);
  assert.equal(result.issues.some((issue) => /seamless|robust|paradigm|testament/i.test(issue.text || '')), false);
  assert.ok(result.issues.some((issue) => issue.type === 'transition'), 'visible prose must still fire');
});

test('#190: tilde fences and adjacent list markers in comments preserve later context', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const hidden = 'Furthermore, this seamless robust paradigm is a testament to progress.';
  const cases = [
    ['tilde fence', ['<!--', '~~~', '-->', prose, `<!-- ${hidden} -->`].join('\n'), 2],
    ['adjacent list marker', ['-<!-- hidden -->', '', `    <!-- ${hidden} -->`, '', prose].join('\n'), 2],
  ];

  for (const [name, text, commentCount] of cases) {
    const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });
    assert.equal(result.stats.maskedHtmlComments, commentCount, `${name}: comment count`);
    assert.equal(
      result.issues.some((issue) => /seamless|robust|paradigm|testament/i.test(issue.text || '')),
      false,
      `${name}: hidden prose must stay hidden`,
    );
    assert.ok(result.issues.some((issue) => issue.type === 'transition' && issue.text === 'Moreover'));
  }
});

test('#123: short HTML comments close at an overlapping delimiter', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';

  for (const comment of ['<!-->', '<!--->']) {
    const result = AIDetector.analyzeText(`${comment}\n${prose}`, { sourceMode: 'rendered-markdown' });
    assert.equal(result.stats.maskedHtmlComments, 1);
    assert.notEqual(result.label, 'Too short', `${comment}: later prose must remain visible`);
    assert.equal(result.issues.find((issue) => issue.type === 'transition').index, comment.length + 1);
  }
});

test('#123: rendered Markdown preserves issue offsets after masked source', () => {
  const sourceOnly = '<!-- This seamless, robust paradigm should stay hidden. -->\r\n';
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const result = AIDetector.analyzeText(sourceOnly + prose, { sourceMode: 'rendered-markdown' });
  const transition = result.issues.find((issue) => issue.type === 'transition');

  assert.ok(transition, 'reader-facing prose should still be analyzed');
  assert.equal(transition.index, sourceOnly.length);
  assert.equal(result.highlight_sentence_for_ai[0].start, sourceOnly.length);
  assert.equal(result.highlight_sentence_for_ai[0].end, sourceOnly.length + prose.length);
});

test('#123: multiline blockquote masking preserves later source offsets', () => {
  const quote = '> This seamless landscape is a testament to progress.\r\n> Moreover, it is a robust paradigm.\r\n';
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const result = AIDetector.analyzeText(quote + prose, { sourceMode: 'rendered-markdown' });
  const transition = result.issues.find((issue) => issue.type === 'transition');

  assert.ok(transition, 'reader-facing prose after the quote should still be analyzed');
  assert.equal(transition.index, quote.length);
  assert.equal(result.highlight_sentence_for_ai[0].start, quote.length);
  assert.equal(result.highlight_sentence_for_ai[0].end, quote.length + prose.length);
  assert.equal(result.stats.quotedLines, 2);
});

test('#123: plain mode preserves legacy blockquote paragraph scoring', () => {
  const text = [
    'We harness plain tools for ordinary work each morning.',
    '> This quoted material should not count against the author.',
    '> It contains another quoted line for the detector.',
    'We navigate routine problems with care before the daily review.',
  ].join('\n');
  const result = AIDetector.analyzeText(text);

  assert.equal(result.score, 6);
  assert.deepEqual(
    result.issues.filter((issue) => issue.type === 'tier2').map((issue) => issue.text),
    ['harness', 'navigate'],
  );
  assert.equal(result.stats.quotedLines, 2);

  const leadingWhitespace = '\n\nMoreover, the editor checked the original document before changing the published account for the morning edition.';
  assert.equal(
    AIDetector.analyzeText(leadingWhitespace).highlight_sentence_for_ai[0].start,
    2,
    'plain-mode highlights start at the sentence, not at the blank lines before it',
  );
});

test('#123: rendered Markdown recognizes blank-first-line and CR-only frontmatter', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const baseline = AIDetector.analyzeText(prose);
  const cases = [
    ['blank-first-line', ['---', '', 'title: Draft', 'description: A comprehensive and pivotal exploration', '---', ''].join('\n')],
    ['CR-only', ['---', '', 'title: Draft', 'description: A comprehensive and pivotal exploration', '---', ''].join('\r')],
  ];

  for (const [name, sourceOnly] of cases) {
    const result = AIDetector.analyzeText(sourceOnly + prose, { sourceMode: 'rendered-markdown' });
    assert.equal(result.stats.maskedFrontmatter, 1, `${name}: frontmatter must be masked`);
    assert.equal(result.score, baseline.score, `${name}: metadata must not affect the score`);
    const transition = result.issues.find((issue) => issue.type === 'transition');
    assert.ok(transition, `${name}: visible prose must still be analyzed`);
    assert.equal(transition.index, sourceOnly.length);
    assert.equal(result.highlight_sentence_for_ai[0].start, sourceOnly.length);
  }
});

test('#123: rendered Markdown does not mistake a thematic break for frontmatter', () => {
  for (const text of [
    ['---', '', 'Moreover, the team described a seamless and robust landscape in the final report.', '', '---'].join('\n'),
    ['---', 'Moreover, the team described a seamless and robust landscape in the final report.', '---'].join('\n'),
  ]) {
    const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });
    assert.equal(result.stats.maskedFrontmatter, 0);
    assert.ok(result.issues.length > 0, 'prose between thematic breaks should remain visible');
  }
});

test('#123: unknown source modes fall back visibly to plain', () => {
  const text = '<!-- Moreover, this seamless and robust paradigm is hidden. -->\nVisible prose has enough words for the detector to score this input normally.';
  const result = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdonw' });

  assert.equal(result.stats.sourceMode, 'plain');
  assert.equal(result.stats.sourceModeFallback, 'rendered-markdonw');
  assert.equal(result.stats.maskedHtmlComments, 0);
  assert.ok(result.issues.length > 0, 'fallback must retain plain-mode behavior');

  for (const requested of ['', false, 0, null]) {
    const fallback = AIDetector.analyzeText(text, { sourceMode: requested });
    assert.equal(fallback.stats.sourceMode, 'plain');
    assert.equal(fallback.stats.sourceModeFallback, requested);
  }

  const omitted = AIDetector.analyzeText(text);
  assert.equal(omitted.stats.sourceModeFallback, undefined);
});

test('#190: many HTML comments avoid quadratic rescanning', () => {
  // Ratio, not budget (#208): a linear masker takes about 4x longer on 4x the
  // comments, while the per-comment full rescan this test exists to catch takes
  // about 13x. An absolute millisecond budget measured the runner's load
  // instead of the masker's complexity, so it failed on slow machines.
  const count = 4000;
  // Every comment contains the unmatched backtick that forced the old
  // implementation to rebuild whole-document code masks per comment.
  const build = (comments) =>
    `${'<!-- ` -->\n'.repeat(comments)}one two three four five six seven eight nine ten`;

  const result = AIDetector.analyzeText(build(count), { sourceMode: 'rendered-markdown' });
  assert.equal(result.stats.maskedHtmlComments, count);

  const { small, large } = timeScaling(build, count / 4, { sourceMode: 'rendered-markdown' });
  assert.ok(
    large < small * 8,
    `masking must not rescan the full document per comment: 4x comments took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`,
  );
});

test('adversarial Markdown scans stay within a bounded time', () => {
  const ordinary = 'one two three four five six seven eight nine ten';
  // Ratio, not budget (#208): every attack is measured at its base size and
  // at 4x, so the assertion is about how the scan scales rather than about
  // how loaded the runner happens to be.
  const attacks = [
    ['unclosed code span', (n) => `${ordinary} ${'`'.repeat(n)}${'a'.repeat(n)}`, 2500],
    ['unclosed anchor', (n) => `${ordinary} ${'<a'.repeat(n)}`, 10000],
    ['heading tab run', (n) => `## 1.1.1${'\t'.repeat(n)}— x\n${ordinary}`, 20000],
    ['long version digits', (n) => `## 1.1.${'1'.repeat(n)}]x — 2026-01-01\n${ordinary}`, 64000],
    ['indented block run', (n) => `- ${' '.repeat(n)}X\rY\n${ordinary}`, 10000],
    ['table delimiter tab run', (n) => `${ordinary}\n-|-${'\t'.repeat(n)}x`, 4000],
    ['thematic break tab run', (n) => `${ordinary}\n***${'\t'.repeat(n)}x`, 4000],
    // U+2028/U+2029 are line terminators under the m flag and also match \s,
    // so a line-anchored ^\s* rescanned the whole run from every line start.
    ['U+2028 line separator run', (n) => `${'w '.repeat(10)}${'\u2028'.repeat(n)}`, 4000],
    ['U+2029 paragraph separator run', (n) => `${'w '.repeat(10)}${'\u2029'.repeat(n)}`, 4000],
    ['mixed U+2028 and space run', (n) => `${ordinary}${'\u2028 \u2029\t'.repeat(n / 4)}`, 4000],
    // Each <li> starts its own line before the HTML separator count, so an
    // unclosed tag or parenthetical can't be rescanned from every item.
    ['unclosed same-line <li> run', (n) => `${ordinary} ${'<li '.repeat(n)}`, 4000],
    ['same-line <li> parenthetical run', (n) => `${ordinary} ${'<li><b>x</b> ('.repeat(n)}`, 2000],
    // #122: the hard-wrap scan only runs when destination is armed, so the
    // existing attacks above never exercise it. These do, with options passed
    // through timeScaling. Three long words keep a line inside the 60-90 band
    // while the word count stays under the 10k too-long gate at 4x, so the
    // measured input is n lines rather than an early return.
    [
      'hard-wrap qualifying-line run (armed destination)',
      (n) => Array.from({ length: n }, () => 'counterrevolutionarinesses counterrevolutionarinesses counterrevolutionarinesses,').join('\n'),
      800,
      { destination: 'literal-newlines' },
    ],
    [
      'hard-wrap structural-line run (armed destination)',
      (n) => Array.from({ length: n }, (_, i) => (i % 2 ? '  mcpserverconfigurationhandler mcpserverconfigurationhandler' : '## mcpserverconfigurationhandler mcpserverconfigurationhandler')).join('\n'),
      800,
      { destination: 'literal-newlines' },
    ],
    [
      'unclosed code span (armed destination)',
      (n) => `${ordinary} ${'`'.repeat(n)}${'a'.repeat(n)}`,
      2500,
      { destination: 'literal-newlines' },
    ],
  ];
  for (const [name, build, base, options] of attacks) {
    const { small, large } = timeScaling(build, base, options);
    assert.ok(
      large < small * 8,
      `${name}: 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`,
    );
  }
});

test('version-heading dash carve-out does not swallow prose after a closed version label', () => {
  const text = '## [1.1.1] Not a version label — 2026-01-01\n\nOne two three four five six seven eight nine ten.';
  const issues = AIDetector.analyzeText(text).issues.filter((issue) => issue.type === 'em-dash');
  assert.equal(issues.length, 1, 'text after a closed version label must keep its prose dash visible');
});

test('repeated Tier 1 phrase does not inflate score linearly', () => {
  const single = AIDetector.analyzeText('We delve into the landscape of many things today.');
  const fivefold = AIDetector.analyzeText(
    'We delve into the landscape. We delve into the landscape. We delve into the landscape. We delve into the landscape. We delve into the landscape of things.'
  );
  assert.ok(
    fivefold.score <= single.score + 20,
    `repeated phrase should not 5× the score (single=${single.score}, fivefold=${fivefold.score})`
  );
});

test('em-dash detector skips definition-list separators (bold term / link + dash)', () => {
  const text = [
    '- **Detect mode** — flag patterns without rewriting anything in the file.',
    '- **Edit mode** — rewrite the file in place and report what changed.',
    '- [agentskills.io](https://agentskills.io) — the SKILL.md format this repo follows.',
    'The catalog lives in one file and a CI check keeps the README count honest.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  const emDashIssues = r.issues.filter((i) => i.type === 'em-dash');
  assert.equal(emDashIssues.length, 0, 'separator-position dashes should not count toward the rate');
});

test('#351: em-dash carve-out covers HTML <li> separators with a strong, b or link lead', () => {
  const items = [
    ['Postgres', 'primary store for orders and invoices'],
    ['Redis', 'cache for session tokens'],
    ['Kafka', 'event bus between services'],
    ['S3', 'long-term storage for exports'],
  ];
  const intro = '<p>The cutover took one evening and two people, and the stack did not change.</p>';
  const strong = [intro, '<ul>', ...items.map(([t, d]) => `<li><strong>${t}</strong> — ${d}</li>`), '</ul>'].join('\n');
  const bold = [intro, '<ol>', ...items.map(([t, d]) => `  <li class="x"><b>${t}</b> (<code>${t.toLowerCase()}</code>) — ${d}</li>`), '</ol>'].join('\n');
  const link = [intro, '<ul>', ...items.map(([t, d]) => `<li><a href="/docs/${t}">${t}</a> — ${d}</li>`), '</ul>'].join('\n');
  for (const [name, text] of [['strong', strong], ['b + code', bold], ['link', link]]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const hits = AIDetector.analyzeText(text, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
      assert.equal(hits.length, 0, `${name} (${sourceMode}): HTML separator dashes should not count`);
    }
  }
});

test('#351: HTML em dashes outside the lead-term separator position still count', () => {
  const intro = '<p>The cutover took one evening and two people, and the stack did not change.</p>';
  // Dash after plain text in an <li>, a prose dash later in a separator item,
  // and dashes in a <p> all remain prose punctuation.
  const plainLead = [intro, '<ul>',
    '<li>Postgres — primary store</li>', '<li>Redis — cache</li>',
    '<li>Kafka — event bus</li>', '<li>S3 — exports</li>', '</ul>'].join('\n');
  const laterDash = [intro, '<ul>',
    '<li><strong>Postgres</strong> — the store — and the oldest box</li>',
    '<li><strong>Redis</strong> — the cache — and the newest box</li>', '</ul>'].join('\n');
  const para = '<p>We moved — slowly — to the new host. Then the disks failed — twice — in one week.</p>';
  for (const [name, text, expected] of [['plain-text lead', plainLead, 4], ['later dash', laterDash, 2], ['paragraph', para, 4]]) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'em-dash');
    assert.equal(hits.length, 1, `${name}: prose dashes must still fire`);
    assert.match(hits[0].text, new RegExp(`^${expected} em dashes`), name);
  }
});

test('#351: HTML <li> separators on one line (minified HTML) are skipped too', () => {
  const items = [
    ['Postgres', 'primary store for orders and invoices'],
    ['Redis', 'cache for session tokens'],
    ['Kafka', 'event bus between services'],
    ['S3', 'long-term storage for exports'],
    ['Nginx', 'reverse proxy in front of the API'],
  ];
  const intro = '<p>The cutover took one evening and two people, and the stack did not change.</p>';
  const strong = intro + '<ul>' + items.map(([t, d]) => `<li><strong>${t}</strong> — ${d}</li>`).join('') + '</ul>';
  const link = intro + '<ul>' + items.map(([t, d]) => `<LI><a href="/docs/${t}">${t}</a> — ${d}</LI>`).join(' ') + '</ul>';
  for (const [name, text] of [['strong', strong], ['uppercase link', link]]) {
    assert.ok(!text.includes('\n'), `${name}: fixture must be a single line`);
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const hits = AIDetector.analyzeText(text, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
      assert.equal(hits.length, 0, `${name} (${sourceMode}): same-line HTML separator dashes should not count`);
    }
  }
});

test('#351: on a single HTML line, dashes outside the lead-term position still count', () => {
  const intro = '<p>The cutover took one evening and two people, and the stack did not change.</p>';
  const plainLead = intro + '<ul><li>Postgres — primary store</li><li>Redis — cache</li>'
    + '<li>Kafka — event bus</li><li>S3 — exports</li></ul>';
  const laterDash = intro + '<ul><li><strong>Postgres</strong> — the store — and the oldest box</li>'
    + '<li><strong>Redis</strong> — the cache — and the newest box</li></ul>';
  const clause = intro + '<ul>'
    + '<li><strong>The committee reviewed the proposal and rejected it</strong> — the chair recorded the dissent.</li>'.repeat(4)
    + '</ul>';
  const proseThenList = '<p>We moved — slowly — to the new host — twice.</p><ul><li><strong>Postgres</strong> — store</li></ul>';
  // An <li> quoted mid-sentence (inline code about markup) is not a list item.
  const quotedMarkup = 'Write each item as `<li><strong>Term</strong> — gloss</li>` and keep it short — we did — twice.';
  for (const [name, text, expected] of [['plain-text lead', plainLead, 4], ['later dash', laterDash, 2], ['bold clause', clause, 4], ['prose before list', proseThenList, 3], ['quoted markup', quotedMarkup, 2]]) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'em-dash');
    assert.equal(hits.length, 1, `${name}: prose dashes must still fire`);
    assert.match(hits[0].text, new RegExp(`^${expected} em dash`), name);
  }
});

test('#351: a bold clause in an HTML <li> is not a lead term; its dash still counts', () => {
  const intro = '<p>The cutover took one evening and two people, and the stack did not change.</p>';
  const text = [intro, '<ul>',
    ...Array(4).fill('<li><strong>The committee reviewed the proposal and rejected it</strong> — the chair recorded the dissent.</li>'),
    '</ul>'].join('\n');
  const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'em-dash');
  assert.equal(hits.length, 1);
  assert.match(hits[0].text, /^4 em dashes/);
});

test('em-dash rate skips dashes inside inline code and fenced code', () => {
  const intro = 'Run the command below from the repo root to check the account.';
  const cases = [
    ['inline --', `${intro} Use \`kubectl exec -n a b -- aws sts get-caller-identity\` here.`],
    ['inline em dash', `${intro} The parser accepts \`a — b\` as one token.`],
    ['backtick fence', `${intro}\n\n\`\`\`sh\nkubectl exec -n a b -- aws sts get-caller-identity\necho "a — b"\n\`\`\``],
    ['tilde fence', `${intro}\n\n~~~\ngit checkout -- README.md\n~~~`],
  ];
  for (const [name, text] of cases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const hits = AIDetector.analyzeText(text, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
      assert.equal(hits.length, 0, `${name} (${sourceMode}): dashes in code must not count`);
    }
  }
});

test('em-dash rate still counts prose dashes next to code', () => {
  const text = [
    'He paused -- then ran `git checkout -- README.md` and waited — the build passed.',
    '',
    '```',
    '- **Flag** — a sample list item quoted in a fence',
    '```',
  ].join('\n');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const hits = AIDetector.analyzeText(text, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
    assert.equal(hits.length, 1, `${sourceMode}: prose dashes must still fire`);
    assert.match(hits[0].text, /^2 em dashes/, `${sourceMode}: a separator inside a fence must not cancel a prose dash`);
  }
  const separator = [
    '- **Force** (`--force`) — overwrite the existing file.',
    '- **Quiet** `-q` — print nothing on success.',
    'The flags combine, and the order does not matter.',
  ].join('\n');
  assert.equal(AIDetector.analyzeText(separator).issues.filter((i) => i.type === 'em-dash').length, 0,
    'separator dashes after a code span stay carved out');
});

test('em-dash rate: a backtick line with a backtick in its info string is not a fence', () => {
  // CommonMark 4.5: the info string of a backtick fence cannot contain a
  // backtick, so this line is inline code, not an opener that never closes.
  const text = [
    '```npm install``` is the first step.',
    '',
    'The build took an hour — the cache was cold — and the tests failed — twice.',
  ].join('\n');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const hits = AIDetector.analyzeText(text, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
    assert.equal(hits.length, 1, `${sourceMode}: prose dashes after the line must count`);
    assert.match(hits[0].text, /^3 em dashes/, sourceMode);
  }
});

test('a backtick line that is not a fence leaves the hashtag count after it visible', () => {
  const text = [
    '```npm install``` is the first step.',
    '',
    'We shipped the release this week.',
    '',
    '#AI #Crypto #Blockchain #DePIN #Mining #Web3 #Solana #Infrastructure #Innovation #Technology',
  ].join('\n');
  const types = new Set(AIDetector.analyzeText(text).issues.map((i) => i.type));
  assert.ok(types.has('hashtag-stuff'), 'hashtags after the line must still count');
});

test('em-dash rate: escaped backticks do not open a code span', () => {
  // CommonMark 6.1: \` is a literal backtick, so prose between two of them stays visible.
  const intro = 'The build took an hour after the cache was cleared again.';
  const escaped = `${intro} Use \\\` for a literal backtick — keep the prose visible — and another \\\` when needed.`;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const hits = AIDetector.analyzeText(escaped, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
    assert.equal(hits.length, 1, `${sourceMode}: dashes between escaped backticks are prose`);
    assert.match(hits[0].text, /^2 em dashes/, sourceMode);
  }
  // must still fire the mask: an escaped run's remaining backticks open a span,
  // and a backslash inside a span does not stop it closing.
  const stillCode = `${intro} Run \\\`\`a — b\` and \`c — d \\\` for the sample.`;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const hits = AIDetector.analyzeText(stillCode, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
    assert.equal(hits.length, 0, `${sourceMode}: dashes inside real code spans must not count`);
  }
});

test('em-dash rate checks the -- boundaries against the unmasked text', () => {
  const count = (text) => AIDetector.analyzeText(text).issues.filter((i) => i.type === 'em-dash');
  const intro = 'The firewall rules changed last week after the audit.';
  assert.equal(count(`${intro} Ports \`8000\`--\`8080\` are open on the staging host.`).length, 0,
    'a -- joined to code spans is a range, not a spaced dash');
  const spaced = count(`${intro} Ports \`8000\` -- \`8080\` are open on the staging host.`);
  assert.equal(spaced.length, 1, 'a spaced -- between code spans is prose');
  assert.match(spaced[0].text, /^1 em dashes/);
});

test('em-dash rate: an unclosed fence masks to the end of the text', () => {
  const prose = 'The build took an hour on the new runner — the cache was cold again.';
  const text = `Run the setup step first.\n\n\`\`\`\nmake setup\n\n${prose}`;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const emDash = (t) => AIDetector.analyzeText(t, { sourceMode }).issues.filter((i) => i.type === 'em-dash');
    assert.equal(emDash(prose).length, 1, `${sourceMode}: the prose alone fires`);
    assert.equal(emDash(text).length, 0, `${sourceMode}: an unclosed fence runs to the end of the text`);
  }
});

test('em-dash separator carve-out holds across U+2028/U+2029 line breaks and Unicode indents', () => {
  // SEPARATOR_DASH_RE skips leading horizontal whitespace (any \s that is not
  // a line terminator), so NBSP- and form-feed-indented items still count as
  // separators after a U+2028/U+2029 break, exactly as they did with ^\s*.
  const items = [
    '- **Detect mode** — flag patterns without rewriting anything in the file.',
    '\u00a0 - **Edit mode** — rewrite the file in place and report what changed.',
    '\f1. [agentskills.io](https://agentskills.io) — the SKILL.md format this repo follows.',
  ];
  const emDash = (text) => AIDetector.analyzeText(text).issues
    .filter((issue) => issue.type === 'em-dash')
    .map((issue) => issue.text);
  for (const sep of ['\n', '\u2028', '\u2029', '\u2028 \u2029\t\u2028']) {
    const label = JSON.stringify(sep);
    // Must not fire: every dash is in separator position.
    assert.deepEqual(
      emDash(`${items.join(sep)}${sep}The catalog lives in one file and a CI check keeps the README count honest.`),
      [],
      `${label}: separator dashes must not count`,
    );
    // Must fire: one prose dash after the separators still counts, alone.
    assert.deepEqual(
      emDash(`${items.join(sep)}${sep}The catalog lives in one file — a CI check keeps the README count honest.`),
      ['1 em dashes in 49 words'],
      `${label}: the prose dash must count`,
    );
    // Must fire: a bold lead with no list marker is not a separator, even
    // when a U+2028 sits where the indent would be.
    assert.deepEqual(
      emDash(`${items.join(sep)}${sep}\u2028**Lead term** — a CI check keeps the README count honest.`),
      ['1 em dashes in 45 words'],
      `${label}: an unlisted bold-lead dash must count`,
    );
  }
});

test('em-dash carve-out covers numbered-list separators too', () => {
  const text = [
    '1. **Install** — run the setup script from the repo root.',
    '2. **Configure** — copy the sample config and set the API token.',
    '3. **Verify** — the status command reports green when everything works.',
    '4) **Cleanup** — remove the temp files once the run finishes.',
    'The whole flow takes about two minutes on a fresh machine.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  const emDashIssues = r.issues.filter((i) => i.type === 'em-dash');
  assert.equal(emDashIssues.length, 0, 'numbered-list separators should not count toward the rate');
});

test('em-dash carve-out covers a bold lead term with a parenthetical (#67)', () => {
  // Found by the self-scan: the bare `- **Term** —` form was carved out but
  // `- **Term** (`slug`) —` was not, though it is the same definition
  // typography. 1 of the 84 counted dashes in CHANGELOG.md was this shape.
  const text = [
    '- **Lingering-attention claims** (`lingering-attention`) — the share-post frame.',
    '- **Narrated candor** (judgment-only) — announcing your disclosure instead of disclosing.',
    'Both rules landed in the same release and share a severity tier.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  assert.equal(r.issues.filter((i) => i.type === 'em-dash').length, 0);
});

test('em-dash carve-out covers Keep-a-Changelog version headings (#67)', () => {
  // `## [3.21.0] — 2026-07-30` joins a label to a value exactly as a list
  // separator does. 32 of the 84 counted dashes in CHANGELOG.md were these.
  const body = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ') + '.';
  const text = `## [3.21.0] — 2026-07-30\n\n${body}\n\n## [3.20.0] — 2026-07-29\n\n${body}`;
  const r = AIDetector.analyzeText(text);
  assert.equal(r.issues.filter((i) => i.type === 'em-dash').length, 0);
});

test('em-dash carve-out stays narrow — prose dashes in a heading still fire (#67)', () => {
  const text = [
    '## Why this matters — and why it did not before now',
    'Short text — with several — prose dashes — packed into it here today.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  assert.ok(r.issues.filter((i) => i.type === 'em-dash').length >= 1);
});

test('hedge-stack does not fire on ordinary negation or inverted questions (#69)', () => {
  // Measured on the human-control corpus: 3 of 4 hedge-stack flags were this
  // over-match. The old pattern allowed two words between modal and adverb.
  const frame = (s) => `The committee reviewed the proposal at length and concluded that it ${s} work as designed, given every constraint documented during the previous quarter.`;
  for (const phrase of ['could not possibly', 'could never possibly', 'could a savage possibly', 'might a person conceivably']) {
    const r = AIDetector.analyzeText(frame(phrase));
    assert.equal(r.issues.filter((i) => i.type === 'hedge-stack').length, 0, `"${phrase}" should not fire`);
  }
  for (const phrase of ['could potentially', 'may eventually unlock', 'might ultimately transform']) {
    const r = AIDetector.analyzeText(frame(phrase));
    assert.ok(r.issues.filter((i) => i.type === 'hedge-stack').length >= 1, `"${phrase}" should still fire`);
  }
});

test('em-dash carve-out requires a list marker — line-initial bold splices still fire', () => {
  const text = [
    '**The architecture** — it scales horizontally without coordination.',
    '**The cache layer** — it absorbs the read traffic before it hits disk.',
    '**The result** — latency drops and throughput climbs on every node.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  const emDashIssues = r.issues.filter((i) => i.type === 'em-dash');
  assert.ok(emDashIssues.length >= 1, 'bold-lead splices outside a list should still count');
});

test('smart-punct signature is not corroborated by separator-only em dashes', () => {
  // Curly quotes + Oxford commas + zero typos + ≥80 words, but every em
  // dash is a list-item separator. Before the carve-out this fired on
  // the dash-as-typography; now the em-dash leg of the co-occurrence
  // requires a non-separator dash.
  const text = [
    '- **Detect mode** — flags “possible issues” without rewriting, so you can review, compare, and decide.',
    '- **Edit mode** — rewrites the file in place and keeps the original wording where it already reads fine.',
    '- **Voice profiles** — casual, professional, and technical presets tune how hard each rule is enforced.',
    'The catalog lives in one file, the CI check keeps the README count honest, and the plugin copy is generated from the root skill so the two can never drift apart in a release.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  const hits = r.issues.filter((i) => i.type === 'smart-punct-signature');
  assert.equal(hits.length, 0, 'separator-only dashes should not complete the co-occurrence signature');
});

test('#351: house-style punctuation does not change authorship outputs', () => {
  // Synthetic contract fixtures, not labeled human-corpus evidence. Change
  // only one apostrophe so word counts, prose dashes, and other hits match.
  const plain = "The editor's notes arrived before lunch, so Mara read the first page while the room was still empty. The report covers labels, dates, and names — each checked against the signed copy in the archive. A short note explains why the final page has a blank line near the bottom. Nobody changed the order of the entries after the clerk counted them on Friday. Later that day, Jo found the folder beside the door and put it back on the shelf. The key remained with the desk clerk until the next shift began, when a runner came to collect the files.";
  const prefixes = ['', 'Delve intricate tapestry pivotal meticulous testament vibrant bustling nestled beacon. '];
  for (const prefix of prefixes) {
    for (const contextMode of ['general', 'technical', 'marketing', 'personal']) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const control = AIDetector.analyzeText(prefix + plain, { contextMode, sourceMode });
        const result = AIDetector.analyzeText(prefix + plain.replace("editor's", 'editor’s'), { contextMode, sourceMode });
        assert.ok(control.stats.wordCount >= 80 && control.stats.wordCount < 150);
        assert.equal(result.stats.wordCount, control.stats.wordCount);
        if (prefix) {
          assert.ok(control.score >= 40 && control.score < 70, 'exercise the corroborator classification boundary');
          assert.equal(control.document_classification, 'MIXED');
        }
        const hits = result.issues.filter(i => i.type === 'smart-punct-signature');
        assert.equal(hits.length, sourceMode === 'plain' ? 1 : 0);
        if (hits.length) {
          assert.equal(hits[0].severity, 'low');
          assert.match(hits[0].suggestion, /not evidence of AI authorship/);
        }
        assert.deepEqual(result.issues.filter(i => i.type !== 'smart-punct-signature'), control.issues,
          'other findings must stay active');
        for (const field of ['score', 'label', 'document_classification', 'confidence_category']) {
          assert.equal(result[field], control[field], `${contextMode}/${sourceMode}: typography changed ${field}`);
        }
        assert.deepEqual(result.class_probabilities, control.class_probabilities);
        assert.deepEqual(result.highlight_sentence_for_ai, control.highlight_sentence_for_ai);
      }
    }
  }
});

test('em-dash detector still fires on mid-sentence splices at the same density', () => {
  const text =
    'The build is fast — under a second — on most machines. The cache helps — especially on cold starts. Deploys run on push — no manual step — and roll back automatically.';
  const r = AIDetector.analyzeText(text);
  const emDashIssues = r.issues.filter((i) => i.type === 'em-dash');
  assert.ok(emDashIssues.length >= 1, 'prose splices should still flag');
});

test('#73: em-dash overuse remains a P2 edit without affecting authorship output', () => {
  const shared = 'The team reviewed the release notes carefully. '.repeat(40);
  const baseline = AIDetector.analyzeText(`${shared}One point, another point, and a final point.`);
  const result = AIDetector.analyzeText(`${shared}One point — another point — and a final point.`);
  const emDashIssues = result.issues.filter((i) => i.type === 'em-dash');

  assert.equal(emDashIssues.length, 1, 'over-limit em dashes must remain visible');
  assert.equal(AIDetector.SEVERITY_LABELS[emDashIssues[0].severity], 'P2');
  assert.equal(result.score, baseline.score, 'em-dash style edits must not change the AI score');
  assert.equal(result.label, baseline.label, 'em-dash style edits must not change the AI label');
  assert.equal(result.document_classification, baseline.document_classification);
  assert.equal(result.confidence_category, baseline.confidence_category);
  assert.deepEqual(result.class_probabilities, baseline.class_probabilities);
  assert.deepEqual(result.highlight_sentence_for_ai, []);
});

test('em-dash detector ignores CLI flags like --save-dev', () => {
  const text = 'Run npm install --save-dev and then npm run build --no-verify --silent. Takes about ten seconds on this machine. The package is installed into node_modules directly after the install command completes successfully.';
  const r = AIDetector.analyzeText(text);
  const emDashIssues = r.issues.filter((i) => i.type === 'em-dash');
  assert.equal(emDashIssues.length, 0, 'CLI flags should not count as em dashes');
});

test('chatbot artifacts score as P0 critical', () => {
  const text = "I hope this helps! Let me know if you need anything else. Great question! Feel free to reach out.";
  const r = AIDetector.analyzeText(text);
  const chatbotIssues = r.issues.filter((i) => i.type === 'chatbot');
  assert.ok(chatbotIssues.length >= 2, `expected chatbot detections, got ${chatbotIssues.length}`);
  assert.equal(AIDetector.SEVERITY_LABELS[chatbotIssues[0].severity], 'P0');
});

test('#663: chatbot artifacts fire before whitespace and at end of text', () => {
  const tail = 'The balance fell last quarter because two customers paid early.';
  for (const phrase of ['Great question!', 'Certainly!', 'Absolutely!', 'Excellent point!']) {
    const r = AIDetector.analyzeText(`${phrase} ${tail}`);
    const chatbotIssues = r.issues.filter((i) => i.type === 'chatbot');
    assert.equal(chatbotIssues.length, 1, `${phrase} followed by a space should flag as chatbot`);
  }
  const atEnd = AIDetector.analyzeText(`The balance fell last quarter because two customers paid early. Certainly!`);
  const atEndIssues = atEnd.issues.filter((i) => i.type === 'chatbot');
  assert.equal(atEndIssues.length, 1, 'a chatbot phrase at the end of the text should flag');
});

test('crypto-shill social post with hashtag block + bullet-NP lists flags', () => {
  // Reported 2026-05-16 as a "skipped" detection. Avoids every Tier 1
  // word ("delve", "robust", "leverage") and substitutes synonyms the
  // wordlist misses, but stacks structural signals: 6-item bullet-NP
  // list, 15-tag hashtag block, "may become one of the most important
  // narratives" future-narrative template, "could potentially" hedge
  // stack, and ten distinct crypto-shill boilerplate phrases.
  const text = `The future of decentralized computational infrastructure is evolving rapidly as blockchain-integrated mining ecosystems continue to merge with artificial intelligence, distributed compute, and tokenized incentive structures.

MineBench represents an interesting example of this emerging sector by combining benchmark-based mining participation, token rewards, and scalable network contribution models into a unified ecosystem designed for long-term sustainability and user engagement.

After several hours of testing, the platform demonstrated:

* Stable mining efficiency
* Reliable pool connectivity
* Optimized RandomX computational performance
* Low failed share rates
* Effective hardware utilization
* Consistent thermal stability

The integration of reward-based participation mechanisms alongside decentralized infrastructure concepts could potentially create new opportunities for community-driven computational networks.

The intersection of AI, DePIN, mining infrastructure, and decentralized compute may become one of the most important narratives of the next market cycle.

#AI #Crypto #Blockchain #DePIN #Mining #Web3 #Solana #RandomX #DecentralizedAI #PassiveIncome #Infrastructure #Innovation #Technology #FutureTech #Tokenomics`;
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('bullet-np-list'), 'expected bullet-np-list flag');
  assert.ok(types.has('hashtag-stuff'), 'expected hashtag-stuff flag');
  assert.ok(types.has('future-narrative'), 'expected future-narrative flag');
  assert.ok(types.has('hedge-stack'), 'expected hedge-stack flag');
  assert.ok(types.has('tier3-phrase-cluster'), 'expected tier3-phrase-cluster flag');
  assert.ok(r.score >= 25, `expected score ≥25 (Some/Moderate), got ${r.score}`);
});

test('"Interesting part of the project:" header opener flags emotional-flatline', () => {
  // The canonical AI list-intro pattern matched "the most interesting
  // part" but missed the bare "Interesting part of X:" section-header
  // form. v3.4 covers both shapes.
  const text = '\nInteresting part of the project:\nSome content follows that talks about the real on-chain tokenomics of the system at length.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('emotional-flatline'), 'expected emotional-flatline flag');
});

test('"the line I keep coming back to" flags lingering-attention', () => {
  const text = 'Recorded with a guest yesterday. The line I keep coming back to is that agents behave like teenagers on an unbounded goal.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('lingering-attention'), 'expected lingering-attention flag');
});

test('"I cannot stop thinking about" flags lingering-attention', () => {
  const text = "I can't stop thinking about the runtime guardrail argument he made near the end of our conversation about agent drift.";
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('lingering-attention'), 'expected lingering-attention flag');
});

test('bare "I keep coming back to X because ..." does NOT flag lingering-attention', () => {
  // Precision carve-out: the bare verb phrase with a reason attached is
  // legitimate analytical writing, so only the noun-anchored frame fires.
  const text = 'I keep coming back to the exit-voice framing because it predicts which engineers quit and which ones file the RFC instead.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('lingering-attention'), 'bare reasoned form must not flag');
});

test('"real on-chain tokenomics" flags real-actual-inflation', () => {
  const text = 'The team is researching real on-chain tokenomics and actual reward sustainability versus electricity cost across the network deployment phase.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('real-actual-inflation'), 'expected real-actual-inflation flag');
});

test('hashtag-stuff does not fire on prose with 2-3 hashtags', () => {
  const text = 'Shipped the new build last night. Catching bugs faster with the new instrumentation. Notes are in the doc, and the next push lands tomorrow. #buildinpublic #devlog';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('hashtag-stuff'), 'should not flag 2 hashtags as hashtag-stuff');
});

test('"load-bearing" flags only allowlisted attributive abstractions (#56)', () => {
  // Every fixture is padded past the wordCount < 10 gate in analyzeText, which
  // returns zero issues before any pattern runs. A shorter fixture asserts
  // nothing: it would pass with the carve-out deleted entirely.
  const lbHits = (text) => {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, `fixture must clear the length gate (wordCount >= 10): ${text}`);
    return { hits: r.issues.filter((i) => /load[- ]bearing/i.test(i.text)), types: new Set(r.issues.map((i) => i.type)) };
  };

  const metaphors = [
    'The load-bearing assumption here is that users will migrate to the platform voluntarily.',
    'That load-bearing claim never gets defended anywhere in the entire twelve page document.',
    'The whole load-bearing invariant rests on a cache that nobody has actually measured.',
  ];
  for (const text of metaphors) {
    const { hits, types } = lbHits(text);
    assert.ok(types.has('tier1'), `expected tier1 flag for metaphor: ${text}`);
    assert.deepEqual(hits.map((h) => [h.type, h.text]), [['tier1', 'load-bearing']],
      `expected only the modifier in the matched span: ${text}`);
  }

  // Preserve existing construction controls while removing the noun denylist.
  for (const noun of ['assumption', 'claim', 'invariant', 'premise', 'constraint',
    'dependency', 'argument', 'abstraction', 'assumptions', 'claims', 'invariants',
    'premises', 'constraints', 'dependencies', 'arguments', 'abstractions']) {
    const text = `The load-bearing ${noun} remained central to the proposal throughout the entire review.`;
    assert.deepEqual(lbHits(text).hits.map((h) => [h.type, h.text]), [['tier1', 'load-bearing']], noun);
  }
  assert.deepEqual(lbHits('The LOAD-BEARING claim remained central to the proposal throughout the entire review.')
    .hits.map((h) => [h.type, h.text]), [['tier1', 'LOAD-BEARING']]);

  const literals = [
    'The wall in the kitchen is load-bearing and must stay in place.',
    'That claim is load-bearing for the argument presented in the final chapter.',
    'The crew inspected the load-bearing structure before work resumed on the bridge.',
    'The load-bearing structure of his argument collapses once you check the second citation.',
    'The load-bearing element supports the roof above the entire second floor.',
    'The load-bearing frame was installed after the concrete had cured completely.',
    'The load-bearing foundation was reinforced before the next floor was added.',
    'The load-bearing test measured the force required to deform the panel.',
    'The load-bearing detail on the drawing specifies the new steel bracket.',
    'The load-bearing corbel was inspected before the crew removed the scaffolding.',
    'The load-bearing insight was repeated throughout the proposal without any supporting evidence.',
    'The load-bearing hidden assumption remained central to the proposal throughout the entire review.',
    'The load-bearing claimants waited outside the courtroom while their lawyer reviewed the evidence.',
    'The panel is load-bearing. Claims about its capacity require an engineering report.',
    'The panel is load-bearing\nClaims about its capacity require an engineering report.',

    'Install a load-bearing wall between the kitchen and the garage today.',
    'The steel load-bearing beam spans twelve feet across the finished basement ceiling.',
    'The concrete load-bearing column in the parking garage was inspected last week.',
    'Every load-bearing joist under the second floor was replaced during the remodel.',
    'The roof load-bearing truss was engineered to handle heavy snow load safely.',
    'These load-bearing trusses were installed by the framing crew earlier this spring.',
    'Each load-bearing member of the frame must meet the local building code.',
    'The load-bearing footing was poured before the inspector arrived on site Monday.',
    'The load-bearing slab under the garage cracked during the cold winter months.',
    'The load-bearing stud spacing must comply with local residential building code requirements.',
    'The old load-bearing partition was replaced with a steel beam last summer.',
    'The load-bearing masonry needs repair before the inspector will sign off here.',
    'The load-bearing lintel above the window was cracked and needed full replacement.',
    'Each load-bearing pier under the deck was set below the frost line.',
    'The load-bearing rafter was replaced after the storm damaged the roof badly.',
    'The load-bearing girder running under the floor was inspected and approved today.',
    'The engineer calculated the load-bearing capacity of the floor before approving the plan.',
    // Optional adjective between `load-bearing` and the structural noun.
    'The crew removed a load-bearing structural wall during the kitchen renovation project.',
    'They reinforced the load-bearing exterior wall before pouring the new concrete footing.',
    // Unhyphenated "load bearing" is ordinary English: `bearing` as a
    // participle, not a compound modifier. The tell is always hyphenated.
    'The heavy load bearing down on the old bridge finally cracked the concrete support.',
    'Engineers reduced the load bearing on the rear axle by shifting the cargo forward.',
    'You could feel the load bearing down on the whole team that entire quarter.',
  ];
  for (const text of literals) {
    const { hits } = lbHits(text);
    assert.equal(hits.length, 0, `out-of-scope use should not fire tier1: ${text}`);
  }
});

test('#107: deterministic unnecessary hyphenation subclasses fire with fixes', () => {
  const cases = [
    ['The team built a research-impact aggregator for the annual reporting workflow.', 'research-impact aggregator', 'research impact aggregator'],
    ['The report summarizes two research-impact aggregations from the external evaluation teams.', 'research-impact aggregations', 'research impact aggregations'],
    ['We agreed on a data-source strategy before rebuilding the ingestion pipeline.', 'data-source strategy', 'data source strategy'],
    ['The guide compares Python-package usage across the supported deployment environments.', 'Python-package usage', 'Python package usage'],
    ['The guide also compares Rust-crate usage across the supported deployment environments.', 'Rust-crate usage', 'Rust crate usage'],
    ['The repository keeps a single-Project Manifest for every supported deployment environment.', 'single-Project Manifest', 'single Project Manifest'],
    ['The audit records a total-downloads figure for every published package each month.', 'total-downloads figure', 'total downloads figure'],
    ['The dashboard reports a life-sciences-native citation count beside each indexed article.', 'life-sciences-native citation count', 'citation count from a life sciences source'],
    ['The old code-base still powers the internal dashboard used by the support team.', 'code-base', 'codebase'],
    ['- Migration note\n    The old code-base remains available while customers finish moving their applications.', 'code-base', 'codebase'],
    ['The old data-set still feeds the internal dashboard used by the support team.', 'data-set', 'dataset'],
    ['The published time-frame leaves enough room for another review before launch.', 'time-frame', 'timeframe'],
    ['The product road-map lists every migration milestone planned for the next quarter.', 'road-map', 'roadmap'],
    ['The service refreshes the dashboard in real-time, even during the nightly import.', 'in real-time', 'in real time'],
    ['The service refreshes the dashboard in real-time every day during the nightly import.', 'in real-time', 'in real time'],
    ['The service refreshes the dashboard in real-time continuously during the nightly import.', 'in real-time', 'in real time'],
    ['The service refreshes the dashboard in real-time as new records arrive for processing.', 'in real-time', 'in real time'],
    ['The service refreshes the dashboard in real-time via the existing event stream.', 'in real-time', 'in real time'],
    ['The current release works out-of-the-box on every operating system we support.', 'works out-of-the-box', 'works out of the box'],
    // #140: Unicode hyphens and the en dash between the words.
    ['The current release works out\u2010of\u2010the\u2010box on every operating system we support.', 'works out\u2010of\u2010the\u2010box', 'works out of the box'],
    ['The current release works out\u2011of\u2011the\u2011box on every operating system we support.', 'works out\u2011of\u2011the\u2011box', 'works out of the box'],
    ['The current release works out\u2013of\u2013the\u2013box on every operating system we support.', 'works out\u2013of\u2013the\u2013box', 'works out of the box'],
    ['That shortcut creates maintenance problems over the long-term, despite its early convenience.', 'over the long-term', 'over the long term'],
    ['That shortcut creates maintenance problems over the long-term across every department.', 'over the long-term', 'over the long term'],
    ['That shortcut creates maintenance problems over the long-term through deferred upgrades.', 'over the long-term', 'over the long term'],
    ['The team plans to keep this compatibility layer for the long-term by design.', 'for the long-term', 'for the long term'],
  ];

  for (const [text, matched, suggestion] of cases) {
    const result = AIDetector.analyzeText(text);
    const hits = result.issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
    assert.equal(hits.length, 1, `expected one unnecessary-hyphenation hit: ${text}`);
    assert.equal(hits[0].text, matched, `unexpected matched text: ${text}`);
    assert.equal(hits[0].suggestion, suggestion, `unexpected suggestion: ${text}`);
    assert.equal(hits[0].severity, 'medium', `hyphenation cleanup should be P2: ${text}`);
  }
});

test('#107: standard compound modifiers and open forms do not fire', () => {
  const clean = [
    'The team ships high-quality reports through a well-tested release process every week.',
    'The highly-skilled editor reviewed the draft before the scheduled publication date.',
    'A family-owned consultancy maintains the third-party integration for our regional offices.',
    'The real-time dashboard shows a field-normalized score from the open-access dataset.',
    'The service publishes changes in real-time monthly reports for each customer account.',
    'The service publishes changes in real-time supply chain analytics for each customer.',
    'The long-term plan includes out-of-the-box support for server-side rendering.',
    'The system improved over the long-term planning horizon measured by the research team.',
    'The report compares results in real-time and historical dashboards for each customer.',
    'The report compares performance over the long-term and short-term planning horizons.',
    'The codebase stores each dataset and roadmap in the same project workspace.',
    'We agreed on a data source strategy before rebuilding the ingestion pipeline.',
  ];

  for (const text of clean) {
    const result = AIDetector.analyzeText(text);
    const hits = result.issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
    assert.equal(hits.length, 0, `legitimate compound should stay clean: ${text}`);
  }
});

test('#107: protected spans are excluded from unnecessary-hyphenation detection', () => {
  const text = [
    'The docs mention `data-source strategy` only as a literal compatibility key.',
    'The file lives at docs/code-base/notes.md beside the archived code-base.md document.',
    'The Windows copy lives at C:\\docs\\code-base\\notes.md for legacy users.',
    'The Windows fixture directory is C:\\fixtures\\code-base for legacy users.',
    'Run the command with --code-base before starting the local service.',
    'Run the command with -code-base before starting the local service.',
    'The migration guide says "the old code-base remains available" for legacy users.',
    "The migration guide calls this 'the old code-base' for legacy users.",
    "The migration guide calls this 'the user's old code-base remains available' for legacy users.",
    'The migration guide calls this ‘the old code-base’ for legacy users.',
    `The migration guide says "${'word '.repeat(120)}the old code-base remains available" for legacy users.`,
    'See https://example.com/guides/code-base for the archived implementation notes.',
    'The archived exports are named code-base.csv and code-base.go for legacy users.',
    '> The old code-base remains available to teams migrating legacy applications.',
    '```text',
    'Python-package usage and works out-of-the-box are fixture strings here.',
    '```',
    '',
    '    The old code-base remains in this top-level indented code block.',
  ].join('\n');

  const result = AIDetector.analyzeText(text);
  const hits = result.issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
  assert.equal(hits.length, 0, `protected text should not fire: ${JSON.stringify(hits)}`);
});

test('#107: proper nouns, identifiers, and version strings stay protected', () => {
  const protectedForms = [
    'Code-Base Enterprise publishes its quarterly release notes for customers today.',
    'Road-Map Analytics shared its annual report with the engineering group today.',
    'Research-Impact Aggregator Enterprise shared its annual report with customers today.',
    'Data-Source Strategy Analytics shared its annual report with customers today.',
    'The CODE-BASE heading is a product label used by the documentation team.',
    'Install the code-base package before running the local development server today.',
    'Use the .code-base selector when styling the legacy navigation component today.',
    'The code-base config key remains supported for older deployment manifests today.',
    'The current package release is code-base@2.4.1 for supported production systems.',
    'The migration still targets code-base-v2 across all supported production systems.',
    'The deployment identifier code-base remains supported across production systems today.',
    'The filename is code-base, which the migration script still recognizes for compatibility.',
    'The folder named road-map remains available to older deployment scripts today.',
    'The release notes quote "the old\ncode-base remains available" for compatibility.',
    "The release notes quote 'the old\ncode-base remains available' for compatibility.",
    'See https://example.com/guides/(code-base) for the archived implementation notes today.',
  ];

  for (const text of protectedForms) {
    const hits = AIDetector.analyzeText(text).issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
    assert.equal(hits.length, 0, `proper noun or identifier should stay protected: ${text}`);
  }

  const prose = AIDetector.analyzeText(
    'The old code-base still powers the internal dashboard used by the support team.'
  );
  assert.equal(
    prose.issues.filter((issue) => issue.type === 'unnecessary-hyphenation').length,
    1,
    'ordinary lowercase prose must still fire'
  );

  const keyAsAdjective = AIDetector.analyzeText(
    'The key code-base migration remains unfinished while the support team reviews it.'
  );
  assert.equal(
    keyAsAdjective.issues.filter((issue) => issue.type === 'unnecessary-hyphenation').length,
    1,
    'an adjectival "key" must not be mistaken for an identifier cue'
  );
});

test('#107: punctuation-adjacent flags and single-component paths stay protected', () => {
  const protectedForms = [
    'Use (--code-base) when starting the local compatibility service for older clients.',
    'Pass ,--code-base when starting the local compatibility service for older clients.',
    'Use [--code-base] when documenting the local compatibility service for older clients.',
    'Set mode=--code-base when starting the local compatibility service for older clients.',
    'The Windows file lives at C:\\code-base for users of the legacy client.',
    'The portable file lives at C:/code-base for users of the legacy client.',
    'The home-directory file lives at ~/code-base for users of the legacy client.',
    'The root-level file lives at /code-base for users of the legacy client.',
    'The generated output is copied into code-base/ during every local release build.',
    'The relative file lives at ./code-base for users of the legacy client.',
    'The parent-relative file lives at ../code-base for users of the legacy client.',
    `The generated file lives at /${'a'.repeat(65)}-code-base for users of the legacy client.`,
    `The generated Windows file lives at C:\\${'a'.repeat(65)}-code-base for legacy users.`,
  ];

  for (const text of protectedForms) {
    const hits = AIDetector.analyzeText(text).issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
    assert.equal(hits.length, 0, `flag or path should stay protected: ${text}`);
  }

  const prose = AIDetector.analyzeText(
    'Outside those literal paths, the old code-base remains ordinary prose and needs editing.'
  );
  assert.equal(
    prose.issues.filter((issue) => issue.type === 'unnecessary-hyphenation').length,
    1,
    'nearby prose must still fire'
  );
});

test('#107: frontmatter, YAML, Markdown tables, and HTML attributes stay protected', () => {
  const text = [
    '---',
    'title: Code-base migration notes',
    'tags:',
    '  - code-base',
    '---',
    '',
    'release-name: code-base',
    'legacy-tags:',
    '  - road-map',
    '',
    '| Setting | Legacy value |',
    '| --- | --- |',
    '| package | code-base |',
    '',
    '<div data-package=code-base class=road-map>Rendered content remains ordinary prose here.</div>',
  ].join('\n');

  const hits = AIDetector.analyzeText(text).issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
  assert.equal(hits.length, 0, `metadata should stay protected: ${JSON.stringify(hits)}`);

  const prose = AIDetector.analyzeText(
    'After the metadata, the old code-base remains ordinary prose and needs editing today.'
  );
  assert.equal(
    prose.issues.filter((issue) => issue.type === 'unnecessary-hyphenation').length,
    1,
    'ordinary prose outside metadata must still fire'
  );

  const labelledProse = AIDetector.analyzeText(
    'Note: the old code-base remains ordinary prose and still needs editing before publication.'
  );
  assert.equal(
    labelledProse.issues.filter((issue) => issue.type === 'unnecessary-hyphenation').length,
    1,
    'a capitalized prose label must not be mistaken for unfenced YAML'
  );
});

test('#107: adversarial filename masking remains within a linear-time budget', () => {
  const prefix = 'The generated identifier below has no filename extension and must remain safe to scan.';
  const attacks = [
    ['hyphen run', (n) => `${prefix} ${'a-'.repeat(n)}a`, 750],
    ['path segments', (n) => `${prefix} ${'segment/'.repeat(n)}`, 1000],
  ];
  for (const [name, build, base] of attacks) {
    const { small, large } = timeScaling(build, base);
    assert.ok(
      large < small * 8,
      `${name}: 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`,
    );
  }
});

test('#107: long closed quotations are masked without a length cutoff', () => {
  const text = `The release notes quote "${'word '.repeat(3600)}the old code-base remains available" for compatibility.`;
  const hits = AIDetector.analyzeText(text).issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
  assert.equal(hits.length, 0, 'quoted material must stay protected below the analyzer word limit');
});

test('#107: copyedit-only findings do not affect score or trinary classification', () => {
  const clean = 'The team reviewed the release notes before publishing them to customers. Everyone checked the examples, links, headings, and migration steps before the final approval meeting.';
  const copyedits = 'The code-base and data-set updates follow the time-frame in the road-map. The service runs in real-time, works out-of-the-box, and remains supported over the long-term for every customer.';
  const baseline = AIDetector.analyzeText(clean);
  const result = AIDetector.analyzeText(copyedits);

  assert.ok(
    result.issues.filter((issue) => issue.type === 'unnecessary-hyphenation').length >= 7,
    'fixture must contain enough distinct copyedits to exercise the short-document threshold'
  );
  assert.equal(result.score, baseline.score, 'copyedit-only issues must not change the AI score');
  assert.equal(result.label, baseline.label, 'copyedit-only issues must not change the AI label');
  assert.equal(result.document_classification, baseline.document_classification);
  assert.deepEqual(result.class_probabilities, baseline.class_probabilities);
  assert.deepEqual(
    result.highlight_sentence_for_ai,
    [],
    'copyedit-only issues must not create AI-highlight regions'
  );
});

test('"verbatim" is Tier 3: single use stays clean, overuse flags by density', () => {
  // Tier 3 words fire only at density (max(3, 3% of words)), so a lone
  // "verbatim" — including the legal/QA term-of-art use — never flags, and the
  // word only surfaces when the writer leans on it.
  const single = AIDetector.analyzeText(
    'The packaging step copies the in-app resource verbatim into the extension bundle today.'
  );
  assert.ok(!single.tooShort, 'single-use fixture must clear the length gate');
  assert.equal(
    single.issues.filter((i) => i.type === 'tier3' && /verbatim/i.test(i.text)).length,
    0,
    'one "verbatim" is below the density floor and should not flag'
  );

  // The term of art repeated once in a normal sentence also stays clean.
  const termOfArt = AIDetector.analyzeText(
    'The verbatim transcript was entered into evidence during the second day of the hearing.'
  );
  assert.equal(
    termOfArt.issues.filter((i) => i.type === 'tier3' && /verbatim/i.test(i.text)).length,
    0,
    'a single term-of-art use should not flag'
  );

  // Repeated uses in a short piece clear max(3, floor(wordCount * 0.03)).
  const overused = AIDetector.analyzeText(
    'He copied the file verbatim, read the note verbatim, typed the line verbatim, and repeated it verbatim to the room.'
  );
  const hits = overused.issues.filter((i) => i.type === 'tier3' && /verbatim/i.test(i.text));
  assert.ok(hits.length > 0, 'repeated "verbatim" uses in a short piece should flag tier3 density');
});

test('"quietly" clusters with another Tier 2 word flags tier2', () => {
  // "quietly" alone in a paragraph should not fire; paired with another
  // Tier 2 word in the same paragraph it should produce a tier2 issue.
  const single = AIDetector.analyzeText('The team quietly shipped the update last week without any announcement.');
  const singleTypes = new Set(single.issues.map((i) => i.type));
  assert.ok(!singleTypes.has('tier2'), 'single "quietly" should not fire tier2 on its own');

  const clustered = AIDetector.analyzeText('The team quietly worked to harness new opportunities, building the platform without any announcement.');
  const clusteredTypes = new Set(clustered.issues.map((i) => i.type));
  assert.ok(clusteredTypes.has('tier2'), 'expected tier2 flag when "quietly" clusters with another Tier 2 word');
});

test('"deeply" joins a tier2 cluster only in significance collocations', () => {
  // "deeply" is conditional Tier 2: bare uses never count toward a cluster,
  // even next to another Tier 2 word — the base rate of literal "deeply"
  // in human prose is too high for an unconditional entry.
  const literal = [
    'The parser handles deeply nested JSON, and getting the indentation right is crucial for readability.',
    'I care deeply about this work, and the reality is more nuanced than the headline suggests.',
    'This helper is deeply coupled to the session object; could we facilitate testing by injecting it?',
  ];
  for (const text of literal) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('tier2'), `literal "deeply" must not cluster: ${text}`);
  }

  // The significance collocation DOES count when a second Tier 2 word
  // shares the paragraph...
  const clustered = AIDetector.analyzeText('The team is deeply committed to helping partners harness the new platform across every region.');
  const clusteredTypes = new Set(clustered.issues.map((i) => i.type));
  assert.ok(clusteredTypes.has('tier2'), 'expected tier2 when "deeply committed" clusters with another Tier 2 word');

  // ...but the collocation alone, with no second Tier 2 word, stays clean.
  const lone = AIDetector.analyzeText('The billing module is deeply integrated with the ledger, so invoice edits show up in both places.');
  const loneTypes = new Set(lone.issues.map((i) => i.type));
  assert.ok(!loneTypes.has('tier2'), 'lone "deeply integrated" must not fire tier2 by itself');
});

test('#547: evaluative adjectives cluster as Tier 2 but never fire alone', () => {
  const tier2Words = (r) => r.issues.filter((i) => i.type === 'tier2').map((i) => i.text.toLowerCase());

  // Two or more of dependable / clearer / practical / steady in one paragraph flag.
  const clusters = [
    ['The new release gives teams a dependable, practical way to ship. Deploys feel steady, and reviews get clearer from day one.', ['dependable', 'practical', 'steady', 'clearer']],
    ['A practical plan matters here. It keeps the rollout steady and the handoffs dependable for every team.', ['practical', 'steady', 'dependable']],
    // Two hits is the threshold: exactly one new word plus one existing entry.
    ['The new dashboard is practical, and it helps us streamline the weekly review for every team.', ['practical', 'streamline']],
  ];
  for (const [text, expected] of clusters) {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, `fixture must be scored: ${text}`);
    assert.deepEqual(tier2Words(r).sort(), [...expected].sort(), `expected a tier2 cluster: ${text}`);
  }

  // One listed word used for a stated property, ordinary technical prose,
  // and unlisted variants ("practically" meaning almost, bare "clear") stay clean.
  const clean = [
    'The fix is practical because it needs no schema change and no downtime.',
    'Rainfall was steady at two millimeters an hour through the night.',
    'The new font makes the axis labels clearer on small screens.',
    'This section walks through a practical example of retrying a request with exponential backoff.',
    'The old pump was dependable for eleven years before the seal finally failed.',
    'The disk is practically full, and the logs are clear about which job wrote the files.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, `fixture must be scored: ${text}`);
    assert.deepEqual(tier2Words(r), [], `must not fire tier2: ${text}`);
  }

  // Exact forms only: each unlisted variant beside a known Tier 2 word stays
  // below the threshold, so a variant that started counting would fail here.
  const variants = ['practically', 'clear', 'clearly', 'steadier', 'steadily', 'dependably'];
  for (const variant of variants) {
    const text = `We harness the old scheduler, and the result is ${variant} what the team wanted last spring.`;
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, `fixture must be scored: ${text}`);
    assert.deepEqual(tier2Words(r), [], `variant "${variant}" must not join a tier2 cluster`);
  }
});

test('bullet-np-list does not fire on prose containing short verb-form bullets', () => {
  // Genuine list items with finite verbs should not trip the bare-NP
  // detector. The verb-token guard is what keeps todo lists, changelog
  // entries, and step-by-step instructions out of the false-positive
  // bucket.
  const text = `Today's changelog:

* fixed the auth bug that was hitting Safari users
* removed the legacy webhook handler that nobody calls anymore
* added a retry on the token refresh path
* shipped the new build to staging this morning
* will deploy to prod after the smoke tests pass

That's the full list for this push.`;
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('bullet-np-list'), 'verb-form bullets should not trip bare-NP detector');
});

test('tier3-phrase fires on per-phrase repetition (>=2 hits)', () => {
  // The same boilerplate phrase used twice in one piece. Isolates the
  // per-phrase density rule from the cluster rule — cluster needs >=3
  // distinct phrases, this one needs >=2 hits of one phrase.
  const text = 'The integration of payments matters for adoption. The integration of identity is the next step. Both unlock material flows.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('tier3-phrase'), 'expected tier3-phrase flag for 2x repetition');
});

test('tier3-phrase-cluster fires on 3 distinct phrases at density 1 each', () => {
  // The cluster-rule boundary: each phrase appears only once, but three
  // distinct phrases stacked is the LLM-self-varies-boilerplate shape.
  // Per-phrase rule should NOT fire here; cluster rule should.
  const text = 'The team works on decentralized compute. Their thesis is community-driven and the long-term sustainability of the network matters most. Adoption is improving.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('tier3-phrase-cluster'), 'expected tier3-phrase-cluster flag at 3 distinct phrases');
  assert.ok(!types.has('tier3-phrase'), 'per-phrase rule should NOT fire when each phrase appears once');
});

test('tier3-phrase span dedup: overlapping regex matches count as one phrase', () => {
  // "designed for long-term sustainability" matches both
  // "designed for long-term" AND "long-term sustainability" — the second
  // is contained in the first. Span-dedup keeps this as one distinct hit.
  const text = 'This protocol is designed for long-term sustainability and nothing else.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('tier3-phrase-cluster'), 'overlapping matches should not stack toward cluster threshold');
});

test('emotional-flatline opener fires at position 0 (no leading newline)', () => {
  // Earlier (^|\n) form silently missed bare openers at true start of
  // input. /m flag fixes it.
  const text = 'Interesting part of the project:\nThey shipped in two weeks.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('emotional-flatline'), 'expected emotional-flatline at position 0');
});

test('emotional-flatline stays visible without moving the authorship score', () => {
  // #82: compare nearly identical prose so the assertion isolates the category
  // weight instead of assuming every other scoring input remains at zero.
  const text = 'What surprised me most was the rollback time: eleven seconds across all three production hosts after the database migration completed without retries.';
  const control = 'The detail I remember best was the rollback time: eleven seconds across all three production hosts after the database migration completed without retries.';
  const r = AIDetector.analyzeText(text);
  const baseline = AIDetector.analyzeText(control);
  const hits = r.issues.filter((i) => i.type === 'emotional-flatline');
  assert.deepEqual(baseline.issues, [], `control sentence must stay clean: ${JSON.stringify(baseline.issues)}`);
  assert.deepEqual(r.issues.map((i) => i.type), ['emotional-flatline'], `target sentence has confounding findings: ${JSON.stringify(r.issues)}`);
  assert.equal(hits.length, 1, `expected one emotional-flatline hit, got ${JSON.stringify(hits)}`);
  assert.equal(r.score, baseline.score, `style-only emotional-flatline changed score from ${baseline.score} to ${r.score}`);
  assert.deepEqual(
    r.highlight_sentence_for_ai,
    [],
    `style-only emotional-flatline must not create AI sentence highlights: ${JSON.stringify(r.highlight_sentence_for_ai)}`,
  );
});

test('bullet-np-list ignores bullets inside fenced code blocks', () => {
  // CLI flag docs / option dumps inside ``` fences are not prose AI
  // scaffolding. False-positive that would fire on most READMEs.
  const text = "Run with one of these modes via `--mode`:\n\n```\n- unit\n- smoke\n- integration\n- e2e\n- perf\n- stress\n```\n\nDefaults to `unit` if omitted.";
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('bullet-np-list'), 'bullets inside code fences should not flag');
});

test('bullet-np-list flushes on 2+ blank lines between bullet sections', () => {
  // A single blank line is normal Markdown spacing inside one list.
  // Two or more blank lines separate visually-disjoint sections — those
  // should not merge into one long run.
  const text = '* alpha\n* beta\n\n\nA paragraph of prose.\n\n\n* gamma\n* delta\n* epsilon';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('bullet-np-list'), 'sections separated by 2+ blank lines should not merge');
});

test('hashtag-stuff matches tags after sentence punctuation', () => {
  // Hashtags immediately following sentence punctuation — common in
  // LinkedIn/X trailing blocks. The prior regex char class `[\s\\]`
  // had a literal backslash and silently missed any tag not preceded
  // by whitespace.
  const text = "Built a thing this week.\n#startup #crypto #web3 #ai #devlog #shipping #foundermode";
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('hashtag-stuff'), 'expected hashtag-stuff on 7-tag trailing block');
});

test('hashtag-stuff excludes URL fragments from the count', () => {
  // URL anchors like example.com/page#section must not count toward
  // the hashtag threshold or every doc post with a fragment link
  // would false-positive.
  const text = 'See the spec at example.com/api#auth and the deploy guide at example.com/ops#rollback and the troubleshooting notes at example.com/help#errors and the changelog at example.com/log#latest. Also kb.example.com/faq#section1 and forum.example.com/t/123#post-4 round out the references.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('hashtag-stuff'), 'URL fragments should not count as hashtags');
});

test('hashtag-stuff excludes links to headings from the count', () => {
  // The extra sentence keeps short cases above the minimum length.
  const typesFor = (text, options) => new Set(
    AIDetector.analyzeText(`${text}\n\nThis sentence only makes the text long enough to analyze.`, options)
      .issues.map((i) => i.type),
  );
  const sections = ['install', 'usage', 'options', 'plugins', 'testing', 'license', 'faq'];
  const cases = {
    'Markdown table of contents': sections.map((s) => `- [The ${s} section](#${s})`).join('\n'),
    'angle-bracket targets': sections.map((s) => `- [The ${s} section](<#${s}>)`).join('\n'),
    'spaced targets': sections.map((s) => `- [The ${s} section]( #${s} )`).join('\n'),
    'HTML links': sections.map((s) => `<a href="#${s}">The ${s} section</a>`).join(' '),
    'HTML links with spaces': sections.map((s) => `<a href = "#${s}">The ${s} section</a>`).join(' '),
  };
  for (const [label, text] of Object.entries(cases)) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const types = typesFor(text, { sourceMode });
      assert.ok(!types.has('hashtag-stuff'), `${label} (${sourceMode}) should not count as hashtags`);
    }
  }
  const linkedTags = sections.map((s) => `[#${s}](https://example.com/tag/${s})`).join(' ');
  assert.ok(typesFor(linkedTags).has('hashtag-stuff'), 'a block of linked tags should still flag');
});

test('hashtag-stuff excludes issue and PR references from the count', () => {
  // `#88` in prose is a GitHub issue reference, not a tag. A changelog
  // paragraph routinely cites six of them, and every such paragraph scored
  // as a stuffed hashtag block. Found when this repo's own README linked an
  // issue and the detector flagged the README.
  const text = 'The regression came in through #88 and stayed hidden until #91 landed. I reverted #92, reopened #93, and then #94 turned out to be the same bug in a different file. #95 is the follow up that fixes it, and #96 tracks the test we still owe.';
  const types = new Set(AIDetector.analyzeText(text).issues.map((i) => i.type));
  assert.ok(!types.has('hashtag-stuff'), 'issue references should not count as hashtags');
});

test('hashtag-stuff excludes hex colours and preprocessor directives', () => {
  // `#fff` is a colour and `#include` is a directive. Both appear in
  // technical prose well past six per post.
  const css = 'Background is #fff in light mode and #eee in dark. Body text sits at #1a2b3c, muted text at #6b7280, the link colour is #2563eb, hover is #1d4ed8, and the one accent is #f59e0b on the button.';
  // 8-character RGBA values, so dropping the {8} alternative is caught.
  const rgba = 'Palette is #1a2b3cff for body and #6b7280ee muted and #2563ebdd links and #1d4ed8cc hover and #f59e0bbb accent and #0a1b2cdd border today.';
  const c = 'Put #include <stdio.h> first, then #include <stdlib.h>, then #include <string.h>. Add #include <unistd.h> and #include <fcntl.h> after those, and guard the block with #ifndef and #endif so it stays idempotent.';
  for (const [label, text] of [['hex colours', css], ['rgba colours', rgba], ['directives', c]]) {
    const types = new Set(AIDetector.analyzeText(text).issues.map((i) => i.type));
    assert.ok(!types.has('hashtag-stuff'), `${label} should not count as hashtags`);
  }
});

test('hashtag-stuff ignores hashes inside code spans and fences', () => {
  // A tag in backticks is the author documenting the syntax, not using it.
  // Every span here is a tag isSocialTag would otherwise KEEP, so the count is
  // 6 without masking and 0 with it. An earlier version of this fixture quoted
  // #88 and #fff, which the carve-outs already removed, so it passed with
  // inline masking deleted and tested nothing.
  const inline = 'The escape rules trip people up. Write `#AI` for the tag, `#Innovation` for the category, `#Startups` for the vertical, `#Leadership` for the theme, `#Growth` for the metric, and `#FutureOfWork` when you mean the movement.';
  const fenced = 'Here is the config we ship by default, and it has not changed in a year:\n\n```\n#alpha\n#beta\n#gamma\n#delta\n#epsilon\n#zeta\n```\n\nEverything below that line is user overridable and nothing above it is.';
  for (const [label, text] of [['inline code', inline], ['fenced code', fenced]]) {
    const types = new Set(AIDetector.analyzeText(text).issues.map((i) => i.type));
    assert.ok(!types.has('hashtag-stuff'), `${label} should not count as hashtags`);
  }
});

test('hashtag-stuff still counts short hex-shaped words, which are real tags', () => {
  // #b2b, #e2e, #dad, #cafe, #ace and #face are ordinary tags. Carving out
  // 3- and 4-digit hex to catch CSS palettes silently deleted true positives on
  // the stuffed-block shape, so only 6- and 8-char forms CONTAINING A DIGIT are
  // subtracted: #decade and #facade are a-f words, not colours.
  const gtm = 'Great conversation on the go-to-market motion this week with the whole revenue team here.\n#b2b #e2e #saas #growth #ace #fade';
  const family = 'Weekend was good and the whole family got outside for once this month together.\n#dad #cafe #beef #face #travel #weekend';
  const decade = 'Reflecting on the last ten years of shipping developer tools to teams everywhere here.\n#decade #facade #deface #beaded #effaced #growth';
  // Four spaces under a list marker is a paragraph continuation, not a code
  // block, which is why indented runs are not masked.
  const listed = '- We shipped the detector and the whole team is happy with how it landed today.\n\n    #AI #Innovation #FutureOfWork #MachineLearning #Leadership #Growth';
  for (const [label, text] of [['b2b/e2e block', gtm], ['dad/cafe block', family], ['a-f word tags', decade], ['tags under a list item', listed]]) {
    const types = new Set(AIDetector.analyzeText(text).issues.map((i) => i.type));
    assert.ok(types.has('hashtag-stuff'), `${label} should still flag as hashtag stuffing`);
  }
});

test('hashtag-stuff still fires on a tag block that also cites an issue', () => {
  // The carve-outs subtract non-tag forms; they must not let a real block
  // through because a `#88` sits beside it.
  const text = 'Closed out #88 today and the release is live for everyone.\n#AI #Innovation #FutureOfWork #MachineLearning #Leadership #Growth #Startups';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('hashtag-stuff'), 'expected hashtag-stuff on a 7-tag block');
  assert.equal(
    r.issues.find((i) => i.type === 'hashtag-stuff').text,
    '7 hashtags',
    'the issue reference must not be counted as a tag'
  );
});

test('hashtag-stuff still fires on tags spread inline through a post', () => {
  // Masking code and subtracting non-tag forms must not weaken the inline
  // shape, which is the one a trailing-block-only rule would miss.
  const text = 'Loving the #AI space right now, especially #MachineLearning and #DeepLearning, plus #Startups and #Innovation and #FutureOfWork keep me busy every single day of the week.';
  const types = new Set(AIDetector.analyzeText(text).issues.map((i) => i.type));
  assert.ok(types.has('hashtag-stuff'), 'expected hashtag-stuff on 6 inline tags');
});

const featuresHit = (text) =>
  AIDetector.analyzeText(text).issues.find((i) => i.type === 'tier1-clarity' && /^features$/i.test(i.text));

test('tier1-clarity flags "features" used as a verb', () => {
  // Copula avoidance: "X features Y" stands in for "X has Y".
  for (const text of [
    'The new app features a clean dashboard and a fast search bar that most users liked.',
    'The album features guest vocals from three artists who toured with the band last year.',
    'The cake, which also features blueberries and a bit of chocolate, takes about an hour.',
  ]) {
    assert.ok(featuresHit(text), `expected tier1-clarity on: ${text}`);
  }
});

test('features: residual precision checks from #384', () => {
  // Indirect questions: "which/what features" is a noun after a question verb or at sentence start.
  for (const text of [
    'Decide which features matter most to our users this quarter, before choosing a plan.',
    'Decide what features matter most to our users this quarter, before choosing a plan.',
    'Decide which features apply to your team before you choose a plan for the year.',
    'Check which features rely on the API before you migrate any of the older workspaces.',
    'Find out which features family members can share on the plan before you upgrade it.',
    'Check which features also work offline before we choose a plan for the whole team.',
    'Check which features regularly fail when customers upload large files from home.',
    'Decide which features the team should prioritize before the next release ships to users.',
    'Tell me what features a customer can disable from the settings page in the app.',
    'Tell me what features a customer ordered from the catalog last year.',
    'Tell me which features a dashboard and export tools can disable for our users.',
    'Identify which features two teams requested during the planning meeting last week.',
    'Which features matter most depends on the size of the team and the plan you choose.',
    'Pick a phone whose features fit your budget and the apps you need every single day.',
    'Tell me which features a customer, with administrator access, can disable.',
    'Tell me which features a customer, with administrator access, actually can disable.',
    'Tell me what features a dashboard, which users can customize, includes.',
    'Tell me which features a dashboard, which we customized yesterday, supports.',
  ]) {
    assert.equal(featuresHit(text), undefined, `question noun read as a verb: ${text}`);
  }
  for (const text of [
    'Check what features a dashboard and export tools, before you proceed to the next step.',
    'Tell me which features a dashboard, before we close the project and go home.',
  ]) {
    assert.ok(featuresHit(text), `question verb skipped: ${text}`);
  }
  // Any other lead keeps the pre-#384 behaviour: relative clauses stay verb findings...
  for (const text of [
    'The new enterprise service, which features a dashboard, serves teams everywhere in the world.',
    'This is what features prominently in every review over the past year.',
    'This is the one dish which features heavily in every review we read over the past year.',
    'We tested a library which features dashboards and reports for every department in the company.',
    'We tested a library which features occasionally updated dashboards for every department.',
    'We listened to a track which features guest vocals from two local artists on the chorus.',
    'We listened to the bonus track which features guest vocals from two local artists on the chorus.',
    'Read the review which features detailed comparisons of every plan we tested this year.',
    'Read our detailed review which features comparisons of every plan we tested this year.',
    'We completed a security check which features detailed diagnostics for each device in the network.',
    "We listened to the editor's pick which features guest vocals from two local artists on the chorus.",
    'The library (which features a dashboard and report builder) serves every department in the company.',
  ]) {
    assert.ok(featuresHit(text), `relative-clause verb missed: ${text}`);
  }
  // ...and existing noun evidence still applies.
  for (const text of [
    'We discussed which features we should remove from the next release of the app.',
    'I asked the team which features they want most before we plan the next quarter.',
    'Before we choose a plan, which features can we use offline when we travel for work?',
    'Security features support for older protocols on devices without hardware acceleration.',
    'The scripting features support for loops but reject while loops in the embedded language.',
    'The experimental features support for loops but reject while loops in the embedded language.',
    'The accessibility features support for-profit organizations that assist people with disabilities.',
  ]) {
    assert.equal(featuresHit(text), undefined, `noun read as a verb: ${text}`);
  }
  // Deferred cases from #384 / #387: singular verb subjects for "support for".
  // The plural-noun subject cases (like "The experimental features support for loops") 
  // continue to correctly read as nouns because of their determiner/adjective context.
  for (const text of [
    'A library features support for asynchronous requests when the device goes offline.',
    'The library features support for asynchronous requests when the device goes offline.',
    'Our library features support for asynchronous requests across every supported device in our network.',
    'This library features support for asynchronous requests across every supported device in our network.',
    'That JavaScript library features support for rendering interactive charts in real time.',
    'The JavaScript library features support for rendering interactive charts in real time.',
    'This Windows 11 app features support for dark mode across the full platform.',
    'The Windows 11 app features support for dark mode across the full platform.',
    'In 2024 the library features support for asynchronous requests across every region.',
    'The 2024 release features support for dark mode across every region we serve.',
    'The 365 app features support for offline mode across every region we serve.',
    'Our 2024 release features support for offline caching across every region we serve.',
    'The 2024 model features support for dark mode across the whole platform.',
    'The 2025 update features support for offline caching across every region.',
    'The 365 model features support for offline mode across every region we serve.',
    'This 365 version features support for older protocols across every region.',
    'Many say it features support for dark mode across all supported devices.',
    'Some say it features support for older protocols across every region.',
    'We tested a library which features support for both protocols seamlessly.',
    'We tested a library that features support for both protocols on older devices.',
    'The platform features support for asynchronous requests across every supported region.',
    'The tool features support for custom plugins across every supported region.',
    'The app features support for offline caching across every supported region.',
    'It features support for loops across the compiler pipeline without issues.',
    'This app features support for loops across every target platform in our test suite.',
    'This library features support for teams that connect and remain online.',
  ]) {
    assert.ok(featuresHit(text), `verb skipped: ${text}`);
  }
  for (const text of [
    'Check which features support for-profit organizations that assist people with disabilities.',
    'These system features support for older protocols on devices without hardware acceleration.',
    'Decide which features support for-profit organizations that assist people with disabilities.',
    'The library features support for loops but reject while loops in the embedded language.',
    'The library features support for-profit organizations that assist people with disabilities.',
    'The library features support for loops on devices without hardware acceleration.',
    'The two platform features support for older protocols.',
    'The two platform features support for older protocols on devices without hardware acceleration.',
    'The 2 platform features support for older protocols on devices without hardware acceleration.',
    'Our two platform features support for older protocols on devices without hardware acceleration.',
    'Many system features support for older protocols on devices without acceleration.',
    'All of the system features support for older protocols on devices without hardware acceleration.',
    'Some of our platform features support for legacy clients across every region.',
    'Two of the platform features support for older protocols on devices without acceleration.',
    'The twelve platform features support for older protocols on devices without hardware acceleration.',
    'The 100 platform features support for older protocols on devices without hardware acceleration.',
    'The 150 library features support for older protocols on devices without hardware acceleration.',
    'The 100 new platform features support for older protocols on devices without hardware acceleration.',
    'Both system features support for older protocols on devices without hardware acceleration.',
    'The system features support for older protocols and remain enabled by default.',
    'We compare a suite of system features support for legacy applications.',
    'We confirmed that features support for-profit organizations that assist people with disabilities.',
    'We discussed which features support for-profit organizations that assist people with disabilities.',
  ]) {
    assert.equal(featuresHit(text), undefined, `noun read as a verb: ${text}`);
  }
});

test('tier1-clarity leaves "features" alone as a plural noun', () => {
  // #351: on a product site, every hit was the software noun.
  for (const text of [
    'The release adds three features: offline sync, export and search for every plan.',
    'We shipped the features on Monday after two weeks of testing with the beta group.',
    'Key features include dark mode, export and a command palette for power users.',
    'Features include dark mode, export and a command palette for power users today.',
    '## Features\n\n- Offline sync and export for every plan, including the free tier.',
    "The product's features are limited, but the export works and sync has never failed.",
  ]) {
    assert.equal(featuresHit(text), undefined, `"features" read as a verb in: ${text}`);
  }
});

test('#662: comprehensive income and the noun leverage stay clean', () => {
  const pad = ' The team wrote this short note for the weekly summary and shared it.';
  const tier1 = (text) => AIDetector.analyzeText(text + pad).issues
    .filter((i) => i.type === 'tier1').map((i) => i.text.toLowerCase()).sort();
  for (const text of [
    // Coca-Cola and Caterpillar, 2020 Form 10-K.
    "The related consolidated statements of income, comprehensive income, shareowners' equity and cash flows for each of the three years in the period ended December 31, 2020.",
    "Cat Financial's six-month covenant leverage ratio was 6.74 to 1 and year-end covenant leverage ratio was 6.95 to 1.",
    'We use financial metrics that focus on liquidity, leverage, cash flow and margins.',
    'Accumulated other comprehensive loss rose.',
    'Comprehensive (loss) income was lower.',
    'Other comprehensive\nincome fell.',
    'Consolidated Statements of Comprehensive Income (Loss) follow.',
    'Leverage declined to 2.1 times earnings.',
    'Leverage: 3.1 times at year end.',
    'The company reduced leverage during the year.',
    'Management monitors capital, liquidity and leverage.',
    'The increase in leverage reflects new debt.',
    'The risk is due to leverage and currency exposure.',
    'That gives us more leverage with suppliers.',
    'Funds use leverage to raise returns.',
    'We remain in compliance with our leverage covenant.',
    "The firm's leverage rose again.",
    'High-leverage work goes to the senior team.',
    'Think about these new leverage points.',
    'The power and leverage you can create is large.',
    'The company lowered leverage and raised its dividend.',
    'Debt leverage reflects the borrowing levels of the company.',
    'Leverage stood at 2.1 times earnings.',
    'Leverage grew during the year.',
    'A comprehensive loss of $2 million was recorded.',
    'Other comprehensive\n        income fell.',
  ]) assert.deepEqual(tier1(text), [], text);

  for (const text of [
    'We leverage our network to grow faster.',
    'We leverage ratios to evaluate performance.',
    'They leverage points to reward customers.',
    'Teams leverage the platform for reviews.',
    'Companies that leverage data win more often.',
    'There are many tools you can leverage.',
    'Learn how to leverage, extend and deploy the tool.',
    'We build and leverage internal tools.',
    'They leverage in-house tools for this.',
    'Leverage our platform to grow.',
    "Let's leverage what we have.",
    'We leverage\na shared cache for builds.',
    'Startups leverage machine learning and data.',
  ]) assert.deepEqual(tier1(text), ['leverage'], text);
  for (const text of [
    'We wrote a comprehensive guide for new staff.',
    'A comprehensive incoming inspection plan helps.',
    'A comprehensive income tax guide is on the shelf.',
    'A comprehensive loss prevention plan is in place.',
    'The report is comprehensive\n\n        income is covered later.',
    'Comprehensive income reporting needs a comprehensive review.',
  ]) assert.deepEqual(tier1(text), ['comprehensive'], text);
  assert.deepEqual(tier1('We leverage a comprehensive framework to help every customer reach their goals.'),
    ['comprehensive', 'leverage']);
  assert.deepEqual(tier1('The review was non-comprehensive.'), []);
});

test('#662: a passed-over leverage or comprehensive is not highlighted', () => {
  const noun = 'The covenant leverage ratio and comprehensive income are in the notes.';
  const verb = 'We leverage a comprehensive framework to help every customer reach their goals.';
  const result = AIDetector.analyzeText(`${noun} ${verb}`);
  assert.equal(result.highlight_sentence_for_ai.length, 1);
  assert.equal(result.highlight_sentence_for_ai[0].start, noun.length + 1);

  // Every flagged use is highlighted, not only the first.
  const gap = 'The bus was late. It rained at noon. Lunch was soup.';
  const twice = AIDetector.analyzeText(`We leverage the cache. ${gap} Teams leverage the queue.`);
  assert.equal(twice.highlight_sentence_for_ai.length, 2);
});

test('features: noun findings never inherit verb highlight regions', () => {
  const noun = 'We shipped the features on Monday.';
  const verb = 'The app features a dashboard for our team to review.';
  const source = noun + ' ' + verb;
  const result = AIDetector.analyzeText(source);
  assert.ok(featuresHit(source));
  assert.equal(result.highlight_sentence_for_ai.length, 1);
  assert.equal(result.highlight_sentence_for_ai[0].startSentence, 1);
  assert.equal(result.highlight_sentence_for_ai[0].hitCount, 1);
  assert.ok(result.highlight_sentence_for_ai[0].start >= noun.length);
  const twice = AIDetector.analyzeText(verb + ' ' + verb);
  assert.equal(twice.issues.filter((i) => i.text === 'features').length, 1);
  assert.equal(twice.highlight_sentence_for_ai[0].hitCount, 2);
  const markdown = AIDetector.analyzeText('<!-- hidden -->' + source, { sourceMode: 'rendered-markdown' });
  assert.equal(markdown.highlight_sentence_for_ai[0].hitCount, 1);
  assert.ok(markdown.highlight_sentence_for_ai[0].start >= '<!-- hidden -->'.length + noun.length);
});

test('features: product subjects, added objects, quantifiers and curly possessives remain nouns', () => {
  for (const text of [
    'Product features help teams manage projects and keep every task moving on schedule.',
    'The release added features available offline, and customers use them every day.',
    'Only 3 features a customer requested shipped last week to our users.',
    'Notion’s features helped teams ship faster in 2026 after the update.',
    'These features, among other tools, are available for our staff every day.',
  ]) assert.equal(featuresHit(text), undefined, `expected noun context: ${text}`);
  const verb = 'The package features, among other tools, a parser that our team uses every day.';
  assert.ok(featuresHit(verb), 'parenthetical before the verb object must retain the finding');
});

test('features: plural subjects followed by base-form verbs remain nouns', () => {
  const complements = {
    help: 'teams manage projects and keep every task moving on schedule',
    let: 'teams edit the same document while reviewers leave comments',
    allow: 'teams to edit the same document while reviewers leave comments',
    make: 'backups easier for staff who need to recover their files',
    keep: 'your data safe across every device that we support today',
    give: 'managers a clear view of every project across the team',
    provide: 'context for staff who need to review the latest requests',
    enable: 'staff to review the latest requests from their own devices',
    offer: 'a clear view of every project across the entire team',
    save: 'time for staff who review the latest requests every day',
    protect: 'files that staff share across their devices during the week',
    ensure: 'that staff can review requests from all their devices today',
    improve: 'the way staff review requests from all their devices today',
    reduce: 'the time staff spend reviewing requests from their own devices',
    support: 'staff who review requests from all their devices every day',
    remain: 'available for staff who review requests across all their devices',
    vary: 'by plan for staff who review requests across different teams',
    need: 'no setup for staff who review requests across their devices',
    unlock: 'access for staff who review requests from all their devices',
    bring: 'new options to staff who review requests across their devices',
  };
  for (const [verb, complement] of Object.entries(complements)) {
    const noun = `Our security features ${verb} ${complement}.`;
    assert.ok(!AIDetector.analyzeText(noun).tooShort);
    assert.equal(featuresHit(noun), undefined, `plural subject: ${noun}`);
    const verbal = `The app features a ${verb} button for staff who review requests every day.`;
    assert.ok(featuresHit(verbal), `article-led verb object: ${verbal}`);
  }
  for (const noun of [
    'The collaboration features let teams edit the same document in real time.',
    'Advanced reporting features give managers a clear view of every project.',
  ]) assert.equal(featuresHit(noun), undefined, `modifier noun: ${noun}`);
  assert.ok(featuresHit('The app features keep-alive connections for staff who review requests every day.'),
    'a hyphenated object modifier is not the base-form verb keep');
});

test('features: relative subjects, object compounds and product versions retain verb findings', () => {
  for (const text of [
    'The new app that features a clean dashboard and a fast search bar was liked.',
    'Each features a clean dashboard and a fast search bar for staff.',
    'This features a clean dashboard and a fast search bar for staff.',
    'That features a clean dashboard and a fast search bar for staff.',
    'The phone features on-device AI processing for every request from our test team.',
    'The guide features in-depth examples of queue failures and retry strategies for operators.',
    'The app features to-do lists and calendar reminders for staff working from home.',
    'GPT-5 features a longer context window for our document review workflow.',
    'Windows 11 features a new Start menu for employees working in our office.',
    'The X-200 features a six-inch screen and a camera for remote inspections.',
    'The ship features a clean dining room and cabins for twelve passengers.',
    'The new build features a clean dashboard and search tools for staff.',
  ]) {
    assert.ok(!AIDetector.analyzeText(text).tooShort, `fixture must clear the length gate: ${text}`);
    assert.ok(featuresHit(text), `expected verb finding: ${text}`);
  }
});

test('features: bare objects and product/count modifiers remain ordinary nouns', () => {
  for (const text of [
    'We ship features faster than competitors do every quarter in production.',
    'Teams build features users actually want to keep after onboarding.',
    'We can build features faster than competitors do every quarter in production.',
    'We ship GPT-5 features a customer requested for their document review workflow.',
    'These 3 features a customer requested were released after our final review.',
    'The platform-specific features helped our operators finish their daily work before lunch.',
    'We shipped three features that users requested during last month\'s beta test.',
  ]) {
    assert.ok(!AIDetector.analyzeText(text).tooShort, `fixture must clear the length gate: ${text}`);
    assert.equal(featuresHit(text), undefined, `unexpected noun finding: ${text}`);
  }
  assert.ok(featuresHit('We ship features faster every quarter. The new app features a clean dashboard for staff.'),
    'a skipped noun must not consume the later verb finding');
});

test('low-ttr fires on a 200+ token text with narrow vocabulary', () => {
  // Vocabulary-poor synthetic sample: same 11-word sentence repeated.
  // ~200 tokens, ~11 unique = ~5% TTR. Well under the 40% threshold.
  // Stylometric signal from the May 2026 detection-research review.
  const sentence = 'The system shows the system improves the system every iteration. ';
  const text = sentence.repeat(20);
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('low-ttr'), `expected low-ttr flag, got types: ${[...types].join(', ')}`);
});

test('low-ttr does not fire on natural human prose at 200+ tokens', () => {
  // 200+ tokens of varied human-style prose. TTR should comfortably
  // exceed the 0.40 threshold even with some natural repetition. The
  // length assertion keeps the fixture above the rule's 200-token gate,
  // below which the check never runs.
  const text = `When the build broke this morning, I rolled back the recent auth refactor and
ran the integration tests again. Most of them passed cleanly, but a handful
of edge cases around token refresh still tripped the staging environment.
Safari users hit a 401 on the second request of any session that crossed
the hour mark, while Firefox sessions stayed authenticated as expected.
Digging through the logs, the culprit looked like a cookie scope issue
introduced during the migration to the new domain. I patched the path
parameter, redeployed to staging, and watched the metrics dashboard for
twenty minutes before pushing to production. Memory usage stayed flat,
latency held steady around forty milliseconds, and the error rate dropped
back below baseline once the rollout completed. Closing the incident
ticket now and writing up notes for the team retrospective tomorrow.
Two questions stay open for the retro. The staging suite never waited past
the hour, so nothing there could have caught this, and nobody seems sure who
owns the domain migration checklist since the platform lead moved teams. The
mobile webview may carry the same cookie too: their crash reports spiked on
Tuesday and nobody has looked at why. I will ask them before standup.`;
  assert.ok((text.match(/[\w'-]+/g) || []).length >= 200, 'fixture must reach the 200-token gate');
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('low-ttr'), `low-ttr should not fire on natural prose, got types: ${[...types].join(', ')}`);
});

test('low-ttr does not fire on a long text whose every window is varied', () => {
  // Whole-text TTR falls as a text grows, whoever wrote it: each
  // 6,000-word public-domain slice in corpus/ sits under 0.40. The rule
  // averages TTR over 200-token windows instead. Here 300 distinct words
  // cycle through 3,000 tokens: plain TTR is 0.10, every window 1.0.
  const words = Array.from({ length: 3000 }, (_, i) => `term${i % 300}`);
  const types = new Set(AIDetector.analyzeText(`${words.join(' ')}.`).issues.map((i) => i.type));
  assert.ok(!types.has('low-ttr'), `low-ttr should not fire on locally varied text, got types: ${[...types].join(', ')}`);
});

test('low-ttr still fires on a long text with a narrow vocabulary', () => {
  const sentence = 'The system shows the system improves the system every iteration. ';
  const types = new Set(AIDetector.analyzeText(sentence.repeat(200)).issues.map((i) => i.type));
  assert.ok(types.has('low-ttr'), `expected low-ttr on 2,000 narrow tokens, got types: ${[...types].join(', ')}`);
});

test('low-ttr reports plain TTR for a text of exactly 200 tokens', () => {
  // One window covers the whole text, so the averaged value is the plain
  // ratio the 0.40 threshold was set against: 60 distinct words / 200.
  const words = Array.from({ length: 200 }, (_, i) => `term${i % 60}`);
  const issue = AIDetector.analyzeText(`${words.join(' ')}.`).issues.find((i) => i.type === 'low-ttr');
  assert.ok(issue, 'expected low-ttr at 30% diversity');
  assert.match(issue.text, /^Vocabulary diversity 30\.0% /);
});

test('low-ttr averages windows whose distinct count changes as they slide', () => {
  // 201 tokens make two windows. The first holds "lead" and 79 cycling
  // terms: 80 distinct, exactly 0.40, which does not fire on its own. The
  // second drops "lead" and repeats term0: 79 distinct. Their mean, 159 /
  // 400 = 0.3975, fires only if the window slides, drops the word that
  // left it, and divides by the number of windows.
  const words = ['lead', ...Array.from({ length: 199 }, (_, i) => `term${i % 79}`), 'term0'];
  const issue = AIDetector.analyzeText(`${words.join(' ')}.`).issues.find((i) => i.type === 'low-ttr');
  assert.ok(issue, 'expected low-ttr at a mean of 0.3975 over two windows');
  assert.match(issue.text, /^Vocabulary diversity 39\.8% .*, 201 tokens\)$/);
});

test('low-ttr does not fire on short texts (<200 tokens)', () => {
  // Same vocab-poor pattern but only ~50 tokens — below the sample-size
  // threshold. Avoids drowning short social posts in a stylometric flag
  // that needs more data to be reliable.
  const text = ('The system shows the system improves the system. '.repeat(5));
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('low-ttr'), 'low-ttr should not fire below 200 tokens');
});

test('ai-placeholder fires on common slot-fill bracket patterns', () => {
  // The canonical AI-generated boilerplate that users paste without
  // filling in. Each shape is enough on its own. Catches the "[Your
  // Name]" family, dated stubs, and HTML comment placeholders.
  for (const text of [
    'Dear [Recipient], I am writing regarding [Topic of Discussion].',
    'Last updated 2025-XX-XX. Authors: [INSERT TEAM NAMES HERE].',
    'See the report from XX/XX/2024 for context.',
    '<!-- TODO: add citation when paper publishes -->',
    '<!-- fill in the missing section before shipping -->',
  ]) {
    const r = AIDetector.analyzeText(text + ' Additional padding text to clear the word-count gate. '.repeat(2));
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(types.has('ai-placeholder'), `expected ai-placeholder for: ${text}`);
  }
});

test('ai-placeholder skips the text of a Markdown link, unless its target is a stub too', () => {
  // The extra sentence keeps short cases above the minimum length.
  const typesFor = (text) => new Set(
    AIDetector.analyzeText(`${text} This sentence only makes the text long enough to analyze.`)
      .issues.map((i) => i.type),
  );
  for (const text of [
    'If you [add a new language definition](https://example.com/extending.html), rebuild the project.',
    'See [Adding Custom Guards](#adding-custom-guards) for the details.',
    'The parser handles [Date and Time](docs/date.md) values.',
    'The open items are in [TODO](TODO.md).',
    'See [Add a plugin](https://docs.acme.io/plugins "Plugin guide") for the details.',
    'See [Date and Time](https://en.wikipedia.org/wiki/Date_(disambiguation)) for the details.',
    'See [Add section](#überblick) for the details.',
    'See [Add a plugin](<docs/plugins.md>) for the details.',
    'Open [Add a plugin](http://localhost:3000/plugins) to start.',
    'Open [Add a plugin](http://localhost) to start.',
    `See [Add guide](https://docs.acme.io/a 'A "great" guide') for the details.`,
  ]) {
    assert.ok(!typesFor(text).has('ai-placeholder'), `expected no ai-placeholder for: ${text}`);
  }
  for (const text of [
    'The survey [Insert source](URL) covers three years.',
    'The survey [Insert source](#) covers three years.',
    'Best regards, [Your Name] (Acme Inc.)',
    'Best regards, [Your Name](...)',
    'Best regards, [Your Name](https://example.com)',
    'The survey [Insert source](https://example.com) covers three years.',
    'Best regards, [Your Company](https://www.yourcompany.com)',
    'Best regards, [Your Name](mailto:your.email@example.com)',
    'Best regards, [Your Name](https://example.com "website")',
    'The open items are in [TODO](https://EXAMPLE.COM).',
    'Best regards, [Your Name](e.g. fill in later)',
    'The open items are in [TODO](https://YourCompany.com).',
    'Best regards, [Your Name](<https://example.com>)',
    'The survey [Insert source](https://URL) covers three years.',
    'Best regards, [Your Name](https://link-here)',
    'The open items are in [TODO](https://URL).',
    'The open items are in [TODO](HtTpS://URL).',
  ]) {
    assert.ok(typesFor(text).has('ai-placeholder'), `expected ai-placeholder for: ${text}`);
  }
});

test('ai-placeholder does not fire on legitimate bracketed content', () => {
  // Real bracketed content — citations, optional matches, code
  // references — should NOT trip the placeholder regex. The pattern
  // is gated on placeholder VERBS (Your/Insert/Add/Describe/etc.).
  const text = 'The release notes for [v1.2.3] cover the [auth.refresh] path and reference [@example/user]. We saw it on commit [a3f7b21]. Padding text to clear the word-count gate so the analyzer runs the full pass cleanly.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('ai-placeholder'), `expected no ai-placeholder, got: ${[...types].join(', ')}`);
});

test('ai-citation-markup fires on chatbot-internal tokens', () => {
  // Each of these is a near-definitive fingerprint of a specific
  // chat tool. Their presence is proof of copy-paste origin.
  for (const text of [
    'The school has been recognized as an international centre. citeturn0search1 More details below.',
    'See the appendix contentReference[oaicite:3]{index=3} for the data.',
    'According to the source oai_citation provided by the model, the figure is 12.',
    'The user uploaded [attached_file:1] for review.',
    'The grok_card here links to the relevant policy. ' + 'Padding text to clear the gate. '.repeat(3),
  ]) {
    const r = AIDetector.analyzeText(text + ' '.repeat(0) + 'Padding text to clear the word-count gate. '.repeat(2));
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(types.has('ai-citation-markup'), `expected ai-citation-markup for: ${text.slice(0, 50)}...`);
  }
});

test('ai-utm-source fires on AI-tool tracking parameters', () => {
  // utm_source values that AI tools auto-append to URLs they generate.
  // Each one is essentially proof the URL came out of a chatbot.
  for (const text of [
    'See https://example.com/article?utm_source=chatgpt.com for the source.',
    'Link: https://example.com/?utm_source=copilot.com&utm_medium=referral',
    'https://docs.example.com/page?utm_source=claude.ai is the canonical reference.',
    'Reference URL: https://example.com/post?utm_source=perplexity.ai found via search.',
    'Article: https://example.com/blog?referrer=grok.com via the link.',
  ]) {
    const r = AIDetector.analyzeText(text + ' Padding text to clear the word-count gate so the analyzer runs cleanly across all categories.');
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(types.has('ai-utm-source'), `expected ai-utm-source for: ${text.slice(0, 60)}...`);
  }
});

test('ai-utm-source does not fire on benign utm_source values', () => {
  // Real marketing UTMs from non-AI sources should not flag.
  const text = 'See https://example.com/article?utm_source=newsletter for the source. Padding text to clear the word-count gate so the analyzer runs the full pass cleanly across all categories without surprises.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(!types.has('ai-utm-source'), 'newsletter UTM should not flag as AI source');
});

test('severity labels are distinct across all four tiers', () => {
  const labels = new Set(Object.values(AIDetector.SEVERITY_LABELS));
  assert.equal(labels.size, 4, 'expected P0/P1/P2/P3 as four distinct labels');
});

// ─── v2: Tier 1 stylometric + bypass-trick detection ────────────────

test('v2: zero-width chars trigger normalization-flag', () => {
  // ZWSP between "del" and "ve" defeats naive "delve" exact-match. Pre-
  // pass strips it, then Tier 1 fires AND normalization-flag fires.
  const zwsp = '​';
  const text = `In today's landscape, we del${zwsp}ve into the intricate tapestry of innovation. This robust paradigm showcases comprehensive frameworks. The framework underscores how organizations harness cutting-edge tools.`;
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('normalization-flag'), 'expected normalization-flag on ZWSP injection');
  assert.ok(r.stats.normalization.zeroWidth > 0, 'norm.zeroWidth should count strip');
});

test('v2: Cyrillic homoglyph swap restores Tier 1 hit', () => {
  // "dеlve" uses Cyrillic 'е' (U+0435). Without normalization the token
  // 'dеlve' would not equal 'delve' and Tier 1 misses it. After
  // normalization, the Latin form fires Tier 1 AND triggers normalization-flag.
  const text = 'In tоday’s landscape we dеlve intо the intricate tapestry оf the rоbust ecоsystem and dеep dive intо each layer with comprehensive depth.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('normalization-flag'), 'expected normalization-flag on homoglyph cluster');
  assert.ok(r.stats.normalization.homoglyph >= 2, `expected >=2 homoglyph swaps, got ${r.stats.normalization.homoglyph}`);
});

const russianParagraph = 'Мы проверили новый отчёт вместе с командой и нашли три ошибки в расчётах. '
  + 'Все они касались округления, поэтому исправление заняло меньше часа.';
const russianPadding = Array(6).fill(russianParagraph).join(' ');

test('Cyrillic-dominant prose reports no homoglyph swaps', () => {
  const r = AIDetector.analyzeText(russianParagraph);
  assert.equal(r.stats.normalization.homoglyph, 0);
  assert.ok(!r.issues.some((i) => i.type === 'normalization-flag'), 'plain Russian must not look like a bypass tool');
});

test('Russian padding and one plain English sentence report no homoglyph attack', () => {
  const r = AIDetector.analyzeText(`${russianPadding} The team reviewed the report today.`);
  assert.equal(r.stats.normalization.homoglyph, 0);
  assert.ok(!r.issues.some((i) => i.type === 'normalization-flag'));
});

test('Greek-dominant prose reports no homoglyph swaps', () => {
  const text = 'Η ομάδα έλεγξε την αναφορά και βρήκε τρία λάθη στους υπολογισμούς. '
    + 'Όλα αφορούσαν τη στρογγυλοποίηση, οπότε η διόρθωση πήρε λιγότερο από μία ώρα.';
  const r = AIDetector.analyzeText(text);
  assert.equal(r.stats.normalization.homoglyph, 0);
  assert.ok(!r.issues.some((i) => i.type === 'normalization-flag'), 'plain Greek must not look like a bypass tool');
});

test('mixed-script words are still swapped inside Cyrillic prose', () => {
  const normalized = AIDetector.normalizeText('Мы снова обсуждали dеlve и эхо на встрече');
  assert.equal(normalized.text, 'Мы снова обсуждали delve и эхо на встрече');
  assert.equal(normalized.flags.homoglyph, 1);
});

test('Cyrillic padding does not hide mixed-script obfuscation', () => {
  const padding = 'Мы проверили новый отчёт вместе с командой и нашли три ошибки в расчётах. '.repeat(3);
  const normalized = AIDetector.normalizeText(`We will dеlve into the report today.\n\n${padding}`);
  assert.ok(normalized.text.startsWith('We will delve into the report today.'));
  assert.equal(normalized.flags.homoglyph, 1);
});

test('Latin-dominant text still swaps a fully substituted word', () => {
  const normalized = AIDetector.normalizeText('The team reviewed the report together and found an аре');
  assert.equal(normalized.text, 'The team reviewed the report together and found an ape');
  assert.equal(normalized.flags.homoglyph, 3);
});

test('fully substituted аст in English is flagged with or without Russian padding', () => {
  const sentence = 'Your account is at risk. аст now to secure it.';
  for (const text of [sentence, `${sentence} ${russianPadding}`, `${sentence}\n${russianPadding}`]) {
    const r = AIDetector.analyzeText(text);
    assert.equal(r.stats.normalization.homoglyph, 3);
    assert.ok(r.issues.some((i) => i.type === 'normalization-flag'));
    assert.equal(r.document_classification, 'AI_ONLY');
  }
});

test('fully substituted аст in a single English sentence is swapped', () => {
  const normalized = AIDetector.normalizeText('аст now to secure it.');
  assert.equal(normalized.text, 'act now to secure it.');
  assert.equal(normalized.flags.homoglyph, 3);
});

test('an ordinary Russian word in an English line is left alone', () => {
  const text = 'The note uses жизнь to mean life.';
  const normalized = AIDetector.normalizeText(text);
  assert.equal(normalized.text, text);
  assert.equal(normalized.flags.homoglyph, 0);
  assert.ok(!AIDetector.analyzeText(text).issues.some((i) => i.type === 'normalization-flag'));
});

test('two-letter Russian words next to Russian words are not swapped in English sentences', () => {
  for (const word of ['со', 'ее', 'ох', 'ус']) {
    const text = `This guide explains how to run docker compose ${word} флагом build and inspect logs safely.`;
    const normalized = AIDetector.normalizeText(text);
    assert.equal(normalized.text, text, word);
    assert.equal(normalized.flags.homoglyph, 0, word);
    assert.notEqual(AIDetector.analyzeText(text).document_classification, 'AI_ONLY', word);
  }
});

test('an isolated fully substituted word is swapped when punctuation separates it', () => {
  const sentence = AIDetector.normalizeText('Your account is at risk. аст. Now secure it immediately through this form before it expires.');
  assert.ok(sentence.text.includes(' act. Now'));
  assert.equal(sentence.flags.homoglyph, 3);
});

test('hyphenated bilingual compounds keep their Russian half', () => {
  const text = 'Our API-сервис handles deployment requests while the team monitors logs and reviews customer feedback each day.';
  const normalized = AIDetector.normalizeText(text);
  assert.equal(normalized.text, text);
  assert.equal(normalized.flags.homoglyph, 0);
  assert.notEqual(AIDetector.analyzeText(text).document_classification, 'AI_ONLY');
});

test('fully substituted words beside Russian words are a documented limit', () => {
  const inside = 'The new service launches tomorrow and the team expects a detailed report. МЕТА поможет нам после проверки.';
  assert.equal(AIDetector.normalizeText(inside).flags.homoglyph, 0);
  const beside = 'Your account is at risk. пароль: аст now to secure it immediately through this form before it expires.';
  assert.equal(AIDetector.normalizeText(beside).flags.homoglyph, 0);
  assert.equal(AIDetector.normalizeText('Позвоните в поддержку\nаст now to secure it.').flags.homoglyph, 0);
});

test('bilingual technical sentences keep Russian words and one-letter prepositions intact', () => {
  const text = 'Запустите docker compose up с флагом build and then watch the container logs closely.';
  const normalized = AIDetector.normalizeText(text);
  assert.equal(normalized.text, text);
  assert.equal(normalized.flags.homoglyph, 0);
});

test('Russian technical prose keeps short Russian words next to English terms', () => {
  const text = 'Задача взята: issue #9194 и PR #9195 (RecursionError в `make_json_safe()` на Enum, найдено в Discussions #9189).';
  const normalized = AIDetector.normalizeText(text);
  assert.equal(normalized.text, text);
  assert.equal(normalized.flags.homoglyph, 0);
  assert.notEqual(AIDetector.analyzeText(text).document_classification, 'AI_ONLY');
});

test('dates and hard line wraps do not cut a Russian sentence into Latin-looking pieces', () => {
  const text = 'Ответы со ссылкой на stageload там, где обсуждают нехватку памяти на Mac. Охват\n'
    + '   поста в r/StableDiffusion от 07.10 снимем в понедельник.';
  const normalized = AIDetector.normalizeText(text);
  assert.equal(normalized.text, text);
  assert.equal(normalized.flags.homoglyph, 0);
});

test('a hard-wrapped English sentence still swaps a fully substituted word', () => {
  const normalized = AIDetector.normalizeText('Your account is at risk. аст now\nto secure it.');
  assert.equal(normalized.text, 'Your account is at risk. act now\nto secure it.');
  assert.equal(normalized.flags.homoglyph, 3);
});

test('closing quotes and brackets keep separate sentences from sharing script evidence', () => {
  for (const [open, close] of [['«', '»'], ['"', '"'], ['“', '”'], ['‘', '’'], ['(', ')'], ['[', ']'], ['{', '}']]) {
    const text = `${open}Задача закрыта.${close} аст now to secure it.`;
    const normalized = AIDetector.normalizeText(text);
    assert.equal(normalized.text, `${open}Задача закрыта.${close} act now to secure it.`, close);
    assert.equal(normalized.flags.homoglyph, 3, close);
  }
});

test('Markdown blocks do not share script evidence across an unterminated line', () => {
  for (const start of ['- ', '* ', '+ ', '1. ', '2) ', '# ', '### ', '> ', '>', '>>', '| ', '```', '~~~']) {
    for (const newline of ['\n', '\r\n']) {
      const text = `- аст now to secure it${newline}${start}Позвоните в поддержку`;
      const normalized = AIDetector.normalizeText(text);
      assert.equal(normalized.text, `- act now to secure it${newline}${start}Позвоните в поддержку`, start);
      assert.equal(normalized.flags.homoglyph, 3, start);
    }
  }
});

test('Markdown separators, table delimiters and HTML starts keep script evidence separate', () => {
  for (const newline of ['\n', '\r\n']) {
    for (const separator of ['---', '--', '***', '___', '===', '==', '=', '- - -', '* * *', '_ _ _', '  ---  ', '  --  ']) {
      const text = `аст now to secure it${newline}${separator}${newline}Позвоните в поддержку`;
      const normalized = AIDetector.normalizeText(text);
      assert.equal(normalized.text, text.replace('аст', 'act'), separator);
      assert.equal(normalized.flags.homoglyph, 3, separator);
    }
    for (const text of [
      `Позвоните | поддержку${newline}--- | ---${newline}аст now | to secure it`,
      `Позвоните | поддержку${newline}:--- | ---: |${newline}аст now | to secure it`,
      `<p>Позвоните в поддержку</p>${newline}<p>аст now to secure it</p>`,
    ]) {
      assert.equal(AIDetector.normalizeText(text).text, text.replace('аст', 'act'));
      assert.equal(AIDetector.normalizeText(text).flags.homoglyph, 3);
    }
    const prose = `Ответы со ссылкой на docker v1.2${newline}от 07.10 снимем в понедельник.`;
    assert.equal(AIDetector.normalizeText(prose).text, prose);
    assert.equal(AIDetector.normalizeText(prose).flags.homoglyph, 0);
  }
});

test('Setext heading underlines keep script evidence separate across blocks', () => {
  for (const newline of ['\n', '\r\n']) {
    for (const underline of ['===', '==', '=', '---', '--', '  ===', '  --']) {
      const text = `Позвоните в поддержку.${newline}аст now to secure it${newline}${underline}${newline}И еще русский текст.`;
      const normalized = AIDetector.normalizeText(text);
      assert.equal(normalized.text, text.replace('аст', 'act'), underline);
      assert.equal(normalized.flags.homoglyph, 3, underline);
    }
  }
});

test('unspaced sentence punctuation does not hide a fully substituted English word', () => {
  for (const ending of ['.', '!', '?', '.(', '.«', '!“']) {
    const text = `Позвоните сейчас${ending}аст now to secure it.`;
    const normalized = AIDetector.normalizeText(text);
    assert.equal(normalized.text, `Позвоните сейчас${ending}act now to secure it.`, ending);
    assert.equal(normalized.flags.homoglyph, 3, ending);
  }
});

test('indented CRLF prose continues across a hard wrap and keeps version dots', () => {
  const text = 'Ответы на вопросы о docker v1.2 и report.pdf\r\n    там, где обсуждают настройку памяти на Mac.';
  assert.equal(AIDetector.normalizeText(text).text, text);
  assert.equal(AIDetector.normalizeText(text).flags.homoglyph, 0);
});

test('equal Latin and Cyrillic counts keep the Cyrillic-dominant tie rule', () => {
  const normalized = AIDetector.normalizeText('а a');
  assert.equal(normalized.text, 'а a');
  assert.equal(normalized.flags.homoglyph, 0);
});

test('v2: formulaic opener fires', () => {
  const text = 'In the rapidly evolving world of decentralized finance, new protocols have emerged as critical infrastructure. The market continues to expand at an unprecedented pace each quarter without fail.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('formulaic-opener'), 'expected formulaic-opener flag');
});

test('v2: speculative scenario opener fires', () => {
  const text = 'Imagine a world where every developer ships bug-free code on the first try. That is the promise this framework keeps making in its docs, and it deserves a much harder look before anyone commits a roadmap to it.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('speculative-opener'), 'expected speculative-opener flag');

  // The comma-interrupted cadence is the same tell and must also fire.
  const interrupted = AIDetector.analyzeText('Imagine, for a moment, a world where every deploy is instant. That is the pitch, and the pricing page leans on it hard enough that the claim deserves scrutiny before anyone signs.');
  const interruptedTypes = new Set(interrupted.issues.map((i) => i.type));
  assert.ok(interruptedTypes.has('speculative-opener'), 'expected speculative-opener on "Imagine, for a moment, a world where"');
});

test('v2: speculative opener leaves instructional "imagine you have" alone', () => {
  // The gate keys on the world/future/reality/scenario object plus
  // where/in-which, so a teaching device that points at a concrete
  // example must stay clean.
  const clean = [
    'Imagine you have a sorted array of one million integers and you want to find one value fast.',
    'Picture the request as it moves through the load balancer, the cache, and finally the database.',
    'Consider a scenario where the token expires mid-request; the client has to retry with a fresh one.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('speculative-opener'), `false positive on instructional prose: ${text}`);
  }
});

test('v2: launch-copy introduction fires', () => {
  const text = 'Meet Flowdesk, your new favorite treasury dashboard. One screen for a full fund position, refreshed every block, with none of the spreadsheet glue that eats an operations hire alive.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('launch-intro'), 'expected launch-intro flag');

  // The 'the new home of' head is the launch-copy form the tail
  // requirement has to keep. It must still fire.
  const homeOf = AIDetector.analyzeText('Meet Riverside, the new home of our Saturday farmers market, open from seven every weekend through October.');
  const homeOfTypes = new Set(homeOf.issues.map((i) => i.type));
  assert.ok(homeOfTypes.has('launch-intro'), 'expected launch-intro on "the new home of"');

  // The mashup pitch is the same move and must also fire.
  const mashup = AIDetector.analyzeText('Think Notion meets Figma, except the canvas settles on-chain. The team has shipped four releases since March and the changelog reads like a product that knows where it is going.');
  const mashupTypes = new Set(mashup.issues.map((i) => i.type));
  assert.ok(mashupTypes.has('launch-intro'), 'expected launch-intro on "Think X meets Y"');
});

test('v2: launch-copy introduction leaves ordinary narrative alone', () => {
  // The gate keys on the sentence-initial imperative plus a capitalized
  // product name, so instructions and narrative must stay clean.
  const clean = [
    'Enter the password to continue, then wait for the confirmation code before closing the tab.',
    "You'll meet Sarah, your new manager, at nine tomorrow in the second-floor conference room.",
    'I think Marseille meets the sea at its old port, and the walk down from the station proves it.',
    // The human people/pet introduction is the same surface shape and must
    // stay clean — only launch-copy heads ("your new favorite") fire.
    'Quick note before standup this morning. Meet Sarah, your new account manager for the northeast region.',
    'Meet Buddy, the new face of our shelter this month, and come say hi at the adoption day on Saturday.',
    // Doc field labels are capitalized by convention, and the bare
    // 'Enter X.' surface cannot be separated from them by any
    // terminator or field-name denylist, so it is judgment-only and
    // every one of these forms stays clean.
    'Complete each field in order before you submit. Enter Username: your work email address. Enter Password: at least twelve characters.',
    'Complete each field in order before you submit. Enter Password. Enter Amount. Then press Continue and wait for the confirmation code.',
    'Complete each field in order before you submit. Enter Username — your work email address. Then press Continue and wait for the code.',
    'The launch post opened the way every launch post opens now. Enter Flowdesk. The deck said nothing else about what it actually does.',
    // The 'the new home/way/standard' heads need the tail launch copy
    // actually has ('of', 'to', 'in|for') or an end of clause. Without
    // it the head noun swallowed the first word of a compound noun and
    // both of these fired.
    'Meet Rosa, the new home secretary, at the town hall on Thursday evening after the council session.',
    'Meet Emma, the new way station manager for the northern line, starting the first week of April.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('launch-intro'), `false positive on ordinary prose: ${text}`);
  }

  // Adjacent intros each count: the anchors are lookbehinds, so the first
  // match's terminator still anchors the second.
  const adjacent = AIDetector.analyzeText('Think Flowdesk meets Ledgerly. Think Notion meets Figma. Two launches, one deck, and the same investor list for both companies this quarter.');
  const adjacentHits = adjacent.issues.filter((i) => i.type === 'launch-intro');
  assert.equal(adjacentHits.length, 2, 'expected both adjacent intros to count');
});

test('v2: dramatized crowd contrast fires on the dismissive clause', () => {
  const text = 'We shipped it in 2022, while everyone else was still debating timelines. The migration tooling followed six months later and the audit landed before the first competitor published a spec.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('crowd-contrast'), 'expected crowd-contrast flag');

  const thinkpieces = AIDetector.analyzeText('They built it in a weekend while the industry wrote thinkpieces about whether the category was even viable, and the launch numbers made the question moot.');
  const thinkpiecesTypes = new Set(thinkpieces.issues.map((i) => i.type));
  assert.ok(thinkpiecesTypes.has('crowd-contrast'), 'expected crowd-contrast on the thinkpieces variant');

  // The space form of catch-up is the same tell as the hyphenated form.
  const catchup = AIDetector.analyzeText('The desk shipped the migration in March while everyone else played catch up on last year\u2019s roadmap and called it strategy.');
  const catchupTypes = new Set(catchup.issues.map((i) => i.type));
  assert.ok(catchupTypes.has('crowd-contrast'), 'expected crowd-contrast on the space form of catch-up');
});

test('v2: crowd contrast leaves literal simultaneity alone', () => {
  // The dismissive-verb gate exists so ordinary narrative never fires.
  const clean = [
    'She read in the kitchen while everyone else watched the movie in the dark.',
    'The kids played in the yard while the adults talked about the drive home.',
    'He kept the beat while the rest of the band tuned between songs.',
    // Literal uses of the dismissive verbs themselves must stay clean —
    // the "was still" marker is what separates the tell from wire copy,
    // memoir, and fiction. These three fired before the marker was
    // required; they are pinned here so the gate cannot regress.
    'The senator said nothing during the hearing while others debated the amendment late into the evening.',
    'Stocks drifted sideways on Tuesday while the market speculated about the timing of the next rate cut.',
    'Thanksgiving got loud this year, so I did the dishes while everyone else argued about politics in the living room.',
    // Verb stems carry explicit inflection tails, so agent nouns and
    // adverbs sharing the stem never match.
    'Retail kept its head down while the market speculators chased the squeeze into Friday expiry.',
    'She packed the van while everyone else deliberately ignored the checklist taped to the garage door.',
    // Branch one is restricted to the -ing form. The adjective, the
    // passive, and the bare present all read as ordinary prose and all
    // three matched while e/es/ed were allowed.
    'We shipped it in 2022, while everyone else was still deliberate about the tradeoff between latency and cost.',
    'We shipped it in 2022, while everyone else was still debated by pundits who had never run the migration themselves.',
    'We shipped it in 2022, while everyone else was still argued over by a committee that met twice a quarter.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('crowd-contrast'), `false positive on literal simultaneity: ${text}`);
  }
});

test('v2: fake-casual props fire', () => {
  const text = '*checks notes* the proposal passed with four abstentions and nobody in the room had read the appendix before the vote.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('fake-casual-prop'), 'expected fake-casual-prop flag');

  // The wink aside gets its own case, asserting on the matched text. It
  // used to share the stage-direction fixture above, which meant a
  // never-matching wink regex still left this test green.
  const wink = AIDetector.analyzeText('The fees went up again (yes, really) and nobody sent a notice about it before the billing run.');
  const winkHits = wink.issues.filter((i) => i.type === 'fake-casual-prop');
  assert.equal(winkHits.length, 1, 'expected exactly one wink-aside hit');
  assert.equal(winkHits[0].text, '(yes, really)', 'expected the wink aside itself to be the match');

  // The curly apostrophe (U+2019) is the form smart punctuation and LLMs
  // actually emit; it must fire the same as the ASCII form.
  const curly = AIDetector.analyzeText('The ending was *chef\u2019s kiss* and nobody in the room could pretend otherwise by the time the credits rolled.');
  const curlyTypes = new Set(curly.issues.map((i) => i.type));
  assert.ok(curlyTypes.has('fake-casual-prop'), 'expected fake-casual-prop on curly-apostrophe chef\u2019s kiss');
});

test('v2: fake-casual props leave math and plain qualifiers alone', () => {
  const clean = [
    'The math checks out: 5 * 3 * 2 gives the same total as the ledger, and yes, really careful review found no rounding drift.',
    'Multiply the base rate * the utilization factor before applying the cap, because of course fees compound under load.',
    // 'because of course ...' is judgment-only: no tense gate separates
    // the wink from the ordinary human grumble, which uses the same
    // present-tense-plus-did form.
    // The kiss pattern requires the apostrophe. With it optional, this
    // ordinary sentence matched.
    'At midnight, *chefs kiss* their spouses goodbye and head back to the line for the second service.',
    'We left an hour early and still missed kickoff, because of course it was raining and the bridge was closed.',
    'The build failed on the last commit of the day, because of course it did, and the on-call engineer had already gone to bed.',
    'The vendor shipped the patch a week after the window closed, because of course they do, and the invoice arrived on time.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('fake-casual-prop'), `false positive on plain prose: ${text}`);
  }
});

test('v2: parenthetical hedge fires', () => {
  const text = 'The protocol works as intended (and increasingly, with better latency than competitors). The team has shipped consistently for six months without missing a single release cadence target.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('parenthetical-hedge'), 'expected parenthetical-hedge flag');
});

test('v2: social endorsement closer fires on LinkedIn-style share post', () => {
  const text = 'Just finished Sarah\'s deep dive on why context windows leak in long agent runs. She walks through the eviction policy line by line and shows where the tokens actually go. This one is worth your time:';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('social-cta-closer'), 'expected social-cta-closer flag');
});

test('v2: social endorsement closer covers every regex branch', () => {
  // One positive per branch so a typo in any single pattern fails loudly
  // instead of shipping green. Each string is padded to clear the 10-word
  // floor and sit amid normal prose, the shape analyzeText actually sees.
  const variants = [
    'Sarah broke down the whole eviction policy in plain terms. This one is worth your time:',          // worth-endorsement
    'New deep dive on agent memory just dropped today. This one is a must-read for the whole team.',     // must-read
    'I read the entire thing twice this weekend. I highly recommend giving this a read soon.',           // recommend-a-read
    'The setup is fiddly but the payoff is huge here. Do yourself a favor and read this tonight.',       // do-yourself-a-favor
    'The agenda is packed and the speakers are all sharp. You won\'t want to miss this one.',             // won't-want-to-miss
    'It saved me an entire afternoon of painful debugging. Thank me later, seriously, you will.',        // thank-me-later
    'It is the cleanest reference I have found all year. Save this one for later when you ship.',        // save-for-later
    'Everything you need for the whole migration is in this one. Bookmark this post.',                   // bookmark-this
    'The benchmarks completely flip the usual assumptions. Don\'t sleep on this one, honestly.',         // don't-sleep-on
    'The framing reframed the entire debate for me cleanly. Trust me, you\'ll want to read this.',       // trust-me-you'll
  ];
  for (const text of variants) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(types.has('social-cta-closer'), `expected social-cta-closer on: ${text}`);
  }
});

test('v2: social endorsement closer matches curly-apostrophe forms', () => {
  // LinkedIn / Word / macOS auto-curl apostrophes, so the canonical
  // "you won't" / "don't" / "you'll" closers ship with U+2019, not ASCII.
  // A straight-only class would miss the dominant real-world input.
  const curly = [
    'The agenda is packed and the speakers are all sharp. You won’t want to miss this one.',
    'The benchmarks completely flip the usual assumptions. Don’t sleep on this one, honestly.',
    'The framing reframed the entire debate for me cleanly. Trust me, you’ll want to read this.',
  ];
  for (const text of curly) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(types.has('social-cta-closer'), `expected social-cta-closer on curly form: ${text}`);
  }
});

test('v2: social endorsement closer leaves literal-verb human prose alone', () => {
  // The anchors (demonstrative object, terminal lookahead, sentence-initial
  // lookbehind) exist to keep the detector off ordinary instructional and
  // conversational text. Each of these uses a trigger word in its literal
  // sense and must stay clean.
  const clean = [
    'The book is worth reading if you have the time, but the middle third drags and I almost put it down.',
    'Bookmark this page so you can find the API reference later when you are wiring up the client.',
    'I usually save this for later in the sprint when the review queue has finally cleared out a bit.',
    'Do yourself a favor and read the runbook before you ever go on call for this service again.',
    'You will not want to miss this design review tomorrow because the API contract is changing under us.',
    'She will thank me later for the heads up once the deploy window actually closes without incident.',
    'Trust me, this one took an entire afternoon to track down and it was a single off-by-one in the loop.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('social-cta-closer'), `false positive on literal prose: ${text}`);
  }
});

test('v2: trinary output present + FN-biased for ambiguous text', () => {
  // A plain human bug-report should not get AI_ONLY even if score lifts.
  const text = 'The build broke again this morning. Rolled back the auth refactor and tests pass now. Still need to figure out why the token refresh path hits a 401 for users on Safari but not Firefox — probably a cookie scope issue but I want to confirm before shipping a fix.';
  const r = AIDetector.analyzeText(text);
  assert.ok(r.document_classification, 'expected document_classification field');
  assert.ok(['HUMAN_ONLY', 'MIXED'].includes(r.document_classification), `human prose got ${r.document_classification}`);
  assert.ok(r.class_probabilities, 'expected class_probabilities');
  const sum = r.class_probabilities.human + r.class_probabilities.mixed + r.class_probabilities.ai;
  assert.ok(Math.abs(sum - 1) < 0.02, `probabilities should sum to ~1, got ${sum}`);
  assert.ok(['high', 'medium', 'low'].includes(r.confidence_category), 'expected confidence_category');
});

test('v2: highly AI-marked text reaches AI_ONLY with corroborators', () => {
  // High score + cutoff disclaimer (corroborator) → AI_ONLY at high confidence.
  const text = [
    "As of my last update, I don't have access to real-time data. In the rapidly evolving world of decentralized finance, we delve into the intricate tapestry of innovation.",
    'This seamless, robust paradigm showcases a comprehensive framework. Moreover, it truly is a game-changer that underscores how we navigate the complexities of modern AI.',
    'Furthermore, this pivotal moment marks a watershed for the industry. Let me think step by step about how to approach this systematically. I hope this helps!',
  ].join(' ');
  const r = AIDetector.analyzeText(text);
  assert.equal(r.document_classification, 'AI_ONLY', `expected AI_ONLY, got ${r.document_classification} (score=${r.score})`);
  assert.ok(['medium', 'high'].includes(r.confidence_category), `expected medium/high confidence, got ${r.confidence_category}`);
});

test('v2: highlight_sentence_for_ai returns regions with start/end offsets', () => {
  const text = 'In the rapidly evolving world of AI, we delve into the intricate tapestry. This is a robust, comprehensive paradigm. Plain second paragraph here is just normal prose without any of the tells. The team shipped a fix on Monday afternoon after the rollback completed successfully.';
  const r = AIDetector.analyzeText(text);
  assert.ok(Array.isArray(r.highlight_sentence_for_ai), 'expected highlight array');
  if (r.highlight_sentence_for_ai.length > 0) {
    const region = r.highlight_sentence_for_ai[0];
    assert.ok(typeof region.start === 'number', 'region has start offset');
    assert.ok(typeof region.end === 'number', 'region has end offset');
    assert.ok(region.end > region.start, 'end > start');
    assert.ok(typeof region.score === 'number' && region.score >= 0 && region.score <= 1, 'region.score 0-1');
  }
});

test('v2: context mode "technical" suppresses Title Case header flag', () => {
  const text = 'Strategic Negotiations And Key Partnerships\n\nThe team closed three deals this quarter. Each agreement included revenue-share terms and dispute-resolution clauses. The legal review took two weeks per contract on average.';
  const general = AIDetector.analyzeText(text, { contextMode: 'general' });
  const technical = AIDetector.analyzeText(text, { contextMode: 'technical' });
  const generalHas = general.issues.some((i) => i.type === 'title-case-header');
  const technicalHas = technical.issues.some((i) => i.type === 'title-case-header');
  assert.ok(generalHas, 'general mode should flag title-case header');
  assert.ok(!technicalHas, 'technical mode should suppress title-case header');
});

test('#62: Title Case flagged on a Markdown heading, not just a bare line', () => {
  // The `^[A-Z]` anchor required the line to START with a capital, so a
  // `## Heading` never matched — the first character is `#`. The rule missed
  // the commonest way a heading is actually written while catching the bare
  // form it gets converted from. Reported by a downstream vendoring the file.
  const body =
    '\n\nThe team closed three deals this quarter. Each agreement included revenue-share terms and dispute-resolution clauses. The legal review took two weeks per contract on average.';
  for (const prefix of ['#', '##', '######']) {
    const r = AIDetector.analyzeText(`${prefix} Strategic Negotiations And Key Partnerships${body}`, {
      contextMode: 'general',
    });
    assert.ok(
      r.issues.some((i) => i.type === 'title-case-header'),
      `expected title-case-header on a "${prefix}" heading`,
    );
  }
});

test('#62: the heading fix does not flag sentence-case or non-headings', () => {
  const body =
    '\n\nThe team closed three deals this quarter. Each agreement included revenue-share terms and dispute-resolution clauses. The legal review took two weeks per contract on average.';
  const cases = [
    ['## Strategic negotiations and key partnerships', 'sentence-case heading is correct, not a tell'],
    ['##Strategic Negotiations And Key Partnerships', 'no space after # is not a Markdown heading'],
    ['####### Strategic Negotiations And Key Partnerships', 'seven hashes is not a heading'],
  ];
  for (const [line, why] of cases) {
    const r = AIDetector.analyzeText(line + body, { contextMode: 'general' });
    assert.ok(!r.issues.some((i) => i.type === 'title-case-header'), why);
  }
});

// Prose long enough to clear the ten-word gate, appended to single-line fixtures.
const HEADING_BODY =
  '\n\nThe team closed three deals this quarter. Each agreement included revenue-share terms and dispute-resolution clauses. The legal review took two weeks per contract on average.';

function titleCaseHits(text) {
  const r = AIDetector.analyzeText(text, { contextMode: 'general' });
  return r.issues.filter((i) => i.type === 'title-case-header');
}

// NOT covered, and deliberately so: a four-content-word Title Case heading such
// as '# The Art Of War' or '## Notes On The Design' still fires. The >= 4 guard
// cannot tell those from '## Benefits And Strategic Considerations' -- they are
// the same shape. That is pre-existing behaviour, identical for the bare-line
// form on main, and out of scope here.
test('#62: legitimate three-word Title Case headings are not flagged', () => {
  // The regression the first version of this fix shipped. matchPatterns reports
  // match[0], so '## Terms Of Service' arrived with '##' as a token, silently
  // lowering the proper-noun guard from four content words to three for
  // headings only. These are ordinary human headings, on a detector whose
  // stated first priority is not firing on human writing.
  for (const heading of [
    '## Terms Of Service',
    '## Table Of Contents',
    '## Bank Of America',
    '## Pride And Prejudice',
    '## Statement Of Work',
  ]) {
    assert.equal(titleCaseHits(heading + HEADING_BODY).length, 0, `must not flag: ${heading}`);
  }
});

test('#62: a heading inside a fenced block is illustration, not a section header', () => {
  // A document that documents Markdown is the normal case for this rule.
  // Without the fence check, every docs page flags itself.
  const fence = '```';
  const text = [
    'How to write documentation, briefly, with a worked example that follows.',
    '',
    fence + 'markdown',
    '## Benefits And Strategic Considerations',
    fence,
    '',
    'That is the shape to avoid in your own prose, not in a code sample.',
  ].join('\n');
  assert.equal(titleCaseHits(text).length, 0, 'a fenced example must not flag');
});

test('#62: headings opening with a function word are not the tell', () => {
  // Measured on 81 files that provably predate LLMs (2018-19 eBooks stamped
  // year: 2018/2019, 2020 posts): these fired 13 times on the branch and zero
  // times on main. Every one opens with "The". The rule's own comment has
  // always said the function word marks a MID-sentence "And"; the test never
  // enforced it. Verbatim headings from that corpus.
  for (const heading of [
    '## The New Security Landscape',
    '## The Microsoft Approach to Identity',
    '### The Four Keys to a Successful and Secure Modern Workplace',
    '## The Changing Face of Manufacturing',
    '## The Key to Winning Georgia',
    '## The Chain of Thought Podcast',
  ]) {
    assert.equal(titleCaseHits(heading + HEADING_BODY).length, 0, `must not flag: ${heading}`);
  }
});

test('#62: an interior function word still flags, in both forms', () => {
  // The other side of the guard above. If this ever goes quiet the rule is dead.
  for (const heading of [
    '## Benefits And Strategic Considerations',
    'Benefits And Strategic Considerations',
    '## Strategic Negotiations And Key Partnerships',
  ]) {
    assert.equal(titleCaseHits(heading + HEADING_BODY).length, 1, `must flag: ${heading}`);
  }
});

test('#240: an acronym or single-letter function word in the title still flags', () => {
  // `TITLE_CASE_HEADER` previously required every interior token to be
  // [A-Z][a-z]+ or a lowercase function word, so a capitalised `A` and any
  // all-caps acronym (AI, API, CLI) broke the whole match. These are the
  // common shapes in the content this rule actually targets.
  for (const heading of [
    '## Why Your Team Needs A Better Testing Strategy',
    '## The Future Of AI In Production',
    '## Choosing A Database For Your Startup',
    '## Building An API Driven Strategy',
  ]) {
    assert.equal(titleCaseHits(heading + HEADING_BODY).length, 1, `must flag: ${heading}`);
  }
});

test('#240: an all-caps banner line is not a title-case header', () => {
  // The first and last tokens must remain ordinary [A-Z][a-z]+ words, so a
  // fully uppercase line like a section banner never matches.
  assert.equal(
    titleCaseHits('## HTTP API REFERENCE' + HEADING_BODY).length,
    0,
    'all-caps banner must not flag',
  );
});

test('#240: unrelated single-letter capitals do not widen the rule', () => {
  assert.equal(
    titleCaseHits('## What X Means And Other Things' + HEADING_BODY).length,
    0,
    'only the capitalised function word A may be a one-letter interior token',
  );
});

test('#314: first-person I can appear inside a Title Case heading', () => {
  assert.equal(
    titleCaseHits('## What I Learned And Why It Matters' + HEADING_BODY).length,
    1,
    'a first-person title with a targeted capitalized function word must flag',
  );
  for (const heading of [
    '## What X Learned And Why It Matters',
    '## What I learned and why it matters',
    '## What I Learned About Writing',
  ]) {
    assert.equal(titleCaseHits(heading + HEADING_BODY).length, 0, `must not flag: ${heading}`);
  }
});

test('#291: blank lines do not manufacture a longer heading', () => {
  // `\s+` between words also eats newlines, so two unrelated lines could
  // combine into one heading match that neither line independently satisfies.
  // The repro from #290's fixed-corpus review.
  const filler = Array.from({ length: 30 }, (_, i) => 'word' + i).join(' ');
  const cases = [
    ['## Benefits\n\nOf Good Writing\n\n' + filler, 'blank-line separated fragments'],
    ['## Benefits\nOf Good Writing\n\n' + filler, 'adjacent-line fragments'],
    ['## Benefits\r\n\r\nOf Good Writing\r\n\r\n' + filler, 'CRLF variants'],
  ];
  for (const [text, why] of cases) {
    assert.equal(
      titleCaseHits(text).length,
      0,
      `must not combine lines into a heading: ${why}`,
    );
  }
});

test('#291: a single physical line still flags with horizontal whitespace', () => {
  const filler = Array.from({ length: 30 }, (_, i) => 'word' + i).join(' ');
  assert.equal(
    titleCaseHits('## Benefits And Strategic Considerations\n\n' + filler).length,
    1,
    'a real one-line heading must still flag',
  );
  assert.equal(
    titleCaseHits('##\tBenefits And Strategic Considerations\n\n' + filler).length,
    1,
    'tab-indented heading still flags',
  );
});

test('#62: fences that a parity count gets wrong', () => {
  const f3 = '```';
  const f4 = '````';
  const intro = 'Documentation about writing Markdown, long enough to clear the word gate.';
  const title = '## Benefits And Strategic Considerations';

  // A four-backtick fence wrapping a three-backtick example is how you document
  // fences — the motivating case. Counting delimiters inverts on it.
  assert.equal(
    titleCaseHits([intro, f4, f3 + 'markdown', title, f3, f4].join('\n') + HEADING_BODY).length,
    0,
    'four-backtick outer fence',
  );
  // CommonMark allows up to three spaces of indent.
  assert.equal(
    titleCaseHits([intro, '   ' + f3, title, '   ' + f3].join('\n') + HEADING_BODY).length,
    0,
    'indented fence',
  );
  // An unclosed fence runs to end of document, as renderers treat it.
  assert.equal(
    titleCaseHits([intro, f3, title].join('\n') + HEADING_BODY).length,
    0,
    'unclosed fence',
  );
  // ...and a correctly closed one must not swallow what follows.
  assert.equal(
    titleCaseHits([intro, f3, 'code', f3, title].join('\n') + HEADING_BODY).length,
    1,
    'heading after a closed fence must still flag',
  );
});

test('#77: only spaces and tabs may follow a closing fence', () => {
  const intro = 'Documentation about writing Markdown, long enough to clear the word gate.';
  const title = '## Benefits And Strategic Considerations';

  for (const fence of ['```', '~~~']) {
    assert.equal(
      titleCaseHits([intro, fence, fence + 'js', title, fence].join('\n') + HEADING_BODY).length,
      0,
      'trailing text cannot close the outer fence',
    );
    assert.equal(
      titleCaseHits([intro, fence, 'code', fence + ' \t', title].join('\n') + HEADING_BODY).length,
      1,
      'spaces and tabs may follow a closing fence',
    );
    assert.equal(
      titleCaseHits([intro, fence, 'code', fence + '\u00a0', title].join('\n') + HEADING_BODY).length,
      0,
      'non-breaking space is fence content, not an allowed closing-fence suffix',
    );
    assert.equal(
      titleCaseHits([intro, fence, 'code', fence, title].join('\r\n') + HEADING_BODY).length,
      1,
      'CRLF line endings still allow a closing fence',
    );
  }
});

test('#62: MD_HEADING_PREFIX accepts what the pattern accepts', () => {
  // The two must stay coupled: TITLE_CASE_HEADER matches `#{1,6}[ \t]+`, so if
  // the prefix strip stops accepting a tab, `##` survives into the token list
  // and reintroduces the ##-as-token bug this fix exists for.
  //
  // The probe has to open with a function word. On a heading whose function
  // word is interior, an unstripped `##` only pushes the token COUNT up and the
  // result is unchanged — mutation testing caught that a firing fixture here
  // passes either way. Here the unstripped `##` shifts what slice(1) sees onto
  // the leading "The", which flips the verdict.
  assert.equal(
    titleCaseHits('##\tThe New Security Landscape' + HEADING_BODY).length,
    0,
    'a tab-separated heading must strip like a space-separated one',
  );
  assert.equal(
    titleCaseHits('##\tBenefits And Strategic Considerations' + HEADING_BODY).length,
    1,
    'and must still flag the real tell',
  );
});

test('#62: an indented line is not a Markdown heading', () => {
  // Kills the `#{0,6}` mutant: making the hash count optional turns any indented
  // line into a heading, so four-space code blocks would flag.
  assert.equal(
    titleCaseHits('    Benefits And Strategic Considerations' + HEADING_BODY).length,
    0,
    'an indented line must not flag',
  );
});

test('#62: the reported text is value-asserted, not merely present', () => {
  // The whole change alters what match[0] contains, so assert the value. A
  // presence-only check is what let the `##`-as-token defect through.
  const hits = titleCaseHits('## Benefits And Strategic Considerations' + HEADING_BODY);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].text.trim(), '## Benefits And Strategic Considerations');
});

test('v2: markdown **bold** is preserved by normalize pre-pass', () => {
  // Regression: lookbehind/lookahead added in review fix. The pre-fix
  // regex stripped the inner half of `**bold**` and counted each as
  // a roleplay marker, false-positiving normalization-flag on any
  // README / Substack post with bold runs.
  const text = '**First bold** and **another bold** plus **a third one**.';
  const norm = AIDetector.normalizeText(text);
  assert.equal(norm.flags.roleplay, 0, `expected roleplay=0 on markdown bold, got ${norm.flags.roleplay}`);
  assert.ok(norm.text.includes('**First bold**'), 'bold marker preserved');
});

test('v2: punct-distribution fires on uniform per-paragraph density', () => {
  // Four paragraphs, each ~30 words, each with the same number of
  // commas. Uniform punctuation density across paragraphs is the AI
  // signature this rule catches.
  const text = [
    'The protocol design centers on three core principles, including modularity, composability, and forward compatibility, which together enable predictable behavior across many environments and deployment topologies.',
    'Implementation choices reflect a deliberate preference for simplicity, including small interfaces, narrow contracts, and explicit invariants, which together make the codebase tractable for new contributors and reviewers.',
    'Testing strategy emphasizes property-based coverage, including invariants, contract tests, and regression fixtures, which together guard against silent behavior changes in performance-critical paths across releases.',
    'Documentation follows a layered approach, including conceptual overviews, narrative guides, and reference material, which together orient readers without forcing them through any single rigid sequence of pages.',
  ].join('\n\n');
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('punct-distribution'), 'expected punct-distribution flag on uniform density');
});

test('v2: cross-para-burstiness fires on uniform sentence rhythm', () => {
  // Four paragraphs, each with three sentences of similar length.
  // Std-of-CV across paragraphs is low → flag fires.
  const text = [
    'The system processes events synchronously. Each event triggers a downstream handler. The handler updates state immediately.',
    'The database uses optimistic locking. Concurrent writes retry transparently. The retry budget allows three attempts.',
    'Authentication relies on signed tokens. Tokens expire after fifteen minutes. Refresh requests issue new tokens.',
    'Logging captures every state change. The pipeline routes logs centrally. Storage retains entries for ninety days.',
  ].join('\n\n');
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('cross-para-burstiness'), 'expected cross-para-burstiness on uniform rhythm');
});

test('v2: invalid contextMode falls back to general with stats.contextModeFallback set', () => {
  const text = 'Strategic Negotiations And Key Partnerships\n\nThe team closed three deals. Each agreement included revenue-share terms. Legal review took two weeks per contract.';
  const r = AIDetector.analyzeText(text, { contextMode: 'tecnical' });
  assert.equal(r.stats.contextMode, 'general', 'invalid mode coerced to general');
  assert.equal(r.stats.contextModeFallback, 'tecnical', 'fallback echoes original');
});

test('#234: falsy invalid contextMode is preserved in fallback stats', () => {
  const r = AIDetector.analyzeText('', { contextMode: '' });

  assert.equal(r.stats.contextMode, 'general');
  assert.equal(r.stats.contextModeFallback, '');
});

test('v2: trinary fields present on tooShort / tooLong / empty as UNSCORED', () => {
  // Early-exit paths return UNSCORED (not HUMAN_ONLY) so a caller can't
  // mistake a refused scan for a confident human verdict. A 50k-word
  // LLM-generated document falling into tooLong is not "human."
  const empty = AIDetector.analyzeText('');
  const tooShort = AIDetector.analyzeText('Short text.');
  const tooLong = AIDetector.analyzeText('word '.repeat(10001));
  for (const [name, r] of [['empty', empty], ['tooShort', tooShort], ['tooLong', tooLong]]) {
    assert.equal(r.document_classification, 'UNSCORED', `${name}: expected UNSCORED, got ${r.document_classification}`);
    assert.equal(r.confidence_category, 'low', `${name}: expected low confidence`);
    assert.ok(r.class_probabilities, `${name}: missing class_probabilities`);
    assert.ok(Array.isArray(r.highlight_sentence_for_ai), `${name}: missing highlight array`);
  }
  // Empty case has empty stats so contextMode field absent is fine;
  // tooShort/tooLong should surface contextMode for traceability.
  assert.equal(tooShort.stats.contextMode, 'general', 'tooShort stats includes contextMode');
  assert.equal(tooLong.stats.contextMode, 'general', 'tooLong stats includes contextMode');
});

test('v2: probability fields sum to exactly 1.000 (no float drift)', () => {
  const texts = [
    'In the rapidly evolving world of decentralized finance, we delve into the intricate tapestry of innovation. This seamless, robust paradigm showcases a comprehensive framework that catalyzes transformative change across the ecosystem.',
    'The build broke. Rolled back. Tests pass. Will investigate the root cause tomorrow afternoon after the standup with the on-call engineer.',
    'A neutral middle paragraph that mixes some flagged words like robust and comprehensive but in normal context, leveraging some technical terms in the way a real engineer might describe their implementation choices over coffee.',
  ];
  for (const t of texts) {
    const r = AIDetector.analyzeText(t);
    const sum = r.class_probabilities.human + r.class_probabilities.mixed + r.class_probabilities.ai;
    assert.ok(Math.abs(sum - 1) < 0.0005, `probabilities should sum to exactly 1.000, got ${sum} for: ${t.slice(0, 40)}...`);
  }
});

test('v2: mid-score isolated stylometric hits do not reach AI_ONLY', () => {
  // Pins the FN-bias contract with fail-loud preconditions. If the corpus
  // drifts and the preconditions break, the test fails on the precondition
  // assertion (not silently passes). Text designed to have NO strong
  // corroborators: no cutoff disclaimer, no chatbot artifact, no homoglyph,
  // no dense-vocab trifecta. Should classify HUMAN_ONLY or MIXED.
  const text = 'The team continues making progress on the platform. The framework supports many needs. Building collaboration across teams stays important. Improving the deployment path is a goal. The setup gives everyone a foundation.';
  const r = AIDetector.analyzeText(text);
  const hasCutoff = r.issues.some((i) => i.type === 'cutoff-disclaimer');
  const hasReasonChat = r.issues.some((i) => i.type === 'reasoning-artifact') && r.issues.some((i) => i.type === 'chatbot');
  const hasNorm = r.issues.some((i) => i.type === 'normalization-flag');
  // Preconditions: assert the test corpus matches the no-strong-corroborator
  // shape. If these fail, the corpus drifted and the test is meaningless.
  assert.ok(!hasCutoff, 'precondition: corpus should not trigger cutoff-disclaimer');
  assert.ok(!hasReasonChat, 'precondition: corpus should not trigger reasoning+chatbot');
  assert.ok(!hasNorm, 'precondition: corpus should not trigger normalization-flag');
  assert.ok(r.score < 70, `precondition: corpus score should be < 70, got ${r.score}`);
  // Contract: without strong corroborators and below the score-only threshold,
  // never AI_ONLY.
  assert.notEqual(r.document_classification, 'AI_ONLY', `no-strong-corroborator below score 70 should not be AI_ONLY, got ${r.document_classification} at score ${r.score}`);
});

test('v2: humanizer bypass escalates to AI_ONLY (normalization-flag corroborator)', () => {
  const zwsp = '​';
  const text = `In tоday's landscape we del${zwsp}ve into the intricate tap${zwsp}estry of innovátion. This seamless, robust paradigm showcases comprehensive frameworks. The framework underscores how organizations harness cutting-edge tools to navigate complexities across the ecosystem.`;
  const r = AIDetector.analyzeText(text);
  assert.equal(r.document_classification, 'AI_ONLY', `bypass should reach AI_ONLY, got ${r.document_classification}`);
  assert.ok(['medium', 'high'].includes(r.confidence_category), `bypass should not be low-confidence, got ${r.confidence_category}`);
});

test('v2: canonical saturated-AI essay reaches AI_ONLY (calibration regression)', () => {
  // Regression for review finding: pre-recalibration this text scored
  // ~47/MIXED. AI_ONLY was effectively dead code. Threshold now lets
  // a saturated essay actually fire.
  const text = 'In today\'s rapidly evolving landscape, we delve into the intricate tapestry of decentralized finance. It is important to note that this seamless, robust paradigm showcases a comprehensive framework. Moreover, this transformative ecosystem leverages cutting-edge protocols to navigate the complex multifaceted challenges of modern finance. Furthermore, the integration of innovative solutions underscores how pivotal this moment is. The future looks bright for those who embrace these emerging opportunities. By harnessing the power of blockchain technology, organizations can foster unprecedented growth and catalyze meaningful change across the ecosystem.';
  const r = AIDetector.analyzeText(text);
  assert.equal(r.document_classification, 'AI_ONLY', `saturated essay should AI_ONLY, got ${r.document_classification} at score ${r.score}`);
});

test('v2: legitimate *italic phrase* is NOT stripped by roleplay rule', () => {
  // Round-2 fix: roleplay regex now requires an action-verb prefix
  // (nods/sighs/laughs/etc.). Markdown italic with arbitrary multi-word
  // content like *italic phrase here* should survive untouched.
  const text = 'We use *italic phrase here* for emphasis and *another phrase too* in some places.';
  const norm = AIDetector.normalizeText(text);
  assert.equal(norm.flags.roleplay, 0, `expected roleplay=0 on plain italic, got ${norm.flags.roleplay}`);
  assert.ok(norm.text.includes('*italic phrase here*'), 'italic preserved');
});

test('v2: *roleplay action verb* IS stripped', () => {
  // The actual chat-model artifact — verb-led action description.
  const text = 'I think about the problem *nods thoughtfully* and consider the options *sighs deeply* before answering.';
  const norm = AIDetector.normalizeText(text);
  assert.ok(norm.flags.roleplay >= 2, `expected ≥2 roleplay strips, got ${norm.flags.roleplay}`);
});

test('v2: single ZWSP does not flip to AI_ONLY (hair-trigger fix)', () => {
  // Common in copy-paste from Word/Notion/Slack-rendered text. Round-1
  // made single ZWSP a strong corroborator → AI_ONLY at score 0. Round-2
  // raised the threshold to ≥2 for parity with homoglyph.
  const zwsp = '​';
  const text = `Our team shipped a fix on Monday${zwsp} afternoon. Tests pass and the deploy is green. Everything looks good. Plain human text with one accidental zero-width character pasted from a Notion doc.`;
  const r = AIDetector.analyzeText(text);
  assert.notEqual(r.document_classification, 'AI_ONLY', `single ZWSP should not flip to AI_ONLY, got ${r.document_classification}`);
});

test('v2: dense-AI-vocab trifecta reaches AI_ONLY (calibration regression)', () => {
  // Saturated ChatGPT prose without cutoff/chatbot/normalization should
  // still reach AI_ONLY via the dense-AI-vocab strong corroborator
  // (≥4 tier1 distinct + tier2 cluster + transition). Round-1 left this
  // class of essay stuck at MIXED.
  const text = 'In the rapidly evolving world of decentralized finance, organizations leverage robust and comprehensive frameworks. Moreover, this seamless paradigm enables them to navigate the intricate tapestry of modern challenges. Furthermore, they harness cutting-edge tools to foster sustainable growth and catalyze transformative change. Additionally, the platform showcases meticulous attention to user experience across the ecosystem.';
  const r = AIDetector.analyzeText(text);
  assert.equal(r.document_classification, 'AI_ONLY', `dense AI vocab should AI_ONLY, got ${r.document_classification} at score ${r.score}`);
});

test('v2: blockquoted AI text does not penalize the human wrapper', () => {
  // A human reacting to AI text by quoting it shouldn't have the quoted
  // block scored against their own prose. The `> ` lines get stripped
  // in a pre-pass and the count surfaces in stats.quotedLines.
  const text = [
    'I asked ChatGPT to describe my project and got this response:',
    '',
    '> In the rapidly evolving world of decentralized finance, we delve into the intricate tapestry of innovation.',
    '> This seamless, robust paradigm showcases a comprehensive framework that catalyzes transformative change.',
    '> Moreover, this represents a pivotal moment in the ecosystem.',
    '',
    'The response was pretty bad. I rewrote it as a normal sentence about what we actually do.',
  ].join('\n');
  const r = AIDetector.analyzeText(text);
  assert.ok(r.stats.quotedLines >= 3, `expected quotedLines >= 3, got ${r.stats.quotedLines}`);
  assert.notEqual(r.document_classification, 'AI_ONLY', `human wrapping AI quote should not classify AI_ONLY, got ${r.document_classification}`);
});

test('v2: probability sum is exactly 1 with no negative components', () => {
  // Round-2 fix: clamp p.ai to >= 0 after the remainder calculation
  // since toFixed(3) rounding can push human+mixed slightly above 1.
  const texts = [
    'In the rapidly evolving world of decentralized finance, we delve into the intricate tapestry of innovation. This seamless, robust paradigm showcases a comprehensive framework that catalyzes transformative change across the ecosystem. Furthermore, this pivotal moment marks a fundamental shift.',
    'The build broke. Rolled back. Tests pass.',
    'A neutral middle paragraph that mixes some words like robust and comprehensive in normal context, leveraging technical terms the way a real engineer might describe their implementation choices over coffee with a teammate.',
    '',
    'word '.repeat(11000),
  ];
  for (const t of texts) {
    const r = AIDetector.analyzeText(t);
    const { human, mixed, ai } = r.class_probabilities;
    assert.ok(human >= 0, `human prob negative: ${human}`);
    assert.ok(mixed >= 0, `mixed prob negative: ${mixed}`);
    assert.ok(ai >= 0, `ai prob negative: ${ai}`);
    const sum = human + mixed + ai;
    assert.ok(Math.abs(sum - 1) < 0.002, `sum should be ~1, got ${sum} for: ${(t || '<empty>').slice(0, 40)}`);
  }
});

test('v2: unmappedHighlights counter surfaced in stats', () => {
  const r = AIDetector.analyzeText('We delve into the landscape of innovation and continue to navigate the comprehensive transformation.');
  assert.equal(typeof r.stats.unmappedHighlights, 'number', 'unmappedHighlights should be numeric');
});

test('v2: real Rust technical post does NOT classify AI_ONLY (denseAIVocab FP fix)', () => {
  // Round-3 regression: pre-fix this scored AI_ONLY at 30 because
  // denseAIVocab required only 4 tier1 + 1 tier2 cluster + transition,
  // which legitimate dense-jargon technical writing trips. Threshold
  // raised to 5 tier1 + 2 tier2 clusters + 150-word gate.
  const text = 'Rust offers a robust and comprehensive approach to systems programming. Engineers leverage zero-cost abstractions to navigate intricate memory hierarchies without runtime overhead. The borrow checker provides meticulous compile-time guarantees that catch entire categories of bugs. Furthermore, the type system encourages a holistic approach to API design where contracts are explicit. The ecosystem around cargo, crates.io, and the Rust toolchain has matured significantly over the past five years, with libraries spanning embedded systems, web servers, and game engines.';
  const r = AIDetector.analyzeText(text);
  assert.notEqual(r.document_classification, 'AI_ONLY', `Rust tech post should not classify AI_ONLY, got ${r.document_classification} at score ${r.score}`);
});

test('v2: canonical "As an AI language model" disclaimer fires cutoff-disclaimer + AI_ONLY', () => {
  // Round-3 finding: this canonical LLM self-id phrase was missing
  // entirely from CUTOFF_DISCLAIMERS.
  const text = 'As an AI language model, I cannot provide legal advice on this matter. However, I can suggest you consult a licensed attorney. The general principle is that contract law varies by jurisdiction and specific facts matter.';
  const r = AIDetector.analyzeText(text);
  const types = new Set(r.issues.map((i) => i.type));
  assert.ok(types.has('cutoff-disclaimer'), 'expected cutoff-disclaimer flag on AI language model self-id');
  assert.equal(r.document_classification, 'AI_ONLY', `expected AI_ONLY on canonical disclaimer, got ${r.document_classification}`);
  assert.equal(r.confidence_category, 'high', `expected high confidence on canonical disclaimer, got ${r.confidence_category}`);
});

test('#238: single-line blockquote is masked like a multi-line one', () => {
  const quoted = 'I asked the model about our roadmap and it said:\n\n> We must delve into the landscape and leverage our synergy.\n\nThen I closed the tab and wrote the plan myself.';
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(quoted, { sourceMode });
    assert.equal(r.stats.quotedLines, 1, sourceMode);
    assert.deepEqual(r.issues.filter((i) => i.type === 'tier1'), [], sourceMode);
  }
});

test('#238: double-quoted spans do not score, the same words outside do', () => {
  const inside = 'She told me, "We must delve into the landscape and leverage our synergy," and then she laughed at her own words for a while.';
  const curly = 'She told me, “We must delve into the landscape and leverage our synergy,” and then she laughed at her own words for a while.';
  const outside = 'She told me we must delve into the landscape and leverage our synergy, and then she laughed at her own words for a while.';
  for (const text of [inside, curly]) {
    const r = AIDetector.analyzeText(text);
    assert.equal(r.stats.maskedQuotes, 1);
    assert.deepEqual(r.issues.filter((i) => i.type === 'tier1'), []);
  }
  const two = AIDetector.analyzeText('He said "delve into it" and she said “leverage the synergy” before we left the office for the long weekend.');
  assert.equal(two.stats.maskedQuotes, 2);
  assert.deepEqual(two.issues.filter((i) => i.type === 'tier1'), []);
  const r = AIDetector.analyzeText(outside);
  assert.equal(r.stats.maskedQuotes, 0);
  assert.ok(r.issues.some((i) => i.type === 'tier1' && i.text === 'delve'));
});

test('#238: inch marks, empty quotes and code quotes do not hide prose', () => {
  const cases = [
    'A 15" laptop works well, but we must delve into the landscape before buying the 24" monitor for the office.',
    'She set opt="" and said we must delve into the landscape before "leaving" the office for the day.',
    'Run `grep -r "test` or review how we delve into the landscape before the "audit" phase starts next week.',
    'The symbol “ marks a quote, but we must delve into the landscape before “launching” the product next week.',
  ];
  for (const text of cases) {
    const r = AIDetector.analyzeText(text);
    assert.ok(r.issues.some((i) => i.type === 'tier1' && i.text === 'delve'), text);
  }
});

test('#238: comparison lines, CR-only text and early-exit stats', () => {
  // A line opening with `>=` is prose, not a blockquote.
  const comparison = 'Requirements:\n\n>=5 items must be in stock before we ship, and the warehouse team must delve into the backlog this quarter.\n\nThat is the policy.';
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(comparison, { sourceMode });
    assert.equal(r.stats.quotedLines, 0, sourceMode);
    assert.ok(r.issues.some((i) => i.type === 'tier1' && i.text === 'delve'), sourceMode);
  }
  // CR-only line endings: the quote must not take the later prose with it.
  const crOnly = '> We quoted this line from the model.\rLater we delve into the landscape of our own codebase and leverage what the team built.';
  const cr = AIDetector.analyzeText(crOnly);
  assert.ok(cr.issues.some((i) => i.type === 'tier1' && i.text === 'delve'));
  const short = AIDetector.analyzeText('She said "we must delve into the landscape and leverage synergy" today.');
  assert.equal(short.label, 'Too short');
  assert.equal(short.stats.maskedQuotes, 1);
  assert.equal(short.stats.quotedLines, 0);
});

test('#238: apostrophes are not treated as quotes', () => {
  const text = "It's the team's plan, and we don't want to delve into someone's rules today, so let's go and ship what's ready.";
  const r = AIDetector.analyzeText(text);
  assert.equal(r.stats.maskedQuotes, 0);
  assert.ok(r.issues.some((i) => i.type === 'tier1' && i.text === 'delve'));
});

test('#238: issue offsets still address the source after quote masking', () => {
  const source = 'He wrote "it is important to note that we delve" and moved on. It is important to note that the system works well and the team shipped it on time.';
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const result = AIDetector.analyzeText(source, { sourceMode });
    assert.equal(result.stats.maskedQuotes, 1, sourceMode);
    const fillers = result.issues.filter((i) => i.type === 'filler');
    assert.deepEqual(fillers.map((i) => i.index), [source.lastIndexOf('It is important')], sourceMode);
    assertIndexedIssuesSliceExactly(source, result.issues, `quoted span ${sourceMode}`);
  }
});

test('#238: CR-only blockquote lines are masked in both modes with source offsets', () => {
  const quote = '> We must delve into the landscape and leverage our synergy.';
  const prose = 'It is important to note that the team wrote a careful and ordinary response.';
  const cases = [
    `${quote}\r${prose}`,
    `Then I wrote a careful and ordinary reply.\r${quote}\r${prose}`,
    `\r${quote}\r${prose}`,
  ];
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const source of cases) {
      const result = AIDetector.analyzeText(source, { sourceMode });
      assert.equal(result.stats.quotedLines, 1, sourceMode);
      assert.deepEqual(result.issues.filter((i) => i.type === 'tier1'), [], sourceMode);
      const fillers = result.issues.filter((i) => i.type === 'filler');
      assert.deepEqual(fillers.map((i) => i.index), [source.indexOf('It is important')], sourceMode);
      assertIndexedIssuesSliceExactly(source, result.issues, `CR-only blockquote ${sourceMode}`);
    }
  }
});

test('#238: escaped quotes stay inside the quoted span', () => {
  const source = 'We delve first. She said "We must \\"leverage\\" the landscape and our synergy" and then the landscape shifted for real.';
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const result = AIDetector.analyzeText(source, { sourceMode });
    assert.equal(result.stats.maskedQuotes, 1, sourceMode);
    const tier1 = result.issues.filter((i) => i.type === 'tier1').map((i) => i.text).sort();
    assert.deepEqual(tier1, ['delve', 'landscape'], sourceMode);
    assertIndexedIssuesSliceExactly(source, result.issues, `escaped quote ${sourceMode}`);
  }
  const path = AIDetector.analyzeText('He said, "save the landscape file at C:\\Temp\\" before leaving the office for the long weekend.');
  assert.equal(path.stats.maskedQuotes, 1);
  assert.deepEqual(path.issues.filter((i) => i.type === 'tier1'), []);
  const pathThenQuote = AIDetector.analyzeText('Run "C:\\Temp\\" and then delve into "--flag" before the team ships the release next week.');
  assert.equal(pathThenQuote.stats.maskedQuotes, 2);
  assert.ok(pathThenQuote.issues.some((i) => i.type === 'tier1' && i.text === 'delve'));
  const sentence = 'We must delve into the landscape and leverage synergy today. ';
  const chained = AIDetector.analyzeText(`He explained: "${`\\"${sentence}\\"`.repeat(10)}" and that was all.`);
  assert.equal(chained.stats.maskedQuotes, 0);
  assert.ok(chained.issues.some((i) => i.type === 'tier1' && i.text === 'delve'));
  const emoji = AIDetector.analyzeText(`She wrote: "we must delve into the landscape ${'\u{1F600}'.repeat(230)}" in her message, nothing else notable.`);
  assert.equal(emoji.stats.maskedQuotes, 1);
  assert.deepEqual(emoji.issues.filter((i) => i.type === 'tier1'), []);
});

test('#238: compact blockquotes without a space are masked, comparisons are not', () => {
  const prose = 'It is important to note that the team wrote a careful and ordinary response.';
  const cases = [
    `>We must delve into the landscape and leverage our synergy.\n${prose}`,
    `Then I wrote a careful and ordinary reply.\r>We must delve into the landscape and leverage our synergy.\r${prose}`,
    `>*We must delve into the landscape and leverage our synergy.*\n${prose}`,
    `>[We must delve](https://example.com) into the landscape and leverage our synergy.\n${prose}`,
    `>>We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>> We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>- We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>+ We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>* We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>10. We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>1. We must delve into the landscape and leverage our synergy.\n${prose}`,
    `>2) We must delve into the landscape and leverage our synergy.\n${prose}`,
  ];
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const source of cases) {
      const result = AIDetector.analyzeText(source, { sourceMode });
      assert.equal(result.stats.quotedLines, 1, sourceMode);
      assert.deepEqual(result.issues.filter((i) => i.type === 'tier1'), [], sourceMode);
      const fillers = result.issues.filter((i) => i.type === 'filler');
      assert.deepEqual(fillers.map((i) => i.index), [source.indexOf('It is important')], sourceMode);
      assertIndexedIssuesSliceExactly(source, result.issues, `compact blockquote ${sourceMode}`);
    }
    for (const line of ['>=5 items', '>5 items', '>-1 items', '>1.5 items', '>2024 items', ">'cause the items"]) {
      const r = AIDetector.analyzeText(`${line} must be in stock before we ship, and the warehouse team must delve into the backlog this quarter.`, { sourceMode });
      assert.equal(r.stats.quotedLines, 0, `${line} ${sourceMode}`);
      assert.ok(r.issues.some((i) => i.type === 'tier1' && i.text === 'delve'), `${line} ${sourceMode}`);
    }
  }
});

test('#238: bypass characters inside quotes raise no normalization flag', () => {
  const zeroWidth = 'we must del​ve into the lands​cape';
  const homoglyph = 'we must dеlvе into the lаndscаpe';
  const roleplay = '*nods* we must delve into it *sighs*';
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const span of [zeroWidth, homoglyph, roleplay]) {
      const source = `She told me, "${span}," and then she laughed at her own words for a while before we left.`;
      const quoted = AIDetector.analyzeText(source, { sourceMode });
      assert.equal(quoted.stats.maskedQuotes, 1, `${span} ${sourceMode}`);
      assert.deepEqual(quoted.issues.filter((i) => i.type === 'normalization-flag' || i.type === 'tier1'), [], `${span} ${sourceMode}`);
      assertIndexedIssuesSliceExactly(source, quoted.issues, `quoted bypass ${sourceMode}`);
      const bare = AIDetector.analyzeText(source.replace(/"/g, ''), { sourceMode });
      assert.ok(bare.issues.some((i) => i.type === 'normalization-flag'), `${span} ${sourceMode}`);
    }
  }
});

test('v2: stats.denseAIVocab and stats.tier1Distinct surface for observability', () => {
  const r = AIDetector.analyzeText('We delve into the landscape with robust comprehensive seamless innovative cutting-edge solutions.');
  assert.equal(typeof r.stats.denseAIVocab, 'boolean', 'denseAIVocab should be boolean');
  assert.equal(typeof r.stats.tier1Distinct, 'number', 'tier1Distinct should be number');
});

test('v2: backward compat — score, label, issues, stats still present', () => {
  const r = AIDetector.analyzeText('We delve into the landscape of leveraging robust paradigms. The team continues to navigate this comprehensive transformation.');
  assert.ok(typeof r.score === 'number', 'score still numeric');
  assert.ok(typeof r.label === 'string', 'label still string');
  assert.ok(Array.isArray(r.issues), 'issues still array');
  assert.ok(r.stats && typeof r.stats === 'object', 'stats still object');
});

test('#109: Object.prototype names in prose do not fire tier lookups', () => {
  // Plain-object membership tests made TIER1['constructor'] resolve to
  // Object.prototype.constructor (truthy), flagging ordinary prose.
  const text =
    'The class constructor takes nine arguments in this codebase. Review the constructor before calling it, and check that its prototype chain and toString output match what the documentation describes for each valueOf call.';
  const r = AIDetector.analyzeText(text);
  const protoHits = r.issues.filter(
    (i) => ['constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty'].includes(String(i.text).toLowerCase())
  );
  assert.equal(protoHits.length, 0, `prototype-name tokens flagged: ${JSON.stringify(protoHits)}`);
});

test('#109 complement: real tier1 vocabulary still fires after the hasOwn guard', () => {
  const r = AIDetector.analyzeText(
    'We delve into the constructor design of this system. The team continues to navigate this comprehensive transformation across every module boundary.'
  );
  const tier1Texts = r.issues.filter((i) => i.type === 'tier1').map((i) => String(i.text).toLowerCase());
  assert.ok(tier1Texts.includes('delve'), `expected 'delve' to still fire, got tier1=${JSON.stringify(tier1Texts)}`);
  assert.ok(!tier1Texts.includes('constructor'), 'constructor must not ride along in tier1');
});

test('performed-insight: essayist tics fire', () => {
  const r = AIDetector.analyzeText(
    "Turns out the pricing was never the obstacle for any of the customers. That's not nothing. Sit with that for a moment before the next planning meeting, and remember that distribution is the whole game."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight').map((i) => i.text);
  assert.ok(hits.length >= 3, `expected >=3 performed-insight hits, got ${JSON.stringify(hits)}`);
});

test('performed-insight: staged discovery fires once per phrase', () => {
  const r = AIDetector.analyzeText(
    "I have the device on my desk, and the recording turned out to be the least interesting part. The real story was the queue of work it created."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight').map((i) => i.text.toLowerCase());
  assert.deepEqual(hits, ['turned out to be the least interesting part', 'the real story was']);
});

test('performed-insight: sentence-initial Turns out is subsumed by staged discovery', () => {
  const r = AIDetector.analyzeText(
    'Turns out to be the most interesting part was the detour, according to the post.'
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight').map((i) => i.text.toLowerCase());
  assert.deepEqual(hits, ['turns out to be the most interesting part']);
});

test('performed-insight: nested emotional flatline counts once', () => {
  const r = AIDetector.analyzeText(
    'The recording turned out to be the most interesting part. The most interesting thing was the battery life.'
  );
  const performed = r.issues.filter((i) => i.type === 'performed-insight');
  const flatline = r.issues.filter((i) => i.type === 'emotional-flatline');
  assert.deepEqual(performed.map((i) => i.text.toLowerCase()), ['turned out to be the most interesting part']);
  assert.deepEqual(flatline.map((i) => i.text.toLowerCase()), ['the most interesting thing']);
  assert.equal(r.stats.patternCount, r.issues.length);
});

test('performed-insight: older phrases preserve their nested flatline finding', () => {
  const r = AIDetector.analyzeText(
    'That is why the most interesting part mattered to the team during the launch.'
  );
  const types = r.issues.map((i) => i.type);
  assert.ok(types.includes('performed-insight'));
  assert.ok(types.includes('emotional-flatline'));
});

test('performed-insight: literal turned-out and story uses stay clean', () => {
  const r = AIDetector.analyzeText(
    "The cheaper vendor turned out to be the most expensive option once support was priced in. The real story was covered by two local papers, and the real estate market cooled that spring."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('performed-insight: ordinary uses do not fire', () => {
  const r = AIDetector.analyzeText(
    "She sat with him through the appointment and the long drive home afterward. The whole family gathered for the reunion photos on Saturday. Naming names in the report was the part of the job he liked least of all."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('performed-insight: determiner "sit with that <noun>" and literal "only X I trust" stay clean', () => {
  const r = AIDetector.analyzeText(
    "Please sit with that decision overnight before you call the attorney tomorrow morning. This is the only doctor I trust with a procedure this complicated, and the referral took months to arrange."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('performed-insight: literal punchline and naming senses stay clean', () => {
  const r = AIDetector.analyzeText(
    "The comedian rewrote the punchline: the timing was off and the audience missed the joke completely. The storm was worth naming, the meteorologists agreed after reviewing damage reports from every coastal town."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('performed-insight: dead/long-live titles and literal announcements need judgment', () => {
  const samples = [
    '# Software Engineering is Dead. Long Live Software Engineering\n\nThe essay compares two definitions of the job and explains which tasks remain.',
    'The king is dead; long live the king. The herald read the succession announcement outside the palace.',
    'The old format is dead — long live the new format. The archive retains both versions for readers.',
  ];
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const sample of samples) {
      const r = AIDetector.analyzeText(sample, { sourceMode });
      assert.ok(r.stats.wordCount >= 10, 'exercise detection rather than the too-short return');
      assert.deepEqual(r.issues.filter(i => i.type === 'performed-insight'), [], `${sourceMode}: ${sample}`);
    }
    const r = AIDetector.analyzeText(samples[0] + '\n\nSit with that for a moment. The files remain in the archive.', { sourceMode });
    assert.ok(r.issues.some(i => i.type === 'performed-insight' && /sit with that/i.test(i.text)),
      'an unrelated deterministic phrase must still fire beside the title');
  }
});

test('performed-insight: sentence-initial Turns out keeps a clean text and index', () => {
  const r = AIDetector.analyzeText(
    "A stable introduction goes here. Turns out the service was already running on the host, so the whole incident closed within about fifteen minutes."
  );
  const hits = r.issues.filter((i) => i.type === 'performed-insight');
  assert.equal(hits.length, 1, `expected 1 hit, got ${JSON.stringify(hits.map((i) => i.text))}`);
  assert.equal(hits[0].text, 'Turns out', 'boundary punctuation must not be consumed into the issue text');
  assert.equal(hits[0].index, 33, 'index must point at the phrase, not the preceding sentence boundary');
});

test('negation-chain: no-chains, didn\'t-chains, and don\'t-verb-it fire', () => {
  const r = AIDetector.analyzeText(
    "No fluff, no filler, no jargon. No padding, no throat-clearing, no detours will survive this editing pass. They did not ask for permission, did not wait for the committee. Don't call it a pivot. Call it a correction, plain and simple, colleagues."
  );
  const hits = r.issues.filter((i) => i.type === 'negation-chain');
  assert.equal(hits.length, 4, `expected 4 negation-chain hits, got ${JSON.stringify(hits.map((i) => i.text))}`);
  assert.equal(hits[0].text, 'No fluff, no filler, no jargon', 'no-chain must stop before trailing prose');
  assert.equal(hits[1].text, 'No padding, no throat-clearing, no detours', 'no-chain must not consume a trailing auxiliary');
});

test('negation-chain: idiomatic pairs stay clean', () => {
  const r = AIDetector.analyzeText(
    "No more, no less, no matter what the final contract required from the vendor after the audit."
  );
  const hits = r.issues.filter((i) => i.type === 'negation-chain');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('negation-chain: ordinary narration with restated subjects stays clean', () => {
  const r = AIDetector.analyzeText(
    "I did not sleep well last night. I did not eat breakfast either, so I left home early and caught the first train into the city before sunrise."
  );
  const hits = r.issues.filter((i) => i.type === 'negation-chain');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('negation-chain: mid-sentence technical inventories stay clean', () => {
  const r = AIDetector.analyzeText(
    "The endpoint takes no arguments, no headers, and no body when called in health-check mode. The parser accepts no flags, no options, and no positional parameters in its default configuration."
  );
  const hits = r.issues.filter((i) => i.type === 'negation-chain');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

test('negation-chain: two-item sentence-initial factual inventories stay clean', () => {
  const r = AIDetector.analyzeText(
    "No tickets, no badges will be issued at the door for the conference this year. No maps, no lists were handed to the interns before the long field exercise began."
  );
  const hits = r.issues.filter((i) => i.type === 'negation-chain');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

// ── Issue #351 — negative parallelism, ignore markers, word joiners ────

const npHits = (text, options) => AIDetector.analyzeText(text, options)
  .issues.filter((i) => i.type === 'negative-parallelism');

test('negative-parallelism: the #351 repro no longer scores Clean', () => {
  const text = "Our new retrieval layer is fast. It's not just a search index, it's a foundation for trust. The breakthrough was simple: it quietly reshaped how teams actually work.";
  const r = AIDetector.analyzeText(text);
  const hits = r.issues.filter((i) => i.type === 'negative-parallelism');
  assert.deepEqual(hits.map((i) => i.text), ["It's not just a search index, it's"]);
  assert.equal(text.slice(hits[0].index, hits[0].index + hits[0].text.length), hits[0].text);
  assert.ok(r.score > 0, `expected a non-zero score, got ${r.score}`);
  assert.equal(AIDetector.TYPE_LABELS['negative-parallelism'], 'Negative parallelism');
});

test('negative-parallelism: a minimizer reveal flags on its own across joiners', () => {
  for (const sentence of [
    // Maintainer ruling on #353 review: the minimizer reveal is the tell even
    // in an everyday sentence.
    "It isn't just raining, it's pouring.",
    "This isn't just about speed — it's about trust.",
    'The release was not merely a patch; it was a rewrite.',
    'It’s not simply a cache: it’s the source of truth.',
    "These dashboards aren't simply reports -- they're the operating plan.",
    "The new layer isn't just faster, this is a different way to work.",
  ]) {
    const hits = npHits(`${sentence} The team shipped it on Tuesday after a long review.`);
    assert.equal(hits.length, 1, `${sentence} -> ${JSON.stringify(hits.map((i) => i.text))}`);
  }
});

test('negative-parallelism: one plain correction stays clean', () => {
  for (const text of [
    "It isn't raining, it's snowing. We waited at the bus stop for twenty minutes before walking home.",
    "This isn't about money, it's about respect, and the union said so plainly at the meeting.",
    "The new layer isn't just faster. It's a different way to think about retrieval for every team.",
    // Pre-LLM human prose from the control corpus (#351): "not only" is a
    // contrast, not a reveal, so it needs a nearby second frame.
    'Clean energy is cheaper than ever, and fossil fuels are not only bad for our environment, they’re a losing bet in the long run as well as the short term.',
  ]) {
    assert.deepEqual(npHits(text), [], text);
  }
});

test('negative-parallelism: contrasts flag when another frame is within three sentences', () => {
  const plain = npHits("It isn't raining, it's snowing. The problem isn't the bus, it's the schedule. We walked home.");
  assert.deepEqual(plain.map((i) => i.text), ["isn't raining, it's", "isn't the bus, it's"]);
  const split = npHits("It's not just a tool, it's a platform. The rollout isn't just fast. It's invisible to users.");
  assert.equal(split.length, 2, JSON.stringify(split.map((i) => i.text)));
  const gapOfOne = npHits("The layer isn't a cache, it's a store. We measured it twice. The API isn't a wrapper, it's the contract.");
  assert.equal(gapOfOne.length, 2, JSON.stringify(gapOfOne.map((i) => i.text)));
});

test('negative-parallelism: repeated identical contrasts do not pass a distinct-findings gate', () => {
  const repeated = "It isn't raining, it's snowing. It isn't raining, it's snowing.";
  assert.deepEqual(npHits(repeated), []);
  const distinct = "It isn't raining, it's snowing. The problem isn't the bus, it's the schedule.";
  assert.equal(npHits(distinct).length, 2);
});

test('negative-parallelism: unrelated corrections far apart stay clean', () => {
  const text = [
    "It isn't raining, it's snowing, so the school closed early and the buses stopped at noon.",
    '',
    'We spent the afternoon at the library. The heating worked. Nobody minded the walk back.',
    'By evening the roads were clear again and the plows had moved on to the side streets.',
    '',
    "The bill isn't due today, it's due Friday, according to the notice the landlord left on the door.",
  ].join('\n');
  assert.deepEqual(npHits(text), []);
  // Adjacent sentences in separate paragraphs do not pair either.
  const adjacentParagraphs = "It isn't raining, it's snowing.\n\nThe invoice isn't due today, it's due Friday.";
  for (const eol of ['\n', '\r\n', '\r']) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(npHits(adjacentParagraphs.replace(/\n/g, eol), { sourceMode }), [], `${JSON.stringify(eol)} ${sourceMode}`);
    }
  }
  // A single line break inside a paragraph is not a break, in any line ending.
  for (const eol of ['\n', '\r\n', '\r']) {
    const oneBreak = adjacentParagraphs.replace('\n\n', eol);
    assert.equal(npHits(oneBreak).length, 2, `single ${JSON.stringify(eol)} keeps one paragraph`);
  }
  assert.equal(npHits(adjacentParagraphs.replace('\n\n', ' ')).length, 2, 'precondition: same paragraph pairs');
  // A reveal far from a contrast flags alone and does not pull the contrast in.
  const mixed = npHits(text.replace("It isn't raining, it's snowing", "It isn't just raining, it's pouring"));
  assert.deepEqual(mixed.map((i) => i.text), ["isn't just raining, it's"]);
});

test('negative-parallelism: correlatives and ordinary negations are not frames', () => {
  for (const text of [
    'The result is not only faster but also cheaper, which the finance team noticed within a week.',
    'The problem is not the code but the process, and nobody on the team disputes that anymore.',
    "It's not just a tool but a whole workflow, according to the vendor's own documentation page.",
    "It's not just me who noticed the delay; the support queue doubled over the same weekend.",
    "This isn't just a bug; its effects spread to every downstream service we operate in the region.",
    "It is not only possible to run it locally but also cheap, since the model fits on one laptop.",
    "The contract isn't signed yet, and we are still waiting on legal to send the final version.",
  ]) {
    assert.deepEqual(npHits(text).map((i) => i.text), [], text);
    // Next to one plain contrast, a correlative that counted as a frame would
    // pair with it and flag.
    assert.deepEqual(npHits(`It isn't a feature, it's a platform. ${text}`).map((i) => i.text), [], `paired: ${text}`);
  }
});

test('negative-parallelism: a quoted frame belongs to the speaker', () => {
  const text = 'The vendor told us, "It\'s not just a tool, it\'s a platform," and then asked for a three-year contract.';
  assert.deepEqual(npHits(text), []);
  assert.equal(npHits(text.replace(/"/g, '')).length, 1, 'precondition: unquoted frame fires');
});

// #505: the minimizer contrasts. A single minimizer passes; it flags only
// next to another frame or when the text holds two or more (#520).
const NP_TAIL = ' The team shipped it on Tuesday after a long review.';
const NP_MINIMIZER_EXAMPLES = [
  ['The redesign treats onboarding as a relationship rather than merely a checklist.', 'rather than merely'],
  ['The tool is meant to guide decisions rather than simply report numbers.', 'rather than simply'],
  ['The goal is to understand the system rather than simply patch it.', 'rather than simply'],
  ['Call the customer rather than just sending another email.', 'rather than just'],
  ['The problem is not simply a matter of funding for the program.', 'is not simply'],
  ['It’s not simply a dashboard for the support team.', 'It’s not simply'],
  ['These reports are not simply summaries for the board.', 'are not simply'],
];

test('negative-parallelism: one minimizer alone passes', () => {
  for (const [sentence] of NP_MINIMIZER_EXAMPLES) {
    assert.deepEqual(npHits(sentence + NP_TAIL), [], sentence);
  }
});

test('negative-parallelism: two minimizers in one text both flag', () => {
  for (const [sentence, frame] of NP_MINIMIZER_EXAMPLES) {
    const second = 'Later, the team chose to rewrite it rather than merely patch the old module.';
    const text = `${sentence}${NP_TAIL}\n\n${second}`;
    const expected = frame === 'rather than merely' ? [frame] : [frame, 'rather than merely'];
    assert.deepEqual(npHits(text).map((i) => i.text), expected, sentence);
  }
  // A repeated minimizer string counts twice: the repetition is the tic.
  const repeated = 'We guide decisions rather than simply report numbers. We fix causes rather than simply patch symptoms.';
  assert.deepEqual(npHits(repeated).map((i) => i.text), ['rather than simply']);
});

test('negative-parallelism: a minimizer next to a contrast frame flags with it', () => {
  const paired = npHits("It isn't raining, it's snowing. We stayed in rather than just waiting at the stop.");
  assert.deepEqual(paired.map((i) => i.text), ["isn't raining, it's", 'rather than just']);
  const alone = npHits("It isn't raining, it's snowing. We stayed in rather than waiting at the stop.");
  assert.deepEqual(alone, [], 'precondition: the plain correction alone stays clean');
  const minimizerAlone = npHits('It snowed all day. We stayed in rather than just waiting at the stop.');
  assert.deepEqual(minimizerAlone, [], 'precondition: the minimizer alone stays clean');
  // Next to a reveal, which flags on its own, the minimizer flags too.
  const withReveal = npHits("It isn't just raining, it's pouring. We stayed in rather than simply waiting.");
  assert.deepEqual(withReveal.map((i) => i.text), ["isn't just raining, it's", 'rather than simply']);
  // A blank line between them breaks the pair.
  const apart = npHits("It isn't raining, it's snowing.\n\nWe stayed in rather than just waiting at the stop.");
  assert.deepEqual(apart, []);
});

test('negative-parallelism: bare "rather than", "X, not Y" and correlatives stay clean', () => {
  // Each is checked twice: alone, and beside two real minimizers, where a
  // false match would raise the count and flag.
  const minimizers = 'We guide decisions rather than simply report numbers. We fix causes rather than merely patch symptoms.';
  for (const text of [
    'Use a queue rather than polling, because polling misses events under load.',
    'This is a mitigation, not a fix: the root cause is still open.',
    'The test checks the parsed value rather than the raw string.',
    // From the issue's Idea section: the bare "X, not Y" form is judgment-only.
    'Treat onboarding as a relationship, not a checklist.',
    // "not simply" outside a copula, and "just" or "simply" away from "rather than".
    'Testing should be a habit and not simply a release step for the team.',
    'I would rather wait than rush it, and simply asking for more time worked.',
    'The fix was simply to restart the worker rather than the whole cluster.',
    // "not simply X but / nor / rather / though Y" and "not simply X; Y" are correlatives.
    'The servers were not simply slow, but unreachable for most of the hour.',
    'The problem is not simply funding but staffing, according to the audit.',
    'The delay is not simply a staffing gap, nor is it only a budget problem.',
    'The rule is not simply strict, rather it is vague about who decides.',
    'The bug is not simply a typo, though the typo made it easy to find.',
    'The drift is not simply noise; the sensor reads high on cold mornings.',
    // Abbreviations and a long clause before the "but" do not end the clause.
    'The trade dispute is not simply about U.S. tariff schedules, but about how customs courts classify goods.',
    'The motion is not simply about Sec. 230 immunity, but about whether the defendant induced the breach.',
    'The statute is not simply a codification of the common-law duty of care as understood in nineteenth-century maritime courts, but a new remedy.',
    // "simply" as a technical term.
    'A torus is not simply connected, which is why the loop cannot shrink.',
    'System F is not simply typed in the sense of the lambda calculus.',
    'The beam is not simply supported at either end of the span.',
    'That Lie algebra is not simply laced, so its Dynkin diagram has a double edge.',
    'The action is not simply-transitive on pairs of points.',
    'The group is not simply generated by its two reflections in this case.',
    'The series is not simply convergent at the boundary of the disk.',
    'The ruling is not simply about Brown v. Board, but about how later courts read it.',
    'The claim is not simply a 42 U.S.C. 1983 action, but a contract dispute as well.',
    'The view is not simply Prof. Hart\'s, but the one most of the faculty held.',
    'The quote is not simply from p. 42, but repeated through the whole chapter.',
    'The meeting is not simply at 10:30, but at a ratio of 2:1 rooms per team.',
    'The plan is not simply cheaper, yet it still covers every site.',
  ]) {
    assert.deepEqual(npHits(text + NP_TAIL).map((i) => i.text), [], text);
    assert.deepEqual(npHits(`${minimizers} ${text}`).map((i) => i.text), ['rather than simply', 'rather than merely'], `beside minimizers: ${text}`);
  }
});

test('negative-parallelism: correlative and idiom guards survive a hard wrap (#520)', () => {
  const minimizers = 'We guide decisions rather than simply report numbers. We fix causes rather than merely patch symptoms.';
  for (const eol of ['\n', '\r\n', '\r']) {
    const wrapped = `The luxuriously rich are not simply kept comfortably warm,${eol}but unnaturally hot, as I said before.`;
    assert.deepEqual(npHits(`${minimizers} ${wrapped}`).map((i) => i.text), ['rather than simply', 'rather than merely'], JSON.stringify(eol));
    const idiom = `A torus is not simply${eol}connected, which is why the loop cannot shrink.`;
    assert.deepEqual(npHits(`${minimizers} ${idiom}`).map((i) => i.text), ['rather than simply', 'rather than merely'], `idiom ${JSON.stringify(eol)}`);
  }
  // Must still fire: a blank line ends the clause, so a "but" in the next
  // paragraph does not excuse the minimizer.
  const nextParagraph = `${minimizers} The roof is not simply old\n\nbut the budget can wait until spring.`;
  assert.deepEqual(npHits(nextParagraph).map((i) => i.text), ['rather than simply', 'rather than merely', 'is not simply']);
});

test('negative-parallelism: a repeated frame does not hide a later pair (#520)', () => {
  // Pairing runs on every match position before deduplication.
  const text = [
    'The goal is to understand the system rather than simply patch it after every incident.',
    '',
    'Second paragraph about completely unrelated maintenance work on the database cluster in Virginia.',
    '',
    'Third paragraph describing how backups rotate across cold storage buckets each Sunday night.',
    '',
    "It isn't raining, it's snowing. We stayed inside rather than simply waiting at the bus stop.",
  ].join('\n');
  assert.deepEqual(npHits(text).map((i) => i.text), ['rather than simply', "isn't raining, it's"]);
  // Control: with one minimizer the late pair still flags.
  const control = text.replace('rather than simply patch', 'instead of patching');
  assert.deepEqual(npHits(control).map((i) => i.text), ["isn't raining, it's", 'rather than simply']);
  // Identical contrasts still need a distinct partner.
  assert.deepEqual(npHits("It isn't raining, it's snowing. It isn't raining, it's snowing."), []);
});

test('negative-parallelism: "just" with no X after it is a plain contrast frame (#532)', () => {
  const snowing = "It isn't raining, it's snowing.";
  // Lexical "just" ("fair") and the hyphenated compound used to be dropped as minimizers.
  assert.deepEqual(
    npHits(`This isn't just, it's a betrayal. ${snowing}`).map((i) => i.text),
    ["isn't just, it's", "isn't raining, it's"]);
  assert.deepEqual(
    npHits(`This isn't just-in-time tutoring, it's a lifeline. ${snowing}`).map((i) => i.text),
    ["isn't just-in-time tutoring, it's", "isn't raining, it's"]);
  // Controls: a lone contrast still needs a partner, and "just" before an X is still a reveal.
  assert.deepEqual(npHits("This isn't just, it's a betrayal." + NP_TAIL).map((i) => i.text), []);
  assert.deepEqual(npHits("It isn't just raining, it's pouring." + NP_TAIL).map((i) => i.text), ["isn't just raining, it's"]);
});

test('negative-parallelism: a comment-only X is not a minimizer frame (#532)', () => {
  const masked = 'It is not simply <!-- wording pending --> , it\'s a complete change.';
  // Without the guard this paired with the unrelated contrast and flagged both.
  assert.deepEqual(npHits(`${masked} It isn't raining, it's snowing.`).map((i) => i.text), []);
  // Control: the same sentence with a real X is still a reveal.
  assert.deepEqual(
    npHits('It is not simply wording pending , it\'s a complete change.').map((i) => i.text),
    ['is not simply wording pending , it\'s']);
});

test('negative-parallelism: highlights cover only the frames that passed the gate (#520)', () => {
  const regionSentences = (text) => {
    const r = AIDetector.analyzeText(text);
    return r.highlight_sentence_for_ai.map((g) => text.slice(g.start, g.end).trim());
  };
  // Two minimizers fire. A later exempted "is not simply ... but" correlative,
  // two sentences of clean filler away, must not be highlighted.
  const text = [
    'We guide decisions rather than simply report numbers for the board.',
    'The problem is not simply a matter of funding for the municipal library system.',
    'The committee met on Tuesday morning to review the roof repair estimates.',
    'The contractor sent three bids, and the lowest one came in under budget.',
    'The roof contract is not simply a cost issue, but a safety requirement under local code.',
  ].join(' ');
  const hits = npHits(text).map((i) => i.text);
  assert.deepEqual(hits, ['rather than simply', 'is not simply'], 'precondition: two minimizers fire');
  const regions = regionSentences(text);
  assert.ok(regions.length >= 1, 'precondition: the firing sentences are highlighted');
  assert.ok(regions.every((g) => !g.includes('roof contract')), `exempted correlative highlighted: ${JSON.stringify(regions)}`);
  // A lone split-sentence frame later in the text is not highlighted either.
  const split = [
    'We guide decisions rather than simply report numbers for the board.',
    "The delay isn't simply bad luck for the shipping schedule.",
    'Unrelated sentence one about warehouses and pallet counts.',
    'Unrelated sentence two about customs paperwork and dock cranes.',
    "The rollout isn't simply fast. It's invisible to users.",
  ].join(' ');
  assert.equal(npHits(split).length, 2, 'precondition: two minimizers fire');
  assert.ok(regionSentences(split).every((g) => !g.includes('rollout')), 'lone split frame highlighted');
});

test('negative-parallelism: the gate keeps true findings the guards used to drop (#520 round 2)', () => {
  for (const [text, expected] of [
    // "rather than" is not the correlative "rather".
    ['The redesign is not simply cosmetic — it guides users rather than merely listing links.', ['is not simply', 'rather than merely']],
    ['The problem is not simply a budget gap, so the team chose to rebuild rather than simply patch the module.', ['is not simply', 'rather than simply']],
    ['The issue is not simply latency, and engineers fix root causes rather than just retrying failed jobs.', ['is not simply', 'rather than just']],
    // Adverbial "rather" is not a correlative either.
    ["It isn't raining, it's snowing. The problem is not simply the cold, we are rather late to start the drive.", ["isn't raining, it's", 'is not simply']],
    // A sentence end before closing punctuation still ends the clause.
    ['**The problem is not simply funding.** But the board never asked. We rebuild systems rather than merely patching them.', ['is not simply', 'rather than merely']],
    ['(The problem is not simply funding.) But the board never asked. We rebuild systems rather than merely patching them.', ['is not simply', 'rather than merely']],
    ['The problem is not simply funding.[1] But the board never asked. We rebuild systems rather than merely patching them.', ['is not simply', 'rather than merely']],
    ["The problem is not simply funding.' But the board never asked. We rebuild systems rather than merely patching them.", ['is not simply', 'rather than merely']],
    ["It isn't raining, it's snowing. (The problem is not simply weather.) But the forecast missed the freeze.", ["isn't raining, it's", 'is not simply']],
    // A minimizer nested in a lone contrast frame still counts.
    ["The problem isn't that teams rebuild rather than merely tweak the config, it's that the deadline moved.\n\nWe also fix root causes rather than simply patching symptoms.",
      ["isn't that teams rebuild rather than merely tweak the config, it's", 'rather than merely', 'rather than simply']],
  ]) {
    assert.deepEqual(npHits(text).map((i) => i.text), expected, text);
  }
  // Must still exempt: a clause-leading "rather" is a correlative.
  assert.deepEqual(npHits('The rule is not simply strict, rather it is vague. We fix causes rather than merely patch symptoms.').map((i) => i.text), []);
});

test('negative-parallelism: a real contrast in the minimizer form passes alone (#505)', () => {
  // Philosophy and criticism use the form for a real contrast. One instance
  // passes; a piece with two such contrasts still fires (disclosed residue).
  const text = 'Popper attacks verificationism rather than merely refining it.';
  assert.deepEqual(npHits(text + NP_TAIL), []);
  const two = `${text} He rejects induction rather than simply restricting it.`;
  assert.deepEqual(npHits(two).map((i) => i.text), ['rather than merely', 'rather than simply']);
});

test('negative-parallelism: a "not simply" inside a full frame is reported once', () => {
  for (const [text, frame] of [
    ["These dashboards aren't simply reports -- they're the operating plan.", "aren't simply reports -- they're"],
    ['It’s not simply a cache: it’s the source of truth.', 'It’s not simply a cache: it’s'],
  ]) {
    assert.deepEqual(npHits(text + NP_TAIL).map((i) => i.text), [frame], text);
  }
  // The split-sentence form keeps its existing gate: alone it stays clean.
  const split = "The rollout isn't simply fast. It's invisible to users.";
  assert.deepEqual(npHits(split + NP_TAIL), []);
  const pairedSplit = npHits(`${split} The cache isn't a store, it's a buffer.`);
  assert.deepEqual(pairedSplit.map((i) => i.text), ["isn't simply fast. It's", "isn't a store, it's"]);
});

test('negative-parallelism: a quoted minimizer belongs to the speaker', () => {
  const text = 'The vendor said, "We guide decisions rather than simply report numbers," and then "we fix causes rather than merely patch symptoms."';
  assert.deepEqual(npHits(text), []);
  assert.equal(npHits(text.replace(/"/g, '')).length, 2, 'precondition: unquoted minimizers fire');
});

// Human prose from the #520 adversarial review: technical, academic, legal,
// philosophy and marketing written by people. None may produce a
// negative-parallelism finding. The weight-0 types may flag; each expected
// flag is listed and justified, and none moves the score.
const HUMAN_520 = [
  // technical
  ['A torus is not simply connected because a loop around its central hole cannot be contracted to a point in the surface.', []],
  ['System F is not simply typed; its universal quantification lets you write polymorphic functions over arbitrary types in the language.', []],
  ['Because both ends are welded to the column flange, the girder is not simply supported and carries a negative bending moment at the joint.', []],
  ['This nonlinear boundary-value equation is not simply solvable in closed form, so the solver runs Newton iteration at each step.', []],
  ['The compiler emits a warning rather than simply aborting the build, so a deprecated flag never blocks a release.', []],
  ['PostgreSQL tracks tuple visibility per transaction snapshot rather than merely locking the whole table for every write.', []],
  // The frame matches; style-only, and the concrete difference follows.
  ['Profiling showed the regression was less about CPU time and more about lock contention in the connection pool.', ['less-more-reframe']],
  // The frame matches; style-only, and "movable pointers to commits" is the concrete difference.
  ['Git branches work less like copied directories on disk and more like lightweight movable pointers to commits.', ['less-more-reframe']],
  // "the security of" a concrete object still matches the closed list; weight 0.
  ['You can rotate TLS certificates on a live load balancer without compromising the security of active client sessions.', ['tradeoff-free-promise']],
  ['The scheduler retries the job rather than just failing it, and it logs each attempt with the exit code.', []],
  // academic
  ['The alternating group A5 is not simply transitive on ordered pairs of elements, though it acts transitively on single points.', []],
  ['The discrepancy in radiocarbon dates is not simply measurement noise; reservoir effects in marine shells shift apparent ages by centuries.', []],
  ['The trade dispute is not simply about U.S. tariff schedules, but about how customs courts classify partially assembled goods.', []],
  // The frame matches; style-only, and the institution is then defined.
  ['Weber characterized the modern state less as a voluntary contract and more as an institution that claims a monopoly on legitimate force.', ['less-more-reframe']],
  ['The survey asked respondents to rank the options rather than merely tick the ones they had heard of.', []],
  // legal
  ['The motion is not simply about Sec. 230 immunity, but about whether the defendant affirmatively induced the contract breach.', []],
  ['The statute is not simply a codification of the common-law duty of care as understood in nineteenth-century maritime courts, but a new remedy.', []],
  ['Section 4 requires the trustee to invest prudently rather than merely holding estate cash in a non-interest account.', []],
  // The frame matches; style-only. A legal characterization the skill keeps.
  ['The court treated the notice covenant less as a condition precedent and more as an independent promise.', ['less-more-reframe']],
  // "control of" a concrete account; weight 0, the skill keeps contract clauses.
  ['Any amendment to the escrow agreement must preserve lender priority without compromising control of the pledged collateral accounts.', ['tradeoff-free-promise']],
  // "the accuracy of" a record; weight 0, the skill keeps it as literal.
  ['The agency may issue interim guidance without sacrificing the accuracy of the rulemaking record under review.', ['tradeoff-free-promise']],
  // philosophy
  ['For Aristotle, eudaimonia is not simply a pleasant mental state, nor can it be judged over the span of a single afternoon.', []],
  ["Hume's argument is not simply skeptical about induction in the abstract, rather it asks whether custom alone supplies rational warrant.", []],
  // The frame matches; style-only, a scholarly paraphrase of Rawls.
  ['Rawls frames justice as fairness less as a metaphysical doctrine and more as a political conception for a plural society.', ['less-more-reframe']],
  ['Popper attacks verificationism rather than merely refining it.', []],
  ['Kant is not simply restating Hume, though he begins from the same problem about causation.', []],
  // marketing written by people
  ['Our onboarding pairs you with a staff engineer on day one rather than just sending you a link to the wiki.', []],
  // The frame matches; style-only, and "what the team actually finished" is the concrete difference.
  ['Our weekly check-in tool is less about tracking every billable minute and more about seeing what the team actually finished.', ['less-more-reframe']],
  ['They cared less about the final score and more like true fans about whether the rookies got playing time.', []],
  ['The bakery sells day-old loaves at half price rather than simply throwing them out at closing.', []],
];

test('#520: human technical, academic, legal, philosophy and marketing prose', () => {
  const NEW = ['negative-parallelism', 'tradeoff-free-promise', 'less-more-reframe'];
  for (const [text, expected] of HUMAN_520) {
    const r = AIDetector.analyzeText(text);
    assert.deepEqual(r.issues.filter((i) => NEW.includes(i.type)).map((i) => i.type), expected, text);
    // The weight-0 flags do not move the score: the same text without the
    // matched phrase scores the same.
    for (const issue of r.issues.filter((i) => NEW.includes(i.type))) {
      const control = AIDetector.analyzeText(text.replace(issue.text, 'with care for'));
      assert.equal(r.score, control.score, `score moved: ${text}`);
    }
  }
  // The copular samples together hold no minimizer, so they cannot reach the
  // two-minimizer threshold as one document either.
  const copular = HUMAN_520.map(([t]) => t).filter((t) => /not simply/.test(t)).join(' ');
  assert.deepEqual(npHits(copular), []);
});

// #506: tradeoff-free promises.
const tfpHits = (text, options) => AIDetector.analyzeText(text, options)
  .issues.filter((i) => i.type === 'tradeoff-free-promise');

test('tradeoff-free-promise: "without sacrificing / compromising" + an abstract quality flags', () => {
  for (const [sentence, phrase] of [
    ['Our platform lets you move fast without sacrificing reliability.', 'without sacrificing reliability'],
    ['Automate your reporting without compromising accuracy.', 'without compromising accuracy'],
    ['Teams can ship faster without sacrificing quality.', 'without sacrificing quality'],
    ['It scales to millions of users without compromising security.', 'without compromising security'],
    ['Scale up without compromising on the quality of your code.', 'without compromising on the quality'],
    ['Grow your traffic without sacrificing performance as you scale.', 'without sacrificing performance'],
    ['Add new regions without sacrificing speed or control.', 'without sacrificing speed'],
    ['Admins delegate tasks without sacrificing control over production clusters.', 'without sacrificing control'],
    ['The battery pack stays cool without compromising reliability during summer heatwaves.', 'without compromising reliability'],
    ['Teams ship faster without compromising security through automated policy checks.', 'without compromising security'],
  ]) {
    assert.deepEqual(tfpHits(sentence + NP_TAIL).map((i) => i.text), [phrase], sentence);
  }
  assert.equal(AIDetector.TYPE_LABELS['tradeoff-free-promise'], 'Tradeoff-free promise');
});

test('tradeoff-free-promise: concrete objects, "losing" and "requiring" stay clean', () => {
  for (const text of [
    'Restart the service without losing data: the queue is persisted to disk first.',
    'The migration runs without requiring downtime because it copies rows in batches.',
    'The parties may share the report without compromising the confidentiality obligations in section 4.',
    // A listed quality noun that modifies a concrete head is a concrete object.
    'You can move out early without compromising the security deposit on the apartment.',
    'Resize the window without sacrificing control panel space on smaller screens.',
    // Unlisted qualities stay judgment calls.
    'The ledger adds transparency without compromising privacy for account holders.',
  ]) {
    assert.deepEqual(tfpHits(text + NP_TAIL).map((i) => i.text), [], text);
  }
});

test('tradeoff-free-promise: a hard-wrapped concrete head stays clean (#520)', () => {
  for (const eol of ['\n', '\r\n', '\r']) {
    for (const text of [
      `You can move out early without compromising the security${eol}deposit on the apartment, given thirty days notice.`,
      `Technicians can swap the backup battery without compromising the control${eol}panel wiring inside the main cabinet.`,
    ]) {
      assert.deepEqual(tfpHits(text).map((i) => i.text), [], JSON.stringify(text));
    }
  }
  // Must still fire: a blank line ends the phrase, and a wrapped preposition is fine.
  assert.equal(tfpHits('Ship faster without compromising security\n\nDeposits are handled by the billing team.').length, 1);
  assert.equal(tfpHits('Ship faster without compromising security\nfor every customer on the plan.').length, 1);
});

test('tradeoff-free-promise: an edit, not authorship evidence', () => {
  const text = 'Teams can ship faster without sacrificing quality, and the dashboard updates every hour for the whole group.';
  const r = AIDetector.analyzeText(text);
  assert.equal(tfpHits(text).length, 1, 'precondition: it fires');
  const control = AIDetector.analyzeText(text.replace('without sacrificing quality', 'with the same review steps'));
  assert.equal(r.score, control.score, 'the finding does not move the score');
  assert.equal(r.document_classification, control.document_classification);
  assert.deepEqual(r.highlight_sentence_for_ai, control.highlight_sentence_for_ai);
});

test('tradeoff-free-promise: a quoted promise belongs to the speaker', () => {
  const text = 'The pitch deck promised "faster releases without sacrificing quality" on every slide we saw.';
  assert.deepEqual(tfpHits(text), []);
  assert.equal(tfpHits(text.replace(/"/g, '')).length, 1, 'precondition: unquoted promise fires');
});

// #542: trailing significance participle.
const tspHits = (text, options) => AIDetector.analyzeText(text, options)
  .issues.filter((i) => i.type === 'trailing-significance-participle');

test('trailing-significance-participle: a participle tail glossing a fact flags', () => {
  for (const [sentence, phrase] of [
    ['The city opened a second rail line in 2019, highlighting its commitment to sustainable growth.', ', highlighting its commitment'],
    ['The team rewrote the scheduler in Rust, underscoring the importance of reliability in modern infrastructure.', ', underscoring the importance'],
    ['The firm moved its headquarters to Austin, reflecting the growing influence of the region\'s tech sector.', ', reflecting the growing influence'],
    ['Medieval poets mention ornaments often, providing evidence of the social significance of adornment.', ', providing evidence of the social significance'],
    // The word swap Tier 1A suggests ("showcasing" -> "showing") keeps the shape.
    ['The festival drew 40,000 visitors, showing the region\'s enduring cultural appeal.', ', showing the region\'s enduring cultural appeal'],
    ['The festival drew 40,000 visitors, showcasing the region\'s enduring cultural appeal.', ', showcasing the region\'s enduring cultural appeal'],
  ]) {
    assert.deepEqual(tspHits(sentence + NP_TAIL).map((i) => i.text), [phrase], sentence);
  }
  assert.equal(AIDetector.TYPE_LABELS['trailing-significance-participle'], 'Trailing significance participle');
});

test('trailing-significance-participle: concrete consequences, literal actions and narrative stay clean', () => {
  for (const text of [
    'The patch fixes the race, ensuring that two workers never claim the same job.',
    'She left the room without a word, closing the door quietly behind her.',
    'The script reads the log file, highlighting lines that contain the word error.',
    'The parser walks the syntax tree, emitting one token for every node it visits.',
    // Literal readings of a listed participle next to a listed noun.
    'He left the club in May, reflecting on his role as captain for six seasons.',
    'He retired in 1990, showing no interest in the role of coach after that.',
    'The demo ran long, demonstrating how the role editor assigns permissions.',
    // The listed noun modifies a concrete head: a named method, an identifier, a field.
    'The chart compares both estimators, showing the importance sampling result alongside the baseline.',
    'The export lists every user, showing the role identifier next to each account name.',
    'The migration keeps old rows, showing the legacy field in a separate column for auditors.',
    // No comma: a headline or a reduced relative clause, not a tacked-on tail.
    'A new study highlighting the importance of sleep was published on Tuesday morning.',
    // Clause punctuation between the participle and the noun ends the search.
    'Sales rose four percent, showing growth. The influence of the board is limited by statute.',
  ]) {
    assert.deepEqual(tspHits(text + NP_TAIL).map((i) => i.text), [], text);
  }
});

test('trailing-significance-participle: one line break counts as a space, a blank line does not', () => {
  // A paragraph hard-wrapped right after the comma still matches.
  assert.equal(tspHits('The city opened a second rail line in 2019,\nhighlighting its commitment to sustainable growth.' + NP_TAIL).length, 1);
  assert.equal(tspHits('The city opened a second rail line in 2019,\r\nhighlighting its commitment to sustainable growth.' + NP_TAIL).length, 1);
  assert.equal(tspHits('The city opened a second rail line in 2019, highlighting\nits commitment to sustainable growth.' + NP_TAIL).length, 1);
  assert.equal(tspHits('The city opened a second rail line in 2019, highlighting\n\nits commitment to sustainable growth.' + NP_TAIL).length, 0);
  // A hard wrap inside the multiword participle "providing evidence of" also matches; a blank line does not.
  assert.equal(tspHits('Medieval poets mention ornaments often, providing\nevidence of the social significance of adornment.' + NP_TAIL).length, 1);
  assert.equal(tspHits('Medieval poets mention ornaments often, providing\r\nevidence of the social significance of adornment.' + NP_TAIL).length, 1);
  assert.equal(tspHits('Medieval poets mention ornaments often, providing evidence\nof the social significance of adornment.' + NP_TAIL).length, 1);
  assert.equal(tspHits('Medieval poets mention ornaments often, providing evidence\r\nof the social significance of adornment.' + NP_TAIL).length, 1);
  assert.equal(tspHits('Medieval poets mention ornaments often, providing\n\nevidence of the social significance of adornment.' + NP_TAIL).length, 0);
  assert.equal(tspHits('Medieval poets mention ornaments often, providing evidence\n\nof the social significance of adornment.' + NP_TAIL).length, 0);
});

test('trailing-significance-participle: an edit, not authorship evidence', () => {
  const text = 'The city opened a second rail line in 2019, highlighting its commitment to sustainable growth, and ridership doubled by 2022.';
  const r = AIDetector.analyzeText(text);
  assert.equal(tspHits(text).length, 1, 'precondition: it fires');
  const control = AIDetector.analyzeText(text.replace(', highlighting its commitment to sustainable growth', ''));
  assert.equal(r.score, control.score, 'the finding does not move the score');
  assert.equal(r.document_classification, control.document_classification);
});

// #507: "less like X, more like Y" reframes.
const lmrHits = (text, options) => AIDetector.analyzeText(text, options)
  .issues.filter((i) => i.type === 'less-more-reframe');

test('less-more-reframe: the joined frame flags', () => {
  for (const [sentence, frame] of [
    ['Onboarding now feels less like a checklist and more like a guided tour.', 'less like a checklist and more like'],
    ['The release is less about features and more about trust.', 'less about features and more about'],
    ['The new dashboard feels less like a report and more like a conversation.', 'less like a report and more like'],
    ['Think of it less as a tool and more as a teammate.', 'less as a tool and more as'],
    ['The launch was less about the price, but more about the timing.', 'less about the price, but more about'],
  ]) {
    assert.deepEqual(lmrHits(sentence + NP_TAIL).map((i) => i.text), [frame], sentence);
  }
  assert.equal(AIDetector.TYPE_LABELS['less-more-reframe'], '"Less like X, more like Y" reframe');
});

test('less-more-reframe: an incomplete frame and quoted speech stay clean', () => {
  for (const text of [
    'This skill makes your writing sound less like AI.',
    '"It felt less like a meeting and more like an ambush," she said.',
    'The new build uses less memory and more threads than the old one.',
    // Mismatched prepositions are not the frame (#520).
    'They cared less about the final score and more like true fans about whether the rookies got playing time.',
    'It reads less like a manual and more as a set of notes for the next shift.',
    // X longer than 40 characters is outside the frame by design.
    'We should talk less about the small rise in clinic visits reported last spring and more about road deaths.',
    // Clause punctuation inside X breaks the frame.
    'It felt less like a plan. More like a guess, honestly, from the start.',
  ]) {
    assert.deepEqual(lmrHits(text + NP_TAIL).map((i) => i.text), [], text);
  }
});

test('less-more-reframe: style guidance with no authorship weight (#520)', () => {
  const text = 'Onboarding now feels less like a checklist and more like a guided tour for every new hire on the team.';
  const r = AIDetector.analyzeText(text);
  assert.equal(lmrHits(text).length, 1, 'precondition: it fires');
  const control = AIDetector.analyzeText(text.replace('less like a checklist and more like', 'shaped like'));
  assert.equal(r.score, control.score, 'the finding does not move the score');
  assert.equal(r.document_classification, control.document_classification);
  assert.deepEqual(r.highlight_sentence_for_ai, control.highlight_sentence_for_ai);
});

test('less-more-reframe: a real comparison with its concrete difference is disclosed residue (#507)', () => {
  // The skill keeps this by judgment; the detector accepts the false positive.
  const text = 'After the reorg, the job became less like teaching and more like crowd control: forty students, one room, no aide.';
  assert.deepEqual(lmrHits(text).map((i) => i.text), ['less like teaching and more like']);
});

test('#505-#507: the new frames stay linear on adversarial input', () => {
  const ordinary = 'one two three four five six seven eight nine ten';
  const attacks = [
    ['repeated "less like" prefix', (n) => `${ordinary} ${'less like '.repeat(n)}`, 1000],
    ['"less like" before a space run', (n) => `${ordinary} less like a${' '.repeat(n)}and more like x`, 20000],
    ['repeated "rather than"', (n) => `${ordinary} ${'rather than '.repeat(n)}`, 1000],
    ['repeated "is not simply"', (n) => `${ordinary} ${'it is not simply '.repeat(n)}`, 500],
    ['"is not simply" before abbreviations and wraps', (n) => `${ordinary} ${'it is not simply U.S. Sec.\nx '.repeat(n)}`, 400],
    ['"rather than" before a space run', (n) => `${ordinary} rather than${' '.repeat(n)}just x`, 20000],
    ['repeated "less as X but"', (n) => `${ordinary} ${'less as a tool but '.repeat(n)}`, 400],
    ['repeated "without sacrificing"', (n) => `${ordinary} ${'without sacrificing '.repeat(n)}`, 1000],
    ['"without compromising" before a space run', (n) => `${ordinary} without compromising quality${' '.repeat(n)}panel`, 20000],
    ['"is not" before a space run', (n) => `${ordinary} it is not${' '.repeat(n)}x`, 1000],
    ['"is not just" before a space run', (n) => `${ordinary} it is not just${' '.repeat(n)}x`, 1000],
  ];
  for (const [name, build, base] of attacks) {
    const { small, large } = timeScaling(build, base);
    assert.ok(large < small * 8, `${name}: 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

test('a run of abbreviation dots after "not simply" scans in bounded time', () => {
  // Two branches of NP_CLAUSE_CHAR once matched the same dot, so each extra
  // "v." doubled the scan. 24 of them took over 3 s; now it is milliseconds.
  const lead = 'The team met on Monday to review the plan. It is not simply ';
  for (const token of ['v.', 'p.', 'u.s.']) {
    const started = performance.now();
    AIDetector.analyzeText(lead + token.repeat(24));
    const elapsed = performance.now() - started;
    assert.ok(elapsed < 1000, `24 x "${token}" took ${elapsed.toFixed(0)}ms`);
  }
});

test('#521: a long masked comment before X keeps the frame', () => {
  const comment = `<!-- ${'editor note '.repeat(10)}-->`;
  const text = `It isn't just ${comment} a tool, it's a platform. The team shipped it on Tuesday after a long review.`;
  const hits = npHits(text, { sourceMode: 'rendered-markdown' });
  assert.deepEqual(hits.map((i) => i.text.replace(/\s+/g, ' ')), ["isn't just a tool, it's"]);
});

const SPECIMEN = "In today's ever-evolving landscape, we delve into the intricate tapestry of innovation. It's not just a tool, it's a paradigm.";
const IGNORE_START = '<!-- avoid-ai-writing:ignore-start -->';
const IGNORE_END = '<!-- avoid-ai-writing:ignore-end -->';
const stripIgnoreMarkers = (source) => source.split(IGNORE_START).join('').split(IGNORE_END).join('');

test('ignore markers: the unmarked control removes only directive markers', () => {
  const otherComment = '<!-- ordinary note -->';
  const multilineComment = '<!-- ordinary\nnote -->';
  const source = [IGNORE_START, otherComment, multilineComment, SPECIMEN, IGNORE_END].join('\n');
  assert.equal(stripIgnoreMarkers(source), ['', otherComment, multilineComment, SPECIMEN, ''].join('\n'));
});

test('ignore markers: a marked specimen is excluded and the rest is still scored', () => {
  const source = [
    'Here is the kind of paragraph we warn readers about on this robust page.',
    '',
    '<!-- avoid-ai-writing:ignore-start -->',
    SPECIMEN,
    '<!-- avoid-ai-writing:ignore-end -->',
    '',
    'The rest of the page explains what each of those phrases hides from a reader.',
  ].join('\n');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(source, { sourceMode });
    assert.equal(r.stats.ignoredRegions, 1, sourceMode);
    assert.deepEqual(r.issues.map((i) => i.text), ['robust'], `${sourceMode}: ${JSON.stringify(r.issues.map((i) => i.text))}`);
    assertIndexedIssuesSliceExactly(source, r.issues, `ignore ${sourceMode}`);
    for (const region of r.highlight_sentence_for_ai) {
      assert.ok(!source.slice(region.start, region.end).includes('tapestry'), `${sourceMode}: highlight reached the ignored region`);
    }
  }
  const unmarked = AIDetector.analyzeText(stripIgnoreMarkers(source));
  assert.ok(unmarked.issues.some((i) => i.text === 'delve'), 'precondition: the specimen scores without markers');
});

test('ignore markers: CRLF source masks the same region', () => {
  const source = ['Intro line with a robust claim in it for the page.', IGNORE_START, SPECIMEN, IGNORE_END, 'The closing line explains the specimen to readers.'].join('\r\n');
  const r = AIDetector.analyzeText(source);
  assert.equal(r.stats.ignoredRegions, 1);
  assert.deepEqual(r.issues.map((i) => i.text), ['robust']);
});

test('ignore markers: nested starts need their own ends', () => {
  const source = [
    'The team met on Tuesday and agreed the next steps for the release.',
    IGNORE_START,
    'We must delve into the first specimen here.',
    IGNORE_START,
    'The second specimen is a vibrant tapestry.',
    IGNORE_END,
    'This line is still inside the outer region, a robust claim.',
    IGNORE_END,
    'The release went out on Friday without trouble or delay.',
  ].join('\n');
  const r = AIDetector.analyzeText(source);
  assert.equal(r.stats.ignoredRegions, 1);
  assert.deepEqual(r.issues.map((i) => i.text), []);
});

test('ignore markers: an unmatched inner start keeps the outer region open', () => {
  const source = [
    'The team met on Tuesday and agreed the next steps for the release.',
    IGNORE_START,
    'We must delve into the first specimen here.',
    IGNORE_START,
    'The second specimen is a vibrant tapestry.',
    IGNORE_END,
    'This robust line remains inside the unclosed outer region.',
  ].join('\n');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const result = AIDetector.analyzeText(source, { sourceMode });
    assert.equal(result.stats.ignoredRegions, 1, sourceMode);
    assert.deepEqual(result.issues, [], sourceMode);
  }
});

test('ignore markers: code, inline mentions, quotations, and stray ends do not act', () => {
  const after = `\n\n${SPECIMEN}`;
  const cases = {
    fenced: ['```html', IGNORE_START, '```'].join('\n') + after,
    indented: ['Example:', '', `    ${IGNORE_START}`, ''].join('\n') + after,
    inlineCode: `Use \`${IGNORE_START}\` to start a region.` + after,
    quoted: `The docs say to write "${IGNORE_START}" before the specimen.` + after,
    prose: `Write ${IGNORE_START} on its own line.` + after,
    strayEnd: IGNORE_END + after,
  };
  for (const [name, source] of Object.entries(cases)) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(source, { sourceMode });
      assert.equal(r.stats.ignoredRegions, 0, `${name} ${sourceMode}`);
      assert.ok(r.issues.some((i) => i.text === 'delve'), `${name} ${sourceMode}: prose after the marker must still score`);
    }
  }
});

// #619: a code span may wrap onto the next line of its paragraph, so a "<!--"
// or "<pre>" inside one is code and must not hide a real marker further down.
test('ignore markers: a wrapped code span holding <!-- or <pre> does not hide a later marker', () => {
  const region = [IGNORE_START, SPECIMEN, IGNORE_END].join('\n');
  const spans = ['Use `a\nb <!-- c` here.', 'Use `a\nb <pre> c` here.', 'Use ``a\nb ` <!-- c\nd`` here.', '- Use `a\n  b <!-- c` here.',
    '<!-- note -->\nUse `a\nb <!-- c` here.', '<!-- a\nnote -->\nUse `a\nb <!-- c` here.', '<pre>x</pre>\nUse `a\nb <!-- c` here.',
    '> Use `a\n> b <!-- c` here.', '> > Use `a\n> > b <pre> c` here.'];
  for (const span of spans) {
    for (const eol of ['\n', '\r\n', '\r']) {
      const source = `${span}\n\n${region}`.replace(/\n/g, eol);
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const r = AIDetector.analyzeText(source, { sourceMode });
        assert.equal(r.stats.ignoredRegions, 1, `${JSON.stringify(source.slice(0, 40))} ${sourceMode}`);
      }
    }
  }
});

// #619: CommonMark lets an HTML comment line interrupt a paragraph, so a marker
// on its own line is a real one even between two backticks. The same holds
// across any other block boundary.
test('ignore markers: a marker line between two backticks still acts', () => {
  const between = ['', '# Heading\n', '```\ncode\n```\n', '- item\n', '> quote\n', '***\n', '\n'];
  for (const block of between) {
    for (const eol of ['\n', '\r\n', '\r']) {
      const source = `Press the \` key.\n${block}${IGNORE_START}\n${SPECIMEN}\n${IGNORE_END}\nThen the \` key again.`.replace(/\n/g, eol);
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const r = AIDetector.analyzeText(source, { sourceMode });
        assert.equal(r.stats.ignoredRegions, 1, `${JSON.stringify(block)} ${JSON.stringify(eol)} ${sourceMode}`);
      }
    }
  }
});

// #619: a backtick in a heading or before a list fence must not pair with one
// inside the next block.
test('ignore markers: a backtick does not pair across a block boundary', () => {
  const dashes = 'We moved \u2014 slowly \u2014 to the new host. Then the disks failed \u2014 twice \u2014 in one week.';
  const fenced = `Use \`x\n- ~~~\n  y\`z\n  ${IGNORE_START}\n  ~~~\n\n${dashes}`;
  assert.equal(AIDetector.analyzeText(fenced).stats.ignoredRegions, 0, 'a marker inside a list fence is code');
  const heading = `# Use \`x\ny <!-- z\` w -->\n\n${IGNORE_START}\n${SPECIMEN}\n${IGNORE_END}`;
  assert.equal(AIDetector.analyzeText(heading).stats.ignoredRegions, 1, 'a heading ends on its own line');
  const quoted = `> Use \`x\ny <!-- z\` w -->\n\n${IGNORE_START}\n${SPECIMEN}\n${IGNORE_END}`;
  assert.equal(AIDetector.analyzeText(quoted).stats.ignoredRegions, 1, 'a change of quote depth ends the text');
});

test('ignore markers: HTML code containers and frontmatter hold no directives', () => {
  const after = `\n\n${SPECIMEN}`;
  const cases = {
    preCode: ['<pre><code>', IGNORE_START, '</code></pre>'].join('\n') + after,
    code: ['<code>', IGNORE_START, '</code>'].join('\n') + after,
    preUpper: ['<PRE class="html">', IGNORE_START, '</PRE>'].join('\n') + after,
    script: ['<script type="text/plain">', IGNORE_START, '</script>'].join('\n') + after,
    style: ['<style>', IGNORE_START, '</style>'].join('\n') + after,
    unclosedPre: ['<pre>', IGNORE_START].join('\n') + after,
    frontmatter: ['---', 'title: Tells', 'example: |', `  ${IGNORE_START}`, '---'].join('\n') + after,
    frontmatterLeftAligned: ['---', 'title: Tells', 'example: |', IGNORE_START, '---'].join('\n') + after,
  };
  for (const [name, source] of Object.entries(cases)) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(source, { sourceMode });
      assert.equal(r.stats.ignoredRegions, 0, `${name} ${sourceMode}`);
      assert.ok(r.issues.some((i) => i.text === 'delve'), `${name} ${sourceMode}: prose after the container must still score`);
    }
  }
  // A tag or marker inside an ordinary HTML comment opens nothing, so a
  // later valid region still applies.
  for (const note of ['<!-- remember to wrap samples in <pre> -->', `<!--\n<code>\n${IGNORE_START}\n-->`]) {
    const commented = [note, '', 'The team met on Tuesday to agree next steps.', IGNORE_START, SPECIMEN, IGNORE_END].join('\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const c = AIDetector.analyzeText(commented, { sourceMode });
      assert.equal(c.stats.ignoredRegions, 1, `${note} ${sourceMode}`);
      assert.ok(!c.issues.some((i) => i.text === 'delve'), `${note} ${sourceMode}: specimen must stay ignored`);
    }
  }
  // Round 4: one left-to-right scan decides ownership. Whichever construct
  // opens first owns the text until its own close.
  const tail = ['', 'The team met on Tuesday to agree next steps.', IGNORE_START, SPECIMEN, IGNORE_END].join('\n');
  const owned = {
    fenceInsideComment: ['<!--', '```', 'not a fence here', '-->'].join('\n') + '\n' + tail,
    tildeFenceInsideComment: ['<!-- ~~~ -->'].join('\n') + '\n' + tail,
    commentInsideFence: ['```html', '<!-- an unclosed comment inside a fence', '```'].join('\n') + '\n' + tail,
    preInsideFence: ['```', '<pre>', '```'].join('\n') + '\n' + tail,
    fenceInsidePre: ['<pre>', '```', '</pre>'].join('\n') + '\n' + tail,
    commentInsideInlineCode: 'Write `<!--` to open a comment.\n' + tail,
    preInsideInlineCode: 'Wrap samples in `<pre>` tags.\n' + tail,
    commentInsideIndentedCode: ['Example:', '', '    <!-- unclosed', ''].join('\n') + '\n' + tail,
  };
  for (const [name, source] of Object.entries(owned)) {
    for (const eol of ['\n', '\r\n']) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const input = source.replace(/\n/g, eol);
        const o = AIDetector.analyzeText(input, { sourceMode });
        assert.equal(o.stats.ignoredRegions, 1, `${name} ${JSON.stringify(eol)} ${sourceMode}`);
        assert.ok(!o.issues.some((i) => i.text === 'delve'), `${name} ${JSON.stringify(eol)} ${sourceMode}: specimen must stay ignored`);
      }
    }
  }
  // And the reverse: a marker inside a fence that sits inside a comment, or a
  // comment that sits inside a fence, still does nothing.
  const inert = {
    markerInFenceInComment: ['<!--', '```', IGNORE_START, '```', '-->'].join('\n') + `\n\n${SPECIMEN}`,
    markerInFenceAfterComment: ['```', '<!-- note -->', IGNORE_START, '```'].join('\n') + `\n\n${SPECIMEN}`,
    markerInPreInComment: ['<!-- <pre> -->', '<pre>', IGNORE_START, '</pre>'].join('\n') + `\n\n${SPECIMEN}`,
  };
  for (const [name, source] of Object.entries(inert)) {
    const i = AIDetector.analyzeText(source);
    assert.equal(i.stats.ignoredRegions, 0, name);
    assert.ok(i.issues.some((x) => x.text === 'delve'), `${name}: prose must still score`);
  }
  // A real marker after a closed container still works.
  const later = ['<pre>', IGNORE_START, '</pre>', '', 'The team met on Tuesday to agree next steps.', IGNORE_START, SPECIMEN, IGNORE_END].join('\n');
  const r = AIDetector.analyzeText(later);
  assert.equal(r.stats.ignoredRegions, 1);
  assert.ok(!r.issues.some((i) => i.text === 'delve'));
});

test('ignore markers: the marker scan stays linear on adversarial input', () => {
  const ordinary = 'one two three four five six seven eight nine ten';
  const shapes = {
    backticks: (k) => `${'` `` '.repeat(k)}\n${IGNORE_START}\n${ordinary}`,
    comments: (k) => `${'<!-- x --> '.repeat(k)}\n${IGNORE_START}\n${ordinary}`,
    unclosedTags: (k) => `${IGNORE_START}\n${ordinary}\n${IGNORE_END}\n${'<pr <cod '.repeat(k)}`,
    fences: (k) => `${IGNORE_START}\n${'```\nx\n```\n'.repeat(k)}${IGNORE_END}\n${ordinary}`,
  };
  for (const [name, build] of Object.entries(shapes)) {
    const { small, large } = timeScaling(build, 1500);
    assert.ok(large < small * 8, `${name}: 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

test('ignore markers: a long line mixing code spans and <code> stays linear', () => {
  // Round-5 review: rebuilding the backtick table after each <code> element
  // made this shape quadratic (116 KB took about 2 s).
  const build = (k) => `${IGNORE_START}\nThe team met on Tuesday.\n${IGNORE_END}\n${'`x` <code>y</code> '.repeat(k)}`;
  const { small, large } = timeScaling(build, 1500, undefined, 6);
  assert.ok(large < small * 6, `4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  const big = build(Math.ceil(116000 / '`x` <code>y</code> '.length));
  assert.ok(big.length >= 116000);
  const started = performance.now();
  const r = AIDetector.analyzeText(big);
  const elapsed = performance.now() - started;
  assert.equal(r.stats.ignoredRegions, 1);
  assert.ok(elapsed < 500, `116 KB mixed line took ${elapsed.toFixed(0)}ms`);
});

test('ignore markers: an unclosed start runs to the end of the text', () => {
  const source = `The team met on Tuesday and agreed the next steps for the release.\n\n   <!-- AVOID-AI-WRITING:IGNORE-START -->  \n${SPECIMEN}`;
  const r = AIDetector.analyzeText(source);
  assert.equal(r.stats.ignoredRegions, 1);
  assert.deepEqual(r.issues, []);
});

test('word joiners: U+2060 around URLs is stripped without a bypass flag', () => {
  const wj = '\u2060';
  const text = `Listen at ${wj}https://example.com/ep75${wj} or on ${wj}https://podcasts.example.com/show${wj} and share it with a friend who likes long interviews.`;
  const r = AIDetector.analyzeText(text);
  assert.equal(r.stats.normalization.zeroWidth, 0);
  assert.ok(!r.issues.some((i) => i.type === 'normalization-flag'), JSON.stringify(r.issues));
  assert.notEqual(r.document_classification, 'AI_ONLY');
  assert.ok(!AIDetector.normalizeText(text).text.includes(wj), 'word joiners are still stripped');
});

test('word joiners: U+2060 inside a word still counts as a bypass character', () => {
  const wj = '\u2060';
  for (const [word, count] of [[`del${wj}ve`, 1], [`del${wj}${wj}ve`, 2], [`del${wj}\u200Bve`, 2]]) {
    const r = AIDetector.analyzeText(`We must ${word} into this now and then talk it over with the rest of the team next week.`);
    assert.equal(r.stats.normalization.zeroWidth, count, word);
    assert.ok(r.issues.some((i) => i.type === 'normalization-flag'), word);
    assert.ok(r.issues.some((i) => i.type === 'tier1' && i.text === 'delve'), word);
  }
});

test('word joiners: astral letters on both sides count as a bypass character', () => {
  const word = '\u{10400}\u2060\u{10428}';
  assert.equal(AIDetector.normalizeText(word).flags.zeroWidth, 1);
  const result = AIDetector.analyzeText(`We read ${word} and then met the team to discuss the plan at length.`);
  assert.equal(result.stats.normalization.zeroWidth, 1);
  assert.ok(result.issues.some((issue) => issue.type === 'normalization-flag'));
});

test('dev-blog-boilerplate: simplicity slogans fire', () => {
  const r = AIDetector.analyzeText(
    "The framework ships with sane defaults, and honestly it just works out of the box from the first install. The whole API is small enough to fit in your head after one afternoon of reading."
  );
  const hits = r.issues.filter((i) => i.type === 'dev-blog-boilerplate').map((i) => i.text);
  assert.ok(hits.length >= 3, `expected >=3 dev-blog-boilerplate hits, got ${JSON.stringify(hits)}`);
  assert.ok(hits.includes('it just works'), `out-of-the-box slogan must fire: ${JSON.stringify(hits)}`);
});

test('dev-blog-boilerplate: spaced and hyphenated out-of-the-box slogans fire', () => {
  for (const phrase of ['it just works out of the box', 'it just works out-of-the-box']) {
    const r = AIDetector.analyzeText(
      `The framework claims ${phrase} for every developer who follows the documented installation steps today.`
    );
    const hits = r.issues.filter((i) => i.type === 'dev-blog-boilerplate').map((i) => i.text);
    assert.deepEqual(hits, ['it just works'], `${phrase} must fire with an exact issue span`);
  }
});

test('#140: out-of-the-box slogan fires with Unicode hyphens and the en dash', () => {
  const separators = { 'U+2010': '\u2010', 'U+2011': '\u2011', 'U+2013': '\u2013' };
  for (const [name, sep] of Object.entries(separators)) {
    const text = `The framework claims it just works out${sep}of${sep}the${sep}box for every developer who follows the documented installation steps today.`;
    const r = AIDetector.analyzeText(text);
    const hits = r.issues.filter((i) => i.type === 'dev-blog-boilerplate');
    assert.deepEqual(hits.map((i) => [i.text, i.index]), [['it just works', 21]], `${name} must fire with an exact issue span`);
    const hyphen = r.issues.filter((i) => i.type === 'unnecessary-hyphenation');
    assert.deepEqual(hyphen.map((i) => [i.text, i.suggestion]), [[`works out${sep}of${sep}the${sep}box`, 'works out of the box']], `${name} hyphenation suggestion`);
  }
});

test('#140: em dash, figure dash, the works-out idiom, and quoted mentions stay clean', () => {
  const clean = [
    // Em dash and U+2015 mark a break after the idiom, not a compound.
    'The budget looked tight, but it just works out\u2014of the box office take, half goes to the crew this year.',
    'The budget looked tight, but it just works out\u2015of the box office take, half goes to the crew this year.',
    // U+2012 is a figure dash for digit groups, not a word hyphen.
    'The budget looked tight, but it just works out\u2012of\u2012the\u2012box according to the spreadsheet this year.',
    // The idiom itself, with no out-of-the-box after it. A guard that was
    // already clean on the base pattern; the three dash cases above are the
    // ones that fail if the separator class is widened to admit them.
    'The numbers looked tight, but it just works out to two queries after the optimizer merges identical branches.',
    // A quoted mention of the slogan is a citation, not the tic.
    'The style guide bans the phrase "it just works out\u2011of\u2011the\u2011box" from every release note we publish.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    const hits = r.issues.filter((i) => i.type === 'dev-blog-boilerplate' || i.type === 'unnecessary-hyphenation');
    assert.deepEqual(hits.map((i) => [i.type, i.text]), [], `must stay clean: ${text}`);
  }
});

test('#140: Unicode hyphens give the same result as the ASCII hyphen in every out-of-the-box shape', () => {
  // Shapes where the hyphen joins "works" and "out" are not part of the
  // idiom exclusion for any separator; this pins that the Unicode forms
  // behave exactly as the ASCII form does, whatever that is.
  const shapes = [
    (s) => `The framework claims it just works${s}out${s}of${s}the${s}box for every developer who follows the documented steps.`,
    (s) => `The numbers looked tight, but it just works${s}out to two queries after the optimizer merges identical branches.`,
    (s) => `The framework claims it just works out${s}of${s}the${s}box for every developer who follows the documented steps.`,
  ];
  const hits = (text) => AIDetector.analyzeText(text).issues
    .filter((i) => i.type === 'dev-blog-boilerplate' || i.type === 'unnecessary-hyphenation')
    .map((i) => [i.type, i.text, i.suggestion]);
  for (const shape of shapes) {
    const ascii = hits(shape('-')).map(([type, text, suggestion]) => [type, text.replace(/-/g, '#'), suggestion]);
    for (const sep of ['‐', '‑', '–']) {
      const uni = hits(shape(sep)).map(([type, text, suggestion]) => [type, text.split(sep).join('#'), suggestion]);
      assert.deepEqual(uni, ascii, `${shape(sep)}`);
    }
  }
  // Mixed separators in one compound still normalize fully.
  const mixed = hits(`The current release works out${'‐'}of${'–'}the${'‑'}box on every operating system we support.`);
  assert.deepEqual(mixed, [['unnecessary-hyphenation', 'works out‐of–the‑box', 'works out of the box']]);
});

test('dev-blog-boilerplate: ordinary prose stays clean', () => {
  const r = AIDetector.analyzeText(
    "The configuration file documents every default value we chose and why we chose it. The batteries included with the flashlight were already dead when we opened the sealed package at camp. It just works out to two queries after the optimizer merges identical branches."
  );
  const hits = r.issues.filter((i) => i.type === 'dev-blog-boilerplate');
  assert.equal(hits.length, 0, `false positives: ${JSON.stringify(hits.map((i) => i.text))}`);
});

// ── Issue #189 — preserve source offsets through preprocessing ─────────
// Preprocessing that changes string length (plain-mode blockquote stripping,
// zero-width-character and *roleplay-action* removal) must not shift the
// issue.index and highlight-range coordinates reported against the caller's
// original source. For every index-carrying issue, the source slice at its
// coordinates must reproduce its text exactly; highlight regions must land on
// real source chars. Masking stages are already covered by #123 — these tests
// pin the length-changing stages.
function assertIndexedIssuesSliceExactly(source, issues, label) {
  for (const issue of issues) {
    if (!Number.isInteger(issue.index)) continue;
    assert.equal(
      source.slice(issue.index, issue.index + issue.text.length),
      issue.text,
      `${label}: source.slice(index, index+len) must reproduce the reported ${issue.type} text`,
    );
  }
}

test('#189: plain-mode multiline blockquote (LF) keeps issue and highlight offsets on source', () => {
  const source = '> quoted line one\n> quoted line two\n\nIt is important to note that the system works well and the team shipped it.';
  const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });
  const filler = result.issues.find((issue) => issue.type === 'filler');

  assert.equal(result.stats.quotedLines, 2);
  assert.ok(filler, 'prose after the stripped quote must still be analyzed');
  assert.equal(filler.index, source.indexOf('It is important'), 'filler index must address the source');
  assert.equal(source.slice(filler.index, filler.index + filler.text.length), filler.text);
  assertIndexedIssuesSliceExactly(source, result.issues, 'plain LF blockquote');

  const [region] = result.highlight_sentence_for_ai;
  assert.deepEqual([region.start, region.end], [37, 112], 'highlight must span exactly the sentence');
  assert.equal(
    source.slice(region.start, region.end),
    'It is important to note that the system works well and the team shipped it.',
  );
});

test('#189: plain-mode multiline blockquote (CRLF) keeps issue and highlight offsets on source', () => {
  const source = '> quoted line one\r\n> quoted line two\r\n\r\nIt is important to note that the system works well and the team shipped it.';
  const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });
  const filler = result.issues.find((issue) => issue.type === 'filler');

  assert.equal(result.stats.quotedLines, 2);
  assert.ok(filler, 'prose after the stripped quote must still be analyzed');
  assert.equal(filler.index, source.indexOf('It is important'), 'filler index must address the source');
  assert.equal(source.slice(filler.index, filler.index + filler.text.length), filler.text);
  assertIndexedIssuesSliceExactly(source, result.issues, 'plain CRLF blockquote');

  const [region] = result.highlight_sentence_for_ai;
  assert.deepEqual([region.start, region.end], [40, 115], 'the CRLF blank line before the sentence stays out of the highlight');
  assert.equal(
    source.slice(region.start, region.end),
    'It is important to note that the system works well and the team shipped it.',
  );
});

test('#189: rendered-markdown multiline blockquotes keep offsets on source (LF and CRLF)', () => {
  const prose = 'It is important to note that the system works well and the team shipped it.';
  for (const [name, quote] of [
    ['LF', '> quoted line one\n> quoted line two\n\n'],
    ['CRLF', '> quoted line one\r\n> quoted line two\r\n\r\n'],
  ]) {
    const source = quote + prose;
    const result = AIDetector.analyzeText(source, { sourceMode: 'rendered-markdown' });
    const filler = result.issues.find((issue) => issue.type === 'filler');

    assert.equal(result.stats.quotedLines, 2, `${name}: both quote lines counted`);
    assert.ok(filler, `${name}: visible prose after the masked quote must still be analyzed`);
    assert.equal(filler.index, quote.length, `${name}: masked quote must not shift the filler`);
    assertIndexedIssuesSliceExactly(source, result.issues, `rendered ${name}`);

    const [region] = result.highlight_sentence_for_ai;
    assert.deepEqual([region.start, region.end], [quote.length, source.length], `${name}: highlight spans the visible prose`);
    assert.equal(source.slice(region.start, region.end), prose);
  }
});

test('#189: zero-width characters do not shift later offsets', () => {
  const source = 'Powerful is the new baseline​‌ and truly robust and tough.';
  const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });
  const truly = result.issues.find((issue) => issue.type === 'hollow-intensifier' && issue.text === 'truly');

  assert.equal(result.stats.normalization.zeroWidth, 2);
  assert.ok(truly, 'word after the zero-width chars must still be flagged');
  assert.equal(truly.index, source.indexOf('truly'));
  assert.equal(source.slice(truly.index, truly.index + truly.text.length), truly.text);
  assertIndexedIssuesSliceExactly(source, result.issues, 'zero-width');
});

test('#189: zero-width chars separated by content record exact source runs', () => {
  const source = 'This system works well​ across the board‌ and truly robust and tough for the final release today.';
  const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });
  const truly = result.issues.find((issue) => issue.type === 'hollow-intensifier' && issue.text === 'truly');

  assert.equal(result.stats.normalization.zeroWidth, 2);
  assert.ok(truly, 'word after both separated zero-width chars must still be flagged');
  assert.equal(truly.index, source.indexOf('truly'));
  assert.equal(source.slice(truly.index, truly.index + truly.text.length), truly.text);
  assertIndexedIssuesSliceExactly(source, result.issues, 'separated zero-width');
});

test('#189: roleplay-action markers do not shift later offsets', () => {
  const source = 'It is important to note that the system works well. *nods* This is truly robust and the team shipped it.';
  const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });
  const truly = result.issues.find((issue) => issue.type === 'hollow-intensifier' && issue.text === 'truly');

  assert.equal(result.stats.normalization.roleplay, 1);
  assert.ok(truly, 'word after the *nods* marker must still be flagged');
  assert.equal(truly.index, source.indexOf('truly'));
  assert.equal(source.slice(truly.index, truly.index + truly.text.length), truly.text);
  assertIndexedIssuesSliceExactly(source, result.issues, 'roleplay marker');
});

test('#189: interleaved preprocessing stages compose source offsets', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  for (const [name, prefix] of [
    ['zero-width before quote', '\u200b\n> x\n> y\n'],
    ['roleplay before quote', '*nods*\n> x\n> y\n'],
    ['roleplay before zero-width', '*nods* later\u200b '],
  ]) {
    const source = prefix + prose;
    const result = AIDetector.analyzeText(source);
    const transition = result.issues.find((issue) => issue.type === 'transition');

    assert.ok(transition, `${name}: visible prose must still be analyzed`);
    assert.equal(transition.index, source.indexOf('Moreover'), `${name}: issue index must address source`);
    const [region] = result.highlight_sentence_for_ai;
    assert.ok(region.start <= transition.index && transition.index < region.end, `${name}: issue must sit inside highlight`);
    assert.ok(region.end <= source.length, `${name}: highlight must stay within source`);
  }
});

test('#189: overlapping normalization removals map once and keep staged semantics', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const source = '*nod\u200bs* *nоds* ' + prose;
  const result = AIDetector.analyzeText(source);
  const transition = result.issues.find((issue) => issue.type === 'transition');

  assert.deepEqual(result.stats.normalization, { zeroWidth: 1, homoglyph: 1, roleplay: 2 });
  assert.ok(transition, 'prose after normalized roleplay markers must still be analyzed');
  assert.equal(transition.index, source.indexOf('Moreover'));
  assert.ok(result.highlight_sentence_for_ai.every((region) => region.end <= source.length));
});

test('#189: malformed emphasis is not reclassified as roleplay', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const source = '**nods* **sighs* ' + prose;
  const result = AIDetector.analyzeText(source);
  const transition = result.issues.find((issue) => issue.type === 'transition');

  assert.equal(result.stats.normalization.roleplay, 0);
  assert.equal(transition.index, source.indexOf('Moreover'));
});

test('#189: a zero-width character inside a finding preserves its source start and region', () => {
  const obfuscated = 'only ti\u200bme will tell';
  const source = `Alpha beta gamma delta epsilon zeta eta theta iota kappa ${obfuscated} about systems.`;
  const result = AIDetector.analyzeText(source);
  const generic = result.issues.find((issue) => issue.type === 'generic-conclusion');

  assert.ok(generic, 'normalization must not hide a phrase from detection');
  assert.equal(generic.index, source.indexOf('only'));
  assert.equal(source.slice(generic.index, generic.index + obfuscated.length), obfuscated);
  const [region] = result.highlight_sentence_for_ai;
  assert.ok(source.slice(region.start, region.end).includes(obfuscated));
  assert.ok(region.end <= source.length);
});

test('#189: trailing removed markers stay outside the preceding highlight', () => {
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const source = `${prose} *nods*`;
  const result = AIDetector.analyzeText(source);
  const [region] = result.highlight_sentence_for_ai;

  assert.equal(region.end, prose.length);
  assert.equal(source.slice(region.start, region.end), prose);
});

test('#189: direct normalization handles every occurrence and mapped analysis stays linear', () => {
  const normalized = AIDetector.normalizeText('x\u200by\u200bz еx еy');
  assert.equal(normalized.text, 'xyz ex ey');
  assert.deepEqual(normalized.flags, { zeroWidth: 2, homoglyph: 2, roleplay: 0 });

  const denseCount = 75000;
  const buildDense = (n) => '\u200b'.repeat(n)
    + 'Alpha beta gamma delta epsilon zeta eta theta iota kappa only time will tell about systems.';
  const denseResult = AIDetector.analyzeText(buildDense(denseCount));
  assert.equal(denseResult.stats.normalization.zeroWidth, denseCount);

  const { small, large } = timeScaling(buildDense, denseCount);
  assert.ok(
    large < small * 8,
    `dense mapped analysis: 4x zero-width characters took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`,
  );
});

test('#189: ordinary unchanged text reports native indexes and exact slices', () => {
  const source = 'It is important to note that the system works well, and it is truly robust and tough.';
  const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });

  for (const issue of result.issues) {
    if (!Number.isInteger(issue.index)) continue;
    assert.equal(issue.index, source.indexOf(issue.text), `${issue.type}: unchanged text keeps a native index`);
  }
  assertIndexedIssuesSliceExactly(source, result.issues, 'ordinary text');
});

test('#189: highlight regions land on real source bytes and slice back to the flagged sentence', () => {
  for (const [name, lineEnd] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const source = [
      '> quoted line one',
      '> quoted line two',
      '',
      'It is important to note that the system works well and the team shipped it.',
    ].join(lineEnd);

    const result = AIDetector.analyzeText(source, { sourceMode: 'plain' });
    const filler = result.issues.find((issue) => issue.type === 'filler');
    const [region] = result.highlight_sentence_for_ai;

    assert.ok(Number.isInteger(region.start) && Number.isInteger(region.end), `${name}: region coords are integers`);
    assert.ok(region.start < region.end && region.end <= source.length, `${name}: region stays inside source bounds`);
    assert.ok(
      source.slice(region.start, region.end).includes('It is important to note'),
      `${name}: source slice at the region covers the flagged sentence`,
    );
    assert.ok(region.start <= filler.index && filler.index < region.end, `${name}: issue index sits inside the highlight`);
  }
});

test('plain-mode highlights slice to exactly the flagged sentence (avoid-ai-writing-mcp #16)', () => {
  const flagged = 'This comprehensive platform will seamlessly leverage a robust and holistic ecosystem to delve into synergy.';
  const plain = 'Plain sentence about the cache and the build that nobody needs to flag here at all today.';
  const shapes = {
    'blockquote before': `> quoted line one here\n> quoted line two here\n\n${flagged} ${plain} ${plain}`,
    'blockquote between': `${plain}\n\n> quoted one\n> quoted two\n\n${flagged} ${plain}`,
    'zero-width characters': `${plain} \u200b\u200b${flagged} ${plain}`,
    'CRLF line endings': `${plain}\r\n${flagged}\r\n${plain}\r\n`,
    'leading whitespace': `   \n\n${flagged}   ${plain} ${plain}`,
    'ignore region before': `${plain}\n<!-- avoid-ai-writing:ignore-start -->\n${flagged}\n<!-- avoid-ai-writing:ignore-end -->\n${flagged} ${plain}`,
    'roleplay marker': `${plain} *leans in* ${flagged} ${plain}`,
    'emoji': `🙂 ${plain} ${flagged} 🙂 ${plain}`,
  };
  for (const [name, text] of Object.entries(shapes)) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const regions = AIDetector.analyzeText(text, { sourceMode }).highlight_sentence_for_ai;
      assert.ok(regions.length > 0, `${name} (${sourceMode}): the flagged sentence is highlighted`);
      for (const region of regions) {
        assert.equal(text.slice(region.start, region.end), flagged, `${name} (${sourceMode})`);
      }
    }
  }
});

test('#235: sentence spans match the former regex scan on every boundary shape', () => {
  // Oracle: the regex the single-pass scanner replaced, with each span trimmed
  // of boundary whitespace as highlights are. Every flagged sentence below is
  // isolated by at least two clean sentences so region merging never joins
  // them, and each region must reproduce the oracle span exactly.
  const oracle = (text) => {
    const spans = [];
    const re = /[^.!?]+[.!?]+|\S[^.!?]*$/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const lead = m[0].length - m[0].trimStart().length;
      const tail = m[0].length - m[0].trimEnd().length;
      spans.push([m.index + lead, m.index + m[0].length - tail, m[0]]);
    }
    return spans;
  };
  const clean = 'The bus was late. We waited by the shop.';
  const shapes = [
    'We must delve into it.',
    '   We must delve into it?!',
    '\n\nWe must delve into it...',
    'We must delve into it',
    ' We must delve into it.',
    'We must delve into it.\r\n',
  ];
  for (const flagged of shapes) {
    for (const trailing of ['', ' ', '\n\n', '   \n  ']) {
      const text = `${clean} ${flagged} ${clean}${trailing}`;
      const expected = oracle(text).filter(([, , raw]) => raw.includes('delve'));
      assert.equal(expected.length, 1, `oracle isolates one flagged span in ${JSON.stringify(text)}`);
      const [[start, end]] = expected;
      const regions = AIDetector.analyzeText(text, { sourceMode: 'plain' }).highlight_sentence_for_ai;
      assert.equal(regions.length, 1, `one region for ${JSON.stringify(text)}: ${JSON.stringify(regions)}`);
      assert.equal(regions[0].start, start, `region start for ${JSON.stringify(text)}`);
      assert.equal(regions[0].end, end, `region end for ${JSON.stringify(text)}`);
    }
  }

  // Terminator-only prefixes and a document with no terminator at all. Each
  // stays above the ten-word gate so the document is scored.
  for (const text of [
    `...We must delve into it. ${clean} ${clean}`,
    `. We must delve into it. ${clean} ${clean}`,
    ...['.', '?!', '...!?'].flatMap((prefix) => [
      `${prefix}We must delve into it and then keep going for a good while longer`,
      `${prefix}\r\nWe must delve into it and then keep going for a good while longer`,
      `${prefix}We must delve into it. ${clean} ${clean}`,
    ]),
    'We must delve into it and then keep going for a good while longer without stopping',
  ]) {
    const [[start, end]] = oracle(text).filter(([, , raw]) => raw.includes('delve'));
    const regions = AIDetector.analyzeText(text, { sourceMode: 'plain' }).highlight_sentence_for_ai;
    assert.equal(regions.length, 1, `one region for ${JSON.stringify(text)}`);
    assert.deepEqual([regions[0].start, regions[0].end], [start, end], `span for ${JSON.stringify(text)}`);
  }
});

test('#260: punctuation-prefix analysis scales without rescanning each suffix', () => {
  for (const ending of ['', '.']) {
    // Cover both the trailing-fragment fallback and a later terminator. The
    // sizes keep the small run well above timer noise: at 3000 prefixes it
    // measured 6 ms on a CI runner and the ratio read 8x on a linear scan.
    const build = (n) => '.!?'.repeat(n) + ' We must delve into it and then keep going for a good while longer' + ending;
    const { small, large } = timeScaling(build, 20000, { sourceMode: 'plain' });
    assert.ok(large < small * 8,
      `punctuation prefix (${JSON.stringify(ending)}): 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

test('#235: analysis time grows linearly on whitespace-heavy input', () => {
  // Ratio, not budget: a linear scan takes about 4x longer on 4x the input;
  // the quadratic regexes this replaces took about 16x.
  const cases = [
    ['trailing whitespace, no terminator', (n) => `${' '.repeat(n)}one two three four five six seven eight nine ten`],
    ['blank-line run before prose', (n) => `${'\n'.repeat(n)}Interesting part: it still works. Another sentence follows here.`],
    ['masked HTML comments', (n) => `${'<!-- ` -->\n'.repeat(n / 10)}one two three four five six seven eight nine ten`],
    ['masked HTML comments before a terminated sentence', (n) => `${'<!-- x -->\n'.repeat(n / 10)}one two three four five six seven eight nine ten. Then more.`],
  ];
  for (const [name, build] of cases) {
    const sourceMode = build(10).startsWith('<!--') ? 'rendered-markdown' : 'plain';
    const { small, large } = timeScaling(build, 40000, { sourceMode });
    assert.ok(
      large < small * 8,
      `${name}: 4x input took ${(large / small).toFixed(1)}x longer (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`,
    );
  }
});

test('#235: table delimiter rows still mask with surrounding whitespace and CR', () => {
  const table = [
    '  | Setting | Legacy value |  ',
    '  | --- | --- |  \r',
    '  | package | code-base |  ',
  ].join('\n');
  const hits = AIDetector.analyzeText(table).issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
  assert.equal(hits.length, 0, `padded table rows stay protected: ${JSON.stringify(hits)}`);

  const notTable = 'A dash line --- followed by a code-base mention that is ordinary prose here.\n| --- |';
  const prose = AIDetector.analyzeText(notTable).issues.filter((issue) => issue.type === 'unnecessary-hyphenation');
  assert.equal(prose.length, 1, `prose next to a single-cell delimiter still edits: ${JSON.stringify(prose)}`);
});

test('#237: technical context mode suppresses technical-legitimate vocabulary terms', () => {
  const text = 'We built a robust, comprehensive, seamless pipeline that can leverage the ecosystem to facilitate and streamline the work that underpin delivery. '.repeat(3);

  const generalResult = AIDetector.analyzeText(text, { contextMode: 'general' });
  const technicalResult = AIDetector.analyzeText(text, { contextMode: 'technical' });

  // Verify all eight exception terms fire under general mode
  const genIssueTexts = generalResult.issues.map((i) => i.text.toLowerCase());
  const exemptTerms = ['robust', 'comprehensive', 'seamless', 'leverage', 'ecosystem', 'facilitate', 'streamline', 'underpin'];
  for (const term of exemptTerms) {
    assert.ok(genIssueTexts.includes(term), `general mode must report issue for "${term}"`);
  }

  // Verify all eight exception terms stay suppressed under technical mode
  assert.equal(technicalResult.score, 0, 'technical mode must score 0 on technical-legitimate terms');
  assert.equal(technicalResult.issues.length, 0, 'technical mode must report 0 issues for technical-legitimate terms');

  // Verify inflections also stay clean under technical mode
  const inflections = 'Leveraging the leveraged leverages of the ecosystems and seamlessly streamlining what facilitates and underpins the underpinning underpinnings.';
  const techInflect = AIDetector.analyzeText(inflections, { contextMode: 'technical' });
  assert.equal(techInflect.issues.length, 0, `technical mode must suppress inflections: ${JSON.stringify(techInflect.issues.map((i) => i.text))}`);

  // Non-exempt terms must STILL fire under technical mode
  // Include harness alongside another Tier 2 term (navigate) to satisfy cluster threshold (2+ per paragraph)
  const nonExemptText = 'We delve into the tapestry and beacon to embark on a testament to a game-changer. We harness the power to navigate.';
  const techNonExempt = AIDetector.analyzeText(nonExemptText, { contextMode: 'technical' });
  const nonExemptIssueTexts = techNonExempt.issues.map((i) => i.text.toLowerCase());
  const requiredNonExempt = ['delve', 'tapestry', 'beacon', 'embark', 'testament to', 'game-changer', 'harness'];
  for (const term of requiredNonExempt) {
    assert.ok(nonExemptIssueTexts.includes(term), `technical mode must still flag non-exempt term "${term}"`);
  }
});

test('reply openers and analytical framing are not reported as acknowledgment loops (#239)', () => {
  // Acknowledgment loops are judgment-only: these phrases also open ordinary
  // replies, and "the question of whether" is standard analytical English. The
  // tell is a restatement that adds nothing, which the engine cannot read.
  const clean = [
    'The question of whether the effect persists after controlling for income is still open, and the two replications disagree with each other.',
    'To answer your question from Tuesday: the invoice went out on the 3rd and the payment cleared last week, so nothing is outstanding on our side.',
    "You're asking about the retry limit. It is five by default and configurable with RETRY_MAX, though we do not recommend raising it past ten.",
  ];
  for (const text of clean) {
    for (const contextMode of [undefined, 'technical']) {
      const r = AIDetector.analyzeText(text, contextMode ? { contextMode } : {});
      const hits = r.issues.filter((i) => /question of whether|answer your question|asking about/i.test(i.text));
      assert.deepEqual(hits.map((i) => `${i.type}:${i.text}`), [], `${contextMode || 'default'}: ${text}`);
      assert.ok(!r.issues.some((i) => i.type === 'acknowledgment-loop'));
    }
  }
});

test('#241: unsegmented-script documents are declined, not scored "Too short"', () => {
  // countWords counts \S+ runs; Chinese and Japanese carry no inter-word
  // spaces, so segmentation cannot measure them. The script check runs
  // before the word gate and declines only when CJK characters dominate
  // the non-whitespace text. Han + kana ranges (including halfwidth
  // katakana) signal an unsegmented script; Hangul is space-separated and
  // segments fine, so it is excluded.
  const zh = '这个函数返回一个承诺，调用方不应假设句柄之后仍可重用。'.repeat(50);
  const rzh = AIDetector.analyzeText(zh);
  assert.equal(rzh.label, 'Unsupported script', `expected Unsupported script, got ${rzh.label}`);
  assert.equal(rzh.unsupportedScript, true);
  assert.equal(rzh.document_classification, 'UNSCORED');
  assert.ok(rzh.stats.cjkChars > 0, 'stats must carry the cjkChars count');
  assert.match(rzh.stats.reason, /unsegmented-script/);

  const ja = 'この関数はプロミスを返します。呼び出し側は、ハンドルがその後も再利用できると仮定してはいけません。'.repeat(40);
  assert.equal(AIDetector.analyzeText(ja).label, 'Unsupported script');

  // Halfwidth katakana (U+FF66–U+FF9D) is also an unsegmented script.
  const jaHw = 'ﾃｽﾄ'.repeat(100);
  assert.equal(AIDetector.analyzeText(jaHw).label, 'Unsupported script');

  // Supplementary-plane Han and kana must be counted by code point. Explicit
  // BMP ranges miss these characters and a non-Unicode regex counts each
  // surrogate pair twice in the dominance denominator.
  const zhSupplementary = '𠀀'.repeat(100); // CJK Unified Ideographs Extension B
  const rzhSupplementary = AIDetector.analyzeText(zhSupplementary);
  assert.equal(rzhSupplementary.label, 'Unsupported script');
  assert.equal(rzhSupplementary.stats.cjkChars, 100);
  const jaSupplementary = '𛀀'.repeat(100); // Kana Supplement
  assert.equal(AIDetector.analyzeText(jaSupplementary).label, 'Unsupported script');

  // Newline-wrapped CJK lines each count as a word, so the script check
  // must not sit inside the minimum word-count condition.
  const zhLines = Array(10).fill('这个函数返回一个承诺。').join('\n');
  assert.equal(AIDetector.analyzeText(zhLines).label, 'Unsupported script');

  // A genuinely short English document still reports Too short.
  const en = AIDetector.analyzeText('Short text here.');
  assert.equal(en.label, 'Too short');
  assert.equal(en.unsupportedScript, undefined);

  // An incidental CJK place name in a short English document is not an
  // unsegmented-script document: the dominance check keeps it scorable.
  const mixed = AIDetector.analyzeText('The Tokyo (東京) office owns the retry limit docs.');
  assert.equal(mixed.label, 'Too short');
  assert.equal(mixed.unsupportedScript, undefined);

  // Korean is space-separated: it segments and scores normally.
  const ko = '이 함수는 프라미스를 반환합니다. 호출자는 핸들이 나중에 재사용 가능하다고 가정해서는 안 됩니다. '.repeat(30);
  const rko = AIDetector.analyzeText(ko);
  assert.notEqual(rko.label, 'Unsupported script');
  assert.equal(rko.unsupportedScript, undefined);
});

// #242: pin the stylometric signals independently of aggregate score, which
// can stay green when another detector happens to fire on the same document.
test('uniformity: five equal long sentences fire, varied rhythm stays clean', () => {
  const sentence = 'The worker reads every queued message before it writes the result to disk.';
  const issues = AIDetector.analyzeText(Array(5).fill(sentence).join(' ')).issues
    .filter(i => i.type === 'uniformity');
  assert.deepEqual(issues.map(i => i.text), [
    'Sentence lengths cluster around 13 words (low variation)',
  ]);
  assert.equal(issues[0].severity, 'medium');

  const varied = [
    'Stop.', sentence, 'We waited for the retry.',
    'After the connection closed, Mara checked the logs, restored the backup, and reran the batch with a smaller request limit.',
    'It worked.',
  ].join(' ');
  assert.equal(AIDetector.analyzeText(varied).issues.filter(i => i.type === 'uniformity').length, 0);
  assert.equal(AIDetector.analyzeText(Array(4).fill(sentence).join(' ')).issues
    .filter(i => i.type === 'uniformity').length, 0, 'four sentences are below the sample gate');
});

test('uniformity: sentence-length spread pins the 0.25 variation threshold', () => {
  // Identical sentences sit at CV 0, so they cannot tell 0.25 from 0.01.
  // These bracket the threshold: 9/12/14/16/19 words is CV 0.243 and fires;
  // widening the ends to 8 and 20 words is CV 0.286 and stays clean.
  const middle = [
    'The queue had cleared by noon, so we closed the incident early.',
    'After the connection dropped, the worker retried twice before it finally gave up completely.',
    'We restored the backup from Tuesday and reran the batch with a smaller request limit overnight.',
  ];
  const nearThreshold = [
    'Mara checked the logs and found nothing unusual there.',
    ...middle,
    'Nobody could explain why the second worker still held the lock after the scheduler had already marked it done.',
  ].join(' ');
  const issues = AIDetector.analyzeText(nearThreshold).issues.filter(i => i.type === 'uniformity');
  assert.deepEqual(issues.map(i => i.text), [
    'Sentence lengths cluster around 14 words (low variation)',
  ]);

  const justOver = [
    'Mara checked the logs and found nothing unusual.',
    ...middle,
    'Nobody could explain why the second worker still held the lock after the scheduler had already marked it as done.',
  ].join(' ');
  assert.equal(AIDetector.analyzeText(justOver).issues.filter(i => i.type === 'uniformity').length, 0,
    'CV 0.286 must sit above the threshold');
});

test('#351: glossary definition lines leave the sentence-length uniformity sample', () => {
  const defs = [
    '**Embedding:** A list of numbers that stands for a piece of text in a search index.',
    '**Token:** The unit a model reads, usually a word piece of three or four letters.',
    '**Context window:** The number of tokens the model can see at one time during a call.',
    '**Temperature:** A setting that controls how much randomness goes into the next token.',
    '**Latency:** The time between sending a request and getting the first byte of the reply.',
    '**Throughput:** The number of requests the server can finish in one second under load.',
  ];
  const variants = {
    'colon inside bold': defs.join('\n'),
    'bulleted, colon after bold': defs.map((d) => '- ' + d.replace(':**', '**:')).join('\n'),
    'numbered, em dash': defs.map((d, i) => `${i + 1}. ` + d.replace(':**', '** —')).join('\n'),
  };
  for (const [name, text] of Object.entries(variants)) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const hits = AIDetector.analyzeText('## Glossary\n\n' + text, { sourceMode }).issues
        .filter((i) => i.type === 'uniformity');
      assert.equal(hits.length, 0, `${name} (${sourceMode}): glossary entries are not prose rhythm`);
    }
  }
});

test('#351: uniform prose still fires beside a glossary and without bold leads', () => {
  const sentence = 'The worker reads every queued message before it writes the result to disk.';
  const prose = Array(5).fill(sentence).join(' ');
  const glossary = '**Token:** The unit a model reads, usually a word piece.\n**Latency:** The time before the first byte of the reply arrives.\n**Throughput:** Requests finished per second.';
  const withGlossary = AIDetector.analyzeText(prose + '\n\n' + glossary).issues.filter((i) => i.type === 'uniformity');
  assert.deepEqual(withGlossary.map((i) => i.text), ['Sentence lengths cluster around 13 words (low variation)']);
  // The same glossary text without bold lead terms is ordinary prose and is measured.
  const unbolded = [
    'Embedding means a list of numbers that stands for a piece of text in a search index.',
    'Token means the unit a model reads, usually a word piece of three or four letters.',
    'Context window means the number of tokens the model can see at one time during a call.',
    'Temperature means a setting that controls how much randomness goes into the next token.',
    'Latency means the time between sending a request and getting the first byte of the reply.',
  ].join('\n');
  assert.equal(AIDetector.analyzeText(unbolded).issues.filter((i) => i.type === 'uniformity').length, 1,
    'unbolded uniform lines are prose and still fire');
  // A bold phrase mid-line is emphasis, not a definition lead.
  const midBold = Array(5).fill('The worker reads every **queued** message before it writes the result to disk.').join('\n');
  assert.equal(AIDetector.analyzeText(midBold).issues.filter((i) => i.type === 'uniformity').length, 1,
    'mid-line bold is not a definition lead');
});

test('#351: a repeated bold label is not a glossary, and needs three distinct terms', () => {
  const sentence = 'The worker reads every queued message before it writes the result to disk.';
  const notes = Array(5).fill('**Note:** ' + sentence).join('\n');
  assert.equal(AIDetector.analyzeText(notes).issues.filter((i) => i.type === 'uniformity').length, 1,
    'five **Note:** lines are prose with a label and stay in the sample');
  const twoTerms = ['**Token:** ' + sentence, '**Latency:** ' + sentence, sentence, sentence, sentence].join('\n');
  assert.equal(AIDetector.analyzeText(twoTerms).issues.filter((i) => i.type === 'uniformity').length, 1,
    'two bold leads are below the glossary minimum');
});

test('#351: a wrapped glossary entry leaves the sample whole', () => {
  // Removing only the first physical line of a wrapped entry used to leave the
  // continuation behind as an extra sentence beside uniform prose.
  const p = 'Mara checked the logs and found nothing unusual in them today.';
  const text = [
    p, p, p, p,
    '**Retry budget:** The number of attempts a worker makes before it gives up on a job and',
    'moves it to the dead-letter queue for a person to inspect later.',
    '**Lease:** How long a worker holds a job before another worker may take it.',
    '**Backoff:** The wait between attempts, doubled after each failure.',
  ].join('\n');
  assert.equal(AIDetector.analyzeText(text).issues.filter((i) => i.type === 'uniformity').length, 0,
    'four prose sentences remain, below the five-sentence gate');
});

test('uniformity: equal paragraph sizes fire, varied paragraph sizes stay clean', () => {
  const paragraph = 'Mara checked the logs. The queue had cleared. We closed the incident.';
  const issues = AIDetector.analyzeText(Array(4).fill(paragraph).join('\n\n')).issues
    .filter(i => i.type === 'uniformity');
  assert.deepEqual(issues.map(i => i.text), ['All paragraphs are ~3 sentences']);
  assert.equal(issues[0].severity, 'low');

  const varied = [
    'Mara checked the logs.',
    'The queue had cleared. We closed the incident.',
    paragraph,
    'One task failed. ' + paragraph + ' The workers stopped.',
  ].join('\n\n');
  assert.equal(AIDetector.analyzeText(varied).issues.filter(i => i.type === 'uniformity').length, 0);
  assert.equal(AIDetector.analyzeText(Array(3).fill(paragraph).join('\n\n')).issues
    .filter(i => i.type === 'uniformity').length, 0, 'three paragraphs are below the sample gate');
});

test('formatting: four bold spans fire, three ordinary emphases stay clean', () => {
  const clauses = [
    'Read the **log** before you change the limit.',
    'Check the **queue** when the worker stops.',
    'Keep a **backup** until the migration finishes.',
    'Use the **timestamp** to find the failed request.',
  ];
  const issues = AIDetector.analyzeText(clauses.join(' ')).issues.filter(i => i.type === 'formatting');
  assert.deepEqual(issues.map(i => i.text), ['4 bold phrases']);
  assert.equal(AIDetector.analyzeText(clauses.slice(0, 3).join(' ')).issues
    .filter(i => i.type === 'formatting').length, 0);
});

// #351: the 91-word glossary from the site audit (six `**Term:** gloss`
// entries under a heading). #438 took it out of the uniformity sample; its
// lead terms also leave the bold-overuse count.
const GLOSSARY_351 = [
  '**Embedding:** A list of numbers that stands for a piece of text in a search index.',
  '**Token:** The unit a model reads, usually a word piece of three or four letters.',
  '**Context window:** The number of tokens the model can see at one time during a call.',
  '**Temperature:** A setting that controls how much randomness goes into the next token.',
  '**Latency:** The time between sending a request and getting the first byte of the reply.',
  '**Throughput:** The number of requests the server can finish in one second under load.',
];
const boldFindings = (text, opts) => AIDetector.analyzeText(text, opts).issues
  .filter((i) => i.type === 'formatting' && /bold phrases$/.test(i.text))
  .map((i) => i.text);

test('#351: glossary lead terms do not count toward bold overuse', () => {
  const variants = {
    'colon inside bold': GLOSSARY_351.join('\n'),
    'bulleted, colon after bold': GLOSSARY_351.map((d) => '- ' + d.replace(':**', '**:')).join('\n'),
    'numbered, em dash': GLOSSARY_351.map((d, i) => `${i + 1}. ` + d.replace(':**', '** —')).join('\n'),
  };
  for (const [name, body] of Object.entries(variants)) {
    const text = '## Glossary\n\n' + body;
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(boldFindings(text, { sourceMode }), [], `${name} (${sourceMode})`);
      if (name === 'colon inside bold') {
        assert.equal(AIDetector.analyzeText(text, { sourceMode }).issues.length, 0, `the 91-word glossary is clean (${sourceMode})`);
      }
    }
  }
});

test('#351: bold outside the glossary leads still counts', () => {
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    // Scattered bold in prose.
    const scattered = [
      'We moved the **database** to the new host on Friday.',
      'The **cache** warmed up within an hour, and the **queue** drained by noon.',
      'Nobody noticed the **outage** window, which was the **point**.',
    ].join(' ');
    assert.deepEqual(boldFindings(scattered, { sourceMode }), ['5 bold phrases'], `scattered (${sourceMode})`);
    // Prose bold beside a glossary: the four prose spans count, the six leads do not.
    const prose = 'The team kept the **old** names, wrote **short** glosses, and checked **every** term against the **code**.';
    assert.deepEqual(boldFindings(prose + '\n\n' + GLOSSARY_351.join('\n'), { sourceMode }), ['4 bold phrases'], `prose before (${sourceMode})`);
    assert.deepEqual(boldFindings(GLOSSARY_351.join('\n') + '\n\n' + prose, { sourceMode }), ['4 bold phrases'], `prose after (${sourceMode})`);
    // CRLF line ends are read as LF, so the same glossary is exempt.
    assert.deepEqual(boldFindings(['## Glossary', '', ...GLOSSARY_351, '', prose].join('\r\n'), { sourceMode }),
      ['4 bold phrases'], `CRLF (${sourceMode})`);
    // Exactly three entries are enough; the one prose span stays under the
    // threshold only while all three leads are exempt.
    assert.deepEqual(boldFindings(GLOSSARY_351.slice(0, 3).join('\n') + '\n\nRead the **log** first.', { sourceMode }), [],
      `three entries (${sourceMode})`);
    // Bold inside a gloss refuses the block, so every span counts, leads too.
    const glossBold = [...GLOSSARY_351];
    glossBold[1] = '**Token:** The **unit** a model reads, usually a word piece of three or four letters.';
    assert.deepEqual(boldFindings(prose + '\n\n' + glossBold.join('\n'), { sourceMode }), ['11 bold phrases'], `gloss bold (${sourceMode})`);
    // Terms that differ only in case are distinct (SI prefixes).
    const si = ['**m:** milli, one thousandth.', '**M:** mega, one million.', '**k:** kilo, one thousand.', '**G:** giga, one billion.'];
    assert.deepEqual(boldFindings(si.join('\n') + '\n\nRead the **log** first.', { sourceMode }), [], `case-distinct terms (${sourceMode})`);
  }
});

// Inputs the exemption must refuse. For each, the bold finding has to be
// what the detector reported before #351, as pinned by the snapshot. They cover the shapes review found
// across rounds 2 to 10: labels without a gloss, Setext headings and rules,
// list and lazy continuation lines, tabs, fences, HTML, CR line ends,
// repeated labels and unbalanced bold.
const PARA = 'The worker drains the queue and writes the result to disk.';
const UNIFORM = Array(4).fill('The worker reads every queued message before it writes the result to disk.').join(' ');
const ONE_BOLD = 'Read the **log** first.';
const G3 = GLOSSARY_351.slice(0, 3);
const L3 = G3.map((d) => '- ' + d);
const REFUSED_351 = {
  'bare labels': ['**Before:**', PARA, '**During:**', PARA, '**After:**', PARA, ONE_BOLD].join('\n\n'),
  'separator-only labels': ['**Alpha**:', PARA, '- **Beta** —', PARA, '**Gamma**:', PARA, ONE_BOLD].join('\n\n'),
  'Setext label': ['**Before:**\n-------', PARA, '**During:**\n-------', PARA, '**After:**\n-------', PARA, ONE_BOLD].join('\n\n'),
  'Setext label with prose under it': ['**Before:**\n-------\n' + PARA, '**During:**\n-------\n' + PARA, '**After:**\n-------\n' + PARA, ONE_BOLD].join('\n\n'),
  'Setext label with text': ['**Before:** Deployment\n=======\n' + PARA, '**During:** Rollout\n=======\n' + PARA, '**After:** Cleanup\n=======\n' + PARA, ONE_BOLD].join('\n\n'),
  'four labels over one underline': '**Before:** Deployment\n**During:** Rollout\n**After:** Cleanup\n**Later:** Review\n---\n\n' + PARA,
  'four-column --- continuation': `**Alpha:**\n    ---\nA queue stores jobs.\n${G3.slice(1).join('\n')}\n\n${UNIFORM} ${ONE_BOLD}`,
  'lazy === under a list item': `- **Alpha:**\n===\nA queue stores jobs.\n${L3.slice(1).join('\n')}\n\n${UNIFORM} ${ONE_BOLD}`,
  'tab underline under a list item': L3.join('\n') + '\n\t---\n\n' + ONE_BOLD,
  'unindented --- after a list glossary': L3.join('\n') + '\n---\n\n' + ONE_BOLD,
  'list Setext with a continuation line (round 10)': `- **Alpha:** A heading\n  **Part:** The subtitle\n  ---\n\n${G3.slice(1).join('\n')}\n\n${ONE_BOLD}`,
  'label, ___, then prose (round 10)': `**Alpha:**\n___\nThe worker drains the queue.\n${G3.slice(1).join('\n')}\n\n${ONE_BOLD}`,
  'tab-indented backticks above a glossary (round 10)': '\t```\n\n' + G3.join('\n') + '\n\n' + UNIFORM + ' ' + ONE_BOLD,
  'tab-indented backticks inside a fence (round 10)': '```\n\t```\n' + G3.join('\n') + '\n**inside** the fence\n```\n',
  'tab-indented backticks above prose bold': '\t```\n\nRead the **log**, the **queue**, the **cache** and the **disk** first.',
  'five repeated Note labels': Array(5).fill('**Note:** ' + PARA).join('\n'),
  'glossary and repeated labels in one block': G3.join('\n') + '\n' + Array(4).fill('**Note:** ' + PARA).join('\n'),
  'two terms and a prose line': [G3[0], G3[1], 'Read the **log** and the **queue** first.'].join('\n'),
  'a fenced example in the document': G3.join('\n') + '\n\n```markdown\n**Token:** A quoted example.\n```\n\nRead the **log** and the **queue** first.',
  'a lone ** inside a fence': '```text\nexponent: 2 ** 8\n```\n\n' + GLOSSARY_351.join('\n') + '\n\n' + ONE_BOLD,
  'a paragraph line right before the glossary': PARA + '\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'a rule right after the glossary': G3.join('\n') + '\n---\n\n' + ONE_BOLD,
  'an HTML block around the glossary': '<pre>\n\n' + G3.join('\n') + '\n\n</pre>\n\n' + ONE_BOLD,
  'an HTML comment boundary': '<!-- note -->\n\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'CR line ends': ['## Glossary', '', ...G3, '', ONE_BOLD].join('\r'),
  'U+2028 line ends': ['## Glossary', '', ...G3, '', ONE_BOLD].join(' '),
  'tab-indented entries': G3.map((d) => '\t' + d).join('\n') + '\n\n' + ONE_BOLD,
  'an odd ** in a gloss': [G3[0], G3[1] + ' 2 ** 8', G3[2]].join('\n') + '\n\n' + ONE_BOLD,
  'list and plain lines mixed': [L3[0], G3[1], L3[2]].join('\n') + '\n\n' + ONE_BOLD,
  'a blockquote line right before the glossary': '> quoted\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'an ignore region elsewhere': '<!-- avoid-ai-writing:ignore-start -->\nSpecimen **text**.\n<!-- avoid-ai-writing:ignore-end -->\n\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'a code span that starts in one gloss': [G3[0], G3[1] + ' see `code', '**Context window:** end` of it.'].join('\n') + '\n\n' + ONE_BOLD,
  'a backslash before bold in a gloss': [G3[0], G3[1] + ' a \\**b** c', G3[2]].join('\n') + '\n\n' + ONE_BOLD,
  'glosses of separator characters only': '**Alpha:** ---\n**Beta:** ---\n**Gamma:** ---\n\n' + ONE_BOLD,
  'a trailing unpaired ** after the glossary': ONE_BOLD + '\n\n' + G3.join('\n') + ' **',
  'a stray ** in earlier prose': 'Use 2 ** 8 for the block size.\n\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'a heading line directly above the glossary': '## Glossary\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'a whitespace line with a tab inside the block': [...G3, ' \t', ...GLOSSARY_351.slice(3)].join('\n') + '\n\n' + ONE_BOLD,
  'bold that pairs across a gloss (round 13)': ['**A:** Read the **small *printed* label** before loading the case.', '**B:** Holds queued jobs until a worker is free.', '**C:** Records the time when the worker finishes.', '**D:** Names the host that runs the job.', '**E:** Counts the retries left for the job.'].join('\n'),
  'NEL inside a gloss (round 13)': [G3[0] + '\u0085This is a continuation line.', ...G3.slice(1), GLOSSARY_351[3]].join('\n'),
  'a vertical tab inside a gloss': [G3[0] + '\u000bThis is a continuation line.', ...G3.slice(1), GLOSSARY_351[3]].join('\n'),
  'a form feed inside a gloss': [G3[0] + '\u000cThis is a continuation line.', ...G3.slice(1), GLOSSARY_351[3]].join('\n'),
  'a backslash inside a quoted span in a gloss (round 11)': '**Alpha:** Saves the "path\\name" before the worker starts.\n**Beta:** Holds queued jobs until a worker is free.\n**Gamma:** Records the time when the worker finishes.\n\n' + ONE_BOLD,
  'a gloss that is entirely a quotation (round 11)': '**Alpha:** "The name stored on disk."\n**Beta:** Holds queued jobs until a worker is free.\n**Gamma:** Records the time when the worker finishes.\n\n' + ONE_BOLD,
  'a zero-width character in a gloss': [G3[0], G3[1].replace('model', 'mo\u200bdel'), G3[2]].join('\n') + '\n\n' + ONE_BOLD,
  'a no-break space before a blockquote marker (round 12)': '\u00a0> quoted\n\n' + G3.join('\n') + '\n\n' + ONE_BOLD,
  'a removed zero-width space with CRLF kept (round 12)': G3.join('\n') + '\n\n' + ONE_BOLD + '\u200b\r\n',
  'a wrapped entry': [G3[0], G3[1], 'and its second line', G3[2]].join('\n') + '\n\n' + ONE_BOLD,
};

test('#351: refused inputs give the same bold count as the plain count', () => {
  // Plain mode does not mask bold, so here the plain count is the number of
  // "**...**" spans in the input. Fixtures with HTML comments are left to the
  // snapshot test below, since comment masking changes the text.
  for (const [name, text] of Object.entries(REFUSED_351)) {
    if (text.includes('<!--')) continue;
    const spans = (text.match(/\*\*[^*]+\*\*/g) || []).length;
    assert.deepEqual(boldFindings(text), spans > 3 ? [`${spans} bold phrases`] : [], name);
  }
});

// The same fixtures against their committed snapshot, whole verdict and
// every finding, in both source modes (#351). The fixed bold-count test
// above skips the HTML-comment and ignore-region fixtures; this pins them.
test('#351: refused inputs match their snapshot', () => {
  const mismatches = [];
  for (const [name, text] of Object.entries(REFUSED_351)) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const key = checkSnapshot('351', name, sourceMode, AIDetector.analyzeText(text, { sourceMode }));
      if (key) mismatches.push(key);
    }
  }
  assert.deepEqual(mismatches, [], SNAPSHOT_HINT);
});

test('confidence-calibration: three raw matches fire, two stay clean', () => {
  const clauses = [
    'Interestingly, the retry completed after the connection reopened.',
    'Surprisingly, the old worker still held the lock.',
    'Importantly, no messages were lost during the restart.',
  ];
  const issues = AIDetector.analyzeText(clauses.join(' ')).issues
    .filter(i => i.type === 'confidence-calibration');
  assert.deepEqual(issues.map(i => i.text.toLowerCase()).sort(), [
    'importantly', 'interestingly', 'surprisingly',
  ]);
  assert.equal(AIDetector.analyzeText(clauses.slice(0, 2).join(' ')).issues
    .filter(i => i.type === 'confidence-calibration').length, 0);
});

test('confidence-calibration: repeated wording satisfies the pre-dedup gate', () => {
  const sentence = 'Interestingly, the retry completed after the connection reopened.';
  const issues = AIDetector.analyzeText(Array(3).fill(sentence).join(' ')).issues
    .filter(i => i.type === 'confidence-calibration');
  assert.equal(issues.length, 1, 'three raw matches become one displayed finding');
  assert.equal(issues[0].text.toLowerCase(), 'interestingly');
  assert.equal(AIDetector.analyzeText(Array(2).fill(sentence).join(' ')).issues
    .filter(i => i.type === 'confidence-calibration').length, 0);
});

test('fnword-trigram-entropy: low entropy fires, varied grammar stays clean', () => {
  const repeated = 'the and of '.repeat(50) + 'I can send it if you want to see what she has written.';
  const issues = AIDetector.analyzeText(repeated).issues
    .filter(i => i.type === 'fnword-trigram-entropy');
  assert.equal(issues.length, 1);
  assert.match(issues[0].text, /^Function-word trigram entropy .* \(low\)$/);
  assert.equal(issues[0].severity, 'medium');

  const varied = [
    'Mara checked the logs before lunch and found no failed requests.',
    'If you can reproduce this locally, send us the input and the timestamp.',
    'She had already read our notes when the second worker stopped.',
    'We will use the old queue until they tell us why their patch failed.',
    'It was a small change, but he could not deploy it without a review.',
    'The scheduler should wait for a response rather than assume that the task is done.',
    'I have kept your backup here so that you can restore it when needed.',
    'Those jobs were started by another process which has since exited.',
    'Do not remove this check because it catches a failure we have seen before.',
    'What happens after a timeout depends on whether there is room in the queue.',
    'They may retry from the saved cursor or ask for a new snapshot.',
    'Our test writes a file to disk and then reads its contents back.',
  ].join(' ');
  const clean = AIDetector.analyzeText(varied);
  assert.ok(clean.stats.wordCount >= 150, 'negative control must reach the entropy gate');
  assert.equal(clean.issues.filter(i => i.type === 'fnword-trigram-entropy').length, 0);
});

test('fnword-trigram-entropy: single trigram fires at 150 words, not 149', () => {
  const issues = AIDetector.analyzeText('the '.repeat(150)).issues
    .filter(i => i.type === 'fnword-trigram-entropy');
  assert.deepEqual(issues.map(i => i.text), ['Single function-word trigram repeated across document']);
  assert.equal(issues[0].severity, 'high');
  assert.equal(AIDetector.analyzeText('the '.repeat(149)).issues
    .filter(i => i.type === 'fnword-trigram-entropy').length, 0);
});

test('#234: non-string input reports the expected type', () => {
  for (const input of [123, null, undefined, false, {}, []]) {
    assert.throws(() => AIDetector.analyzeText(input), {
      name: 'TypeError',
      message: 'analyzeText(text): argument must be a string',
    });
  }
});

test('#234: empty and whitespace-only input preserve selected modes', () => {
  for (const text of ['', ' \n\t']) {
    const r = AIDetector.analyzeText(text, {
      contextMode: 'technical', sourceMode: 'rendered-markdown',
    });
    assert.equal(r.label, 'Empty');
    assert.equal(r.stats.wordCount, 0);
    assert.equal(r.stats.contextMode, 'technical');
    assert.equal(r.stats.sourceMode, 'rendered-markdown');
  }
});

test('false-concession requires the vague second half in the same sentence (#211)', () => {
  const mustFire = [
    'While the model is impressive, real-world deployment remains a challenge.',
    'Although OpenAI has made strides, meaningful questions still remain unanswered.',
    'While the model is impressive, there is still work to do.',
    // Paired with the must-not-fire case below: moving the same vague close
    // into the second clause, after the opening clause's own separator, is
    // exactly the two-half structure #211 asks for.
    'While the model is impressive, it remains a challenge to maintain, so we plan to replace it next month.',
    // The vague close still fires when a later clause supplies a concrete action.
    'While the model is impressive, deployment remains a challenge; we reduced p99 latency by 30 percent.',
  ];
  for (const text of mustFire) {
    const r = AIDetector.analyzeText(text, { contextMode: 'technical' });
    assert.ok(!r.tooShort, `fixture must clear the length gate (wordCount >= 10): ${text}`);
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(types.has('false-concession'), `expected false-concession flag: ${text}`);
  }

  const mustNotFire = [
    'Despite these challenges, the team shipped the release on schedule and the error rate held flat through the first week of traffic.',
    'While Postgres is impressive at this scale, our write pattern is append-only, so we moved the hot table to a log-structured store instead.',
    // A later vague phrase cannot turn a concrete continuation into an empty frame.
    'While the model is impressive, it reduced p99 latency by 30 percent; deployment remains a challenge.',
    // Qodo's own example sentence for this rule, verbatim: "do" without a
    // trailing word boundary used to match as a bare prefix of "download".
    'While the model is impressive, there is still work to download before we can run it.',
    // A variant of Qodo's sentence, not verbatim, covering the same
    // trailing-word-boundary bug with a different tail after "download".
    'While the model is impressive, there is still work to download the update.',
    // Both phrases sit inside the opening "while" clause, with no separator
    // between "is impressive" and the vague close; the concrete main clause
    // ("we plan to replace it next month") is never reached. See #359.
    'While the model is impressive and remains a challenge to maintain, we plan to replace it next month.',
    // Known limitation (#359): a period inside an abbreviation ends the gap
    // like a real sentence boundary, so a close past "U.S." is deliberately
    // missed rather than risk crossing a genuine sentence.
    'While the model is impressive, U.S. deployment remains a challenge for the team and its partners.',
  ];
  for (const text of mustNotFire) {
    const r = AIDetector.analyzeText(text, { contextMode: 'technical' });
    const types = new Set(r.issues.map((i) => i.type));
    assert.ok(!types.has('false-concession'), `bare opener without a vague close in the same sentence must not flag: ${text}`);
  }
});

test('#211: exact nine-word example is length-gated alone, flags within a longer input', () => {
  // The issue's own example is nine words, one short of the ten-word
  // scoring minimum. Padding it (e.g. adding "still") to clear that gate,
  // as an earlier fixture did, leaves the exact reported sentence untested.
  // This covers both outcomes without touching the minimum-word threshold.
  const original = 'Although OpenAI has made strides, meaningful questions remain unanswered.';

  const short = AIDetector.analyzeText(original, { contextMode: 'technical' });
  assert.equal(short.stats.wordCount, 9, 'the reported example is nine words');
  assert.equal(short.tooShort, true, 'nine words alone must stay under the length gate');
  assert.equal(short.issues.length, 0, 'too-short input reports no issues');

  const withinLongerInput = AIDetector.analyzeText(`${original} More analysis follows.`, { contextMode: 'technical' });
  assert.ok(!withinLongerInput.tooShort, 'appending a sentence must clear the length gate');
  const types = new Set(withinLongerInput.issues.map((i) => i.type));
  assert.ok(types.has('false-concession'), 'the exact reported sentence must flag once the input clears the length gate');
});

// #213: a must-fire and a must-not-fire fixture for six phrase-level types.
// Each must-not-fire sentence is ordinary prose that shares the trigger's
// words without its frame, so it pins the pattern boundary rather than a
// random clean sentence.
const PHRASE_FIXTURES = [
  {
    type: 'sycophantic',
    fires: "You're absolutely right, and I should have caught that earlier. The function returns null when the cache is empty, so the caller needs a guard.",
    clean: 'Mara said the estimate was absolutely right for the first phase, and the second phase came in two weeks late because of the vendor delay.',
  },
  {
    type: 'lets-construction',
    fires: "Let's explore what changed in the scheduler between the two releases and why the queue backs up every Monday morning.",
    clean: "Let's meet at the station at nine and walk to the venue together after we drop off the bags at the hotel.",
  },
  {
    type: 'rhetorical-question',
    fires: 'The vendor raised prices by 30 percent this quarter. But what does this mean for small teams on the starter plan who budgeted annually?',
    clean: 'What does this mean in practice? Rent goes up by 40 dollars a month for tenants in the older buildings starting in March.',
  },
  {
    type: 'novelty-inflation',
    fires: 'Here is a problem nobody talks about: most teams never test their backups, so the first restore happens during an outage.',
    clean: 'Nobody talks about the budget at the Monday meeting, so the problem stays on the agenda until finance joins on Thursday.',
  },
  {
    type: 'vague-attribution',
    fires: 'Experts believe the new policy will cut wait times, but the hospital has not published any numbers since the change in June.',
    clean: 'Studies of the 2019 cohort, published by the state health department in May, found that wait times fell by 12 percent.',
  },
  {
    type: 'tier1-clarity',
    fires: 'We moved the job to the night shift in order to free up the build machines during the day for the release team.',
    clean: 'The forms are filed in order of arrival, and the clerk stamps each one with the date before it goes to the archive room.',
  },
];

for (const { type, fires, clean } of PHRASE_FIXTURES) {
  test(`#213: ${type} fires on its frame and stays clean on nearby ordinary prose`, () => {
    const hit = AIDetector.analyzeText(fires);
    assert.ok(!hit.tooShort, 'must-fire fixture must clear the length gate');
    assert.ok(hit.issues.some((i) => i.type === type), `${type} should fire on: ${fires}`);
    const miss = AIDetector.analyzeText(clean);
    assert.ok(!miss.tooShort, 'must-not-fire fixture must clear the length gate');
    assert.ok(!miss.issues.some((i) => i.type === type), `${type} must not fire on: ${clean}`);
  });
}

// #529: an unnamed industry source in subject position is a vague attribution.
// A dated, named report and an industry that literally reports a figure share
// the words without the frame and must stay clean.
test('#529: vague-attribution flags unnamed industry reports and analysts, not named or literal uses', () => {
  const fires = [
    'Industry analysts say the new pricing will push smaller studios toward annual plans, though none of the vendors has published renewal numbers yet.',
    'Industry reports suggest that most retailers will drop paper receipts by next spring, but the chain has not set a date for its own stores.',
  ];
  for (const text of fires) {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, 'must-fire fixture must clear the length gate');
    assert.ok(r.issues.some((i) => i.type === 'vague-attribution'), `vague-attribution should fire on: ${text}`);
  }
  const clean = [
    'The 2025 industry reports from the state energy office, filed in March, show that rooftop installs rose by 9 percent in rural counties.',
    'The shipping industry reports its quarterly tonnage to the port authority, which posts the figures on the first Monday of each month.',
    'Our industry analysts said in the April memo that freight rates would hold, and Priya Raman signed the forecast that went to the board.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, 'must-not-fire fixture must clear the length gate');
    assert.ok(!r.issues.some((i) => i.type === 'vague-attribution'), `vague-attribution must not fire on: ${text}`);
  }
});

test('#529: industry-attribution pattern scales linearly on long whitespace runs', () => {
  const ordinary = 'one two three four five six seven eight nine ten';
  // A failing tail ("x") is the backtracking worst case; a verb tail times a
  // full match of the pattern too.
  for (const tail of ['x', 'say']) {
    const build = (n) => `${ordinary} ${'industry '.repeat(n / 8)}industry${' '.repeat(n)}analysts${' '.repeat(n)}${tail}`;
    if (tail === 'say') {
      assert.ok(AIDetector.analyzeText(build(400)).issues.some((i) => i.type === 'vague-attribution'), 'the verb tail must be a full match');
    }
    const { small, large } = timeScaling(build, 4000);
    assert.ok(large < small * 8, `tail "${tail}": 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

// #529: "plays a vital role" / "played a crucial role".
test('#529: role-inflation fires on a vital or crucial role in every verb form', () => {
  const cases = [
    ['Community radio plays a vital role in the cultural life of the northern valley.', 'plays a vital role'],
    ['Drainage ditches play a crucial part in how the lower fields recover after a storm.', 'play a crucial part'],
    ['The harbor board played a crucial role in shaping the town over the next decade.', 'played a crucial role'],
    ['Volunteers were playing a vital\nrole in the shelter long before the county stepped in.', 'playing a vital\nrole'],
    ['Volunteers were playing a vital\rrole in the shelter long before the county stepped in.', 'playing a vital\rrole'],
  ];
  for (const [text, match] of cases) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'role-inflation');
    assert.deepEqual(hits.map((i) => i.text.toLowerCase()), [match], `role-inflation must fire once on: ${text}`);
    assert.equal(hits[0].severity, 'medium');
  }
});

test('#529: role-inflation stays clean on plain ranking, casting and named roles', () => {
  const clean = [
    'Soil acidity plays a key role in root rot, and the 2019 trial measured it at eleven sites.',
    'Sleep plays an important role in memory, according to the trial that followed ninety nurses.',
    'Understudy Ana Ruiz plays the crucial role of the ferryman in every matinee this spring.',
    'The vital role of the night clerk is to lock the cash drawer before the last bus leaves.',
    'She played a part in the school production and then spent the summer repairing boats.',
    'She plays a crucial role-playing character in the campaign that the club runs on Fridays.',
    'The theater stages several plays\n\nA vital role in the festival is reserved for local artists.',
    'The theater stages several plays\r\n\r\nA vital role in the festival is reserved for local artists.',
    'The theater stages several plays\r\rA vital role in the festival is reserved for local artists.',
  ];
  for (const text of clean) {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.tooShort, 'must-not-fire fixture must clear the length gate');
    assert.ok(!r.issues.some((i) => i.type === 'role-inflation'), `role-inflation must not fire on: ${text}`);
  }
});

// The phrase is ordinary in medical writing, and the detector cannot see the
// mechanism that follows it. This pins that known false positive, and that
// one hit alone stays in the lowest nonzero label.
test('#529: role-inflation still flags a supported medical use, at the lowest nonzero label', () => {
  const r = AIDetector.analyzeText('Vitamin K plays a vital role in clotting: without it, the liver makes prothrombin that barely binds calcium, and small cuts bleed for longer than they should.');
  assert.deepEqual(r.issues.map((i) => i.type), ['role-inflation']);
  assert.equal(r.label, 'Minimal AI signals');
});

test('#529: role-inflation pattern scales linearly on long whitespace runs', () => {
  const ordinary = 'one two three four five six seven eight nine ten';
  for (const tail of ['x', 'role']) {
    const build = (n) => `${ordinary} ${'plays a '.repeat(n / 8)}plays${' '.repeat(n)}a${' '.repeat(n)}vital${' '.repeat(n)}${tail}`;
    if (tail === 'role') {
      assert.ok(AIDetector.analyzeText(build(400)).issues.some((i) => i.type === 'role-inflation'), 'the "role" tail must be a full match');
    }
    const { small, large } = timeScaling(build, 4000);
    assert.ok(large < small * 8, `tail "${tail}": 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

// #216: Tier 3 density is per word, not aggregate. The threshold is
// max(3, floor(wordCount * 0.03)) uses of ONE listed form, so many different
// Tier 3 words can pass 3% together without a flag.
test('#216: tier3 counts each word on its own; spread vocabulary stays clean, one repeated word fires', () => {
  const filler = 'The crew met on Tuesday to walk the site and check the drainage before the concrete pour.';
  const forms = ['significant', 'innovative', 'effective', 'dynamic', 'scalable', 'compelling',
    'unprecedented', 'exceptional', 'remarkable', 'sophisticated', 'instrumental', 'verbatim',
    'innovation', 'dynamics', 'scalability', 'remarkably', 'effectively', 'significantly'];
  const spread = forms.map((w) => `The ${w} part came up again. ${filler}`).join(' ');
  const spreadResult = AIDetector.analyzeText(spread);
  assert.ok(forms.length / spreadResult.stats.wordCount >= 0.03,
    'the spread fixture must exceed 3% Tier 3 vocabulary in aggregate');
  assert.ok(!spreadResult.issues.some((i) => i.type === 'tier3'),
    'distinct Tier 3 words under the per-word threshold must not fire');

  const repeated = Array.from({ length: 9 }, () => `The significant part came up again. ${filler}`)
    .concat([filler, filler]).join(' ');
  const repeatedResult = AIDetector.analyzeText(repeated);
  const threshold = Math.max(3, Math.floor(repeatedResult.stats.wordCount * 0.03));
  assert.ok(9 >= threshold, `nine uses must reach the per-word threshold (${threshold})`);
  assert.ok(repeatedResult.issues.some((i) => i.type === 'tier3' && i.text.includes('"significant"')),
    'one word repeated past the threshold must fire');
});

// #216: Pin the floor and minimum at exact threshold boundaries.
test('#216: tier3 rounds down the percentage and requires at least three uses', () => {
  for (const [wordCount, uses, fires] of [[133, 2, false], [133, 3, true], [241, 6, false], [241, 7, true]]) {
    const text = Array(uses).fill('significant').concat(Array(wordCount - uses).fill('crew')).join(' ');
    const result = AIDetector.analyzeText(text);
    assert.strictEqual(result.stats.wordCount, wordCount);
    assert.strictEqual(result.issues.some((i) => i.type === 'tier3' && i.text.includes('"significant"')), fires,
      `${uses} uses in ${wordCount} words must ${fires ? 'fire' : 'stay clean'}`);
  }
});

test('#216: separately listed Tier 3 inflections do not share a density bucket', () => {
  const text = ['significant', 'significant', 'significantly', 'significantly', ...Array(129).fill('crew')].join(' ');
  const result = AIDetector.analyzeText(text);
  assert.strictEqual(result.stats.wordCount, 133);
  assert.ok(!result.issues.some((i) => i.type === 'tier3'), 'two uses of each listed form must stay below the three-use floor');
});

// #212: Literal-sense carve-outs for significance-inflation and template-phrase.

test('#212: significance-inflation fires when inflating word precedes evolution-of', () => {
  const cases = [
    'This is a new chapter in the evolution of artificial intelligence.',
    'We are proud to play a role in the evolution of modern software development.',
    'It represents a turning point in the evolution of how teams build products.',
  ];
  for (const text of cases) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'significance-inflation');
    assert.ok(hits.length >= 1, `expected significance-inflation hit on: "${text}"`);
  }
});

test('#212: significance-inflation stays clean on literal evolution-of', () => {
  const cases = [
    'The lens represents a key stage in the evolution of the vertebrate eye, and the fossil record shows the transition happened more than once.',
    'Modula-2 occupies an odd place in the evolution of systems languages.',
  ];
  for (const text of cases) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'significance-inflation');
    assert.equal(hits.length, 0, `false positive on: "${text}" — hits: ${JSON.stringify(hits.map((i) => i.text))}`);
  }
});

test('#212: template-phrase fires on vague-praise adjective before step', () => {
  const cases = [
    'This is a crucial step towards democratizing AI for everyone.',
    'The launch is a major step forward for developers everywhere.',
    'It is a significant step towards building a more trustworthy web.',
  ];
  for (const text of cases) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'template-phrase');
    assert.ok(hits.length >= 1, `expected template-phrase hit on: "${text}"`);
  }
});

test('#212: template-phrase stays clean on concrete adjectives before step', () => {
  const cases = [
    'Shipping the read-only endpoint was a first step towards the full API.',
    'That was a small step towards cutting our storage bill.',
  ];
  for (const text of cases) {
    const hits = AIDetector.analyzeText(text).issues.filter((i) => i.type === 'template-phrase');
    assert.equal(hits.length, 0, `false positive on: "${text}" — hits: ${JSON.stringify(hits.map((i) => i.text))}`);
  }
});

// ── #122: destination-aware hard-wrap detection ─────────────────────────
// The scan is opt-in: every must-not-fire case below is asserted WITH the
// option armed (that is the adversarial direction), and every positive is
// paired with the same text at option-unset, which must stay silent.

/** Greedy fixed-column wrap, LF only — an editor at a ruler. */
function wrapAt(text, width) {
  const lines = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    if (cur === '') cur = word;
    else if (cur.length + 1 + word.length <= width) cur += ` ${word}`;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}

/** One prose line of exactly `width` code points, mid-clause per `ending`. */
function mkLine(width, ending = ',', startCase = 'lower') {
  const body = 'word word word ';
  const pad = width - ending.length - body.length;
  assert.ok(pad > 0, 'mkLine width too small');
  const line = body + 'x'.repeat(pad) + ending;
  return startCase === 'upper' ? `Word${line.slice(4)}` : line;
}

const hwHits = (r) => r.issues.filter((i) => i.type === 'hard-wrap-artifact');

const HW_PROSE =
  'The release pipeline now caches dependencies across every runner, so a cold build finishes in under four minutes on the smallest instance size. We measured the change over two weeks of merged pull requests and saw no regression in flaky-test rates, which was the risk we cared about most when we approved the rollout. The team will keep the cache warm by scheduling a nightly priming job that walks the lockfile and pre-fetches every pinned artifact before the first developer pushes a commit. Once that job has run for a full month we will decide whether the savings justify keeping the larger runner pool in production.';

const HW_OPTION = { destination: 'literal-newlines' };
const HW_FILLER = 'A whole sentence that stays unwrapped and supplies fixture words.';

test('#122: hard-wrap-artifact fires on mid-clause runs when destination is armed', () => {
  const positives = [
    ['66-column editorial wrap', wrapAt(HW_PROSE, 66)],
    ['78-column editorial wrap', wrapAt(HW_PROSE, 78)],
    ['90-column editorial wrap', wrapAt(HW_PROSE, 90)],
    // One line of the run ends mid-phrase, where a column wrap actually
    // lands. A run whose every line ends in clause punctuation is the
    // excluded clause-per-line shape (#570) and is covered below.
    ['clause-punctuation line ends', [HW_FILLER, '', mkLine(70), mkLine(70, ''), mkLine(70)].join('\n')],
    // No clause punctuation anywhere, so each line qualifies only via the
    // next-line-starts-lowercase leg: lines 1-3 qualify, the last line has no
    // successor to inspect and does not, so four lines make the run of three.
    ['lowercase continuation (no clause punctuation)', [HW_FILLER, '', mkLine(70, ''), mkLine(70, ''), mkLine(70, ''), mkLine(70, '')].join('\n')],
    ['band edge: exactly 60 columns', [mkLine(60, ''), mkLine(60), mkLine(60)].join('\n')],
    ['band edge: exactly 90 columns', [mkLine(90, ''), mkLine(90), mkLine(90)].join('\n')],
  ];
  for (const [name, text] of positives) {
    const hits = hwHits(AIDetector.analyzeText(text, HW_OPTION));
    assert.ok(hits.length >= 1, `${name}: expected a hard-wrap-artifact hit, got none`);
    assert.equal(hwHits(AIDetector.analyzeText(text)).length, 0,
      `${name}: same text with destination unset must stay silent`);
    for (const hit of hits) {
      assert.equal(hit.severity, 'low');
      assert.equal(AIDetector.SEVERITY_LABELS[hit.severity], 'P3');
      assert.match(hit.text, /^\d+ consecutive prose lines hard-wrapped at 60–90 columns$/);
      assert.ok(hit.text.length < 200, 'issue text stays under 200 chars');
    }
  }
});

test('#122: one issue per run, not per line', () => {
  // Two separate runs of distinct length each report their finding. Each run
  // opens with a line that ends mid-phrase (#570: an all-clause-ended run is
  // an intentional block and stays silent).
  const twoRuns = [mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70), '', mkLine(70, ''), mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(twoRuns, HW_OPTION)).length, 2,
    'a four-line run and a three-line run each report exactly once');
  const oneRun = [mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(oneRun, HW_OPTION)).length, 1,
    'a five-line run is one issue, not five');
});

test('#122: run minimum is three consecutive lines', () => {
  const twoLines = [HW_FILLER, '', mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(twoLines, HW_OPTION)).length, 0,
    'two qualifying lines must not fire');
  const threeLines = [HW_FILLER, '', mkLine(70, ''), mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(threeLines, HW_OPTION)).length, 1,
    'three qualifying lines must fire');
});

test('#122: terminal punctuation and width band break the run', () => {
  // Stage 2 initially pinned terminal-ended lines as run-breakers (Δ0 across
  // 756 corpus docs); #554/#572 moved ".", "?", and "!" to continue runs
  // mid-paragraph while ellipses stay terminal.
  const ellipsisBreak = [mkLine(70), 'a'.repeat(69) + '…', mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(ellipsisBreak, HW_OPTION)).length, 0,
    'an ellipsis ends a line, so the run splits below the minimum');
  const paragraphBlank = [mkLine(70), mkLine(70), '', mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(paragraphBlank, HW_OPTION)).length, 0,
    'a blank line breaks the run');
  for (const width of [45, 59]) {
    const shortLines = [mkLine(width), mkLine(width), mkLine(width)].join('\n');
    assert.equal(hwHits(AIDetector.analyzeText(shortLines, HW_OPTION)).length, 0,
      `lines of ${width} columns are below the 60-column band`);
  }
  const wideLines = [mkLine(91), mkLine(91), mkLine(91)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(wideLines, HW_OPTION)).length, 0,
    'lines of 91 columns are above the 90-column band');
  const capitalizedContinuation = [mkLine(70, ''), mkLine(70, ',', 'upper'), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(capitalizedContinuation, HW_OPTION)).length, 1,
    'an unpunctuated prose line before a capitalized continuation is mid-clause when the run has lowercase continuation (#574)');
});

test('#571: non-ASCII lowercase continuations count as mid-clause breaks', () => {
  // A continuation line is read by its first letter: any Unicode lowercase
  // letter marks the same mid-clause break as a-z. Each run below has no
  // clause punctuation at its line ends, so the first three lines qualify
  // only through the next line's lowercase start.
  const mkStart = (width, startWord) => {
    let line = startWord;
    while (line.length + 5 <= width - 8) line += ' word';
    return line + ' ' + 'x'.repeat(width - line.length - 1);
  };
  const runOf = (contStarts) => ['Opening', ...contStarts].map((w) => mkStart(70, w)).join('\n');
  const positives = [
    ['Latin-1 lowercase starts', ['était', 'über', 'ökonomisch']],
    ['Cyrillic lowercase starts', ['было', 'стало', 'около']],
    ['Greek lowercase starts', ['είναι', 'όμως', 'αυτό']],
  ];
  for (const [name, starts] of positives) {
    const text = runOf(starts);
    assert.equal(hwHits(AIDetector.analyzeText(text, HW_OPTION)).length, 1,
      `${name}: expected one hard-wrap-artifact hit`);
    assert.equal(hwHits(AIDetector.analyzeText(text)).length, 0,
      `${name}: same text with destination unset must stay silent`);
  }
  // An uppercase non-ASCII start is still a capital: not a continuation.
  const upper = runOf(['Über', 'Öl', 'Ära']);
  assert.equal(hwHits(AIDetector.analyzeText(upper, HW_OPTION)).length, 0,
    'an uppercase non-ASCII continuation is not a mid-clause break');
});

test('#571: astral-plane lowercase continuations count as mid-clause breaks', () => {
  // An astral letter is a UTF-16 surrogate pair: reading the continuation's
  // first code unit would hand the lowercase test a lone surrogate, which
  // never matches. Deseret small letters begin at U+10428, capitals at
  // U+10400.
  const mkStart = (width, startWord) => {
    let line = startWord;
    while (line.length + 5 <= width - 8) line += ' word';
    return line + ' ' + 'x'.repeat(width - line.length - 1);
  };
  const runOf = (contStarts) => ['Opening', ...contStarts].map((w) => mkStart(70, w)).join('\n');
  const lower = runOf(['𐐨𐐬𐐮', '𐐨𐐰𐐻', '𐐨𐐲𐐷']);
  assert.equal(hwHits(AIDetector.analyzeText(lower, HW_OPTION)).length, 1,
    'astral lowercase starts: expected one hard-wrap-artifact hit');
  assert.equal(hwHits(AIDetector.analyzeText(lower)).length, 0,
    'astral lowercase starts: destination unset must stay silent');
  const upper = runOf(['𐐀𐐬𐐮', '𐐀𐐰𐐻', '𐐀𐐲𐐷']);
  assert.equal(hwHits(AIDetector.analyzeText(upper, HW_OPTION)).length, 0,
    'an astral uppercase continuation is not a mid-clause break');
});

test('#570: clause-per-line blocks stay silent while ordinary wrapped prose still fires', () => {
  // Long-line verse: every line ends at a clause boundary, and the run's
  // continuation lines start lowercase, so no casing guard can see it.
  const verse = [
    'When evening settles on the harbour wall and gulls turn home across the bay,',
    'when lamps are lit along the quay and nets are hung to dry beside the door,',
    'when the last boat rounds the point with its catch and its tired crew,',
    'then the town breathes out, and every window holds a small and steady flame.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(verse, HW_OPTION)).length, 0,
    'long-line verse must not be reported as a wrapped paragraph');
  // A comma-ended postal address block: the same line-per-clause shape with
  // capitalized line starts.
  const address = [
    'Office of the Registrar, Department of Graduate Admissions and Student Records,',
    'Room 214, Second Floor, North Administration Building, University Campus West,',
    '1200 Old College Road, Post Office Box 4410, Riverside Station, Springfield,',
    'Hampden County, Massachusetts 01109, United States of America',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(address, HW_OPTION)).length, 0,
    'a comma-ended address block must not be reported');
  // The synthetic form of the same shape: a run whose every line ends in
  // clause punctuation, whatever the text says.
  const allClauseEnded = [mkLine(70), mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(allClauseEnded, HW_OPTION)).length, 0,
    'three clause-punctuation line ends with no mid-phrase line are excluded (#570)');
  // Controls: ordinary wrapped prose still fires, and so does a run that
  // carries clause punctuation on some lines but lands one line mid-phrase,
  // which is where a column wrap actually breaks.
  assert.ok(hwHits(AIDetector.analyzeText(wrapAt(HW_PROSE, 78), HW_OPTION)).length >= 1,
    'ordinary wrapped prose must still fire');
  const mixedEnds = [mkLine(70), mkLine(70, ''), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(mixedEnds, HW_OPTION)).length, 1,
    'a clause-ended run with one mid-phrase line still fires');
  // Destination alone arms the exclusion's silence too.
  assert.equal(hwHits(AIDetector.analyzeText(verse)).length, 0, 'verse with destination unset stays silent');
});

test('#122: gate — unset and unknown destinations stay silent', () => {
  // Stage 2: destination alone arms the scan. The old rendered-markdown and
  // CRLF silence assertions moved to the positives above — both now fire —
  // so what remains gated is an option that is absent or not exactly
  // 'literal-newlines'.
  const wrapped = wrapAt(HW_PROSE, 78);
  assert.equal(hwHits(AIDetector.analyzeText(wrapped)).length, 0, 'option unset');
  assert.equal(hwHits(AIDetector.analyzeText(wrapped, { destination: 'markdown' })).length, 0,
    'unknown destination value');
  assert.equal(hwHits(AIDetector.analyzeText(wrapped, { destination: '' })).length, 0,
    'empty destination value');
  assert.equal(
    hwHits(AIDetector.analyzeText(wrapped, { ...HW_OPTION, sourceMode: 'rendered-markdonw' })).length, 1,
    'an unknown source mode falls back to plain and still fires when armed',
  );
});

test('#122: destination stats mirror the sourceMode stats pattern', () => {
  const wrapped = wrapAt(HW_PROSE, 78);
  const armed = AIDetector.analyzeText(wrapped, HW_OPTION);
  assert.equal(armed.stats.destination, 'literal-newlines');
  assert.equal(armed.stats.destinationFallback, undefined);
  const unset = AIDetector.analyzeText(wrapped);
  assert.equal(unset.stats.destination, null);
  assert.equal(unset.stats.destinationFallback, undefined);
  const invalid = AIDetector.analyzeText(wrapped, { destination: 'html' });
  assert.equal(invalid.stats.destination, null);
  assert.equal(invalid.stats.destinationFallback, 'html');
  assert.equal(hwHits(invalid).length, 0, 'an invalid destination must not arm the scan');
  // The option lands on the early-return paths too, so every stats object
  // reports the same keys (see #234).
  assert.equal(AIDetector.analyzeText('', HW_OPTION).stats.destination, 'literal-newlines');
  assert.equal(AIDetector.analyzeText('Too short for scoring.', HW_OPTION).stats.destination, 'literal-newlines');
  assert.equal(AIDetector.analyzeText('word '.repeat(10001), HW_OPTION).stats.destination, 'literal-newlines');
});

test('#122: structural, coded, and quoted material never fires', () => {
  const wrapped = wrapAt(HW_PROSE, 72);
  const quoted = wrapped.split('\n').map((l) => `> ${l}`).join('\n');
  const listed = [`- ${wrapped.split('\n')[0]}`, ...wrapped.split('\n').slice(1).map((l) => `  ${l}`)].join('\n');
  const inlined = wrapped.split('\n').map((l) => `\`${l}\``).join('\n');
  const noFire = [
    ['fenced code', ['```', wrapped, '```'].join('\n')],
    ['inline code per line', inlined],
    ['blockquote', quoted],
    ['list with continuations', listed],
    ['headings', [mkLine(70), mkLine(70), mkLine(70)].map((l) => `## ${l}`).join('\n')],
    ['table rows', [mkLine(68), mkLine(68), mkLine(68)].map((l) => `| ${l} |`).join('\n')],
    ['thematic breaks', Array.from({ length: 3 }, () => '-'.repeat(70)).join('\n')],
    ['indented lines', [mkLine(68), mkLine(68), mkLine(68)].map((l) => `  ${l}`).join('\n')],
    ['trailing-two-space hard breaks', [mkLine(70), mkLine(70), mkLine(70)].map((l) => `${l}  `).join('\n')],
    ['backslash hard breaks', [mkLine(69), mkLine(69), mkLine(69)].map((l) => `${l}\\`).join('\n')],
    ['ignore region', ['<!-- avoid-ai-writing:ignore-start -->', wrapped, '<!-- avoid-ai-writing:ignore-end -->'].join('\n')],
    ['poetry / short lines', Array.from({ length: 4 }, () => mkLine(45)).join('\n')],
    ['wide editorial wrap', wrapAt(HW_PROSE, 95)],
  ];
  for (const [name, text] of noFire) {
    assert.equal(hwHits(AIDetector.analyzeText(text, HW_OPTION)).length, 0,
      `${name}: false positive with destination armed`);
  }
});

test('#122: hard-wrap-artifact does not change authorship outputs', () => {
  // Same shape as the #351 smart-punct contract: the style finding may appear,
  // but score, label, probabilities, highlight, and every other issue must be
  // byte-identical to the option-unset control.
  const wrapped = wrapAt(HW_PROSE, 78);
  const control = AIDetector.analyzeText(wrapped);
  const result = AIDetector.analyzeText(wrapped, HW_OPTION);
  assert.ok(hwHits(result).length >= 1, 'fixture must exercise the finding');
  assert.deepEqual(
    result.issues.filter((i) => i.type !== 'hard-wrap-artifact'),
    control.issues,
    'other findings must stay active'
  );
  for (const field of ['score', 'label', 'document_classification', 'confidence_category']) {
    assert.equal(result[field], control[field], `destination option changed ${field}`);
  }
  assert.deepEqual(result.class_probabilities, control.class_probabilities);
  assert.deepEqual(result.highlight_sentence_for_ai, control.highlight_sentence_for_ai);
});

// ── #122 Stage 1→2: maintainer-review fixtures ──────────────────────
// Written from the maintainer's Stage 1 coverage list. The two tests
// formerly marked EXPECT-RED (rendered-markdown source, CRLF input) are now
// green against the Stage 2 scan, and the Stage 2 decision round settled
// both open questions: front matter and HTML blocks are excluded in every
// source mode (scan-local), and terminal punctuation keeps resetting the
// run — the neutral alternative was measured across all 756 corpus
// documents (Δ0 fires, no recall lost or gained) and rejected. Corpus
// evidence behind each fixture is reported alongside the Stage 1
// measurement (scripts/hard-wrap-measure.js); fixtures stay synthetic so
// no fetched text enters the repository.

test('#122: destination arms the scan in rendered-markdown source mode', () => {
  const wrapped = wrapAt(HW_PROSE, 78);
  const armed = hwHits(AIDetector.analyzeText(wrapped, { ...HW_OPTION, sourceMode: 'rendered-markdown' }));
  assert.ok(armed.length >= 1,
    'destination-aware scan must run in rendered-markdown source too');
  assert.equal(
    hwHits(AIDetector.analyzeText(wrapped, { sourceMode: 'rendered-markdown' })).length, 0,
    'destination unset must stay silent in rendered-markdown',
  );
});

test('#122: CRLF input fires with the same runs as the LF twin', () => {
  const wrapped = wrapAt(HW_PROSE, 78);
  const lfTexts = hwHits(AIDetector.analyzeText(wrapped, HW_OPTION)).map((h) => h.text);
  assert.ok(lfTexts.length >= 1, 'fixture precondition: the LF twin must fire');
  const crlfTexts = hwHits(AIDetector.analyzeText(wrapped.replace(/\n/g, '\r\n'), HW_OPTION)).map((h) => h.text);
  assert.deepEqual(crlfTexts, lfTexts,
    'CRLF must count as a single line break and report the same runs as the LF twin');
});

test('#122: CRLF issues keep source offsets and LF/CRLF outputs stay identical', () => {
  // Offsets: issue indices already point into the un-normalized source — the
  // CRLF prefix below is 4 bytes longer than its LF twin (4 line breaks, one
  // CR each), and transition.index follows those bytes rather than a
  // normalized copy. This holds today; Stage 2 must not regress it.
  const prose = 'Moreover, the editor checked the original document before changing the published account for the morning edition.';
  const prefixLF = '---\ntitle: A fairly long title line that goes on and on for a while here\n---\n\n';
  const prefixCR = prefixLF.replace(/\n/g, '\r\n');
  const trLF = AIDetector.analyzeText(prefixLF + prose, HW_OPTION).issues.find((i) => i.type === 'transition');
  const trCR = AIDetector.analyzeText(prefixCR + prose, HW_OPTION).issues.find((i) => i.type === 'transition');
  assert.ok(trLF && trCR, 'fixture precondition: both twins must produce a transition issue');
  assert.equal(trLF.index, prefixLF.length, 'LF index points at the prose');
  assert.equal(trCR.index, prefixCR.length, 'CRLF index points at the prose in the CRLF source');

  // Parity: with the hard-wrap finding removed, LF and CRLF twins of the
  // same document are byte-identical — one CR per break changes nothing else.
  const strip = (r) => JSON.stringify({
    issues: r.issues.filter((i) => i.type !== 'hard-wrap-artifact'),
    score: r.score,
    label: r.label,
    document_classification: r.document_classification,
    confidence_category: r.confidence_category,
    class_probabilities: r.class_probabilities,
    highlight_sentence_for_ai: r.highlight_sentence_for_ai,
    unmapped: r.stats.unmappedHighlights,
    words: r.stats.wordCount,
  });
  const wrapped = wrapAt(HW_PROSE, 78);
  assert.equal(
    strip(AIDetector.analyzeText(wrapped, HW_OPTION)),
    strip(AIDetector.analyzeText(wrapped.replace(/\n/g, '\r\n'), HW_OPTION)),
    'non-issue outputs must be identical between the LF and CRLF twins',
  );
});

test('#122: a short final line does not disqualify the preceding run', () => {
  // A hard-wrapped paragraph normally ends ragged: the last line falls below
  // the 60-column band. The three wrapped lines before it still count.
  const ragged = [mkLine(70, ''), mkLine(70), mkLine(70), 'short tail here'].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(ragged, HW_OPTION)).length, 1,
    'three wrapped lines then a ragged short close still fires');
  const two = [mkLine(70), mkLine(70), 'short tail here'].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(two, HW_OPTION)).length, 0,
    'two wrapped lines plus a short close stays below the run minimum');
});

test('#122: mid-line sentence endings inside a paragraph do not break the run', () => {
  // Sentences that end WITHIN a line are ordinary wrapped prose — the
  // paragraph is one block, and the mid-clause lines around them still form
  // the run.
  const lines = [
    'The release pipeline now caches dependencies across every runner, so a cold build',
    'finishes in under four minutes. We measured the change over two weeks of merged pulls',
    'and saw no regression in flaky-test rates. The team will keep the cache warm nightly,',
    'walking the lockfile before the first developer pushes a commit each morning.',
  ];
  assert.ok(hwHits(AIDetector.analyzeText(lines.join('\n'), HW_OPTION)).length >= 1,
    'a paragraph with mid-line sentence endings must still fire');
});

// ── Exclusion shapes (#122) ──────────────────────────────────────────
// The four narrow exclusions from the Stage 1 review, each adversarially
// constructed: it fires unless the exclusion is actually in force (corpus
// evidence: scripts/hard-wrap-measure.js).
const stage1FrontMatter = [
  '---',
  'title: A fairly long title line that goes on and on and on for a while here',
  'description: Another longish metadata line that spans quite a few columns wide',
  'author: Someone With A Long Handle That Occupies Most Of This Metadata Line',
  'keywords: drafting, notes, review, measurements, destination, hard-wrap',
  '---',
].join('\n');

const stage1HtmlBlock = [
  '<div class="note">',
  'Some paragraph content inside an HTML block that is wrapped at eighty columns',
  'and it keeps going across another line to reach the wrapping column used here,',
  'then a third wrapped line keeps the mid-clause break visible in the raw source,',
  '</div>',
].join('\n');

const stage1UrlLines = [
  'Thanks for the detailed review of this patch series, see links:',
  '',
  'https://github.com/owner/repository-name/pull/12345#discussion_r12345678901234567890',
  'https://github.com/owner/repository-name/issues/9876543210#issuecomment-123456789012',
  'https://github.com/owner/repository-name/actions/runs/1234567890/job/09876543210987654',
  'https://github.com/owner/repository-name/discussions/1234#discussion-98765432109876543210',
].join('\n');

const stage1Signature = [
  'Best regards,',
  'Alice Example-Albertstein, Senior Staff Engineer of Platform Reliability Engineering,',
  'You can reach me any weekday at alice.example-albertstein@example-company-name.com',
  'for questions about the runner cache or the rollout schedule from last week.',
].join('\n');

const stage1SentenceEndings = [
  'The release pipeline now caches dependencies across every runner, so a cold build',
  'finishes in under four minutes. We measured the change over two weeks of merged pulls',
  'and saw no regression in flaky-test rates. The team will keep the cache warm nightly,',
  'walking the lockfile before the first developer pushes a commit each morning.',
].join('\n');

// Must-preserve with the option armed, in plain source. Every exclusion
// here is computed inside the armed scan and is mode-independent; the
// rendered-markdown twins of the two shape exclusions are asserted in the
// dedicated test below.
const stage1MustPreserve = [
  ['URL-only lines', stage1UrlLines],
  ['signature block', stage1Signature],
  ['ignore region', ['<!-- avoid-ai-writing:ignore-start -->', wrapAt(HW_PROSE, 72), '<!-- avoid-ai-writing:ignore-end -->'].join('\n')],
  ['headings', Array.from({ length: 3 }, (_, i) => `## ${mkLine(66)} ${i}`).join('\n')],
  ['list continuations', [`- ${mkLine(66)}`, `  ${mkLine(68)}`, `  ${mkLine(68)}`].join('\n')],
  ['poetry / intentional line breaks', ['The fog comes', 'on little cat feet.', 'It sits looking', 'over harbor and city'].join('\n')],
  ['one sentence per line', Array.from({ length: 4 }, () => 'The release ran cleanly after the cache primed itself overnight.').join('\n')],
  // Stage 2 decision: excluded in every source mode (both were EXPECT-RED
  // in Stage 1, then held pending maintainer confirmation).
  ['front matter', stage1FrontMatter],
  ['HTML block', stage1HtmlBlock],
];

for (const [shape, text] of stage1MustPreserve) {
  test(`#122: shape exclusion preserves non-wrapping — ${shape}`, () => {
    assert.equal(hwHits(AIDetector.analyzeText(text, HW_OPTION)).length, 0,
      `${shape}: false positive with destination armed`);
  });
}

test('#122: front matter and HTML blocks are excluded in every source mode', () => {
  // Stage 2 maintainer decision: both shape exclusions run in plain and
  // rendered-markdown alike. In rendered source the pipeline's
  // maskRenderedMarkdown blanks front matter and the scan's tag-pair rule
  // skips raw HTML; in plain source the scan applies both rules itself,
  // computed from its own lines so no other check's masking changes. Both
  // shapes also sit in the must-preserve loop above (plain), and the two
  // former plain-mode firing fixtures were retired with the confirmation.
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const [shape, text] of [['front matter', stage1FrontMatter], ['HTML block', stage1HtmlBlock]]) {
      assert.equal(
        hwHits(AIDetector.analyzeText(text, { ...HW_OPTION, sourceMode })).length, 0,
        `${shape}: excluded in ${sourceMode} source`,
      );
    }
    // Fail open: an unclosed block tag must not swallow the document — the
    // interior scans normally and still fires.
    const unclosed = [
      '<div class="note">',
      'Some paragraph content inside an HTML block that is wrapped at eighty columns',
      'and it keeps going across another line to reach the wrapping column used here,',
      'then a third wrapped line keeps the mid-clause break visible in the raw source,',
      'and a fourth line finishes the wrapped block before any closing tag arrives now,',
      'because the author never closed the element in the source document at all here',
    ].join('\n');
    assert.ok(
      hwHits(AIDetector.analyzeText(unclosed, { ...HW_OPTION, sourceMode })).length >= 1,
      `an unclosed HTML block fails open to scanning in ${sourceMode}`,
    );
    // Prose after the closing tag is outside the block and still fires.
    const afterBlock = [stage1HtmlBlock, '', stage1SentenceEndings].join('\n');
    assert.ok(
      hwHits(AIDetector.analyzeText(afterBlock, { ...HW_OPTION, sourceMode })).length >= 1,
      `prose after an HTML block still fires in ${sourceMode}`,
    );
  }
});

test('#122: exclusion boundaries — each leg is required', () => {
  const wrapped = wrapAt(HW_PROSE, 72);
  // Prose before a sign-off still fires: the exclusion is terminal only.
  assert.ok(
    hwHits(AIDetector.analyzeText([wrapped, '', stage1Signature].join('\n'), HW_OPTION)).length >= 1,
    'prose before a sign-off block still fires',
  );
  // A paragraph that merely opens with a sign-off phrase but carries no
  // contact address inside eight lines is ordinary prose.
  const noContact = [
    'Thanks again for the detailed review of the patch series from all of us here,',
    'the cache priming job now walks the lockfile before any developer pushes a commit',
    'and the nightly schedule keeps every pinned artifact warm for the smallest runner pool,',
    'so a cold build finishes in under four minutes on the instance size we picked today.',
  ].join('\n');
  assert.ok(
    hwHits(AIDetector.analyzeText(noContact, HW_OPTION)).length >= 1,
    'a sign-off opener without a contact line does not exclude the paragraph',
  );
  // A URL inside a sentence leaves the line prose: only whole-line URIs
  // are structural.
  const urlInSentence = [
    'The patch review moved to the thread at https://github.com/owner/repo/pull/12345',
    'where the maintainer answered every question about the cache invalidation logic,',
    'and the follow-up commits landed after the discussion settled on Tuesday morning,',
    'with the final rebase happening before the release window closed for the week.',
  ].join('\n');
  assert.ok(
    hwHits(AIDetector.analyzeText(urlInSentence, HW_OPTION)).length >= 1,
    'a URL inside a sentence does not make the line structural',
  );
  // Front matter, leg by leg: a pair of `---` rules around ordinary prose
  // is not front matter (the YAML-key leg), and a `---` that never closes
  // is not front matter (the closing-delimiter leg) — both must scan.
  const rulesAroundProse = [
    '---',
    'The release pipeline now caches dependencies across every runner, so a cold build',
    'finishes in under four minutes across the smallest instance size we picked today,',
    'and the measured change over two weeks showed no regression in flaky-test rates,',
    'which was the risk we cared about most when approving the rollout last week now',
    '---',
  ].join('\n');
  assert.ok(
    hwHits(AIDetector.analyzeText(rulesAroundProse, HW_OPTION)).length >= 1,
    'a pair of thematic breaks around prose is not front matter and still scans',
  );
  const unclosedFrontMatter = [
    '---',
    'title: A fairly long title line that goes on and on and on for a while here',
    'description: Another longish metadata line that spans quite a few columns wide',
    'author: Someone With A Long Handle That Occupies Most Of This Metadata Line',
    'The release pipeline now caches dependencies across every runner, so a cold build',
    'finishes in under four minutes across the smallest instance size we picked today,',
    'and the measured change over two weeks showed no regression in flaky-test rates,',
    'which was the risk we cared about most when approving the rollout last week now',
  ].join('\n');
  assert.ok(
    hwHits(AIDetector.analyzeText(unclosedFrontMatter, HW_OPTION)).length >= 1,
    'front matter without a closing delimiter fails open to scanning',
  );
});

test('#122: score weight is zero and length gate requires three lines', () => {
  const wrapped = wrapAt(HW_PROSE, 78);
  const armed = AIDetector.analyzeText(wrapped, HW_OPTION);
  const control = AIDetector.analyzeText(wrapped);
  const hit = hwHits(armed)[0];
  assert.ok(hit, 'fixture precondition: the finding must exist');
  assert.equal(hit.severity, 'low');
  assert.equal(AIDetector.SEVERITY_LABELS[hit.severity], 'P3');
  assert.equal(armed.score, control.score, 'style-only finding must not move the score');
  assert.equal(armed.document_classification, control.document_classification);
  assert.deepEqual(armed.highlight_sentence_for_ai, control.highlight_sentence_for_ai,
    'the finding is never a highlight');
  assert.ok(hit.suggestion && hit.suggestion.includes('Style-only'),
    'the issue text must say it is not evidence of AI authorship');
  // Gate order: below the ten-word minimum the scan never runs, armed or not.
  const tiny = Array(3).fill('counterrevolutionarinesses counterrevolutionarinesses counterrevolutionarinesses,').join('\n');
  const short = AIDetector.analyzeText(tiny, HW_OPTION);
  assert.ok(short.tooShort, 'fixture precondition: three long words are nine words');
  assert.equal(hwHits(short).length, 0, 'the length gate outranks the hard-wrap scan');
});

test('#122: destination stats reach every return path for rendered-markdown and CRLF inputs', () => {
  // Every `stats:` literal in patterns.js must echo destination the same way
  // it echoes sourceMode (#234 class): five paths — empty, too-short,
  // too-long, unsegmented-script, full scan — each under the option sets the
  // Stage 1 review called out.
  const optionSets = [
    ['rendered-markdown armed', { destination: 'literal-newlines', sourceMode: 'rendered-markdown' }],
    ['plain + CRLF armed', { destination: 'literal-newlines' }],
    ['rendered-markdown + CRLF armed', { destination: 'literal-newlines', sourceMode: 'rendered-markdown' }],
  ];
  const paths = [
    ['empty', '', 'tooShort'],
    ['whitespace only', ' \n  ', 'tooShort'],
    ['too short', 'Too short for scoring.', 'tooShort'],
    ['too long', 'word '.repeat(10001), 'tooLong'],
    ['unsegmented script', '你好世界'.repeat(40), 'unsupportedScript'],
    ['full scan (CRLF body)', wrapAt(HW_PROSE, 78).replace(/\n/g, '\r\n'), null],
  ];
  for (const [optName, opts] of optionSets) {
    for (const [pathName, text, flag] of paths) {
      const label = `${optName} / ${pathName}`;
      const result = AIDetector.analyzeText(text, opts);
      assert.equal(result.stats.destination, 'literal-newlines', `${label}: stats.destination`);
      assert.equal(result.stats.destinationFallback, undefined, `${label}: stats.destinationFallback`);
      assert.equal(result.stats.sourceMode, opts.sourceMode || 'plain', `${label}: stats.sourceMode`);
      assert.equal(result.stats.sourceModeFallback, undefined, `${label}: stats.sourceModeFallback`);
      if (flag) assert.equal(result[flag], true, `${label}: expected the ${flag} return path`);
      else assert.ok(!result.tooShort && !result.tooLong && !result.unsupportedScript, `${label}: expected the full-scan path`);
    }
  }
  // The two fallbacks are independent: an invalid destination must not
  // disturb sourceMode reporting, and a typo'd source mode must not
  // disarm a valid destination.
  const badDestination = AIDetector.analyzeText(wrapAt(HW_PROSE, 78), {
    destination: 'html',
    sourceMode: 'rendered-markdown',
  });
  assert.equal(badDestination.stats.destination, null);
  assert.equal(badDestination.stats.destinationFallback, 'html');
  assert.equal(badDestination.stats.sourceMode, 'rendered-markdown');
  assert.equal(badDestination.stats.sourceModeFallback, undefined);
  assert.equal(hwHits(badDestination).length, 0, 'an invalid destination must not arm the scan');
  const typoSourceMode = AIDetector.analyzeText(wrapAt(HW_PROSE, 78), {
    destination: 'literal-newlines',
    sourceMode: 'rendered-markdonw',
  });
  assert.equal(typoSourceMode.stats.sourceMode, 'plain');
  assert.equal(typoSourceMode.stats.sourceModeFallback, 'rendered-markdonw');
  assert.equal(typoSourceMode.stats.destination, 'literal-newlines');
  // Twins expose identical stats key sets: no path may forget a field when
  // the line endings or the source mode change.
  const wrapped = wrapAt(HW_PROSE, 78);
  const lf = AIDetector.analyzeText(wrapped, HW_OPTION);
  const crlf = AIDetector.analyzeText(wrapped.replace(/\n/g, '\r\n'), HW_OPTION);
  assert.deepEqual(Object.keys(crlf.stats).sort(), Object.keys(lf.stats).sort(), 'LF vs CRLF stats keys');
  const rendered = AIDetector.analyzeText(wrapped, { ...HW_OPTION, sourceMode: 'rendered-markdown' });
  assert.deepEqual(Object.keys(rendered.stats).sort(), Object.keys(lf.stats).sort(), 'plain vs rendered stats keys');
});

test('#122: non-issue outputs are identical with destination enabled vs disabled', () => {
  // The option may add the style finding and echo itself in stats.destination
  // (asserted elsewhere); everything else — issues, score, label,
  // classification, probabilities, highlights, counts — must be byte-identical
  // for every shape, including the ones where the finding fires.
  const strip = (r) => JSON.stringify({
    issues: r.issues.filter((i) => i.type !== 'hard-wrap-artifact'),
    score: r.score,
    label: r.label,
    document_classification: r.document_classification,
    confidence_category: r.confidence_category,
    class_probabilities: r.class_probabilities,
    highlight_sentence_for_ai: r.highlight_sentence_for_ai,
    unmapped: r.stats.unmappedHighlights,
    words: r.stats.wordCount,
  });
  const wrapped = wrapAt(HW_PROSE, 78);
  const docs = {
    'editorial wrap (fires)': wrapped,
    'CRLF wrap': wrapped.replace(/\n/g, '\r\n'),
    'front matter': stage1FrontMatter,
    'HTML block': stage1HtmlBlock,
    'URL-only lines': stage1UrlLines,
    'signature block': stage1Signature,
    'sentence endings (fires)': stage1SentenceEndings,
    'poetry': stage1MustPreserve[5][1],
    'one sentence per line': stage1MustPreserve[6][1],
    'short final line (fires)': [mkLine(70), mkLine(70), mkLine(70), 'short tail here'].join('\n'),
  };
  for (const [name, text] of Object.entries(docs)) {
    assert.equal(strip(AIDetector.analyzeText(text, HW_OPTION)), strip(AIDetector.analyzeText(text)),
      `${name}: destination option changed a non-issue output`);
  }
});

test('#122: URI-only lines exclude link lists with linear ReDoS-safe parsing', () => {
  // Single valid URIs
  const schemes = [
    'https://example.com/path?query=1#frag',
    'http://example.com/path',
    'mailto:dev@example.com',
    'www.example.com/subpage',
    'HTTPS://EXAMPLE.COM/UPPERCASE',
  ];
  for (const uri of schemes) {
    const hits = hwHits(AIDetector.analyzeText([HW_FILLER, '', uri].join('\n'), HW_OPTION));
    assert.equal(hits.length, 0, `single valid URI ${uri} must not fire`);
  }

  // Multiple valid URIs on a line separated by spaces or tabs
  const multi = '   https://example.com/1   mailto:user@domain.org \t www.example.org/3   ';
  assert.equal(hwHits(AIDetector.analyzeText([HW_FILLER, '', multi].join('\n'), HW_OPTION)).length, 0);

  // URI embedded in ordinary prose is NOT a URI-only line; wrapped prose containing a URL still fires
  const wrappedWithUri = [
    'The patch documentation was published on the developer portal at https://example.com',
    'and the follow-up commits landed cleanly across every packaging runner overnight,',
    'with the full verification pipeline finishing in under five minutes on Tuesday morning,',
    'so that no developer encountered broken dependencies during the staging deployment.',
  ].join('\n');
  assert.ok(hwHits(AIDetector.analyzeText(wrappedWithUri, HW_OPTION)).length >= 1,
    'prose containing a URI is not a URI-only line and must fire');

  // Invalid or malformed tokens make the line non-URI-only
  const mixedLine = 'https://example.com not-a-valid-uri-token';
  const threeLinesWithMixed = [mkLine(70), mkLine(70), mixedLine].join('\n');
  // mixedLine is not excluded as URI-only (it is treated as non-structural content)

  // Adversarial repeated URI prefixes followed by invalid suffix must finish quickly without ReDoS
  const adversarialPrefix = Array.from({ length: 50 }, () => 'https://a').join(' ') + ' !';
  const adversarialDoc = [HW_FILLER, '', adversarialPrefix].join('\n');
  const start = Date.now();
  const res = AIDetector.analyzeText(adversarialDoc, HW_OPTION);
  const elapsed = Date.now() - start;
  assert.equal(hwHits(res).length, 0);
  assert.ok(elapsed < 2000, `adversarial URI scan took ${elapsed}ms, expected < 2000ms`);
});

test('#122: distinct equal-length runs preserve separate findings with accurate source locations', () => {
  const p1 = [mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70)].join('\n');
  const p2 = [mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70)].join('\n');

  for (const [name, sep] of [['LF', '\n'], ['CRLF', '\r\n'], ['lone CR', '\r']]) {
    const text = [p1.split('\n').join(sep), '', p2.split('\n').join(sep)].join(sep);
    const result = AIDetector.analyzeText(text, HW_OPTION);
    const hits = hwHits(result);

    assert.equal(hits.length, 2, `${name}: two equal-length paragraphs must both be reported`);
    assert.equal(hits[0].text, '4 consecutive prose lines hard-wrapped at 60–90 columns');
    assert.equal(hits[1].text, '4 consecutive prose lines hard-wrapped at 60–90 columns');

    assert.ok(Number.isInteger(hits[0].index), `${name}: first hit must have integer index`);
    assert.ok(Number.isInteger(hits[1].index), `${name}: second hit must have integer index`);
    assert.notEqual(hits[0].index, hits[1].index, `${name}: indices must be distinct`);

    // Verify source slices at indices reproduce line starts
    assert.equal(text.slice(hits[0].index, hits[0].index + 4), 'word', `${name}: hit 0 points to start of p1`);
    assert.equal(text.slice(hits[1].index, hits[1].index + 4), 'word', `${name}: hit 1 points to start of p2`);
  }

  // Non-hard-wrap deduplication: two identical findings in the same document remain deduplicated
  const repeatedIssuesDoc = [
    'We delve into the multifaceted aspects of this ecosystem.',
    'Later in the document, we delve into the multifaceted aspects again.',
  ].join('\n');
  const resRepeated = AIDetector.analyzeText(repeatedIssuesDoc);
  const delveHits = resRepeated.issues.filter((i) => i.type === 'tier1' && i.text === 'delve');
  assert.equal(delveHits.length, 1, 'standard issue dedup by type:text is unchanged');
});

test('#122: blockquote boundaries prevent bridging separate prose runs', () => {
  const l1 = 'this is an introductory paragraph that is written to test hard-wrapping behavior,';
  const l2 = 'and it continues on this second line without any punctuation right here';
  const bq = '> This is a quoted blockquote line that should be separate from the text above';
  const l3 = 'and this is a following line that also has enough characters to be in range,';
  const l4 = 'along with another line so the run reaches three qualifying prose lines.';

  // Neither side has >= 3 qualifying lines on its own:
  // l1 (clause end) + l2 (mid-clause) = 2 lines
  // l3 (clause end) + l4 (terminal period) = 1 qualifying line
  // If joined, l1+l2+l3 = 3 lines and would fire falsely.
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const [name, sep] of [['LF', '\n'], ['CRLF', '\r\n'], ['lone CR', '\r']]) {
      const text = [l1, l2, bq, l3, l4].join(sep);
      const res = AIDetector.analyzeText(text, { ...HW_OPTION, sourceMode });
      assert.equal(hwHits(res).length, 0, `${sourceMode} ${name}: blockquote must prevent bridging`);
    }
  }

  // Multiple blockquotes between prose regions
  const multiBq = [l1, l2, bq, '> second blockquote line', bq, l3, l4].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(multiBq, HW_OPTION)).length, 0, 'multiple blockquotes do not bridge');

  // A qualifying run entirely before a blockquote still fires normally
  const pQualifying = [mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70)].join('\n');
  const textBefore = [pQualifying, bq, l1].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(textBefore, HW_OPTION)).length, 1, 'run before blockquote still fires');

  // A qualifying run entirely after a blockquote still fires normally
  const textAfter = [l1, bq, pQualifying].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(textAfter, HW_OPTION)).length, 1, 'run after blockquote still fires');
});

test('#122: nested HTML blocks and quoted attributes are safely excluded', () => {
  // Quoted > inside single- and double-quoted attributes
  const doubleQuotedAttr = [
    '<div data-condition="x > y" class="wrapper">',
    mkLine(70),
    mkLine(70, ''),
    mkLine(70),
    '</div>',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(doubleQuotedAttr, HW_OPTION)).length, 0, 'double-quoted > in attribute');

  const singleQuotedAttr = [
    "<section data-expr='a > b'>",
    mkLine(70),
    mkLine(70, ''),
    mkLine(70),
    '</section>',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(singleQuotedAttr, HW_OPTION)).length, 0, 'single-quoted > in attribute');

  // Nested same-name elements: outer element does not close prematurely at inner closing tag
  const nestedSame = [
    '<section class="outer">',
    '<section class="inner">',
    'inner content here',
    '</section>',
    mkLine(70),
    mkLine(70, ''),
    mkLine(70),
    '</section>',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(nestedSame, HW_OPTION)).length, 0, 'nested same-name elements excluded');

  // Different nested elements
  const nestedDiff = [
    '<article>',
    '<div>',
    mkLine(70),
    mkLine(70, ''),
    mkLine(70),
    '</div>',
    '</article>',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(nestedDiff, HW_OPTION)).length, 0, 'different nested elements excluded');

  // Multiple independent HTML blocks
  const multiBlocks = [
    '<div>', mkLine(70), mkLine(70), '</div>',
    '<div>', mkLine(70), mkLine(70), '</div>',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(multiBlocks, HW_OPTION)).length, 0, 'multiple independent blocks');

  // Ordinary prose surrounding HTML blocks still fires
  const proseAround = [
    mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70),
    '<div>', 'inner code block', '</div>',
    mkLine(70, ''), mkLine(70), mkLine(70), mkLine(70),
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(proseAround, HW_OPTION)).length, 2, 'prose surrounding HTML blocks fires');

  // Content beyond 100-line bound fails open
  const longBlock = [
    '<div>',
    ...Array.from({ length: 105 }, (_, i) => (i === 50 ? mkLine(70, '') : mkLine(70))),
    '</div>',
  ].join('\n');
  assert.ok(hwHits(AIDetector.analyzeText(longBlock, HW_OPTION)).length >= 1, 'unclosed/long block fails open');
});

test('#122: abbreviation-aware terminal punctuation does not sever runs on e.g. or i.e.', () => {
  // e.g. followed by lowercase continuation
  const egRun = [
    'The release pipeline supports multiple packaging targets for distribution, e.g.',
    'packages built for debian or ubuntu need specific architecture declarations,',
    'while artifacts built for alpine require musl compatibility flags set properly,',
    'and container images must specify the multi-arch manifest list explicitly.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(egRun, HW_OPTION)).length, 1, 'e.g. lowercase continuation qualifies');

  // i.e. followed by lowercase continuation
  const ieRun = [
    'The deployment cluster requires strict network ingress rules configured, i.e.',
    'security group definitions must restrict access to authorized subnet ranges,',
    'while internal routing tables isolate production traffic from testing clusters,',
    'and gateway proxies monitor TLS certificate renewals on an automated schedule.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(ieRun, HW_OPTION)).length, 1, 'i.e. lowercase continuation qualifies');

  // etc. in continuation context
  const etcRun = [
    'The package inventory tracks build dependencies like compiler headers, etc.',
    'libraries compiled with position independent code flags enabled everywhere,',
    'runtime archives bundled for deployment across diverse operating platforms,',
    'and debug symbols stripped before uploading final releases to storage buckets.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(etcRun, HW_OPTION)).length, 1, 'etc. lowercase continuation qualifies');

  // Abbreviations followed by genuine sentence endings (uppercase) must reset the run
  const egSentenceEnd = [
    'The release pipeline supports multiple packaging targets for distribution, e.g.',
    'Packages built for debian or ubuntu need specific architecture declarations,',
    'while artifacts built for alpine require musl compatibility flags set properly.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(egSentenceEnd, HW_OPTION)).length, 0, 'e.g. uppercase continuation resets');

  // Terminal punctuation that always closes a run (ellipses) still terminates runs (#572)
  const ellipsisBreak = [mkLine(70), 'a'.repeat(69) + '…', mkLine(70), mkLine(70)].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(ellipsisBreak, HW_OPTION)).length, 0, 'ellipsis terminates run');
});

test('#122: sign-off exclusion distinguishes email signatures from ordinary prose', () => {
  // 1. Wrapped prose beginning with 'Thanks again for...' and containing an email address
  const thanksProse = [
    'Thanks again for helping us investigate this critical performance bottleneck,',
    'because we are actively deploying the new caching middleware to each region',
    'and you can reach our escalation team at support@example.com for any questions,',
    'which ensures our infrastructure team responds promptly to all reported incidents.',
  ].join('\n');
  assert.equal(
    hwHits(AIDetector.analyzeText(thanksProse, HW_OPTION)).length,
    1,
    'wrapped prose beginning "Thanks again for..." and containing an email must still fire',
  );

  // 2. Wrapped prose beginning with 'Regards to...' and containing an email address
  const regardsProse = [
    'Regards to the entire engineering team following our extensive review today,',
    'as we finalize the architectural specifications for the distributed storage',
    'and feel free to email our coordinator at admin@example.com with extra notes,',
    'so that all requirements are fully documented before the planning milestone.',
  ].join('\n');
  assert.equal(
    hwHits(AIDetector.analyzeText(regardsProse, HW_OPTION)).length,
    1,
    'wrapped prose beginning "Regards to..." and containing an email must still fire',
  );

  // 3. Original regression scenario: prose beginning with 'Best regards from the whole platform team...'
  // containing an email address later in the paragraph is not mistaken for a standalone sign-off
  const bestRegardsProse = [
    'Best regards from the whole platform team after this long review thread here,',
    'Alice Example-Albertstein, Senior Staff Engineer of Platform Reliability Engineering,',
    'You can reach me any weekday at alice.example-albertstein@example-company-name.com',
    'for questions about the runner cache or the rollout schedule from last week.',
  ].join('\n');
  assert.equal(
    hwHits(AIDetector.analyzeText(bestRegardsProse, HW_OPTION)).length,
    1,
    'prose beginning "Best regards from..." and containing an email must still fire',
  );

  // 4. Genuine standalone sign-off followed by a name/title and email remains excluded
  const standaloneSignature = [
    'Best regards,',
    'Jane Doe, Principal Systems Architect of Infrastructure Operations,',
    'You can reach me at jane.doe@example.com for questions about the migration,',
    'and our team will be monitoring the service status dashboard throughout today.',
  ].join('\n');
  assert.equal(
    hwHits(AIDetector.analyzeText(standaloneSignature, HW_OPTION)).length,
    0,
    'standalone "Best regards," followed by name and email remains excluded',
  );

  // 4. Standalone sign-off without an email does NOT exclude the paragraph if it forms a wrapped run
  const standaloneNoEmail = [
    'Best regards,',
    mkLine(70, ''),
    mkLine(70),
    mkLine(70),
  ].join('\n');
  // 'Best regards,' is short (<60 cols) so it breaks, but the subsequent 3 wrapped lines fire
  assert.equal(
    hwHits(AIDetector.analyzeText(standaloneNoEmail, HW_OPTION)).length,
    1,
    'standalone sign-off without an email does not exclude subsequent wrapped lines',
  );
});

test('#122: maintainer regression — period-ended line inside a continuing paragraph continues the run', () => {
  // Six-line wrapped paragraph where line 3 ends in a period near margin column.
  // The run must not flush early and must report exactly one finding.
  const sixLines = [
    'This is the first line of a long paragraph that has been wrapped to test the',
    'hard-wrap artifact detector implementation and ensure that sentences that span',
    'multiple lines are tracked properly. Here is a sentence starting right here and',
    'continuing onto the next line to demonstrate the maintainer regression where a',
    'period appears mid-paragraph at the end of a line near margin columns and should',
    'not prematurely flush the run before the paragraph actually concludes cleanly.',
  ].join('\n');
  const hits = hwHits(AIDetector.analyzeText(sixLines, HW_OPTION));
  assert.equal(hits.length, 1, 'must report exactly one finding for the six-line wrapped paragraph');
  assert.equal(hits[0].text, '5 consecutive prose lines hard-wrapped at 60–90 columns');
});

test('#122: period-ended continuation near paragraph beginning', () => {
  // Line 1 ends in a period, followed by lines 2 and 3 continuing the paragraph with mid-clause breaks.
  const earlyPeriod = [
    'The team completed the urgent audit of the authentication and billing subsystem.',
    'We tracked down the concurrency bottleneck in the distributed session cache,',
    'and verified that database connections remain healthy under sustained traffic,',
    'which gives us confidence to proceed with the planned production rollout today.',
  ].join('\n');
  const hits = hwHits(AIDetector.analyzeText(earlyPeriod, HW_OPTION));
  assert.equal(hits.length, 1, 'period on line 1 continues into paragraph and flags');
});

test('#122: ordinary one-sentence-per-line prose remains clean', () => {
  // Each line is a complete sentence ending in a period with no mid-clause breaks.
  const ospl = [
    'This is the first sentence written on its own line and ending in a period.',
    'Here is the second sentence written on its own line and ending in a period.',
    'Then comes a third sentence also on its own line and ending with a period.',
    'Finally a fourth sentence completes this paragraph on its own line here.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(ospl, HW_OPTION)).length, 0,
    'one-sentence-per-line prose without mid-clause breaks must not fire');
});

test('#122: paragraph-final period does not bridge across blank lines or structural boundaries', () => {
  // Two separate 2-line paragraphs ending in periods: neither alone reaches 3 lines,
  // and the blank line must prevent bridging.
  const twoShortParagraphs = [
    'This is the first short line of prose wrapped across the column boundary,',
    'and this is the second line of the paragraph which concludes with a period.',
    '',
    'Here begins another paragraph that also wraps across two lines in the band,',
    'and ends with another period without sufficient length to form a run alone.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(twoShortParagraphs, HW_OPTION)).length, 0,
    'paragraph-final period cannot bridge across a blank line');

  // Period before a Markdown heading
  const beforeHeading = [
    'This is a wrapped prose line that precedes the final sentence of this block,',
    'and finishes with a period right before the next section header begins.',
    '## Next Section',
    'Here is a continuation line that should never be bridged to the previous block,',
    'because the structural heading clearly separates the two prose sections.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(beforeHeading, HW_OPTION)).length, 0,
    'paragraph-final period cannot bridge across a heading');
});

test('#122/#572: ellipses terminate runs while mid-paragraph ? and ! continue them', () => {
  const exclRun = [
    'packages built for debian or ubuntu need specific architecture declarations,',
    'This is a sentence ending with an exclamation mark at margin column!',
    'while artifacts built for alpine require musl compatibility flags set properly,',
    'and container images must specify the multi-arch manifest list explicitly.',
  ].join('\n');
  const exclHits = hwHits(AIDetector.analyzeText(exclRun, HW_OPTION));
  assert.equal(exclHits.length, 1, '! continues run mid-paragraph');
  assert.equal(exclHits[0].text, '3 consecutive prose lines hard-wrapped at 60–90 columns');

  const questRun = [
    'packages built for debian or ubuntu need specific architecture declarations,',
    'Why is this sentence ending with a question mark at margin column?',
    'while artifacts built for alpine require musl compatibility flags set properly,',
    'and container images must specify the multi-arch manifest list explicitly.',
  ].join('\n');
  const questHits = hwHits(AIDetector.analyzeText(questRun, HW_OPTION));
  assert.equal(questHits.length, 1, '? continues run mid-paragraph');
  assert.equal(questHits[0].text, '3 consecutive prose lines hard-wrapped at 60–90 columns');

  const ellipsisRun = [
    'packages built for debian or ubuntu need specific architecture declarations,',
    'This is a sentence ending with an ellipsis character at margin column…',
    'while artifacts built for alpine require musl compatibility flags set properly,',
    'and container images must specify the multi-arch manifest list explicitly.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(ellipsisRun, HW_OPTION)).length, 0, '… terminates run');

  const tripleDotsRun = [
    'packages built for debian or ubuntu need specific architecture declarations,',
    'This is a sentence ending with three literal dots at margin column...',
    'while artifacts built for alpine require musl compatibility flags set properly,',
    'and container images must specify the multi-arch manifest list explicitly.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(tripleDotsRun, HW_OPTION)).length, 0, '... terminates run');

  for (const [label, ending] of [
    ['...?', 'at margin column...?'],
    ['...!', 'at margin column...!'],
    ['...?"', 'at margin "column...?"'],
    ['…?', 'at margin column…?'],
    ['…!', 'at margin column…!'],
    ['…!"', 'at margin "column…!"'],
    ['…"', 'at margin "column…"'],
  ]) {
    const suffixedEllipsisRun = [
      'packages built for debian or ubuntu need specific architecture declarations,',
      `This is a sentence ending with a suffixed ellipsis ${ending}`,
      'while artifacts built for alpine require musl compatibility flags set properly,',
      'and container images must specify the multi-arch manifest list explicitly.',
    ].join('\n');
    assert.equal(hwHits(AIDetector.analyzeText(suffixedEllipsisRun, HW_OPTION)).length, 0,
      `${label} terminates run`);
  }
});

test('#572: mid-paragraph ? and ! continue wrapped runs while one-sentence-per-line stays clean', () => {
  const issueParagraph = [
    'The scheduler picks the next job from the queue and hands it to a worker that',
    'has spare capacity, then waits for the acknowledgement before it moves on to',
    'the next entry in the list. Do workers that miss the deadline get marked slow?',
    'A slow worker still receives jobs, but only after every healthy worker in the',
    'pool has been offered the job first, which keeps the tail latency down when a',
    'single machine starts to struggle under load from an unrelated noisy tenant.',
  ].join('\n');
  const qHits = hwHits(AIDetector.analyzeText(issueParagraph, HW_OPTION));
  assert.equal(qHits.length, 1, 'issue #572 paragraph with mid-paragraph ? must fire');
  assert.equal(qHits[0].text, '5 consecutive prose lines hard-wrapped at 60–90 columns');

  const exclParagraph = issueParagraph.replace('get marked slow?', 'get marked slow!');
  const eHits = hwHits(AIDetector.analyzeText(exclParagraph, HW_OPTION));
  assert.equal(eHits.length, 1, 'paragraph with mid-paragraph ! must fire');
  assert.equal(eHits[0].text, '5 consecutive prose lines hard-wrapped at 60–90 columns');

  for (const [label, ending] of [
    ['closing quote ?', 'get marked "slow?"'],
    ['closing paren ?', 'get marked (slow?)'],
    ['interrobang ?!', 'get marked slow?!'],
  ]) {
    const variant = issueParagraph.replace('get marked slow?', ending);
    const vHits = hwHits(AIDetector.analyzeText(variant, HW_OPTION));
    assert.equal(vHits.length, 1, `paragraph with mid-paragraph ${label} must fire`);
    assert.equal(vHits[0].text, '5 consecutive prose lines hard-wrapped at 60–90 columns');
  }

  // Unset destination stays silent and authorship outputs stay untouched.
  const unarmed = AIDetector.analyzeText(issueParagraph);
  const armed = AIDetector.analyzeText(issueParagraph, HW_OPTION);
  assert.equal(hwHits(unarmed).length, 0, 'unset destination stays silent');
  assert.equal(armed.score, unarmed.score, 'score unchanged');
  assert.equal(armed.document_classification, unarmed.document_classification, 'classification unchanged');

  // One sentence per line with ?, !, and quoted ?/! must stay clean (no mid-clause break).
  const oneQuestionPerLine = [
    'Did the scheduler hand the next queued job to a worker with spare capacity?',
    'Did the standby node acknowledge the retry before the lease window expired?',
    'Did the noisy tenant trigger any alert across the primary cluster monitors?',
    'Did the tail latency return to baseline once the batch finished overnight?',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(oneQuestionPerLine, HW_OPTION)).length, 0,
    'one question per line stays clean');

  const oneExclPerLine = [
    'The scheduler handed the next queued job to a worker with spare capacity!',
    'The standby node acknowledged the retry before the lease window expired!',
    'The noisy tenant triggered no alert across the primary cluster monitors!',
    'The tail latency returned to baseline once the batch finished overnight!',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(oneExclPerLine, HW_OPTION)).length, 0,
    'one exclamation per line stays clean');

  const mixedQuotedSentences = [
    'The operator asked, "Did the standby node acknowledge the retry in time?"',
    'The alert log answered, "Every lease check cleared before the timeout!"',
    'The next note asked, "Should the pool hold extra capacity for batch jobs?"',
    'The final summary stated that tail latency returned to baseline overnight.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(mixedQuotedSentences, HW_OPTION)).length, 0,
    'one quoted sentence per line with ? and ! stays clean');

  // Lowercase-starting complete sentences (e.g., CLI tool names) must not set
  // mid-clause evidence through the lowercase lookahead on a sentence end.
  const lowercaseQuestions = [
    'npm runs the install script before compiling native addon modules locally?',
    'npm caches downloaded tarballs in the user home directory across builds?',
    'npm verifies package integrity hashes against the lockfile entries first?',
    'npm exits with a nonzero status whenever peer dependency ranges conflict?',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(lowercaseQuestions, HW_OPTION)).length, 0,
    'one lowercase-starting question per line stays clean');

  const lowercaseExcls = lowercaseQuestions.replaceAll('?', '!');
  assert.equal(hwHits(AIDetector.analyzeText(lowercaseExcls, HW_OPTION)).length, 0,
    'one lowercase-starting exclamation per line stays clean');

  const lowercasePeriods = lowercaseQuestions.replaceAll('?', '.');
  assert.equal(hwHits(AIDetector.analyzeText(lowercasePeriods, HW_OPTION)).length, 0,
    'one lowercase-starting period sentence per line stays clean');

  // Paragraph-final ? terminates the run: 3 qualifying lines before the ?
  // report only those 3 lines and do not include the ? line or bridge across a heading.
  const acrossHeading = [
    'The scheduler picks the next job from the queue and hands it to a worker that',
    'has spare capacity, then waits for the acknowledgement before it moves on to',
    'the next entry in the list so every worker sees steady throughput over time',
    'before the deadline check decides whether any slow node should stay active?',
    '## Next section',
    'A slow worker still receives jobs, but only after every healthy worker in the',
    'pool has been offered the job first across the remaining cluster nodes.',
  ].join('\n');
  const headingHits = hwHits(AIDetector.analyzeText(acrossHeading, HW_OPTION));
  assert.equal(headingHits.length, 1, 'only the pre-heading run fires');
  assert.equal(headingHits[0].text, '3 consecutive prose lines hard-wrapped at 60–90 columns',
    'paragraph-final ? terminates its run instead of counting or bridging across a heading');
});

test('#574: wraps before proper nouns, "I", digits, and closing brackets fire', () => {
  const properNounWrap = [
    'This series teaches the fetch code to honour the new protocol option when the',
    'Git server advertises it, and falls back to the old behaviour when the remote does',
    'not, so that existing setups keep working without any change to their config',
    'files or to the hooks that some larger installations have come to depend on.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(properNounWrap, HW_OPTION)).length, 1,
    'wrap before proper noun ("Git") must fire');

  const pronounIWrap = [
    'This series teaches the fetch code to honour the new protocol option when the',
    'I noticed the remote advertises it, and falls back to the old behaviour when it',
    'does not, so that existing setups keep working without any change to config',
    'files or to the hooks that some larger installations have come to depend on.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(pronounIWrap, HW_OPTION)).length, 1,
    'wrap before "I" must fire');

  const digitWrap = [
    'This series teaches the fetch code to honour the new protocol option when the',
    '42 servers advertise it, and falls back to the old behaviour when the remote',
    'does not, so that existing setups keep working without any change to config',
    'files or to the hooks that some larger installations have come to depend on.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(digitWrap, HW_OPTION)).length, 1,
    'wrap before a digit ("42") must fire');

  const bracketWrap = [
    'We updated the pipeline to validate incoming tokens (see RFC 7519 for details)',
    'GitHub Actions workflows now cache the compiled artifacts between consecutive',
    'runs, which cuts total CI wall time nearly in half across every pull request',
    'that touches the core engine or the bundled distribution packages in the repo.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(bracketWrap, HW_OPTION)).length, 1,
    'line ending in closing bracket before capitalized continuation and lowercase follow-up must fire');

  const inlineMarkdownWrap = [
    'This series teaches the fetch code to honour the new protocol option when the',
    '*remote* server advertises it, and falls back to the old behaviour when it',
    '*does* not, so that existing setups keep working without any change to config',
    'files or to the hooks that some larger installations have come to depend on.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(inlineMarkdownWrap, HW_OPTION)).length, 1,
    'inline Markdown lowercase continuation (*remote*) must be recognized');

  const unicodeWordEndingWrap = [
    'This series teaches the fetch code to honour the new protocol option at the café',
    'GitHub Actions workflows now cache the compiled artifacts between consecutive',
    'runs, which cuts total CI wall time nearly in half across every pull request',
    'that touches the core engine or the bundled distribution packages in the repo.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(unicodeWordEndingWrap, HW_OPTION)).length, 1,
    'Unicode word ending (café) before capitalized continuation must fire');

  const commaPeriodCapitalizedWrap = [
    'We rebuilt the cache layer for the release branch and its deploy targets,',
    'GitHub Actions now reuse compiled artifacts across every pull request run.',
    'The total CI wall time dropped nearly in half for the core engine changes,',
    'CI dashboards confirm it across the bundled distribution packages as well.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(commaPeriodCapitalizedWrap, HW_OPTION)).length, 1,
    'comma/period-ended run with capitalized continuations must still fire');
});

test('#574: all-capitalized unpunctuated verse and address blocks stay clean', () => {
  const unpunctuatedVerse = [
    'Around his bed his friends and family but of them he is not aware',
    'His life journey about to end old Joe the ex footballer player',
    'On his back his eyes closed to his surroundings the life ebbing away',
    'Last month he celebrated his eightieth birthday and today his final day.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(unpunctuatedVerse, HW_OPTION)).length, 0,
    'unpunctuated verse with all-capitalized line starts must not fire');

  const addressBlock = [
    'Office of the Registrar, Department of Graduate Admissions and Student Records,',
    'Room 214, Second Floor, North Administration Building, University Campus West,',
    '1200 Old College Road, Post Office Box 4410, Riverside Station, Springfield,',
    'Hampden County, Massachusetts 01109, United States of America',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(addressBlock, HW_OPTION)).length, 0,
    'comma-ended address block without lowercase continuations must not fire');

  const mixedCaseAddressBlock = [
    'Office of the Registrar, Department of Graduate Admissions and Student Records,',
    'Room 214, Second Floor, North Administration Building, University Campus West,',
    'attn: Administrative Office, Post Office Box 4410, Riverside Station, Springfield,',
    'Hampden County, Massachusetts 01109, United States of America',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(mixedCaseAddressBlock, HW_OPTION)).length, 0,
    'mixed-case comma-ended address block with lowercase attn: line must not fire');

  const pronounIVerse = [
    'I stood upon the ancient wall and watched the river running slow',
    'I felt the morning wind against my face and knew that I had come',
    'I heard the bells across the valley ringing out a solemn toll',
    'I turned and walked the long road home beneath the fading light',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(pronounIVerse, HW_OPTION)).length, 0,
    'unpunctuated verse whose lines start with "I" must not fire');

  const digitStartVerse = [
    '1000 years before the tower fell the watchers stood on stone',
    '2000 lanterns burned along the river through the winter night',
    '3000 riders crossed the northern border by the morning light',
    '4000 voices rose together in the courtyard as the bells rang',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(digitStartVerse, HW_OPTION)).length, 0,
    'unpunctuated verse whose lines start with digits must not fire');

  const unpunctuatedAddressBlock = [
    'Registrar Office Building Room Two Fourteen North Campus West Wing',
    'Administration Records Department Graduate Admissions Student Office',
    'Financial Aid Office Suite One Thousand Two Hundred Old College Road',
    'Springfield Massachusetts Zero One One Zero Nine United States Dept',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(unpunctuatedAddressBlock, HW_OPTION)).length, 0,
    'unpunctuated capitalized address block without lowercase continuations must not fire');

  const titledLinkRefs = [
    '[rfc7519]: https://datatracker.ietf.org/doc/html/rfc7519 "JWT Specification"',
    '[git-v2]: https://git-scm.com/docs/gitprotocol-v2 "Git Wire Protocol v2 Doc"',
    '[cmark]: https://spec.commonmark.org/0.31.2/#link-reference-definitions',
    '[ecma262]: https://tc39.es/ecma262/#sec-pattern-semantics "RegExp Spec"',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(titledLinkRefs, HW_OPTION)).length, 0,
    'titled Markdown link reference definitions in 60-90 col band must not fire');

  const bareLinkRefs = [
    '[rfc7519]: https://datatracker.ietf.org/doc/html/rfc7519#section-4.1.1',
    '[git-v2]: https://git-scm.com/docs/gitprotocol-v2#capabilities-advert',
    '[cmark]: https://spec.commonmark.org/0.31.2/#link-reference-definitions',
    '[ecma262]: https://tc39.es/ecma262/#sec-pattern-semantics-runtime',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(bareLinkRefs, HW_OPTION)).length, 0,
    'bare-URL Markdown link reference definitions in 60-90 col band must not fire');

  // Documented known limit (#574): unpunctuated mixed-case enjambed verse with a
  // lowercase-start line in the 60-90 column band fires.
  const mixedCaseEnjambedVerse = [
    'I walked along the grey shore at dawn and watched the cold tide roll',
    'Over the stones where my father used to stand and cast his line out',
    'and wondered if the gulls remembered him the way the water seemed to',
    'Before the morning light came up across the harbour and the boats.',
  ].join('\n');
  assert.equal(hwHits(AIDetector.analyzeText(mixedCaseEnjambedVerse, HW_OPTION)).length, 1,
    'known limit: mixed-case enjambed verse with lowercase line start fires');
});


// #481: a fenced code block opened on a list item's own line ("- ~~~md",
// "1. ```js"). fenceRanges(), the HTML-comment masker and the ignore-marker
// scan missed the opener and read its closer as a new fence that never
// closed, hiding the rest of the document from every check that skips code.
// The fix is fail-closed (simpleListFences in patterns.js): it recognizes one
// simple shape, and refuses any input with a construct that could change how
// that shape renders, reading such input exactly as before.
const DASH_PROSE = 'We moved — slowly — to the new host. Then the disks failed — twice — in one week.';
const dashCount = (text, sourceMode) => AIDetector.analyzeText(text, { sourceMode }).issues
  .filter((i) => i.type === 'em-dash').map((i) => Number(i.text.match(/^\d+/)[0]));

// Simple shapes. Each fence closes, so the four prose dashes after it count
// and the dashes inside it do not.
const SIMPLE_481 = [
  ['a bullet with a tilde fence', '- ~~~markdown\n  code — x\n  ~~~'],
  ['a star with a backtick fence', '* ```js\n  code — x\n  ```'],
  ['an ordered item', '1. ~~~\n   code — x\n   ~~~'],
  ['a two-digit ordered item', '10. ```md\n    code — x\n    ```'],
  ['a closer three columns past the content', '+ ~~~\n  code — x\n     ~~~'],
  ['a closer-shaped line four columns past the content', '- ~~~\n  a\n      ~~~\n  b — c\n  ~~~'],
  ['a longer closer', '- ~~~\n  code — x\n  ~~~~~'],
  ['a fence after a blank line', 'Intro.\n\n- ~~~\n  code — x\n  ~~~'],
  ['a sibling of an earlier item', '1. a\n2. ~~~\n   code — x\n   ~~~'],
  ['two sibling fences', '- ~~~\n  a — b\n  ~~~\n- ~~~\n  c — d\n  ~~~'],
  ['a blank line in the body', '- ~~~\n  a — b\n\n  c — d\n  ~~~'],
  ['a "<!--" in the body', '- ~~~html\n  <!-- c — x\n  ~~~'],
  // Refusals apply outside accepted bodies: a "<" or an underline-only
  // line inside one is code (Codex review of the fail-closed head).
  ['a "<" in the body', '- ~~~\n  x < y\n  ~~~'],
  ['an underline-only line in the body', '- ~~~\n  ---\n  ~~~'],
  ['an ignore marker in the body', '- ~~~md\n  <!-- avoid-ai-writing:ignore-start -->\n  ~~~'],
  ['a list-marker line in the body', '- ~~~md\n  - ```\n  code — x\n  ~~~'],
];

test('#481: a simple list-item fence closes, so the prose after it is read', () => {
  for (const [name, fence] of SIMPLE_481) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const eol = fence.includes('\r\n') ? '\r\n' : '\n';
      assert.deepEqual(dashCount(fence + eol + eol + DASH_PROSE, sourceMode), [4], `${name} (${sourceMode})`);
    }
  }
});

test('#481: prose that shares a document with a simple list-item fence is still detected', () => {
  // Must still fire: dashes before the fence, and in an item after it.
  const text = 'We moved — slowly — on.\n\n- ~~~\n  code — x\n  ~~~\n- then — twice — it failed.\n\n' + DASH_PROSE;
  for (const sourceMode of ['plain', 'rendered-markdown']) assert.deepEqual(dashCount(text, sourceMode), [8], sourceMode);
});

// Each input is either refused (so the result matches what the detector
// reported before #481, as pinned by the snapshot) or listed in ACCEPTED_481
// with the CommonMark verdict it now produces. The second group carries a
// simple fence next to one refusing construct.
const UNCHANGED_481 = [
  ['a top-level backtick fence', '```js\nx — y\n```\n\n' + DASH_PROSE],
  ['a top-level tilde fence, unclosed', '~~~\nx — y\n\n' + DASH_PROSE],
  ['a longer closer and a nested shorter run', '````md\n```\nx — y\n```\n````\n\n' + DASH_PROSE],
  ['an info string with a backtick', '```npm install``` is the first step — then the build.\n\n' + DASH_PROSE],
  ['a tab-indented fence (one column)', '\t```md\n## Heading\n\t```\n\n' + DASH_PROSE],
  ['a four-space fence line', 'Intro paragraph.\n\n    ```\n    x — y\n    ```\n\n' + DASH_PROSE],
  ['a closer followed by a no-break space', '~~~\nx — y\n~~~\u00a0\n\n' + DASH_PROSE],
  ['bare CR line ends', ['Intro.', '~~~', 'x — y', '~~~', DASH_PROSE].join('\r')],
  ['U+2028 line ends', ['Intro.', '~~~', 'x — y', '~~~', DASH_PROSE].join('\u2028')],
  ['CRLF line ends', ['Intro.', '~~~', 'x — y', '~~~', DASH_PROSE].join('\r\n')],
  ['a list item with an indented fence below it', '- item\n\n  ```\n  x — y\n  ```\n\n' + DASH_PROSE],
  ['list items without fences', '- one — a\n- two — b\n1. three — c\n\n' + DASH_PROSE],
  ['a list fence with a backtick in its info string', '- ```npm``` install\n  x — y\n\n' + DASH_PROSE],
  ['a list marker inside a top-level fence', '```markdown\n- ```\n  x — y\n```\n\n' + DASH_PROSE],
  ['an opener after paragraph text', 'Some paragraph text here.\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['an opener after a heading', '# Notes\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['five spaces after the marker', '-     ~~~\n      x — y\n      ~~~\n\n' + DASH_PROSE],
  ['an opener indented four spaces', '    - ~~~\n      x — y\n      ~~~\n\n' + DASH_PROSE],
  ['an unclosed list-item fence', '- ~~~\n  x — y\n\n' + DASH_PROSE],
  ['a body line left of the content column', '- ~~~\n x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a tab in a body line', '- ~~~\n\tx — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a tab before a later line', '- ~~~\n  x — y\n  ~~~\n\n\tcode\n\n' + DASH_PROSE],
  ['refused: an inline comment', '- ~~~\n  x — y\n  ~~~\n\nSee <!-- note --> this.\n\n' + DASH_PROSE],
  ['refused: an HTML block', '<div>\nhi\n</div>\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a blockquote', '> quoted — here\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a thematic break', '---\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a Setext underline', 'Title\n=====\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: an empty item', '-\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a bare CR inside a body line', '- ~~~\n  x — y\r~~~\n  ~~~\n\n' + DASH_PROSE],
  ['refused: an item that ends before its closer, beside a simple fence', '- ~~~\n  a — b\nPara\n\n- ~~~\n  c — d\n  ~~~\n\n' + DASH_PROSE],
  ['refused: an opener never closed, after a simple fence', '- ~~~\n  c — d\n  ~~~\n\n' + DASH_PROSE + '\n\n- ~~~\n  a — b'],
  ['refused: a tab after spaces in a body line', '- ~~~\n  \tx — y\n  ~~~\n\n' + DASH_PROSE],
  ['a list opener whose info string holds a backtick', '- ```a`\n  x — y\n  ```\n\n' + DASH_PROSE],
  ['refused: a closer with a trailing tab', '- ~~~\n  code — x\n  ~~~\t\n\n' + DASH_PROSE],
  ['refused: a tab after a list marker (Codex 982fa45)', '-\t~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a tab after an outer marker before a later list fence', '-\tx\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
  ['refused: a thematic break with a trailing tab', '- ~~~\n  x — y\n  ~~~\n\n---\t\n\n' + DASH_PROSE],
  ['refused: a quote line indented four spaces', '- ~~~\n  code — x\n  ~~~\n\n    > note\n\n' + DASH_PROSE],
  ['refused: a bare CR', '- ~~~\r  x — y\r  ~~~\r\r' + DASH_PROSE],
  ['refused: U+2029', '- ~~~\n  x — y\n  ~~~\n\n\u2029' + DASH_PROSE],
  ['refused: NEL', '- ~~~\n  x — y\n  ~~~\n\n\u0085' + DASH_PROSE],
  ['refused: a zero-width space', '- ~~~\n  x — y\n  ~~~\n\n\u200b' + DASH_PROSE],
  ['refused: a top-level fence with a backtick info string', '- ~~~\n  x — y\n  ~~~\n\n```a``` b\n\n' + DASH_PROSE],
];

// Every reproduction from the #483 reviews (Codex rounds 1 to 3, the Codex
// confirm, Gemini). Each must match its snapshot (taken where it equals the
// pre-#481 result), and a simple shape listed in ACCEPTED_481 must also
// give its CommonMark result.
const REVIEW_481 = [
  ['r1 heading then 2. with ignore marker', '# Notes\n2. ~~~\n   <!-- avoid-ai-writing:ignore-start -->\n   ~~~\n\n' + DASH_PROSE],
  ['r1 wrapped item then 2.', '1. One\n   wraps here.\n2. ~~~\n   ' + DASH_PROSE],
  ['r1 bullet then 2.', '- First item\n2. ~~~\n   ' + DASH_PROSE],
  ['r1 fence line in a comment (plain)', '<!--\n- ~~~\n  -->\n  ' + DASH_PROSE],
  ['r1 five spaces after marker', '-     ~~~\n      ' + DASH_PROSE],
  ['r1 CR list fence with comment', '- ~~~\r  <!--\r  ~~~\r' + DASH_PROSE],
  ['r1 comment later in item', '10. ~~~\n    ~~~\n\n    <!-- ' + DASH_PROSE + ' -->\n\n' + DASH_PROSE],
  ['r1 U+2028 in info', '- ~~~a\u2028b\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['r2 paragraph continued by 2.', 'There were\n2. items left.\n3. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['r2 nested 2. in parent paragraph', '1. Parent\n   2. ~~~\n      x — y\n      ~~~\n\n' + DASH_PROSE],
  ['r2 Setext dash then 2.', 'Title\n-\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['r2 other delimiter', '1. First\n2) ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['r2 bare CR opener after intro', 'Intro\r- ~~~\r  <!--\r  ~~~\r' + DASH_PROSE],
  ['r2 indented code then list fence', '    old code\n\n10. ~~~\n    ~~~\n\n    <!-- x — y -->\n\n' + DASH_PROSE],
  ['r2 raw HTML div', '<div>\n- ~~~\n  x — y\n  ~~~\n</div>\n\n' + DASH_PROSE],
  ['r2 U+200B line', '- ~~~\n  a — b\n\u200b\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['r3 hanging indent', 'Intro\n    1. text\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['r3 literal inside 4-space fence', '- Notes\n\n    ~~~~\n  - ~~~\n    x — y\n    ~~~~\n\n' + DASH_PROSE],
  ['r3 ordered after indented code', '    echo hi\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['r3 marker in comment after list fence', '- ~~~\n    ~~~\n\n    <!--\n  <!-- avoid-ai-writing:ignore-start -->\n\n' + DASH_PROSE],
  ['r3 bare CR closer then comment', '- ~~~\r  ~~~\r<!-- x — y -->\n\n' + DASH_PROSE],
  ['r3 refused openers', 'Examples start here.\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n2. ~~~\n' + DASH_PROSE],
  ['c1 nested item before 11.', '10. First item\n    - Nested item\n11. ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE],
  ['c3 lone =', 'Intro\n=\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['c3 empty +', 'Intro\n+\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['c4 indented comment after item', '100. ~~~\n     ~~~\n\n    <!--\n<!-- avoid-ai-writing:ignore-start -->\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-end -->'],
  ['c5 opener inside comment', '<!--\n- ~~~\n  x — y\n  ~~~\n-->\n\n' + DASH_PROSE],
  ['g1 over-indented nested', '- a\n      - b\n  2. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE],
  ['g2a ===', '===\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g2a =', '=\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g2a heading ===', '# Heading\n===\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g2a - then =', '-\n  =\n  2. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE],
  ['g2b --', '--\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g3 inline triple backtick', '```npm``` is a tool.\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g4 blockquote', '> quoted para\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g5 pre block', '<pre>\n- ~~~\n  x — y\n</pre>\n\n' + DASH_PROSE],
  ['g6a tab-indented', '\t- ~~~\n\t  x — y\n\n' + DASH_PROSE],
  ['g6b tabs after marker', '-\t\t~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ['g7a top fence after list fence, ignore', '- ~~~\n  ~~~\n\n```\ncode\n```\n\n    <!--\n<!-- avoid-ai-writing:ignore-start -->\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-end -->'],
  ['g7b top fence after list fence, comment', '- ~~~\n  ~~~\n\n```\ncode\n```\n\n    <!-- ' + DASH_PROSE],
  ['g8 nested item comment', '- ~~~\n  ~~~\n\n  - nested item\n\n      <!--\n<!-- avoid-ai-writing:ignore-start -->\n-->\n\n' + DASH_PROSE],
  ['g9 6-space code in item', '- ~~~\n  ~~~\n\n      <!-- literal comment in 6-space indented code inside item\n\n' + DASH_PROSE],
  ['g10a end-item then indented comment', '100. ~~~\n     code\n\n    <!--\n<!-- avoid-ai-writing:ignore-start -->\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-end -->'],
  ['g10b 6-space after closer', '- ~~~\n  code\n  ~~~\n      <!--\n<!-- avoid-ai-writing:ignore-start -->\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-end -->'],
  ['g11a comment in a prior fence', '```html\n<!--\n```\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['g11a comment in inline code', '`<!--`\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['g11b closed <!-->', '<!-->\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ['g12a empty + then nested 2.', '+\n  2. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE],
  ['g12b deep closer then 2.', '- ~~~\n  code\n    ~~~\n  2. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE],
  ['g12c comment block then 2.', '<!-- comment -->\n2. ~~~\n   <!--\n   ~~~\n\n' + DASH_PROSE],
  ['g13 tab body', '- ~~~\n\tx — y\n\t~~~\n\n' + DASH_PROSE],
  ['g13 third-level nested fence', '- outer\n  - inner\n    - ~~~\n      x — y\n      ~~~\n\n' + DASH_PROSE],
  ['g13 bare CR rendered', 'intro\r- ~~~\r  <!--\r  ~~~\r\r' + DASH_PROSE],
  ['f1 closer with a trailing tab', 'The team checked the server logs yesterday morning and wrote a short report.\n\n10. ```\n    code\n    ```\t\n    Prose after closer — one — two — three.\n    ```\n'],
  ['f2 tab closer inside a top fence', '```\n\t```\n```\n\n- ```\n  code\n  ```\n\n' + DASH_PROSE],
  ['f3a indented > after a paragraph', 'Some prose paragraph here.\n    > quoted line\n2.  ```\n    code — one — two — three\n    ```\n\nThe team checked the server logs yesterday morning and wrote a short report.'],
  ['f3b no-break space before >', 'Some prose paragraph here.\n\n\u00a0> quoted line\n2.  ```\n    code — one — two — three\n    ```\n\nThe team checked the server logs yesterday morning and wrote a short report.'],
  ['f4a roleplay marker before an item', 'The team checked the server logs yesterday morning and wrote a short report.\n\n*nods*   - ```\n     code — one — two — three\n     ```\n'],
  ['f4a roleplay line before 2.', 'Some prose paragraph here.\n*nods*\n2.  ```\n    code — one — two — three\n    ```\n\nThe team checked the server logs yesterday morning and wrote a short report.'],
  ['f4b roleplay marker in a body', '- ```\n  *nods*```\n  code — one\n  ```\n\n' + DASH_PROSE],
  ['f4c roleplay before a break', '*nods*---\n\n- ~~~\n  <!-- comment\n  ~~~\n\n' + DASH_PROSE],
  ['f5a frontmatter with tabs', '---\t\ntitle: test\n---\t\n2.  ```\n    code — one — two — three\n    ```\n\nThe team checked the server logs yesterday morning and wrote a short report.'],
  ['f5b frontmatter hiding a quote', '---\t\ntitle: test\n```\n---\t\n\nSome prose paragraph here.\n> quoted line\n2.  ```\n    code — one — two — three\n    ```\n\nThe team checked the server logs yesterday morning and wrote a short report.'],
  ['f6 item paragraph right after the closer', '10. ```\n    code\n    ```\n    The code-base is ready and we checked the server logs yesterday morning.'],
  ['f7a inline <code> before a fence', 'Use the <code> tag carefully.\n\n- ```html\n  </code>\n  <!-- avoid-ai-writing:ignore-start -->\n  ```\n\n' + DASH_PROSE],
  ['f7b inline <code> with paired markers', 'Use the <code> tag carefully.\n\n- ```html\n  </code>\n  <!-- avoid-ai-writing:ignore-start -->\n  x\n  <!-- avoid-ai-writing:ignore-end -->\n  ```\n\n' + DASH_PROSE],
  ['f8 code span into a body', 'Use `x\n\n- ~~~\n  y`z\n  <!-- avoid-ai-writing:ignore-start -->\n  ~~~\n\n' + DASH_PROSE],
  ['k1 indented fence in an item, then a top-level fence', '- x\n\n  ~~~\n~~~\n\n- ```\n  x\n  ```\n\n' + DASH_PROSE],
  ['k2 four-space fence inside an item, then a nested list fence', '- x\n\n    ~~~\n\n  - ~~~\n    code — x\n    ~~~\n\n' + DASH_PROSE],
  ['k2 five-space backtick fence inside an item', '- x\n\n     ```\n\n  - ```\n    code — x\n    ```\n\n' + DASH_PROSE],
  ['k2 six-space fence line in an item', '1. x\n\n      ~~~\n\n   - ~~~\n     code — x\n     ~~~\n\n' + DASH_PROSE],
  ['k2 fence line in top-level indented code', 'Intro.\n\n    ~~~\n    code\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
  ['k2 deep fence line after a list fence', '- ~~~\n  a\n  ~~~\n\n        ~~~\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
  ['c693 nested', 'Intro\n- ~~~~\n\n  - ~~~\n    code — x\n    ~~~\n\n' + DASH_PROSE],
  ['c693 nestedExtra', 'Intro\n- ~~~~\n  first — line\n\n  - ~~~\n    code — x\n    ~~~\n\n' + DASH_PROSE],
  ['c693 secondItem', '1. First item\n   continued here.\n2. ~~~~\n\n   - ~~~\n     code — x\n     ~~~\n\n' + DASH_PROSE],
];
// Simple shapes among the reproductions, with the dash counts CommonMark
// gives (checked against markdown-it 14).
const ACCEPTED_481 = {
  'g11a comment in a prior fence': [4],
  'f8 code span into a body': [4],
  // #501: an item line may follow indented code with no blank line between,
  // and the list it starts there needs no "1." because the block it
  // interrupts is code. This reproduction is the shape accepted below.
  'r3 ordered after indented code': [4],
  // #501: an ATX heading ends on its own line, so a bullet or ordered list
  // opener on the next line starts a list directly.
  'an opener after a heading': [4],
  'r1 heading then 2. with ignore marker': [4],
  // #501: bare CR is a CommonMark line ending and U+2028/U+2029 are ordinary
  // characters, so these shapes now produce their CommonMark verdicts.
  'refused: a bare CR': [4],
  'refused: U+2029': [4],
  'r1 U+2028 in info': [4],
  // #501: a non-empty bullet or "1."/"1)" list item may interrupt a top-level
  // paragraph in CommonMark 5.2, so these shapes now produce their CommonMark
  // verdicts.
  'an opener after paragraph text': [4],
  'g13 bare CR rendered': [4],
  // #501: the deeply nested item sits inside the open ordered parent item,
  // so "11. ~~~" is a sibling fence opener in that parent list.
  'c1 nested item before 11.': [4],
  // #501: list-item fence boundaries are computed before normalizeText()
  // removes zero-width characters and remapped through sourceMap, so simple
  // list-item fences alongside zero-width characters produce their CommonMark
  // verdicts (while r2 U+200B line stays refused because column-0 U+200B ends
  // the list item before its closer).
  'refused: a zero-width space': [4],
};

// The class the Codex confirm of 693232e found in 140 variants: an opener
// the scan declines (no blank line before it, or another declined shape)
// still opens a fence in CommonMark, and its body holds what looks like an
// opener. Every combination must read exactly as on main.
function declinedOpenerCases() {
  const contexts = [
    ['after a paragraph', 'Intro\n'],
    ['after a heading', '# Heading\n'],
    ['after an item continuation', '- a\n  more here.\n'],
    ['after a wrapped ordered item', '1. First item\n   continued here.\n'],
  ];
  const markers = ['- ', '* ', '+ ', '1. ', '2. ', '10) '];
  const outers = ['~~~~', '````'];
  const cases = [];
  for (const [where, before] of contexts) {
    for (const marker of markers) {
      const pad = ' '.repeat(marker.length);
      for (const outer of outers) {
        const inner = outer[0] === '~' ? '~~~' : '```';
        for (const [form, nested] of [['bullet', '- '], ['ordered', '1. ']]) {
          const npad = pad + ' '.repeat(nested.length);
          for (const [gap, mid] of [['blank', '\n'], ['text', pad + 'first — line\n\n']]) {
            const text = before + marker + outer + '\n' + mid + pad + nested + inner + '\n'
              + npad + 'code — x\n' + npad + inner + '\n\n' + DASH_PROSE;
            cases.push([`declined ${marker.trim()} ${outer} ${where}, nested ${form}, ${gap}`, text]);
          }
        }
      }
    }
  }
  return cases;
}

test('#481: the declined-opener class has at least 140 variants', () => {
  assert.ok(declinedOpenerCases().length >= 140);
});
test('#481: inputs outside the simple shape match their snapshot', () => {
  const mismatches = [];
  let compared = 0;
  let accepted = 0;
  const declined = declinedOpenerCases();
  for (const [name, text] of [...UNCHANGED_481, ...REVIEW_481, ...declined]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      // The simple shapes among the reproductions keep their fixed
      // CommonMark dash counts as well.
      if (ACCEPTED_481[name]) {
        assert.deepEqual(dashCount(text, sourceMode), ACCEPTED_481[name], `${name} (${sourceMode})`);
        accepted += 1;
      }
      const key = checkSnapshot('481', name, sourceMode, AIDetector.analyzeText(text, { sourceMode }));
      if (key) mismatches.push(key);
      compared += 1;
    }
  }
  assert.deepEqual(mismatches, [], SNAPSHOT_HINT);
  assert.equal(compared, (UNCHANGED_481.length + REVIEW_481.length + declined.length) * 2);
  assert.equal(accepted, Object.keys(ACCEPTED_481).length * 2, 'every accepted case is in the corpus');
});

test('#481: the list-item fence scan is linear', () => {
  const runs = [
    ['simple fences', (n) => '- ~~~\n  x\n  ~~~\n'.repeat(n) + '\n' + DASH_PROSE],
    ['refused openers', (n) => 'Examples start here.\n' + '2. ~~~\n'.repeat(n) + DASH_PROSE],
  ];
  for (const [name, build] of runs) {
    const { small, large } = timeScaling(build, 1000, { sourceMode: 'rendered-markdown' });
    assert.ok(large < small * 8, `${name}: 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

test('#501: simple list-item fences work with CRLF and mixed LF/CRLF endings in both modes', () => {
  for (const [name, fence] of SIMPLE_481) {
    const lf = fence + '\n\n' + DASH_PROSE;
    const crlf = lf.replace(/\n/g, '\r\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const lfResult = AIDetector.analyzeText(lf, { sourceMode });
      const crlfResult = AIDetector.analyzeText(crlf, { sourceMode });
      assert.deepEqual(dashCount(crlf, sourceMode), [4], `CRLF ${name} (${sourceMode})`);
      assert.deepEqual(crlfResult, lfResult, `CRLF parity ${name} (${sourceMode})`);
    }
  }

  const mixedCases = [
    ['CRLF opener, LF body, CRLF closer, LF prose', '- ~~~md\r\n  code — x\n  ~~~\r\n\n' + DASH_PROSE],
    ['LF opener, CRLF body, LF closer, CRLF prose', '- ~~~md\n  code — x\r\n  ~~~\n\r\n' + DASH_PROSE],
    ['space-only CRLF blank lines', 'Intro.\r\n   \r\n- ~~~\r\n  a — b\r\n   \r\n  c — d\r\n  ~~~\r\n   \r\n' + DASH_PROSE],
    ['top-level fence before CRLF list fence', '```html\r\n<!--\r\n```\r\n\r\n- ~~~\r\n  x — y\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['top-level fence after CRLF list fence', '- ~~~\r\n  x — y\r\n  ~~~\r\n\r\n```js\r\nconst a = 1; // — y\r\n```\r\n\r\n' + DASH_PROSE],
    ['quoted spans around CRLF list fence', 'He said "we moved — slowly" early.\r\n\r\n- ~~~\r\n  const s = "a — b"; // — c\r\n  ~~~\r\n\r\n' + DASH_PROSE + ' She said "ok — fine".'],
    ['mid-line > around CRLF list fence', 'a -> b.\r\n\r\n- ~~~\r\n  x -> y — z\r\n  ~~~\r\n\r\n' + DASH_PROSE + ' c -> d.'],
    ['CRLF list fence at EOF without trailing newline', DASH_PROSE + '\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~'],
  ];
  for (const [name, text] of mixedCases) {
    const lf = text.replace(/\r\n/g, '\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(text, sourceMode), [4], `${name} (${sourceMode})`);
      assert.deepEqual(
        AIDetector.analyzeText(text, { sourceMode }),
        AIDetector.analyzeText(lf, { sourceMode }),
        `LF parity for ${name} (${sourceMode})`,
      );
    }
  }

  // Reusing the exact same CRLF string across mode switches keeps cached ranges aligned.
  const sameDoc = '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE;
  const plainFirst = AIDetector.analyzeText(sameDoc, { sourceMode: 'plain' });
  const renderedNext = AIDetector.analyzeText(sameDoc, { sourceMode: 'rendered-markdown' });
  const plainAgain = AIDetector.analyzeText(sameDoc, { sourceMode: 'plain' });
  assert.deepEqual(plainFirst.issues.filter((i) => i.type === 'em-dash').map((i) => i.text), ['4 em dashes in 25 words']);
  assert.deepEqual(renderedNext.issues.filter((i) => i.type === 'em-dash').map((i) => i.text), ['4 em dashes in 25 words']);
  assert.deepEqual(plainAgain, plainFirst);
});

test('#501: CRLF and mixed-ending list-item fences align across passes and preserve source offsets', () => {
  const mixedDoc =
    '## Benefits And Strategic Considerations\r\n' +
    '\r\n' +
    '- ~~~md\r\n' +
    '  code — one and #t1 #t2 #t3 #t4 #t5 #t6\r\n' +
    '  ~~~\r\n' +
    '\n' +
    'It is important to note that the first run moved — slowly.\n' +
    '\n' +
    '1. ```js\r\n' +
    '   const x = "code-base"; // — two\n' +
    '   <!-- avoid-ai-writing:ignore-start -->\r\n' +
    '   ```\n' +
    '\r\n' +
    '## Metrics And Operational Reviews\r\n' +
    '\r\n' +
    '* ~~~html\n' +
    '  <!-- comment — three -->\n' +
    '  ~~~\r\n' +
    '\r\n' +
    'Then the disks failed — twice — in one week — again, and the code-base needed repair.\r\n';
  const lfDoc = mixedDoc.replace(/\r\n/g, '\n');
  const crlfDoc = lfDoc.replace(/\n/g, '\r\n');

  for (const [label, doc] of [['LF', lfDoc], ['CRLF', crlfDoc], ['mixed', mixedDoc]]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode });
      const headers = r.issues.filter((i) => i.type === 'title-case-header');
      assert.equal(headers.length, 2, `${label} (${sourceMode}): both prose headers detected`);
      assert.ok(r.issues.some((i) => i.type === 'filler'), `${label} (${sourceMode}): prose filler detected`);
      assert.equal(r.issues.filter((i) => i.type === 'hashtag-stuff').length, 0, `${label} (${sourceMode}): code hashtags masked`);
      assert.equal(r.issues.filter((i) => i.type === 'unnecessary-hyphenation').length, 1, `${label} (${sourceMode}): only prose code-base flagged`);
      assert.deepEqual(
        r.issues.filter((i) => i.type === 'em-dash').map((i) => Number(i.text.match(/^\d+/)[0])),
        [4],
        `${label} (${sourceMode}): only prose em dashes counted`,
      );
      assert.equal(r.stats.ignoredRegions, 0, `${label} (${sourceMode}): ignore marker inside fence stays inert`);
      assert.equal(r.stats.maskedHtmlComments, 0, `${label} (${sourceMode}): comment inside fence stays inert`);
      assertIndexedIssuesSliceExactly(doc, r.issues, `${label} (${sourceMode})`);
      assert.ok(r.highlight_sentence_for_ai.length >= 1, `${label} (${sourceMode}): highlight regions populated`);
      for (const region of r.highlight_sentence_for_ai) {
        const slice = doc.slice(region.start, region.end);
        assert.ok(
          slice.includes('Benefits And Strategic Considerations')
            || slice.includes('It is important to note')
            || slice.includes('Metrics And Operational Reviews'),
          `${label} (${sourceMode}): highlight slice points at flagged prose (${JSON.stringify(slice)})`,
        );
      }
    }
  }

  // Destination-aware hard-wrap check: wrapped code inside a CRLF/mixed list fence is masked,
  // and wrapped prose after it keeps its exact source offset in both modes.
  const hwLines = [
    '- ~~~js',
    '  This line inside the fence is wrapped right around seventy characters',
    '  and continues onto a second seventy character line inside the fenced',
    '  block so it would trigger hard wrap if the list fence were unmasked',
    '  ~~~',
    '',
    'The deployment script ran through every shard in the primary cluster and',
    'verified that the replication queue stayed below the warning limit while',
    'the standby nodes finished catching up on the overnight log segments for',
    'every region in the pool.',
  ];
  for (const [label, doc] of [
    ['LF', hwLines.join('\n')],
    ['CRLF', hwLines.join('\r\n')],
    ['mixed', hwLines.slice(0, 5).join('\r\n') + '\n\n' + hwLines.slice(6).join('\r\n')],
  ]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode, destination: 'literal-newlines' });
      const hw = r.issues.filter((i) => i.type === 'hard-wrap-artifact');
      assert.equal(hw.length, 1, `${label} (${sourceMode}): hard-wrap fires once on prose after fence`);
      assert.equal(hw[0].index, doc.indexOf('The deployment script'), `${label} (${sourceMode}): hard-wrap offset matches source`);
    }
  }
});

test('#501: CRLF keeps NEL and all other fail-closed list-item fence refusals intact', () => {
  const bareCrCases = [
    ['bare CR only', '- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE, [4]],
    ['bare CR at EOF after CRLF fence', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE + '\r', [4]],
    ['CR before CRLF (\\r\\r\\n)', '- ~~~\r\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE, [4]],
    ['CRLF then bare CR (\\r\\n\\r)', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r' + DASH_PROSE, [4]],
    ['bare CR inside body of CRLF fence', '- ~~~\r\n  x — y\r~~~\r\n  ~~~\r\n\r\n' + DASH_PROSE, [5]],
  ];
  for (const [name, text, expected] of bareCrCases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(text, sourceMode), expected, `${name} (${sourceMode})`);
    }
  }

  const acceptedUnicodeCases = [
    ['CRLF + U+2028', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n\u2028' + DASH_PROSE, [4]],
    ['CRLF + U+2029', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n\u2029' + DASH_PROSE, [4]],
    ['CRLF + ZWSP (round 12 shape)', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n\u200b' + DASH_PROSE, [4]],
  ];
  for (const [name, text, expected] of acceptedUnicodeCases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(text, sourceMode), expected, `${name} (${sourceMode})`);
    }
  }

  const refusedCrlfCases = [
    ['CRLF + tab in body', '- ~~~\r\n\tx — y\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + tab after fence', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n\tcode\r\n\r\n' + DASH_PROSE],
    ['CRLF + tab after marker', '-\t~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + trailing tab on closer', '- ~~~\r\n  code — x\r\n  ~~~\t\r\n\r\n' + DASH_PROSE],
    ['CRLF + blockquote before', '> quoted — here\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + blockquote after', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE + '\r\n\r\n> quoted'],
    ['CRLF + NBSP blockquote', '\u00a0> quoted\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + inline HTML comment outside', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\nSee <!-- note --> this.\r\n\r\n' + DASH_PROSE],
    ['CRLF + HTML block outside', '<div>\r\nhi\r\n</div>\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + adjacent ignore region outside', '<!-- avoid-ai-writing:ignore-start -->\r\nx — y\r\n<!-- avoid-ai-writing:ignore-end -->\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + frontmatter', '---\r\ntitle: test\r\n---\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + thematic break', '---\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + Setext underline', 'Title\r\n=====\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + U+200B-only line ending list item', '- ~~~\r\n  a — b\r\n\u200b\r\n  x — y\r\n  ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + roleplay marker', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n*nods* ' + DASH_PROSE],
    ['CRLF + NEL', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n\u0085' + DASH_PROSE],
    ['CRLF + unclosed list fence', '- ~~~\r\n  code — x\r\n\r\n' + DASH_PROSE],
    ['CRLF + declined opener after paragraph', 'Intro.\r\n2. ~~~\r\n   code — x\r\n   ~~~\r\n\r\n' + DASH_PROSE],
    ['CRLF + item prose right after closer (f6)', '10. ```\r\n    code — x\r\n    ```\r\n    ' + DASH_PROSE],
    ['CRLF + backtick in list info string', '- ```a`\r\n  code — x\r\n  ```\r\n\r\n' + DASH_PROSE],
    ['CRLF + trailing unclosed list fence', '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE + '\r\n\r\n- ~~~\r\n  unclosed'],
  ];
  for (const [name, text] of refusedCrlfCases) {
    const lf = text.replace(/\r\n/g, '\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const crlfResult = AIDetector.analyzeText(text, { sourceMode });
      const lfResult = AIDetector.analyzeText(lf, { sourceMode });
      assert.deepEqual(crlfResult, lfResult, `refusal parity ${name} (${sourceMode})`);
      assert.notDeepEqual(dashCount(text, sourceMode), [4], `must remain refused: ${name} (${sourceMode})`);
    }
  }
});

test('#501: differential CRLF twins of the #481 corpus match their LF verdicts with must-fail controls', () => {
  const declined = declinedOpenerCases();
  let compared = 0;
  for (const [name, lf] of [...UNCHANGED_481, ...REVIEW_481, ...declined]) {
    if (lf.includes('\r')) continue;
    const crlf = lf.replace(/\n/g, '\r\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(
        AIDetector.analyzeText(crlf, { sourceMode }),
        AIDetector.analyzeText(lf, { sourceMode }),
        `CRLF differential twin ${name} (${sourceMode})`,
      );
      compared += 1;
    }
  }
  assert.ok(compared >= 600, `expected full #481 LF corpus comparison, checked ${compared}`);

  // Must-fail controls: each pairs an accepted CRLF fence with a minimal change that must alter the verdict.
  const acceptedCrlf = '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE;
  const unclosedControl = '- ~~~\r\n  code — x\r\n\r\n' + DASH_PROSE;
  const bareCrControl = acceptedCrlf.replace(/\r\n/g, '\r');
  const trailingBareCrControl = acceptedCrlf + '\r';
  const bareCrUnclosedControl = unclosedControl.replace(/\r\n/g, '\r');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    assert.deepEqual(dashCount(acceptedCrlf, sourceMode), [4], `accepted CRLF (${sourceMode})`);
    assert.deepEqual(dashCount(unclosedControl, sourceMode), [5], `unclosed CRLF control (${sourceMode})`);
    assert.deepEqual(dashCount(bareCrControl, sourceMode), [4], `bare CR control (${sourceMode})`);
    assert.deepEqual(dashCount(trailingBareCrControl, sourceMode), [4], `trailing bare CR control (${sourceMode})`);
    assert.deepEqual(dashCount(bareCrUnclosedControl, sourceMode), [5], `unclosed bare CR control (${sourceMode})`);
  }

  // Must-fail pass controls: ignore marker and HTML comment inside a CRLF body vs outside it.
  const ignoreInBody = '- ~~~md\r\n  <!-- avoid-ai-writing:ignore-start -->\r\n  ~~~\r\n\r\n' + DASH_PROSE;
  const ignoreOutside = '<!-- avoid-ai-writing:ignore-start -->\r\n' + acceptedCrlf;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const inside = AIDetector.analyzeText(ignoreInBody, { sourceMode });
    const outside = AIDetector.analyzeText(ignoreOutside, { sourceMode });
    assert.equal(inside.stats.ignoredRegions, 0, `ignore marker in CRLF body (${sourceMode})`);
    assert.deepEqual(dashCount(ignoreInBody, sourceMode), [4], `prose after ignore-in-body (${sourceMode})`);
    assert.equal(outside.stats.ignoredRegions, 1, `ignore marker outside CRLF fence (${sourceMode})`);
    assert.equal(outside.tooShort, true, `unclosed ignore outside hides CRLF document (${sourceMode})`);
  }

  const commentInBody = '- ~~~html\r\n  <!-- c — x\r\n  ~~~\r\n\r\n' + DASH_PROSE;
  const commentBefore = '<!-- note -->\r\n\r\n' + acceptedCrlf;
  const commentAfter = acceptedCrlf + '\r\n\r\n<!-- note -->';
  const inlineCommentBefore = 'See <!-- note --> here.\r\n\r\n' + acceptedCrlf;
  const inlineCommentAfter = acceptedCrlf + '\r\n\r\nSee <!-- note --> here.';
  const renderedInside = AIDetector.analyzeText(commentInBody, { sourceMode: 'rendered-markdown' });
  const renderedBefore = AIDetector.analyzeText(commentBefore, { sourceMode: 'rendered-markdown' });
  const renderedAfter = AIDetector.analyzeText(commentAfter, { sourceMode: 'rendered-markdown' });
  const renderedInlineBefore = AIDetector.analyzeText(inlineCommentBefore, { sourceMode: 'rendered-markdown' });
  const renderedInlineAfter = AIDetector.analyzeText(inlineCommentAfter, { sourceMode: 'rendered-markdown' });
  assert.equal(renderedInside.stats.maskedHtmlComments, 0, 'comment inside CRLF fence body stays unmasked');
  assert.deepEqual(dashCount(commentInBody, 'rendered-markdown'), [4], 'prose after comment-in-body is read');
  assert.equal(renderedBefore.stats.maskedHtmlComments, 1, 'standalone comment before CRLF fence is masked');
  assert.deepEqual(dashCount(commentBefore, 'rendered-markdown'), [4], 'standalone comment before keeps CRLF list fence');
  assert.equal(renderedAfter.stats.maskedHtmlComments, 1, 'standalone comment after CRLF fence is masked');
  assert.deepEqual(dashCount(commentAfter, 'rendered-markdown'), [4], 'standalone comment after keeps CRLF list fence');
  assert.equal(renderedInlineBefore.stats.maskedHtmlComments, 1, 'inline comment before CRLF fence is masked');
  assert.deepEqual(dashCount(inlineCommentBefore, 'rendered-markdown'), [1], 'inline comment before still refuses CRLF list fence');
  assert.equal(renderedInlineAfter.stats.maskedHtmlComments, 0, 'refused closer still hides trailing inline comment like LF/main');
  assert.deepEqual(dashCount(inlineCommentAfter, 'rendered-markdown'), [1], 'inline comment after still refuses CRLF list fence');
});

test('#501: standalone complete single-line HTML comments work with simple list-item fences in both modes', () => {
  // Migrated positive equivalent of the former "refused: a comment at a line start" snapshot case,
  // plus leading/trailing/indented/empty/space-bounded/top-fence combinations across LF, CRLF, and mixed.
  const commentCases = [
    ['migrated: comment between fence and prose', '- ~~~\n  x — y\n  ~~~\n\n<!-- note -->\n\n' + DASH_PROSE, 1],
    ['comment before fence at BOF', '<!-- note -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
    ['comment after prose at EOF without newline', '- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE + '\n\n<!-- note -->', 1],
    ['comment after prose at EOF with trailing newline', '- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE + '\n\n<!-- note -->\n', 1],
    ['comment indented 3 spaces with trailing spaces', '   <!-- note -->   \n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
    ['empty comment <!---->', '<!---->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
    ['comment with internal double hyphen', '<!-- section--draft -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
    ['comment mentioning ignore marker text in prose', '<!-- see avoid-ai-writing:ignore-start in docs -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
    ['space-only blank lines around comment', 'Intro.\n   \n<!-- note -->\n   \n- ~~~\n  code — x\n  ~~~\n   \n' + DASH_PROSE, 1],
    ['multiple standalone comments around sibling fences', '<!-- c1 -->\n\n- ~~~\n  a — b\n  ~~~\n\n<!-- c2 -->\n\n1. ```js\n   const v = "c — d";\n   ```\n\n<!-- c3 -->\n\n' + DASH_PROSE, 3],
    ['standalone comment plus top-level fence holding comment', '<!-- outside -->\n\n```html\n<!-- inside top fence -->\n```\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
    ['standalone comment plus list fence holding comment', '<!-- outside -->\n\n- ~~~html\n  <!-- inside list fence — x -->\n  ~~~\n\n' + DASH_PROSE, 1],
    ['comment inside loose list item at 2-space indent', '- item\n\n  <!-- note -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE, 1],
  ];
  const toMixedEol = (s) => {
    const parts = s.split('\n');
    return parts.slice(0, -1).map((p, idx) => p + (idx % 2 === 0 ? '\r\n' : '\n')).join('') + parts[parts.length - 1];
  };
  for (const [name, lf, expectedComments] of commentCases) {
    const crlf = lf.replace(/\n/g, '\r\n');
    const mixed = toMixedEol(lf);
    for (const [eolLabel, doc] of [['LF', lf], ['CRLF', crlf], ['mixed', mixed]]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const r = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(dashCount(doc, sourceMode), [4], `${name} ${eolLabel} (${sourceMode})`);
        assert.equal(r.stats.ignoredRegions, 0, `${name} ${eolLabel} ignoredRegions (${sourceMode})`);
        assert.equal(
          r.stats.maskedHtmlComments,
          sourceMode === 'rendered-markdown' ? expectedComments : 0,
          `${name} ${eolLabel} maskedHtmlComments (${sourceMode})`,
        );
        if (eolLabel !== 'LF') {
          assert.deepEqual(r, AIDetector.analyzeText(lf, { sourceMode }), `${name} ${eolLabel} parity (${sourceMode})`);
        }
      }
    }
  }

  // Plain mode preserves HTML comment visibility (em dashes, spaced --, and TODO placeholders stay visible),
  // while rendered-markdown masks the comment and both modes mask the list-item fence.
  for (const commentWithDash of [
    '<!-- note — draft -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE,
    '<!-- section -- draft -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE,
  ]) {
    assert.deepEqual(dashCount(commentWithDash, 'plain'), [5], 'plain counts dash inside standalone comment');
    assert.deepEqual(dashCount(commentWithDash, 'rendered-markdown'), [4], 'rendered-markdown masks dash inside standalone comment');
  }

  const commentWithTodo = '<!-- TODO: fill in numbers -->\r\n\r\n- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' + DASH_PROSE;
  const plainTodo = AIDetector.analyzeText(commentWithTodo, { sourceMode: 'plain' });
  const renderedTodo = AIDetector.analyzeText(commentWithTodo, { sourceMode: 'rendered-markdown' });
  assert.deepEqual(dashCount(commentWithTodo, 'plain'), [4], 'plain still reads prose after fence with TODO comment');
  assert.deepEqual(dashCount(commentWithTodo, 'rendered-markdown'), [4], 'rendered-markdown reads prose after fence with TODO comment');
  const plainPlaceholder = plainTodo.issues.filter((i) => i.type === 'ai-placeholder');
  assert.equal(plainPlaceholder.length, 1, 'plain mode still flags placeholder HTML comment');
  assert.equal(plainPlaceholder[0].index, 0, 'plain placeholder offset matches CRLF source');
  assert.equal(renderedTodo.issues.filter((i) => i.type === 'ai-placeholder').length, 0, 'rendered-markdown masks placeholder comment');
  assert.equal(renderedTodo.stats.maskedHtmlComments, 1);
});

test('#501: standalone well-formed ignore-marker pairs work with simple list-item fences in both modes', () => {
  // Migrated positive equivalent of the former "refused: an ignore region" snapshot case,
  // plus position, indentation, casing, empty/multi-paragraph bodies, and combined comments.
  const ignoreCases = [
    [
      'migrated: ignore region before fence',
      '<!-- avoid-ai-writing:ignore-start -->\nx — y\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE,
      1,
      0,
    ],
    [
      'ignore region between fence and prose',
      '- ~~~\n  code — x\n  ~~~\n\n<!-- avoid-ai-writing:ignore-start -->\nWe should delve — into — this.\n<!-- avoid-ai-writing:ignore-end -->\n\n' + DASH_PROSE,
      1,
      0,
    ],
    [
      'ignore region at EOF without trailing newline',
      '- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-start -->\ndelve — x\n<!-- avoid-ai-writing:ignore-end -->',
      1,
      0,
    ],
    [
      'empty ignore region',
      '<!-- avoid-ai-writing:ignore-start -->\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE,
      1,
      0,
    ],
    [
      'multi-paragraph ignore region with blank lines and inline code',
      '<!-- avoid-ai-writing:ignore-start -->\nFirst — ignored paragraph with `code` and stray `.\n\nSecond — ignored paragraph.\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE,
      1,
      0,
    ],
    [
      'indented and uppercase ignore markers with trailing spaces',
      '   <!--   AVOID-AI-WRITING:IGNORE-START   -->   \n    indented ignored text — x\n- ignored list item\n   <!--   AVOID-AI-WRITING:IGNORE-END   -->   \n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE,
      1,
      0,
    ],
    [
      'two ignore regions and two standalone comments around two fences',
      '<!-- c1 -->\n\n<!-- avoid-ai-writing:ignore-start -->\nignored one — delve\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  a — b\n  ~~~\n\n<!-- avoid-ai-writing:ignore-start -->\nignored two — tapestry\n\nstill ignored\n<!-- avoid-ai-writing:ignore-end -->\n\n1. ```js\n   <!-- avoid-ai-writing:ignore-start -->\n   const x = "c — d";\n   ```\n\n<!-- c2 -->\n\n' + DASH_PROSE,
      2,
      2,
    ],
    [
      'ignore region containing ZWSP',
      '<!-- avoid-ai-writing:ignore-start -->\n\u200bx\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE,
      1,
      0,
    ],
  ];
  const toMixedEol = (s) => {
    const parts = s.split('\n');
    return parts.slice(0, -1).map((p, idx) => p + (idx % 2 === 0 ? '\r\n' : '\n')).join('') + parts[parts.length - 1];
  };
  for (const [name, lf, expectedIgnored, expectedComments] of ignoreCases) {
    const crlf = lf.replace(/\n/g, '\r\n');
    const mixed = toMixedEol(lf);
    for (const [eolLabel, doc] of [['LF', lf], ['CRLF', crlf], ['mixed', mixed]]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const r = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(dashCount(doc, sourceMode), [4], `${name} ${eolLabel} (${sourceMode})`);
        assert.equal(r.stats.ignoredRegions, expectedIgnored, `${name} ${eolLabel} ignoredRegions (${sourceMode})`);
        assert.equal(
          r.stats.maskedHtmlComments,
          sourceMode === 'rendered-markdown' ? expectedComments : 0,
          `${name} ${eolLabel} maskedHtmlComments (${sourceMode})`,
        );
        assert.equal(r.issues.filter((i) => i.type === 'tier1').length, 0, `${name} ${eolLabel} ignored tier1 stays hidden (${sourceMode})`);
        if (eolLabel !== 'LF') {
          assert.deepEqual(r, AIDetector.analyzeText(lf, { sourceMode }), `${name} ${eolLabel} parity (${sourceMode})`);
        }
      }
    }
  }

  // Reusing the exact same CRLF string with both comment and ignore pair across mode switches
  // keeps cached ranges and expected counts aligned.
  const sameDoc =
    '<!-- note -->\r\n\r\n' +
    '<!-- avoid-ai-writing:ignore-start -->\r\nignored — x\r\n<!-- avoid-ai-writing:ignore-end -->\r\n\r\n' +
    '- ~~~\r\n  code — x\r\n  ~~~\r\n\r\n' +
    DASH_PROSE;
  const plainFirst = AIDetector.analyzeText(sameDoc, { sourceMode: 'plain' });
  const renderedNext = AIDetector.analyzeText(sameDoc, { sourceMode: 'rendered-markdown' });
  const plainAgain = AIDetector.analyzeText(sameDoc, { sourceMode: 'plain' });
  const renderedAgain = AIDetector.analyzeText(sameDoc, { sourceMode: 'rendered-markdown' });
  assert.deepEqual(plainFirst.issues.filter((i) => i.type === 'em-dash').map((i) => i.text), ['4 em dashes in 28 words']);
  assert.deepEqual(renderedNext.issues.filter((i) => i.type === 'em-dash').map((i) => i.text), ['4 em dashes in 25 words']);
  assert.equal(plainFirst.stats.ignoredRegions, 1);
  assert.equal(plainFirst.stats.maskedHtmlComments, 0);
  assert.equal(renderedNext.stats.ignoredRegions, 1);
  assert.equal(renderedNext.stats.maskedHtmlComments, 1);
  assert.deepEqual(plainAgain, plainFirst);
  assert.deepEqual(renderedAgain, renderedNext);
});

test('#501: standalone comments and ignore pairs align across passes and preserve source offsets', () => {
  const mixedDoc =
    '<!-- avoid-ai-writing:ignore-start -->\r\n' +
    '## Ignored Title And Review Section\r\n' +
    '\r\n' +
    'It is important to note that this ignored code-base used #i1 #i2 #i3 #i4 #i5 #i6 — skipped.\n' +
    '<!-- avoid-ai-writing:ignore-end -->\r\n' +
    '\r\n' +
    '<!-- TODO: add benchmark notes -->\r\n' +
    '\n' +
    '## Benefits And Strategic Considerations\r\n' +
    '\r\n' +
    '- ~~~md\r\n' +
    '  code — one and #t1 #t2 #t3 #t4 #t5 #t6\r\n' +
    '  ~~~\r\n' +
    '\n' +
    'It is important to note that the first run moved — slowly.\n' +
    '\n' +
    '<!-- middle note -->\r\n' +
    '\r\n' +
    '1. ```js\r\n' +
    '   const x = "code-base"; // — two\n' +
    '   <!-- avoid-ai-writing:ignore-start -->\r\n' +
    '   ```\n' +
    '\r\n' +
    '<!-- avoid-ai-writing:ignore-start -->\r\n' +
    'Second ignored block.\r\n' +
    '\r\n' +
    'Still ignored with delve — three.\r\n' +
    '<!-- avoid-ai-writing:ignore-end -->\r\n' +
    '\r\n' +
    '## Metrics And Operational Reviews\r\n' +
    '\r\n' +
    '* ~~~html\n' +
    '  <!-- comment — four -->\n' +
    '  ~~~\r\n' +
    '\r\n' +
    'Then the disks failed — twice — in one week — again, and the code-base needed repair.\r\n' +
    '\r\n' +
    '<!-- trailing note -->';
  const lfDoc = mixedDoc.replace(/\r\n/g, '\n');
  const crlfDoc = lfDoc.replace(/\n/g, '\r\n');

  for (const [label, doc] of [['LF', lfDoc], ['CRLF', crlfDoc], ['mixed', mixedDoc]]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode });
      const headers = r.issues.filter((i) => i.type === 'title-case-header');
      assert.equal(headers.length, 2, `${label} (${sourceMode}): both prose headers detected and ignored header excluded`);
      assert.equal(r.issues.filter((i) => i.type === 'filler').length, 1, `${label} (${sourceMode}): only prose filler detected`);
      assert.equal(r.issues.filter((i) => i.type === 'tier1').length, 0, `${label} (${sourceMode}): ignored delve stays hidden`);
      assert.equal(r.issues.filter((i) => i.type === 'hashtag-stuff').length, 0, `${label} (${sourceMode}): fenced and ignored hashtags stay masked`);
      assert.equal(r.issues.filter((i) => i.type === 'unnecessary-hyphenation').length, 1, `${label} (${sourceMode}): only prose code-base flagged`);
      assert.equal(
        r.issues.filter((i) => i.type === 'ai-placeholder').length,
        sourceMode === 'plain' ? 1 : 0,
        `${label} (${sourceMode}): TODO comment placeholder visible only in plain mode`,
      );
      assert.deepEqual(
        r.issues.filter((i) => i.type === 'em-dash').map((i) => Number(i.text.match(/^\d+/)[0])),
        [4],
        `${label} (${sourceMode}): only prose em dashes counted`,
      );
      assert.equal(r.stats.ignoredRegions, 2, `${label} (${sourceMode}): both standalone ignore regions counted`);
      assert.equal(
        r.stats.maskedHtmlComments,
        sourceMode === 'rendered-markdown' ? 3 : 0,
        `${label} (${sourceMode}): all three standalone comments counted only in rendered-markdown`,
      );
      assertIndexedIssuesSliceExactly(doc, r.issues, `${label} (${sourceMode})`);
      assert.ok(r.highlight_sentence_for_ai.length >= 1, `${label} (${sourceMode}): highlight regions populated`);
      for (const region of r.highlight_sentence_for_ai) {
        const slice = doc.slice(region.start, region.end);
        assert.ok(
          slice.includes('Benefits And Strategic Considerations')
            || slice.includes('It is important to note')
            || slice.includes('Metrics And Operational Reviews')
            || (sourceMode === 'plain' && slice.includes('TODO: add benchmark notes')),
          `${label} (${sourceMode}): highlight slice points at flagged prose (${JSON.stringify(slice)})`,
        );
      }
    }
  }

  // Destination-aware hard-wrap check: wrapped code inside a list fence after a CRLF ignore
  // region and standalone comment stays masked, and wrapped prose after it keeps exact offsets.
  const hwLines = [
    '<!-- note -->',
    '',
    '<!-- avoid-ai-writing:ignore-start -->',
    'The ignored draft wrapped right around seventy characters on its lines and',
    'kept going onto another seventy character line inside the ignored block so',
    'it would fire if the ignore region were missed before the list fence.',
    '<!-- avoid-ai-writing:ignore-end -->',
    '',
    '- ~~~js',
    '  This line inside the fence is wrapped right around seventy characters',
    '  and continues onto a second seventy character line inside the fenced',
    '  block so it would trigger hard wrap if the list fence were unmasked',
    '  ~~~',
    '',
    'The deployment script ran through every shard in the primary cluster and',
    'verified that the replication queue stayed below the warning limit while',
    'the standby nodes finished catching up on the overnight log segments for',
    'every region in the pool.',
  ];
  for (const [label, doc] of [
    ['LF', hwLines.join('\n')],
    ['CRLF', hwLines.join('\r\n')],
    ['mixed', hwLines.slice(0, 8).join('\r\n') + '\n' + hwLines.slice(8, 13).join('\n') + '\r\n\r\n' + hwLines.slice(14).join('\r\n')],
  ]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode, destination: 'literal-newlines' });
      const hw = r.issues.filter((i) => i.type === 'hard-wrap-artifact');
      assert.equal(hw.length, 1, `${label} (${sourceMode}): hard-wrap fires once on prose after fence`);
      assert.equal(hw[0].index, doc.indexOf('The deployment script'), `${label} (${sourceMode}): hard-wrap offset matches source`);
    }
  }
});

test('#501: malformed, ambiguous, multiline, non-blank-bounded, and fence-crossing comments/markers stay fail-closed', () => {
  const fence = '- ~~~\n  code — x\n  ~~~';
  // Each entry carries [name, lf, expectedPlainDashes, expectedRenderedDashes] pinned
  // against the pre-change baseline so neither a false acceptance nor a lost fallback report can slip through.
  const refusedCases = [
    ['inline comment in prose', fence + '\n\nSee <!-- note --> here.\n\n' + DASH_PROSE, [1], [1]],
    ['comment with leading text', 'Intro <!-- note -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['comment with trailing text', '<!-- note --> tail\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['two comments on one line', '<!-- a --> <!-- b -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['nested <!-- inside comment', '<!-- a <!-- b -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['tag inside comment', '<!-- <div> -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['extra --> inside comment', '<!-- a --> b -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['angle bracket > inside comment', '<!-- a > b -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    // CommonMark ends a comment block only at "-->", so these two run to the end
    // of the text: the list-item fence stays refused, and its closer line opens
    // no fence in raw HTML, so plain mode reads all the text (#501).
    ['HTML5 --!> closer', '<!-- a --!>\n\n' + fence + '\n\n' + DASH_PROSE, [5], []],
    ['HTML5 --!> before -->', '<!-- a --!> b -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['abbreviated <!-->', '<!-->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['abbreviated <!--->', '<!--->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['abbreviated <!--> with trailing -->', '<!--> x -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['abbreviated <!---> with trailing -->', '<!---> x -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['unclosed comment before fence', '<!-- unclosed\n\n' + fence + '\n\n' + DASH_PROSE, [5], []],
    ['unclosed comment after fence', fence + '\n\n' + DASH_PROSE + '\n\n<!-- unclosed', [1], [1]],
    ['multiline comment', '<!--\nnote\n-->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['4-space indented comment', '    <!-- note -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['NBSP before comment', '\u00a0<!-- note -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['NBSP after comment', '<!-- note -->\u00a0\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['comment without blank line before', 'Intro.\n<!-- note -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['comment directly before fence', '<!-- note -->\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['comment without blank line after', '<!-- note -->\nIntro.\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['comment directly after fence closer', fence + '\n<!-- note -->\n\n' + DASH_PROSE, [1], [1]],
    ['two adjacent standalone comments', '<!-- a -->\n<!-- b -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['NBSP-only line before comment', 'Intro.\n\u00a0\n<!-- note -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['NBSP-only line after comment', '<!-- note -->\n\u00a0\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['general HTML block', '<div>\nhi\n</div>\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['inline HTML tag', 'Use <code>x</code> here.\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['bare < comparison', 'Check a < b first.\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['unclosed ignore-start before fence', '<!-- avoid-ai-writing:ignore-start -->\nx — y\n\n' + fence + '\n\n' + DASH_PROSE, [], []],
    ['unclosed ignore-start after prose', fence + '\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-start -->\nunclosed', [1], [1]],
    ['stray ignore-end before fence', '<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['stray ignore-end after prose', fence + '\n\n' + DASH_PROSE + '\n\n<!-- avoid-ai-writing:ignore-end -->', [1], [1]],
    ['nested ignore-start pair', '<!-- avoid-ai-writing:ignore-start -->\n<!-- avoid-ai-writing:ignore-start -->\nx\n<!-- avoid-ai-writing:ignore-end -->\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore-start without blank line before', 'Intro.\n<!-- avoid-ai-writing:ignore-start -->\nx\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore-end without blank line after', '<!-- avoid-ai-writing:ignore-start -->\nx\n<!-- avoid-ai-writing:ignore-end -->\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['two adjacent ignore regions without blank line', '<!-- avoid-ai-writing:ignore-start -->\na\n<!-- avoid-ai-writing:ignore-end -->\n<!-- avoid-ai-writing:ignore-start -->\nb\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['4-space indented ignore-start', '    <!-- avoid-ai-writing:ignore-start -->\nx\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['4-space indented ignore-end', '<!-- avoid-ai-writing:ignore-start -->\nx\n    <!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [], []],
    ['ignore-start with trailing text', '<!-- avoid-ai-writing:ignore-start --> extra\nx\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing list-item fence', '<!-- avoid-ai-writing:ignore-start -->\n- ~~~\n  a — b\n  ~~~\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [], []],
    ['ignore region containing top-level fence', '<!-- avoid-ai-writing:ignore-start -->\n```\na — b\n```\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing unclosed top-level fence', '<!-- avoid-ai-writing:ignore-start -->\n```\na — b\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [], []],
    ['ignore region containing HTML comment', '<!-- avoid-ai-writing:ignore-start -->\n<!-- inner -->\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing HTML tag', '<!-- avoid-ai-writing:ignore-start -->\n<pre>x</pre>\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing thematic break', '<!-- avoid-ai-writing:ignore-start -->\n---\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing blockquote', '<!-- avoid-ai-writing:ignore-start -->\n> quoted\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing U+FEFF-only line', '<!-- avoid-ai-writing:ignore-start -->\n\uFEFF\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing roleplay marker', '<!-- avoid-ai-writing:ignore-start -->\n*nods*\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['ignore region containing tab', '<!-- avoid-ai-writing:ignore-start -->\n\tx\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE, [1], [1]],
    ['fence-crossing ignore marker', '<!-- avoid-ai-writing:ignore-start -->\n\n- ~~~\n  code — x\n<!-- avoid-ai-writing:ignore-end -->\n  ~~~\n\n' + DASH_PROSE, [], []],
  ];
  for (const [name, lf, expectedPlain, expectedRendered] of refusedCases) {
    const crlf = lf.replace(/\n/g, '\r\n');
    for (const [sourceMode, expected] of [['plain', expectedPlain], ['rendered-markdown', expectedRendered]]) {
      const lfResult = AIDetector.analyzeText(lf, { sourceMode });
      const crlfResult = AIDetector.analyzeText(crlf, { sourceMode });
      assert.deepEqual(crlfResult, lfResult, `refusal LF/CRLF parity: ${name} (${sourceMode})`);
      assert.deepEqual(dashCount(lf, sourceMode), expected, `exact refusal fallback: ${name} (${sourceMode})`);
    }
  }

  // A multiline HTML comment wrapping a list-item fence stays refused (plain reads the comment
  // text, and the closer line opens no fence there; rendered-markdown masks the entire comment).
  const wrappedByComment = '<!--\n' + fence + '\n-->\n\n' + DASH_PROSE;
  for (const doc of [wrappedByComment, wrappedByComment.replace(/\n/g, '\r\n')]) {
    assert.deepEqual(dashCount(doc, 'plain'), [5], 'multiline comment wrapping list fence stays refused in plain');
    const rendered = AIDetector.analyzeText(doc, { sourceMode: 'rendered-markdown' });
    assert.equal(rendered.stats.maskedHtmlComments, 1, 'multiline comment wrapping list fence is masked in rendered-markdown');
    assert.deepEqual(dashCount(doc, 'rendered-markdown'), [4], 'prose after multiline comment is read in rendered-markdown');
  }
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    assert.deepEqual(
      AIDetector.analyzeText(wrappedByComment.replace(/\n/g, '\r\n'), { sourceMode }),
      AIDetector.analyzeText(wrappedByComment, { sourceMode }),
      `multiline comment wrapping list fence LF/CRLF parity (${sourceMode})`,
    );
  }

  // Pass-agreement regressions: a top-level fence with a trailing NBSP closer refuses up front
  // when a later ignore-marker line exists (preventing findIgnoreMarkers from closing where
  // maskCode stays open), but stays accepted when no later ignore-marker line can disagree.
  const nbspCloserDisagreementCases = [
    [
      'NBSP closer before ignore pair',
      '- ```\n  code — x\n  ```\n\n' +
        '~~~\ntop\n~~~\u00a0\n\n' +
        '<!-- avoid-ai-writing:ignore-start -->\nignored\n<!-- avoid-ai-writing:ignore-end -->\n\n' +
        DASH_PROSE,
    ],
    [
      'NBSP closer flipping top-fence parity before ignore pair',
      '- ```\n  code — x\n  ```\n\n' +
        '~~~\ntop\n~~~\u00a0\n~~~\n\n' +
        '<!-- avoid-ai-writing:ignore-start -->\nignored\n<!-- avoid-ai-writing:ignore-end -->\n\n' +
        DASH_PROSE,
    ],
  ];
  for (const [name, lf] of nbspCloserDisagreementCases) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const r = AIDetector.analyzeText(doc, { sourceMode });
        assert.equal(r.stats.ignoredRegions, 0, `${name}: refuses up front before ignore pass (${sourceMode})`);
        assert.deepEqual(dashCount(doc, sourceMode), [1], `${name}: refuses list fence in maskCode too (${sourceMode})`);
      }
    }
  }

  // Baseline preservation when ignore scanning cannot disagree with a trailing NBSP closer:
  // no ignore text at all, mere marker-like comment/prose text, or an ignore pair strictly before the closer.
  const nbspCloserAcceptedCases = [
    [
      'later top-level backtick fence with NBSP closer and no ignore text',
      fence + '\n\n' + DASH_PROSE + '\n\n```\nx\n```\u00a0\n',
      0,
      0,
    ],
    [
      'later NBSP closer with mere marker-like comment text',
      '<!-- see avoid-ai-writing:ignore-start in docs -->\n\n' + fence + '\n\n' + DASH_PROSE + '\n\n```\nx\n```\u00a0\n',
      0,
      1,
    ],
    [
      'later NBSP closer with mere marker-like prose text',
      'Note on avoid-ai-writing:ignore-start usage.\n\n' + fence + '\n\n' + DASH_PROSE + '\n\n```\nx\n```\u00a0\n',
      0,
      0,
    ],
    [
      'ignore pair strictly before later NBSP closer',
      '<!-- avoid-ai-writing:ignore-start -->\nignored — x\n<!-- avoid-ai-writing:ignore-end -->\n\n' +
        fence + '\n\n' + DASH_PROSE + '\n\n```\nx\n```\u00a0\n',
      1,
      0,
    ],
  ];
  for (const [name, lf, expectedIgnored, expectedComments] of nbspCloserAcceptedCases) {
    const crlf = lf.replace(/\n/g, '\r\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const lfResult = AIDetector.analyzeText(lf, { sourceMode });
      const crlfResult = AIDetector.analyzeText(crlf, { sourceMode });
      assert.deepEqual(crlfResult, lfResult, `${name}: LF/CRLF parity (${sourceMode})`);
      assert.deepEqual(dashCount(lf, sourceMode), [4], `${name}: preserves list fence and intervening prose (${sourceMode})`);
      assert.equal(lfResult.stats.ignoredRegions, expectedIgnored, `${name}: ignoredRegions (${sourceMode})`);
      assert.equal(
        lfResult.stats.maskedHtmlComments,
        sourceMode === 'rendered-markdown' ? expectedComments : 0,
        `${name}: maskedHtmlComments (${sourceMode})`,
      );
    }
  }

  // Must-fail perturbation controls: each pairs an accepted comment or ignore doc with a minimal
  // change that must flip the verdict.
  const acceptedComment = '<!-- note -->\n\n' + fence + '\n\n' + DASH_PROSE;
  const acceptedIgnore = '<!-- avoid-ai-writing:ignore-start -->\nx — y\n<!-- avoid-ai-writing:ignore-end -->\n\n' + fence + '\n\n' + DASH_PROSE;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    assert.deepEqual(dashCount(acceptedComment, sourceMode), [4], `accepted comment control (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedComment.replace('\n\n', '\n'), sourceMode), [1], `dropping blank after comment refuses (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedComment.replace('note', 'a > b'), sourceMode), [1], `adding > inside comment refuses (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedComment.replace('<!-- note -->', '<!-->'), sourceMode), [1], `abbreviating comment to <!--> refuses (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedIgnore, sourceMode), [4], `accepted ignore control (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedIgnore.replace('\n\n', '\n'), sourceMode), [1], `dropping blank after ignore-end refuses (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedIgnore.replace('x — y', 'x < y'), sourceMode), [1], `adding < inside ignore body refuses (${sourceMode})`);
    assert.deepEqual(dashCount(acceptedIgnore.replace('<!-- avoid-ai-writing:ignore-end -->\n', ''), sourceMode), [], `dropping ignore-end masks to EOF (${sourceMode})`);
  }

  // Unchanged behavior on documents with comments/ignore pairs and NO list-item fences.
  const noListFence =
    '<!-- note — x -->\n\n' +
    '<!-- avoid-ai-writing:ignore-start -->\nWe should delve — into — this.\n<!-- avoid-ai-writing:ignore-end -->\n\n' +
    '```html\n<!-- inside top fence — y -->\n```\n\n' +
    DASH_PROSE;
  for (const doc of [noListFence, noListFence.replace(/\n/g, '\r\n')]) {
    const plain = AIDetector.analyzeText(doc, { sourceMode: 'plain' });
    const rendered = AIDetector.analyzeText(doc, { sourceMode: 'rendered-markdown' });
    assert.deepEqual(dashCount(doc, 'plain'), [5], 'no-list-fence plain counts comment + prose dashes');
    assert.deepEqual(dashCount(doc, 'rendered-markdown'), [4], 'no-list-fence rendered-markdown masks comment');
    assert.equal(plain.stats.ignoredRegions, 1);
    assert.equal(plain.stats.maskedHtmlComments, 0);
    assert.equal(rendered.stats.ignoredRegions, 1);
    assert.equal(rendered.stats.maskedHtmlComments, 1);
    assert.equal(plain.issues.filter((i) => i.type === 'tier1').length, 0);
    assert.equal(rendered.issues.filter((i) => i.type === 'tier1').length, 0);
  }
});

test('#501: standalone comments and ignore pairs keep list-item fence scan linear on cold runs', () => {
  const tail = '## Benefits And Strategic Considerations\r\n\r\n' + DASH_PROSE;
  const timeCold = (build, base, options, limit = 8) => {
    const smallPair = [build(base, 0), build(base, 1)];
    const largePair = [build(base * 4, 0), build(base * 4, 1)];
    const runBatch = (pair, batch) => {
      const started = performance.now();
      for (let i = 0; i < batch; i += 1) AIDetector.analyzeText(pair[i & 1], options);
      return performance.now() - started;
    };
    const single = Math.max(Math.min(runBatch(smallPair, 1), runBatch(smallPair, 1), runBatch(smallPair, 1)), 0.05);
    const batch = Math.min(2000, Math.max(2, Math.ceil(20 / single)));
    let best = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const totals = { small: Infinity, large: Infinity };
      for (let run = 0; run < 3; run += 1) {
        totals.small = Math.min(totals.small, runBatch(smallPair, batch * 4) / 4);
        totals.large = Math.min(totals.large, runBatch(largePair, batch));
      }
      if (!best || totals.large / totals.small < best.large / best.small) best = totals;
      if (best.large < best.small * limit) break;
    }
    return best;
  };
  const runs = [
    ['standalone comments + list fences (CRLF)', (n, alt) => ('<!-- n -->\r\n\r\n- ~~~\r\n  x\r\n  ~~~\r\n\r\n').repeat(n) + tail + (alt ? ' ' : ''), 250],
    ['standalone ignore pairs + list fences (CRLF)', (n, alt) => ('<!-- avoid-ai-writing:ignore-start -->\r\nx\r\n<!-- avoid-ai-writing:ignore-end -->\r\n\r\n- ~~~\r\n  x\r\n  ~~~\r\n\r\n').repeat(n) + tail + (alt ? ' ' : ''), 200],
    ['long hyphenated comment + list fence', (n, alt) => '<!--' + '-'.repeat(n) + '-->\r\n\r\n- ~~~\r\n  x\r\n  ~~~\r\n\r\n' + tail + (alt ? ' ' : ''), 2000],
  ];
  for (const [name, build, base] of runs) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      for (const size of [base, base * 4]) {
        const result = AIDetector.analyzeText(build(size, 0), { sourceMode });
        assert.ok(!result.tooLong, `${name} (${sourceMode}) n=${size} must stay under the word cap`);
        assert.ok(
          result.issues.some((i) => i.type === 'title-case-header'),
          `${name} (${sourceMode}) n=${size} must reach fence-aware scoring`,
        );
      }
      const { small, large } = timeCold(build, base, { sourceMode });
      assert.ok(large < small * 8, `${name} (${sourceMode}): 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
    }
  }
});

test('#501: CRLF list-item fence scan stays linear on cold runs under the word cap', () => {
  const tail = '## Benefits And Strategic Considerations\r\n\r\n' + DASH_PROSE;
  // Alternate two distinct strings per call so simpleListCache misses every time,
  // and keep 4x under MAX_WORDS so both sizes reach downstream fence-aware scoring.
  const runs = [
    ['simple fences (CRLF)', (n, alt) => '- ~~~\r\n  x\r\n  ~~~\r\n'.repeat(n) + '\r\n' + tail + (alt ? ' ' : ''), 500],
    ['refused openers (CRLF)', (n, alt) => 'Examples start here.\r\n' + '2. ~~~\r\n'.repeat(n) + tail + (alt ? ' ' : ''), 1000],
  ];
  const timeCold = (build, base, options, limit = 8) => {
    const smallPair = [build(base, 0), build(base, 1)];
    const largePair = [build(base * 4, 0), build(base * 4, 1)];
    const runBatch = (pair, batch) => {
      const started = performance.now();
      for (let i = 0; i < batch; i += 1) AIDetector.analyzeText(pair[i & 1], options);
      return performance.now() - started;
    };
    const single = Math.max(Math.min(runBatch(smallPair, 1), runBatch(smallPair, 1), runBatch(smallPair, 1)), 0.05);
    const batch = Math.min(2000, Math.max(2, Math.ceil(20 / single)));
    let best = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const totals = { small: Infinity, large: Infinity };
      for (let run = 0; run < 3; run += 1) {
        totals.small = Math.min(totals.small, runBatch(smallPair, batch * 4) / 4);
        totals.large = Math.min(totals.large, runBatch(largePair, batch));
      }
      if (!best || totals.large / totals.small < best.large / best.small) best = totals;
      if (best.large < best.small * limit) break;
    }
    return best;
  };
  for (const [name, build, base] of runs) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      for (const size of [base, base * 4]) {
        const result = AIDetector.analyzeText(build(size, 0), { sourceMode });
        assert.ok(!result.tooLong, `${name} (${sourceMode}) n=${size} must stay under the word cap`);
        assert.ok(
          result.issues.some((i) => i.type === 'title-case-header'),
          `${name} (${sourceMode}) n=${size} must reach fence-aware scoring`,
        );
      }
      const { small, large } = timeCold(build, base, { sourceMode });
      assert.ok(large < small * 8, `${name} (${sourceMode}): 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
    }
  }
});

// #501: an item line may follow indented code with no blank line between
// ("    echo hi" then "2. ~~~"). CommonMark ends an indented code block at the
// first line indented less than four columns, and the list that starts there
// needs no "1." to interrupt because the preceding block is code, not a
// paragraph. The predecessor is accepted only when the indented run itself
// began at the start of the text or after a blank line: a four-space line that
// continues a paragraph is lazy continuation text, where only "1." can start a
// list, and that case stays refused below.
test('#501: a list-item fence right after indented code is read as CommonMark reads it', () => {
  const shapes = [
    ['ordered', '    echo hi\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['ordered starting at 1', '    echo hi\n1. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['two code lines', '    a = 1\n    b = 2\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['bullet', '    echo hi\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['eight-column code', '        echo hi\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['code inside an item', '- item\n\n    code\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    // Six columns is the item's content column (2) plus four, so this
    // predecessor really is code inside the item and the opener is read as one.
    // Control: the item-prose rule pinned in the refused list below must not
    // reach this shape.
    ['code at the item\'s own code indentation', '- item\n\n      code\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    // The same boundary with the opener inside the item: the opener sits at
    // the item's content column, so the item-prose rule is checked rather than
    // bypassed by the column-0 reset, and six columns of code is still code.
    ['indented opener after code at the item code indentation', '- item\n\n      code\n  2. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE],
    ['blank line inside the code run', '    a\n\n    b\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['sibling item after the fence', '    echo hi\n2. ~~~\n   x — y\n   ~~~\n3. ~~~\n   p — q\n   ~~~\n\n' + DASH_PROSE],
  ];
  for (const [name, lf] of shapes) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const result = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(
          result.issues.filter((i) => i.type === 'em-dash').map((i) => Number(i.text.match(/^\d+/)[0])),
          [4],
          `${name} (${sourceMode}): the fence closes, so only the prose dashes count`,
        );
        assertIndexedIssuesSliceExactly(doc, result.issues, `${name} (${sourceMode})`);
      }
    }
  }

  // Still refused, so read exactly as main reads it: a four-space line that
  // continues a paragraph is not code, and a closer followed directly by prose
  // leaves later passes disagreeing. Both keep their pre-change verdict, pinned
  // here as counts rather than left to the snapshots.
  const refused = [
    ['four-space line continuing a paragraph, 2.', 'Para\n    more text\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['four-space run right after a top-level fence', '~~~\na\n~~~\n    code\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['prose directly after the closer', '    echo hi\n2. ~~~\n   x — y\n   ~~~\n' + DASH_PROSE, [1]],
    // A four-space line inside "- item" is the item's own paragraph, not code:
    // from content column 2, code needs six columns. So the indented opener can
    // only continue that paragraph, where an ordered list needs "1." to
    // interrupt, and the dashes inside it stay visible as CommonMark renders
    // them. The blank line after the closer keeps the scan acceptable, so these
    // two entries pin the item rule rather than the closer rule above.
    ['four-space line inside a list item is item prose', '- item\n\n    text\n  2. ~~~\n     x — y\n     ~~~\n\nafter — z\n' + DASH_PROSE, [6]],
    ['four-space line inside a list item is item prose, dash in the paragraph', '- item\n\n    text — t\n  2. ~~~\n     x — y\n     ~~~\n\nafter — z\n' + DASH_PROSE, [7]],
    // A deeper line of the run stays paragraph text too: indented code cannot
    // interrupt a paragraph, so the run's starting column is the one that
    // decides whether it is code.
    ['deeper continuation line inside a list item', '- item\n\n    text\n      more\n  2. ~~~\n     x — y\n     ~~~\n\nafter\n' + DASH_PROSE, [5]],
    // The item opened by an accepted fence item also sets the content column,
    // so the indented paragraph and opener that follow stay refused. The scan
    // then refuses the document and reads it as main does, with no dash hidden
    // relative to main.
    ['four-space paragraph after an accepted list-item fence', '- ~~~\n  a\n  ~~~\n\n    text — t\n  2. ~~~\n     x — y\n     ~~~\n\nafter — z\n' + DASH_PROSE, []],
  ];
  for (const [name, lf, expected] of refused) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        assert.deepEqual(dashCount(doc, sourceMode), expected, `${name} (${sourceMode}): still refused`);
      }
    }
  }
});

// #501: an ATX heading (0-3 spaces, 1-6 "#", then space or line end) ends on
// its own line, so a bullet or ordered list item on the next line starts a new
// list directly (no "1." requirement, because the heading is not a paragraph).
test('#501: bare CR and ordinary U+2028/U+2029 work in list-item fences with pass alignment and offsets', () => {
  const acceptedCases = [
    ['bare CR bullet fence', '- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE, [4]],
    ['bare CR top fence then list fence', '~~~\rtop — x\r~~~\r\r- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE, [4]],
    ['mixed LF/CRLF/bare CR with comment and ignore pair',
      '<!-- note -->\r\r<!-- avoid-ai-writing:ignore-start -->\r\nignored — text\r<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE,
      [4]],
    ['U+2028 in fence info and body', '- ~~~js\u2028meta\r  x\u2028y — z\r  ~~~\r\r' + DASH_PROSE, [4]],
    ['U+2029 inside prose after fence', '- ~~~\n  code — x\n  ~~~\n\n\u2029' + DASH_PROSE, [4]],
    ['bare CR inline code before list fence', 'Use `a\rb` here.\r\r- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE, [4]],
    ['U+2028 followed by fence run mid-line is not a top fence', '- ~~~\n  code — x\n  ~~~\n\nfoo\u2028~~~bar\n' + DASH_PROSE, [4]],
  ];
  for (const [name, text, expected] of acceptedCases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(text, sourceMode), expected, `${name} (${sourceMode})`);
    }
  }

  // Pass alignment: ignore marker and comment inside a bare CR fence body stay inert; outside they act.
  const crIgnoreInBody = '- ~~~md\r  <!-- avoid-ai-writing:ignore-start -->\r  ~~~\r\r' + DASH_PROSE;
  const crIgnoreOutside = '<!-- avoid-ai-writing:ignore-start -->\r' + '- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const inside = AIDetector.analyzeText(crIgnoreInBody, { sourceMode });
    const outside = AIDetector.analyzeText(crIgnoreOutside, { sourceMode });
    assert.equal(inside.stats.ignoredRegions, 0, `ignore in bare CR body (${sourceMode})`);
    assert.deepEqual(dashCount(crIgnoreInBody, sourceMode), [4], `prose after ignore in bare CR body (${sourceMode})`);
    assert.equal(outside.stats.ignoredRegions, 1, `ignore outside bare CR fence (${sourceMode})`);
    assert.equal(outside.tooShort, true, `unclosed ignore outside bare CR fence (${sourceMode})`);
  }

  // Regression: MARKER_FENCE_RE must accept U+2028/U+2029 in a top-level fence
  // info string so findIgnoreMarkers cannot mistake a real ignore pair for code
  // and fool syncListFences into shifting plain-mode list-fence offsets.
  const body12 = Array.from({ length: 12 }, (_, idx) => `line ${idx}`).join('\r\n');
  const unicodeTopFenceIgnoreRepro = [
    '~~~~ a\u2028b',
    '<!-- avoid-ai-writing:ignore-start -->',
    body12,
    '<!-- avoid-ai-writing:ignore-end -->',
    '~~~~',
    '',
    '- ~~~',
    '  code',
    '  tail — one — two — three — four — five',
    '  ~~~',
    '',
    '<!-- avoid-ai-writing:ignore-start -->',
    body12,
    '<!-- avoid-ai-writing:ignore-end -->',
    '',
    DASH_PROSE,
  ].join('\r\n');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(unicodeTopFenceIgnoreRepro, { sourceMode });
    assert.equal(r.stats.ignoredRegions, 1, `only outside ignore pair counts (${sourceMode})`);
    assert.deepEqual(dashCount(unicodeTopFenceIgnoreRepro, sourceMode), [4], `top-fence U+2028 info + ignore pair (${sourceMode})`);
  }

  // Regression: trailing U+2028/U+2029 on a fence closer must not close the
  // fence in findIgnoreMarkers (even with no list-item fence in the document),
  // matching CommonMark, topLevelFenceRanges, and maskHtmlCommentsOutsideCode.
  for (const tail of ['\u2028', ' \u2029']) {
    const unicodeCloserDoc = [
      '~~~~',
      'x',
      '~~~~' + tail,
      '<!-- avoid-ai-writing:ignore-start -->',
      '~~~~',
      '',
      DASH_PROSE,
    ].join('\n');
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(unicodeCloserDoc, { sourceMode });
      assert.equal(r.stats.ignoredRegions, 0, `closer ${JSON.stringify(tail)} stays open (${sourceMode})`);
      assert.ok(!r.tooShort, `closer ${JSON.stringify(tail)} does not blank trailing prose (${sourceMode})`);
      assert.deepEqual(dashCount(unicodeCloserDoc, sourceMode), [4], `closer ${JSON.stringify(tail)} dash count (${sourceMode})`);
    }
  }

  // Offset alignment on mixed bare CR + CRLF + U+2028 + ignore pair + standalone comment.
  const offsetDoc = '<!-- standalone -->\r\r<!-- avoid-ai-writing:ignore-start -->\r\nskip — one\r<!-- avoid-ai-writing:ignore-end -->\r\n\r\n- ~~~\r  code\u2028line\r  ~~~\r\n\rThe team genuinely checked the logs yesterday morning and wrote a short report.';
  const expectedIdx = offsetDoc.indexOf('genuinely');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(offsetDoc, { sourceMode });
    const hit = r.issues.find((i) => i.type === 'hollow-intensifier' && i.text === 'genuinely');
    assert.ok(hit, `expected genuinely hit (${sourceMode})`);
    assert.equal(hit.index, expectedIdx, `genuinely offset matches source (${sourceMode})`);
    assert.equal(offsetDoc.slice(hit.index, hit.index + hit.text.length), 'genuinely', `slice matches (${sourceMode})`);
    assert.equal(r.stats.ignoredRegions, 1, `ignoredRegions (${sourceMode})`);
    assert.equal(r.stats.maskedHtmlComments, sourceMode === 'rendered-markdown' ? 1 : 0, `maskedHtmlComments (${sourceMode})`);
  }

  // Ambiguous lines where JS ".trim()" / "\s" / "\S" diverge from CommonMark stay refused.
  const refusedCases = [
    ['blockquote after bare CR', 'Intro.\r> quoted\r\r- ~~~\r  code — x\r  ~~~\r\r' + DASH_PROSE],
    // Also refused by older checks (closer followed by non-blank text, or
    // non-matching list opener); kept alongside the guard-only shapes below.
    ['U+2028-only line', '- ~~~\n  code — x\n  ~~~\n\u2028\n' + DASH_PROSE],
    ['spaces + U+2029-only line', '- ~~~\n  code — x\n  ~~~\n  \u2029  \n' + DASH_PROSE],
    ['list marker + U+2028', '-\u2028~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
    ['ordered marker + U+2029', '1.\u2029item\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
    ['4 spaces + U+2028', '    \u2028item\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
    ['5 spaces + U+2028', '     \u2028item\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
    ['U+2028-only line inside ignore pair', '<!-- avoid-ai-writing:ignore-start -->\n\u2028\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
    ['NEL still refused with bare CR', '- ~~~\r  code — x\r  ~~~\r\r\u0085' + DASH_PROSE],
    ['U+2028 blockquote after newline', 'Intro.\n\u2028> quoted\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
  ];
  for (const [name, text] of refusedCases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.notDeepEqual(dashCount(text, sourceMode), [4], `must remain refused: ${name} (${sourceMode})`);
    }
  }

  // Guard-only shapes (#620): every other check accepts these inputs, so
  // only AMBIGUOUS_UNICODE_SEP_LINE_RE rejects them (falling back to main's
  // 1-dash count instead of the accepted 4-dash count).
  const guardOnlyRefusedCases = [
    ['U+2028-only line after blank', '- ~~~\n  code — x\n  ~~~\n\n\u2028\n' + DASH_PROSE],
    ['spaces + U+2029-only line after blank', '- ~~~\n  code — x\n  ~~~\n\n  \u2029  \n' + DASH_PROSE],
    ['bullet marker + U+2028 item', '-\u2028item\n\n- ~~~\n  code — x\n  ~~~\n\n' + DASH_PROSE],
  ];
  for (const [name, text] of guardOnlyRefusedCases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(text, sourceMode), [1], `must remain refused by guard: ${name} (${sourceMode})`);
    }
  }

  // Document current boundary: maskHtmlCommentsOutsideCode uses JS `.trim()`
  // for blank lines, so a U+2028-only line resets to blank and makes a
  // following 4-space comment read as indented code (not masked), even though
  // scanSimpleListFences refuses the same shape.
  const sepBlankCommentDoc = 'Intro.\n\u2028\n    <!-- not masked -->\n\n' + DASH_PROSE;
  const sepBlankRes = AIDetector.analyzeText(sepBlankCommentDoc, { sourceMode: 'rendered-markdown' });
  assert.equal(sepBlankRes.stats.maskedHtmlComments, 0, 'U+2028-only line currently counts as blank in maskHtmlCommentsOutsideCode');
});

test('#620: topLevelFenceRanges ends before a bare-CR closer terminator', () => {
  // On bare CR, blankRange preserves only "\n", so extending the fence range
  // across the closer's "\r" overwrites it with a space and merges the next
  // line onto the blanked closer, dropping the 3-line hard-wrap run below.
  // The CRLF case is included as a parity control (its "\n" still separates
  // lines under blankRange).
  const wrappedAfterCloser = [
    'The scheduler picks the next job from the queue and hands it to a worker that',
    'has spare capacity, then waits for the acknowledgement before it moves on to',
    'the next entry in the list so every worker sees steady throughput over time',
    'when traffic spikes across the cluster.',
  ];
  for (const [label, eol] of [['bare CR', '\r'], ['CRLF parity control', '\r\n']]) {
    const doc = ['~~~', 'code', '~~~', ...wrappedAfterCloser].join(eol);
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode, destination: 'literal-newlines' });
      const hits = r.issues.filter((i) => i.type === 'hard-wrap-artifact');
      assert.equal(hits.length, 1, `top-level fence closer (${label}, ${sourceMode})`);
      assert.equal(hits[0].text, '3 consecutive prose lines hard-wrapped at 60–90 columns', `top-level fence closer run length (${label}, ${sourceMode})`);
    }
  }
});

test('#501: a list-item fence right after an ATX heading is read as CommonMark reads it', () => {
  const shapes = [
    ['h1 then bullet', '# Notes\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['h2 then ordered 2.', '## Notes\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['h6 indented 3 spaces then backtick', '   ###### Deep\n1. ```js\n   x — y\n   ```\n\n' + DASH_PROSE],
    ['empty ATX heading', '###\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['empty ATX heading with trailing spaces', '##   \n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['ATX heading interrupting a paragraph', 'Intro paragraph.\n# Notes\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['ATX heading then sibling list item then fence', '# Notes\n- first item\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['ATX heading then ordered item then fence', '# Notes\n2. first item\n3. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['ATX heading then fence holding ignore marker', '# Notes\n2. ~~~\n   <!-- avoid-ai-writing:ignore-start -->\n   ~~~\n\n' + DASH_PROSE],
    ['ATX heading inside a list item then nested fence', '- item\n  # Notes\n  2. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE],
  ];
  for (const [name, lf] of shapes) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const result = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(
          result.issues.filter((i) => i.type === 'em-dash').map((i) => Number(i.text.match(/^\d+/)[0])),
          [4],
          `${name} (${sourceMode}): the fence closes, so only the prose dashes count`,
        );
        assertIndexedIssuesSliceExactly(doc, result.issues, `${name} (${sourceMode})`);
      }
    }
  }

  // Non-ATX heading lines stay refused as paragraph text or existing refusals.
  const refused = [
    ['seven hashes (not an ATX heading)', '####### Too many\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['no space after hash (#hashtag)', '#hashtag\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['non-breaking space after hash', '#\u00a0Notes\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['escaped hash', '\\# Notes\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['paragraph line between heading and opener', '# Notes\nIntro\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['prose directly after closer', '# Notes\n2. ~~~\n   x — y\n   ~~~\n' + DASH_PROSE, [1]],
    ['ATX heading containing HTML tag', '# <b>Notes</b>\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['indented four-space run right after ATX heading', '# Notes\n    code\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['item after heading with different sibling delimiter', '# Notes\n1. first\n2) ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['four-space paragraph inside item after heading', '- item\n  # Notes\n\n    text\n  2. ~~~\n     x — y\n     ~~~\n\nafter — z\n' + DASH_PROSE, [6]],
  ];
  for (const [name, lf, expected] of refused) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        assert.deepEqual(dashCount(doc, sourceMode), expected, `${name} (${sourceMode}): still refused`);
      }
    }
  }
});

test('#501: a simple list-item fence interrupting a top-level paragraph is read as CommonMark reads it', () => {
  const accepted = [
    ['paragraph then dash bullet fence', 'Some paragraph text here.\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph then star bullet fence', 'Some paragraph text here.\n* ```js\n  x — y\n  ```\n\n' + DASH_PROSE],
    ['paragraph then plus bullet fence', 'Some paragraph text here.\n+ ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph then ordered 1. fence', 'Some paragraph text here.\n1. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['paragraph then ordered 1) fence', 'Some paragraph text here.\n1) ```\n   x — y\n   ```\n\n' + DASH_PROSE],
    ['paragraph then leading-zero 01. fence', 'Some paragraph text here.\n01. ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE],
    ['multi-line paragraph with 4-space continuation then bullet fence', 'First line of paragraph.\n    four-space continuation line\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['multi-line paragraph with 4-space continuation then ordered 1. fence', 'Para\n    more text\n1. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['paragraph then sibling bullet item then fence', 'Some paragraph text here.\n- first item\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph then sibling 1. item then 2. fence', 'Some paragraph text here.\n1. first item\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['paragraph with inline backtick then fence holding ignore marker', 'Use `x\n- ~~~\n  y`z\n  <!-- avoid-ai-writing:ignore-start -->\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph after closed top-level fence then bullet fence', '```\na\n```\nSome paragraph text here.\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph with non-1 ordered line directly before bullet fence', 'Intro\n2. text\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph with non-1 ordered line and indented continuation then bullet fence', 'Intro\n2. text\n  continuation\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['paragraph with empty 1. line and indented continuation then bullet fence', 'Intro\n1.\n  continuation\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
  ];
  for (const [name, lf] of accepted) {
    for (const [eolName, doc] of [['LF', lf], ['CRLF', lf.replace(/\n/g, '\r\n')], ['bare CR', lf.replace(/\n/g, '\r')]]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const result = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(
          dashCount(doc, sourceMode),
          [4],
          `${name} (${eolName}, ${sourceMode}): fence closes, so only trailing prose dashes count`,
        );
        assertIndexedIssuesSliceExactly(doc, result.issues, `${name} (${eolName}, ${sourceMode})`);
      }
    }
  }

  // Non-interrupting markers, empty items, potential link reference definitions,
  // open-item continuations, and existing refusals stay fail-closed.
  const refused = [
    ['ordered 2. cannot interrupt paragraph', 'Some paragraph text here.\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['ordered 0. cannot interrupt paragraph', 'Some paragraph text here.\n0. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    // When 10) is refused, its 4-space closer does not open a top-level fence,
    // so both the body dash and the 4 trailing prose dashes remain visible ([5]).
    ['ordered 10) cannot interrupt paragraph', 'Some paragraph text here.\n10) ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE, [5]],
    ['4-space paragraph continuation then ordered 2.', 'First line of paragraph.\n    four-space continuation line\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['empty ordered 1. item cannot interrupt paragraph', 'Some paragraph text here.\n1.\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['empty ordered 1. with spaces cannot interrupt paragraph', 'Some paragraph text here.\n1.   \n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['non-1. item line cannot interrupt paragraph', 'Some paragraph text here.\n2. items left.\n3. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['non-1. item line and indented continuation then 2. fence stays refused', 'Intro\n2. text\n  continuation\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    // Conservative scope limit: any block containing a "^ {0,3}[" line stays
    // refused (valid closer pins the guard itself rather than closer rejection).
    ['link-reference-shaped line stays refused by scope guard', '[foo]: /url\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['multi-line block with bracket-led line stays refused by scope guard', 'Intro line.\n[foo]: /url\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['bracket-led block with non-1 ordered line and continuation stays refused by scope guard', '[foo]: /url\n2. text\n  continuation\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['bracket-led block with non-1 ordered line and column-0 continuation stays refused by scope guard', '[foo]: /url "\n2. text\nhello"\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['bracket-led block with bullet line and continuation stays refused by scope guard', '[foo]: /url "\n- bar\nhello\n- ~~~\n  x — y\n  ~~~\n- "\n\n' + DASH_PROSE, [1]],
    ['indented continuation inside open item stays refused', '- first item\n  continued line\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['prose directly after closer stays refused', 'Some paragraph text here.\n- ~~~\n  x — y\n  ~~~\n' + DASH_PROSE, [1]],
    // Without a closer line, refusing the opener leaves all 5 dashes visible ([5]).
    ['unclosed opener after paragraph stays refused', 'Some paragraph text here.\n- ~~~\n  x — y\n\n' + DASH_PROSE, [5]],
  ];
  for (const [name, lf, expected] of refused) {
    for (const [eolName, doc] of [['LF', lf], ['CRLF', lf.replace(/\n/g, '\r\n')]]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        assert.deepEqual(dashCount(doc, sourceMode), expected, `${name} (${eolName}, ${sourceMode}): still refused`);
      }
    }
  }
});

// #501: an item-shaped line indented four or more columns (a deeply nested
// item) is checked against its open parent item. When its indent is 0-3
// columns past the parent's content column it sits inside the parent list, so
// a sibling fence opener at the parent indent and marker family is accepted.
// Deeper lines (content+4 or more, indented code inside the item), lines with
// no open parent, openers at another indent or marker family, continuation
// prose after the nested item, and fence-like lines stay refused.
test('#501: a deeply nested item line is checked against its parent item', () => {
  const shapes = [
    ['ordered parent, bullet child then 11.', '10. First item\n    - Nested item\n11. ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE],
    ['ordered parent, child at content+1', '1. Parent\n    - nested\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['ordered parent, child at content+2', '1. Parent\n     - nested\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['bullet parent, child at content+2', '- parent\n    - nested\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['bullet parent, child at content+3', '- parent\n     - nested\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE],
    ['other child bullet family', '10. First item\n    * Nested item\n11. ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE],
    ['two nested levels', '10. First item\n    - Nested item\n       - deeper\n11. ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE],
    ['nested ordered 2 continues parent paragraph', '1. Parent\n    2. nested\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
    ['empty nested item', '1. parent\n    -\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE],
  ];
  for (const [name, lf] of shapes) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const result = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(
          dashCount(doc, sourceMode),
          [4],
          `${name} (${sourceMode}): the fence closes, so only the prose dashes count`,
        );
        assertIndexedIssuesSliceExactly(doc, result.issues, `${name} (${sourceMode})`);
      }
    }
  }
  const refused = [
    ['over-indented child (content+4)', '- parent\n      - nested\n- ~~~\n  x — y\n  ~~~\n\n' + DASH_PROSE, [1]],
    ['fence-like nested line', '- outer\n  - inner\n    - ~~~\n      x — y\n      ~~~\n\n' + DASH_PROSE, [5]],
    ['opener at another indent', '10. First item\n    - Nested item\n  11. ~~~\n     x — y\n     ~~~\n\n' + DASH_PROSE, [5]],
    ['opener of another marker family', '- parent\n    - nested\n2. ~~~\n   x — y\n   ~~~\n\n' + DASH_PROSE, [1]],
    ['continuation prose after the child', '10. First item\n    - Nested item\n    more\n11. ~~~\n    x — y\n    ~~~\n\n' + DASH_PROSE, [5]],
  ];
  for (const [name, lf, expected] of refused) {
    for (const doc of [lf, lf.replace(/\n/g, '\r\n')]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        assert.deepEqual(dashCount(doc, sourceMode), expected, `${name} (${sourceMode}): still refused`);
      }
    }
  }
});

// #501: zero-width characters (U+200B, U+200C, U+200D, U+FEFF, U+2060) are
// non-blank ordinary characters in CommonMark. Because list-item fences are
// scanned on the raw input before normalizeText() strips them and remapped
// through sourceMap afterward, a zero-width-only line left of the item's
// content column ends the list item (rather than reading as blank), while a
// zero-width-only line at or past the content column stays inside the fence
// and simple list-item fences alongside zero-width characters close cleanly.
test('#501: zero-width-only lines and zero-width characters in list-item fence masking', () => {
  const zeroWidthChars = [
    ['U+200B', '\u200B'],
    ['U+200C', '\u200C'],
    ['U+200D', '\u200D'],
    ['U+FEFF', '\uFEFF'],
    ['U+2060', '\u2060'],
  ];

  // Zero-width-only line indented to or past the item content column stays
  // inside the list item and fence body; zero-width in prose stays accepted.
  const accepted = [
    ...zeroWidthChars.map(([label, ch]) => [
      `indented ${label}-only line inside bullet fence`,
      `- ~~~\n  a — b\n  ${ch}\n  x — y\n  ~~~\n\n${DASH_PROSE}`,
    ]),
    ...zeroWidthChars.map(([label, ch]) => [
      `indented ${label}-only line inside ordered fence`,
      `1. ~~~\n   a — b\n   ${ch}\n   x — y\n   ~~~\n\n${DASH_PROSE}`,
    ]),
    ...zeroWidthChars.map(([label, ch]) => [
      `${label} in prose after list fence`,
      `- ~~~\n  x — y\n  ~~~\n\n${ch}${DASH_PROSE}`,
    ]),
    ['leading UTF-8 BOM before intro and list fence', `\uFEFFIntro.\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['emoji ZWJ sequence in prose after list fence', `- ~~~\n  x — y\n  ~~~\n\nMy reply was \u{1F469}\u200D\u{1F4BB}. ${DASH_PROSE}`],
    ['Persian ZWNJ in prose after list fence', `- ~~~\n  x — y\n  ~~~\n\nThe word \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 means I want. ${DASH_PROSE}`],
    ['word joiner around URL after list fence', `- ~~~\n  x — y\n  ~~~\n\nSee https://example.com\u2060/notes here. ${DASH_PROSE}`],
    ['U+200B-only line after blank line after closed list fence', `- ~~~\n  x — y\n  ~~~\n\n\u200B\n${DASH_PROSE}`],
    ['U+200C-only line after blank line after closed list fence', `- ~~~\n  x — y\n  ~~~\n\n\u200C\n${DASH_PROSE}`],
    ['U+200D-only line after blank line after closed list fence', `- ~~~\n  x — y\n  ~~~\n\n\u200D\n${DASH_PROSE}`],
    ['U+2060-only line after blank line after closed list fence', `- ~~~\n  x — y\n  ~~~\n\n\u2060\n${DASH_PROSE}`],
    ['U+200B-only line before bullet fence interrupting paragraph', `Intro.\n\u200B\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B-only line before 1. fence interrupting paragraph', `Intro.\n\u200B\n1. ~~~\n   x — y\n   ~~~\n\n${DASH_PROSE}`],
    ['non-empty 1. U+200B item interrupting paragraph before 2. fence', `Intro.\n1. \u200B\n2. ~~~\n   x — y\n   ~~~\n\n${DASH_PROSE}`],
    ['4-space U+200B indented code before 2. fence', `    \u200B\n2. ~~~\n   x — y\n   ~~~\n\n${DASH_PROSE}`],
    ['fake closer with trailing U+200B inside list fence body', `- ~~~\n  a — b\n  ~~~\u200B\n  c — d\n  ~~~\n\n${DASH_PROSE}`],
    ['fake closer with leading U+200B inside list fence body', `- ~~~\n  a — b\n  \u200B~~~\n  c — d\n  ~~~\n\n${DASH_PROSE}`],
    ['fake closer with internal U+200B inside list fence body', `- ~~~\n  a — b\n  ~\u200B~~\n  c — d\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B in quoted span and outside quote before list fence', `He said "hi\u200Bthere" and \u200Bnoted it.\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B in quoted span inside list fence body', `- ~~~js\n  const s = "a\u200B — b";\n  ~~~\n\n\u200B${DASH_PROSE}`],
    ['U+200B inside standalone HTML comment before list fence', `<!-- note\u200B -->\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B-only line inside standalone ignore pair before list fence', `<!-- avoid-ai-writing:ignore-start -->\n\u200B\n<!-- avoid-ai-writing:ignore-end -->\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B inside top-level fence info string before list fence', `~~~js\u200B\ntop — x\n~~~\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B inside list-item fence info string', `- ~~~js\u200B\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B before list-item fence info word', `- ~~~\u200Bjs\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B inside existing ATX heading text', `## Notes\u200B\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['U+200B inside inline code span outside list fence', `- ~~~\n  x — y\n  ~~~\n\n\`hi\u200B — there\` and ${DASH_PROSE}`],
    ['U+200B before unescaped inline code span outside list fence', `- ~~~\n  x — y\n  ~~~\n\n\u200B\`hi — there\` and ${DASH_PROSE}`],
    ['ordinary emphasis alongside U+200B and list fence', `- ~~~\n  x — y\n  ~~~\n\n*ordinary emphasis* \u200B${DASH_PROSE}`],
  ];
  for (const [name, lf] of accepted) {
    for (const [eolName, doc] of [['LF', lf], ['CRLF', lf.replace(/\n/g, '\r\n')], ['bare CR', lf.replace(/\n/g, '\r')]]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        const r = AIDetector.analyzeText(doc, { sourceMode });
        assert.deepEqual(dashCount(doc, sourceMode), [4], `${name} (${eolName}, ${sourceMode})`);
        assertIndexedIssuesSliceExactly(doc, r.issues, `${name} (${eolName}, ${sourceMode})`);
      }
    }
  }

  // Reusing the exact same CRLF + zero-width string across mode switches keeps
  // cached list-item fence ranges aligned.
  const reusedDoc = `<!-- note\u200B -->\r\n\r\n- ~~~\r\n  code\u200B — x\r\n  ~~~\r\n\r\n\u200B${DASH_PROSE}`;
  const plainFirst = AIDetector.analyzeText(reusedDoc, { sourceMode: 'plain' });
  const renderedNext = AIDetector.analyzeText(reusedDoc, { sourceMode: 'rendered-markdown' });
  const plainAgain = AIDetector.analyzeText(reusedDoc, { sourceMode: 'plain' });
  const renderedAgain = AIDetector.analyzeText(reusedDoc, { sourceMode: 'rendered-markdown' });
  assert.deepEqual(dashCount(reusedDoc, 'plain'), [4]);
  assert.deepEqual(dashCount(reusedDoc, 'rendered-markdown'), [4]);
  assert.equal(plainFirst.stats.maskedHtmlComments, 0);
  assert.equal(renderedNext.stats.maskedHtmlComments, 1);
  assert.deepEqual(plainAgain, plainFirst);
  assert.deepEqual(renderedAgain, renderedNext);

  // Core regression & fail-closed boundaries: a zero-width-only line left of
  // the item content column is NOT blank in CommonMark and ends the list item
  // before its closer (must stay refused, never returning [4]); lines where
  // stripping zero-width alters fence/separator syntax, ambiguous U+FEFF
  // whitespace lines, homoglyphs, and roleplay markers stay fail-closed.
  const refused = [
    ...zeroWidthChars.map(([label, ch]) => [
      `${label}-only line at column 0 ends bullet list item (r2 shape)`,
      `- ~~~\n  a — b\n${ch}\n  x — y\n  ~~~\n\n${DASH_PROSE}`,
      [2],
    ]),
    ['1-space U+200B-only line (< content 2) ends bullet list item', `- ~~~\n  a — b\n \u200B\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [2]],
    ['2-space U+200B-only line (< content 3) ends ordered 1. list item', `1. ~~~\n   a — b\n  \u200B\n   x — y\n   ~~~\n\n${DASH_PROSE}`, [2]],
    ['multi-ZWSP-only line at column 0 ends bullet list item', `- ~~~\n  a — b\n\u200B\u200B\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [2]],
    ['U+200B-only line directly after closer (not blank)', `- ~~~\n  x — y\n  ~~~\n\u200B\n${DASH_PROSE}`, [1]],
    ['indented U+200B-only line directly after closer (item prose)', `- ~~~\n  x — y\n  ~~~\n  \u200B\n${DASH_PROSE}`, [1]],
    ['U+200B-only line between paragraph and 2. fence (continues para)', `Intro.\n\u200B\n2. ~~~\n   x — y\n   ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B-only line between ATX heading and 2. fence (starts para)', `# Notes\n\u200B\n2. ~~~\n   x — y\n   ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B-only line between indented code and 2. fence (starts para)', `    echo hi\n\u200B\n2. ~~~\n   x — y\n   ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B-only line before standalone comment (not blank-bounded)', `Intro.\n\u200B\n<!-- note -->\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B-only line after standalone comment (not blank-bounded)', `<!-- note -->\n\u200B\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['list closer with trailing U+200B is not a closer', `- ~~~\n  x — y\n  ~~~\u200B\n\n${DASH_PROSE}`, [1]],
    ['list closer with leading U+200B is not a closer', `- ~~~\n  x — y\n  \u200B~~~\n\n${DASH_PROSE}`, [1]],
    ['list closer with internal U+200B is not a closer', `- ~~~\n  x — y\n  ~\u200B~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B before fence-like line outside fence', `- ~~~\n  x — y\n  ~~~\n\n\u200B~~~\n${DASH_PROSE}`, [5]],
    ['U+200B inside fence-like delimiter outside fence', `- ~~~\n  x — y\n  ~~~\n\n~\u200B~~\n${DASH_PROSE}`, [5]],
    ['U+200B before list-item fence opener', `\u200B- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B lengthening top-level fence opener', `~~~\u200B~\ntop — a\n~~~\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, []],
    ...zeroWidthChars.map(([label, ch]) => [
      `${label} lengthening list-item fence opener delimiter`,
      `- ~~~${ch}~\n  code — bar\n  ~~~\n\n${DASH_PROSE}`,
      [1],
    ]),
    ['U+200B before thematic break', `\u200B---\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+FEFF before thematic break', `\uFEFF---\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B before U+2028-only line', `- ~~~\n  x — y\n  ~~~\n\n\u200B\u2028\n${DASH_PROSE}`, [1]],
    ['U+FEFF-only line after blank (JS whitespace divergence)', `- ~~~\n  x — y\n  ~~~\n\n\uFEFF\n${DASH_PROSE}`, [1]],
    ['bullet + U+FEFF (JS whitespace divergence)', `-\uFEFFitem\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['4 spaces + U+FEFF (JS whitespace divergence)', `    \uFEFFitem\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+FEFF before blockquote marker', `\uFEFF> quoted\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B before blockquote marker', `\u200B> quote\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['space + U+200B before blockquote marker', ` \u200B> quote\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ...zeroWidthChars.map(([label, ch]) => [
      `${label} synthesizing ATX ## heading`,
      `- ~~~\n  x — y\n  ~~~\n\n#${ch}# Benefits And Strategic Considerations\n\n${DASH_PROSE}`,
      [1],
    ]),
    ['U+200B synthesizing ATX # heading', `- ~~~\n  x — y\n  ~~~\n\n#\u200B Benefits And Strategic Considerations\n\n${DASH_PROSE}`, [1]],
    ['U+200B before ATX ## heading', `- ~~~\n  x — y\n  ~~~\n\n\u200B## Benefits And Strategic Considerations\n\n${DASH_PROSE}`, [1]],
    ['U+FEFF before ATX ## heading', `- ~~~\n  x — y\n  ~~~\n\n\uFEFF## Benefits And Strategic Considerations\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing unordered - list marker', `- ~~~\n  x — y\n  ~~~\n\n-\u200B **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing unordered * list marker', `- ~~~\n  x — y\n  ~~~\n\n*\u200B **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing unordered + list marker', `- ~~~\n  x — y\n  ~~~\n\n+\u200B **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing ordered 1. list marker', `- ~~~\n  x — y\n  ~~~\n\n1\u200B. **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing ordered 1) list marker', `- ~~~\n  x — y\n  ~~~\n\n1\u200B) **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B collapsing spaces into 4-space indented code', `- ~~~\n  x — y\n  ~~~\n\n \u200B   code-base\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing ATX ## heading after U+2028', `- ~~~\n  x — y\n  ~~~\n\na\u2028#\u200B# Benefits And Strategic Considerations\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing unordered - list marker after U+2029', `- ~~~\n  x — y\n  ~~~\n\na\u2029-\u200B **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing unordered - list marker after NBSP', `- ~~~\n  x — y\n  ~~~\n\n\u00A0-\u200B **Term** — description\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing table delimiter', `- ~~~\n  x — y\n  ~~~\n\n| A | B |\n| -\u200B-- | --- |\n| code-base | ok |\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing table delimiter with NBSP', `- ~~~\n  x — y\n  ~~~\n\n| A | B |\n| -\u200B-- |\u00A0--- |\n| code-base | ok |\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing link-reference definition', `\u200B[ref]: https://example.com\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B synthesizing ignore marker inside HTML comment', `<!--\u200B avoid-ai-writing:ignore-start -->\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ...zeroWidthChars.map(([label, ch]) => [
      `${label} merging two 1-backtick runs into a 2-backtick run`,
      `- ~~~\n  x — y\n  ~~~\n\n\`${ch}\` hi — there \`\`\n\n${DASH_PROSE}`,
      [1],
    ]),
    ...zeroWidthChars.map(([label, ch]) => [
      `${label} putting backslash adjacent to backtick opener`,
      `- ~~~\n  x — y\n  ~~~\n\n\\${ch}\`hi — there\`\n\n${DASH_PROSE}`,
      [1],
    ]),
    ...zeroWidthChars.map(([label, ch]) => [
      `${label} flipping backslash parity before backtick`,
      `- ~~~\n  x — y\n  ~~~\n\n\\${ch}\\\`hi — there\`\n\n${DASH_PROSE}`,
      [1],
    ]),
    ['U+200B merging backticks inside standalone HTML comment', `<!-- \`\u200B\` hi — there \`\` -->\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B inside roleplay marker stays refused', `- ~~~\n  x — y\n  ~~~\n\n*no\u200Bds* ${DASH_PROSE}`, [1]],
    ['quote-masked star hiding U+200B roleplay marker stays refused', `"*" *no\u200Bds*\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`, [1]],
    ['U+200B inside homoglyph word stays refused', `- ~~~\n  x — y\n  ~~~\n\nWe d\u200B\u0435lve ${DASH_PROSE}`, [1]],
  ];
  for (const [name, lf, expected] of refused) {
    for (const [eolName, doc] of [['LF', lf], ['CRLF', lf.replace(/\n/g, '\r\n')]]) {
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        assert.deepEqual(dashCount(doc, sourceMode), expected, `${name} (${eolName}, ${sourceMode}): stays refused`);
      }
    }
  }

  // Pass-agreement refusal: a top-level fence body line that becomes a closer
  // after zero-width removal refuses the list-item fence up front so
  // findIgnoreMarkers and topLevelFenceRanges cannot disagree.
  const phantomTopCloser = [
    '- ```',
    '  code — x',
    '  ```',
    '',
    '~~~',
    'top',
    '~~~\u200B',
    '<!-- avoid-ai-writing:ignore-start -->',
    '~~~',
    '',
    DASH_PROSE,
  ].join('\n');
  for (const doc of [phantomTopCloser, phantomTopCloser.replace(/\n/g, '\r\n')]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode });
      assert.equal(r.stats.ignoredRegions, 0, `phantom top closer keeps ignore marker inert (${sourceMode})`);
      assert.deepEqual(dashCount(doc, sourceMode), [1], `phantom top closer refuses list fence (${sourceMode})`);
    }
  }

  // Regression tests for #501 review findings:
  // 1. Inputs without zero-width characters keep exact pre-#501 behavior even
  //    when quote masking exposes a same-length homoglyph swap (`ас "я"`), and
  //    homoglyph swaps never invalidate remapped zero-width list-item fences.
  // 2. Potential *roleplay* markers hidden behind quoted/commented asterisks
  //    refuse zero-width-bearing documents up front before all passes so
  //    findIgnoreMarkers and post-normalization fenceRanges never disagree.
  // 3. Synthesized ATX headings do not produce bogus title-case-header hits.
  const cyrillicNoZw = `ас "я"\n\n- ~~~\n  x — y\n  ~~~\n\n${DASH_PROSE}`;
  const cyrillicIgnoreNoZw = `ас "я"\n\n- ~~~\n  <!-- avoid-ai-writing:ignore-start -->\n  x — y\n  ~~~\n\n${DASH_PROSE}`;
  const cyrillicIgnoreWithZw = `ас "я"\n\n- ~~~\n  <!-- avoid-ai-writing:ignore-start -->\n  x — y\n  ~~~\n\n\u200B${DASH_PROSE}`;
  for (const [label, doc] of [
    ['Cyrillic quote-masked homoglyph (no ZW)', cyrillicNoZw],
    ['Cyrillic quote-masked homoglyph + ignore in fence (no ZW)', cyrillicIgnoreNoZw],
    ['Cyrillic quote-masked homoglyph + ignore in fence (with ZW)', cyrillicIgnoreWithZw],
  ]) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode });
      assert.deepEqual(dashCount(doc, sourceMode), [4], `${label} (${sourceMode})`);
      assert.equal(r.stats.ignoredRegions, 0, `${label}: ignore marker inside fence stays inert (${sourceMode})`);
      assert.equal(r.stats.normalization.homoglyph, 2, `${label}: same-length homoglyph swap counted (${sourceMode})`);
    }
  }

  const hiddenRoleplayWithIgnore = [
    ['quote-masked star hiding ZW roleplay + ignore in fence', `"*" *no\u200Bds*\n\n- ~~~\n  <!-- avoid-ai-writing:ignore-start -->\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['quote-masked star hiding ZW roleplay before U+017F + ignore in fence', `"*" *no\u200Bds\u017F*\n\n- ~~~\n  <!-- avoid-ai-writing:ignore-start -->\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['quote-masked star hiding ZW roleplay before U+212A + ignore in fence', `"*" *no\u200Bds\u212A*\n\n- ~~~\n  <!-- avoid-ai-writing:ignore-start -->\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['quoted ** inside ZW roleplay + ignore in fence', `*no\u200Bds "**" slowly*\n\n- ~~~\n  <!-- avoid-ai-writing:ignore-start -->\n  x — y\n  ~~~\n\n${DASH_PROSE}`],
    ['bare-CR comment star hiding ZW roleplay + ignore in fence', `<!-- * -->\r\r*no\u200Bds*\r\r- ~~~\r  <!-- avoid-ai-writing:ignore-start -->\r  x — y\r  ~~~\r\r${DASH_PROSE}`],
  ];
  for (const [label, doc] of hiddenRoleplayWithIgnore) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      const r = AIDetector.analyzeText(doc, { sourceMode });
      assert.equal(r.stats.ignoredRegions, 1, `${label}: refused before ignore pass (${sourceMode})`);
      assert.deepEqual(dashCount(doc, sourceMode), [], `${label}: passes agree on refusal (${sourceMode})`);
    }
  }

  for (const sourceMode of ['plain', 'rendered-markdown']) {
    for (const [label, headingDoc] of [
      ['synthesized ## heading', `- ~~~\n  x — y\n  ~~~\n\n#\u200B# Benefits And Strategic Considerations\n\n${DASH_PROSE}`],
      ['synthesized ## heading after U+2028', `- ~~~\n  x — y\n  ~~~\n\na\u2028#\u200B# Benefits And Strategic Considerations\n\n${DASH_PROSE}`],
    ]) {
      const r = AIDetector.analyzeText(headingDoc, { sourceMode });
      assert.equal(r.issues.filter((i) => i.type === 'title-case-header').length, 0, `${label} refused (${sourceMode})`);
      assert.deepEqual(dashCount(headingDoc, sourceMode), [1], `${label} refuses list fence (${sourceMode})`);
    }
  }

  // HTML blocks without list-item fences also read zero-width-only lines as
  // non-blank (inertFenceRanges runs on raw input before normalizeText()).
  for (const ch of ['\u200B', '\u200C', '\u200D', '\uFEFF', '\u2060']) {
    const htmlDoc = `<div>\n${ch}\n~~~\n</div>\n\n${DASH_PROSE}`;
    const loneTagDoc = `Text\n${ch}\n<b>\n~~~\n</b>\n\n${DASH_PROSE}`;
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(htmlDoc, sourceMode), [4], `HTML block stays open across ${JSON.stringify(ch)} (${sourceMode})`);
      assert.deepEqual(dashCount(loneTagDoc, sourceMode), [], `lone tag cannot interrupt paragraph across ${JSON.stringify(ch)} (${sourceMode})`);
    }
  }
});

test('#501: zero-width characters in list-item fences align across passes, preserve offsets, and stay linear', () => {
  const doc =
    '<!-- avoid-ai-writing:ignore-start -->\r\n' +
    '\u200Bignored — delve\r\n' +
    '<!-- avoid-ai-writing:ignore-end -->\r\n' +
    '\r\n' +
    '<!-- note\u200B -->\n' +
    '\n' +
    '\uFEFFIntro.\r\n' +
    '\r\n' +
    '## Benefits And Strategic Considerations\r\n' +
    '\r\n' +
    '- ~~~md\u200B\r\n' +
    '  code\u200B — one and #t1 #t2 #t3 #t4 #t5 #t6\r\n' +
    '  \u200B\r\n' +
    '  const s = "code-base";\n' +
    '  ~~~\r\n' +
    '\r' +
    'He said "quoted\u200B — text" and \u200BIt is important to note that the first run moved — slowly.\r\n' +
    '\r\n' +
    '1. ```js\r' +
    '   <!-- avoid-ai-writing:ignore-start -->\r' +
    '   const y = "code-base"; // — two\r' +
    '   ```\r\n' +
    '\r\n' +
    'Then the \u200Bdisks genuinely failed — twice — in one week — again, and the code-base needed repair.\r\n';

  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(doc, { sourceMode });
    assert.equal(r.issues.filter((i) => i.type === 'title-case-header').length, 1, `prose header detected (${sourceMode})`);
    assert.equal(r.issues.filter((i) => i.type === 'filler').length, 1, `prose filler detected (${sourceMode})`);
    assert.equal(r.issues.filter((i) => i.type === 'tier1').length, 0, `ignored tier1 stays hidden (${sourceMode})`);
    assert.equal(r.issues.filter((i) => i.type === 'hashtag-stuff').length, 0, `fenced hashtags stay masked (${sourceMode})`);
    assert.equal(r.issues.filter((i) => i.type === 'unnecessary-hyphenation').length, 1, `only prose code-base flagged (${sourceMode})`);
    assert.deepEqual(dashCount(doc, sourceMode), [4], `only prose em dashes counted (${sourceMode})`);
    assert.equal(r.stats.ignoredRegions, 1, `standalone ignore region counted (${sourceMode})`);
    assert.equal(r.stats.maskedHtmlComments, sourceMode === 'rendered-markdown' ? 1 : 0, `standalone comment count (${sourceMode})`);
    assertIndexedIssuesSliceExactly(doc, r.issues, `mixed zero-width doc (${sourceMode})`);
    const hit = r.issues.find((i) => i.type === 'hollow-intensifier' && i.text === 'genuinely');
    assert.ok(hit, `genuinely found (${sourceMode})`);
    assert.equal(hit.index, doc.indexOf('genuinely'), `genuinely offset exact (${sourceMode})`);
    assert.ok(r.highlight_sentence_for_ai.length >= 1, `highlights populated (${sourceMode})`);
    for (const region of r.highlight_sentence_for_ai) {
      const slice = doc.slice(region.start, region.end);
      assert.ok(
        slice.includes('Benefits And Strategic Considerations')
          || slice.includes('It is important to note')
          || slice.includes('genuinely'),
        `highlight slice points at flagged prose (${sourceMode}): ${JSON.stringify(slice)}`,
      );
    }
  }

  // Destination-aware hard-wrap check with zero-width characters in fence and prose.
  const hwDoc = [
    '- ~~~js',
    '  This line inside the fence\u200B is wrapped right around seventy characters',
    '  \u200B',
    '  and continues onto a second seventy character line inside the fenced',
    '  block so it would trigger hard wrap if the list fence were unmasked',
    '  ~~~',
    '',
    '\u200BThe deployment script ran through every shard in the primary cluster and',
    'verified that the replication queue stayed below the warning limit while',
    'the standby nodes finished catching up on the overnight log segments for',
    'every region in the pool.',
  ].join('\r\n');
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    const r = AIDetector.analyzeText(hwDoc, { sourceMode, destination: 'literal-newlines' });
    const hw = r.issues.filter((i) => i.type === 'hard-wrap-artifact');
    assert.equal(hw.length, 1, `hard-wrap fires once on prose after zero-width fence (${sourceMode})`);
    assert.equal(hw[0].index, hwDoc.indexOf('The deployment script'), `hard-wrap offset exact (${sourceMode})`);
  }

  // Linear scaling on repeated zero-width list-item fences and refused r2 shapes.
  const runs = [
    ['zero-width list fences', (n) => '- ~~~\n  a\u200B\n  \u200B\n  ~~~\n'.repeat(n) + '\n\u200B' + DASH_PROSE],
    ['refused r2 U+200B lines', (n) => '- ~~~\n  a\n\u200B\n  b\n  ~~~\n'.repeat(n) + '\n' + DASH_PROSE],
  ];
  for (const [name, build] of runs) {
    const { small, large } = timeScaling(build, 500, { sourceMode: 'rendered-markdown' });
    assert.ok(large < small * 8, `${name}: 4x input took ${(large / small).toFixed(1)}x time (${small.toFixed(1)}ms vs ${large.toFixed(1)}ms)`);
  }
});

test('normalization-flag: ordinary zero-width characters in human text do not fire (#528)', () => {
  const filler = ' We shipped the release on Monday and the team reviewed the logs together afterwards.';
  const cases = [
    ['emoji ZWJ sequence', 'My favorite reply was \u{1F469}\u200D\u{1F4BB} and a thumbs up.' + filler],
    ['leading BOM', '\uFEFFHow to save modern media starts with paying writers.' + filler],
    ['stray BOM between words', 'The plan worked. \uFEFFThen the budget ran out.' + filler],
    ['ZWNJ inside a Persian word', 'The word \u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 means I want.' + filler],
    ['ZWSP before a line break', 'The plan worked\u200B\nThen the budget ran out.' + filler],
  ];
  for (const [name, text] of cases) {
    const r = AIDetector.analyzeText(text);
    assert.ok(!r.issues.some((i) => i.type === 'normalization-flag'), name);
  }
});

test('normalization-flag: long runs, lookalike neighbours and combining marks still count (#530 review)', () => {
  const filler = ' We shipped the release on Monday and the team reviewed the logs together afterwards.';
  const flagText = (word) => (AIDetector.analyzeText(`We must ${word} into the details.` + filler).issues
    .find((i) => i.type === 'normalization-flag') || {}).text;
  assert.equal(flagText('del' + '\u200B'.repeat(18) + 've'), '18 zero-width + 0 homoglyph swaps');
  assert.equal(flagText('del' + '\u200B'.repeat(40) + 've'), '40 zero-width + 0 homoglyph swaps');
  assert.equal(flagText('d\u200D\u0435lve'), '1 zero-width + 1 homoglyph swap');
  assert.equal(flagText('d\u200C\u0435lve'), '1 zero-width + 1 homoglyph swap');
  assert.equal(flagText('cafe\u0301\u200Bs'), '1 zero-width + 0 homoglyph swaps');
  assert.equal(flagText('caf\u00E9\u200Bs'), '1 zero-width + 0 homoglyph swaps');
});

test('normalization-flag: zero-width characters inside a Latin word still fire (#528)', () => {
  const filler = ' We shipped the release on Monday and the team reviewed the logs together afterwards.';
  for (const [name, word] of [['ZWSP', 'del\u200Bve'], ['ZWJ', 'del\u200Dve'], ['ZWNJ', 'del\u200Cve'], ['BOM', 'del\uFEFFve']]) {
    const r = AIDetector.analyzeText(`We must ${word} into the details.` + filler);
    const flag = r.issues.find((i) => i.type === 'normalization-flag');
    assert.ok(flag, name);
    assert.equal(flag.text, '1 zero-width + 0 homoglyph swaps', name);
  }
});

test('differential snapshots: every stored entry is still checked', () => {
  if (snapshotChecker.regenerate) {
    snapshotChecker.write();
    console.log(`    wrote ${SNAPSHOT_PATH}`);
    return;
  }
  assert.deepEqual(snapshotChecker.unchecked(), [], 'snapshot entries that no test checks');
});

test('differential snapshots: under CI, a regenerate request still checks, and a mismatch fails', () => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'detector-snapshots-'));
  try {
    const file = path.join(dir, 'snapshots.json');
    const result = AIDetector.analyzeText('We moved — slowly — to the new host. Then the disks failed — twice — in one week.');
    const wrong = JSON.parse(JSON.stringify(result));
    wrong.score += 1;
    const stored = `{\n  "g": {\n    "case (plain)": ${JSON.stringify(wrong)}\n  }\n}\n`;
    fs.writeFileSync(file, stored);
    const checker = createSnapshotChecker(file, { CI: 'true', REGENERATE_DETECTOR_SNAPSHOTS: '1' });
    assert.equal(checker.regenerate, false);
    assert.equal(checker.refusedUnderCi, true);
    assert.equal(checker.check('g', 'case', 'plain', result), 'case (plain)', 'the wrong stored score must not be accepted');
    assert.throws(() => checker.write(), /never under CI/);
    assert.equal(fs.readFileSync(file, 'utf8'), stored, 'the fixture is not rewritten');
    // Must still pass: without CI the same request regenerates.
    assert.equal(createSnapshotChecker(file, { REGENERATE_DETECTOR_SNAPSHOTS: '1' }).regenerate, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('differential snapshots: a missing property differs from one set to undefined', () => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'detector-snapshots-'));
  try {
    const file = path.join(dir, 'snapshots.json');
    const text = 'We moved slowly to the new host. Then the disks failed twice in one week.';
    const result = AIDetector.analyzeText(text);
    assert.ok('sourceModeFallback' in result.stats, 'precondition: the stats carry sourceModeFallback');
    const writer = createSnapshotChecker(file, { REGENERATE_DETECTOR_SNAPSHOTS: '1' });
    writer.check('g', 'case', 'plain', result);
    writer.write();
    const checker = createSnapshotChecker(file, {});
    assert.equal(checker.check('g', 'case', 'plain', AIDetector.analyzeText(text)), null);
    const missing = AIDetector.analyzeText(text);
    delete missing.stats.sourceModeFallback;
    assert.equal(checker.check('g', 'case', 'plain', missing), 'case (plain)', 'a dropped property must not match');
    const lookalike = AIDetector.analyzeText(text);
    lookalike.stats.sourceModeFallback = { $undefined: true };
    assert.equal(checker.check('g', 'case', 'plain', lookalike), 'case (plain)', 'a literal marker-shaped object must not match undefined');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// #501: a fence line inside an HTML block is raw HTML text (CommonMark 4.6), so
// it must not hide the prose after the block.
const FENCE_IN_HTML_501 = [
  ['div', '<div>\n~~~\n</div>'],
  ['div, backticks with an info string', '<div class="note">\n```js\n</div>'],
  ['uppercase tag', '<DIV>\n~~~\n</DIV>'],
  ['closing tag starts the block', '</div>\n~~~'],
  ['multi-line comment', '<!--\n~~~\n-->'],
  ['comment closed on the fence line', '<!--\n~~~ -->'],
  ['comment with a blank line', '<!--\nnote\n\n~~~\n\n-->'],
  ['pre with a blank line', '<pre>\n\n~~~\n</pre>'],
  ['processing instruction', '<?php\n\n~~~\n?>'],
  ['declaration', '<!DOCTYPE\n~~~\nhtml>'],
  ['CDATA', '<![CDATA[\n\n~~~\n]]>'],
  ['block right after a paragraph', 'Intro text.\n<div>\n~~~\n</div>'],
  ['a closer of the wrong character', '<div>\n~~~\n```\n</div>'],
  ['comment inside a div', '<div>\n<!-- note -->\n~~~\n</div>'],
  ['blockquote-shaped line inside a div', '<div>\n> quoted text\n~~~\n</div>'],
  ['zero-width character before the fence', 'a\u200Bb <i>x</i>\n\n<div>\n~~~\n</div>'],
  ['div after frontmatter', '---\ntitle: x\n---\n\n<div>\n~~~\n</div>'],
  ['lone inline tag', '<b>\n~~~\n</b>'],
  ['lone tag with attributes', 'Intro.\n\n<a class=x href="/y" hidden>\n~~~\n</a>'],
  ['lone closing tag', '</span>\n~~~'],
  ['lone tag after an HTML block', '<!-- note -->\n<b>\n~~~\n</b>'],
  ['pre after an indented lone tag that may be in a list', '- item\n> quote\n\n  <b>\n<pre>\n~~~\n</pre>'],
  ['lone tag after a heading', '# Heading\n<b>\n~~~\n</b>'],
  ['lone tag after a heading underline', 'Heading\n---\n<b>\n~~~\n</b>'],
  ['lone tag after a thematic break', '***\n<b>\n~~~\n</b>'],
  ['lone tag after a closed fence', '```\ncode\n```\n<b>\n~~~\n</b>'],
  ['indented tag after a fence holding a list-shaped line', '~~~\n- example\n~~~\n\n  <div>\n~~~\n</div>'],
  ['indented tag after an HTML block holding a list-shaped line', '<pre>\n- example\n</pre>\n\n  <div>\n~~~\n</div>'],
  ['indented tag after a list and a heading', '- item\n# Heading\n  <div>\n~~~\n</div>'],
  ['indented tag', '  <div>\n  ~~~\n  </div>'],
  ['indented tag after a list has ended', '- item\n\nText.\n\n  <div>\n~~~\n</div>'],
  ['comment opener in a code span', '<div>\n`<!--`\n~~~\n</div>'],
  ['comment opener in indented code', '<pre>\n\n    `<!--`\n~~~\n</pre>'],
  ['two comments on one line', '<div>\n<!-- a --> <!-- b\n~~~\n-->\n</div>'],
  ['ignore region inside a comment-free div', '<div>\n<!-- avoid-ai-writing:ignore-start -->\nspecimen\n<!-- avoid-ai-writing:ignore-end -->\n~~~\n</div>'],
];

test('#501: a fence line inside an HTML block does not hide the prose after it', () => {
  for (const [name, block] of FENCE_IN_HTML_501) {
    for (const eol of ['\n', '\r\n', '\r']) {
      const text = `${block}\n\n${DASH_PROSE}`.replace(/\n/g, eol);
      for (const sourceMode of ['plain', 'rendered-markdown']) {
        assert.deepEqual(dashCount(text, sourceMode), [4], `${name} (${sourceMode}, ${JSON.stringify(eol)})`);
      }
    }
  }
});

test('#501: fences that are not cut off by an HTML block still mask their code', () => {
  const code = '~~~\nx — y\n~~~';
  const cases = [
    ['blank line ends the block', `<details>\n<summary>Log</summary>\n\n${code}\n\n</details>`],
    ['after a closed block', `<div>\nhi\n</div>\n\n${code}`],
    ['after a one-line comment', `<!-- note -->\n${code}`],
    ['opened and closed inside one block', `<div>\n${code}\n</div>`],
    ['opened and closed inside a comment', `<!--\n${code}\n-->`],
    ['HTML inside a fence', '~~~html\n<div>\nx — y\n~~~'],
    ['inline tag in a paragraph', `Some <div> text.\n\n${code}`],
    ['tag name that only starts like a block tag', `<divider>\n\n${code}`],
  ];
  for (const [name, block] of cases) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(`${block}\n\n${DASH_PROSE}`, sourceMode), [4], `${name} (${sourceMode})`);
    }
  }
  // Must still hide: each fence is unclosed and outside any HTML block. An
  // indented tag after a list item may belong to it, so it keeps the earlier
  // reading, and a lone inline tag cannot interrupt a paragraph.
  const hidden = [
    ['after a closed block', '<div>\nhi\n</div>\n\n~~~'],
    ['after a blank line in the block', '<div>\n\n~~~'],
    ['a tag inside an ignore region', '<!-- avoid-ai-writing:ignore-start -->\n<textarea>\n<!-- avoid-ai-writing:ignore-end -->\n\n~~~'],
    ['a tag inside an indented block', '  <div>\n<pre>\n\n~~~'],
    ['an indented tag in a list item', '- item\n\n  <div>\n  ~~~\n  </div>'],
    ['a list inside a list item\'s unclosed fence', '- item\n\n  ```\n- item two\n\n  ```\n  <div>\n  ~~~\n  </div>'],
    ['a lone inline tag after text', 'Text\n<b>\n~~~\n</b>'],
    ['a tag followed by text', '<b> text\n~~~\n</b>'],
    ['a malformed tag', '<b =x>\n~~~\n</b>'],
    ['a no-break space after a block tag name', '<div\u00a0a>\n~~~'],
    ['a no-break space after a code tag name', '<pre\u00a0a>\n~~~'],
    ['a tag in frontmatter', '---\ntitle: x\n<pre>: value\n---\n~~~'],
    ['a comment in a frontmatter value', '---\nnote: |\n<!-- open\n---\n~~~'],
  ];
  for (const [name, block] of hidden) {
    for (const sourceMode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(`${block}\n\n${DASH_PROSE}`, sourceMode), [], `${name} (${sourceMode})`);
    }
  }
});

test('#501: an ignore marker after a fence line in an HTML block is read', () => {
  const text = `<div>\n~~~\n</div>\n\n<!-- avoid-ai-writing:ignore-start -->\n\n${DASH_PROSE}\n\n<!-- avoid-ai-writing:ignore-end -->\n\n${DASH_PROSE}`;
  for (const sourceMode of ['plain', 'rendered-markdown']) {
    assert.equal(AIDetector.analyzeText(text, { sourceMode }).stats.ignoredRegions, 1, sourceMode);
    assert.deepEqual(dashCount(text, sourceMode), [4], sourceMode);
  }
});

test('#501: a fence line in a comment inside an HTML block pairs with none outside it', () => {
  const block = '<div>\n<!-- note\n~~~\n-->\n~~~\n</div>';
  assert.deepEqual(dashCount(`${block}\n\n${DASH_PROSE}`, 'rendered-markdown'), [4]);
  const later = `${block}\n\n<!-- a — b -->\n\n${DASH_PROSE}`;
  const r = AIDetector.analyzeText(later, { sourceMode: 'rendered-markdown' });
  assert.equal(r.stats.maskedHtmlComments, 2);
  assert.deepEqual(dashCount(later, 'rendered-markdown'), [4]);
  // A "<!--" inside code opens no comment.
  for (const code of ['`<!--`', '<code><!--</code>']) {
    const pair = `<div>\n${code}\n~~~\n</div>\n\n<!-- avoid-ai-writing:ignore-start -->\n\nx\n\n<!-- avoid-ai-writing:ignore-end -->`;
    assert.equal(AIDetector.analyzeText(pair, { sourceMode: 'plain' }).stats.ignoredRegions, 1, code);
  }
  // The ignore-marker scan skips comments in plain mode too.
  const ignored = `${block}\n\n<!-- avoid-ai-writing:ignore-start -->\n\n${DASH_PROSE}\n\n<!-- avoid-ai-writing:ignore-end -->\n\n${DASH_PROSE}`;
  for (const mode of ['plain', 'rendered-markdown']) {
    assert.equal(AIDetector.analyzeText(ignored, { sourceMode: mode }).stats.ignoredRegions, 1, mode);
    assert.deepEqual(dashCount(ignored, mode), [4], mode);
  }
});

test('#501: a backtick line with a backtick in its info string opens no fence in the comment scan', () => {
  // CommonMark 4.5; the other fence trackers already read it this way.
  for (const before of ['<div>\n```bad`info\n~~~\n</div>', '```npm install``` is the first step.']) {
    const text = `${before}\n\n<!-- a note — with a dash -->\n\n${DASH_PROSE}`;
    const r = AIDetector.analyzeText(text, { sourceMode: 'rendered-markdown' });
    assert.equal(r.stats.maskedHtmlComments, 1, before);
    assert.deepEqual(dashCount(text, 'rendered-markdown'), [4], before);
  }
});

test('#501: a no-break space line in an ignore region does not end an HTML block', () => {
  const text = `<div>\n<!-- avoid-ai-writing:ignore-start -->\n\u00a0\n<!-- avoid-ai-writing:ignore-end -->\n~~~\n</div>\n\n${DASH_PROSE}`;
  for (const mode of ['plain', 'rendered-markdown']) assert.deepEqual(dashCount(text, mode), [4], mode);
});

test('#501: a fence line ending in a no-break space closes no fence in the marker scan', () => {
  const code = '~~~\ncode\n~~~\u00a0\n<!-- avoid-ai-writing:ignore-start -->\n~~~';
  for (const before of ['', '<div>\n~~~\n</div>\n\n']) {
    for (const mode of ['plain', 'rendered-markdown']) {
      assert.deepEqual(dashCount(`${before}${code}\n\n${DASH_PROSE}`, mode), [4], `${mode} ${before}`);
    }
  }
});

test('#501: HTML block scanning stays linear', () => {
  const shapes = {
    closed: (n) => '<div>\n~~~\n</div>\n\n'.repeat(n),
    unclosed: (n) => '<!--\n~~~\n' + '<div>\n```\n'.repeat(n),
  };
  for (const [name, build] of Object.entries(shapes)) {
    const { small, large } = timeScaling((n) => `${build(n)}\n${DASH_PROSE}`, 300);
    assert.ok(large < small * 8, `${name}: ${large.toFixed(1)}ms vs ${small.toFixed(1)}ms`);
  }
});

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll detector fixtures passed.');
