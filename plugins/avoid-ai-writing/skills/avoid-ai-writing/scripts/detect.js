#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

// One file ships in two layouts: next to patterns.js in the ai-writing-detector
// skill, and under scripts/ in the avoid-ai-writing skill, whose engine sits in
// detector/. scripts/sync-plugin-skill.sh copies this file to the second.
const ENGINE_PATHS = ["patterns.js", path.join("..", "detector", "patterns.js")];
const enginePath = ENGINE_PATHS.map((rel) => path.join(__dirname, rel)).find((p) => fs.existsSync(p));
if (!enginePath) {
  process.stderr.write(`detect.js: detector engine not found; looked for ${ENGINE_PATHS.join(" and ")} relative to this script\n`);
  process.exit(2);
}
const AIDetector = require(enginePath);

const USAGE = `Usage: detect.js [options]

Scores UTF-8 text from --file or stdin and prints the complete analyzeText()
result as JSON to stdout. Read-only: nothing is modified.
Exits 0 after a successful analysis, 2 on usage or I/O errors.

Options:
  --file <path>                            Read the text from a file (default: stdin)
  --context <general|technical|marketing|personal>
                                           Analysis context (default: general)
  --source-mode <plain|rendered-markdown>
                                           Plain text (default) or rendered
                                           Markdown, which excludes YAML
                                           frontmatter and HTML comments from
                                           the score
  --destination <literal-newlines>
                                           Destination that renders single
                                           newlines literally (GitHub PR/issue
                                           bodies, plain-text fields). Arms the
                                           hard-wrap-artifact style check
  -h, --help                               Show this help

Examples:
  printf '%s' "$TEXT" | node scripts/detect.js --context general
  node scripts/detect.js --file path/to/draft.md --source-mode rendered-markdown
`;

const CONTEXTS = AIDetector.CONTEXT_MODES;
const SOURCE_MODES = AIDetector.SOURCE_MODES;
const DESTINATIONS = AIDetector.DESTINATIONS;

function parseArgs(argv) {
  const options = { help: false, file: null, context: "general", sourceMode: "plain", destination: null };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "-h" || arg === "--help") {
      options.help = true;
      continue;
    }

    if (arg === "--file" || arg === "--context" || arg === "--source-mode" || arg === "--destination") {
      const value = argv[i + 1];
      if (value === undefined) {
        return { error: `${arg} requires a value` };
      }
      i += 1;
      if (arg === "--file") {
        options.file = value;
      } else if (arg === "--context") {
        if (!CONTEXTS.includes(value)) {
          return { error: `invalid --context value: ${value}` };
        }
        options.context = value;
      } else if (arg === "--source-mode") {
        if (!SOURCE_MODES.includes(value)) {
          return { error: `invalid --source-mode value: ${value}` };
        }
        options.sourceMode = value;
      } else {
        if (!DESTINATIONS.includes(value)) {
          return { error: `invalid --destination value: ${value}` };
        }
        options.destination = value;
      }
      continue;
    }

    return { error: `unknown argument: ${arg}` };
  }

  return options;
}

function readInput(file) {
  const source = file === null ? "stdin" : file;
  try {
    return { text: fs.readFileSync(file === null ? 0 : path.resolve(file), "utf8") };
  } catch (error) {
    return { error: `cannot read ${source}: ${error.message}` };
  }
}

function main(argv) {
  const parsed = parseArgs(argv);

  if (parsed.error) {
    process.stderr.write(`detect.js: ${parsed.error}\n\n${USAGE}`);
    return 2;
  }

  if (parsed.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  const input = readInput(parsed.file);
  if (input.error) {
    process.stderr.write(`detect.js: ${input.error}\n\n${USAGE}`);
    return 2;
  }

  const result = AIDetector.analyzeText(input.text, {
    contextMode: parsed.context,
    sourceMode: parsed.sourceMode,
    destination: parsed.destination,
  });

  // analyzeText() returns an empty stats object for empty input. Surface the
  // selected modes anyway, exactly as the root CLI does, so the option
  // contract holds in every case and blank input does not diverge between the
  // two entry points.
  if (result.stats && Object.keys(result.stats).length === 0) {
    result.stats.contextMode = parsed.context;
    result.stats.sourceMode = parsed.sourceMode;
    result.stats.destination = parsed.destination;
  }

  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return 0;
}

process.exitCode = main(process.argv.slice(2));
