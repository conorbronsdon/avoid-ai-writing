# Claude leg, December 2026

Plan for a first machine-text batch for
[#72](https://github.com/conorbronsdon/avoid-ai-writing/issues/72), written
under [`MACHINE_PROTOCOL.md`](../../MACHINE_PROTOCOL.md). It runs on Claude only,
because API credits for Claude are what is available now.

**Status:** plan committed before any non-pilot output exists. No detector has
been run on any output, and none will be until the ledger is frozen.

## What this can and cannot support

It is one leg, not a finished batch. The protocol asks for at least two model
families on the same tasks in the same window. These outputs therefore support
no comparison between families, and no public claim, on their own. Another
family can later run the same prompts, whose hashes are in
[`prompts-index.json`](prompts-index.json), but not in the same window. Any
comparison has to say so.

Departures from the protocol:

- **Template authors and the checker are language models, not people.** Each got
  only the neutral packet in [`templates.json`](templates.json), which doesn't
  name this project or its purpose. Several ran inside a coding CLI with its own
  default instructions. None can prove it hasn't read the catalog, so
  `writer_exposure` is `unknown` for every template. Under the protocol that
  puts all rows in the sensitivity slice, not the primary cells.
- **One author is a Claude model** (`t10`, used for `docs` only), and two are GPT
  models. The checker is also a GPT model.
- **One family**, as above.
- **The frame author knows the catalog**, which the protocol allows and records.
  Frames were adjusted while they were being built, after looking at samples of
  the drawn tasks: the blog source was replaced because its API returned only
  2026 posts, descriptions cut off mid-sentence were dropped, and large dollar
  figures are now written in billions. No single task was added or removed by
  hand.

## Tasks

[`frames.mjs`](frames.mjs) draws tasks by fixed query, in a seeded order that
rotates through the strata. Dated sources were published before 2022-11-30. Their
text was read in December 2026, so a later edit to an issue or a blog
description would not show.

| Register | Source | Strata |
|---|---|---|
| `blog` | Title and description of posts on ten multi-author WordPress blogs | Blog |
| `docs` | GitHub issues labelled "documentation", one per repository, quoted in full | Year |
| `investor-update` | SEC quarterly revenue and net income, Q2 2022 | Company size |
| `linkedin` | "Launch HN" company announcements | Year |
| `readme` | PyPI, npm and crates.io package metadata (current, undated) | Language |
| `release-notes` | Commit titles between a repository's last two releases before the cutoff | Language |

Prompts quote other people's text, so they are not committed; the raw responses
are stored outside the working tree. The index here has each task's source URL, template and
prompt hash. The last two tasks of each register are used only for the pilot.

## Requests

- One user message and `max_tokens` 16000. No system prompt, tools, thinking,
  effort or sampling settings, so each model runs at its API default.
- Sent by [`run.py`](run.py) through the Message Batches API, with models and
  registers shuffled together.
- Every response is kept, including refusals and cut-off ones. Each batch is
  logged before it is sent, and nothing is sent twice. A request that errors or expires is recorded as such.
- Only the first draw counts as a unit. Later draws measure how much one model
  varies on one task.

[`plan.json`](plan.json) has the models, tasks and draws for each arm.
