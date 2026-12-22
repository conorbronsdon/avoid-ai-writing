'use strict';
// Usage: node tables.js > TABLES.md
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
module.exports = { render, load };
if (require.main === module) process.stdout.write(render(...load()));
