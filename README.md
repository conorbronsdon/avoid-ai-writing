<div align="center">

# avoid-ai-writing

Audit & rewrite content to remove AI writing patterns. A practical skill for any AI agent. Supports detect-only and edit-in-place modes, plus voice profiles.

[![GitHub stars](https://img.shields.io/github/stars/conorbronsdon/avoid-ai-writing?style=social)](https://github.com/conorbronsdon/avoid-ai-writing/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![npm version](https://img.shields.io/npm/v/avoid-ai-writing-detector.svg)](https://www.npmjs.com/package/avoid-ai-writing-detector)
[![detector](https://github.com/conorbronsdon/avoid-ai-writing/actions/workflows/detector-test.yml/badge.svg)](https://github.com/conorbronsdon/avoid-ai-writing/actions/workflows/detector-test.yml)
[![Podcast](https://img.shields.io/badge/Podcast-Chain_of_Thought-purple?style=flat-square)](https://chainofthought.show/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing)
[![X](https://img.shields.io/badge/X-@ConorBronsdon-black?style=flat-square&logo=x)](https://x.com/ConorBronsdon)

<img src="docs/demo.gif" alt="The bundled detector engine flagging 13 AI-writing patterns by category in a sample paragraph, then scoring the clean rewrite 0/100" width="800">
</div>

---

A writing skill for [Claude Code](https://docs.anthropic.com/en/docs/claude-code), Codex, [OpenClaw](https://github.com/openclaw/openclaw), [Hermes](https://github.com/NousResearch/hermes-agent), and any other [agentskills.io](https://agentskills.io)-compatible agent. Give it a draft and it:

1. **Finds** the patterns that make writing read as AI-generated, graded by severity (P0, P1, P2).
2. **Rewrites** the passages that need it, using only facts your draft supplies.
3. **Reviews** its own rewrite and makes one more editing pass if something still needs fixing.
4. **Reports** what changed and what it left for you to check.

It can also flag without rewriting, edit a file in place, or review a piece's structure. See [Using the skill](#using-the-skill).

**[Check a draft in your browser](https://chainofthought.show/ai-writing/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing)**, no install needed. Text stays in the browser; exported reports contain excerpts.

**[Make it sound like you](https://github.com/conorbronsdon/write-like-me)**, not just less like AI. Write Like Me is the companion skill: it learns your voice from pieces you wrote, then edits drafts to match.

**[Get the Chain of Thought newsletter](https://newsletter.chainofthought.show/subscribe?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing)**: free essays drawn from my conversations with people building AI, plus a note when a new episode is out.

> **Signals, not proof.** This is a writing-quality tool, not a verdict on who wrote something. The patterns it flags are more common in AI output, but people produce them too, especially under deadline, in an unfamiliar genre, or in a second language. Don't use its findings or score as the sole basis for a decision about a person: grading, academic integrity, hiring, publication, or attribution. See [What this skill is and isn't](SKILL.md#what-this-skill-is-and-isnt).

The rules and bundled detector are calibrated for English. Independently maintained [adaptations](#community--multilingual) cover other languages.

**On this page:** [Quick demo](#quick-demo) · [Install](#installation--usage) · [Using the skill](#using-the-skill) · [How it works](#how-it-works) · [Patterns](#pattern-reference) · [Full example](#full-example) · [Detector, CI and MCP](#run-the-detector) · [Companion tools](#companion-tools) · [Contributing](#contributing) · [Official sources](#official-sources-and-sponsorship)

## Quick demo

**Input:**
> Certainly! Acme Analytics, a vibrant startup nestled in the heart of Boulder's thriving tech ecosystem, has secured $40M in Series B funding — marking a watershed moment for the observability landscape. The platform serves as a unified hub, featuring real-time dashboards, boasting sub-second queries, and presenting a seamless integration layer. Moreover, experts believe Acme is poised to disrupt the market. In conclusion, the future looks bright!

**Final rewrite:**
> Acme Analytics, a Boulder-based startup, raised a $40M Series B. Its observability platform has real-time dashboards, runs queries in under a second, and includes an integration layer.

**Verification:** One editing pass. Review found no further justified in-scope edit; no deterministic preservation check ran in this prose-only demo.

**What it caught:** the chatbot opener ("Certainly!"), promotional modifiers, inflated significance, roundabout verbs, vague attribution, and the generic conclusion. The rewrite keeps the funding, location, and three product capabilities. It removes the unsupported market prediction without inventing an investor or an integration mechanism.

## Installation & Usage

### Install the complete skill directory

Use a plugin install or clone the repository into your agent's skills directory. Keep `SKILL.md` with `references/patterns.md`: the entry file loads the catalog before auditing. Don't copy the entry file alone. The commands below are the quickest path for each host; [`docs/install.md`](docs/install.md) has the full steps, including [Windows commands](docs/install.md#windows), a single-file version for rules fields, and how to [update or uninstall](docs/install.md#update-or-uninstall).

### Claude Code

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing ~/.claude/skills/avoid-ai-writing
```

Then invoke it with `/avoid-ai-writing <your text>`. For a versioned plugin you can update with `/plugin marketplace update`, use the marketplace commands under Cowork below instead. [Claude Code options](docs/install.md#claude-code) also cover a self-contained file and a slash-command alias.

### Claude Cowork — install as a plugin

Cowork loads skills only from installed plugins, so install this repository's marketplace plugin:

```bash
/plugin marketplace add conorbronsdon/avoid-ai-writing
/plugin install avoid-ai-writing@conorbronsdon-skills
/reload-plugins   # or restart the session, to activate the skill
```

In the Cowork desktop app, use **Customize → Plugins → Add marketplace from GitHub** (`conorbronsdon/avoid-ai-writing`), then install **avoid-ai-writing**. The same plugin works in Claude Code. [Plugin details](docs/install.md#claude-cowork--install-as-a-plugin) cover updates and the plugin-directory version.

### OpenAI Codex

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing .agents/skills/avoid-ai-writing
```

Run it from your repository's root. Clone into `~/.agents/skills/` instead to use it across all your projects.

### Native ChatGPT and Codex plugin package

Published in the [OpenAI Plugins Directory](https://chatgpt.com/plugins/plugins_6a9b77b18b8881918efa9c1255868164); install it there for ChatGPT or Codex. The install guide lists [the package's seven Skills and build commands](docs/install.md#native-chatgpt-and-codex-plugin-package).

### OpenClaw

```bash
npx clawhub install avoid-ai-writing
```

Run it from your OpenClaw workspace: it installs into `./skills` under the current directory. [OpenClaw details](docs/install.md#openclaw) cover a global `clawhub` install, other target directories, and the clone option.

### Google Antigravity

With the Antigravity CLI, run `agy plugin install ./plugins/avoid-ai-writing` from a clone. Without the CLI, copy the `plugins/avoid-ai-writing` folder into `.agents/plugins/` in a workspace or `~/.gemini/config/plugins/` for every workspace. [Antigravity details](docs/install.md#google-antigravity) cover validation and enabling the plugin.

### Cursor

```bash
mkdir -p .cursor/rules
curl -o .cursor/rules/avoid-ai-writing.mdc \
  https://raw.githubusercontent.com/conorbronsdon/avoid-ai-writing/main/cursor-rules/avoid-ai-writing.mdc
```

The port has no detector or scripts, so audits are model-only ([Cursor details](docs/install.md#cursor)).

### Hermes

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing ~/.hermes/skills/writing/avoid-ai-writing
```

It then appears as `/avoid-ai-writing`.

### Other agents

- **Windsurf:** clone the skill directory into `.devin/skills/avoid-ai-writing/`. The single file is too large for a Windsurf rule.
- **Cline:** save `dist/avoid-ai-writing.md` as `.clinerules/avoid-ai-writing.md`.
- **GitHub Copilot** (VS Code): paste the file into `.github/copilot-instructions.md`.
- **Claude.ai Projects:** paste the file into the project's custom instructions.
- **ChatGPT Custom GPT:** upload the file as a Knowledge file and add an instruction to consult it.

The [install guide](docs/install.md#other-agents) has each tool's size limit and documentation link.

<a id="triggering-the-skill"></a>

## Using the skill

Ask in plain language, such as "remove the AI-isms from this post" or "make this sound less like AI". The skill picks a mode from what you say, or you can set one:

| Mode | Say something like | What you get |
|---|---|---|
| **Rewrite** (default) | "Clean up AI writing in this paragraph" | One final version, a short summary of changes, and what was verified |
| **Detect** (`--mode detect`) | "Scan this, don't rewrite" | Findings grouped by severity, and which ones may be intentional |
| **Edit** (`--mode edit`) | "Edit `post.md` in place" | Small, targeted changes to a prose file, and a report of them. It refuses source code, configuration, and generated data |
| **Structure** (`--mode structure`) | "Audit the structure of this piece" | An outline and findings on order, thesis, threads, tangents, and vague references. No score and no rewrite. It skips docs and release notes |

In rewrite mode, ask for a detailed audit if you want every finding quoted. Clean input can come back unchanged.

These options work with the skill, not the detector's command line:

| Option | What it does |
|---|---|
| `--voice-profile PATH` | Matches your own voice, from a [Write Like Me](https://github.com/conorbronsdon/write-like-me) profile |
| `--sample PATH` | Matches one piece you wrote for the same audience |
| `--voice NAME` | Sets the register: casual, professional, technical, warm, or blunt |
| `--context NAME` | Sets how strict to be for the audience: linkedin, blog, technical-blog, investor-email, docs, or casual |
| `--iterate 1` | Stops after the first editing pass. The default allows two |
| `--receipt` | Adds [a record of each edit](docs/edit-receipts.md). `--receipt json` returns it as data |
| `--style PATH` | Applies [a house-style config](docs/house-style.md) you supply |

```text
/avoid-ai-writing --mode rewrite --voice-profile voice.newsletter.md --file draft.md
/avoid-ai-writing --mode edit --sample previous-post.md --file draft.md
```

More detail: [how personal voice works](SKILL.md#personal-voice-in-rewrite-and-edit), the [glossary](GLOSSARY.md), the [offline playground](playground/) for comparing a revision with its original, and the [experimental repetition review](docs/repetition.md) for repeated passages.

<a id="why-a-skill-not-just-a-prompt"></a>

## How it works

A one-shot "make this sound human" prompt catches the obvious patterns. This skill works from a written catalog with limits on what it may change:

- **Specific fixes.** Each flagged word has a plainer alternative: "leverage" becomes "use".
- **Your facts only.** It doesn't invent names, numbers, or sources to replace a vague claim. It cuts the claim or flags it for you to check.
- **Strictness fits the context.** A LinkedIn post, a technical blog, and an investor email get [different tolerances](references/patterns.md#tolerance-matrix).
- **Formatting survives.** Lists, poetry, code, and addresses keep their line breaks. Stray hard wraps are removed only where they would show.
- **One final version.** Review and correction happen before you see the result, so you don't have to choose between drafts.

What it draws on:

- **78 pattern categories**, listed in [`references/patterns.md`](./references/patterns.md). CI checks this count against the catalog.
- **116-entry word replacement table across 3 tiers + 10 Tier 3 phrases.** Tier 1 words are flagged unless a listed exception applies, Tier 2 words when they cluster, and Tier 3 words at high density. The [glossary](GLOSSARY.md) explains how each tier counts as evidence.

<!-- Old section links land here; the tables are in docs/pattern-examples.md. -->
<a id="content-patterns"></a>
<a id="language-patterns"></a>
<a id="structure-patterns"></a>
<a id="communication-patterns"></a>
<a id="meta-patterns"></a>
<a id="structural-detection-v34"></a>
<a id="ai-tool-fingerprints--later-additions-v3538"></a>
<a id="conversational-register-patterns-v315"></a>
<a id="share-post-framing-v320"></a>
<a id="narrated-candor-v321"></a>
<a id="unnecessary-hyphenation-v324"></a>

## Pattern reference

A few of the patterns it looks for:

| Pattern | Before | After |
|---|---|---|
| **Significance inflation** | "marking a pivotal moment in the evolution of..." | State the supported event; do not invent a date or purpose |
| **Vague attributions** | "Experts believe it plays a crucial role" | Request the source, or flag the claim for verification |
| **Copula avoidance** | "serves as... features... boasts" | "is... has" |
| **Synonym cycling** | "developers... engineers... practitioners... builders" | "developers" (repeat the clear word) |
| **Inline-header lists** | "**Speed:** Speed improved by..." | Write the point directly |
| **Generic conclusions** | "The future looks bright," "Only time will tell" | Specific closing thought or cut |
| **Unfilled placeholders** | `[Your Name]`, `[INSERT SOURCE]`, `2025-XX-XX` | Fill in with real content or delete |

[`references/patterns.md`](./references/patterns.md) is the full catalog. For more before and after examples, see:

[Content patterns](docs/pattern-examples.md#content-patterns) · [Language patterns](docs/pattern-examples.md#language-patterns) · [Structure patterns](docs/pattern-examples.md#structure-patterns) · [Communication patterns](docs/pattern-examples.md#communication-patterns) · [Meta patterns](docs/pattern-examples.md#meta-patterns) · [Structural detection](docs/pattern-examples.md#structural-detection-v34) · [AI-tool fingerprints & later additions](docs/pattern-examples.md#ai-tool-fingerprints--later-additions-v3538) · [Conversational-register patterns](docs/pattern-examples.md#conversational-register-patterns-v315) · [Share-post framing](docs/pattern-examples.md#share-post-framing-v320) · [Narrated candor](docs/pattern-examples.md#narrated-candor-v321) · [Unnecessary hyphenation](docs/pattern-examples.md#unnecessary-hyphenation-v324)

The catalog and the [detector engine](./detector/) use different counts on purpose. The engine implements 59 `type` categories because it splits the vocabulary tiers and adds statistical signals that only work as math over a whole document. [`detector/CATEGORIES.md`](./detector/CATEGORIES.md) maps the two.

## Full Example

**Before (AI-generated):**

> Certainly! Here's a comprehensive overview of Acme's Series B.
>
> Acme Analytics, a vibrant startup nestled in the heart of Boulder's thriving tech ecosystem, has secured $40M in Series B funding — marking a watershed moment for the company and the observability landscape at large. The round was led by Sequoia, with participation from Andreessen Horowitz, Y Combinator, and Index Ventures, underscoring the robust investor confidence in Acme's vision.
>
> The platform serves as a unified hub for engineering teams, featuring real-time dashboards, boasting sub-second query performance, and presenting a seamless integration layer. It's not just another monitoring tool — it's a paradigm shift in how organizations navigate complex distributed systems. Experts believe Acme is poised to disrupt the $15B observability market. Studies show that companies utilizing comprehensive monitoring solutions can ascertain issues 40% faster.
>
> - 🚀 **Performance:** The platform streamlines incident response, empowering engineers to resolve issues faster.
> - 💡 **Scale:** Acme fosters collaboration across teams, from frontend developers to SRE practitioners to platform builders to infrastructure engineers.
> - ✅ **Adoption:** Customer adoption continues to accelerate, reflecting broader industry trends.
>
> Moreover, Acme's approach showcases the potential of modern observability — symbolizing a shift toward proactive monitoring, reflecting years of R&D investment, and highlighting the intricate interplay between data collection and actionable intelligence. Despite challenges common in the crowded monitoring space, Acme continues to thrive. In order to fully capitalize on this momentum, the company plans to expand its go-to-market endeavors.
>
> In conclusion, the future looks bright for Acme Analytics. Only time will tell how this game-changer will reshape the observability paradigm. Feel free to reach out if you'd like more details!

**After (cleaned up):**

> Acme Analytics, a Boulder-based startup, raised a $40M Series B led by Sequoia, with participation from Andreessen Horowitz, Y Combinator, and Index Ventures.
>
> Its observability platform gives engineering teams real-time dashboards, queries that run in under a second, and an integration layer. The platform helps engineers resolve incidents faster and supports collaboration across frontend, SRE, platform, and infrastructure teams. Customer adoption is accelerating. Acme has invested in R&D for years and plans to expand its go-to-market work in a crowded monitoring market.

**Claims needing sources:** The input attributes a prediction about a $15B market to unnamed experts and a 40% improvement in issue identification to unspecified studies. Verify those sources before publishing the claims. The rewrite leaves them out; it does not replace them with invented benchmarks, customers, or plans. The product and adoption statements above also remain supplied claims, not independently verified facts.

**What the skill caught:** chatbot framing, promotional modifiers, inflated significance, roundabout verbs, repeated role synonyms, empty contrast, list decoration, vague attribution, filler, and generic closing language. The rewrite preserves the named investors and supplied capabilities, consolidates the team list, and flags the unsupported market and study claims for verification.

That's 35+ AI tells.

## Run the detector

The skill ships a deterministic, zero-dependency detection engine in
[`detector/`](./detector/) — the same engine the rules above
describe, as runnable code. It works in Node (`>=18`) and the browser with no
build step.

It's also the single source of the numeric score: the skill itself (and `detect` mode) report *which* patterns are present and how severe (P0/P1/P2), and the engine is what turns those into one computed 0–100 `score`. There's deliberately no second, prose-estimated score in `SKILL.md` — one scorer, not two.

```bash
npm install avoid-ai-writing-detector
```

The npm package includes the detector runtime and CLI entry points, but not the
repository's `scripts/` utilities. Clone the repository to run those scripts.

```js
const AIDetector = require("avoid-ai-writing-detector");
const { score, label, issues } = AIDetector.analyzeText("Your text here…");
console.log(score, label, issues.length);
```

### Score a file or piped text from the command line

```bash
npx --package avoid-ai-writing-detector avoid-ai-writing draft.md
```

The CLI prints the `analyzeText()` result as JSON. The detector guide covers [piped input, global install, and exit codes](docs/detector-cli-and-action.md#score-a-file-or-piped-text-from-the-command-line).

### Gate prose in GitHub Actions or pre-commit

The gate fails a file whose deterministic finding count exceeds a threshold, as a GitHub Action or a pre-commit hook. The [gate guide](docs/detector-cli-and-action.md#gate-prose-in-github-actions-or-pre-commit) has the workflow and hook config, step outputs, the `--json` schema, threshold calibration, Markdown source masking, and ignore markers.

### Use the detector over MCP

[`avoid-ai-writing-mcp`](https://github.com/conorbronsdon/avoid-ai-writing-mcp) wraps the published detector as a local stdio MCP server with three read-only tools and no rewrite tool. [`docs/mcp.md`](docs/mcp.md) covers what it exposes and how it pins its detector version; the MCP repository owns the install steps.

### Check protected content after a rewrite

`detector/validate.js` compares an original and a rewritten file and checks protected content and structure, such as code, frontmatter, URLs, and headings. A pass does not verify meaning. [`docs/preservation-validator.md`](docs/preservation-validator.md) has the commands and the advisory policy.

**Does it pass its own pass?** [`PROOF.md`](./PROOF.md) scores this repo's
documentation with this repo's detector and publishes the result, including two
defects the scan found in our own work. `npm run self-scan` reproduces it, and
CI fails when a document drifts past its budget.

## Companion tools

This skill checks whether a draft reads like a model wrote it. These free skills cover the steps around it, and each works on its own.

| When you want to | Use |
|---|---|
| Plan what to write next | [managing-editor](https://github.com/conorbronsdon/managing-editor) helps you choose the next newsletter issue and build a calendar that fits your hours. |
| Sound like yourself | [write-like-me](https://github.com/conorbronsdon/write-like-me) builds a voice profile from your own writing. Pass it to this skill with [`--voice-profile`](SKILL.md#personal-voice-in-rewrite-and-edit). |
| Check the claims | [fact-check](https://github.com/conorbronsdon/fact-check) tries to refute each claim against a primary source. [Run it before this skill](#pre-publish-pipeline). |

## Pre-publish pipeline

This skill answers one question: does the draft sound like a model? Run [fact-check](https://github.com/conorbronsdon/fact-check?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing) first to answer the other one: are the claims true? It pulls out the specific claims it can check (numbers, dates, names, quotes, firsts), tries to refute each against a primary source, and returns a verdict per claim. It flags and never edits, and a claim it couldn't settle is marked unverified, not passed.

Run it before this skill, so the rewrite starts from claims you've already fixed. A rewrite can still change or add a claim, so check any claim that changed before you publish: the first pass covered the earlier draft, not the final text.

Install both as Claude Code plugins from this repo's marketplace:

```text
/plugin marketplace add conorbronsdon/avoid-ai-writing
/plugin install avoid-ai-writing@conorbronsdon-skills
/plugin install fact-check@conorbronsdon-skills
```

For other agents, clone each repo into your skills directory, as in [Installation & Usage](#installation--usage).

For a second opinion, draft with one model family and audit with another: [`docs/cross-model-workflow.md`](docs/cross-model-workflow.md) explains why and how.

## House style is a different job

This skill removes AI-writing tells. It doesn't enforce a published style guide and ships none; the optional `--style` input takes a house-style config you supply. [`docs/house-style.md`](docs/house-style.md) covers that config, the quote normalizer, and why paywalled guides get no implementation here. For Google, Microsoft, Red Hat, or Salesforce style in CI, use [Vale](https://github.com/vale-cli/vale). This repository also generates a Vale style from the detector's pattern tables; [`vale/README.md`](vale/README.md) covers it.

## More from me

I run agents against my own email, money, and publishing, so I build the
guardrails first.

[Follow me on GitHub](https://github.com/conorbronsdon) for new tools and practical examples from maintaining them.

- [What I'm building](https://conorbronsdon.com/builds/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing) — public projects across agent skills, MCP servers, creator tools, and Mojo.
- [Chain of Thought](https://chainofthought.show/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing) — conversations with the people shipping AI systems.
- [repo-audit](https://github.com/conorbronsdon/repo-audit) — checks whether repository claims are enforced, advisory, or guidance.
- [grokkable-output](https://github.com/conorbronsdon/grokkable-output) — makes agent replies readable in one pass: verdict first, claims that trace to evidence.
- [context-drift](https://github.com/conorbronsdon/context-drift) — finds copied facts, vendored skills, and agent instruction files that have gone stale.
- [agent-skill-builder](https://github.com/conorbronsdon/agent-skill-builder) — builds agent skills with spec-current frontmatter and a validator that fails on drift.
- [demo-gif-skill](https://github.com/conorbronsdon/demo-gif-skill) — adds a reproducible demo GIF to a repo's README.
- [postlint-mcp](https://github.com/conorbronsdon/postlint-mcp) — checks a social post against each platform's real character limits over MCP.

## Credits

Pattern research informed by:
- [Pangram Labs](https://www.pangram.com/) AI detection research — structural regularity insights, vocabulary flags from a decoder-only classifier trained on 28M human documents
- Wikipedia's [Signs of AI-generated text](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) documentation — the canonical reference for AI writing tells, maintained by Wikipedia editors
- [blader/humanizer](https://github.com/blader/humanizer) Claude Code skill
- [brandonwise/humanizer](https://github.com/brandonwise/humanizer) — tiered vocabulary system, statistical analysis research (burstiness, sentence length variation, trigram repetition), and rewrite philosophy
- [OpenClaw](https://github.com/openclaw/openclaw) humanizer skill ecosystem — community patterns and vocabulary research

Pull requests get an automated first-pass review from [Qodo Merge](https://github.com/marketplace/qodo-merge-pro-for-open-source), free through Qodo's open source program. Thanks to the Qodo team for supporting OSS maintainers.

Authored by [Conor Bronsdon](https://github.com/conorbronsdon) · [LinkedIn](https://www.linkedin.com/in/conorbronsdon/) · [Chain of Thought podcast](https://chainofthought.show/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing) · [Newsletter](https://newsletter.chainofthought.show/subscribe?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing)

## Contributing

Reports of false positives, new patterns, and fixes are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md) covers how to choose an issue, what evidence a new rule needs, and how to run the tests.

- [Report a false positive](https://github.com/conorbronsdon/avoid-ai-writing/issues/new?template=false_positive.yml)
- [Propose a pattern](https://github.com/conorbronsdon/avoid-ai-writing/issues/new?template=pattern_proposal.yml)
- [Add or link a language adaptation](docs/community.md)

## Community / Multilingual

Independently maintained adaptations cover German, French, Italian, Romanian, Swedish, European Portuguese, Brazilian Portuguese, and Russian. [`docs/community.md`](docs/community.md) lists them with their maintainers and limitations, and explains how to get an adaptation linked.

## Official sources and sponsorship

These are the official channels for this project:

- This repository, [`conorbronsdon/avoid-ai-writing`](https://github.com/conorbronsdon/avoid-ai-writing), including its [releases](https://github.com/conorbronsdon/avoid-ai-writing/releases) and the Claude plugin marketplace it hosts
- [ClawHub](https://clawhub.ai/conorbronsdon/avoid-ai-writing)
- The [OpenAI Plugins Directory](https://chatgpt.com/plugins/plugins_6a9b77b18b8881918efa9c1255868164)
- npm: [`avoid-ai-writing-detector`](https://www.npmjs.com/package/avoid-ai-writing-detector) and [`avoid-ai-writing-mcp`](https://www.npmjs.com/package/avoid-ai-writing-mcp), which has [its own repository](https://github.com/conorbronsdon/avoid-ai-writing-mcp)
- GitHub Marketplace: the [Avoid AI Writing Gate](https://github.com/marketplace/actions/avoid-ai-writing-gate) action
- The [browser checker](https://chainofthought.show/ai-writing/?utm_source=github&utm_medium=referral&utm_campaign=repo-readme&utm_content=avoid-ai-writing) on chainofthought.show

The [Chrome extension](https://chromewebstore.google.com/detail/avoid-ai-writing/blgifnkgdfbihjjclpddmjlnidbdihhl) is also mine, but it's no longer maintained and runs an older set of patterns. Use the browser checker instead.

Skill directories and catalogs that copy `SKILL.md` from this repository are run by other people. They can fall behind the latest release, so compare the `version` in their copy's frontmatter with the [latest release](https://github.com/conorbronsdon/avoid-ai-writing/releases/latest). I don't control those pages and can't sell space on them.

**No paid placements.** The skill, pattern catalog, detector, and docs contain no paid mentions, links, or product recommendations, and I decline requests to add them. The [thanks to Qodo](#credits) is for free pull request reviews through its open source program; it isn't a paid placement.

**Sponsorship.** If this project saves you or your team time, you can support it through [GitHub Sponsors](https://github.com/sponsors/conorbronsdon) or [Buy Me a Coffee](https://buymeacoffee.com/conorbronsdon). Company sponsors get a disclosed acknowledgment in this README. Sponsorship buys no say over rules, categories, detector output, or recommendations. Products whose main purpose is AI-text detection or getting past detectors aren't a fit, because the skill's flags are signals, not proof of authorship.

---

## Disclaimer

*This is an independent personal project, not affiliated with, sponsored by, or endorsed by any company. All views expressed are my own.*

## License

MIT
