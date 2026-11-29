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

// Pinned identity of the measured inputs, not of a commit, so the dumps can
// be regenerated at any revision whose corpus, detector and harness are the
// ones measured. fp-measure hashes code files as checked out, so an LF and a
// Windows CRLF checkout give different code fingerprints; both are accepted
// as a matched set. The unit-record hashes pin every scored decision and are
// the same for both checkouts.
const EXPECTED = {
  manifestHash: '908889d289dda896ba0d47fa16ee07c8e1695b5e6596103c5cf02abbc1fbcfa1',
  preprocess: 'current',
  detectorOptions: { contextMode: 'general', sourceMode: 'plain' },
};
const FINGERPRINTS = {
  lf: {
    detectorHash: 'dad08b8026cee9f60c8e7ea142fa2472ecce1e8a87a79806b47b38b26b2488fc',
    measurementHarnessHash: '604348aa384e471ff80b6a2a786a4a1f0425cc1d1de5393ba0b2181975276701',
    preprocessorHash: '2efa998566070c475c1d1ebe88ff4bb942389e2a2925e098bfe1fa4e1cf45747',
  },
  crlf: {
    detectorHash: 'd75a2d9e83bdf3ee53e9c7cd33fe752ca85842e0908c88d9a4fba2001c096a97',
    measurementHarnessHash: '4eb97228e6ac897f940cc9b0bb55e9e0c132ca5526a14b8661fb986a9602864e',
    preprocessorHash: '753709529490e2a0afa0790d2958cc404f1f262b1a283db3a516f5a0681b1b61',
  },
};
const MEASURED_AT = 'be1783ec135adc3d6454301c0b888e30910f3b0d';
const UNIT_RECORDS = {
  paragraph: '36fe32b3e39fc37dc618047f572732b1726f48fa781d037f3d44bec493783ae5',
  document: '21f01a9a7d869cddb785ea2357507f0b800efa0f720afc89ebc72c879778d444',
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
  ci: '95% Wilson score interval per group rate (scripts/fp-measure.js wilson, z = 1.96). Nominal: it treats units as independent, which paragraphs within one essay are not, and it ignores the pairing',
  ratio: 'rate ratio with a Katz log interval, exp(ln(RR) +/- 1.96 * sqrt(1/a - 1/n1 + 1/b - 1/n0)), only when both groups have at least 5 firing units. Nominal, as for ci',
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
  bootstrap: 'paragraph unit only, where the Katz rule gives an interval: seeded percentile bootstrap of ln(RR) that resamples matched pairs with replacement within each prompt, carrying both essays paragraphs, B = 2000. Draws with a zero count in either arm are dropped, so kept draws are conditional on both counts being positive; the interval is withheld when more than 2.5% of draws are dropped. Revised in review from an independent per-arm essay bootstrap',
  multipleComparisons: 'intervals and p-values are unadjusted; the planned types are listed in `planned`, the rest are screening',
  planning: 'issue #548 named tier1, uniformity and low-ttr; the task brief for this PR added the vocabulary tiers and hedges; the author added the composite thresholds. The author reports fixing the list before any PERSUADE unit was scored; no dated record of it predates the measured run',
  lengthBands: 'post hoc, added after the first tables were read: document-unit counts for the planned types within detector word-count bands 0-299, 300-449 and 450+. Descriptive only; they do not isolate length',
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
  const variant = Object.keys(FINGERPRINTS).find((name) =>
    Object.entries(FINGERPRINTS[name]).every(([k, v]) => meta[k] === v));
  if (!variant) throw new Error(file + ': detector, harness or preprocessor fingerprint matches neither the LF nor the CRLF checkout of the measured code');
  const manifest = readManifest();
  if (meta.manifestHash !== sha256(JSON.stringify(manifest))) throw new Error(file + ': manifest hash differs from corpus/manifest.json');
  const unverified = meta.sources.filter((s) => s.status !== 'verified');
  if (unverified.length) throw new Error(file + ': unverified sources: ' + unverified.map((s) => s.doc).join(', '));
  const unitRecordsSha256 = sha256(raw.slice(1).join('\n'));
  if (unitRecordsSha256 !== UNIT_RECORDS[unit]) throw new Error(`${file}: unit records hash ${unitRecordsSha256}, expected ${UNIT_RECORDS[unit]}`);
  const records = lines.slice(1).filter((r) => r.recordKind === 'unit');
  const units = records.filter((r) => r.status === 'selected' && r.score !== null)
    .map((r) => ({ ...r, typeSet: new Set(r.types), group: ARMS[r.doc] || (r.cls === 'human' ? 'existing' : null) }))
    .filter((u) => u.group);
  return { meta, records, units, unitRecordsSha256, variant };
}

