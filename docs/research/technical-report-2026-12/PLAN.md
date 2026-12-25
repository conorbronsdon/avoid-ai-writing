# Analysis plan: rule-level audit of the deterministic detector

Frozen on December 21, 2026, before any script in this folder was run. The
commit that adds this file is the freeze point. Later changes go in the
"Deviations" section at the end, with a date and a reason. The text above that
section does not change.

## What was already known

This plan is not blind, and no result from it should be called preregistered.
The authors had already seen:

- the published HAP-E rates and medians in
  [`../hape-2026-11/`](../hape-2026-11/README.md), without intervals;
- the published HAP-E score table in
  [`../score-range-70/`](../score-range-70/README.md), without intervals;
- the per-rule audit at v3.41.0 in
  [`evals/fp-by-rule/2026-11-29`](../../../evals/fp-by-rule/2026-11-29/README.md),
  with Wilson and Katz intervals and a row bootstrap;
- an unpublished run from December 12, 2026 that counted literal Tier 1A terms
  on HAP-E. It found that GPT-4o and GPT-4o mini use them far more often than
  the human text and that the two Llama 3 models use them somewhat more often.

So H2 and H4 below replicate a known result with separate code. These
quantities had not been computed when the plan was written: ratio intervals,
the detector's own `tier1` rate on the model classes (H1), the per-register cut
(H3), and intervals for the score table (H5).

## Fixed inputs

| Input | Identity |
|---|---|
| Repository revision | `6679e1b080239169b13b238ac6e9e43477754a2c` |
| `detector/patterns.js` | git blob `1cef532c240195a1cb832b52843228915f5029c0` |
| `scripts/fp-measure.js` | git blob `3dd520805fd4f87cea79315e7c12e5c618c4de4e` |
| `references/patterns.md` (Tier 1A table) | git blob `0d047716d16ffe5f17ad8f2d9213676d8647abb0` |
| `corpus/manifest.json` | git blob `9cfcdd87b547411e21bef512f1ff050f38cf7f45` |
| HAP-E | dataset revision `b514ff64988d9e322fd81c5d70d69a38e78491f5`, five Parquet files, 74,180,668 bytes, hashes in [`provenance-2026-11-03.json`](../hape-2026-11/provenance-2026-11-03.json) |

Git blob IDs are used because a Windows checkout and an LF checkout of the same
commit have different SHA-256 values. The detector is unchanged from `cbee1dd`,
the revision behind the published HAP-E score table. A detector change after
this point does not enter the report.

Detector options are the `fp-measure.js` defaults, `general` context and
`plain` source mode, except in study G, which uses the shipped gate settings.

## Terms

- **Human alert rate**: the share of human documents on which a rule fires.
  It is not called a false-positive rate. A finding on human prose may still be
  good editing advice, and nobody has judged these findings.
- **Ratio**: the machine rate divided by the human rate.
- **Tier 1A**: the 49 rows under "Tier 1A" in `references/patterns.md`.

## Study L: lift tables on the repository corpus

**Data.** The 36 sources in the v3.22.0 manifest: nine public-domain works, 25
maintainer posts, HC3 and RAID. The current manifest records the same hashes
for all 36. Nine later human-only seeds and the two PERSUADE sets are excluded.
They have no machine counterpart, so they cannot inform a ratio.

**Runs.** L1 uses the v3.22.0 detector and harness, to put intervals on the
table in `corpus/README.md`. L2 uses the fixed revision above on the same 36
sources. Both run at document and paragraph units.

**Metrics.** Per-type human and machine rates and their ratio; score rates at
3 and 5; ROC-AUC for the score, pooled and within HC3 and within RAID.

**Intervals.** Wilson for single rates. For ratios and AUCs, a stratified
cluster percentile bootstrap with 10,000 draws. Strata and clusters:

| Stratum | Cluster |
|---|---|
| HC3 | one question, carrying its human and its machine answer |
| RAID human, RAID machine | one row |
| Books and maintainer blog | one book, and all 25 maintainer posts together as one author |

The last stratum has ten clusters, so its contribution to an interval is
rough. The Katz interval is printed beside the bootstrap for comparison.

**Rule for small counts**, taken from the November audit: a ratio gets an
interval only when both classes have at least five firing units. Draws with a
zero in either class are dropped, and the interval is withheld if more than
2.5% of draws are dropped. A zero cell is reported as "human only" or "machine
only".

## Study G: gate calibration

Rebuild the 376-document calibration of October 15, 2026 at `2dc826f7`, which
had 38 sources. Report Wilson intervals for 100/376 and 5/376 and a cluster
bootstrap with the clusters above. If any source is missing, report only the
Wilson intervals on the published counts and say so.

## Study H: Tier 1A and the published tables on HAP-E

**Unit.** One document. **Cluster.** The normalized `doc_id` (the part before
`@`), which joins a human continuation to the four model continuations of the
same prompt. A bootstrap draw resamples the 8,290 IDs with replacement and
applies the same weights to all five classes. Author dependence between IDs is
not modeled.

- **H1, primary.** Share of documents with at least one detector `tier1`
  finding. Ratio for each of the four models.
- **H2, primary.** Tier 1A tokens per million whitespace-delimited words, all
  literal rows pooled. Ratio for each of the four models. This is the closest
  match to the inherited claim, which is about frequency.
- **H3.** H1 within each of the six registers.
- **H4.** Each literal row: rates, difference, and ratio when both classes have
  at least five occurrences.
