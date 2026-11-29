'use strict';

// scripts/diff-spans.js (#511): word-level hunks between a source and the
// delivered text, grouped by sentence, with protected regions marked.
//
// DIFF_SPANS_IMPL=<path> runs the behavior cases against another copy of the
// script, so a reviewer can show that each case fails on a known-bad version.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'diff-spans.js');
const IMPL = process.env.DIFF_SPANS_IMPL ? path.resolve(process.env.DIFF_SPANS_IMPL) : SCRIPT;
const { diffSpans } = require(IMPL);

const hunksOf = (result) => result.sentences.flatMap((s) => s.hunks);
const pairs = (result) => hunksOf(result).map((h) => [h.before, h.after]);
const crlf = (text) => text.replace(/\n/g, '\r\n');

const QUOTE_SOURCE = [
  'Moreover, the guide is short.',
  '',
  '> Moreover, we delve into it.',
  '',
  '```bash',
  'npm run build --robust',
  '```',
  '',
].join('\n');
const QUOTE_FINAL = [
  'The guide is short.',
  '',
  '> We delve into it.',
  '',
  '```bash',
  'npm run build',
  '```',
  '',
].join('\n');

/** Named behavior cases. Each one is the control for a specific defect. */
const CASES = {
  'identical texts give no hunks'(impl) {
    const same = 'Moreover, the rollout finished Friday.\n\nThe team shipped on time.\n';
    const none = impl(same, same);
    assert.strictEqual(none.status, 'ok');
    assert.strictEqual(none.hunkCount, 0);
    assert.deepStrictEqual(none.sentences, []);
    // The #322 failure: the final text kept "Moreover," so no hunk exists
    // that a `Removed "Moreover, "` line could cite.
    assert.strictEqual(hunksOf(impl(same, same.replace(/\n$/, ''))).length, 0);
  },

  'one changed word gives one hunk'(impl) {
    const one = impl('The platform is robust and fast.\n', 'The platform is stable and fast.\n');
    assert.strictEqual(one.hunkCount, 1);
    assert.deepStrictEqual(hunksOf(one), [{
      before: 'robust', after: 'stable', sourceLine: 1, finalLine: 1, whitespace: false, protected: false, regions: [],
    }]);
    assert.strictEqual(one.sentences[0].source, 'The platform is robust and fast.');
    assert.strictEqual(one.sentences[0].final, 'The platform is stable and fast.');
  },

  'edits group under their own sentence'(impl) {
    const two = impl(
      'Moreover, the rollout finished Friday. It was a testament to the team.\n',
      'The rollout finished Friday. The team did it.\n',
    );
    assert.deepStrictEqual(two.sentences.map((s) => [s.sentence, s.hunks.length]), [[1, 1], [2, 1]]);
    assert.deepStrictEqual(two.sentences.map((s) => s.final), ['The rollout finished Friday.', 'The team did it.']);
    assert.deepStrictEqual(pairs(two), [['Moreover, the', 'The'], ['It was a testament to the team.', 'The team did it.']]);
  },

  'pure insertion and pure deletion'(impl) {
    assert.deepStrictEqual(pairs(impl('Ship it now.\n', 'Ship it right now.\n')), [['', 'right']]);
    assert.deepStrictEqual(pairs(impl('We really need this.\n', 'We need this.\n')), [['really', '']]);
  },

  'a trailing insertion widens the final span'(impl) {
    const eof = impl('Ship it.\n', 'Ship it. Thanks.\n');
    assert.deepStrictEqual(pairs(eof), [['', 'Thanks.']]);
    assert.strictEqual(eof.sentences[0].final, 'Ship it. Thanks.');
  },

  'empty input'(impl) {
    const added = impl('', 'Thanks.\n');
    assert.deepStrictEqual(pairs(added), [['', 'Thanks.']]);
    assert.strictEqual(added.sentences[0].source, '');
    assert.strictEqual(added.sentences[0].final, 'Thanks.');
    const removed = impl('Thanks.\n', '');
    assert.deepStrictEqual(pairs(removed), [['Thanks.', '']]);
    assert.strictEqual(removed.sentences[0].final, '');
    assert.strictEqual(impl('', '').hunkCount, 0);
  },

  'blockquote and fence edits are protected; prose beside them is not'(impl) {
    const marked = hunksOf(impl(QUOTE_SOURCE, QUOTE_FINAL));
    assert.deepStrictEqual(marked.map((h) => [h.before, h.protected, h.regions]), [
      ['Moreover, the', false, []],
      ['Moreover, we', true, ['blockquote']],
      // The space before the flag is code, so it goes with the deletion.
      [' --robust', true, ['fenced-code']],
    ]);
    assert.strictEqual(marked[2].sourceLine, 6);
  },

  'a Markdown link destination is protected'(impl) {
    const link = hunksOf(impl('Read [the docs](guide/setup) first.\n', 'Read [the docs](guide/install) first.\n'));
    assert.strictEqual(link.length, 1);
    assert.strictEqual(link[0].protected, true);
    assert.deepStrictEqual(link[0].regions, ['link-target']);
    // Link text is prose.
    const text = hunksOf(impl('Read [the docs](guide/setup) first.\n', 'Read [the guide](guide/setup) first.\n'));
    assert.deepStrictEqual(text.map((h) => h.protected), [false]);
  },

  'an insertion before an indented quote is not protected'(impl) {
    const source = 'Intro line.\n\n   > quoted words.\n';
    const final = 'Intro line.\n\nNew paragraph.\n\n   > quoted words.\n';
    const inserted = hunksOf(impl(source, final));
    assert.strictEqual(inserted.length, 1);
    assert.strictEqual(inserted[0].protected, false, JSON.stringify(inserted[0]));
    // An insertion between two words of the quote is protected.
    const inside = hunksOf(impl(source, 'Intro line.\n\n   > quoted new words.\n'));
    assert.deepStrictEqual(inside.map((h) => [h.after, h.protected]), [['new', true]]);
  },

  'significant whitespace makes hunks'(impl) {
    // Inside inline code, compared exactly.
    const code = hunksOf(impl('Run `a  b` now.\n', 'Run `a b` now.\n'));
    assert.strictEqual(code.length, 1);
    assert.deepStrictEqual([code[0].whitespace, code[0].protected, code[0].regions], [true, true, ['inline-code']]);
    // Inside a fence, indentation counts.
    const fence = hunksOf(impl('```\nif x:\n    y\n```\n', '```\nif x:\n  y\n```\n'));
    assert.deepStrictEqual(fence.map((h) => [h.whitespace, h.regions]), [[true, ['fenced-code']]]);
    // A Markdown hard break removed.
    const hard = hunksOf(impl('Line one  \nline two.\n', 'Line one\nline two.\n'));
    assert.deepStrictEqual(hard.map((h) => [h.before, h.after, h.whitespace]), [['  \n', '', true]]);
    // Two paragraphs merged into one.
    const merged = hunksOf(impl('First.\n\nSecond.\n', 'First. Second.\n'));
    assert.deepStrictEqual(merged.map((h) => [h.before, h.after, h.whitespace]), [['\n\n', '', true]]);
  },

  'a rewrapped paragraph and line endings are not changes'(impl) {
    assert.strictEqual(impl('One two three four.\n', 'One two\nthree four.\n').hunkCount, 0);
    assert.strictEqual(impl('First.\n\nSecond.\n', 'First.\n\n\nSecond.\n').hunkCount, 0);
    assert.deepStrictEqual(impl(crlf(QUOTE_SOURCE), crlf(QUOTE_FINAL)), impl(QUOTE_SOURCE, QUOTE_FINAL));
    assert.deepStrictEqual(impl(crlf(QUOTE_SOURCE), QUOTE_FINAL), impl(QUOTE_SOURCE, QUOTE_FINAL));
    assert.strictEqual(impl(crlf(QUOTE_SOURCE), QUOTE_SOURCE).hunkCount, 0);
    assert.strictEqual(impl('\uFEFFSame text.\n', 'Same text.\n').hunkCount, 0);
  },

  'Japanese compares by character and sentences end at 。'(impl) {
    const ja = impl('今日は晴れです。明日は雨です。\n', '今日は曇りです。明日は雪です。\n');
    assert.deepStrictEqual(ja.sentences.map((s) => [s.sentence, s.hunks.length]), [[1, 1], [2, 1]]);
    assert.deepStrictEqual(pairs(ja), [['晴れ', '曇り'], ['雨', '雪']]);
    assert.deepStrictEqual(ja.sentences.map((s) => s.final), ['今日は曇りです。', '明日は雪です。']);
  },

  'the work limit falls back to model-only'(impl) {
    const a = Array.from({ length: 400 }, (_, i) => `w${i % 37}`).join(' ');
    const b = Array.from({ length: 400 }, (_, i) => `w${(i * 7) % 37}`).join(' ');
    const limited = impl(a, b, { maxWork: 1000 });
    assert.deepStrictEqual(limited, {
      status: 'too-large', message: 'diff too large; Changes model-only', hunkCount: null, protectedHunkCount: null, sentences: [],
    });
    assert.strictEqual(impl(a, b).status, 'ok');
  },

  'counts match the hunks listed'(impl) {
    for (const [s, f] of [
      ['The platform is robust and fast.\n', 'The platform is stable and fast.\n'],
      [QUOTE_SOURCE, QUOTE_FINAL],
      ['Ship it.\n', 'Ship it. Thanks.\n'],
    ]) {
      const result = impl(s, f);
      assert.strictEqual(result.hunkCount, hunksOf(result).length);
      assert.strictEqual(result.protectedHunkCount, hunksOf(result).filter((h) => h.protected).length);
    }
  },
};

