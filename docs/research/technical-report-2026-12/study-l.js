// Study L: intervals for the lift tables on the 36 sources of the v3.22.0 manifest.
// Usage: node study-l.js <v3.22.0|fixed> <checkout of that revision> [out.json]
const path = require('node:path');
const L = require('./lib.js');

const REVISIONS = {
  'v3.22.0': { detector: null, harness: null },
  fixed: { detector: '1cef532c240195a1cb832b52843228915f5029c0', harness: '3dd520805fd4f87cea79315e7c12e5c618c4de4e' },
};
const DRAWS = 10000;
const SEED = 20261221;
const MAX_SCORE = 100;
const HISTORICAL = /-(17|18|19)\d\d$/;

/** Stratum and cluster, as fixed in PLAN.md. An unknown source stops the run. */
function clusterOf(u) {
  const id = String(u.rowId);
  if (u.doc === 'hc3-en') {
    const m = /^(hc3-.+)-([hm])$/.exec(id);
    if (!m || (m[2] === 'h') !== (u.cls === 'human')) throw new Error('bad HC3 row ' + id);
    return ['hc3', m[1]];
  }
  if (u.doc === 'raid-en') return ['raid-' + u.cls, id];
  if (u.cls !== 'human') throw new Error('unexpected machine source ' + u.doc);
  if (u.doc.startsWith('cb-')) return ['single-author', 'maintainer'];
  if (HISTORICAL.test(u.doc)) return ['single-author', u.doc];
  throw new Error('source outside the frozen 36: ' + u.doc);
}

/** Counts per cluster: units, firing units by type, and a score histogram, by class. */
function tabulate(units) {
  const types = [...new Set(units.flatMap((u) => u.types))].sort();
  const col = new Map(types.map((t, i) => [t, i]));
  const scoreAt = [3, 5];
  const width = 1 + types.length + scoreAt.length + MAX_SCORE + 1;
  const strata = new Map();
  for (const u of units) {
    if (!Number.isInteger(u.score) || u.score < 0 || u.score > MAX_SCORE) throw new Error('bad score');
    const [s, c] = clusterOf(u);
    if (!strata.has(s)) strata.set(s, new Map());
    const g = strata.get(s);
    if (!g.has(c)) g.set(c, [new Float64Array(width), new Float64Array(width)]);
    const row = g.get(c)[u.cls === 'human' ? 0 : 1];
    row[0]++;
    for (const t of new Set(u.types)) row[1 + col.get(t)]++;
    scoreAt.forEach((t, i) => { if (u.score >= t) row[1 + types.length + i]++; });
    row[1 + types.length + scoreAt.length + u.score]++;
  }
  return { labels: [...types, 'score>=3', 'score>=5'], width, strata: [...strata.entries()].map(([name, m]) => ({ name, clusters: [...m.values()] })) };
}

function totalsOf(tab, pick) {
  const out = [new Float64Array(tab.width), new Float64Array(tab.width)];
  for (const s of tab.strata) {
    for (let i = 0; i < s.clusters.length; i++) {
      const c = s.clusters[pick(s.clusters.length, i)];
      for (let k = 0; k < 2; k++) for (let j = 0; j < tab.width; j++) out[k][j] += c[k][j];
    }
  }
  return out;
}

