'use strict';

// Guards plugins/avoid-ai-writing-directory, the copy submitted to Anthropic's
// Claude plugin directory. The directory accepts only Markdown, text, JSON,
// YAML and PNG/JPEG/GIF/WebP/ICO files from unverified publishers. It refuses
// files that start with `#!`, CLAUDE.md and AGENTS.md, package manager files,
// `.claude-plugin` files other than plugin.json and the icon, and any SVG.
// scripts/sync-plugin-skill.sh generates the folder; this test checks the
// rules, the exact file set, and byte parity with the canonical sources.

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildSkill, buildExamplesReadme, buildPatterns, buildReadme, buildManifest, flattenLinks, commandProblems, remoteLinkProblems, replaceOnce } = require('./directory-skill');

const root = path.resolve(__dirname, '..');
const directoryRoot = path.join(root, 'plugins', 'avoid-ai-writing-directory');

const ALLOWED_EXTENSIONS = new Set([
  '.md', '.txt', '.json', '.yaml', '.yml', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico',
]);
const FORBIDDEN_NAMES = new Set([
  'claude.md', 'agents.md',
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml',
  'pnpm-workspace.yaml', 'bun.lockb', 'bun.lock', '.npmrc', '.yarnrc', '.yarnrc.yml',
  'requirements.txt', 'pyproject.toml', 'pipfile', 'pipfile.lock', 'poetry.lock', 'uv.lock',
  'gemfile', 'gemfile.lock', 'cargo.toml', 'cargo.lock', 'go.mod', 'go.sum',
]);
// `claude plugin validate` accepts only a square PNG or JPEG icon ("SVG and
// WebP are not accepted"), so an SVG icon fails here even though the file
// rules exempt the icon from the SVG ban. Lower case only, matching the names
// scripts/sync-plugin-skill.sh keeps.
const ICON_RE = /^icon\.(?:png|jpe?g)$/;
const MANIFEST_KEYS = new Set([
  'name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords',
  'displayName', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl',
]);

// Published path -> canonical source. Any other file in the folder fails,
// apart from an optional .claude-plugin icon. Files listed in BUILT are not
// byte copies: they must equal their source run through directory-skill.js.
const EXPECTED = {
  'README.md': 'docs/claude-plugin.md',
  '.claude-plugin/plugin.json': 'plugins/avoid-ai-writing/.claude-plugin/plugin.json',
  'skills/avoid-ai-writing/SKILL.md': 'SKILL.md',
  'skills/avoid-ai-writing/references/patterns.md': 'references/patterns.md',
};
for (const name of fs.readdirSync(path.join(root, 'examples'))) {
  EXPECTED[`skills/avoid-ai-writing/examples/${name}`] = `examples/${name}`;
}
const BUILT = {
  'README.md': buildReadme,
  '.claude-plugin/plugin.json': buildManifest,
  'skills/avoid-ai-writing/SKILL.md': buildSkill,
  'skills/avoid-ai-writing/examples/README.md': buildExamplesReadme,
  'skills/avoid-ai-writing/references/patterns.md': buildPatterns,
};

