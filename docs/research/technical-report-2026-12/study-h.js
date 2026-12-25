// Study H, step 2: paired intervals from the per-document counts.
// Usage: HAPE_DIR=/cache node study-h.js <primary|terms|published|types> [out.json]
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib.js');
const { CLASSES, PROXIES } = require('./study-h-extract.js');
const DRAWS = { counts: 10000, ranks: 2000 };
const SEED = 20261222;
const PRIMARY_LEVEL = 1 - 0.05 / 4;
const MODELS = Object.keys(CLASSES).filter((c) => c !== 'human');

/** Put every class in the human file's ID order. A missing or repeated ID stops the run. */
function align(classes) {
  const ids = classes.human.map((d) => d.id);
  const at = new Map(ids.map((id, i) => [id, i]));
  if (at.size !== ids.length) throw new Error('repeated ID in human');
  const out = {};
  for (const [cls, docs] of Object.entries(classes)) {
    const slots = new Array(ids.length);
    for (const d of docs) {
      const i = at.get(d.id);
      if (i === undefined || slots[i]) throw new Error('unpaired or repeated ID in ' + cls);
      slots[i] = d;
    }
    if (docs.length !== ids.length) throw new Error('unpaired documents in ' + cls);
    out[cls] = slots;
  }
  return out;
}

const sparse = (docs, f) => {
  const idx = []; const val = [];
  docs.forEach((d, i) => { const v = f(d); if (v) { idx.push(i); val.push(v); } });
  return { idx: Int32Array.from(idx), val: Float64Array.from(val) };
};
const dot = (col, w) => { let s = 0; for (let i = 0; i < col.idx.length; i++) s += col.val[i] * w[col.idx[i]]; return s; };
const drawWeights = (n, rand) => { const w = new Uint16Array(n); for (let i = 0; i < n; i++) w[Math.floor(rand() * n)]++; return w; };

/** Verdict on a stated ratio range, from the interval alone. */
function rangeVerdict([lo, hi], a = 5, b = 20) {
  if (hi < a) return 'below';
  if (lo > b) return 'above';
  return lo >= a && hi <= b ? 'inside' : 'unresolved';
}
const oneVerdict = ([lo, hi]) => (lo > 1 ? 'higher in model' : hi < 1 ? 'lower in model' : 'includes 1');

/** measures: [{name, num, den}] where den null means a share of the sampled documents. */
function countIntervals(data, measures, draws, seed) {
  const n = data.human.length;
  const cols = {}; const dens = {};
  const denFns = [...new Set(measures.map((m) => m.den))];
  for (const cls of Object.keys(data)) {
    cols[cls] = measures.map((m) => ({ num: sparse(data[cls], m.num), den: denFns.indexOf(m.den) }));
    dens[cls] = denFns.map((f) => sparse(data[cls], f));
  }
  // Each distinct denominator is summed once per draw.
  const rate = (cls, w) => { const d = dens[cls].map((c) => dot(c, w)); return cols[cls].map((c) => dot(c.num, w) / d[c.den]); };
  const ones = new Uint16Array(n).fill(1);
  const point = Object.fromEntries(Object.keys(data).map((c) => [c, rate(c, ones)]));
  const hits = Object.fromEntries(Object.keys(data).map((c) => [c, cols[c].map((x) => dot(x.num, ones))]));
  const rand = L.rng(seed);
  const models = Object.keys(data).filter((c) => c !== 'human');
  const store = Object.fromEntries(models.map((m) => [m, measures.map(() => ({ diff: new Float64Array(draws), ratio: new Float64Array(draws) }))]));
  for (let b = 0; b < draws; b++) {
    const w = drawWeights(n, rand);
    const h = rate('human', w);
    for (const m of models) rate(m, w).forEach((r, j) => { store[m][j].diff[b] = r - h[j]; store[m][j].ratio[b] = r / h[j]; });
  }
  const out = {};
  for (const m of models) {
    out[m] = Object.fromEntries(measures.map((x, j) => {
      const s = store[m][j]; const scale = x.scale || 1; const digits = x.digits ?? 4;
      const status = L.ratioStatus(hits[m][j], hits.human[j]);
      const ci = (level) => (status ? null : L.ratioInterval([...s.ratio], level).ci);
      const r = {
        humanCount: hits.human[j], modelCount: hits[m][j],
        human: L.round(point.human[j] * scale, digits), model: L.round(point[m][j] * scale, digits),
        difference: L.round((point[m][j] - point.human[j]) * scale, digits),
        difference95: hits[m][j] || hits.human[j] ? L.roundAll(L.interval(s.diff).map((v) => v * scale), digits) : null,
        ratio: hits[m][j] && hits.human[j] ? L.round(point[m][j] / point.human[j], 3) : null, status, ratio95: L.roundAll(ci(0.95), 3),
      };
      if (x.primary) {
        const wide = ci(PRIMARY_LEVEL);
        r.ratio9875 = L.roundAll(wide, 3);
        r.versusOne = wide ? oneVerdict(wide) : 'no interval';
        if (x.primary === 'range') r.versus5to20 = wide ? rangeVerdict(wide) : 'no interval';
      }
      return [x.name, r];
    }));
  }
  return out;
}

