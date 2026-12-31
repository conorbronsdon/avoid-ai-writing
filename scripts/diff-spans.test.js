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
const { validate } = require(path.join(__dirname, '..', 'detector', 'validate.js'));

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

// The three inputs from the second #519 review, each a preservation error in
// validate() that an earlier version reported as zero hunks.
const CODEX_FIXTURES = {
  fenceIndent: ['Intro.\n\n```\ncode line\n  more\n```\n', 'Intro.\n\n  ```\n  code line\n    more\n  ```\n'],
  yamlNesting: ['---\nauthor:\n  name: Ada\n---\nBody text.\n', '---\nauthor:\nname: Ada\n---\nBody text.\n'],
  quoteJoin: ['Some prose here.\n> Quoted words.\n', 'Some prose here. > Quoted words.\n'],
};
// Same failure class: prose joined onto a table header row with no pipes.
const TABLE_JOIN = ['Intro.\na | b\n--|--\n1 | 2\n', 'Intro. a | b\n--|--\n1 | 2\n'];

// Rewraps of prose paragraphs: no hunk.
const REWRAPS = [
  ['One two three four.\n', 'One two\nthree four.\n'],
  ['One two three four five.\nSix seven.\n', 'One two three\nfour five. Six seven.\n'],
  ['One two\n   three four.\n', 'One two three four.\n'],
  ['Trailing space \nthen more.\n', 'Trailing space then\nmore.\n'],
  ['# Title\n\nA long line of prose\nwrapped here.\n', '# Title\n\nA long line of\nprose wrapped here.\n'],
  ['> This is a quoted paragraph with several words that continue here.\n', '> This is a quoted paragraph with\n> several words that continue here.\n'],
  ['> This is the first part of a quoted paragraph\nand this continues the same paragraph.\n', '> This is the first part of a quoted paragraph\n> and this continues the same paragraph.\n'],
  ['> > Nested quote that\n> > wraps here.\n', '> > Nested quote\n> > that wraps here.\n'],
  ['>No space after\n>the markers.\n', '>No space after the markers.\n'],
  ['> > Nested lazy line that\n> wraps here.\n', '> > Nested lazy line that wraps here.\n'],
  ['> - A quoted list item that wraps.\n', '> - A quoted list item\n>   that wraps.\n'],
  ['> - A quoted list item that wraps.\n', '> - A quoted list item\n> that wraps.\n'],
  ['> <!-- note -->\n> Prose after a comment.\n', '> <!-- note -->\n> Prose after\n> a comment.\n'],
  ['> <!-- a\n> b -->\n> Prose after a comment.\n', '> <!-- a\n> b -->\n> Prose after\n> a comment.\n'],
  ['> <script>\n> x()\n> </script>\n> Prose after a script.\n', '> <script>\n> x()\n> </script>\n> Prose after\n> a script.\n'],
  ['> ```\n> code\n> ```\n> Prose after the fence.\n', '> ```\n> code\n> ```\n> Prose after\n> the fence.\n'],
];

/**
 * Every (original, rewritten) string pair detector/validate.test.js passes to
 * validate(), captured by running that suite with a preload that wraps it.
 */
