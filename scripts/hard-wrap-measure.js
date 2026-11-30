#!/usr/bin/env node
/**
 * Avoid AI Writing — hard-wrap (#122) corpus measurement
 *
 * Why this exists and why it is not `fp-measure`:
 *
 *   - fp-preprocess.js line 7: "Only ordinary hard-wrapped prose is folded" —
 *     the FP harness unwraps exactly the line structure this check looks for,
 *     so measuring hard-wrap fires on preprocessed paragraphs is circular.
 *   - fp-measure.js line 210 passes only { contextMode, sourceMode } to
 *     analyzeText(); it never sets destination, so the scan is never armed.
 *
 * This harness feeds RAW text through analyzeText() with
 * { destination: 'literal-newlines' } and reports what actually fires.
 *
 * Sources (all hash-verified by corpus.js verify, or content-addressed here):
 *
 *   negative  corpus/cache/*.txt — the human-control corpus, raw as fetched
 *             (blogs, essays, RFCs, 1995 w3c mail), minus the two dataset
 *             documents handled below.
 *   negative  corpus/cache/hc3-en.txt — HC3 human answers (300 rows).
 *   context   corpus/cache/raid-en.txt — RAID English rows (270 rows).
 *   negative  RAID verse / poetry rows (domain == 'poetry' inside raid-en.txt;
 *             intentional line breaks / verse control).
 *   positive  GitHub PR/issue bodies from public REST API, discussion-heavy
 *             sorts, optionally cached outside the repo at /tmp/gh-bodies.json
 *             (local prerequisite, bodies are never written into this repository;
 *             only their URLs and sha256 hashes are printed). Schema is:
 *             Array<{ repo: string, number: number, url: string, body: string }>.
 *
 * Limitations, stated where the numbers are read:
 *
 *   - GitHub bodies were sampled from 5 repos' most-discussed PRs/issues, not
 *     from a random draw; the firing positives are reported as selected from
 *     the sample, with the full sample's fire rate, not as a population rate.
 *   - HC3 is a head-window sample of one corpus snapshot (see dataset-hc3.js).
 *   - RAID verse rows are whatever the sanctioned raid-en sampling kept
 *     (minWords 60); rows shorter than 60 words never entered the file.
 *   - LF, CRLF, and lone CR are natively supported by the detector; CRLF→LF
 *     transforms serve as invariant parity checks, while period→comma and
 *     URL-line removal approximate rule effects.
 *
 * Usage: node scripts/hard-wrap-measure.js [--github /tmp/gh-bodies.json]
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const AIDetector = require("../detector/patterns.js");

const OPT = { destination: "literal-newlines" };
const ROOT = path.resolve(__dirname, "..");
const CACHE = path.join(ROOT, "corpus", "cache");
const MANIFEST = path.join(ROOT, "corpus", "manifest.json");

const hardWrapHits = (text) =>
  AIDetector.analyzeText(text, OPT).issues.filter((i) => i.type === "hard-wrap-artifact");

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

function lineProfile(text) {
  const lines = text.split(/\r?\n/);
  const band = lines.filter((l) => {
    const w = [...l.trimEnd()].length;
    return w >= 60 && w <= 90;
  });
  const lens = lines.map((l) => [...l.trimEnd()].length).sort((a, b) => a - b);
  return {
    lines: lines.length,
    band: band.length,
    median: lens[Math.floor(lens.length / 2)] || 0,
    crlf: text.includes("\r"),
    hasNewline: /\r?\n/.test(text),
  };
}

// ── Counterfactual transforms (diagnostics, see header) ─────────────────
// Sentence-ending lines treated as clause-continuations instead of run breaks.
const periodToComma = (t) => t.replace(/([.!?])(\r?\n)/g, ",$2");
// URL-only lines dropped entirely (proposed exclusion).
const stripUrlLines = (t) =>
  t
    .split(/\r?\n/)
    .filter((l) => !/^\s*https?:\/\/\S+$/.test(l))
    .join("\n");
// CRLF normalized to LF (invariant / parity check; CRLF and lone CR are natively supported).
const toLf = (t) => t.replace(/\r\n/g, "\n");

/**
 * Count paragraphs with >=3 consecutive lines inside the 60-90 band, ignoring
 * every line-class and mid-clause rule. The gap between this surface count and
 * the engine's fires is what the structure/eligibility gates remove.
 */
function bandParagraphs(text) {
  let best = 0;
  let run = 0;
  for (const line of text.split(/\r?\n/)) {
    const w = [...line.trimEnd()].length;
    if (line.trim() !== "" && w >= 60 && w <= 90) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
  }
  return best;
}