function analyze(units, seed, draws = DRAWS) {
  const tab = tabulate(units);
  const nl = tab.labels.length;
  const point = totalsOf(tab, (_, i) => i);
  const auc = ([h, m]) => L.aucFromHist(m.subarray(1 + nl), h.subarray(1 + nl));
  const rand = L.rng(seed);
  const ratio = tab.labels.map(() => new Array(draws));
  const aucs = new Array(draws);
  for (let b = 0; b < draws; b++) {
    const t = totalsOf(tab, (n) => Math.floor(rand() * n));
    for (let j = 0; j < nl; j++) ratio[j][b] = (t[1][1 + j] / t[1][0]) / (t[0][1 + j] / t[0][0]);
    aucs[b] = auc(t);
  }
  const [H, M] = point;
  const rows = {};
  tab.labels.forEach((label, j) => {
    const h = H[1 + j]; const m = M[1 + j];
    const status = L.ratioStatus(m, h);
    const boot = status ? null : L.ratioInterval(ratio[j]);
    rows[label] = {
      human: h, machine: m,
      humanRate: L.round(h / H[0]), humanWilson: L.roundAll(L.wilson(h, H[0])),
      machineRate: M[0] ? L.round(m / M[0]) : null, machineWilson: M[0] ? L.roundAll(L.wilson(m, M[0])) : null,
      ratio: h && m ? L.round((m / M[0]) / (h / H[0]), 3) : null,
      status,
      clusterInterval: boot ? L.roundAll(boot.ci, 3) : null,
      droppedDraws: boot ? boot.dropped : null,
      katz: status ? null : L.roundAll(L.katz(m, M[0], h, H[0]), 3),
    };
  });
  return {
    units: { human: H[0], machine: M[0] },
    clusters: Object.fromEntries(tab.strata.map((s) => [s.name, s.clusters.length])),
    auc: { score: L.round(auc(point)), clusterInterval: L.roundAll(L.interval(aucs)) },
    rows,
  };
}

/** Selected units the detector declined to score, by source, class and reason. */
function notScored(records) {
  const out = {};
  for (const r of records) {
    if (r.selectionStatus !== 'selected' || r.status !== 'skipped') continue;
    const key = [r.doc, r.cls, r.reason].join(' | ');
    out[key] = (out[key] || 0) + 1;
  }
  return out;
}

function run(name, root) {
  const rev = REVISIONS[name];
  if (!rev) throw new Error('unknown revision ' + name);
  const abs = path.resolve(root);
  const detector = path.join(abs, 'detector/patterns.js');
  const expected = rev.detector ?? require('./pins.json')[name].detector;
  L.requireBlob(detector, expected);
  L.requireBlob(path.join(abs, 'scripts/fp-measure.js'), rev.harness ?? require('./pins.json')[name].harness);
  const corpus = require(path.join(abs, 'scripts/corpus.js'));
  const { measure } = require(path.join(abs, 'scripts/fp-measure.js'));
  const pinned = require('./pins.json').sources;
  const docs = corpus.readManifest().documents;
  for (const [id, sha] of Object.entries(pinned)) {
    const d = docs.find((x) => x.id === id);
    const text = d && corpus.loadText(d);
    if (!text || corpus.sha256(text) !== sha || d.sha256 !== sha) throw new Error('source missing or changed: ' + id);
  }
  const out = { study: 'L', revision: name, detectorBlob: expected, draws: DRAWS, seed: SEED, sources: Object.keys(pinned).length, results: {} };
  for (const [i, unit] of ['document', 'paragraph'].entries()) {
    const measured = measure({ unit, loadText: (d) => (pinned[d.id] ? corpus.loadText(d) : null) });
    const units = measured.units.filter((u) => pinned[u.doc]);
    const seen = new Set(units.map((u) => u.doc));
    const empty = Object.keys(pinned).filter((id) => !seen.has(id));
    // Paragraph selection keeps 50 to 400 words, so a short post can yield none.
    if (unit === 'document' && empty.length) throw new Error('no document unit: ' + empty.join(', '));
    out.results[unit] = {
      sourcesWithoutUnits: empty,
      notScored: measured.records ? notScored(measured.records.filter((r) => pinned[r.doc])) : 'not reported by this harness',
      pooled: analyze(units, SEED + i),
      hc3: analyze(units.filter((u) => u.doc === 'hc3-en'), SEED + 10 + i),
      raid: analyze(units.filter((u) => u.doc === 'raid-en'), SEED + 20 + i),
    };
  }
  return out;
}

if (require.main === module) {
  const [name, root, file] = process.argv.slice(2);
  const out = run(name, root);
  if (file) L.writeNew(file, out); else console.log(JSON.stringify(out, null, 1));
}
module.exports = { clusterOf, analyze, tabulate, run };
