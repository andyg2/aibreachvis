// Pull the latest AI Overreach Tracker export and report what changed.
// New or changed cases are listed so their sources can be fetched and assessed.
// Usage: node pipeline/sync-upstream.mjs [--dry]
import { join } from 'node:path';
import { P, DATA, parseArgs, readJson, writeJson } from './lib/common.mjs';

const { flags } = parseArgs();
const BASE = 'https://benjaminstrick.com/ai-overreach-tracker/';
const get = async (path) => {
  const res = await fetch(BASE + path, { headers: { 'user-agent': 'aibreachvis-sync/0.1' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${path}: http ${res.status}`);
  return res.text();
};
const [casesTxt, reachTxt, page] = await Promise.all([get('data/cases.json'), get('reach.json'), get('')]);
const next = JSON.parse(casesTxt); const nextReach = JSON.parse(reachTxt);
const prev = readJson(P.upstreamCases, []); const prevReach = readJson(P.upstreamReach, { cases: {} });
const prevById = new Map(prev.map((c) => [c.id, c]));
const added = next.filter((c) => !prevById.has(c.id));
const removed = prev.filter((c) => !next.some((n) => n.id === c.id));
const changed = [];
for (const c of next) {
  const p = prevById.get(c.id); if (!p) continue;
  const keys = [...new Set([...Object.keys(c), ...Object.keys(p)])].filter((k) => JSON.stringify(c[k]) !== JSON.stringify(p[k]));
  if (JSON.stringify(nextReach.cases?.[c.id]) !== JSON.stringify(prevReach.cases?.[c.id])) keys.push('reach');
  if (keys.length) changed.push({ id: c.id, fields: keys });
}
const text = page.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ver = /Dataset\s+(\d+\.\d+\.\d+)[,\s]+snapshot\s+(\d{1,2}\s+\w+\s+\d{4})/i.exec(text);
const meta = { name: 'AI Overreach Tracker', author: 'Benjamin Strick', url: BASE, licence: 'CC BY 4.0', licence_url: 'https://creativecommons.org/licenses/by/4.0/', version: ver?.[1] ?? readJson(join(DATA, 'upstream', 'meta.json'), {}).version ?? null, snapshot: ver?.[2] ?? readJson(join(DATA, 'upstream', 'meta.json'), {}).snapshot ?? null, synced_on: new Date().toISOString().slice(0, 10) };

console.log(`Upstream dataset ${meta.version ?? '?'} (snapshot ${meta.snapshot ?? '?'}): ${next.length} cases. Added ${added.length}, changed ${changed.length}, removed ${removed.length}.`);
for (const c of added) console.log(`  + ${c.id}: ${c.title}`);
for (const c of changed) console.log(`  ~ ${c.id}: ${c.fields.join(', ')}`);
for (const c of removed) console.log(`  - ${c.id}: ${c.title}`);
if (flags.dry) { console.log('Dry run: nothing written.'); process.exit(0); }
writeJson(P.upstreamCases, next); writeJson(P.upstreamReach, nextReach); writeJson(join(DATA, 'upstream', 'meta.json'), meta);
writeJson(join(P.work, 'upstream-changes.json'), { synced_on: meta.synced_on, added: added.map((c) => c.id), changed, removed: removed.map((c) => c.id) });
if (added.length || changed.length) console.log('Next: npm run data:fetch && npm run data:extract && npm run data:dedupe && npm run data:packets, then assess the cases listed above.');
