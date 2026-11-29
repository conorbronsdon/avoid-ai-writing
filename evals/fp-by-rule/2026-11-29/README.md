# Per-rule false positives, November 29, 2026

This report counts how often each detector `type` fires on human and on machine
text in the [corpus](../../../corpus/README.md), at revision
[`439a2433`](https://github.com/conorbronsdon/avoid-ai-writing/tree/439a24332ad4769c48d27a7c133d1b221b38d493)
(v3.41.0). It is evidence for #513, which asks whether some rules are weakening,
and for #70, the score calibration question. It changes no rule.

The [machine-readable results](results.json) hold every count, interval and
status below, plus the per-register and per-model cuts. [`compute.js`](compute.js)
produced them from the unit dumps that `scripts/fp-measure.js --dump-units`
writes. It does not run the detector.

## Method

- Units. Paragraph units are 50 to 400 source tokens; document units are
  whole rows. Both come from `fp-measure.js` with its fixed detector options,
  `general` context and `plain` source mode. 903 human and 775 machine
  paragraphs were scored, and 377 human and 517 machine documents.
- Firing. A unit counts as fired for a type when the detector reports at
  least one issue of that type in it. Repeats inside one unit count once.
- Rates. Each class rate carries a 95% Wilson interval, using the `wilson`
  function in `fp-measure.js`.
- Lift. Lift is the machine rate divided by the human rate. Its interval is
  the Katz log interval. The 5-firing rule, the zero-cell rule and the four
  readings below were fixed before the results were read. Two rules were
  added during review without changing any table figure: the bootstrap
  follows the 5-firing rule, and an empty class is "no comparison". The
  by-model and without-blog cuts were also added after the first tables.
  - Lift gets an interval only when both classes have at least 5 firing units.
    Below that the table prints the point value and "too few firings".
  - A zero in one class gives "human only" or "machine only". No continuity
    correction is applied.
  - "Inverted" means the whole interval is below 1. "No separation" means the
    point value is at or below 1 and the interval spans 1. "Separates" means the
    whole interval is above 1.
  - A cell under n = 100 is marked thin in the JSON, following the corpus
    README's claim bar. A cut with no units in one class is "no comparison".
- Clustering. Paragraphs from one source row are not independent. One
  6,000-word book slice gives about 30 paragraphs, and the 25 blog posts share
  one author. For paragraph units, the report adds a seeded bootstrap that
  resamples source rows within each class (2,000 draws). It follows the same
  5-firing rule. Draws with a zero count in either class are dropped, and the
  interval is withheld if more than 2.5% of draws are dropped, so the kept
  draws are conditional on both counts being positive. The JSON records how
  many distinct rows and sources produced each type's firings. Document units
  are one per row, which removes the paragraph clustering. Author dependence
  remains: the 25 blog documents share an author, and the Katz intervals do
  not account for that.
- Matched cuts. The pooled human class includes public-domain books, the
  maintainer's blog, two RFCs and two mailing-list messages. None of these has
  a machine counterpart, so pooled lift mixes register with class. HC3 pairs a
  human and a ChatGPT answer to the same question, and RAID ships human rows
  from its own task domains. Those two cuts are closer comparisons than the
  pooled one, but neither is fully matched. The HC3 intervals treat the two
  classes as independent samples and ignore the question pairing. RAID pools
  its domains without reweighting, and the sample's domains do not overlap
  fully: its wiki and recipe domains (the `docs` register here) supply 60 of
  the 217 machine documents and none of the 40 human ones. The pooled figures
  are kept for continuity with the corpus README.
- Known-answer check. `compute.js` stops unless its pooled counts equal
  `fp-measure.js --json` exactly, for every type once and only once at both
  units (56 types). It also stops on a wrong unit, revision, manifest,
  detector options or code fingerprint. Each of these went red under a
  deliberate edit: one human unit given an extra `em-dash`, one type removed
  from the summary, the paragraph and document dumps swapped, and a changed
  detector hash.
- Multiple comparisons. The intervals are not adjusted across the 56 types.
  The #513 candidates are the planned comparisons; treat the rest as screening.

## Results: pooled

Types with no firing in either class at either unit are listed under the
flags below. "Weight" is the type's `ISSUE_WEIGHTS` entry in
`detector/patterns.js`. A weight of 0 means the finding is shown to the writer
and does not move the score.

### paragraph

| Type | Weight | Human k/n · rate (95% CI) | Machine k/n · rate (95% CI) | Lift (Katz CI) | Lift (row bootstrap) | Reading |
|---|---:|---|---|---|---|---|
| `em-dash` | 0 | 122/903 · 13.5% (11.4–15.9) | 10/775 · 1.3% (0.7–2.4) | 0.10 (0.05–0.18) | 0.03–0.21 | inverted |
| `uniformity` | 5 | 18/903 · 2.0% (1.3–3.1) | 59/775 · 7.6% (5.9–9.7) | 3.82 (2.27–6.42) | 2.32–7.18 | separates |
| `tier1` | 5 | 36/903 · 4.0% (2.9–5.5) | 30/775 · 3.9% (2.7–5.5) | 0.97 (0.60–1.56) | 0.50–1.88 | no separation |
| `tier1-clarity` | 3 | 29/903 · 3.2% (2.2–4.6) | 33/775 · 4.3% (3.0–5.9) | 1.33 (0.81–2.16) | 0.79–2.48 | leans machine, CI spans 1 |
| `filler` | 2 | 8/903 · 0.9% (0.4–1.7) | 44/775 · 5.7% (4.3–7.5) | 6.41 (3.04–13.53) | 3.25–17.03 | separates |
| `transition` | 2 | 26/903 · 2.9% (2.0–4.2) | 22/775 · 2.8% (1.9–4.3) | 0.99 (0.56–1.73) | 0.54–1.97 | no separation |
| `hollow-intensifier` | 2 | 13/903 · 1.4% (0.8–2.4) | 10/775 · 1.3% (0.7–2.4) | 0.90 (0.40–2.03) | 0.33–2.33 | no separation |
| `low-ttr` | 3 | 0/903 · 0.0% (0.0–0.4) | 10/775 · 1.3% (0.7–2.4) | n/a | n/a | machine only |
| `bullet-np-list` | 10 | 0/903 · 0.0% (0.0–0.4) | 7/775 · 0.9% (0.4–1.9) | n/a | n/a | machine only |
| `hedge-stack` | 6 | 3/903 · 0.3% (0.1–1.0) | 4/775 · 0.5% (0.2–1.3) | 1.55, point only | n/a | too few firings |
| `chatbot` | 8 | 0/903 · 0.0% (0.0–0.4) | 6/775 · 0.8% (0.4–1.7) | n/a | n/a | machine only |
| `smart-punct-signature` | 0 | 6/903 · 0.7% (0.3–1.4) | 0/775 · 0.0% (0.0–0.5) | n/a | n/a | human only |
| `unnecessary-hyphenation` | 0 | 0/903 · 0.0% (0.0–0.4) | 3/775 · 0.4% (0.1–1.1) | n/a | n/a | machine only |
| `fnword-trigram-entropy` | 5 | 0/903 · 0.0% (0.0–0.4) | 2/775 · 0.3% (0.1–0.9) | n/a | n/a | machine only |
| `parenthetical-hedge` | 3 | 1/903 · 0.1% (0.0–0.6) | 1/775 · 0.1% (0.0–0.7) | 1.17, point only | n/a | too few firings |
| `template-phrase` | 3 | 0/903 · 0.0% (0.0–0.4) | 2/775 · 0.3% (0.1–0.9) | n/a | n/a | machine only |
| `confidence-calibration` | 2 | 1/903 · 0.1% (0.0–0.6) | 0/775 · 0.0% (0.0–0.5) | n/a | n/a | human only |
| `dev-blog-boilerplate` | 3 | 1/903 · 0.1% (0.0–0.6) | 0/775 · 0.0% (0.0–0.5) | n/a | n/a | human only |
| `generic-conclusion` | 3 | 0/903 · 0.0% (0.0–0.4) | 1/775 · 0.1% (0.0–0.7) | n/a | n/a | machine only |
| `lingering-attention` | 3 | 0/903 · 0.0% (0.0–0.4) | 1/775 · 0.1% (0.0–0.7) | n/a | n/a | machine only |
| `tier2` | 3 | 1/903 · 0.1% (0.0–0.6) | 0/775 · 0.0% (0.0–0.5) | n/a | n/a | human only |
| `tier3` | 2 | 1/903 · 0.1% (0.0–0.6) | 0/775 · 0.0% (0.0–0.5) | n/a | n/a | human only |
| `vague-attribution` | 5 | 1/903 · 0.1% (0.0–0.6) | 0/775 · 0.0% (0.0–0.5) | n/a | n/a | human only |

### document

| Type | Weight | Human k/n · rate (95% CI) | Machine k/n · rate (95% CI) | Lift (Katz CI) | Reading |
|---|---:|---|---|---|---|
| `uniformity` | 5 | 8/377 · 2.1% (1.1–4.1) | 137/517 · 26.5% (22.9–30.5) | 12.49 (6.20–25.16) | separates |
| `tier1` | 5 | 30/377 · 8.0% (5.6–11.1) | 39/517 · 7.5% (5.6–10.1) | 0.95 (0.60–1.50) | no separation |
| `tier1-clarity` | 3 | 25/377 · 6.6% (4.5–9.6) | 40/517 · 7.7% (5.7–10.4) | 1.17 (0.72–1.89) | leans machine, CI spans 1 |
| `filler` | 2 | 9/377 · 2.4% (1.3–4.5) | 44/517 · 8.5% (6.4–11.2) | 3.57 (1.76–7.21) | separates |
| `transition` | 2 | 23/377 · 6.1% (4.1–9.0) | 29/517 · 5.6% (3.9–7.9) | 0.92 (0.54–1.56) | no separation |
| `em-dash` | 0 | 38/377 · 10.1% (7.4–13.5) | 8/517 · 1.5% (0.8–3.0) | 0.15 (0.07–0.33) | inverted |
| `low-ttr` | 3 | 0/377 · 0.0% (0.0–1.0) | 26/517 · 5.0% (3.5–7.3) | n/a | machine only |
| `hollow-intensifier` | 2 | 12/377 · 3.2% (1.8–5.5) | 13/517 · 2.5% (1.5–4.3) | 0.79 (0.36–1.71) | no separation |
| `punct-distribution` | 6 | 0/377 · 0.0% (0.0–1.0) | 24/517 · 4.6% (3.1–6.8) | n/a | machine only |
| `smart-punct-signature` | 0 | 13/377 · 3.4% (2.0–5.8) | 1/517 · 0.2% (0.0–1.1) | 0.06, point only | too few firings |
| `cross-para-burstiness` | 5 | 0/377 · 0.0% (0.0–1.0) | 11/517 · 2.1% (1.2–3.8) | n/a | machine only |
| `bullet-np-list` | 10 | 0/377 · 0.0% (0.0–1.0) | 9/517 · 1.7% (0.9–3.3) | n/a | machine only |
| `hedge-stack` | 6 | 3/377 · 0.8% (0.3–2.3) | 4/517 · 0.8% (0.3–2.0) | 0.97, point only | too few firings |
| `chatbot` | 8 | 0/377 · 0.0% (0.0–1.0) | 6/517 · 1.2% (0.5–2.5) | n/a | machine only |
| `fnword-trigram-entropy` | 5 | 0/377 · 0.0% (0.0–1.0) | 6/517 · 1.2% (0.5–2.5) | n/a | machine only |
| `confidence-calibration` | 2 | 5/377 · 1.3% (0.6–3.1) | 0/517 · 0.0% (0.0–0.7) | n/a | human only |
| `normalization-flag` | 9 | 4/377 · 1.1% (0.4–2.7) | 0/517 · 0.0% (0.0–0.7) | n/a | human only |
| `title-case-header` | 4 | 0/377 · 0.0% (0.0–1.0) | 3/517 · 0.6% (0.2–1.7) | n/a | machine only |
| `parenthetical-hedge` | 3 | 1/377 · 0.3% (0.0–1.5) | 1/517 · 0.2% (0.0–1.1) | 0.73, point only | too few firings |
| `template-phrase` | 3 | 0/377 · 0.0% (0.0–1.0) | 2/517 · 0.4% (0.1–1.4) | n/a | machine only |
| `tier2` | 3 | 1/377 · 0.3% (0.0–1.5) | 1/517 · 0.2% (0.0–1.1) | 0.73, point only | too few firings |
| `tier3-phrase` | 3 | 1/377 · 0.3% (0.0–1.5) | 1/517 · 0.2% (0.0–1.1) | 0.73, point only | too few firings |
| `unnecessary-hyphenation` | 0 | 0/377 · 0.0% (0.0–1.0) | 2/517 · 0.4% (0.1–1.4) | n/a | machine only |
| `dev-blog-boilerplate` | 3 | 1/377 · 0.3% (0.0–1.5) | 0/517 · 0.0% (0.0–0.7) | n/a | human only |
| `generic-conclusion` | 3 | 0/377 · 0.0% (0.0–1.0) | 1/517 · 0.2% (0.0–1.1) | n/a | machine only |
| `hashtag-stuff` | 12 | 1/377 · 0.3% (0.0–1.5) | 0/517 · 0.0% (0.0–0.7) | n/a | human only |
| `lingering-attention` | 3 | 0/377 · 0.0% (0.0–1.0) | 1/517 · 0.2% (0.0–1.1) | n/a | machine only |
| `speculative-opener` | 8 | 0/377 · 0.0% (0.0–1.0) | 1/517 · 0.2% (0.0–1.1) | n/a | machine only |
| `vague-attribution` | 5 | 1/377 · 0.3% (0.0–1.5) | 0/517 · 0.0% (0.0–0.7) | n/a | human only |

## Results: matched comparisons

HC3 is December 2022 ChatGPT, paired on topic with human answers. RAID's sample
here covers nine models from 2024 and earlier, three of them base models, with
37 human paragraphs and 40 human documents.

| Type | Unit | HC3 human | HC3 machine | HC3 lift | RAID human | RAID machine | RAID lift |
|---|---|---|---|---|---|---|---|
| `em-dash` | paragraph | 13/278 · 4.7% | 0/410 · 0.0% | human only | 3/37 · 8.1% | 10/365 · 2.7% | too few firings |
| `em-dash` | document | 17/299 · 5.7% | 0/300 · 0.0% | human only | 3/40 · 7.5% | 8/217 · 3.7% | too few firings |
| `tier1` | paragraph | 4/278 · 1.4% | 4/410 · 1.0% | too few firings | 5/37 · 13.5% | 26/365 · 7.1% | 0.53 (0.22–1.29) |
| `tier1` | document | 6/299 · 2.0% | 4/300 · 1.3% | too few firings | 6/40 · 15.0% | 35/217 · 16.1% | 1.08 (0.48–2.39) |
| `tier1-clarity` | paragraph | 6/278 · 2.2% | 18/410 · 4.4% | 2.03 (0.82–5.06) | 2/37 · 5.4% | 15/365 · 4.1% | too few firings |
| `tier1-clarity` | document | 8/299 · 2.7% | 22/300 · 7.3% | 2.74 (1.24–6.06) | 2/40 · 5.0% | 18/217 · 8.3% | too few firings |
| `transition` | paragraph | 7/278 · 2.5% | 11/410 · 2.7% | 1.07 (0.42–2.71) | 1/37 · 2.7% | 11/365 · 3.0% | too few firings |
| `transition` | document | 10/299 · 3.3% | 14/300 · 4.7% | 1.40 (0.63–3.09) | 1/40 · 2.5% | 15/217 · 6.9% | too few firings |
| `low-ttr` | paragraph | 0/278 · 0.0% | 5/410 · 1.2% | machine only | 0/37 · 0.0% | 5/365 · 1.4% | machine only |
| `low-ttr` | document | 0/299 · 0.0% | 5/300 · 1.7% | machine only | 0/40 · 0.0% | 21/217 · 9.7% | machine only |
| `uniformity` | paragraph | 6/278 · 2.2% | 46/410 · 11.2% | 5.20 (2.25–12.01) | 2/37 · 5.4% | 13/365 · 3.6% | too few firings |
| `uniformity` | document | 6/299 · 2.0% | 86/300 · 28.7% | 14.29 (6.34–32.18) | 2/40 · 5.0% | 51/217 · 23.5% | too few firings |
| `filler` | paragraph | 5/278 · 1.8% | 38/410 · 9.3% | 5.15 (2.05–12.93) | 2/37 · 5.4% | 6/365 · 1.6% | too few firings |
| `filler` | document | 6/299 · 2.0% | 39/300 · 13.0% | 6.48 (2.78–15.07) | 2/40 · 5.0% | 5/217 · 2.3% | too few firings |
| `hollow-intensifier` | paragraph | 2/278 · 0.7% | 3/410 · 0.7% | too few firings | 2/37 · 5.4% | 7/365 · 1.9% | too few firings |
| `hollow-intensifier` | document | 3/299 · 1.0% | 3/300 · 1.0% | too few firings | 2/40 · 5.0% | 10/217 · 4.6% | too few firings |

## Flags

### Human rate at or above machine rate (#513 candidates)

- `em-dash`: inverted at both units. Paragraphs: human 122/903, 13.5%
  (11.4–15.9), machine 10/775, 1.3% (0.7–2.4). Lift is 0.10 (0.05–0.18), and
  the row bootstrap gives 0.03–0.21. Documents: human 38/377, 10.1%
  (7.4–13.5), machine 8/517, 1.5% (0.8–3.0), lift 0.15 (0.07–0.33). The human
  firings come from nine sources. The maintainer's blog supplies 47 of the 122
  paragraphs, and without it the direction holds: 75/646 human paragraphs
  against 10/775 machine, lift 0.11 (0.06–0.21), and 26/352 human documents
  against 8/517, lift 0.21 (0.10–0.46). In the HC3 cut the rule fired on 17 of
  299 human answers and on none of 300 ChatGPT answers (machine upper bound
  1.3%). The type already has weight 0, so it no longer moves the score. The
  finding bears on the rule's framing and severity.
- `tier1` (Tier 1A vocabulary): no separation. Paragraphs: human 36/903,
  4.0% (2.9–5.5), machine 30/775, 3.9% (2.7–5.5), lift 0.97 (0.60–1.56),
  bootstrap 0.50–1.88. Documents: 30/377, 8.0% (5.6–11.1) against 39/517, 7.5%
  (5.6–10.1), lift 0.95 (0.60–1.50). RAID documents give 1.08 (0.48–2.39); HC3
  has too few firings (6/299 human, 4/300 machine). The point estimates sit at
  1, and the pooled Katz intervals run from about 0.6 to 1.5; the bootstrap and
  RAID intervals are wider. These data cannot call the type inverted, and they
  show no evidence that it separates the classes. It carries weight 5, the same
  as `uniformity`.
- Promotional language has no type of its own. `detector/CATEGORIES.md` lists
  `tier1` as its detector coverage, through brochure words such as "nestled".
  The dump records types, not matched words, so this report cannot separate
  promotional words from words like "delve" within `tier1`. It makes no
  promotional-language finding.
- `transition`: no separation. Paragraphs: 26/903, 2.9% (2.0–4.2) against
  22/775, 2.8% (1.9–4.3), lift 0.99 (0.56–1.73), bootstrap 0.54–1.97.
  Documents: 23/377, 6.1% (4.1–9.0) against 29/517, 5.6% (3.9–7.9), lift 0.92
  (0.54–1.56). HC3 documents lean machine without resolving, 1.40 (0.63–3.09).
- `hollow-intensifier`: no separation. Lift 0.90 (0.40–2.03) on
  paragraphs and 0.79 (0.36–1.71) on documents.
- `low-ttr` points the other way on this corpus. It never fired on a
  human unit: 0/377 documents (upper bound 1.0%) against 26/517 machine, 5.0%
  (3.5–7.3). The rule needs 200 tokens. Restricted to units with at least 200
  detector words, the figures are 0/126 human (upper bound 3.0%) against
  26/260 machine, 10.0% (6.9–14.2). The detector's word count is a whitespace
  count and only approximates the rule's own tokenizer. Lift is undefined with
  a zero cell. The machine firings are concentrated: 21 of 26 come from RAID
  base models (GPT-2 13/40, MPT 5/18, Mistral 3/29). The other six RAID models
  (ChatGPT, GPT-4, Cohere and the chat versions of Llama, Mistral and MPT)
  produced none, and HC3 ChatGPT produced 5/300. So the rule produced no false
  positives on these human texts, and most of its machine hits came from
  models without instruction tuning. This corpus cannot test #513's claim that
  2026 models write with more varied vocabulary than people do.

### Positive weight, firing only on human text

Read as authorship evidence, each of these firings is a false positive: the
score moves toward "machine" on a text a person wrote. The counts say nothing
about whether the flagged passage is a style problem. All are below the lift
threshold, so the report gives no lift interval.

- `normalization-flag`, weight 9: 4 of 377 documents, all from the maintainer's
  blog, and no paragraph units. Worth reading which characters it matched.
- `confidence-calibration`, weight 2: 5 of 377 documents from four sources.
- `hashtag-stuff` (weight 12), `vague-attribution` (5) and
  `dev-blog-boilerplate` (3): one human firing each, none on machine units.
- `tier2` and `tier3`: one human paragraph each and no machine paragraphs. At
  document level `tier2` fired once in each class.

### Types that separate

These are context for the flags, not candidates, and the separation is
largely an HC3 result. `uniformity` has document lift 12.49 (6.20–25.16), and
14.29 (6.34–32.18) within HC3. `filler` has document lift 3.57 (1.76–7.21);
39 of its 44 machine firings are HC3. Within RAID both have too few human
firings for an interval, and on RAID paragraphs both point toward human text
(`uniformity` 2/37 human against 13/365 machine, `filler` 2/37 against 6/365).
`tier1-clarity`, the Tier 1B band that the detector does not count as
frequency evidence, separates within HC3 documents at 2.74 (1.24–6.06). It
leans machine without resolving in the pooled cuts and in HC3 paragraphs.
Within RAID it has too few human firings for an interval, and on RAID
paragraphs it fired on 5.4% of human and 4.1% of machine units. Five types fired on 6 to 24 machine
documents and no human ones: `punct-distribution`, `cross-para-burstiness`,
`bullet-np-list`, `chatbot` and `fnword-trigram-entropy`. A zero cell gives
them no lift interval.

### Too few firings to say anything

- Unobserved at both units (26 types): `ai-citation-markup`,
  `ai-placeholder`, `ai-utm-source`, `crowd-contrast`, `cutoff-disclaimer`,
  `emotional-flatline`, `fake-casual-prop`, `false-concession`, `formatting`,
  `formulaic-opener`, `future-narrative`, `launch-intro`, `less-more-reframe`,
  `lets-construction`, `negation-chain`, `negative-parallelism`,
  `novelty-inflation`, `performed-insight`, `real-actual-inflation`,
  `reasoning-artifact`, `rhetorical-question`, `significance-inflation`,
  `social-cta-closer`, `sycophantic`, `tier3-phrase-cluster` and
  `tradeoff-free-promise`. Most target social posts, launch copy or chat
  transcripts, which this corpus lacks.
- Under 5 firings in a class: the rest of the "too few firings", "human
  only" and "machine only" rows in the tables. A zero cell still gives a
  Wilson upper bound for that class, which is the only claim this report makes
  for them.

### Weight 0: style guidance

`em-dash`, `smart-punct-signature`, `unnecessary-hyphenation`,
`emotional-flatline`, `less-more-reframe` and `tradeoff-free-promise` have
weight 0. They are style guidance shown to the writer and do not move the
score, so their rates measure how often a writer sees the prompt, not a scoring
error. `smart-punct-signature` leans human: 6/903 human paragraphs and none
machine, 13/377 human documents and 1/517 machine. `unnecessary-hyphenation`
fired only on machine units (3 paragraphs, 2 documents). The other three are
unobserved.

## Limits

- Old models only. Every machine unit predates 2025 (#72): HC3 is December
  2022 ChatGPT and RAID is 2024 or earlier. The machine rates and every lift
  describe those models. They do not test the 2026 measurements cited in #513.
  The human rates do not depend on model dates. They describe the sampled
  human texts, not human writing in general.
- Thin registers. `technical-blog` has 20 human paragraphs from one book and
  no machine units. RAID has 37 human paragraphs. Human `docs` and
  `conversational` units come mostly from HC3, whose register labels stand for
  question domains. There are no social or email units. The JSON marks every
  cell under n = 100. Most per-register lifts fall under the 5-firing rule.
- One author carries much of the human class. The maintainer's blog
  supplies 257 of the 903 human paragraphs.
- Paragraph and document units differ. Paragraph mode drops units under 50
  source tokens (1,884 of them), and document mode keeps short HC3 answers, so
  the two populations differ and their rates are not interchangeable. Some
  rules move a lot between them: machine `uniformity` fires on 7.6% of
  paragraphs and 26.5% of documents.
- One detector setting. All runs used `general` context and `plain` source
  mode. The `technical` context exempts some `tier1` words and would give
  different counts.
- No new data. No text was generated and no model was called. Every number
  comes from the existing hash-pinned corpus at the pinned revision.
- The corpus has grown since. Main later added RFC 2119 and RFC 3986 as
  `docs` seeds (#497, #518). They are not in this measurement.

## Reproduce

The dumps must come from a checkout of the measured revision, because
`fp-measure.js` stamps `git rev-parse HEAD` into them and `compute.js` rejects
any other revision, manifest, option set or code fingerprint. This report's
commit changes no detector or harness file, so `compute.js` runs from it
against those dumps.

```bash
git worktree add /tmp/aaw-439a243 439a24332ad4769c48d27a7c133d1b221b38d493
cd /tmp/aaw-439a243
npm run corpus:fetch
npm run corpus:verify   # must report every source ok; stop on any mismatch
node scripts/fp-measure.js --unit paragraph --dump-units /tmp/paragraph.jsonl --json > /tmp/paragraph.json
node scripts/fp-measure.js --unit document  --dump-units /tmp/document.jsonl  --json > /tmp/document.json
cd <this report's checkout>
node evals/fp-by-rule/2026-11-29/compute.js \
  --paragraph /tmp/paragraph.jsonl --paragraph-summary /tmp/paragraph.json \
  --document /tmp/document.jsonl --document-summary /tmp/document.json \
  --out /tmp/results.json
```

The output should match the committed `results.json` byte for byte.

If `www.gutenberg.org` refuses the books, as it did on November 29, 2026 with
HTTP 503, fetch the same paths from the `gutenberg.pglaf.org` mirror through
the repo's own fetch path, then run `corpus:verify` again. This writes only
`corpus/cache/`; the manifest is not touched, and a wrong file fails the
verify step:

```bash
node -e "const c=require('./scripts/corpus.js');(async()=>{for(const d of c.readManifest().documents.filter((d)=>d.source.gutenberg)){const r=await c.fetchDoc({...d,source:{...d.source,url:d.source.url.replace('www.gutenberg.org','gutenberg.pglaf.org')}},true,{timeoutMs:1800000});console.log(d.id,r.status,r.sha256===d.sha256)}})()"
npm run corpus:verify
```

The mirror served about 1.5 KB/s that day, so this run downloaded the same nine
URLs with `curl` instead and passed them through `stripGutenberg` and
`applySlice` from `scripts/corpus.js`. Some downloads stalled before the end
of the book but past the 6,000-word slice; all nine matched their manifest
hashes, and `corpus:verify` passed for all 40 sources. The run used Node
22.23.4.

`fp-measure.js` hashes the code files as checked out, so a Windows checkout
with `core.autocrlf` and an LF checkout of the same commit give different
code fingerprints. Both were run. Their unit records were byte-identical, and
`compute.js` produced the same `results.json` from either.

| Identity | SHA-256 or value |
|---|---|
| Revision | `439a24332ad4769c48d27a7c133d1b221b38d493` |
| Manifest (`fp-measure.js` `manifestHash`, line-ending independent) | `2e48c475bf5f66fb600135f5603a72227b12422efca40ab8a39865240f477991` |
| `corpus/manifest.json` bytes, LF / CRLF | `77e1fc016239f9d92e352db0f02b5fe46acbbc207ee254a454cb5de6992bef00` / `779b6be6bd3baaca2d852a11b7ed3783138a8395f76e8fd333afcc5569469dd6` |
| Detector and pattern data (`detector/patterns.js`), LF / CRLF | `9318415b8bebbaf1c608d1954997df7b4dd8fff006da6891a265ff3d69b9b3e0` / `181f765f87e19c956b25f545cfebe4d595d4353d9cf405c0f7a4151f7cbae137` |
| Measurement harness, LF / CRLF | `604348aa384e471ff80b6a2a786a4a1f0425cc1d1de5393ba0b2181975276701` / `4eb97228e6ac897f940cc9b0bb55e9e0c132ca5526a14b8661fb986a9602864e` |
| Preprocessor, LF / CRLF | `2efa998566070c475c1d1ebe88ff4bb942389e2a2925e098bfe1fa4e1cf45747` / `753709529490e2a0afa0790d2958cc404f1f262b1a283db3a516f5a0681b1b61` |
| Paragraph dump, unit records only | `d218d8adc8cc91458f35cba61d8130a112736dfbaa74ecd71f8ba0e09e6a40d3` |
| Document dump, unit records only | `85226ac493efbb31eac0b2a1366cc0eb24b19cc809a09944b3205905421ab75c` |
| `results.json` | `fa2df3aae681f2c73fe407f3b351ea7f4fe644a3099aad07f33dc705489f2bd3` |

The unit-record hashes cover every dump line after the first, joined with
`\n` with no trailing newline (`tail -n +2 dump.jsonl | head -c -1 | sha256sum`).
The first line carries the code fingerprints and so differs by checkout.
Two runs of each dump gave identical bytes, and two runs of `compute.js` gave
an identical `results.json`. The per-source text hashes are in `results.json`
under `sources`. No corpus text is committed.
