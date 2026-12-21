// #70: how much of the 0-100 range the composite score uses on the repository corpus,
// whether any length normalization or reweighting changes ranking, and human-percentile bands.
// Prints summary statistics only; corpus text stays in the gitignored corpus/cache/.
// Usage: node docs/research/score-range-70/score70.js [paragraph|document]
const fs = require('fs');
const path = require('path');
const REPO = path.resolve(__dirname, '../../..');
const AIDetector = require(path.join(REPO, 'detector/patterns.js'));
const { measure, rocAuc } = require(path.join(REPO, 'scripts/fp-measure.js'));
const { issueWeights, quantile, fit, cvScores } = require('./lib');

const W = issueWeights(path.join(REPO, 'detector/patterns.js'));
const unit = process.argv[2] || 'paragraph';
const rows = [];
const wrap = {
  analyzeText(text, opts) {
    const r = AIDetector.analyzeText(text, opts);
    if (r && r.issues && r.stats) {
      rows.push({
        raw: r.issues.reduce((s, i) => s + (W[i.type] ?? 2), 0),
        words: r.stats.wordCount,
        score: r.score,
        types: r.issues.map((i) => i.type),
      });
    } else rows.push(null);
    return r;
  },
};
const m = measure({ unit, detector: wrap });
// Every selected decision produces exactly one analyzeText call, in record order.
const sel = m.records.filter((r) => r.recordKind === 'unit' && r.selectionStatus === 'selected');
if (sel.length !== rows.length) throw new Error('row mismatch ' + sel.length + ' ' + rows.length);
const data = [];
sel.forEach((rec, i) => { if (rec.status !== 'skipped') data.push({ ...rows[i], cls: rec.cls, doc: rec.doc }); });

let mismatches = 0;
for (const d of data) {
  const lf = Math.max(1, Math.log2(d.words / 50));
  if (Math.min(100, Math.round(d.raw / lf)) !== d.score) mismatches++;
}
const H = data.filter((d) => d.cls === 'human');
const M = data.filter((d) => d.cls === 'machine');
if (!H.length || !M.length) throw new Error('Fetch verified human and machine sources before scoring');
const auc = (fn) => +rocAuc(M.map(fn), H.map(fn)).toFixed(3);
const label = (s) => s === 0 ? 'Clean' : s <= 15 ? 'Minimal' : s <= 35 ? 'Some' : s <= 60 ? 'Moderate' : s <= 80 ? 'Strong' : 'Heavy';
const tally = (A) => A.reduce((t, d) => ((t[label(d.score)] = (t[label(d.score)] || 0) + 1), t), {});

const out = {
  unit,
  revision: m.metadata.revision,
  detectorSha256: require('crypto').createHash('sha256').update(fs.readFileSync(path.join(REPO, 'detector/patterns.js'))).digest('hex'),
  manifestHash: m.metadata.manifestHash,
  unavailableSources: m.skipped.length,
  n: { human: H.length, machine: M.length },
  rawReconstructionMismatches: mismatches,
  auc: {
    score: auc((d) => d.score),
    raw: auc((d) => d.raw),
    per100Words: auc((d) => d.raw / d.words * 100),
    perSqrtWords: auc((d) => d.raw / Math.sqrt(d.words)),
    anyFinding: auc((d) => +(d.raw > 0)),
    lengthOnly: auc((d) => d.words),
  },
  max: { human: Math.max(...H.map((d) => d.score)), machine: Math.max(...M.map((d) => d.score)) },
  zeroShare: { human: +(H.filter((d) => !d.score).length / H.length).toFixed(3), machine: +(M.filter((d) => !d.score).length / M.length).toFixed(3) },
  quantiles: {},
  labels: { human: tally(H), machine: tally(M) },
  percentileBands: {},
};
for (const p of [0.5, 0.75, 0.9, 0.95, 0.99]) {
  out.quantiles['p' + p * 100] = { human: quantile(H.map((d) => d.score), p), machine: quantile(M.map((d) => d.score), p) };
}
for (const p of [0.9, 0.95, 0.99]) {
  const t = quantile(H.map((d) => d.score), p);
  out.percentileBands['p' + p * 100] = {
    humanScoreAtP: t,
    flagAt: '>=' + (t + 1),
    fpr: +(H.filter((d) => d.score > t).length / H.length).toFixed(3),
    tpr: +(M.filter((d) => d.score > t).length / M.length).toFixed(3),
  };
}
// Exploratory fit: 5-fold logistic regression on per-category counts, with and without length.
const cats = [...new Set(data.flatMap((d) => d.types))].sort();
const y = data.map((d) => +(d.cls === 'machine'));
const Xc = data.map((d) => cats.map((c) => d.types.filter((t) => t === c).length));
const Xl = data.map((d, i) => [...Xc[i], Math.log2(d.words / 50)]);
const cvAuc = (X) => { const p = cvScores(X, y, fit); return +rocAuc(p.filter((_, i) => y[i]), p.filter((_, i) => !y[i])).toFixed(3); };
out.fittedWeightsCV = { categories: cats.length, auc: cvAuc(Xc), aucWithLengthFeature: cvAuc(Xl) };
console.log(JSON.stringify(out, null, 1));
