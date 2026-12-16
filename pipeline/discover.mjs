// Look for new reports in every place on the watchlist and queue candidates in the inbox.
// Automation first (HTTP, then a real browser). A source that cannot be read automatically is
// flagged "needs a manual visit"; it is listed on the local Pipeline page with a link.
// Usage: node pipeline/discover.mjs [--only=<source id>] [--days=45] [--dry]
import { P, loadCases, parseArgs, pool, readJson, writeJson, urlKey, canonicalUrl } from './lib/common.mjs';
import { closeBrowser } from './lib/net.mjs';
import { STATE, loadWatchlist, manualPathFor, readSource, relevance } from './lib/watch.mjs';

const { flags } = parseArgs();
const watch = loadWatchlist();
const state = readJson(STATE, { sources: {} });
const inbox = readJson(P.inbox, []);
const today = new Date().toISOString().slice(0, 10);
const FIRST_RUN_DAYS = Number(flags.days ?? 45); // how far back a source is read the first time
const FIRST_RUN_CAP = 12; // undated listing pages: only the newest few on first sight

const knownCaseSources = new Set(loadCases().flatMap((c) => (c.sources ?? []).map((s) => urlKey(s.url))));
const inboxKeys = new Set(inbox.map((s) => urlKey(s.url)));

let sources = watch.sources.filter((s) => !s.disabled);
if (typeof flags.only === 'string') sources = sources.filter((s) => s.id.includes(flags.only));
const added = []; const report = [];

await pool(sources, 4, async (src) => {
  const st = state.sources[src.id] ?? { seen: [] };
  const first = !st.last_ok;
  const sinceTs = first ? Date.now() - FIRST_RUN_DAYS * 864e5 : Date.parse(st.last_ok) - (src.lookback_days ?? 3) * 864e5;
  const res = await readSource(src, { sinceTs });
  const seen = new Set(st.seen ?? []);
  let fresh = 0; let kept = 0;
  if (res.ok) {
    let undated = 0;
    for (const item of res.items) {
      const key = urlKey(item.url);
      if (seen.has(key)) continue;
      seen.add(key); fresh++;
      if (knownCaseSources.has(key) || inboxKeys.has(key)) continue;
      if (item.published && Date.parse(item.published) < sinceTs) continue;
      if (!item.published && first && ++undated > FIRST_RUN_CAP) continue;
      const rel = relevance(item, watch.keywords);
      if (src.filter !== 'all' && rel.score < (src.min_score ?? watch.keywords.threshold)) continue;
      inboxKeys.add(key); kept++;
      added.push({ id: `inbox-${key.slice(-8)}`, url: item.url, canonical: canonicalUrl(item.url), title: item.title, published: item.published ?? null, summary: item.summary || null, found_by: src.id, found_on: today, score: rel.score, matched: rel.matched, ...(item.extra ?? {}), added_on: today, status: 'new', note: null });
    }
  }
  state.sources[src.id] = {
    last_run: new Date().toISOString(), last_ok: res.ok ? new Date().toISOString() : st.last_ok ?? null,
    ok: res.ok, method: res.method ?? null, items_listed: res.items.length, new_items: fresh, candidates: kept,
    error: res.ok ? null : res.error, needs_manual: !!res.needs_manual,
    manual_path: res.needs_manual ? manualPathFor(src).replace(/\\/g, '/').replace(/^.*\/data\//, 'data/') : null,
    manual_saved_on: res.manual_saved_on ?? null,
    seen: [...seen].slice(-3000),
  };
  report.push({ id: src.id, ...state.sources[src.id], seen: undefined });
});
await closeBrowser();

for (const r of report.sort((a, b) => a.id.localeCompare(b.id))) {
  const tag = r.ok ? (r.method ?? '').padEnd(7) : r.needs_manual ? 'MANUAL ' : 'FAILED ';
  console.log(`${tag} ${r.id.padEnd(30)} ${String(r.items_listed).padStart(4)} listed ${String(r.new_items).padStart(4)} unseen ${String(r.candidates).padStart(3)} queued${r.ok ? '' : `  <- ${r.error}`}`);
}
console.log(`\n${added.length} new candidate${added.length === 1 ? '' : 's'} for triage:`);
for (const a of added.sort((x, y) => y.score - x.score)) console.log(`  [${String(a.score).padStart(2)}] ${a.published ?? '          '}  ${a.found_by.padEnd(26)} ${a.title.slice(0, 90)}\n       ${a.url}${a.discussion ? `\n       discussion: ${a.discussion} (${a.points} points)` : ''}`);
const manual = report.filter((r) => r.needs_manual);
if (manual.length) console.log(`\nNeeds a manual visit (${manual.length}). Open the page, save it to the path shown, and run this again:\n` + manual.map((r) => `  ${watch.sources.find((s) => s.id === r.id).url}\n    -> ${r.manual_path}`).join('\n'));
if (flags.dry) { console.log('\nDry run: nothing saved.'); process.exit(0); }
writeJson(STATE, state);
writeJson(P.inbox, [...inbox, ...added]);
console.log(`\nInbox: ${inbox.length + added.length} items, ${[...inbox, ...added].filter((i) => i.status === 'new').length} awaiting triage. See them with: node pipeline/inbox.mjs`);