- **H5.** Intervals for the published tables: the seven per-million rates; the
  sentence-length CV and TTR200 quantiles, shares and AUCs; the score AUCs, the
  rates at score 3 and above, and the share of pairs in which the model scores
  higher.
- **H6.** Human alert rate by register for every detector type.

**Literal matching.** Lowercase the text and collapse whitespace. Strip the
parenthetical qualifier from each row, split alternatives on " / ", and require
no word character on either side. Count distinct start positions per row. The
row "despite challenges… continues to thrive" is not contiguous and is excluded,
which leaves 48 rows. There is no stemming and no sense check, so "landscape"
counts scenery.

**Intervals.** Percentile bootstrap: 10,000 draws for counts, 2,000 for
quantiles and AUCs. Tables print 95% intervals. The verdicts on H1 and H2 use
98.75% intervals, which is Bonferroni across the four models. H3 to H6 are
pointwise and exploratory.

**Checks that must pass before any new number is read.** File sizes and hashes;
8,290 matched IDs per class; exact agreement with every published value in
`results-2026-11-03.json` and `results-hape.json`.

## What would count against the claims

| Claim | Counts against it |
|---|---|
| Tier 1A words appear more often in AI text | For any model, the H1 or H2 interval includes 1 or lies below it |
| The inherited 5–20x ratio | For any model, the H2 interval lies wholly outside 5–20. An interval that crosses 5 or 20 is "unresolved" |
| The Tier 1A pattern holds across registers | Any H3 interval includes 1 or lies below it |
| A given word belongs in Tier 1A on frequency grounds | Its H4 difference interval includes 0 or lies below it for two or more of the four models |
| `tier1` does not separate the classes in HC3 and RAID | The L2 `tier1` ratio interval excludes 1 |
| `uniformity` separates the classes | The L2 ratio interval includes 1, pooled or in HC3 or RAID, wherever the count rule allows an interval |
| `em-dash` leans human | The L2 ratio interval includes 1 or lies above it |
| The composite score does not separate the classes in the repository corpus | The L2 paragraph AUC interval excludes 0.5 |

Each result is reported whichever way it falls. A claim that fails here is
reported in the results section, not only in the limitations.

## Exclusions

No document is dropped after scoring. A document the detector declines to score
stops the HAP-E run. In study L it is excluded and counted, as `fp-measure.js`
already does. Project prose and detector fixtures are not used as evidence.

## Claims this report will not make

It makes no claim about who or what wrote a text, about whether an edit improves
a text, or about fairness to second-language writers. It does not extrapolate
from 2022–2024 models to current ones.

## Deviations

None at the freeze point.

December 21, 2026, after studies L and G ran. No metric, exclusion, interval
method or verdict rule changed.

- Two faults in `study-l.js` were fixed while running it on the real corpus. It
  passed the wrong option name for cached text, and it stopped on a source with
  no paragraph of 50 to 400 words. That source is now listed in the output.
- The authors saw the first study L results before the output files were
  written. The files come from a rerun with the same seeds, which gave identical
  values and added a count of units the detector declined.
- Study H now runs in three parts to shorten each run. The seeds are unchanged.
  It has not been run on HAP-E.

December 23, 2026, after the HAP-E files arrived. All five matched their pinned
sizes and hashes.

- Added, not planned: `study-h.js types`, which gives the human and model rates
  and the ratio for every detector type. At the fixed revision
  `corpus/README.md` says the signal is "structural, not lexical", and H1 alone
  cannot test that sentence. When this was added the authors had seen pooled
  Tier 1A literal counts and ratios on HAP-E from a separate recount, but no
  detector rate per type on the model classes. It is exploratory and has no
  verdict rule.
- The recount above was run before the check against the published HAP-E values,
  which the plan places first. It uses separate code, fed no result file, and
  changed nothing in the analysis scripts.
- The stop rule for declined documents fired. The detector declines two of the
  41,450 documents: `blog_0317` in GPT-4o mini and `blog_0329` in Llama 3 70B.
  Each is one line that opens with `>`, so the detector treats all of it as a
  quotation and finds fewer than ten words to score. Both are now kept and
  counted as score 0 with no finding, which is how the published score table
  counted them. Any other declined document still stops the run. The output
  gives H1 again with those two pairs left out.
- Added after seeing the `types` result: counts of non-ASCII characters, line
  breaks, em dashes and double hyphens in each class, and the human alert rate
  without the `em-dash` rule. The files are pure ASCII with no line breaks.
  Human dashes survive as `--`, which the rule counts, and the model text has
  no em dash at all. The files do not show whether the models' dashes were lost
  in conversion, so the HAP-E `em-dash` ratio is not reported as a finding.

December 24, 2026, after an independent review.

- The check against published HAP-E values covered the rates, quantiles, AUCs,
  pair shares and the rate at score 3, but not every published value. It left
  out the score maximum, percentiles and shares at 0 and above 15, the median
  length, the eligible counts, and the medians by register. `study-h.js` now
  checks those too. They all reproduce. This part of the check ran after the
  results were read, and no result changed.
- "What was already known" described the unpublished December 12 run too
  narrowly. Besides the literal Tier 1A counts, that run had measured the rate of
  each term in every class, the share of documents with any term, the human
  documents each detector rule fires on, by register, and difference intervals for
  the term rates, the seven published rates and the two medians. So the human half
  of H1 and H3, all of H6's counts, and the difference intervals under H4 and H5
  repeat known results. The ratios, the detector's rates on model text and the
  score intervals do not.
