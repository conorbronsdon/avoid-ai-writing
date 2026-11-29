#!/usr/bin/env node
/**
 * ELL against non-ELL firing rates, PERSUADE 2.0 slice, 2026-11-29 (#548).
 *
 * Reads the unit dumps that `scripts/fp-measure.js --dump-units` writes and
 * computes, per detector `type`, how often it fires on three human groups:
 *
 *   ell       persuade2-ell-en: US secondary-school English-language-learner essays
 *   non-ell   persuade2-nonell-en: non-ELL essays matched on prompt (and grade)
 *   existing  every other human unit in the corpus (books, the maintainer's
 *             blog, RFCs, mailing-list messages, HC3 and RAID human rows)
 *
 * It does not run the detector. The only text it reads is the verified
 * PERSUADE cache, for the pair ids that the dump does not carry.
 *
 * Usage (from the repo root, after `npm run corpus:fetch && npm run corpus:verify`):
 *
 *   node scripts/fp-measure.js --unit paragraph --dump-units P.jsonl --json > P.json
 *   node scripts/fp-measure.js --unit document  --dump-units D.jsonl --json > D.json
 *   node evals/l2-persuade/2026-11-29/compute.js \
 *     --paragraph P.jsonl --paragraph-summary P.json \
 *     --document D.jsonl --document-summary D.json \
 *     --out evals/l2-persuade/2026-11-29/results.json
 *
 * Dependency-free; node >= 18.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../../..');
const { wilson } = require(path.join(ROOT, 'scripts/fp-measure.js'));
const { readManifest, loadText, rowsFromText, sha256: hashText } = require(path.join(ROOT, 'scripts/corpus.js'));
const AIDetector = require(path.join(ROOT, 'detector/patterns.js'));

// Pinned identity of the measured run: the commit that added the slice.
const EXPECTED = {
  revision: '1b76590764e6981f9b4f41fea391d41dec827b52',
  preprocess: 'current',
  detectorOptions: { contextMode: 'general', sourceMode: 'plain' },
};

// Fixed before any PERSUADE unit was scored. Everything else is screening.
const PLANNED = {
  vocabulary: ['tier1', 'tier1-clarity', 'tier2', 'tier3', 'tier3-phrase'],
  uniformity: ['uniformity'],
  'low-ttr': ['low-ttr'],
  hedges: ['hedge-stack', 'parenthetical-hedge'],
  composite: ['score>=3', 'score>=5'],
};
const PLANNED_TYPES = new Set(Object.values(PLANNED).flat());

const RULES = {
  ci: '95% Wilson score interval per group rate (scripts/fp-measure.js wilson, z = 1.96)',
  ratio: 'rate ratio with a Katz log interval, exp(ln(RR) +/- 1.96 * sqrt(1/a - 1/n1 + 1/b - 1/n0)), only when both groups have at least 5 firing units',
  minFirings: 5,
  claimCellN: 100,
  readings: {
    'ell-higher': 'Katz lower bound > 1',
    'ell-lower': 'Katz upper bound < 1',
    'no-clear-difference': 'interval spans 1',
    'too-few-firings': 'a group has fewer than 5 firing units',
    'ell-only': 'fires on ELL units only',
    'non-ell-only': 'fires on non-ELL units only',
    unobserved: 'fires on neither arm',
  },
  paired: 'document unit only: exact two-sided McNemar test on the matched pairs (binomial on discordant pairs, p = 0.5)',
  bootstrap: 'paragraph unit only, where the Katz rule gives an interval: seeded percentile bootstrap of ln(RR), resampling essays with replacement within each arm, B = 2000; withheld when more than 2.5% of draws have a zero count',
  multipleComparisons: 'intervals and p-values are unadjusted; the planned types are listed in `planned`, the rest are screening',
  lengthBands: 'post hoc, added after the first tables were read: document-unit rates for the planned types within detector word-count bands 0-299, 300-449 and 450+',
};
const B = 2000;
const SEED = 20261129;
// Post hoc length bands (detector-visible words), document unit only.
const LENGTH_BANDS = [[0, 300], [300, 450], [450, Infinity]];
const ARMS = { 'persuade2-ell-en': 'ell', 'persuade2-nonell-en': 'non-ell' };

function args() {
  const a = process.argv.slice(2);
  const out = {};
  for (let i = 0; i < a.length; i += 2) {
    if (!a[i].startsWith('--') || a[i + 1] === undefined) throw new Error('Bad argument: ' + a[i]);
    out[a[i].slice(2)] = a[i + 1];
  }
  for (const k of ['paragraph', 'document', 'paragraph-summary', 'document-summary', 'out']) {
    if (!out[k]) throw new Error('Missing --' + k);
  }
  return out;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function loadDump(file, unit) {
  const raw = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const lines = raw.map((l) => JSON.parse(l));
  const meta = lines[0];
  if (meta.recordKind !== 'meta') throw new Error(file + ': first record is not meta');
  if (meta.unit !== unit) throw new Error(`${file}: unit is ${meta.unit}, expected ${unit}`);
  for (const [k, v] of Object.entries(EXPECTED)) {
    if (JSON.stringify(meta[k]) !== JSON.stringify(v)) throw new Error(`${file}: ${k} is ${JSON.stringify(meta[k])}, expected ${JSON.stringify(v)}`);
  }
  const manifest = readManifest();
  if (meta.manifestHash !== sha256(JSON.stringify(manifest))) throw new Error(file + ': manifest hash differs from corpus/manifest.json');
  const unverified = meta.sources.filter((s) => s.status !== 'verified');
  if (unverified.length) throw new Error(file + ': unverified sources: ' + unverified.map((s) => s.doc).join(', '));
  const records = lines.slice(1).filter((r) => r.recordKind === 'unit');
  const units = records.filter((r) => r.status === 'selected' && r.score !== null)
    .map((r) => ({ ...r, typeSet: new Set(r.types), group: ARMS[r.doc] || (r.cls === 'human' ? 'existing' : null) }))
    .filter((u) => u.group);
  return { meta, records, units, unitRecordsSha256: sha256(raw.slice(1).join('\n')) };
}

/** Pair ids live in the verified cache rows, not in the dump. */
function pairMap() {
  const manifest = readManifest();
  const pairs = new Map();
  for (const id of Object.keys(ARMS)) {
    const doc = manifest.documents.find((d) => d.id === id);
    const text = loadText(doc);
    if (text === null || hashText(text) !== doc.sha256) throw new Error(id + ': cache missing or unverified');
    for (const row of rowsFromText(doc, text)) pairs.set(id + '#' + row.id, row.paired);
  }
  return pairs;
}

