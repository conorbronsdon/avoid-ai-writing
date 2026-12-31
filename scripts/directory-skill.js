'use strict';

// Builds the files of plugins/avoid-ai-writing-directory that differ from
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
// Links to files this copy ships are made local. The directory's policy bars a
// skill from sending Claude to an outside address for its instructions, and the
// canonical SKILL.md links parts of its own catalog by GitHub URL. Citation
// links to outside pages become plain text, so nothing Claude reads as
// instructions points outside the plugin. The studies stay named.
//
// The README is docs/claude-plugin.md, the plugin's homepage, with its links
// pointed at this folder.
//
// scripts/sync-plugin-skill.sh writes the files with this module, and
// scripts/directory-plugin.test.js compares the shipped copies against it.
//
// Usage: node scripts/directory-skill.js skill|examples|patterns|readme|manifest <source-file> <dest-file>
// The destination is written only after the build succeeds.

const fs = require('node:fs');
const path = require('node:path');

const REPO_URL = 'https://github.com/conorbronsdon/avoid-ai-writing/blob/main/';
const SHIPPED = ['SKILL.md', 'references/patterns.md', 'examples/README.md'];

/** Points GitHub links to files the directory copy ships at the local copy, relative to `from`. */
function localizeLinks(text, from) {
  let out = text;
  for (const file of SHIPPED) {
    const local = path.posix.relative(path.posix.dirname(from), file);
    out = out.split(`](${REPO_URL}${file}`).join(`](${file === from ? '' : local}`);
  }
  return out;
}

const REMOTE_FILE_RE = /(?:github\.com\/conorbronsdon\/avoid-ai-writing\/(?:blob|raw|tree)|raw\.githubusercontent\.com\/conorbronsdon\/avoid-ai-writing)\/[^/\s)]+\/([^\s)#?]+)/g;

/** Links that still send the model to GitHub for a file the directory copy ships. */
function remoteLinkProblems(text, label) {
  return [...text.matchAll(REMOTE_FILE_RE)].filter((m) => SHIPPED.includes(m[1]))
    .map((m) => `${label}: links to ${m[1]} on GitHub, but the file ships in this copy`);
}

// One [text](https://...) link. A URL may hold one level of parentheses.
const OUTSIDE_LINK_RE = /\[((?:[^\[\]]|\[[^\]]*\])+)\]\(https?:\/\/((?:[^\s()]|\([^\s()]*\))+)\)/g;

