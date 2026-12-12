'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { analyze, format, passes } = require('./repetition');
const { summarize } = require('./repetition-pilot');

const prose = (prefix, n) => Array.from({ length: n }, (_, i) => prefix + i).join(' ');
const passage = 'The new train service now connects six communities along the western shoreline before sunrise every weekday.';
const report = (end, heading = 'Conclusion') =>
  `# Introduction\n${passage}\n\n## Results\n${prose('result', 400)}\n\n## ${heading}\n${end}`;
const positive = analyze(report(passage.toLowerCase()));
assert.equal(positive.split, 'headings');
assert.equal(positive.pairs.length, 3);
const pair = positive.pairs.find((p) => p.review);
assert.deepEqual([pair.from, pair.to, pair.metrics[5].overlap], [0, 2, 1]);
assert.deepEqual(pair.examples[0], { phrase: 'the new train service now', earlierLine: 2, laterLine: 8 });
assert.match(format(positive), /Lines 2 and 8/);
assert.equal(analyze(report(passage).replaceAll('\n', '\r\n')).pairs[2].review, true);
assert.equal(analyze(report(passage).replace('## Conclusion', 'Conclusion\n---')).pairs[2].review, true);

for (const title of ['Executive summary', 'Abstract', 'Recap', 'Quick start', 'Installation']) {
  assert.equal(analyze(report(passage, title)).pairs.some((p) => p.review), false);
}
for (const body of ['> ' + passage, '"' + passage + '"', '“' + passage + '”',
  '`' + passage + '`', '~~~\n' + passage + '\n~~~', '| ' + passage + ' |']) {
  assert.equal(analyze(report(body)).pairs.some((p) => p.review), false);
}
const trailing = analyze(prose('item', 400) + '\n\n## Next steps');
assert.equal(trailing.split, 'thirds');
assert.equal(trailing.words, 400);
assert.equal(analyze('# Summary\n' + prose('item', 400) + '\n## Next').skipped, 'no-comparable-sections');
assert.equal(analyze(prose('item', 399)).skipped, 'under-400-words');
assert.equal(analyze(prose('item', 400)).split, 'thirds');
assert.equal(analyze(prose('item', 400)).pairs.some((p) => p.review), false);
assert.equal(analyze(report('the and a of '.repeat(120))).pairs[2].metrics[3].overlap, null);
assert.equal(analyze(report('western shoreline before sunrise every '.repeat(100))).pairs[2].review, false);
assert.equal(passes({ shared: 8, overlap: 0.1 }), true);
assert.equal(passes({ shared: 7, overlap: 1 }), false);
assert.equal(passes({ shared: 8, overlap: 0.099 }), false);

// #546 supplies these examples. Literal reuse cannot detect a semantic paraphrase.
const opening = 'Caching reduces latency for repeat requests and lowers load on the database.';
const closing = 'In summary, caching lowers database load and reduces latency for requests that repeat.';
const result = 'Caching cut median latency from 180 ms to 40 ms for repeat requests, but did not change database load, because the database was not the bottleneck.';
for (const text of [closing, result]) {
  const sample = analyze(report(text).replace(passage, opening));
  assert.equal(sample.pairs.some((p) => p.review), false);
}

const cut = summarize([{ cls: 'human', result: positive }, { cls: 'machine', result: analyze('short') }]);
assert.equal(cut.comparisons.length, 6);
assert.equal(cut.comparisons[4].human.k, 1);
assert.equal(cut.comparisons[4].machine.rate, null);
assert.equal(cut.comparisons[4].status, 'no-comparison');
assert.equal(cut.comparisons[5].human.k, 0);

const cli = (...args) => spawnSync(process.execPath, [require.resolve('./repetition'), ...args],
  { input: report(passage), encoding: 'utf8' });
const response = cli('--json', '-');
assert.equal(response.status, 0, response.stderr);
assert.equal(JSON.parse(response.stdout).pairs[2].review, true);
assert.equal(cli('--wrong').status, 2);
console.log('Repetition pilot checks passed.');
