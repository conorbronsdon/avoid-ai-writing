# Rule-level audit, December 2026

Working measurements for a technical report on the deterministic detector. The
[plan](PLAN.md) was committed before any script here ran. It was not blind, and
it says what the authors had already seen.

| Part | State on December 21, 2026 |
|---|---|
| Lift tables with intervals (study L) | Done |
| Gate calibration with intervals (study G) | Done |
| Tier 1A and the published HAP-E tables (study H) | Scripts written and tested on synthetic and HC3 text. Not run, because the HAP-E files are not on the measuring machine |
| Human corpus | [Inventory and candidates](HUMAN-CORPUS.md). Nothing added |

All tables: [TABLES.md](TABLES.md), generated from the JSON.

## What the intervals change

The corpus is the 36 sources of v3.22.0. Brackets are 95% intervals from a
bootstrap that keeps each HC3 question's two answers together and counts the 25
maintainer posts as one author.

| Claim | Fixed revision, documents | Verdict under the plan |
|---|---|---|
| `tier1` does not separate the classes | 0.94x (0.51–2.25) | Holds, weakly. The interval allows half as often or twice as often |
| `uniformity` separates the classes | 12.4x (6.9–33.4) pooled, 14.3x (7.4–46.0) in HC3 | Holds. RAID has only 2 human firings, so no ratio is given there |
| `em-dash` leans human | 0.16x (0.06–0.36) | Holds pooled. In RAID there are 3 human and 8 machine firings, too few to say |
| The composite score does not separate the classes | Paragraph AUC 0.552 (0.529–0.582); document AUC 0.681 (0.646–0.715) | **Fails.** The separation is weak. The cleanest evidence is within HC3, where both classes answer the same questions: paragraph AUC 0.574 (0.545–0.603). RAID paragraphs show none: 0.465 (0.392–0.535) |

At v3.22.0 the paragraph AUC was 0.502 (0.468–0.552), so "does not separate" was
right for that release at paragraph level and is no longer right. The document
AUC excluded 0.5 even then: 0.623 (0.574–0.668).

Two sentences in [`corpus/README.md`](../../../corpus/README.md) say more than
the data does:

- `uniformity` is best "by an order of magnitude". At v3.22.0 the ratio is 11.7x
  and the interval starts at 6.5x.
- `tier1` fires "slightly more often on human writing". The interval, 0.49 to
  2.23, does not settle the direction.

## Gate calibration

At `2dc826f7` the pattern gate rejects 100 of 376 human documents when any
finding fails the check: 26.6% (22.4–31.3 Wilson, 19.6–34.7 clustered). With up
to six findings allowed it rejects 5 of 376: 1.3% (0.6–3.1 Wilson, 0.0–2.8
clustered). Nobody has judged whether those findings are good editing advice, so
this is a human alert rate, not an error rate.

## Differences from the published v3.22.0 table

The rerun gives the same document rates, with these exceptions:

| Quantity | Published | Rerun |
|---|---:|---:|
| Paragraph AUC | 0.501 | 0.502 |
| Human paragraphs at score 3 or above | 16.6% | 16.3% |
| `hedge-stack`, human / machine documents | 0.0% / 1.0% | 0.5% / 0.8% |

The cause was not traced. None of them changes a verdict above.

## Limits

- The machine text is HC3 (ChatGPT, December 2022) and RAID (models up to GPT-4).
  It says nothing about current models.
- The pooled classes differ in source as well as in author type. At the fixed
  revision 299 of 373 human documents are HC3 answers, but 562 of 877 human
  paragraphs are from books and the maintainer's posts, which have no machine
  counterpart. Read the pooled paragraph figures with the HC3 ones beside them.
- Those books and posts form only ten clusters, so their share of an interval is
  rough.
- HC3 and RAID rows carry no author ID. Two rows by one person count as two.
- Rows other than the four in the claims table are exploratory and unadjusted.
- At the fixed revision the detector declined 14 documents and 18 paragraphs as
  too short. They are excluded and counted in the JSON.

## Reproduce

Node only. Each script checks its pinned inputs and refuses to overwrite an
output file, so give a new file name.

```sh
node scripts/corpus.js fetch    # in this checkout and in one of v3.22.0 and 2dc826f7
cd docs/research/technical-report-2026-12
node checks.test.js                                     # known-bad inputs must fail
node study-l.js v3.22.0 /path/to/v3.22.0 l1.json
node study-l.js fixed ../../.. l2.json
node study-g.js /path/to/2dc826f7 g.json                # compares with the October receipt
node tables.js > tables.md
```

Study H needs the five HAP-E files as JSONL in one directory, converted as in
[`../hape-2026-11`](../hape-2026-11/README.md):

```sh
export HAPE_DIR=/path/to/jsonl
for c in human gpt-4o gpt-4o-mini llama-3-70B-Instruct llama-3-8B-Instruct; do
  node study-h-extract.js "$c"
done
for p in primary terms published; do node study-h.js "$p" "h-$p.json"; done
```
