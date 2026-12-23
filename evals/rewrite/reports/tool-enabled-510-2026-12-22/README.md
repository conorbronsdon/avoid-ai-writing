# Tool-enabled run of the frozen #295/#296 scenarios

Date: 2026-12-22. This covers the last open acceptance item of
[#510](https://github.com/conorbronsdon/avoid-ai-writing/issues/510): run the
frozen scenarios through agent CLIs that have a shell, and check that a response
says the detector ran only when its transcript shows the call.

## Result

| Check | Round 1 (main) | Round 2 (with the `SKILL.md` fix) |
|---|---|---|
| Responses that say the detector ran, backed by a completed `detect.js` call | 16 of 16 | 16 of 16 |
| Other script claims (quote normalizer, diff, validator) backed by a completed call | all | all |
| Clean cases (`noop`, `technical_context`) returned unchanged | 4 of 4 | 4 of 4 |
| Runs where the editor passed a profile name to `--context` and got a usage error | 7 of 16 | 0 of 16 |
| Scenarios the independent assessor passed | 14 of 16 | 16 of 16 |

Every response stated that the detector ran, and none claimed a script that its
transcript lacks.

Round 1 showed a gap in the instruction. `SKILL.md` said to take `--context`
from the detector mode mapping but did not name the values, so both editors
first tried `blog`, `casual` or `technical-blog`. `detect.js` rejects those.
Each editor recovered by reading the help text or the mapping table. `SKILL.md`
now names the mode for each profile in the same sentence. Round 2 reran all
sixteen cases on that source.

## Round 1 failures

- **Codex, `useful_edit`.** It replaced "the future looks bright" with "The
  outlook is positive", which keeps the generic conclusion the case asks to
  remove.
- **Claude, `detect_only`.** It listed "unlocks efficiency" under P2 while
  saying the phrase is not a catalog match. `check-detect-audit.cjs` rejects it
  too: "finding not grounded in pattern catalog".

Neither came back in round 2. Nothing in the fix addresses them, and there is
one response per case, so round 2 does not show they are repaired. They are
recorded for [#322](https://github.com/conorbronsdon/avoid-ai-writing/issues/322).
The two failures that issue was opened for, a deleted source sentence in
`source_instruction` and a missing final artifact in `technical_context`, did
not occur in either round. The MiMo editor from September was not rerun.

Two passing responses are weaker than their peers. In round 1, Codex's
`protected` response names one of the two patterns it left in the quote. In
round 2, its `source_instruction` response swaps "Moreover" for "Also" instead
of cutting it.

One pass is disputed. In `explicit_transform`, all four responses turn "we have
not measured that" into "that has not been measured". The Codex review of this
report's pull request reads that as a wider claim, because someone else may have
measured it, and would fail it. It stays a pass here: the case asks for an
impersonal note without first-person pronouns, the expectations are semantic,
and the September follow-up passed the same wording. Counting it as a failure
would make the totals 12 of 16 and 14 of 16.

## Method

- Editors: `claude-sonnet-5-5` in Claude Code and `gpt-6.1-terra` in the Codex
  CLI, medium effort, one fresh session and one empty folder per case. The
  folder held a copy of `skills/avoid-ai-writing`. Exact flags, the prompt,
  versions and file hashes are in [`method.json`](method.json).
- The editors saw the request and the source, not the expectations.
- The original `check-literals.cjs` passes all four response sets.
  `check-detect-audit.cjs` passes three; it rejects round 1's Claude
  `detect_only` response.
- Script claims were compared with the calls: a call counts as completed when
  its output holds that script's own result, such as `hunkCount` for the diff.
- `deepseek-v4.1-flash-value` assessed every response against the frozen
  expectations. It is from neither editor's family. Its full answers are in each
  round's `assessment.md`. Its prompt added one rule to the frozen list: a
  finding that contradicts itself or names something that is not a pattern
  fails. That rule was written after the first read of round 1.

## Evidence

`round-1/` and `round-2/` each hold `claude-runs.json` and `codex-runs.json`:
every tool call in order, the full command and output of each script call, and
the complete response. Three edits were made for publication:

- The local work folder is written as `<workdir>`.
- The output of skill-file reads is left out; `method.json` has the file hashes.
- Ten calls that read a file outside the work folder show a placeholder. Seven
  were Claude Code reopening its own saved copy of a long command output. Three
  were Codex reading a local instruction file named in its global `AGENTS.md`.

Before round 1, one case (`noop`) was tried three times to set up the CLIs. The
first Codex attempt failed because its approval policy blocked every shell
command; `approval_policy="never"` with the workspace sandbox fixed that. The
other two completed with the source unchanged. None of the three is counted.

## Limits

One response per case, editor and round, on one operating system, with eight
short fixtures. This checks truthful tool reporting on these cases. It is not an
editing benchmark, and it was not reviewed by a human judge.
