#!/usr/bin/env bash
# Regenerate plugin copies from canonical repository sources.
# Root SKILL.md, references/patterns.md, detector resources, scripts/, and examples/ are
# sources of truth. scripts/detect.js in the bundled skill copies is the one exception:
# its source is skills/ai-writing-detector/scripts/detect.js, which resolves the
# engine in either layout.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
src="$repo_root/SKILL.md"
# The contents list in references/patterns.md is generated from its headings.
node "$repo_root/scripts/patterns-contents.js"
node "$repo_root/scripts/flatten-skill.js"
claude_dest="$repo_root/plugins/avoid-ai-writing/skills/avoid-ai-writing/SKILL.md"
openai_dest="$repo_root/skills/avoid-ai-writing/SKILL.md"
patterns_src="$repo_root/detector/patterns.js"
validate_src="$repo_root/detector/validate.js"
categories_src="$repo_root/detector/CATEGORIES.md"
check_style_src="$repo_root/scripts/check-style.js"
markdown_prose_src="$repo_root/scripts/markdown-prose.js"
html_entity_names_src="$repo_root/scripts/html-entity-names.js"
normalize_quotes_src="$repo_root/scripts/normalize-quotes.js"
receipt_src="$repo_root/scripts/edit-receipt.js"
diff_spans_src="$repo_root/scripts/diff-spans.js"
detect_src="$repo_root/skills/ai-writing-detector/scripts/detect.js"
examples_src="$repo_root/examples"
canonical_skill_root="$repo_root/skills/avoid-ai-writing"
canonical_detector_dest="$canonical_skill_root/detector"
canonical_scripts_dest="$canonical_skill_root/scripts"
detector_patterns_dest="$repo_root/skills/ai-writing-detector/scripts/patterns.js"
verifier_patterns_dest="$repo_root/skills/preservation-verifier/scripts/patterns.js"
verifier_validate_dest="$repo_root/skills/preservation-verifier/scripts/validate.js"

for required in "$src" "$patterns_src" "$validate_src" "$categories_src" "$check_style_src" "$markdown_prose_src" "$html_entity_names_src" "$normalize_quotes_src" "$diff_spans_src" "$receipt_src" "$detect_src"; do
  if [ ! -f "$required" ]; then
    echo "missing canonical source: $required" >&2
    exit 1
  fi
done
if [ ! -d "$examples_src" ]; then
  echo "missing canonical source directory: $examples_src" >&2
  exit 1
fi

mkdir -p \
  "$(dirname "$claude_dest")" \
  "$(dirname "$openai_dest")" \
  "$canonical_detector_dest" \
  "$canonical_scripts_dest" \
  "$(dirname "$detector_patterns_dest")" \
  "$(dirname "$verifier_patterns_dest")" \
  "$(dirname "$verifier_validate_dest")"

cp "$src" "$claude_dest"
for skill_root in "$(dirname "$claude_dest")" "$canonical_skill_root"; do
  mkdir -p "$skill_root/references" "$skill_root/detector" "$skill_root/scripts"
  cp "$repo_root/references/patterns.md" "$skill_root/references/patterns.md"
  cp "$patterns_src" "$validate_src" "$categories_src" "$skill_root/detector/"
  cp "$check_style_src" "$markdown_prose_src" "$html_entity_names_src" "$normalize_quotes_src" "$diff_spans_src" "$receipt_src" "$detect_src" "$skill_root/scripts/"
  # Fixed destination is inside the selected bundled skill directory.
  rm -rf "$skill_root/examples"
  cp -R "$examples_src" "$skill_root/examples"
done
# The OpenAI plugin portal rejects a `metadata` key in SKILL.md frontmatter
# ("Skill interface settings must use agents/openai.yaml"); that block carries
# agentskills.io/OpenClaw fields, so the OpenAI copy omits it and every other
# byte stays identical. The transform lives in validate-openai-plugin.py so the
# sync and the drift check cannot diverge.
python_bin="$(command -v python3 || command -v python)"
"$python_bin" "$repo_root/scripts/validate-openai-plugin.py" --strip-frontmatter-metadata "$src" > "$openai_dest"
# Claude plugin directory copy: Markdown and JSON only. The directory accepts
# Markdown, text, JSON, YAML and a few image types, so this copy ships the
# skill, catalog and examples without the bundled commands.
# SKILL.md and examples/README.md go through scripts/directory-skill.js, which
# swaps each instruction to run a bundled script for its manual fallback. It
# also points GitHub links to files this copy ships, in those two files and
# references/patterns.md, at the local copy.
# Everything in the folder except a .claude-plugin icon is deleted and rebuilt,
# so a stray file cannot survive a sync; scripts/directory-plugin.test.js checks
# the result. The manifest is the marketplace plugin's with one
# keyword changed, so its version moves with each release.
directory_root="$repo_root/plugins/avoid-ai-writing-directory"
directory_skill="$directory_root/skills/avoid-ai-writing"
for path in "$directory_root" "$directory_root/.claude-plugin" "$directory_root/skills"; do
  if [ -L "$path" ]; then
    echo "refusing to sync through a symlink: $path" >&2
    exit 1
  fi
