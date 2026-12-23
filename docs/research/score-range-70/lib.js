// Shared helpers for the #70 score-range measurements.
const fs = require('fs');

// ISSUE_WEIGHTS is internal to detector/patterns.js; read the object literal from source.
function issueWeights(file) {
  const src = fs.readFileSync(file, 'utf8');
  if (!src.includes('const ISSUE_WEIGHTS = {')) throw new Error('Cannot locate ISSUE_WEIGHTS');
  const start = src.indexOf('const ISSUE_WEIGHTS = {') + 'const ISSUE_WEIGHTS = '.length;
  let depth = 0;
  let end = start;
  for (; end < src.length; end++) {
    if (src[end] === '{') depth++;
    if (src[end] === '}' && --depth === 0) { end++; break; }
  }
  if (depth !== 0) throw new Error('Unclosed ISSUE_WEIGHTS');
  return Function('return ' + src.slice(start, end))();
}

// Sorted element at floor(p * n).
function quantile(values, p) {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

// L2-regularized logistic regression by batch gradient descent.
function fit(X, y, l2 = 1.0, iterations = 400, rate = 0.1) {
  const k = X[0].length;
  const w = new Array(k).fill(0);
  let b = 0;
  for (let e = 0; e < iterations; e++) {
    const g = new Array(k).fill(0);
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      const z = b + X[i].reduce((s, x, j) => s + x * w[j], 0);
      const err = 1 / (1 + Math.exp(-z)) - y[i];
      gb += err;
      for (let j = 0; j < k; j++) g[j] += err * X[i][j];
    }
    for (let j = 0; j < k; j++) w[j] -= rate * (g[j] / X.length + l2 * w[j] / X.length);
    b -= rate * gb / X.length;
  }
  return (x) => b + x.reduce((s, v, j) => s + v * w[j], 0);
}

// Out-of-fold scores from deterministic 5-fold cross-validation (fixed LCG seed).
function cvScores(X, y, fitter, folds = 5) {
  // Preserve the original floating-point ordering to reproduce the frozen split.
  // Rounding loses low bits. This is a deterministic ordering, not an exact integer LCG.
  let seed = 7;
  const order = X.map((_, i) => [i, (seed = (seed * 1103515245 + 12345) % 2147483648)])
    .sort((a, b) => a[1] - b[1]).map(([i]) => i);
  const scores = new Array(X.length);
  for (let f = 0; f < folds; f++) {
    const test = order.filter((_, k) => k % folds === f);
    const train = order.filter((_, k) => k % folds !== f);
    const model = fitter(train.map((i) => X[i]), train.map((i) => y[i]));
    for (const i of test) scores[i] = model(X[i]);
  }
  return scores;
}

module.exports = { issueWeights, quantile, fit, cvScores };