/** Pair ids and prompts live in the verified cache rows, not in the dump. */
function pairMap() {
  const manifest = readManifest();
  const pairs = new Map(); // "doc#rowId" -> { pair, prompt }
  for (const id of Object.keys(ARMS)) {
    const doc = manifest.documents.find((d) => d.id === id);
    const text = loadText(doc);
    if (text === null || hashText(text) !== doc.sha256) throw new Error(id + ': cache missing or unverified');
    for (const row of rowsFromText(doc, text)) pairs.set(id + '#' + row.id, { pair: row.paired, prompt: row.domain });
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

/**
 * Paragraph-unit bootstrap that keeps the matched design: resample pairs with
 * replacement within each prompt, carrying both essays' paragraphs, and
 * recompute the paragraph-level rate ratio. An essay with no scored paragraph
 * contributes nothing to its arm but its pair still counts in its prompt.
 */
function bootstrap(ellUnits, nonUnits, fired, rand, pairs) {
  const strata = new Map(); // prompt -> Map(pair -> { ell: {n,k}, non: {n,k} })
  const slot = (pair, prompt) => {
    if (!strata.has(prompt)) strata.set(prompt, new Map());
    const byPair = strata.get(prompt);
    if (!byPair.has(pair)) byPair.set(pair, { ell: { n: 0, k: 0 }, non: { n: 0, k: 0 } });
    return byPair.get(pair);
  };
  for (const { pair, prompt } of pairs.values()) slot(pair, prompt);
  for (const [units, side] of [[ellUnits, 'ell'], [nonUnits, 'non']]) {
    for (const u of units) {
      const { pair, prompt } = pairs.get(u.doc + '#' + u.rowId);
      const c = slot(pair, prompt)[side];
      c.n++;
      if (fired(u)) c.k++;
    }
  }
  const lists = [...strata.keys()].sort()
    .map((k) => [...strata.get(k).entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v));
  const logs = [];
  let dropped = 0;
  for (let i = 0; i < B; i++) {
    let en = 0; let ek = 0; let nn = 0; let nk = 0;
    for (const list of lists) {
      for (let j = 0; j < list.length; j++) {
        const p = list[Math.floor(rand() * list.length)];
        en += p.ell.n; ek += p.ell.k; nn += p.non.n; nk += p.non.k;
      }
    }
    if (ek === 0 || nk === 0) { dropped++; continue; }
    logs.push(Math.log((ek / en) / (nk / nn)));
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
  for (const t of [3, 5]) {
    const here = dump.units.filter((u) => u.cls === 'human' && u.score >= t).length;
    if (here !== summary.overall[t].fpr.flagged) throw new Error(`${unit}: ${here} human units score >= ${t} here, ${summary.overall[t].fpr.flagged} in fp-measure`);
  }

  // Every cached pair must have exactly one scored essay in each arm at
  // document level, and no scored PERSUADE unit may lack a pair.
  if (unit === 'document') {
    const seen = new Map();
    for (const { pair } of pairs.values()) seen.set(pair, { ell: 0, 'non-ell': 0 });
    for (const u of [...groups.ell, ...groups['non-ell']]) {
      const entry = pairs.get(u.doc + '#' + u.rowId);
      if (!entry) throw new Error('no pair id for ' + u.doc + '#' + u.rowId);
      seen.get(entry.pair)[u.group]++;
    }
    const bad = [...seen.entries()].filter(([, c]) => c.ell !== 1 || c['non-ell'] !== 1);
    if (bad.length) throw new Error(`document: ${bad.length} pairs lack exactly one scored essay per arm, e.g. ${bad[0][0]}`);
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
    if (unit === 'paragraph' && row.ellVsNonEll.ci) row.ellVsNonEll.bootstrap = bootstrap(groups.ell, groups['non-ell'], fired, rand, pairs);
    if (unit === 'document') {
      // Matched pairs: both arms carry the same pair id for each draw.
      const byPair = new Map();
      for (const u of [...groups.ell, ...groups['non-ell']]) {
        const id = pairs.get(u.doc + '#' + u.rowId)?.pair;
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
      if (incomplete) throw new Error(`${name}: ${incomplete} pairs lack a scored essay in one arm`);
      row.paired = { pairs: both + ellOnly + nonOnly + neither, both, ellOnly, nonEllOnly: nonOnly, neither, mcnemarP: mcnemar(ellOnly, nonOnly) };
      if (row.planned) {
        const byPrompt = {};
        for (const u of [...groups.ell, ...groups['non-ell']]) {
          if (!fired(u)) continue;
          const prompt = pairs.get(u.doc + '#' + u.rowId).prompt;
          const c = (byPrompt[prompt] ||= { ell: 0, nonEll: 0 });
          c[u.group === 'ell' ? 'ell' : 'nonEll']++;
        }
        row.byPrompt = byPrompt;
      }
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
  // Post hoc, added after the first tables were read: ELL essays are shorter.
  // Counts within broad detector word-count bands are a descriptive view of
  // the arms at similar lengths; they do not isolate length, and the bands
  // do not follow any rule's own eligibility threshold. Fixed cut points.
  let length = null;
  if (unit === 'document') {
    const median = (xs) => { const s = xs.slice().sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
    length = { arms: {}, bands: LENGTH_BANDS.map(([lo, hi]) => `${lo}-${hi === Infinity ? '' : hi - 1}`), byType: {} };
    for (const g of ['ell', 'non-ell']) {
      const words = groups[g].map((u) => u.detectorWords);
      length.arms[g] = { detectorWordsMedian: median(words) };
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
      // Only pinned values, so a rerun at another revision with the same
      // inputs writes identical bytes. MEASURED_AT is where the report's
      // dumps were made; the code fingerprints are in FINGERPRINTS.
      run: { measuredAt: MEASURED_AT, manifestHash: dump.meta.manifestHash, unitRecordsSha256: dump.unitRecordsSha256 },
      ...analyse(dump, summary, unit, pairs),
    };
  }
  fs.writeFileSync(a.out, JSON.stringify(out, null, 2) + '\n');
  console.log('wrote ' + a.out);
}

if (require.main === module) main();

module.exports = { mcnemar, katz, compare };
