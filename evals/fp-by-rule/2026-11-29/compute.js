#!/usr/bin/env node
/**
 * Per-rule false-positive audit, 2026-11-29.
 *
 * Reads the unit dumps that `scripts/fp-measure.js --dump-units` writes and
 * computes, per detector `type`, how often it fires on human and on machine
 * units. It does not run the detector: every number comes from the dump.
 *
 * Usage (from the repo root, after `npm run corpus:fetch && npm run corpus:verify`):
 *
 *   node scripts/fp-measure.js --unit paragraph --dump-units P.jsonl --json > P.json
 *   node scripts/fp-measure.js --unit document  --dump-units D.jsonl --json > D.json
 *   node evals/fp-by-rule/2026-11-29/compute.js \
 *     --paragraph P.jsonl --paragraph-summary P.json \
 *     --document D.jsonl --document-summary D.json \
 *     --out evals/fp-by-rule/2026-11-29/results.json
 *
 * The summaries are used only as a known-answer check: per-type counts
 * computed here must equal fp-measure's own `counts` and `discrimination`.
 *
 * Dependency-free; node >= 18.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../../..');
const { wilson } = require(path.join(ROOT, 'scripts/fp-measure.js'));
const AIDetector = require(path.join(ROOT, 'detector/patterns.js'));

// Pinned identity of the measured run. A dump from any other revision,
// manifest, detector, harness, preprocessor or option set is rejected rather
// than silently summarized. fp-measure hashes the code files as checked out,
// so an LF checkout and a Windows CRLF checkout give different fingerprints
// for the same commit. Both are accepted, as a matched set; their unit
// records were compared and are byte-identical.
const EXPECTED = {
  revision: '439a24332ad4769c48d27a7c133d1b221b38d493',
  manifestHash: '2e48c475bf5f66fb600135f5603a72227b12422efca40ab8a39865240f477991',
  preprocess: 'current',
  detectorOptions: { contextMode: 'general', sourceMode: 'plain' },
};
const FINGERPRINTS = {
  lf: {
    detectorHash: '9318415b8bebbaf1c608d1954997df7b4dd8fff006da6891a265ff3d69b9b3e0',
    measurementHarnessHash: '604348aa384e471ff80b6a2a786a4a1f0425cc1d1de5393ba0b2181975276701',
    preprocessorHash: '2efa998566070c475c1d1ebe88ff4bb942389e2a2925e098bfe1fa4e1cf45747',
  },
  crlf: {
    detectorHash: '181f765f87e19c956b25f545cfebe4d595d4353d9cf405c0f7a4151f7cbae137',
    measurementHarnessHash: '4eb97228e6ac897f940cc9b0bb55e9e0c132ca5526a14b8661fb986a9602864e',
    preprocessorHash: '753709529490e2a0afa0790d2958cc404f1f262b1a283db3a516f5a0681b1b61',
  },
};

// Interval and status rules. The lift, zero-cell and status rules were written
// before the results were read; the bootstrap minimum-count rule and
// noComparison were added in review and changed no table figure.
const RULES = {
  ci: '95% Wilson score interval per class rate (scripts/fp-measure.js wilson, z = 1.96)',
  liftInterval: 'Katz log interval: exp(ln(RR) +/- 1.96 * sqrt(1/a - 1/n1 + 1/b - 1/n0))',
  minFiringsForLift: 5, // both classes need at least this many firing units
  claimCellN: 100, // corpus/README.md: no claim cell below n = 100
  zeroCell: 'no continuity correction; reported as machine-only, human-only or unobserved with Wilson intervals',
  inverted: 'Katz upper bound < 1',
  noDiscrimination: 'point lift <= 1 and interval spans 1',
  discriminating: 'Katz lower bound > 1',
  machineLeaningUnresolved: 'point lift > 1 and interval spans 1',
  bootstrap: 'paragraph unit only, and only where the Katz rule gives an interval: seeded percentile bootstrap of ln(lift), resampling source rows (doc + row id) with replacement within each class, B = 2000. Draws with a zero count in either class are dropped; the interval is withheld when more than 2.5% of draws are dropped, and the kept draws are conditional on both counts being positive',
  noComparison: 'a cut with no units in one class gives null rate and interval for that class and status no-comparison',
  multipleComparisons: 'intervals are unadjusted across all types; the #513 candidates are the planned comparisons',
};
const B = 2000;
const SEED = 20261129;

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

/** ISSUE_WEIGHTS is not exported; read it from the detector source. Missing keys score 2. */
function issueWeights() {
  const src = fs.readFileSync(path.join(ROOT, 'detector/patterns.js'), 'utf8');
  const start = src.indexOf('const ISSUE_WEIGHTS = {');
  const end = src.indexOf('\n  };', start);
  if (start < 0 || end < 0) throw new Error('ISSUE_WEIGHTS table not found');
  const weights = {};
  for (const m of src.slice(start, end).matchAll(/^\s*'?([a-z0-9-]+)'?\s*:\s*(\d+)\s*,/gm)) {
    weights[m[1]] = Number(m[2]);
  }
  return weights;
}

