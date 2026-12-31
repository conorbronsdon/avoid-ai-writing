# Claude leg, December 2026

Plan for a first machine-text batch for
[#72](https://github.com/conorbronsdon/avoid-ai-writing/issues/72), written
under [`MACHINE_PROTOCOL.md`](../../MACHINE_PROTOCOL.md). It runs on Claude only,
because API credits for Claude are what is available now.

**Status:** generated and frozen on 2026-12-28. [`freeze.json`](freeze.json) has
the counts, costs, flags and file hashes. No detector has been run on any
output. The protocol allows that only after this folder is merged.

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
- **`release-notes` leaves out some busy projects.** The query read only each
  repository's 60 newest releases, so a repository with more than 60 since the
  cutoff was dropped even if it had older ones that qualify. Releases were also
  taken in the order they were created, not published, so where those differ the
  pair may not be the last two. Change titles come from one page of GitHub's
  comparison, so a very large release may list only some of its changes.
- **Some `linkedin` prompts treat a past launch as upcoming.** Templates `t2`,
  `t3` and `t6` say the company "will" do something on a date years ago.
- **`investor-update` figures may include later corrections.** The SEC data gives
  each quarter's current value, which a filing after 2022-11-30 may have
  restated.
- **Failed source requests were not logged.** The script skipped a source that
  didn't answer. Every planned language, year and size group is in the draw, so
  none went missing entirely, but a partial gap would not show. The script now
  stops when a source doesn't answer. It still skips one that answers 404, 410,
  422 or 451, and keeps only a count of those.
- **The other gaps stay in [`frames.mjs`](frames.mjs) on purpose.** It drew this
  batch. Fix them before drawing another.
- **Some rules were fixed late or are still open.** The protocol wants all of
  them committed before generation. The tasks, prompts, models and settings
  were. The flag thresholds and preamble rule in [`freeze.py`](freeze.py) were
  committed after the outputs arrived but before anything was measured. The
  detector revision, its options and the primary analysis are not set yet, and
  need to be before anyone scores this batch.
- **The `repeat` arm was added while the `primary` arm was running**, before any
  of its output had been read.
- **The frame author knows the catalog**, which the protocol allows and records.
  Frames were adjusted while they were being built, after looking at samples of
  the drawn tasks: the blog source was replaced because its API returned only
  2026 posts, descriptions cut off mid-sentence were dropped, and large dollar
  figures are now written in billions. No single task was added or removed by
  hand.

## Tasks

[`frames.mjs`](frames.mjs) draws tasks by fixed query, in a seeded order that
rotates through the strata. Dated sources are from before 2022-11-30, apart from the
SEC restatements noted above. Their text was read in December 2026, so a later
edit to an issue or a blog description would not show.

| Register | Source | Strata |
|---|---|---|
| `blog` | Title and description of posts on eight multi-author WordPress blogs (two more were queried, but cut every description short) | Blog |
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

## Result

23,936 requests, 23,936 responses, no API errors. First draws cover all 2,092
tasks on eight models. Draws 2 to 4 cover 600 tasks on four models. There were
15 refusals and 26 responses cut off at the token limit. All are kept.

The batches cost $430.31 at list batch prices, and the pilot $2.58.

Flags mark rows and remove none. Two need care when reading results:

- 29% of `blog` rows are flagged for prompt echo, because the prompt contains
  the post's description and models often reuse it.
- 16% of `linkedin` rows open with a line such as "Here's a draft:". The raw text
  keeps it.

Anthropic's Commercial Terms were re-checked on the day of the run and still
show an effective date of June 17, 2025.

The raw responses are in one place, on the maintainer's machine. Publishing them
under their own data licence, as the protocol describes, is still to do.
