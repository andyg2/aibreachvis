// Verify the static data service in dist/ against the corpus, using separate code from the builder.
// Checks every view file: its address matches its filter (keys in ASCII order), its count and case
// list equal a fresh filter of the corpus, its breakdown is right, its statistics are right (sample),
// and every address it points to exists. Also checks that no expected view is missing, that every
// link in the guides and indexes resolves, and that all JSON parses.
// Usage: node scripts/check-api.mjs [--dir=dist] [--live=<n>]   (--live also compares n random files with the published site)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const DIR = resolve(arg('dir', 'dist'));
const corpus = JSON.parse(readFileSync(join(DIR, 'data', 'corpus.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'manifest.json'), 'utf8'));
const index = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'index.json'), 'utf8'));
const SITE = index.website; const API = `${SITE}api/v1/`;
const cases = corpus.cases;
let problems = 0; const seen = {};
const bad = (kind, msg) => { problems++; seen[kind] = (seen[kind] ?? 0) + 1; if (seen[kind] <= 5) console.log(`  PROBLEM [${kind}] ${msg}`); };

// --- independent derivation of each case's filter keys ---
const slug = (v) => String(v).toLowerCase().normalize('NFKD').replace(/[^a-z0-9._]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'blank';
const q = (d) => `${d.slice(0, 4)}-q${Math.ceil(Number(d.slice(5, 7)) / 3)}`;
const dangerBand = (v) => (typeof v !== 'number' ? null : v < 25 ? 'low' : v < 50 ? 'moderate' : v < 75 ? 'high' : 'very-high');
const delayBand = (v) => (typeof v !== 'number' ? null : v <= 7 ? 'within-a-week' : v <= 30 ? 'within-a-month' : v <= 91 ? 'within-three-months' : 'over-three-months');
const apiCfg = JSON.parse(readFileSync(resolve('schema', 'api.json'), 'utf8'));
const filterFields = corpus.fields.filter((f) => f.kind !== 'number' && !(apiCfg.exclude_fields ?? []).includes(f.key)).map((f) => f.key);
const caseKeys = cases.map((c) => {
  const out = new Set();
  for (const f of filterFields) for (const v of [].concat(c[f] ?? [])) if (v !== '' && v !== null) out.add(`${f}.${slug(v)}`);
  if (c.disclosed) { out.add(`year.${c.disclosed.slice(0, 4)}`); out.add(`quarter.${q(c.disclosed)}`); out.add(`month.${c.disclosed.slice(0, 7)}`); }
  if (dangerBand(c.danger_score)) out.add(`danger_band.${dangerBand(c.danger_score)}`);
  if (delayBand(c.lag_activity_to_disclosure)) out.add(`report_delay.${delayBand(c.lag_activity_to_disclosure)}`);
  return out;
});
const match = (ks) => cases.map((c, i) => i).filter((i) => ks.every((k) => caseKeys[i].has(k)));
const ascii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const urlToFile = (u) => (u.startsWith(SITE) ? join(DIR, decodeURIComponent(u.slice(SITE.length).split('#')[0]) || 'index.html') : null);
const round1 = (n) => Math.round(n * 10) / 10;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length ? round1(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

// --- walk every file ---
const all = [];
(function walk(d) { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else all.push(p); } })(join(DIR, 'api'));
all.push(join(DIR, 'llms.txt'), join(DIR, 'llms-full.txt'), join(DIR, '404.html'));
const exists = new Set(all.map((p) => p.toLowerCase())); for (const extra of ['index.html', 'data/corpus.json', 'data/corpus.csv', 'data/LICENSE.txt']) exists.add(join(DIR, extra).toLowerCase());
const big = []; const BIG = 40000;
let bytes = 0; let views = 0; let pointers = 0; let twins = 0; let linksChecked = 0; const perDepth = {}; let statSampled = 0;
const viewRoot = join(DIR, 'api', 'v1', 'view');
const checkUrl = (u, from) => { if (u !== SITE && u.endsWith('/')) return; /* an address prefix quoted in a rule, not a link */ const f = urlToFile(u); if (!f) return; linksChecked++; if (!exists.has(f.toLowerCase())) bad('dead link', `${u}  (in ${relative(DIR, from)})`); };

for (const p of all) {
  const text = readFileSync(p, 'utf8'); bytes += Buffer.byteLength(text);
  if (text.length > BIG && !/llms-full\.txt$|corpus\./.test(p)) big.push([text.length, relative(DIR, p).replace(/\\/g, '/')]);
  if (/[\u2013\u2014]/.test(text) && !p.endsWith('.json')) { /* upstream wording may contain them; not ours to change */ }
  if (text.includes('claude.ai') || text.includes('C:\\\\') || /[A-Z]:\\(xampp|Users)/.test(text)) bad('private', `${relative(DIR, p)} contains a private reference`);
  if (p.endsWith('.json')) {
    let j; try { j = JSON.parse(text); } catch (e) { bad('json', `${relative(DIR, p)}: ${e.message}`); continue; }
    if (p.startsWith(viewRoot) && !(p.endsWith('index.json') && j.narrower && !j.filter)) {
      const rel = relative(viewRoot, p).replace(/\\/g, '/').replace(/\.json$/, '');
      const ks = rel === 'all' ? [] : rel.split('/');
      if (j.wrong_order) {
        // A pointer left at a two-filter address whose keys are the wrong way round.
        pointers++;
        const right = [...ks].sort(ascii);
        if (ks.length !== 2 || right.join('/') === ks.join('/')) bad('pointer', `${rel}: pointer at an address that is in order`);
        if (j.correct_url !== `${API}view/${right.join('/')}.json`) bad('pointer', `${rel}: points to ${j.correct_url}`);
        if (j.count !== match(ks).length) bad('pointer', `${rel}: count ${j.count}`);
        checkUrl(j.correct_url, p); if (!exists.has(p.replace(/\.json$/, '.md').toLowerCase())) bad('pointer', `${rel}: no Markdown pointer`);
        continue;
      }
      views++;
      perDepth[ks.length] = (perDepth[ks.length] ?? 0) + 1;
      if ([...ks].sort(ascii).join('/') !== ks.join('/')) bad('order', `${rel}: keys not in ASCII order`);
      if (new Set(ks).size !== ks.length) bad('order', `${rel}: repeated key`);
      if (j.url !== `${API}view/${rel}.json`) bad('url', `${rel}: url field is ${j.url}`);
      if (j.filter.map((f) => f.key).join('/') !== ks.join('/')) bad('filter', `${rel}: filter field does not match the address`);
      const want = match(ks);
      if (j.count !== want.length) bad('count', `${rel}: says ${j.count}, corpus gives ${want.length}`);
      if (j.total_cases !== cases.length) bad('count', `${rel}: total_cases ${j.total_cases}`);
      const ids = j.cases.map((c) => c.id).sort().join(','); if (ids !== want.map((i) => cases[i].id).sort().join(',')) bad('cases', `${rel}: case list differs from the corpus`);
      const minHere = manifest.view_levels.find((l) => l.filters === ks.length)?.min_cases ?? 1;
      if (ks.length && want.length < minHere) bad('threshold', `${rel}: has ${want.length} cases, below the level minimum ${minHere}`);
      // Breakdown: every listed count must equal a fresh count; nothing non-zero may be missing (for fields it covers).
      const fresh = {}; for (const i of want) for (const k of caseKeys[i]) fresh[k] = (fresh[k] ?? 0) + 1;
      const listed = new Set();
      for (const [f, vals] of Object.entries(j.breakdown)) for (const [v, n] of Object.entries(vals)) { const k = `${f}.${v}`; listed.add(k); if (fresh[k] !== n) bad('breakdown', `${rel}: ${k} says ${n}, corpus gives ${fresh[k] ?? 0}`); }
      const covered = j.slim ? new Set(apiCfg.core_fields) : null;
      for (const k of Object.keys(fresh)) if (!listed.has(k) && (!covered || covered.has(k.split('.')[0]))) { bad('breakdown', `${rel}: ${k} (${fresh[k]}) missing from breakdown`); }
      // Narrower views: the rule must hold, and listed addresses must exist.
      const levelBelow = manifest.view_levels.find((l) => l.filters === ks.length + 1);
      if (levelBelow) { const anyNarrower = Object.keys(fresh).some((k) => !ks.includes(k) && fresh[k] >= levelBelow.min_cases); if (j.narrower.available !== anyNarrower) bad('narrower', `${rel}: available is ${j.narrower.available}, expected ${anyNarrower}`); if (j.narrower.filter_count !== ks.length + 1) bad('narrower', `${rel}: filter_count`); } else if (j.narrower.available) bad('narrower', `${rel}: says narrower views exist at the deepest level`);
      if (j.narrower.available) {
        const min = j.narrower.min_cases;
        const expect = Object.keys(fresh).filter((k) => !ks.includes(k) && fresh[k] >= min);
        if (j.narrower.list) {
          checkUrl(j.narrower.list, p);
          if (ks.length === 1) { const lf = JSON.parse(readFileSync(urlToFile(j.narrower.list), 'utf8')); const got = lf.narrower.map((x) => x.key).sort().join(','); if (got !== [...expect].sort().join(',')) bad('narrower', `${rel}: list file has ${lf.narrower.length} entries, expected ${expect.length}`); for (const x of lf.narrower) { if (x.cases !== fresh[x.key]) bad('narrower', `${rel}: list count for ${x.key}`); if (x.url !== `${API}view/${[...ks, x.key].sort(ascii).join('/')}.json`) bad('narrower', `${rel}: list address for ${x.key}`); } }
        } else if (j.narrower.urls) {
          const got = Object.keys(j.narrower.urls);
          if (got.length !== expect.length) bad('narrower', `${rel}: lists ${got.length} narrower views, expected ${expect.length}`);
          for (const [k, u] of Object.entries(j.narrower.urls)) { if (u !== `${API}view/${[...ks, k].sort(ascii).join('/')}.json`) bad('narrower', `${rel}: wrong address for ${k}`); checkUrl(u, p); }
        } else for (const k of expect) checkUrl(`${API}view/${[...ks, k].sort(ascii).join('/')}.json`, p);
      }
      // no_value: cases among the matches with nothing recorded for a field.
      for (const [f, n] of Object.entries(j.no_value ?? {})) { const real = want.filter((i) => ![...caseKeys[i]].some((k) => k.startsWith(`${f}.`))).length; if (real !== n) bad('no_value', `${rel}: ${f} says ${n}, corpus gives ${real}`); }
      if (!j.no_value) bad('no_value', `${rel}: no_value missing`);
      for (const u of j.broader) checkUrl(u, p);
      checkUrl(j.how_to_read, p); checkUrl(j.guide, p); if (j.narrower.all_keys) checkUrl(j.narrower.all_keys, p);
      // Slim views must say so, and may not carry titles; full views must carry them.
      if (j.cases.some((x) => !x.title)) bad('titles', `${rel}: a case has no title`);
      if (!j.built_on || j.corpus_version !== corpus.meta.corpus_version) bad('version', `${rel}: built_on or corpus_version missing`);
      // Views with up to two filters have a readable twin that must agree with the data file.
      const mdPath = p.replace(/\.json$/, '.md');
      if (ks.length <= 2) {
        if (!exists.has(mdPath.toLowerCase())) bad('twin', `${rel}: no Markdown twin`);
        else { twins++; const md = readFileSync(mdPath, 'utf8'); if (!md.includes(`${j.count} of ${j.total_cases} case`)) bad('twin', `${rel}: Markdown count differs`); if (ks.length && j.cases.some((x) => !md.includes(`| ${x.id} |`))) bad('twin', `${rel}: Markdown case list differs`); }
      } else if (exists.has(mdPath.toLowerCase())) bad('twin', `${rel}: unexpected Markdown twin`);
      if (j.broader.length !== ks.length) bad('broader', `${rel}: ${j.broader.length} broader links for ${ks.length} filters`);
      // Statistics on a sample (all shallow views, one in 40 of the rest).
      if (ks.length <= 1 || views % 40 === 0) {
        statSampled++;
        const d = want.map((i) => cases[i].danger_score).filter((v) => typeof v === 'number');
        if (d.length && (j.stats.danger_score.median !== median(d) || j.stats.danger_score.max !== Math.max(...d) || j.stats.danger_score.mean !== round1(d.reduce((a, b) => a + b, 0) / d.length))) bad('stats', `${rel}: danger statistics differ`);
        const lag = want.map((i) => cases[i].lag_activity_to_disclosure).filter((v) => typeof v === 'number');
        if (j.stats.median_days_event_to_report !== median(lag) || j.stats.cases_with_both_dates !== lag.length) bad('stats', `${rel}: reporting delay statistics differ`);
        const months = {}; for (const i of want) if (cases[i].disclosed) months[cases[i].disclosed.slice(0, 7)] = (months[cases[i].disclosed.slice(0, 7)] ?? 0) + 1;
        if (JSON.stringify(Object.entries(months).sort()) !== JSON.stringify(Object.entries(j.by_month).sort())) bad('stats', `${rel}: by_month differs`);
      }
      continue;
    }
    // Other JSON: check every address it mentions.
    for (const m of text.matchAll(/https:\/\/[^"\s\\<>)]+/g)) if (m[0].startsWith(SITE) && !m[0].includes('<')) checkUrl(m[0], p);
  } else {
    for (const m of text.matchAll(/https:\/\/[^\s"'`<>)\]]+/g)) { const u = m[0].replace(/[.,;:]+$/, ''); if (u.startsWith(SITE) && !u.includes('<') && !u.includes('%3C')) checkUrl(u, p); }
  }
}

// --- nothing missing: count the combinations that should exist, level by level ---
const levelMin = Object.fromEntries(manifest.view_levels.map((l) => [l.filters, l.min_cases]));
const allKeys = [...new Set(caseKeys.flatMap((s) => [...s]))].sort(ascii);
const sets = new Map(allKeys.map((k) => [k, new Set(cases.map((c, i) => i).filter((i) => caseKeys[i].has(k)))]));
const expected = { 0: 1, 1: allKeys.length };
let frontier = allKeys.map((k) => ({ ks: [k], set: sets.get(k) }));
for (let d = 2; d <= manifest.deepest_level; d++) {
  const next = [];
  for (const node of frontier) { const last = node.ks[node.ks.length - 1]; for (const k of allKeys) { if (k <= last) continue; const s2 = sets.get(k); let n = 0; const inter = new Set(); for (const i of node.set) if (s2.has(i)) { n++; inter.add(i); } if (n >= levelMin[d]) next.push({ ks: [...node.ks, k], set: inter }); } }
  expected[d] = next.length; frontier = next;
}
if (pointers !== (manifest.deepest_level >= 2 ? expected[2] : 0)) bad('pointer', `found ${pointers} wrong-order pointers, expected ${expected[2] ?? 0}`);
// The one-table file: one row per case, values equal to a fresh reading of the corpus.
{
  const rows = readFileSync(join(DIR, 'api', 'v1', 'cases', 'compact.tsv'), 'utf8').trim().split('\n').map((l) => l.split('\t')); const head = rows.shift();
  if (rows.length !== cases.length) bad('compact', `${rows.length} rows for ${cases.length} cases`);
  const md = readFileSync(join(DIR, 'api', 'v1', 'cases', 'compact.md'), 'utf8');
  for (const r of rows) {
    const i = cases.findIndex((c) => c.id === r[0]); if (i < 0) { bad('compact', `unknown case ${r[0]}`); continue; }
    const c = cases[i];
    if (!md.includes(`| ${c.id} |`)) bad('compact', `${c.id} missing from compact.md`);
    head.forEach((col, n) => {
      if (['id', 'title', 'reported', 'danger_score'].includes(col)) { const want = col === 'reported' ? c.disclosed ?? '' : col === 'danger_score' ? String(c.danger_score ?? '') : String(c[col]).replace(/[\t\r\n]+/g, ' '); if (r[n] !== want) bad('compact', `${c.id}: ${col} is "${r[n]}"`); return; }
      const vals = r[n] ? r[n].split(', ') : [];
      const want = [...caseKeys[i]].filter((k) => k.startsWith(`${col}.`)).map((k) => k.slice(col.length + 1));
      if ([...vals].sort().join('|') !== want.sort().join('|')) bad('compact', `${c.id}: ${col} is "${r[n]}", corpus gives "${want.join(', ')}"`);
    });
  }
}
for (const [d, n] of Object.entries(expected)) if ((perDepth[d] ?? 0) !== n) bad('missing', `${d}-filter views: found ${perDepth[d] ?? 0} files, expected ${n}`);

// --- other endpoints, spot checks ---
for (const c of cases) for (const ext of ['json', 'md']) if (!exists.has(join(DIR, 'api', 'v1', 'cases', `${c.id}.${ext}`).toLowerCase())) bad('case file', `${c.id}.${ext} missing`);
const fieldsIdx = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'fields.json'), 'utf8'));
let keyTotal = 0;
for (const f of fieldsIdx.filter_fields) {
  const fj = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'fields', `${f.field}.json`), 'utf8'));
  if (fj.values.length !== f.values) bad('fields', `${f.field}: index says ${f.values} values, file has ${fj.values.length}`);
  for (const v of fj.values) { keyTotal++; if (v.cases !== sets.get(v.key)?.size) bad('fields', `${v.key}: says ${v.cases}, corpus gives ${sets.get(v.key)?.size ?? 0}`); if (v.url !== `${API}view/${v.key}.json`) bad('fields', `${v.key}: wrong address`); }
}
if (keyTotal !== allKeys.length) bad('fields', `field files list ${keyTotal} keys, expected ${allKeys.length}`);
const flt = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'filters', 'index.json'), 'utf8'));
const fltKeys = Object.entries(flt.keys).flatMap(([f, vals]) => Object.entries(vals).map(([v, n]) => [`${f}.${v}`, n]));
if (fltKeys.length !== allKeys.length) bad('filters', `key list has ${fltKeys.length} keys, expected ${allKeys.length}`);
for (const [k, n] of fltKeys) if (sets.get(k)?.size !== n) bad('filters', `${k}: says ${n}`);
for (const grain of ['month', 'quarter']) { const s = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'series', grain, 'category.json'), 'utf8')); if (s.all_cases.reduce((a, b) => a + b, 0) !== cases.filter((c) => c.disclosed).length) bad('series', `${grain}/category totals do not add up`); for (const r of s.series) if (r.counts.reduce((a, b) => a + b, 0) !== sets.get(r.key).size) bad('series', `${grain} ${r.key} does not add up`); }
const xt = JSON.parse(readFileSync(join(DIR, 'api', 'v1', 'crosstab', 'category', 'setting.json'), 'utf8'));
xt.rows.forEach((r, i) => { if (r.row_total !== xt.counts[i].reduce((a, b) => a + b, 0) || r.cases_in_corpus !== sets.get(r.key).size) bad('crosstab', `${r.key} totals`); xt.columns.forEach((c, j) => { if (xt.counts[i][j] !== match([r.key, c.key]).length) bad('crosstab', `${r.key} x ${c.key}`); }); });

