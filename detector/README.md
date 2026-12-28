# Detector engine

`patterns.js` is the executable expression of this skill's pattern rules — a
zero-dependency, build-step-free detection engine that scores text for
AI-writing tells. It runs identically in Node (`>=18`) and in the browser.

The skill's `references/patterns.md` is the human-readable catalog of rules; this engine is
the deterministic, testable implementation of the regex-detectable subset, plus
stylometric and AI-tool-fingerprint detectors that don't make sense as prose.
See [`CATEGORIES.md`](./CATEGORIES.md) for the rule ↔ category mapping that keeps
the two in sync.

## Run it

### From npm

Install the published detector package in another project:

```bash
npm install avoid-ai-writing-detector
```

```js
const AIDetector = require("avoid-ai-writing-detector");
const result = AIDetector.analyzeText("Your text here…");
console.log(result.score, result.label, result.issues.length);
```

### From the command line

The published package exposes an `avoid-ai-writing` command that scores a file
or stdin and prints the full result as JSON:

```bash
npx --package avoid-ai-writing-detector avoid-ai-writing draft.md
cat draft.md | npx --package avoid-ai-writing-detector avoid-ai-writing --context technical
```

### As a CI or pre-commit gate

`avoid-ai-writing-gate` turns the existing detector into a pass/fail interface
for automation. It intentionally gates on deterministic `issues.length` per
file rather than the composite score:

```bash
avoid-ai-writing-gate --glob "**/*.md" --context technical
avoid-ai-writing-gate --threshold 0 docs/strict-policy.md
avoid-ai-writing-gate --threshold 2 docs/guide.md README.md
avoid-ai-writing-gate --json --glob "**/*.md"
```

Exit codes:

