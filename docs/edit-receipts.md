# Edit receipts

Request `--receipt` in a rewrite or file edit to see what changed and why. Use `--receipt json` for structured output. The default short report stays the same without this option.

> Rewrite draft.md with my newsletter profile and give me an edit receipt. Keep the aside about the train.

The agent compares the original with the delivered text, names the reason for each change and explains choices it left intact. It reports any protected changes for review. A detector hit alone cannot establish why an editor made a change.

## Reproduce a receipt locally

Run these commands from a repository checkout or a full skill installation. Keep the original available and store the draft receipt privately. It includes excerpts and may contain sensitive content.

```bash
node scripts/edit-receipt.js original.md final.md --json > draft.json
```

The command generates an unannotated draft. Keep `version`, `id` and the order, number, before and after text of each change intact. In that JSON file fill in the following fields.

| Field | What to supply |
|---|---|
| `passes` | Actual editing passes, 0–2. A changed span requires at least one pass. |
| `changes[].rule` | Catalog heading, detector type, or requested transformation. |
| `changes[].severity` | P0, P1, P2 or `requested` for an explicit transformation. |
| `changes[].reason` | Editorial explanation for the change. |
| `retained` | Array of objects with `item` and `reason`, e.g. a deliberate aside or a source gap. |

For example, the change from “Moreover, she left.” to “She left.” covers “Moreover, she” and “She”. Use “Transition phrases” for the rule, “P2” for severity and “The preceding paragraph already connects these events” for the reason if the surrounding text supports that reading.

```bash
node scripts/edit-receipt.js original.md final.md --notes draft.json
node scripts/edit-receipt.js original.md final.md --notes draft.json --json
```

The second run recomputes the diff and preservation checks. The ID binds the notes to the exact pair of texts. Editorial explanations, retained items and pass counts are supplied by the editor. The script checks their shape and cannot verify their truth. It never infers intent or authorship.

The diff follows [diff-spans](../scripts/diff-spans.js) normalization, including its soft-wrap and trailing whitespace exceptions. The preservation check uses advisory residuals. Exit 0 means no mechanical errors, 1 means a mechanical error, 2 means invalid arguments, files or annotations, and 3 means the diff exceeded its work limit. A draft can exit 0 with missing reasons. Check `status` for `annotated` before using one as a complete record.
