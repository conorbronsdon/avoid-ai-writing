#!/usr/bin/env node
/**
 * Does Kaggle preprocessing move any PERSUADE firing? (#548)
 *
 * PERSUADE 2.0 essays carry name masks (Generic_Name, STUDENT_NAME, ...) and
 * no-break spaces. This scores every essay in both arms twice, at document
 * level with fp-measure's preparation and detector options: once as stored and
 * once with each mask replaced by a plain capitalized word and each no-break
 * space replaced by a space. It reports, per arm and type, how many essays
 * change firing state. It prints counts only, never text.
 *
 * Usage: node evals/l2-persuade/2026-11-29/artifact-check.js [--json] [--control]
 *
 * --control is the positive control: it replaces each mask with a Tier 1
 * phrase instead of a name, which must change `tier1` on some essays. If it
 * reports no change, the check cannot see a change and its clean result
 * means nothing.
 */

const path = require('node:path');

const ROOT = path.resolve(__dirname, '../../..');
const { readManifest, loadText, rowsFromText, sha256 } = require(path.join(ROOT, 'scripts/corpus.js'));
const { prepareUnits } = require(path.join(ROOT, 'scripts/fp-preprocess.js'));
const AIDetector = require(path.join(ROOT, 'detector/patterns.js'));

const MASK = /\b(?:Generic_[A-Za-z]+|[A-Z]+_NAME)\b/g;
const CONTROL = process.argv.includes('--control');
const clean = (text) => text.replace(MASK, CONTROL ? 'a rich tapestry to delve into' : 'Jordan').replace(/\u00a0/g, ' ');

function typesOf(text) {
  const [unit] = prepareUnits(text, 'document').decisions;
  const r = AIDetector.analyzeText(unit.text, { contextMode: 'general', sourceMode: 'plain' });
  return new Set((r.issues || []).map((x) => x.type));
}

const manifest = readManifest();
const out = {};
for (const id of ['persuade2-ell-en', 'persuade2-nonell-en']) {
  const doc = manifest.documents.find((d) => d.id === id);
  const text = loadText(doc);
  if (text === null || sha256(text) !== doc.sha256) throw new Error(id + ': cache missing or unverified');
  const changed = {};
  let affected = 0;
  let touched = 0;
  for (const row of rowsFromText(doc, text)) {
    const alt = clean(row.text);
    if (alt === row.text) continue;
    touched++;
    const a = typesOf(row.text);
    const b = typesOf(alt);
    let any = false;
    for (const t of new Set([...a, ...b])) {
      if (a.has(t) === b.has(t)) continue;
      any = true;
      const c = (changed[t] ||= { lostWhenCleaned: 0, gainedWhenCleaned: 0 });
      if (a.has(t)) c.lostWhenCleaned++;
      else c.gainedWhenCleaned++;
    }
    if (any) affected++;
  }
  out[id] = { essays: rowsFromText(doc, text).length, withMasksOrNbsp: touched, essaysWithAnyChange: affected, byType: changed };
}

if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2));
else {
  for (const [id, r] of Object.entries(out)) {
    console.log(`${id}: ${r.withMasksOrNbsp}/${r.essays} essays carry masks or no-break spaces; ${r.essaysWithAnyChange} change firing on any type`);
    for (const [t, c] of Object.entries(r.byType)) console.log(`  ${t.padEnd(24)} lost ${c.lostWhenCleaned}, gained ${c.gainedWhenCleaned}`);
  }
}
