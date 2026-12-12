#!/usr/bin/env node
'use strict';

// Recompute the diff on every run. An editor supplies the reasons, never the
// changed text or the check results. A saved draft doubles as the notes file.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { parseArgs } = require('node:util');
const { diffSpans } = require('./diff-spans.js');
const { validate } = require('../detector/validate.js');

const usage = 'node scripts/edit-receipt.js ORIGINAL FINAL [--json] [--notes draft.json]';
const digest = text => createHash('sha256').update(text).digest('hex');
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

function receipt(original, final, notes, options) {
  const diff = diffSpans(original, final, options);
  if (diff.status !== 'ok') return { status: diff.status };
  const id = digest(JSON.stringify([original, final]));
  const hunks = diff.sentences.flatMap(s => s.hunks);
  const byRule = new Map();
  if (notes !== undefined) {
    if (notes?.version !== 1 || notes.id !== id) throw Error('notes do not match this original and final text');
    if (![0, 1, 2].includes(notes.passes) || (hunks.length && !notes.passes)) throw Error('check the number of editing passes');
    if (!Array.isArray(notes.changes) || notes.changes.length !== hunks.length) throw Error('provide one note per change');
    if (!Array.isArray(notes.retained) || !notes.retained.every(n => nonempty(n?.item) && nonempty(n.reason))) {
      throw Error('retained items need item and reason');
    }
  }
  const changes = hunks.map((h, i) => {
    const n = notes?.changes[i];
    if (notes && (n?.number !== i + 1 || n.before !== h.before || n.after !== h.after ||
        !nonempty(n.rule) || !nonempty(n.reason) || !['P0', 'P1', 'P2', 'requested'].includes(n.severity))) {
      throw Error(`check change ${i + 1}: keep spans in order and supply rule, severity and reason`);
    }
    if (n) byRule.set(n.rule, (byRule.get(n.rule) || 0) + 1);
    return { number: i + 1, ...h, rule: n?.rule ?? null, severity: n?.severity ?? null, reason: n?.reason ?? null };
  });
  const { errors, warnings, quality } = validate(original, final, { residualPolicy: 'warn' });
  return {
    version: 1, id, status: notes ? 'annotated' : 'draft', passes: notes?.passes ?? null,
    changed: diff.hunkCount, protectedChanges: diff.protectedHunkCount,
    byRule: Object.fromEntries(byRule), changes,
    retained: notes?.retained.map(({ item, reason }) => ({ item, reason })) ?? [],
    checks: { errors, warnings, residual: quality.status },
  };
}

// Keep Markdown cells on one line. Escape markup in excerpts and preserve
// leading/trailing spaces, line breaks and tabs as JSON escapes.
function cell(text) {
  return JSON.stringify(text).replace(/[&<>|*_~`[\]\\]/g, ch => `&#${ch.charCodeAt(0)};`);
}

function markdown(r) {
  if (r.status === 'too-large') return 'Diff exceeded its work limit. Review changes manually.';
  const lines = ['## Edit receipt', '',
    `Changes · ${r.changed}  |  Protected changes · ${r.protectedChanges}  |  Editing passes · ${r.passes ?? 'unknown'}`, ''];
  if (r.status === 'draft') lines.push('Draft only. Editorial decisions and retained items have not been supplied.', '');
  if (r.changed) {
    lines.push('| # | Source line | Before | After | Protected regions | Rule | Severity | Reason |',
      '|---|---|---|---|---|---|---|---|');
    for (const h of r.changes) {
      lines.push(`| ${h.number} | ${h.sourceLine} | ${cell(h.before)} | ${cell(h.after)} | ${h.regions.join(', ') || '—'} | ${h.rule ? cell(h.rule) : '—'} | ${h.severity ?? '—'} | ${h.reason ? cell(h.reason) : '—'} |`);
    }
    lines.push('');
  }
  for (const [rule, n] of Object.entries(r.byRule)) lines.push(`- ${cell(rule)} × ${n}`);
  if (r.retained.length) lines.push('', '### Left unchanged', '');
  for (const n of r.retained) lines.push(`- ${cell(n.item)} — ${cell(n.reason)}`);
  lines.push('', '### Mechanical checks', '',
    `Preservation errors ${r.checks.errors.length} · warnings ${r.checks.warnings.length} · residual analysis ${r.checks.residual}`);
  for (const type of ['errors', 'warnings']) {
    for (const finding of r.checks[type]) lines.push(`- ${finding.code} — ${cell(finding.message)}`);
  }
  return lines.join('\n');
}

if (require.main === module) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: {
      json: { type: 'boolean' }, notes: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) console.log(usage);
    else {
      if (positionals.length !== 2) throw Error(usage);
      const read = name => fs.readFileSync(name, 'utf8');
      const r = receipt(read(positionals[0]), read(positionals[1]),
        values.notes === undefined ? undefined : JSON.parse(read(values.notes)));
      console.log(values.json ? JSON.stringify(r, null, 2) : markdown(r));
      process.exitCode = r.status === 'too-large' ? 3 : r.checks.errors.length ? 1 : 0;
    }
  } catch (err) {
    console.error('edit-receipt:', err.message);
    process.exitCode = 2;
  }
}

module.exports = { receipt, markdown };
