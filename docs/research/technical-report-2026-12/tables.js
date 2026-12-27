'use strict';
// Usage: node tables.js > TABLES.md;  node tables.js hape > TABLES-HAPE.md
// Prints the study L and G results as Markdown. No number is typed by hand.
const load = () => [[['v3.22.0 (study L1)', require('./results-l1-v3.22.0.json')], ['fixed revision (study L2)', require('./results-l2-fixed.json')]], require('./results-g.json')];
const pct = (x) => (x * 100).toFixed(1) + '%';
const span = (v, f) => (v ? `${f(v[0])}–${f(v[1])}` : '');
const two = (x) => x.toFixed(2);
function render(L, g) {
  const out = ['# Generated tables', '', 'Written by `node tables.js`. Do not edit. Method and reading: [README.md](README.md).', ''];
  for (const [name, d] of L) {
    for (const unit of ['document', 'paragraph']) {
      for (const part of ['pooled', 'hc3', 'raid']) {
        const p = d.results[unit][part];
        out.push(`## ${name}, ${unit} units, ${part}`, '',
          `${p.units.human} human, ${p.units.machine} machine. Score ROC-AUC ${p.auc.score.toFixed(3)} (${span(p.auc.clusterInterval, (x) => x.toFixed(3))}).`, '',
          '| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |', '|---|---:|---:|---:|---:|---:|');
        const rows = Array.isArray(p.rows) ? p.rows : Object.entries(p.rows).map(([k, v]) => ({ name: k, ...v }));
        for (const r of rows) {
          const cell = (k, rate, w) => `${k} · ${pct(rate)} (${span(w, pct)})`;
          const ratio = r.clusterInterval ? two(r.ratio) + 'x' : r.status || 'interval withheld';
          out.push(`| \`${r.name}\` | ${cell(r.human, r.humanRate, r.humanWilson)} | ${cell(r.machine, r.machineRate, r.machineWilson)} | ${ratio} | ${span(r.clusterInterval, two)} | ${span(r.katz, two)} |`);
        }
        out.push('');
      }
    }
  }
  out.push('## Gate calibration (study G)', '', 'Human documents rejected by the pattern gate, Wilson 95% intervals.', '', '| Register | Documents | Any finding | More than 6 findings |', '|---|---:|---:|---:|');
  const gr = (x) => `${x.rejected} · ${pct(x.rate)} (${span(x.wilson, pct)})`;
  out.push(`| all | ${g.at0.documents} | ${gr(g.at0)} | ${gr(g.at6)} |`);
  for (const [k, r] of Object.entries(g.byRegister)) out.push(`| \`${k}\` | ${r.documents} | ${gr(r.at0)} | ${gr(r.at6)} |`);
  out.push('', `Clustered intervals for the pooled rates: ${span(g.at0.clusterInterval, pct)} and ${span(g.at6.clusterInterval, pct)}.`, '');
  return out.join('\n');
}