let captured = null;
function capturedPairs() {
  if (captured) return captured;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-validate-pairs-'));
  try {
    const out = path.join(dir, 'pairs.json');
    const preload = path.join(dir, 'capture.js');
    fs.writeFileSync(preload, [
      "const fs = require('node:fs');",
      'const mod = require(process.env.CAPTURE_VALIDATE);',
      'const real = mod.validate;',
      'const pairs = [];',
      'mod.validate = function capture(a, b, o) {',
      "  if (typeof a === 'string' && typeof b === 'string') pairs.push([a, b]);",
      '  return real.call(this, a, b, o);',
      '};',
      "process.on('exit', () => fs.writeFileSync(process.env.CAPTURE_OUT, JSON.stringify(pairs)));",
    ].join('\n'));
    const suite = path.join(__dirname, '..', 'detector', 'validate.test.js');
    const res = spawnSync(process.execPath, ['--require', preload, suite], {
      encoding: 'utf8',
      cwd: path.dirname(suite),
      env: { ...process.env, CAPTURE_VALIDATE: path.join(path.dirname(suite), 'validate.js'), CAPTURE_OUT: out },
    });
    assert.strictEqual(res.status, 0, `validate.test.js failed under capture: ${res.stderr}`);
    captured = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(captured.length >= 60, `captured only ${captured.length} validate() pairs`);
    return captured;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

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
      ['--robust', true, ['fenced-code']],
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

  'an indented code block edit is protected; the paragraph above is not'(impl) {
    const source = 'Moreover, run the tool.\n\n    npm run build --robust\n';
    const final = 'Run the tool.\n\n    npm run build --fast\n';
    const marked = hunksOf(impl(source, final));
    assert.deepStrictEqual(marked.map((h) => [h.before, h.after, h.protected, h.regions]), [
      ['Moreover, run', 'Run', false, []],
      ['--robust', '--fast', true, ['indented-code']],
    ]);
    assert.strictEqual(marked[1].sourceLine, 3);
  },

  'an edit on a deeper-indented line of a code block is protected'(impl) {
    const source = 'Intro.\n\n    def f():\n        return 1\n    x = 2\n';
    const final = 'Intro.\n\n    def f():\n        return 2\n    x = 3\n';
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.before, h.after, h.protected, h.regions]), [
      ['1', '2', true, ['indented-code']],
      ['2', '3', true, ['indented-code']],
    ]);
  },

  'an HTML block re-indent is protected like a fence; outside one it is not'(impl) {
    const source = 'Intro paragraph.\n\n<div>\n  <span>one</span>\n  <span>two</span>\n</div>\n\nOutro text.\n';
    const final = 'Intro paragraph.\n\n<div>\n    <span>one</span>\n    <span>two</span>\n</div>\n\nOutro text.\n';
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.whitespace, h.protected, h.regions]), [
      [true, true, ['html-block']],
      [true, true, ['html-block']],
    ]);
    // Must-fail control: re-indenting plain paragraphs is an unprotected edit.
    // Re-indenting only a paragraph's continuation lines renders the same, so
    // it makes no hunk (#522).
    const bare = hunksOf(impl('Intro paragraph.\n\n  one\n\n  two\n\nOutro text.\n', 'Intro paragraph.\n\n   one\n\n   two\n\nOutro text.\n'));
    assert.deepStrictEqual(bare.map((h) => [h.whitespace, h.protected, h.regions]), [
      [true, false, []],
      [true, false, []],
    ]);
  },

  'a tag alone inside a paragraph does not protect the rest of it'(impl) {
    // A type-7 block cannot interrupt a paragraph (review on #588): `<br>` on
    // its own line is inline HTML, so the prose around it stays editable.
    const source = [
      'First paragraph line one.',
      '<br>',
      'This prose line follows the br inside the same paragraph.',
      '',
      '<div>',
      '  <span>block</span>',
      '</div>',
      '',
    ].join('\n');
    const edited = source.replace('This prose line follows', 'This copy line follows');
    assert.deepStrictEqual(hunksOf(impl(source, edited)).map((h) => [h.before, h.after, h.protected, h.regions]), [
      ['prose', 'copy', false, []],
    ]);
    // Must-still-fire control: a real block after the blank line is protected.
    const reindented = source.replace('  <span>block</span>', '    <span>block</span>');
    assert.deepStrictEqual(hunksOf(impl(source, reindented)).map((h) => [h.whitespace, h.protected, h.regions]), [
      [true, true, ['html-block']],
    ]);
  },

  'a type-6 tag opens a block even under a paragraph'(impl) {
    // `<div>` is CommonMark type 6, which can interrupt a paragraph; only the
    // other tags alone on a line (type 7) need a paragraph boundary first.
    const source = ['Intro paragraph.', '<div>', '<span>one</span>', '</div>', ''].join('\n');
    const reindented = source.replace('<span>one</span>', '  <span>one</span>');
    assert.deepStrictEqual(
      hunksOf(impl(source, reindented)).map((h) => [h.whitespace, h.protected, h.regions]),
      [[true, true, ['html-block']]],
    );
  },

  'an autolink is not an HTML block, and code wins over one'(impl) {
    const shape = (source, final) => hunksOf(impl(source, final)).map((h) => [h.protected, h.regions]);
    // An autolink alone on a line is not a tag, so the line under it stays prose.
    const autolink = 'Intro.\n\n<https://example.com>\n  next line here\nlast line.\n\nOutro.\n';
    assert.deepStrictEqual(
      shape(autolink, autolink.replace('  next', '    next')),
      [[false, []], [false, []]],
    );
    // Must-fail control: a `<div>` in the same place does open a block.
    const div = autolink.replace('<https://example.com>', '<div>');
    assert.deepStrictEqual(shape(div, div.replace('  next', '    next')), [[true, ['html-block']]]);
    // A tag inside fenced or indented code stays code, not `html-block`.
    const fence = 'Intro.\n\n```\n<div>\n  one\n</div>\n```\n\nOutro.\n';
    assert.deepStrictEqual(shape(fence, fence.replace('  one', '    one')), [[true, ['fenced-code']]]);
    const indented = 'Intro.\n\n    <div>\n      one\n    </div>\n\nOutro.\n';
    assert.deepStrictEqual(shape(indented, indented.replace('      one', '        one')), [[true, ['indented-code']]]);
  },

  'an HTML block inside a list item ends with the item'(impl) {
    const shape = (source, final) => hunksOf(impl(source, final)).map((h) => [h.before, h.protected, h.regions]);
    for (const block of [['<div>', '  hello', '</div>'], ['<!--', '  hello']]) {
      const source = ['- item', '', ...block.map((l) => `  ${l}`), '- next item', '  normal prose', ''].join('\n');
      // The next item's prose is outside the block, so an edit there is not protected.
      assert.deepStrictEqual(shape(source, source.replace('normal', 'plain')), [['normal', false, []]], block[0]);
      // Must-fail control: a re-indent inside the block is still protected.
      assert.deepStrictEqual(
        shape(source, source.replace('    hello', '      hello')),
        [['\n    ', true, ['html-block']]],
        block[0],
      );
    }
    // A closer on a line in the next item does not close an unclosed comment
    // from this one: that line is outside the block.
    const closer = ['- item', '', '  <!--', '  hello', '', '- Normal prose <!-- tracking -->', ''].join('\n');
    assert.deepStrictEqual(shape(closer, closer.replace('Normal', 'Revised')), [['Normal', false, []]]);
  },

  'joining two lines inside an HTML block is a hunk'(impl) {
    // The line break inside a block is not a soft break: joining the lines
    // changes what renders, `<pre>` most of all.
    for (const tag of ['div', 'pre']) {
      const source = [`<${tag}>`, 'alpha', 'beta', `</${tag}>`, ''].join('\n');
      const joined = [`<${tag}>`, 'alpha beta', `</${tag}>`, ''].join('\n');
      const result = impl(source, joined);
      assert.strictEqual(result.hunkCount, 1, tag);
      assert.strictEqual(hunksOf(result)[0].protected, true, tag);
      assert.deepStrictEqual(hunksOf(result)[0].regions, ['html-block'], tag);
    }
  },

  'a marker-ended HTML block is protected up to its closer, not past it'(impl) {
    const source = 'Intro.\n\n<!--\n  one note\n-->\n\nOutro robust text.\n';
    const final = 'Intro.\n\n<!--\n    one note\n-->\n\nOutro plain text.\n';
    // `html-block` is a hard-break region now, so the re-indent is one hunk
    // rather than a whitespace hunk plus an empty one, and it stops at `-->`.
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.before, h.after, h.protected]), [
      ['\n  ', '\n    ', true],
      ['robust', 'plain', false],
    ]);
  },

  'a four-space paragraph under a list item is prose, not indented code'(impl) {
    const source = '- item\n\n  paragraph\n\n    robust prose under the item\n';
    const final = '- item\n\n  paragraph\n\n    plain prose under the item\n';
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.before, h.after, h.protected, h.regions]), [
      ['robust', 'plain', false, []],
    ]);
  },

  'code left of a wide list item\'s content is protected'(impl) {
    const source = '100. item\n\n     five-space paragraph\n\n    npm run build --robust\n';
    const final = '100. item\n\n     five-space paragraph\n\n    npm run build --fast\n';
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.before, h.after, h.protected, h.regions]), [
      ['--robust', '--fast', true, ['indented-code']],
    ]);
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
    // Two paragraphs merged into one, and an extra blank line.
    const merged = hunksOf(impl('First.\n\nSecond.\n', 'First. Second.\n'));
    assert.deepStrictEqual(merged.map((h) => [h.before, h.after, h.whitespace]), [['\n\n', '', true]]);
    const blank = hunksOf(impl('First.\n\nSecond.\n', 'First.\n\n\nSecond.\n'));
    assert.deepStrictEqual(blank.map((h) => [h.before, h.after, h.whitespace]), [['\n\n', '\n\n\n', true]]);
    // Double spaces inside a prose line.
    assert.strictEqual(impl('One two.\n', 'One  two.\n').hunkCount, 1);
    // Joining prose onto a list item or a heading changes the structure.
    for (const [source, final] of [
      ['Intro.\n- item one\n', 'Intro. - item one\n'],
      ['Intro.\n1. item one\n', 'Intro. 1. item one\n'],
      ['Intro.\n## Next\n', 'Intro. ## Next\n'],
      ['Title\n=====\n', 'Title =====\n'],
    ]) {
      assert.deepStrictEqual(pairs(impl(source, final)), [['\n', '']], JSON.stringify(source));
    }
  },

  'indenting a code fence is a protected hunk'(impl) {
    const [source, final] = CODEX_FIXTURES.fenceIndent;
    const hunks = hunksOf(impl(source, final));
    assert.ok(hunks.length >= 1, 'no hunk for a re-indented fence');
    assert.ok(hunks.every((h) => h.whitespace && h.regions.includes('fenced-code')), JSON.stringify(hunks));
  },

  'frontmatter indentation is a protected hunk'(impl) {
    const [source, final] = CODEX_FIXTURES.yamlNesting;
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.before, h.after, h.regions]), [['\n  ', '\n', ['frontmatter']]]);
  },

  'joining a quote line onto prose is a protected hunk'(impl) {
    const [source, final] = CODEX_FIXTURES.quoteJoin;
    // The quoted words leave the quote, so they are part of the hunk too.
    assert.deepStrictEqual(hunksOf(impl(source, final)).map((h) => [h.before, h.after, h.regions]),
      [['\n> Quoted words.', '> Quoted words.', ['blockquote']]]);
  },

  'joining prose onto a table header is a protected hunk'(impl) {
    assert.deepStrictEqual(hunksOf(impl(...TABLE_JOIN)).map((h) => [h.before, h.after, h.regions]), [['\n', '', ['table']]]);
  },

  'every validate() preservation error has a hunk'(impl) {
    const fixtures = [...capturedPairs(), ...Object.values(CODEX_FIXTURES), TABLE_JOIN, [QUOTE_SOURCE, QUOTE_FINAL]];
    const flagged = fixtures.filter(([a, b]) => !validate(a, b, { skipResidual: true }).preservation.ok);
    assert.ok(flagged.length >= 40, `expected the validator fixtures to include preservation errors, got ${flagged.length}`);
    const missed = flagged.filter(([a, b]) => impl(a, b).hunkCount === 0);
    assert.deepStrictEqual(missed, [], `${missed.length} of ${flagged.length} flagged fixtures had no hunk`);
  },

  'a single space before the first word counts as indentation'(impl) {
    for (const text of ['word', '~~~\n code\n~~~']) {
      for (const [before, after] of [['', ' '], [' ', '']]) {
        const hunks = hunksOf(impl(before + text, after + text));
        assert.deepStrictEqual(hunks.map((h) => [h.before, h.after, h.whitespace]), [[before, after, true]]);
        assert.deepStrictEqual(hunks[0].regions, text === 'word' ? [] : ['fenced-code']);
      }
    }
  },

  'whitespace after the last word stays ignored'(impl) {
    // Trailing whitespace does not change what renders (#522). An editor adding
    // a final newline or trailing spaces makes no hunk.
    for (const [source, final] of [
      ['word', 'word\n'],
      ['-', '- '],
      ['word\n', 'word\n\n'],
      ['word\n\n', 'word\n'],
      ['word\n', 'word\n   \n'],
    ]) {
      assert.strictEqual(impl(source, final).hunkCount, 0, JSON.stringify([source, final]));
    }
    // Must-fail control: the same whitespace change before the last word is
    // reported.
    assert.deepStrictEqual(hunksOf(impl('one two', 'one  two')).map((h) => [h.before, h.after, h.whitespace]), [
      ['', '  ', true],
    ]);
  },

  'a boundary hunk can carry more than one region'(impl) {
    // Removing the blank line between a fence and a following quote touches
    // both block edges, so one hunk reports both regions (#522).
    const source = '```\ncode\n```\n\n> quote\n';
    const final = '```\ncode\n```\n> quote\n';
    const hunks = hunksOf(impl(source, final));
    assert.strictEqual(hunks.length, 1);
    assert.deepStrictEqual(hunks.map((h) => [h.whitespace, h.protected, h.regions]), [
      [true, true, ['blockquote', 'fenced-code']],
    ]);
    // Must-fail controls: a change inside one region lists only that region.
    assert.deepStrictEqual(hunksOf(impl(source, '```\ncode2\n```\n\n> quote\n')).map((h) => h.regions), [
      ['fenced-code'],
    ]);
    assert.deepStrictEqual(hunksOf(impl(source, '```\ncode\n```\n\n> quote2\n')).map((h) => h.regions), [
      ['blockquote'],
    ]);
  },

  'a rewrapped paragraph and line endings are not changes'(impl) {
    for (const [source, final] of REWRAPS) assert.strictEqual(impl(source, final).hunkCount, 0, JSON.stringify(final));
    assert.deepStrictEqual(impl(crlf(QUOTE_SOURCE), crlf(QUOTE_FINAL)), impl(QUOTE_SOURCE, QUOTE_FINAL));
    assert.deepStrictEqual(impl(crlf(QUOTE_SOURCE), QUOTE_FINAL), impl(QUOTE_SOURCE, QUOTE_FINAL));
    assert.strictEqual(impl(crlf(QUOTE_SOURCE), QUOTE_SOURCE).hunkCount, 0);
    assert.strictEqual(impl('\uFEFFSame text.\n', 'Same text.\n').hunkCount, 0);
  },

  'blockquote continuation structure changes are not whitespace'(impl) {
    const cases = [
      ['loses quote marker',
        '> First quoted line.\n\n> Second quoted line.\n',
        '> First quoted line.\n\nSecond quoted line.\n'],
      ['gains quote marker',
        '> First quoted line.\n\nSecond quoted line.\n',
        '> First quoted line.\n\n> Second quoted line.\n'],
      ['changes nested quote depth',
        '> > First quoted line.\n\n> > Second quoted line.\n',
        '> > First quoted line.\n\n> Second quoted line.\n'],
    ];

    for (const [label, source, final] of cases) {
      const result = impl(source, final);
      const hunks = result.sentences.flatMap((sentence) => sentence.hunks);
      assert.ok(result.hunkCount > 0, `${label}: expected a structural hunk`);
      assert.ok(hunks.length > 0 && hunks.every((h) => !h.whitespace),
        `${label}: must not be whitespace-only`);
      assert.ok(hunks.every((h) => h.protected),
        `${label}: must remain protected`);
    }
  },
  'unspaced blockquote markers do not hide changed words'(impl) {
    const result = impl('> Hello there\n>world peace\n', '> Hello there\n>earth peace\n');
    assert.strictEqual(result.hunkCount, 1);
    assert.deepStrictEqual(hunksOf(result).map((h) =>
      [h.before, h.after, h.whitespace, h.protected, h.regions]), [
      ['world', 'earth', false, true, ['blockquote']],
    ]);
  },

  'structural edits inside a quote are not whitespace'(impl) {
    for (const [label, source, final] of [
      ['quoted list item joined onto the paragraph', '> para\n> - item\n', '> para - item\n'],
      ['quoted heading joined onto the paragraph', '> intro\n> # Head\n', '> intro # Head\n'],
      ['quoted code block joined onto the paragraph', '> text\n>     code here\n', '> text code here\n'],
      ['two quoted paragraphs merged', '> One.\n>\n> Two.\n', '> One.\n> Two.\n'],
      ['a following paragraph pulled into the quote', '> Quoted.\n\nPlain.\n', '> Quoted.\n> Plain.\n'],
      ['a lazy line turned into a list item', '> para\n- item\n', '> para - item\n'],
      ['a nested quote started mid-paragraph', '> a b\n> c d\n', '> a b\n> > c d\n'],
      ['quoted fence lines joined', '> ```\n> alpha beta\n> gamma\n> ```\n', '> ```\n> alpha beta gamma\n> ```\n'],
      ['quoted fence lines joined after a blank line inside the fence', '> ```\n> a\n>\n> b\n> c\n> ```\n', '> ```\n> a\n>\n> b c\n> ```\n'],
      ['quoted HTML block lines joined', '> <div>\n> one\n> two\n> </div>\n', '> <div>\n> one two\n> </div>\n'],
      ['quoted backslash hard break removed', '> one\\\n> two\n', '> one\\ two\n'],
      ['quoted fence lines joined after a code line that starts with >', '> ```\n> > x\n> a\n> b\n> ```\n', '> ```\n> > x\n> a b\n> ```\n'],
      ['quoted HTML block lines joined after a line of only >', '> <div><pre>\n> >\n> a\n> b\n> </pre></div>\n', '> <div><pre>\n> >\n> a b\n> </pre></div>\n'],
      ['quoted pipeless table rows joined', '> a | b\n> --- | ---\n> c | d\n> e | f\n', '> a | b\n> --- | ---\n> c | d e | f\n'],
      ['quoted pipeless table header joined onto its delimiter row', '> a | b\n> --- | ---\n> c | d\n', '> a | b --- | ---\n> c | d\n'],
      ['quoted two-space hard break removed', '> one  \n> two\n', '> one two\n'],
      ['fence inside a quoted list item rewrapped', '> - ```\n>   alpha\n>   beta\n>   ```\n', '> - ```\n>   alpha beta\n>   ```\n'],
      ['HTML block inside a quoted list item rewrapped', '> - <div>\n>   alpha\n>   beta\n', '> - <div>\n>   alpha beta\n'],
    ]) {
      const hunks = hunksOf(impl(source, final));
      assert.ok(hunks.length > 0, `${label}: expected a hunk`);
      assert.ok(hunks.every((h) => !h.whitespace && h.protected), `${label}: must be a protected content change`);
    }
  },

  'removing a backslash hard break is a change'(impl) {
    assert.strictEqual(impl('one\\\ntwo\n', 'one\\ two\n').hunkCount, 1);
  },

  'a > inside code or frontmatter is not a quote marker'(impl) {
    for (const [label, source, final] of [
      ['indented code', 'Intro.\n\n    > a b\n', 'Intro.\n\n    > a\n    > b\n'],
      ['frontmatter', '---\nx: 1\n> a b\n---\nBody.\n', '---\nx: 1\n> a\n> b\n---\nBody.\n'],
      ['an HTML block', '<pre>\n> a b\n> c\n</pre>\n', '<pre>\n> a b c\n</pre>\n'],
      ['an HTML comment', '<!--\n> a b\n> c\n-->\n', '<!--\n> a b c\n-->\n'],
      ['an HTML block holding a fence', '<pre>\n```\nfoo\n```\n> a\n> b\n</pre>\n', '<pre>\n```\nfoo\n```\n> a b\n</pre>\n'],
      ['an HTML block holding a table', '<pre>\na | b\n--- | ---\n> a\n> b\n</pre>\n', '<pre>\na | b\n--- | ---\n> a b\n</pre>\n'],
    ]) {
      const hunks = hunksOf(impl(source, final));
      assert.ok(hunks.length > 0, `${label}: expected a hunk`);
      assert.ok(hunks.every((h) => !h.whitespace && h.protected), `${label}: must be a protected content change`);
    }
  },

  'greater-than operators do not turn whitespace edits into content edits'(impl) {
    const hunks = hunksOf(impl('a > b\n', 'a  > b\n'));
    assert.strictEqual(hunks.length, 1);
    assert.strictEqual(hunks[0].whitespace, true);
  },

  'rewrapping a list item after its first line is not a change'(impl) {
    for (const [source, final] of [
      ['- One two three four.\n', '- One two\n  three four.\n'],
      ['1. One two three\n   four five.\n', '1. One two\n   three four five.\n'],
      ['1) One two three\n   four five.\n', '1) One two\n   three four five.\n'],
      ['- Parent\n  - Child one two\n    three.\n', '- Parent\n  - Child one\n    two three.\n'],
      ['- One two\nthree.\n', '- One two three.\n'],
      ['-\tOne two three.\n', '-\tOne two\n\tthree.\n'],
    ]) {
      assert.strictEqual(impl(source, final).hunkCount, 0, JSON.stringify(final));
      assert.strictEqual(impl(crlf(source), final).hunkCount, 0, JSON.stringify(final));
    }
    // Still compared exactly: a nested item joined onto its parent, an item
    // that opens with a heading, an item that opens with indented code, a
    // line indented 4 or more columns past the item's text (after spaces or a
    // tab), and text joined onto a thematic break.
    for (const [source, final] of [
      ['- Parent\n  - child\n', '- Parent - child\n'],
      ['- # Title\n  more\n', '- # Title more\n'],
      ['-     a b\n  c\n', '-     a b c\n'],
      ['- One\n      two\n', '- One two\n'],
      ['-\tOne\n\t\ttwo\n', '-\tOne two\n'],
      // A thematic break made of list markers is not an item: after the first
      // marker, `- -` reads as a nested marker.
      ['- - -\ntext\n', '- - - text\n'],
      ['* * *\ntext\n', '* * * text\n'],
      // An item whose text is a thematic break, which only the thematic-break
      // pattern catches.
      ['- _ _ _\ntext\n', '- _ _ _ text\n'],
    ]) {
      assert.strictEqual(impl(source, final).hunkCount, 1, JSON.stringify(source));
    }
  },

  'a paragraph line indented 4 or more columns continues the paragraph'(impl) {
    // Indented code cannot interrupt a paragraph, so CommonMark folds these
    // lines into the paragraph above and a rewrap renders the same (#522).
    for (const [source, final] of [
      ['[ref]: guide.md\nSome prose\n    wraps', '[ref]: guide.md\nSome prose wraps'],
      ['[ref]:\n  guide.md\nSome prose\n    wraps', '[ref]:\n  guide.md\nSome prose wraps'],
      ['A paragraph that\n        wraps here.\n', 'A paragraph that wraps here.\n'],
      ['A paragraph that\n\twraps here.\n', 'A paragraph that wraps here.\n'],
      ['A paragraph that\n        wraps here\n        and here.\n', 'A paragraph that wraps here and here.\n'],
      ['- Item\n\n  A paragraph that\n          wraps here.\n', '- Item\n\n  A paragraph that wraps here.\n'],
      ['Intro paragraph.\n  one\n  two\n', 'Intro paragraph.\n    one\n    two\n'],
    ]) {
      assert.strictEqual(impl(source, final).hunkCount, 0, JSON.stringify(source));
      assert.strictEqual(impl(crlf(source), final).hunkCount, 0, JSON.stringify(source));
    }
    // Must-fail controls, still compared exactly: indented code after a blank
    // line (top level, inside a list item, and after a code line shaped like a
    // list item), a line indented 4 or more columns past a list item's text
    // (#573), and a line after a link reference definition, where the join
    // breaks the definition, including one whose destination or title sits on
    // its own line (the validator passes those two, so the hunk is the signal).
    const brokenDefinition = ['See [Docs][ref].\n\n[ref]: guide.md\n    Notes\n', 'See [Docs][ref].\n\n[ref]: guide.md Notes\n'];
    assert.strictEqual(validate(...brokenDefinition, { skipResidual: true }).preservation.ok, false);
    const splitDestination = ['See [Docs][ref].\n\n[ref]:\n  guide.md\n        Notes\n', 'See [Docs][ref].\n\n[ref]:\n  guide.md Notes\n'];
    const splitTitle = ['See [Docs][ref].\n\n[ref]: guide.md\n  "Title"\n        x\n', 'See [Docs][ref].\n\n[ref]: guide.md\n  "Title" x\n'];
    for (const [source, final] of [
      ['Intro.\n\n    code one\n    code two\n', 'Intro.\n\n    code one code two\n'],
      ['A paragraph that\n\n        wraps here.\n', 'A paragraph that wraps here.\n'],
      ['- Item\n\n      code one\n      code two\n', '- Item\n\n      code one code two\n'],
      ['- One\n      two\n', '- One two\n'],
      ['- One\n      two\n      three\n', '- One\n      two three\n'],
      ['Intro.\n\n    - alpha\n    beta\n    gamma\n', 'Intro.\n\n    - alpha\n    beta gamma\n'],
      brokenDefinition,
      splitDestination,
      splitTitle,
      ['- [ref]:\n  guide.md\n    Notes', '- [ref]:\n  guide.md Notes'],
      ['[two\nlines]: guide.md\n    Notes', '[two\nlines]: guide.md Notes'],
      ['<!--\n- text -->\n    code\n    more', '<!--\n- text -->\n    code more'],
      ['``alpha `x` \n    beta``', '``alpha `x` beta``'],
      ['[ref]:\n  guide.md\n  "Two\n  lines"\n    x\n', '[ref]:\n  guide.md\n  "Two\n  lines" x\n'],
    ]) {
      assert.strictEqual(impl(source, final).hunkCount, 1, JSON.stringify(source));
    }
  },

  'Japanese compares by character and sentences end at 。'(impl) {
    const ja = impl('今日は晴れです。明日は雨です。\n', '今日は曇りです。明日は雪です。\n');
    assert.deepStrictEqual(ja.sentences.map((s) => [s.sentence, s.hunks.length]), [[1, 1], [2, 1]]);
    assert.deepStrictEqual(pairs(ja), [['晴れ', '曇り'], ['雨', '雪']]);
    assert.deepStrictEqual(ja.sentences.map((s) => s.final), ['今日は曇りです。', '明日は雪です。']);
  },

  'Thai, Lao, Khmer and Myanmar compare by character, not as one run'(impl) {
    // These scripts are written without spaces between words, so a run used
    // to compare as one word and a one-word edit returned the whole run (#522).
    assert.deepStrictEqual(pairs(impl('วันนี้อากาศดีมาก\n', 'วันนี้อากาศร้อนมาก\n')), [['ดี', 'ร้อน']]);
    assert.deepStrictEqual(pairs(impl('วันนี้อากาศดีมาก\n', 'วันนี้อากาศดีมากนะ\n')), [['', 'นะ']]);
    assert.deepStrictEqual(pairs(impl('ຂ້ອຍກິນເຂົ້າ\n', 'ຂ້ອຍກິນໝີ່\n')), [['ເຂົ້າ', 'ໝີ່']]);
    assert.deepStrictEqual(pairs(impl('ខ្ញុំញ៉ាំបាយ\n', 'ខ្ញុំញ៉ាំនំ\n')), [['បាយ', 'នំ']]);
    assert.deepStrictEqual(pairs(impl('ကျွန်တော်ထမင်းစားတယ်\n', 'ကျွန်တော်ခေါက်ဆွဲစားတယ်\n')), [['ထမင်း', 'ခေါက်ဆွဲ']]);
    // Must-fail control: Latin words still compare whole, so the split
    // applies to these scripts only.
    assert.deepStrictEqual(pairs(impl('The colour is fine.\n', 'The color is fine.\n')), [['colour', 'color']]);
  },

  'a combining mark or subscript consonant stays with its base'(impl) {
    // Dropping a Thai tone mark, swapping a Myanmar medial or a Khmer
    // subscript consonant: the hunk is the whole character, never a bare mark.
    assert.deepStrictEqual(pairs(impl('ข้าวสวย\n', 'ขาวสวย\n')), [['ข้', 'ข']]);
    assert.deepStrictEqual(pairs(impl('ကျ\n', 'ကြ\n')), [['ကျ', 'ကြ']]);
    assert.deepStrictEqual(pairs(impl('ស្រី\n', 'ស្តី\n')), [['ស្រី', 'ស្តី']]);
    // Must-fail control: a mark-only change is still an edit.
    assert.strictEqual(impl('ข้าวสวย\n', 'ขาวสวย\n').hunkCount, 1);
  },

  'Khmer and Myanmar sentences end at their full stops'(impl) {
    const km = impl('ខ្ញុំញ៉ាំបាយ។ គាត់ញ៉ាំនំ។\n', 'ខ្ញុំញ៉ាំនំ។ គាត់ញ៉ាំនំ។\n');
    assert.deepStrictEqual(km.sentences.map((s) => [s.sentence, s.source]), [[1, 'ខ្ញុំញ៉ាំបាយ។']]);
    const my = impl('ကျွန်တော်ထမင်းစားတယ်။ သူလည်းစားတယ်။\n', 'ကျွန်တော်ထမင်းစားတယ်။ သူလည်းသောက်တယ်။\n');
    assert.deepStrictEqual(my.sentences.map((s) => [s.sentence, s.source]), [[2, 'သူလည်းစားတယ်။']]);
  },

  'Thai and Lao sara am stays with its consonant'(impl) {
    // U+0E33 and U+0EB3 are letters (Lo), not marks, but they are written
    // after a consonant like a vowel sign: the hunk is the whole character.
    assert.deepStrictEqual(pairs(impl('ทำงาน\n', 'ทางาน\n')), [['ทำ', 'ทา']]);
    assert.deepStrictEqual(pairs(impl('ຄຳເວົ້າ\n', 'ຄາເວົ້າ\n')), [['ຄຳ', 'ຄາ']]);
    // Must-fail control: other Thai letters still compare one at a time, so
    // the attachment is limited to sara am.
    assert.deepStrictEqual(pairs(impl('ทำงาน\n', 'ทำงาม\n')), [['น', 'ม']]);
  },

  'a zero-width joiner inside a character stays with it'(impl) {
    assert.deepStrictEqual(pairs(impl('ក\u200dា\n', 'ក\u200dី\n')), [['ក\u200dា', 'ក\u200dី']]);
    assert.deepStrictEqual(pairs(impl('ក\u200cា\n', 'ក\u200cី\n')), [['ក\u200cា', 'ក\u200cី']]);
    // Must-fail control: the joiner attaches a following mark, not a
    // following consonant.
    assert.deepStrictEqual(pairs(impl('ក\u200dខ\n', 'ក\u200dគ\n')), [['ខ', 'គ']]);
  },

  'sentences end at other scripts\' full stops'(impl) {
    // [mark, first sentence, second sentence, edited second sentence]
    const stops = [
      ['। Devanagari danda', 'यह पहला वाक्य है।', 'यह दूसरा है।', 'यह तीसरा है।'],
      ['॥ double danda', 'पहली पंक्ति यहाँ है॥', 'दूसरी पंक्ति यहाँ है॥', 'दूसरी पंक्ति वहाँ है॥'],
      ['। Bengali danda', 'আমি ভাত খাই।', 'সে রুটি খায়।', 'সে মাছ খায়।'],
      ['؟ Arabic question mark', 'هل أنت بخير؟', 'أنا بخير.', 'أنا متعب.'],
      ['۔ Urdu full stop', 'یہ پہلا جملہ ہے۔', 'یہ دوسرا ہے۔', 'یہ تیسرا ہے۔'],
      ['։ Armenian full stop', 'Սա առաջին նախադասությունն է։', 'Սա երկրորդն է։', 'Սա վերջինն է։'],
      ['። Ethiopic full stop', 'ይህ የመጀመሪያው ነው።', 'ይህ ሁለተኛው ነው።', 'ይህ ሦስተኛው ነው።'],
      ['፧ Ethiopic question mark', 'ደህና ነህ፧', 'እኔ ደህና ነኝ።', 'እኔ ደክሞኛል።'],
    ];
    for (const [label, first, second, edited] of stops) {
      const result = impl(`${first} ${second}\n`, `${first} ${edited}\n`);
      assert.deepStrictEqual(result.sentences.map((s) => [s.sentence, s.source]), [[2, second]], label);
    }
    // Must-fail control: a comma or abbreviation sign in these scripts does
    // not end a sentence, so the edit groups with the whole line. The Tibetan
    // shad marks a clause, not a sentence, so it is in this list too.
    const commas = [
      ['، Arabic comma', 'هل أنت بخير، أنا بخير.', 'هل أنت بخير، أنا متعب.'],
      ['՝ Armenian comma', 'Սա առաջինն է՝ սա երկրորդն է։', 'Սա առաջինն է՝ սա վերջինն է։'],
      ['፣ Ethiopic comma', 'ይህ የመጀመሪያው ነው፣ ይህ ሁለተኛው ነው።', 'ይህ የመጀመሪያው ነው፣ ይህ ሦስተኛው ነው።'],
      ['॰ Devanagari abbreviation sign', 'डॉ॰ शर्मा यहाँ हैं।', 'डॉ॰ वर्मा यहाँ हैं।'],
      ['། Tibetan shad mid-sentence', 'ཁྱེད་རང་སྐུ་གཟུགས་བདེ་པོ་ཡིན་པས། ང་དགའ་པོ་བྱུང་།', 'ཁྱེད་རང་སྐུ་གཟུགས་བདེ་པོ་ཡིན་པས། ང་སྐྱིད་པོ་བྱུང་།'],
    ];
    for (const [label, source, final] of commas) {
      assert.deepStrictEqual(impl(`${source}\n`, `${final}\n`).sentences.map((s) => [s.sentence, s.source]), [[1, source]], label);
    }
  },

  'character gaps distinguish spaces from adjacency and preserve soft wraps'(impl) {
    for (const [a, b] of [['กข', 'ก ข'], ['-ไทย', '- ไทย'], ['中文', '中 文'], ['ກຂ', 'ກ ຂ']]) {
      assert.deepStrictEqual(pairs(impl(a, b)), [['', ' ']]);
      assert.deepStrictEqual(pairs(impl(b, a)), [[' ', '']]);
    }
    assert.strictEqual(impl('ก ข', 'ก\nข').hunkCount, 0);
    assert.strictEqual(impl('    กข', '    ก ข').protectedHunkCount, 1);
  },

  'switching scripts leaves neighboring inline code alone'(impl) {
    for (const [a, b] of [['good', 'ดี'], ['ดี', 'good']]) {
      const result = impl('`ok` ' + a + ' `ok`', '`ok` ' + b + ' `ok`');
      assert.deepStrictEqual(pairs(result), [[a, b]]);
      assert.strictEqual(result.protectedHunkCount, 0);
    }
  },

  'adjacent sentence stops and closing quotes stay with their sentence'(impl) {
    for (const [first, second, edited] of [
      ['«حقا؟» ', 'ثم', 'نعم'],
      ['حقا؟! ', 'ثم', 'نعم'],
      ['حقا!؟ ', 'ثم', 'نعم'],
      ['هل أنت بخير؟', 'أنا متعب.', 'أنا سعيد.'],
      ['यह पहला है।', 'दूसरा है।', 'तीसरा है।'],
      ['“ខ្ញុំ។”', 'គាត់។', 'ថ្មី។'],
      ['“သူ။”', 'သူလည်းစားတယ်။', 'သူလည်းသွားတယ်။'],
      ['እሺ፧፧', 'አዎ።', 'አይ።'],
    ]) {
      const result = impl(first + second, first + edited);
      assert.deepStrictEqual(result.sentences.map(s => [s.sentence, s.source]), [[2, second]]);
    }
  },

  'stacking signs do not absorb letters from other scripts'(impl) {
    assert.deepStrictEqual(pairs(impl('ก្ក', 'ก្ខ')), [['ក', 'ខ']]);
    assert.deepStrictEqual(pairs(impl('ก္က', 'ก္ခ')), [['က', 'ခ']]);
    assert.deepStrictEqual(pairs(impl('ក្A', 'ក្B')), [['A', 'B']]);
    assert.deepStrictEqual(pairs(impl('က္日', 'က္月')), [['日', '月']]);
  },

  'a long Thai replacement retains protected edits at run granularity'(impl) {
    const code = c => '    ' + c.repeat(3600) + 'ค' + c.repeat(3600);
    const result = impl('ก.ข\n\n' + code('ก'), 'ก.ค\n\n' + code('ข'));
    assert.strictEqual(result.sentences[0].sentence, 2);
    assert.strictEqual(result.sentences[0].source, 'ข');
    assert.strictEqual(result.status, 'ok');
    assert.strictEqual(result.protectedHunkCount, 1);
    assert.strictEqual(impl(code('ก'), code('ข'), { maxWork: 10 }).status, 'too-large');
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

const flaggedCount = capturedPairs().filter(([x, y]) => !validate(x, y, { skipResidual: true }).preservation.ok).length;
console.log(`diff-spans: ok (${Object.keys(CASES).length} cases; ${capturedPairs().length} validator pairs, ${flaggedCount} with preservation errors, each with a hunk)`);
