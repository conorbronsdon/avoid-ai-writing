"use strict";

// Parity between the bundled ai-writing-detector script and the root CLI
// (#244). Both load detector/patterns.js, but detect.js had drifted: it could
// not reach rendered-Markdown mode, so a Markdown file with YAML frontmatter
// scored "Minimal AI signals" through detect.js and "Clean" through the root
// CLI, and passing the flag threw an uncaught "unknown argument" stack trace.
//
// The avoid-ai-writing skill ships the same file as scripts/detect.js (#510),
// where the engine sits in ../detector/ instead of next to the script. Every
// copy runs through the same checks, and each must stay byte-identical to the
// ai-writing-detector source that scripts/sync-plugin-skill.sh copies.

const assert = require("assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT_CLI = path.join(__dirname, "..", "bin", "avoid-ai-writing.js");
const REPO = path.join(__dirname, "..");
const ROOT_DETECT = path.join(REPO, "scripts", "detect.js");
const DETECT_SOURCE = path.join(REPO, "skills", "ai-writing-detector", "scripts", "detect.js");
const DETECT_COPIES = [
  path.join(REPO, "skills", "avoid-ai-writing", "scripts", "detect.js"),
  path.join(REPO, "plugins", "avoid-ai-writing", "skills", "avoid-ai-writing", "scripts", "detect.js"),
];
for (const copy of DETECT_COPIES) {
  assert.ok(fs.existsSync(copy), `missing ${path.relative(REPO, copy)}; run bash scripts/sync-plugin-skill.sh`);
  assert.ok(
    fs.readFileSync(copy).equals(fs.readFileSync(DETECT_SOURCE)),
    `${path.relative(REPO, copy)} differs from its source; run bash scripts/sync-plugin-skill.sh`,
  );
}

// A clean extraction of the installed skill: only the skill directory, run
// from inside it, with no repository around it.
const extracted = fs.mkdtempSync(path.join(os.tmpdir(), "aaw-skill-extract-"));
fs.cpSync(path.join(REPO, "skills", "avoid-ai-writing"), extracted, { recursive: true });
const EXTRACTED_DETECT = path.join(extracted, "scripts", "detect.js");

// The README's git clone installs the repository root as the skill directory.
const DETECTS = [ROOT_DETECT, DETECT_SOURCE, ...DETECT_COPIES, EXTRACTED_DETECT];

function run(cli, args) {
  // Run from the script's own skill directory, as an installed skill would.
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd: path.dirname(path.dirname(cli)) });
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aaw-detect-"));
const draft = path.join(tmp, "draft.md");
fs.writeFileSync(
  draft,
  [
    "---",
    "title: Delve into the vibrant landscape",
    "description: A testament to seamless synergy",
    "tags: [draft]",
    "---",
    "",
    "The team met on Tuesday and agreed the next steps for the release.",
    "",
  ].join("\n"),
  "utf8",
);

// The same file and the same flags produce the same analysis through both entry
// points. The root CLI takes a positional path, detect.js takes --file; that
// difference is deliberate and stays.
//
// Every context the shared detector accepts is exercised here. Both parsers
// read the engine's CONTEXT_MODES, and this list stays literal on purpose: if
// a context is dropped from the engine, the test still asks for it and fails.
const CONTEXTS = ["general", "technical", "marketing", "personal"];

