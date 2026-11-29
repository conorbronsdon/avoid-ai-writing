# Detector CLI, GitHub Action, and pre-commit

Command-line, CI, and pre-commit use of the bundled detector. The
[README](../README.md#run-the-detector) covers the npm package and the
`analyzeText()` library call.

## Score a file or piped text from the command line

The package also ships a zero-dependency CLI:

```bash
npx --package avoid-ai-writing-detector avoid-ai-writing draft.md
cat draft.md | npx --package avoid-ai-writing-detector avoid-ai-writing --context technical
```

After a global install (`npm install -g avoid-ai-writing-detector`) the command
is available as `avoid-ai-writing` directly.

It prints the complete `analyzeText()` result as JSON and exits 0; usage and I/O
errors go to stderr with exit code 2. Run `avoid-ai-writing --help` for the
`--context` and `--source-mode` options.

## Gate prose in GitHub Actions or pre-commit

The repository also ships a deterministic gate that fails on **finding count per
file**, not the composite 0–100 score. That keeps CI policy independent of score
recalibration work such as #70.

[View Avoid AI Writing Gate on the GitHub Marketplace](https://github.com/marketplace/actions/avoid-ai-writing-gate),
or add it directly to a workflow:

```yaml
# .github/workflows/prose.yml
steps:
  - uses: actions/checkout@v7
  - id: gate
    uses: conorbronsdon/avoid-ai-writing@v3.36.0
    with:
      glob: "**/*.md"
      threshold: "6"
      context: technical
```

The example pins the release tag. For stricter supply-chain controls, pin
`uses:` to the full commit SHA for that release.

Step outputs and the gate CLI's `--json` flag require `v3.36.0` or later. On
`v3.35.0` and earlier, `steps.gate.outputs.*` resolves to empty strings.

The Action exposes step outputs via `$GITHUB_OUTPUT`:

- `pass`: `'true'` when all scanned files are within threshold; `'false'` on a threshold failure or operational error.
- `total-findings`: total count of deterministic findings across scanned files; unset on an operational error (exit 2).
- `failed-files`: count of files exceeding the threshold; unset on an operational error (exit 2).

Downstream steps can consume these outputs:

```yaml
  - name: Report gate summary
    if: always() && steps.gate.outputs.total-findings != ''
    run: |
      echo "Pass: ${{ steps.gate.outputs.pass }}"
      echo "Total findings: ${{ steps.gate.outputs.total-findings }}"
      echo "Failed files: ${{ steps.gate.outputs.failed-files }}"
```

The underlying `avoid-ai-writing-gate` CLI also accepts `--json` to emit structured JSON on stdout:

```json
{
  "schemaVersion": 1,
  "threshold": 6,
  "context": "technical",
  "sourceMode": "rendered-markdown",
  "pass": false,
  "totalFindings": 9,
  "failedFiles": 1,
  "files": [
    { "path": "README.md", "findings": 2, "pass": true, "types": ["em-dash", "tier1"] },
    { "path": "docs/guide.md", "findings": 7, "pass": false, "types": ["hedge-stack", "tier1", "tier2"] }
  ]
}
```

Top-level fields report `schemaVersion`, `threshold`, `context`, `sourceMode`, `pass` (boolean), `totalFindings`, `failedFiles`, and `files` (preserving scan order). Each file item reports `path`, `findings`, `pass`, and sorted distinct detector `types`. When no files match the input or glob, `files` is empty with `pass: true`.

`threshold` is the maximum number of deterministic findings allowed in **each**
file. The shipped default is **6**. The
[dated gate calibration](../evals/gate-calibration/2026-10-15.md) records the measured
rejection counts, per-register limits and exact detector/corpus revision under
the Action's `technical` + `rendered-markdown` settings. Set
`threshold: "0"` explicitly when a project intentionally wants a strict
zero-findings policy. This is a writing-quality baseline, not an authorship
classifier calibration.

The default context is `technical`, and Markdown is analyzed with
`rendered-markdown` source masking.

Pre-commit users can install the repository hook:

```yaml
repos:
  - repo: https://github.com/conorbronsdon/avoid-ai-writing
    rev: v3.36.0
    hooks:
      - id: avoid-ai-writing
```

Set `rev` to a release tag or commit SHA. With a branch name such as `main`,
pre-commit prints a warning and never updates the hook after the first install.
Run `pre-commit autoupdate` to move the tag to the newest release. The hook scans
staged `.md` / `.mdx` files with the same **6-findings** corpus-backed default.
Use `args` to override the threshold, context, or source mode:

```yaml
      - id: avoid-ai-writing
        args: ["--threshold", "0", "--context", "technical", "--source-mode", "plain", "--"]
```

Pre-commit replaces the hook's default `args: ["--"]` when you provide `args`.
End an overriding list with `"--"` to protect filenames that begin with a dash.
The entry keeps its defaults; later options in `args` take precedence.

The gate only **detects**. Preservation validation still requires an original and
a rewritten file and remains a separate command:

```bash
node detector/validate.js before.md after.md
```

That path is relative to a cloned checkout. The npm package ships the same
file, so after `npm install avoid-ai-writing-detector` run
`node node_modules/avoid-ai-writing-detector/detector/validate.js before.md after.md`.

When working from a cloned checkout instead of the published npm package:

```bash
npm test          # run the detector's fixtures (no deps to install)
```

```js
const AIDetector = require("./detector/patterns.js");
const { score, label, issues } = AIDetector.analyzeText("Your text here…");
```

When the input is a Markdown source file, pass
`{ sourceMode: "rendered-markdown" }` to exclude initial YAML frontmatter and
HTML comments from the score while keeping issue offsets aligned with the
original file. Plain-text behavior remains the default.

To keep a passage out of the score, such as a specimen of AI prose a page
quotes on purpose, wrap it in ignore markers. They work in every source mode
and in HTML source:

```html
<!-- avoid-ai-writing:ignore-start -->
It's not just a search index, it's a foundation for trust.
<!-- avoid-ai-writing:ignore-end -->
```

Each marker must sit on a line of its own. The markers and the text between
them are blanked before scoring, and `stats.ignoredRegions` counts the regions.
Markers inside code blocks, HTML `<pre>` or `<code>` elements, YAML
frontmatter, inline prose, or quotations do nothing. Starts
nest, so each needs its own end, and a start with no end runs to the end of the
text. The
detector reads source text, not rendered HTML, so an HTML-to-text step that
drops comments also drops the markers.

See [`detector/README.md`](../detector/README.md) for the full `analyzeText` API
and [`detector/CATEGORIES.md`](../detector/CATEGORIES.md) for the rule ↔ category
map that keeps `SKILL.md` and the engine in sync.
