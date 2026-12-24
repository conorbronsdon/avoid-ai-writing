/**
 * Avoid AI Writing — corpus helper tests
 *
 * These helpers decide what text a false-positive measurement actually sees.
 * A silent extraction bug would not crash anything; it would quietly change a
 * published rate, which is the worse failure. Hence tests.
 *
 * Dependency-free; runs on node >= 18.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {
  stripGutenberg,
  htmlToText,
  applySlice,
  sha256,
  cmdList,
  fetchDoc,
  createPacer,
  retryAfterMs,
  writeCacheFile,
  FETCH_TIMEOUT_MS,
  rowsFromText,
} = require('./corpus.js');
const { parseCsv } = require('./csv-lite.js');
const { DOMAIN_REGISTER } = require('./dataset-raid.js');

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

console.log('\ncorpus helpers\n');

test('cache replacement retries Windows-style rename and removal collisions', () => {
  const id = 'corpus-cache-collision-test';
  const cacheFile = path.join(__dirname, '..', 'corpus', 'cache', `${id}.txt`);
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, 'old corpus text');
  const originalRenameSync = fs.renameSync;
  const originalRmSync = fs.rmSync;
  let destinationRenames = 0;
  let destinationRemovals = 0;
  fs.renameSync = (source, destination) => {
    if (destination === cacheFile && destinationRenames < 2) {
      destinationRenames += 1;
      const error = new Error('simulated replacement collision');
      error.code = 'EPERM';
      throw error;
    }
    destinationRenames += 1;
    return originalRenameSync(source, destination);
  };
  fs.rmSync = (target, options) => {
    if (target === cacheFile && destinationRemovals++ === 0) {
      const error = new Error('simulated removal collision');
      error.code = 'EPERM';
      throw error;
    }
    return originalRmSync(target, options);
  };
  try {
    writeCacheFile(cacheFile, 'replacement corpus text');
    assert.equal(destinationRenames, 3);
    assert.equal(destinationRemovals, 2);
    assert.equal(fs.readFileSync(cacheFile, 'utf8'), 'replacement corpus text');
  } finally {
    fs.renameSync = originalRenameSync;
    fs.rmSync = originalRmSync;
    originalRmSync(cacheFile, { force: true });
  }
});

test('cache replacement exhaustion preserves a complete competing file', () => {
  const id = 'corpus-cache-exhaustion-test';
  const cacheFile = path.join(__dirname, '..', 'corpus', 'cache', `${id}.txt`);
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, 'first complete corpus');
  const originalRenameSync = fs.renameSync;
  const originalRmSync = fs.rmSync;
  let destinationRenames = 0;
  let destinationRemovals = 0;
  fs.renameSync = (_source, destination) => {
    if (destination !== cacheFile) return originalRenameSync(_source, destination);
    destinationRenames += 1;
    const error = new Error('simulated persistent rename collision');
    error.code = 'EEXIST';
    throw error;
  };
  fs.rmSync = (target, options) => {
    if (target !== cacheFile) return originalRmSync(target, options);
    destinationRemovals += 1;
    originalRmSync(target, options);
    fs.writeFileSync(target, 'complete competing corpus');
  };
  try {
    assert.throws(() => writeCacheFile(cacheFile, 'replacement corpus text'), /persistent rename collision/);
    assert.equal(destinationRenames, 4);
    assert.equal(destinationRemovals, 3, 'the final failed rename must not remove the destination');
    assert.equal(fs.readFileSync(cacheFile, 'utf8'), 'complete competing corpus');
  } finally {
    fs.renameSync = originalRenameSync;
    fs.rmSync = originalRmSync;
    originalRmSync(cacheFile, { force: true });
  }
});

test('constructs text and dataset rows from the supplied source snapshot', () => {
  const doc = { id: 'snapshot', source: { type: 'local' }, register: 'docs', class: 'human' };
  assert.deepEqual(rowsFromText(doc, 'captured text'), [{ id: 'snapshot', text: 'captured text', register: 'docs', class: 'human', model: null, domain: null }]);
  assert.strictEqual(rowsFromText(doc, null), null);
  assert.deepEqual(rowsFromText({ ...doc, source: { type: 'dataset' } }, '{"id":"one","text":"first"}\r\n\r\n{"id":"two","text":"second"}\n'), [{ id: 'one', text: 'first' }, { id: 'two', text: 'second' }]);
});

// ── Gutenberg boilerplate ──────────────────────────────────────────────

test('strips Gutenberg header and footer', () => {
  const raw = [
    'The Project Gutenberg eBook of Something',
    'This eBook is for the use of anyone anywhere...',
    '*** START OF THE PROJECT GUTENBERG EBOOK SOMETHING ***',
    '',
    'The actual prose begins here.',
    '',
    '*** END OF THE PROJECT GUTENBERG EBOOK SOMETHING ***',
    'Updated editions will replace the previous one...',
  ].join('\n');
  const out = stripGutenberg(raw);
  assert.equal(out, 'The actual prose begins here.');
});

test('leaves text without Gutenberg markers alone', () => {
  const raw = 'Just some prose.\n\nMore prose.';
  assert.equal(stripGutenberg(raw), raw);
});

// ── HTML extraction ────────────────────────────────────────────────────

test('container mode pulls the named element', () => {
  const html = '<nav>Home About</nav><article><p>First para.</p><p>Second para.</p></article><footer>Copyright</footer>';
  const out = htmlToText(html, { selector: 'article' });
  assert.ok(out.includes('First para.'));
  assert.ok(out.includes('Second para.'));
  assert.ok(!out.includes('Home About'), 'navigation leaked in');
  assert.ok(!out.includes('Copyright'), 'footer leaked in');
});

test('container mode accepts a bare selector string', () => {
  const html = '<article><p>Body.</p></article>';
  assert.ok(htmlToText(html, 'article').includes('Body.'));
});

test('paragraph mode filters by an attribute marker', () => {
  const html = [
    '<p class="nav">Skip to content</p>',
    '<p class="" style="white-space:pre-wrap;">Real body text here.</p>',
    '<p class="" style="white-space:pre-wrap;">More body text.</p>',
    '<p class="footer">All rights reserved</p>',
  ].join('');
  const out = htmlToText(html, { mode: 'paragraphs', match: 'white-space:pre-wrap' });
  assert.ok(out.includes('Real body text here.'));
  assert.ok(out.includes('More body text.'));
  assert.ok(!out.includes('Skip to content'));
  assert.ok(!out.includes('All rights reserved'));
});

test('paragraph mode without a match takes every paragraph', () => {
  const html = '<p>One.</p><p>Two.</p>';
  const out = htmlToText(html, { mode: 'paragraphs' });
  assert.ok(out.includes('One.') && out.includes('Two.'));
});

test('extraction throws rather than returning empty text', () => {
  assert.throws(() => htmlToText('<div>no article</div>', { selector: 'article' }), /no <article>/);
  assert.throws(() => htmlToText('<div>no paras</div>', { mode: 'paragraphs' }), /no <p> elements/);
});

test('entities are decoded and tags removed', () => {
  const html = '<article><p>Ben &amp; Jerry&#8217;s &#8212; a test &lt;here&gt;</p></article>';
  const out = htmlToText(html, { selector: 'article' });
  assert.equal(out, 'Ben & Jerry’s — a test <here>');
});

test('em dashes survive extraction', () => {
  // The em-dash rule is measured against this corpus, so an extraction step
  // that silently dropped or converted dashes would corrupt that number.
  const html = '<article><p>One thing &#8212; and another — plus a third.</p></article>';
  const out = htmlToText(html, { selector: 'article' });
  assert.equal((out.match(/—/g) || []).length, 2);
});

test('script and style never reach the text', () => {
  const html = '<article><script>var delve = 1;</script><style>.a{color:red}</style><p>Body.</p></article>';
  const out = htmlToText(html, { selector: 'article' });
  assert.ok(!out.includes('delve'));
  assert.ok(!out.includes('color:red'));
  assert.equal(out, 'Body.');
});

test('authored header, nav, and footer inside the container survive', () => {
  // Semantic elements that are part of the writing must not be stripped by a
  // global chrome rule; only the selector decides what is in scope.
  const html = '<article><header>Site title</header><nav>Home</nav><p>Body.</p><footer>Copyright</footer></article>';
  const out = htmlToText(html, { selector: 'article' });
  assert.ok(out.includes('Site title'), 'authored header survived');
  assert.ok(out.includes('Home'), 'authored nav survived');
  assert.ok(out.includes('Body.'));
  assert.ok(out.includes('Copyright'), 'authored footer survived');
});

test('page chrome outside the container is excluded by the selector', () => {
  const html = '<header>Site title</header><nav>Home</nav><main><p>Body.</p></main><footer>Copyright</footer>';
  const out = htmlToText(html, { selector: 'main' });
  assert.ok(!out.includes('Site title'), 'outer header leaked');
  assert.ok(!out.includes('Home'), 'outer nav leaked');
  assert.ok(!out.includes('Copyright'), 'outer footer leaked');
  assert.equal(out, 'Body.');
});

// ── Slicing ────────────────────────────────────────────────────────────

test('slice.after starts at the marker', () => {
  const out = applySlice('Front matter here. MARKER the real text begins.', { after: 'MARKER' });
  assert.equal(out, 'the real text begins.');
});

test('slice.after throws on a missing marker rather than silently taking everything', () => {
  assert.throws(() => applySlice('some text', { after: 'NOPE' }), /marker not found/);
});

test('slice.maxWords bounds the sample', () => {
  const text = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ');
  const out = applySlice(text, { maxWords: 10 });
  assert.equal((out.match(/\S+/g) || []).length, 10);
});

test('no slice returns the text unchanged', () => {
  assert.equal(applySlice('unchanged', null), 'unchanged');
});

// ── CSV (the machine corpus arrives as an 11.8 GB CSV) ─────────────────

test('csv: quoted commas and escaped quotes', () => {
  assert.equal(parseCsv('a,b\n"x,y",2\n').rows[0].a, 'x,y');
  assert.equal(parseCsv('a\n"he said ""hi"""\n').rows[0].a, 'he said "hi"');
});

test('csv: a newline inside a quoted field is not a row break', () => {
  // RAID generations contain paragraph breaks. Splitting on newlines would
  // shred the exact text being measured.
  const r = parseCsv('a,b\n"line1\nline2",2\n');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].a, 'line1\nline2');
});

test('csv: CRLF and a missing final newline both parse', () => {
  assert.equal(parseCsv('a,b\r\n1,2\r\n').rows.length, 1);
  assert.equal(parseCsv('a,b\n1,2').rows.length, 1);
});

test('csv: a truncated tail record is dropped, not half-parsed', () => {
  // Byte-range requests always cut the final record. Keeping it would feed a
  // mangled fragment into the measurement.
  const r = parseCsv('a,b\n1,2\n"unterminated', { dropLastPartial: true });
  assert.equal(r.rows.length, 1);
  assert.equal(r.truncated, true);
});

test('csv: empty fields are preserved rather than collapsed', () => {
  assert.equal(parseCsv('a,b,c\n1,,3\n').rows[0].b, '');
});

// ── RAID domain mapping ────────────────────────────────────────────────

test('raid: only defensible registers are mapped', () => {
  assert.equal(DOMAIN_REGISTER.abstracts, 'academic');
  assert.equal(DOMAIN_REGISTER.reddit, 'conversational');
  assert.equal(DOMAIN_REGISTER.code, undefined, 'code is not a prose register');
  assert.equal(DOMAIN_REGISTER.german, undefined, 'non-English domains are out of scope');
});


// ── Corpus listing ─────────────────────────────────────────────────────

test('list preserves preferred register order and sorts observed extras', () => {
  const manifest = {
    version: 1,
    documents: [
      {
        id: 'academic-one',
        year: 2021,
        register: 'academic',
        words: 80,
        source: { type: 'local', path: '/missing/academic-one.txt', license: 'test' },
      },
      {
        id: 'blog-one',
        year: 2020,
        register: 'blog',
        words: 100,
        source: { type: 'local', path: '/missing/blog-one.txt', license: 'test' },
      },
      {
        id: 'zeta-extra',
        year: 2026,
        register: 'zeta',
        words: 0,
        source: { type: 'local', path: '/missing/zeta.txt', license: 'test' },
      },
      {
        id: 'raid-en',
        year: 2026,
        register: 'mixed',
        words: 0,
        source: { type: 'local', path: '/missing/raid-en.txt', license: 'test' },
      },
      {
        id: 'hc3-en',
        year: 2026,
        register: 'mixed',
        words: 0,
        source: { type: 'local', path: '/missing/hc3-en.txt', license: 'test' },
      },
      {
        id: 'alpha-extra',
        year: 2026,
        register: 'alpha-extra',
        words: 0,
        source: { type: 'local', path: '/missing/alpha.txt', license: 'test' },
      },
    ],
  };

  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    assert.equal(cmdList(manifest), 0);
  } finally {
    console.log = originalLog;
  }

  const output = lines.join('\n');
  assert.ok(output.includes('6 document(s) across 5 register(s)'));

  const blogPos = output.indexOf('  blog  ');
  const academicPos = output.indexOf('  academic  ');
  const alphaPos = output.indexOf('  alpha-extra  ');
  const mixedPos = output.indexOf('  mixed  ');
  const zetaPos = output.indexOf('  zeta  ');

  assert.ok(blogPos !== -1 && academicPos !== -1);
  assert.ok(blogPos < academicPos, 'accepted registers keep REGISTERS order');
  assert.ok(academicPos < alphaPos, 'extra registers come after accepted registers');
  assert.ok(alphaPos < mixedPos && mixedPos < zetaPos, 'extra registers sort alphabetically');

  for (const id of [
    'academic-one',
    'blog-one',
    'zeta-extra',
    'raid-en',
    'hc3-en',
    'alpha-extra',
  ]) {
    assert.ok(output.includes(id), `missing printed row for ${id}`);
  }

  assert.ok(output.includes('registers with no coverage yet: technical-blog'));
});

// ── Hashing ────────────────────────────────────────────────────────────

test('sha256 is stable and content-sensitive', () => {
  assert.equal(sha256('abc'), sha256('abc'));
  assert.notEqual(sha256('abc'), sha256('abd'));
  assert.match(sha256('abc'), /^[0-9a-f]{64}$/);
});

test('default fetch timeout matches dataset ranged reads', () => {
  assert.equal(FETCH_TIMEOUT_MS, 180000);
});

let asyncFailed = 0;
async function asyncTest(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    asyncFailed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
  }
}

(async () => {
  await asyncTest('fetch validates cache ids and safely replaces cached content', async () => {
    await assert.rejects(
      () => fetchDoc({ id: '../outside', source: { type: 'url', url: 'https://example.invalid' } }, true),
      /invalid document id/,
    );

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('replacement corpus text');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const id = 'corpus-safe-write-test';
    const cacheFile = path.join(__dirname, '..', 'corpus', 'cache', `${id}.txt`);
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, 'old corpus text');
    try {
      const result = await fetchDoc({ id, source: { type: 'url', url: `http://127.0.0.1:${port}/text` } }, true);
      assert.equal(result.status, 'fetched');
      assert.equal(fs.readFileSync(cacheFile, 'utf8'), 'replacement corpus text');
    } finally {
      server.close();
      fs.rmSync(cacheFile, { force: true });
    }
  });

  await asyncTest('fetch times out with document id and host in the error', async () => {
    const server = http.createServer(() => {});
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const id = 'corpus-fetch-timeout-test';
    const cacheFile = path.join(__dirname, '..', 'corpus', 'cache', `${id}.txt`);
    const doc = { id, source: { type: 'url', url: `http://127.0.0.1:${port}/hang` } };
    try {
      await assert.rejects(
        () => fetchDoc(doc, true, { timeoutMs: 200 }),
        (err) => {
          assert.match(err.message, new RegExp(id));
          assert.match(err.message, /127\.0\.0\.1/);
          assert.match(err.message, /timed out after 200ms/);
          return true;
        },
      );
    } finally {
      server.close();
      if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile);
    }
  });

  await asyncTest('response body timeout keeps document id and host in the error', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.flushHeaders();
      res.write('partial body');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const id = 'corpus-body-timeout-test';
    const cacheFile = path.join(__dirname, '..', 'corpus', 'cache', `${id}.txt`);
    const doc = { id, source: { type: 'url', url: `http://127.0.0.1:${port}/stall` } };
    try {
      await assert.rejects(
        () => fetchDoc(doc, true, { timeoutMs: 200 }),
        (err) => {
          assert.match(err.message, new RegExp(id));
          assert.match(err.message, /127\.0\.0\.1/);
          assert.match(err.message, /timed out after 200ms/);
          return true;
        },
      );
    } finally {
      server.close();
      if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile);
    }
  });

  // ── pacing and retries ───────────────────────────────────────────────

  test('Retry-After reads seconds and HTTP dates, and rejects anything else', () => {
    const now = Date.parse('2026-01-05T15:00:00Z');
    assert.equal(retryAfterMs('30', now), 30000);
    assert.equal(retryAfterMs('Mon, 05 Jan 2026 15:00:20 GMT', now), 20000);
    assert.equal(retryAfterMs('Mon, 05 Jan 2026 14:00:00 GMT', now), 0);
    for (const bad of [null, undefined, '', '-1', 'soon']) assert.equal(retryAfterMs(bad, now), null);
  });

  // A real local server with a fake clock: `replies` are served in order, the last one repeating.
  async function paced(replies, run) {
    const hits = [];
    const waits = [];
    let clock = 1000000;
    const pacer = createPacer({ now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
    const server = http.createServer((_req, res) => {
      const [status, headers] = replies[Math.min(hits.length, replies.length - 1)];
      hits.push(clock);
      res.writeHead(status, headers);
      res.end('page text');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const made = [];
    const get = (id) => {
      const file = path.join(__dirname, '..', 'corpus', 'cache', `${id}.txt`);
      made.push(file);
      const url = `http://127.0.0.1:${server.address().port}/`;
      return fetchDoc({ id, source: { type: 'url', url } }, true, { pacer }).then((r) => ({ ...r, file }));
    };
    try {
      await run({ get, hits, waits, pacer, elapse: (ms) => { clock += ms; } });
    } finally {
      server.close();
      for (const file of made) fs.rmSync(file, { force: true });
    }
  }

  await asyncTest('requests to one host are spaced out', () => paced([[200]], async ({ get, waits }) => {
    for (const id of ['corpus-pace-a', 'corpus-pace-b', 'corpus-pace-c']) {
      assert.equal((await get(id)).status, 'fetched');
    }
    assert.deepEqual(waits, [5000, 5000]);
  }));

  await asyncTest('a 429 waits as long as Retry-After asks, then succeeds', () => paced(
    [[429, { 'retry-after': '30' }], [200]],
    async ({ get, waits, hits }) => {
      assert.equal((await get('corpus-retry')).status, 'fetched');
      assert.deepEqual(waits, [30000]);
      assert.equal(hits.length, 2);
    },
  ));

  await asyncTest('a page that stays refused is a failure with nothing cached', () => paced(
    [[429]],
    async ({ get, waits, hits }) => {
      const r = await get('corpus-refused');
      assert.equal(r.status, 'HTTP 429');
      assert.equal(fs.existsSync(r.file), false);
      assert.deepEqual(waits, [15000, 30000, 60000]);
      assert.equal(hits.length, 4);
    },
  ));

  await asyncTest('a Retry-After beyond the limit fails without waiting', () => paced(
    [[503, { 'retry-after': '3600' }]],
    async ({ get, waits, hits }) => {
      assert.equal((await get('corpus-too-long')).status, 'HTTP 503');
      assert.deepEqual(waits, []);
      assert.equal(hits.length, 1);
    },
  ));

  await asyncTest('retry waits stop at the budget for the whole run', () => paced(
    [[429]],
    async ({ get, hits }) => {
      for (const n of [1, 2, 3, 4, 5, 6]) assert.equal((await get(`corpus-budget-${n}`)).status, 'HTTP 429');
      // Five pages use 105s of retries each. The sixth has 75s left: 15s, 30s, then no room for 60s.
      assert.equal(hits.length, 5 * 4 + 3);
    },
  ));

  await asyncTest('after giving up, a host is left alone for the pause it asked for', () => paced(
    [[429, { 'retry-after': '3600' }], [200]],
    async ({ get, hits, elapse, pacer }) => {
      assert.equal((await get('corpus-pause-a')).status, 'HTTP 429');
      const skipped = await get('corpus-pause-b');
      assert.match(skipped.status, /^not requested: .* asked for a pause$/);
      assert.equal(fs.existsSync(skipped.file), false);
      assert.equal(hits.length, 1);
      // Another host is not held back, and this one opens again when the pause is over.
      assert.equal(await pacer.turn('other.example'), true);
      elapse(3600000);
      assert.equal((await get('corpus-pause-c')).status, 'fetched');
    },
  ));

  await asyncTest('other errors are not retried', () => paced([[404]], async ({ get, hits }) => {
    assert.equal((await get('corpus-gone')).status, 'HTTP 404');
    assert.equal(hits.length, 1);
  }));

  await asyncTest('a refused page fails the fetch command and is never reported as ok', async () => {
    const { spawn } = require('node:child_process');
    const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'corpus-cli-'));
    const server = http.createServer((_req, res) => { res.writeHead(429, { 'retry-after': '3600' }); res.end(); });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      fs.cpSync(__dirname, path.join(root, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(root, 'corpus'));
      const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'corpus', 'manifest.json'), 'utf8'));
      const doc = manifest.documents.find((d) => d.source.type === 'url' && !d.source.gutenberg);
      doc.source.url = `http://127.0.0.1:${server.address().port}/`;
      fs.writeFileSync(path.join(root, 'corpus', 'manifest.json'), JSON.stringify({ ...manifest, documents: [doc] }));
      const run = (cmd) => new Promise((resolve) => {
        let out = '';
        const child = spawn(process.execPath, [path.join(root, 'scripts', 'corpus.js'), cmd]);
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
      });
      const fetched = await run('fetch');
      assert.equal(fetched.code, 1);
      assert.match(fetched.out, /HTTP 429/);
      const verified = await run('verify');
      assert.match(verified.out, /MISSING/);
      assert.doesNotMatch(verified.out, /\bok\b/);
    } finally {
      server.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  // ── PERSUADE 2.0 matched ELL sampler ─────────────────────────────────

  const persuade = require('./dataset-persuade.js');
  const crypto = require('node:crypto');
  const { Readable } = require('node:stream');
  const COLS = ['essay_id', 'essay_id_comp', 'competition_set', 'full_text', 'holistic_essay_score', 'discourse_id', 'prompt_name', 'task', 'grade_level', 'ell_status'];
  const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const essaysFixture = [
    // id, prompt, grade, ell, text
    ['A00000000001', 'Prompt A', '8', 'Yes', 'Ell one writes, with a comma and a "quote".\n\nSecond paragraph café here.'],
    ['A00000000002', 'Prompt A', '8', 'Yes', 'Ell two writes about phones at school today.'],
    ['A00000000003', 'Prompt A', '8', 'Yes', 'Ell three writes about phones at school too.'],
    ['A00000000004', 'Prompt A', '8', 'No', 'Non one writes about phones at school today.'],
    ['A00000000005', 'Prompt A', '8', 'No', 'Non two writes about phones at school today.'],
    ['A00000000006', 'Prompt A', '8', 'No', 'Non three writes about phones ’ at school.'],
    ['A00000000007', 'Prompt A', '8', 'No', 'Non four writes about phones at school today.'],
    // A line inside a quoted field that looks like a record start, and multi-byte
    // characters, in essays every draw selects (prompt B has exactly 2 ELL).
    ['B00000000001', 'Prompt B', '12', 'Yes', 'Ell four writes, "quoted", about caf\u00e9 learning.\nthese,words,train,look like a record\n\nnow.'],
    ['B00000000002', 'Prompt B', '10', 'Yes', 'Ell five writes \u2019distance\u2019 learning \u{1F600} now.'],
    ['B00000000003', 'Prompt B', '10', 'No', 'Non five writes about distance learning now.'],
    ['B00000000004', 'Prompt B', '10', 'No', 'Non six writes about distance learning now.'],
    ['B00000000005', 'Prompt B', '11', 'No', 'Non seven writes about distance learning now.'],
    ['C00000000001', 'Prompt B', '10', '', 'Blank status essay about distance learning.'],
    ['C00000000002', 'Prompt B', '10', ' ', 'Space status essay about distance learning.'],
    ['4.45649E+11', 'Prompt B', '10', 'Yes', 'Mangled id essay about distance learning.'],
  ];
  // Two or three discourse rows per essay, as in the real file.
  const csvRows = [COLS.join(',')];
  let discourse = 0;
  for (const [id, prompt, grade, ell, text] of essaysFixture) {
    const repeats = 2 + (discourse % 2);
    for (let k = 0; k < repeats; k++) {
      csvRows.push([String(1000 + discourse), id, 'train', text, '3', String(discourse++), prompt, 'Independent', grade, ell].map(q).join(','));
    }
  }
  const csvBytes = Buffer.from(csvRows.join('\n') + '\n', 'utf8');
  const pin = {
    perPrompt: 2, seed: 7, minWords: 5,
    sourceSha256: crypto.createHash('sha256').update(csvBytes).digest('hex'),
    sourceBytes: csvBytes.length,
    sourceRows: discourse,
  };
  // One-byte network chunks split every multi-byte character mid-sequence.
  const respond = (bytes, type = 'application/octet-stream', step = 1) => async () => {
    const parts = [];
    for (let i = 0; i < bytes.length; i += step) parts.push(bytes.subarray(i, i + step));
    return new Response(Readable.toWeb(Readable.from(parts)), { headers: { 'content-type': type } });
  };
  const rowsOf = (r) => r.jsonl.trim().split('\n').map((l) => JSON.parse(l));

  await asyncTest('persuade2: matched draw pairs ELL with non-ELL essays on the same prompt', async () => {
    const ell = await persuade.build({ ...pin, group: 'ell' }, () => {}, { fetchImpl: respond(csvBytes) });
    const non = await persuade.build({ ...pin, group: 'non-ell' }, () => {}, { fetchImpl: respond(csvBytes) });
    const e = rowsOf(ell);
    const n = rowsOf(non);
    const status = Object.fromEntries(essaysFixture.map(([id, , , s]) => [id, s]));
    const promptOf = Object.fromEntries(essaysFixture.map(([id, p]) => [id, p]));
    assert.equal(e.length, 4);
    assert.equal(n.length, 4);
    assert.ok(e.every((r) => status[r.essay_id_comp] === 'Yes' && r.l2_status === 'ell' && r.class === 'human'));
    assert.ok(n.every((r) => status[r.essay_id_comp] === 'No' && r.l2_status === 'non-ell'));
    // perPrompt caps prompt A at 2 ELL essays; prompt B has exactly 2.
    assert.deepEqual(ell.stats.matching.by_prompt, { 'Prompt A': 2, 'Prompt B': 2 });
    // Every pair shares a prompt, and no essay is used twice.
    const byPair = new Map();
    for (const r of [...e, ...n]) byPair.set(r.paired, [...(byPair.get(r.paired) || []), r]);
    assert.equal(byPair.size, 4);
    for (const [a, b] of byPair.values()) assert.equal(promptOf[a.essay_id_comp], promptOf[b.essay_id_comp]);
    assert.equal(new Set([...e, ...n].map((r) => r.id)).size, 8);
    // The grade-12 ELL essay has no grade-12 non-ELL peer: nearest grade, recorded.
    assert.equal(ell.stats.matching.same_grade, 3);
    // Blank and space-only status, and the float-mangled id, never enter a draw.
    assert.equal(ell.stats.source.ell_missing, 2);
    assert.equal(ell.stats.source.mangled_ids_dropped, 1);
    assert.equal(ell.stats.source.mangled_id_rows_dropped, csvRows.filter((l) => l.includes('4.45649E+11')).length);
    assert.equal(ell.stats.source.mangled_ids_with_more_than_one_text, 0);
    assert.equal(ell.stats.source.essays, 14);
    assert.ok(![...e, ...n].some((r) => r.essay_id_comp.startsWith('C0') || r.essay_id_comp.includes('E+')));
    // Seeded: the exact draw is pinned.
    assert.deepEqual(e.map((r) => r.essay_id_comp), ['A00000000002', 'A00000000003', 'B00000000001', 'B00000000002']);
    assert.deepEqual(n.map((r) => r.essay_id_comp), ['A00000000004', 'A00000000005', 'B00000000003', 'B00000000005']);
    // Quoted commas, quotes, newlines and split multi-byte characters survive.
    const all = [...e, ...n];
    for (const r of all) assert.equal(r.text, essaysFixture.find(([id]) => id === r.essay_id_comp)[4].trim());
  });

  await asyncTest('persuade2: parse does not depend on where records are cut', async () => {
    const whole = await persuade.build({ ...pin, group: 'ell' }, () => {}, { fetchImpl: respond(csvBytes, undefined, 4096) });
    for (const chunkChars of [1, 7, 23, 60, 200]) {
      const cut = await persuade.build({ ...pin, group: 'ell' }, () => {}, { fetchImpl: respond(csvBytes), chunkChars });
      assert.equal(cut.jsonl, whole.jsonl, 'chunkChars ' + chunkChars);
      assert.equal(cut.stats.source.csv_records, discourse);
    }
  });

  await asyncTest('persuade2: a record boundary is a newline outside quotes', async () => {
    const text = 'h1,h2\n1,"a\n2,b,train,"\n3,"say ""hi""\nthere"\n';
    assert.equal(persuade.recordBoundary(text, 0), 6);
    // The newline inside the first quoted field is not a boundary.
    assert.equal(persuade.recordBoundary(text, 7), text.indexOf('"\n3') + 2);
    // Doubled quotes keep the count even; the newline inside is still quoted.
    assert.equal(persuade.recordBoundary(text, text.indexOf('hi')), text.length);
    assert.equal(persuade.recordBoundary('1,"open\n', 0), -1);
  });

  await asyncTest('persuade2: refuses upstream bytes that differ from the pin', async () => {
    const changed = Buffer.from(csvBytes.toString('utf8').replace('Ell two', 'Ell 2!!'), 'utf8');
    await assert.rejects(
      () => persuade.build({ ...pin, group: 'ell' }, () => {}, { fetchImpl: respond(changed) }),
      /upstream changed/,
    );
    await assert.rejects(
      () => persuade.build({ ...pin, sourceRows: discourse + 1, group: 'ell' }, () => {}, { fetchImpl: respond(csvBytes) }),
      /expected/,
    );
  });

  await asyncTest('persuade2: rejects an HTML interstitial and an unknown arm', async () => {
    await assert.rejects(
      () => persuade.build({ ...pin, group: 'ell' }, () => {}, { fetchImpl: respond(Buffer.from('<html></html>'), 'text/html; charset=utf-8') }),
      /interstitial/,
    );
    await assert.rejects(() => persuade.build({ ...pin, group: 'native' }), /group/);
  });

  failed += asyncFailed;
  console.log(`\n${failed === 0 ? 'all corpus tests passed' : `${failed} test(s) failed`}\n`);
  process.exit(failed === 0 ? 0 : 1);
})();