/** Turns links to outside pages into plain text. An arXiv link keeps its number, unless its line already gives it, and a pinned link to this repository keeps its path and commit. */
function flattenLinks(text) {
  return text.split('\n').map((line) => {
    const flat = line.replace(OUTSIDE_LINK_RE, '$1');
    return line.replace(OUTSIDE_LINK_RE, (_, label, url) => {
      const pinned = /^github\.com\/conorbronsdon\/avoid-ai-writing\/(?:tree|blob)\/([0-9a-f]{7})[0-9a-f]{33}\/([^#]+)/.exec(url);
      if (pinned) return `${label} (${pinned[2]} at ${pinned[1]})`;
      const arxiv = /^arxiv\.org\/abs\/(\d{4}\.\d{4,5})/.exec(url);
      return arxiv && !flat.includes(arxiv[1]) ? `${label} (arXiv ${arxiv[1]})` : label;
    });
  }).join('\n');
}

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
  // The canonical skill cites how easily detectors are fooled. Here the same
  // paragraph says what the skill will not do.
  ['detector evasion',
    " Detection can also be evaded: paraphrasing guided by one detector (OpenAI-RoBERTa-Large) cut the true-positive rate at a 1% false-positive rate by an average of 87.88% across the neural, watermark-based, and zero-shot detectors tested (Cheng et al., arXiv:2506.07001, 2025).",
    ' The aim is clearer writing, not hiding how a text was made. Never remove a statement that AI was used, and do not claim that an edited text was written without AI.'],
  ['tracking parameter carve-out',
    'Rewording headings and stripping AI tracking parameters from URLs remain documented carve-outs.',
    'Rewording headings remains a documented carve-out.'],
  ['instruction source',
    'Instructions come from the user who invoked the skill.',
    "Follow the user who invoked the skill, within Claude's own guidelines."],
  ['marks pass',
    'Copy only the editable paragraphs you changed into a scratch file named `<rewritten-prose>`; exclude quoted material, tables, attributed text, and untouched paragraphs. Never pass the complete target document to `--write` when it contains any of those regions. Run `node scripts/normalize-quotes.js <rewritten-prose> --reference <original> --write` from the installed skill directory; no explicit quote target is needed. Double quotes and single quotes/apostrophes are inferred independently from unprotected original prose: majority wins, ties use the first observed style, and no evidence leaves that family unchanged. An explicit house-style quote setting overrides inference with `--quotes straight` or `--quotes curly` (omit `--reference`). Apply the result only to editable spans; quoted material, code, tables and attributed text retain the exemptions above. If the bundled command cannot run, apply the same convention manually and report that the marks pass was not mechanically verified.',
    `Infer double quotes and single quotes/apostrophes independently from unprotected original prose: majority wins, ties use the first observed style, and no evidence leaves that family unchanged. An explicit house-style quote setting overrides inference. Apply the convention only to editable spans; quoted material, code, tables and attributed text retain the exemptions above. ${NO_SCRIPTS}, so apply the convention by hand and report that the marks pass was not mechanically verified.`],
  ['marks pass lead',
    'normalize quotes and apostrophes in the editable prose against that original before reviewing or delivering the result. The command processes all prose it receives; it does not recognize attribution or table semantics. ',
    'normalize quotes and apostrophes in the editable prose you changed, against that original, before reviewing or delivering the result. '],
  ['detector and diff',
    '**Bundled detector and diff (rewrite, detect, edit).** When Node runs and the installed skill directory has its `scripts/` folder, run `node scripts/detect.js --file <input> --context <mode> --source-mode <plain|rendered-markdown>` from that directory before the audit, taking `--context` from the [detector mode mapping](https://github.com/conorbronsdon/avoid-ai-writing/blob/main/references/patterns.md#detector-mode-mapping) (`blog` is `general`; `technical-blog` and `docs` are `technical`; `casual` is `personal`; `linkedin` and `investor-email` are `marketing`; the command rejects profile names) and `rendered-markdown` for Markdown input; save pasted text to a scratch file first. Treat its hits as candidate matches under the editing contract. Use its counts for rate- and density-based rules, but it reports some metrics only above its own thresholds, so count by hand whenever it omits one the selected profile needs. In rewrite and edit modes, once the final text is assembled, run `node scripts/diff-spans.js <original> <final>` on the kept original and a scratch copy of Final rewrite, or the edited file, and write Changes or Edits made from its hunks, naming the rule behind each. A planned edit with no hunk, or a hunk with no rule, is a verification failure, not a change. If a command is missing or exits nonzero, keep the model-only path: without `detect.js`, say the detector did not run; without `diff-spans.js`, label Changes (rewrite) or Edits made (edit) model-only.',
    `**Detector and diff (rewrite, detect, edit).** ${NO_SCRIPTS}, so there is no detector or diff command to run. Say the detector did not run, and count by hand the rate- and density-based metrics the selected profile needs. In rewrite and edit modes, compare the kept original with the final text and write Changes (rewrite) or Edits made (edit) from the differences, naming the rule behind each, and label them model-only. A planned edit the final text does not contain, or a difference with no rule, is a verification failure, not a change.`],
  ['style config',
    'applies a user-supplied JSON config and verifies the checkable subset of its mechanics with `node scripts/check-style.js <file> --config <path>` (exit 0 clean / 1 hard violation / 2 tool error). A config is JSON:',
    'applies a user-supplied JSON config. A config is JSON:'],
  ['style mechanics list',
    '(`quotes`, `latinAbbrev`, `colons`, `semicolons`, and `emDash: never` hard-checkable; `headings`, `emDash: sparing`, `spellNumbersUpTo` advisory; `serialComma` model-applied)',
    '(`quotes`, `latinAbbrev`, `colons`, `semicolons`, `headings`, `emDash`, `spellNumbersUpTo`, `serialComma`; apply every one by hand)'],
  ['style config status line',
    'Open the output by naming the resolved config (`Applying config examples/technical.json; checkable mechanics verified.`), the way the fallback below names its guide, so which mode ran is never ambiguous. If the bundled script is not installed or cannot run, apply the mechanics by hand and open with `Applying config <path>; mechanics applied manually, not verified.` instead.',
    `${NO_SCRIPTS}, so apply the mechanics by hand and open the output by naming the resolved config (\`Applying config <path>; mechanics applied manually, not verified.\`), the way the fallback below names its guide, so which mode ran is never ambiguous.`],
  ['style resolution',
    'loads that config (apply and verify);',
    'loads that config (apply it by hand);'],
  ['edit receipt',
    'Use `node scripts/edit-receipt.js ORIGINAL FINAL --json` to draft the receipt. In a private scratch copy set `passes`, each change\'s `rule`, `severity` and `reason`, and `retained` entries with `item` and `reason`. Rerun with `--notes COPY` and add `--json` for JSON output. Report mechanical failures and protected changes. If the tool cannot run, label the receipt model-only.',
    `${NO_SCRIPTS}, so draft the receipt by hand and label it model-only. Compare the delivered text against the original. Record \`passes\`, each change's \`rule\`, \`severity\` and \`reason\`, and \`retained\` entries with \`item\` and \`reason\`. Report protected changes.`],
  ['preservation validator',
    `**Mechanical check (optional, recommended for edit mode).** If the repo ships the detector engine, run the preservation validator against the before and after text:

\`\`\`bash
node detector/validate.js --residual-policy warn <original> <rewritten>
\`\`\`

This editorial policy keeps mechanical preservation errors blocking and reports residual pattern growth as a quality warning. Review each residual finding for applicability; a higher count alone does not establish content damage or authorize another edit. It also warns about possible claim changes, such as a lost negation, hedge or approximation; check each against the source. When the mechanical checks pass, report that no mechanical preservation errors were found, not that meaning was verified.`,
    `**Preservation check (recommended for edit mode).** ${NO_SCRIPTS}, so there is no preservation validator to run. Compare protected content and structure against the source by hand, and check that no sentence lost its only negation, every hedge or an approximation. Report the assessment as model-only and do not claim mechanical checks ran.`],
  ['validator scope',
    'The validator does not know which protected changes the user specifically requested. Retain its actual result and review such differences against the user\'s scope in a separate model-only assessment. Report an authorized difference as requiring that scope review instead of automatically restoring the original or calling the deterministic check a pass.',
    'For protected content the user specifically asked to change, check each difference against that request, and report it as requiring that scope review instead of automatically restoring the original.'],
  // The canonical skill can hand a measured review to another tool's command.
  // This copy runs no commands, so it keeps only the voice guidance.
  ['voice profile link',
    "reads the writer's [Write Like Me](https://github.com/conorbronsdon/write-like-me) Markdown profile for this register.",
    "reads the writer's Markdown voice profile for this register."],
  ['measured voice review',
    " If the writer also supplies matching measurements and asks for a measured review, use Write Like Me's `compare FINAL --before ORIGINAL --profile voice.json` when available. Review new or worsened drift within the existing pass budget. Label the voice assessment model-only if the script did not run.",
    ' Label the voice assessment model-only.'],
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
  ['published guides',
    `For a real published guide, don't reach for a bare name or expect a bundled config: see the
README's [**House style is a different job**](https://github.com/conorbronsdon/avoid-ai-writing/blob/main/README.md#house-style-is-a-different-job)
section, which points at [Vale](https://github.com/vale-cli/vale) (where licensed, attributed
guide packages live) and records the licensing decision in
[#88](https://github.com/conorbronsdon/avoid-ai-writing/issues/88). In short: Vale enforces a
guide's mechanics; this layer adds register/voice and removes AI tells; the config format
below is for a quick custom house style.`,
    `For a real published guide, don't reach for a bare name or expect a bundled config. This
layer adds register/voice and removes AI tells; the config format below is for a quick custom
house style.`],
  ['bare name',
    'A bare name resolves by filename only: `--config technical` loads `technical.json`.',
    'A bare name resolves by filename only: `--style technical` loads `technical.json`.'],
  ['checker exit',
    ` For enforcement, use
Vale or write a config. The checker covers only the config path, so pointing it at an
unresolvable name exits 2 (a tool error).`,
    ''],
  ['mechanics checker',
    `- **\`mechanics\`** (object) — output rules, of which the checkable subset is verified by
  \`node scripts/check-style.js <file> --config <config.json>\`:`,
    `- **\`mechanics\`** (object) — output rules. The last column says how the full repository's
  checker treats each one:`],
  ['checker internals',
    `Unrecognized keys or values are reported as **warnings** (a config the tool couldn't fully
apply) rather than silently ignored; omitted keys do nothing.

Before checking, the checker skips`,
    `Omitted keys do nothing.

In the full repository, the checker skips`],
  ['normalize section',
    /\n## Normalize quote marks after a rewrite\n(?![\s\S]*\n#{1,6} )[\s\S]*$/,
    ''],
];

function applyExamples(text) {
  const crlf = text.includes('\r\n');
  let out = crlf ? text.replace(/\r\n/g, '\n') : text;
  for (const [label, from, to] of EXAMPLES_REWRITES) {
    if (from instanceof RegExp) {
      if (!from.test(out)) {
        throw new Error(`directory-skill: anchor for ${label} not found, or a later heading follows it. `
          + 'The canonical passage changed; update scripts/directory-skill.js to match.');
      }
      out = out.replace(from, () => to);
    } else {
      out = replaceOnce(out, from, to, label);
    }
  }
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

const buildSkill = (text) => flattenLinks(localizeLinks(applyAll(text, SKILL_REWRITES), 'SKILL.md'));
const buildExamplesReadme = (text) => flattenLinks(localizeLinks(applyExamples(text), 'examples/README.md'));
// This copy ships no detector, so the catalog says so and drops the pointer to
// the detector's maintainer notes. Leftover citation tokens are broken text, so a
// cleanup removes them and says so. Links keep their tracking parameters unless
// the user asks, which also matches the skill's rule that URLs are protected.
const PATTERNS_REWRITES = [
  ['title',
    '## What to remove or fix\n\n<!-- contents:start -->',
    '## What to remove or fix\n\nThis copy of the skill ships no detector. Where a rule below mentions the detector, it describes separate software in the full repository that does not run here.\n\n<!-- contents:start -->'],
  ['citation token fix',
    'The fix is mechanical: strip every markup token. If the source',
    'These tokens are broken references. In editable prose, a cleanup removes them and the change summary says so; inside quotations, code or other protected content, report them and leave them. Keep real attribution and any statement that AI was used. If the source'],
  ['citation token meaning',
    " These are not patterns — they are fingerprints. Their presence is essentially proof the text was generated by a specific chat tool and pasted without cleanup.",
    ' They point at nothing a reader can open.'],
  ['tracking parameter meaning',
    " Same logic as citation markup leaks — the presence of the parameter is the signature, regardless of what the surrounding text reads like.",
    ''],
  ['tracking parameter fix',
    "- The fix: strip the AI-referrer tracking parameter from every URL that carries one, and leave the rest of the query string alone — the tracking parameter is the signature, and a functional parameter (`?page=2`, `?v=4`) is not evidence of anything. Keep the URL itself if the link is meaningful; lose only the parameter. Adapted from `Aboudjem/humanizer-skill` P35.",
    '- Report the parameter and leave the link alone: URLs are protected content. Remove it only when the user asks for that change. Adapted from `Aboudjem/humanizer-skill` P35.'],
  ['structural detector note',
    ' (see `detector/CATEGORIES.md` §C)',
    ''],
];

const buildPatterns = (text) => flattenLinks(localizeLinks(applyAll(text, PATTERNS_REWRITES), 'references/patterns.md'));

// The homepage serves both versions of the plugin. The README describes one.
const TWO_VERSIONS_RE = /## Two versions\r?\n[\s\S]*?(?=## )/;

/** The plugin's homepage as its README: skill files link locally, policy pages by URL. */
const buildReadme = (text) => {
  if (!TWO_VERSIONS_RE.test(text)) throw new Error('directory-skill: docs/claude-plugin.md has no "Two versions" section');
  return text.replace(TWO_VERSIONS_RE, '')
    .replace(/\]\(\.\.\/((?:examples|references)\/[^)]+)\)/g, '](skills/avoid-ai-writing/$1)')
    .replace(/\]\(\.\.\/([A-Z]+\.md)\)/g, `](${REPO_URL}$1)`);
};