done
if [ -d "$directory_root" ]; then
  find "$directory_root" -mindepth 1 -maxdepth 1 ! -name .claude-plugin -exec rm -rf {} +
  if [ -d "$directory_root/.claude-plugin" ]; then
    # Keep only a regular-file icon; a symlink or directory with an icon
    # name is removed too.
    find "$directory_root/.claude-plugin" -mindepth 1 -maxdepth 1 \
      \( ! -type f -o \( ! -name icon.png ! -name icon.jpg ! -name icon.jpeg \) \) \
      -exec rm -rf {} +
  fi
fi
mkdir -p "$directory_root/.claude-plugin" "$directory_skill/references"
node "$repo_root/scripts/directory-skill.js" manifest "$repo_root/plugins/avoid-ai-writing/.claude-plugin/plugin.json" "$directory_root/.claude-plugin/plugin.json"
node "$repo_root/scripts/directory-skill.js" readme "$repo_root/docs/claude-plugin.md" "$directory_root/README.md"
node "$repo_root/scripts/directory-skill.js" skill "$src" "$directory_skill/SKILL.md"
node "$repo_root/scripts/directory-skill.js" patterns "$repo_root/references/patterns.md" "$directory_skill/references/patterns.md"
cp -R "$examples_src" "$directory_skill/examples"
node "$repo_root/scripts/directory-skill.js" examples "$examples_src/README.md" "$directory_skill/examples/README.md"

cp "$patterns_src" "$detector_patterns_dest"
cp "$patterns_src" "$verifier_patterns_dest"
cp "$validate_src" "$verifier_validate_dest"

skill_version="$(sed -n '/^---[[:space:]]*$/,/^---[[:space:]]*$/ s/^version:[[:space:]]*//p' "$src" | head -n1 | tr -d '\r')"
if [ -z "$skill_version" ]; then
  echo "could not parse 'version:' from SKILL.md frontmatter" >&2
  exit 1
fi

read_manifest_version() {
  "$python_bin" - "$1" <<'PY'
import json
import sys

path = sys.argv[1]
try:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
except FileNotFoundError:
    print(f"Missing manifest: {path}", file=sys.stderr)
    sys.exit(1)
except json.JSONDecodeError as e:
    print(f"Invalid JSON in manifest: {path}: {e}", file=sys.stderr)
    sys.exit(1)

version = data.get("version")
if not isinstance(version, str) or not version:
    print(f'Invalid or missing "version" in manifest: {path}', file=sys.stderr)
    sys.exit(1)
print(version)
PY
}

claude_version="$(read_manifest_version "$repo_root/plugins/avoid-ai-writing/.claude-plugin/plugin.json")"
openai_version="$(read_manifest_version "$repo_root/.codex-plugin/plugin.json")"
antigravity_version="$(read_manifest_version "$repo_root/plugins/avoid-ai-writing/.antigravity-plugin/plugin.json")"
package_version="$(read_manifest_version "$repo_root/package.json")"

if [ "$skill_version" != "$claude_version" ]; then
  echo "version mismatch: SKILL.md=$skill_version Claude plugin=$claude_version" >&2
  exit 1
fi
if [ "$skill_version" != "$openai_version" ]; then
  echo "version mismatch: SKILL.md=$skill_version OpenAI plugin=$openai_version" >&2
  exit 1
fi
if [ "$skill_version" != "$antigravity_version" ]; then
  echo "version mismatch: SKILL.md=$skill_version Antigravity plugin=$antigravity_version" >&2
  exit 1
fi
if [ "$skill_version" != "$package_version" ]; then
  echo "version mismatch: SKILL.md=$skill_version package.json=$package_version" >&2
  exit 1
fi

echo "synced: canonical Skill + bundled commands/examples + detector + preservation resources + directory copy + plugin versions ($skill_version)"
