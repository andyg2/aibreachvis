// Reading the watchlist: turn a feed, a listing page, a Hacker News search or an arXiv search
// into a flat list of items { url, title, published, summary, extra }.
import { scoreIncident } from './aiid-score.mjs';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { P, ROOT, readJson, writeJson } from './common.mjs';
import { looksBlocked, viaBrowser, viaHttp } from './net.mjs';

export const WATCHLIST = join(ROOT, 'pipeline', 'watchlist.json');
export const STATE = join(P.work, '..', 'local', 'discover-state.json');
export const loadWatchlist = () => readJson(WATCHLIST);
export const saveWatchlist = (w) => writeJson(WATCHLIST, w);

const decode = (s) => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const isoDay = (s) => { const t = Date.parse(s ?? ''); return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10); };

export function parseFeed(xml, baseUrl) {
  const items = [];
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) ?? [];
  const tag = (b, names) => { for (const n of names) { const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(b); if (m) return m[1]; } return null; };
  for (const b of blocks) {
    let link = decode(tag(b, ['link']) ?? '');
    if (!/^https?:/.test(link)) {
      const alt = /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(b) ?? /<link[^>]*href=["']([^"']+)["']/i.exec(b);
      link = alt ? decode(alt[1]) : decode(tag(b, ['guid', 'id']) ?? '');
    }
    if (!/^https?:/.test(link)) continue;
    try { link = new URL(link, baseUrl).toString(); } catch { continue; }
    items.push({ url: link, title: decode(tag(b, ['title'])), published: isoDay(decode(tag(b, ['pubDate', 'published', 'updated', 'dc:date']))), summary: decode(tag(b, ['description', 'summary', 'content:encoded', 'content'])).slice(0, 600) });
  }
  return items;
}

