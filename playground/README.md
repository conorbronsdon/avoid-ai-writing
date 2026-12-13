# Writing audit playground

[Try the hosted playground](https://avoid-ai-writing.cmbronsdon.chatgpt.site) to audit a draft or compare two versions. The audit runs in your browser.

## Run offline

Open `playground/index.html` from a checkout in a modern browser. It loads the detector and validator from the adjacent `detector/` directory. For a single file you can send to someone, run this from the repository root with Node 18 or later.

```sh
node playground/build.js /tmp/playground.html
node playground/audit.test.js
```

The resulting HTML works offline. It has no analytics, external dependencies, model calls or application storage. Reloading discards edits. Reports include excerpts of your writing and preservation messages, so keep exports private.

## Try it

1. Select a finding in the example to locate the passage. Use the arrows to navigate, or choose a severity to filter. Repeated matches without a reliable location and document-wide findings stay in the list.
2. Choose **Compare**. The example revision changes 10 minutes to 15. Even with fewer writing patterns, it needs a factual correction. Change the revised interval to 10 and check which warnings disappear.
3. Replace the original and revision with your own English text. Both panes are editable. Choose **Use original** to edit a copy. Copy and clear refer to the most recently focused text pane. Select **Draft** for original-only review.
4. Choose **Export report** for a local text file containing all findings, including those hidden by severity filters. In comparison mode the file includes both audits, mechanical errors and warnings.

The detector analyzes 10 to 10,000 words. Technical mode allows some specialist terms. Markdown mode masks frontmatter and HTML comments. Each distinct finding counts once under the engine's deduplication rules. The validator checks selected mechanical changes. Always review factual meaning and voice yourself.
