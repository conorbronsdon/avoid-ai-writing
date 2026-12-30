# Category map: references/patterns.md ↔ detector

This table is the anti-drift contract between the human-readable rules in
`../references/patterns.md` and the executable engine in `patterns.js`. When you add a rule to
the skill, decide here whether it's regex-detectable (give it a detector `type`)
or LLM-only judgment (mark it so). When you add a detector `type`, point it back
at the skill section it enforces.

The engine exposes 59 issue `type`s (see `TYPE_LABELS` in `patterns.js`). The
skill has more `###` sections than that — the gap is **not** missing coverage,
it's rules that are judgment calls a regex can't make. Sections A to C account
for every type; section D maps every `###` heading and tolerance-matrix row.

Three counts coexist on purpose and should not be forced to match: the README's
**pattern-category count** (the human-facing prose catalog, derived from references/patterns.md
and guarded in CI), the engine's **59 `type`s** (which split the vocabulary tiers
and add stylometric signals), and references/patterns.md's `###` sections (which also include
writer-side tests with no detectable form). `categories.test.js` enforces the
engine ↔ this-file mapping and section D's catalog coverage, and checks every
prose statement of the engine `type` total against `TYPE_LABELS`.

## A. Direct mapping (skill rule → detector `type`)

| Detector `type` | Label | references/patterns.md section |
|---|---|---|
| `tier1` / `tier2` / `tier3` | AI vocabulary / Word cluster / Overused word | Words and phrases to replace (`tier2` matches each listed form exactly and fires only when two or more distinct entries share a paragraph, so a lone `practical` or `steady` stays clean and `practically` never counts; `tier3` fires per word at `max(3, floor(wordCount × 0.03))` uses of one listed form, so spread Tier 3 vocabulary stays clean; `load-bearing`: immediate abstract-noun allowlist only; literal, predicative, and unlisted forms pass; `comprehensive` passes before "income" or "loss", and `leverage` passes where the words next to it read as a noun, such as "covenant leverage ratio"; `technical` context mode suppresses eight technical-legitimate terms: `robust`, `comprehensive`, `seamless`, `ecosystem`, `leverage`, `facilitate`, `underpin`, `streamline`) |
| `tier1-clarity` | Wordiness | Words and phrases to replace (Tier 1B) |
| `transition` | AI transition | Transition phrases to remove or rewrite |
| `template-phrase` | Template phrase | Template phrases (avoid) — *partial; in the step-towards/forward shape, only the listed vague-praise adjectives (such as "major", "crucial", "significant") before "step" flag; neutral adjectives ("first", "small") stay clean regardless of the following goal; see references/patterns.md* |
| `tier3-phrase` / `tier3-phrase-cluster` | Boilerplate phrase / cluster | Words and phrases to replace (Tier 3 phrases) |
| `chatbot` | Chatbot artifact | Chatbot artifacts |
| `sycophantic` | Sycophantic tone | Sycophantic tone |
| `filler` | Filler phrase | Filler phrases |
| `hollow-intensifier` | Hollow intensifier | Sentence structure (Hollow intensifiers), except context-dependent `actually` (see §C) |
| `generic-conclusion` | Generic conclusion | Generic conclusions |
| `social-cta-closer` | Engagement-bait closer | Social endorsement closers |
| `future-narrative` | Generic future narrative | Generic future-narrative closers |
| `lets-construction` | "Let's" opener | "Let's" constructions |
| `reasoning-artifact` | Reasoning artifact | Reasoning chain artifacts |
| `significance-inflation` | Significance inflation | Significance inflation — *partial; the evolution-of shape requires an immediately preceding inflating word (such as "chapter", "milestone", "role", "turning point"); bare and neutral uses stay clean regardless of the following object; see references/patterns.md* |
| `role-inflation` | Role inflation | Significance inflation — *partial: "play / plays / played / playing a vital / crucial role / part" only; other adjectives ("key", "important", "significant") and "the crucial role of" need reading; see references/patterns.md* |
| `novelty-inflation` | Novelty inflation | Novelty inflation *(the invented-labels sub-rule, including descriptive compound labels, is LLM-judgment only — open-ended coinages aren't regex-matchable; see §C)* |
| `real-actual-inflation` | "Real/actual" inflation | "Real/actual" adjective inflation |
| `vague-attribution` | Vague attribution | Vague attributions |
| `emotional-flatline` | Stock reaction framing | Stock reaction framing *(stable API type; style-only for authorship scoring under the precision-first evidence policy)* |
| `lingering-attention` | Lingering-attention claim | Lingering-attention claims *(noun-anchored frames only — the bare "I keep coming back to X" stays LLM-judgment, since a following reason clause makes it legitimate and isn't regex-detectable)* |
| `cutoff-disclaimer` | Cutoff disclaimer | Cutoff disclaimers |
| `false-concession` | False concession | False concession structure |
| `rhetorical-question` | Rhetorical question | Rhetorical question openers |
| `formulaic-opener` | Formulaic opener | Structural issues (Formulaic openings: "In the rapidly evolving world of…") |
| `speculative-opener` | Speculative scenario opener | Speculative scenario openers |
| `confidence-calibration` | Confidence stacking | Confidence calibration phrases |
| `hedge-stack` | Hedge-stacked prediction | Hedge-stacked predictions |
| `parenthetical-hedge` | Parenthetical hedge | Parenthetical hedging |
| `hashtag-stuff` | Hashtag stuffing | Hashtag stuffing |
| `bullet-np-list` | Bullet-NP list | Bullet lists of bare noun phrases |
| `title-case-header` | Title Case header | Title case headings |
| `em-dash` / `formatting` | Em dash overuse / Formatting | Formatting |
| `uniformity` | Rhythm uniformity | Rhythm and uniformity; Structural issues (Uniform paragraph length) |
| `low-ttr` | Low vocabulary diversity | Vocabulary diversity (stylometric) |
| `ai-placeholder` | Unfilled placeholder | Unfilled placeholders |
| `ai-citation-markup` | Chatbot citation markup leak | Chatbot citation markup leaks |
| `ai-utm-source` | AI-tool URL parameter | AI-tool URL parameters |
| `smart-punct-signature` | Smart-punct signature | Formatting (curly quotation marks) — *partial* |
| `unnecessary-hyphenation` | Unnecessary hyphenation | Unnecessary hyphenation *(curated open, closed, and position-dependent subclasses only)* |
| `launch-intro` | Launch-copy introduction | Launch-copy dramatic introductions *("Meet X," plus one of "your new favorite", "your new go-to", "the new home of", "the new way to", "the new standard in/for", or a bare home/way/standard at end of clause; and "Think X meets Y". X is ONE capitalized 2-30 character token, so two-token names miss. Bare "Enter X.", bare "Meet X, your new [role]" and "Say hello to X" stay LLM-judgment; person-name variants are disclosed residue — see the entry)* |
| `crowd-contrast` | Dramatized crowd contrast | Dramatized contrast against the crowd *(three branches: "was\|were\|is\|are" + "still" + a dismissive verb in **-ing**, plus the stereotyped "writing\|wrote think-pieces" and "play\|plays\|played\|playing catch-up" wordings, which need no marker; the crowd is the closed list "everyone else\|others\|the industry\|the market\|the competition", so "every competitor" and "our rivals" miss — ordinary simultaneity without those verbs stays clean; every literal progressive use of them is accepted, disclosed residue, and so are literal "wrote think-pieces" / "played catch-up" contrasts — see the entry)* |
| `fake-casual-prop` | Fake-casual prop | Fake-casual register *(six asterisk stage directions and the four (yes\|no) x (really\|seriously) parentheticals, nothing else. "chef's kiss" requires its apostrophe, and neighbours like "*checks calendar*" and "(yes, honestly)" are disclosed misses. Verdict closers, label-prefix openers, the self-QA volley and "because of course it does" stay LLM-judgment)* |
| `performed-insight` | Performed-insight phrase | Performed-insight phrases — *partial; literal-sense exclusions documented in references/patterns.md* |
| `negation-chain` | Negation chain | Negation chains — *partial; three-item deterministic threshold documented in references/patterns.md* |
| `negative-parallelism` | Negative parallelism | Sentence structure: "It's not X — it's Y" — *partial: the joined frame needs a restated "it / this / that / they" + be after a comma, semicolon, colon, or dash. "isn't just / merely / simply X, it's Y" flags alone; the plain "isn't X, it's Y", "isn't about X, it's about Y", and "isn't only X, it's Y" frames and the split-sentence "isn't just X. It's Y." flag only when another frame starts within three sentences (the same sentence, the next, or the one after) in the same paragraph, so one correction per piece passes and unrelated corrections far apart stay clean. "not only X but Y" and "not X but Y" are ordinary correlatives and stay LLM-judgment, as do the multi-negation countdown and the tailing negation. The minimizer contrasts "rather than merely / simply / just" and the copular "is not simply" (#505) are gated: one flags only when another frame starts within three sentences in the same paragraph or when the text holds two or more minimizers. A "not simply" that starts a full frame is that frame; one followed in the same clause by "but", "nor", "yet", "though", a clause-leading "rather" (not "rather than") or a semicolon is a correlative, and "simply connected / typed / supported ..." is a technical term, so both are skipped. Pairing runs on every match position before deduplication, and highlights cover only the positions that passed the gate. Bare "rather than" and "X, not Y" stay LLM-judgment* |
| `dev-blog-boilerplate` | Dev-blog boilerplate | Dev-blog boilerplate — *partial; literal-sense exclusion documented in references/patterns.md* |
| `tradeoff-free-promise` | Tradeoff-free promise | Tradeoff-free promises — *partial: "without sacrificing / compromising", an optional "on" and determiner, then one of quality, performance, security, flexibility, speed, control, accuracy, reliability, where the noun ends its phrase (a following word, across at most one line break, must be a conjunction or preposition, so "security deposit" misses). Concrete objects never match; "without losing / requiring", unlisted qualities ("privacy") and the named-mechanism carve-out stay LLM-judgment. Zero authorship weight (#506)* |
| `trailing-significance-participle` | Trailing significance participle | Superficial -ing analyses — *partial: a comma, then highlighting / underscoring / underlining / emphasizing / reflecting / showcasing / symbolizing / signaling / showing / demonstrating / illustrating / "providing evidence of", then within five words one of commitment, importance, significance, influence, legacy, role, appeal, dedication, with no clause punctuation between (one line break counts as a space, including after the comma). The noun must end its phrase: a following word has to be a conjunction or preposition, so "importance sampling" and "role identifier" miss. A participle followed by "on", "about", "that", "how", "no" and similar words is a literal reading and misses. "ensuring" and "fostering" are not listed. Zero authorship weight (#542)* |
| `less-more-reframe` | "Less like X, more like Y" reframe | "Less like X, more like Y" reframes — *partial: the joined frame "less like / about / as X, and / but more like / about / as" with the same word on both sides, X at most 40 characters with no clause punctuation or line break, outside double-quoted spans. A real comparison followed by its concrete difference fires as disclosed residue; "less of a X, more of a Y", an X longer than 40 characters and frames split across sentences or lines miss. Zero authorship weight: one study, one family (#507)* |

> **Partial map:** `smart-punct-signature` is style-only. In plain mode it
> requires curly punctuation, a prose em dash, an Oxford comma, the existing
> spacing/contraction checks, and at least 80 words. It emits a low-priority
> style finding with zero authorship weight and no classifier corroboration;
> score, label, probabilities, confidence and AI sentence highlights stay
> unchanged. Rendered-Markdown mode omits it because publication typography
> should be preserved. Co-occurrence does not establish machine authorship.
> `performed-insight` omits "the punchline", "worth naming", and
> "X is dead; long live Y" because legitimate uses need reading;
> `dev-blog-boilerplate` omits literal "batteries included." Those ambiguous
> surface forms remain judgment rules rather than deterministic matches.
> `negation-chain` requires three short sentence-initial "no …" items; two-item
> chains remain judgment calls.
> `negative-parallelism` flags a plain contrast only with a second frame within
> three sentences; a single "It isn't raining, it's snowing." stays clean.
> `tradeoff-free-promise` matches a closed list of abstract qualities only and
> has zero authorship weight. `trailing-significance-participle` matches a closed
> list of abstract significance nouns only and has zero authorship weight.
> `less-more-reframe` has zero authorship weight
> and accepts the residue of a real comparison followed by its concrete
> difference. A single #505 minimizer stays clean.

## B. Detector-only (stylometric / fingerprint — no skill prose)

These extend the skill with signals that work as math over the whole document,
not as a phrase a human editor would look up:

| Detector `type` | Label | Why it's engine-only |
|---|---|---|
| `punct-distribution` | Punctuation distribution | Per-paragraph punctuation uniformity |
| `fnword-trigram-entropy` | Grammar repetition | Function-word trigram entropy |
| `cross-para-burstiness` | Cross-paragraph rhythm | Sentence-length variance across paragraphs |
| `normalization-flag` | Bypass-trick chars | Zero-width / homoglyph humanizer-bypass detection |
| `hard-wrap-artifact` | Hard-wrapped prose run | Destination-gated engine-level layout signal (`destination: 'literal-newlines'`); supporting guidance is documented in SKILL.md Output format, not as a references/patterns.md detection heading |

## C. Skill-only (LLM judgment — no detector `type`)

Rules that require reading for meaning, so they live in the skill prose and are
applied by the model, not the regex engine. Listed so future contributors don't
mistake their absence for a coverage gap:

- Transformation crutch (P2 unexplained relabeling, evaluated across the passage; literal and explained changes pass)
- False agency (P2 obscured accountable decision-makers; conventional personification, collective actors, emergent change, and causal dependence pass)
- Audience-fit domain-term collision (ambiguous generic proof/proof point in cryptography; separate from vocabulary tiers)
- Consequence-free "This matters because" / "here's why that matters" restatements (concrete consequences pass)
- Repeated empty concession pairs under Manufactured punchlines (P2; meaningful concessions and isolated intentional pairs pass)
- Synonym cycling
- Significance inflation's hedge-then-puff, wider history, and influence-on-discussions forms *(keep factual follow-through and claims of importance or influence supported by the source)*
- Superficial -ing analyses *(`tier1` flags listed words such as "showcasing" inside a participle string, and `trailing-significance-participle` flags a single trailing participle whose object is a listed abstract noun; any other participle tail, the string itself and the "this represents a broader shift" gloss need reading; `emotional-flatline` matches stock reaction openers only)*
- Copula avoidance *(`tier1-clarity` replaces some listed inflated verbs, such as "serves as"; telling a copula substitute from its literal sense needs reading, see §D)*
- Promotional language *(`tier1` flags listed brochure words such as "nestled"; whether the rest of a sentence is promotion needs reading)*
- Context-dependent `actually` as a hollow intensifier *(delete it when it only adds emphasis; keep it when it carries a named correction or expectation gap). The same token performs both jobs, so matching it unconditionally would flag ordinary corrective prose.*
- Sentence structure: split-sentence negation without a minimizer ("The headline isn't the speed. The real story is Y.") / multi-negation countdown / tailing negation / "not only X but Y" and "not X but Y" correlatives / bare "rather than" and "X, not Y" contrasts against an alternative nobody raised *(the joined "It's not X, it's Y" frame and the minimizer contrasts are `negative-parallelism` in §A)*
- Tradeoff-free promises with "without losing" or "without requiring", unlisted qualities, or a cost and mechanism named nearby *(literal uses about data, state and downtime dominate; `tradeoff-free-promise` in §A covers only the closed abstract-quality list)*
- Excessive structure / Inline-header lists / Numbered list inflation, and Structural issues apart from formulaic openings (`formulaic-opener`) and paragraph-length uniformity (`uniformity`)
- Moral-adjective category errors (including ontological slop on assumptions, gratuitous universal quantifiers) *(`hollow-intensifier` flags "genuine" in the adjective list; the category error needs reading)*
- Invented contrast-pair mirroring *(`hollow-intensifier` flags "genuine" inside an example pair; the mirroring needs reading)*
- Hyphenated modifier stacking
- Unnecessary hyphenation outside the detector's curated subclasses
- False ranges
- Notability name-dropping *(including online-presence padding and coverage described by outlet type; keep checkable facts, measured presence, and press kits)*
- Vague third-party validation
- Self-labeling significance
- Wall-of-text replies (missing line breaks) *(tried as a detector — "reply-length, >=4 sentences, zero newlines" — and reverted; it fires on any ordinary short paragraph, not just conversational-reply register, so it stayed judgment-only. See the NOTE in `patterns.js` near the bullet-NP-list block)*
- Recap-flattery opener
- Acknowledgment loops *(`sycophantic` flags a "That's a great question" opener inside one, but the restatement needs reading. The restatement was tried as a detector — "you're asking about", "the question of whether", "to answer your question" — and retired (#239): the first opens ordinary replies and support answers ("You're asking about the retry limit. It is five by default..."), the third opens replies to a named earlier question ("To answer your question from Tuesday: the invoice went out on the 3rd..."), and the second is standard academic and analytical English. Both reply openers are document-initial in those examples, so position cannot separate them from the tell. Judging it needs reading whether the restatement adds anything before the answer arrives)*
- Narrated candor *(tried as a detector and reverted: the phrasings are shared with idiomatic conflict-of-interest disclosure ("in the interest of full disclosure, I own shares in...") and with the ordinary English comparative ("I'd rather die than let you drive"), so any regex tight enough to avoid those stopped matching the tell. Judging it needs reading whether the clause carries information or only announces that information is coming)*
- Immaculate typography in casual registers *(folded into the Formatting section — same weak-signal tier as curly quotes, not a standalone category)*
- Subjectless fragments and agentless passives *(docs and changelog registers are carve-outs — the fragment is the correct form there)*
- Diff-anchored writing *(changelogs, release notes, and migration guides are carve-outs)*
- List-label periods *(the period is correct when the label is itself a full sentence; telling a noun-phrase label from a short sentence needs reading)*
- Speculative gap-filling *(the same hedges are correct when the source itself is uncertain; the tell is a guess standing in for a missing fact, which a regex can't see)*
- Infomercial engagement hooks *(the tell is a staged setup-and-reveal, not the words: "honestly" or "look" mid-sentence is ordinary English)*
- Manufactured punchlines and staccato drama (including repeated setup/reversal punchlines: P2 only when repetition replaces concrete claims; supported reversals and intentional comedy, fiction, speeches, and quotations pass)
- Performed-insight "X is dead; long live Y" form *(essay titles, supported contrasts, and literal announcements share the wording; judge whether it substitutes for an argument)*
- Aphorism formulas *(a regex for "X is the Y of Z" would flag ordinary genitive copulas — "Paris is the capital of France")*
- Mannered prose *(the test is whether a literal phrase was available and would say the same thing more exactly; stock idioms such as "earns its keep" are also ordinary English, and essays, speeches and fiction use figures on purpose)*
- Novelty inflation's invented-labels sub-rule, including descriptive compound labels and stacked nouns *(counting noun runs needs a part-of-speech tagger the detector doesn't have, and whether a label needs a definition depends on what the reader already knows; `novelty-inflation` in §A matches only the phrases that claim novelty)*
- Stacked rhetorical questions *(interviews, FAQs, and dialogue stack questions legitimately; a regex can't read register)*
- Same-opener sentence runs *(whether the anaphora is earned is the whole judgment; pronoun-opener runs are ordinary narration)*
- Stranded auxiliary contrast *(a single instance is legitimate style; only density across a piece distinguishes voice from tic)*
- Colon into a triple *(three-item lists are often simply true, especially in technical writing — weigh by genre, not per hit)*
- When to rewrite from scratch vs. patch
- Severity tiers (P0 / P1 / P2) *(the engine has a fourth severity, `low` (P3), with no counterpart in the writing rules, and its labels can differ from the skill's tier for the same rule; see the severity table in [`README.md`](https://github.com/conorbronsdon/avoid-ai-writing/blob/main/detector/README.md#severity-and-p-tiers))*
- Self-reference escape hatch *(the engine applies the quoted-material half: blockquote lines and double-quoted spans are masked before scoring, see [`README.md`](https://github.com/conorbronsdon/avoid-ai-writing/blob/main/detector/README.md). Single-quoted spans and text marked as illustrative stay judgment-only)*
- Paragraph-reshuffle immunity (structure test) and Treadmill effect / low information density (content test) *(writer-side tests, not text patterns; out of scope for the detector)*
- Structure mode (`--mode structure`): the skeleton report of beat order, thesis statements, threads, tangents, and named versus vague references *(skill-only first, per #81; a heading outline or repeated-thesis helper joins the detector only once fixtures show it is reliable, each with must-fire and must-not-fire cases)*
- Output format

> **Partial:** the skill's six context profiles map to the engine's broader
> `options.contextMode` values as documented in
> `references/patterns.md#detector-mode-mapping`. Only `technical` currently
> changes flagging behavior (skips title-case headers and suppresses eight
> technical-legitimate terms: `robust`, `comprehensive`, `seamless`, `ecosystem`,
> `leverage`, `facilitate`, `underpin`, `streamline`); `marketing` and `personal`
> are accepted and reported in stats but score like `general`. Full profile-based
> tolerance remains an LLM-side judgment.

## D. Catalog coverage (every `###` heading and tolerance-matrix row)

This section is the single mapping source between `../references/patterns.md`
and the detector. The editorial-card IDs in that file (`ec-*`) are anchors;
each card's **Detector types** line is a copy of its row in D3, and
`categories.test.js` fails when the two differ. Sections A to C describe the
types; this section says which catalog heading each one belongs to.

`categories.test.js` checks that every `###` heading in references/patterns.md
has exactly one row in D1 or D4, that D1 holds exactly the headings
`scripts/check-pattern-count.sh` counts as detection categories, that every
tolerance-matrix row has a row in
D2, that every editorial card is listed in D1 and D3, and that every detector
type in this section is real. A type is listed on a heading when it flags one
of that heading's own examples of what to cut, including through shared
vocabulary (a Tier 1 word inside a promotional example). A mention in
contrast or cross-reference prose ("distinct from X", "covered above") does
not count, nor does a template slot ("[subject]") or punctuation inside an
example, so `ai-placeholder` and `em-dash` appear only where the rule is about
them. A type may map to several headings and a heading to several types. Status is `detector` when at least one type implements some
of the rule and `judgment` when none does. Most detector mappings cover only
part of their rule (section A has the limits); a match never settles whether
the rule applies.

### D1. Detection headings

| references/patterns.md heading | Editorial IDs | Detector types | Status |
|---|---|---|---|
| Formatting | | `em-dash`, `formatting`, `smart-punct-signature` | detector |
| Sentence structure | `ec-supported-contrast`, `ec-meaningful-actually` | `negative-parallelism`, `hollow-intensifier`, `transition`, `filler`, `hedge-stack` | detector |
| Words and phrases to replace | `ec-technical-vocabulary` | `tier1`, `tier1-clarity`, `tier2`, `tier3`, `tier3-phrase`, `tier3-phrase-cluster`, `generic-conclusion`, `significance-inflation`, `hollow-intensifier` | detector |
| Template phrases (avoid) | | `template-phrase` | detector |
| Transition phrases to remove or rewrite | | `transition` | detector |
| Structural issues | | `formulaic-opener`, `uniformity` | detector |
| Significance inflation | | `role-inflation`, `significance-inflation`, `tier1` | detector |
| Aphorism formulas | | | judgment |
| Mannered prose | | | judgment |
| Generic future-narrative closers | | `future-narrative` | detector |
| Hedge-stacked predictions | `ec-necessary-uncertainty` | `hedge-stack` | detector |
| "Real/actual" adjective inflation | | `real-actual-inflation`, `hollow-intensifier` | detector |
| Moral-adjective category errors | | `hollow-intensifier` | detector |
| Transformation crutch | | | judgment |
| Hashtag stuffing | | `hashtag-stuff` | detector |
| Bullet lists of bare noun phrases | | `bullet-np-list` | detector |
| Copula avoidance | `ec-copula-sense` | `tier1-clarity` | detector |
| Subjectless fragments and agentless passives | | | judgment |
| False agency | | | judgment |
| Synonym cycling | `ec-stable-terms` | | judgment |
| Vague attributions | `ec-attribution-gap` | `vague-attribution` | detector |
| Vague connection | | | judgment |
| Filler phrases | | `filler` | detector |
| Generic conclusions (P2) | | `generic-conclusion`, `tier1`, `formulaic-opener` | detector |
| Chatbot artifacts | | `chatbot` | detector |
| "Let's" constructions | | `lets-construction` | detector |
| Notability name-dropping | | | judgment |
| Vague third-party validation | | | judgment |
| Superficial -ing analyses | | `tier1`, `trailing-significance-participle` | detector |
| Promotional language | | `tier1` | detector |
| Tradeoff-free promises | | `tradeoff-free-promise` | detector |
| Formulaic challenges | | `tier1` | detector |
| Speculative scenario openers | | `speculative-opener` | detector |
| False ranges | | | judgment |
| Inline-header lists | | | judgment |
| List-label periods | | | judgment |
| Title case headings | | `title-case-header` | detector |
| Hyphenated modifier stacking | | | judgment |
| Unnecessary hyphenation | | `unnecessary-hyphenation` | detector |
| Cutoff disclaimers | | `cutoff-disclaimer` | detector |
| Speculative gap-filling | `ec-source-gaps` | | judgment |
| Unfilled placeholders | | `ai-placeholder` | detector |
| Chatbot citation markup leaks | | `ai-citation-markup` | detector |
| AI-tool URL parameters | | `ai-utm-source` | detector |
| Novelty inflation | | `novelty-inflation` | detector |
| Infomercial engagement hooks | | | judgment |
| Launch-copy dramatic introductions | | `launch-intro` | detector |
| Fake-casual register | | `fake-casual-prop` | detector |
| Social endorsement closers | | `social-cta-closer` | detector |
| Stock reaction framing | `ec-grounded-reaction` | `emotional-flatline` | detector |
| Lingering-attention claims | | `lingering-attention` | detector |
| False concession structure | `ec-meaningful-concession` | `false-concession` | detector |
| Invented contrast-pair mirroring | | `hollow-intensifier` | detector |
| "Less like X, more like Y" reframes | | `less-more-reframe` | detector |
| Rhetorical question openers | | `rhetorical-question` | detector |
| Parenthetical hedging | | `parenthetical-hedge` | detector |
| Numbered list inflation | | | judgment |
| Reasoning chain artifacts | | `reasoning-artifact`, `lets-construction` | detector |
| Sycophantic tone | | `sycophantic` | detector |
| Narrated candor | | | judgment |
| Acknowledgment loops | | `sycophantic` | detector |
| Confidence calibration phrases | | `confidence-calibration`, `tier1`, `transition` | detector |
| Self-labeling significance | | | judgment |
| Dramatized contrast against the crowd | | `crowd-contrast` | detector |
| Wall-of-text replies (missing line breaks) | | | judgment |
| Recap-flattery opener | | | judgment |
| Excessive structure | `ec-structure-scope` | | judgment |
| Diff-anchored writing | | | judgment |
| Performed-insight phrases | | `performed-insight` | detector |
| Negation chains | | `negation-chain` | detector |
| Dev-blog boilerplate | | `dev-blog-boilerplate` | detector |
| Stacked rhetorical questions | | | judgment |
| Same-opener sentence runs | | | judgment |
| Stranded auxiliary contrast | | | judgment |
| Colon into a triple | | | judgment |
| Manufactured punchlines and staccato drama | `ec-earned-reversal` | | judgment |
| Rhythm and uniformity | `ec-purposeful-rhythm` | `uniformity` | detector |
| Vocabulary diversity (stylometric) | | `low-ttr` | detector |

### D2. Tolerance-matrix rows

A row whose name is not one of its headings is an alias and needs a reason.
Separate several headings with semicolons.

| Tolerance-matrix rule | references/patterns.md headings | Alias reason |
|---|---|---|
| Em dashes | Formatting | The "Em dashes" bullet under Formatting. |
| Bold overuse | Formatting | The "Bold overuse" bullet under Formatting. |
| Emoji in headers | Formatting | The "Emoji in headers" bullet under Formatting. |
| Excessive bullets | Formatting; Excessive structure | The "Excessive bullet lists" bullet under Formatting and the "Too many list items" bullet under Excessive structure. |
| Hedging | Sentence structure | The "Hedging" bullet under Sentence structure. |
| Word table (full list) | Words and phrases to replace | The Tier 1, 2 and 3 word tables under that heading. |
| Promotional language | Promotional language | |
| Tradeoff-free promises | Tradeoff-free promises | |
| "Less like X, more like Y" reframes | "Less like X, more like Y" reframes | |
| Significance inflation | Significance inflation | |
| Copula avoidance | Copula avoidance | |
| Uniform paragraph length | Structural issues; Rhythm and uniformity | The "Uniform paragraph length" bullet under Structural issues and the "Paragraph length uniformity" bullet under Rhythm and uniformity. |
| Numbered list inflation | Numbered list inflation | |
| Rhetorical questions | Rhetorical question openers | Short name for the heading; "1 as hook OK" describes an opener. |
| Transition phrases | Transition phrases to remove or rewrite | Short name for the heading. |
| Generic conclusions | Generic conclusions (P2) | The heading also names its severity. |
| Hashtag stuffing | Hashtag stuffing | |
| Bullet-NP lists | Bullet lists of bare noun phrases | Short name for the heading. |
| Tier 3 phrase clustering | Words and phrases to replace | The "Tier 3 phrases" table under that heading. |
| Future-narrative closers | Generic future-narrative closers | Short name for the heading. |
| Social endorsement closers | Social endorsement closers | |
| Hedge-stacked predictions | Hedge-stacked predictions | |
| Real/actual inflation | "Real/actual" adjective inflation | Short name for the heading. |
| Moral-adjective category errors | Moral-adjective category errors | |
| Invented contrast-pair mirroring | Invented contrast-pair mirroring | |
| Mannered prose | Mannered prose | |
| Invented labels | Novelty inflation | The invented-labels sub-rule under Novelty inflation; the rest of that heading keeps full strength in every profile. |
| Subjectless fragments and agentless passives | Subjectless fragments and agentless passives | |
| Structure mode | Structural issues; Excessive structure | The row sets profiles for `--mode structure`, which has no `###` heading of its own; its skeleton findings extend these two structural headings. |

### D3. Editorial cards

Each card's **Detector types** line in references/patterns.md must list exactly
these types, and each type must also appear on the card's D1 heading row.

| Editorial ID | Detector types |
|---|---|
| `ec-supported-contrast` | `negative-parallelism` |
| `ec-meaningful-actually` | |
| `ec-technical-vocabulary` | `tier1`, `tier2` |
| `ec-necessary-uncertainty` | `hedge-stack` |
| `ec-copula-sense` | `tier1-clarity` |
| `ec-stable-terms` | |
| `ec-attribution-gap` | `vague-attribution` |
| `ec-source-gaps` | |
| `ec-grounded-reaction` | `emotional-flatline` |
| `ec-meaningful-concession` | `false-concession` |
| `ec-structure-scope` | |
| `ec-earned-reversal` | |
| `ec-purposeful-rhythm` | `uniformity` |

### D4. Excluded headings

These `###` headings are not detection rules. Each needs a reason.

| references/patterns.md heading | Reason |
|---|---|
| Paragraph-reshuffle immunity (structure test) | A writer-side test of the whole draft, with no text pattern to match. |
| Treadmill effect / low information density (content test) | A writer-side test of the whole draft, with no text pattern to match. |
| When to rewrite from scratch vs. patch | Editing procedure, not a pattern. |
| Profile definitions | Context-profile configuration, not a rule. |
| Detector mode mapping | Context-profile configuration, not a rule. |
| Tolerance matrix | Context-profile configuration; its rows are mapped in D2. |
| Auto-detection cues | Context-profile configuration, not a rule. |