export function parseListing(html, baseUrl, pattern) {
  const dom = new JSDOM(html, { url: baseUrl, virtualConsole: new VirtualConsole() });
  const re = pattern ? new RegExp(pattern, 'i') : null;
  const host = new URL(baseUrl).hostname.replace(/^www\./, '');
  const seen = new Map();
  for (const a of dom.window.document.querySelectorAll('a[href]')) {
    let u;
    try { u = new URL(a.getAttribute('href'), baseUrl); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    u.hash = '';
    const url = u.toString();
    if (url.replace(/\/$/, '') === baseUrl.replace(/\/$/, '')) continue;
    if (re ? !(re.test(url) || re.test(u.pathname)) : u.hostname.replace(/^www\./, '') !== host) continue;
    const text = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
    const heading = a.querySelector('h1,h2,h3,h4')?.textContent?.replace(/\s+/g, ' ').trim();
    const title = heading || text;
    const time = a.querySelector('time')?.getAttribute('datetime') ?? a.closest('article,li,div')?.querySelector('time')?.getAttribute('datetime') ?? null;
    const prev = seen.get(url);
    if (!prev || title.length > prev.title.length) seen.set(url, { url, title: title.slice(0, 220), published: isoDay(time) ?? prev?.published ?? null, summary: text !== title ? text.slice(0, 400) : '' });
  }
  dom.window.close();
  return [...seen.values()].filter((i) => i.title.length >= 12);
}

// Where a page saved by hand for a watch source should go.
export const manualPathFor = (src) => join(P.manual, `watch-${src.id}.${src.type === 'rss' ? 'xml' : 'html'}`);

// Fetch one watch source. Returns { ok, method, items, error, needs_manual }.
export async function readSource(src, { sinceTs }) {
  try {
    if (src.type === 'hn') {
      const found = new Map();
      for (const q of src.queries ?? []) {
        const api = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=100&numericFilters=${encodeURIComponent(`created_at_i>${Math.floor(sinceTs / 1000)},points>=${src.min_points ?? 30}`)}`;
        const res = await fetch(api, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`http ${res.status}`);
        for (const h of (await res.json()).hits ?? []) {
          const discussion = `https://news.ycombinator.com/item?id=${h.objectID}`;
          found.set(h.objectID, { url: h.url || discussion, title: h.title ?? '', published: isoDay(h.created_at), summary: (h.story_text ?? '').replace(/<[^>]+>/g, ' ').slice(0, 400), extra: { discussion, points: h.points, comments: h.num_comments } });
        }
      }
      return { ok: true, method: 'api', items: [...found.values()] };
    }
    if (src.type === 'aiid') {
      // AI Incident Database, read through its data service with the key kept in .env (never committed).
      const key = envValue('AIID_API_KEY');
      if (!key) throw new Error('no AIID_API_KEY in .env');
      const query = '{ incidents(pagination: {limit: 80}, sort: {incident_id: DESC}) { incident_id title description date } }';
      const res = await fetch('https://incidentdatabase.ai/api/graphql', { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error('http ' + res.status);
      const list = (await res.json()).data?.incidents ?? [];
      const decided = readJson(join(P.work, '..', 'local', 'aiid-decisions.json'), {});
      const items = list.filter((i) => !decided[i.incident_id]).map((i) => ({ ...scoreIncident(i.title, i.description), i })).filter((x) => x.score >= (src.aiid_min ?? 4))
        .map(({ i }) => ({ url: 'https://incidentdatabase.ai/cite/' + i.incident_id + '/', title: i.title, published: null, summary: 'Incident dated ' + isoDay(i.date) + '. ' + (i.description ?? '').slice(0, 400) }));
      return { ok: true, method: 'api', items, listed: list.length };
    }
    if (src.type === 'arxiv') {
      const api = `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(src.query)}&sortBy=submittedDate&sortOrder=descending&max_results=40`;
      const r = await viaHttp(api, 'application/atom+xml,*/*');
      if (r.status >= 400) throw new Error(`http ${r.status}`);
      return { ok: true, method: 'api', items: parseFeed(r.buf.toString('utf8'), api).map((i) => ({ ...i, url: i.url.replace(/v\d+$/, '') })) };
    }
    const parse = (buf, type) => (src.type === 'rss' || type === 'xml' ? parseFeed(buf.toString('utf8'), src.url) : parseListing(buf.toString('utf8'), src.url, src.link_pattern));
    // A copy saved by hand wins if it is newer than the last automatic success.
    const manual = manualPathFor(src);
    const attempts = [];
    for (const [method, run] of [['http', () => viaHttp(src.url, src.type === 'rss' ? 'application/rss+xml,application/atom+xml,application/xml,text/xml,*/*' : undefined)], ...(src.type === 'page' ? [['browser', () => viaBrowser(src.url)]] : [])]) {
      try {
        const r = await run();
        const problem = r.type === 'xml' ? (r.status >= 400 ? `http ${r.status}` : null) : looksBlocked(r.status, r.type, r.buf);
        const items = problem && problem !== 'thin page' ? [] : parse(r.buf, r.type);
        attempts.push(`${method}: ${problem ?? 'ok'}, ${items.length} items`);
        if (items.length) return { ok: true, method, items, attempts };
      } catch (e) { attempts.push(`${method}: ${String(e?.cause?.code ?? e?.message ?? e).slice(0, 80)}`); }
    }
    if (existsSync(manual)) {
      const items = parse(readFileSync(manual), manual.endsWith('.xml') ? 'xml' : 'html');
      if (items.length) return { ok: true, method: 'manual', manual_saved_on: statSync(manual).mtime.toISOString().slice(0, 10), items, attempts };
    }
    // Only a refusal (or a page that loads but shows nothing we can read) calls for a person; a timeout is just retried next run.
    const refused = attempts.some((t) => /http 40[13]|http 429|bot wall|thin page/.test(t));
    return { ok: false, items: [], attempts, error: attempts.join('; '), needs_manual: refused };
  } catch (e) {
    return { ok: false, items: [], error: String(e?.cause?.code ?? e?.message ?? e).slice(0, 200), needs_manual: false };
  }
}

// Does an item look like an AI-agent incident? Returns { score, matched }.
export function relevance(item, kw) {
  const text = ` ${item.title} ${item.summary ?? ''} `.toLowerCase();
  const hasAi = kw.ai.some((t) => new RegExp(`[^a-z0-9]${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z0-9]`).test(text));
  if (!hasAi) return { score: 0, matched: [] };
  let score = 0; const matched = [];
  for (const [term, w] of Object.entries(kw.incident)) if (text.includes(term)) { score += w; matched.push(term); }
  return { score, matched };
}

// Read one value from the local .env file (holds keys that must never be committed).
export function envValue(name) {
  if (process.env[name]) return process.env[name];
  const file = join(ROOT, '.env');
  if (!existsSync(file)) return null;
  for (const line of readFileSync(file, 'utf8').split('\n')) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim()); if (m && m[1] === name) return m[2].trim(); }
  return null;
}
