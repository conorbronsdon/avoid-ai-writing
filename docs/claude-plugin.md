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

## Examples

Ask in plain language. The skill triggers from requests like these, so no
command is needed.

1. "Remove the AI-isms from this draft: *In today's fast-paced landscape, our
   platform serves as a testament to innovation.*" You get the issues found, a
   rewrite and a list of changes.
2. "Scan this README for AI writing patterns, but don't rewrite it." You get
   the findings, each quoted with the rule behind it, and no edits.
3. "Edit `post.md` in place." Claude changes only the passages with a finding
   and lists each edit. If you also ask for a voice, such as "warm", it can
   reword other passages to match, but not quotes, code or other protected
   content.
4. "Check the structure of this essay." Claude reviews how the piece is built,
   such as sections that all follow one shape, and leaves the wording alone.

## Two versions

This page describes the version submitted to Anthropic's plugin directory. The
version in this repository's own marketplace has the same skill plus commands
and Node scripts. Claude can run those scripts on your computer to find
patterns, compare drafts, and check quote style, house style and preserved
content. They run locally and send nothing. The sections below don't cover
those scripts.

## What it reads, changes and sends

The plugin is one skill: Markdown instructions, a pattern catalog, two sample
JSON style configs and an icon.

- It runs no code. It has no scripts, hooks, commands, agents or MCP servers.
- It sends nothing anywhere and fetches nothing. All of its instructions ship
  in the plugin.
- It installs nothing, asks for no key or account, and changes no settings.
- It reads the text you give it and any file you name. It edits a file only
  when you ask for that.

Claude processes your text under your Anthropic account; the developer
receives none of it.

## Limits

- The rules are written for English.
- The findings are signs of a style, not proof of who wrote a text. Don't use
  them as the only basis for a decision about a person.
- Quote style, house-style rules and preserved content are checked by Claude's
  own reading, not by a program, and the output says so.

## Sources, privacy and support

The rules name the studies and projects they draw on. The project's
[public repository](https://github.com/conorbronsdon/avoid-ai-writing) links
each one. See the
[privacy policy](../PRIVACY.md), the [terms](../TERMS.md), and
[support](../SUPPORT.md) for questions and bug reports. Licensed under MIT.
