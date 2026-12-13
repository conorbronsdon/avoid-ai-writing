'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const build = require('./build');
const audit = require('./audit');
const detector = require('../detector/patterns');
const validator = require('../detector/validate');

const options = { contextMode: 'general', sourceMode: 'plain' };
const demo = audit.review(detector, validator, audit.example, options, true);
assert.ok(demo.draft.rows.length > demo.revision.rows.length);
assert.ok(demo.checks.warnings.some(w => w.code === 'number-missing'));
assert.ok(demo.checks.warnings.some(w => w.code === 'number-added'));
assert.match(audit.report(demo, options), /PRESERVATION[\s\S]+number-missing/);

// The page doesn't attribute a repeated word to the wrong source occurrence.
assert.equal(audit.locate('"robust" robust', { text: 'robust' }), null);
assert.deepEqual(audit.locate('"robust" robust', { text: 'robust', index: 9 }), { start: 9, end: 15 });
assert.equal(audit.locate('example', { text: 'something else', index: 0 }), null);
assert.deepEqual(audit.locate('✨ A Robust tool', { text: 'robust' }), { start: 4, end: 10 });

const draft = 'Every query returns three rows and a timestamp in seconds.';
const revision = draft.replace('timestamp', 'robust timestamp');
const technical = audit.review(detector, validator, { draft, revision }, { ...options, contextMode: 'technical' }, true);
assert.equal(technical.revision.rows.length, 0);
assert.equal(technical.checks.quality.residual.issuesAfter, 0);
const general = audit.review(detector, validator, { draft, revision }, options, true);
assert.ok(general.revision.rows.length > 0);
assert.equal(general.checks.quality.residual.issuesAfter, general.revision.rows.length);

const short = audit.review(detector, validator, { draft: 'Hi', revision: '' }, options, true);
assert.ok(short.draft.reason && short.revision.reason);
assert.equal(short.checks, null);
assert.match(audit.report(short, options), /Unscored/);
assert.doesNotMatch(audit.report(short, options), /0 findings/);
const solo = audit.review(detector, validator, { draft }, options, false);
assert.doesNotMatch(audit.report(solo, options), /REVISION/);

// Parse every script as Chromium would and run the bundled core without Node globals.
const html = build();
assert.match(html, /MIT License/);
assert.ok(!html.toLowerCase().includes('<script src='));
assert.ok(!html.includes('<link rel="stylesheet"'));
const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
assert.throws(() => build(name => name === 'index.html'
  ? read(name).replace('src="ui.js"', 'src="other.js"') : read(name)), /Expected one template marker/);
// A Windows checkout with core.autocrlf gives index.html CRLF endings; the build must not depend on them.
const lfTemplate = read('index.html').replace(/\r\n?/g, '\n');
const withTemplate = text => name => name === 'index.html' ? text : read(name);
const fromLf = build(withTemplate(lfTemplate));
assert.equal(build(withTemplate(lfTemplate.replace(/\n/g, '\r\n'))), fromLf);
assert.equal(build(withTemplate(lfTemplate.replace(/\n/g, '\r'))), fromLf);
assert.equal(html, fromLf);
const sources = ['../detector/patterns.js', '../detector/validate.js', 'audit.js', 'ui.js'].map(read);
assert.ok(html.includes(sources.map(text => '<script>' + text + '</script>').join('\n')));
const scripts = sources.map(text => new vm.Script(text));
const browser = vm.createContext({ options });
scripts.slice(0, -1).forEach(script => script.runInContext(browser));
const packed = vm.runInContext(
  'Playground.review(AIDetector, AIDetectorValidate, Playground.example, options, true)', browser);
assert.equal(JSON.stringify(packed), JSON.stringify(demo));
console.log('Playground audit, preservation, report and standalone parity passed');
