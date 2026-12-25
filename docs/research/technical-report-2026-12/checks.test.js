// Each check here must be able to fail. Known-bad inputs come first in every group.
// Usage: node docs/research/technical-report-2026-12/checks.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const L = require('./lib.js');
const l = require('./study-l.js');
const g = require('./study-g.js');
const e = require('./study-h-extract.js');
const h = require('./study-h.js');
const REPO = path.resolve(__dirname, '../../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-report-'));
let failed = 0; let skipped = 0;
function test(name, fn) {
  try { const r = fn(); if (r === 'skip') { skipped++; console.log('SKIP', name); } else console.log('ok  ', name); }
  catch (err) { failed++; console.log('FAIL', name, '\n    ', err.message); }
}

test('lib: impossible counts and overwrites are refused', () => {
  assert.throws(() => L.wilson(5, 4), /bad count/);
  assert.throws(() => L.wilson(0, 0), /bad count/);
  const f = path.join(tmp, 'frozen.json');
  L.writeNew(f, { a: 1 });
  assert.throws(() => L.writeNew(f, { a: 2 }), /EEXIST/);
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).a, 1);
});
test('lib: a changed file fails its blob pin, and CRLF does not', () => {
  const src = path.join(REPO, 'detector/patterns.js');
  const want = execFileSync('git', ['rev-parse', 'HEAD:detector/patterns.js'], { cwd: REPO }).toString().trim();
  L.requireBlob(src, want);
  const text = fs.readFileSync(src, 'utf8').replace(/\r\n/g, '\n');
  const crlf = path.join(tmp, 'crlf.js'); fs.writeFileSync(crlf, text.replace(/\n/g, '\r\n')); L.requireBlob(crlf, want);
  const bad = path.join(tmp, 'bad.js'); fs.writeFileSync(bad, text + '\n// x'); assert.throws(() => L.requireBlob(bad, want), /expected/);
});
test('lib: intervals match published values', () => {
  // 122/903 and 10/775 are the November audit's em-dash paragraph cells: 0.10 (0.05-0.18), 11.4-15.9%.
  assert.deepEqual(L.katz(10, 775, 122, 903).map((x) => +x.toFixed(2)), [0.05, 0.18]);
  assert.deepEqual(L.wilson(122, 903).map((x) => +(100 * x).toFixed(1)), [11.4, 15.9]);
  assert.equal(L.ratioStatus(4, 50), 'too few firings'); assert.equal(L.ratioStatus(5, 0), 'machine only'); assert.equal(L.ratioStatus(5, 5), null);
  assert.equal(L.ratioInterval([...Array(97).fill(2), NaN, NaN, Infinity]).ci, null);
});

const unit = (doc, rowId, cls, types, score = 0) => ({ doc, rowId, cls, types, score });
test('study L: a source outside the frozen 36 or a mislabeled HC3 row stops the run', () => {
  assert.throws(() => l.clusterOf(unit('rfc-8259-json-2017', 0, 'human', [])), /outside the frozen 36/);
  assert.throws(() => l.clusterOf(unit('persuade2-ell-en', 0, 'human', [])), /outside the frozen 36/);
  assert.throws(() => l.clusterOf(unit('hc3-en', 'hc3-finance-0-h', 'machine', [])), /bad HC3 row/);
  assert.deepEqual(l.clusterOf(unit('cb-a', 0, 'human', [])), l.clusterOf(unit('cb-b', 0, 'human', [])));
});
test('study L: one repeated author widens the interval; no effect includes 1', () => {
  const units = [];
  for (let i = 0; i < 200; i++) { units.push(unit('hc3-en', `hc3-x-${i}-h`, 'human', i % 5 ? [] : ['t'], i % 7)); units.push(unit('hc3-en', `hc3-x-${i}-m`, 'machine', (i + 2) % 5 ? [] : ['t'], i % 7)); }
  const flat = l.analyze(units, 1, 2000);
  assert.ok(flat.rows.t.clusterInterval[0] < 1 && flat.rows.t.clusterInterval[1] > 1);
  assert.equal(flat.auc.score, 0.5);
  for (let i = 0; i < 25; i++) units.push(unit('cb-' + i, 0, 'human', ['t'], 0));
  for (const b of ['walden-1854', 'essays-1841', 'pragmatism-1907']) units.push(unit(b, 0, 'human', [], 0));
  const c = l.analyze(units, 1, 2000).rows.t;
  assert.ok(c.clusterInterval[1] - c.clusterInterval[0] > 1.3 * (c.katz[1] - c.katz[0]), JSON.stringify(c));
});
test('study G: one changed document breaks the match to the published receipt', () => {
  const receipt = { summary: { documents: 3, rejected_at_0: 2, rejected_at_6: 1 }, by_register: { blog: { documents: 3, rejected_at_0: 2, rejected_at_6: 1 } } };
  const rows = [0, 1, 7].map((findings, i) => ({ stratum: 's', cluster: 'c' + i, register: 'blog', findings }));
  g.requireReceipt(g.analyze(rows, 1, 50), receipt);
  rows[0].findings = 1; assert.throws(() => g.requireReceipt(g.analyze(rows, 1, 50), receipt), /rejected_at_0, blog/);
});

