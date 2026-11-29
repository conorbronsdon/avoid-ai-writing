# Contributing

Thanks for helping improve this skill. It teaches an LLM (and now a deterministic
engine) to spot and fix AI-writing tells. Contributions are welcome — a few things
keep the project coherent.

## Choosing an issue

Check the assignee, comments, and linked PRs to see whether someone is already
working on an issue. For an unclaimed issue, leave a short comment letting us
know you're starting. We appreciate the heads-up, and you can begin right away:
you do not need to wait for assignment or maintainer confirmation. If someone
is already working on it, coordinate with them before duplicating their work.
If the issue explicitly needs a design decision before implementation, resolve
that question first.

Issues labeled `good first issue` are reserved for people making their first
contribution to this repository. Take only one for your first PR; leave the
others for fellow newcomers, including while your PR is awaiting review.

You are also welcome to propose your own issues and ideas.

> [!IMPORTANT]
> If you've already contributed here, choose a `help wanted` issue without the
`good first issue` label, propose another improvement, or help review and test
newcomer PRs. Please leave `good first issue`s for new contributors. 

## How the repo fits together

| Path | What it holds |
|------|---------------|
| `SKILL.md` | Entry instructions, severity tiers, output formats, and guardrails. |
| `references/patterns.md` | Canonical pattern catalog, word tiers, context and voice profiles. |
| `detector/patterns.js` | The deterministic engine — the executable subset of the rules. |
| `detector/CATEGORIES.md` | The map between references/patterns.md rules and detector `type`s. Keep it current. |
| `README.md` | The pitch and the numbered prose-pattern list. |
| [`GLOSSARY.md`](GLOSSARY.md) | One-line definitions of the project's terms, each linked to its canonical source. |
| `cursor-rules/`, `plugins/` | Editor and tool integrations. |
| `skills/` | The seven ChatGPT/Codex Skills and their validated connection graph. See [`OPENAI_PLUGIN.md`](OPENAI_PLUGIN.md); changes to `SKILL.md` modes or output can break them. |

## Adding or changing a rule

First decide which kind of rule it is:

- **Regex-detectable** (a phrase, a character, a structural shape) → add it to
  `references/patterns.md`, add the detection to `detector/patterns.js` with a new `type`, and
  add a row to `detector/CATEGORIES.md` section A. Cover it with a fixture in
  `detector/patterns.test.js` (both a true positive and a case that must *not*
  fire).
  The category contract in `detector/categories.test.js` requires each type
  to appear by name in that fixture file. The phrase-level gaps listed in its
  `LEGACY_UNCOVERED_TYPES` are explicit exceptions while #213 and the related
  false-positive fixes are open; remove an entry when its fixtures land, and
  never add one. The name check prevents omissions but does not replace
  assertions that the intended behavior fires and stays clean.
- **Judgment-only** (needs reading for meaning — tone, structure, name-dropping)
  → add it to `references/patterns.md` prose and list it under "Skill-only" in
  `detector/CATEGORIES.md`. There is no detector type for these.

Either way, a new `###` heading in `references/patterns.md` needs a row in
section D1 of `detector/CATEGORIES.md` (its detector types and editorial-card
IDs, if any), and a new tolerance-matrix row needs a D2 row naming its
heading. A heading that is not a rule goes in D4 with a reason. A new
editorial card needs its ID on its heading's D1 row and a D3 row whose types
match the card's **Detector types** line. The category contract test fails
until they are there.

