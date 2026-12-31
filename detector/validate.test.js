/**
 * Avoid AI Writing — preservation validator tests
 *
 * Two failure classes are tested, and the second matters more:
 *
 *   1. The validator catches destructive rewrites (code edited, quote
 *      reworded, URL dropped).
 *   2. The validator does NOT fire on edits this skill documents as correct
 *      (stripping `utm_source=chatgpt.com`, sentence-casing a Title Case
 *      heading, re-aligning a table). A validator that blocks the skill's own
 *      instructions would be turned off within a day.
 *
 * Dependency-free; runs on node >= 18.
 */

const assert = require('node:assert/strict');
const { validate, formatResult, maskCode, extractIndentedBlocks, protectedRegions } = require('./validate.js');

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

const codes = (result) => result.errors.map((e) => e.code);
const warnCodes = (result) => result.warnings.map((w) => w.code);

console.log('\npreservation validator\n');

// ── Destructive edits must fail ────────────────────────────────────────

test('fenced code edited → error', () => {
  const before = 'Intro.\n\n```js\nconst x = 1;\n```\n\nOutro.';
  const after = 'Intro.\n\n```js\nconst x = 2;\n```\n\nOutro.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('code-block-modified'));
});

test('fenced code removed → error', () => {
  const before = 'Intro.\n\n```sh\nnpm test\n```\n\nOutro.';
  const after = 'Intro.\n\nOutro.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-count'));
});

test('a tilde line inside a backtick fence does not end it → error', () => {
  const before = 'Text before.\n\n```md\nexample line one\n~~~\nSECRET CODE A\n```\n\nText after.';
  const after = 'Text before.\n\n```md\nexample line one\n~~~\nSECRET CODE B\n```\n\nText after.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('a backtick line inside a tilde fence does not end it → error', () => {
  const before = 'Text before.\n\n~~~md\nexample line\n```\nSECRET CODE A\n~~~\n\nAfter.';
  const after = 'Text before.\n\n~~~md\nexample line\n```\nSECRET CODE B\n~~~\n\nAfter.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('a three-backtick line inside a four-backtick fence does not end it → error', () => {
  // CommonMark: the closing fence must be at least as long as the opener. The
  // four-backtick outer fence wrapping a three-backtick example is exactly how
  // fences are documented, and the fence scanner must track the opening run
  // length so the inner ``` line does not close it (#236 review).
  const before = 'Text before.\n\n````md\ninner example\n```\nSECRET CODE A\n````\n\nAfter.';
  const after = 'Text before.\n\n````md\ninner example\n```\nSECRET CODE B\n````\n\nAfter.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('an indented closing fence leaves following prose editable', () => {
  const before = '  ```js\nconst x = 1;\n  ```\n\nOrdinary prose alpha.';
  const after = '  ```js\nconst x = 1;\n  ```\n\nOrdinary prose beta.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('an indented fenced-code edit still fires', () => {
  const before = '  ```js\nconst x = 1;\n  ```\n\nOrdinary prose.';
  const after = '  ```js\nconst x = 2;\n  ```\n\nOrdinary prose.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('a prose line opening with a triple-backtick inline span is not a fence', () => {
  // CommonMark: a backtick fence's info string cannot contain a backtick, so
  // this line is a paragraph. Treated as an opener it never closes, the rest
  // of the document becomes one code block, and an ordinary prose edit below
  // it reports as code-block-modified.
  const before = '# Setup\n\n```npm test``` runs the suite.\n\nOrdinary prose alpha.';
  const after = '# Setup\n\n```npm test``` runs the suite.\n\nOrdinary prose beta.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('a real fence after a triple-backtick inline span still fires', () => {
  const before = '```npm test``` runs the suite.\n\n```js\nconst x = 1;\n```\n\nOrdinary prose.';
  const after = '```npm test``` runs the suite.\n\n```js\nconst x = 2;\n```\n\nOrdinary prose.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('a tilde fence keeps backticks in its info string → error', () => {
  // The backtick restriction applies to backtick fences only.
  const before = '~~~ `md`\nSECRET CODE A\n~~~\n\nOrdinary prose.';
  const after = '~~~ `md`\nSECRET CODE B\n~~~\n\nOrdinary prose.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('blockquote reworded → error', () => {
  const before = 'He said:\n\n> The system is slow and it is getting slower.\n> We need to fix it.\n\nThat is the claim.';
  const after = 'He said:\n\n> The system is slow and getting slower.\n> We need to fix it.\n\nThat is the claim.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('blockquote-modified'));
});

test('table cell content changed → error', () => {
  const before = '| Repo | Stars |\n|---|---|\n| patina | 278 |\n';
  const after = '| Repo | Stars |\n|---|---|\n| patina | 280 |\n';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('table-modified'));
});

test('table without outer pipes changed → error', () => {
  const before = 'Intro.\n\nRepo | Stars\n--- | ---\npatina | 278\n\nOutro.';
  const after = 'Intro.\n\nRepo | Stars\n--- | ---\npatina | 280\n\nOutro.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('table-modified'), formatResult(r));
});

test('single-column pipe table changed → error', () => {
  const before = '| Repo |\n| --- |\n| patina |\n';
  const after = '| Repo |\n| --- |\n| changed |\n';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('table-modified'), formatResult(r));
});

test('inline code dropped → error', () => {
  const before = 'Run `npm test` before pushing the change.';
  const after = 'Run the test suite before pushing the change.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('inline-code-missing'));
});

test('inline code that wraps or holds a backtick is compared, and the prose beside it is not', () => {
  const run = (before, from, to) => {
    assert.ok(before.includes(from), from);
    return codes(validate(before, before.replace(from, to), { skipResidual: true }));
  };
  const wrapped = 'Amend it with `git commit\n--amend` and then push it with `git push` when ready.';
  const holdsTick = 'Print it with ``echo `date` `` and save the result with `tee log` for later.';
  const placeholder = 'First it calls `sync.py --out\n<runner>/log`, which adds each post (from `posts.json`) once.';
  const quoted = '> Amend it with `git commit\n> --amend` first.\n\nThen push it with `git push` when ready.';
  const listed = '- Amend it with `git commit\n  --amend` and then push it with `git push`.';
  for (const [before, from, to] of [
    [wrapped, 'and then push it with', 'then push using'],
    [holdsTick, 'and save the result with', 'then save it with'],
    ['A `` ` `` opens a span and another one closes the `span` here.', 'and another one closes', 'and one more ends'],
    [placeholder, 'which adds each post', 'adding each post'],
    [quoted, 'Then push it with', 'Push it with'],
    [listed, 'and then push it with', 'then push using'],
    // The same command, wrapped at another word.
    [wrapped, 'commit\n--amend` and then', 'commit --amend` and\nthen'],
    [listed, 'commit\n  --amend` and', 'commit --amend`\n  and'],
    [wrapped.replace(/\n/g, '\r\n'), 'and then push it with', 'then push using'],
  ]) assert.deepEqual(run(before, from, to), [], `${from} → ${to}`);
  for (const [before, from, to] of [
    [wrapped, 'git push', 'git pull'],
    [wrapped, '--amend', '--fixup'],
    [holdsTick, 'tee log', 'tee out'],
    [holdsTick, 'date', 'whoami'],
    [placeholder, '<runner>', '<server>'],
    [placeholder, 'posts.json', 'drafts.json'],
    [listed, 'git push', 'git pull'],
  ]) assert.deepEqual(run(before, from, to), ['inline-code-missing'], `${from} → ${to}`);
});

test('a code span that wraps inside a quote hides neither the code nor the quote', () => {
  const run = (before, from, to) => {
    assert.ok(before.includes(from), from);
    return codes(validate(before, before.replace(from, to), { skipResidual: true }));
  };
  const quoted = '> Run `git commit\n> --amend` now please.';
  assert.deepEqual(run(quoted, 'now please', 'right away'), ['blockquote-modified']);
  assert.ok(maskCode(quoted).endsWith('\n>          now please.'), 'the quote marker is not code');
  // A line without the marker still belongs to the quoted paragraph above it.
  for (const lazy of ['> Run `npm\ntest` now.', '> > Run `npm\n> test` now.', '> Run `npm\nrun\n> test` now.']) {
    assert.deepEqual(run(lazy, 'test`', 'install`').filter((c) => c === 'inline-code-missing'), ['inline-code-missing'], lazy);
  }
  assert.ok(maskCode('> The ` key.\n- Run `npm test` first.').startsWith('> The ` key.\n- Run '), 'a list item ends the quote');
});

test('spaces before a wrap belong to the code, and the next line\'s indent does not', () => {
  const run = (from, to) => codes(validate(`Run ${from} now, please.`, `Run ${to} now, please.`, { skipResidual: true }));
  assert.deepEqual(run('`a  \n b`', '`a b`'), ['inline-code-missing']);
  assert.deepEqual(run('`a  \n b`', '`a   b`'), []);
  assert.deepEqual(run('`a\n   b`', '`a b`'), []);
  assert.deepEqual(run('`a\r\nb`', '`a b`'), []);
});

test('backticks never pair across the lines of an indented code block', () => {
  const run = (before) => codes(validate(before, before.replace('bar', 'baz'), { skipResidual: true }));
  assert.deepEqual(run('Text here.\n\n    x `foo\n    bar` y\n\nMore.'), []);
  assert.deepEqual(run('Text here.\n\n    x `foo bar` y\n\nMore.'), ['inline-code-missing']);
  // The same indent inside a list item is a paragraph.
  assert.deepEqual(run('- Item one.\n\n    Run `foo\n    bar` now.'), ['inline-code-missing']);
});

test('a figure or link between two code spans is still prose', () => {
  const before = 'Set it with `curl\n--url x`, wait 40 seconds, read https://example.com/a and run `man curl`.';
  const figure = validate(before, before.replace('40', '90'), { skipResidual: true });
  assert.ok(figure.warnings.some((w) => w.code === 'number-missing'));
  assert.deepEqual(codes(validate(before, before.replace('https://example.com/a', 'the guide'), { skipResidual: true })), ['url-missing']);
});

test('an unmatched backtick never pairs with one in another block', () => {
  const first = 'The ` key is on the left.';
  for (const next of ['\nRun `npm test` first.', '- Run `npm test` first.', '# Run `npm test` first', '> Run `npm test` first.',
    '<div>Run `npm test` first.</div>', '| Run `npm test` | first |', '~~~\nx\n~~~\nRun `npm test` first.']) {
    const before = `${first}\n${next}`;
    assert.ok(maskCode(before).startsWith(first), next);
    assert.ok(codes(validate(before, before.replace('npm test', 'npm run'), { skipResidual: true })).includes('inline-code-missing'), next);
  }
  assert.ok(maskCode('# The ` key\nRun `npm test` first.').startsWith('# The ` key\nRun '), 'a heading is one line');
});

test('a wrapped line that starts with a number other than 1 is still the paragraph', () => {
  const run = (before, from, to) => {
    assert.ok(before.includes(from), from);
    return codes(validate(before, before.replace(from, to), { skipResidual: true }));
  };
  for (const text of ['Run `step\n2. deploy` now.', '1. First\n\nRun `step\n2. deploy` now.']) {
    assert.deepEqual(run(text, 'deploy', 'destroy'), ['inline-code-missing'], text);
  }
  // In an ordered list the same line is the next item, so a stray backtick stops there.
  for (const list of ['1. The ` key.\n2. Run `npm test` first.', '3. The ` key.\n4. Run `npm test` first.',
    '1. One.\n   - The ` key.\n2. Run `npm test` first.', '1. One.\n\n2. The ` key.\n3. Run `npm test` first.']) {
    assert.ok(run(list, 'npm test', 'npm run').includes('inline-code-missing'), list);
  }
  assert.ok(run('The ` key.\n1. Run `npm test` first.', 'npm test', 'npm run').includes('inline-code-missing'));
});

