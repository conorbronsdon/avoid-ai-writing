/**
 * Avoid AI Writing — PERSUADE 2.0 sampler
 *
 * Builds a matched English-language-learner (ELL) slice of the human corpus
 * from PERSUADE 2.0 (Crossley et al. 2024, https://github.com/scrosseye/persuade_corpus_2.0,
 * CC BY 4.0). The writers are US students in grades 6 to 12. ELL status comes
 * from the dataset's `ell_status` column, not from how an essay reads.
 *
 * This is US secondary-school ELL writing, not adult second-language writing.
 * Anything measured here says "US secondary ELL essays" and no more.
 *
 * Why a matched draw: the question is whether a detector type fires more on
 * ELL writing than on non-ELL writing *on the same task*. Pooling ELL essays
 * against books and blog posts would mix register with language status. So
 * each sampled ELL essay is paired with a non-ELL essay answering the same
 * prompt, at the same grade where the data allow it.
 *
 * The training CSV is one row per annotated discourse element, so each essay's
 * full text repeats across many rows, and the file (617 MB) is longer than the
 * longest string V8 allows. It is streamed: hashed as it arrives, decoded, cut
 * at record boundaries and parsed in pieces. Nothing is emitted unless the
 * upstream bytes match the SHA-256 and length pinned in the manifest, because
 * a Google Drive link is not an immutable address.
 */

const crypto = require('node:crypto');
const { parseCsv } = require('./csv-lite.js');

const PERSUADE_URL = 'https://drive.usercontent.google.com/download?id=13phHyDzIsb0MHyJr6q-B-qIa9P2tM135&export=download&confirm=t';
const DOWNLOAD_TIMEOUT_MS = 900000;

/**
 * Index just past the first record boundary at or after `from`, or -1.
 * Field values contain newlines, so a newline ends a record only outside
 * quotes. `text` always starts at a record boundary, and CSV escapes a quote
 * inside a field by doubling it, so a newline is outside quotes exactly when
 * the quotes before it are even in number. Content cannot fake a boundary.
 */
function recordBoundary(text, from) {
  let quotes = 0;
  for (let i = 0; i < from; i++) if (text.charCodeAt(i) === 34) quotes++;
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) quotes++;
    else if (c === 10 && quotes % 2 === 0) return i + 1;
  }
  return -1;
}
const ESSAY_ID = /^[0-9A-F]{12}$/;
const KEEP = ['essay_id_comp', 'competition_set', 'full_text', 'prompt_name', 'task', 'grade_level', 'ell_status', 'holistic_essay_score'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, rand) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const wordCount = (s) => (s.match(/\S+/g) || []).length;

/**
 * Stream the CSV, verify its bytes, and return one record per essay.
 * Essays whose `essay_id_comp` was mangled into a float ("4.45649E+11") are
 * dropped rather than keyed, since a mangled id can collide. Their rows,
 * distinct ids, and ids whose rows carry more than one text are counted.
 */
