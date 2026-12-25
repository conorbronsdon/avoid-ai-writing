// #70 on HAP-E: score range, label occupancy, ranking and human-percentile bands for 2024 models.
// Reads the JSONL produced by the conversion in docs/research/hape-2026-11/README.md.
// Prints summary statistics only. Usage: HAPE_DIR=/path node docs/research/score-range-70/score70-hape.js
const fs = require('fs');
const path = require('path');
const REPO = path.resolve(__dirname, '../../..');
const AIDetector = require(path.join(REPO, 'detector/patterns.js'));
const { rocAuc } = require(path.join(REPO, 'scripts/fp-measure.js'));
const { issueWeights, quantile } = require('./lib');

const HAPE = process.env.HAPE_DIR || path.join(REPO, 'corpus/cache/hape');
const W = issueWeights(path.join(REPO, 'detector/patterns.js'));
const files = {
  human: 'human-chunk-2',
  'gpt-4o': 'gpt-4o-2024-08-06',
  'gpt-4o-mini': 'gpt-4o-mini-2024-07-18',
  'llama-3-70B-Instruct': 'llama-3-70B-Instruct',
  'llama-3-8B-Instruct': 'llama-3-8B-Instruct',
};
// The detector declines these two documents as too short: each is one line that
// opens with ">", so all of it is masked as a quotation. The frozen run counted
// them as score 0. Any other unscored document stops the run.
const KNOWN_UNSCORED = { 'gpt-4o-mini': ['blog_0317'], 'llama-3-70B-Instruct': ['blog_0329'] };
const REGISTERS = ['acad', 'blog', 'fic', 'news', 'spok', 'tvm'];
const { files: pins } = require('../hape-2026-11/provenance-2026-11-03.json');
const scores = {};
let humanKeys;
for (const [cls, f] of Object.entries(files)) {
  const input = fs.readFileSync(path.join(HAPE, f + '.jsonl'));
  const pin = pins.find((p) => p.file === 'hape-text_' + f + '.parquet');
  if (!pin || require('crypto').createHash('sha256').update(input).digest('hex') !== pin.jsonlSha256) {
    throw new Error('Unexpected HAP-E input for ' + cls);
  }
  const keys = new Set();
  scores[cls] = input.toString('utf8').trim().split('\n').map((line) => {
    const { doc_id, text } = JSON.parse(line);
    const key = doc_id.split('@')[0];
    if (!key || keys.has(key) || (humanKeys && !humanKeys.has(key))) throw new Error('Invalid pair in ' + cls);
    keys.add(key);
    const r = AIDetector.analyzeText(text, { contextMode: 'general', sourceMode: 'plain' });
    const unscored = !Number.isFinite(r.score) || r.tooShort || r.tooLong || r.document_classification === 'UNSCORED' ||
        ['Empty', 'Too short', 'Text too long'].includes(r.label);
    const known = r.label === 'Too short' && r.score === 0 && KNOWN_UNSCORED[cls]?.includes(key);
    if (unscored && !known) {
      throw new Error('Unscored HAP-E document in ' + cls + '. Cannot compare complete pairs.');
    }
    const issues = r.issues || [];
    return { key, register: key.split('_')[0], score: r.score, raw: issues.reduce((s, i) => s + (W[i.type] ?? 2), 0), words: r.stats?.wordCount || 0 };
  });
  if (keys.size !== pin.documents || (humanKeys && keys.size !== humanKeys.size)) throw new Error('Incomplete pairs in ' + cls);
  if (cls === 'human') humanKeys = keys;
}
const H = scores.human;
const hp95 = quantile(H.map((d) => d.score), 0.95);
const auc = (A, B, fn) => { const v = rocAuc(A.map(fn), B.map(fn)); return v == null ? null : +v.toFixed(3); };
const out = {
  revision: require('child_process').execSync('git rev-parse HEAD', { cwd: REPO }).toString().trim(),
  detectorSha256: require('crypto').createHash('sha256').update(fs.readFileSync(path.join(REPO, 'detector/patterns.js'))).digest('hex'),
  detectorOptions: { contextMode: 'general', sourceMode: 'plain' },
  humanP95: hp95,
  classes: {},
};
for (const cls of Object.keys(files)) {
  const A = scores[cls];
  const o = {
    documents: A.length,
    max: Math.max(...A.map((d) => d.score)),
    zeroShare: +(A.filter((d) => !d.score).length / A.length).toFixed(3),
    p50: quantile(A.map((d) => d.score), 0.5),
    p90: quantile(A.map((d) => d.score), 0.9),
    p99: quantile(A.map((d) => d.score), 0.99),
    medianWords: quantile(A.map((d) => d.words), 0.5),
    shareAbove15: +(A.filter((d) => d.score > 15).length / A.length).toFixed(4),
  };
  if (cls !== 'human') {
    o.auc = { score: auc(A, H, (d) => d.score), anyFinding: auc(A, H, (d) => +(d.raw > 0)), per100Words: auc(A, H, (d) => d.raw / Math.max(1, d.words)) };
    o.flagAboveHumanP95 = { flagAt: '>=' + (hp95 + 1), fpr: +(H.filter((d) => d.score > hp95).length / H.length).toFixed(3), tpr: +(A.filter((d) => d.score > hp95).length / A.length).toFixed(3) };
    const human = new Map(H.map((d) => [d.key, d.score]));
    let higher = 0; let tie = 0; let n = 0;
    for (const d of A) if (human.has(d.key)) { n++; const h = human.get(d.key); if (d.score > h) higher++; else if (d.score === h) tie++; }
    o.paired = { n, machineHigher: +(higher / n).toFixed(3), tie: +(tie / n).toFixed(3) };
    o.aucByRegister = Object.fromEntries(REGISTERS.map((rg) => [rg, auc(A.filter((d) => d.register === rg), H.filter((d) => d.register === rg), (d) => d.score)]));
  }
  out.classes[cls] = o;
}
console.log(JSON.stringify(out, null, 1));
