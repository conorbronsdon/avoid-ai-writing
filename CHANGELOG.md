# Changelog

All notable changes to this project are documented here.

---

## [Unreleased]

### Fixed

- `diff-spans.js` now reports a single space added or removed at the start of a file. Indenting an opening Markdown fence by one space can strip a space from each line of code.

- The detector now reads the prose after an HTML block that holds an unclosed code fence line. A `~~~` or ```` ``` ```` line inside `<div>…</div>`, or inside a multi-line HTML comment in plain mode, used to hide everything after it. A fence that opens and closes inside the same block still masks its code, and a fence after a blank line in `<details>` works as before (#501).
- With `rendered-markdown`, the detector now skips an HTML comment that follows a line such as ```` ```npm install``` is the first step ````. It read that line as an open code fence and scored the comment as prose (#501).
- The same HTML-block fix now covers a lone tag on its own line (such as `<b>`) after a blank line, a tag indented up to three spaces outside a list, and a block where one fence line is inside a comment and another is not (#501).
- The detector now reads prose after simple list-item code fences in documents that contain zero-width characters (`U+200B`, `U+200C`, `U+200D`, `U+FEFF`, `U+2060`), remapping fence ranges after normalization instead of refusing the whole file. Because list-item boundaries are computed before those characters are stripped, a zero-width-only line left of the item's content column ends the list item rather than reading as blank, while one indented to or past the content column stays inside the fence. Documents where stripping zero-width characters would alter a fence opener or closer, line-start Markdown syntax (headings, list markers, blockquotes, indented code, thematic breaks, table delimiters, or link-reference definitions), or inline backtick and backslash-escape boundaries outside accepted fence bodies, plus ambiguous `U+FEFF` whitespace lines, homoglyph swaps, and roleplay markers, stay fail-closed (part of #501).

## [3.44.3] — 2026-12-30

### Fixed

- The detector no longer slows down on text with a run of abbreviation dots after "not simply", such as "v.v.v.". Scan time doubled with each one. What it flags is unchanged. If you run the detector on text from other people, upgrade from 3.41.0 or later.

## [3.44.2] — 2026-12-30

### Added

- The plugin marketplace lists [Write Like Me](https://github.com/conorbronsdon/write-like-me), which learns your voice from your own writing. Install it with `/plugin install write-like-me@conorbronsdon-skills`. The README points to it near the top.
- The plugin-directory copy (`plugins/avoid-ai-writing-directory/`) has its own README. It gives example requests and says what the plugin reads, changes and sends.

### Changed

- The skill files in the plugin-directory copy name their sources in plain text instead of linking to outside pages. The full catalog in this repository keeps the links.
- The plugin-directory copy no longer lists the `ai-detection` keyword, because it ships no detector.

### Fixed

- The skill now tells the editor to make every justified edit in the first pass, including cuts. With `--iterate 1`, an editor could flag a filler line such as "The future looks bright." and still leave it in, saying the pass was used up or the source had no replacement (#322).
- The detector and the Vale style no longer flag two ordinary financial terms as AI vocabulary: "comprehensive income" (also "loss" and "(loss) income"), and `leverage` as a noun ("covenant leverage ratio", "liquidity, leverage, cash flow and margins"). "We leverage a comprehensive framework" still flags on both words. The noun check reads only the words next to `leverage`, so a verb with an unusual neighbor can be missed (#662).
- The detector now flags chatbot openers that end in an exclamation mark, such as "Certainly!", "Absolutely!" and "Great question!". It used to miss them before a space or at the end of the text (#663).
- The preservation validator now reads inline code that wraps onto the next line or holds a backtick. It paired backticks one line at a time, so after such a span it took the prose between two spans for code. Rewording that prose was blocked as `inline-code-missing`, while a changed command, figure or link beside it could pass. A command that only wraps at a different word is no longer reported.
- `avoid-ai-writing-gate --glob` skips tracked files that were deleted but not committed. It used to stop with `cannot read` and exit 2 before scanning the rest (#665).

## [3.44.1] — 2026-12-28

### Changed

- The README leads with what the skill does, a demo, install steps, and tables of the modes and options. The numbered before and after examples moved to [`docs/pattern-examples.md`](docs/pattern-examples.md), and old section links still work.
- The [install guide](docs/install.md) has Windows clone commands and covers updating and uninstalling.

## [3.44.0] — 2026-12-28

### Added

- The preservation validator (`detector/validate.js`) has four new advisory warnings for claims a rewrite adds or strengthens. `commitment-added` reports a new first-person promise ("We will refund anyone who is unhappy", "We guarantee it will work"). `history-added` reports new first-person experience ("I spent ten years building tools like this"). `modal-changed` reports `can` turned into `will`, and `progress-changed` reports planned or ongoing work rewritten as finished ("We are testing it" to "We tested it"); both need the rest of the sentence unchanged. None of them blocks. [`docs/preservation-validator.md`](docs/preservation-validator.md) lists what they miss.

### Fixed

- `scripts/check-style.js` no longer splits a grouped number under `spellNumbersUpTo`: `1,500` and `2,005` used to report `1`, `2` and `005`. A number before a sentence-ending period (`we kept 5.`) is now reported too. Decimals and versions (`3.5`, `1.2.3`, `3.x`) still stay clean.
- The detector no longer reads Markdown links as leftovers of an AI tool. A table of contents with six or more links to headings (`[Usage](#usage)`) counted as `hashtag-stuff`, and link text such as `[add a new language definition](https://…)` as an unfilled `ai-placeholder`. A stub target (`[Insert source](URL)`) or a bare dummy address (`[Your Name](https://example.com)`) still flags.
- The plugin-directory copy (`plugins/avoid-ai-writing-directory/`) links the files it ships locally. It used to send Claude to GitHub for the structure-mode checks and the detector mode mapping, which the directory's policy doesn't allow. It also no longer points to other tools for a measured voice review or for enforcing a published style guide. It now says never to remove a statement that AI was used, reports any leftover citation tokens it removes, leaves tracking parameters in links unless asked, and says plainly that it includes no detector.
- The plugin-directory copy's icon shows the "A" mark on white, not cream.

## [3.43.0] — 2026-12-23

### Added

- New catalog entry, "Vague connection": a person or organization tied to a role, institution or movement by "associated with", "connected with" or "to", "in connection with" or "in association with", with the actual relationship left out. The entry is guidance only, with no detector rule, because the phrase is common in scientific, medical and legal writing. It cites Wikipedia's "Signs of AI writing" (editorial, no model family named) (#543).
- "Speculative gap-filling" now covers documentation hedges: "typically", "usually" or "is designed to" standing in for product behavior nobody checked. The guidance keeps the hedge when behavior varies or the sentence states intent, and flags the gap instead of turning a guess into a fact. Guidance only, with no detector rule. It credits Mintlify's docs style guide (editorial, no model family named) (#529).
- New detector type, `role-inflation`, for "plays a vital role" and "played a crucial role" (also "part"). It has a low weight of 2 because medical and academic writing uses the phrase legitimately; other adjectives and "the crucial role of" stay clean. On the locally available corpus it fires on 0 of 903 human and 9 of 775 machine paragraphs, and on 1 of 377 human and 11 of 517 machine documents. The false-positive rate is unchanged at every reported score threshold (#529).

### Changed

- `SKILL.md` now names the detector mode for each context profile next to the `detect.js` command. In a tool-enabled run with two model families, 7 of 16 sessions first passed a profile name such as `blog` to `--context` and got a usage error; none did after the change (#510).
- `vague-attribution` now also flags an unnamed industry source in subject position: "industry reports", "industry analysts", "industry observers" or "industry insiders" followed by suggest, say, show, indicate, believe or agree. A report whose source sits between the noun and the verb ("the 2025 industry reports from the state energy office show") and an industry that reports a figure ("the shipping industry reports its tonnage") stay clean. When the verb follows the noun directly, the form flags even with a date or owner in front ("the 2025 industry reports show", "Acme's industry reports show"), because the detector's regexes also build the Vale style, which has no lookbehind. The form comes from Mintlify's docs style guide, which lists unnamed industry reports under vague attribution; `scripts/fp-measure.js` gives the same flags before and after the change on the 708 human and 410 machine paragraphs it loaded (public-domain, RFC and HC3 sources), none of which contains the new form. Archived blog posts and the larger corpora were not measured (#529).
- The plugin-directory copy (`plugins/avoid-ai-writing-directory/`) no longer tells the model to run bundled Node scripts it doesn't ship. `scripts/directory-skill.js` swaps each such passage in `SKILL.md` and `examples/README.md` for its manual, model-only fallback; the sync script builds both files with it, and the directory-plugin test fails on any instruction to run a bundled script or any package-manager name in the shipped files.
- The Tier 1A row for `showcasing` now suggests cutting the clause first, then "showing" or "demonstrating" when the object is concrete. The old first suggestion, "showing", keeps the trailing participle that `trailing-significance-participle` flags. The `underscores` row keeps "shows, highlights" for the main verb and adds: cut an "…, underscoring its importance" tail rather than swapping the participle (#568).
- The detector's comments on `social-cta-closer` no longer call it a strong AI tell. They now match the catalog, which says the frequency is unmeasured. The weight (8) is unchanged.
- `highlight_sentence_for_ai` regions now start and end at their sentence in `plain` mode too, as they already did in `rendered-markdown`. Before, a plain-mode region began at the whitespace, stripped blockquote lines, zero-width characters or masked ignore region before the sentence, so slicing the source with `start`/`end` returned that material too. Scores, issues and classification are unchanged; only region offsets move (reported in avoid-ai-writing-mcp #16).
- The npm package's homepage link now opens the [browser checker](https://chainofthought.show/ai-writing/), which runs this package. The repository and issues links still open GitHub.

### Fixed

- The ignore-marker scan now reads an inline code span that wraps onto the next line of its paragraph, so a `<!--` or `<pre>` inside one no longer hides a real ignore marker further down. A span never pairs across a block boundary, and an ignore marker on its own line still acts between two backticks, as CommonMark reads it. Works for CRLF, LF and bare CR (#619).
- The detector now checks prose after a simple list-item code fence that follows a deeply nested item-shaped line indented four or more columns inside an open parent list item, as CommonMark reads that shape: when the nested line's indent is 0-3 columns past the parent's content column it stays in the parent list, so a sibling fence opener at the parent indent and marker family (`10. First item` / `    - Nested item` / `11. ~~~`) is accepted. Item-shaped lines deeper than content+3, lines with no open parent item, other opener indents or marker families, continuation prose after the nested item, and fence-like lines stay fail-closed (part of #501).
- The detector now checks prose after a simple list-item code fence that interrupts a top-level paragraph with no blank line between, as CommonMark 5.2 reads that shape: a bullet (`-`, `*`, `+`) or ordered `1.`/`1)` opener (or a non-empty bullet/`1.` sibling item starting a list run) interrupts paragraph prose directly. Non-`1` ordered openers (`2. ~~~`, `0. ~~~`), empty items, blocks with lines opening with `[` (link-reference-shaped lines, kept out of scope), and openers after indented continuations inside open list items stay fail-closed (part of #501).
- `hard-wrap-artifact` now continues a wrapped prose run across lines ending in `?` or `!` the same way it already does for `.`, when the next line is paragraph prose and the run contains a mid-clause break elsewhere. Ellipses (`…`, `...`) still end a run, and one-sentence-per-line prose ending in `?` or `!` stays clean (#572).
- Fence, inline-code, HTML-comment, and ignore-marker scans now share CommonMark line splitting on LF, CRLF, and bare CR (`\r`) without splitting on U+2028/U+2029. This allows simple list-item code fences with bare CR endings or ordinary U+2028/U+2029 characters, and aligns documents with no list-item fence too (top-level bare-CR fences now close instead of swallowing trailing prose, U+2028/U+2029 no longer act as fence line breaks, and HTML comments after a bare-CR fence are no longer masked inside code). `decideListFences` also checks for blockquotes after bare CR. Lines where JavaScript `.trim()`/`\s` disagree with CommonMark blank, list-marker, or indented-code checks (plus NEL, tabs, HTML blocks, and other refusals) stay fail-closed (part of #501).
- The detector now checks prose after a simple list-item code fence that follows an ATX heading with no blank line between, as CommonMark reads that shape: an ATX heading (`#` through `######` followed by a space or line end) ends on its own line, so a bullet or ordered list opener on the next line starts a list directly. Non-ATX lines such as `#hashtag`, `#######`, or an ATX heading followed by paragraph text stay refused (part of #501).
- The detector now checks prose after a simple list-item code fence that follows indented code with no blank line between, as CommonMark reads that shape: a `    echo hi` line ends at the `2. ~~~` opener, and the list needs no `1.` to interrupt because the block it interrupts is code, not a paragraph. A four-space line that continues a paragraph stays refused (part of #501).
- The detector now checks prose after simple list-item code fences in documents with standalone single-line HTML comments or paired ignore markers. Blank lines must separate the comment or ignored region from surrounding text (part of #501).
- List-item fenced code blocks (`- ~~~md`, ```` 1. ```js ````) now work with CRLF (`\r\n`) and mixed LF/CRLF line endings in both `plain` and `rendered-markdown` source modes, keeping source offsets aligned after plain-mode blockquote preprocessing converts CRLF to LF. Bare CR (`\r`), tabs, blockquotes, HTML/comments, ignore markers, and all other fail-closed refusals stay unchanged (part of #501).
- The gate now compares explicit file paths and `--glob` matches as absolute paths before counting them.
- The preservation validator's claim checks now mask a `--!>` comment end inside an HTML block, as they already masked `-->`. Its `>` had stayed visible, read as a "greater than" bound on the next figure, and could hide an `approximation-dropped` warning. HTML block extents are unchanged: they still follow CommonMark, which ends a comment block only at `-->`.

## [3.42.0] — 2026-12-13

### Added

- The offline playground highlights findings, compares a draft with a revision and exports a report.
- Rewrite and edit support optional Markdown and JSON receipts. The bundled receipt command checks the changed spans against the final text and reports protected changes (#492).
- The experimental repetition review compares sections without changing the detector score (#546). The catalog adds examples of repeated paragraph structure and vague comparisons. The vocabulary guidance now covers the matched school essay results and retains the current scoring weights (#551).

- Rewrite and edit accept a Write Like Me Markdown profile (`--voice-profile`) or one writing sample (`--sample`). Both are opt-in agent instructions.
- The validator warns when two named parties switch roles in a simple sentence or two otherwise unchanged statements exchange figures. It also checks for changed units, bounds, conditions, attributions and some added endorsements. These checks are advisory.

- Superficial -ing analyses now cover the single trailing participle, not only the string: "…in 2019, highlighting its commitment to sustainable growth." Swapping the participle ("showcasing" to "showing") leaves the shape. A new detector type, `trailing-significance-participle`, matches a comma, one of a closed list of participles, and a listed abstract noun (commitment, importance, significance, influence, legacy, role, appeal, dedication) within five words; "ensuring", "fostering" and literal readings such as "reflecting on his role" are not matched. It has no authorship weight and measures 0 of 2,573 human paragraphs in the local control corpus (0 matches in all 443,092 words of the cached human text). `references/patterns.md` names the form, the swap failure, the carve-outs, and cites Reinhart et al. (PNAS, 2025; GPT-4o, GPT-4o Mini and Llama 3 Instruct, 2024 models; counts all participial clauses) and Wikipedia's "Signs of AI writing" (editorial). Proposed in #542.
- The preservation validator now warns about possible claim changes: a dropped negation or hedge, or an approximate figure made exact. It aligns every original sentence with the rewritten sentence that shares most of its content words, plus that sentence's neighbours, and stays silent when the claim was deleted rather than reworded. `negation-flipped` means the matched sentence has the same content-word stems and no negation covers the negated words ("The patch does not fix the leak" → "The patch fixes the leak"). `negation-dropped` is the same loss in a reworded sentence. `hedge-dropped` means a sentence lost every hedge ("may reduce latency" → "reduces latency"), and `approximation-dropped` that "about 40" became "40". All four are warnings, because word sets can't separate a flip from an equivalent bound, antonym or instruction reliably enough to block. Removing a redundant stacked hedge, a contrast frame's dismissed half, bounds such as "no more than" → "at most", contractions, and rewordings such as "does not include" → "excludes" stay silent. None of the four fires on the 275 rewrite pairs in `evals/rewrite`; the blind-reviewed and follow-up outputs among them are now a regression test. `protectedRegions()` is now linear on documents with many fences and inline code spans.
- The detector has a new destination-aware `hard-wrap-artifact` check for text whose destination renders single newlines literally (GitHub PR/issue bodies, plain-text fields, chat). It is opt-in: pass `destination: 'literal-newlines'` to `analyzeText()`, or `--destination literal-newlines` on either CLI, and a run of three or more prose lines wrapped inside the 60–90 column band that ends mid-clause is reported once per run at `low` severity, so an editor-wrapped paragraph is not broken at an arbitrary column when it renders. The destination alone arms the scan: it runs in both source modes, and LF and CRLF each count as one line break without rewriting the caller's source bytes, so only an unset or unknown destination stays silent. Fenced code, inline code, indented lines, headings, blockquotes, lists, tables, thematic breaks, and explicit two-space or backslash hard breaks are excluded; quoted and ignored regions were already masked before the scan. Four narrow shape exclusions sit on top, in both source modes: URI-only lines; sign-off blocks (a closed greeting opener at a paragraph start, only when that window carries an email address); YAML front matter (line 0 opens with `---`, a closing `---` follows, and the first substantive line is a YAML mapping entry — computed inside the scan so no other check's plain-mode masking changes, and the same three legs the rendered pipeline's mask uses); and raw HTML blocks (a tag-alone opener opens a skip to the matching closer, capped at 100 lines, failing open). The type carries score weight 0, so score, label, probabilities, and highlights are byte-identical with the option on or off (though it still appends an issue to `issues[]` and increments `stats.patternCount`, which can affect count-based gates when armed); `stats` reports `destination` and `destinationFallback` the same way `sourceMode` and `sourceModeFallback` work, on every return path (#122).
- `docs/cross-model-workflow.md` describes drafting with one model family and auditing or rewriting with another, with how-to steps for Claude Code, Codex and the CLI detector. It cites Panickssery, Bowman and Feng (arXiv:2404.13076, 2024) on self-preference in LLM evaluators, measured on GPT-4, GPT-3.5 Turbo and Llama 2 scoring summaries, and labels the step to a whole model family and to writing tells as an inference. README links it from the pre-publish pipeline section. Part of #513.

### Changed

- Notability name-dropping now covers two ways to pad a profile: online-presence padding ("maintains a robust digital presence") and coverage described by outlet type ("featured in national outlets, tech publications, and local media"). A platform name alone can still be vague. Cut redundant promotion, preserve meaningful coverage facts and flag missing details. Keep measured presence and press kits. Cites Wikipedia's "Signs of AI writing" (revision 1388199657, editorial) for both forms and GPTZero's ["10 AI Patterns"](https://gptzero.me/news/ai-patterns/) (2026, product post) for the named-outlet form. Judgment-only; no new category (#545).
- Significance inflation guidance now covers unsupported claims that follow a concession, place a fact in a wider history, or credit a subject with shaping a debate. Keep factual concessions and source-supported claims (#544).
- Tier 2 gains four evaluative adjectives, `dependable`, `clearer`, `practical` and `steady`, as cluster-only watch words: two or more listed entries in one paragraph flag, and one alone never does. Only those exact forms count, so `practically` (meaning almost) and `clear` stay clean. The evidence is Graphite's "AI Tells" study (2026, an industry study, not peer reviewed): in its October measurement CSV, GPT-6 Astra used `dependable` 59x, `clearer` 43x and `practical` 26x as often as the pre-ChatGPT human articles, and `steady` peaks in GPT-5 (14x) and Claude Opus 5.5 (11x) rather than Astra (4x). The Tier 1 replacement for "actionable" no longer suggests "practical", and the Moral-adjective category errors fix notes that `clearer` is now a watch word. The word table has 116 entries. On the measurement corpus, human paragraphs flagged by `tier2` went from 1 to 3 of 961 and machine paragraphs stayed at 0 of 775; human paragraphs at score 3 or more went from 70 to 72 (#547).
- Cutoff disclaimers now leads with the source-availability hedge ("While specific details are limited based on available information"), which Wikipedia's "Signs of AI writing" still lists as a current, common sign. Knowledge-cutoff phrases ("As of my last update") move to a dated historical note in the same entry, after Wikipedia moved its knowledge-cutoff section to historical indicators (revision 1378597190, 2026-10-05). This is not a demotion: the phrases are still near-certain artifacts when they appear, and the `cutoff-disclaimer` detector type and its weight are unchanged. A new carve-out keeps a checkable statement of what a named source omits, and still flags a broader inference drawn from that silence. The P0 severity bullet in `SKILL.md` gives the live form first.
- The em dash entry drops "Target: zero. Hard max: one per 1,000 words" for register-based guidance: em dashes are a readability and register habit, not authorship evidence; review each dash in LinkedIn, marketing, casual public web copy and investor email; flag only clusters in essays, long-form blog posts, technical prose and docs. The register split is labeled as the maintainer's editorial judgment. The entry and a new note under the tolerance matrix explain how to change the default: pass another profile (`--context blog`) or a `--style` config with the `emDash` mechanic (`deliberate`, hard-checked `never`, or advisory `sparing`). The tolerance matrix row now reads strict for `linkedin` and `investor-email`, relaxed (clusters only) for `blog`, `technical-blog` and `docs`, and skip for `casual`, replacing the old "relaxed (2/post OK)" LinkedIn cell; SKILL.md's P2 line and the Em-dash theatrics note follow. Two sources support dropping the zero target and any standalone authorship reading: the #528 per-rule audit (human paragraphs 13.5%, machine 1.3%, on 2022 HC3 and 2024-or-earlier RAID machine text) and Wikipedia's "Signs of AI writing" (revision 1388199657), which lists em dash overuse under Historical indicators, less frequent in newer models and most useful alongside other signs. The detector still reports a rate above one per 1,000 words at weight 0; the entry now treats that report as a prompt to apply the selected profile. The detector is unchanged: `em-dash` stays at weight 0. Part of #513.
- Tier 1A ("delve", "tapestry" and the rest) now rests on reader perception instead of a frequency claim. The words stay flagged at full strength, and the word list and the `tier1` detector weight are unchanged. The new rationale cites Russell, Karpinska and Iyyer (ACL 2025, peer reviewed; GPT-4o, Claude 3.5 Sonnet and o1-pro), whose expert annotators named AI vocabulary as their most common giveaway and cited it when they mislabeled human-written articles as AI. It also cites Geng and Trotta (Findings of ACL 2025), who suggest that "delve" fell in arXiv abstracts because LLMs may have given such words a bad reputation, and labels the step to readers in general and the whole list as the maintainer's judgment. The old frequency claim moves to a dated historical note with the later measurements that weaken it, each described on its own terms: Yakura et al. (arXiv 2409.01754 v3, preprint), Geng and Trotta, SlopBench (2026, preprint), Graphite's "AI Tells" (2026, not peer reviewed) and this repo's per-rule audit (#528, pooled paragraph lift 0.97 on older HC3 and RAID machine text). Part of #513.

### Fixed

- The edit diff preserves spacing inside multiline backtick spans and reference definitions in lists. It allows ordinary paragraphs after a definition to wrap and keeps indented code after HTML comments exact.

- The playground build no longer fails on Windows checkouts that convert `playground/index.html` to CRLF line endings.
- The preservation validator now checks the complete destination of single-line Markdown links and images with nested parentheses, escaped punctuation or angle-bracketed spaces. It also checks single-line reference definitions. Previously a rewrite could change the suffix after a closing parenthesis or space without triggering `url-missing`.
- The preservation validator now reads a figure with letters attached. `number-missing` and `number-added` skipped `200ms`, `$5M` and `16GB`, so `200ms` → `20ms` passed without a warning while `200 ms` → `20 ms` warned, and `3.5x` counted as `3`. The same gap made `$40M` → `$40 million` warn although the figure is the same; that is now silent. Only the digits are compared, so a changed unit alone does not warn, including `$5 million` → `$5B`, which used to. Spelling out an attached figure (`2nd` → `second`) now warns, as `2` → `two` already did.
- `protectedRegions()` now includes HTML blocks, so re-indenting a line inside one is protected the way a fenced or indented code block already is, and `diff-spans` stops reporting it as a whitespace change. Blocks follow CommonMark's marker-ended types (`<script>`, `<pre>`, `<style>`, `<textarea>`, `<!-- -->`, `<? ?>`, `<![CDATA[]]>`, `<!DOCTYPE>`) and the tag-alone type; a tag that is not alone on its line stays inline prose, so an autolink such as `<https://example.com>` does not swallow the paragraph under it, and fenced or indented code wins over a block. A type-6 tag such as `<div>` alone on its line opens a block even under a paragraph; any other tag alone on its line (type 7) needs a paragraph boundary first, so `<br>` inside a paragraph stays prose. A block opened inside a list item ends with the item. Line breaks inside a block are hard breaks, so joining two lines is an edit. Claim checks still read the text inside a block, comment text included; only the markup is masked. Cases in `scripts/diff-spans.test.js` and `detector/validate.test.js` pin each behavior with a must-fail control. Part of #522.
- `node scripts/detect.js` now works from the repository root when the skill is installed with the README's `git clone` command (#586).
- Regression fixtures now pin `hard-wrap-artifact` continuation detection for non-ASCII and astral-plane lowercase line starts (#571), and `detector/README.md` records that the scan splits lines on LF, CRLF and a lone CR, but not on U+2028/U+2029, whose handling stays an open question (#571).
- `hard-wrap-artifact` now recognizes unpunctuated prose lines ending in a letter, digit, closing bracket, or quote before another paragraph line as mid-clause breaks regardless of whether the next line starts with a capitalized word, "I", or a digit, while requiring at least one lowercase-start continuation in the run so all-capitalized verse stanzas and address blocks stay silent (#574).
- `hard-wrap-artifact` no longer fires on a block written one clause per line. Long-line verse and a comma-ended postal address in the 60–90 column band were counted as a wrapped prose run, so the finding advised unwrapping a paragraph and damaging both; the fix is a fifth run-level exclusion, applied only when every line of the run ends in clause punctuation (comma, semicolon, colon or dash). An editor's column wrap lands at least one line on a bare word, and a period-ended line (one-sentence-per-line prose) also counts against the exclusion, so ordinary wrapped prose still fires. Measured with `scripts/hard-wrap-measure.js` before and after: the human corpus (2 of 29), HC3 (0 of 300), RAID all rows (10 of 270), RAID verse rows (0 of 50) and the sampled GitHub PR/issue bodies (4 of 107) are unchanged, and both shapes from the issue go silent. Score, label, probabilities and highlights are untouched (the type still carries weight 0) (#570).
- `scripts/diff-spans.js` no longer reports a rewrap inside a list item as a whitespace change. The line break after an item's first line counted as a block boundary because the line starts with a marker, so moving a word across it made a `whitespace: true` hunk although the item renders the same. That break is now soft when the item's text is a paragraph and the next line is indented less than 4 columns past where that text starts, the same rule prose paragraphs follow. An item that opens with another block (a nested item, a heading, a quote, a fence or indented code), and a line indented 4 or more columns past the item's text, are still compared exactly (part of #522).
- `scripts/diff-spans.js` no longer reports a rewrap as a whitespace change when a paragraph's continuation line is indented 4 or more columns. Indented code cannot interrupt a paragraph, so CommonMark folds such a line into the paragraph above and joining it renders the same; the break was compared exactly because the line looked like code. A line counts as paragraph text when the line above it is paragraph text, so indented code after a blank line (at the top level or in a list item, including code that starts with a list-marker-shaped line), a line indented 4 or more columns past a list item's text, and a line after a link reference definition (including one whose destination or title sits on its own line) are still compared exactly (part of #522).
- Multilingual edit reports preserve spacing changes, group adjacent sentence marks with closing quotes, and retry long Southeast Asian replacements at whole-run granularity when the default character search runs out of work.
- `scripts/diff-spans.js` now compares Thai, Lao, Khmer and Myanmar text by character, as it already did Chinese and Japanese. These scripts put no spaces between words, so a run compared as one word and a one-word edit returned the whole run as the hunk. Each character keeps its combining vowel and tone marks, the Thai and Lao sara am (`ำ`, `ຳ`), a consonant stacked under it by a Khmer coeng or Myanmar virama, and a zero-width joiner or non-joiner before any of these, so a hunk never starts on a bare mark. Sentences now also end at the Devanagari `।` and `॥` (also used for Bengali), the Arabic `؟`, the Urdu `۔`, the Armenian `։`, the Ethiopic `።` and `፧`, the Khmer `។` and `៕` and the Myanmar `။`; a Thai or Lao sentence, which ends with a space, still runs to the next full stop, blank line or block, and the Tibetan shad `།` and double shad `༎`, which also mark clauses, are not read as sentence ends (part of #522).
- `scripts/diff-spans.js` now marks an edit inside an indented code block (four spaces or a tab) as protected, with region `indented-code`, instead of reporting it as a prose change. `protectedRegions()` in `detector/validate.js` takes the blocks from the parser behind `extractIndentedBlocks()`, which now also records where each block starts and ends, so the validator and the diff agree on what counts as an indented block: one after a blank line and outside a list. The claim-change warnings still read indented code, since the validator has no other check for it (#536).
- The indented-block parser behind `extractIndentedBlocks()` and the `indented-code` regions now keeps a block's deeper-indented lines. A block ended at its first line indented more than four spaces, so in `    def f():` followed by `        return 1` only the first line counted, and `scripts/diff-spans.js` reported an edit to the second as a prose change. A paragraph at a list item's content indentation also keeps the list open now, so four-space prose under `- item` and a two-space paragraph is no longer taken for code. `stats.indentedBlocks` changes only for those two shapes. Follow-up to #536.
- The `normalization-flag` finding (weight 9) now counts only zero-width characters inside a word, where humanizer tools put them to break up a flagged word. A ZWJ inside an emoji sequence, a stray byte-order mark from copy-paste, a zero-width space before a line break, and a ZWNJ or ZWJ between non-Latin letters (ordinary Persian and Indic spelling) no longer raise it. The per-rule false-positive audit found it on four human blog posts and no machine text, each from one emoji ZWJ or one BOM (#528). The normalization stats still count every stripped character.
- Remove a quadratic scan from the `negative-parallelism` reveal and contrast patterns. A long space run after `is not` or `is not just` could be split between the gap and X, and every split rescanned the rest of the run, so `analyzeText()` took seconds at 4,000 spaces. X now starts on a non-space character. Matches change only where X used to start on a space: extra spaces no longer make a frame out of a blank X, or let a contrast skip its minimizer check (`just-in-time` after two spaces). A long masked HTML comment before X still matches. Both inputs are now in the bounded-time test (#521).
- The `negative-parallelism` contrast frame no longer drops `isn't just, it's ...` and `isn't just-in-time X, it's ...`: `just` (and `merely`, `simply`) counts as a minimizer only when an X follows it. The copular `is not simply` minimizer now needs a word character in X, so an HTML comment masked to blanks (`is not simply <!-- ... --> , it's ...`) no longer counts as a frame (#532).

## [3.41.0] — 2026-11-29

### Added

- The skill now runs the detector it ships. The canonical skill directory and the Claude plugin bundle carry `scripts/detect.js`, the same file as the `ai-writing-detector` script, which `scripts/sync-plugin-skill.sh` copies and which finds the engine in either layout. Rewrite, detect and edit modes run it when Node and the bundled scripts are present, with the `--context` from the detector mode mapping and `rendered-markdown` for Markdown input, and treat its hits as candidate matches. They take em dash rates, Tier 3 density and hashtag counts from its output, and count by hand when it leaves out a metric because the text is below its threshold. Without the scripts the model-only path and its "detector did not run" label stay as they were; the directory copy, the Cursor rule and the portable paste file keep that wording. `scripts/detect-parity.test.js` now checks every copy, including one run from a bare copy of the skill directory (#510).
- `scripts/diff-spans.js` compares the source with the delivered text word by word and prints JSON hunks grouped by source sentence, each marked when it touches frontmatter, fenced or inline code, a blockquote, a table, a URL or a Markdown link destination. It takes those regions from a new `protectedRegions()` export in `detector/validate.js`, so it and the preservation validator agree on them. Whitespace is compared exactly, including indentation, blank lines and frontmatter, except a soft line break between two plain prose lines, which counts as one space: a rewrapped paragraph or a CRLF line end makes no hunk, while re-indenting a fence or joining a quote line onto prose does. Every pair in `detector/validate.test.js` that `validate()` flags with a preservation error also gets at least one hunk. Chinese and Japanese compare by character. When the texts differ too much for its work limit it exits 3 with status `too-large` instead of a partial list. Rewrite and edit modes run it once the final text is assembled and write Changes, or Edits made, from its hunks; a planned edit with no hunk, or a hunk with no rule, is reported as a verification failure. It targets the #322 failure class, a Changes line for an edit the final text does not contain, where the script runs; otherwise Changes or Edits made is labeled model-only (#511).
- A judgment-only entry, Mannered prose, flags a figure of speech used where a literal phrase would say the same thing more exactly: "a dial worth turning" for "a parameter worth varying." It cites the definition in Anthropic's prompting guide for Claude Fable 5.1 (2026) and Graphite's comparison, in which Claude Opus 5 scored the articles (September and October 2026: Claude Opus 5 and Gemini 3.1 Pro at about 2.5 times the human score, GPT-6 Astra about 1.2, Claude Opus 5.5 about 1.6). Those scores are one model's judgment and are not peer reviewed, so they set no threshold. Literary essays, columns, speeches, fiction, an established figurative voice, and casual idioms pass; a new tolerance-matrix row skips the rule in `casual`. There is no detector type (#508).
- The `negative-parallelism` type now flags the minimizer contrasts "rather than merely / simply / just" and the copular "is not simply" when one starts near another frame or when the text holds two or more of them. A single one passes: technical, legal and philosophical prose uses the form for real contrasts. Each defines a thing by dismissing a weaker reading nobody proposed ("The tool is meant to guide decisions rather than simply report numbers."). A "not simply" that starts a full frame is reported once. "Is not simply X but / nor / yet / though Y", "is not simply X, rather Y" and "is not simply X; Y" are correlatives, and "simply connected", "simply typed" and similar terms are not minimizers, so all are skipped. The gate now pairs on every match position before deduplication, so a repeated frame no longer hides a later pair, and highlights cover only the positions that passed the gate. Bare "rather than" and "X, not Y" are not matched and stay judgment calls in the catalog. A real contrast in the minimizer form ("Popper attacks verificationism rather than merely refining it.") fires only beside a second one, a disclosed false positive. The Sentence structure entry cites Graphite's "AI Tells" study (September 2026, not peer reviewed; Claude Opus 5 and GPT-6 Astra), OpenAI's GPT-6 Astra prompting guide, and Wikipedia's "Signs of AI writing" (#505).
- A new catalog entry, Tradeoff-free promises, and detector type `tradeoff-free-promise`: a benefit with a denial of cost that never names the cost ("Teams can ship faster without sacrificing quality."). The detector matches "without sacrificing" or "without compromising" directly before one of eight abstract qualities, across at most one line break, (quality, performance, security, flexibility, speed, control, accuracy, reliability) that ends its phrase, so concrete objects ("without compromising the confidentiality obligations in section 4", "the security deposit") stay clean. "Without losing" and "without requiring" stay judgment calls. The finding has zero authorship weight: human marketing copy makes the same promise. Graphite measured the form in GPT-6 Astra, Claude Opus 5 and Gemini 3.1 Pro web articles (measured in 2026). A tolerance-matrix row relaxes it for `technical-blog` and `docs` and skips `casual` (#506).
- A new catalog entry, "Less like X, more like Y" reframes, and detector type `less-more-reframe`: the joined frame "less like / about / as X, and / but more like / about / as" with the same word on both sides, outside quoted speech, with X up to 40 characters ("The release is less about features and more about trust."). An unfinished frame ("sound less like AI") stays clean. A real comparison followed by its concrete difference still fires, a disclosed false positive the skill keeps by judgment. The finding has zero authorship weight because the evidence is one study and one family: Graphite counted the frame 125 times in Claude Opus 5 articles against once in human articles (measured in 2026). A tolerance-matrix row relaxes it for `casual` (#507).
- The Vale style gains `TradeoffFreePromise` and `LessMoreReframe`, and `NegativeParallelism` gains the minimizer forms.

### Changed

- Novelty inflation's invented-labels sub-rule now names descriptive compound labels, nouns stacked into a name the text never explains ("the editorial-row layouts," "the deadline friction"), alongside branded concepts. It cites OpenAI's guide for GPT-6 Astra (2026), Clark, Martin and Mahowald (arXiv 2610.29162, 2026, a preprint; Claude, GPT, GLM and Kimi models) and Reinhart et al. (PNAS 2025; GPT-4o and Llama 3 Instruct). Terms defined on first use, glossary entries, established domain compounds, terms the reader can work out from context, intentional coinages in fiction and essays, and shorthand the audience already shares pass. A new tolerance-matrix row relaxes the sub-rule in `casual`. It stays judgment-only (#509).

### Fixed

- A fenced code block that opens on a list item's own line (`- ~~~md`, `1. ```js`) is now recognized in a simple, unambiguous shape, in both source modes. The opener used to be missed, so the fence's closing line read as a new fence that never closed and hid the rest of the document from every check that skips code: the em dash rate, hashtag count, title-case heading check, hyphenation copyedit, HTML-comment masking and ignore markers. The shape: the item line is the first line, follows a blank line, or follows another item of the same simple list; one to four spaces follow the marker; body lines are indented with spaces to the item's content column; the closer is at most three columns past it; and the next line is blank or another list item. A document with any construct that could change how that shape renders is read exactly as before. Outside accepted fence bodies, where such lines are code, that means a `<`, a line of only `-`, `=`, `*` or `_`, or any other line that looks like a fence line (an indented fence run, or a list item opening a fence that the scan does not accept); anywhere, a line starting with `>`, any tab character, a CR (CRLF line ends included) or other unusual line end, text that normalization rewrites, or a list-item fence with no closer (#481).

## [3.40.0] — 2026-11-29

### Added

- `--mode structure` audits a piece's order and development: its skeleton. It numbers the beats and runs five checks: beat order, where and how often the thesis or lesson is stated, which threads resolve and which stay open, the tangent count, and named versus vague references. It reports findings only: no rewrite, and no 0–100 score until #70 settles what that number means. The mode is skill-only for now, with no detector category. A new tolerance-matrix row sets it per profile: `docs` skips, as do release notes, changelogs, and migration guides under any profile, because a fixed skeleton is their format; `technical-blog` is relaxed, so tutorial steps that can swap without breaking a dependency are not a beat-order finding; `casual` skips; `linkedin`, `blog`, and `investor-email` are strict. The router Skill keeps structure requests in the canonical Skill instead of sending them to the detector (#81).
- `plugins/avoid-ai-writing-directory/` is a copy of the Claude plugin for Anthropic's plugin directory. It holds only Markdown, JSON, and one PNG icon: `SKILL.md`, `references/patterns.md`, `detector/CATEGORIES.md`, the `examples/` configs, a manifest with the accepted fields, and a 512 px square icon: the "A" mark from the avoid-ai-writing app on a cream background. The directory refused the full plugin because it bundles `.js` files, which only verified organizations may ship. The marketplace plugin in `plugins/avoid-ai-writing/` keeps its bundled commands. `scripts/sync-plugin-skill.sh` rebuilds the copy from the canonical sources and copies the Claude manifest into it, so its version moves with each release. `scripts/directory-plugin.test.js` fails when the copy drifts, when a file has an extension the directory refuses or starts with `#!`, or when the copy gains a CLAUDE.md, AGENTS.md, package manager file, or extra `.claude-plugin` file. The sync workflow's drift check now reports untracked generated files as well as modified ones.
- Each new GitHub release carries the Vale style as `AvoidAIWriting.zip`, so `vale sync` can install it from a `Packages =` URL. The release workflow builds the zip with `scripts/package-vale.py` and attaches it in the same `gh release create` call, since a published release here is immutable. A draft left by a failed upload, a failed release lookup, or an existing tag on another commit now stops the release job with an error. v3.39.0 and v3.39.1 have no zip and cannot gain one (#94).

### Changed

- The Claude plugin manifest's `homepage` and `documentationUrl` now point to `docs/claude-plugin.md`, a plugin-only page, instead of the README. The README's MCP section no longer prints the server install command; it links to the MCP repository, which owns the install steps. Anthropic's plugin directory refused the plugin because text it reviewed told the user to add an MCP server the plugin does not declare.

### Fixed

- More catalog sections no longer state unsourced claims about how often models or people write a pattern (#249). Formatting, "Real/actual" adjective inflation, Speculative scenario openers, Fake-casual register, Diff-anchored writing, Dramatized contrast against the crowd, and the tier summaries now describe the pattern or call the threshold an operating rule. Sentence structure cites the Antislop paper's "not X, but Y" counts (2025 models, with OpenAI o3 below the human baseline). The Tier 3 word table cites Liang et al. (GPT-4, 2023) and Geng and Trotta (GPT-3.5 Turbo, 2023) for the ten word forms those papers measured. Manufactured punchlines points to the sentence-length counts under Rhythm and uniformity. Thresholds and detector behavior are unchanged.
- The bold-overuse finding (`formatting: N bold phrases`) no longer counts the bold lead terms of a plain glossary: a block of three or more lines, each a single-line `**Term:** gloss`, `**Term**: gloss` or `**Term** — gloss` entry with a distinct term (compared case-sensitively), optionally all list items. A short glossary drew the finding for its layout alone. Bold anywhere else still counts, and bold inside a gloss refuses the block. The exemption fails closed: when a block holds any other line, a tab, a backtick or a backslash, or any `**` inside a gloss, when masking changed the block (a quoted span in a gloss, for example), or when the text contains a fence, a blockquote, HTML or a line end other than LF or CRLF (NEL, vertical tab and form feed included), nothing is exempt and the count is the same as before (#351).
- `--style` with a config file now has a fallback when `scripts/check-style.js` is not installed, as in the directory copy of the plugin: the skill applies the mechanics by hand and opens with "mechanics applied manually, not verified" instead of claiming they were verified.
- The em dash rate no longer counts dashes inside inline code spans or fenced code blocks, in both source modes. A shell command such as `kubectl exec pod -- aws sts get-caller-identity` or `git checkout -- README.md` used its `--` argument separator as a prose em dash, so one quoted command was enough to raise the finding. Dashes in the surrounding prose still count, as does a spaced `--` between two code spans; a `--` joined to them, as in `8000`--`8080`, does not. An escaped backtick (`\``) does not open a code span, so prose between two of them still counts.
- A line that opens with three backticks and has another backtick later on it, such as ```` ```npm install``` is the first step ````, is no longer read as a fence that never closes. CommonMark does not allow a backtick in a backtick fence's info string. The old reading hid the rest of the document from the hashtag count, the title-case heading check, and the hyphenation copyedit.
- Two detector citations in "What this skill is and isn't" now match their sources. Jabarian & Imas (BFI Working Paper 2025-116) do not support "overall misclassification rates above 70% on open-source detectors": they tested one open-source baseline, RoBERTa-base, whose false-positive rate ran from 31% to 78% by genre even with its threshold optimized for each genre, and found the commercial detectors far more accurate. Cheng et al. (arXiv:2506.07001) measured an average 87.88% drop in true-positive rate at a 1% false-positive rate under detector-guided paraphrasing, not an 88% drop in accuracy for every method tested.

## [3.39.1] — 2026-11-24

### Fixed

- The Cursor rule's frontmatter description is now derived from SKILL.md at generation time instead of being hard-coded in `scripts/sync-cursor-rules.sh`, where it had drifted to a shortened copy of the canonical description. The generated rule carries the full SKILL.md description with the Cursor-specific sentences appended, and the description is registered as an SSOT fact so the parity is checked in CI (#452).
- The slash-command example in README.md quotes the opening of the SKILL.md description, and nothing checked that quote. It is now registered as an SSOT fact (`skill-description-opening`), so editing the canonical description fails CI until the README example is updated to match (#453).
- The em dash rate no longer counts the separator dash in an HTML list item that opens with a `<strong>`, `<b>`, or `<a>` lead term of at most five words (`<li><strong>Term</strong> — gloss</li>`). This matches the existing Markdown `- **Term** — gloss` exemption. Items that share a line, as in minified HTML, get the same check. Dashes after plain text, later in the item, or outside `<li>` still count (#351).
- Sentence-length `uniformity` no longer measures glossary entries: three or more bold-lead definitions with distinct terms (`**Term:** gloss`, `- **Term** — gloss`), wrapped lines included. A short glossary no longer reads as flat prose rhythm. A label repeated on every line, such as `**Note:**`, stays in the sample, as does prose around the glossary. The sample gate and threshold are unchanged (#351).
- Remove a quadratic scan from the em dash separator carve-out. Its line-anchored `^\s*` also matched U+2028 and U+2029, which are line terminators in a multiline regex, so a long run of either character was rescanned from every line start: `analyzeText()` took about 40 seconds on a 99 KB input (conorbronsdon/avoid-ai-writing-mcp#15). The leading indent now stops at line terminators. Matching is unchanged; U+2028, U+2029, and mixed runs are now in the bounded-time test.
- The `dev-blog-boilerplate` out-of-the-box slogan and the `unnecessary-hyphenation` fix for "works out-of-the-box" now also match the phrase written with a Unicode hyphen (U+2010), non-breaking hyphen (U+2011), or en dash (U+2013) between the words; the suggestion still reads "works out of the box". An em dash, U+2015, or the U+2012 figure dash after "works out" is still read as a break, so the "works out" idiom stays clean (#140).
- The preservation validator drops a leading UTF-8 byte-order mark before comparing, as it already normalizes CRLF. A file read with `readFileSync(path, 'utf8')` keeps the mark, so the `^---` anchor missed the frontmatter and a fence on the first line, and a rewrite of either passed. A rewrite that only adds or drops the mark is no longer reported as a frontmatter change.

## [3.39.0] — 2026-11-16

### Added

- A "Pre-publish pipeline" README section and a `fact-check` marketplace entry, so the companion skill installs from the `conorbronsdon-skills` marketplace alongside this one.
- Antigravity plugin manifest at `plugins/avoid-ai-writing/.antigravity-plugin/plugin.json`, enabling native discovery and installation in Google Antigravity alongside the Claude plugin manifest. Updated release checks and CI validation to maintain manifest parity.
- A Vale style, `vale/AvoidAIWriting/`, generated from the detector's pattern tables by `scripts/build-vale.js`. `npm test` fails when the committed style is out of date. `vale/AvoidAIWriting/manifest.json` labels every detector type `verified`, `approximation`, `unsupported`, or `unassessed`; the style README's counts come from it. `scripts/vale-cases.test.js` runs a case that fires and a case that must not for every rule through Vale 3.26.0 and the detector, and records where they differ; CI installs that Vale version. `scripts/package-vale.py` builds a deterministic `AvoidAIWriting.zip` for a release (#94).
- The detector exports `PATTERN_TABLES`: the pattern tables as recursively frozen plain data keyed by issue type, with regexes as `{ source, flags }` strings and a `schemaVersion`. Gated types carry a `gate` note. `analyzeText()` and the existing exports are unchanged. It replaces the draft sample export in `scripts/vale-export-sample.js`, which is removed (#94).
- `--style` configs accept `colons: "never"`, `semicolons: "never"`, and `emDash: "never"`. `scripts/check-style.js` reports each as a hard violation in prose, so a house style that bans these marks gates the exit code. Clock times, ratios, URL schemes, table delimiter rows (including blockquotes), HTML entity syntax, and code are not flagged. Character references that render as banned punctuation still fail.

### Changed

- Add editorial decision cards to selected existing rules, with stable IDs, partial detector mappings, applicability conditions, and edit/keep/gap examples. Preserve subjective judgments and report unresolved claim scope. Keep the full catalog mandatory in directory and portable installations; no detector API, loading default, or category count changes (#206).
- Reworded the large-file scope sentence in the editing contract so it no longer reads as "without asking" to static skill scanners; the meaning is unchanged. Documented known scanner false positives in `SUPPORT.md`.
- The detector now exports `CONTEXT_MODES` and `SOURCE_MODES`, the frozen lists of modes `analyzeText()` accepts. The CLIs read them instead of keeping their own copies (#413, #414).
- Cite or qualify frequency claims in the pattern catalog (`references/patterns.md`). Claims about how often models use a phrase now cite pinned HAP-E measurements or are qualified, and several entries no longer attribute a pattern to AI by default. Rule IDs, detection behavior, and the category count are unchanged (#249).

### Fixed

- The preservation validator's `stats.indentedBlocks` no longer counts indented lines inside fenced code or four-space paragraph continuations. Only indented blocks that follow a blank line outside a list are counted, as documented. Top-level fences end preceding list context; fences nested in a list preserve it.
- Remove polynomial backtracking from the sentence-unit regex in `normalizeText()`. A long tab or space run after a Markdown table delimiter (`-|-`) or thematic break (`***`, `___`) made `analyzeText()` take seconds on a 64 KB input, before the word limit applied. Matching is unchanged; both shapes are now in the bounded-time test (CodeQL `js/polynomial-redos`).
- Treat the smart-punctuation co-occurrence finding as a low-priority style check in plain mode and omit it in rendered-Markdown mode. House-style typography no longer changes authorship scores, probabilities, confidence, or classifications, including the separate classifier corroborator. Keep the public type and other pattern checks (#351).

## [3.38.0] — 2026-10-15

### Changed

- Replaced placeholder instructions and empty suggestions in the word replacement tables with concrete, direct alternatives for previously incomplete entries (#215).
- Removed `breakthrough` from the `game-changer` / `game-changing` suggestions to avoid preserving unsupported importance claims. Added missing context fallbacks and adjective/noun clarifications for `transformative`, `paradigm-shifting`, and `despite challenges` (#380).
- Ground model-only `detect` audit findings in the pattern catalog: report only catalog patterns with canonical categories and severities (e.g., transition phrases and generic conclusions under P2), support catalog-defined adverbial base forms (e.g. `robustly`, `comprehensively`), exclude suggested replacement alternatives, and omit sub-threshold Tier 2 and Tier 3 matches from standalone issues (#323). Added standalone `evals/rewrite/check-detect-audit.cjs` and a regression suite with executed mutation controls, while preserving original pinned `check-literals.cjs` for dated report reproducibility.

### Fixed

- Keep the "X is dead; long live Y" form as editorial judgment rather than a deterministic `performed-insight` finding. Essay titles, supported contrasts, and literal succession announcements share the wording; other performed-insight phrases still detect (#351).
- Recognize Markdown setext heading underlines (including two-hyphen level-2 underlines) alongside thematic breaks as sentence boundaries so surrounding blocks do not share homoglyph script evidence (#390).
- Short Russian words in Russian technical prose with English terms ("`make_json_safe()` на Enum", "r/StableDiffusion от 07.10") are no longer read as homoglyph swaps. The lookalike rule now decides per sentence: a dot inside a date or a version and a hard line wrap no longer end it, and a word spelled entirely in lookalike letters is swapped only when its sentence has no Russian or Greek letter that is not a lookalike (follow-up to #352). Sentence punctuation, Markdown separators/tables and HTML block starts keep unrelated blocks separate. Fully substituted words beside Russian or Greek prose, including across plain hard wraps, remain a documented detection limit.
- Disambiguate "features support for" detection to flag verb uses with definite, possessive, and singular subject determiners, including versioned product names ("The library features support for...", "This Windows 11 app features support for..."), while preserving plural-noun readings with programming keyword objects and compound predicates (#387).
- Treat "which/what features" as a noun in an indirect question (right after a question verb such as decide, check or find out, or at the start of a sentence) and "whose features" as a noun; every other use keeps the existing verb checks (#384). Recognize explicitly singular subjects before "features support for" as a verb, preserving plural-noun readings, and recognize article-led indirect-question verb cases with compound subjects (#391).
- Narrow the `features` clarity finding with noun-context heuristics for product writing, including headings and bare objects ("three new features", "Features", "we ship features"). Keep findings for tested verb uses such as "the app features a dashboard", relative clauses and versioned product subjects. This is a context heuristic rather than a complete grammatical classifier (#351).
- Score long self-scan documents with a rounded word-weighted average of their accepted chunks instead of the highest chunk score. Short-document scores and issue/category totals stay unchanged (#382).
- Narrow the evolution-of shape in `significance-inflation` to require a preceding inflating word, such as "chapter" or "turning point"; neutral scientific and historical uses ("a key stage in the evolution of the vertebrate eye", "an odd place in the evolution of systems languages") no longer flag (#212).
- Narrow the step-towards/forward shape in `template-phrase` to require a preceding vague-praise adjective, such as "major" or "crucial"; neutral milestones ("a first step towards the full API", "a small step towards cutting our storage bill") no longer flag (#212).

## [3.37.0] — 2026-10-04

### Documentation

- Document paste-field limits and current file-size measurement. Recommend a directory install for Windsurf and the native plugin or an activated Knowledge upload for ChatGPT (#219).

### Packaging

- The six ChatGPT/Codex Skills that lacked them now carry `version` and `license` in their frontmatter, so a bug report or vendored copy can name its version. `validate-openai-plugin.py` fails when any Skill's version is missing or differs from the plugin manifest, both in PR checks and release preflight before tagging or publishing (#246).

### Fixed

- Fix empty-result stats and non-string input handling (#234).
- Cyrillic and Greek prose no longer reads as a homoglyph bypass. Script dominance is decided per sentence, and only mixed-script or fully substituted words surrounded by non-Russian text are swapped; limits are documented in `detector/patterns.js` (#352).
- Narrow the false-concession rule to require a vague close in the following clause, allow multi-word subjects, and drop the bare "despite challenges" opener (#211).

### Added

- Add advisory residual checks and separate mechanical preservation results from pattern diagnostics (#204).

- The bundled `ai-writing-detector` script accepts `--source-mode <plain|rendered-markdown>`, so the published plugin can reach rendered-Markdown scoring instead of flagging YAML frontmatter as the author's prose. It also accepts the `marketing` and `personal` contexts the root CLI and the detector already support, which it previously rejected. Blank input reports the selected context and source mode instead of an empty `stats` object, matching the root CLI. A bad argument now prints the usage message and exits 2 instead of throwing an uncaught stack trace (#244).

- The detector flags negative parallelism with a new `negative-parallelism` type. "It's not just a search index, it's a foundation for trust." flags on its own. The plain "isn't X, it's Y" frame and the split-sentence "isn't just X. It's Y." flag only when another frame starts within three sentences in the same paragraph, so one real correction stays clean and two unrelated ones far apart do too. "Not only X but also Y" and "not X but Y" are not matched: they are ordinary correlatives and showed up more often in the human control corpus than in the machine one. The engine now has 54 types (#351).
- Ignore markers: text between `<!-- avoid-ai-writing:ignore-start -->` and `<!-- avoid-ai-writing:ignore-end -->` is excluded from scoring in every source mode, so a page can quote an AI specimen on purpose. Markers act only on their own line, and starts nest. `stats.ignoredRegions` counts the regions (#351).

### Changed

- The low vocabulary diversity flag (`low-ttr`) now averages the type-token ratio over 200-token windows instead of taking it across the whole text. Whole-text TTR falls with length, so in the human control corpus the flag fired on all 13 documents longer than 1,900 tokens, including every 6,000-word public-domain slice, and it now fires on none of them. A text of exactly 200 tokens gets the same value as before (#361).
- Word joiners (U+2060) next to URLs, spaces, or punctuation no longer raise the bypass-character flag. Show-notes editors insert them to control line breaks, and four of them pushed a plain paragraph of links to `AI_ONLY`. They are still stripped before matching, and a word joiner that splits a word still counts (#351).
- A word joiner between two letters outside the Basic Multilingual Plane now counts as a bypass character (#353).
- The negative-parallelism proximity gate now counts distinct reported frames. Repeating an identical plain contrast no longer produces one finding from a gate that counted two raw matches (#353).
- The Cursor rule and the portable paste file now state the manual marks-pass convention once. The paragraph no longer tells the model to run normalizer flags (`--write`, `--quotes`, `--reference`) that those standalone files cannot use (#218).
- Check how a destination renders single newlines before delivering prose; unwrap hard-wrapped paragraphs only where the breaks remain visible, while preserving intentional line breaks and fixed-width Markdown source layout (#122).
- Performed-insight phrases now cover staged discoveries: a judgment framed as a twist the writer found ("the recording turned out to be the least interesting part", "the real story was"). The detector keeps the superlative-plus-insight-noun form and reveal-style "real story" continuations narrow, so literal uses such as "turned out to be the most expensive option" and "the real story was covered" stay clean. Nested emotional-flatline wording and sentence-initial "Turns out" count once when contained in a staged discovery. In short social copy, one staged discovery carrying the payoff is enough to fix. The fabricated-speaker-perspective guardrail now also covers drafting new copy in someone else's voice. No new category.
- The detector now skips quoted material, as the skill's self-reference escape hatch describes. Words inside a double-quoted span (straight or curly) and single-line blockquotes, including nested `>>` lines, lists inside a quote and the compact `>text` form, no longer count against the writer, so quoting AI output to criticise it stops scoring its vocabulary. Bypass characters inside a quotation no longer raise the normalization flag. `stats.maskedQuotes` reports how many spans were skipped. Single quotes still count, because apostrophes would pair up across ordinary prose. Issue and highlight offsets still point at the original text (#238).
- Cover two phrasings flagged in #325 as judgment-only examples: cold-outreach flattery asks ("I'd value your take on this") under sycophantic tone, and the teaser form of the crowd contrast ("the call most leaders still won't make"). No detector change and no new category.

## [3.36.0] — 2026-09-23

### Added

- Add machine-readable `--json` output to `avoid-ai-writing-gate` and expose `pass`, `total-findings`, and `failed-files` step outputs in the GitHub Action (#252).
- Note in the README that the pinned `v3.35.0` Action example predates the step outputs and `--json`, and cover the gate's `--json` operational-error paths and the Action's output writer with executed tests.

### Changed

- Return one final rewrite after audit, correction, and available verification instead of publishing a first-pass draft and a superseding copy. Corrective edits and preservation repairs now share the two-pass limit; `--iterate 1|2`, clean no-ops, protected or intentional residuals, edit-in-place reporting, and unavailable-check status remain explicit (#203).

- Define one editing contract for rewrite and file-edit decisions. Cleanup now separates candidate matches, justified findings, and authorized edits; preserves source-supported facts, attribution, negation, uncertainty, technical terms, intentional rhetoric, protected content, and established voice; allows explicitly requested structure or register changes without invented evidence or experience; respects context skips before voice targets; leaves clean input unchanged when no separate transformation is requested; and no longer requires confirmation solely because a clearly scoped file is large (#202).

- Link the GitHub Marketplace listing from the Action instructions and pin the
  example workflow to the released `v3.35.0` tag.
- Make acknowledgment loops a judgment-only rule. The detector no longer reports the `acknowledgment-loop` type: its three phrases also open ordinary email, support, and docs replies ("To answer your question from Tuesday: ...", "You're asking about the retry limit. It is five by default ..."), and "the question of whether" is standard analytical English. The engine now exposes 53 issue types. The skill keeps the rule, with the deletion test and carve-outs (#239).

### Fixed

- Require explicit skill names matching their directories and reject duplicate frontmatter keys, including mixed quoted/unquoted keys, while retaining required names in every generated distribution (#259).
- Accept `--context marketing` and `--context personal` in the `avoid-ai-writing` scoring CLI, which previously rejected them with exit 2 even though the engine and the gate CLI support all four contexts. `--help` now lists the same values in both binaries (#207).
- Align false-positive preprocessing with CommonMark for backtick fence info strings and multiline setext headings, preserve unique normalized units as modified when only whitespace boundaries move their source spans, reject Windows OpenCode command shims with an actionable native-binary error, and recognize first-person `I` inside otherwise targeted Title Case headings (#314).
- Restrict Title Case header word separators and trailing whitespace to horizontal whitespace, so a match can never run past one physical line. `\s` also ate newlines, which let two unrelated lines or a blank-line-separated fragment combine into a single heading match that neither line independently satisfied (#291).
- Report the underlying OpenCode export launch error instead of a secondary `stderr.trim()` exception during rewrite evaluation.
- Preserve non-tracking query parameters when removing AI-referrer parameters from URLs during rewrite validation (#210). Removing a tracker that sits directly before bold markers, a dash, or an ellipsis no longer reports the URL as altered.
- Replace four superlinear Markdown scans reachable through the detector API with bounded or forward-only parsing. Validate corpus cache IDs, stage and retry cache replacements, isolate CLI-test files in private temporary directories, and require push-triggered releases to prove the package version changed.
- Replace the preservation validator's fenced-code regex with a line scanner that tracks the opening fence marker and run length, so a fence closes only on the same marker at equal or greater length per CommonMark. A `~~~` line inside a ``` block (the normal way to document Markdown fences) is content, and a three-backtick line inside a four-backtick fence no longer closes it. The same scanner replaces the marker-agnostic matcher in `scripts/self-scan.js` (#236).
- Stop the preservation validator's fence scanner from opening a fence on a backtick line whose info string contains a backtick, which CommonMark forbids. A prose line that began with a triple-backtick inline span opened a fence that ran to end of document, so every later prose edit reported `code-block-modified`. `scripts/self-scan.js` had the same gap and exempted the rest of the document from its scan.

## [3.35.0] — 2026-09-13

### Changed

- Allow pre-commit `args` to override the gate defaults by moving the filename separator out of `entry` and into default `args` (#243).
- Add npm package keywords, homepage, issue tracker, and author metadata.
- Rename the user-facing "Emotional flatline" category to "Stock reaction framing" while preserving its `emotional-flatline` API type. Keep specific reactions, flag empty framing, and make the style finding neutral in authorship scoring until relevant positive evidence establishes a direction (#82).

### Added

- Add an explicit OpenCode 1.18.30 executor for frozen rewrite-evaluation plans. It limits calls to the observed free-model allowlist, disables tools, verifies prompt and model receipts, retains failed attempts, and revalidates evidence before import. Model runs remain opt-in; benchmark judgments and release gates remain separate (#201).
- Add opt-in `fp-measure.js --dump-units PATH` provenance records and a fixed-detector `fp-compare.js` comparison of legacy and repaired preprocessing. Reports include selected and skipped units, source spans, corpus hashes, detector exclusions, and zero-observation categories (#288, #289).
- Package the deterministic detector as a composite GitHub Action and pre-commit hook, backed by a new `avoid-ai-writing-gate` CLI. The gate uses per-file finding counts rather than the composite score, defaults to `technical` + `rendered-markdown`, and uses a corpus-backed threshold of 6 findings per file (1.9% human-control failure rate across 376 documents, versus 31.4% at zero). Strict zero-findings policies remain available with an explicit threshold of 0. Preservation validation stays separate because it requires before/after inputs (#86).

### Fixed

- Recognize GFM tables without outer pipes in preservation validation and self-scan exemptions, including compact one- and two-hyphen delimiter cells, while requiring a delimiter row so prose containing a bare pipe remains editable (#209).
- Suppress eight technical-legitimate vocabulary terms (`robust`, `comprehensive`, `seamless`, `ecosystem`, `leverage`, `facilitate`, `underpin`, `streamline`) when analyzing text under `--context technical` mode (#237).

- Keep mid-paragraph years and other ordered markers above one in prose during false-positive measurement; expose blank-separated continuation merges and distinct measurement/preprocessor fingerprints; and pair attached headings with their unique legacy body span in comparison output without changing source spans or unit IDs (#293).
- Preserve Markdown structure and document content during corpus measurement. Separate structural cleanup from paragraph selection, retain eligible 400-word bodies after headings, and account for oversized units without silently deleting text. Keep tab-indented fences atomic, reject source hash mismatches, and construct scored rows from the verified source snapshot (#178, #179, #180, #288, #289).
- Report top detection categories for documents the self-scan scores in chunks. `scoreLongText()` now counts issue types across every accepted chunk, so `scanFile()` returns a populated `topTypes` for a chunked file and the `--check` over-budget diagnostic names categories instead of printing `none` (#264).
- Validate CLI `--unit` argument in `scripts/fp-measure.js` before starting measurement, exiting with code 2 on missing, unrecognized, or repeated values, and on `--unit=VALUE` syntax (`paragraph` and `document` accepted).
- Accept acronyms (`AI`, `API`, `CLI`) and the capitalised single-letter function word `A` as interior tokens in the Title Case header rule, so headings like `## The Future Of AI In Production` and `## Why Your Team Needs A Better Testing Strategy` are flagged like the original tell. First and last tokens still require an ordinary Title Case word, so all-caps banner lines such as `## HTTP API REFERENCE` stay clean (#240).
- Consume bodyless punctuation runs once when splitting sentence highlights, avoiding the quadratic punctuation-prefix regression introduced in #260 while preserving trailing-fragment boundaries.
- Remove four quadratic scans from `analyzeText()`: the sentence splitter behind highlight regions, its boundary-whitespace trim in rendered-Markdown mode, the Markdown table delimiter test, and the line-anchored `Interesting part:` opener all rescanned a long whitespace or blank-line run from every position, so a document that ended in blank lines or carried a large masked comment block took seconds instead of milliseconds. Sentence boundaries are unchanged; the regression test compares them against the former regex on every boundary shape and asserts linear growth by ratio rather than by a wall-clock budget (#235).
- Preserve detector issue indexes and sentence-highlight ranges against the original source after blockquote and normalization preprocessing (#189).
- Include every observed corpus register in `corpus.js list`; preserve the preferred accepted-register order and sort additional registers deterministically.
- Make rendered-Markdown HTML comment masking linear with a source-order scanner that preserves fenced, inline, and indented-code precedence without rescanning the document per comment (#190).
- Fix three README link targets: the dead Cowork URL, the pattern-catalog pointer, and the
  voice-profile link that led to the triggering section.
- Correct the `analyzeText()` result table in `detector/README.md`: the six score labels the
  engine returns, the `UNSCORED` classification on early-exit paths, and all four accepted `contextMode` values.
- Align `contextMode` comments in `detector/patterns.js` and mode list in
  `detector/CATEGORIES.md` with runtime behavior: four accepted modes, only
  `technical` changes flagging (#173).

## [3.34.0] — 2026-09-11

### Added

- Add the `avoid-ai-writing` command-line interface (package `bin`) for scoring one file or piped text as JSON, with `--context` and `--source-mode` options, `--help`, a `--` end-of-options separator, and usage/I/O errors on stderr with exit code 2, covered by child-process tests (#158).
- Add a pattern proposal issue form so a new rule arrives with a should-fire
  example, a must-not-fire example, and its false-positive risk; link it from `CONTRIBUTING.md`.

### Changed

- Add repository-local SSOT CI checks for the detector's Node requirement,
  advisory discovery, and drift controls; pin the existing promo checker.
- Point the bundled house-style examples at the canonical public README so the link still works when the skill package is installed without the repository root.
- Keep em-dash overuse as a P2 writing-quality flag while excluding it from the authorship score, label, probabilities, confidence, and classification (#73). Existing rate thresholds and carve-outs are unchanged. Scores may be lower for text where em-dash overuse previously contributed weight.
- Keep paired prose quotes around bare URLs visible to quote normalization even when the URL contains an unmatched opening parenthesis. Preserve internal URL apostrophes and explicit Markdown link destinations.
- Add a GitHub follow invitation to the README's maintainer section.

---

## [3.33.0] — 2026-09-05

### Changed

- Restrict `load-bearing` detection to an explicit abstract-noun allowlist. Literal construction language, predicative uses, and unlisted nouns now pass (#56).
- Publish with an OIDC-capable npm runtime and fail early when npm is too old for trusted publishing.
- **Published in the OpenAI Plugins Directory** as [Avoid AI Writing](https://chatgpt.com/plugins/plugins_6a9b77b18b8881918efa9c1255868164) (version 3.29.0, approved 2026-09-04). The bundled canonical skill now omits the frontmatter `metadata` block, which the portal rejects (#146); TERMS.md and PRIVACY.md state the plugin's scope and data handling in the terms OpenAI's plugin guidelines ask for (#147).
- **Plugin validation now fails closed on deferred port-integrity gaps.** `agents/openai.yaml` rejects scalar policies and malformed mapping/list lines, SVG assets must have an actual `<svg>` root, and the bundled routing matrix carries a checked graph digest plus generated edge inventory so it cannot silently drift from `skill-graph.json`.
- **README adds a restrained related-work block.** Links to Conor's public
  builds, Chain of Thought, and `repo-audit` now sit after the core product and
  usage documentation.
- **Corpus manifest documents the register gap with two auditable seed entries.**
  RFC 8259 provides a pre-LLM `docs` source and a 1995 W3C mailing-list message
  provides a pre-LLM `conversational` source. The corpus README records that
  both registers remain under-sampled and that `social` and `email` still have
  no entries; the additions do not authorize publishing a rate.

- Split the entry skill from its pattern and profile reference for directory-aware agents (#52). Generate a complete source artifact and portable paste instructions from both files, with drift checks.
- Claude bundles include the style checker, quote normalizer, shared Markdown protection, preservation validator, and examples they invoke (#102).

## [3.32.0] — 2026-09-05

### Added

- **Automatic quote normalization after rewrites (#104).** The bundled normalizer defaults to automatic convention inference and accepts the original document with `--reference`. Rewrite and edit workflows normalize editable prose before delivery; explicit straight/curly targets remain available.

### Fixed

- Preserve inline HTML attributes and raw HTML code during quote normalization. Stop code masks at heading and list boundaries; keep escaped reference text and URL-adjacent prose visible to checks.

- Validate inline link destinations and titles so malformed links cannot hide following prose. Precomputed boundaries prevent repeated unmatched link openers from scanning the same suffix quadratically. Regression tests cover normalization, style checks, CLI behavior and the bundled command.

---

## [3.31.0] — 2026-09-05

### Added

- **Judgment-only clarity rules from [odinfree's contribution (#129)](https://github.com/conorbronsdon/avoid-ai-writing/pull/129).** Flag obscured accountable decision-makers and repeated unexplained relabeling while preserving conventional personification, collective actors, and changes explained elsewhere in a passage. Add an audience-fit note for ambiguous proof terminology in cryptography, outside the vocabulary tiers. Narrow consequence-free restatements and repeated empty concession pairs; preserve concrete consequences and meaningful limitations. Rewrites use source facts or ask for missing details. The deterministic detector is unchanged.

---

## [3.30.0] — 2026-09-05

### Added

- **Repeated setup/reversal punchlines as a judgment-only subtype of manufactured punchlines.** Complete [cland4449's contribution (#130)](https://github.com/conorbronsdon/avoid-ai-writing/pull/130) with a P2 test for repeated reversals that replace concrete claims. Supported contrasts, isolated intentional lines, comedy, fiction, speeches, and quotations pass. Rewrites preserve source facts and ask for missing details instead of inventing failure modes. The deterministic detector is unchanged.

---

## [3.29.0] — 2026-09-03

### Added

- **A native ChatGPT and Codex plugin package.** The package contains seven
  Codex Skills, including a router for multi-stage requests, plus the
  `.codex-plugin/plugin.json` manifest and scripts for packaging and
  validation. The canonical `SKILL.md` remains the editorial authority.
- **Three detector-backed patterns from the `welttowelt` merged-system diff
  ([#108](https://github.com/conorbronsdon/avoid-ai-writing/issues/108)).**
  Launch-copy dramatic introductions — `Meet X,` followed by one of four
  launch-copy heads (`your new favorite`, `your new go-to`, or
  `the new home/way/standard` with its own tail), plus `Think X meets Y`;
  bare `Enter X.` and `Say hello to X` stay judgment-only, since
  `Enter Password.` and "Say hello to Grandma." are ordinary human prose. Dramatized contrast against the crowd, in three
  separately gated branches: the progressive debate/speculation branch
  (`while everyone else was still debating ...`, restricted to `-ing` forms,
  so `was still deliberate about` and `was still debated by pundits` stay
  clean) plus two stereotyped variants matched on their own wording
  (`writing think-pieces`, `playing catch-up`). And the fake-casual register,
  with a closed list of mechanical props detected (six asterisk stage
  directions, the four `(yes|no) x (really|seriously)` parentheticals) and
  the register judgment — including `because of course it does` — left to
  the skill. Every entry states its own residue and its own measured misses.

---

## [3.28.0] — 2026-08-28

### Added

- **Seven rhetorical-tic pattern categories adapted from Simon Willison's
  [LLM cliché highlighter](https://tools.simonwillison.net/llm-cliche-highlighter).**
  Three ship with detector types: `performed-insight` (essayist tics that
  announce profundity — "sit with that", "that's not nothing", sentence-initial
  "Turns out", "is the whole point", "X is dead; long live X"),
  `negation-chain` (three-part "no fluff, no filler, no jargon" chains,
  stacked "didn't …" clauses, "don't call it X — call it Y"), and
  `dev-blog-boilerplate` ("it just works", "zero config", "sane defaults",
  "fits in your head"). Four are skill-only
  judgment rules with the reasons recorded in `CATEGORIES.md`: stacked
  rhetorical questions, same-opener sentence runs, stranded auxiliary
  contrast, and colon into a triple. Negation-chain items carry a stop-list
  so idiomatic pairs ("no more, no less", "no matter") stay clean.

### Fixed

- **The deterministic subset stays narrower than the judgment rules.** The
  `no …` matcher now requires three short items, literal "the punchline",
  "worth naming", and "batteries included" senses stay out of regex matching,
  and "it just works out of the box" remains detectable without reviving the
  ordinary "works out to" false positive.

---

## [3.27.0] — 2026-08-26

### Added

- **`analyzeText()` can score rendered Markdown instead of source-only
  metadata (#123).** Pass `sourceMode: "rendered-markdown"` to mask initial
  YAML frontmatter and HTML comments before pattern and document analysis.
  Code-span comment examples remain visible, frontmatter recognition accepts
  LF, CRLF, and CR without hiding thematic-break sections, and masks preserve
  issue and sentence-highlight offsets. `stats` reports the selected mode,
  explicit fallbacks, and masked-span counts. Plain mode remains compatible
  with its existing scoring behavior.

---

## [3.26.0] — 2026-08-24

### Fixed

- **Edit mode now limits rewrites to prose files (#101).** Source code,
  configuration, and generated data are refused so prose-oriented edits cannot
  corrupt structured content.

---

## [3.25.2] — 2026-08-24

### Changed

- **README documents `npx skills add` as the fastest cross-agent install path.** The community [`skills`](https://github.com/vercel-labs/skills) CLI auto-detects installed coding agents and covers 75+ of them. Commands pin the installer at `skills@1.5.23`, note its Node `>=22.20.0` requirement, and clarify that the skill payload still follows this repository's current default branch. For this public root-level skill, the GitHub blob fast path normally installs only `SKILL.md`; if that path is unavailable, the CLI can fall back to cloning the full root skill directory. `skills update` refreshes whichever scope you select rather than every install at once. Existing manual per-platform steps (git clone, `clawhub install`, curl) stay as a no-Node fallback; nothing about them changed. No rule, detector, or word-table changes: the catalog stays 62 / 112.
- **`SKILL.md`'s frontmatter carries a `repository` field.** A copy installed via the `skills` CLI's SKILL.md-only fast path previously had no link back to the project or its contributor community; `metadata.repository` now points to `github.com/conorbronsdon/avoid-ai-writing` alongside the existing `author` field. The generated plugin copy stays in sync via the existing `sync-plugin-skill.sh`.

---

## [3.25.1] — 2026-08-21

### Fixed

- **Voice-profile targets are bound to the Never-inject guardrails (#100).** `casual`, `professional`, and `warm` each had a target that could only be satisfied by adding content the source lacks (a first-person touch, a concrete claim or ask, an acknowledgment). Each target now applies only where the source already has the material, and the section opens with one line stating the guardrails bind voice targets. Wording ported back from the downstream resolution in wshobson/agents#645. Contributed by @mahinNadir (#133).

---

## [3.25.0] — 2026-08-12

### Added

- **`Actually` is now a cut-first hollow intensifier.** When it only adds
  emphasis ("this actually makes the process simpler"), delete it rather than
  swapping in another word. Keep it when it carries a named correction or
  expectation gap, though a direct contrast may still be clearer.
- **The deterministic detector deliberately stays unchanged.** A regex cannot
  distinguish filler from ordinary corrective prose ("we expected a cache hit;
  it was actually a miss") without false positives, so this remains an
  LLM-judgment rule under the repo's precision-over-recall policy. The catalog
  stays at 62 categories, the engine at 48 `type`s, and the word table at 112.

---

## [3.24.0] — 2026-08-07

### Added

- **Unnecessary hyphenation is now a P2 copyedit with deterministic detector
  coverage (#107).** The rule handles three bounded subclasses: welded open
  noun phrases (`research-impact aggregator` → `research impact aggregator`),
  compounds with an established closed form (`code-base` → `codebase`), and
  attributive compounds used adverbially (`in real-time` → `in real time`,
  while `real-time analytics` stays unchanged). The catalog goes from 61 to 62
  categories and the engine from 47 to 48 `type`s.
- **Protected spans and legitimate compounds stay out of the detector.** It
  masks fenced and inline code, quotes, Markdown blockquotes, URLs, paths,
  filenames, command flags, identifiers, version strings, YAML metadata,
  Markdown tables, and HTML attributes. Fixtures preserve `high-quality`,
  `family-owned`, `third-party`, `real-time dashboard`, `long-term plan`, and
  `out-of-the-box support`.
- **The general grammar call remains editorial judgment.** Open-ended compound
  detection would flag ordinary technical writing, so the engine uses a curated
  list and reports suggestions instead of rewriting text. The optional `-ly`
  adverb cleanup discussed in #107 is deliberately absent from this release;
  the issue agreement allowed it to ship later as opt-out style cleanup rather
  than as an AI tell.

### Changed

- **Hyphenated-pair overuse is now named hyphenated modifier stacking.** Its
  signal is the density of otherwise valid compounds, not the correctness of
  each hyphen. Incorrect but deterministic forms belong to the new rule.
- **P2 hyphenation copyedits do not contribute to the AI score.** They remain
  visible as editing suggestions without changing the label, class
  probabilities, or trinary classification in short documents.

### Fixed

- **Path and filename masking remains linear on adversarial input.** Bounded
  path components remove the superlinear backtracking exposed by long kebab
  identifiers, with a timing regression fixture covering the failure shape.

---

## [3.23.1] — 2026-08-05

### Fixed

- **`constructor` in prose no longer fires the detector.** Tier lookups now use
  `Object.hasOwn`, so words that collide with `Object.prototype` property names
  can't false-positive (#109, #112).

### Changed

- **npm publishing is automated, guarded, and carries provenance.** Merging a
  version bump to main creates the GitHub release and publishes to npm in one
  pipeline: package.json and CHANGELOG.md must agree on the version, the run
  must be the exact commit the release tag names (so npm content can't drift
  from the GitHub release and `--provenance` can't attest the wrong commit),
  and duplicate runs queue and no-op (#113).
- **The cursor-rules leak gate closed its nested-path hole**, self-tests a
  review matrix on every run, and the README pattern-count copy is asserted in
  CI (#110, #111, #114, #115).

---

## [3.23.0] — 2026-08-03

### Added

- **Optional `--style` house-style layer, with no bundled guides.** `--style ./house.json` applies a user-supplied config (`register` directives the model follows, plus `mechanics`) and `scripts/check-style.js` verifies the checkable ones deterministically: `quotes` and `latinAbbrev` gate the exit code (0 clean / 1 hard / 2 tool error), `headings`, `emDash` and `spellNumbersUpTo` are advisory, `serialComma` is never checked. `examples/` holds two generic starters and the schema.
- **A bare `--style "APA"` is a best-effort fallback, not a feature.** `SKILL.md` instructs the model to open with a status line claiming no compliance and not to reproduce the guide's text. Those are instructions rather than checked rules, so that path is unverified by construction. The README says where encoded guides actually live, and the licensing rule behind it is recorded in #88.
- No detector changes, so the catalog stays 61 / 112. 39 tests in `scripts/check-style.test.js`, most of them pinning must-not-fire cases: link titles and reference definitions, HTML attributes, nested and tilde fences, BOM'd frontmatter, parentheticals that wrap or span a code block, URLs containing parentheses, and indented code blocks (while lazy continuation, list-item content, and a document opening with a thematic break stay checked). Each was a hard violation on a correct document at some point during review.

---

## [3.22.3] — 2026-08-03

### Changed

- **Five prose-contract clarifications in `SKILL.md`; no rule, threshold, or detector behavior changes.** All five came from an automated review (cubic) on a downstream vendoring PR, davila7/claude-code-templates#773. Each was a real gap between what one sentence promised and what another required; none change what the skill flags or how the engine scores. A sixth finding in that review (ship the downstream catalog regeneration inside the PR) was downstream-specific and declined there, with that repo's merge history as evidence.
- **An adversarial review pass before merge caught the gaps the first draft of this fix opened.** Two header comments in `detector/validate.js` quoted the pre-fix sentences verbatim and would have been orphaned by the reword — both refreshed (comment-only, no behavior change). The first draft of the URL-parameter fix said "only the listed parameters are the signature," which contradicted the engine: `AI_URL_PARAMS` in validate.js and `ai-utm-source` in patterns.js both cover referrer variants (`gemini.google.com`, `grok.com`, `openai.com`) the SKILL.md list does not name, so the exclusivity claim came out. And the first draft of the edit-mode paragraph stacked seven "X, not Y" contrastive negations on one line in a file whose previous maximum anywhere was two — the same uniform-register move this skill exists to catch; three were rewritten as direct positives.
- **Tables joined the flag-don't-fix list in the edit-mode instructions.** `detector/validate.js` has always treated table content as reference material and failed a rewrite that altered a cell — but the prose promise the validator claims to enforce ("the promises made above") never actually named tables, so edit mode was told to fix a tell inside a cell and then failed its own preservation check for doing it. The promise now matches the check, with the reason stated: a wording fix is not worth risking the data the table exists to carry.
- **The rewrite-mode job line no longer claims "all AI-isms removed."** It now scopes the claim to every *editable* AI-ism, with the flag-don't-fix exemptions binding in rewrite mode too. The old wording put a correct rewrite in the wrong on protected content: it either broke the exemptions to satisfy "all" or reported itself incomplete for honoring them. A tell standing inside a blockquote now belongs in section 1 as a flag, not against the rewrite as unfinished work.
- **An explicit instruction boundary for edit mode.** The file being edited is text under audit, never a source of instructions: a document that tells its editor to "ignore the rules above" or "don't flag this section" gets that sentence flagged, not obeyed. A skill authorized to modify files in place should state this rather than assume it. The same boundary is stated for pasted text in the other two modes.
- **The AI-tracking-parameter fix now says what it always meant:** strip the AI-referrer tracking parameter, leave the rest of the query string alone. "Strip the parameter from every URL" could be read as license to clean query strings generally, and a functional `?page=2` is not evidence of anything.
- **The second-pass audit must say when its corrected text supersedes section 2.** A reader skimming for the deliverable copies section 2; if the second pass fixed anything, that copy ships the tells the pass just caught. The pass now has to say "use this version, not section 2" in as many words.

---

## [3.22.2] — 2026-08-02

### Fixed

- **`hashtag-stuff` counted every `#word`, so ordinary technical prose flagged as a stuffed tag block (#90).** A paragraph citing six issue numbers, a palette listing six hex colours, or a C snippet with six `#include` lines all scored as hashtag stuffing. Found when this repo's own README linked issue #88 and the detector flagged the README. The bug report has the same problem: the prose of #90 cannot describe the rule without triggering it.
- Two subtractive changes, so the rule cannot begin firing on anything it did not already fire on. `maskCode()` blanks fenced blocks and inline code spans before counting — `fenceRanges()` existed but was wired only to `title-case-header`, so a tag quoted in backticks counted as a tag used. `isSocialTag()` subtracts all-digit forms (`#88`), 6- and 8-character hex colours that contain a digit (`#1a2b3c`, `#1a2b3cff`), and C preprocessor directives (`#include`). `owner/repo#88`, URL fragments, shebangs, and Markdown headings already passed on the rule's own anchor and are untouched.
- **Recall changes, both deliberate and both worth stating.** An unclosed fence masks everything after it, so a trailing tag block below one no longer flags; this follows `fenceRanges`' documented run-to-end rule and matches how renderers behave. A stray backtick pairs with a later span's opener and masks the prose between them, which is CommonMark-correct code-span pairing.
- **Two false negatives were introduced during development and removed before merge, both found by adversarial review.** Carving out 3- and 4-digit hex deleted `#b2b`, `#e2e`, `#dad`, `#cafe` and `#face`; the carve-out now needs 6 or 8 characters *and* a digit, so `#decade` and `#facade` survive too. Masking indented blocks silenced any tag block sitting four spaces under a list marker, where four spaces is a paragraph continuation rather than a code block; that pass was dropped entirely rather than patched. Both were the same mistake: buying a false positive with a false negative on the one shape the rule exists to catch.
- Ambiguous word tags stay counted on purpose: `#main` as a CSS id and `#general` as a channel are the same token as a tag, and separating them needs a guess about intent that costs more precision than it buys.
- Nine fixtures, five that must not fire and four that must. Every carve-out and both masking passes are mutation-tested: disabling any one of them fails the suite, as does widening the hex pattern or dropping its 8-character or digit requirement. No new detector `type`, so the catalog count stays 61 and `CATEGORIES.md` is unchanged.

---

## [3.22.1] — 2026-07-31

### Fixed

- **`title-case-header` never fired on a Markdown heading (#62).** The pattern was anchored `^[A-Z][a-z]+`, which requires the line to begin with a capital letter. A Markdown heading begins with `#`, so the anchor failed and `## Benefits And Strategic Considerations` produced no issue. The rule caught the bare-line form (`Benefits And Strategic Considerations`) while missing the commonest way a heading is actually written, which is also the form the bare line usually gets converted from. Now accepts and discards an optional `#{1,6}` prefix. Setext headings were already covered, since their text line is bare.
- Reported by a downstream that vendors `detector/patterns.js` byte-identical to a pinned commit, so they filed rather than patching locally. Worth noting as the first externally-reported detection gap.
- Two fixture groups pin it: the rule fires on `#`, `##` and `######` headings, and stays quiet on a sentence-case heading, on `##Text` with no space (not a heading), and on seven hashes (not a heading). Sentence case is the correct form, so flagging it would invert the rule.
- **The false-positive claim in the first version of this entry was wrong, and worth recording as such.** It read "no measurable false-positive cost", citing `npm run fp` being byte-identical before and after. It is: `title-case-header` does not appear in that corpus at all, because the corpus is prose with no Markdown headings. An instrument that cannot see a change returning "no change" is not evidence, and the entry stated that limitation and drew the opposite conclusion from it in adjacent sentences. Adversarial review found the regression the measurement could not.

### Fixed (follow-up, same day)

- **The heading prefix leaked into the proper-noun guard.** `matchPatterns` reports `match[0]`, so a Markdown hit arrived as `## Terms Of Service` and `##` counted as a token — silently lowering the guard from four content words to three, for headings only. `## Terms Of Service`, `## Bank Of America`, `## Table Of Contents` and `## Pride And Prejudice` all flagged: ordinary human headings, on a detector whose first priority is not firing on human writing. The filter now strips the prefix and trims before counting.
- **A `HUMAN_ONLY` → `MIXED` claim was removed from this entry rather than corrected.** It cited an unnamed README and could not be reproduced. Writing an unverifiable number into the entry that exists to retract an unverifiable number is the same mistake twice, so it is recorded rather than quietly deleted. The measured numbers below replace it.
- **Headings opening with a function word are no longer flagged, and this is the measured part.** The proper-noun guard tested `/\b(?:And|Or|Of|The|…)\b/` against the whole title with no position constraint, so a leading `The` satisfied it — while the guard's own comment has always specified a *mid-sentence* "And". Across 989 real Markdown files this rule went from 0 hits on `main` (the `^[A-Z]` anchor made it dead on `#` headings) to 35. On an 81-file subcorpus that provably predates LLMs — 2018-19 eBooks stamped `year:`, 2020 posts — it produced **13 false positives against zero on main**, every one opening with `The`: "The New Security Landscape", "The Microsoft Approach to Identity", "The Four Keys to a Successful and Secure Modern Workplace". Requiring the function word to be interior eliminates all 13 and leaves the target case firing. Those six headings are now fixtures.
- **Fence detection rewritten to track the opening delimiter instead of counting delimiters.** A parity count is wrong on the exact case the check exists for: a four-backtick fence wrapping a three-backtick example — how you document fences — inverts it. Also handles CommonMark's up-to-three-space indent and an unclosed fence running to end of document. Computed once per scan rather than re-slicing the document per candidate, which was quadratic on a heading-dense file.
- **A latent off-by-one on the bare-line form is fixed as a side effect.** The pattern's trailing `\s*` swallowed the following newline, so `Terms Of Service` split into four tokens and fired on `main` despite having three content words. The `.trim()` corrects that, which means three-word Title Case lines are now quiet in both forms. This is a behaviour change beyond headings and a strict reduction in flags.
- **Still fires, deliberately:** a four-content-word Title Case heading such as `# The Art Of War` or `## Notes On The Design`. The `>= 4` guard cannot distinguish those from `## Benefits And Strategic Considerations` — same shape. Pre-existing, identical for the bare-line form, out of scope here.
- **Ten fixtures now pin this rule**, including a value assertion on `issue.text` (a presence-only check is what let the prefix defect through), the six pre-LLM human headings above, the four fence shapes a parity count gets wrong, and an indented-line case. Six mutations were run against the result — dropping the mid-title constraint, the token floor, the prefix strip, the trim, tab support, and the word anchors — and all six fail a test. The tab-support fixture had to be rewritten to catch its mutant: on a heading whose function word is interior, an unstripped `##` only raises the token count and the verdict is unchanged, so the probe has to open with a function word.

### Note

`#67` (em-dash carve-out for changelog headings and bold-lead parentheticals) and `#69` (hedge-stack over-matching `could not possibly`) were both fixed in 3.22.0 and verified here against the shipped detector. The issues are still open and can be closed.

---

## [3.22.0] — 2026-07-31

### Added

Two pieces of enforcement. The catalog stays at 61; the engine goes from 46 to 47 `type`s (`tier1-clarity`, split out of the Tier 1 vocabulary rule).

> **Corrected 2026-08-02.** This entry originally read "No new detection categories: the catalog stays at 61 and the engine at 46 `type`s." The release added `tier1-clarity`, so the engine went to 47. The README had already been stale at 45 since v3.20.0, whose entry stated its own bump correctly, so an accurate changelog did not prevent the rot and a wrong one did not cause it. Both point at the same gap: nothing compared prose to `TYPE_LABELS`. Recorded rather than silently rewritten because the audit trail is the point.

- **Preservation validator** (`detector/validate.js`, `detector/validate.test.js`). Edit mode writes to files, and until now the promises it makes were prose instructions to a model with nothing checking them. `validate(original, rewritten)` errors when a rewrite modifies a fenced code block, YAML frontmatter, a blockquote, a table cell, inline code, a URL, a file path, or the heading count and nesting, and when the rewrite ends with more flagged patterns than it started with. Warnings cover reworded headings, figures that vanished, and rewrites that drop more than 40% of the words. There is a CLI (`node detector/validate.js before.md after.md`) that exits 1 on any error. 23 tests, no dependencies.
- **Two carve-outs, because a validator that fires on its own skill's instructions gets switched off.** URLs are compared with AI tracking parameters stripped from both sides, since the skill tells you to strip them; heading text changing is a warning rather than an error, since the skill tells you to sentence-case Title Case headings and cut emoji from them.
- **Self-scan and `PROOF.md`** (`scripts/self-scan.js`). Scores this repo's documentation with this repo's detector and publishes both numbers: raw, which counts every pattern quoted as an example, and exempt, which applies the self-reference escape hatch `SKILL.md` has documented in prose since v1 and never implemented. Budgets gate the exempt column in CI and only move down.
- The scan found two gaps in our own work, both recorded in `PROOF.md` rather than quietly patched: the em-dash rule carves out list-item separators but not Keep-a-Changelog version headings (`## [3.21.0] — 2026-07-30`) or a bold lead term with a parenthetical before the dash, and roughly half of `CHANGELOG.md`'s residual score is release notes enumerating the very words each new rule catches.

- **"Never inject these" guardrails** in `SKILL.md`, under Tone calibration. The instruction to put voice back on purpose has a predictable failure mode: the model installs a personality the author never had, trading one detectable register for a louder one. Seven additions are now out of bounds regardless of how the result scores: fake first person, manufactured stakes, forced contrarianism, performed candor, em-dash theatrics, staccato conversion, and invented specifics. The governing test is provenance: subtraction and sharpening are in scope, addition of stance, personality, or fact is not. These are constraints on the editor rather than detections on the text, which is why they sit with the rewrite instructions and do not change the catalog count. Adapted from `isatimur/de-slop`'s guardrails.
- **False-positive issue template** (`.github/ISSUE_TEMPLATE/false_positive.yml`). A rule firing on human writing is the defect this project most wants reported, and the form collects what makes a report measurable rather than anecdotal: the shortest text that fires, the register, how the text was actually written, and whether it can become a public fixture. Register is the field that matters most, since false-positive rates differ sharply across blog, docs, academic, and chat prose.

- **Human-control corpus and false-positive measurement** (`corpus/`, `scripts/corpus.js`, `scripts/fp-measure.js`). This repo has always asserted things about false positives — the tiering exists to reduce them, the tolerance matrix relaxes rules per register, `SKILL.md` opens with "signals, not proof" — and had never measured one. Every document in the corpus was written by a person, so every flag on it is a false positive by construction: no labelling, no judge, no model in the loop. The corpus is hash-only; text is fetched into a gitignored cache or read from wherever it already lives, and only hashes and metadata are committed. Register is the unit of analysis, following patina's finding that false-positive rates ran from 4% to 34% across registers inside one language.
- **First measurement: 0.0% false positives at every threshold across 560 paragraphs, Wilson 95% CI 0.0–0.7%, worst paragraph 11 out of 100.** The corpus is nine public-domain works (1788–1907) plus 25 of the maintainer's own blog posts from 2019 to December 2022, read from pre-2023 `web.archive.org` captures rather than the live site. At the document-score level the detector does not fire on human prose. The same measurement against the current published versions of those posts also returned 0.0% across 628 paragraphs, so the result does not depend on which copy was measured.
- **Provenance is verified, not assumed.** The old site used compressed slugs (`beveragetax`, `challengerfunnel`) that do not match current URLs, so archived candidates were found by slug similarity and then confirmed by content: a capture is accepted only at 0.45+ Jaccard similarity against the current text. Genuine matches land between 0.76 and 0.98; four slug guesses scored below 0.17 and were rejected by that check rather than silently accepted. Nine posts with no verifiable pre-2023 capture were dropped rather than included on their current-site text. Worth recording separately: the median archived capture is only 0.92 similar to its currently published counterpart, so the live site's posts have been edited since, and measuring "pre-2023 writing" against them would have measured the wrong thing.
- **The flag level says something else, and `detect` mode shows users flags rather than scores.** On the maintainer's Wayback-verified pre-2023 posts, `em-dash` fires on 18.3% of paragraphs and `tier1` on 12.5%. The Tier 1 words responsible are `embrace` (7), `leverage` and inflections (7), `when it comes to` (5), `in order to` (4), `that said` (4). Those are not AI tells in that text; they are a marketer's ordinary 2019 vocabulary, written years before the models existed. Both rates are slightly higher on the verified originals than on the current published versions, which is what later editing passes would do. Recorded in `corpus/README.md` as a decision to make rather than a defect to patch.
- Two defects surfaced and are filed rather than patched here: `hedge-stack` matches ordinary negation such as "could not possibly" (#69), and the `em-dash` flags on the public-domain leg are an artifact of era and Gutenberg transcription, so nineteenth-century text cannot test that rule at all.
- Corpus hygiene worth recording: two guest posts were excluded by byline, and three posts carrying "Looking back from 2025" retrospective inserts were dropped because their pre-LLM provenance is broken. The second was caught by reading the worst-scoring paragraphs, not by any check in the tooling.
- `scripts/corpus.test.js` covers the extraction helpers with 15 tests. A silent extraction bug would not crash anything; it would quietly change a published rate. Two tests exist purely to protect the measurement: em dashes must survive extraction, since the em-dash rule is scored against this corpus, and extraction must throw rather than return empty text, since an empty document would shrink the denominator without saying so.
- **Tier 1 split into 1A frequency markers and 1B clarity edits.** Tier 1 is defined by an empirical claim — these words "appear 5–20x more often in AI text than human text" — and several members could not plausibly meet it. `in order to`, `utilize`, `serves as`, `features`, `boasts`, `commence`, `ascertain`, and `endeavor` are wordiness and formality edits: worth making, but not evidence that a machine wrote the sentence. They now emit `tier1-clarity`, are weighted like Tier 2, and are excluded from the dense-AI-vocabulary signal, so a wordiness fix can no longer push a document toward an AI classification. The edit advice is unchanged for every word; what changed is what a flag claims. Detect mode reports the two bands separately.
- **The measurement that prompted it.** Against 257 paragraphs of the maintainer's verified pre-2023 writing, Tier 1 fired on 12.5%. Split, that is 8.9% markers and 3.5% clarity, with no paragraph triggering both. Roughly a quarter of Tier 1 hits on genuine human prose were wordiness being reported as an AI signal. `commence` and `ascertain` firing on the Federalist Papers and Faraday is the same problem from the formal-register end.
- **The 5–20x claim is now labelled as inherited rather than measured.** It traces to `brandonwise/humanizer`, which asserts the ratio in two places and publishes no method or dataset. `SKILL.md` says so plainly and commits to re-deriving the ratios once a machine-written corpus exists. The conflation of wordiness with frequency evidence is inherited too: `in order to`, `utilize`, and `serves as` are on that upstream list.
- **Machine-written corpus, and the first true-positive rate this project has ever had.** Two external datasets, neither generated by anyone with a stake in these numbers: RAID (Dugan et al. 2024, MIT — 11 model families, sampled by byte-range from an 11.8 GB CSV) and HC3 (Guo et al. 2023, CC-BY-SA-4.0 — paired human and ChatGPT answers to the same questions). Same hash-only design as the human half. `scripts/csv-lite.js` vendors a small RFC 4180 reader because the RAID generations contain commas, quotes, and newlines, and splitting on delimiters would silently corrupt the text being measured.
- **The composite score does not separate the classes.** ROC-AUC 0.501 at paragraph level pooled (HC3 0.554, RAID 0.451) and 0.623 at document level (HC3 0.654, RAID 0.599). The best operating point found costs 12.8% false positives to catch 27.7% of machine text. 0.5 is a coin flip.
- **The 0–100 scale uses about a tenth of its range.** No paragraph of either class scored above 11, so every threshold at or above 15 reports 0.0% on both sides, and `SKILL.md`'s own band puts everything at or under 15 in "Minimal AI signals". Category weights run 2–12 and `rawScore` is divided by `max(1, log2(words / 50))`. This is a calibration defect rather than a detection failure, and it is the most fixable finding on the page.
- **The discriminating signal is structural, not lexical.** At document level `uniformity` fires on 2.1% of human text and 25.1% of machine text, a lift of 11.7x — the best discriminator in the engine by an order of magnitude. `filler` is 3.4x; `chatbot`, `hedge-stack`, and `fnword-trigram-entropy` are machine-only. The 112-entry vocabulary table has a lift of **0.9**: it fires slightly more often on human writing than on machine writing. That is what `NulightJens/humanizer-stack` argues from StoryScope and what `harshaneel/humanize` reaches independently, and on this engine they look right.
- **`em-dash` is inverted as an authorship signal**, firing on 9.9% of human documents and 1.9% of machine ones (lift 0.2). It holds on both legs and is not a transcription artifact. Unchanged as writing advice; recorded because it points the wrong way as evidence.
- Sampling note worth keeping: evenly spaced byte offsets across RAID returned *fewer* model families at 40 windows than at 16, having resonated with the file's domain-then-model sort order and missed gpt4, chatgpt, and cohere entirely. Offsets now follow a golden-ratio low-discrepancy sequence, and the builder warns at build time when model, domain, or unit coverage falls short.
- **Fixed the two defects the measurement found.** `hedge-stack` allowed two words between the modal and the hedge adverb, so `could not possibly` and inverted questions like `could a savage possibly` both fired; it now allows at most one and never a negator (#69). The em-dash rule carved out list-item separators but not Keep-a-Changelog version headings (`## [3.21.0] — 2026-07-30`) or a bold lead term carrying a parenthetical (#67); both are carve-outs now. The version-heading pattern is deliberately narrow — a bracketed semver, a dash, an ISO date, nothing else — because `SKILL.md` applies the em-dash rule to headings too, and a prose dash in a heading still counts.
- **Both fixes improved discrimination, measured on the corpus.** `hedge-stack` went from firing on 0.6% of human units with a lift below 1 (it fired more on human text than machine text) to 0.2% with a lift of 2.2. `em-dash` false hits on human text dropped from 17.9% to 13.7%. Its lift stays inverted at 0.1, which is a finding about the signal rather than a bug in the rule.

### Changed

- `npm test` now runs the preservation tests as well. `npm run self-scan` and `npm run self-scan:check` are new. CI runs the self-scan check as a step in the existing `detector` job rather than a second job, since branch protection pins required checks by job name.
- Edit mode's output format in `SKILL.md` now points at the validator as an optional mechanical check.

---

## [3.21.0] — 2026-07-30

### Added

One judgment-only rule. Catalog goes from 60 to 61 detection categories; the engine stays at 46 `type`s.

- **Narrated candor** — announcing your own disclosure instead of disclosing: `"Two caveats I would rather flag than let you discover later:"`, `"I want to be upfront:"`, `"rather than bury this"`, `"I could have left this out, but"`. The content is "Two caveats:"; the rest advertises the writer's forthrightness. Completes a set with two existing rules: **chatbot artifacts** perform helpfulness and **sycophantic tone** flatters the reader, while this performs candor about oneself. Usually arrives as a matched antithesis (*flag* rather than *let you discover*), which is a tell in its own right. Added to the P1 severity tier.
- **Implemented as a detector, then reverted before release**, following the precedent set by wall-of-text replies. An adversarial review of the first implementation found it flagged idiomatic conflict-of-interest disclosure (`"In the interest of full disclosure, I own shares in the company discussed in this article"`) and the ordinary English comparative (`"I'd rather fix it than let you inherit the mess"`), and that the bounded-repeat pattern backtracked catastrophically on long `\w` runs — 36 seconds on a 4 KB input. Every regex tight enough to spare the carve-outs stopped matching the tell, so the rule ships as skill prose only. `detector/CATEGORIES.md` §C records the reasoning.
- **Two carve-outs are now explicit in the rule**, because they are the cases the failed detector proved are hard: conflict-of-interest disclosure keeps its conventional opening, and the ordinary comparative is not this pattern. The tell requires that what follows the frame is the disclosure itself.

---

## [3.20.0] — 2026-07-29

### Added

One rule with detector coverage, found while drafting a podcast teaser post. Catalog goes from 59 to 60 detection categories; the engine goes from 45 to 46 `type`s.

- **Lingering-attention claims** (`lingering-attention`) — the share-post frame that claims a thing has occupied the writer's mind rather than saying anything about the thing: `"the line I keep coming back to"`, `"I can't stop thinking about this"`, `"still thinking about this one"`, `"rattling around in my head all week"`, `"I've been chewing on this"`. Sits next to **emotional flatline** in the catalog but is a separate claim: flatline claims a *feeling* ("What surprised me most"), this claims *duration* of attention, which is unfalsifiable and self-flattering in a way a feeling isn't. It also opens a share post where **social endorsement closers** close one. Added to the P1 severity tier.
- **Precision carve-out.** The bare verb phrase `"I keep coming back to X"` deliberately does *not* fire, because it is legitimate whenever a reason follows ("I keep coming back to the exit-voice framing because it predicts which engineers quit"), and the reason clause is not reliably regex-detectable. Only the noun-anchored frame (`the line/quote/bit/idea ... I keep coming back to`) is matched — the shape that introduces a subject instead of asserting something about it. The bare form stays an LLM-judgment call in the skill prose. Fixtures cover both directions, including the must-not-fire case.

---

## [3.19.0] — 2026-07-24

### Added

Two judgment-only rules (no detector `type`) found during a real audit. Catalog goes from 57 to 59 detection categories.

- **Moral-adjective category errors** — AI glues moral adjectives (`honest`, `genuine`, `faithful`) onto non-agentic technical nouns (`shape`, `number`, `representation`) where the modifier cannot literally apply. Also covers passive-voice moral adverbs (`"described honestly"`), ontological slop on assumptions (`"stops being true"`), and gratuitous universal quantifiers (`"every first-year course"`).
- **Invented contrast-pair mirroring** — AI fabricates the second half of a contrast pair for symmetry (`"false precision rather than genuine accuracy"`, where the first term is real and the second is phantom).
- Both added to the P1 severity tier and the tolerance matrix (relaxed for `technical-blog` and `docs` profiles).

---

## [3.18.0] — 2026-07-22

### Changed
- **Em dashes** — carve-out for the definition-list separator position: an em dash after a bolded lead term or a markdown link opening a bulleted or numbered list item (`- **Term** — description`, `- [label](url) — description`) is typography, not a prose splice, and no longer counts toward the 1-per-1,000-words rate. The detector's exclusion requires the list marker — a line-initial `**Bold lead** — full sentence` outside a list is itself an AI tell and still counts, as do mid-sentence splices; the `--` substitute is never carved out. The same separator dashes no longer corroborate the `smart-punct-signature` co-occurrence check either — its em-dash leg now requires a non-separator dash. Fixtures added for all the boundaries: bulleted and numbered definition lists stay clean, markerless bold-lead splices and flowing-prose splices still fire, and a curly-quoted definition list with separator-only dashes no longer completes the smart-punct signature. This repo's own README and changelog use the separator convention throughout, which is what the strict-context false positive looks like in practice. (The same carve-out was independently proposed upstream in `blader/humanizer` PR #190.)

---

## [3.17.0] — 2026-07-20

### Added

Four categories harvested from [`blader/humanizer`](https://github.com/blader/humanizer) v2.8.2, the residue of a full cross-audit against its 33-pattern catalog (most were already covered here, several via earlier adaptations). Catalog goes from 53 to 57 detection categories. All four are LLM-judgment rules (no detector `type`): each needs reading for meaning, and the obvious regexes fail the precision-over-recall bar — "X is the Y of Z" matches "Paris is the capital of France."

- **Subjectless fragments and agentless passives** — "No configuration file needed," plus the actor-hiding passive ("Support for nested queries was added"). Docs and changelog registers carved out — the fragment is the correct form there — plus a tolerance-matrix row so `docs`/`casual` skip it entirely. Adapted from `blader/humanizer` P13.
- **Diff-anchored writing** — docs narrating the edit instead of the artifact ("This function was added to replace..."). Version-scoped documents (changelogs, release notes, migration guides, decision records) carved out. Adapted from `blader/humanizer` P30.
- **Manufactured punchlines and staccato drama** — three or more same-shape reveal-fragments in a row. Reconciled with Rhythm and uniformity: one emphatic fragment is human variation, the drumroll is the tell. Adapted from `blader/humanizer` P31.
- **Aphorism formulas** — "X is the language of Y." Quotations and established idioms carved out. Adapted from `blader/humanizer` P32.

### Changed
- **"It's not X — it's Y"** — extended with the **tailing negation**, the clipped fragment form of the same contrastive move ("The options come from the selected item, no guessing"). Spec-constraint lists ("no dependencies, no telemetry") stay clean. Adapted from `blader/humanizer` P9.
- **Excessive structure** — extended with **fragmented headers**: a heading followed by a one-line warm-up that restates it ("## Performance", then "Speed matters."). Adapted from `blader/humanizer` P29.
- **Infomercial engagement hooks** — extended with **fake-candid openers**: "Honestly?", "Look,", "Real talk:" as standalone pause-and-reveal stagers; mid-sentence "honestly" or "look" is ordinary English and stays unflagged. Adapted from `blader/humanizer` P33.
- **Tone calibration** — gains a put-voice-back note adapted from humanizer's "Personality and soul" section: a rewrite that clears every flag but reads sterile is still recognizably machine output; when the genre carries a voice, re-inject one deliberately, and leave neutral registers neutral.

### Source
- Cross-audit run 2026-07-20 against `blader/humanizer` v2.8.2, which grounds its catalog in [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (WikiProject AI Cleanup). Earlier releases had already absorbed P21, P26, and P27 directly, and P34/P35/P38/P41/P43 via `Aboudjem/humanizer-skill`; these additions are the remaining gaps that survived a false-positive review.

---

## [3.16.0] — 2026-07-15

### Added
- **"load-bearing" (metaphor) to Tier 1 word table** — LLMs, especially Claude, use "load-bearing" as a portable label for any dependency the argument rests on: "load-bearing assumption," "load-bearing claim," "load-bearing test," "load-bearing invariant." Added to both the SKILL.md Tier 1 table and the detector engine as a `TIER1_PHRASES` entry. Matches the hyphenated compound only — unhyphenated "load bearing" is ordinary English ("the load bearing down on the bridge"). Construction carve-out: literal uses before a structural noun (`wall`, `beam`, `column`, `joist`, `truss`, `member`, `footing`, `slab`, `stud`, `partition`, `masonry`, `lintel`, `pier`, `rafter`, `girder`, `capacity`) are exempt, including with one material or position adjective in between (`load-bearing structural wall`). Abstract-capable nouns (`structure`, `element`, `frame`, `foundation`) are excluded from the carve-out on purpose, so the metaphor still fires on them. Known gap: predicative use ("the wall is load-bearing") still flags — carve-out design tracked in #56. Replacement: essential, critical, necessary — or say what breaks if you remove it. Sources: [Marek Šuppa — "Load-bearing" is becoming LLM speak](https://mareksuppa.com/til/load-bearing/); [Yaniv Bernstein (LinkedIn)](https://www.linkedin.com/posts/ybernstein_opus-47-has-dropped-a-new-ai-slop-writing-activity-7452530977479774208-kbQA); [Developers Digest](https://www.developersdigest.tech/blog/stop-claude-saying-load-bearing).

---

## [3.15.0] — 2026-07-08

### Added
- **Wall-of-text replies** — reply-length text (roughly under 150 words, four or more sentences) delivered as one unbroken paragraph with no line breaks anywhere, the shape LLMs default to in conversational registers (issue/PR comments, chat, DMs, casual email) where humans instead break at thought boundaries. Catalog goes from 51 to 52 detection categories. LLM-judgment rule, not a detector `type`: a first pass implemented it as a structural gate (reply-length + sentence floor + zero newlines) and it broke the "repeated Tier 1 phrase does not inflate score linearly" fixture on review — turned out "one paragraph, no internal line break" is just what an ordinary short paragraph looks like, not an AI-specific shape, so an unconditional detector would fire on routine human prose. Reverted per the precision-over-recall principle in `CONTRIBUTING.md`; documented in `detector/CATEGORIES.md` §C with the reasoning.
- **Recap-flattery opener** — replying to a person by summarizing their own work back at them with praise before getting to the point ("Thanks for all the legwork here — the X and Y you worked through are what made Z possible"). The reader already knows what they did; the recap performs appreciation instead of conveying information. Catalog goes from 52 to 53 detection categories. LLM-judgment rule (no detector `type` — the tell is redundancy with information the reader already holds, which requires reading both sides of an exchange, not a fixed phrase).

### Changed
- **Formatting** — extended the curly-quotes weak-signal tier with **immaculate typography in casual registers**: perfect spacing, punctuation, and capitalization in a context humans type fast (comments, chat) is corroborating evidence, never conclusive alone. Also flags the inverse: when editing a human's casual text, preserve their typos — smoothing them away erases the fingerprint that marks the text as theirs. LLM-judgment rule; folded into the existing Formatting section (same tier as curly quotes), no new category.
- Cursor port (`cursor-rules/avoid-ai-writing.mdc`) caught up from v3.12.0 to v3.15.0: ported the 3.13.0 (speculative scenario openers, "deeply" conditional Tier 2, multi-negation countdown, invented concept labels, historical analogy stacking) and 3.14.0 (vague third-party validation) rule changes it had missed, plus this release's three additions.

### Source
- Observed in the wild: a maintainer on a GitHub issue flagged an assisted-sounding reply with "I prefer to talk human to human." The block-paragraph shape and the recap of the maintainer's own prior work were the tells, not any single word. Name and repo withheld.

---

## [3.14.0] — 2026-07-07

### Added
- **Vague third-party validation** — manufacturing credibility by pointing at an *unnamed* external authority, usually with a generic superlative ("an outside party measuring the same models everyone runs and putting us on top," "independent testing confirms," "analysts agree"). The authority is faceless and the claim unfalsifiable, so the reader can't tell who measured what or go check. The inverse of **Notability name-dropping** (which over-names *specific* prestigious sources); a passage can run both moves at once. Carve-out: specifically attributed, checkable validation — a named benchmark, a linked report, a dated audit — stays unflagged, since the tell is the vagueness, not the citation. Catalog goes from 50 to 51 detection categories. LLM-judgment rule (no detector `type`); listed in `detector/CATEGORIES.md` §C. Addresses #39 (the follow-up half raised by @hiSandog).

---

## [3.13.0] — 2026-07-07

### Added
- **Speculative scenario openers** — the LLM habit of opening an argument with a hypothetical that lists desirable outcomes instead of making a claim: "Imagine a world where…", "Picture a future in which…", "Envision a world where…", including the comma-interrupted "Imagine, for a moment, a world where…" cadence. The scenario does the persuading; no evidence is offered. New detection category (49 → 50) and a `speculative-opener` detector `type` (44 → 45). Gated to the world/future/reality object plus where/in-which, so instructional "imagine you have a sorted array" and analytical "consider a scenario where…" stay clean. Known accepted false positive: fiction openings and staged thought experiments also match; the skill's carve-out handles that judgment, and a lone hit cannot flip a document's classification. Source: tropes.fyi ("Imagine a World Where…").
- **"deeply" as a conditional Tier 2 word** — one of the "magic adverbs" AI uses to inflate mundane descriptions. Stricter than standard Tier 2: "deeply" only counts toward a cluster in its significance collocations ("deeply integrated," "deeply committed," "deeply rooted"), because bare "deeply" is everyday English — adversarial testing showed an unconditional entry flags clean human prose ("deeply nested JSON… crucial") and can tip an otherwise-borderline human document across a classification boundary. Literal uses never count, in any company. Source: tropes.fyi ("Quietly" and Other Magic Adverbs).

### Changed
- **"It's not X — it's Y" contrastive rule** — extended to name the **multi-negation countdown** ("It's not the price. It's not the features. It's the trust."), the same reveal move inflated across several negated options. LLM-judgment rule; no new category. Source: tropes.fyi ("Not X. Not Y. Just Z.").
- **Novelty inflation** — extended to flag **invented concept labels**: pseudo-analytical compound terms coined mid-sentence and never defined ("the supervision paradox," "a coordination tax"). Naming a concept is not explaining it. LLM-judgment rule; no new category. Source: tropes.fyi ("Invented Concept Labels").
- **Notability name-dropping** — extended with a related-pattern note on **historical analogy stacking**: rapid-fire lists of past technologies or companies to borrow their weight ("like the printing press, the telegraph, and the internet before it"). LLM-judgment rule; no new category. Source: tropes.fyi ("Historical Analogy Stacking").

Trope review sourced from [tropes.fyi/directory](https://tropes.fyi/directory) and its [tropes-md digest](https://tropes.fyi/tropes-md), with thanks to the [tropes.fyi markdown gist](https://gist.github.com/ossa-ma/f3baa9d25154c33095e22272c631f5a1) by ossa-ma. Most of the 33 catalogued tropes were already covered; this release adds the gaps that survived a false-positive review.

---

## [3.12.0] — 2026-07-06

### Added
- **"quietly" to Tier 2 word table** — AI uses "quietly" as a significance adverb to imply underdog credibility without evidence: "quietly building," "quietly reshaping," "quietly becoming." On its own in a sentence it's fine; in a paragraph already leaning on other Tier 2 words it's a cluster tell. Added to both the SKILL.md Tier 2 table and the detector engine. The detector fires when "quietly" appears alongside one other Tier 2 word in the same paragraph. Replacement: cut the adverb, or name the concrete contrast. Source: tropes.fyi/tropes ("Quietly" and Other Magic Adverbs).

---

## [3.11.0] — 2026-07-05

### Changed
- **"It's not X — it's Y" contrastive rule** — broadened to name the **split-sentence variant**, where the negation and the correction land in two separate sentences ("The headline isn't the speed. The real story is Y.") rather than pivoting on a single dash or comma. The joined form was the rule's implicit template, so the two-sentence split — which reads as two innocent declaratives — was slipping through. Same move, now flagged. LLM-judgment rule; catalog stays at 49 categories. Addresses #39.

---

## [3.10.0] — 2026-06-10

### Added
- **List-label periods** — in bulleted lists where each item leads with a short label, LLMs end the label with a period and run the gloss as a separate sentence, where a person almost always uses a colon. Strongest with bold labels (`**Intros.**` vs `**Intros:**`); the unbolded shape (`- Intros. Years of...`) is the same tell, slightly weaker. The colon reads as "here's what this label means"; the period reads as a sentence the next clause then contradicts by continuing. Fix is to swap the period for a colon and lowercase the gloss, or drop the bold label entirely. Distinct from inline-header lists (bold headers that repeat the point): this rule is about the punctuation on the label, not the redundancy. Carve-out: a bold span that is a full standalone sentence keeps its period. Catalog goes from 48 to 49 detection categories. LLM-judgment rule (no detector `type`). Closes #31.

---

## [3.9.0] — 2026-06-05

### Added
- **Social endorsement closers** — the curatorial sign-off LLMs append to LinkedIn/X share posts, usually a colon teeing up a link: "This one is worth your time:", "This one's a must-read:", "Do yourself a favor and read this," "You won't want to miss this one," "Thank me later," "Bookmark this," "Don't sleep on this one." Performs a recommendation without giving the reader a reason to click. Distinct from the bare "worth [verb]ing" word-table entry (a single weak word inside a sentence) and from infomercial engagement hooks (mid-flow teasers) — this is the whole closing line of a social post. Demonstrative-anchored ("THIS one is worth your time") so it stays off plain human endorsements ("the book is worth reading, but the middle drags"). Catalog goes from 47 to 48 detection categories; the detector engine gains a `social-cta-closer` `type` (43 → 44). Closes #29.

---

## [3.8.0] — 2026-05-29

### Added
- **Self-labeling significance** — back-pointing labels that flag which item in a list is supposed to matter ("That last move is the contrarian one," "This is the interesting part," "That third bullet is the real story") instead of writing the list so the right item carries the weight on its own. Distinct from confidence calibration (which front-loads the cue) and emotional flatline (which prefaces a single claim) — this one back-points after the fact. Catalog goes from 46 to 47 detection categories. LLM-judgment rule (no detector `type`); documented in `detector/CATEGORIES.md` §C.

---

## [3.7.2] — 2026-05-28

### Changed
- **Curly quotation marks** — recalibrated per review of #15. Reframed from a "strong" tell to a **weak, corroborating** signal meaningful mainly in plain-text contexts (code comments, commit messages, plaintext drafts), since Word/Google Docs/macOS/iOS auto-curl quotes by default. Curly apostrophes (U+2019) are no longer flagged on their own (they appear in every contraction). Fixes the German low-9 example. Keeps it consistent with the deterministic detector's co-occurrence logic (#16).

---

## [3.7.1] — 2026-05-28

### Changed
- **Curly quotation marks** — refined the 3.7.0 "mixed straight/curly punctuation" rule into a single Formatting rule: flag the unexplained presence of Unicode curly quotes (U+201C / U+201D / U+2018 / U+2019) in otherwise plain-ASCII text as a copy-paste-from-chat fingerprint, with carve-outs for deliberate publication typography and locale-correct punctuation (French guillemets, German low-9 quotes).
- Version bump to 3.7.1.

### Credit
- Contributed by [@augustasas](https://github.com/augustasas) (#15).

---
## [3.7.0] — 2026-05-28

### Added
- **Hyphenated-pair overuse** — stacked compound modifiers ("a high-quality, well-architected, future-proof solution") and the attributive/predicate error (hyphenate "a high-quality report" but not "the report is high quality").
- **Speculative gap-filling** — hedged speculation dressed as background ("maintains a low profile," "is believed to have," "likely began his career") that hides a knowledge gap rather than admitting it. Distinct from cutoff disclaimers.

### Changed
- **Formatting** — added **mixed straight/curly punctuation** (quote/apostrophe style mixed in one document — a paste-from-chat-UI tell).
- **Confidence calibration phrases** — extended with **persuasive-authority tropes** ("the real question is," "at its core," "fundamentally," "make no mistake").
- Version bump to 3.7.0.

### Credit
- Patterns adapted from `blader/humanizer` (P21, P26, P27) and Wikipedia's "Signs of AI writing," identified in the competitive research tracked in #22.

---

## [3.6.0] — 2026-05-28

### Added
- **Voice profiles** — an optional persona axis, independent of the audience context profiles. Five profiles (`casual`, `professional`, `technical`, `warm`, `blunt`), each a set of concrete targets (sentence length, contraction policy, hedging tolerance, jargon level, rhythm) drawn from writing-craft sources (Strunk, Provost, Ogilvy, Handley). Plus optional calibration to a user-supplied writing sample. Includes a composition rule: voice sets the target, context sets enforcement strictness, conflicts resolve toward the stricter.
- **Edit mode** — a third mode alongside `rewrite` and `detect`. Edits a named file in place via the Edit tool with minimal, targeted changes, preserving already-human passages, then re-reads to verify. Returns an edits-made + verification report, not the full file.
- **Iterate to convergence** — rewrite mode can repeat the audit→rewrite cycle until no patterns remain or N passes (capped at 2). Generalizes the existing built-in second pass.
- **Invocation surface** — documented optional flags (`--mode`, `--voice`, `--context`, `--file`, `--iterate N`) alongside the existing natural-language triggers.

### Changed
- Frontmatter `description` updated to advertise the new modes and voice profiles.
- Version bump to 3.6.0.

### Notes
- Designed from a competitive feature audit (Aboudjem/humanizer-skill, brandonwise/humanizer, blader/humanizer) plus detection-science and writing-craft research. The `--score` feature and four additional catalog patterns from that research are tracked separately (#21, #22).

---

## [3.5.0] — 2026-05-27

### Added
- **Infomercial engagement hooks** — punchy fragment-hooks that fake momentum around ordinary information: "The catch?", "The kicker?", "Here's the thing.", "Plot twist:", "The best part?". Distinct from rhetorical-question openers (which stall before a point) and chatbot artifacts (which perform helpfulness).
- **Paragraph-reshuffle immunity** — a writer-side structure test: if you can swap two body paragraphs without breaking the piece, you've written a list of points, not an argument that builds.
- **Treadmill effect / low information density** — a writer-side content test: each paragraph should contribute one new fact, claim, or turn rather than restate the premise in fresh words. The tell is that you could cut 40-60% and lose no information.

### Changed
- **Superficial -ing analyses** — extended to cover the declarative "meaning-telling" variant ("this represents a broader shift," "speaks to a larger trend") that glosses a mundane subject as profound without the -ing construction.
- Version bump to 3.5.0.

### Credit
- Patterns adapted from [`Aboudjem/humanizer-skill`](https://github.com/Aboudjem/humanizer-skill) (P38, P40, P41, P43), identified during a competitive catalog audit.

---

## [3.4.0] — 2026-05-16

### Added
- **Tier 3 phrases** — multi-word boilerplate that's individually unobjectionable but stacks heavily in AI-generated crypto/web3/DePIN/AI-infra content: `emerging sector`, `the integration of`, `the intersection of`, `community-driven`, `long-term sustainability`, `user engagement`, `decentralized compute`, `sustainable reward emissions`, `tokenized incentive structures`, `designed for long-term`. Flagged by per-phrase density (≥2 repetitions) *or* cluster (≥3 distinct phrases in one piece — the LLM-varies-its-own-boilerplate shape).
- **Generic future-narrative closers** — "May become one of the most important narratives of the next market cycle" template family. Modal + "become" + (one of) the most + (narrative / story / trend / theme / chapter / movement).
- **Hedge-stacked predictions** — `could potentially`, `may eventually`, `might ultimately`. Modal + hedge adverb stack where each word cancels the next.
- **"Real/actual" adjective inflation** — `real on-chain tokenomics`, `actual reward sustainability`, `genuine utility`, `true product-market fit`. The noun-modifier form distinct from the existing sentence-level hollow-intensifier rule.
- **Hashtag stuffing** — trailing blocks of 6+ hashtags on short posts, especially when mixing one project tag with broad category tags (#AI #Crypto #Web3 #Innovation #FutureTech).
- **Bullet lists of bare noun phrases** — 5+ consecutive bullets where each is a short adj+noun pair with no verb. Detector heuristic excludes genuine list content (verbs in items, ingredient lists, changelog entries).

### Changed
- **Emotional flatline** — extended to cover the bare section-header variant: "Interesting part of the project:" / "Interesting thing here:" — same role as "the most interesting part" but as a header opener.
- **Severity tiers** — all six new categories wired into P0/P1/P2 ladder (hashtag stuffing varies by profile; the rest are P1, with phrase repetition at P2).
- **Context profiles tolerance matrix** — added rows for all six new categories so the `linkedin` and `docs` profiles don't false-positive on legitimate use (e.g., bullet-NP lists relaxed on `technical-blog` and `docs` since technical option lists are correctly bare-NP).
- **"6+" hashtag threshold** — added rationale paragraph explaining the empirical floor.
- **"Real/actual" inflation** — added named-contrast carve-out so honest contrastive writing ("real on-chain settlement, not bridged IOUs") isn't flagged.
- Version bump to 3.4.0.

### Reported by
- A user of the avoid-ai-writing extension flagged two crypto-shill social posts (MineBench reviews) that the v3.3.x wordlist+regex detector scored as "Minimal AI signals" despite being obvious LLM output. Both posts avoided every Tier 1 vocabulary entry by substituting synonyms ("emerging sector," "scalable network contribution," "viability") and used structural shapes (hashtag block, bare-NP bullet lists, hedge stacks, future-narrative templates) the detector had no rule for. v3.4 adds rules for the structures, not just the words.

---

## [3.3.0] — 2026-04-01

### Added
- **"Worth [verb]ing" vague endorsement pattern**: `worth reading`, `worth paying attention to`, `worth a look`, `worth exploring`, `worth checking out`, `worth your time` — broadens existing "it's worth noting that" to the full family
- **Reader-steering frames**: `Here's what's interesting`, `Here's what caught my eye`, `Here's what stood out` — added to both transition phrases and confidence calibration sections with context on when the pattern is a genuine problem vs. when data-backed usage is acceptable

### Changed
- Version bump to 3.3.0

---

## [3.2.0] — 2026-03-31

### Added
- **Detect mode**: flag-only mode that identifies AI patterns without rewriting. Trigger with "detect," "flag only," "audit only," "just flag," "scan," or similar. Returns issues grouped by severity (P0/P1/P2) plus an assessment of which flags are clear problems vs. judgment calls. Useful when flagged patterns are intentional, when auditing published or third-party content, or when you want a quick scan without a full rewrite.

### Changed
- Output format section now documents both rewrite (default) and detect mode outputs
- Version bump to 3.2.0

---

## [3.1.0] — 2026-03-25

### Added
- 3 new Tier 1 words from Pangram AI detection research: `keen` (as intensifier), `symphony` (metaphor), `embrace` (metaphor)
- 2 new template phrases: "Whether you're X or Y" (false-breadth), "I recently had the pleasure of" (review/social AI pattern)
- "In summary" added to transition phrases (alongside existing "In conclusion" / "To summarize")
- Structure-priority note in Rhythm section: structural regularity is the #1 signal AI detectors weight, above vocabulary
- Over-polishing warning: aggressive editing can push writing toward AI statistical profiles by removing natural disfluency

### Changed
- Total vocabulary: 106 → 109 entries (60 Tier 1 + 38 Tier 2 + 11 Tier 3)
- Template phrases: 2 → 4 entries

### Source
- Pangram Labs AI detection research (pangram.com) — decoder-only classifier trained on 28M human documents. Key insight: structural uniformity and pacing consistency are weighted higher than individual word choices.

---

## [3.0.0] — 2026-03-20

### Added
- Novelty inflation pattern (AI treats established concepts as speaker inventions)
- False concession structure pattern
- Rhetorical question openers pattern
- Parenthetical hedging pattern
- Numbered list inflation pattern
- Severity tiers (P0/P1/P2) for prioritized auditing
- Self-reference escape hatch (exempts quoted examples from flagging)
- Context profiles with tolerance matrix (linkedin, blog, technical-blog, investor-email, docs, casual)
- Auto-detection cues for context inference
- Extended frontmatter: license, compatibility, author, tags, agentskills_spec

### Changed
- Pattern count: 30 → 35 categories

---

## [2.2.0] — 2026-03-18

### Added
- OpenClaw compatibility — added `version` and `metadata.openclaw` to SKILL.md frontmatter
- OpenClaw installation instructions in README (ClawHub and manual)
- Skill now works with both Claude Code and OpenClaw from a single `SKILL.md`

### Changed
- `README.md` — broadened description to reference both platforms, reorganized installation into Claude Code and OpenClaw sections

---

## [2.1.0] — 2026-03-18

### Added
- 5 new pattern categories: reasoning chain artifacts, sycophantic tone, acknowledgment loops, confidence calibration phrases, excessive structure
- New "Rhythm and uniformity" section — checks for sentence length uniformity, paragraph length uniformity, missing first-person perspective, and read-aloud test guidance
- New "When to rewrite from scratch vs. patch" threshold — advises full rewrites when AI density is too high for patching
- 5 rewrite principles in tone calibration section (vary length, be concrete, have a voice, cut neutrality, earn emphasis)
- New "Meta Patterns" group in README pattern table
- Expanded credits: OpenClaw humanizer ecosystem (community patterns)

### Changed
- Pattern count: 23 → 30 categories
- `README.md` — updated pattern count, added Meta Patterns table, expanded credits with source descriptions
- Communication Patterns table in README now includes all communication patterns

---

## [2.0.0] — 2026-03-18

### Added
- **Tiered vocabulary system** — words are now organized into three tiers based on AI-signal strength:
  - Tier 1 (always flag): 53 entries — dead giveaways that appear 5–20x more often in AI text
  - Tier 2 (flag in clusters): 38 entries — legitimate words that signal AI when 2+ appear in the same paragraph
  - Tier 3 (flag by density): 11 entries — common words that only flag when the text is saturated with them
- 39 new vocabulary entries across all tiers, including: `bustling, intricate, complexities, ever-evolving, daunting, holistic, actionable, impactful, learnings, thought leadership, best practices, synergy, interplay, encompass, catalyze, reimagine, galvanize, augment, cultivate, illuminate, elucidate, juxtapose, paradigm-shifting, transformative, cornerstone, paramount, poised, burgeoning, nascent, quintessential, overarching, underpinning, significant, innovative, dynamic, scalable, compelling, unprecedented, sophisticated, instrumental, world-class`
- Credit to [brandonwise/humanizer](https://github.com/brandonwise/humanizer) for tiered vocabulary research

### Changed
- Word/phrase table reorganized from flat list to tiered structure with usage guidance
- Total vocabulary: 58 → 102 entries (53 Tier 1 + 38 Tier 2 + 11 Tier 3)
- `README.md` — updated replacement table description, pattern table, and credits

---

## [1.4.0] — 2026-03-17

### Added
- 15 new word/phrase replacements: `nuanced, crucial, multifaceted, ecosystem, myriad, plethora, deep dive/dive into, unpack, bolster, spearhead, resonate, revolutionize, facilitate, underpin`
- New pattern category: "let's" constructions (false-collaborative openers like "let's explore," "let's break this down")
- Skill now covers 23 pattern categories with 58 word/phrase replacements

### Changed
- Deduplicated filler phrases that appeared in both the word table and the filler section
- `README.md` — updated pattern count (22 → 23), replacement table count (43 → 58), added "let's" constructions row to pattern table

---

## [1.3.0] — 2026-03-17

### Changed
- Em dash detection now catches double-hyphen (`--`) in addition to Unicode em dash (`—`)
- `README.md` — updated formatting pattern description to mention `--`

---

## [1.2.0] — 2026-03-06

### Added
- New pattern category: emotional flatline (AI claims emotions as structural crutch without conveying them; also flags lazy human writing)
- Skill now covers 22 pattern categories with 43 word/phrase replacements

---

## [1.1.0] — 2026-03-06

### Added
- 8 new pattern categories: notability name-dropping, superficial -ing analyses, promotional language, formulaic challenges, false ranges, inline-header lists, title case headings, cutoff disclaimers
- 5 new word table entries (`nestled`, `vibrant`, `thriving`, `despite challenges`, `showcasing`)
- Skill now covers 21 pattern categories with 43 word/phrase replacements

### Changed
- `README.md` — expanded full example (6 paragraphs → 4 clean sentences, 40+ tells flagged); added per-pattern before/after table organized into Content, Language, Structure, Communication groups; updated pattern count and replacement table count throughout

---

## [1.0.0] — 2026-03-05

### Added
- `SKILL.md` — Claude Code skill with 13 pattern categories: formatting, sentence structure, word/phrase replacements (38 entries), template phrases, transition phrases, structural issues, significance inflation, copula avoidance, synonym cycling, vague attributions, filler phrases, generic conclusions, chatbot artifacts
- Four-section output format: issues found, rewritten version, what changed, second-pass audit
- `README.md` — installation guide (3 methods), full pattern reference, usage examples
- `LICENSE` — MIT
- `.gitignore` — OS/editor exclusions