/** Runs every case; returns the names that failed. */
function failingCases(impl) {
  const failed = [];
  for (const [name, check] of Object.entries(CASES)) {
    try {
      check(impl);
    } catch (error) {
      if (!(error instanceof assert.AssertionError) && !(error instanceof TypeError)) throw error;
      failed.push(name);
    }
  }
  return failed;
}

const failed = failingCases(diffSpans);
if (IMPL !== SCRIPT) {
  console.log(JSON.stringify({ impl: IMPL, failed }, null, 2));
  process.exit(failed.length ? 1 : 0);
}
assert.deepStrictEqual(failed, [], `failing cases: ${failed.join('; ')}`);

// Mutation control: an implementation that drops one hunk from its output
// must fail the cases above.
function dropLastHunk(impl) {
  return (source, final, options) => {
    const result = impl(source, final, options);
    const last = result.sentences[result.sentences.length - 1];
    if (last) {
      last.hunks.pop();
      if (last.hunks.length === 0) result.sentences.pop();
    }
    return result;
  };
}
assert.ok(failingCases(dropLastHunk(diffSpans)).length > 0, 'a dropped hunk must turn the cases red');

// The protected regions come from detector/validate.js, not a copy.
const scriptSource = fs.readFileSync(SCRIPT, 'utf8');
assert.ok(scriptSource.includes("require('../detector/validate.js')"));
assert.ok(!/function fenceSpans|BLOCKQUOTE_BLOCK\s*=|MD_LINK_TARGET\s*=/.test(scriptSource), 'diff-spans.js must import the extractors');

