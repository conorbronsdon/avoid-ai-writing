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
for review. A pass does not verify meaning; check facts and claims separately.
See the [validator API](../detector/README.md#validateoriginal-rewritten-options--result)
for result fields, availability states, and the unchanged default gate.