/** Weighted order statistics with the published conventions: element at floor(p * n). */
function ranked(docs, f) {
  const items = docs.map((d, i) => [f(d), i]).filter(([v]) => v !== null).sort((a, b) => a[0] - b[0]);
  return { v: Float64Array.from(items, (x) => x[0]), i: Int32Array.from(items, (x) => x[1]) };
}
function weightedQuantile(r, w, p) {
  let n = 0;
  for (let k = 0; k < r.i.length; k++) n += w[r.i[k]];
  const target = Math.min(n - 1, Math.floor(p * n));
  let c = 0;
  for (let k = 0; k < r.i.length; k++) { c += w[r.i[k]]; if (c > target) return r.v[k]; }
  throw new Error('empty draw');
}
/** P(model > human) + half ties, over all cross pairs, under the draw's weights. */
function weightedAuc(m, h, w) {
  let a = 0; let b = 0; let below = 0; let u = 0; let nm = 0;
  while (a < m.i.length || b < h.i.length) {
    const v = Math.min(a < m.i.length ? m.v[a] : Infinity, b < h.i.length ? h.v[b] : Infinity);
    let x = 0; let y = 0;
    while (a < m.i.length && m.v[a] === v) x += w[m.i[a++]];
    while (b < h.i.length && h.v[b] === v) y += w[h.i[b++]];
    u += x * (below + y / 2); below += y; nm += x;
  }
  return u / (nm * below);
}

const REGISTERS = ['acad', 'blog', 'fic', 'news', 'spok', 'tvm'];
const per100 = (d) => d.raw / Math.max(1, d.detectorWords);

function rankIntervals(data, draws, seed) {
  const n = data.human.length;
  const fields = { cv: (d) => d.cv, ttr: (d) => d.ttr, score: (d) => d.score, any: (d) => +(d.raw > 0), per100 };
  const R = {};
  for (const cls of Object.keys(data)) {
    R[cls] = Object.fromEntries(Object.entries(fields).map(([k, f]) => [k, ranked(data[cls], f)]));
    for (const reg of REGISTERS) R[cls]['score:' + reg] = ranked(data[cls], (d) => (d.register === reg ? d.score : null));
  }
  const stats = (w) => {
    const o = {};
    for (const cls of Object.keys(data)) {
      for (const p of [0.25, 0.5, 0.75]) { o[`${cls}|cv p${p}`] = weightedQuantile(R[cls].cv, w, p); }
      for (const p of [0.05, 0.25, 0.5, 0.75]) { o[`${cls}|ttr200 p${p}`] = weightedQuantile(R[cls].ttr, w, p); }
      let all = 0; let mid = 0; let low = 0;
      R[cls].ttr.i.forEach((i, k) => { const v = R[cls].ttr.v[k]; all += w[i]; if (v >= 0.5 && v <= 0.65) mid += w[i]; if (v < 0.4) low += w[i]; });
      o[`${cls}|ttr200 share 0.50-0.65`] = mid / all; o[`${cls}|ttr200 share below 0.40`] = low / all;
      if (cls === 'human') continue;
      o[`${cls}|auc cv, lower in model`] = 1 - weightedAuc(R[cls].cv, R.human.cv, w);
      o[`${cls}|auc ttr200, lower in model`] = 1 - weightedAuc(R[cls].ttr, R.human.ttr, w);
      o[`${cls}|auc score`] = weightedAuc(R[cls].score, R.human.score, w);
      o[`${cls}|auc any finding`] = weightedAuc(R[cls].any, R.human.any, w);
      o[`${cls}|auc per 100 words`] = weightedAuc(R[cls].per100, R.human.per100, w);
      for (const reg of REGISTERS) if (R[cls]['score:' + reg].i.length) o[`${cls}|auc score ${reg}`] = weightedAuc(R[cls]['score:' + reg], R.human['score:' + reg], w);
      let hi = 0; let tie = 0;
      for (let i = 0; i < n; i++) { const d = data[cls][i].score - data.human[i].score; if (d > 0) hi += w[i]; else if (d === 0) tie += w[i]; }
      o[`${cls}|pair share, model scores higher`] = hi / n; o[`${cls}|pair share, tie`] = tie / n;
    }
    return o;
  };
  const point = stats(new Uint16Array(n).fill(1));
  const rand = L.rng(seed);
  const kept = Object.fromEntries(Object.keys(point).map((k) => [k, new Float64Array(draws)]));
  for (let b = 0; b < draws; b++) { const s = stats(drawWeights(n, rand)); for (const k of Object.keys(kept)) kept[k][b] = s[k]; }
  return Object.fromEntries(Object.keys(point).map((k) => [k, { value: L.round(point[k], 5), ci95: L.roundAll(L.interval(kept[k]), 5) }]));
}