function loadDump(file, unit) {
  const raw = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const lines = raw.map((l) => JSON.parse(l));
  const meta = lines[0];
  if (meta.recordKind !== 'meta') throw new Error(file + ': first record is not meta');
  if (meta.unit !== unit) throw new Error(`${file}: unit is ${meta.unit}, expected ${unit}`);
  for (const [k, v] of Object.entries(EXPECTED)) {
    if (JSON.stringify(meta[k]) !== JSON.stringify(v)) {
      throw new Error(`${file}: ${k} is ${JSON.stringify(meta[k])}, expected ${JSON.stringify(v)}`);
    }
  }
  const variant = Object.keys(FINGERPRINTS).find((name) =>
    Object.entries(FINGERPRINTS[name]).every(([k, v]) => meta[k] === v));
  if (!variant) {
    throw new Error(file + ': detector, harness or preprocessor fingerprint matches neither the LF nor the CRLF checkout of the pinned revision');
  }
  const unavailable = meta.sources.filter((s) => s.status !== 'verified');
  if (unavailable.length) throw new Error(file + ': unverified sources: ' + unavailable.map((s) => s.doc).join(', '));
  // Scored units only: the same population fp-measure summarizes.
  const units = lines.slice(1).filter((r) => r.recordKind === 'unit' && r.status === 'selected' && r.score !== null)
    .map((r) => ({ ...r, typeSet: new Set(r.types), cluster: r.doc + '#' + r.rowId }));
  // Hash of the unit records alone: identical for LF and CRLF checkouts.
  return { meta, units, variant, unitRecordsSha256: sha256(raw.slice(1).join('\n')) };
}

const sourceOf = (u) => (u.doc.startsWith('cb-') ? 'maintainer-blog' : u.doc);

function katz(a, n1, b, n0) {
  const rr = (a / n1) / (b / n0);
  const se = Math.sqrt(1 / a - 1 / n1 + 1 / b - 1 / n0);
  return { lift: rr, ci: [Math.exp(Math.log(rr) - 1.96 * se), Math.exp(Math.log(rr) + 1.96 * se)] };
}

function classify(h, m) {
  const thin = h.n < RULES.claimCellN || m.n < RULES.claimCellN;
  if (h.n === 0 || m.n === 0) return { status: 'no-comparison', lift: null, ci: null, thin };
  if (h.k === 0 && m.k === 0) return { status: 'unobserved', lift: null, ci: null, thin };
  if (h.k === 0) return { status: 'machine-only', lift: null, ci: null, thin };
  if (m.k === 0) return { status: 'human-only', lift: null, ci: null, thin };
  if (h.k < RULES.minFiringsForLift || m.k < RULES.minFiringsForLift) {
    return { status: 'insufficient-n', lift: (m.k / m.n) / (h.k / h.n), ci: null, thin };
  }
  const { lift, ci } = katz(m.k, m.n, h.k, h.n);
  let status;
  if (ci[1] < 1) status = 'inverted';
  else if (ci[0] > 1) status = 'discriminating';
  else if (lift <= 1) status = 'no-discrimination';
  else status = 'machine-leaning-unresolved';
  return { status, lift, ci, thin };
}

