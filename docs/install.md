# Install avoid-ai-writing

Per-host install steps for the skill. The [README](../README.md#installation--usage)
has the short version for each host. To try the detector before installing,
[check a draft in your browser](https://chainofthought.show/ai-writing/?utm_source=github&utm_medium=referral&utm_campaign=repo-install&utm_content=avoid-ai-writing).

## Install the complete skill directory

Use the plugin install below or clone the repository into your agent's skills directory. Keep `SKILL.md` with `references/patterns.md`: the entry file loads the catalog before auditing. The bundled `scripts/`, `detector/`, and `examples/` provide optional mechanical verification.

For a single-file rules field, use [`dist/avoid-ai-writing.md`](../dist/avoid-ai-writing.md) (roughly 150 KB; measure it with `wc -c`). It includes every rule and profile, with manual fallbacks for commands unavailable outside the bundle. Some rules and instructions fields hold far less than that, so check the size limits under [Other agents](#other-agents) before pasting. Do not copy the slim entry file alone. Older installers that fetch only root `SKILL.md` omit its required reference; use a directory install instead.

## Claude Code

**Option 1: Clone into skills directory**

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing ~/.claude/skills/avoid-ai-writing
```

Then invoke it with `/avoid-ai-writing <your text>`.

**Option 2: Copy a self-contained file**

Download `dist/avoid-ai-writing.md` and place it in any directory that Claude Code can read. Reference it in your `CLAUDE.md`:

```markdown
- Editing for AI patterns → read `path/to/avoid-ai-writing.md`
```

**Option 3: Use as a slash command**

Optional alias. Claude Code names a command after its file, so use a different name from `avoid-ai-writing`. If you've done Option 1, the skill already answers to `/avoid-ai-writing` and a command file with the same name would collide with it. Create a command file (e.g., `~/.claude/commands/clean-ai-writing.md`):

```markdown
---
description: Audit and rewrite content to remove AI writing patterns
---

$ARGUMENTS

Read and follow the instructions in ~/.claude/skills/avoid-ai-writing/SKILL.md
```

Then use `/clean-ai-writing <your text>` in Claude Code.

### Windows

In PowerShell, use your profile folder in place of `~`:

```powershell
git clone https://github.com/conorbronsdon/avoid-ai-writing "$env:USERPROFILE\.claude\skills\avoid-ai-writing"
```

For [OpenClaw](#openclaw) and [Hermes](#hermes), swap the same way: `"$env:USERPROFILE\.openclaw\skills\avoid-ai-writing"` and `"$env:USERPROFILE\.hermes\skills\writing\avoid-ai-writing"`. The [Codex](#openai-codex) command uses a path inside your repository and works as written.

## Claude Cowork — install as a plugin

[Cowork](https://claude.com/product/cowork) loads skills only from **installed plugins** — it doesn't scan `~/.claude/skills/`, so a bare clone (the Claude Code steps above) won't be discovered there. This repo doubles as a single-plugin [marketplace](https://code.claude.com/docs/en/plugin-marketplaces), so install it as a plugin instead:

```bash
/plugin marketplace add conorbronsdon/avoid-ai-writing
/plugin install avoid-ai-writing@conorbronsdon-skills
/reload-plugins   # or restart the session, to activate the skill
```

In the Cowork desktop app, do the same from **Customize → Plugins → Add marketplace from GitHub** (`conorbronsdon/avoid-ai-writing`), then install **avoid-ai-writing**. The skill auto-triggers from phrases like "remove AI-isms." New releases arrive when the plugin's version is bumped — run `/plugin marketplace update` to pull them.

The same plugin install works in Claude Code if you'd rather have a versioned, updatable plugin than the file clone above.

The plugin has been submitted to Anthropic's plugin directory and is waiting for review. Until it's listed there, install it from this repository's marketplace as shown above. The directory version comes from `plugins/avoid-ai-writing-directory/`. It has the same skill, catalog and examples but leaves out the bundled Node commands, because the directory accepts only Markdown, text, JSON, YAML and images; its skill applies the manual fallbacks instead. Install from the marketplace if you want the deterministic quote, house-style, and preservation checks.

> Prefer not to install a plugin? Copy `dist/avoid-ai-writing.md` into a folder connected to your Cowork session and tell the agent to follow `./avoid-ai-writing.md` — works as a one-off, no auto-trigger.

## Google Antigravity

With the [Antigravity CLI](https://antigravity.google/docs/plugins?tab=cli)
installed, clone this repository and install its bundled plugin directory:

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing
cd avoid-ai-writing
agy plugin validate plugins/avoid-ai-writing
agy plugin install ./plugins/avoid-ai-writing
agy plugin list
```

The Antigravity manifest lives in
`plugins/avoid-ai-writing/.antigravity-plugin/plugin.json`; install
`plugins/avoid-ai-writing` rather than the repository root. Check that
`avoid-ai-writing` is enabled in `agy plugin list`; if disabled, run
`agy plugin enable avoid-ai-writing`. Then ask the agent to audit or rewrite
a draft using the avoid-ai-writing skill.

**Without the CLI (Antigravity app or IDE):** copy the
`plugins/avoid-ai-writing` folder from a clone into `.agents/plugins/` at
the root of a workspace (that project only) or into
`~/.gemini/config/plugins/` (every workspace). See
[manual plugin installation](https://antigravity.google/docs/plugins). In
the IDE, the Customizations dropdown in the agent side panel shows whether
the plugin's skill loaded.

## OpenClaw

**Option 1: [Install from ClawHub](https://clawhub.ai/conorbronsdon/avoid-ai-writing)**

```bash
clawhub install avoid-ai-writing
```

The `clawhub` command is the ClawHub CLI from npm (`npm install -g clawhub`, or run it once with `npx clawhub install avoid-ai-writing`). It installs into `./skills` under the current directory; pass `--workdir` or `--dir` to install somewhere else.

**Option 2: Clone into skills directory**

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing ~/.openclaw/skills/avoid-ai-writing
```

## Cursor

Drop the ported rule into your project's `.cursor/rules/`:

```bash
mkdir -p .cursor/rules
curl -o .cursor/rules/avoid-ai-writing.mdc \
  https://raw.githubusercontent.com/conorbronsdon/avoid-ai-writing/main/cursor-rules/avoid-ai-writing.mdc
```

See [`cursor-rules/README.md`](../cursor-rules/README.md) for activation globs and trigger phrases. The port has the same rules, tier vocabulary, context profiles, and modes as the Claude Code skill, but ships without its scripts: the detector does not run, so audits are model-only, and the preservation validator, `--style` checker, and quote normalizer become manual steps.

## Hermes

Drop the skill into Hermes's skills directory — it then appears automatically as `/avoid-ai-writing`, no registration needed:

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing ~/.hermes/skills/writing/avoid-ai-writing
```

## OpenAI Codex

Codex reads [Agent Skills](https://developers.openai.com/codex/skills) in the same `SKILL.md` format. Put it in `.agents/skills/` at the repo root, or `~/.agents/skills/` to use it across all your projects:

```bash
git clone https://github.com/conorbronsdon/avoid-ai-writing .agents/skills/avoid-ai-writing
```

## Native ChatGPT and Codex plugin package

Published in the [OpenAI Plugins Directory](https://chatgpt.com/plugins/plugins_6a9b77b18b8881918efa9c1255868164); install it there for ChatGPT or Codex.

The [plugin package](../OPENAI_PLUGIN.md) keeps the canonical `SKILL.md` as its editorial authority and provides seven focused Skills:

- `avoid-ai-writing` — uses the canonical audit and rewrite instructions
- `avoid-ai-writing-router` — routes mixed and multi-stage requests
- `ai-writing-detector` — runs the bundled deterministic detector
- `voice-preserving-rewriter` — rewrites returned text while retaining voice
- `file-edit-in-place` — edits only explicitly named files
- `preservation-verifier` — checks meaning and constraints before and after a rewrite
- `false-positive-reviewer` — reviews detector findings that need context

From a cloned checkout, build and validate the package with:

```bash
python3 scripts/package-openai-plugin.py . /tmp/avoid-ai-writing.zip --json
python3 scripts/validate-openai-plugin.py . --json
```

## Other agents

Use the destination below for your tool. Measure the downloaded file with `wc -c dist/avoid-ai-writing.md` for its exact UTF-8 byte count before comparing byte limits; character limits count characters instead.

| Tool | Where to put it | Size limit |
|------|-----------------|------------|
| **Windsurf** | clone the skill directory into `.devin/skills/avoid-ai-writing/` (`.windsurf/skills/avoid-ai-writing/` is also supported) ([skills docs](https://docs.windsurf.com/windsurf/cascade/skills)) | Workspace rule files are limited to 12,000 characters ([rules docs](https://docs.windsurf.com/windsurf/cascade/memories)), so the single file does not fit in `.windsurf/rules/` |
| **Cline** | `.clinerules/avoid-ai-writing.md` | None documented; rules use context tokens on every task ([docs](https://docs.cline.bot/features/cline-rules)) |
| **GitHub Copilot** (VS Code) | paste into `.github/copilot-instructions.md` | None documented ([docs](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions)) |
| **Claude.ai Projects** | paste `dist/avoid-ai-writing.md` into the project's custom instructions | None documented ([docs](https://support.claude.com/en/articles/9519177-how-can-i-create-and-manage-projects)) |
| **ChatGPT** | install the [native plugin package](#native-chatgpt-and-codex-plugin-package), or upload `dist/avoid-ai-writing.md` as a Custom GPT Knowledge file | A Custom GPT's Instructions field holds far less than the file; do not paste it there |

For a Custom GPT Knowledge upload, add a short instruction directing the GPT to consult `avoid-ai-writing.md` when auditing or rewriting prose. Knowledge files supply reference material; uploading one alone does not activate the skill. Test the GPT in Preview with an example from the [README](../README.md#full-example) before relying on it ([GPT configuration docs](https://help.openai.com/en/articles/8554397-creating-a-gpt)).

## Update or uninstall

| Installed with | Update | Uninstall |
|---|---|---|
| Claude Code or Cowork plugin | `/plugin marketplace update conorbronsdon-skills`, then `/plugin update avoid-ai-writing@conorbronsdon-skills` | `/plugin uninstall avoid-ai-writing@conorbronsdon-skills` |
| `git clone` | Run `git pull` in the cloned folder | Delete the cloned folder. For the Claude Code clone, also delete `~/.claude/commands/clean-ai-writing.md` if you added that alias |
| Antigravity CLI | Run `git pull` in the clone, then `agy plugin uninstall avoid-ai-writing` and `agy plugin install ./plugins/avoid-ai-writing` | `agy plugin uninstall avoid-ai-writing`, then delete the clone |
| Antigravity folder copy | Run `git pull` in the clone and replace the copied folder | Delete `avoid-ai-writing` from `.agents/plugins/` or `~/.gemini/config/plugins/`, then the clone |
| ClawHub | `npx clawhub update avoid-ai-writing` | `npx clawhub uninstall avoid-ai-writing` |
| A file of its own, such as the Cursor or Cline rule | Download the file again | Delete the file |
| Pasted into shared instructions, such as `.github/copilot-instructions.md` or a Claude.ai Project | Replace only the pasted skill text | Remove only the pasted skill text, and keep your other instructions |

Run the ClawHub commands from the folder you installed from, with the same `--workdir` or `--dir` if you used one.

Start a new session after updating so your agent loads the new version.