const loadHape = () => Object.fromEntries(['primary', 'terms', 'published', 'types'].map((p) => [p, require(`./results-h-${p}.json`)]));
const NAMES = { 'gpt-4o': 'GPT-4o', 'gpt-4o-mini': 'GPT-4o mini', 'llama-3-70B-Instruct': 'Llama 3 70B', 'llama-3-8B-Instruct': 'Llama 3 8B' };
function renderHape(H) {
  const models = Object.keys(NAMES);
  const head = (first) => [`| ${first} | Human | ${models.map((m) => NAMES[m]).join(' | ')} |`, `|---|---:|${models.map(() => '---:|').join('')}`];
  const ratio = (r) => (r.ratio95 ? `${two(r.ratio)}x (${span(r.ratio95, two)})` : r.status || 'withheld');
  // One line per measure: the human rate, then each model's rate and ratio.
  const lines = (byModel, f, keep = () => true) => Object.keys(byModel[models[0]]).filter(keep)
    .map((k) => `| \`${k}\` | ${f(byModel[models[0]][k], 'human', 'human')} | ${models.map((m) => `${f(byModel[m][k], 'model', m)} · ${ratio(byModel[m][k])}`).join(' | ')} |`);
  const three = (x) => x.toFixed(3);
  const share = (r, side) => pct(r[side]);
  // From the counts: the stored rate is already rounded, and rounding it again can move the last digit.
  const perMillion = (r, side, cls) => (r[side + 'Count'] / H.primary.words[cls] * 1e6).toFixed(1);
  const p = H.primary;
  const out = ['# Generated HAP-E tables', '', 'Written by `node tables.js hape`. Do not edit. Method and reading: [README.md](README.md).', '',
    `${p.documents} matched documents in each of five classes. Each cell is the model rate, then the ratio to the human rate with its paired 95% interval.`, '',
    '## H1 and H2, primary', '', '| Measure | Model | Human | Model rate | Ratio | 95% | 98.75% | Against 1 | Against 5–20 |', '|---|---|---:|---:|---:|---:|---:|---|---|'];
  for (const k of Object.keys(p.primary[models[0]])) {
    for (const m of models) {
      const r = p.primary[m][k]; const f = /per million/.test(k) ? perMillion : share;
      out.push(`| ${k} | ${NAMES[m]} | ${f(r, 'human', 'human')} | ${f(r, 'model', m)} | ${two(r.ratio)}x | ${span(r.ratio95, two)} | ${span(r.ratio9875, two)} | ${r.versusOne || ''} | ${r.versus5to20 || ''} |`);
    }
  }
  out.push('', '## H3, documents with a `tier1` finding, by register', '', ...head('Register'), ...lines(p.byRegister, share),
    '', '## H4, Tier 1A terms per million words', '', ...head('Term'), ...lines(H.terms.terms, perMillion),
    '', `Terms whose difference interval reaches 0 or below in two or more models: ${H.terms.weakTerms.map((t) => `\`${t.name}\` (${t.models.length})`).join(', ') || 'none'}.`,
    '', '## H5, published rates per million words', '', ...head('Proxy'), ...lines(H.published.published, perMillion, (k) => !/score|finding/.test(k)),
    '', '## H5, published document shares', '', ...head('Measure'), ...lines(H.published.published, share, (k) => /score|finding/.test(k)),
    '', '## H5, quantiles, shares and AUCs', '', ...head('Measure'));
  const ranks = H.published.ranks; const cell = (k) => (ranks[k] ? `${three(ranks[k].value)} (${span(ranks[k].ci95, three)})` : '');
  for (const s of [...new Set(Object.keys(ranks).map((k) => k.slice(k.indexOf('|') + 1)))]) out.push(`| ${s} | ${cell('human|' + s)} | ${models.map((m) => cell(`${m}|${s}`)).join(' | ')} |`);
  const regs = Object.keys(p.humanAlerts); const alert = (x) => `${pct(x.rate)} (${span(x.wilson, pct)})`;
  out.push('', '## H6, human alert rate by register', '', 'Share of human documents with the finding, Wilson 95% intervals.', '', `| Rule | ${regs.map((r) => `${r} (${p.humanAlerts[r].n})`).join(' | ')} |`, `|---|${regs.map(() => '---:|').join('')}`,
    `| any finding | ${regs.map((r) => alert(p.humanAlerts[r].anyFinding)).join(' | ')} |`,
    ...Object.keys(p.humanAlerts.all.byType).map((t) => `| \`${t}\` | ${regs.map((r) => alert(p.humanAlerts[r].byType[t])).join(' | ')} |`),
    '', '## Every detector rule, documents (post hoc)', '', 'Added after the plan was frozen. Exploratory, with no verdict rule.', '', ...head('Rule'), ...lines(H.types.types, share),
    '', '## What the HAP-E files can show', '', 'Characters in all documents of a class.', '', `| Character | Human | ${models.map((m) => NAMES[m]).join(' | ')} |`, `|---|---:|${models.map(() => '---:|').join('')}`,
    ...[['nonAscii', 'any non-ASCII character'], ['lineBreaks', 'line break'], ['emDash', 'em dash'], ['doubleHyphen', 'double hyphen']].map(([k, n]) => `| ${n} | ${['human', ...models].map((c) => H.types.limits.characters[c][k]).join(' | ')} |`),
    '', `Human documents with a finding other than \`em-dash\`: ${H.types.limits.humanAlertsWithoutEmDash.documents}, ${pct(H.types.limits.humanAlertsWithoutEmDash.rate)} (${span(H.types.limits.humanAlertsWithoutEmDash.wilson, pct)}).`, '');
  return out.join('\n');
}
module.exports = { render, load, renderHape, loadHape };
if (require.main === module) process.stdout.write(process.argv[2] === 'hape' ? renderHape(loadHape()) : render(...load()));