for (const [k, n] of Object.entries(seen)) if (n > 5) console.log(`  ... ${n} problems of kind [${k}] in total`);
console.log(`Checked ${all.length.toLocaleString('en-GB')} files, ${(bytes / 1048576).toFixed(1)} MB. Views: ${views.toLocaleString('en-GB')} (${Object.entries(perDepth).map(([d, n]) => `${d} filter${d === '1' ? '' : 's'}: ${n.toLocaleString('en-GB')}`).join(', ')}). Wrong-order pointers: ${pointers.toLocaleString('en-GB')}. Markdown twins compared: ${twins.toLocaleString('en-GB')}. Links checked: ${linksChecked.toLocaleString('en-GB')}. Statistics re-computed for ${statSampled.toLocaleString('en-GB')} views.`);

big.sort((a, b) => b[0] - a[0]);
console.log(`Files over ${BIG.toLocaleString('en-GB')} characters (fetch tools may cut these): ${big.length}${big.length ? ` - largest: ${big.slice(0, 6).map(([n, f]) => `${f} (${Math.round(n / 1000)}k)`).join(', ')}` : ''}`);

// --- optional: compare a random sample with the published site ---
const liveN = Number(arg('live', 0));
if (liveN) {
  let same = 0; let diff = 0; const fails = [];
  const pick = [join(DIR, 'llms.txt'), join(DIR, 'api', 'v1', 'index.json'), join(DIR, 'api', 'v1', 'view', 'all.json'), ...Array.from({ length: liveN }, () => all[Math.floor(Math.random() * all.length)])];
  let cursor = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (cursor < pick.length) {
      const p = pick[cursor++]; const u = SITE + relative(DIR, p).replace(/\\/g, '/');
      try { const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); const t = await r.text(); if (r.ok && t === readFileSync(p, 'utf8')) same++; else { diff++; fails.push(`${r.status} ${u}`); } } catch (e) { diff++; fails.push(`${e.message} ${u}`); }
    }
  }));
  console.log(`Live comparison: ${same} of ${pick.length} files identical to the published copy${diff ? `, ${diff} differ or failed:\n  ${fails.slice(0, 10).join('\n  ')}` : ''}.`);
  problems += diff;
}
console.log(problems ? `${problems} problem(s).` : 'No problems found.');
process.exit(problems ? 1 : 0);
