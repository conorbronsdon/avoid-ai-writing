# Score range and ranking for #70

Measurements for the open #70 decision. They change no detector code, weights,
label bands, or `PROOF.md` figures.

- Detector revision: `cbee1dd` (`main`, 2026-12-21); `detector/patterns.js`
  sha256 `9c6926cbbb79507c…` (full hash in each results file).
- Options: `contextMode: 'general'`, `sourceMode: 'plain'`, the `fp-measure.js`
  defaults.
- Frozen output: `results-paragraph.json`, `results-document.json`,
  `results-hape.json`. The scripts print summary statistics only, and corpus
  text stays in the gitignored `corpus/cache/`.

## Data

**Repository corpus.** `npm run corpus:fetch`, then manifest hash
`c83da903…`. 22 of the 47 manifest documents fetched and verified. The 25
`cb-*` blog posts returned HTTP 403 from the cloud runner, so blog-register
human text is under-represented here. Machine text is HC3 (ChatGPT, December
2022) and RAID (GPT-2 through GPT-4, Llama 2 chat, Mistral, MPT, Cohere).

**HAP-E** at the revision and file hashes pinned in
[`../hape-2026-11/provenance-2026-11-03.json`](../hape-2026-11/provenance-2026-11-03.json).
Download and convert it as that folder's README describes. All five files
matched their recorded byte sizes, publisher SHA256, and converted-JSONL SHA256
for this run. It has 8,290 documents per class, with each model continuing the
same human text, so pairs share a prompt. Its limits are listed there too:
continuation rather than chat, 2024 models only, no Claude, and no docs or
marketing register.

## Repository corpus

| | paragraph | document |
|---|---|---|
| units, human / machine | 2,651 / 775 | 959 / 517 |
| max score, human / machine | 11 / 10 | 6 / 13 |
| score 0, human / machine | 82.1% / 75.5% | 62.4% / 46.4% |
| p99, human / machine | 6 / 10 | 5 / 9 |
| ROC-AUC, score | 0.534 | 0.622 |
| ROC-AUC, any finding fired (yes/no) | 0.533 | 0.579 |
| ROC-AUC, raw score / per 100 words | 0.537 / 0.534 | 0.597 / 0.640 |
| fitted category weights, 5-fold CV | 0.548 | 0.689 |
| same, plus a length feature | 0.635 | 0.734 |
| length alone | 0.383 | 0.365 |

No unit reaches a score of 15, so every unit is labelled "Clean" or "Minimal
AI signals". At paragraph length the whole scale ranks text about as well as
one bit, "did anything fire?". The fitted weights raised paragraph AUC from
0.534 to 0.548 in one five-fold split. Folds split units, so paragraphs
from one source can occur in both training and validation. These exploratory
estimates do not measure generalization to unseen sources. Length may help
because machine units in this corpus are shorter.
The limit is recall: 75.5% of machine paragraphs trigger nothing.

## HAP-E (documents)

| | human | GPT-4o | GPT-4o-mini | Llama 3 70B-I | Llama 3 8B-I |
|---|---|---|---|---|---|
| max score | 9 | 34 | 28 | 21 | 17 |
| score 0 | 71.9% | 10.1% | 11.4% | 40.8% | 44.0% |
| p50 / p90 / p99 | 0 / 2 / 3 | 5 / 12 / 19 | 4 / 14 / 21 | 1 / 5 / 9 | 1 / 4 / 8 |
| score above 15 | 0% | 3.96% | 6.56% | 0.04% | 0.01% |
| ROC-AUC, score | | **0.908** | 0.898 | 0.696 | 0.675 |
| ROC-AUC, any finding fired | | 0.809 | 0.802 | 0.655 | 0.640 |
| flag at ≥ 3 (above human p95): FPR / TPR | | 2.5% / **71.4%** | 2.5% / 70.3% | 2.5% / 28.6% | 2.5% / 24.3% |
| model scores above its own human twin | | 87.8% | 86.1% | 52.3% | 48.6% |

Each class contains 1,227 academic, 1,526 blog, 1,395 fiction, 1,322 news,
1,721 spoken and 1,099 TV/movie documents. See the pinned provenance for
counts and `results-hape.json` for the register breakdown. All AUCs here
describe these samples. We did not estimate confidence intervals, so small
differences should not be used to choose a model or a weighting scheme.

## What this means for the #70 options

1. **The engine separates 2024 GPT-4-family text; the labels hide it.** The
   score ranks GPT-4o well (AUC 0.91) and catches 71% at a 2.5% human
   false-positive rate. Yet 96% of GPT-4o documents score 15 or below and are
   labelled "Clean" or "Minimal AI signals". The two corpora differ in model mix,
   date and genre. This comparison cannot isolate their effects.
2. **Changing band edges leaves raw rankings intact.** A strictly increasing
   rescale also preserves order. Rounding can create ties. Changing category
   weights or the length divisor can reorder documents. For example, document
   AUC rose from 0.622 to 0.640 when we used raw points per 100 words.
3. **Use a separate threshold for each sample.** To exceed the human
   document p95, flag scores of at least 4 in the repository corpus and
   at least 3 in HAP-E. At 3, the human false-positive rates are 8% and
   2.5% respectively. Bands need a stated unit and register
   mix, because paragraph p95 is 4 and the two human corpora differ.
4. **Model family matters as much as the threshold.** Llama 3 Instruct output
   scores close to human. One "AI-likelihood" label will be wrong for one
   family or the other.

Suggested next step, still a decision: publish human-percentile bands per unit
from the provenance corpus, versioned with the corpus and detector revision,
and keep the raw score visible. Re-check against the post-2024 machine corpus
in #72 before choosing band wording.

## Reproduce

```bash
npm run corpus:fetch
node docs/research/score-range-70/score70.js paragraph
node docs/research/score-range-70/score70.js document
HAPE_DIR=/path/to/hape-jsonl node docs/research/score-range-70/score70-hape.js   # about 4 minutes
```

`HAPE_DIR` defaults to `corpus/cache/hape`. Results depend on which manifest
sources are reachable; compare `unavailableSources` and `n` with the frozen
files before comparing rates. Revision and local file hashes can differ across
checkouts. The frozen HAP-E run counted missing scores as zero without
logging how often this happened. It happened twice in 41,450 documents:
`blog_0317` in GPT-4o-mini and `blog_0329` in Llama 3 70B. Each is one line that
opens with `>`, so the detector masks it as a quotation. The script counts those
two as zero and stops on any other unscored document. The five-fold split
retains the original floating-point ordering for comparability. The two repository results originally stored
a null detector hash. We recovered the SHA-256 from the recorded Git revision
(LF line endings). The reconstruction check compares the documented length
formula with the detector output using the same issue weights. It cannot
independently validate those weights.
