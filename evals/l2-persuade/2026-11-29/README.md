# ELL and non-ELL firing rates on PERSUADE 2.0, November 29, 2026

This report counts how often each detector `type` fires on essays by US
secondary-school English language learners (ELL), on matched non-ELL essays
answering the same prompts, and on the rest of the human corpus. It is the
measurement asked for in #548. It changes no rule.

**Population.** The writers are US students in grades 6 to 12, writing
argumentative essays for school assessments. This is US secondary-school ELL
writing. It is not adult second-language writing, and it is not the TOEFL
essays that Liang et al. (2023) tested. No result below should be read as a
rate for non-native writers in general.

The dumps were made at
[`1b51f103`](https://github.com/conorbronsdon/avoid-ai-writing/tree/1b51f103371e2aa33dd32cdb95f6e9c799b2420a).
The slice was added in `1b765907`; the review fixes after it changed the
builder's record splitting and the manifest text, not the rows, and dumps
from both commits have identical unit records. [`results.json`](results.json)
holds every count and interval, including types that fire on no PERSUADE
unit. [`compute.js`](compute.js) produced it from the unit dumps that
`scripts/fp-measure.js --dump-units` writes. It stops unless its human counts
equal `fp-measure.js --json` for every type and both score thresholds at both
units, and unless every pair has exactly one scored essay in each arm.
[`artifact-check.js`](artifact-check.js) is the preprocessing check described
below.

## Source and terms

PERSUADE 2.0 (Crossley, Tian, Baffour, Franklin, Benner and Boser, *Assessing
Writing* 61, 2024, [doi:10.1016/j.asw.2024.100865](https://doi.org/10.1016/j.asw.2024.100865)), training CSV, 616,894,963 bytes, SHA-256
`f61319edd8bf16a982711ea0399fad59c05afaec05cdf0767f16a2c05c467e23`, downloaded
without a login from the Google Drive link in the
[corpus README](https://github.com/scrosseye/persuade_corpus_2.0/blob/5bdbad1175d1d5adec082b3f1c4e3ce37b7bd1bf/README.md).
`scripts/dataset-persuade.js` refuses to build either arm unless the bytes
match that hash and length.

- License. The README at commit `5bdbad1` (2026-10-27) reads: "The data is
  provided under Creative Commons Attribution 4.0 International License (CC BY
  4.0)." The same commit replaced the line added on 2024-04-17 (commit
  `4845f59`): "The data is provided under a CC BY-NC-SA 4.0 DEED
  Attribution-NonCommercial-ShareAlike 4.0 International license
  (https://creativecommons.org/licenses/by-nc-sa/4.0/deed.en)". The Zenodo
  record ([8221504](https://zenodo.org/records/8221504)) is `cc-by-4.0`, but
  that record holds the preprint PDF, not the data. The manifest records both
  data notices.
- Date. The PERSUADE 1.0 paper ([PMC9767095](https://pmc.ncbi.nlm.nih.gov/articles/PMC9767095/))
  was "Received 2022 Feb 8; Revised 2022 May 18; Accepted 2022 Jun 16", and the
  2.0 README says it scores "each persuasive essay in the PERSUADE 1.0 corpus".
  Every row of this CSV has `competition_set` = `train`. The Kaggle Feedback
  Prize 2021 data page,
  [archived on 2022-02-23](https://web.archive.org/web/20220223092014/https://www.kaggle.com/c/feedback-prize-2021/data),
  describes that training set: "The dataset contains argumentative essays
  written by U.S students in grades 6-12." The competition launched on
  2021-12-14, and its page was first archived that day. A capture does not fix
  the upload date of the data files, and the CSV measured here is the later
  scored 2.0 release of those essays (Last-Modified 2024-11-14). No source gives
  the year each essay was written.
- `ell_status`. The 1.0 paper calls it "information on English Language
  Learner status (n = 24,787)". Neither paper nor README defines it further:
  no first language, proficiency level or years in US schools. The CSV values
  are `Yes` (1,330 essays), `No` (13,467), and blank or a single space (797),
  which are excluded.

## Sample

The CSV has 173,266 rows, one per annotated discourse element, covering
15,594 essays. The builder keeps one record per `essay_id_comp` and drops the
730 rows under 66 IDs that were turned into a float (such as `4.45649E+11`),
since such IDs can collide; none of them carries two different texts. Of the
remaining 15,528 essays, 794 have no ELL status and one is under 150 words.

For each prompt, in name order, a seeded shuffle (seed 20261129) takes up to 22
ELL essays. Each is paired with an unused non-ELL essay on the same prompt,
same grade first and nearest grade otherwise. That gives 301 pairs from 14
prompts (the "Phones and driving" prompt has no ELL status, and one prompt has
only 15 ELL essays). 299 pairs share a grade; two Distance learning pairs
pair grade 12 with grade 11, because only 11 non-ELL grade-12 essays exist for
that prompt. Matching is greedy in shuffled order; here both fallbacks are
forced by that shortage. Prompt, task and grade mix are therefore nearly identical across
arms. Writing quality and length are not:

| | ELL | Non-ELL |
|---|---:|---:|
| Essays | 301 | 301 |
| Text-dependent / independent task | 147 / 154 | 147 / 154 |
| Grades 6 / 8 / 9 / 10 / 11 / 12 | 15 / 132 / 22 / 91 / 28 / 13 | 15 / 132 / 22 / 91 / 30 / 11 |
| Mean essay score, `holistic_essay_score` (1 to 6) | 2.58 | 3.37 |
| Median words (whitespace) | 305 | 377 |
| Median detector-visible words | 292 | 362 |
| Essays with name masks | 40 | 52 |
| Essays with no-break spaces | 96 | 85 |

The arms are matched on prompt, task and grade, not on score or length. The
comparison is descriptive: it reports how these two samples differ. A
difference between arms can come from ELL status, from essay quality, or from
length, and this design does not separate them. Rates also describe this
capped prompt mix among essays with a recorded status, not ELL writing in
PERSUADE as a whole.

The existing human group is every other human unit in the corpus at this
revision: nine public-domain books, 25 maintainer blog posts, four RFCs, two
mailing-list messages and the HC3 and RAID human rows (379 documents, 961
paragraphs).

## Method

- Units come from `fp-measure.js` with its fixed detector options. Document
  units are whole essays, one per essay, so the pairing holds and the document
  tables lead. Paragraph units are 50 to 400 source tokens. Short paragraphs
  are common in these essays: 503 ELL and 452 non-ELL paragraphs fell below 50
  tokens, and eight ELL and six non-ELL essays contributed no paragraph at
  all. The paragraph arms are 838 and 1,066 units and are not matched.
- A unit counts as fired for a type when the detector reports at least one
  issue of that type in it.
- Each rate carries a 95% Wilson interval (the `wilson` function in
  `fp-measure.js`). The Wilson and Katz intervals are nominal: they treat
  units as independent, which paragraphs from one essay are not, and they
  ignore the pairing.
- The ELL / non-ELL rate ratio has a Katz log interval, given only when both
  arms have at least 5 firing units, as in the
  [#528 audit](../../fp-by-rule/2026-11-29/README.md). "ELL higher" means the
  whole interval is above 1, "ELL lower" below 1.
- At document level the pairs also get an exact two-sided McNemar test on the
  discordant pairs. At paragraph level a seeded bootstrap (2,000 draws)
  resamples matched pairs within each prompt, carrying both essays'
  paragraphs, so it keeps the pairing and the prompt mix. Draws with no firing
  in one arm are dropped, so the interval is conditional on both arms firing,
  and it is withheld if more than 2.5% of draws are dropped.
- Planned comparisons, which the author reports fixing before any PERSUADE
  unit was scored: the vocabulary tiers (`tier1`, `tier1-clarity`, `tier2`, `tier3`,
  `tier3-phrase`), `uniformity`, `low-ttr`, the hedge types (`hedge-stack`,
  `parenthetical-hedge`) and composite score at 3 and 5. The issue named
  `tier1`, `uniformity` and `low-ttr`; the brief for this work added the
  other tiers and the hedges, and the author added the score thresholds. The
  author reports fixing the list before scoring; no dated record of it
  predates the run. The rest are screening.
  Nothing is adjusted for multiple comparisons.
- The length bands below were added after the first tables were read.

## Preprocessing check

Kaggle masked names (`Generic_Name`, `STUDENT_NAME` and others) and left
no-break spaces in some essays. `artifact-check.js` scores every essay twice
at document level, once as stored and once with each mask replaced by a plain
name and each no-break space by a space. Of the 98 ELL and 101 non-ELL essays
that contain either, none changed firing state on any type. The positive
control (`--control`) replaces the masks with a Tier 1 phrase instead, and
changes `tier1` on 40 and 51 essays, so the check can detect a change.

## Results: document units (one per essay)

### Planned

| Type | ELL k/n · rate (95% CI) | Non-ELL k/n · rate (95% CI) | Existing human k/n · rate (95% CI) | ELL / non-ELL (Katz CI) | Pairs ELL-only / non-ELL-only, McNemar p | Reading |
|---|---|---|---|---|---|---|
| `tier1` | 5/301 · 1.7% (0.7–3.8) | 12/301 · 4.0% (2.3–6.8) | 31/379 · 8.2% (5.8–11.4) | 0.42 (0.15–1.17) | 4 / 11, p = 0.118 | CI spans 1 |
| `tier1-clarity` | 15/301 · 5.0% (3.0–8.1) | 24/301 · 8.0% (5.4–11.6) | 26/379 · 6.9% (4.7–9.9) | 0.63 (0.33–1.17) | 15 / 24, p = 0.200 | CI spans 1 |
| `tier2` | 0/301 · 0.0% (0.0–1.3) | 0/301 · 0.0% (0.0–1.3) | 1/379 · 0.3% (0.0–1.5) | n/a | 0 / 0 | unobserved |
| `tier3` | 0/301 · 0.0% (0.0–1.3) | 0/301 · 0.0% (0.0–1.3) | 0/379 · 0.0% (0.0–1.0) | n/a | 0 / 0 | unobserved |
| `tier3-phrase` | 0/301 · 0.0% (0.0–1.3) | 0/301 · 0.0% (0.0–1.3) | 1/379 · 0.3% (0.0–1.5) | n/a | 0 / 0 | unobserved |
| `uniformity` | 17/301 · 5.6% (3.6–8.9) | 27/301 · 9.0% (6.2–12.7) | 8/379 · 2.1% (1.1–4.1) | 0.63 (0.35–1.13) | 15 / 25, p = 0.154 | CI spans 1 |
| `low-ttr` | 15/301 · 5.0% (3.0–8.1) | 2/301 · 0.7% (0.2–2.4) | 0/379 · 0.0% (0.0–1.0) | 7.50, point only | 14 / 1, p = 0.001 | too few firings |
| `hedge-stack` | 5/301 · 1.7% (0.7–3.8) | 14/301 · 4.7% (2.8–7.7) | 3/379 · 0.8% (0.3–2.3) | 0.36 (0.13–0.98) | 5 / 14, p = 0.064 | ELL lower |
| `parenthetical-hedge` | 0/301 · 0.0% (0.0–1.3) | 0/301 · 0.0% (0.0–1.3) | 1/379 · 0.3% (0.0–1.5) | n/a | 0 / 0 | unobserved |
| score >= 3 | 23/301 · 7.6% (5.1–11.2) | 34/301 · 11.3% (8.2–15.4) | 24/379 · 6.3% (4.3–9.2) | 0.68 (0.41–1.12) | 19 / 30, p = 0.152 | CI spans 1 |
| score >= 5 | 3/301 · 1.0% (0.3–2.9) | 4/301 · 1.3% (0.5–3.4) | 5/379 · 1.3% (0.6–3.1) | 0.75, point only | 3 / 4, p = 1.000 | too few firings |

### Screening (types that fired on at least one PERSUADE essay)

| Type | ELL k/n · rate (95% CI) | Non-ELL k/n · rate (95% CI) | Existing human k/n · rate (95% CI) | ELL / non-ELL (Katz CI) | Pairs ELL-only / non-ELL-only, McNemar p | Reading |
|---|---|---|---|---|---|---|
| `transition` | 67/301 · 22.3% (17.9–27.3) | 77/301 · 25.6% (21.0–30.8) | 24/379 · 6.3% (4.3–9.2) | 0.87 (0.65–1.16) | 40 / 50, p = 0.343 | CI spans 1 |
| `cross-para-burstiness` | 20/301 · 6.6% (4.3–10.0) | 34/301 · 11.3% (8.2–15.4) | 0/379 · 0.0% (0.0–1.0) | 0.59 (0.35–0.998) | 16 / 30, p = 0.054 | ELL lower |
| `punct-distribution` | 9/301 · 3.0% (1.6–5.6) | 23/301 · 7.6% (5.1–11.2) | 0/379 · 0.0% (0.0–1.0) | 0.39 (0.18–0.83) | 8 / 22, p = 0.016 | ELL lower |
| `hollow-intensifier` | 9/301 · 3.0% (1.6–5.6) | 15/301 · 5.0% (3.0–8.1) | 13/379 · 3.4% (2.0–5.8) | 0.60 (0.27–1.35) | 9 / 15, p = 0.307 | CI spans 1 |
| `vague-attribution` | 6/301 · 2.0% (0.9–4.3) | 2/301 · 0.7% (0.2–2.4) | 1/379 · 0.3% (0.0–1.5) | 3.00, point only | 5 / 1, p = 0.219 | too few firings |
| `filler` | 4/301 · 1.3% (0.5–3.4) | 4/301 · 1.3% (0.5–3.4) | 9/379 · 2.4% (1.3–4.5) | 1.00, point only | 4 / 4, p = 1.000 | too few firings |
| `generic-conclusion` | 1/301 · 0.3% (0.1–1.9) | 1/301 · 0.3% (0.1–1.9) | 0/379 · 0.0% (0.0–1.0) | 1.00, point only | 1 / 1, p = 1.000 | too few firings |
| `speculative-opener` | 1/301 · 0.3% (0.1–1.9) | 0/301 · 0.0% (0.0–1.3) | 0/379 · 0.0% (0.0–1.0) | n/a | 1 / 0, p = 1.000 | ELL only |
| `em-dash` | 0/301 · 0.0% (0.0–1.3) | 1/301 · 0.3% (0.1–1.9) | 38/379 · 10.0% (7.4–13.5) | n/a | 0 / 1, p = 1.000 | non-ELL only |
| `template-phrase` | 0/301 · 0.0% (0.0–1.3) | 1/301 · 0.3% (0.1–1.9) | 0/379 · 0.0% (0.0–1.0) | n/a | 0 / 1, p = 1.000 | non-ELL only |
| `real-actual-inflation` | 0/301 · 0.0% (0.0–1.3) | 1/301 · 0.3% (0.1–1.9) | 0/379 · 0.0% (0.0–1.0) | n/a | 0 / 1, p = 1.000 | non-ELL only |
| `title-case-header` | 0/301 · 0.0% (0.0–1.3) | 1/301 · 0.3% (0.1–1.9) | 0/379 · 0.0% (0.0–1.0) | n/a | 0 / 1, p = 1.000 | non-ELL only |
| `negative-parallelism` | 0/301 · 0.0% (0.0–1.3) | 1/301 · 0.3% (0.1–1.9) | 0/379 · 0.0% (0.0–1.0) | n/a | 0 / 1, p = 1.000 | non-ELL only |
| `less-more-reframe` | 0/301 · 0.0% (0.0–1.3) | 1/301 · 0.3% (0.1–1.9) | 0/379 · 0.0% (0.0–1.0) | n/a | 0 / 1, p = 1.000 | non-ELL only |

### Length bands (post hoc)

Firing counts for the planned types that fired, by detector-visible words, as
ELL k/n · non-ELL k/n. ELL essays sit in the shortest band more often. The
bands describe the arms at similar lengths; they do not isolate length.

| Type | 0–299 words | 300–449 | 450+ |
|---|---|---|---|
| `tier1` | 3/156 · 4/105 | 2/95 · 3/90 | 0/50 · 5/106 |
| `tier1-clarity` | 7/156 · 2/105 | 4/95 · 7/90 | 4/50 · 15/106 |
| `uniformity` | 6/156 · 10/105 | 8/95 · 8/90 | 3/50 · 9/106 |
| `hedge-stack` | 1/156 · 2/105 | 2/95 · 4/90 | 2/50 · 8/106 |
| `low-ttr` | 6/156 · 1/105 | 7/95 · 1/90 | 2/50 · 0/106 |
| score >= 3 | 6/156 · 11/105 | 11/95 · 8/90 | 6/50 · 15/106 |
| score >= 5 | 1/156 · 1/105 | 1/95 · 1/90 | 1/50 · 2/106 |

`low-ttr` measures MATTR over 200-token windows and needs at least 200
tokens, so a shorter essay is less likely to be eligible, not more. Its ELL
count is higher than the non-ELL count in each band. The cells are small.

## Results: paragraph units

| Type | ELL k/n · rate (95% CI) | Non-ELL k/n · rate (95% CI) | Existing human k/n · rate (95% CI) | ELL / non-ELL (Katz CI) | Pair bootstrap | Reading |
|---|---|---|---|---|---|---|
| `tier1` | 5/838 · 0.6% (0.3–1.4) | 12/1066 · 1.1% (0.6–2.0) | 37/961 · 3.9% (2.8–5.3) | 0.53 (0.19–1.50) | 0.14–1.42 | CI spans 1 |
| `tier1-clarity` | 14/838 · 1.7% (1.0–2.8) | 25/1066 · 2.3% (1.6–3.4) | 35/961 · 3.6% (2.6–5.0) | 0.71 (0.37–1.36) | 0.33–1.41 | CI spans 1 |
| `tier2` | 0/838 · 0.0% (0.0–0.5) | 0/1066 · 0.0% (0.0–0.4) | 1/961 · 0.1% (0.0–0.6) | n/a | n/a | unobserved |
| `tier3` | 0/838 · 0.0% (0.0–0.5) | 0/1066 · 0.0% (0.0–0.4) | 1/961 · 0.1% (0.0–0.6) | n/a | n/a | unobserved |
| `tier3-phrase` | 0/838 · 0.0% (0.0–0.5) | 0/1066 · 0.0% (0.0–0.4) | 0/961 · 0.0% (0.0–0.4) | n/a | n/a | unobserved |
| `uniformity` | 55/838 · 6.6% (5.1–8.4) | 96/1066 · 9.0% (7.4–10.9) | 19/961 · 2.0% (1.3–3.1) | 0.73 (0.53–1.003) | 0.49–1.05 | CI spans 1 |
| `low-ttr` | 3/838 · 0.4% (0.1–1.0) | 1/1066 · 0.1% (0.0–0.5) | 0/961 · 0.0% (0.0–0.4) | 3.82, point only | n/a | too few firings |
| `hedge-stack` | 6/838 · 0.7% (0.3–1.6) | 15/1066 · 1.4% (0.9–2.3) | 3/961 · 0.3% (0.1–0.9) | 0.51 (0.20–1.31) | 0.12–1.43 | CI spans 1 |
| `parenthetical-hedge` | 0/838 · 0.0% (0.0–0.5) | 0/1066 · 0.0% (0.0–0.4) | 1/961 · 0.1% (0.0–0.6) | n/a | n/a | unobserved |
| score >= 3 | 79/838 · 9.4% (7.6–11.6) | 135/1066 · 12.7% (10.8–14.8) | 70/961 · 7.3% (5.8–9.1) | 0.74 (0.57–0.97) | 0.54–1.003 | ELL lower by Katz; bootstrap spans 1 |
| score >= 5 | 50/838 · 6.0% (4.6–7.8) | 67/1066 · 6.3% (5.0–7.9) | 30/961 · 3.1% (2.2–4.4) | 0.95 (0.67–1.35) | 0.64–1.40 | CI spans 1 |

Screening types at paragraph level are in `results.json`; none has an ELL /
non-ELL interval wholly above 1.

## What the numbers show

- `low-ttr` fired on 15 of 301 ELL essays (5.0%, 3.0–8.1) and 2 of 301
  non-ELL essays (0.7%, 0.2–2.4). In 14 pairs it fired on the ELL essay only
  and in 1 pair on the non-ELL essay only (McNemar p = 0.001). It fired on none
  of the 379 existing human documents. The non-ELL arm has fewer than 5
  firings, so under the rule set in advance the ratio gets no interval. Eleven
  of the 15 ELL firings come from two prompts, Distance learning (7) and
  Summer projects (4), both written in grades 10 to 12.
- No other planned type fired more often on ELL essays. `tier1`,
  `tier1-clarity`, `uniformity` and composite score at 3 had lower ELL point
  rates with intervals that span 1. `hedge-stack` was lower on ELL essays by
  the Katz interval (0.13–0.98) but not by the paired test (p = 0.064).
- At paragraph level, score >= 3 fired on 9.4% of ELL paragraphs and 12.7% of
  non-ELL paragraphs. The nominal Katz interval (0.57–0.97) is below 1; the
  pair bootstrap (0.54–1.003) is not.
- Both PERSUADE arms fire `transition`, `uniformity`, `cross-para-burstiness`
  and `punct-distribution` more often than the existing human group does.
  That is a comparison across registers, not across language status.

## Limits

- The ELL label is undefined beyond its name, and ELL status, lower essay
  scores and shorter essays come together here. This design cannot say which
  of them moves a rate.
- The PERSUADE corpus kept only essays of at least 150 words with at least 75%
  correctly spelled words. Essays below either bar are absent from both arms.
- One dataset, one school genre, 301 pairs. Wilson intervals on a 0.7% rate
  are wide, and the paragraph units are clustered within essays.
- Screening results and the length bands are unadjusted and were not planned.
- These essays now make up 602 of the 981 human documents in the corpus, so a
  pooled human rate from `fp-measure.js` at this revision is no longer
  comparable with earlier pooled rates.

## Reproduce

```sh
npm run corpus:fetch
npm run corpus:verify
node scripts/fp-measure.js --unit paragraph --dump-units P.jsonl --json > P.json
node scripts/fp-measure.js --unit document  --dump-units D.jsonl --json > D.json
node evals/l2-persuade/2026-11-29/compute.js --paragraph P.jsonl --paragraph-summary P.json \
  --document D.jsonl --document-summary D.json --out results.json
node evals/l2-persuade/2026-11-29/artifact-check.js
```

`compute.js` accepts dumps from any revision whose manifest, detector,
harness and preprocessor match the ones measured (LF or CRLF checkout), and
whose unit records hash to the pinned values. It rejects anything else.
