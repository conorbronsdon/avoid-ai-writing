# Cross-section overlap pilot · December 12, 2026

**Decision for [#546](https://github.com/conorbronsdon/avoid-ai-writing/issues/546)** — keep the [opt-in inspection command](../../docs/repetition.md) separate from detector scoring. HC3 has no eligible machine documents. RAID has only three eligible human documents. Neither source supports a comparison under the repository's minimum cell size of 100. Only one eligible document had multiple headed sections, so almost all comparisons measure thirds.

## Observations

Documents reaching the exploratory five-word threshold for the first and last sections are shown below. Intervals are 95% Wilson intervals for each proportion.

| Source | Human | Machine |
|---|---:|---:|
| Available pool | 12/242 (5.0%, 2.9–8.5%) | 7/22 (31.8%, 16.4–52.7%) |
| HC3 | 0/22 | No qualifying rows |
| RAID | 0/3 | 7/22 |

The pooled ratio of 6.42 (Katz interval 2.82–14.62) mixes registers, eras and sources. All seven machine cases came from RAID. Six were GPT-2 outputs and one was MPT. This comparison cannot establish performance on current models or determine whether a particular writer wasted the reader's time. A short example in #546 restates a caching claim in fresh words. Even in a 400-word document, the five-word check misses that paraphrase. It also stays quiet on the example that adds a latency measurement. Both are regression fixtures.

## Method

- Hash-check each available source before parsing its rows. Of 46 manifest entries, 21 verified. All 25 archived maintainer blog entries were unavailable (HTTP 429). No unavailable source entered the denominators. The pool includes PERSUADE 2.0 school essays. See the [manifest](../../corpus/manifest.json) for citations, licenses, provenance and sampling.
- Exclude rows below 400 visible words (717 human, 508 machine). Compare each adjacent pair and the first/last pair. Two-section documents contribute one pair to each analysis. Compare within source classes under HC3 and RAID separately. The length filter applies to each document individually, so original question pairs can drop out unevenly.
- For n = 3, 4 and 5, take each section's set of lowercased consecutive n-word phrases, excluding phrases made solely of stopwords. A phrase cannot span a blank paragraph break. Divide the size of the intersection by the later set's size. Exclude empty denominators and pairs with recognized summary headings.
- Report the median, 90th percentile (nearest rank) and maximum of per-document maximum overlaps. A document clears the threshold when one eligible pair shares at least eight phrases covering at least 10% of the later set. Thresholds are exploratory and unadjusted across comparisons.
- Use the [November audit's](../fp-by-rule/2026-11-29/compute.js) document-level lift and Katz rules, with no continuity correction and at least five hits per class for an interval. A `thin` cell precludes claims even when the interval excludes one. [Results](results.json) contain aggregates and source hashes only.

## Reproduction

From the repository root, populate the ignored cache with `npm run corpus:fetch` if needed. The pilot only reads cached or local sources and fails on a hash mismatch or missing HC3 or RAID data. It reports other unavailable sources. Check the verified source list before comparing runs because archive availability changes.

```bash
node scripts/repetition-pilot.js > /tmp/repetition-results.json
diff -u evals/repetition/results.json /tmp/repetition-results.json
node scripts/repetition.test.js
```