const patterns = fs.readFileSync(path.join(REPO, 'references/patterns.md'), 'utf8');
test('study H: a Tier 1A table with a missing row is refused', () => {
  assert.equal(e.tier1aRows(patterns).length, 48);
  assert.throws(() => e.tier1aRows(patterns.replace(/\| tapestry \|.*\n/, '')), /expected 49 rows/);
});
test('study H: literal matching respects boundaries, alternatives and nested rows', () => {
  const rows = e.tier1aRows(patterns); const count = e.literalCounter(rows);
  const hits = Object.fromEntries(count('Delve  INTO, delves robustly. Marking a pivotal\nmoment! DELVE. état-delve délve').map((n, i) => [rows[i], n]).filter((x) => x[1]));
  assert.deepEqual(hits, { 'delve / delve into': 3, pivotal: 1, 'marking a pivotal moment': 1 });
  assert.equal(count('robustness landscapes embracing').reduce((a, b) => a + b), 0);
});
test('study H: altered bytes and swapped IDs are refused', () => {
  const crypto = require('node:crypto'); const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const body = ['a_1@x', 'b_2@x'].map((doc_id) => JSON.stringify({ doc_id, text: 'hi' })).join('\n') + '\n';
  fs.writeFileSync(path.join(tmp, 'human-chunk-2.jsonl'), body);
  const pin = { file: 'hape-text_human-chunk-2.parquet', jsonlSha256: sha(body), documents: 2, normalizedDocIdSetSha256: sha('a_1\nb_2') };
  assert.equal(e.readPinned(tmp, 'human', { files: [pin] }).length, 2);
  assert.throws(() => e.readPinned(tmp, 'human', { files: [{ ...pin, normalizedDocIdSetSha256: sha('a_1\nb_3') }] }), /IDs do not match/);
  fs.writeFileSync(path.join(tmp, 'human-chunk-2.jsonl'), body.replace('hi', 'ho'));
  assert.throws(() => e.readPinned(tmp, 'human', { files: [pin] }), /hash mismatch/);
});

test('study H: stripped characters are visible in the counts', () => {
  assert.deepEqual(e.encoding('a — b -- c\nd'), [1, 1, 1, 1]);
  assert.deepEqual(e.encoding('a b c d'), [0, 0, 0, 0]);
  const r = h.sourceLimits({ human: [{ types: ['em-dash'], encoding: [0, 0, 0, 2] }, { types: ['em-dash', 'tier1'], encoding: [0, 0, 0, 1] }] });
  assert.deepEqual([r.characters.human.doubleHyphen, r.humanAlertsWithoutEmDash.documents], [3, 1]);
});
test('study H: only the two logged declined documents pass', () => {
  const short = { score: 0, tooShort: true, document_classification: 'UNSCORED' };
  assert.equal(e.isDeclined(short, 'gpt-4o-mini', 'blog_0317'), true);
  assert.equal(e.isDeclined({ score: 4 }, 'gpt-4o-mini', 'blog_0001'), false);
  for (const [cls, id] of [['gpt-4o-mini', 'blog_0318'], ['human', 'blog_0317'], ['gpt-4o', 'blog_0329']]) assert.throws(() => e.isDeclined(short, cls, id), /unscored document/);
  assert.throws(() => e.isDeclined({ score: NaN }, 'human', 'x'), /unscored document/);
  const doc = (t, declined = false) => ({ id: 'a', types: t ? ['tier1'] : [], declined });
  const r = h.withoutDeclined({ human: [doc(1), doc(0), doc(1), doc(0)], m: [doc(1), doc(1), doc(0, true), doc(1)] });
  assert.deepEqual([r.pairsLeftOut, r.h1Ratio.m], [1, 3]);
});

