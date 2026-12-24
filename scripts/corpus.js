#!/usr/bin/env node
/**
 * Avoid AI Writing — human-control corpus manager
 *
 * The problem this exists to solve: this repo makes claims about false
 * positives (tiering "reduces false positives on words that are fine in
 * isolation", a tolerance matrix that relaxes rules per register) and has never
 * measured one. You cannot measure a false-positive rate without a body of text
 * known to be written by a person.
 *
 * The corpus is **hash-only**. `corpus/manifest.json` records what a document
 * is, where it came from, its license, its register, and the sha256 of the text
 * that was measured. The text itself is never committed: public-domain sources
 * are fetched on demand into a gitignored cache, and private sources stay on
 * whatever machine they already live on. That keeps the measurement auditable
 * without redistributing anyone's writing, including its author's.
 *
 * Borrowed from devswha/patina, which uses the same pattern for Korean human
 * controls.
 *
 * Usage:
 *   node scripts/corpus.js list                    # what's in the manifest
 *   node scripts/corpus.js fetch [--force]         # populate corpus/cache/
 *   node scripts/corpus.js verify                  # cache matches recorded hashes
 *   node scripts/corpus.js add-local <id> <path> --register R --author A --year Y
 *
 * Dependency-free; runs on node >= 18 (uses global fetch).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const CORPUS_DIR = path.join(ROOT, 'corpus');
const MANIFEST = path.join(CORPUS_DIR, 'manifest.json');
const CACHE = path.join(CORPUS_DIR, 'cache');

/** Same bound as dataset ranged fetches in dataset-hc3.js / dataset-raid.js. */
const FETCH_TIMEOUT_MS = 180000;

/** Gap between two requests to the same host. Many documents share one host. */
const HOST_INTERVAL_MS = 5000;
/** Wait before retrying a 429/503 that names no usable Retry-After; doubles each time. */
const RETRY_BASE_MS = 15000;
/** Retries per document, the longest single wait, and all retry waits in one run. */
const MAX_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 120000;
const RETRY_BUDGET_MS = 600000;

