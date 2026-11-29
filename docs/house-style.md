# House style is a different job

This skill removes AI-writing tells. Enforcing a published style guide is the
different job: it doesn't do that, and it ships no style guides of its own. The
optional `--style` input takes a house-style config you supply: a `register` list
the model applies, and a `mechanics` object whose checkable rules
`scripts/check-style.js` verifies deterministically (quote form, Latin
abbreviations, and the `colons`, `semicolons`, and `emDash: "never"` bans gate the
exit code; heading case, the `emDash: "sparing"` rate, and number spelling
are advisory). This script requires a cloned checkout. [`examples/`](../examples/) has the schema. You can skip the input
entirely and put your guide in your agent's context alongside a
[voice profile](../references/patterns.md#voice-profiles), as instructions rather than as a checked
rule set.

From a cloned checkout, after a rewrite, `node scripts/normalize-quotes.js draft.md --reference original.md`
prints prose marks normalized to the original document's convention; add `--write`
to save it. Explicit `--quotes straight|curly` overrides inference. It shares the
checker's Markdown protection. See the
[usage and limits](../examples/README.md#normalize-quote-marks-after-a-rewrite).

If you want Google, Microsoft, Red Hat, or Salesforce style checked in CI,
[Vale](https://github.com/vale-cli/vale) already covers that. Its
[package registry](https://github.com/vale-cli/packages) carries
Vale-compatible implementations of those four, alongside ports of `proselint`,
`write-good`, and `alex`. The four style-guide packages are MIT-licensed, though
the guides they implement are not always (see the audit below); the linter ports
vary, and proselint's is BSD-3-Clause. The two tools do different jobs and
compose: Vale gates a document against a rule set, applying fixes one alert at a
time, while this skill rewrites whole passages as you draft. This repository also
generates a Vale style from the detector's pattern tables;
[`vale/README.md`](../vale/README.md) covers what it ports and how to install it.

Paywalled guides (Chicago, APA, MLA, AP) have no machine-readable
implementation here or in Vale, and won't get one here. Nothing in this repo
could verify that a rewrite is Chicago-compliant, so claiming it would fail the
same bar [`PROOF.md`](../PROOF.md) holds every other number to. Passing one of
their names to `--style` bundles nothing; it falls back to the model's own
knowledge, and `SKILL.md` instructs it to say so and to claim no compliance.
That is an instruction rather than a checked rule, which is the point: there is
nothing here to check it against. The
[license audit](https://github.com/conorbronsdon/avoid-ai-writing/issues/88)
behind that line is public.
