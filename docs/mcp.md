# Use the detector over MCP

[`avoid-ai-writing-mcp`](https://github.com/conorbronsdon/avoid-ai-writing-mcp)
wraps the published detector as a local stdio MCP server. It pins one exact
detector version (see `dependencies` in the MCP repo's `package.json`), so its
scores can differ from the current CLI. For the current
rules, use the CLI or the GitHub Action; the MCP server picks up detector
changes only when it publishes a new release. It exposes two
read-only tools: `score_text` for a compact result and `audit_text` for the full
list of findings, suggestions, statistics, and highlighted sentence regions.
The server calls no model and sends no text to a network service. It
intentionally has no rewrite tool; rewriting stays in the skill, where the
agent can apply the full editorial rules and preservation guardrails. The
[MCP repository](https://github.com/conorbronsdon/avoid-ai-writing-mcp) owns
the install steps for Claude Code and configuration examples for other MCP
hosts. The Claude plugin does not include or install the server.