function walk(dir, prefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(abs, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** Returns a list of directory-rule violations for the folder at `dir`. */
function directoryViolations(dir) {
  const problems = [];
  if (!fs.existsSync(dir)) return [`missing folder: ${dir}`];
  const files = walk(dir);
  const icons = files.filter((rel) => rel.startsWith('.claude-plugin/') && ICON_RE.test(rel.slice('.claude-plugin/'.length)));
  if (icons.length > 1) problems.push(`.claude-plugin holds ${icons.length} icons; keep one: ${icons.join(', ')}`);
  for (const rel of files) {
    if (fs.lstatSync(path.join(dir, rel)).isSymbolicLink()) {
      problems.push(`${rel}: is a symlink; ship regular files only`);
      continue;
    }
    const base = path.posix.basename(rel);
    const lower = base.toLowerCase();
    const ext = path.posix.extname(lower);
    if (!ALLOWED_EXTENSIONS.has(ext)) problems.push(`${rel}: extension "${ext || '(none)'}" is not allowed`);
    if (FORBIDDEN_NAMES.has(lower)) problems.push(`${rel}: ${base} is not allowed`);
    if (rel.startsWith('.claude-plugin/') && rel !== '.claude-plugin/plugin.json' && !ICON_RE.test(rel.slice('.claude-plugin/'.length))) {
      problems.push(`${rel}: only plugin.json and the icon may live in .claude-plugin`);
    }
    const head = fs.readFileSync(path.join(dir, rel)).subarray(0, 5);
    // A UTF-8 byte-order mark before `#!` still reads as a shebang to a scanner.
    const start = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
    if (head[start] === 0x23 && head[start + 1] === 0x21) problems.push(`${rel}: starts with #!`);
  }
  const manifestPath = path.join(dir, '.claude-plugin', 'plugin.json');
  if (!fs.existsSync(manifestPath)) {
    problems.push('.claude-plugin/plugin.json is missing');
  } else {
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      problems.push(`.claude-plugin/plugin.json is not valid JSON: ${err.message}`);
    }
    if (manifest) {
      for (const key of Object.keys(manifest)) {
        if (!MANIFEST_KEYS.has(key)) problems.push(`.claude-plugin/plugin.json: field "${key}" is not accepted`);
      }
    }
  }
  return problems;
}

/** Returns differences between the folder at `dir` and the canonical sources. */
function parityProblems(dir) {
  const problems = [];
  const actual = walk(dir).filter((rel) => !/^\.claude-plugin\/icon\.(?:png|jpe?g)$/.test(rel));
  const expected = Object.keys(EXPECTED).sort();
  for (const rel of expected) if (!actual.includes(rel)) problems.push(`${rel}: missing`);
  for (const rel of actual) if (!expected.includes(rel)) problems.push(`${rel}: unexpected file`);
  for (const rel of expected) {
    if (!actual.includes(rel)) continue;
    const copy = fs.readFileSync(path.join(dir, rel));
    let source = fs.readFileSync(path.join(root, EXPECTED[rel]));
    if (BUILT[rel]) source = Buffer.from(BUILT[rel](source.toString('utf8')), 'utf8');
    if (!copy.equals(source)) problems.push(`${rel}: differs from ${EXPECTED[rel]}${BUILT[rel] ? ' as built by directory-skill.js' : ''}`);
  }
  return problems;
}

// Copies the shipped folder without its icon, so each fixture below controls
// how many icons it holds whether or not the real folder ships one.
function copyTree(from, to) {
  fs.cpSync(from, to, { recursive: true });
  for (const name of ['icon.png', 'icon.jpg', 'icon.jpeg']) {
    fs.rmSync(path.join(to, '.claude-plugin', name), { force: true });
  }
}

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`not ok - ${name}\n  ${err.message.split('\n').join('\n  ')}`);
  }
}

check('directory copy follows the plugin directory file rules', () => {
  assert.deepStrictEqual(directoryViolations(directoryRoot), []);
});

check('directory copy holds exactly the canonical files, byte for byte', () => {
  assert.deepStrictEqual(parityProblems(directoryRoot), []);
});

// The directory ships no scripts, so no shipped file may tell the model to
// run one or name a package manager. This catches a new command passage that
// directory-skill.js has no anchor for.
// Every shipped file except images is scanned; the files the model follows
// also may not name a bundled script file at all.
function shippedCommandProblems(dir) {
  return walk(dir).filter((rel) => !/\.(?:png|jpe?g|gif|webp|ico|svg)$/i.test(rel))
    .flatMap((rel) => commandProblems(fs.readFileSync(path.join(dir, rel), 'utf8'), rel, {
      paths: rel === 'skills/avoid-ai-writing/SKILL.md' || rel.startsWith('skills/avoid-ai-writing/examples/'),
    }));
}
check('directory copy carries no instructions to run bundled commands', () => {
  assert.deepStrictEqual(shippedCommandProblems(directoryRoot), []);
});