for (const DETECT of DETECTS) {
  for (const context of CONTEXTS) {
    const rootOut = run(ROOT_CLI, ["--context", context, "--source-mode", "rendered-markdown", draft]);
    assert.strictEqual(rootOut.status, 0, `root CLI --context ${context}: ${rootOut.stderr}`);
    const detectOut = run(DETECT, ["--file", draft, "--context", context, "--source-mode", "rendered-markdown"]);
    assert.strictEqual(detectOut.status, 0, `detect.js --context ${context}: ${detectOut.stderr}`);
    assert.deepStrictEqual(
      JSON.parse(detectOut.stdout),
      JSON.parse(rootOut.stdout),
      `--context ${context} must agree between the two entry points`,
    );
    assert.strictEqual(JSON.parse(detectOut.stdout).stats.contextMode, context);
  }

  const detectOut = run(DETECT, ["--file", draft, "--context", "general", "--source-mode", "rendered-markdown"]);
  assert.strictEqual(detectOut.status, 0, detectOut.stderr);
  assert.strictEqual(JSON.parse(detectOut.stdout).stats.sourceMode, "rendered-markdown");

  // --destination reaches analyzeText() through both entry points and arms the
  // same scan (#122). Same bytes, same flags, same JSON.
  const WRAPPED_LINE = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron,";
  // One line ends mid-phrase, where a column wrap lands; a run whose every
  // line ends in clause punctuation is the excluded clause-per-line shape
  // (#570) and would not arm the finding on its own.
  const WRAPPED_MID_PHRASE = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron";
  const wrapped = path.join(tmp, "wrapped.md");
  fs.writeFileSync(wrapped, [WRAPPED_LINE, WRAPPED_MID_PHRASE, WRAPPED_LINE].join("\n"), "utf8");
  for (const destination of ["literal-newlines", null]) {
    const destArgs = destination === null ? [] : ["--destination", destination];
    const destRoot = run(ROOT_CLI, [...destArgs, wrapped]);
    assert.strictEqual(destRoot.status, 0, `root CLI --destination ${destination}: ${destRoot.stderr}`);
    const destDetect = run(DETECT, ["--file", wrapped, ...destArgs]);
    assert.strictEqual(destDetect.status, 0, `detect.js --destination ${destination}: ${destDetect.stderr}`);
    assert.deepStrictEqual(
      JSON.parse(destDetect.stdout),
      JSON.parse(destRoot.stdout),
      `--destination ${destination} must agree between the two entry points`,
    );
    const stats = JSON.parse(destDetect.stdout).stats;
    assert.strictEqual(stats.destination, destination, "selected destination must stay visible");
    const armed = JSON.parse(destDetect.stdout).issues.some((i) => i.type === "hard-wrap-artifact");
    assert.strictEqual(armed, destination === "literal-newlines", "hard-wrap scan must follow the flag");
  }

  // The flag is not a no-op: plain mode still scores the YAML frontmatter as
  // prose, which is the false positive rendered-markdown removes.
  const plainOut = run(DETECT, ["--file", draft, "--context", "general"]);
  assert.strictEqual(plainOut.status, 0, plainOut.stderr);
  const plain = JSON.parse(plainOut.stdout);
  const rendered = JSON.parse(detectOut.stdout);
  assert.strictEqual(plain.stats.sourceMode, "plain");
  assert.strictEqual(rendered.issues.length, 0, "rendered-markdown must not score the frontmatter");
  assert.strictEqual(rendered.label, "Clean");
  assert.ok(
    plain.issues.length > 0,
    "plain mode must still score the frontmatter, or this flag has nothing to remove",
  );

  // Blank input still reports the selected modes. analyzeText() returns an empty
  // stats object for it, and the root CLI fills in contextMode and sourceMode;
  // without the same normalization the bundled script returned stats: {} and the
  // two entry points disagreed on an explicitly selected mode.
  const blank = path.join(tmp, "blank.md");
  fs.writeFileSync(blank, "", "utf8");
  const whitespace = path.join(tmp, "whitespace.md");
  fs.writeFileSync(whitespace, "   \n\t\n", "utf8");

  for (const [label, blankFile] of [["empty", blank], ["whitespace-only", whitespace]]) {
    for (const sourceMode of ["plain", "rendered-markdown"]) {
      const rootOut = run(ROOT_CLI, ["--context", "marketing", "--source-mode", sourceMode, blankFile]);
      assert.strictEqual(rootOut.status, 0, `root CLI ${label} ${sourceMode}: ${rootOut.stderr}`);
      const detectOut = run(DETECT, ["--file", blankFile, "--context", "marketing", "--source-mode", sourceMode]);
      assert.strictEqual(detectOut.status, 0, `detect.js ${label} ${sourceMode}: ${detectOut.stderr}`);
      assert.deepStrictEqual(
        JSON.parse(detectOut.stdout),
        JSON.parse(rootOut.stdout),
        `${label} input with --source-mode ${sourceMode} must agree between the two entry points`,
      );
      const stats = JSON.parse(detectOut.stdout).stats;
      assert.strictEqual(stats.contextMode, "marketing", `${label}: selected context must stay visible`);
      assert.strictEqual(stats.sourceMode, sourceMode, `${label}: selected source mode must stay visible`);
    }
  }

  // Usage errors exit 2 with the usage message and no stack trace.
  const errorCases = [
    ["unknown argument", ["--nope"]],
    ["missing --file value", ["--file"]],
    ["missing --context value", ["--context"]],
    ["invalid context", ["--context", "nope"]],
    ["missing --source-mode value", ["--source-mode"]],
    ["invalid source mode", ["--source-mode", "nope"]],
    ["missing --destination value", ["--destination"]],
    ["invalid destination", ["--destination", "nope"]],
  ];

  for (const [label, args] of errorCases) {
    const res = run(DETECT, args);
    assert.strictEqual(res.status, 2, `${label}: expected exit 2`);
    assert.strictEqual(res.stdout, "", `${label}: expected no stdout`);
    assert.ok(res.stderr.includes("Usage: detect.js"), `${label}: expected the usage message`);
    assert.ok(!/\n\s+at /.test(res.stderr), `${label}: expected no stack trace`);
  }

  // --help prints the usage and exits 0.
  const help = run(DETECT, ["--help"]);
  assert.strictEqual(help.status, 0);
  assert.ok(help.stdout.includes("Usage: detect.js"));
  assert.ok(help.stdout.includes("--source-mode <plain|rendered-markdown>"));
  assert.ok(help.stdout.includes("--destination <literal-newlines>"));
}

// An installed copy whose engine is missing says so and exits 2.
const broken = fs.mkdtempSync(path.join(os.tmpdir(), "aaw-detect-broken-"));
fs.mkdirSync(path.join(broken, "scripts"));
fs.copyFileSync(DETECT_SOURCE, path.join(broken, "scripts", "detect.js"));
const missing = run(path.join(broken, "scripts", "detect.js"), ["--help"]);
assert.strictEqual(missing.status, 2);
assert.ok(missing.stderr.includes("detector engine not found"), missing.stderr);
assert.ok(!/\n\s+at /.test(missing.stderr), "expected no stack trace");

for (const dir of [tmp, extracted, broken]) fs.rmSync(dir, { recursive: true, force: true });
console.log(`detect.js parity: ok (${DETECTS.length} layouts)`);
