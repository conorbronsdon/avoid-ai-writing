'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { receipt, markdown } = require('./edit-receipt.js');

const source = 'Moreover, she left.\n\nUse `cat`.';
const final = 'She left.\n\nUse `cat`.';
const draft = receipt(source, final);
assert.equal(draft.changed, 1);
assert.equal(draft.status, 'draft');
assert.equal(draft.changes[0].before, 'Moreover, she');
assert.equal(draft.changes[0].after, 'She');
assert.equal(draft.changes[0].rule, null);
assert.equal(draft.passes, null);
assert.equal(draft.protectedChanges, 0);
assert.ok(!markdown(draft).includes('cat'));

const annotated = structuredClone(draft);
annotated.passes = 1;
Object.assign(annotated.changes[0], { rule: 'Transition phrases', severity: 'P2', reason: 'Remove a redundant opener.' });
annotated.retained.push({ item: 'Command', reason: 'Protected inline code.' });
const result = receipt(source, final, annotated);
assert.deepEqual(result.byRule, { 'Transition phrases': 1 });
assert.match(markdown(result), /Protected inline code/);
assert.throws(() => receipt(source, final + '\n', annotated), /do not match/);
for (const change of [{ severity: 'high' }, { reason: '' }, { before: 'wrong' }, { number: 2 }]) {
  const wrong = structuredClone(annotated);
  Object.assign(wrong.changes[0], change);
  assert.throws(() => receipt(source, final, wrong), /check change/);
}
assert.throws(() => receipt(source, final, { ...annotated, passes: 0 }), /passes/);
assert.throws(() => receipt(source, final, { ...annotated, changes: [] }), /one note/);
assert.throws(() => receipt(source, final, { ...annotated, retained: [{}] }), /retained/);
assert.equal(receipt(source, source).changed, 0);
const damaged = receipt(source, final.replace('cat', 'head'));
assert.equal(damaged.protectedChanges, 1);
assert.ok(damaged.checks.errors.some(e => e.code === 'inline-code-missing'));
assert.match(markdown(damaged), /inline-code-missing/);
assert.ok(!markdown(receipt('<img> a|b', 'New text')).includes('<img>'));
assert.equal(receipt('a b c '.repeat(100), 'c b a '.repeat(100), undefined, { maxWork: 1 }).status, 'too-large');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-'));
try {
  const run = (...args) => spawnSync(process.execPath, [path.join(__dirname, 'edit-receipt.js'), 'old', 'new', ...args],
    { cwd: dir, encoding: 'utf8' });
  fs.writeFileSync(path.join(dir, 'old'), source);
  fs.writeFileSync(path.join(dir, 'new'), final);
  fs.writeFileSync(path.join(dir, 'notes'), JSON.stringify(annotated));
  assert.deepEqual(JSON.parse(run('--json').stdout), draft);
  assert.equal(run('--notes', 'notes').stdout.trim(), markdown(result));
  fs.writeFileSync(path.join(dir, 'new'), 'Command removed.');
  assert.equal(run('--notes', 'notes').status, 2);
  assert.equal(run().status, 1);
  assert.equal(fs.readFileSync(path.join(dir, 'old'), 'utf8'), source);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('Edit receipt checks passed.');