function measureSet(name, items, opts = {}) {
  // items: [{ id, text }]
  const rows = items.map((it) => {
    const prof = lineProfile(it.text);
    const hits = hardWrapHits(it.text);
    return { ...it, prof, fire: hits.length > 0, issue: hits[0] && hits[0].text };
  });
  const fired = rows.filter((r) => r.fire);
  console.log(`\n### ${name}`);
  console.log(
    `n=${rows.length}  fires=${fired.length} (${((100 * fired.length) / (rows.length || 1)).toFixed(1)}%)` +
      `  with-internal-newlines=${rows.filter((r) => r.prof.hasNewline).length}` +
      `  crlf=${rows.filter((r) => r.prof.crlf).length}`
  );
  const bandTotal = rows.reduce((a, r) => a + r.prof.band, 0);
  const lineTotal = rows.reduce((a, r) => a + r.prof.lines, 0);
  console.log(
    `lines in 60-90 col band: ${bandTotal}/${lineTotal} (${((100 * bandTotal) / (lineTotal || 1)).toFixed(2)}%)`
  );
  const surface = rows.filter((r) => bandParagraphs(r.text) >= 3).length;
  console.log(
    `raw surface: ${surface}/${rows.length} rows have a paragraph of >=3 band lines (before line-class/mid-clause/CR gates)`
  );

  if (opts.detail) {
    for (const r of fired.slice(0, 20)) {
      console.log(`  FIRE ${r.id} band=${r.prof.band}/${r.prof.lines} :: ${r.issue}`);
    }
  }
  if (opts.counterfactuals) {
    for (const [label, fn] of opts.counterfactuals) {
      const newly = [];
      let n = 0;
      for (const r of rows) {
        if (hardWrapHits(fn(r.text)).length > 0) {
          n += 1;
          if (!r.fire) newly.push(r.id);
        }
      }
      console.log(
        `  counterfactual [${label}]: fires ${n}/${rows.length} (${((100 * n) / (rows.length || 1)).toFixed(1)}%)` +
          (n === fired.length ? " — no change" : ` — Δ${n - fired.length >= 0 ? "+" : ""}${n - fired.length}`)
      );
      for (const id of newly.slice(0, 8)) console.log(`      newly fires: ${id}`);
    }
  }
  return rows;
}

const DEFAULT_COUNTERFACTUALS = [
  ["period→comma on line ends", periodToComma],
  ["URL-only lines removed", stripUrlLines],
  ["CRLF→LF parity check", toLf],
];
// Levers chained with LF normalization for parity verification.
const CHAINED_ON_LF = [
  ["CRLF→LF parity check", toLf],
  ["LF normalized + period→comma", (t) => periodToComma(toLf(t))],
  ["LF normalized + URL-only stripped", (t) => stripUrlLines(toLf(t))],
  ["LF normalized + both", (t) => stripUrlLines(periodToComma(toLf(t)))],
];