check('command check rejects a bundled command added to the skill', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-directory-'));
  try {
    copyTree(directoryRoot, tmp);
    const skillPath = path.join(tmp, 'skills/avoid-ai-writing/SKILL.md');
    const injected = [
      ['Run `node scripts/detect.js` first.', /command text "node scripts\/"/],
      ['Run `node --no-warnings ./detector/validate.js`.', /command text "node --no-warnings \.\/detector\/"/],
      ['Then run node\nscripts/diff-spans.js on both.', /command text "node scripts\/"/],
      ['Try `./scripts/check-style.js` too.', /command text "\.\/scripts\/"/],
      ['The checker is scripts/check-style.js.', /command text "scripts\/check-style\.js"/],
      ['Or use npx avoid-ai-writing.', /command text "npx"/],
    ];
    for (const [line, expected] of injected) {
      fs.copyFileSync(path.join(directoryRoot, 'skills/avoid-ai-writing/SKILL.md'), skillPath);
      fs.appendFileSync(skillPath, `\n${line}\n`);
      const problems = shippedCommandProblems(tmp);
      assert.ok(problems.some((p) => /^skills\/avoid-ai-writing\/SKILL\.md:\d+: /.test(p) && expected.test(p)), `${line}: ${JSON.stringify(problems)}`);
    }
    fs.copyFileSync(path.join(directoryRoot, 'skills/avoid-ai-writing/SKILL.md'), skillPath);
    fs.appendFileSync(path.join(tmp, 'skills/avoid-ai-writing/examples/README.md'), '\nInstall it with npm.\n');
    const problems = shippedCommandProblems(tmp);
    assert.ok(problems.some((p) => /README\.md:\d+: command text "npm"/.test(p)), JSON.stringify(problems));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// The directory's policy bars a skill from pulling its instructions from an
// outside address, so a file this copy ships must be linked locally.
const shippedMarkdown = walk(directoryRoot).filter((rel) => rel.endsWith('.md'));
check('directory copy links the files it ships locally', () => {
  for (const rel of shippedMarkdown) {
    const text = fs.readFileSync(path.join(directoryRoot, rel), 'utf8');
    assert.deepStrictEqual(remoteLinkProblems(text, rel), []);
    for (const m of text.matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+\.md)(?:#([^)\s]+))?\)/g)) {
      const target = path.join(directoryRoot, path.posix.dirname(rel), m[1]);
      assert.ok(fs.existsSync(target), `${rel}: ${m[1]} is not shipped`);
      if (!m[2]) continue;
      const anchors = [...fs.readFileSync(target, 'utf8').matchAll(/^#{1,6} (.+)$/gm)]
        .map((h) => h[1].trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-'));
      assert.ok(anchors.includes(m[2]), `${rel}: no heading for #${m[2]} in ${m[1]}`);
    }
  }
  const skill = fs.readFileSync(path.join(directoryRoot, 'skills/avoid-ai-writing/SKILL.md'), 'utf8');
  assert.ok(skill.includes('[Structure mode](references/patterns.md#structure-mode)'));
  const examples = fs.readFileSync(path.join(directoryRoot, 'skills/avoid-ai-writing/examples/README.md'), 'utf8');
  assert.ok(!/write.like.me|\bvale\b/i.test(skill + examples), 'the skill names another tool to run');
  assert.ok(!/\]\(https?:/.test(examples), 'the config guide sends the model to an outside page');
});

// The README is for people, so it may link the policy pages. Everything the
// model follows names its sources without linking out.
check('directory copy instructions link to no outside page', () => {
  for (const rel of shippedMarkdown.filter((r) => r !== 'README.md')) {
    // Inline, reference-style and bare links alike; the frontmatter names the repository.
    const text = fs.readFileSync(path.join(directoryRoot, rel), 'utf8').replace(/^---\r?\n[\s\S]*?\n---\r?\n/, '');
    assert.deepStrictEqual(text.match(/https?:\/\/\w\S*/g), null, rel);
  }
  assert.strictEqual(flattenLinks('See [a [b] c](https://x.org/y_(z)), [local](a.md) and [Liang](https://arxiv.org/abs/2304.02819v1).'),
    'See a [b] c, [local](a.md) and Liang (arXiv 2304.02819).');
  assert.strictEqual(flattenLinks('the [results](https://github.com/conorbronsdon/avoid-ai-writing/tree/77a859acdd87ad1b7450e46a1d1651f2b3007833/docs/x)'), 'the results (docs/x at 77a859a)');
  assert.strictEqual(flattenLinks('[Liang](https://arxiv.org/abs/2304.02819v1) (arXiv 2304.02819, 2023)'), 'Liang (arXiv 2304.02819, 2023)');
});

// Without its own README the plugin is judged by the repository's, which
// covers other packages and their install commands.
check('directory copy ships a README that says what the plugin runs, sends and installs', () => {
  const readme = fs.readFileSync(path.join(directoryRoot, 'README.md'), 'utf8');
  for (const line of ['It runs no code.', 'It sends nothing anywhere and fetches nothing.', 'It installs nothing']) assert.ok(readme.includes(line), line);
  assert.ok((readme.match(/^\d+\. "/gm) || []).length >= 3, 'the README needs at least three example requests');
  assert.ok(!/\]\(\.\.\//.test(readme), 'the README links outside the plugin folder');
  assert.ok(!/\/plugin (?:install|marketplace)|marketplace/i.test(readme), 'the README points to another plugin');
});

check('directory copy does not offer to hide AI use or promise a detector', () => {
  const read = (rel) => fs.readFileSync(path.join(directoryRoot, rel), 'utf8');
  const skill = read('skills/avoid-ai-writing/SKILL.md');
  const patterns = read('skills/avoid-ai-writing/references/patterns.md');
  assert.ok(skill.includes('Never remove a statement that AI was used'));
  assert.ok(patterns.includes('This copy of the skill ships no detector.'));
  assert.ok(!/can also be evaded|stripping AI tracking parameters/.test(skill));
  assert.ok(!/strip every markup token|strip the AI-referrer|fingerprints|is the signature/.test(patterns));
  for (const rel of shippedMarkdown) assert.ok(!read(rel).includes('CATEGORIES.md'), `${rel} names a file that is not shipped`);
  const { keywords } = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.ok(!keywords.includes('humanize') && !keywords.includes('ai-detection'));
});

check('remote link check fires on shipped files only', () => {
  const base = 'https://github.com/conorbronsdon/avoid-ai-writing/';
  for (const url of [`${base}blob/main/references/patterns.md#x`, `${base}raw/v3/SKILL.md`,
    'https://raw.githubusercontent.com/conorbronsdon/avoid-ai-writing/main/examples/README.md']) {
    assert.strictEqual(remoteLinkProblems(`See [x](${url}).`, 'f').length, 1, url);
  }
  for (const url of [`${base}issues/88`, `${base}blob/main/README.md#house-style-is-a-different-job`,
    `${base}tree/main/evals/l2-persuade/2026-11-29`, 'references/patterns.md']) {
    assert.deepStrictEqual(remoteLinkProblems(`See [x](${url}).`, 'f'), [], url);
  }
});

check('directory-skill.js refuses a canonical passage it no longer recognizes', () => {
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  assert.throws(() => buildSkill(skill.replace('node scripts/edit-receipt.js', 'node scripts/receipt.js')), /anchor for edit receipt/);
  const readme = fs.readFileSync(path.join(root, 'examples', 'README.md'), 'utf8');
  assert.throws(() => buildExamplesReadme(readme.replace('## Normalize quote marks after a rewrite', '## Quote marks')), /anchor for normalize section/);
  // A section added after the removed one must fail rather than be dropped.
  assert.throws(() => buildExamplesReadme(`${readme}\n## A later section\n\nText.\n`), /anchor for normalize section/);
  // An anchor that occurs twice is as wrong as one that is missing.
  assert.throws(() => replaceOnce('a b a', 'a', 'c', 'twice'), /found 2 times/);
});

check('directory-skill.js keeps CRLF line endings when the source has them', () => {
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const lf = buildSkill(skill);
  const crlfBuilt = buildSkill(skill.replace(/\n/g, '\r\n'));
  assert.strictEqual(crlfBuilt, lf.replace(/\n/g, '\r\n'));
});

// `claude plugin validate` asks for a square PNG or JPEG of 512 to 2048 px on
// each side, under 2 MB. The icon is the "A" mark from
// conorbronsdon/avoid-ai-writing-app; it is not generated, and sync keeps it.
check('directory copy ships a square PNG icon the validator accepts', () => {
  const icon = fs.readFileSync(path.join(directoryRoot, '.claude-plugin', 'icon.png'));
  assert.ok(icon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'icon.png is not a PNG');
  assert.strictEqual(icon.toString('latin1', 12, 16), 'IHDR');
  const width = icon.readUInt32BE(16);
  const height = icon.readUInt32BE(20);
  assert.strictEqual(width, height, `icon is ${width}x${height}, not square`);
  assert.ok(width >= 512 && width <= 2048, `icon is ${width} px; the validator wants 512 to 2048`);
  assert.ok(icon.length < 2 * 1024 * 1024, 'icon is 2 MB or larger');
});

check('directory manifest keeps the marketplace plugin name and version', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(directoryRoot, '.claude-plugin', 'plugin.json'), 'utf8'));
  const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
  const skillVersion = (skill.match(/^version:\s*(\S+)/m) || [])[1];
  assert.strictEqual(manifest.name, 'avoid-ai-writing');
  assert.ok(skillVersion, 'could not read version from SKILL.md');
  assert.strictEqual(manifest.version, skillVersion);
});

check('directory copy ships the skill files the scanner reviews', () => {
  for (const rel of ['skills/avoid-ai-writing/SKILL.md', 'skills/avoid-ai-writing/references/patterns.md']) {
    assert.ok(fs.statSync(path.join(directoryRoot, rel)).size > 1000, `${rel} looks empty`);
  }
});

// Mutation controls: each change must make the checker report a violation,
// and the untouched copy must stay clean, so the checks above can fail.
const MUST_FAIL = [
  ['a .js file', (d) => fs.writeFileSync(path.join(d, 'skills/avoid-ai-writing/patterns.js'), 'module.exports = {};\n'), /extension "\.js"/],
  ['an SVG outside the icon slot', (d) => fs.writeFileSync(path.join(d, 'skills/avoid-ai-writing/logo.svg'), '<svg/>'), /extension "\.svg"/],
  ['an SVG icon', (d) => fs.writeFileSync(path.join(d, '.claude-plugin/icon.svg'), '<svg/>'), /extension "\.svg"/],
  ['an upper-case icon name', (d) => {
    // Remove a real icon first: on a case-insensitive file system, writing
    // icon.PNG would otherwise reuse the existing icon.png name.
    fs.rmSync(path.join(d, '.claude-plugin/icon.png'), { force: true });
    fs.writeFileSync(path.join(d, '.claude-plugin/icon.PNG'), 'x');
  }, /only plugin\.json and the icon/],
  ['two icons', (d) => {
    fs.writeFileSync(path.join(d, '.claude-plugin/icon.png'), 'x');
    fs.writeFileSync(path.join(d, '.claude-plugin/icon.jpg'), 'x');
  }, /holds 2 icons/],
  ['a WebP icon', (d) => fs.writeFileSync(path.join(d, '.claude-plugin/icon.webp'), 'RIFF'), /only plugin\.json and the icon/],
  ['a shebang Markdown file', (d) => fs.writeFileSync(path.join(d, 'skills/avoid-ai-writing/run.md'), '#!/bin/sh\n'), /starts with #!/],
  ['a shebang after a byte-order mark', (d) => fs.writeFileSync(path.join(d, 'notes.txt'), `${String.fromCharCode(0xfeff)}#!/usr/bin/env node\n`), /starts with #!/],
  ['a CLAUDE.md', (d) => fs.writeFileSync(path.join(d, 'CLAUDE.md'), '# x\n'), /CLAUDE\.md is not allowed/],
  ['a lower-case agents.md', (d) => fs.writeFileSync(path.join(d, 'skills/agents.md'), '# x\n'), /agents\.md is not allowed/],
  ['a package.json', (d) => fs.writeFileSync(path.join(d, 'package.json'), '{}\n'), /package\.json is not allowed/],
  ['an extra .claude-plugin file', (d) => fs.writeFileSync(path.join(d, '.claude-plugin/marketplace.json'), '{}\n'), /only plugin\.json and the icon/],
  ['an extensionless file', (d) => fs.writeFileSync(path.join(d, 'LICENSE'), 'MIT\n'), /extension "\(none\)"/],
  ['a manifest field the directory refuses', (d) => {
    const p = path.join(d, '.claude-plugin/plugin.json');
    const m = JSON.parse(fs.readFileSync(p, 'utf8'));
    m.mcpServers = {};
    fs.writeFileSync(p, JSON.stringify(m));
  }, /field "mcpServers" is not accepted/],
];

check('rule checker accepts the untouched copy and an icon.png', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-directory-'));
  try {
    copyTree(directoryRoot, tmp);
    fs.writeFileSync(path.join(tmp, '.claude-plugin/icon.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.deepStrictEqual(directoryViolations(tmp), []);
    assert.deepStrictEqual(parityProblems(tmp), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

for (const [label, mutate, expected] of MUST_FAIL) {
  check(`rule checker rejects ${label}`, () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-directory-'));
    try {
      copyTree(directoryRoot, tmp);
      mutate(tmp);
      const problems = directoryViolations(tmp);
      assert.ok(problems.some((p) => expected.test(p)), `expected ${expected}, got ${JSON.stringify(problems)}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
}

check('rule checker rejects a symlink in place of a shipped file', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-directory-'));
  try {
    copyTree(directoryRoot, tmp);
    const rel = 'skills/avoid-ai-writing/SKILL.md';
    fs.rmSync(path.join(tmp, rel));
    try {
      fs.symlinkSync(path.join(root, 'SKILL.md'), path.join(tmp, rel), 'file');
    } catch (err) {
      // Windows without Developer Mode cannot create symlinks; CI on Linux can.
      if (err.code === 'EPERM') {
        console.log('  (skipped: this system cannot create symlinks)');
        return;
      }
      throw err;
    }
    const problems = directoryViolations(tmp);
    assert.ok(problems.includes(`${rel}: is a symlink; ship regular files only`), JSON.stringify(problems));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

check('parity check rejects an edited, missing, or extra file', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aaw-directory-'));
  try {
    copyTree(directoryRoot, tmp);
    fs.appendFileSync(path.join(tmp, 'skills/avoid-ai-writing/SKILL.md'), '\nforked line\n');
    fs.rmSync(path.join(tmp, 'skills/avoid-ai-writing/examples/prose.json'));
    fs.writeFileSync(path.join(tmp, 'skills/avoid-ai-writing/notes.md'), '# x\n');
    const problems = parityProblems(tmp);
    assert.ok(problems.includes('skills/avoid-ai-writing/SKILL.md: differs from SKILL.md as built by directory-skill.js'), JSON.stringify(problems));
    assert.ok(problems.includes('skills/avoid-ai-writing/examples/prose.json: missing'), JSON.stringify(problems));
    assert.ok(problems.includes('skills/avoid-ai-writing/notes.md: unexpected file'), JSON.stringify(problems));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

if (failures) {
  console.error(`\n${failures} directory-plugin check(s) failed`);
  process.exit(1);
}
console.log('\ndirectory-plugin: all checks passed');