// A 4,000-word full rewrite stays fast.
const longSource = Array.from({ length: 4000 }, (_, i) => `w${i % 503}`).join(' ');
const longFinal = Array.from({ length: 4000 }, (_, i) => `v${i % 499}`).join(' ');
const started = Date.now();
assert.strictEqual(diffSpans(longSource, longFinal).hunkCount, 1);
assert.ok(Date.now() - started < 5000, 'a 4,000-word full rewrite must diff in under 5 s');

// SKILL.md tells the model to count by hand when the detector omits a metric,
// and names the edit-mode fallback (#519 review).
const skill = fs.readFileSync(path.join(__dirname, '..', 'SKILL.md'), 'utf8');
assert.ok(/count by hand whenever it omits one the selected profile needs/.test(skill), 'SKILL.md: manual-count rule');
assert.ok(/label Changes \(rewrite\) or Edits made \(edit\) model-only/.test(skill), 'SKILL.md: per-mode diff fallback');

// CLI.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-diff-spans-'));
try {
  const before = path.join(tmp, 'before.md');
  const after = path.join(tmp, 'after.md');
  fs.writeFileSync(before, 'The platform is robust and fast.\r\n');
  fs.writeFileSync(after, 'The platform is stable and fast.\n');
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

  const ok = run([before, after]);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout), diffSpans('The platform is robust and fast.\n', 'The platform is stable and fast.\n'));

  for (const [label, args] of [
    ['no arguments', []],
    ['one file', [before]],
    ['three files', [before, after, after]],
    ['unknown flag', ['--nope', before, after]],
    ['missing file', [before, path.join(tmp, 'missing.md')]],
  ]) {
    const res = run(args);
    assert.strictEqual(res.status, 2, `${label}: expected exit 2`);
    assert.strictEqual(res.stdout, '', `${label}: expected no stdout`);
    assert.ok(res.stderr.includes('Usage: diff-spans.js'), `${label}: expected the usage message`);
    assert.ok(!/\n\s+at /.test(res.stderr), `${label}: expected no stack trace`);
  }

  const help = run(['--help']);
  assert.strictEqual(help.status, 0);
  assert.ok(help.stdout.includes('Usage: diff-spans.js <source> <final>'));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`diff-spans: ok (${Object.keys(CASES).length} cases)`);