function loadJsonl(file) {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function main() {
  const args = process.argv.slice(2);
  const ghPath = args.includes("--github")
    ? args[args.indexOf("--github") + 1]
    : "/tmp/gh-bodies.json";

  console.log("hard-wrap (#122) corpus measurement");
  console.log(`engine: detector/patterns.js with ${JSON.stringify(OPT)}`);

  // ── Negative: raw human corpus documents ──────────────────────────────
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8"));
  const datasetIds = new Set(["hc3-en", "raid-en"]);
  const humanDocs = [];
  for (const doc of manifest.documents) {
    if (datasetIds.has(doc.id)) continue;
    const file = path.join(CACHE, `${doc.id}.txt`);
    if (!fs.existsSync(file)) continue;
    humanDocs.push({ id: `${doc.id} [${doc.register}]`, text: fs.readFileSync(file, "utf8") });
  }
  const corpusRows = measureSet("human corpus docs (raw as fetched)", humanDocs, { detail: true });
  const byRegister = {};
  for (const r of corpusRows) {
    const reg = /\[([^\]]+)\]/.exec(r.id);
    const key = reg ? reg[1] : "?";
    byRegister[key] = byRegister[key] || { n: 0, fire: 0 };
    byRegister[key].n += 1;
    if (r.fire) byRegister[key].fire += 1;
  }
  console.log(
    "  by register: " +
      Object.entries(byRegister)
        .map(([k, v]) => `${k} ${v.fire}/${v.n}`)
        .join(", ")
  );
  // CRLF parity on the same negatives: confirm LF and CRLF behavior is identical.
  const crlfDocs = humanDocs.filter((d) => d.text.includes("\r"));
  const crlfFires = crlfDocs.filter((d) => hardWrapHits(toLf(d.text)).length > 0);
  console.log(
    `  CRLF docs: ${crlfDocs.length}; with LF normalization ${crlfFires.length} fire` +
      ` [${crlfFires.map((d) => d.id.split(" ")[0]).join(", ")}]`
  );

  // ── Negative: HC3 human answers ───────────────────────────────────────
  const hc3 = loadJsonl(path.join(CACHE, "hc3-en.txt"));
  const hc3Human = hc3
    .filter((r) => r.class === "human")
    .map((r) => ({ id: `${r.id}`, text: r.text }));
  measureSet("HC3 human answers (raw)", hc3Human, {
    detail: true,
    counterfactuals: DEFAULT_COUNTERFACTUALS,
  });

  // ── RAID: verse / poetry negative control + all-rows context ────────
  const raid = loadJsonl(path.join(CACHE, "raid-en.txt"));
  measureSet(
    "RAID rows — all (context)",
    raid.map((r) => ({ id: `${r.domain}/${r.class}/${r.model}/${r.id.slice(0, 8)}`, text: r.text })),
    { detail: true }
  );
  const poetry = raid.filter((r) => r.domain === "poetry");
  const poetryRows = measureSet(
    "RAID verse rows (negative control)",
    poetry.map((r) => ({ id: `${r.class}/${r.model}/${r.id.slice(0, 8)}`, text: r.text })),
    { detail: true, counterfactuals: DEFAULT_COUNTERFACTUALS }
  );
  const poLines = poetryRows.map((r) => r.prof.lines).sort((a, b) => a - b);
  console.log(
    `  poetry row shape: median lines/row=${poLines[Math.floor(poLines.length / 2)]},` +
      ` rows with >=1 band line: ${poetryRows.filter((r) => r.prof.band >= 1).length}/${poetryRows.length},` +
      ` rows with >=3 band lines: ${poetryRows.filter((r) => r.prof.band >= 3).length}/${poetryRows.length}`
  );
  // Line-width distribution: what width band, if any, would even see this text?
  const poLineLens = poetry
    .flatMap((r) => r.text.split(/\r?\n/))
    .map((l) => [...l.trimEnd()].length)
    .sort((a, b) => a - b);
  const pct = (p) => poLineLens[Math.floor((poLineLens.length - 1) * p)];
  console.log(
    `  poetry line widths (n=${poLineLens.length}): p25=${pct(0.25)} p50=${pct(0.5)} p75=${pct(0.75)} p90=${pct(0.9)};` +
      ` lines <=90 cols: ${((100 * poLineLens.filter((w) => w <= 90).length) / poLineLens.length).toFixed(1)}%;` +
      ` lines in [40,90]: ${((100 * poLineLens.filter((w) => w >= 40 && w <= 90).length) / poLineLens.length).toFixed(1)}%`
  );

  // ── Positive: real GitHub PR/issue bodies ─────────────────────────────
  if (fs.existsSync(ghPath)) {
    const bodies = JSON.parse(fs.readFileSync(ghPath, "utf8"));
    const items = bodies.map((b) => ({
      id: `${b.repo}#${b.number} (${b.url}) sha256=${sha256(b.body).slice(0, 16)}`,
      text: b.body,
      meta: b,
    }));
    const ghRows = measureSet("GitHub PR/issue bodies (sampled)", items, {
      detail: true,
      counterfactuals: CHAINED_ON_LF,
    });
    const byRepo = {};
    for (const r of ghRows) {
      const repo = r.id.split("#")[0];
      byRepo[repo] = byRepo[repo] || { n: 0, fire: 0, crlf: 0 };
      byRepo[repo].n += 1;
      if (r.fire) byRepo[repo].fire += 1;
      if (r.prof.crlf) byRepo[repo].crlf += 1;
    }
    console.log(
      "  by repo: " +
        Object.entries(byRepo)
          .map(([k, v]) => `${k} fire=${v.fire}/${v.n} crlf=${v.crlf}`)
          .join(", ")
    );
    const fired = ghRows.filter((r) => r.fire);
    console.log(`  firing positives under the CURRENT engine (URLs; bodies stay out of the repo):`);
    for (const r of fired) console.log(`    ${r.id} band=${r.prof.band}/${r.prof.lines}`);
    const notFired = ghRows.filter((r) => !r.fire && r.prof.hasNewline);
    console.log(
      `  non-firing bodies with internal newlines: ${notFired.length} (counterfactual rows above bound each proposed rule)`
    );
  } else {
    console.log(`\n### GitHub bodies: ${ghPath} not found — run the fetch step first`);
  }

  console.log("\nLimitations: see the header of scripts/hard-wrap-measure.js.");
}

main();
