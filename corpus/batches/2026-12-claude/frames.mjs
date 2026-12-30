// Draws writing tasks from public sources by fixed query. No task is hand-picked.
// Usage: GH_TOKEN=... node frames.mjs <register> <outDir>
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const [reg, out] = process.argv.slice(2);
export const SEED = 'aaw-machine-2026-12-claude'; const CUTOFF = '2022-11-30'; // ChatGPT release date
const TARGET = 360; const UA = { 'user-agent': 'corpus-task-collector/1.0' };
const rank = (s) => crypto.createHash('sha256').update(`${SEED}|${reg}|${s}`).digest('hex');
const seeded = (a, key) => [...a].sort((x, y) => (rank(key(x)) < rank(key(y)) ? -1 : 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, headers = {}, body) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { ...UA, ...headers }, body, signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (r?.ok) return r.json();
    if (r && [404, 410, 451, 422].includes(r.status)) return drop(`source answered ${r.status}`);
    await sleep(2000 * 2 ** i);
  }
  throw new Error(`no answer from ${url}`); // a missing source would skew the draw without a trace
}
const GH = { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json' };
const english = (s) => { const l = s.replace(/[^\p{L}]/gu, ''); return l.length > 0 && l.replace(/[^A-Za-z]/g, '').length / l.length > 0.98; };
const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
async function pool(items, n, fn) { const res = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]); } })); return res.filter(Boolean); }
const excluded = {}; const drop = (why) => { excluded[why] = (excluded[why] || 0) + 1; return null; };