function katz(a, n1, b, n0) {
  const rr = (a / n1) / (b / n0);
  const se = Math.sqrt(1 / a - 1 / n1 + 1 / b - 1 / n0);
  return { ratio: rr, ci: [Math.exp(Math.log(rr) - 1.96 * se), Math.exp(Math.log(rr) + 1.96 * se)] };
}

function cell(units, fired) {
  const k = units.filter(fired).length;
  const n = units.length;
  return { k, n, rate: n ? k / n : null, ci: n ? wilson(k, n) : null, thin: n < RULES.claimCellN };
}

function compare(x, y) {
  if (x.k === 0 && y.k === 0) return { reading: 'unobserved', ratio: null, ci: null };
  if (y.k === 0) return { reading: 'ell-only', ratio: null, ci: null };
  if (x.k === 0) return { reading: 'non-ell-only', ratio: null, ci: null };
  if (x.k < RULES.minFirings || y.k < RULES.minFirings) return { reading: 'too-few-firings', ratio: x.rate / y.rate, ci: null };
  const { ratio, ci } = katz(x.k, x.n, y.k, y.n);
  const reading = ci[0] > 1 ? 'ell-higher' : ci[1] < 1 ? 'ell-lower' : 'no-clear-difference';
  return { reading, ratio, ci };
}

