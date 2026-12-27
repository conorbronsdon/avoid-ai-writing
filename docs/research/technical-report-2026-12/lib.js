// Shared statistics for the December 2026 technical report. No dependencies.
const fs = require('node:fs');
const crypto = require('node:crypto');

/** mulberry32: small, seeded, deterministic. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wilson(k, n, z = 1.96) {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n <= 0 || k < 0 || k > n) throw new Error(`bad count ${k}/${n}`);
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const s = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - s) / d), Math.min(1, (c + s) / d)];
}

/** Katz log interval for (a/n1) / (b/n0). Null when either count is zero. */
function katz(a, n1, b, n0, z = 1.96) {
  if (!a || !b) return null;
  const ln = Math.log((a / n1) / (b / n0));
  const se = Math.sqrt(1 / a - 1 / n1 + 1 / b - 1 / n0);
  return [Math.exp(ln - z * se), Math.exp(ln + z * se)];
}

/** Linear-interpolation quantile, sorting numerically. */
function quantile(values, p) {
  if (!values.length) throw new Error('empty sample');
  const s = Float64Array.from(values).sort();
  const h = (s.length - 1) * p;
  const i = Math.floor(h);
  return s[i] + (h - i) * ((s[i + 1] ?? s[i]) - s[i]);
}
const interval = (values, level = 0.95) => [quantile(values, (1 - level) / 2), quantile(values, 1 - (1 - level) / 2)];

/** AUC from two histograms over the same ordered bins; ties count half. */
function aucFromHist(pos, neg) {
  let below = 0; let u = 0; let nPos = 0;
  for (let i = 0; i < pos.length; i++) {
    u += pos[i] * (below + neg[i] / 2);
    below += neg[i];
    nPos += pos[i];
  }
  return nPos && below ? u / (nPos * below) : NaN;
}

/** The November audit's rule: five firings in each class, or no ratio interval. */
function ratioStatus(m, h) {
  if (!m && !h) return 'unobserved';
  if (!h) return 'machine only';
  if (!m) return 'human only';
  return m < 5 || h < 5 ? 'too few firings' : null;
}

/** Percentile interval over ratio draws. Withheld when over 2.5% are unusable. */
function ratioInterval(draws, level = 0.95) {
  const ok = draws.filter((x) => Number.isFinite(x) && x > 0);
  const dropped = draws.length - ok.length;
  return { ci: dropped > 0.025 * draws.length ? null : interval(ok, level), dropped };
}

/** Git blob ID of a file, with CRLF folded to LF so any checkout agrees. */
function gitBlob(file) {
  const body = Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  return crypto.createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
}
function requireBlob(file, expected) {
  const got = gitBlob(file);
  if (got !== expected) throw new Error(`${file} is blob ${got}, expected ${expected}`);
}

const round = (x, d = 4) => (x == null || !Number.isFinite(x) ? null : +x.toFixed(d));
const roundAll = (xs, d = 4) => (xs ? xs.map((x) => round(x, d)) : null);

/** Write a new file. Frozen results are never overwritten. */
function writeNew(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 1) + '\n', { flag: 'wx' });
}

module.exports = { rng, wilson, katz, quantile, interval, aucFromHist, ratioStatus, ratioInterval, gitBlob, requireBlob, round, roundAll, writeNew };
