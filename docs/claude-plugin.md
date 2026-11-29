# Avoid AI Writing: Claude plugin

Avoid AI Writing audits and rewrites prose to remove patterns that read as
machine-generated. It works in Claude Code, Cowork, and Claude chat on the
web and desktop.

## What it does

- Rewrite (the default): finds the patterns, rewrites the affected passages,
  and reports what changed.
- Detect only: say "scan this" or "don't rewrite" to get findings without
  edits.
- Edit in place: name a file ("edit `post.md` in place") to change it
  directly.
- Voice and house style: ask for a register ("blunt, for LinkedIn") or
  supply a JSON house-style config. The examples in
  [`examples/`](../examples/README.md) show the format.

The skill loads its pattern catalog,
[`references/patterns.md`](../references/patterns.md), before it audits. The
catalog describes each pattern with a fix and the cases to leave alone, such
as quoted material, code and technical terms.

## Using it

Ask in plain language: "remove the AI-isms from this draft," "audit this
README," or "rewrite this paragraph so it sounds like me." The skill triggers
from requests like these, so no command is needed.

## Differences from the marketplace plugin

The directory copy holds only Markdown, JSON and an icon. It leaves out the
bundled Node commands that mechanically check quote style, house-style
mechanics and preservation. Where a mode or config calls for one of those
checks, the skill applies it by hand and says it was not mechanically
verified. To get the bundled commands, install the plugin from this
repository's marketplace instead (see the
[README](../README.md#claude-cowork--install-as-a-plugin)).

## Data and support

The directory copy is a set of instructions for Claude. It runs no code of
its own and calls no external service. Claude processes the text you give it
under your Anthropic account; the developer receives none of it. See the
[privacy policy](../PRIVACY.md), the [terms](../TERMS.md), and
[support](../SUPPORT.md) for questions and bug reports.
