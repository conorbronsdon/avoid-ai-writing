# Preservation validator

The engine also ships a preservation validator. `detector/validate.js` checks
protected content and structure, including code, frontmatter, blockquotes,
tables, inline code, URLs, paths, and headings. The default gate also blocks
residual pattern growth for compatibility; that quality signal does not prove
content damage. Editorial workflows use the advisory policy:

```bash
node detector/validate.js --residual-policy warn before.md after.md
```

After `npm install avoid-ai-writing-detector`, the same command is:

```bash
node node_modules/avoid-ai-writing-detector/detector/validate.js --residual-policy warn before.md after.md
```

Mechanical errors still fail. Warnings and residual findings remain visible
for review.

The validator also checks two claim invariants per sentence. It aligns each
original sentence with the rewritten sentence that shares most of its content
words, plus that sentence's neighbours, and stays silent when the claim was
deleted rather than reworded.

| Code | Severity | Fires when |
|---|---|---|
| `negation-flipped` | error | The matched sentence kept every content word and lost its only negation: "The patch does not fix the leak" → "The patch fixes the leak". |
| `negation-dropped` | warning | The same loss in a reworded sentence. Antonyms ("not free" → "costs money") can be correct, so review it. |
| `hedge-dropped` | warning | A sentence lost every hedge: "may reduce latency" → "reduces latency". |
| `approximation-dropped` | warning | "about 40" became "40". A changed figure is left to `number-missing`. |

A negation error is the only one of these that blocks. A sentence whose
content words all survive and whose only negation is gone has reversed its
claim; anything looser can be a legitimate antonym and stays a warning. Hedge
loss is a warning because the skill removes hedges on purpose.

These stay silent:

- removing a redundant stacked hedge ("might possibly perhaps" → "might"), since
  only the loss of every hedge counts;
- a contrast frame's dismissed half ("It's not X, it's Y" → "It's Y", "isn't
  just X"), since a negation whose own clause is gone was dropped with it;
- contractions, reordering, merged or split sentences;
- negative or hedged equivalents in the rewrite: "excludes", "failed to",
  "unavailable", "without", "seems", "typically", or a condition the source
  didn't already have;
- `can`, `would` and `should` in a sentence with no number or named entity
  ("You can run X" → "Run X"), and "May" the month.

Known gaps: the checks miss an added negation, a rewrite that keeps an
unrelated negation or hedge in the matched sentence, a sentence reworded
past half its content words, and a sentence repeated more than 64 times.
On the 243 rewrite pairs in `evals/rewrite` (95 labeled good), none of the four
codes fires; stripping the negation or hedge from those outputs fires on 26 of
28 and 16 of 16.

A pass does not verify meaning; check facts and claims separately.
See the [validator API](../detector/README.md#validateoriginal-rewritten-options--result)
for result fields, availability states, and the unchanged default gate.
