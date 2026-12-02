// Take in a new article or document that might describe a case.
// It is added to the inbox, downloaded, converted to text, and checked against everything we
// already hold, so that the assistant (or a person) can decide: new case, extra source for an
// existing case, or not relevant.
// Usage: node pipeline/ingest.mjs <url> [<url> ...] [--note="why this matters"]
//        node pipeline/ingest.mjs --list
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { P, ROOT, loadCases, loadSources, parseArgs, readJson, writeJson, urlKey, canonicalUrl, shingles, containment } from './lib/common.mjs';

const { flags, rest } = parseArgs();
const inbox = readJson(P.inbox, []);
if (flags.list) { for (const s of inbox) console.log(`${s.status.padEnd(9)} ${s.added_on}  ${s.url}`); process.exit(0); }
if (!rest.length) { console.log('Give one or more URLs.'); process.exit(1); }

const known = new Map(loadSources().map((s) => [s.key, s]));
const fresh = [];
for (const url of rest) {
  const key = urlKey(url);
  const hit = known.get(key);
  if (hit?.case_ids.length) { console.log(`Already a source for: ${hit.case_ids.join(', ')}  (${url})`); continue; }
  if (!inbox.some((s) => urlKey(s.url) === key)) inbox.push({ id: `inbox-${key.slice(-8)}`, url, canonical: canonicalUrl(url), added_on: new Date().toISOString().slice(0, 10), status: 'new', note: typeof flags.note === 'string' ? flags.note : null });
  fresh.push({ url, key });
}
writeJson(P.inbox, inbox);
if (!fresh.length) process.exit(0);

const run = (script, args) => execFileSync(process.execPath, [join(ROOT, 'pipeline', script), ...args], { stdio: 'inherit' });
for (const f of fresh) { run('fetch.mjs', [`--only=${f.key}`]); run('extract.mjs', [`--only=${f.key}`]); }

// Compare each new document with every existing case and source.
const cases = loadCases();
const STOP = new Set('the a an and or of to in on for with by from at as is was were be been it its that this which their they them than then not no had has have during after before into over under about model models agent agents ai'.split(' '));
const words = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9\s.-]/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)));
for (const f of fresh) {
  const txtPath = join(P.text, `${f.key}.txt`);
  if (!existsSync(txtPath)) { console.log(`\n${f.url}\n  Could not be read automatically. Save the page to data/manual/${f.key}.html and run this again.`); continue; }
  const text = readFileSync(txtPath, 'utf8');
  const meta = readJson(join(P.text, `${f.key}.json`), {});
  const tw = words(text); const sh = shingles(text);
  const caseHits = cases.map((c) => {
    const names = words(`${c.title} ${c.model} ${c.location?.label ?? ''} ${(c.developers ?? []).join(' ')}`);
    const detail = words(`${c.action} ${c.outcome}`);
    const nameHit = [...names].filter((w) => tw.has(w)).length / Math.max(1, names.size);
    const detailHit = [...detail].filter((w) => tw.has(w)).length / Math.max(1, detail.size);
    return { id: c.id, title: c.title, score: Number((0.6 * nameHit + 0.4 * detailHit).toFixed(3)) };
  }).sort((a, b) => b.score - a.score).slice(0, 5);
  const docHits = [...known.values()].map((s) => {
    const p = join(P.text, `${s.key}.txt`);
    return existsSync(p) && s.key !== f.key ? { url: s.url, overlap: Number(containment(sh, shingles(readFileSync(p, 'utf8'))).toFixed(3)) } : null;
  }).filter((x) => x && x.overlap >= 0.2).sort((a, b) => b.overlap - a.overlap).slice(0, 5);
  const report = { url: f.url, key: f.key, title: meta.title ?? null, site: meta.site ?? null, published: meta.published ?? null, words: meta.words ?? null, text_file: `data/text/${f.key}.txt`, closest_cases: caseHits, overlapping_documents: docHits };
  writeJson(join(P.work, 'ingest', `${f.key}.json`), report);
  console.log(`\n${f.url}\n  "${report.title}" (${report.words} words, published ${report.published ?? 'unknown'})\n  Text: ${report.text_file}`);
  console.log('  Closest existing cases:'); for (const h of caseHits) console.log(`    ${h.score}  ${h.id}: ${h.title}`);
  if (docHits.length) { console.log('  Shares text with documents we already hold:'); for (const h of docHits) console.log(`    ${h.overlap}  ${h.url}`); }
  console.log('  Decide: new case (add to data/local/cases.json), extra source for an existing case, or not relevant. Then set its status in data/local/inbox.json.');
}
