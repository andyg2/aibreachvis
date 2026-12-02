// Shared helpers for the data pipeline. All data lives under ./data (never committed).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA = join(ROOT, 'data');
export const P = {
  upstreamCases: join(DATA, 'upstream', 'cases.json'),
  upstreamReach: join(DATA, 'upstream', 'reach.json'),
  localCases: join(DATA, 'local', 'cases.json'), // cases we add ourselves, same shape as upstream
  localReach: join(DATA, 'local', 'reach.json'),
  inbox: join(DATA, 'local', 'inbox.json'), // candidate sources not yet tied to a case
  assessments: join(DATA, 'overlay', 'assessments.json'), // extension fields per case
  raw: join(DATA, 'raw'),
  manual: join(DATA, 'manual'), // pages saved by hand, named <key>.html / .pdf / .txt
  text: join(DATA, 'text'),
  work: join(DATA, 'work'),
  packets: join(DATA, 'work', 'packets'),
  dedupe: join(DATA, 'work', 'dedupe.json'),
  out: join(ROOT, 'public', 'data'),
  fields: join(ROOT, 'schema', 'fields.json'),
};

export const readJson = (p, fallback) => {
  if (!existsSync(p)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing file: ${p}`);
  }
  return JSON.parse(readFileSync(p, 'utf8'));
};
export const writeJson = (p, v) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
};
export const writeText = (p, v) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, v);
};
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// Canonical form of a URL, used as the identity of a source document.
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|ref_url|s|t|igshid|cmpid|ocid)$/i;
export function canonicalUrl(raw) {
  let u;
  try { u = new URL(raw.trim()); } catch { return raw.trim(); }
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^(www|m|mobile|amp)\./, '');
  if (u.hostname === 'twitter.com') u.hostname = 'x.com';
  const keep = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  u.search = '';
  for (const [k, v] of keep) u.searchParams.append(k, v);
  u.pathname = u.pathname.replace(/\/amp\/?$/, '/').replace(/\/+$/, '') || '/';
  u.protocol = 'https:';
  return u.toString();
}
export function urlKey(raw) {
  const c = canonicalUrl(raw);
  let slug = c;
  try {
    const u = new URL(c);
    slug = (u.hostname + u.pathname).replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 70);
  } catch { /* keep raw */ }
  return `${slug}-${sha256(c).slice(0, 8)}`;
}

// Every case we know about: upstream export plus locally added cases.
export function loadCases() {
  const up = readJson(P.upstreamCases).map((c) => ({ ...c, _origin: 'upstream' }));
  const local = readJson(P.localCases, []).map((c) => ({ ...c, _origin: 'local' }));
  const seen = new Set(up.map((c) => c.id));
  return [...up, ...local.filter((c) => !seen.has(c.id))];
}

// Unique source documents across all cases and the inbox.
export function loadSources() {
  const byKey = new Map();
  const add = (s, caseId) => {
    if (!s?.url) return;
    const key = urlKey(s.url);
    const cur = byKey.get(key) ?? { key, url: s.url, canonical: canonicalUrl(s.url), archived_url: s.archived_url ?? null, source_ids: [], case_ids: [], titles: [], publisher: s.publisher ?? null, type: s.type ?? null, published: s.published ?? null };
    if (s.id && !cur.source_ids.includes(s.id)) cur.source_ids.push(s.id);
    if (caseId && !cur.case_ids.includes(caseId)) cur.case_ids.push(caseId);
    if (s.title && !cur.titles.includes(s.title)) cur.titles.push(s.title);
    cur.archived_url ??= s.archived_url ?? null;
    byKey.set(key, cur);
  };
  for (const c of loadCases()) for (const s of c.sources ?? []) add(s, c.id);
  // Candidates that were turned down are not fetched again.
  for (const s of readJson(P.inbox, [])) if (s.status !== 'rejected') add(s, null);
  return [...byKey.values()];
}

export function parseArgs(argv = process.argv.slice(2)) {
  const flags = {}; const rest = [];
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) flags[m[1]] = m[2] ?? true; else rest.push(a);
  }
  return { flags, rest };
}

export async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const idx = i++; await fn(items[idx], idx); }
  });
  await Promise.all(workers);
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Word shingles for near-duplicate detection.
export function shingles(text, n = 5) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + n <= words.length; i++) set.add(words.slice(i, i + n).join(' '));
  return set;
}
export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
// Share of the smaller document that also appears in the larger one.
export function containment(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, big] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (big.has(x)) inter++;
  return inter / small.size;
}
