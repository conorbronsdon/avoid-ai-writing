'use strict';

// Builds the two files of plugins/avoid-ai-writing-directory that differ from
// their canonical sources. The directory copy ships Markdown and JSON only, so
// the passages that tell the model to run bundled Node commands point at
// files that are not there. Each one is swapped for its manual fallback.
//
// Every rewrite is anchored: the old text must occur exactly once, or the
// build throws, so an edit to one of these passages in SKILL.md or
// examples/README.md fails the sync and the directory-plugin test instead of
// shipping a stale command. commandProblems() then catches a new command
// passage that no anchor knows about.
//
// scripts/sync-plugin-skill.sh writes the files with this module, and
// scripts/directory-plugin.test.js compares the shipped copies against it.
//
// Usage: node scripts/directory-skill.js skill|examples <source-file>

const fs = require('node:fs');

function replaceOnce(text, from, to, label) {
  const count = text.split(from).length - 1;
  if (count !== 1) {
    throw new Error(`directory-skill: anchor for ${label} found ${count} times (expected 1). `
      + 'The canonical passage changed; update scripts/directory-skill.js to match.');
  }
  return text.split(from).join(to);
}

function applyAll(text, rewrites) {
  const crlf = text.includes('\r\n');
  let out = crlf ? text.replace(/\r\n/g, '\n') : text;
  for (const [label, from, to] of rewrites) out = replaceOnce(out, from, to, label);
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

const NO_SCRIPTS = 'This copy of the skill ships no scripts';

const SKILL_REWRITES = [
  ['marks pass',
    'Copy only the editable paragraphs you changed into a scratch file named `<rewritten-prose>`; exclude quoted material, tables, attributed text, and untouched paragraphs. Never pass the complete target document to `--write` when it contains any of those regions. Run `node scripts/normalize-quotes.js <rewritten-prose> --reference <original> --write` from the installed skill directory; no explicit quote target is needed. Double quotes and single quotes/apostrophes are inferred independently from unprotected original prose: majority wins, ties use the first observed style, and no evidence leaves that family unchanged. An explicit house-style quote setting overrides inference with `--quotes straight` or `--quotes curly` (omit `--reference`). Apply the result only to editable spans; quoted material, code, tables and attributed text retain the exemptions above. If the bundled command cannot run, apply the same convention manually and report that the marks pass was not mechanically verified.',
    `Infer double quotes and single quotes/apostrophes independently from unprotected original prose: majority wins, ties use the first observed style, and no evidence leaves that family unchanged. An explicit house-style quote setting overrides inference. Apply the convention only to editable spans; quoted material, code, tables and attributed text retain the exemptions above. ${NO_SCRIPTS}, so apply the convention by hand and report that the marks pass was not mechanically verified.`],
  ['marks pass lead',
    'normalize quotes and apostrophes in the editable prose against that original before reviewing or delivering the result. The command processes all prose it receives; it does not recognize attribution or table semantics. ',
    'normalize quotes and apostrophes in the editable prose you changed, against that original, before reviewing or delivering the result. '],
  ['detector and diff',
    '**Bundled detector and diff (rewrite, detect, edit).** When Node runs and the installed skill directory has its `scripts/` folder, run `node scripts/detect.js --file <input> --context <mode> --source-mode <plain|rendered-markdown>` from that directory before the audit, taking `--context` from the [detector mode mapping](https://github.com/conorbronsdon/avoid-ai-writing/blob/main/references/patterns.md#detector-mode-mapping) and `rendered-markdown` for Markdown input; save pasted text to a scratch file first. Treat its hits as candidate matches under the editing contract. Use its counts for rate- and density-based rules, but it reports some metrics only above its own thresholds, so count by hand whenever it omits one the selected profile needs. In rewrite and edit modes, once the final text is assembled, run `node scripts/diff-spans.js <original> <final>` on the kept original and a scratch copy of Final rewrite, or the edited file, and write Changes or Edits made from its hunks, naming the rule behind each. A planned edit with no hunk, or a hunk with no rule, is a verification failure, not a change. If a command is missing or exits nonzero, keep the model-only path: without `detect.js`, say the detector did not run; without `diff-spans.js`, label Changes (rewrite) or Edits made (edit) model-only.',
    `**Detector and diff (rewrite, detect, edit).** ${NO_SCRIPTS}, so there is no detector or diff command to run. Say the detector did not run, count rate- and density-based metrics by hand, and label Changes (rewrite) or Edits made (edit) model-only. Before writing them, compare each claimed edit with the final text; a planned edit that the final text does not contain is not a change.`],
  ['style config',
    'applies a user-supplied JSON config and verifies the checkable subset of its mechanics with `node scripts/check-style.js <file> --config <path>` (exit 0 clean / 1 hard violation / 2 tool error). A config is JSON:',
    'applies a user-supplied JSON config. A config is JSON:'],
  ['style config status line',
    'Open the output by naming the resolved config (`Applying config examples/technical.json; checkable mechanics verified.`), the way the fallback below names its guide, so which mode ran is never ambiguous. If the bundled script is not installed or cannot run, apply the mechanics by hand and open with `Applying config <path>; mechanics applied manually, not verified.` instead.',
    `${NO_SCRIPTS}, so apply the mechanics by hand and open the output by naming the resolved config (\`Applying config examples/technical.json; mechanics applied manually, not verified.\`), the way the fallback below names its guide, so which mode ran is never ambiguous.`],
  ['style resolution',
    'loads that config (apply and verify);',
    'loads that config (apply it by hand);'],
  ['edit receipt',
    'Use `node scripts/edit-receipt.js ORIGINAL FINAL --json` to draft the receipt. In a private scratch copy set `passes`, each change\'s `rule`, `severity` and `reason`, and `retained` entries with `item` and `reason`. Rerun with `--notes COPY` and add `--json` for JSON output. Report mechanical failures and protected changes. If the tool cannot run, label the receipt model-only.',
    `${NO_SCRIPTS}, so draft the receipt by hand and label it model-only. Compare the delivered text against the original, and report protected changes.`],
  ['preservation validator',
    `**Mechanical check (optional, recommended for edit mode).** If the repo ships the detector engine, run the preservation validator against the before and after text:

\`\`\`bash
node detector/validate.js --residual-policy warn <original> <rewritten>
\`\`\`

This editorial policy keeps mechanical preservation errors blocking and reports residual pattern growth as a quality warning. Review each residual finding for applicability; a higher count alone does not establish content damage or authorize another edit. It also warns about possible claim changes, such as a lost negation, hedge or approximation; check each against the source. When the mechanical checks pass, report that no mechanical preservation errors were found, not that meaning was verified.`,
    `**Preservation check (recommended for edit mode).** ${NO_SCRIPTS}, so there is no preservation validator to run. Compare protected content and structure against the source by hand, and check that no sentence lost its only negation, every hedge or an approximation. Report the assessment as model-only and do not claim mechanical checks ran.`],
  ['validator scope',
    'The validator does not know which protected changes the user specifically requested. Retain its actual result and review such differences against the user\'s scope in a separate model-only assessment. Report an authorized difference as requiring that scope review instead of automatically restoring the original or calling the deterministic check a pass.',
    'Review protected changes the user specifically requested against the user\'s scope. Report an authorized difference as requiring that scope review instead of automatically restoring the original.'],
];

const EXAMPLES_REWRITES = [
  ['intro',
    `(\`--style ./house.json\`, or a bare name matching \`examples/<name>.json\`): it is applied, and
the checkable subset of its mechanics is verified deterministically (see the table below for
which rules gate the exit code and which are advisory). The files here are *examples of that
format*; copy one and edit it. They also serve as test fixtures: \`scripts/check-style.test.js\`
resolves bare \`--config\` names against this directory and asserts on their contents, so editing
or removing either file breaks the repository tests.`,
    `(\`--style ./house.json\`, or a bare name matching \`examples/<name>.json\`): the model applies
it. The full repository also ships a checker that verifies the checkable subset of its
mechanics (see the table below); this copy of the skill ships no scripts, so the mechanics are
applied by hand. The files here are *examples of that format*; copy one and edit it.`],
  ['bare name',
    'A bare name resolves by filename only: `--config technical` loads `technical.json`.',
    'A bare name resolves by filename only: `--style technical` loads `technical.json`.'],
  ['checker exit',
    ` For enforcement, use
Vale or write a config. The checker covers only the config path, so pointing it at an
unresolvable name exits 2 (a tool error).`,
    ` For enforcement, use
Vale or write a config.`],
  ['mechanics checker',
    `- **\`mechanics\`** (object) — output rules, of which the checkable subset is verified by
  \`node scripts/check-style.js <file> --config <config.json>\`:`,
    `- **\`mechanics\`** (object) — output rules. The last column says how the full repository's
  checker treats each one:`],
  ['normalize section',
    /\n## Normalize quote marks after a rewrite\n[\s\S]*$/,
    ''],
];

function applyExamples(text) {
  const crlf = text.includes('\r\n');
  let out = crlf ? text.replace(/\r\n/g, '\n') : text;
  for (const [label, from, to] of EXAMPLES_REWRITES) {
    if (from instanceof RegExp) {
      if (!from.test(out)) {
        throw new Error(`directory-skill: anchor for ${label} not found. `
          + 'The canonical passage changed; update scripts/directory-skill.js to match.');
      }
      out = out.replace(from, () => to);
    } else {
      out = replaceOnce(out, from, to, label);
    }
  }
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

const buildSkill = (text) => applyAll(text, SKILL_REWRITES);
const buildExamplesReadme = applyExamples;

// Command text that must not reach the directory copy: an instruction to run a
// bundled script, or a package-manager name. Returns one message per hit.
const COMMAND_RE = /\bnode\s+(?:scripts|detector)\/|\bnpm\b|\bnpx\b|\byarn\b|\bpnpm\b/g;
function commandProblems(text, label) {
  const problems = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const m of line.matchAll(COMMAND_RE)) problems.push(`${label}:${i + 1}: command text "${m[0]}"`);
  });
  return problems;
}

module.exports = { buildSkill, buildExamplesReadme, commandProblems };

if (require.main === module) {
  const [kind, file] = process.argv.slice(2);
  const build = { skill: buildSkill, examples: buildExamplesReadme }[kind];
  if (!build || !file) {
    console.error('usage: node scripts/directory-skill.js skill|examples <source-file>');
    process.exit(2);
  }
  try {
    process.stdout.write(build(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