test('an unmatched backtick never pairs across table rows without outer pipes', () => {
  const table = 'Key ` | Command\n--- | ---\nfoo ` | press\nbar | `npm test`\n\nThen run `git\npush` once.';
  for (const [from, to] of [['npm test', 'npm run'], ['push', 'pull']]) {
    assert.ok(codes(validate(table, table.replace(from, to), { skipResidual: true })).includes('inline-code-missing'), from);
  }
  assert.ok(maskCode(table).startsWith('Key ` | Command\n--- | ---\nfoo ` | press\nbar | '));
});

test('code spans are compared as rendered, and code in a fence is reported once', () => {
  assert.deepEqual(codes(validate('Run `` npm test `` now, please.', 'Please run `npm test` now.', { skipResidual: true })), []);
  const fenced = 'Example:\n\n```md\nRun `npm test` now.\n```\n';
  assert.deepEqual(codes(validate(fenced, fenced.replace('npm test', 'npm run'), { skipResidual: true })), ['code-block-modified']);
});

test('an escaped backtick opens no code span', () => {
  const before = 'Type \\` once, then run `npm test` twice.';
  assert.deepEqual(codes(validate(before, before.replace('once, then run', 'one time and run'), { skipResidual: true })), []);
  assert.deepEqual(codes(validate(before, before.replace('npm test', 'npm run'), { skipResidual: true })), ['inline-code-missing']);
});

test('Markdown destinations keep nested parentheses, escaped punctuation and spaces', () => {
  const { protectedRegions } = require('./validate.js');
  const targets = [
    ['[Plan](docs/plan(v1)a.md)', 'docs/plan(v1)a.md'],
    ['[See [details]](https://example.org/(foo(bar))/page "Title")', 'https://example.org/(foo(bar))/page'],
    ['![Image](<docs/project plan.png>)', 'docs/project plan.png'],
    ['[File](docs/plan\\)old.md)', 'docs/plan\\)old.md'],
    ['[Notes](  path.md  "More details")', 'path.md'],
    ['[Notes][guide]\n\n[guide]: <local guide.md> "Title"', 'local guide.md'],
    ['[guide]: docs/v(1)/guide.md', 'docs/v(1)/guide.md'],
  ];
  for (const [markup, target] of targets) {
    const before = '📋 Report\r\n' + markup + '\r\n';
    const spans = protectedRegions(before).filter((span) => span.kind === 'link-target');
    assert.deepEqual(spans.map(({ start, end }) => before.slice(start, end)), [target], markup);
    const result = validate(before, before.replace(target, target + '.changed'));
    assert.ok(codes(result).includes('url-missing'), markup);
    assert.ok(validate(before, before).ok, markup);
  }
});

test('Markdown target preservation allows title changes and documented tracking cleanup', () => {
  const before = '[Plan](https://example.org/page(v1)?utm_source=chatgpt.com "Old title")';
  const after = '[New plan](https://example.org/page(v1) "New title")';
  assert.ok(validate(before, after).ok);
  assert.ok(codes(validate(before, after.replace('v1', 'v2'))).includes('url-missing'));
  assert.ok(codes(validate('[A](a.md) [B](a.md)', '[A](a.md)')).includes('url-missing'));
});

test('incomplete Markdown and examples do not hide subsequent destinations', () => {
  const { protectedRegions } = require('./validate.js');
  const text = '\\[x](ignored) `[x](fake)` [no](<missing [yes](real.md)\n' +
    '[note]: ordinary text here\n' + '[bad]('.repeat(5000) + '[last](end.md)';
  const spans = protectedRegions(text).filter((span) => span.kind === 'link-target');
  assert.deepEqual(spans.map(({ start, end }) => text.slice(start, end)), ['real.md', 'end.md']);
});

test('URL dropped → error', () => {
  const before = 'See https://example.com/report for the numbers.';
  const after = 'See the linked report for the numbers.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('url-missing'));
});

test('file path altered → error', () => {
  const before = 'The engine lives in ./detector/patterns.js today.';
  const after = 'The engine lives in ./detector/patterns.ts today.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('path-missing'));
});

test('section deleted → heading count error', () => {
  const before = '# Title\n\nBody text here.\n\n## Second\n\nMore body text.';
  const after = '# Title\n\nBody text here.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('heading-count'));
});

test('heading nesting changed → error', () => {
  const before = '# Title\n\nBody.\n\n## Sub\n\nMore.';
  const after = '# Title\n\nBody.\n\n### Sub\n\nMore.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('heading-level'));
});

test('frontmatter touched → error', () => {
  const before = '---\ntitle: Draft\n---\n\nBody.';
  const after = '---\ntitle: Draft v2\n---\n\nBody.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('frontmatter-modified'));
});

// ── CRLF input must not bypass the extractors ────────────────────
//
// The extractors anchor on \n. A Windows-authored document reaches this
// validator with CRLF, and before validate() normalized line endings these
// three cases all returned ok:true with an empty errors array - protected
// frontmatter and table cells could be rewritten silently. These must fire.

const crlf = (s) => s.replace(/\n/g, '\r\n');

test('CRLF frontmatter touched -> error', () => {
  const before = crlf('---\ntitle: one\n---\n\nBody.\n');
  const after = crlf('---\ntitle: two\n---\n\nBody.\n');
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, false, formatResult(r));
  assert.ok(codes(r).includes('frontmatter-modified'), formatResult(r));
});

test('CRLF frontmatter removed -> error', () => {
  const before = crlf('---\ntitle: one\n---\n\nBody.\n');
  const after = crlf('Body.\n');
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('frontmatter-modified'), formatResult(r));
});

test('CRLF table cell changed -> error', () => {
  const before = crlf('Intro.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nOutro.\n');
  const after = crlf('Intro.\n\n| a | b |\n|---|---|\n| 1 | 9 |\n\nOutro.\n');
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, false, formatResult(r));
});