async function loadEssays(spec, opts) {
  const fetchImpl = opts.fetchImpl || fetch;
  const url = opts.url || PERSUADE_URL;
  const chunkChars = opts.chunkChars || 8_000_000;
  const res = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(opts.timeoutMs || DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for PERSUADE 2.0 download`);
  const type = res.headers.get('content-type') || '';
  if (/text\/html/i.test(type)) throw new Error(`expected the CSV, got ${type} (a Drive interstitial or error page)`);

  const hash = crypto.createHash('sha256');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let header = null;
  let pending = '';
  let rows = 0;
  const mangled = new Map(); // id -> first full_text seen
  const mangledMixed = new Set();
  let mangledRows = 0;
  const essays = new Map();

  const consume = (text) => {
    const parsed = parseCsv((header ? header.join(',') + '\n' : '') + text);
    if (parsed.truncated) throw new Error('CSV chunk ended inside a quoted field; record boundary was wrong');
    if (!header) header = parsed.header;
    for (const col of KEEP) if (!header.includes(col)) throw new Error(`PERSUADE CSV has no ${col} column`);
    for (const r of parsed.rows) {
      rows++;
      if (r.competition_set !== 'train') throw new Error(`unexpected competition_set ${JSON.stringify(r.competition_set)}`);
      const id = r.essay_id_comp;
      if (!ESSAY_ID.test(id)) {
        mangledRows++;
        if (!mangled.has(id)) mangled.set(id, r.full_text);
        else if (mangled.get(id) !== r.full_text) mangledMixed.add(id);
        continue;
      }
      const prev = essays.get(id);
      const rec = Object.fromEntries(KEEP.map((k) => [k, r[k]]));
      if (!prev) essays.set(id, rec);
      else if (KEEP.some((k) => prev[k] !== rec[k])) throw new Error(`essay ${id} has inconsistent rows`);
    }
  };

  const drain = (final) => {
    while (pending.length > (final ? 0 : chunkChars)) {
      let cut = -1;
      if (final) cut = pending.length;
      else {
        cut = recordBoundary(pending, chunkChars);
        if (cut === -1) return;
      }
      // The first piece carries the header line; later pieces get it prepended.
      const piece = pending.slice(0, cut);
      pending = pending.slice(cut);
      consume(piece);
      if (final) return;
    }
  };

  for await (const chunk of res.body) {
    const buf = Buffer.from(chunk);
    hash.update(buf);
    bytes += buf.length;
    pending += decoder.decode(buf, { stream: true });
    drain(false);
  }
  pending += decoder.decode();
  const digest = hash.digest('hex');
  if (bytes !== spec.sourceBytes || digest !== spec.sourceSha256) {
    throw new Error(`PERSUADE 2.0 upstream changed: got ${bytes} bytes, sha256 ${digest}; pinned ${spec.sourceBytes} bytes, sha256 ${spec.sourceSha256}`);
  }
  drain(true);
  if (spec.sourceRows != null && rows !== spec.sourceRows) {
    throw new Error(`parsed ${rows} CSV records, expected ${spec.sourceRows}`);
  }
  return { essays, rows, mangled: { ids: mangled.size, rows: mangledRows, idsWithMoreThanOneText: mangledMixed.size } };
}

/**
 * Seeded matched draw. For each prompt, in name order: shuffle that prompt's
 * ELL essays and take up to `perPrompt`; pair each with an unused non-ELL essay
 * on the same prompt, same grade first, nearest grade otherwise. Matching is
 * greedy in shuffled order, so it does not maximise same-grade pairs when
 * fallbacks compete; in the pinned draw both fallbacks are forced by a
 * shortage of grade-12 non-ELL essays. Prompt mix is
 * identical in both arms by construction.
 */
function drawPairs(essays, spec) {
  const { perPrompt, seed, minWords = 150 } = spec;
  const byPrompt = new Map();
  const excluded = { ell_missing: 0, below_min_words: 0 };
  for (const e of [...essays.values()].sort((a, b) => a.essay_id_comp.localeCompare(b.essay_id_comp))) {
    const ell = e.ell_status.trim();
    if (ell !== 'Yes' && ell !== 'No') { excluded.ell_missing++; continue; }
    if (wordCount(e.full_text) < minWords) { excluded.below_min_words++; continue; }
    if (!byPrompt.has(e.prompt_name)) byPrompt.set(e.prompt_name, { ell: [], non: [] });
    byPrompt.get(e.prompt_name)[ell === 'Yes' ? 'ell' : 'non'].push(e);
  }
  const rand = mulberry32(seed);
  const pairs = [];
  let exactGrade = 0;
  for (const prompt of [...byPrompt.keys()].sort()) {
    const { ell, non } = byPrompt.get(prompt);
    const ellPick = shuffle(ell, rand).slice(0, perPrompt);
    const pool = shuffle(non, rand);
    const used = new Set();
    for (const a of ellPick) {
      let best = -1;
      let bestGap = Infinity;
      for (let i = 0; i < pool.length; i++) {
        if (used.has(i)) continue;
        const gap = Math.abs(Number(pool[i].grade_level) - Number(a.grade_level));
        if (gap < bestGap) { best = i; bestGap = gap; if (gap === 0) break; }
      }
      if (best === -1) throw new Error(`prompt ${JSON.stringify(prompt)} has fewer non-ELL than ELL essays`);
      used.add(best);
      if (bestGap === 0) exactGrade++;
      pairs.push({ prompt, ell: a, non: pool[best], gradeGap: bestGap });
    }
  }
  return { pairs, excluded, exactGrade };
}

function describe(list) {
  const count = (key) => list.reduce((acc, e) => ((acc[key(e)] = (acc[key(e)] || 0) + 1), acc), {});
  const words = list.map((e) => wordCount(e.full_text)).sort((a, b) => a - b);
  const scores = list.map((e) => Number(e.holistic_essay_score));
  const mean = (xs) => Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 100) / 100;
  return {
    n: list.length,
    by_grade: count((e) => e.grade_level),
    by_task: count((e) => e.task),
    by_holistic_score: count((e) => e.holistic_essay_score),
    holistic_score_mean: mean(scores),
    words_median: words[Math.floor(words.length / 2)],
    words_mean: mean(words),
    with_masked_names: list.filter((e) => /\bGeneric_\w+|\b[A-Z]+_NAME\b/.test(e.full_text)).length,
    with_nbsp: list.filter((e) => e.full_text.includes(' ')).length,
  };
}

const memo = new Map();

/**
 * @param {object} spec
 * @param {'ell'|'non-ell'} spec.group  which arm of the matched sample to emit
 * @param {number} spec.perPrompt       max ELL essays per prompt
 * @param {number} spec.seed
 * @param {number} [spec.minWords]
 * @param {string} spec.sourceSha256    pinned SHA-256 of the upstream CSV bytes
 * @param {number} spec.sourceBytes     pinned length of the upstream CSV
 * @param {number} [spec.sourceRows]    expected CSV record count, a parse check
 * @param {object} [opts]               test seams: fetchImpl, url, chunkChars
 */
async function build(spec, log = () => {}, opts = {}) {
  if (!['ell', 'non-ell'].includes(spec.group)) throw new Error(`spec.group must be "ell" or "non-ell", got ${JSON.stringify(spec.group)}`);
  if (!spec.sourceSha256 || !spec.sourceBytes) throw new Error('spec.sourceSha256 and spec.sourceBytes are required');
  // Both arms come from one draw. Within one process, download once.
  const { group, ...shared } = spec;
  const run = async () => {
    const loaded = await loadEssays(shared, opts);
    return { loaded, drawn: drawPairs(loaded.essays, shared) };
  };
  // Injected fetches (tests) bypass the memo so each call sees its own source.
  if (opts.fetchImpl) return finish(await run(), group, log);
  const key = JSON.stringify(shared);
  if (!memo.has(key)) {
    const job = run();
    memo.set(key, job);
    job.catch(() => memo.delete(key));
  }
  return finish(await memo.get(key), group, log);
}

function finish({ loaded, drawn }, group, log) {
  const { pairs, excluded, exactGrade } = drawn;
  const pick = group === 'ell' ? 'ell' : 'non';
  const selected = pairs.map((p, i) => {
    const e = p[pick];
    return {
      id: `persuade2-${e.essay_id_comp}`,
      essay_id_comp: e.essay_id_comp,
      model: 'human',
      class: 'human',
      register: 'academic',
      domain: p.prompt,
      l2_status: group,
      grade: Number(e.grade_level),
      paired: `persuade2-pair-${String(i).padStart(3, '0')}`,
      text: e.full_text.trim(),
    };
  });
  selected.sort((a, b) => a.id.localeCompare(b.id));
  const byPrompt = {};
  for (const p of pairs) byPrompt[p.prompt] = (byPrompt[p.prompt] || 0) + 1;
  const warnings = [];
  if (pairs.length < 300) warnings.push(`${pairs.length} matched pairs (want >= 300)`);
  if (exactGrade < pairs.length) warnings.push(`${pairs.length - exactGrade} pairs matched to the nearest grade, not the same grade`);
  for (const w of warnings) log(`  NOTE: ${w}`);
  log(`  persuade2 ${group}: ${selected.length} essays from ${Object.keys(byPrompt).length} prompts`);
  return {
    jsonl: selected.map((r) => JSON.stringify(r)).join('\n') + '\n',
    stats: {
      selected: selected.length,
      arm: describe(pairs.map((p) => p[pick])),
      matching: { pairs: pairs.length, same_grade: exactGrade, by_prompt: byPrompt },
      source: { csv_records: loaded.rows, essays: loaded.essays.size, mangled_ids_dropped: loaded.mangled.ids, mangled_id_rows_dropped: loaded.mangled.rows, mangled_ids_with_more_than_one_text: loaded.mangled.idsWithMoreThanOneText, ...excluded },
      warnings,
    },
  };
}

module.exports = { build, drawPairs, recordBoundary, PERSUADE_URL };
