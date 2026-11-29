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
deleted rather than reworded. A sentence that reappears word for word, even
elsewhere, kept its claim.

| Code | Fires when |
|---|---|
| `negation-flipped` | The matched sentence kept every content word, and no negation covers the negated words: "The patch does not fix the leak" → "The patch fixes the leak". |
| `negation-dropped` | The same loss in a reworded sentence. Antonyms ("not free" → "costs money", "don't forget" → "remember") can be correct. |
| `hedge-dropped` | A sentence lost every hedge: "may reduce latency" → "reduces latency". |
| `approximation-dropped` | A figure lost its qualifier: "about 40" became "40". A changed figure is left to `number-missing`. |

All four are warnings. Word sets can't tell a flip from an equivalent bound
or instruction reliably enough to block: "Do not run the installer before
closing all applications" → "Run the installer after closing all
applications" keeps the meaning and still warns. Review each one against the
source.

Polarity is compared per clause. A negation's scope is the content words
after it in its clause; it counts as kept only when a matched clause with a
negation, or a negative equivalent the source sentence didn't have, holds
half of that scope. An unrelated "cannot" elsewhere in the sentence does not
hide a flip.

These stay silent:

- removing a redundant stacked hedge ("might possibly perhaps" → "might"), since
  only the loss of every hedge counts;
- a contrast frame's dismissed half ("It's not X, it's Y" → "It's Y", "isn't
  just X", "not X but Y"), since the negated words are gone with it;
- bounds and idioms: "no more than $50" → "at most $50", "if not", "no doubt";
- contractions, curly apostrophes, reordering, merged or split sentences;
- negative or hedged equivalents in the rewrite: "excludes", "failed to",
  "unavailable", "without", "0", "seems", "typically", "on the order of", or a
  condition the source didn't already have;
- modals after "you" and modal-led requests ("You can run X" → "Run X",
  "Could you send it?" → "Please send it"), `can`, `would` and `should` in a
  sentence with no number, "May" the month, and topical "about" ("questions
  about 5G").

Known gaps: the checks miss an added negation, a double negative collapsed to
one ("won't submit without an account" → "submits without an account"), a
hedge kept only in an adjacent sentence that repeats the claim, a sentence
reworded past half its content words, an abbreviation that ends a sentence
("in the U.S."), and a sentence repeated more than 64 times.

Evidence: none of the four codes fires on the 243 source and rewrite pairs in
`evals/rewrite`. Those pairs include 121 outputs a blind review found free of
preservation failures (asserted in `detector/validate.test.js`). Stripping
"not" from the 20 of those that kept one fires every time.

A pass does not verify meaning; check facts and claims separately.
See the [validator API](../detector/README.md#validateoriginal-rewritten-options--result)
for result fields, availability states, and the unchanged default gate.