test('CRLF and LF forms of the same document compare clean', () => {
  const lf = '---\ntitle: one\n---\n\n# Heading\n\nBody.\n';
  const r = validate(lf, crlf(lf), { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

// ── A leading UTF-8 BOM must not bypass the frontmatter check ─────
//
// fs.readFileSync(path, 'utf8') keeps a leading U+FEFF, so `^---` never
// matched and a frontmatter rewrite returned ok:true.

const bom = (s) => '\uFEFF' + s;

test('BOM frontmatter touched -> error', () => {
  const before = bom('---\ntitle: one\n---\n\nBody.\n');
  const after = bom('---\ntitle: two\n---\n\nBody.\n');
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, false, formatResult(r));
  assert.ok(codes(r).includes('frontmatter-modified'), formatResult(r));
});

test('BOM frontmatter removed -> error', () => {
  const before = bom('---\ntitle: one\n---\n\nBody.\n');
  const after = bom('Body.\n');
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('frontmatter-modified'), formatResult(r));
});

test('BOM before an opening fence: code edited -> error', () => {
  const before = bom('```js\nrun(1);\n```\n');
  const after = bom('```js\nrun(2);\n```\n');
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('BOM and no-BOM forms of the same document compare clean', () => {
  const doc = '---\ntitle: one\n---\n\n# Heading\n\nBody.\n';
  const r = validate(bom(doc), doc, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('lone CR changed to LF inside fenced code -> error', () => {
  const before = '```text\nline one\rline two\n```';
  const after = '```text\nline one\nline two\n```';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, false, formatResult(r));
  assert.ok(codes(r).includes('code-block-modified'), formatResult(r));
});

test('maskCode closes a CRLF fence before following prose', () => {
  const source = crlf('```text\nprotected code\n```\n') + 'Ordinary prose.';
  const masked = maskCode(source);
  assert.match(masked, /Ordinary prose\.$/);
  assert.doesNotMatch(masked, /protected code/);
});

// ── Documented, correct edits must pass ────────────────────────────────

test('stripping an AI utm_source parameter → no error', () => {
  const before = 'Background: https://example.com/post?utm_source=chatgpt.com and more.';
  const after = 'Background: https://example.com/post and more.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('stripping AI tracking parameters preserves the remaining query string', () => {
  const cases = [
    ['?utm_source=chatgpt.com&b=1', '?b=1'],
    ['?a=1&utm_source=chatgpt.com', '?a=1'],
    ['?a=1&utm_source=chatgpt.com&b=2', '?a=1&b=2'],
    ['?utm_source=chatgpt.com', ''],
    ['?referrer=grok.com&b=1', '?b=1'],
    ['?a=1&referrer=grok.com', '?a=1'],
    ['?a=1&referrer=grok.com&b=2', '?a=1&b=2'],
    ['?referrer=grok.com', ''],
    ['?utm_source=chatgpt.com&', ''],
    ['?&utm_source=chatgpt.com', ''],
    ['?a=1&&utm_source=chatgpt.com', '?a=1'],
    ['?a=1&&b=2&utm_source=chatgpt.com', '?a=1&&b=2'],
    ['?utm_source=chatgpt.com&&b=1', '?&b=1'],
    ['?a=1&utm_source=chatgpt.com&', '?a=1&'],
    ['?referrer=grok.com&&b=1', '?&b=1'],
  ];

  for (const [beforeQuery, afterQuery] of cases) {
    const before = `See https://example.com/post${beforeQuery} for details.`;
    const after = `See https://example.com/post${afterQuery} for details.`;
    const r = validate(before, after, { skipResidual: true });
    assert.equal(r.ok, true, `${beforeQuery}: ${formatResult(r)}`);
  }
});

test('stripping a terminal AI tracker preserves adjacent sentence punctuation', () => {
  const cases = [
    ['https://example.com/post?utm_source=chatgpt.com.', 'https://example.com/post.'],
    ['https://example.com/post?referrer=grok.com,', 'https://example.com/post,'],
    ['https://example.com/post?utm_source=chatgpt.com?', 'https://example.com/post?'],
    ['https://example.com/post?utm_source=chatgpt.com!?', 'https://example.com/post!?'],
    ['**https://example.com/post?utm_source=chatgpt.com**', '**https://example.com/post**'],
    ['https://example.com/post?utm_source=chatgpt.com—it', 'https://example.com/post—it'],
    ['https://example.com/post?a=1&utm_source=chatgpt.com…', 'https://example.com/post?a=1…'],
  ];

  for (const [beforeUrl, afterUrl] of cases) {
    const r = validate(`See ${beforeUrl}`, `See ${afterUrl}`, { skipResidual: true });
    assert.equal(r.ok, true, `${beforeUrl}: ${formatResult(r)}`);
  }
});

test('dash and ellipsis suffixes cannot move query data into prose', () => {
  for (const marker of ['–', '—', '…']) {
    for (const tail of ['foo&keep=1', 'foo=1', 'foo&keep', 'foo%26keep%3D1']) {
      const before = `See https://example.com/post?utm_source=chatgpt.com${marker}${tail}`;
      const after = `See https://example.com/post${marker}${tail}`;
      const r = validate(before, after, { skipResidual: true });
      assert.ok(codes(r).includes('url-missing'), `${marker}${tail}: ${formatResult(r)}`);
    }
  }
  for (const query of ['?ref=home—it', '?utm_source=chatgpt.com.au—x']) {
    const r = validate(`See https://example.com/post${query}`, 'See https://example.com/post', { skipResidual: true });
    assert.ok(codes(r).includes('url-missing'), formatResult(r));
  }
});

test('removing a terminal question mark from a URL is still an error', () => {
  const before = 'See https://example.com/post? for details.';
  const after = 'See https://example.com/post for details.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('url-missing'), formatResult(r));
});

test('changing a non-tracking query parameter → error', () => {
  const before = 'See https://example.com/post?utm_source=chatgpt.com&ref=home for details.';
  const after = 'See https://example.com/post?ref=away for details.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('url-missing'), formatResult(r));
});

test('sentence-casing a Title Case heading → warning, not error', () => {
  const before = '## Strategic Negotiations And Key Partnerships\n\nBody text goes here.';
  const after = '## Strategic negotiations and key partnerships\n\nBody text goes here.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
  assert.ok(warnCodes(r).includes('heading-text'));
});

test('removing an emoji from a heading → warning, not error', () => {
  const before = '## 🚀 What this means\n\nBody text goes here.';
  const after = '## What this means\n\nBody text goes here.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('re-aligning table padding → no error', () => {
  const before = '| Repo | Stars |\n|---|---|\n| patina | 278 |\n';
  const after = '| Repo   | Stars |\n| ------ | ----- |\n| patina | 278   |\n';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('re-aligning a table without outer pipes → no error', () => {
  const before = 'Repo | Stars\n---|---\npatina|278\n';
  const after = 'Repo   | Stars\n------ | -----\npatina | 278\n';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('compact GFM delimiters protect cells and allow delimiter padding changes', () => {
  for (const delimiter of ['- | -', '-- | --', ':-: | --:']) {
    for (const outer of [false, true]) {
      const row = (text) => outer ? `| ${text} |` : text;
      const before = [row('Name | Value'), row(delimiter), row('alpha | beta')].join('\n');
      const changed = validate(before, before.replace('alpha', 'changed'), { skipResidual: true });
      assert.ok(codes(changed).includes('table-modified'), formatResult(changed));
      const padded = before.replace(delimiter, delimiter.replace(/-+/g, '-----'));
      const same = validate(before, padded, { skipResidual: true });
      assert.equal(same.ok, true, formatResult(same));
    }
  }
});

test('colon-only cells do not form a table delimiter', () => {
  const before = 'Name | Value\n: | ::\nalpha | beta';
  const r = validate(before, before.replace('alpha', 'changed'), { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('hyphens in table content remain significant', () => {
  const before = 'Name | Value\n--- | ---\nfoo--bar | one\n';
  const after = 'Name | Value\n--- | ---\nfoo-bar | one\n';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('table-modified'), formatResult(r));
});

test('a mismatched header and delimiter shape is not a table', () => {
  const before = 'one | two\n--- | --- | ---\n';
  const after = 'changed | two\n--- | --- | ---\n';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('top-level indented code is not a table', () => {
  const before = '    one | two\n    --- | ---\n    alpha | beta\n';
  const after = '    changed | two\n    --- | ---\n    alpha | beta\n';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(!codes(r).includes('table-modified'), formatResult(r));
});

test('three-space-indented tables remain protected', () => {
  const before = '   one | two\n   --- | ---\n   alpha | beta\n';
  const after = '   changed | two\n   --- | ---\n   alpha | beta\n';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('table-modified'), formatResult(r));
});

test('escaped pipes do not add table cells', () => {
  const before = 'one \\| literal | two\n--- | ---\nalpha | beta\n';
  const after = 'changed \\| literal | two\n--- | ---\nalpha | beta\n';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(codes(r).includes('table-modified'), formatResult(r));
});

test('prose containing a bare pipe is not treated as a table', () => {
  const before = 'Use a | b in the shell.';
  const after = 'Use c | d in the shell.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('pipe-delimited lines without a delimiter row are not a table', () => {
  const before = 'one | two\nthree | four\n';
  const after = 'one | changed\nthree | four\n';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('ordinary prose rewrite → no error', () => {
  const before = 'We leverage a robust and comprehensive framework to delve into the landscape of developer tooling.';
  const after = 'We use a reliable framework to look at developer tooling.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

test('four-space list continuation is not treated as code', () => {
  const before = '- First item\n\n    continued paragraph under the item\n\n- Second item';
  const after = '- First item\n\n    continued paragraph under the item\n\n- Second item';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.stats.indentedBlocks, 0);
});

test('indented lines in fenced code or paragraph continuations are not indented blocks', () => {
  const fenced = 'Intro.\n\n```py\ndef f():\n\n    return 1\n```\n';
  assert.equal(validate(fenced, fenced, { skipResidual: true }).stats.indentedBlocks, 0);
  const lazy = 'A paragraph\n    lazily continued.\n';
  assert.equal(validate(lazy, lazy, { skipResidual: true }).stats.indentedBlocks, 0);
  const code = 'Run this:\n\n    npm test\n';
  assert.equal(validate(code, code, { skipResidual: true }).stats.indentedBlocks, 1);
  const split = 'Run:\n\n    one\n\n```\nx\n```\n\n    two\n';
  assert.equal(validate(split, split, { skipResidual: true }).stats.indentedBlocks, 2);
});

test('an indented block keeps its deeper-indented lines', () => {
  const nested = 'Intro.\n\n    def f():\n        return 1\n    x = 2\n\nAfter.\n';
  assert.deepEqual(extractIndentedBlocks(nested), ['    def f():\n        return 1\n    x = 2']);
  assert.deepEqual(extractIndentedBlocks('Intro.\n\n     five spaces\n'), ['     five spaces']);
  assert.deepEqual(extractIndentedBlocks('Intro.\n\n\tone\n\t\ttwo\n'), ['\tone\n\t\ttwo']);
  // Still not code: a deep lazy continuation, and a deep line under a list item.
  assert.deepEqual(extractIndentedBlocks('A paragraph\n        lazily continued.\n'), []);
  assert.deepEqual(extractIndentedBlocks('- item\n\n        deep continuation\n'), []);
});

test('a paragraph at the item\'s content indentation keeps the list open', () => {
  const list = '- item\n\n  paragraph\n\n    still list prose\n';
  assert.deepEqual(extractIndentedBlocks(list), []);
  const ordered = '1. item\n\n   paragraph\n\n    still list prose\n';
  assert.deepEqual(extractIndentedBlocks(ordered), []);
  // A line to the left of the content indentation ends the list.
  const ended = '- item\n\nParagraph.\n\n    npm test\n';
  assert.deepEqual(extractIndentedBlocks(ended), ['    npm test']);
  const outdented = '1. item\n\n  two spaces, left of the content\n\n    npm test\n';
  assert.deepEqual(extractIndentedBlocks(outdented), ['    npm test']);
  // "100. item" has its content at column five, so four spaces is left of it.
  const wide = '100. item\n\n     five-space paragraph\n\n    npm test\n';
  assert.deepEqual(extractIndentedBlocks(wide), ['    npm test']);
  assert.deepEqual(extractIndentedBlocks('100. item\n\n     five-space paragraph\n\n     still the item\n'), []);
});

test('a tab-indented fence marker counts as an indented block', () => {
  const tabbed = 'Intro.\n\n\t```\n';
  assert.equal(validate(tabbed, tabbed, { skipResidual: true }).stats.indentedBlocks, 1);
});

test('top-level fences end list context before later indented code', () => {
  for (const marker of ['```', '~~~']) {
    for (const [item, indent] of [['- item', ''], ['- item', ' '], ['10. item', '   '], ['- first\n10. item', '  ']]) {
      const text = `${item}\n\n${indent}${marker}js\nx\n${indent}${marker}\n\n    npm test\n`;
      assert.equal(validate(text, text, { skipResidual: true }).stats.indentedBlocks, 1);
    }
  }
});

test('fences nested in a list keep later list continuations out of code stats', () => {
  for (const marker of ['```', '~~~']) {
    for (const item of ['- item', '- item\n  10. nested']) {
      const text = `${item}\n\n  ${marker}js\n  x\n  ${marker}\n\n    continuation\n`;
      assert.equal(validate(text, text, { skipResidual: true }).stats.indentedBlocks, 0);
    }
  }
});

test('URL inside a code block is not double-counted as prose', () => {
  const before = '```sh\ncurl https://example.com/api\n```\n\nPlain body text.';
  const after = '```sh\ncurl https://example.com/api\n```\n\nPlain body copy.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true, formatResult(r));
});

// ── Warnings ──────────────────────────────────────────────────────────

test('dropped figure → warning', () => {
  const before = 'Revenue grew 42% last quarter on 1,200 new accounts.';
  const after = 'Revenue grew sharply last quarter on 1,200 new accounts.';
  const r = validate(before, after, { skipResidual: true });
  assert.equal(r.ok, true);
  assert.ok(warnCodes(r).includes('number-missing'));
});

// number-missing / number-added with the figures each one names.
const numberWarnings = (before, after) => validate(before, after, { skipResidual: true }).warnings
  .filter((w) => /^number-/.test(w.code))
  .map((w) => `${w.code} ${w.message.match(/: (.+?)\. (?:Legitimate|Check)/)[1]}`);

test('a figure with letters attached is compared like a spaced one', () => {
  for (const [before, after, want] of [
    ['Latency fell to 200 ms.', 'Latency fell to 20 ms.', ['number-missing 200', 'number-added 20']],
    ['Latency fell to 200ms.', 'Latency fell to 20ms.', ['number-missing 200', 'number-added 20']],
    ['Latency fell to 200ms.', 'Latency fell sharply.', ['number-missing 200']],
    ['Latency fell sharply.', 'Latency fell to 200ms.', ['number-added 200']],
    ['The company raised $5M.', 'The company raised $50M.', ['number-missing 5', 'number-added 50']],
    ['The image needs 16GB of memory.', 'The image needs 64GB of memory.', ['number-missing 16', 'number-added 64']],
    ['The new build is 3.5x faster.', 'The new build is 3.9x faster.', ['number-missing 3.5', 'number-added 3.9']],
    ['The job took 1,200ms.', 'The job took 1,500ms.', ['number-missing 1,200', 'number-added 1,500']],
    // An exponent is part of the figure, not a unit.
    ['The grid has 1e6 cells.', 'The grid has 1 cell.', ['number-missing 1e6', 'number-added 1']],
    ['The grid has 1e6 cells.', 'The grid has 1e9 cells.', ['number-missing 1e6', 'number-added 1e9']],
    ['The rate is 1.5e-3 per hour.', 'The rate is 1.5e-5 per hour.', ['number-missing 1.5e-3', 'number-added 1.5e-5']],
  ]) assert.deepEqual(numberWarnings(before, after), want, `${before} → ${after}`);
});

test('respelling a unit or moving a figure is not a number change', () => {
  for (const [before, after] of [
    ['Latency fell to 200ms.', 'Latency fell to 200 ms.'],
    ['Latency fell to 200 ms.', 'Latency fell to 200ms.'],
    ['The company raised $40M.', 'The company raised $40 million.'],
    ['The office opens May 3rd at 5pm.', 'The office opens May 3 at 5 p.m.'],
    ['Churn rose 40% in March.', 'Churn rose 40 percent in March.'],
    // A comma after the figure belongs to the sentence.
    ['In 2019, the p95 was 200ms, down from 1,200ms.', 'The p95 was 200ms in 2019 (down from 1,200ms).'],
    ['GPT-4o and v2.1 read UTF-8, 0x1F, H2O, 3D and 4K labels from the 1990s.', 'Labels from the 1990s (4K, 3D, H2O, 0x1F, UTF-8) are read by v2.1 and GPT-4o.'],
  ]) assert.deepEqual(numberWarnings(before, after), [], `${before} → ${after}`);
});

test('halved text → shrink warning', () => {
  const before = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ') + '.';
  const after = Array.from({ length: 20 }, (_, i) => `word${i}`).join(' ') + '.';
  const r = validate(before, after, { skipResidual: true });
  assert.ok(warnCodes(r).includes('large-shrink'));
});

// ── Residual patterns ─────────────────────────────────────────────────

test('rewrite that adds AI patterns → residual error', () => {
  const before = 'The team shipped the parser on Tuesday. It reads 40MB files without the old memory spike.';
  const after = 'The team leveraged a robust, comprehensive approach to delve into the landscape of parsing. '
    + 'It is important to note that this is a testament to their seamless, cutting-edge paradigm. '
    + 'Great question! I hope this helps!';
  const r = validate(before, after);
  assert.equal(r.ok, false);
  assert.ok(codes(r).includes('residual-grew'), formatResult(r));
});

test('rewrite that removes AI patterns → clean', () => {
  const before = 'We leverage a robust and comprehensive framework to delve into the ever-evolving landscape '
    + 'of developer tooling, showcasing a seamless and cutting-edge paradigm. It is important to note that '
    + 'this is a testament to the team.';
  const after = 'We use a reliable framework to study developer tooling. The team built it in six weeks.';
  const r = validate(before, after);
  assert.equal(r.ok, true, formatResult(r));
  assert.ok(r.stats.residual.issuesAfter <= r.stats.residual.issuesBefore);
});

test('identical input and output is always clean', () => {
  const text = '---\ntitle: Test\n---\n\n# Heading\n\nBody with `code`, a https://example.com link, and ./a/path.js.\n\n> A quote.\n> Second line.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
  const r = validate(text, text);
  assert.equal(r.ok, true, formatResult(r));
  assert.equal(r.warnings.length, 0, formatResult(r));
});

test('non-string input throws', () => {
  assert.throws(() => validate('a', null), TypeError);
});


// Policy and API compatibility: controlled detector results isolate routing
// from unrelated changes to pattern weights or text-length thresholds.
const growthDetector = {
  analyzeText(text) {
    return { issues: text.includes('candidate') ? [{ type: 'example' }] : [], score: text.includes('candidate') ? 1 : 0 };
  },
};

test('residual error remains the default, with additive independent results', () => {
  const r = validate('source', 'candidate', { detector: growthDetector });
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['residual-grew']);
  assert.deepEqual(r.preservation, { ok: true, errors: [], warnings: [] });
  assert.equal(r.quality.status, 'checked');
  assert.equal(r.quality.policy, 'error');
  assert.deepEqual(r.quality.findings.map(f => f.code), ['residual-grew']);
  assert.deepEqual(r.stats.residual, { issuesBefore: 0, issuesAfter: 1, scoreBefore: 0, scoreAfter: 1 });
  assert.deepEqual(r.quality.residual, r.stats.residual);
  assert.match(formatResult(r), /residual policy blocked; no mechanical preservation errors/);
});

test('warn policy keeps residual growth visible without failing preservation', () => {
  const r = validate('source `token`', 'candidate `token`', { detector: growthDetector, residualPolicy: 'warn' });
  assert.equal(r.ok, true);
  assert.deepEqual(codes(r), []);
  assert.deepEqual(warnCodes(r), ['residual-grew']);
  assert.equal(r.preservation.ok, true);
  assert.deepEqual(r.preservation.warnings, []);
  assert.equal(r.quality.findings.length, 1);
  assert.match(formatResult(r), /warning \[residual-grew\]/);
});

test('damage blocks in both policies even with a lower score and fewer patterns', () => {
  for (const residualPolicy of ['error', 'warn']) {
    const r = validate('candidate `token`', 'source', { detector: growthDetector, residualPolicy });
    assert.equal(r.ok, false);
    assert.equal(r.preservation.ok, false);
    assert.deepEqual(codes(r), ['inline-code-missing']);
    assert.equal(r.stats.residual.scoreBefore, 1);
    assert.equal(r.stats.residual.scoreAfter, 0);
    assert.deepEqual(r.quality.findings, []);
  }
});

test('mixed damage and residual growth remain separate and visible', () => {
  for (const residualPolicy of ['error', 'warn']) {
    const r = validate('source `token`', 'candidate', { detector: growthDetector, residualPolicy });
    assert.equal(r.ok, false);
    assert.deepEqual(r.preservation.errors.map(e => e.code), ['inline-code-missing']);
    assert.deepEqual(r.quality.findings.map(e => e.code), ['residual-grew']);
    assert.deepEqual(codes(r), residualPolicy === 'error' ? ['inline-code-missing', 'residual-grew'] : ['inline-code-missing']);
    assert.deepEqual(warnCodes(r), residualPolicy === 'warn' ? ['residual-grew'] : []);
  }
});

test('skipResidual never invokes the detector or bypasses mechanical errors', () => {
  const detector = { analyzeText() { throw new Error('must not run'); } };
  for (const residualPolicy of ['error', 'warn']) {
    const r = validate('source `token`', 'candidate', { detector, residualPolicy, skipResidual: true });
    assert.equal(r.ok, false);
    assert.deepEqual(codes(r), ['inline-code-missing']);
    assert.equal(r.quality.status, 'skipped');
    assert.equal(r.quality.residual, null);
    assert.equal(r.stats.residual, null);
  }
});

test('browser export reports unavailable detector, and accepts explicit injection', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(require.resolve('./validate.js'), 'utf8') + '\nthis.validator = AIDetectorValidate;', context);
  const r = context.validator.validate('source `token`', 'candidate', { residualPolicy: 'warn' });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'inline-code-missing');
  assert.equal(r.quality.status, 'unavailable');
  assert.equal(r.stats.residual, null);
  assert.match(context.validator.formatResult(r), /residual unavailable/);
  const injected = context.validator.validate('source', 'candidate', { detector: growthDetector, residualPolicy: 'warn' });
  assert.equal(injected.quality.status, 'checked');
  assert.equal(injected.warnings[0].code, 'residual-grew');
});

test('unscored inputs do not claim a completed residual comparison', () => {
  for (const text of ['', 'short', 'word '.repeat(10001)]) {
    const r = validate(text, text, { residualPolicy: 'warn' });
    assert.equal(r.ok, true);
    assert.equal(r.quality.status, 'unscored');
    assert.equal(r.stats.residual.issuesAfter, 0);
    assert.match(formatResult(r), /residual unscored/);
  }
});

test('invalid residual policies cannot silently disable the legacy gate', () => {
  for (const residualPolicy of ['ignore', '', null, false]) {
    assert.throws(() => validate('a', 'b', { residualPolicy }), /residualPolicy must be error or warn/);
  }
});

// ── Claim polarity and certainty ───────────────────────────────────────
// Every must-not-fire below is paired with a one-edit mutation that fires, so
// a check that went silent everywhere would fail here.

const claim = (before, after) => validate(before, after, { skipResidual: true });
const exactCodes = (r) => warnCodes(r).filter((c) => /^(?:condition|endorsement|attribution|unit|limit|figures|roles|commitment|history|modal|progress)-/.test(c));
const claimCodes = (r) => [...codes(r), ...warnCodes(r)].filter((c) => /^(?:negation|hedge|approximation)-/.test(c));
const finding = (r, code) => [...r.errors, ...r.warnings].find((x) => x.code === code);

test('role reversal warns on a direct swap, including the original evidence', () => {
  const source = 'Acme paid Orbit $5 million.';
  const reversed = 'Orbit paid Acme $5 million.';
  assert.ok(finding(claim(source, reversed.slice(0, -1)), 'roles-reversed'));
  assert.ok(finding(claim(source.slice(0, -1), reversed), 'roles-reversed'));
  assert.ok(!finding(claim(source, 'Orbit paid Acme $5 million?'), 'roles-reversed'));
  const r = claim(source, reversed);
  assert.ok(r.ok);
  assert.ok(finding(r, 'roles-reversed').message.includes(source));
  assert.ok(!finding(claim(source, 'Orbit was paid $5 million by Acme.'), 'roles-reversed'));
  assert.ok(!finding(claim(source + ' ' + reversed, reversed + ' ' + source), 'roles-reversed'));
  assert.ok(!finding(claim('> ' + source, '> ' + reversed), 'roles-reversed'));
});

test('reciprocal figure changes warn only for distinct, unambiguous frames', () => {
  const source = 'Exports take 5 minutes. Imports take 30 minutes.';
  const r = claim(source, 'Imports take 5 minutes. Exports take 30 minutes.');
  assert.ok(r.ok);
  assert.ok(finding(r, 'figures-swapped').message.includes('Exports take 5 minutes.'));
  assert.ok(!finding(claim(source, 'Imports take 30 minutes. Exports take 5 minutes.'), 'figures-swapped'));
  assert.ok(!finding(claim(source, 'Exports take 6 minutes. Imports take 30 minutes.'), 'figures-swapped'));
  assert.ok(!finding(claim(source + ' Exports take 10 minutes.',
    'Imports take 5 minutes. Exports take 30 minutes. Exports take 11 minutes.'), 'figures-swapped'));
});

test('a condition vanished but the complete outcome remains', () => {
  const outcome = 'The library waives the fee.';
  for (const source of [
    'If you return the book, the library waives the fee.',
    'The library waives the fee only if you return the book.',
    'The library waives the fee, unless your card expired.',
    'The library waives the fee provided that you renew.',
    'As long as you renew, the library waives the fee.',
  ]) {
    const r = claim(source, outcome);
    assert.ok(r.ok && r.preservation.ok);
    assert.ok(finding(r, 'condition-dropped').message.includes(source));
    assert.ok(!finding(claim(source, 'The library waives the fee if you qualify.'), 'condition-dropped'));
    assert.ok(!finding(claim(source, 'The card expired.'), 'condition-dropped'));
  }
  const source = 'If you qualify, the library waives the fee.';
  assert.ok(!finding(claim(source + ' ' + outcome, outcome), 'condition-dropped'));
  assert.ok(!finding(claim('> ' + source, outcome), 'condition-dropped'));
});

test('moving a condition preserves it but changing if to unless reverses it', () => {
  const source = 'Access expires if the grant ends.';
  const reversed = 'Unless the grant ends, access expires.';
  const r = claim(source, reversed);
  assert.ok(r.ok && r.preservation.ok);
  assert.ok(finding(r, 'condition-reversed').message.includes(reversed));
  assert.ok(finding(claim(reversed, source), 'condition-reversed'));
  for (const edit of ['If the grant ends, access expires.', 'Access expires unless the grant continues.']) {
    assert.deepEqual(exactCodes(claim(source, edit)), []);
  }
});

test('an added customer endorsement needs evidence, even without a number', () => {
  const source = 'The team ran the pilot.';
  const endorsement = 'Customers loved it.';
  const r = claim(source, source + ' ' + endorsement);
  assert.ok(r.ok && r.preservation.ok);
  assert.ok(finding(r, 'endorsement-added').message.includes(endorsement));
  for (const extra of ['Customers tested it.', 'Customers loved it?', 'We appreciate feedback.',
    '\n\n> Customers loved it.', '\n\n`Customers loved it.`']) {
    assert.ok(!finding(claim(source, source + ' ' + extra), 'endorsement-added'));
  }
  assert.ok(!finding(claim(endorsement, endorsement + ' ' + endorsement), 'endorsement-added'));
  assert.ok(!finding(claim('The team ran the pilot and customers loved it.',
    source + ' ' + endorsement), 'endorsement-added'));
});

// A plain rewording of EXPORT_NOTE. The additions below are tried on both, so
// they are caught in a reworded draft and not only beside untouched text.
const EXPORT_NOTE = 'The export tool might ship in March. We are testing it with a small group. Customers who want early access can write to the support team, and we will look at each request.';
const EXPORT_REWORDED = [
  "We're testing the export tool with a small group, and it might ship in March. Want early access? Customers can write to the support team. We'll look at each request.",
  'The export tool might ship in March. A small group is testing it. If you want early access, write to the support team; we’ll review every request.',
];

test('contractions, splits and reordering add no commitment, history, modal or progress warning', () => {
  for (const edit of EXPORT_REWORDED) assert.deepEqual(exactCodes(claim(EXPORT_NOTE, edit)), [], edit);
});

test('an added promise or guarantee → commitment-added, in untouched and reworded drafts', () => {
  for (const extra of [
    'We will refund anyone who is unhappy.',
    'We guarantee it will work.',
    'I promise you will hear back within a day.',
    "We'll never sell your data.",
    'We are going to fix every bug within a week.',
  ]) {
    for (const base of [EXPORT_NOTE, ...EXPORT_REWORDED]) {
      const r = claim(EXPORT_NOTE, `${base} ${extra}`);
      assert.ok(r.ok && r.preservation.ok);
      assert.deepEqual(exactCodes(r), ['commitment-added'], extra);
      assert.ok(finding(r, 'commitment-added').message.includes(extra));
    }
  }
  // A promise added to the end of an existing sentence.
  assert.deepEqual(exactCodes(claim('The tool exports files.', "The tool exports files, and we'll fix any bug you report.")), ['commitment-added']);
  // Neither a refusal to guarantee nor someone else's guarantee covers the writer's.
  for (const source of ['We do not guarantee refunds.', "We can't guarantee refunds.", 'The founder said, "I guarantee refunds."',
    'We guarantee privacy, but the founder said, “I guarantee refunds.”', 'We guarantee privacy, but refunds take a week.']) {
    assert.deepEqual(exactCodes(claim(source, `${source} We guarantee refunds.`)), ['commitment-added'], source);
  }
  // One reworded promise accounts for one new-looking promise, not two.
  assert.deepEqual(exactCodes(claim('We guarantee a complete reimbursement.', 'We promise a full refund. We guarantee it will work.')), ['commitment-added']);
  // A promise not to act is new even where the source promised to act.
  assert.deepEqual(exactCodes(claim('We guarantee refunds.', 'We promise not to refund.')), ['commitment-added']);
  // A reversed guarantee is new in either direction, kept or replaced.
  const never = 'We guarantee never to sell data.';
  const sell = 'We guarantee to sell data.';
  for (const [source, extra] of [[never, sell], [sell, never]]) {
    assert.deepEqual(exactCodes(claim(source, `${source} ${extra}`)), ['commitment-added'], extra);
  }
  assert.deepEqual(exactCodes(claim('We guarantee refunds with no questions asked.', 'We guarantee refunds with no questions asked. We guarantee refunds.')), []);
  assert.deepEqual(exactCodes(claim('We guarantee refunds.', 'We guarantee refunds. We guarantee refunds with no questions asked.')), []);
  assert.deepEqual(exactCodes(claim('We guarantee never to sell data.', 'We promise never to sell data.')), []);
  // The mark after 10 closes the quotation; the one after 6 is an inch mark.
  for (const lead of ['The label reads "10"', 'The pipe is 6" wide']) {
    assert.deepEqual(exactCodes(claim('The label is red.', `The label is red. ${lead} and we will refund everyone.`)), ['commitment-added'], lead);
  }
  // A guarantee is stronger than the plan it replaces, and one guarantee does not cover another.
  assert.deepEqual(exactCodes(claim('We will ship in March.', 'We guarantee we will ship in March.')), ['commitment-added']);
  assert.deepEqual(exactCodes(claim('We guarantee refunds within 30 days.', 'We guarantee refunds within 30 days. We guarantee it will work.')), ['commitment-added']);
});

test('a commitment the source made, a hedge, a quote or a signpost is not an added promise', () => {
  for (const [before, after] of [
    ['We will refund unhappy customers.', "Unhappy? We'll give you your money back."],
    ['Customers get a refund if they are unhappy.', "We'll refund unhappy customers."],
    ['Our team is committed to answering every ticket.', 'We promise to answer every ticket.'],
    ['Refunds are guaranteed.', 'We guarantee refunds.'],
    ['We guarantee a complete reimbursement.', 'We promise a full refund.'],
    ['We plan to open a second office. Hiring begins soon.', "We'll open a second office, and hiring starts soon."],
    ['Results vary by site.', "We can't guarantee results."],
    ['The date is uncertain.', 'We will probably slip a week.'],
    ["Let's dive into the three options.", "We'll go through three options."],
    ['The next section explains pricing.', "Next, we'll explain pricing."],
    ['The founder says a refund is certain.', 'The founder told us: “I promise you a refund.”'],
    ['The tool exports files.', 'The tool exports files. We will refund you?'],
    ['The tool exports files.', "The tool exports files. We'll cover pricing below."],
    // What happens to the writer is not something the writer promises to do.
    ['There is no charge for us.', 'We will not be billed.'],
    ['Attendance is optional for us.', 'We will be free to skip the meeting.'],
    ['Their answer is due Tuesday.', 'We will hear back Tuesday.'],
    ['The tool exports files.', 'The tool exports files. I doubt we will refund you.'],
    ['The tool exports files.', 'The tool exports files.\n\n> We will refund you.'],
  ]) assert.deepEqual(exactCodes(claim(before, after)), [], after);
});

test('added first-person history → history-added, in untouched and reworded drafts', () => {
  for (const extra of [
    'I spent ten years building tools like this.',
    'Last year a customer called me in tears over a broken export.',
    "I've broken three production databases.",
    "I've run a support desk.",
    "I'd worked there before the merger.",
    'My team lost a client over this two years ago.',
  ]) {
    for (const base of [EXPORT_NOTE, ...EXPORT_REWORDED]) {
      const r = claim(EXPORT_NOTE, `${base} ${extra}`);
      assert.ok(r.ok && r.preservation.ok);
      assert.deepEqual(exactCodes(r), ['history-added'], extra);
      assert.ok(finding(r, 'history-added').message.includes(extra));
    }
  }
  // With a narrator already present, only a dated claim fires.
  assert.deepEqual(exactCodes(claim('I like the tool.', 'I like the tool. Two years ago I ran support at a bank.')), ['history-added']);
  assert.deepEqual(exactCodes(claim('I discuss past performance.', 'I discuss past performance. I visited Paris last year.')), ['history-added']);
  assert.deepEqual(exactCodes(claim('We like the tool.', 'We like the tool. We spent ten years on it.')), ['history-added']);
  // A date inside a quotation doesn't date the writer's own words; one outside does.
  for (const extra of ['“Last year” is my favorite phrase.', 'My team says “last year sales fell”.', '"Last year" is my favorite phrase.']) {
    assert.deepEqual(exactCodes(claim('The tool exports files.', `The tool exports files. ${extra}`)), [], extra);
  }
  assert.deepEqual(exactCodes(claim('The tool exports files.', 'The tool exports files. Last year my team said “sales fell”.')), ['history-added']);
  assert.deepEqual(exactCodes(claim('The tool works.', 'The tool works. I had better call support.')), []);
});

test('reworded experience, a new narrator for the same facts and quotes are not added history', () => {
  for (const [before, after] of [
    ['The tests were run twice.', 'I ran the tests twice.'],
    ['We spent a decade building compilers.', 'I spent ten years building compilers.'],
    ['My first job was at a bank. I hated it.', 'I hated my first job, at a bank.'],
    ['I used to write reports by hand. It took hours each week.', 'For years I wrote reports by hand, hours each week.'],
    ['I like the tool.', 'I like the tool. I found it easy.'],
    ['The tool exports files.', 'The tool exports files. I run a support desk.'],
    ['The tool exports files.', "The tool exports files. I'd choose CSV."],
    ['Please provide the document.', 'I was wondering if you could send the report.'],
    ['Please provide the document.', 'I was just hoping you could send the report.'],
    ['As discussed above, the cache is small.', 'As I mentioned, the cache is small.'],
    ['The tool exports files.', 'The tool exports files. “I spent ten years on it,” the founder said.'],
    ['The tool exports files.', 'The tool exports files. Last year it exported more.'],
    ['The tool exports files.', "The tool exports files. I've listed the formats below."],
    // The source already dates its own history, so a new-looking date may be its paraphrase.
    ['We opened the shop a decade before the merger.', 'We opened the shop a decade before the merger. We spent ten years alone.'],
  ]) assert.deepEqual(exactCodes(claim(before, after)), [], after);
});

test('a strengthened "can" is found whatever order same-shaped sentences come in', () => {
  const swap = 'You will print and can save files.';
  const stronger = 'You will print and will save files.';
  for (const edit of [`${swap} ${stronger}`, `${stronger} ${swap}`]) {
    const r = claim('You can print and will save files.', edit);
    assert.deepEqual(exactCodes(r), ['modal-changed'], edit);
    assert.ok(finding(r, 'modal-changed').message.includes(stronger), edit);
  }
});

test('"can" → "will" in an otherwise unchanged sentence → modal-changed', () => {
  const r = claim(EXPORT_NOTE, EXPORT_NOTE.replace('can write', 'will write'));
  assert.ok(r.ok && r.preservation.ok);
  assert.deepEqual(exactCodes(r), ['modal-changed']);
  assert.ok(finding(r, 'modal-changed').message.includes('will write to the support team'));
  for (const edit of ['You will print and can save files.', 'You can print and will save files.', 'You will print and will save files.']) {
    assert.deepEqual(exactCodes(claim('You can print and can save files.', edit)), ['modal-changed'], edit);
  }
  for (const [before, after] of [
    ['You can write to support.', 'You could write to support.'],
    ['You can write to support.', 'Write to support.'],
    ['You will print and can save files.', 'You can print and can save files.'],
    ['You can print and will save files.', 'You will print and can save files.'],
    ['The tool can export files. The tool will export files.', 'The tool will export files. The tool can export files.'],
  ]) assert.deepEqual(exactCodes(claim(before, after)), [], after);
});

test('ongoing or planned work rewritten as finished → progress-changed', () => {
  const r = claim(EXPORT_NOTE, EXPORT_NOTE.replace('are testing', 'tested'));
  assert.ok(r.ok && r.preservation.ok);
  assert.deepEqual(exactCodes(r), ['progress-changed']);
  assert.ok(finding(r, 'progress-changed').message.includes('We tested it with a small group.'));
  for (const [before, after] of [
    ["We're testing it.", "We've tested it."],
    ['We are shipping the fix.', 'We shipped the fix.'],
    ['We plan to ship the fix.', 'We shipped the fix.'],
    ["We'll release it.", 'We released it.'],
    ['We will carry it.', 'We carried it.'],
    ['We are making it.', 'We made it.'],
    ['We are running it.', 'We ran it.'],
    ['We will send it.', 'We sent it.'],
    ["We're writing it.", "We've written it."],
    ['We are trying it.', 'We tried it.'],
    ['We will do it.', 'We did it.'],
    ['We are eating lunch.', 'We ate lunch.'],
    ['We will withdraw it.', 'We withdrew it.'],
    ['We are testing it and are fixing it.', 'We are testing it and fixed it.'],
  ]) assert.deepEqual(exactCodes(claim(before, after)), ['progress-changed'], after);
  for (const [before, after] of [
    ['We are testing it.', "We're testing it."],
    ['We plan to ship the fix.', 'We will ship the fix.'],
    ['We tested it.', 'We are testing it.'],
    ['The result is surprising.', 'The result surprised.'],
    // The original sentence is still there.
    ['We are testing it.', 'We are testing it. We tested it.'],
  ]) assert.deepEqual(exactCodes(claim(before, after)), [], after);
});

test('added-claim checks stay linear on long documents', () => {
  for (const build of [
    (n) => ['The tool exports files. '.repeat(n), "We'll refund you. I spent ten years here. ".repeat(n)],
    (n) => ['We can go and are testing it, '.repeat(n), 'We will go and are testing it, '.repeat(n)],
    (n) => ['we guarantee refunds '.repeat(n), 'we guarantee uptime '.repeat(n)],
    (n) => ['x we will '.repeat(n), "we'll not never refund i spent ".repeat(n)],
    (n) => {
      let source = '';
      let target = '';
      for (let i = 0; i < n; i += 1) { source += `We will ship item${i}. `; target += `We guarantee thing${i} works. `; }
      return [source, target];
    },
  ]) {
    const t = claimScaling(build, 1000);
    assert.ok(t.large < t.small * 8, `4x input took ${(t.large / t.small).toFixed(1)}x time`);
  }
});

test('a different named speaker makes the same claim', () => {
  const source = 'According to Acme, demand fell.';
  const target = 'Orbit reported that demand fell.';
  const r = claim(source, target);
  assert.ok(r.ok && r.preservation.ok);
  const message = finding(r, 'attribution-changed').message;
  assert.ok(message.includes(source) && message.includes(target));
  for (const edit of ['Acme said demand fell.', 'It reported demand fell.', 'Orbit said revenue fell.']) {
    assert.ok(!finding(claim(source, edit), 'attribution-changed'));
  }
  assert.ok(!finding(claim(source + ' Mina said demand fell.', target), 'attribution-changed'));
  assert.ok(!finding(claim(source + ' ' + target, target + ' ' + source), 'attribution-changed'));
});

test('an unchanged figure can change its unit or multiplier', () => {
  for (const [source, target] of [
    ['Latency is 50ms.', 'Latency is 50 seconds.'],
    ['Revenue rose by $2 million.', 'Revenue rose by $2 billion.'],
    ['Retention rose by 3 percent.', 'Retention rose by 3 percentage points.'],
    ['The cache holds 1.5 GB.', 'The cache holds 1.5 MB.'],
    ['Model X2 runs for 2 hours.', 'Model X2 runs for 2 days.'],
  ]) {
    const r = claim(source, target);
    assert.ok(r.ok && r.preservation.ok);
    const message = finding(r, 'unit-changed').message;
    assert.ok(message.includes(source) && message.includes(target));
  }
  for (const [source, target] of [
    ['Latency is 50ms.', 'Latency is 50 milliseconds.'],
    ['Wait 10 minutes.', 'Wait 10 min.'],
    ['Wait 1 minute.', 'Wait 60 seconds.'],
    ['Tax rose by 10 percent.', 'Tax rose by 10%.'],
    ['Exports take 30 seconds.', 'Imports take 30 minutes.'],
    ['Wait 10 minutes. Wait 10 days.', 'Wait 10 seconds.'],
  ]) assert.ok(!finding(claim(source, target), 'unit-changed'));
});

test('limits can change without changing the figure', () => {
  const source = 'The job costs at most $50.';
  for (const target of ['The job costs $50.', 'The job costs at least $50.', 'The job costs less than $50.']) {
    const r = claim(source, target);
    assert.ok(r.ok && r.preservation.ok);
    assert.ok(finding(r, 'limit-changed').message.includes(target));
  }
  for (const target of ['The job costs up to $50.', 'The job costs no more than $50.',
    'The job costs $50 or less.', 'The job costs at most $60.']) {
    assert.ok(!finding(claim(source, target), 'limit-changed'));
  }
  assert.ok(finding(claim('Wait 3 minutes.', 'Wait at least 3 minutes.'), 'limit-changed'));
});

test('a dropped "not" that keeps every content word → negation-flipped warning naming the sentence', () => {
  const r = claim('The patch does not fix the leak.', 'The patch fixes the leak.');
  assert.deepEqual(claimCodes(r), ['negation-flipped']);
  assert.match(finding(r, 'negation-flipped').message, /"The patch does not fix the leak\."/);
});

test('claim findings are warnings: they never block, in either residual policy', () => {
  // Word sets can't tell "no more than $50" from "at most $50" reliably
  // enough to block (cross-family review, PR #541).
  for (const residualPolicy of ['error', 'warn']) {
    const r = validate('The worker never retries failed jobs.', 'The worker retries failed jobs.', { skipResidual: true, residualPolicy });
    assert.equal(r.ok, true);
    assert.equal(r.preservation.ok, true);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(warnCodes(r), ['negation-flipped']);
  }
});

test('bounds, zero counts and "no." abbreviations are not negation flips', () => {
  for (const [before, after] of [
    ['The job costs no more than $50.', 'The job costs at most $50.'],
    ['Run no more than two jobs per worker.', 'Run at most two jobs per worker.'],
    ['Support ends in no more than 30 days.', 'Support ends within 30 days.'],
    ["The warehouse doesn't open before 8 a.m.", 'The warehouse opens at 8 a.m. at the earliest.'],
    ['No customers renewed in April.', 'In April, 0 customers renewed.'],
    ['No tests failed.', 'Zero tests failed.'],
    ['Case no. 42 concerns the warranty.', 'Case 42 concerns the warranty.'],
    // A bound later in the clause (round-2 review).
    ['Employees may not carry forward more than 5 days of leave.', 'Employees may carry forward up to 5 days of leave.'],
    ['Applicants must not earn more than $60,000 a year.', 'Applicants must earn at most $60,000 a year.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), [], after);
  // Without the period, "No" is a quantifier.
  assert.deepEqual(claimCodes(claim('No 5-year-olds can register for the trip.', '5-year-olds can register for the trip.')), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim('No tests failed.', 'Tests failed.')), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim('Employees may not carry forward unused leave.', 'Employees may carry forward unused leave.')), ['negation-flipped']);
  // A bound with its negation dropped and no bound restated is a flip.
  assert.deepEqual(claimCodes(claim('The job costs no more than $50.', 'The job costs more than $50.')), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim('The server does not handle more than 10 requests.', 'The server handles more than 10 requests.')), ['negation-flipped']);
});

test('each verbatim copy vouches for one source copy', () => {
  const before = 'The valve does not close automatically. Check the test log. The valve does not close automatically.';
  assert.deepEqual(claimCodes(claim(before, before)), []);
  assert.deepEqual(claimCodes(claim(before, 'The valve closes automatically. Check the test log. The valve does not close automatically.')), ['negation-flipped']);
});

test('a scope word the sentence repeats elsewhere is no evidence the negated claim survived', () => {
  // editorial-cards-206 follow-up, personal-02: both outputs were reviewed clean.
  const before = 'I kept the job because it was steady and because I was afraid of not having something steady.';
  assert.deepEqual(claimCodes(claim(before, 'I kept the job because it was steady and I was afraid to give that up.')), []);
  assert.deepEqual(claimCodes(claim(before, 'I kept the job because it was steady and I was afraid of losing that stability.')), []);
  assert.deepEqual(claimCodes(claim(before, 'I kept the job because it was steady and because I was afraid of having something steady.')), ['negation-flipped']);
  // The same rule catches a flip that a shared object used to hide.
  assert.deepEqual(claimCodes(claim('The monitor does not record audio, but it cannot stream audio.', 'The monitor records audio, but it cannot stream audio.')), ['negation-flipped']);
});

test('moving an unchanged sentence never reads as a flip of its mirror image', () => {
  const before = 'The gateway does not forward requests to the proxy. Metrics are exported hourly. The proxy forwards requests to the gateway.';
  const after = 'The proxy forwards requests to the gateway. Metrics are exported hourly. The gateway does not forward requests to the proxy.';
  assert.deepEqual(claimCodes(claim(before, after)), []);
  assert.deepEqual(claimCodes(claim(before, after.replace('does not forward', 'forwards'))), ['negation-flipped']);
});

test('an unrelated negation in another clause does not hide a flip', () => {
  assert.deepEqual(claimCodes(claim(
    'The pilot does not start on Monday, and the venue cannot move the session.',
    'The pilot starts on Monday, and the venue cannot move the session.',
  )), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim(
    'The software does not retain records. Staff can remove records manually.',
    'The software retains records. Staff can remove records by hand.',
  )), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim(
    'The pilot does not start on Monday, and the venue cannot move the session.',
    'The venue cannot move the session, and the pilot does not start on Monday.',
  )), []);
});

test('a dropped negation in a reworded sentence → negation-dropped warning only', () => {
  const r = claim('The team shipped the parser, which does not handle UTF-16 yet.', 'The team shipped the parser. It handles UTF-16.');
  assert.equal(r.ok, true);
  assert.deepEqual(claimCodes(r), ['negation-dropped']);
  assert.match(finding(r, 'negation-dropped').message, /does not handle UTF-16/);
});

test('"may reduce latency" → "reduces latency" → hedge-dropped warning naming the sentence', () => {
  const r = claim('The cache may reduce latency.', 'The cache reduces latency.');
  assert.equal(r.ok, true);
  assert.deepEqual(claimCodes(r), ['hedge-dropped']);
  assert.match(finding(r, 'hedge-dropped').message, /"The cache may reduce latency\."/);
});

test('a condition the source already had does not stand in for a dropped hedge', () => {
  assert.deepEqual(claimCodes(claim('The cache may fail if the set grows.', 'The cache fails if the set grows.')), ['hedge-dropped']);
  // A condition the rewrite adds does carry the uncertainty.
  assert.deepEqual(claimCodes(claim('The cache may help.', 'The cache helps if the working set fits.')), []);
});

test('an approximate figure stated as exact → approximation-dropped warning', () => {
  assert.deepEqual(claimCodes(claim('About 40 users signed up.', '40 users signed up.')), ['approximation-dropped']);
  assert.deepEqual(claimCodes(claim('About 40 users signed up.', 'Roughly 40 users signed up.')), []);
  assert.deepEqual(claimCodes(claim('About 40 users signed up.', 'Under 40 users signed up.')), []);
  // A changed figure is number-missing's to report, not a second finding.
  assert.deepEqual(claimCodes(claim('About 40 users signed up.', 'Fifty users signed up.')), []);
  // "About" as a preposition is not an approximation.
  assert.deepEqual(claimCodes(claim('The post is about caching.', 'The post covers caching.')), []);
});

test('claims inside an HTML block are still checked', () => {
  // A block's bytes are protected by diff-spans, not its meaning: a dropped
  // "not" inside one would otherwise go unreported (review on #588).
  const block = (inner) => `<div>\n${inner}\n</div>\n`;
  const cases = [
    ['The product does not collect data.', 'The product collects data.', 'negation-flipped'],
    ['The import may take a minute.', 'The import takes a minute.', 'hedge-dropped'],
    ['About 40 people joined the beta.', '40 people joined the beta.', 'approximation-dropped'],
  ];
  for (const [before, after, code] of cases) {
    assert.deepEqual(claimCodes(claim(block(before), block(after))), [code], before);
  }
});

test('a `--!>` comment end inside an HTML block is masked like `-->`', () => {
  // HTML parsers close a comment at `--!>` too. Left unmasked, its `>` sits
  // before the figure and reads as a "greater than" bound, which hid a dropped
  // approximation.
  for (const end of ['-->', '--!>']) {
    const block = (figure) => `Intro.\n\n<div>\n<!-- note ${end}${figure} people joined the beta.\n</div>\n\nOutro.`;
    assert.deepEqual(claimCodes(claim(block('About 40'), block('40'))), ['approximation-dropped'], end);
    assert.deepEqual(claimCodes(claim(block('About 40'), block('Roughly 40'))), [], end);
  }
});

test('an HTML comment block ends where CommonMark ends it, at `-->` only', () => {
  // CommonMark's type-2 end condition is a line containing `-->`; a renderer
  // keeps the block open past `--!>`, so the protected region does too.
  const regions = (end) => {
    const text = `Intro.\n\n<!-- note ${end}\nStill raw HTML.\n-->\n\nOutro.`;
    return protectedRegions(text).filter((r) => r.kind === 'html-block').map((r) => text.slice(r.start, r.end));
  };
  assert.deepEqual(regions('-->'), ['<!-- note -->']);
  assert.deepEqual(regions('--!>'), ['<!-- note --!>\nStill raw HTML.\n-->']);
});

test('a claim inside an HTML comment is still checked', () => {
  // A comment's words are a claim even though the comment does not render, and
  // masking only `<!--`/`-->` keeps them visible to the checks.
  const before = ['Intro.', '', '<!--', 'The export does not include drafts.', '-->', '', 'Outro.'].join('\n');
  assert.deepEqual(claimCodes(claim(before, before.replace('does not include', 'includes'))), ['negation-flipped']);
});

test('a meaning-preserving rewrite stays clean; flipping its negation fires', () => {
  const before = 'The export does not include archived records, so the audit team runs a second query.';
  assert.deepEqual(claimCodes(claim(before, 'The audit team runs a second query because the export excludes archived records.')), []);
  assert.deepEqual(claimCodes(claim('The service is not available on weekends.', 'The service is unavailable on weekends.')), []);
  assert.deepEqual(claimCodes(claim(before, 'The audit team runs a second query because the export includes archived records.')), ['negation-dropped']);
  assert.deepEqual(claimCodes(claim('The service is not available on weekends.', 'The service is available on weekends.')), ['negation-flipped']);
});

test('removing a redundant stacked hedge stays clean; removing the last one fires', () => {
  assert.deepEqual(claimCodes(claim('The cache might possibly perhaps reduce latency.', 'The cache might reduce latency.')), []);
  assert.deepEqual(claimCodes(claim('The cache could potentially reduce latency.', 'The cache could reduce latency.')), []);
  assert.deepEqual(claimCodes(claim('The cache might possibly perhaps reduce latency.', 'The cache reduces latency.')), ['hedge-dropped']);
});

test('reordering sentences and clauses stays clean; dropping the reordered negation fires', () => {
  const before = 'The patch does not fix the leak. It adds a regression test for the parser.';
  assert.deepEqual(claimCodes(claim(before, 'It adds a regression test for the parser. The patch does not fix the leak.')), []);
  assert.deepEqual(claimCodes(claim(before, 'The patch adds a parser regression test, though it does not fix the leak.')), []);
  assert.deepEqual(claimCodes(claim(
    'The patch does not fix the leak, and it adds a regression test for the parser.',
    'The patch does not fix the leak. It adds a regression test for the parser.',
  )), []);
  assert.deepEqual(claimCodes(claim(before, 'It adds a regression test for the parser. The patch fixes the leak.')), ['negation-flipped']);
});

test('contractions and their expansions compare equal in both directions', () => {
  for (const [a, b] of [
    ['The patch does not fix the leak.', "The patch doesn't fix the leak."],
    ["The patch doesn't fix the leak.", 'The patch does not fix the leak.'],
    ['The patch cannot fix the leak.', 'The patch can’t fix the leak.'],
    ["The patch won't fix the leak.", 'The patch will not fix the leak.'],
  ]) assert.deepEqual(claimCodes(claim(a, b)), [], `${a} → ${b}`);
  assert.deepEqual(claimCodes(claim("The patch doesn't fix the leak.", 'The patch fixes the leak.')), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim('The patch cannot fix the leak.', 'The patch can fix the leak.')), ['negation-flipped']);
});

test('contrast frames the skill rewrites on purpose stay clean', () => {
  // The edit card's own example (references/patterns.md, ec-supported-contrast).
  assert.deepEqual(claimCodes(claim(
    'It is not just a dashboard, it is a foundation for trust. It shows queue depth.',
    'The dashboard is a foundation for trust. It shows queue depth.',
  )), []);
  assert.deepEqual(claimCodes(claim(
    'It is not a timeout, it is a refused connection. The server sent a reset.',
    'It is a refused connection. The server sent a reset.',
  )), []);
  assert.deepEqual(claimCodes(claim('The parser is not slow; it is fast enough for our logs.', 'The parser is fast enough for our logs.')), []);
  // The split-sentence frame, where Y repeats a word of X.
  assert.deepEqual(claimCodes(claim(
    "It isn't about storage speed. It's about recovery speed for a database after a planned migration.",
    'What matters is recovery speed for a database after a planned migration.',
  )), []);
  assert.deepEqual(claimCodes(claim(
    "The cache isn't about storage speed. Recovery matters for a database after a planned migration.",
    'The cache is about storage speed. Recovery matters for a database after a planned migration.',
  )), ['negation-flipped']);
  // Keeping the dismissed half as the claim while dropping its negation is a flip.
  assert.deepEqual(claimCodes(claim(
    'The error is not a timeout, it is a refused connection.',
    'The error is a timeout caused by a refused connection.',
  )), ['negation-dropped']);
  assert.deepEqual(claimCodes(claim('The fix is not a rewrite but a patch.', 'The fix is a rewrite.')), ['negation-dropped']);
  assert.deepEqual(claimCodes(claim('The fix is not a rewrite but a patch.', 'The fix is a patch.')), []);
});

test('a deleted sentence is not a flip, and negative equivalents keep polarity', () => {
  assert.deepEqual(claimCodes(claim('The parser ships Friday. It does not support UTF-16.', 'The parser ships Friday.')), []);
  assert.deepEqual(claimCodes(claim('The parser ships Friday. The parser does not support UTF-16 or UTF-32 streams.', 'The parser ships Friday.')), []);
  // A sentence that shares a few words with the deleted one is not its match.
  assert.deepEqual(claimCodes(claim('Nobody tests the parser on Windows, macOS, FreeBSD, Solaris or AIX builds.', 'The parser tests pass.')), []);
  for (const [before, after] of [
    ['We could not reproduce the crash on Linux.', 'We failed to reproduce the crash on Linux.'],
    ['Nobody reviewed the change before it merged.', 'The change merged without review.'],
    ['The build no longer supports Node 16.', 'The build dropped support for Node 16.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), [], after);
  assert.deepEqual(claimCodes(claim('We could not reproduce the crash on Linux.', 'We reproduced the crash on Linux.')), ['negation-flipped']);
});

test('weak modals count only with a number or named entity; "May" the month is not a hedge', () => {
  assert.deepEqual(claimCodes(claim('You can run the tests with npm.', 'Run the tests with npm.')), []);
  assert.deepEqual(claimCodes(claim('You should back up the database first.', 'Back up the database first.')), []);
  assert.deepEqual(claimCodes(claim('The fix should reduce errors by 20%.', 'The fix reduces errors by 20%.')), ['hedge-dropped']);
  assert.deepEqual(claimCodes(claim('The release ships in May.', 'The release ships in late spring.')), []);
  assert.deepEqual(claimCodes(claim('May 5 is the release date.', 'The release date is the fifth.')), []);
  assert.deepEqual(claimCodes(claim('The release may ship in June.', 'The release ships in June.')), ['hedge-dropped']);
});

test('negations and hedges inside protected regions are left to the exact checks', () => {
  const quote = 'Run the job.\n\n> It may not finish.\n\nThe flag is `--no-cache` here.';
  assert.deepEqual(claimCodes(claim(quote, quote.replace('here', 'now'))), []);
  const code = 'Intro text here.\n\n```\nif (!ok) return; // may not run\n```\n';
  assert.deepEqual(claimCodes(claim(code, code.replace('Intro', 'Opening'))), []);
  // The same words in prose are checked.
  assert.deepEqual(claimCodes(claim('Run the job. It may not finish.', 'Run the job. It does not finish.')), ['hedge-dropped']);
});

// Same bound style as patterns.test.js timeScaling(): best of three runs per
// size, the sizes alternating and the base input claimed four times a run so
// both sides share the same load (#526), and 4x the input may take at most 8x
// the time. If it exceeds that bound, try up to three measurements in total;
// quadratic work takes ~16x every time.
function claimScaling(build, base) {
  const inputs = [build(base), build(base * 4)];
  const time = ([before, after], times = 1) => {
    const started = performance.now();
    for (let i = 0; i < times; i += 1) claim(before, after);
    return (performance.now() - started) / times;
  };
  let best = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let [small, large] = [Infinity, Infinity];
    for (let run = 0; run < 3; run += 1) {
      small = Math.min(small, time(inputs[0], 4));
      large = Math.min(large, time(inputs[1]));
    }
    small = Math.max(small, 0.05);
    if (!best || large / small < best.large / best.small) best = { small, large };
    if (best.large < best.small * 8) break;
  }
  return best;
}

test('bounds count only in the same direction on the same figure', () => {
  for (const [before, after] of [
    ['The job costs no more than $50.', 'The job costs at most $50.'],
    ['The job costs no more than $50.', 'The job costs up to $50.'],
    ['The job costs no more than $50.', 'The job costs $50 or less.'],
    ['Run no more than 10 jobs.', 'Run 10 or fewer jobs.'],
    ['The pump runs not less than 10 minutes.', 'The pump runs at least 10 minutes.'],
    ['Returns are permitted no later than June 1.', 'Returns are permitted by June 1.'],
    ['The report is due no later than Friday.', 'The report is due by Friday.'],
    ['The job costs no more than $50.', 'The job costs at the most $50.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), [], after);
  // "by" bounds a deadline, not a change (codex confirm on 530a7e9).
  assert.deepEqual(claimCodes(claim(
    'The pressure rose by 10 psi, but it is not higher than 10 psi.',
    'The pressure rose by 10 psi, but it is higher than 10 psi.',
  )), ['negation-flipped']);
  // The opposite direction reverses the limit (codex confirm on 0441c54).
  assert.deepEqual(claimCodes(claim('The worker does not process more than 10 jobs.', 'The worker processes at least 10 jobs.')), ['negation-dropped']);
  assert.deepEqual(claimCodes(claim('The pump runs not less than 10 minutes.', 'The pump runs at most 10 minutes.')), ['negation-dropped']);
  // A bound on another figure doesn't stand in for this one.
  assert.ok(claimCodes(claim('The job costs no more than $50 and ships in 5 days.', 'The job costs more than $50 and ships within 5 days.')).length > 0);
});

// Codex confirm on 5432b28: four bound-matching cases.
test('a cap on another clause with the same figure does not hide a reversed bound', () => {
  const before = 'The daytime rate is at the most $100, but the overnight rate is not higher than $100.';
  assert.deepEqual(claimCodes(claim(before, 'The daytime rate is at the most $100, but the overnight rate is higher than $100.')), ['negation-flipped']);
  // Control: the same bound restated in the negation's own clause stays silent.
  assert.deepEqual(claimCodes(claim(before, 'The daytime rate is at the most $100, but the overnight rate is at the most $100.')), []);
});

test('"by" a 24-hour time bounds a deadline', () => {
  assert.deepEqual(claimCodes(claim('Submit the report no later than 17:00.', 'Submit the report by 17:00.')), []);
  // Control: a reversed deadline still fires.
  assert.deepEqual(claimCodes(claim('Submit the report no later than 17:00.', 'Submit the report later than 17:00.')), ['negation-flipped']);
});

test('"or earlier" after a clock time bounds the hour, not "a.m."', () => {
  assert.deepEqual(claimCodes(claim('The shift starts no later than 5 a.m.', 'The shift starts at 5 a.m. or earlier.')), []);
  // Control: the opposite direction still fires.
  assert.deepEqual(claimCodes(claim('The shift starts no later than 5 a.m.', 'The shift starts at 5 a.m. or later.')), ['negation-flipped']);
});

test('"a limit of" a figure is an upper bound', () => {
  assert.deepEqual(claimCodes(claim('The job costs no more than $50.', 'The job has a cost limit of $50.')), []);
  // Controls: the limit removed, or turned into a floor, still fires.
  assert.deepEqual(claimCodes(claim('The job costs no more than $50.', 'The job has a cost of $50.')), ['negation-flipped']);
  assert.deepEqual(claimCodes(claim('The job costs no more than $50.', 'The job has a cost minimum of $50.')), ['negation-dropped']);
});

test('duplicate matching and bound checks stay linear as inputs grow', () => {
  // Many identical copies: each verbatim copy is claimed with a cursor.
  // V8 often trims arrays in place on shift(), so timing alone can't reliably
  // catch a shift() per copy; count the calls directly as well.
  const originalShift = Array.prototype.shift;
  let shifts = 0;
  Array.prototype.shift = function countedShift(...args) {
    shifts += 1;
    return originalShift.apply(this, args);
  };
  try {
    claim('No! '.repeat(2000), 'No! '.repeat(2000));
  } finally {
    Array.prototype.shift = originalShift;
  }
  assert.ok(shifts < 100, `${shifts} Array.prototype.shift calls for 2000 identical copies`);
  const copies = claimScaling((n) => ['No! '.repeat(n), 'No! '.repeat(n)], 16000);
  assert.ok(copies.large < copies.small * 8, `identical copies: 4x input took ${(copies.large / copies.small).toFixed(1)}x time (${copies.small.toFixed(1)}ms vs ${copies.large.toFixed(1)}ms)`);
  // One sentence of many bounded clauses: bounds are indexed once per sentence.
  const bounded = claimScaling((n) => [
    'The job does not cost more than 50 dollars, '.repeat(n) + '.',
    'The job costs 50 dollars, '.repeat(n) + '.',
  ], 1000);
  assert.ok(bounded.large < bounded.small * 8, `bounded clauses: 4x input took ${(bounded.large / bounded.small).toFixed(1)}x time (${bounded.small.toFixed(1)}ms vs ${bounded.large.toFixed(1)}ms)`);
});

test('claim alignment stays linear on a document of repeated sentences', () => {
  const unit = 'The worker does not retry failed jobs and may drop about 40 events. ';
  const big = unit.repeat(4000);
  const started = Date.now();
  const r = claim(big, big.replace(/does not retry/g, 'retries'));
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
  assert.equal(r.preservation.errors.length, 0, 'capped postings stay silent rather than guess');
  // Every sentence merged into one, and one run-on sentence of negations.
  let distinct = '';
  for (let i = 0; i < 3000; i += 1) distinct += `Worker ${i} does not retry job ${i} and may drop about ${i} events. `;
  for (const [a, b] of [[distinct, distinct.replace(/\. /g, ', ')], ['x not '.repeat(40000), 'x '.repeat(40000)]]) {
    const t0 = Date.now();
    claim(a, b);
    assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
  }
  const small = unit.repeat(20);
  assert.ok(claimCodes(claim(small, small.replace(/does not retry/g, 'retries'))).includes('negation-flipped'));
  // Many fences and inline spans together (protectedRegions walks them once).
  const mixed = (n) => '~~~txt\nexample\n~~~\n\nSee `sample` for details.\n\n'.repeat(n);
  const t0 = Date.now();
  claim(mixed(8000), mixed(8000).replace(/details/g, 'detail'));
  assert.ok(Date.now() - t0 < 5000, `mixed code took ${Date.now() - t0} ms`);
});

test('instructions, requests and calendar words are not hedges', () => {
  for (const [before, after] of [
    ['You can run Setup from the terminal.', 'Run Setup from the terminal.'],
    ['You could press Enter to continue.', 'Press Enter to continue.'],
    ['Could you send the updated invoice?', 'Please send the updated invoice.'],
    ['May and June are the slowest months.', 'The fifth and sixth months are the slowest.'],
    ['The fix could potentially reduce the load.', 'The fix has the potential to reduce the load.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), [], after);
  for (const [before, after] of [
    ['The patch appears to resolve the crash.', 'The patch resolves the crash.'],
    ['The patch potentially resolves the crash.', 'The patch resolves the crash.'],
    ['The May bulletin says the repair may be covered.', 'The May bulletin says the repair is covered.'],
    ['You might lose data if the disk fills.', 'You lose data if the disk fills.'],
    // A neighbour's modal about something else does not keep the hedge.
    ['The battery may overheat in July. Staff can reset the battery.', 'The battery overheats in July. Staff can reset the battery remotely.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), ['hedge-dropped'], after);
});

test('approximations bind to each figure, in digits, groups and words', () => {
  for (const [before, after] of [
    ['About 5 users signed up.', '5 users signed up.'],
    ['The survey received around 1,200 responses.', 'The survey received 1,200 responses.'],
    ['The process takes roughly forty-five minutes.', 'The process takes forty-five minutes.'],
    ['The outage lasted nearly 40 minutes.', 'The outage lasted 40 minutes.'],
    ['The migration took ~40 minutes.', 'The migration took 40 minutes.'],
    ['The ticket costs about $40 for students and about $25 for members.', 'The ticket costs $40 for students and about $25 for members.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), ['approximation-dropped'], after);
  for (const [before, after] of [
    ["Let's talk about 40 hours of overtime.", "Let's discuss 40 hours of overtime."],
    ['Questions about 5G coverage go to support.', 'Questions on 5G coverage go to support.'],
    ['The city budgeted roughly $40 million for the bridge.', 'The city budgeted something like $40 million for the bridge.'],
    ['The dataset has about 500 records.', 'The dataset has on the order of 500 records.'],
    ['The team voted on a plan estimated to cost $40 million.', 'The team voted on a plan with a projected cost of $40 million.'],
  ]) assert.deepEqual(claimCodes(claim(before, after)), [], after);
});

test('sentence and Markdown boundaries do not merge or hide claims', () => {
  for (const [before, after, want] of [
    ['**The backup is not encrypted!** The loader cannot start.', '**The backup is encrypted!** The loader cannot start.', ['negation-flipped']],
    ['- The backup is not encrypted\n          - The loader cannot start', '- The backup is encrypted\n          - The loader cannot start', ['negation-flipped']],
    ['The backup is not encrypted\n## Deployment\nThe loader cannot start', 'The backup is encrypted\n## Deployment\nThe loader cannot start', ['negation-flipped']],
    ['The backup isn‘t encrypted.', 'The backup is encrypted.', ['negation-flipped']],
    // Heading text is the heading checks' business.
    ['  ## Backup is not encrypted\n\nThe test passed.', '  ## Backup is encrypted\n\nThe test passed.', []],
    ['Backup is not encrypted\n=======================\n\nThe test passed.', 'Backup is encrypted\n===================\n\nThe test passed.', []],
  ]) assert.deepEqual(claimCodes(claim(before, after)), want, after);
});

test('reviewer-labeled good rewrites in the editorial-cards evaluation stay clean', () => {
  // evals/rewrite/reports/editorial-cards-206-2026-10-15: each blind review
  // marks the A/B outputs it found free of preservation failures.
  const dir = '../evals/rewrite/reports/editorial-cards-206-2026-10-15/';
  const sources = Object.fromEntries(require(dir + 'fixtures-frozen.json').cases.map((c) => [c.id, c.source]));
  const outputs = {};
  for (const [arm, file] of [['baseline', 'initial-baseline-responses.json'], ['candidate', 'initial-candidate-responses.json'], ['revised', 'revised-responses.json']]) {
    outputs[arm] = Object.fromEntries(require(dir + file).map((r) => [r.id, r.final_text]));
  }
  let good = 0;
  let mutated = 0;
  for (const [keyFile, reviewFile] of [['initial-blind-key.json', 'initial-blind-review.json'], ['revised-blind-key.json', 'revised-blind-review.json']]) {
    const reviews = require(dir + reviewFile);
    for (const key of require(dir + keyFile)) {
      const review = reviews.find((r) => r.task === key.task);
      for (const side of ['A', 'B']) {
        if (review[side].preservation_failure) continue;
        const output = outputs[key[side]][key.id];
        good += 1;
        const result = claim(sources[key.id], output);
        assert.deepEqual([...claimCodes(result), ...exactCodes(result)], [], `${key[side]} ${key.id}`);
        // Must-fail control: the same output with its negations removed.
        if (/\bnot\b/.test(sources[key.id]) && /\bnot\b/.test(output)) {
          mutated += 1;
          assert.ok(claimCodes(claim(sources[key.id], output.replace(/\bnot /g, ''))).some((c) => /^negation-/.test(c)), `${key[side]} ${key.id} mutated`);
        }
      }
    }
  }
  assert.ok(good >= 120 && mutated >= 20, `${good} good outputs, ${mutated} mutated`);
  // The follow-up run's 32 outputs (followup/), reviewed separately.
  const followup = dir + 'followup/';
  const inputs = Object.fromEntries(require(followup + 'inputs.json').map((c) => [c.id, c.source]));
  let count = 0;
  for (const arm of ['A', 'B']) {
    for (const r of require(followup + `${arm}-responses.json`)) {
      count += 1;
      const result = claim(inputs[r.id], r.final_text);
      assert.deepEqual([...claimCodes(result), ...exactCodes(result)], [], `follow-up ${arm} ${r.id}`);
    }
  }
  assert.equal(count, 32);
});

test('quantity and claim evaluation cases remain diagnostics, not semantic proof', () => {
  const cases = require('../evals/rewrite/preservation-policy-cases.json');
  for (const c of cases) {
    const r = validate(c.original, c.candidate, { skipResidual: true, residualPolicy: 'warn' });
    assert.equal(r.ok, c.mechanicalOk, c.id);
    assert.deepEqual(warnCodes(r), c.warningCodes, c.id);
    assert.deepEqual(r.preservation.warnings, r.warnings, c.id);
  }
});

test('CLI preserves default failure and explicitly supports advisory residuals', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preservation-policy-'));
  const before = path.join(dir, 'before.md'), after = path.join(dir, 'after.md');
  try {
    fs.writeFileSync(before, 'The team shipped the parser on Tuesday and checked the results before releasing the patch.');
    fs.writeFileSync(after, 'The team leveraged a robust, comprehensive approach to delve into the landscape of parsing. It is important to note that this is a testament to their seamless, cutting-edge paradigm.');
    const run = (...args) => spawnSync(process.execPath, [require.resolve('./validate.js'), ...args], { encoding: 'utf8' });
    const legacy = run(before, after);
    assert.equal(legacy.status, 1, legacy.stderr);
    assert.match(legacy.stdout, /error\s+\[residual-grew\]/);
    const advisory = run('--residual-policy', 'warn', before, after);
    assert.equal(advisory.status, 0, advisory.stderr);
    assert.match(advisory.stdout, /warning \[residual-grew\]/);
    fs.appendFileSync(before, ' `protected`');
    const damage = run('--residual-policy', 'warn', before, after);
    assert.equal(damage.status, 1, damage.stderr);
    assert.match(damage.stdout, /inline-code-missing/);
    assert.equal(run('--residual-policy', 'ignore', before, after).status, 2);
    assert.equal(run('--residual-policy').status, 2);
    assert.equal(run().status, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`\n${failed === 0 ? 'all preservation tests passed' : `${failed} test(s) failed`}\n`);
process.exit(failed === 0 ? 0 : 1);