/** Point values only; the single draw is discarded. */
const rankOnce = (raw) => rankIntervals(align(raw), 1, 1);

/** Every published value must reappear at its published rounding. */
function requirePublished(h5, words, claims, score) {
  const bad = [];
  const eq = (name, got, want, digits) => { if (want !== null && Math.abs(got - want) > 0.5 * 10 ** -digits + 1e-9) bad.push(`${name}: ${got} against ${want}`); };
  const alias = { human: 'human', 'gpt-4o': 'gpt-4o', 'gpt-4o-mini': 'gpt-4o-mini', 'llama-3-70B-Instruct': 'llama-70B-I', 'llama-3-8B-Instruct': 'llama-8B-I' };
  for (const [cls, a] of Object.entries(alias)) {
    const c = claims[a]; const r = (k) => h5.ranks[`${cls}|${k}`].value;
    if (words[cls] !== c.words) bad.push(`${cls} words`);
    for (const p of PROXIES) eq(`${cls} ${p}`, h5.rates[cls][p], c.perMillionWords[p], 1);
    eq(cls + ' cv p25', r('cv p0.25'), c.sentenceLengthCV.p25, 3); eq(cls + ' cv p50', r('cv p0.5'), c.sentenceLengthCV.p50, 3); eq(cls + ' cv p75', r('cv p0.75'), c.sentenceLengthCV.p75, 3);
    for (const [p, k] of [[0.05, 'p5'], [0.25, 'p25'], [0.5, 'p50'], [0.75, 'p75']]) eq(`${cls} ttr ${k}`, r('ttr200 p' + p), c.ttr200[k], 3);
    eq(cls + ' ttr mid', r('ttr200 share 0.50-0.65'), c.ttr200.shareInside050_065, 3); eq(cls + ' ttr low', r('ttr200 share below 0.40'), c.ttr200.shareBelow040, 4);
    if (cls === 'human') continue;
    eq(cls + ' auc cv', r('auc cv, lower in model'), c.aucClaimDirection.cvLowerInMachine, 3); eq(cls + ' auc ttr', r('auc ttr200, lower in model'), c.aucClaimDirection.ttrLowerInMachine, 3);
    const s = score.classes[cls];
    eq(cls + ' auc score', r('auc score'), s.auc.score, 3); eq(cls + ' auc any', r('auc any finding'), s.auc.anyFinding, 3); eq(cls + ' auc per100', r('auc per 100 words'), s.auc.per100Words, 3);
    eq(cls + ' higher', r('pair share, model scores higher'), s.paired.machineHigher, 3); eq(cls + ' tie', r('pair share, tie'), s.paired.tie, 3);
    for (const reg of REGISTERS) eq(`${cls} auc ${reg}`, r('auc score ' + reg), s.aucByRegister[reg], 3);
    eq(cls + ' tpr', h5.flag3[cls], s.flagAboveHumanP95.tpr, 3); eq(cls + ' fpr', h5.flag3.human, s.flagAboveHumanP95.fpr, 3);
  }
  if (bad.length) throw new Error(`${bad.length} published values not reproduced: ` + bad.slice(0, 5).join('; '));
}

