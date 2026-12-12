#!/usr/bin/env node
/* Offline, hash-verified corpus pilot. Only aggregate counts leave this process. */
'use strict';

const { readManifest, loadText, rowsFromText, sha256 } = require('./corpus');
const { wilson } = require('./fp-measure');
const { classify } = require('../evals/fp-by-rule/2026-11-29/compute');
const { analyze, passes, SIZES } = require('./repetition');

function describe(rows, n, relation) {
  const maxima = [];
  let k = 0;
  for (const { result } of rows) {
    const pairs = result.pairs.filter((p) => relation === 'adjacent'
      ? p.to === p.from + 1 : p.from === 0 && p.to === result.sections.length - 1);
    const metrics = pairs.filter((p) => !p.summary && p.metrics[n].overlap !== null).map((p) => p.metrics[n]);
    if (!metrics.length) continue;
    maxima.push(metrics.reduce((best, m) => Math.max(best, m.overlap), 0));
    if (metrics.some(passes)) k++;
  }
  const count = maxima.length;
  maxima.sort((a, b) => a - b);
  const q = (p) => count ? maxima[Math.ceil(p * count) - 1] : null;
  return { n: count, k, rate: count ? k / count : null, ci: count ? wilson(k, count) : null,
    median: q(.5), p90: q(.9), max: q(1) };
}

function summarize(rows) {
  const byClass = (cls) => rows.filter((r) => r.cls === cls);
  const counts = (classRows) => {
    const splits = {};
    for (const { result } of classRows) {
      const type = result.skipped || result.split;
      splits[type] = (splits[type] || 0) + 1;
    }
    return splits;
  };
  const h = byClass('human'), m = byClass('machine');
  const comparisons = [];
  for (const n of SIZES) {
    for (const relation of ['bookends', 'adjacent']) {
      const human = describe(h, n, relation);
      const machine = describe(m, n, relation);
      comparisons.push({ n, relation, human, machine, ...classify(human, machine) });
    }
  }
  return { human: counts(h), machine: counts(m), comparisons };
}

function run() {
  const manifest = readManifest();
  const verified = {}, unavailable = [], rows = [];
  for (const doc of manifest.documents) {
    const text = loadText(doc);
    if (text === null) {
      unavailable.push(doc.id);
      continue;
    }
    if (sha256(text) !== doc.sha256) throw new Error('Corpus hash mismatch: ' + doc.id);
    verified[doc.id] = doc.sha256;
    for (const row of rowsFromText(doc, text)) {
      const cls = row.class || doc.class || 'human';
      if (!['human', 'machine'].includes(cls)) throw new Error('Unknown class: ' + cls);
      rows.push({ source: doc.id, cls, model: row.model, result: analyze(row.text) });
    }
  }
  for (const id of ['hc3-en', 'raid-en']) {
    if (!verified[id]) throw new Error('Missing matched cut: ' + id);
  }
  const cut = (id) => summarize(rows.filter((row) => row.source === id));
  const raidMachine = rows.filter((row) => row.source === 'raid-en' && row.cls === 'machine');
  const raidBreakdown = {};
  for (const model of new Set(raidMachine.map((r) => r.model))) {
    const samples = raidMachine.filter((row) => row.model === model && !row.result.skipped);
    raidBreakdown[model] = { eligible: samples.length,
      reviewed: samples.filter((r) => r.result.pairs.some((p) => p.review)).length };
  }
  return { manifest: sha256(JSON.stringify(manifest)), verified, unavailable, raidBreakdown,
    pooled: summarize(rows), hc3: cut('hc3-en'), raid: cut('raid-en') };
}

if (require.main === module) console.log(JSON.stringify(run(), null, 2));
module.exports = { summarize };
