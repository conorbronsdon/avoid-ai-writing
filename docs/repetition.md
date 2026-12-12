# Cross-section repetition review

From a repository checkout, run one of these commands on a long Markdown draft.

```bash
node scripts/repetition.js essay.md
node scripts/repetition.js --json - < essay.md
```

The command runs locally, reads one document and leaves the file unchanged. Output includes section names, line numbers and short excerpts. Keep it private when the draft is private. Successful analysis, including a skip, exits 0. Usage or file errors exit 2.

## Reading a comparison

If you see “Introduction → Conclusion” and “12/80 shared five-word phrases”, the conclusion reuses 12 of its 80 distinct five-word sequences from the introduction. Check the reported lines together.

- Keep a restatement that supplies a new result, exception, example or consequence.
- Keep a summary the reader needs. Abstracts, teaching recaps, legal recitals and sections written to stand alone often repeat deliberately.
- If a passage adds nothing, report it. Condense only when the writer has authorized structural edits.

The tool considers documents with at least 400 visible words. It compares adjacent sections and the opening against the ending. It recognizes ATX and simple setext headings, and falls back to thirds by word count when it has only one body of prose. It skips likely summary headings in review decisions. JSON includes the raw comparisons and the reason for a document skip, if any. Pair indexes start at zero. Source line numbers start at one.

The human-readable view shows pairs sharing at least eight distinct five-word sequences covering at least 10% of the later section's distinct sequences. These exploratory settings limit noise from repeated terminology. They carry no detector weight or CI consequence.

## Limits

The tokenizer lowercases words and ignores punctuation. It masks Markdown code, link destinations, double-quoted examples on one line, explicit blockquote lines and lines containing pipes. Complex Markdown can still confuse the split. Thirds can cut through an argument. Repetition of exact wording can be useful, and a thorough paraphrase can escape every comparison.

The [corpus pilot](../evals/repetition/README.md) found too few comparable long pieces for a scored rule. This experiment runs separately from the published CLI.
