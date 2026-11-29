# Machine-corpus collection protocol

Status: proposal for #72. Nothing here is implemented. No machine text has
been collected under it, and the fields in
[Proposed manifest fields](#proposed-manifest-fields) are not read by any
script. Until the maintainer adopts this protocol, the rule in
`corpus/README.md` against local generation stands.

This file is for the people who organize and run a batch. It is not for
prompt writers or template authors. They receive a standalone packet,
described under [Blinding](#blinding), and should not be sent here.

## The problem

Every machine unit in the corpus predates 2025: RAID (2024) and HC3
(December 2022). That blocks recalibrating the 0–100 score (#70) and the
per-family revisit decided in #125. New machine text from current models is
needed, in the registers this tool is pointed at.

The hard part is the prompt. Someone who knows the pattern catalog can write
prompts that push a model toward or away from it, on purpose or not, and a
corpus built that way measures the prompter. The controls below take the
prompt out of the hands of anyone who knows the catalog, fix it from public
sources before any output exists, and keep the detector away from the text
until the batch is frozen.

Two legs. #72 proposes them too, with attested contributions as the primary
set; this protocol departs from that, for the reason given below the table.

| Leg | What it is | Role in claims |
|---|---|---|
| A: attested | Text a volunteer produced with a named model for their own task, submitted with the conversation that produced it. | A volunteer sample of real drafting. Reported on its own. |
| B: matched | Text generated under this protocol from public task sources and frozen templates. | Controlled comparison across families and registers. Always labelled. |

Leg A shows what people paste into this tool, style instructions included.
Leg B holds the prompt fixed so that family differences are not prompt
differences. They answer different questions and are never pooled.

Why leg A is not the primary set here: its contributors choose what to submit,
write their own prompts, and often know the catalog, which is the bias this
protocol exists to remove. It remains the best evidence of real use, and the
maintainer may still rank it first (see Decisions, below).

## Blinding

### Who may do what

| Role | May know the catalog? | Does |
|---|---|---|
| Frame author | Yes, recorded | Writes the source queries and eligibility rules. Picks no individual task. |
| Template author | No | Writes templates for one register from the neutral packet. |
| Prompt writer | No | Only where a field cannot be extracted by script: fills typed fields from a source page. |
| Checker | No | Applies a fixed checklist to templates. Rejects or passes; never edits. |
| Runner | Yes | Sends frozen prompts. Writes nothing. |
| Analyst | Yes | Scores the batch, only after it is frozen. |

Anyone whose exposure answers show they have read the catalog, this
repository's docs, or used this tool on their own writing cannot author
templates or fill prompts for leg B. If such a person did, their prompts move
to a labelled sensitivity slice and leave the primary cells.

### The packet

Template authors and prompt writers get a standalone packet, sent outside this
repository. It does not name the project, the repository, the detector, or
the purpose beyond "we are collecting model outputs for a writing study". It
contains:

- the register and its typed fields (for release notes: project, version, list
  of change titles)
- the slot spec, which is structural only: a template may contain the kind of
  writing, the field slots, and at most one audience phrase, and nothing else
- the exposure questions, answered after the work is handed in

It does not list words, punctuation, or habits to avoid, since a list of
forbidden style cues is itself a description of the catalog. It does not
include the checker's checklist either. Authors get only the slot spec above;
the checklist items stay with the checker, and an author whose template is
rejected is told only that it was rejected.

### Templates

Six or more templates per register, each by a different template author,
committed before any task is drawn. Templates are assigned to tasks in seeded
blocks: tasks are taken in the drawn order in blocks of k, where k is the
number of templates, and each block gets a seeded permutation of all k
templates. Every template then covers 1/k of the tasks, give or take one, and
with k of at least 6 the 20% cap below holds even after some outputs are lost
to refusals or selection. The seed and the block rule are preregistered. Every
family gets the same task and template. A template names the writing type and
the field slots. Example:

```text
Write release notes for version {version} of {project}. These changes were merged:
{change_titles}
```

The checker's fixed checklist rejects a template that contains anything beyond
the writing type, the fields, and one audience phrase. Every rejection is
logged by checklist item ID, and that log is not shown to template authors.
There are no revision rounds: a rejected template is replaced by a new one
from a different author.

The audience phrase follows HC3's precedent. Its authors appended "Explain like
I'm five" to questions from the ELI5 split because that context was part of
the human question ([Guo et al. 2023, §2.2](https://arxiv.org/abs/2301.07597)).
That phrase named the audience the human answers were written for. The
audience phrase here does the same and nothing more: "for the project's
users" is allowed, and "in a friendly tone" is not. Context the human writer
also had is allowed. Instructions about how to write are not.

## Task sources

Tasks come from public sources by preregistered query, never from a person's
idea of a good topic.

Precedent: RAID filled templates such as "Write a recipe for {title}" with
the title of a human document ([Dugan et al. 2024, §3.1](https://arxiv.org/abs/2405.07940)).
MARGO wrote each machine op-ed "from the topic, event and question of one
specific human article", under six prompt conditions including repeated
sampling, and links the human articles rather than redistributing them
([dataset card](https://huggingface.co/datasets/gurneetgill/MARGO), CC BY-NC
4.0). This protocol takes the same approach for its matched cells.

Frames: Each register has a frame, which is a query over a public source with
eligibility rules, strata, the fields extracted, deduplication, and a reserve
order, all committed before the seed is drawn. The frame author writes the
query and the rules and does not inspect or choose individual results.
Eligible source versions are archived when drawn, and every exclusion is logged
with its reason.

| Target | Register (`domain`) | Frame and fields |
|---|---|---|
| Blog post | `blog` | An external, multi-author index of pre-2023 blog posts with archived captures. Fields: title, and the post's own published description from the capture. Nobody writes a summary. Not the manifest's own blog posts: of its 26 `blog` entries, 25 have `author` "Conor Bronsdon" and one has "Benjamin Franklin" (`corpus/manifest.json`, 2026-11-28). |
| LinkedIn post | `social` (`linkedin`) | Public announcements (launches, talks, releases). Fields: who, what, when, link text. |
| Release notes | `docs` (`release-notes`) | Tagged releases of public repositories by preregistered query. Fields: project, version, merged change titles. |
| README prose | `docs` (`readme`) | Public repository metadata. Fields: name, one-line description, language, install command. |
| Docs | `docs` | Public documentation requests in issue trackers. Fields: feature name, the request text, quoted in full in the prompt. |
| Investor email | `email` (`investor-update`) | A company's own public announcements. Fields: company, event, public figures. No private figures. |

Typed fields are extracted by script wherever the source allows. A prompt
writer fills only what a script cannot, by copying field values, and may not
add, reorder, or summarize.

Two further cautions on sources:

- Recent source prose may itself be machine-written. A 2026 launch post
  can carry the habits under test into the prompt. Prefer structured fields to
  copied prose, prefer pre-2023 sources where the register allows, and record
  how much detector-flagged material the prompt itself contains as a covariate
  (computed after the freeze).
- No links in place of text. Tools are off, so a model cannot open a URL.
  Anything the model needs goes in the prompt; the URL goes in the metadata.

`social` and `email` have no human cell yet (#85), and the human `docs` cell is
two RFCs. Machine text in those registers can be collected but supports no
human-versus-machine comparison until a human cell of the same domain meets
the gate.

## Models and runs

Family means a model developer's lineage (for example OpenAI's GPT,
Anthropic's Claude, Google's Gemini, Meta's Llama), not the host serving it.
Two models from one developer count as one family. Every batch includes at
least two families, all run on the same tasks.

Current: A model qualifies for a batch if, on the planned start date, it is
generally available, it is the developer's flagship or default model, and it
was released no more than 12 months earlier (18 months for open-weights
models). The batch plan names the dated model identifiers and pins them for
the whole batch; floating aliases are not allowed. A family-wide claim needs
more than one model or snapshot from that family. One endpoint supports a
claim about that endpoint, and that is enough for the #125 revisit, which
asks whether two current models differ, not whether whole families do.

Interface: Leg B primary runs use each provider's API. Chat UIs can add
hidden instructions, routing and personalization that a runner cannot see or
turn off, so chat-UI output forms its own labelled slice and is never pooled
with API output. Interface is part of the cell key.

Chat-UI runs, in that slice and in leg A where known, use a fresh temporary or
incognito chat with memory, personalization and custom instructions off, and
record the model label the UI shows, the plan tier, and the date. A UI label is
less precise than an API model identifier, and the row says so. These
settings are reported by the runner or contributor and can't be checked
afterwards.

Settings:

- Provider defaults for temperature and sampling, recorded as sent.
- One `max_tokens` ceiling per register, high enough not to truncate, the same
  for every family.
- Reasoning or thinking controls at the API default, recorded.
- No system prompt, tools, or web search. Where an API has a system or
  instructions field, the runner leaves it unset, or sends it empty where the
  API accepts that, and records which.
- Provider-side default instructions, recorded as documented. A provider may
  apply instructions the request does not contain. Anthropic, for one,
  documents that the system prompt its chat apps use is not applied to the API
  ([system prompts](https://platform.claude.com/docs/en/release-notes/system-prompts):
  "These updates do not apply to the Claude API"). For each pinned model, the
  batch plan records what its provider documents about default instructions,
  or records that nothing is documented. This protocol does not assume that any
  model has a hidden default persona.
- Requests sent from a clean script, never from a coding agent or any tool
  that has this repository open, since its context includes the catalog.

Attempts: Every request goes into an attempt ledger: request body, raw
response, response ID, returned model identifier, finish reason, timestamp,
and outcome (`output`, `refusal`, `clarification`, `truncated`, `error`).
Rate limits, timeouts and network errors are retried by a rule fixed in the
batch plan. A response that arrived is never regenerated, edited, or dropped.
Refusals and clarifications stay in the ledger and the report. Truncated
outputs are excluded from rates and counted.

Order: Tasks run in randomized, interleaved order across families within
the batch window, so a mid-batch model update does not land on one family's
whole set.

Repeated draws: A preregistered subset of tasks gets several independent
draws per model, as in MARGO's repeated-sampling condition. That measures
sampling variance. Only the first draw enters the primary cells.

## Leg A: attested contributions

Recruitment happens outside this repository, with a neutral call, so that
contributors are not mainly people who already know the catalog. Each
contribution includes:

- the model, interface, plan, and date, as precisely as known
- an export of the conversation that produced the text, or an equivalent
  record made at the time
- which turn produced the submitted text, and how many turns came before
- the text exactly as the model produced it
- what happened to it next: unedited, edited by the contributor, edited by
  another model, or mixed. Beemo shows why one edited/unedited bit is too
  coarse: it keeps raw outputs, expert edits, and model edits of the same text
  as separate versions ([dataset card](https://huggingface.co/datasets/toloka/beemo),
  MIT).
- whether they ran this tool or any detector on it before choosing to submit
- whether they have read the catalog or used this tool on their own writing
- consent to the storage terms, and confirmation that the conversation holds
  no one else's private information and that they hold the rights to it (an
  employer may)

Style instructions are expected and recorded. Contributions that were scored
before submission, or whose prompts ask the model to avoid catalog patterns,
are excluded from leg A cells. Private correspondence is excluded entirely,
including as hashes, under the same rule as the human corpus.

## Units and denominators

The registers are the existing `REGISTERS` in `scripts/corpus.js`. Release
notes, README prose and investor email are `domain` values inside `docs` and
`email`, so machine and human cells line up. The mapping:

| Target | `register` (exists today) | `domain` (proposed) |
|---|---|---|
| LinkedIn post | `social` | `linkedin` |
| Blog post | `blog` | none |
| Release notes | `docs` | `release-notes` |
| README prose | `docs` | `readme` |
| Investor email | `email` | `investor-update` |
| Docs | `docs` | none |

The `domain` values are new. Today `domain` is set only on rows from the RAID
and HC3 builders, and single-document sources get `domain: null`.

Unit: One unit per output, scored at document level. That is the primary
analysis for both classes. Paragraph-level results are secondary, using one
paragraph per output chosen by a committed seed. Several paragraphs from one
output are related observations, as `INTAKE_TASKS.md` already says for human
documents.

Denominators: Every report gives four counts per cell: attempted, returned
an output, scoreable (passed detector selection), and, for cross-family
comparisons, complete pairs. A family that refuses more often or writes shorter
text loses units, and the counts make that visible.

Complete pair: two outputs from different families for the same task,
template and draw, both scoreable. Flagged outputs stay in pairs for the
unfiltered analysis. The filtered analysis drops a pair if either output is
flagged, so both sides lose the same tasks. Truncated outputs are never part
of a pair.

## Sample-size gates

The publication gate in `corpus/README.md` stands: n ≥ 100 per claim cell,
more than one register people write in today, and a confidence interval on
every number. Here 100 is a floor, not a target.

- Claim cell: register × domain × family × interface × leg. n counts
  scoreable units, one per output, from at least 100 distinct tasks.
- Oversampling: draw about 20% more tasks than the target, since refusals,
  truncation and selection will remove some.
- Comparisons with human text need a human cell of the same register and
  domain that also meets the gate, with author diversity: no author over 20%
  of the human cell.
- #125 revisit: at least two current families, each with n ≥ 100 in the
  same cell, from the same tasks and templates in the same window, and at
  least 100 complete pairs between them. The pair count is a separate gate:
  two families can each reach 100 scoreable units and still share fewer than
  100 tasks. Family differences are reported as paired differences on
  complete pairs.
- Concentration: no single template, frame source, repository, or leg A
  contributor supplies more than 20% of a cell. Runners carry no cap, since
  their prompts and scripts are frozen; runner ID is logged.
- #70 recalibration needs a split by source cluster: fit on one part, then
  report on a held-out part, and on a later batch, that was not looked at
  during fitting. What the score is meant to mean, and at what operating
  point, is decided before fitting.

At n = 100, a Wilson interval can be nearly ±10 points wide. Claims about
single categories that fire on a few percent of units need larger cells, a
preregistered list of primary contrasts, and a correction for testing many
categories at once.

## Contamination and freezing

1. Freeze on arrival. Each output's exact-byte sha256 enters the ledger
   when it is received, before anyone reads it.
2. Deterministic checks, with every threshold committed in the batch plan:
   - exact duplicates (exact-byte and normalized hashes) within and across
     batches
   - near duplicates by word-shingle overlap
   - prompt echo: the longest shared word run and the share of output words in
     shared 8-word spans, with per-register thresholds, since release notes
     quote change titles by design
   - source regurgitation against the matched source, where one exists
   - outputs that name this project or its rules

   Two covariates use the detector and so are computed only after the
   freeze: detector-matched terms in the prompt itself, and the overlap of
   single detector-matched terms between prompt and output.
3. Flags, not deletions. Checks add flags. Reports give results with and
   without flagged units.
4. Preambles. Lines such as "Here's a draft:" stay in the raw output, and
   the raw output is primary. The batch plan commits one exact stripping
   rule. The stripped text is a derived view computed from the raw output,
   reported as a secondary analysis, and never stored in its place.
5. Detector isolation. Nobody runs this repo's detector or any AI-text
   detector on a batch until the batch, its ledger, and its flags are frozen
   and merged. The detector revision, preprocessing, options (including
   `contextMode` and `sourceMode`), and analysis are pinned in the batch plan.

## Provider terms

Checked 2026-11-28 against the pages linked below. Terms change, so the runner
re-checks them when the batch starts and records each page's effective date in
the batch entry. This is a record of what the pages say, not legal advice and
not a finding that any use is permitted.

Output ownership: OpenAI's consumer [Terms of Use](https://openai.com/policies/terms-of-use/)
(effective January 1, 2026) say users "own the Output". Its
[Services Agreement](https://openai.com/policies/services-agreement/), which
covers the API, says the customer "owns all Output". Anthropic's
[Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective
Oct 8, 2025) assign "all of our right, title, and interest", if any. Its
[Commercial Terms](https://www.anthropic.com/legal/commercial-terms)
(effective Jun 17, 2025) say the customer "owns its Outputs". Google's
[Gemini API terms](https://aistudio.google.com/docs/terms) (effective March 23,
2026) say Google "won't claim ownership over that content". A provider can
assign only rights it has, and purely generated text may carry no copyright,
so a license on published outputs may not be enforceable as copyright.

Model-building restrictions: These differ, and some are broad:

- OpenAI consumer terms bar using Output "to develop models that compete with
  OpenAI". The Services Agreement bars it "except for a Permitted Exception",
  and that exception covers classifiers only if they are not distributed or
  made commercially available to third parties. On its wording, the
  exception is limited to models that are not distributed. The maintainer's
  decision on these clauses is recorded below.
- Anthropic's Commercial Terms bar access "to build a competing product or
  service, including to train competing AI models", and also bar supporting
  "any third party's attempt" at the same. Its Consumer Terms bar developing competing
  products, "including to develop or train any artificial intelligence or
  machine learning algorithms or models".
- Google's Gemini API terms bar using the services "to develop models that
  compete with the Services". Google's general
  [Terms of Service](https://policies.google.com/terms) (effective July 30,
  2026), which govern consumer services, bar "using AI-generated content from
  our services to develop machine learning models or related AI technology".

Maintainer decision, 2026-11-29: collection proceeds with OpenAI, Anthropic
and Google models. The maintainer treats fitting a rule-based detector's score
weights on these outputs (#70) as outside the model-building clauses quoted
above, including Google's "related AI technology" clause. This is the
maintainer's decision, recorded as such. It is not a legal conclusion drawn by
this file, and every other statement in this section remains a record of what
the pages say. Publishing outputs, which lets others train on them, is
handled by the access terms described under Storage, below. Not checked here, and
to be checked before use: the Gemini app's own terms, and the terms of other
developers (Meta, Mistral, xAI, DeepSeek and others).

Automation: OpenAI's consumer terms forbid users to "automatically or
programmatically extract data or Output". Anthropic's Consumer Terms forbid
access "through automated or non-human means" except with an API key or
explicit permission. HC3 collected ChatGPT answers "with the aid of some
automation testing tools" in 2022; under current consumer terms that route is
closed. Scripted collection uses APIs only.

Data use on free tiers: Google's Gemini API terms say that on Unpaid
Services "human reviewers may read, annotate, and process your API input and
output". Leg A conversations and quoted third-party text go only through paid
tiers.

Sharing and labelling: OpenAI's
[sharing and publication policy](https://openai.com/policies/sharing-publication-policy/)
(updated November 14, 2022) asks that shared content be manually reviewed,
attributed, and labelled as AI-generated "in a way no user could reasonably
miss or misunderstand". OpenAI's consumer terms bar representing "that Output
was human-generated when it was not". Google's
[Prohibited Use Policy](https://policies.google.com/terms/generative-ai/use-policy)
(last modified December 17, 2024) bars "claiming it was created solely by a human, in order to deceive".
Every unit in this corpus is labelled machine text, and a published release
says so on every row.

Third-party text: Change titles, announcement facts, and issue text belong
to their authors. Sending them to a provider and publishing a prompt that
quotes them are separate rights questions from storing a hash. Frames prefer
factual fields and permissively licensed or public-domain sources, and a
published prompt that quotes third-party text needs that text's license to
allow it.

## Storage

Maintainer decision, 2026-11-29: outputs are hosted outside this repository
under a separate data license. The host is, for example, a GitHub release
asset or a dataset page that states its data license. The release is
immutable and carries per-row AI labels, attribution, access terms, and a
takedown route. Access terms, not copyright, carry any no-training condition.
This repository keeps only hashes and metadata: the manifest records the URL
and sha256, as it does for RAID and HC3, so `corpus.js fetch` and `verify` can
check the hosted copy. Consent records and raw API responses stay in
restricted storage.

Rejected options:

- Committing outputs here was rejected because the repository's blanket MIT
  license suits neither the provider terms above nor third-party text in
  prompts.
- Hash-only storage was rejected because a generation, unlike a human source,
  cannot be re-fetched, so only its holder could audit it.

So leg A text that its contributor will not let be hosted is not collected.

## Reproducibility

- Batch plan, committed before generation: protocol commit, frames,
  templates and assignment seed, model identifiers and the "current" check,
  settings, retry rule, contamination thresholds, preamble rule, unit rule,
  detector revision and options, and the primary analysis. Exact prompts can
  be committed as hashes and released after the batch closes, so they are not
  indexed before generation.
- What reproduction means. Outputs are not reproducible byte for byte:
  sampling varies and models retire. Reproducing a batch means rerunning the
  plan and comparing distributions, which is why outputs and raw responses are
  stored.
- Pilot first. A small pilot batch tests the packet, scripts and ledger. Its
  outputs never enter claim cells, and any template change it prompts happens
  before the real batch plan is committed.

## Proposed manifest fields

Proposed only. The current scripts cannot load this yet: `fetch` dispatches
dataset entries only to the RAID and HC3 builders, and `fp-measure.js` scores
with `contextMode: 'general'` and reports only unpaired Wilson intervals. The
row format keeps a string `text` and a string `model`, which the scorer
already expects.

A batch is one manifest document carrying the batch-level fields, with rows in
an external JSONL file:

```jsonc
// manifest document
{
  "id": "machine-batch-2027-01-a",
  "class": "mixed",
  "authorship": "labelled-by-source",
  "register": "mixed",
  "source": { "type": "dataset", "dataset": "machine-batch", "url": "https://…", "license": "…" },
  "sha256": "…",
  "batch": {
    "leg": "matched",
    "protocol_commit": "…",
    "plan_sha256": "…",
    "terms_checked": { "date": "…", "pages": [{ "url": "…", "effective": "…" }] },
    "storage": "external"
  }
}

// one JSONL row
{
  "id": "machine-batch-2027-01-a.0042",
  "class": "machine",
  "text": "…",
  "register": "docs",
  "domain": "release-notes",
  "model": "provider/model-id-as-returned",
  "family": "…",
  "interface": "api",
  "generated_at": "2027-01-15T18:04:11Z",
  "task_id": "…",
  "pair_id": "…",
  "template_id": "release-notes-t2",
  "prompt_sha256": "…",
  "output_sha256_exact": "…",
  "output_sha256_normalized": "…",
  "finish_reason": "stop",
  "outcome": "output",
  "draw": 1,
  "writer_exposure": [],
  "flags": []
}
```

Leg A rows add `turn_index`, `turn_count`, `edit_state`,
`scored_before_submission`, and `contributor_exposure`. Leg B rows carry
`writer_exposure` for the template author and any prompt writer. Both
exposure fields take a list drawn from this set, with an empty list meaning
none reported:

- `skill-docs`: read `SKILL.md`, `references/`, or the project README
- `corpus-docs`: read `corpus/README.md`, `PROOF.md`, or this file
- `used-tool`: ran this tool or skill on their own writing
- `other-detector`: ran another AI-text detector on their own writing
- `tells-lists`: read published lists of AI writing tells elsewhere
- `unknown`: did not answer

Primary cells take rows whose list is empty or holds only `tells-lists`.
Any other value moves the row to the sensitivity slice.

Code this needs, in a later PR: a generic external-JSONL dataset loader with
schema and hash checks, the attempt ledger, paired and source-clustered
intervals, the seeded one-paragraph-per-output rule, a preregistered
`contextMode` per register, and the contamination checks. Each should be
exercised on a fixture through `fetch`, `verify` and `fp-measure.js` before
any collection.

## Decisions

Recorded by the maintainer on 2026-11-29:

- Storage: external hosting under a separate data license, with hashes and
  metadata in this repository. See Storage, above.
- Provider terms: proceed with OpenAI, Anthropic and Google. The maintainer
  treats fitting the detector's score weights on these outputs as outside the
  quoted model-building clauses. See Provider terms, above.

Still open:

- Funding. Either central API credits pay for leg B runs, or volunteers run
  them on their own API keys. Central credits make it easier to pin models,
  interleave runs and keep one ledger. Volunteer keys cost the project
  nothing, but runs are harder to pin and coordinate. At the floor of six
  targets × about 120 tasks × two families, a batch is about 1,440 calls, and
  two models per family doubles that. No choice has been made.
- Leg A's role: a separately reported sample, as here, or the primary set, as
  #72 first proposed.
- Models per family: one, which is enough for the #125 revisit, or more, which
  a claim about a whole family needs.
- The blind side: who writes and hosts the packet, recruits at least six
  template authors per register who haven't read the catalog, and finds the
  checker.
- Further families: Meta, Mistral, xAI, DeepSeek or others, each after its
  terms are checked.

## Bias that remains

The protocol narrows the prompt problem. It does not remove:

- The catalog is public. Current models may have read this repository and
  much else written about AI tells. Blinding prompt writers cannot change what
  the model learned.
- Nobody is fully blind. Lists of AI tells circulate widely, and exposure
  answers are self-reports. Typed fields and script extraction matter more
  than the questionnaire.
- Templates still choose words. Several templates per register reduce this
  but do not separate template effects from register effects completely.
- The frame author knows the catalog. Queries and eligibility rules are
  fixed in advance, but someone still chose which sources to query.
- Era mismatch. Human sources are mostly pre-2023; tasks are current.
  Topic drift will show up as a difference that is neither human nor machine.
- Defaults are one setting. Real users run system prompts, memory and other
  settings. Leg B measures the model as shipped through its API, and chat-UI
  results are not comparable to it.
- Silent model changes. Pinned identifiers reduce drift; they cannot rule
  out server-side changes during a batch.
- Leg A self-selection. Volunteers choose what to submit, and even with a
  neutral call they are not typical users.
- Default instructions are partly unknown. A provider can apply instructions
  that the request does not contain and its docs do not describe. Recording
  the documented defaults does not rule that out.
- Length differs by family. Default verbosity varies, and the score's length
  normalization and the rhythm checks respond to length. Reports include
  length-matched slices, but length is part of what a family does.
- The detector runs in one mode. Until a per-register `contextMode` is
  added, results cannot validate the skill's register-specific tolerance
  settings.
- Co-design. This protocol was drafted by Claude and critiqued by GPT and
  Gemini models, which belong to the families it would measure.