const fake = (n, rate, seed, shared) => { const r = L.rng(seed); return Array.from({ length: n }, (_, i) => ({ id: 'acad_' + i, x: +((shared ? (shared[i] + r()) / 2 : r()) < rate) })); };
const share = [{ name: 'x', num: (d) => d.x, den: () => 1, primary: 'range' }];
test('study H: unpaired, repeated and reordered documents', () => {
  const human = fake(50, 0.3, 1);
  assert.throws(() => h.align({ human, m: human.slice(1) }), /unpaired documents/);
  assert.throws(() => h.align({ human, m: human.map((d, i) => (i ? d : { ...d, id: 'acad_99' })) }), /unpaired or repeated/);
  assert.throws(() => h.align({ human, m: human.map((d, i) => (i ? d : human[1])) }), /unpaired or repeated/);
  assert.equal(h.align({ human, m: [...human].reverse() }).m[7].id, 'acad_7');
});
test('study H: identical classes give a zero-width interval; mispairing does not', () => {
  const human = fake(400, 0.3, 2);
  const same = h.countIntervals({ human, m: human }, share, 500, 3).m.x;
  assert.deepEqual([same.difference95, same.ratio95], [[0, 0], [1, 1]]);
  const shifted = human.map((d, i) => ({ ...d, x: human[(i + 1) % 400].x }));
  const wrong = h.countIntervals({ human, m: shifted }, share, 500, 3).m.x;
  assert.ok(wrong.difference95[1] - wrong.difference95[0] > 0.05);
});
test('study H: verdicts follow the interval', () => {
  assert.deepEqual([[2, 4], [6, 15], [21, 30], [4, 6], [18, 25]].map((c) => h.rangeVerdict(c)), ['below', 'inside', 'above', 'unresolved', 'unresolved']);
  assert.deepEqual([[1.1, 2], [0.9, 2], [0.2, 0.8]].map((c) => h.oneVerdict(c)), ['higher in model', 'includes 1', 'lower in model']);
  const ci = (lo) => ({ word: { difference95: [lo, 9] } });
  assert.equal(h.weakTerms({ a: ci(-1), b: ci(-1), c: ci(1), d: ci(1) }, ['a', 'b', 'c', 'd']).length, 1);
  assert.equal(h.weakTerms({ a: ci(-1), b: ci(1), c: ci(1), d: ci(1) }, ['a', 'b', 'c', 'd']).length, 0);
});
test('study H: 95% ratio intervals cover a known paired ratio about 95% of the time', () => {
  // Paired binaries: human fires at 0.2, model at 0.6, sharing one uniform per pair. True ratio 3.
  const rand = L.rng(77); let cover = 0; const sims = 400;
  for (let s = 0; s < sims; s++) {
    const us = Array.from({ length: 300 }, () => rand());
    const human = us.map((u, i) => ({ id: 'acad_' + i, x: +(u < 0.2) }));
    const m = us.map((u, i) => ({ id: 'acad_' + i, x: +((rand() < 0.5 ? u : rand()) < 0.6) }));
    const [lo, hi] = h.countIntervals({ human, m }, share, 300, s).m.x.ratio95;
    cover += lo <= 3 && 3 <= hi;
  }
  console.log('      coverage', cover / sims);
  assert.ok(cover / sims > 0.91 && cover / sims < 0.98);
});
test('study H: agrees with claims249.js and rocAuc on real paired text (HC3), and notices a changed value', () => {
  const corpus = require(path.join(REPO, 'scripts/corpus.js'));
  const doc = corpus.readManifest().documents.find((d) => d.id === 'hc3-en');
  const text = corpus.loadText(doc);
  if (text === null) return 'skip';
  assert.equal(corpus.sha256(text), doc.sha256);
  const rows = corpus.rowsFromText(doc, text);
  const regs = ['acad', 'blog', 'fic', 'news', 'spok', 'tvm'];
  const ids = [...new Set(rows.map((r) => r.paired))];
  const human = new Map(rows.filter((r) => r.class === 'human').map((r) => [r.paired, r.text]));
  const machine = new Map(rows.filter((r) => r.class === 'machine').map((r) => [r.paired, r.text]));
  const dir = path.join(tmp, 'hc3'); fs.mkdirSync(dir);
  const detector = require(path.join(REPO, 'detector/patterns.js'));
  const { rocAuc } = require(path.join(REPO, 'scripts/fp-measure.js'));
  const raw = {}; const rates = {}; const flag3 = {}; const words = {}; const score = { classes: {} };
  for (const [k, [cls, file]] of Object.entries(e.CLASSES).entries()) {
    // Rotate the machine answers so the four stand-in models differ. A few scores need padding text.
    const docs = ids.map((id, i) => ({ id: `${regs[i % 6]}_${i}`, text: cls === 'human' ? human.get(id) : machine.get(ids[(i + k - 1) % ids.length]) }));
    fs.writeFileSync(path.join(dir, file + '.jsonl'), docs.map((d) => JSON.stringify({ doc_id: d.id + '@x', text: d.text })).join('\n') + '\n');
    raw[cls] = docs.map((d) => { const r = detector.analyzeText(d.text, { contextMode: 'general', sourceMode: 'plain' }); return { id: d.id, register: d.id.split('_')[0], ...e.proxies(d.text), score: r.score || 0, raw: (r.issues || []).length, detectorWords: 100, types: [] }; });
    words[cls] = raw[cls].reduce((a, d) => a + d.words, 0);
    rates[cls] = Object.fromEntries(e.PROXIES.map((p, i) => [p, raw[cls].reduce((a, d) => a + d.proxies[i], 0) / words[cls] * 1e6]));
    flag3[cls] = raw[cls].filter((d) => d.score >= 3).length / ids.length;
    if (cls === 'human') continue;
    const auc = (f, keep = () => true) => rocAuc(raw[cls].filter(keep).map(f), raw.human.filter(keep).map(f));
    score.classes[cls] = { auc: { score: auc((d) => d.score), anyFinding: auc((d) => +(d.raw > 0)), per100Words: auc((d) => d.raw / 100) },
      paired: { machineHigher: raw[cls].filter((d, i) => d.score > raw.human[i].score).length / ids.length, tie: raw[cls].filter((d, i) => d.score === raw.human[i].score).length / ids.length },
      aucByRegister: Object.fromEntries(regs.map((r) => [r, auc((d) => d.score, (d) => d.register === r)])), flagAboveHumanP95: { tpr: flag3[cls], fpr: flag3.human } };
  }
  const claims = JSON.parse(execFileSync(process.execPath, [path.join(REPO, 'docs/research/hape-2026-11/claims249.js')], { env: { ...process.env, HAPE_DIR: dir }, maxBuffer: 1e8 }).toString());
  const checks = { rates, flag3, ranks: h.rankOnce(raw) };
  h.requirePublished(checks, words, claims, score);
  for (const change of [(c) => { c.human.words++; }, (c) => { c['llama-8B-I'].sentenceLengthCV.p50 += 0.002; }, (c) => { c['gpt-4o'].perMillionWords.calibration += 0.2; }, (c) => { c['gpt-4o'].aucClaimDirection.cvLowerInMachine += 0.002; }]) {
    const bad = structuredClone(claims); change(bad); assert.throws(() => h.requirePublished(checks, words, bad, score), /not reproduced/);
  }
  const badScore = structuredClone(score); badScore.classes['gpt-4o'].aucByRegister.tvm += 0.002;
  assert.throws(() => h.requirePublished(checks, words, claims, badScore), /not reproduced/);
  const { quantile } = require('../score-range-70/lib');
  score.humanP95 = quantile(raw.human.map((d) => d.score), 0.95);
  for (const cls of Object.keys(raw)) {
    const v = raw[cls].map((d) => d.score); const share = (f) => v.filter(f).length / v.length;
    score.classes[cls] = { ...score.classes[cls], documents: v.length, max: Math.max(...v), zeroShare: share((x) => !x), shareAbove15: share((x) => x > 15), p50: quantile(v, 0.5), p90: quantile(v, 0.9), p99: quantile(v, 0.99), medianWords: 100 };
  }
  h.requireDescriptives(raw, claims, score);
  for (const key of ['documents', 'max', 'zeroShare', 'shareAbove15', 'p50', 'p90', 'p99', 'medianWords']) {
    const bad = structuredClone(score); bad.classes['gpt-4o'][key] += 1; assert.throws(() => h.requireDescriptives(raw, claims, bad), /not reproduced/, key);
  }
  assert.throws(() => h.requireDescriptives(raw, claims, { ...score, humanP95: score.humanP95 + 1 }), /not reproduced/);
  for (const change of [(c) => { c.human.ttr200.n++; }, (c) => { c['gpt-4o'].sentenceLengthCV.n--; }, (c) => { c['llama-8B-I'].cvMedianByRegister.tvm[1] += 0.002; }, (c) => { c['gpt-4o'].ttrMedianByRegister.acad[0] += 0.002; }]) {
    const bad = structuredClone(claims); change(bad); assert.throws(() => h.requireDescriptives(raw, bad, score), /not reproduced/);
  }
});

test('tables: both files are the rendered JSON, and a changed count shows up', () => {
  const t = require('./tables.js');
  const file = fs.readFileSync(path.join(__dirname, 'TABLES.md'), 'utf8').replace(/\r\n/g, '\n');
  const [lift, gate] = structuredClone(t.load());
  assert.equal(t.render(lift, gate), file);
  gate.at0.rejected++;
  assert.notEqual(t.render(lift, gate), file);
  const hape = fs.readFileSync(path.join(__dirname, 'TABLES-HAPE.md'), 'utf8').replace(/\r\n/g, '\n');
  const H = structuredClone(t.loadHape());
  assert.equal(t.renderHape(H), hape);
  H.types.types['gpt-4o'].tier1.model += 0.01;
  assert.notEqual(t.renderHape(H), hape);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : `all passed${skipped ? `, ${skipped} skipped` : ''}`);
process.exitCode = failed || skipped ? 1 : 0;