- `0`: every scanned file is at or below the finding threshold;
- `1`: at least one file exceeds the threshold;
- `2`: usage, glob-expansion, file-read, UTF-8, or unscannable-input error (including documents above the detector's 10,000-word limit and unsegmented-script documents the engine declined to score).

The `--json` flag formats scan results as structured JSON on standard output with `schemaVersion`, per-file entries (`path`, `findings`, `pass`, `types`), and aggregates (`pass`, `totalFindings`, `failedFiles`).

The GitHub Action in `action.yml` exposes `glob`, `threshold`, `context`,
and `source-mode` inputs, and outputs `pass`, `total-findings`, and `failed-files`.
The CLI, Action, and shipped pre-commit hook default to **6 findings per file**
with `technical` context and `rendered-markdown` source mode.

The [dated gate calibration](../evals/gate-calibration/2026-10-15.md) binds the
human-control measurements to the exact detector and corpus revision. It records
rejection counts and per-register percentiles, including the under-sampled
single-document `technical-blog` slice. Results can change as detector rules
change; they are not a live rate for every later revision. Use
`--threshold 0` when a repository deliberately wants a strict zero-findings
policy. The corpus predates current model generations, so this threshold is a
practical writing-quality default, not an AI-authorship accuracy claim.

This gate does not run `validate.js`: preservation checks compare **two**
versions of a document, while CI/pre-commit detection inspects one snapshot.
Run the preservation validator separately when an automated rewrite is part of
the workflow.

### From a local checkout

Use the repository directly when developing or validating detector changes:

```bash
npm test          # all suites; failures in one file still run the rest (no deps)
node scripts/run-tests.js detector/patterns.test.js   # one suite
node detector/patterns.test.js                        # same, direct
```

```js
const AIDetector = require("./detector/patterns.js");
const result = AIDetector.analyzeText("Your text here…");
console.log(result.score, result.label, result.issues.length);
```

### In the browser

Load `patterns.js` as a plain script — it self-registers as a global
`AIDetector` (the `module.exports` block is guarded and only runs under
CommonJS).

## `analyzeText(text, options?)` → result

| Field | Type | Meaning |
|---|---|---|
| `score` | `0–100` | 0 = clean, 100 = heavy AI |
| `label` | string | scored: `Clean` (0) / `Minimal AI signals` (1–15) / `Some AI patterns` (16–35) / `Moderate AI signals` (36–60) / `Strong AI signals` (61–80) / `Heavy AI patterns` (81–100). Unscored: `Empty` / `Too short` / `Unsupported script` / `Text too long` |
| `issues[]` | `{type, text, severity, …}` | one entry per detected pattern; `type` keys map to [`CATEGORIES.md`](./CATEGORIES.md); `severity` values are listed under [Severity and P-tiers](#severity-and-p-tiers) |
| `stats` | object | `wordCount`, per-tier counts, `contextMode`, `sourceMode`, masked-span counts, `denseAIVocab`, normalization flags, etc. |
| `document_classification` | string | `HUMAN_ONLY` / `MIXED` / `AI_ONLY` (shape mirrors GPTZero for swap-in), or `UNSCORED` on the early-exit paths |
| `class_probabilities` | `{human, mixed, ai}` | sums to exactly 1.0 |
| `confidence_category` | `low` / `medium` / `high` | |
| `highlight_sentence_for_ai` | region[] | sentence spans with source offsets (trimmed of boundary whitespace, so `text.slice(start, end)` is the sentence) + per-region score, for UI highlighting |

The four unscored labels share one result shape: `score` 0,
`document_classification` `UNSCORED`, an even `class_probabilities` split, and
`confidence_category` `low`. Branch on that classification rather than on the
score, since clean text also scores 0 and is labeled `Clean`. `Unsupported
script` marks a document dominated by an unsegmented script (Chinese/Japanese:
Han and kana characters, whose language has no inter-word spaces for
`countWords` to split on) that was declined, not scored. An incidental place
name or single Han character in otherwise English text does not qualify;
Korean (Hangul) is space-separated and scores normally.

`options.contextMode` accepts `general` (default), `technical`, `marketing`, and
`personal`. Technical mode suppresses flags that are legitimate in code-adjacent
prose (e.g. Title Case headers and eight technical-legitimate terms: `robust`,
`comprehensive`, `seamless`, `ecosystem`, `leverage`, `facilitate`, `underpin`,
`streamline`); `marketing` and `personal` are accepted and reported in
`stats.contextMode`, but currently score the same as `general`.
Invalid modes fall back to `general` and set `stats.contextModeFallback` to the
value you passed. The accepted modes are exported as `CONTEXT_MODES`.

The skill's context profiles map to `contextMode` as follows:

| Skill profile | Detector mode | What differs |
|---|---|---|
| `linkedin` | `marketing` | The skill applies the LinkedIn tolerance profile; detector `marketing` currently scores like `general`. |
| `blog` | `general` | The skill applies the default blog tolerance profile; detector uses baseline behavior. |
| `technical-blog` | `technical` | The skill applies technical-blog tolerances; detector enables technical-context suppressions. |
| `investor-email` | `marketing` | The skill applies stricter investor-email tolerances; detector `marketing` currently scores like `general`. |
| `docs` | `technical` | The skill applies docs tolerances; detector enables technical-context suppressions. |
| `casual` | `personal` | The skill applies casual tolerances; detector `personal` currently scores like `general`. |

See [`references/patterns.md`](../references/patterns.md#detector-mode-mapping)
for the full context-profile definitions and tolerance matrix.

`options.sourceMode` accepts `plain` (default) or `rendered-markdown`. Rendered
Markdown mode masks initial YAML frontmatter and HTML comments before pattern
matching and document metrics run. Frontmatter may use LF, CRLF, or CR line
endings and must begin with a YAML mapping entry after any leading blank or
comment lines; this keeps ordinary prose between thematic breaks visible.
Comment markers inside fenced or inline code remain visible code, while an
actual unclosed comment is masked through end of file.

Masking preserves the input length and line endings so issue and
sentence-highlight offsets still address the original source. The result
reports `sourceMode`, `sourceModeFallback`, `maskedFrontmatter`, and
`maskedHtmlComments` in `stats`. When an explicit invalid source mode falls
back to `plain`, `sourceModeFallback` retains the requested value, including
falsy values; without a fallback it is `undefined`. The accepted modes are
exported as `SOURCE_MODES`.

Comment contents are fully excluded in rendered mode. Use plain mode or a
source-hygiene linter when TODO placeholders inside comments should still be
reported.

`options.destination` accepts `'literal-newlines'` or is left unset. Setting it
to `'literal-newlines'` arms the `hard-wrap-artifact` scan (#122): a run of three
or more prose lines wrapped at 60–90 columns that ends mid-clause (no terminal
punctuation, followed by a lowercase continuation, a clause-punctuation line
ending, or an unpunctuated letter, digit, closing-bracket, or quote ending
before another paragraph line), reported once per run as a style-only finding.
Runs that rely on unpunctuated endings (rather than qualifying through clause
or period endings alone) must also include at least one lowercase-start
continuation (#574); as known limits, an unpunctuated wrapped paragraph whose
continuations all start with capitals or digits stays silent, and an
unpunctuated mixed-case enjambed stanza in the 60–90 column band with at least
one lowercase line start fires. A run in which *every*
line ends in clause punctuation is not reported (#570): that is a block written
one clause per line — long-line verse, a postal address — and unwrapping it
would destroy the author's lineation, whereas an editor's column wrap leaves at
least one line ending on a bare word. The destination alone
gates the scan: it runs in both source modes, and LF and CRLF input both count
as one line break — the caller's source bytes are never rewritten, so reported
offsets stay aligned with the original text. Line breaks are LF, CRLF,
and lone CR: U+2028 and U+2029 are not treated as breaks, so text separated
by them is scanned as one line. Whether the destinations this scan serves
render those separators as line breaks is an open design question (#571);
until it is settled, the scan does not split on them. Only an unset or unknown
destination keeps the finding silent. Fenced and inline code, indentation,
headings, blockquotes, lists, tables, thematic breaks, link reference
definitions, and explicit hard breaks (trailing two spaces or backslash) are
excluded; quoted and ignored regions were already masked before the scan. Four
narrow shape exclusions apply on top, in both source modes: URI-only lines (a
link list); sign-off blocks (a closed greeting opener at a paragraph start,
ending at a blank line, the document end, or eight lines, and only when that
window carries an email
address); YAML front matter (line 0 opens with `---`, a closing `---` follows,
and the first substantive line is a YAML mapping entry — the same three legs
as the rendered pipeline's frontmatter mask, computed inside the scan so no
other check's plain-mode masking changes; in `rendered-markdown` the pipeline
mask already blanks these lines); and raw HTML blocks (a tag alone on its line
opens a skip to the matching closer, capped at 100 lines, failing open when no
closer exists). An invalid destination value falls back to unset, and
`stats` reports `destination` (the effective value or `null`) and
`destinationFallback` (the rejected request, else `undefined`), mirroring `sourceMode` / `sourceModeFallback`, on every return path. The
finding carries score weight 0, so the composite 0–100 score, label,
probabilities, and highlights are byte-identical with the option on or off;
however, it still appends an issue to `issues[]` and increments
`stats.patternCount`, so count-based gates (`avoid-ai-writing-gate`) can be
affected when the destination option is armed.

In both source modes, `<!-- avoid-ai-writing:ignore-start -->` and
`<!-- avoid-ai-writing:ignore-end -->` exclude everything between them, markers
included, before any other pass runs. Matching is case-insensitive. A marker
counts only as a whole line: the full comment, at most three spaces of indent,
and nothing else on the line. Markers inside fenced code, indented code, inline
code, running prose, or quotations therefore do nothing, as do markers inside an HTML `<pre>`, `<code>`,
`<script>`, or `<style>` element, inside another HTML comment, or in initial
YAML frontmatter, in either source mode. Markers are found in one
left-to-right scan: whichever of these constructs opens first owns the text
until its own close, so a fence inside a comment and a comment inside a fence
are both inert. An unclosed construct runs to the end of the text. Starts nest:
the region runs from the outermost start to its matching end. An unclosed start
runs to the end of the text, and an end with no open start is ignored. Masking
preserves offsets, and `stats.ignoredRegions` counts the regions.

In both source modes, quoted material does not count against the writer. Every
Markdown blockquote line (`> `, `>> `, or the compact `>text`) is excluded,
whether it stands alone or in a block, and `stats.quotedLines` counts them. A
line such as `>=5` or `>5` is a comparison, not a quote. The content of each
double-quoted span (straight `"…"` or curly `“…”`, one line, up to 300 characters) is
blanked, and `stats.maskedQuotes` counts the spans. A nested quotation
escaped as a pair (`\"…\"`) stays inside the span, within the same
300-character limit. A straight quote right
after a letter or digit, such as the inch mark in `15"`, cannot open a span,
and a span never crosses a backtick, so a quotation holding inline code is
still scored. Single quotes are left alone because
apostrophes in contractions and possessives would pair up across ordinary
prose. Zero-width characters, lookalike letters, and roleplay markers inside a
quotation or blockquote do not raise the normalization flag.

### HTML and extracted text

The detector reads source text. HTML source is scored as text with its tags in
place; there is no HTML-to-text pipeline, and `rendered-markdown` is a
Markdown source mode, not one. HTML comments, ignore markers, and `<pre>`,
`<code>`, `<script>`, and `<style>` elements are handled as described above.
The em dash rate skips a list separator in either form: `- **Term** — gloss`
in Markdown, or an `<li>` whose first child is a `<strong>`, `<b>`, or `<a>`
lead term of at most five words, followed by the dash, in HTML. Minified
HTML with several `<li>` items on one line gets the same check. A longer
bold span is a clause, and its dash counts. Text copied out of a rendered page has
lost that structure, so `Term — gloss` lines count as prose dashes; score the
Markdown or HTML source instead. Dashes inside fenced blocks and inline code
spans on a single line do not count; indented code blocks are not masked, and a fence that never
closes runs to the end of the text.

Sentence-length `uniformity` leaves out Markdown glossary entries, since they
are parallel by convention. A glossary is three or more bold-lead definitions
(`**Term:** gloss`, `- **Term** — gloss`) with distinct terms; an entry's
wrapped lines go with it. A label repeated as a lead, such as `**Note:**` on
every line, is prose and stays in the sample. The five-sentence gate and
threshold are unchanged.

The bold-overuse count (`formatting: N bold phrases`) skips the bold lead
terms of a plain glossary, and nothing else. It accepts one shape: a block of
three or more lines bounded by blank lines, each a single-line
`**Term:** gloss`, `**Term**: gloss` or `**Term** — gloss` entry with a
distinct term and a gloss holding a letter or digit, either all list items or
none. Bold anywhere else still counts; bold inside a gloss refuses the block. Anything outside
that shape is counted as before: a wrapped or continuation line, a tab, a
backtick or a backslash in the block, any `**` inside a gloss, or a fence,
blockquote, HTML or a line end other than LF or CRLF (NEL, vertical tab and form feed included) anywhere in the text,
or a block that the detector's masking changed (a quoted span in a gloss, for
example).

A fenced code block may open on a list item's own line (`- ~~~md`). The
detector recognizes it only in a simple shape: the item line is the first
line, follows a blank line, or follows another item of the same list; the
body is indented with spaces to the item's content column; the closer is at
most three columns past it; and the next line is blank or another item. Any
document that holds, outside such a fence's body, a `<`, a line of only `-`,
`=`, `*` or `_`, or any other line that looks like a fence line, or anywhere a line starting with
`>`, any tab character, CR line ends, or text that normalization
rewrites, is read as before, so such a fence there may
still hide the text after it.

### Typography findings

`smart-punct-signature` is a low-priority style check in `plain` mode: at
least 80 words, curly punctuation, a prose em dash, an Oxford comma, and the
existing spacing/contraction checks. Those checks do not establish that a
document has no typos or that a model wrote it. Preserve house-style
punctuation. Rendered-Markdown mode omits this finding.

The type remains in the public API, but its authorship weight is zero and it
is not a classifier corroborator. It cannot change the score, label,
classification, probabilities, confidence, or AI sentence highlights. It
still counts in plain-mode finding totals, including count-based gates;
filter by type or severity when only higher-priority findings should block.
Other findings and their existing thresholds remain active.

### Severity and P-tiers

Each `issues[]` entry carries one of four `severity` values. `SEVERITY_LABELS`
in `patterns.js` maps them to P-labels:

| `severity` | P-label | Types that emit it |
|---|---|---|
| `critical` | P0 | `chatbot`, `sycophantic`, `reasoning-artifact`, `vague-attribution`, `cutoff-disclaimer`, `ai-placeholder`, `ai-citation-markup`, `ai-utm-source`, `normalization-flag` (zero-width or homoglyph characters) |
| `high` | P1 | `tier1`, `significance-inflation`, `template-phrase`, `hedge-stack`, `future-narrative`, `social-cta-closer`, `negation-chain`, `negative-parallelism`, `formulaic-opener`, `speculative-opener`, `launch-intro`, `fake-casual-prop`, `tier3-phrase-cluster`, `bullet-np-list`, `normalization-flag` (roleplay markers), `fnword-trigram-entropy` (one trigram repeated across the document) |
| `medium` | P2 | `tier1-clarity`, `tier2`, `role-inflation`, `transition`, `filler`, `generic-conclusion`, `lets-construction`, `hollow-intensifier`, `lingering-attention`, `novelty-inflation`, `false-concession`, `rhetorical-question`, `real-actual-inflation`, `performed-insight`, `dev-blog-boilerplate`, `tradeoff-free-promise`, `trailing-significance-participle`, `less-more-reframe`, `crowd-contrast`, `parenthetical-hedge`, `title-case-header`, `unnecessary-hyphenation`, `tier3-phrase`, `hashtag-stuff`, `em-dash`, `formatting`, `punct-distribution`, `cross-para-burstiness`, `uniformity` (sentence length), `fnword-trigram-entropy` (low entropy) |
| `low` | P3 | `smart-punct-signature`, `hard-wrap-artifact`, `tier3`, `emotional-flatline`, `confidence-calibration`, `low-ttr`, `uniformity` (paragraph length) |

The skill's writing rules define only P0 to P2, so `low` / P3 has no
counterpart there. The engine assigns its labels independently: a type can
carry a different tier from the skill's matching rule. For example,
`real-actual-inflation` is P2 here while the skill lists "Real/actual"
adjective inflation under P1. To block on P0 and P1, gate on `critical` and
`high`.

## `PATTERN_TABLES`

The pattern tables as plain data, for tools that re-emit them in another format;
`scripts/build-vale.js` builds the Vale style in `vale/` from it. It is keyed by issue
`type` and recursively frozen. Each regex is a `{ source, flags }` pair: rebuild it
with `new RegExp(source, flags)`. A `gate` field names logic `analyzeText` applies on
top of a table, such as the Tier 2 paragraph cluster, so matching a gated table alone
does not reproduce the finding. `schemaVersion` changes when the shape does, not when
the patterns do. `analyzeText` does not read it.

## `validate(original, rewritten, options?)` → result

`validate.js` checks that a rewrite kept its hands off the things `references/patterns.md`
says not to touch. Edit mode writes to files, so a violation there is silent
and destructive.

```js
const { validate, formatResult } = require("./detector/validate.js");
const result = validate(originalText, rewrittenText);
if (!result.ok) console.error(formatResult(result));
```

```bash
node detector/validate.js before.md after.md   # exits 1 on a preservation error
```

**Mechanical preservation errors:** fenced code modified or dropped, YAML
frontmatter changed, blockquote reworded, table cell changed, inline code
removed, URL or file path lost, or heading count/nesting changed.
The validator compares destinations in single-line Markdown links, images,
and reference definitions, including balanced parentheses and angle-bracketed
paths with spaces. Review multiline links and the association of reference
labels with their destinations separately.

The default `residualPolicy: "error"` also blocks `residual-grew`, preserving
existing API and CLI gates. This is a quality-policy failure, not evidence of
content damage. Editorial callers can opt into advisory residuals:

```js
const result = validate(originalText, rewrittenText, { residualPolicy: "warn" });
```

```bash
node detector/validate.js --residual-policy warn before.md after.md
```

The option precedes the two paths. Use `--` before paths that could be read as
options. Exit codes are 0 for no blocking findings, 1 for a failed gate or an
uncaught I/O error (such as a missing input file), and 2 for invalid arguments.
Check stderr for execution failures; exit 1 alone does not prove content damage.
Invalid API policy values throw `TypeError`.

The human-readable validator banner and residual message now distinguish mechanical
preservation from quality diagnostics under both policies. Parse the documented
API fields and issue codes for automation; normal gate exits remain 0/1. Use
`--residual-policy` only with a validator version that supports it; update the
validator and skill together. An execution or argument error is an incomplete
check, not evidence of damaged content.

| Result field | Contract |
|---|---|
| `ok`, `errors`, `warnings` | Existing aggregate gate; under `warn`, only residual growth moves from errors to warnings. |
| `stats.residual` | Existing counts and scores, or `null` if analysis was skipped/unavailable. |
| `preservation` | Additive `{ok, errors, warnings}` for mechanical checks only; excludes residual growth. |
| `quality` | Additive `{status, policy, findings, residual}` for pattern diagnostics; `residual` mirrors `stats.residual`. |

`quality.status` is `checked`, `skipped` (`skipResidual: true`), `unavailable`
(no detector), or `unscored` (either input was declined by the detector).
An unscored comparison retains the raw counts for compatibility; they do not
establish improvement. Browser callers can inject `options.detector`; Node
loads `./patterns.js` by default. `skipResidual` never bypasses mechanical checks.

**Mechanical warnings:** heading wording changed, numeric literals added or
missing, more than 40% of the words dropped, or a sentence lost its negation
(`negation-flipped` when the matched sentence has the same content-word
stems, `negation-dropped` otherwise), every hedge (`hedge-dropped`), or the qualifier on a figure
(`approximation-dropped`). They also cover a promise (`commitment-added`) or
first-person history (`history-added`) the source doesn't have, `can` turned into
`will` (`modal-changed`), and planned or ongoing work reported as finished
(`progress-changed`). Claim checks align each
sentence with its best rewritten match; see
[preservation validator](../docs/preservation-validator.md) for what stays
silent. Number comparisons are literal:
`2` to `two` may warn without being wrong. Only the digits are compared, so
`200ms` equals `200 ms` and a changed unit alone does not warn. Added or
removed prose claims can escape every mechanical check. Separately review meaning, facts, units,
negation, causality, and uncertainty. A mechanical pass is not semantic proof.

Two edits this skill documents as correct are carved out so the validator never
fires on its own instructions: stripping AI tracking parameters from URLs
(`utm_source=chatgpt.com`), and rewording a heading to fix Title Case or remove
an emoji. Indented code blocks are counted but not enforced, since four-space
indentation is also how markdown continues a list item.

## Scoring our own docs

```bash
npm run self-scan          # table
npm run self-scan:check    # exits 1 if a document is over budget (runs in CI)
```

Results and the findings it surfaced are in [`../PROOF.md`](../PROOF.md).

## Design notes

- **FN-biased.** False positives damage trust more than false negatives, so
  `MIXED` is wide and `AI_ONLY` requires multiple corroborating signals.
- **Scoring is non-linear.** Repeated hits of the same phrase are deduplicated;
  category weights live in the `ISSUE_WEIGHTS` table.
- **Length gates.** Under ~10 words → `Too short` (unscorable); over 10k words →
  `Text too long`.