/** Retry-After as milliseconds (it may be seconds or an HTTP date), or null when absent or unreadable. */
function retryAfterMs(value, now = Date.now()) {
  const text = (value ?? '').trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  // An HTTP date starts with a weekday name; Date.parse alone also accepts strings like "-1".
  const at = /^[A-Za-z]{3}/.test(text) ? Date.parse(text) : NaN;
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * Spaces out requests per host and decides whether a refused request may be
 * retried. One pacer covers one run, so the retry budget bounds the whole run.
 */
function createPacer({
  intervalMs = HOST_INTERVAL_MS,
  budgetMs = RETRY_BUDGET_MS,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const nextAllowed = new Map();
  const closedUntil = new Map();
  let budget = budgetMs;
  return {
    /** Wait until this host may be asked again. False means it asked for a pause that isn't over. */
    async turn(host) {
      if ((closedUntil.get(host) ?? 0) > now()) return false;
      const wait = (nextAllowed.get(host) ?? 0) - now();
      if (wait > 0) await sleep(wait);
      nextAllowed.set(host, now() + intervalMs);
      return true;
    },
    /**
     * Hold the host for the wait the server asked for. False means give up, and
     * then the pause it asked for also covers the later pages on that host.
     */
    retry(host, attempt, retryAfter) {
      const asked = retryAfterMs(retryAfter, now());
      const wait = Math.max(asked ?? RETRY_BASE_MS * 2 ** attempt, intervalMs);
      if (attempt >= MAX_RETRIES || wait > MAX_RETRY_WAIT_MS || wait > budget) {
        if (asked !== null) closedUntil.set(host, now() + wait);
        return false;
      }
      budget -= wait;
      nextAllowed.set(host, now() + wait);
      return true;
    },
  };
}

function fetchHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}

/**
 * Registers are the unit of analysis, not a label of convenience.
 *
 * Patina's Korean human-control pilot measured false positives from 4.0% on
 * chat updates to 34.0% on technical how-to prose within a single language. A
 * single aggregate rate would have been tuned entirely by the worst register
 * and would have hidden the finding. This repo's own tolerance matrix already
 * asserts that registers differ; these are the buckets that let the assertion
 * be checked.
 */
const REGISTERS = [
  'blog',              // personal or company blog prose
  'technical-blog',    // architecture, code-adjacent long form
  'docs',              // README, reference, how-to
  'essay-literary',    // long-form literary essay
  'academic',          // papers, lectures, scholarly argument
  'social',            // LinkedIn, X, short form
  'email',             // newsletters, correspondence
  'conversational',    // issue and PR comments, chat, DMs
];

const AUTHORSHIP = [
  'human-pre-llm',     // written before generative models were available
  'human-attested',    // author states no AI assistance
];

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function readManifest() {
  if (!fs.existsSync(MANIFEST)) return { version: 1, documents: [] };
  return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
}

function writeManifest(m) {
  fs.mkdirSync(CORPUS_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + '\n');
}

/**
 * Project Gutenberg wraps every work in a license header and footer. Scoring
 * those would measure Gutenberg's boilerplate rather than the author's prose.
 */
function stripGutenberg(raw) {
  const start = raw.search(/^\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*\s*$/m);
  const end = raw.search(/^\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*\s*$/m);
  let text = raw;
  if (start !== -1) text = text.slice(text.indexOf('\n', start) + 1);
  if (end !== -1) {
    const endInSlice = text.search(/^\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*\s*$/m);
    if (endInSlice !== -1) text = text.slice(0, endInSlice);
  }
  return text.trim();
}

/**
 * Pull readable prose out of an HTML page.
 *
 * Deliberately crude: take the named container, drop scripts and styles, turn
 * block-level closers into paragraph breaks, strip the rest of the tags, and
 * decode the handful of entities that actually appear. No parser, no
 * dependency. The container selector is what excludes page chrome: a source
 * that wants its header, nav, or footer dropped chooses a selector that wraps
 * only the body (the W3C seed uses `main` for exactly that). Semantic elements
 * that are part of the authored content survive extraction, and the
 * measurement's 50-word paragraph floor discards short lines like navigation
 * and datelines, so they never reach a score.
 */
function htmlToText(html, opts = {}) {
  const config = typeof opts === 'string' ? { selector: opts } : opts;
  const selector = config.selector || 'article';

  let source;
  if (config.mode === 'paragraphs') {
    // Archived pages predate the current site and carry no <article> element.
    // Collecting the body paragraphs directly is more robust across platforms
    // than guessing at a wrapper div, and `match` filters out navigation and
    // footer paragraphs by an attribute the body paragraphs share.
    const paras = [...html.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)]
      .filter(([, attrs]) => (config.match ? attrs.includes(config.match) : true))
      .map(([, , body]) => body);
    if (!paras.length) throw new Error(`no <p> elements matched ${JSON.stringify(config.match || 'any')}`);
    source = paras.join('\n\n');
  } else {
    const container = new RegExp(`<${selector}[\\s\\S]*?<\\/${selector}>`, 'i');
    const m = html.match(container);
    if (!m) throw new Error(`no <${selector}> element found`);
    source = m[0];
  }

  return source
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|section|tr)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8217;/g, '’')
    .replace(/&#8216;/g, '‘')
    .replace(/&#8220;/g, '“')
    .replace(/&#8221;/g, '”')
    .replace(/&#8212;/g, '—')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Take a bounded slice so the cache stays small and one long book cannot
 * dominate the sample. `slice.after` is a literal string; measurement starts at
 * the first paragraph following it.
 */
function applySlice(text, slice) {
  if (!slice) return text;
  let out = text;
  if (slice.after) {
    const idx = out.indexOf(slice.after);
    if (idx === -1) throw new Error(`slice.after marker not found: ${JSON.stringify(slice.after)}`);
    out = out.slice(idx + slice.after.length);
  }
  if (slice.maxWords) {
    const words = out.split(/(\s+)/);
    let count = 0;
    let i = 0;
    for (; i < words.length && count < slice.maxWords; i++) {
      if (words[i].trim()) count++;
    }
    out = words.slice(0, i).join('');
  }
  return out.trim();
}

/**
 * Rows of a dataset document. Human-authored documents are a single row so
 * callers can treat both kinds uniformly.
 */
function loadRows(doc) {
  return rowsFromText(doc, loadText(doc));
}

/** Construct rows from an already loaded source, including verified snapshots. */
function rowsFromText(doc, text) {
  if (text === null) return null;
  if (doc.source.type !== 'dataset') {
    return [{ id: doc.id, text, register: doc.register, class: doc.class || 'human', model: null, domain: null }];
  }
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function cachePath(doc) {
  if (typeof doc.id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(doc.id)) {
    throw new Error(`invalid document id: ${JSON.stringify(doc.id)}`);
  }
  return path.join(CACHE, `${doc.id}.txt`);
}

function writeCacheFile(destination, content) {
  fs.mkdirSync(CACHE, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(CACHE, '.write-'));
  const staged = path.join(stagingDir, 'content');
  try {
    fs.writeFileSync(staged, content, { flag: 'wx' });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        fs.renameSync(staged, destination);
        return;
      } catch (err) {
        if (err.code !== 'EEXIST' && err.code !== 'EPERM') throw err;
        // With no retry left, preserve whichever complete cache file won the
        // collision instead of deleting it and then throwing.
        if (attempt === 3) throw err;
        try {
          fs.rmSync(destination, { force: true });
        } catch (removeErr) {
          // Windows can report the same temporary sharing violation while
          // removing the occupied destination. Keep the staged file and let
          // the next bounded rename attempt try again.
          if (removeErr.code !== 'EEXIST' && removeErr.code !== 'EPERM') throw removeErr;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (attempt + 1));
      }
    }
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

/** Resolve a document's measured text, from cache or from its local path. */
function loadText(doc) {
  if (doc.source.type === 'local') {
    if (!fs.existsSync(doc.source.path)) return null;
    return applySlice(fs.readFileSync(doc.source.path, 'utf8'), doc.slice);
  }
  const p = cachePath(doc);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

async function fetchDoc(doc, force, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
  const pacer = opts.pacer ?? createPacer();
  if (doc.source.type === 'local') return { id: doc.id, status: 'local' };
  const p = cachePath(doc);
  if (fs.existsSync(p) && !force) {
    return { id: doc.id, status: 'cached', bytes: fs.statSync(p).size };
  }

  // A dataset entry is a whole sampled collection rather than one document.
  // The sampler is deterministic, so the cached JSONL and its hash are
  // reproducible from the spec recorded in the manifest.
  if (doc.source.type === 'dataset') {
    const builders = { raid: './dataset-raid.js', hc3: './dataset-hc3.js', persuade2: './dataset-persuade.js' };
    if (!builders[doc.source.dataset]) throw new Error(`unknown dataset: ${doc.source.dataset}`);
    const { build } = require(builders[doc.source.dataset]);
    const { jsonl, stats } = await build(doc.source.select, (m) => console.error(m));
    writeCacheFile(p, jsonl);
    const bytes = Buffer.byteLength(jsonl, 'utf8');
    return { id: doc.id, status: 'fetched', sha256: sha256(jsonl), words: null, stats, bytes };
  }

  const url = doc.source.url;
  const host = fetchHost(url);
  let text;
  for (let attempt = 0; text === undefined; attempt++) {
    if (!(await pacer.turn(host))) return { id: doc.id, status: `not requested: ${host} asked for a pause` };
    // The timeout covers one attempt, not the waits between attempts.
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const res = await fetch(url, { redirect: 'follow', signal });
      if (res.ok) {
        text = await res.text();
      } else {
        await res.body?.cancel();
        const refused = res.status === 429 || res.status === 503;
        if (!refused || !pacer.retry(host, attempt, res.headers.get('retry-after'))) {
          return { id: doc.id, status: `HTTP ${res.status}` };
        }
      }
    } catch (err) {
      if (err.name === 'TimeoutError' || signal.reason?.name === 'TimeoutError') {
        throw new Error(`${doc.id}: timed out after ${timeoutMs}ms (${host})`);
      }
      throw new Error(`${doc.id}: ${err.message} (${host})`);
    }
  }
  if (doc.source.gutenberg) text = stripGutenberg(text);
  if (doc.source.html) text = htmlToText(text, doc.source.html);
  text = applySlice(text, doc.slice);

  writeCacheFile(p, text);
  const bytes = Buffer.byteLength(text, 'utf8');
  return {
    id: doc.id,
    status: 'fetched',
    sha256: sha256(text),
    words: (text.match(/\S+/g) || []).length,
    bytes,
  };
}

function logFetchProgress(phase, index, total, doc, detail) {
  const line = `fetch ${index + 1}/${total}: ${doc.id}${detail ? ` ${detail}` : ''}`;
  console.error(phase === 'start' ? `${line} ...` : line);
}

async function cmdFetch(force) {
  const m = readManifest();
  const results = [];
  const total = m.documents.length;
  const pacer = createPacer();
  for (let i = 0; i < m.documents.length; i++) {
    const doc = m.documents[i];
    logFetchProgress('start', i, total, doc);
    try {
      const r = await fetchDoc(doc, force, { pacer });
      results.push(r);
      if (r.status === 'cached') {
        logFetchProgress('done', i, total, doc, `cached (${r.bytes} bytes)`);
      } else if (r.status === 'local') {
        logFetchProgress('done', i, total, doc, 'local');
      } else if (r.status === 'fetched') {
        const hash = r.sha256 ? `, sha256 ${r.sha256.slice(0, 16)}` : '';
        logFetchProgress('done', i, total, doc, `fetched (${r.bytes} bytes${hash})`);
      } else {
        logFetchProgress('done', i, total, doc, String(r.status));
      }
    } catch (err) {
      const r = { id: doc.id, status: `error: ${err.message}` };
      results.push(r);
      logFetchProgress('done', i, total, doc, r.status);
    }
  }

  // Record hashes for anything newly fetched that has none yet. A recorded
  // hash never changes silently: a mismatch is reported by `verify`, not
  // overwritten here.
  let updated = 0;
  for (const r of results) {
    if (r.status !== 'fetched') continue;
    const doc = m.documents.find((d) => d.id === r.id);
    if (!doc.sha256) {
      doc.sha256 = r.sha256;
      if (r.words != null) doc.words = r.words;
      if (r.stats) doc.stats = r.stats;
      updated++;
    }
  }
  if (updated) writeManifest(m);

  for (const r of results) console.log(`  ${r.status.padEnd(10)} ${r.id}`);
  if (updated) console.log(`\n  recorded ${updated} new hash(es) in corpus/manifest.json`);
  const bad = results.filter((r) => !['cached', 'fetched', 'local'].includes(r.status));
  return bad.length ? 1 : 0;
}

function cmdVerify() {
  const m = readManifest();
  let missing = 0;
  let drift = 0;
  for (const doc of m.documents) {
    const text = loadText(doc);
    if (text === null) {
      console.log(`  MISSING   ${doc.id}${doc.source.type === 'local' ? ` (expected at ${doc.source.path})` : ' (run: node scripts/corpus.js fetch)'}`);
      missing++;
      continue;
    }
    const h = sha256(text);
    if (!doc.sha256) {
      console.log(`  UNHASHED  ${doc.id} → ${h.slice(0, 16)}`);
      continue;
    }
    if (h !== doc.sha256) {
      console.log(`  DRIFT     ${doc.id} recorded ${doc.sha256.slice(0, 16)}, got ${h.slice(0, 16)}`);
      drift++;
    } else {
      console.log(`  ok        ${doc.id}`);
    }
  }
  if (drift) {
    console.error(`\nFAIL — ${drift} document(s) no longer match their recorded hash. The measurement they`);
    console.error('back is not reproducible until this is explained. Do not silently re-record.');
    return 1;
  }
  if (missing) {
    console.error(`\n${missing} document(s) unavailable locally. Measurement will skip them and say so.`);
  }
  return 0;
}

function cmdList(manifest = readManifest()) {
  const m = manifest;
  const byRegister = new Map();
  for (const doc of m.documents) {
    if (!byRegister.has(doc.register)) byRegister.set(doc.register, []);
    byRegister.get(doc.register).push(doc);
  }

  const extraRegisters = [...byRegister.keys()]
    .filter((register) => !REGISTERS.includes(register))
    .sort();
  const displayRegisters = [
    ...REGISTERS.filter((register) => byRegister.has(register)),
    ...extraRegisters,
  ];

  console.log(`\n${m.documents.length} document(s) across ${byRegister.size} register(s)\n`);
  for (const reg of displayRegisters) {
    const docs = byRegister.get(reg);
    const words = docs.reduce((s, d) => s + (d.words || 0), 0);
    console.log(`  ${reg}  (${docs.length} docs, ${words.toLocaleString()} words)`);
    for (const d of docs) {
      const avail = loadText(d) === null ? ' [unavailable]' : '';
      console.log(`    ${d.id.padEnd(34)} ${String(d.year || '').padEnd(6)} ${d.source.license}${avail}`);
    }
  }
  const absent = REGISTERS.filter((r) => !byRegister.has(r));
  if (absent.length) console.log(`\n  registers with no coverage yet: ${absent.join(', ')}`);
  console.log('');
  return 0;
}

function cmdAddLocal(args) {
  const [id, filePath] = args;
  const opt = (name) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? null : args[i + 1];
  };
  if (!id || !filePath) {
    console.error('usage: node scripts/corpus.js add-local <id> <path> --register R --author A --year Y [--title T]');
    return 2;
  }
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id)) {
    console.error('id must contain only letters, numbers, dots, underscores, and hyphens');
    return 2;
  }
  const register = opt('register');
  if (!REGISTERS.includes(register)) {
    console.error(`--register must be one of: ${REGISTERS.join(', ')}`);
    return 2;
  }
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    console.error(`no such file: ${abs}`);
    return 2;
  }
  const text = fs.readFileSync(abs, 'utf8');
  const m = readManifest();
  if (m.documents.some((d) => d.id === id)) {
    console.error(`id already in manifest: ${id}`);
    return 2;
  }
  m.documents.push({
    id,
    title: opt('title') || id,
    author: opt('author') || 'unknown',
    year: opt('year') ? Number(opt('year')) : null,
    register,
    authorship: opt('authorship') || 'human-pre-llm',
    source: { type: 'local', path: abs, license: 'not-redistributed' },
    sha256: sha256(text),
    words: (text.match(/\S+/g) || []).length,
    added: new Date().toISOString().slice(0, 10),
  });
  writeManifest(m);
  console.log(`added ${id} (${(text.match(/\S+/g) || []).length} words). Text stays at ${abs}; only its hash is committed.`);
  return 0;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'fetch': process.exit(await cmdFetch(rest.includes('--force')));
      break;
    case 'verify': process.exit(cmdVerify());
      break;
    case 'list': process.exit(cmdList());
      break;
    case 'add-local': process.exit(cmdAddLocal(rest));
      break;
    default:
      console.error('usage: node scripts/corpus.js <list|fetch|verify|add-local>');
      process.exit(2);
  }
}

if (require.main === module) main();

module.exports = {
  readManifest,
  loadText,
  loadRows,
  rowsFromText,
  sha256,
  REGISTERS,
  AUTHORSHIP,
  stripGutenberg,
  htmlToText,
  applySlice,
  cmdList,
  fetchDoc,
  createPacer,
  retryAfterMs,
  writeCacheFile,
  FETCH_TIMEOUT_MS,
};