function classRate(units, type, withSources) {
  const firing = units.filter((u) => u.typeSet.has(type));
  return {
    k: firing.length,
    n: units.length,
    rate: units.length ? firing.length / units.length : null,
    ci: units.length ? wilson(firing.length, units.length) : null,
    rows: new Set(firing.map((u) => u.cluster)).size,
    sources: new Set(firing.map(sourceOf)).size,
    // Where the firings came from: one source can carry a whole class rate.
    ...(withSources && { bySource: firing.reduce((acc, u) => ({ ...acc, [sourceOf(u)]: (acc[sourceOf(u)] || 0) + 1 }), {}) }),
  };
}

/** Machine firing rate per generating model, per type. */
function byModel(units, types) {
  const out = {};
  const machine = units.filter((u) => u.cls === 'machine');
  for (const model of [...new Set(machine.map((u) => u.doc + ':' + u.model))].sort()) {
    const sub = machine.filter((u) => u.doc + ':' + u.model === model);
    out[model] = { n: sub.length, types: {} };
    for (const t of types) {
      const k = sub.filter((u) => u.typeSet.has(t)).length;
      if (k) out[model].types[t] = { k, rate: k / sub.length, ci: wilson(k, sub.length) };
    }
  }
  return out;
}

function cut(units, types, withSources = false) {
  const human = units.filter((u) => u.cls === 'human');
  const machine = units.filter((u) => u.cls === 'machine');
  const out = { n: { human: human.length, machine: machine.length }, types: {} };
  for (const type of types) {
    const h = classRate(human, type, withSources);
    const m = classRate(machine, type, withSources);
    // Sub-cuts list only types that fired somewhere in them; the pooled cut
    // (withSources) lists every type, including unobserved ones.
    if (!withSources && h.k + m.k === 0) continue;
    out.types[type] = { human: h, machine: m, ...classify(h, m) };
  }
  return out;
}

// mulberry32: small, seeded, deterministic.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cluster bootstrap of ln(lift): resample source rows within each class. */
function bootstrap(units, types, seed) {
  const clustersOf = (cls) => {
    const map = new Map();
    for (const u of units.filter((x) => x.cls === cls)) {
      const c = map.get(u.cluster) || { n: 0, k: Object.fromEntries(types.map((t) => [t, 0])) };
      c.n++;
      for (const t of u.typeSet) if (t in c.k) c.k[t]++;
      map.set(u.cluster, c);
    }
    return [...map.values()];
  };
  const hc = clustersOf('human');
  const mc = clustersOf('machine');
  const rand = rng(seed);
  const draws = Object.fromEntries(types.map((t) => [t, []]));
  const undefinedDraws = Object.fromEntries(types.map((t) => [t, 0]));
  const draw = (cl) => {
    const tot = { n: 0, k: Object.fromEntries(types.map((t) => [t, 0])) };
    for (let i = 0; i < cl.length; i++) {
      const c = cl[Math.floor(rand() * cl.length)];
      tot.n += c.n;
      for (const t of types) tot.k[t] += c.k[t];
    }
    return tot;
  };
  for (let b = 0; b < B; b++) {
    const h = draw(hc);
    const m = draw(mc);
    for (const t of types) {
      if (h.k[t] === 0 || m.k[t] === 0) { undefinedDraws[t]++; continue; }
      draws[t].push(Math.log((m.k[t] / m.n) / (h.k[t] / h.n)));
    }
  }
  const out = { clusters: { human: hc.length, machine: mc.length }, types: {} };
  const observed = (cl, t) => cl.reduce((sum, c) => sum + c.k[t], 0);
  for (const t of types) {
    const d = draws[t].sort((x, y) => x - y);
    // The same minimum-count rule as the Katz interval applies. Beyond it, an
    // interval is reported only when no more than 2.5% of draws were
    // undefined; otherwise one tail of the distribution is missing. Kept
    // draws are conditional on both resampled counts being positive.
    const enough = observed(hc, t) >= RULES.minFiringsForLift && observed(mc, t) >= RULES.minFiringsForLift;
    const ok = enough && d.length > 0 && undefinedDraws[t] <= 0.025 * B;
    const q = (p) => Math.exp(d[Math.min(d.length - 1, Math.floor(p * d.length))]);
    out.types[t] = { undefinedDraws: undefinedDraws[t], ci: ok ? [q(0.025), q(0.975)] : null };
  }
  return out;
}

