'use strict';
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

// The Cursor rule is generated from SKILL.md, so the description in its
// frontmatter must be the SKILL.md description with only the Cursor-specific
// template text appended (#452). A second hand-maintained copy of the
// description in the generator drifts silently, because the sync workflow
// diffs the generated file against the generator's own output.
const CURSOR_SUFFIX = ' Activate whenever editing prose-heavy files (Markdown, documentation, blog posts, READMEs, release notes, emails). Cursor port of the avoid-ai-writing skill v';

function frontmatterDescription(file) {
  const match = read(file).match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, `${file} has YAML frontmatter`);
  const line = match[1].split('\n').find(l => l.startsWith('description:'));
  assert.ok(line, `${file} frontmatter has a description`);
  return line.slice('description:'.length).trim();
}

function expectedCursorDescription(skillFile) {
  const version = read(skillFile).match(/^version: (.+)$/m)[1].trim();
  return `${frontmatterDescription(skillFile)}${CURSOR_SUFFIX}${version}. See https://github.com/conorbronsdon/avoid-ai-writing.`;
}

// The committed rule matches what SKILL.md implies.
assert.equal(
  frontmatterDescription(path.join(root, 'cursor-rules/avoid-ai-writing.mdc')),
  expectedCursorDescription(path.join(root, 'SKILL.md')),
  'Cursor rule description must be derived from the SKILL.md description',
);

// Sentinel control: editing only the SKILL.md description in a scratch copy
// and regenerating must move the rule's description with it.
function runSync(cwd) {
  if (process.platform !== 'win32') {
    return execFileSync('bash', ['scripts/sync-cursor-rules.sh'], { cwd, stdio: 'pipe' });
  }
  // where.exe exits non-zero when nothing matches; fail with the message below, not its error.
  const pythons = spawnSync('where.exe', ['python.exe'], { encoding: 'utf8' });
  const pythonPath = (pythons.stdout || '').split(/\r?\n/).map(p => p.trim()).find(p => p && !p.includes('WindowsApps'));
  assert.ok(pythonPath, 'A real Python executable (not the Microsoft Store alias) must be on PATH');
  const childEnv = { ...process.env, PYTHON_WIN_PATH: pythonPath };
  const found = spawnSync('where.exe', ['bash.exe'], { encoding: 'utf8' });
  // Skip the WSL launcher (System32) and the Store alias (WindowsApps).
  const onPath = (found.stdout || '').split(/\r?\n/).map(p => p.trim()).find(p => p && !/\\(?:System32|WindowsApps)\\/i.test(p));
  const gitBash = onPath || path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  return execFileSync(gitBash, ['-c', 'PYTHON_UNIX_PATH="$(cygpath -u "$PYTHON_WIN_PATH")"; export PYTHON_UNIX_PATH; python3() { "$PYTHON_UNIX_PATH" "$@"; }; python() { "$PYTHON_UNIX_PATH" "$@"; }; export -f python3 python; "$BASH" scripts/sync-cursor-rules.sh'], { cwd, env: childEnv, stdio: 'pipe' });
}

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-desc-'));
try {
  for (const rel of ['SKILL.md', 'references', 'scripts', 'cursor-rules', 'dist']) {
    fs.cpSync(path.join(root, rel), path.join(fixture, rel), { recursive: true });
  }
  const skillPath = path.join(fixture, 'SKILL.md');
  const original = read(skillPath);
  const mutated = original.replace(/^description: /m, 'description: SENTINEL-DESC-XYZ ');
  assert.notEqual(mutated, original, 'Sentinel edit applies to the SKILL.md description');
  fs.writeFileSync(skillPath, mutated);
  runSync(fixture);
  assert.equal(
    frontmatterDescription(path.join(fixture, 'cursor-rules/avoid-ai-writing.mdc')),
    expectedCursorDescription(skillPath),
    'Regenerating after a SKILL.md description edit must update the Cursor rule description',
  );
  // The same run writes the portable paste artifact, so it must move too.
  assert.equal(
    frontmatterDescription(path.join(fixture, 'dist/avoid-ai-writing.md')),
    frontmatterDescription(skillPath),
    'Regenerating after a SKILL.md description edit must update the paste artifact description',
  );
  // The generator derives the description from exactly one frontmatter line;
  // a missing or duplicated line must fail generation, not ship a wrong rule.
  const regenerate = () => runSync(fixture);
  // Match the generator's own diagnostic, so an unrelated crash cannot pass.
  const failsWith = re => err => re.test(String(err.stderr));
  fs.writeFileSync(skillPath, mutated.replace(/^description: .*$/m, 'description: one\ndescription: two'));
  assert.throws(regenerate, failsWith(/expected exactly one description: line/), 'A duplicated description line must fail generation');
  fs.writeFileSync(skillPath, mutated.replace(/^description: .*$/m, 'name: avoid-ai-writing'));
  assert.throws(regenerate, failsWith(/expected exactly one description: line/), 'A missing description line must fail generation');
  // The value is read as raw text, so a quoted, block or wrapped YAML scalar
  // must fail generation instead of shipping its quotes or losing a line.
  const plainOnly = failsWith(/single-line plain YAML scalar/);
  for (const [label, spelling] of [
    ['single-quoted', "description: 'Quoted value'"],
    ['double-quoted', 'description: "Quoted value"'],
    ['block', 'description: >-\n  Folded value'],
    ['wrapped', 'description: First half\n  second half'],
    ['wrapped after a blank line', 'description: First half\n\n  second half'],
    ['inline-commented', 'description: Value # note'],
  ]) {
    fs.writeFileSync(skillPath, mutated.replace(/^description: .*$/m, spelling));
    assert.throws(regenerate, plainOnly, `A ${label} description must fail generation`);
  }
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
console.log('Cursor description parity: committed rule and sentinel regeneration track SKILL.md; missing, duplicate, quoted, block, wrapped or commented descriptions fail generation');
