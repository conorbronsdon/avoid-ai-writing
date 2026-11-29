'use strict';

// scripts/diff-spans.js (#511): word-level hunks between a source and the
// delivered text, grouped by sentence, with protected regions marked.

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = path.join(__dirname, 'diff-spans.js');
const { diffSpans } = require(SCRIPT);

const hunksOf = (result) => result.sentences.flatMap((s) => s.hunks);

/**
 * The behavior the Changes list depends on. Takes the implementation as an
 * argument so the mutation check below can prove these assertions fail when
 * a hunk goes missing.
 */
function checkHunks(impl) {
  // Identical texts: no hunks, so no change can be reported.
  const same = 'Moreover, the rollout finished Friday.\n\nThe team shipped on time.\n';
  const none = impl(same, same);
  assert.strictEqual(none.hunkCount, 0);
  assert.deepStrictEqual(none.sentences, []);

  // The #322 failure: the final text kept "Moreover," so there is no hunk
  // that a `Removed "Moreover, "` line could cite.
  assert.strictEqual(hunksOf(impl(same, same.replace(/\n$/, ''))).length, 0);

  // One word changed: exactly one hunk with the before and after word.
  const one = impl('The platform is robust and fast.\n', 'The platform is stable and fast.\n');
  assert.strictEqual(one.hunkCount, 1);
  assert.deepStrictEqual(hunksOf(one).map(({ before, after, protected: p }) => ({ before, after, p })), [
    { before: 'robust', after: 'stable', p: false },
  ]);
  assert.strictEqual(one.sentences[0].source, 'The platform is robust and fast.');
  assert.strictEqual(one.sentences[0].final, 'The platform is stable and fast.');

  // Two edits in two sentences group under their own sentence.
  const two = impl(
    'Moreover, the rollout finished Friday. It was a testament to the team.\n',
    'The rollout finished Friday. The team did it.\n',
  );
  assert.strictEqual(two.hunkCount, 2);
  assert.deepStrictEqual(two.sentences.map((s) => [s.sentence, s.hunks.length]), [[1, 1], [2, 1]]);
  assert.deepStrictEqual(two.sentences.map((s) => s.final), ['The rollout finished Friday.', 'The team did it.']);
  assert.deepStrictEqual(hunksOf(two)[0], {
    before: 'Moreover, the', after: 'The', sourceLine: 1, finalLine: 1, protected: false, regions: [],
  });

  // Pure insertion and pure deletion.
  const inserted = hunksOf(impl('Ship it.\n', 'Ship it today.\n'));
  assert.deepStrictEqual(inserted.map((h) => [h.before, h.after]), [['it.', 'it today.']]);
  const deleted = hunksOf(impl('We really need this.\n', 'We need this.\n'));
  assert.deepStrictEqual(deleted.map((h) => [h.before, h.after]), [['really', '']]);

  // An edit inside a blockquote or fenced code is marked protected; the prose
  // edit beside it is not.
  const source = [
    'Moreover, the guide is short.',
    '',
    '> Moreover, we delve into it.',
    '',
    '```bash',
    'npm run build --robust',
    '```',
    '',
  ].join('\n');
  const final = [
    'The guide is short.',
    '',
    '> We delve into it.',
    '',
    '```bash',
    'npm run build',
    '```',
    '',
  ].join('\n');
  const marked = hunksOf(impl(source, final));
  assert.deepStrictEqual(marked.map((h) => [h.before, h.protected, h.regions]), [
    ['Moreover, the', false, []],
    ['Moreover, we', true, ['blockquote']],
    ['--robust', true, ['fenced-code']],
  ]);
  assert.strictEqual(marked[2].sourceLine, 6);

  // CRLF and LF inputs give the same hunks, and a line-ending change alone
  // gives none.
  const crlf = (text) => text.replace(/\n/g, '\r\n');
  assert.deepStrictEqual(impl(crlf(source), crlf(final)), impl(source, final));
  assert.deepStrictEqual(impl(crlf(source), final), impl(source, final));
  assert.strictEqual(impl(crlf(source), source).hunkCount, 0);

  // Rewrapping a paragraph is not a change.
  assert.strictEqual(impl('One two three four.\n', 'One two\nthree four.\n').hunkCount, 0);

  // The count matches the hunks listed.
  for (const result of [one, two, impl(source, final)]) {
    assert.strictEqual(result.hunkCount, hunksOf(result).length);
    assert.strictEqual(result.protectedHunkCount, hunksOf(result).filter((h) => h.protected).length);
  }
}

checkHunks(diffSpans);

// Mutation control: an implementation that drops one hunk from its output
// must fail the checks above. Without this, assertions that only looked at
// shapes could pass while the Changes list lost an edit.
function dropLastHunk(impl) {
  return (source, final) => {
    const result = impl(source, final);
    const last = result.sentences[result.sentences.length - 1];
    if (last) {
      last.hunks.pop();
      if (last.hunks.length === 0) result.sentences.pop();
    }
    return result;
  };
}
assert.throws(() => checkHunks(dropLastHunk(diffSpans)), assert.AssertionError,
  'a dropped hunk must turn the checks red');

// The protected regions come from detector/validate.js, not a copy.
const scriptSource = fs.readFileSync(SCRIPT, 'utf8');
assert.ok(scriptSource.includes("require('../detector/validate.js')"));
assert.ok(!/function fenceSpans|BLOCKQUOTE_BLOCK\s*=/.test(scriptSource), 'diff-spans.js must import the extractors');

// Larger input stays fast enough to run on every rewrite.
const longSource = Array.from({ length: 4000 }, (_, i) => `w${i % 503}`).join(' ');
const longFinal = Array.from({ length: 4000 }, (_, i) => `v${i % 499}`).join(' ');
const started = Date.now();
assert.strictEqual(diffSpans(longSource, longFinal).hunkCount, 1);
assert.ok(Date.now() - started < 5000, 'a 4,000-word full rewrite must diff in under 5 s');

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

console.log('diff-spans: ok');