const F = {
  // Latest release before the cutoff, one per repository, with commit subjects since the previous one.
  async 'release-notes'() {
    const langs = ['Python', 'JavaScript', 'TypeScript', 'Go', 'Rust', 'Java', 'Ruby', 'PHP', 'C++', 'C#'];
    const repos = (await pool(langs, 3, async (l) => {
      const q = `query{search(type:REPOSITORY,first:100,query:"language:${l} stars:1000..20000 created:<2021-01-01 archived:false sort:stars"){nodes{... on Repository{nameWithOwner name releases(first:60,orderBy:{field:CREATED_AT,direction:DESC}){nodes{tagName publishedAt isPrerelease}}}}}}`;
      const j = await get('https://api.github.com/graphql', GH, JSON.stringify({ query: q }));
      if (j?.errors || !j?.data?.search?.nodes) throw new Error(`GitHub query failed for ${l}: ${JSON.stringify(j?.errors)}`);
      return j.data.search.nodes.map((r) => ({ ...r, stratum: l }));
    })).flat();
    return pool(seeded(repos, (r) => r.nameWithOwner), 8, async (r) => {
      const rel = r.releases.nodes.filter((x) => !x.isPrerelease && x.publishedAt && x.publishedAt < CUTOFF);
      if (rel.length < 2) return drop('no two releases before cutoff');
      const c = await get(`https://api.github.com/repos/${r.nameWithOwner}/compare/${encodeURIComponent(rel[1].tagName)}...${encodeURIComponent(rel[0].tagName)}`, GH);
      const titles = [...new Set((c?.commits || []).map((x) => clean(x.commit.message.split('\n')[0])).filter((t) => t && !/^(merge |bump version|release |v?\d+\.\d+)/i.test(t)))];
      if (titles.length < 3 || titles.length > 40) return drop('fewer than 3 or more than 40 changes');
      if (!titles.every(english)) return drop('not English');
      return { id: r.nameWithOwner, stratum: r.stratum, url: `https://github.com/${r.nameWithOwner}/releases/tag/${rel[0].tagName}`, date: rel[0].publishedAt, fields: { project: r.name, version: rel[0].tagName, change_titles: titles.map((t) => `- ${t}`).join('\n') } };
    });
  },
  // Package registries: name, the author's one-line summary, language and install command.
  async readme() {
    const top = (await get('https://hugovk.github.io/top-pypi-packages/top-pypi-packages.min.json'))?.rows?.slice(0, 5000).map((x) => x.project) || [];
    const py = await pool(seeded(top, (x) => x).slice(0, 260), 8, async (n) => { const j = await get(`https://pypi.org/pypi/${n}/json`); return j && { id: `pypi/${n}`, stratum: 'Python', url: `https://pypi.org/project/${n}/`, name: n, d: j.info.summary, i: `pip install ${n}` }; });
    const kw = ['cli', 'react', 'parser', 'http', 'testing', 'css'];
    const npm = (await pool(kw, 2, async (k) => (await get(`https://registry.npmjs.org/-/v1/search?text=keywords:${k}&size=250`))?.objects?.map(({ package: p }) => ({ id: `npm/${p.name}`, stratum: 'JavaScript', url: `https://www.npmjs.com/package/${p.name}`, name: p.name, d: p.description, i: `npm install ${p.name}` })))).flat();
    const cr = (await pool([1, 2, 3, 4, 5, 6, 7, 8], 1, async (p) => { await sleep(1000); return (await get(`https://crates.io/api/v1/crates?sort=downloads&per_page=100&page=${p}`))?.crates?.map((c) => ({ id: `crates/${c.name}`, stratum: 'Rust', url: `https://crates.io/crates/${c.name}`, name: c.name, d: c.description, i: `cargo add ${c.name}` })); })).flat();
    const all = [py, npm, cr].map((a) => seeded([...new Map(a.map((x) => [x.id, x])).values()], (x) => x.id).slice(0, 250)).flat();
    return all.map((x) => { const d = clean(x.d); if (d.split(' ').length < 4) return drop('description under 4 words'); if (d.length > 300 || !english(d)) return drop('description too long or not English'); return { id: x.id, stratum: x.stratum, url: x.url, date: null, fields: { name: x.name, description: d, language: x.stratum, install_command: x.i } }; }).filter(Boolean);
  },
  // Issues labelled "documentation", one per repository, quoted in full.
  async docs() {
    const items = [];
    for (const y of [2017, 2018, 2019, 2020, 2021, 2022]) for (const p of [1, 2, 3, 4]) {
      const q = encodeURIComponent(`label:documentation is:issue is:public created:${y}-01-01..${y}-11-29 comments:>=2 in:title,body document`);
      const j = await get(`https://api.github.com/search/issues?q=${q}&per_page=100&page=${p}&sort=comments`, GH); items.push(...(j?.items || []).map((x) => ({ ...x, stratum: String(y) }))); await sleep(2200);
    }
    const seen = new Set();
    return seeded(items, (x) => x.html_url).map((x) => {
      let b = x.body || '';
      for (let was; was !== b;) { was = b; b = b.replace(/<!--[\s\S]*?-->/g, ''); }
      b = b.replace(/\r/g, '').trim();
      if (seen.has(x.repository_url)) return drop('second issue from one repository');
      if (b.length < 200 || b.length > 3000) return drop('body under 200 or over 3000 characters');
      if (!english(b) || /!\[|<img/i.test(b)) return drop('not English or has images');
      if (/[\w.+-]+@[\w-]+\.\w+/.test(b)) return drop('contains an email address');
      seen.add(x.repository_url);
      return { id: x.html_url.replace('https://github.com/', ''), stratum: x.stratum, url: x.html_url, date: x.created_at, fields: { feature: clean(x.title), request: b } };
    }).filter(Boolean);
  },
  // Multi-author WordPress blogs with a public API: title plus the post's own description.
  async blog() {
    const sites = ['hacks.mozilla.org', 'blog.mozilla.org', 'css-tricks.com', 'engineering.fb.com', 'wordpress.org/news', 'devblogs.microsoft.com/dotnet', 'creativecommons.org', 'blog.arduino.cc', 'blog.archive.org', 'slack.engineering'];
    const entity = { '&hellip;': '…', '&nbsp;': ' ', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&' };
    const text = (h) => clean((h || '').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(hellip|nbsp|quot|lt|gt|amp);/g, (m) => entity[m]));
    const jobs = sites.flatMap((s) => [2014, 2016, 2018, 2020, 2021, 2022].map((y) => [s, y]));
    const items = (await pool(jobs, 10, async ([s, y]) => (await get(`https://${s}/wp-json/wp/v2/posts?after=${y}-01-01T00:00:00&before=${y}-11-29T00:00:00&per_page=100&_fields=link,date,title,excerpt,yoast_head_json.og_description`))?.map((a) => ({ ...a, stratum: s })))).flat();
    const whole = (d) => d && /[.!?)"”’']$/.test(d) && !/(…|\.\.\.)\s*\]?$|continue reading|read more/i.test(d);
    return items.map((a) => {
      const og = text(a.yoast_head_json?.og_description), ex = text(a.excerpt?.rendered), t = text(a.title.rendered);
      const d = whole(og) ? og : whole(ex) ? ex : null;
      if (!d) return drop('no description, or one cut from the opening paragraph');
      if (d.split(' ').length < 6 || d.length > 500 || !english(d + t)) return drop('description under 6 words, over 500 characters or not English');
      return { id: a.link, stratum: a.stratum, url: a.link, date: a.date, fields: { title: t, description: d } };
    }).filter(Boolean);
  },
  // "Launch HN" company announcements before the cutoff.
  async linkedin() {
    const items = []; const end = Date.parse(CUTOFF) / 1000;
    for (let y = 2015; y <= 2022; y++) for (const h of [0, 1]) { const a = Date.UTC(y, h * 6) / 1000, b = Math.min(end, Date.UTC(y, h * 6 + 6) / 1000); if (a < b) items.push(...((await get(`https://hn.algolia.com/api/v1/search_by_date?query=%22Launch%20HN%22&tags=story&hitsPerPage=1000&numericFilters=created_at_i>=${a},created_at_i<${b}`))?.hits || [])); }
    const seen = new Set();
    return seeded(items, (x) => x.objectID).map((x) => {
      const m = /^Launch HN:\s*(.+?)\s*(?:\(YC [A-Z]\d+\))?\s*[–—:-]\s+(.+)$/.exec(x.title || ''); if (!m) return drop('title not in Launch HN form');
      if (seen.has(m[1])) return drop('second launch from one company'); seen.add(m[1]);
      return { id: x.objectID, stratum: x.created_at.slice(0, 4), url: `https://news.ycombinator.com/item?id=${x.objectID}`, date: x.created_at, fields: { who: m[1], what: `launch: ${m[2]}`, when: x.created_at.slice(0, 10), link: x.url || `https://news.ycombinator.com/item?id=${x.objectID}` } };
    }).filter(Boolean);
  },
  // SEC XBRL frames: public quarterly revenue and net income, with the year-earlier quarter.
  async 'investor-update'() {
    const fr = async (tag, p) => new Map(((await get(`https://data.sec.gov/api/xbrl/frames/us-gaap/${tag}/USD/${p}.json`))?.data || []).map((d) => [d.cik, d]));
    const R = 'RevenueFromContractWithCustomerExcludingAssessedTax';
    const [r1, r0, n1] = [await fr(R, 'CY2022Q2'), await fr(R, 'CY2021Q2'), await fr('NetIncomeLoss', 'CY2022Q2')];
    const usd = (v) => { const a = Math.abs(v), s = v < 0 ? '-' : ''; return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)} billion` : `${s}$${(a / 1e6).toFixed(1)} million`; };
    return [...r1.values()].map((d) => { if (!r0.has(d.cik) || !n1.has(d.cik)) return drop('missing year-earlier revenue or net income'); if (d.start !== n1.get(d.cik).start || d.end !== n1.get(d.cik).end) return drop('revenue and net income cover different dates'); if (d.val < 5e6 || r0.get(d.cik).val <= 0) return drop('revenue under $5 million'); return { id: `cik${d.cik}`, stratum: d.val < 5e7 ? 'small' : d.val < 5e8 ? 'mid' : 'large', url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${d.cik}&type=10-Q`, date: d.end, fields: { company: d.entityName, event: `results for the quarter ended ${d.end}`, figures: `Revenue: ${usd(d.val)} (same quarter a year earlier: ${usd(r0.get(d.cik).val)})\nNet income: ${usd(n1.get(d.cik).val)}` } }; }).filter(Boolean);
  },
};
const rows = await F[reg]();
// Round-robin across strata in seeded order, so no stratum dominates.
const by = {}; for (const r of seeded(rows, (x) => x.id)) (by[r.stratum] ||= []).push(r);
const drawn = []; for (let i = 0; drawn.length < TARGET && Object.values(by).some((a) => a[i]); i++) for (const k of Object.keys(by).sort()) if (by[k][i] && drawn.length < TARGET) drawn.push(by[k][i]);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${reg}.json`), JSON.stringify({ register: reg, seed: SEED, cutoff: CUTOFF, collected: new Date().toISOString(), eligible: rows.length, excluded, tasks: drawn.map((t, n) => ({ n, ...t })) }, null, 1) + '\n');
console.log(reg, 'eligible', rows.length, 'drawn', drawn.length, JSON.stringify(excluded), JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length]))));
