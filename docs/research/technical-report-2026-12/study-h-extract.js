// Study H, step 1: per-document counts for one HAP-E class. No text leaves the cache.
// Usage: HAPE_DIR=/cache node study-h-extract.js <class>   writes <cache>/<class>.counts.json
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const L = require('./lib.js');
const REPO = path.resolve(__dirname, '../../..');

const CLASSES = {
  human: 'human-chunk-2',
  'gpt-4o': 'gpt-4o-2024-08-06',
  'gpt-4o-mini': 'gpt-4o-mini-2024-07-18',
  'llama-3-70B-Instruct': 'llama-3-70B-Instruct',
  'llama-3-8B-Instruct': 'llama-3-8B-Instruct',
};

// One line each, opening with ">". The detector masks the whole text as a quotation and declines it.
const KNOWN_DECLINED = { 'gpt-4o-mini': ['blog_0317'], 'llama-3-70B-Instruct': ['blog_0329'] };
/** A declined document stops the run unless it is one of the two logged in PLAN.md, which count as no finding. */
function isDeclined(r, cls, id) {
  const declined = !Number.isFinite(r.score) || !!r.tooShort || !!r.tooLong || r.document_classification === 'UNSCORED';
  if (declined && !(KNOWN_DECLINED[cls] || []).includes(id)) throw new Error(`unscored document in ${cls}: ${id}`);
  return declined;
}