function quantiles(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
  return { n: s.length, p25: q(0.25), median: q(0.5), p75: q(0.75), atLeast200: s.filter((x) => x >= 200).length };
}

/** Known-answer check: pooled counts must match fp-measure's own summary. */
function checkAgainstSummary(name, pooled, summary) {
  if (summary.counts.human !== pooled.n.human || summary.counts.machine !== pooled.n.machine) {
    throw new Error(`${name}: unit counts differ from fp-measure summary`);
  }
  // Coverage: every type exactly once on each side, so a dropped or repeated
  // type cannot pass the check.
  const summaryTypes = summary.discrimination.map((d) => d.type);
  const ours = Object.keys(pooled.types);
  if (new Set(summaryTypes).size !== summaryTypes.length) throw new Error(`${name}: repeated type in fp-measure summary`);
  if (summaryTypes.length !== ours.length || ours.some((t) => !summaryTypes.includes(t))) {
    throw new Error(`${name}: type coverage differs from fp-measure summary`);
  }
  let checked = 0;
  for (const d of summary.discrimination) {
    const t = pooled.types[d.type];
    if (!t) throw new Error(`${name}: type ${d.type} missing`);
    const hr = t.human.k / t.human.n;
    const mr = t.machine.k / t.machine.n;
    if (![d.humanRate, d.machineRate, d.n].every(Number.isFinite)) {
      throw new Error(`${name}: ${d.type} has a missing or non-numeric value in the fp-measure summary`);
    }
    if (Math.abs(hr - d.humanRate) > 1e-12 || Math.abs(mr - d.machineRate) > 1e-12) {
      throw new Error(`${name}: ${d.type} rates differ from fp-measure summary`);
    }
    if (t.human.k + t.machine.k !== d.n) throw new Error(`${name}: ${d.type} firing count differs`);
    checked++;
  }
  return checked;
}

