# Cross-model workflow

Draft with one model family, then run the avoid-ai-writing audit or rewrite
with a different one. For example, draft in Claude and audit in Codex, or draft
in GPT and audit in Claude.

## Why

A model can favor its own output when it judges it. Panickssery, Bowman and Feng,
["LLM Evaluators Recognize and Favor Their Own Generations"](https://arxiv.org/abs/2404.13076)
(arXiv:2404.13076, 2024), define self-preference as an evaluator that "scores
its own outputs higher than others' while human annotators consider them of
equal quality". On news summarization (CNN/DailyMail and XSum), GPT-4,
GPT-3.5 Turbo and Llama-2-7b-chat showed self-preference in the paper's
pairwise comparisons, most strongly against the human-written summaries. After fine-tuning GPT-3.5 Turbo and Llama 2 for
self-recognition, the authors found "a linear correlation between self-recognition capability and the strength of
self-preference bias". The paper lists one limitation that matters here: it
did not control for the summaries' actual quality with human annotation.

That study measured one model scoring its own summaries. It did not test
whether a model misses its own writing tells, or whether the effect spreads
across a model family. Applying it here is our inference: models from one
family may share stylistic habits, so an auditor from that family may read them as
normal. A second family may catch habits the drafting model overlooks.

The [CLI detector](detector-cli-and-action.md) uses no model, so it checks
either side without this bias. It runs only the deterministic checks, not the
judgment-only rules.

## How to run it

**Claude Code.** Clone the skill into your skills directory
([install guide](install.md#claude-code)), then run this on the draft another
family wrote:

```text
/avoid-ai-writing --mode detect --file draft.md
```

Drop `--mode detect` to get a rewrite instead of findings. A marketplace plugin
install namespaces the command as `/avoid-ai-writing:avoid-ai-writing`.

**Codex.** Install the skill in `.agents/skills/` or `~/.agents/skills/`
([install guide](install.md#openai-codex)), then ask for the audit in plain
language, in the app or from the command line:

```bash
codex exec "Use the avoid-ai-writing skill to audit draft.md for AI tells. Flag only."
```

**CLI detector.** Score the draft and the rewrite with the same command:

```bash
npx --package avoid-ai-writing-detector avoid-ai-writing draft.md
```

A typical loop: draft in family A, audit or rewrite in family B, then run the
detector on the result. If family B rewrote the text, family A can review that
rewrite for changed meaning, since each side is now checking the other's work.

## Blind voice comparison

Use the [Write Like Me benchmark](https://github.com/conorbronsdon/write-like-me/blob/9b09b2b3260057f16546adad5ae51c3c9c0455f0/BENCHMARK.md)
to test whether readers prefer your personalized rewrite. Keep a few original
pieces out of the voice profile. For each piece and each model, run these
requests in separate sessions with the same editing brief.

```text
/avoid-ai-writing --mode rewrite --file original.md
/avoid-ai-writing --mode rewrite --file original.md --voice-profile voice.md
```

Save only the final prose as `generic.md` and `personalized.md`. Check both
versions for changed claims before interpreting any reader preferences.

```bash
node detector/validate.js --residual-policy warn original.md generic.md
node detector/validate.js --residual-policy warn original.md personalized.md
```

Record warnings alongside the blind study results. Keep them out of the
reader packets. Readers who see the original in a recognition test should
not also compare edits of that piece. Report uncertain responses separately.