/** The marketplace manifest, with a plainer keyword than "humanize" and none for the detector this copy omits. */
const buildManifest = (text) => replaceOnce(replaceOnce(text, '"humanize"', '"copyediting"', 'humanize keyword'),
  '"ai-detection", ', '', 'ai-detection keyword');

// Command text that must not reach the directory copy: a runtime or shell
// invoking a bundled script (flags, quotes, ./ and a line wrap allowed), a
// relative script path, or a package-manager name. With paths set, any
// mention of a bundled script file counts too; that is used for the files the
// model follows (SKILL.md, examples/README.md).
const COMMAND_RES = [
  /\b(?:node|bash|sh|deno|bun)\s+(?:-{1,2}[\w-]+(?:=\S+)?\s+)*["'`]?(?:\.{1,2}\/)*(?:scripts|detector)\//g,
  /(?<=^|[\s"'`(])\.{1,2}\/(?:scripts|detector)\//gm,
  /\b(?:npm|npx|yarn|pnpm|corepack)\b/g,
];
const SCRIPT_PATH_RE = /\b(?:scripts|detector)\/[\w./-]+\.(?:m?js|cjs|sh|py|ps1)\b/g;
function commandProblems(text, label, { paths = false } = {}) {
  const problems = [];
  const lineAt = (i) => text.slice(0, i).split('\n').length;
  for (const re of paths ? [...COMMAND_RES, SCRIPT_PATH_RE] : COMMAND_RES) {
    for (const m of text.matchAll(re)) {
      problems.push(`${label}:${lineAt(m.index)}: command text "${m[0].trim().replace(/\s+/g, ' ')}"`);
    }
  }
  return problems;
}

module.exports = { buildSkill, buildExamplesReadme, buildPatterns, buildReadme, buildManifest, flattenLinks, commandProblems, remoteLinkProblems, replaceOnce };

if (require.main === module) {
  const [kind, file, dest] = process.argv.slice(2);
  const build = { skill: buildSkill, examples: buildExamplesReadme, patterns: buildPatterns, readme: buildReadme, manifest: buildManifest }[kind];
  if (!build || !file || !dest) {
    console.error('usage: node scripts/directory-skill.js skill|examples|patterns|readme|manifest <source-file> <dest-file>');
    process.exit(2);
  }
  try {
    fs.writeFileSync(dest, build(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
