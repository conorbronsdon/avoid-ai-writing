// Study G: intervals for the October 15, 2026 gate calibration.
// Usage: node study-g.js <checkout of 2dc826f7 with a full corpus cache> [out.json]
const path = require('node:path');
const L = require('./lib.js');
const DRAWS = 10000;
const SEED = 20261015;

/** Clusters as in study L; the two extra 1995 and 2017 sources are one author each. */
function clusterOf(doc, rowId) {
  if (doc === 'hc3-en' || doc === 'raid-en') return [doc, String(rowId)];
  return ['single-author', doc.startsWith('cb-') ? 'maintainer' : doc];
}

/** counts: [{stratum, cluster, register, findings}] */
function analyze(counts, seed = SEED, draws = DRAWS) {
  const strata = new Map();
  for (const c of counts) {
    if (!Number.isInteger(c.findings) || c.findings < 0) throw new Error('bad finding count');
    if (!strata.has(c.stratum)) strata.set(c.stratum, new Map());
    const g = strata.get(c.stratum);
    const row = g.get(c.cluster) || [0, 0, 0];
    row[0]++; row[1] += c.findings > 0; row[2] += c.findings > 6;
    g.set(c.cluster, row);
  }
  const groups = [...strata.values()].map((m) => [...m.values()]);
  const rand = L.rng(seed);
  const at0 = []; const at6 = [];
  for (let b = 0; b < draws; b++) {
    let n = 0; let a = 0; let c = 0;
    for (const g of groups) for (let i = 0; i < g.length; i++) {
      const r = g[Math.floor(rand() * g.length)];
      n += r[0]; a += r[1]; c += r[2];
    }
    at0.push(a / n); at6.push(c / n);
  }
  const line = (k, draw) => ({ rejected: k, documents: counts.length, rate: L.round(k / counts.length), wilson: L.roundAll(L.wilson(k, counts.length)), clusterInterval: draw ? L.roundAll(L.interval(draw)) : undefined });
  const byRegister = {};
  for (const reg of [...new Set(counts.map((c) => c.register))].sort()) {
    const sub = counts.filter((c) => c.register === reg);
    const one = (t) => { const k = sub.filter((c) => c.findings > t).length; return { rejected: k, rate: L.round(k / sub.length), wilson: L.roundAll(L.wilson(k, sub.length)) }; };
    byRegister[reg] = { documents: sub.length, clusters: new Set(sub.map((c) => c.stratum + c.cluster)).size, at0: one(0), at6: one(6) };
  }
  return {
    clusters: Object.fromEntries([...strata].map(([k, m]) => [k, m.size])),
    at0: line(counts.filter((c) => c.findings > 0).length, at0),
    at6: line(counts.filter((c) => c.findings > 6).length, at6),
    byRegister,
  };
}

/** The published receipt is the known answer. Any difference stops the run. */
function requireReceipt(out, receipt) {
  const bad = [];
  if (out.at0.documents !== receipt.summary.documents) bad.push('documents');
  if (out.at0.rejected !== receipt.summary.rejected_at_0) bad.push('rejected_at_0');
  if (out.at6.rejected !== receipt.summary.rejected_at_6) bad.push('rejected_at_6');
  for (const [reg, r] of Object.entries(receipt.by_register)) {
    const m = out.byRegister[reg];
    if (!m || m.documents !== r.documents || m.at0.rejected !== r.rejected_at_0 || m.at6.rejected !== r.rejected_at_6) bad.push(reg);
  }
  if (bad.length) throw new Error('does not match the published receipt: ' + bad.join(', '));
}

function run(root) {
  const abs = path.resolve(root);
  const detectorFile = path.join(abs, 'detector/patterns.js');
  L.requireBlob(detectorFile, require('./pins.json').gate.detector);
  const corpus = require(path.join(abs, 'scripts/corpus.js'));
  const detector = require(detectorFile);
  const counts = [];
  for (const doc of corpus.readManifest().documents) {
    const text = corpus.loadText(doc);
    if (text === null || corpus.sha256(text) !== doc.sha256) throw new Error('source missing or changed: ' + doc.id);
    for (const row of corpus.rowsFromText(doc, text)) {
      if ((row.class || 'human') !== 'human') continue;
      const r = detector.analyzeText(row.text, { contextMode: 'technical', sourceMode: 'rendered-markdown' });
      if (r.tooLong || r.unsupportedScript) throw new Error('unscored: ' + row.id);
      const [stratum, cluster] = clusterOf(doc.id, row.id);
      counts.push({ stratum, cluster, register: row.register || doc.register, findings: r.issues.length });
    }
  }
  const out = { study: 'G', commit: require('./pins.json').gate.commit, draws: DRAWS, seed: SEED, ...analyze(counts) };
  requireReceipt(out, require('../../../evals/gate-calibration/2026-10-15.json'));
  return out;
}

if (require.main === module) {
  const [root, file] = process.argv.slice(2);
  const out = run(root);
  if (file) L.writeNew(file, out); else console.log(JSON.stringify(out, null, 1));
}
module.exports = { analyze, requireReceipt, clusterOf };