If you are unsure which it is, open an issue first and we will sort it out.
The [pattern proposal form](https://github.com/conorbronsdon/avoid-ai-writing/issues/new?template=pattern_proposal.yml)
asks for what triage needs, including the example that must stay clean.

### Pattern-category count (detection catalog)

When you add or remove a detection `###` under `## What to remove or fix` in
`references/patterns.md` (not judgment-only prose or writer-side tests), CI
derives the new total and compares it to two literals. A `###` line inside a
fenced code block or an HTML comment is an example, not a category, and is
not counted. A judgment-only rule with its own `###` heading counts like any
other:

1. **`README.md`** — update the `**NN pattern categories**` feature bullet to
   match the derived count.
2. **`AGENTS.md`** — update the quoted `README "NN pattern categories" bullet`
   phrase in the pattern-count guidance so it matches the same number.

`scripts/check-pattern-count.sh` enforces both on every PR. Adding a word-table
row instead only requires bumping the separate `**NN-entry word replacement
table**` README bullet (same script).

## Editorial decision-card pilot

Selected catalog entries have an `ec-` rule ID, a partial detector mapping,
applicability conditions, and edit/keep/gap examples. Preserve those IDs and
existing section anchors when refining a card. Keep its source exceptions and
attribution; do not infer semantic equivalence from a detector mapping.

For a card change, include a justified edit and a contrasting must-preserve
case. Check scope, source uncertainty, authentic voice, protected content, and
missing information. Evaluate the delivered rewrite and any retained gap;
matching a preferred sentence or reducing a detector score is not the goal.
The pilot does not require converting the whole catalog or adding a rule DSL.

## Precision over recall

This skill is deliberately biased toward false negatives: a rule that wrongly
flags ordinary human writing is worse than one that misses a tell, because false
positives erode trust in every other rule. Before proposing a rule, ask who would
get flagged by mistake, and add carve-outs for the legitimate cases. A signal
that fires on most normal prose is not worth adding.

## Cite your sources

If your rule rests on a factual claim about how AI or humans write — "ChatGPT
emits curly quotes by default," "most writers rarely do X" — link a source for
it. These claims get checked, and some turn out wrong or more nuanced than they
first seem (smart quotes, for instance, are a typing-time default on macOS and in
Word, not a publication-step artifact). A claim with a citation can be verified;
an asserted one can't. Put the links in the PR description or inline in the rule.

When the source measured specific models, name the model family and the year next
to the claim (for example, "GPT-4o and Llama, 2025"). The catalog is one list for
every model family, with no per-family variants: an editor often can't tell which
model wrote a draft. External studies now report large per-family differences,
so a rule measured in one family should say so (#125). This is revisited once
#72 has at least two current families with 100 or more units each.

How much evidence a change needs depends on its direction:

- **Adding guidance or a new rule:** one source can be enough, including an
  industry study or a model vendor's own prompting guide. Name the source,
  the model family and the year, and say when it isn't peer reviewed.
- **Demoting or removing a rule, or dropping its authorship framing:** cite
  at least two independent sources that agree. A single study isn't enough to
  take a rule away. Independent means different authors working from
  different data; two articles reporting the same study count once.

## Language adaptations

This skill and its deterministic detector are calibrated for English. Start a
non-English adaptation in a separately maintained fork or repository, with its
own language-specific rules and release process. We can discuss bringing a
well-maintained adaptation into this repo later if its maintainers want shared
ownership and we can sustain its tests and review. A translated word list alone
does not establish that the rules work in another language.

Identify the target language, dialect, audience, and registers. Rebuild lexical
tiers from native-language writing rather than translating English entries;
check which structural rules transfer and add language-specific exceptions.
Show positive and must-not-fire examples across relevant registers, especially
ordinary human writing that a rule might flag. Describe your sample provenance,
what was measured, and what remains editorial judgment. Do not publish
authorship or false-positive claims without evidence for that language and
register. State known limitations, including dialect and formal-register cases.
Keep the upstream license and attribution when adapting this work.

To request a link in the [community section](README.md#community--multilingual),
open an issue with the repository URL, maintainer, language and dialect, a short
description of the native-language changes, evidence and limitations, and where
users should report problems. We review links for a clear scope, an accountable
maintainer, and honest claims. A link helps readers discover your adaptation;
it does not mean this repository maintains it or certifies its accuracy.

## Style guides and licensing

The rules from the [#88 license audit](https://github.com/conorbronsdon/avoid-ai-writing/issues/88), recorded here so nobody has to rediscover them:

- **This repo bundles no style guide it cannot verify the license for.** The `--style` layer is config-driven; users supply their own conventions.
- **Openly-licensed guides may ship later as example configs** (Google, Microsoft, GOV.UK, and 18F qualify), using Vale's attribution pattern: disclaim endorsement, name the license, link the guide upstream.
- **Paywalled guides (CMOS, APA, MLA, AP) are never shipped, in any form, under any name.** Passing one to `--style` falls through to the fallback that claims no compliance. The reason is trademark and verifiability, not maintenance burden.

## Development setup

Fork the repository and clone your fork. The Node minimum is `engines.node` in
`package.json`. The sync scripts also need Bash and Python 3. After editing
`SKILL.md` or `references/patterns.md`, regenerate the copies:

```bash
bash scripts/sync-plugin-skill.sh && bash scripts/sync-cursor-rules.sh
```

The next section covers running the full suite and a single test file.

## Run the tests

```bash
npm test
```

`npm test` runs every suite via `scripts/run-tests.js` and prints a combined
summary; earlier failures do not skip later files. To run one suite:

```bash
node scripts/run-tests.js detector/patterns.test.js
# or invoke the file directly:
node detector/patterns.test.js
```

`npm test` runs the engine fixtures and the `CATEGORIES.md` contract checks
(`node detector/categories.test.js` runs the contract alone): every
detector `type` must be documented, every documented type must be real, every
prose statement of the engine `type` total must match the code, and every
catalog heading, tolerance-matrix row and editorial card must be mapped in
section D. All must pass. No
dependencies to install; Node 18+ only.

## Documentation drift

The `SSOT / ssot` CI job checks repository-local Node requirements using
`.ssot-local.yaml` on every PR. `package.json` owns the detector's Node minimum;
README and contributor instructions carry checked copies. Existing generated
skill, version, and pattern-count checks keep their own ownership.

The separate `.ssot.yaml` and `promo-drift` workflow track cross-repo promotional
counts on release and schedule. Both workflows pin the checker revision; the
local PR check needs no sibling repositories or private credentials.

Registered drift, missing copies, and malformed manifests fail CI. Fix the
claim and its copies, and explain any change to canonical ownership or removed
locators. Do not remove checks merely to make a failure disappear.

Discovery is advisory and scans prose, not every source format or value. The
Node minimum needs its explicit locators. Historical releases, example corpora,
and generated bundles are excluded from discovery. The initial remaining
warnings are fictional funding/percentage examples and repeated editing-budget
guidance. Inspect a warning before registering a fact or excluding a path;
explicitly registered copies remain checked even in excluded files.

To reproduce CI, check out the checker revision pinned in
`.github/workflows/ssot.yml` into a sibling `ssot-check` directory, then run:

```bash
python3 ../ssot-check/ssot_check.py check --strict --manifest .ssot-local.yaml
python3 ../ssot-check/ssot_check.py discover --manifest .ssot-local.yaml --untracked-only --github-annotations
python3 scripts/check-ssot-controls.py ../ssot-check/ssot_check.py
```

The controls mutate disposable copies and verify drift, restoration, missing
locations/manifests, and invalid manifests. They also prove that history can be
excluded while a new unregistered current copy still warns without failing
`check`. Record useful findings, repeated warnings, and maintenance effort in
the pilot PR or a follow-up issue before expanding coverage.

## Write clean prose

This repo polices writing quality, so the prose you add has to clear the same
bar. Run your additions through the skill itself. Keep rule bullets terse and
lead with the directive — match the length and tone of the bullets already in
`SKILL.md`. Drop intensifiers like "strong" or "powerful"; let the rule stand on
its own.

Quote or backtick example vocabulary in changelog entries and docs; the self-scan
exempts quoted spans, inline code, code blocks, tables, and blockquotes.

## Changelog and versioning

Add an entry under `## [Unreleased]` in `CHANGELOG.md` when a change affects
users: detection or rewriting behavior, writing rules, public APIs or CLI
options, configuration, installation or packaging, compatibility, or security.

Skip the changelog for routine docs corrections, links, formatting, contributor
guidance, tests, and internal refactoring or CI maintenance with no user-facing
effect. Describe those changes in the PR. A docs or maintenance label does not
exempt a change that affects how the tool works, is installed or used, or is
supported.

When preparing a release, move its Unreleased entries under a dated, versioned
heading (`## [X.Y.Z] — YYYY-MM-DD`) and update the matching versions in
`SKILL.md`, `package.json`, the three plugin manifests, and the six hand-written
Skill frontmatters under `skills/` (every `skills/*/SKILL.md` except the
generated `skills/avoid-ai-writing/SKILL.md`). A release that adds a writing
rule needs a minor version bump. Exempt changes need no version bump; leave published
release entries intact.

After changing either canonical file, run `bash scripts/sync-plugin-skill.sh && bash scripts/sync-cursor-rules.sh`. This regenerates both bundles, `SKILL.full.md`, and the portable paste/Cursor artifacts; CI checks parity. Do not edit generated copies.

Maintainers should follow [the release recovery procedure](docs/releasing.md)
instead of moving a tag or reusing a published version after a failed run.

## Release checklist

The release workflow publishes when a version change reaches `main`, so merge
the version bump only when the release is ready.

1. Move the `## [Unreleased]` entries under a dated, versioned heading
   (`## [X.Y.Z] — YYYY-MM-DD`). A release that adds a writing rule needs a
   minor version bump.
2. Set the same version in the `SKILL.md` frontmatter, `package.json`,
   `plugins/avoid-ai-writing/.claude-plugin/plugin.json`,
   `plugins/avoid-ai-writing/.antigravity-plugin/plugin.json`,
   `.codex-plugin/plugin.json`, and the `version:` line of the six
   hand-written `skills/*/SKILL.md` files. The sync scripts do not write these
   versions; `scripts/validate-openai-plugin.py` fails when a Skill's version
   differs from the OpenAI manifest.
3. Run `bash scripts/sync-plugin-skill.sh && bash scripts/sync-cursor-rules.sh`.
   The first script fails when a manifest or `package.json` version differs
   from `SKILL.md`. It also rebuilds `plugins/avoid-ai-writing-directory/`,
   the copy submitted to Anthropic's plugin directory, and copies the Claude
   manifest into it, so that copy's version follows step 2 without a separate
   edit.
4. Run `npm test` and `python3 scripts/validate-openai-plugin.py . --json`.
   `scripts/directory-plugin.test.js` fails if the directory copy drifts or
   holds a file type the directory refuses.
5. After the release merges, open the submission in the plugin directory and
   choose **Submit latest version** so the listing picks up the new version.

If a release run fails, follow [the release recovery procedure](docs/releasing.md).