/** The Tier 1A table as published. One row is not contiguous and is left out. */
function tier1aRows(markdown) {
  const section = markdown.replace(/\r\n/g, '\n').split('##### Tier 1A')[1]?.split('##### Tier 1B')[0];
  if (!section) throw new Error('no Tier 1A section');
  const rows = section.split('\n').filter((l) => l.startsWith('|')).slice(2).map((l) => l.split('|')[1].trim());
  const literal = rows.filter((r) => !r.includes('…')).map((r) => r.replace(/\s+\*?\(.*$/, ''));
  if (rows.length !== 49 || literal.length !== 48) throw new Error(`expected 49 rows and 48 literal rows, got ${rows.length} and ${literal.length}`);
  return literal;
}

/** Occurrences per row: distinct start positions with no word character on either side. */
function literalCounter(rows) {
  const W = '[\\p{L}\\p{N}_]';
  const matchers = rows.map((row) => row.split(' / ').map((a) => new RegExp(`(?<!${W})${a.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!${W})`, 'gu')));
  return (text) => {
    const flat = text.toLowerCase().split(/\s+/).filter(Boolean).join(' ');
    return matchers.map((res) => {
      const starts = new Set();
      for (const re of res) for (const m of flat.matchAll(re)) starts.add(m.index);
      return starts.size;
    });
  };
}

// Definitions copied from ../hape-2026-11/claims249.js so the published values can be checked.
const FUNCTION_OPENERS = new Set(['i', 'he', 'she', 'it', 'we', 'they', 'you', 'the', 'a', 'and', 'but']);
const RX = {
  colonTriple: /:\s+[^,.;:!?\n]{1,40},\s+[^,.;:!?\n]{1,40},\s+(?:and|or)\s+[^,.;:!?\n]{1,40}[.;!?\n]/g,
  strandedAux: /(?:[;.]|—)\s+(?:[A-Z][a-z]+|[Tt]he\s+[a-z]+)\s+(?:didn['’]t|doesn['’]t|don['’]t|wasn['’]t|isn['’]t|won['’]t|can['’]t|couldn['’]t|wouldn['’]t|hasn['’]t|haven['’]t|weren['’]t|aren['’]t)[.!]/g,
  copulaSwap: /\b(?:serves?\s+as|boasts?|stands?\s+as|represents?\s+a)\b/gi,
  hyphenStack: /\b[a-z]+-[a-z]+,\s+(?:[a-z]+\s+)?[a-z]+-[a-z]+\b/gi,
  calibration: /(?:^|[.!?]\s+)(?:Notably|Interestingly|Importantly|Significantly|Surprisingly|Undoubtedly|Certainly),/gm,
};
const PROXIES = [...Object.keys(RX), 'sameOpenerRun3', 'sameOpenerRun3NonFunction'];

function proxies(text) {
  const tokens = text.split(/\s+/).filter(Boolean);
  const sentences = (text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) || []).map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 2);
  const lens = sentences.map((s) => s.split(/\s+/).length);
  let cv = null;
  if (lens.length >= 5) {
    const m = lens.reduce((a, b) => a + b, 0) / lens.length;
    cv = Math.sqrt(lens.reduce((a, b) => a + (b - m) ** 2, 0) / lens.length) / m;
  }
  const words = tokens.map((t) => t.toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')).filter(Boolean);
  const ttr = words.length >= 200 ? new Set(words.slice(0, 200)).size / 200 : null;
  let all = 0; let content = 0; let run = 1;
  const openers = sentences.map((s) => (s.match(/[A-Za-z']+/) || [''])[0].toLowerCase());
  for (let i = 1; i < openers.length; i++) {
    if (openers[i] && openers[i] === openers[i - 1]) {
      if (++run === 3) { all++; if (!FUNCTION_OPENERS.has(openers[i])) content++; }
    } else run = 1;
  }
  return { words: tokens.length, cv, ttr, proxies: [...Object.values(RX).map((r) => (text.match(r) || []).length), all, content] };
}

/** What the source files can show at all: rules that need these characters are blind without them. */
const encoding = (text) => [/[^\x00-\x7f]/gu, /\n/g, /—/g, /--/g].map((r) => (text.match(r) || []).length);

function readPinned(dir, cls, provenance) {
  const pin = provenance.files.find((p) => p.file === `hape-text_${CLASSES[cls]}.parquet`);
  if (!pin) throw new Error('unknown class ' + cls);
  const bytes = fs.readFileSync(path.join(dir, CLASSES[cls] + '.jsonl'));
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== pin.jsonlSha256) throw new Error('hash mismatch: ' + cls);
  const docs = bytes.toString('utf8').trimEnd().split('\n').map((l) => JSON.parse(l));
  const ids = docs.map((d) => d.doc_id.split('@')[0]);
  const set = crypto.createHash('sha256').update([...new Set(ids)].sort().join('\n')).digest('hex');
  if (new Set(ids).size !== pin.documents || ids.length !== pin.documents || set !== pin.normalizedDocIdSetSha256) throw new Error('document IDs do not match: ' + cls);
  return docs.map((d, i) => ({ id: ids[i], text: d.text }));
}

function run(cls) {
  const pins = { detector: '1cef532c240195a1cb832b52843228915f5029c0', patterns: '0d047716d16ffe5f17ad8f2d9213676d8647abb0' };
  L.requireBlob(path.join(REPO, 'detector/patterns.js'), pins.detector);
  L.requireBlob(path.join(REPO, 'references/patterns.md'), pins.patterns);
  const dir = process.env.HAPE_DIR || path.join(REPO, 'corpus/cache/hape');
  const detector = require(path.join(REPO, 'detector/patterns.js'));
  const weights = require('../score-range-70/lib').issueWeights(path.join(REPO, 'detector/patterns.js'));
  const rows = tier1aRows(fs.readFileSync(path.join(REPO, 'references/patterns.md'), 'utf8'));
  const count = literalCounter(rows);
  const docs = readPinned(dir, cls, require('../hape-2026-11/provenance-2026-11-03.json')).map(({ id, text }) => {
    const r = detector.analyzeText(text, { contextMode: 'general', sourceMode: 'plain' });
    const declined = isDeclined(r, cls, id);
    const issues = declined ? [] : r.issues || [];
    return { id, register: id.split('_')[0], ...proxies(text), literal: count(text), encoding: encoding(text), declined, score: declined ? 0 : r.score, raw: issues.reduce((s, i) => s + (weights[i.type] ?? 2), 0), detectorWords: r.stats?.wordCount || 0, types: [...new Set(issues.map((i) => i.type))] };
  });
  fs.writeFileSync(path.join(dir, cls + '.counts.json'), JSON.stringify({ cls, pins, rows, proxies: PROXIES, docs }), { flag: 'wx' });
  console.log(cls, docs.length, 'documents');
}

if (require.main === module) run(process.argv[2]);
module.exports = { CLASSES, PROXIES, tier1aRows, literalCounter, proxies, encoding, readPinned, isDeclined };