/** Exact two-sided McNemar: binomial(b + c, 0.5) on the discordant pairs. */
function mcnemar(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const lo = Math.min(b, c);
  let tail = 0;
  let coef = 1; // C(n, 0)
  for (let i = 0; i <= lo; i++) {
    if (i > 0) coef = (coef * (n - i + 1)) / i;
    tail += coef;
  }
  return Math.min(1, (2 * tail) / 2 ** n);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bootstrap(ellUnits, nonUnits, fired, rand) {
  const clusters = (units) => {
    const m = new Map();
    for (const u of units) {
      const key = u.doc + '#' + u.rowId;
      const c = m.get(key) || { n: 0, k: 0 };
      c.n++;
      if (fired(u)) c.k++;
      m.set(key, c);
    }
    return [...m.values()];
  };
  const ce = clusters(ellUnits);
  const cn = clusters(nonUnits);
  const draw = (cs) => {
    let n = 0;
    let k = 0;
    for (let i = 0; i < cs.length; i++) {
      const c = cs[Math.floor(rand() * cs.length)];
      n += c.n;
      k += c.k;
    }
    return { n, k };
  };
  const logs = [];
  let dropped = 0;
  for (let i = 0; i < B; i++) {
    const e = draw(ce);
    const n = draw(cn);
    if (e.k === 0 || n.k === 0) { dropped++; continue; }
    logs.push(Math.log((e.k / e.n) / (n.k / n.n)));
  }
  if (dropped / B > 0.025) return { ci: null, dropped };
  logs.sort((a, b) => a - b);
  const q = (p) => logs[Math.min(logs.length - 1, Math.floor(p * logs.length))];
  return { ci: [Math.exp(q(0.025)), Math.exp(q(0.975))], dropped };
}

function analyse(dump, summary, unit, pairs) {
  const groups = { ell: [], 'non-ell': [], existing: [] };
  for (const u of dump.units) groups[u.group].push(u);

  // Known-answer check against fp-measure's own summary.
  const humanTotal = groups.ell.length + groups['non-ell'].length + groups.existing.length;
  if (humanTotal !== summary.counts.human) throw new Error(`${unit}: ${humanTotal} human units here, fp-measure counted ${summary.counts.human}`);
  const summaryHuman = Object.fromEntries(summary.discrimination.map((d) => [d.type, Math.round(d.humanRate * summary.counts.human)]));
  const types = Object.keys(AIDetector.TYPE_LABELS);
  for (const t of types) {
    const here = dump.units.filter((u) => u.cls === 'human' && u.typeSet.has(t)).length;
    if (here !== (summaryHuman[t] || 0)) throw new Error(`${unit}: ${t} fires on ${here} human units here, ${summaryHuman[t]} in fp-measure`);
  }

  const tests = [
    ...types.map((t) => [t, (u) => u.typeSet.has(t)]),
    ['score>=3', (u) => u.score >= 3],
    ['score>=5', (u) => u.score >= 5],
  ];
  const rand = mulberry32(SEED);
  const rows = [];
  for (const [name, fired] of tests) {
    const c = Object.fromEntries(Object.entries(groups).map(([g, us]) => [g, cell(us, fired)]));
    const row = { type: name, planned: PLANNED_TYPES.has(name), ell: c.ell, nonEll: c['non-ell'], existing: c.existing };
    row.ellVsNonEll = compare(c.ell, c['non-ell']);
    row.ellVsExisting = compare(c.ell, c.existing);
    row.nonEllVsExisting = compare(c['non-ell'], c.existing);
    if (unit === 'paragraph' && row.ellVsNonEll.ci) row.ellVsNonEll.bootstrap = bootstrap(groups.ell, groups['non-ell'], fired, rand);
    if (unit === 'document') {
      // Matched pairs: both arms carry the same pair id for each draw.
      const byPair = new Map();
      for (const u of [...groups.ell, ...groups['non-ell']]) {
        const id = pairs.get(u.doc + '#' + u.rowId);
        if (!id) throw new Error('no pair id for ' + u.doc + '#' + u.rowId);
        const p = byPair.get(id) || {};
        p[u.group] = fired(u);
        byPair.set(id, p);
      }
      let both = 0; let ellOnly = 0; let nonOnly = 0; let neither = 0; let incomplete = 0;
      for (const p of byPair.values()) {
        if (!('ell' in p) || !('non-ell' in p)) { incomplete++; continue; }
        if (p.ell && p['non-ell']) both++;
        else if (p.ell) ellOnly++;
        else if (p['non-ell']) nonOnly++;
        else neither++;
      }
      row.paired = { pairs: both + ellOnly + nonOnly + neither, incomplete, both, ellOnly, nonEllOnly: nonOnly, neither, mcnemarP: mcnemar(ellOnly, nonOnly) };
    }
    rows.push(row);
  }
  const observed = rows.filter((r) => r.planned || r.ell.k || r.nonEll.k || r.existing.k);

  const selection = {};
  for (const id of Object.keys(ARMS)) {
    const recs = dump.records.filter((r) => r.doc === id);
    const reasons = {};
    for (const r of recs.filter((x) => x.status === 'skipped')) reasons[r.reason] = (reasons[r.reason] || 0) + 1;
    selection[ARMS[id]] = {
      essays: new Set(recs.map((r) => r.rowId)).size,
      essaysWithAScoredUnit: new Set(recs.filter((r) => r.status === 'selected' && r.score !== null).map((r) => r.rowId)).size,
      scored: recs.filter((r) => r.status === 'selected' && r.score !== null).length,
      skipped: recs.filter((r) => r.status === 'skipped').length,
      reasons,
    };
  }
  // Post hoc, added after the first tables were read: ELL essays are shorter,
  // and most types get more chances to fire in a longer text. Rates within
  // detector word-count bands show how much of an arm difference length
  // alone could carry. Bands are fixed cut points, not fitted.
  let length = null;
  if (unit === 'document') {
    const median = (xs) => { const s = xs.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    length = { arms: {}, bands: LENGTH_BANDS.map(([lo, hi]) => `${lo}-${hi === Infinity ? '' : hi - 1}`), byType: {} };
    for (const g of ['ell', 'non-ell']) {
      const words = groups[g].map((u) => u.detectorWords);
      length.arms[g] = { detectorWordsMedian: median(words), atLeast200: words.filter((w) => w >= 200).length };
    }
    for (const [name, fired] of tests.filter(([n]) => PLANNED_TYPES.has(n))) {
      length.byType[name] = LENGTH_BANDS.map(([lo, hi]) => {
        const inBand = (u) => u.detectorWords >= lo && u.detectorWords < hi;
        return { ell: cell(groups.ell.filter(inBand), fired), nonEll: cell(groups['non-ell'].filter(inBand), fired) };
      });
    }
  }
  return {
    n: { ell: groups.ell.length, nonEll: groups['non-ell'].length, existing: groups.existing.length },
    selection,
    ...(length ? { length } : {}),
    rows: observed,
    unobservedTypes: rows.filter((r) => !observed.includes(r)).map((r) => r.type),
  };
}

function main() {
  const a = args();
  const pairs = pairMap();
  const out = { generated_by: 'evals/l2-persuade/2026-11-29/compute.js', rules: RULES, planned: PLANNED, seed: SEED };
  for (const unit of ['paragraph', 'document']) {
    const dump = loadDump(a[unit], unit);
    const summary = JSON.parse(fs.readFileSync(a[unit + '-summary'], 'utf8'));
    if (summary.unit !== unit) throw new Error(`${unit} summary has unit ${summary.unit}`);
    out[unit] = {
      run: {
        revision: dump.meta.revision, manifestHash: dump.meta.manifestHash, detectorHash: dump.meta.detectorHash,
        measurementHarnessHash: dump.meta.measurementHarnessHash, preprocessorHash: dump.meta.preprocessorHash,
        unitRecordsSha256: dump.unitRecordsSha256,
      },
      ...analyse(dump, summary, unit, pairs),
    };
  }
  fs.writeFileSync(a.out, JSON.stringify(out, null, 2) + '\n');
  console.log('wrote ' + a.out);
}

if (require.main === module) main();

module.exports = { mcnemar, katz, compare };
