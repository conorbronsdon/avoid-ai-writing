# Generated tables

Written by `node tables.js`. Do not edit. Method and reading: [README.md](README.md).

## v3.22.0 (study L1), document units, pooled

374 human, 530 machine. Score ROC-AUC 0.623 (0.574–0.668).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `acknowledgment-loop` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `chatbot` | 0 · 0.0% (0.0%–1.0%) | 6 · 1.1% (0.5%–2.5%) | machine only |  |  |
| `confidence-calibration` | 5 · 1.3% (0.6%–3.1%) | 0 · 0.0% (0.0%–0.7%) | human only |  |  |
| `em-dash` | 37 · 9.9% (7.3%–13.3%) | 10 · 1.9% (1.0%–3.4%) | 0.19x | 0.08–0.41 | 0.10–0.38 |
| `false-concession` | 0 · 0.0% (0.0%–1.0%) | 2 · 0.4% (0.1%–1.4%) | machine only |  |  |
| `filler` | 9 · 2.4% (1.3%–4.5%) | 44 · 8.3% (6.2%–11.0%) | 3.45x | 1.86–8.56 | 1.71–6.98 |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–1.0%) | 8 · 1.5% (0.8%–2.9%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `hedge-stack` | 2 · 0.5% (0.1%–1.9%) | 4 · 0.8% (0.3%–1.9%) | too few firings |  |  |
| `hollow-intensifier` | 12 · 3.2% (1.8%–5.5%) | 13 · 2.5% (1.4%–4.2%) | 0.76x | 0.35–1.60 | 0.35–1.66 |
| `lingering-attention` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `low-ttr` | 24 · 6.4% (4.3%–9.4%) | 52 · 9.8% (7.6%–12.6%) | 1.53x | 1.02–2.48 | 0.96–2.44 |
| `normalization-flag` | 3 · 0.8% (0.3%–2.3%) | 0 · 0.0% (0.0%–0.7%) | human only |  |  |
| `parenthetical-hedge` | 1 · 0.3% (0.1%–1.5%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `smart-punct-signature` | 13 · 3.5% (2.0%–5.9%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `speculative-opener` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `tier1` | 30 · 8.0% (5.7%–11.2%) | 39 · 7.4% (5.4%–9.9%) | 0.92x | 0.49–2.23 | 0.58–1.45 |
| `tier1-clarity` | 32 · 8.6% (6.1%–11.8%) | 57 · 10.8% (8.4%–13.7%) | 1.26x | 0.84–2.01 | 0.83–1.90 |
| `tier2` | 7 · 1.9% (0.9%–3.8%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `tier3-phrase` | 1 · 0.3% (0.1%–1.5%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `transition` | 22 · 5.9% (3.9%–8.8%) | 29 · 5.5% (3.8%–7.8%) | 0.93x | 0.52–1.93 | 0.54–1.59 |
| `uniformity` | 8 · 2.1% (1.1%–4.2%) | 133 · 25.1% (21.6%–29.0%) | 11.73x | 6.46–31.76 | 5.82–23.65 |
| `vague-attribution` | 1 · 0.3% (0.1%–1.5%) | 0 · 0.0% (0.0%–0.7%) | human only |  |  |
| `score>=3` | 48 · 12.8% (9.8%–16.6%) | 147 · 27.7% (24.1%–31.7%) | 2.16x | 1.45–3.62 | 1.60–2.91 |
| `score>=5` | 13 · 3.5% (2.0%–5.9%) | 41 · 7.7% (5.8%–10.3%) | 2.23x | 1.18–6.60 | 1.21–4.09 |

## v3.22.0 (study L1), document units, hc3

300 human, 300 machine. Score ROC-AUC 0.654 (0.618–0.689).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `acknowledgment-loop` | 0 · 0.0% (0.0%–1.3%) | 1 · 0.3% (0.1%–1.9%) | machine only |  |  |
| `chatbot` | 0 · 0.0% (0.0%–1.3%) | 6 · 2.0% (0.9%–4.3%) | machine only |  |  |
| `confidence-calibration` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `em-dash` | 17 · 5.7% (3.6%–8.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `false-concession` | 0 · 0.0% (0.0%–1.3%) | 1 · 0.3% (0.1%–1.9%) | machine only |  |  |
| `filler` | 6 · 2.0% (0.9%–4.3%) | 39 · 13.0% (9.7%–17.3%) | 6.50x | 3.22–22.00 | 2.79–15.12 |
| `hedge-stack` | 0 · 0.0% (0.0%–1.3%) | 4 · 1.3% (0.5%–3.4%) | machine only |  |  |
| `hollow-intensifier` | 3 · 1.0% (0.3%–2.9%) | 3 · 1.0% (0.3%–2.9%) | too few firings |  |  |
| `low-ttr` | 9 · 3.0% (1.6%–5.6%) | 15 · 5.0% (3.0%–8.1%) | 1.67x | 0.80–4.25 | 0.74–3.75 |
| `normalization-flag` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `parenthetical-hedge` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `tier1` | 6 · 2.0% (0.9%–4.3%) | 4 · 1.3% (0.5%–3.4%) | too few firings |  |  |
| `tier1-clarity` | 15 · 5.0% (3.0%–8.1%) | 31 · 10.3% (7.4%–14.3%) | 2.07x | 1.20–3.90 | 1.14–3.75 |
| `transition` | 10 · 3.3% (1.8%–6.0%) | 14 · 4.7% (2.8%–7.7%) | 1.40x | 0.64–3.40 | 0.63–3.10 |
| `uniformity` | 6 · 2.0% (0.9%–4.3%) | 86 · 28.7% (23.8%–34.0%) | 14.33x | 7.40–46.50 | 6.36–32.28 |
| `score>=3` | 21 · 7.0% (4.6%–10.5%) | 76 · 25.3% (20.7%–30.6%) | 3.62x | 2.41–6.07 | 2.29–5.71 |
| `score>=5` | 6 · 2.0% (0.9%–4.3%) | 19 · 6.3% (4.1%–9.7%) | 3.17x | 1.38–11.00 | 1.28–7.82 |

## v3.22.0 (study L1), document units, raid

40 human, 230 machine. Score ROC-AUC 0.599 (0.514–0.680).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `em-dash` | 3 · 7.5% (2.6%–19.9%) | 10 · 4.3% (2.4%–7.8%) | too few firings |  |  |
| `false-concession` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `filler` | 2 · 5.0% (1.4%–16.5%) | 5 · 2.2% (0.9%–5.0%) | too few firings |  |  |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–8.8%) | 8 · 3.5% (1.8%–6.7%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `hollow-intensifier` | 2 · 5.0% (1.4%–16.5%) | 10 · 4.3% (2.4%–7.8%) | too few firings |  |  |
| `lingering-attention` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–8.8%) | 37 · 16.1% (11.9%–21.4%) | machine only |  |  |
| `parenthetical-hedge` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `smart-punct-signature` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `speculative-opener` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `tier1` | 6 · 15.0% (7.1%–29.1%) | 35 · 15.2% (11.2%–20.4%) | 1.01x | 0.52–3.13 | 0.46–2.25 |
| `tier1-clarity` | 4 · 10.0% (4.0%–23.1%) | 26 · 11.3% (7.8%–16.1%) | too few firings |  |  |
| `tier2` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `tier3-phrase` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.4% (0.1%–2.4%) | machine only |  |  |
| `transition` | 1 · 2.5% (0.4%–12.9%) | 15 · 6.5% (4.0%–10.5%) | too few firings |  |  |
| `uniformity` | 2 · 5.0% (1.4%–16.5%) | 47 · 20.4% (15.7%–26.1%) | too few firings |  |  |
| `score>=3` | 7 · 17.5% (8.8%–31.9%) | 71 · 30.9% (25.3%–37.1%) | 1.76x | 1.00–4.87 | 0.88–3.55 |
| `score>=5` | 0 · 0.0% (0.0%–8.8%) | 22 · 9.6% (6.4%–14.1%) | machine only |  |  |

## v3.22.0 (study L1), paragraph units, pooled

875 human, 779 machine. Score ROC-AUC 0.502 (0.468–0.552).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `acknowledgment-loop` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `chatbot` | 0 · 0.0% (0.0%–0.4%) | 6 · 0.8% (0.4%–1.7%) | machine only |  |  |
| `confidence-calibration` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `em-dash` | 120 · 13.7% (11.6%–16.2%) | 12 · 1.5% (0.9%–2.7%) | 0.11x | 0.05–0.24 | 0.06–0.20 |
| `false-concession` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `filler` | 8 · 0.9% (0.5%–1.8%) | 44 · 5.7% (4.2%–7.5%) | 6.18x | 2.72–18.09 | 2.93–13.04 |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–0.4%) | 3 · 0.4% (0.1%–1.1%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `hedge-stack` | 2 · 0.2% (0.1%–0.8%) | 4 · 0.5% (0.2%–1.3%) | too few firings |  |  |
| `hollow-intensifier` | 13 · 1.5% (0.9%–2.5%) | 10 · 1.3% (0.7%–2.4%) | 0.86x | 0.33–1.93 | 0.38–1.96 |
| `lingering-attention` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `low-ttr` | 1 · 0.1% (0.0%–0.6%) | 20 · 2.6% (1.7%–3.9%) | too few firings |  |  |
| `normalization-flag` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `parenthetical-hedge` | 1 · 0.1% (0.0%–0.6%) | 1 · 0.1% (0.0%–0.7%) | too few firings |  |  |
| `smart-punct-signature` | 6 · 0.7% (0.3%–1.5%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `tier1` | 36 · 4.1% (3.0%–5.6%) | 30 · 3.9% (2.7%–5.4%) | 0.94x | 0.50–3.18 | 0.58–1.50 |
| `tier1-clarity` | 37 · 4.2% (3.1%–5.8%) | 50 · 6.4% (4.9%–8.4%) | 1.52x | 0.97–2.36 | 1.00–2.30 |
| `tier2` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `tier3` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `transition` | 24 · 2.7% (1.8%–4.0%) | 22 · 2.8% (1.9%–4.2%) | 1.03x | 0.58–2.35 | 0.58–1.82 |
| `uniformity` | 17 · 1.9% (1.2%–3.1%) | 62 · 8.0% (6.3%–10.1%) | 4.10x | 2.63–8.29 | 2.42–6.95 |
| `vague-attribution` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `score>=3` | 143 · 16.3% (14.0%–18.9%) | 127 · 16.3% (13.9%–19.1%) | 1.00x | 0.69–2.19 | 0.80–1.24 |
| `score>=5` | 37 · 4.2% (3.1%–5.8%) | 56 · 7.2% (5.6%–9.2%) | 1.70x | 0.93–8.62 | 1.14–2.55 |

## v3.22.0 (study L1), paragraph units, hc3

278 human, 406 machine. Score ROC-AUC 0.554 (0.522–0.587).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `acknowledgment-loop` | 0 · 0.0% (0.0%–1.4%) | 1 · 0.3% (0.0%–1.4%) | machine only |  |  |
| `chatbot` | 0 · 0.0% (0.0%–1.4%) | 6 · 1.5% (0.7%–3.2%) | machine only |  |  |
| `confidence-calibration` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `em-dash` | 13 · 4.7% (2.8%–7.8%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `false-concession` | 0 · 0.0% (0.0%–1.4%) | 1 · 0.3% (0.0%–1.4%) | machine only |  |  |
| `filler` | 5 · 1.8% (0.8%–4.1%) | 38 · 9.4% (6.9%–12.6%) | 5.20x | 2.44–22.98 | 2.07–13.06 |
| `hedge-stack` | 0 · 0.0% (0.0%–1.4%) | 4 · 1.0% (0.4%–2.5%) | machine only |  |  |
| `hollow-intensifier` | 2 · 0.7% (0.2%–2.6%) | 3 · 0.7% (0.3%–2.1%) | too few firings |  |  |
| `low-ttr` | 1 · 0.4% (0.1%–2.0%) | 12 · 3.0% (1.7%–5.1%) | too few firings |  |  |
| `normalization-flag` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `parenthetical-hedge` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `tier1` | 4 · 1.4% (0.6%–3.6%) | 4 · 1.0% (0.4%–2.5%) | too few firings |  |  |
| `tier1-clarity` | 12 · 4.3% (2.5%–7.4%) | 29 · 7.1% (5.0%–10.1%) | 1.66x | 0.94–3.43 | 0.86–3.19 |
| `transition` | 7 · 2.5% (1.2%–5.1%) | 11 · 2.7% (1.5%–4.8%) | 1.08x | 0.43–3.35 | 0.42–2.74 |
| `uniformity` | 6 · 2.2% (1.0%–4.6%) | 45 · 11.1% (8.4%–14.5%) | 5.13x | 2.54–16.95 | 2.22–11.87 |
| `score>=3` | 19 · 6.8% (4.4%–10.4%) | 60 · 14.8% (11.7%–18.6%) | 2.16x | 1.39–3.76 | 1.32–3.54 |
| `score>=5` | 5 · 1.8% (0.8%–4.1%) | 17 · 4.2% (2.6%–6.6%) | 2.33x | 0.95–10.21 | 0.87–6.24 |

## v3.22.0 (study L1), paragraph units, raid

37 human, 373 machine. Score ROC-AUC 0.452 (0.374–0.527).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `em-dash` | 3 · 8.1% (2.8%–21.3%) | 12 · 3.2% (1.8%–5.5%) | too few firings |  |  |
| `filler` | 2 · 5.4% (1.5%–17.7%) | 6 · 1.6% (0.7%–3.5%) | too few firings |  |  |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–9.4%) | 3 · 0.8% (0.3%–2.3%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `hollow-intensifier` | 2 · 5.4% (1.5%–17.7%) | 7 · 1.9% (0.9%–3.8%) | too few firings |  |  |
| `lingering-attention` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–9.4%) | 8 · 2.1% (1.1%–4.2%) | machine only |  |  |
| `parenthetical-hedge` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `tier1` | 5 · 13.5% (5.9%–28.0%) | 26 · 7.0% (4.8%–10.0%) | 0.52x | 0.23–1.94 | 0.21–1.26 |
| `tier1-clarity` | 4 · 10.8% (4.3%–24.7%) | 21 · 5.6% (3.7%–8.5%) | too few firings |  |  |
| `transition` | 1 · 2.7% (0.5%–13.8%) | 11 · 2.9% (1.7%–5.2%) | too few firings |  |  |
| `uniformity` | 2 · 5.4% (1.5%–17.7%) | 17 · 4.6% (2.9%–7.2%) | too few firings |  |  |
| `score>=3` | 7 · 18.9% (9.5%–34.2%) | 67 · 18.0% (14.4%–22.2%) | 0.95x | 0.52–2.42 | 0.47–1.92 |
| `score>=5` | 0 · 0.0% (0.0%–9.4%) | 39 · 10.5% (7.7%–14.0%) | machine only |  |  |

## fixed revision (study L2), document units, pooled

373 human, 517 machine. Score ROC-AUC 0.681 (0.646–0.715).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `bullet-np-list` | 0 · 0.0% (0.0%–1.0%) | 9 · 1.7% (0.9%–3.3%) | machine only |  |  |
| `chatbot` | 0 · 0.0% (0.0%–1.0%) | 6 · 1.2% (0.5%–2.5%) | machine only |  |  |
| `confidence-calibration` | 5 · 1.3% (0.6%–3.1%) | 0 · 0.0% (0.0%–0.7%) | human only |  |  |
| `cross-para-burstiness` | 0 · 0.0% (0.0%–1.0%) | 11 · 2.1% (1.2%–3.8%) | machine only |  |  |
| `dev-blog-boilerplate` | 1 · 0.3% (0.1%–1.5%) | 0 · 0.0% (0.0%–0.7%) | human only |  |  |
| `em-dash` | 37 · 9.9% (7.3%–13.4%) | 8 · 1.6% (0.8%–3.0%) | 0.16x | 0.06–0.36 | 0.07–0.33 |
| `filler` | 9 · 2.4% (1.3%–4.5%) | 44 · 8.5% (6.4%–11.2%) | 3.53x | 1.89–8.96 | 1.74–7.13 |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–1.0%) | 6 · 1.2% (0.5%–2.5%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `hedge-stack` | 2 · 0.5% (0.1%–1.9%) | 4 · 0.8% (0.3%–2.0%) | too few firings |  |  |
| `hollow-intensifier` | 12 · 3.2% (1.8%–5.5%) | 13 · 2.5% (1.5%–4.3%) | 0.78x | 0.36–1.62 | 0.36–1.69 |
| `lingering-attention` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–1.0%) | 26 · 5.0% (3.5%–7.3%) | machine only |  |  |
| `parenthetical-hedge` | 1 · 0.3% (0.1%–1.5%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `punct-distribution` | 0 · 0.0% (0.0%–1.0%) | 24 · 4.6% (3.1%–6.8%) | machine only |  |  |
| `smart-punct-signature` | 13 · 3.5% (2.1%–5.9%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `speculative-opener` | 0 · 0.0% (0.0%–1.0%) | 1 · 0.2% (0.0%–1.1%) | machine only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–1.0%) | 2 · 0.4% (0.1%–1.4%) | machine only |  |  |
| `tier1` | 30 · 8.0% (5.7%–11.3%) | 39 · 7.5% (5.6%–10.2%) | 0.94x | 0.51–2.25 | 0.59–1.48 |
| `tier1-clarity` | 23 · 6.2% (4.1%–9.1%) | 40 · 7.7% (5.7%–10.4%) | 1.25x | 0.75–2.41 | 0.77–2.06 |
| `tier2` | 3 · 0.8% (0.3%–2.3%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `tier3-phrase` | 1 · 0.3% (0.1%–1.5%) | 1 · 0.2% (0.0%–1.1%) | too few firings |  |  |
| `title-case-header` | 0 · 0.0% (0.0%–1.0%) | 3 · 0.6% (0.2%–1.7%) | machine only |  |  |
| `trailing-significance-participle` | 0 · 0.0% (0.0%–1.0%) | 2 · 0.4% (0.1%–1.4%) | machine only |  |  |
| `transition` | 22 · 5.9% (3.9%–8.8%) | 29 · 5.6% (3.9%–7.9%) | 0.95x | 0.53–1.98 | 0.56–1.63 |
| `uniformity` | 8 · 2.1% (1.1%–4.2%) | 137 · 26.5% (22.9%–30.5%) | 12.36x | 6.87–33.44 | 6.13–24.89 |
| `unnecessary-hyphenation` | 0 · 0.0% (0.0%–1.0%) | 2 · 0.4% (0.1%–1.4%) | machine only |  |  |
| `vague-attribution` | 1 · 0.3% (0.1%–1.5%) | 0 · 0.0% (0.0%–0.7%) | human only |  |  |
| `score>=3` | 25 · 6.7% (4.6%–9.7%) | 160 · 30.9% (27.1%–35.1%) | 4.62x | 3.14–8.17 | 3.10–6.89 |
| `score>=5` | 4 · 1.1% (0.4%–2.7%) | 54 · 10.4% (8.1%–13.4%) | too few firings |  |  |

## fixed revision (study L2), document units, hc3

299 human, 300 machine. Score ROC-AUC 0.686 (0.653–0.719).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `chatbot` | 0 · 0.0% (0.0%–1.3%) | 6 · 2.0% (0.9%–4.3%) | machine only |  |  |
| `confidence-calibration` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `dev-blog-boilerplate` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `em-dash` | 17 · 5.7% (3.6%–8.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `filler` | 6 · 2.0% (0.9%–4.3%) | 39 · 13.0% (9.7%–17.3%) | 6.48x | 3.21–21.93 | 2.78–15.07 |
| `hedge-stack` | 0 · 0.0% (0.0%–1.3%) | 4 · 1.3% (0.5%–3.4%) | machine only |  |  |
| `hollow-intensifier` | 3 · 1.0% (0.3%–2.9%) | 3 · 1.0% (0.3%–2.9%) | too few firings |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–1.3%) | 5 · 1.7% (0.7%–3.8%) | machine only |  |  |
| `parenthetical-hedge` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `punct-distribution` | 0 · 0.0% (0.0%–1.3%) | 2 · 0.7% (0.2%–2.4%) | machine only |  |  |
| `tier1` | 6 · 2.0% (0.9%–4.3%) | 4 · 1.3% (0.5%–3.4%) | too few firings |  |  |
| `tier1-clarity` | 8 · 2.7% (1.4%–5.2%) | 22 · 7.3% (4.9%–10.8%) | 2.74x | 1.32–7.47 | 1.24–6.06 |
| `tier2` | 1 · 0.3% (0.1%–1.9%) | 0 · 0.0% (0.0%–1.3%) | human only |  |  |
| `transition` | 10 · 3.3% (1.8%–6.0%) | 14 · 4.7% (2.8%–7.7%) | 1.40x | 0.64–3.39 | 0.63–3.09 |
| `uniformity` | 6 · 2.0% (0.9%–4.3%) | 86 · 28.7% (23.8%–34.0%) | 14.29x | 7.37–46.00 | 6.34–32.18 |
| `unnecessary-hyphenation` | 0 · 0.0% (0.0%–1.3%) | 1 · 0.3% (0.1%–1.9%) | machine only |  |  |
| `score>=3` | 12 · 4.0% (2.3%–6.9%) | 73 · 24.3% (19.8%–29.5%) | 6.06x | 3.63–12.67 | 3.36–10.93 |
| `score>=5` | 3 · 1.0% (0.3%–2.9%) | 17 · 5.7% (3.6%–8.9%) | too few firings |  |  |

## fixed revision (study L2), document units, raid

40 human, 217 machine. Score ROC-AUC 0.679 (0.609–0.744).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `bullet-np-list` | 0 · 0.0% (0.0%–8.8%) | 9 · 4.2% (2.2%–7.7%) | machine only |  |  |
| `cross-para-burstiness` | 0 · 0.0% (0.0%–8.8%) | 11 · 5.1% (2.9%–8.8%) | machine only |  |  |
| `em-dash` | 3 · 7.5% (2.6%–19.9%) | 8 · 3.7% (1.9%–7.1%) | too few firings |  |  |
| `filler` | 2 · 5.0% (1.4%–16.5%) | 5 · 2.3% (1.0%–5.3%) | too few firings |  |  |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–8.8%) | 6 · 2.8% (1.3%–5.9%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `hollow-intensifier` | 2 · 5.0% (1.4%–16.5%) | 10 · 4.6% (2.5%–8.3%) | too few firings |  |  |
| `lingering-attention` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–8.8%) | 21 · 9.7% (6.4%–14.3%) | machine only |  |  |
| `parenthetical-hedge` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `punct-distribution` | 0 · 0.0% (0.0%–8.8%) | 22 · 10.1% (6.8%–14.9%) | machine only |  |  |
| `smart-punct-signature` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `speculative-opener` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–8.8%) | 2 · 0.9% (0.3%–3.3%) | machine only |  |  |
| `tier1` | 6 · 15.0% (7.1%–29.1%) | 35 · 16.1% (11.8%–21.6%) | 1.07x | 0.55–3.23 | 0.48–2.39 |
| `tier1-clarity` | 2 · 5.0% (1.4%–16.5%) | 18 · 8.3% (5.3%–12.7%) | too few firings |  |  |
| `tier2` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `tier3-phrase` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `title-case-header` | 0 · 0.0% (0.0%–8.8%) | 3 · 1.4% (0.5%–4.0%) | machine only |  |  |
| `trailing-significance-participle` | 0 · 0.0% (0.0%–8.8%) | 2 · 0.9% (0.3%–3.3%) | machine only |  |  |
| `transition` | 1 · 2.5% (0.4%–12.9%) | 15 · 6.9% (4.2%–11.1%) | too few firings |  |  |
| `uniformity` | 2 · 5.0% (1.4%–16.5%) | 51 · 23.5% (18.4%–29.6%) | too few firings |  |  |
| `unnecessary-hyphenation` | 0 · 0.0% (0.0%–8.8%) | 1 · 0.5% (0.1%–2.6%) | machine only |  |  |
| `score>=3` | 3 · 7.5% (2.6%–19.9%) | 87 · 40.1% (33.8%–46.7%) | too few firings |  |  |
| `score>=5` | 0 · 0.0% (0.0%–8.8%) | 37 · 17.1% (12.6%–22.6%) | machine only |  |  |

## fixed revision (study L2), paragraph units, pooled

877 human, 775 machine. Score ROC-AUC 0.552 (0.529–0.582).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `bullet-np-list` | 0 · 0.0% (0.0%–0.4%) | 7 · 0.9% (0.4%–1.8%) | machine only |  |  |
| `chatbot` | 0 · 0.0% (0.0%–0.4%) | 6 · 0.8% (0.4%–1.7%) | machine only |  |  |
| `confidence-calibration` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `dev-blog-boilerplate` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `em-dash` | 120 · 13.7% (11.6%–16.1%) | 10 · 1.3% (0.7%–2.4%) | 0.09x | 0.03–0.22 | 0.05–0.18 |
| `filler` | 8 · 0.9% (0.5%–1.8%) | 44 · 5.7% (4.3%–7.5%) | 6.22x | 2.75–18.13 | 2.95–13.14 |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–0.4%) | 2 · 0.3% (0.1%–0.9%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `hedge-stack` | 2 · 0.2% (0.1%–0.8%) | 4 · 0.5% (0.2%–1.3%) | too few firings |  |  |
| `hollow-intensifier` | 13 · 1.5% (0.9%–2.5%) | 10 · 1.3% (0.7%–2.4%) | 0.87x | 0.33–1.90 | 0.38–1.97 |
| `lingering-attention` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–0.4%) | 10 · 1.3% (0.7%–2.4%) | machine only |  |  |
| `parenthetical-hedge` | 1 · 0.1% (0.0%–0.6%) | 1 · 0.1% (0.0%–0.7%) | too few firings |  |  |
| `smart-punct-signature` | 6 · 0.7% (0.3%–1.5%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–0.4%) | 2 · 0.3% (0.1%–0.9%) | machine only |  |  |
| `tier1` | 36 · 4.1% (3.0%–5.6%) | 30 · 3.9% (2.7%–5.5%) | 0.94x | 0.50–3.25 | 0.59–1.52 |
| `tier1-clarity` | 27 · 3.1% (2.1%–4.4%) | 33 · 4.3% (3.0%–5.9%) | 1.38x | 0.79–2.42 | 0.84–2.28 |
| `tier2` | 3 · 0.3% (0.1%–1.0%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `tier3` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `trailing-significance-participle` | 0 · 0.0% (0.0%–0.4%) | 1 · 0.1% (0.0%–0.7%) | machine only |  |  |
| `transition` | 24 · 2.7% (1.8%–4.0%) | 22 · 2.8% (1.9%–4.3%) | 1.04x | 0.58–2.39 | 0.59–1.83 |
| `uniformity` | 18 · 2.1% (1.3%–3.2%) | 59 · 7.6% (5.9%–9.7%) | 3.71x | 2.40–7.95 | 2.21–6.23 |
| `unnecessary-hyphenation` | 0 · 0.0% (0.0%–0.4%) | 3 · 0.4% (0.1%–1.1%) | machine only |  |  |
| `vague-attribution` | 1 · 0.1% (0.0%–0.6%) | 0 · 0.0% (0.0%–0.5%) | human only |  |  |
| `score>=3` | 64 · 7.3% (5.8%–9.2%) | 110 · 14.2% (11.9%–16.8%) | 1.95x | 1.25–4.84 | 1.45–2.61 |
| `score>=5` | 29 · 3.3% (2.3%–4.7%) | 58 · 7.5% (5.8%–9.6%) | 2.26x | 1.26–10.68 | 1.47–3.50 |

## fixed revision (study L2), paragraph units, hc3

278 human, 410 machine. Score ROC-AUC 0.574 (0.545–0.603).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `chatbot` | 0 · 0.0% (0.0%–1.4%) | 6 · 1.5% (0.7%–3.2%) | machine only |  |  |
| `confidence-calibration` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `dev-blog-boilerplate` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `em-dash` | 13 · 4.7% (2.8%–7.8%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `filler` | 5 · 1.8% (0.8%–4.1%) | 38 · 9.3% (6.8%–12.5%) | 5.15x | 2.42–22.74 | 2.05–12.93 |
| `hedge-stack` | 0 · 0.0% (0.0%–1.4%) | 4 · 1.0% (0.4%–2.5%) | machine only |  |  |
| `hollow-intensifier` | 2 · 0.7% (0.2%–2.6%) | 3 · 0.7% (0.3%–2.1%) | too few firings |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–1.4%) | 5 · 1.2% (0.5%–2.8%) | machine only |  |  |
| `parenthetical-hedge` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `tier1` | 4 · 1.4% (0.6%–3.6%) | 4 · 1.0% (0.4%–2.5%) | too few firings |  |  |
| `tier1-clarity` | 6 · 2.2% (1.0%–4.6%) | 18 · 4.4% (2.8%–6.8%) | 2.03x | 0.90–7.28 | 0.82–5.06 |
| `tier2` | 1 · 0.4% (0.1%–2.0%) | 0 · 0.0% (0.0%–0.9%) | human only |  |  |
| `transition` | 7 · 2.5% (1.2%–5.1%) | 11 · 2.7% (1.5%–4.7%) | 1.07x | 0.43–3.32 | 0.42–2.71 |
| `uniformity` | 6 · 2.2% (1.0%–4.6%) | 46 · 11.2% (8.5%–14.6%) | 5.20x | 2.58–17.05 | 2.25–12.01 |
| `unnecessary-hyphenation` | 0 · 0.0% (0.0%–1.4%) | 1 · 0.2% (0.0%–1.4%) | machine only |  |  |
| `score>=3` | 11 · 4.0% (2.2%–7.0%) | 51 · 12.4% (9.6%–16.0%) | 3.14x | 1.79–6.75 | 1.67–5.92 |
| `score>=5` | 3 · 1.1% (0.4%–3.1%) | 16 · 3.9% (2.4%–6.2%) | too few firings |  |  |

## fixed revision (study L2), paragraph units, raid

37 human, 365 machine. Score ROC-AUC 0.465 (0.392–0.535).

| Rule | Human | Machine | Ratio | Clustered 95% | Katz 95% |
|---|---:|---:|---:|---:|---:|
| `bullet-np-list` | 0 · 0.0% (0.0%–9.4%) | 7 · 1.9% (0.9%–3.9%) | machine only |  |  |
| `em-dash` | 3 · 8.1% (2.8%–21.3%) | 10 · 2.7% (1.5%–5.0%) | too few firings |  |  |
| `filler` | 2 · 5.4% (1.5%–17.7%) | 6 · 1.6% (0.8%–3.5%) | too few firings |  |  |
| `fnword-trigram-entropy` | 0 · 0.0% (0.0%–9.4%) | 2 · 0.5% (0.1%–2.0%) | machine only |  |  |
| `generic-conclusion` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `hollow-intensifier` | 2 · 5.4% (1.5%–17.7%) | 7 · 1.9% (0.9%–3.9%) | too few firings |  |  |
| `lingering-attention` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `low-ttr` | 0 · 0.0% (0.0%–9.4%) | 5 · 1.4% (0.6%–3.2%) | machine only |  |  |
| `parenthetical-hedge` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `template-phrase` | 0 · 0.0% (0.0%–9.4%) | 2 · 0.5% (0.1%–2.0%) | machine only |  |  |
| `tier1` | 5 · 13.5% (5.9%–28.0%) | 26 · 7.1% (4.9%–10.2%) | 0.53x | 0.23–1.93 | 0.21–1.29 |
| `tier1-clarity` | 2 · 5.4% (1.5%–17.7%) | 15 · 4.1% (2.5%–6.7%) | too few firings |  |  |
| `trailing-significance-participle` | 0 · 0.0% (0.0%–9.4%) | 1 · 0.3% (0.1%–1.5%) | machine only |  |  |
| `transition` | 1 · 2.7% (0.5%–13.8%) | 11 · 3.0% (1.7%–5.3%) | too few firings |  |  |
| `uniformity` | 2 · 5.4% (1.5%–17.7%) | 13 · 3.6% (2.1%–6.0%) | too few firings |  |  |
| `unnecessary-hyphenation` | 0 · 0.0% (0.0%–9.4%) | 2 · 0.5% (0.1%–2.0%) | machine only |  |  |
| `score>=3` | 3 · 8.1% (2.8%–21.3%) | 59 · 16.2% (12.7%–20.3%) | too few firings |  |  |
| `score>=5` | 0 · 0.0% (0.0%–9.4%) | 42 · 11.5% (8.6%–15.2%) | machine only |  |  |

## Gate calibration (study G)

Human documents rejected by the pattern gate, Wilson 95% intervals.

| Register | Documents | Any finding | More than 6 findings |
|---|---:|---:|---:|
| all | 376 | 100 · 26.6% (22.4%–31.3%) | 5 · 1.3% (0.6%–3.1%) |
| `academic` | 73 | 10 · 13.7% (7.6%–23.4%) | 2 · 2.7% (0.8%–9.4%) |
| `blog` | 86 | 33 · 38.4% (28.8%–48.9%) | 3 · 3.5% (1.2%–9.8%) |
| `conversational` | 131 | 26 · 19.9% (13.9%–27.5%) | 0 · 0.0% (0.0%–2.9%) |
| `docs` | 61 | 20 · 32.8% (22.3%–45.3%) | 0 · 0.0% (0.0%–5.9%) |
| `essay-literary` | 24 | 10 · 41.7% (24.5%–61.2%) | 0 · 0.0% (0.0%–13.8%) |
| `technical-blog` | 1 | 1 · 100.0% (20.6%–100.0%) | 0 · 0.0% (0.0%–79.3%) |

Clustered intervals for the pooled rates: 19.6%–34.7% and 0.0%–2.8%.