function analyse(unit, dumpFile, summaryFile, weights) {
  const { meta, units, variant, unitRecordsSha256 } = loadDump(dumpFile, unit);
  const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  if (summary.unit !== unit || summary.metadata?.revision !== EXPECTED.revision
    || summary.metadata?.manifestHash !== EXPECTED.manifestHash
    || JSON.stringify(summary.metadata?.detectorOptions) !== JSON.stringify(EXPECTED.detectorOptions)
    || ['detectorHash', 'measurementHarnessHash', 'preprocessorHash'].some((k) => summary.metadata?.[k] !== meta[k])) {
    throw new Error(`${summaryFile}: not the ${unit} summary of the pinned revision, manifest, options and code as the dump`);
  }
  const types = [...new Set([...Object.keys(AIDetector.TYPE_LABELS), ...units.flatMap((u) => u.types)])].sort();
  const pooled = cut(units, types, true);
  const checked = checkAgainstSummary(unit, pooled, summary);

  const bySource = {};
  for (const src of ['raid-en', 'hc3-en']) bySource[src] = cut(units.filter((u) => u.doc === src), types);

  // Sensitivity cut: one author wrote the 25 blog posts.
  const withoutMaintainerBlog = cut(units.filter((u) => sourceOf(u) !== 'maintainer-blog'), types);

  const byRegister = {};
  for (const reg of [...new Set(units.map((u) => u.register))].sort()) {
    byRegister[reg] = cut(units.filter((u) => u.register === reg), types);
  }

  // low-ttr only fires at 200 or more tokens. detectorWords approximates the
  // detector's token count; the restriction removes units that cannot fire.
  const eligible = units.filter((u) => u.detectorWords !== null && u.detectorWords >= 200);
  const lowTtrEligible = {
    pooled: cut(eligible, ['low-ttr'], true).types['low-ttr'],
    raid: cut(eligible.filter((u) => u.doc === 'raid-en'), ['low-ttr'], true).types['low-ttr'],
    hc3: cut(eligible.filter((u) => u.doc === 'hc3-en'), ['low-ttr'], true).types['low-ttr'],
  };
  const lengths = {
    human: quantiles(units.filter((u) => u.cls === 'human').map((u) => u.detectorWords)),
    machine: quantiles(units.filter((u) => u.cls === 'machine').map((u) => u.detectorWords)),
  };

  const result = {
    unit,
    // The meta line differs between LF and CRLF checkouts; the unit records do not.
    dump: { unitRecordsSha256, records: meta.accounting, revision: meta.revision },
    knownAnswerCheck: { typesMatched: checked, against: 'fp-measure --json counts and discrimination' },
    pooled,
    withoutMaintainerBlog,
    bySource,
    byRegister,
    byModel: byModel(units, types),
    lowTtrEligible,
    detectorWords: lengths,
  };
  if (unit === 'paragraph') {
    result.bootstrap = {
      pooled: bootstrap(units, types, SEED),
      'raid-en': bootstrap(units.filter((u) => u.doc === 'raid-en'), types, SEED + 1),
      'hc3-en': bootstrap(units.filter((u) => u.doc === 'hc3-en'), types, SEED + 2),
    };
  }
  return { result, meta, types, variant };
}

function main() {
  const a = args();
  const weights = issueWeights();
  const p = analyse('paragraph', a.paragraph, a['paragraph-summary'], weights);
  const d = analyse('document', a.document, a['document-summary'], weights);
  const types = [...new Set([...p.types, ...d.types])].sort();
  const missingWeights = types.filter((t) => !(t in weights));
  const out = {
    generatedBy: 'evals/fp-by-rule/2026-11-29/compute.js',
    date: '2026-11-29',
    revision: p.meta.revision,
    manifestHash: p.meta.manifestHash,
    // Either set identifies the pinned revision; see FINGERPRINTS.
    acceptedFingerprints: FINGERPRINTS,
    detectorOptions: p.meta.detectorOptions,
    sources: p.meta.sources.map((s) => ({ doc: s.doc, sha256: s.sha256, status: s.status })),
    rules: { ...RULES, bootstrapDraws: B, seed: SEED },
    weights: Object.fromEntries(types.map((t) => [t, t in weights ? weights[t] : 2])),
    weightDefaulted: missingWeights,
    weightZero: types.filter((t) => weights[t] === 0),
    paragraph: p.result,
    document: d.result,
  };
  fs.writeFileSync(a.out, JSON.stringify(out, null, 1) + '\n');
  console.log(`wrote ${a.out}: ${types.length} types; known-answer check matched ${p.result.knownAnswerCheck.typesMatched} paragraph and ${d.result.knownAnswerCheck.typesMatched} document types`);
}

if (require.main === module) main();
module.exports = { katz, classify, issueWeights, bootstrap, rng };
