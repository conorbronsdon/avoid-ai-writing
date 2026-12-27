# Rule-level audit, December 2026

A research note dated December 24, 2026, on how often the deterministic
detector's rules fire on three public corpora. It is not an accuracy claim for
the detector. The [plan](PLAN.md) was committed before any script here ran. It
was not blind, and it says what the authors had already seen.

Two limits apply to every HAP-E result below:

- **Author diversity is unverified in every register.** HAP-E does not name
  authors. The intervals treat each matched document set as independent, so they
  are too narrow if a few people wrote many of the documents.
- **This is not an outside replication.** An earlier unpublished analysis by this
  project measured some of the same quantities, and the results agree. The
  scripts here were written with Claude, and the earlier analysis with Claude and
  Codex.

| Part | State on December 24, 2026 |
|---|---|
| Lift tables with intervals (study L) | Done |
| Gate calibration with intervals (study G) | Done |
| Tier 1A and the published HAP-E tables (study H) | Done. Every published value is reproduced. A separate Tier 1A recount and part of that check came out of the planned order ([deviations](PLAN.md#deviations)) |
| Human corpus | [Inventory and candidates](HUMAN-CORPUS.md). Nothing added |

Tables, generated from the JSON: [TABLES.md](TABLES.md) for studies L and G,
[TABLES-HAPE.md](TABLES-HAPE.md) for study H.

## Tier 1A on HAP-E

8,290 human documents, each matched to a continuation of the same prompt by four
2024 models. Ratios are model over human. Brackets are 95% intervals from a
bootstrap over matched document sets. The verdicts use 98.75% intervals, as
planned.

| Model | Documents with a `tier1` finding (human 8.1%) | Ratio | Tier 1A terms per million words (human 247.6) | Ratio | Against 5–20x |
|---|---:|---:|---:|---:|---|
| GPT-4o | 82.9% | 10.20x (9.52–10.98) | 5,233.0 | 21.14x (19.69–22.77) | Unresolved, crosses 20 |
| GPT-4o mini | 81.4% | 10.01x (9.34–10.78) | 4,993.5 | 20.17x (18.79–21.73) | Unresolved, crosses 20 |
| Llama 3 70B | 34.8% | 4.28x (3.98–4.62) | 1,381.1 | 5.58x (5.16–6.04) | Inside |
| Llama 3 8B | 29.5% | 3.63x (3.38–3.93) | 1,265.7 | 5.11x (4.72–5.55) | Unresolved, crosses 5 |

| Claim | Verdict under the plan |
|---|---|
| Tier 1A words appear more often in AI text | Holds for these four models. All eight intervals lie above 1 |
| The inherited 5–20x ratio | Not contradicted, and confirmed only for Llama 3 70B. The size depends on the model family: about 20x for the GPT-4o models and about 5x for Llama 3 |
| The pattern holds across registers | Holds in all 24 cells, from 2.27x (2.00–2.59) for Llama 3 8B in academic text to 18.15x (13.77–25.89) for GPT-4o in TV and film scripts. Human academic text has the highest alert rate, 18.7% |
| Each word belongs in Tier 1A on frequency grounds | **Fails for 14 of the 48 terms** |

The 14 terms fall in two groups:

- Six are too rare to judge, with at most six uses in any class: `hit
  differently`, `marking a pivotal moment`, `the future looks bright`,
  `learnings`, `thought leader`, `load-bearing`.
- Eight are more frequent in both GPT-4o models but not shown to be in either
  Llama model: `paradigm`, `pivotal`, `unpack`, `impactful`, `at its core`,
  `synergy`, `keen`, `embrace`. Llama 3 8B uses `embrace` less than people do:
  0.39x (0.21–0.64).

27 of the 48 terms are more frequent in all four models. Tier 1A now rests on
reader reaction rather than frequency, so none of this alone says a word should
leave the list.

## Public statements these results do not support

The statements are as they stood at the fixed revision, `6679e1b0`, and their
links go to it. This study did not edit those files. [Pull request
638](https://github.com/conorbronsdon/avoid-ai-writing/pull/638) later
corrected them on `main`: it limits the statements to the data behind them and
fixes the script.

| Statement at the fixed revision | What HAP-E shows |
|---|---|
| [`corpus/README.md`](https://github.com/conorbronsdon/avoid-ai-writing/blob/6679e1b080239169b13b238ac6e9e43477754a2c/corpus/README.md): "The signal that exists is structural, not lexical", and the structural detectors "are carrying the discriminative load" | Fits HC3 and RAID only. On HAP-E `tier1` fires on 82.9% of GPT-4o documents and `uniformity` on 6.5%. `uniformity` has the larger ratio, 53.9x (32.4–129.5), because it fired on 10 of 8,290 human documents, but it fires on few documents of any class |
| `corpus/README.md`: `filler` has a lift of 3.4x | The direction reverses. `filler` fires less often on all four models than on human text, from 0.55x (0.45–0.67) to 0.59x (0.49–0.71) |
| [`PROOF.md`](https://github.com/conorbronsdon/avoid-ai-writing/blob/6679e1b080239169b13b238ac6e9e43477754a2c/PROOF.md): no threshold on the score "buys a useful true-positive rate at a tolerable false-positive cost" | Written about HC3 and RAID, from the older paragraph table. The section on those corpora below shows weak separation there at the fixed revision. On HAP-E a score of 3 or more flags 71.4% of GPT-4o documents and 2.5% of human ones, as [`../score-range-70`](../score-range-70/README.md) already reported. For Llama 3 8B it flags 24.3% |
| `PROOF.md`: a rate on 2022–2024 assistant prose "is an upper bound on performance against current models" | Assumed, not measured. The score separates GPT-4o (2024) on HAP-E better than it separates HC3's ChatGPT (2022). The corpora differ, so this does not prove a trend, but it gives no support to an upper bound |
| `../score-range-70`: the HAP-E table can be rebuilt with `score70-hape.js` | At that revision the command stops with an error. The detector declines 2 of the 41,450 documents, and the script had been changed to stop on any. The table itself is right |
| [`references/patterns.md`](https://github.com/conorbronsdon/avoid-ai-writing/blob/6679e1b080239169b13b238ac6e9e43477754a2c/references/patterns.md): hyphen stacks at 32–43 per million in the models against 53.1 in human text | The counts are right. The lower rate is clear for the GPT-4o models only. For Llama 3 the intervals reach 1: 0.81x (0.65–1.00) and 0.81x (0.63–1.03) |

The catalog's other pooled HAP-E figures reproduce, and the intervals support
the direction stated. Stranded auxiliaries in all four models, and calibration
openers in Llama 3 8B, occur too rarely in the model text for a ratio interval.
Their difference intervals lie below zero. The sentence that sentence-length
variation is lower in all six registers has no interval here; its medians
reproduce.

## What HAP-E cannot show

The files are pure ASCII with no line breaks in any class. Human dashes survive
as `--`, which the `em-dash` rule counts. The model text has no em dash and
almost no `--`. Whether the models rarely used dashes or lost them in the
conversion to ASCII cannot be told from the files. This report therefore draws
nothing from the HAP-E `em-dash` ratio, 0.05x or lower. Rules that need line
breaks, lists, headings, curly quotes or emoji cannot fire either.

This also touches the human alert rate. A finding of some kind appears on 47.2%
of human documents, and on 28.2% when the `em-dash` rule is set aside.

## What the intervals change on HC3 and RAID

The corpus is the 36 sources of v3.22.0. The machine text is HC3 and RAID. The
human text is HC3 and RAID plus books and the maintainer's posts, so pooled
figures are not matched comparisons. Brackets are 95% intervals from a bootstrap
that keeps each HC3 question's two answers together and counts the 25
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

Two sentences in [`corpus/README.md`](https://github.com/conorbronsdon/avoid-ai-writing/blob/6679e1b080239169b13b238ac6e9e43477754a2c/corpus/README.md)
at the fixed revision say more than the data does. Pull request 638 replaced
both:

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

- The machine text is HC3 (ChatGPT, December 2022), RAID (models up to GPT-4) and
  HAP-E (four 2024 models). It says nothing about current models, and nothing
  about Claude or Gemini.
- HAP-E differs from HC3 and RAID in model, date, task and genre together. The
  gap between 0.94x and 10.20x for `tier1` cannot be put down to any one of them.
- HAP-E models continued a human text. That is not how most people prompt a
  model.
- Literal counts check no word sense, so `landscape` includes scenery.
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
output file, so give a new file name. Later commits change the detector and the
catalog, and the scripts then stop. Run them from a checkout of `6679e1b0` with
this folder copied into it.

```sh
node scripts/corpus.js fetch    # run in three checkouts: 6679e1b0, v3.22.0 and 2dc826f7
cd docs/research/technical-report-2026-12
node checks.test.js                                     # known-bad inputs must fail
node study-l.js v3.22.0 /path/to/v3.22.0 l1.json
node study-l.js fixed ../../.. l2.json
node study-g.js /path/to/2dc826f7 g.json                # compares with the October receipt
for x in l1:l1-v3.22.0 l2:l2-fixed g:g; do    # a rerun must match the committed results
  git diff --no-index --ignore-cr-at-eol "results-${x#*:}.json" "${x%%:*}.json" && echo "${x%%:*} matches"
done
```

`tables.js` renders the committed results, not a rerun: `node tables.js` prints
TABLES.md and `node tables.js hape` prints TABLES-HAPE.md.

Study H needs the five HAP-E files as JSONL in one directory, converted as in
[`../hape-2026-11`](../hape-2026-11/README.md):

```sh
export HAPE_DIR=/path/to/jsonl
for c in human gpt-4o gpt-4o-mini llama-3-70B-Instruct llama-3-8B-Instruct; do
  node study-h-extract.js "$c"
done
for p in primary terms published types; do
  node study-h.js "$p" "h-$p.json"
  git diff --no-index --ignore-cr-at-eol "results-h-$p.json" "h-$p.json" && echo "$p matches"
done
```