/** The published values requirePublished leaves out: score spread, eligible counts and medians by register. */
function requireDescriptives(data, claims, score) {
  const bad = [];
  const at = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const eq = (name, got, want, digits) => { if (!(Math.abs(got - want) <= 0.5 * 10 ** -digits + 1e-9)) bad.push(`${name}: ${got} against ${want}`); };
  const alias = { human: 'human', 'gpt-4o': 'gpt-4o', 'gpt-4o-mini': 'gpt-4o-mini', 'llama-3-70B-Instruct': 'llama-70B-I', 'llama-3-8B-Instruct': 'llama-8B-I' };
  const have = (cls, k, reg) => data[cls].filter((d) => d[k] !== null && (!reg || d.register === reg)).map((d) => d[k]);
  eq('human p95', at(data.human.map((d) => d.score), 0.95), score.humanP95, 0);
  for (const [cls, a] of Object.entries(alias)) {
    const c = claims[a]; const s = score.classes[cls]; const v = data[cls].map((d) => d.score);
    const share = (f) => v.filter(f).length / v.length;
    eq(cls + ' cv n', have(cls, 'cv').length, c.sentenceLengthCV.n, 0); eq(cls + ' ttr n', have(cls, 'ttr').length, c.ttr200.n, 0);
    eq(cls + ' documents', v.length, s.documents, 0); eq(cls + ' max', at(v, 1), s.max, 0);
    eq(cls + ' zero', share((x) => !x), s.zeroShare, 3); eq(cls + ' above 15', share((x) => x > 15), s.shareAbove15, 4);
    for (const [k, p] of [['p50', 0.5], ['p90', 0.9], ['p99', 0.99]]) eq(`${cls} score ${k}`, at(v, p), s[k], 0);
    eq(cls + ' median words', at(data[cls].map((d) => d.detectorWords), 0.5), s.medianWords, 0);
    if (cls === 'human') continue;
    for (const [k, table] of [['cv', c.cvMedianByRegister], ['ttr', c.ttrMedianByRegister]]) {
      for (const [reg, pair] of Object.entries(table)) ['human', cls].forEach((x, i) => eq(`${cls} ${k} ${reg} ${i}`, at(have(x, k, reg), 0.5), pair[i], 3));
    }
  }
  if (bad.length) throw new Error(`${bad.length} published values not reproduced: ` + bad.slice(0, 5).join('; '));
}

const one = () => 1;
const words = (d) => d.words;
function measuresFor(rows) {
  return {
    primary: [
      { name: 'H1 documents with a detector tier1 finding', num: (d) => +d.types.includes('tier1'), den: one, primary: 'one' },
      { name: 'H2 Tier 1A tokens per million words', num: (d) => d.literal.reduce((a, b) => a + b, 0), den: words, scale: 1e6, digits: 2, primary: 'range' },
      { name: 'documents with any literal Tier 1A row', num: (d) => +d.literal.some(Boolean), den: one },
    ],
    registers: REGISTERS.map((reg) => ({ name: reg, num: (d) => +(d.register === reg && d.types.includes('tier1')), den: (d) => +(d.register === reg) })),
    terms: rows.map((name, i) => ({ name, num: (d) => d.literal[i], den: words, scale: 1e6, digits: 2 })),
    published: PROXIES.map((name, i) => ({ name, num: (d) => d.proxies[i], den: words, scale: 1e6, digits: 2 }))
      .concat([{ name: 'score at 3 or above', num: (d) => +(d.score >= 3), den: one }, { name: 'any finding', num: (d) => +(d.types.length > 0), den: one }]),
  };
}

/** Rows whose difference interval reaches 0 or below in at least two models. */
function weakTerms(terms, models) {
  const names = Object.keys(terms[models[0]]);
  return names.map((name) => ({ name, models: models.filter((m) => { const ci = terms[m][name].difference95; return !ci || ci[0] <= 0; }) })).filter((t) => t.models.length >= 2);
}

function humanAlerts(docs) {
  const out = {};
  const groups = { all: docs, ...Object.fromEntries(REGISTERS.map((r) => [r, docs.filter((d) => d.register === r)])) };
  for (const [reg, list] of Object.entries(groups)) {
    if (!list.length) continue;
    const line = (k) => ({ documents: k, rate: L.round(k / list.length), wilson: L.roundAll(L.wilson(k, list.length)) });
    const types = [...new Set(docs.flatMap((d) => d.types))].sort();
    out[reg] = { n: list.length, anyFinding: line(list.filter((d) => d.types.length).length), byType: Object.fromEntries(types.map((t) => [t, line(list.filter((d) => d.types.includes(t)).length)])) };
  }
  return out;
}

/** Declined documents count as no finding. This gives H1 again with their pairs left out. */
function withoutDeclined(data) {
  const drop = new Set(Object.values(data).flatMap((docs) => docs.flatMap((d, i) => (d.declined ? [i] : []))));
  const share1 = (docs) => { const kept = docs.filter((_, i) => !drop.has(i)); return kept.filter((d) => d.types.includes('tier1')).length / kept.length; };
  const ids = Object.fromEntries(Object.entries(data).map(([c, docs]) => [c, docs.filter((d) => d.declined).map((d) => d.id)]));
  return { ids, pairsLeftOut: drop.size, h1Ratio: Object.fromEntries(Object.keys(data).filter((c) => c !== 'human').map((c) => [c, L.round(share1(data[c]) / share1(data.human), 3)])) };
}

/** Not in the plan (see its Deviations): documents on which each detector type fires, every class. */
const typeMeasures = (data) => [...new Set(Object.values(data).flatMap((docs) => docs.flatMap((d) => d.types)))].sort()
  .map((name) => ({ name, num: (d) => +d.types.includes(name), den: one }));

/** Characters present in each class, and human alerts with the em-dash rule set aside. */
function sourceLimits(data) {
  const total = (docs, i) => docs.reduce((a, d) => a + d.encoding[i], 0);
  const human = data.human; const other = human.filter((d) => d.types.some((t) => t !== 'em-dash')).length;
  return {
    characters: Object.fromEntries(Object.entries(data).map(([c, docs]) => [c, { nonAscii: total(docs, 0), lineBreaks: total(docs, 1), emDash: total(docs, 2), doubleHyphen: total(docs, 3) }])),
    humanAlertsWithoutEmDash: { documents: other, rate: L.round(other / human.length), wilson: L.roundAll(L.wilson(other, human.length)) },
  };
}

const PARTS = {
  primary: (data, M, draws, seed) => ({ primary: countIntervals(data, M.primary, draws.counts, seed), byRegister: countIntervals(data, M.registers, draws.counts, seed + 1), humanAlerts: humanAlerts(data.human), declined: withoutDeclined(data) }),
  terms: (data, M, draws, seed) => { const terms = countIntervals(data, M.terms, draws.counts, seed + 2); return { terms, weakTerms: weakTerms(terms, Object.keys(terms)) }; },
  published: (data, M, draws, seed) => ({ published: countIntervals(data, M.published, draws.counts, seed + 3), ranks: rankIntervals(data, draws.ranks, seed + 4) }),
  types: (data, M, draws, seed) => ({ postHoc: true, limits: sourceLimits(data), types: countIntervals(data, typeMeasures(data), draws.counts, seed + 5) }),
};
const analyze = (part, raw, rows, draws = DRAWS, seed = SEED) => PARTS[part](align(raw), measuresFor(rows), draws, seed);

function main(part, file) {
  if (!PARTS[part]) throw new Error('part must be one of ' + Object.keys(PARTS).join(', '));
  const dir = process.env.HAPE_DIR || path.resolve(__dirname, '../../../corpus/cache/hape');
  const raw = {}; let rows; let pins;
  for (const cls of Object.keys(CLASSES)) {
    const f = JSON.parse(fs.readFileSync(path.join(dir, cls + '.counts.json'), 'utf8'));
    if (f.cls !== cls || (pins && JSON.stringify(pins) !== JSON.stringify(f.pins))) throw new Error('mixed count files');
    rows = f.rows; pins = f.pins; raw[cls] = f.docs;
  }
  const sum = (docs, f) => docs.reduce((a, d) => a + f(d), 0);
  const total = Object.fromEntries(Object.entries(raw).map(([c, docs]) => [c, sum(docs, words)]));
  const checks = {
    rates: Object.fromEntries(Object.entries(raw).map(([c, docs]) => [c, Object.fromEntries(PROXIES.map((p, i) => [p, sum(docs, (d) => d.proxies[i]) / total[c] * 1e6]))])),
    flag3: Object.fromEntries(Object.entries(raw).map(([c, docs]) => [c, sum(docs, (d) => +(d.score >= 3)) / docs.length])),
    ranks: rankOnce(raw),
  };
  const published = [require('../hape-2026-11/results-2026-11-03.json'), require('../score-range-70/results-hape.json')];
  requirePublished(checks, total, ...published);
  requireDescriptives(raw, ...published);
  const out = { study: 'H', part, pins, draws: DRAWS, seed: SEED, documents: raw.human.length, words: total, publishedValuesReproduced: true, ...analyze(part, raw, rows) };
  if (file) L.writeNew(file, out); else console.log(JSON.stringify(out, null, 1));
}

if (require.main === module) main(...process.argv.slice(2));
module.exports = { align, analyze, countIntervals, rangeVerdict, oneVerdict, weightedAuc, weightedQuantile, ranked, requirePublished, requireDescriptives, rankOnce, weakTerms, typeMeasures, withoutDeclined, sourceLimits, MODELS };
