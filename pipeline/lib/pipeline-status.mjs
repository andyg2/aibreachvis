// Snapshot of the collection pipeline for the local-only Pipeline page:
// the watchlist and how each source last read, the triage queue, and case sources that
// could not be retrieved automatically. This file is never published.
import { join } from 'node:path';
import { P, loadSources, readJson } from './common.mjs';
import { STATE, loadWatchlist, manualPathFor } from './watch.mjs';

const rel = (p) => p.replace(/\\/g, '/').replace(/^.*\/data\//, 'data/');

export function pipelineStatus() {
  const watch = loadWatchlist();
  const state = readJson(STATE, { sources: {} }).sources;
  const inbox = readJson(P.inbox, []);
  const blocked = loadSources().filter((s) => s.case_ids.length).map((s) => ({ s, meta: readJson(join(P.raw, `${s.key}.meta.json`), null) })).filter(({ meta }) => meta && !meta.ok)
    .map(({ s, meta }) => ({ url: s.url, title: s.titles[0] ?? s.url, publisher: s.publisher, case_ids: s.case_ids, save_as: `data/manual/${s.key}.html`, tried: (meta.attempts ?? []).map((a) => `${a.method}: ${a.problem ?? a.error ?? 'ok'}`).join('; '), last_tried: meta.fetched_at?.slice(0, 10) ?? null }));
  return {
    generated_at: new Date().toISOString(),
    watch: watch.sources.map((src) => {
      const st = state[src.id] ?? {};
      return { id: src.id, name: src.name, group: src.group ?? 'Other', type: src.type, url: src.page_url ?? src.url ?? null, feed_url: src.page_url ? src.url : null, queries: src.queries ?? (src.query ? [src.query] : null), filter: src.filter, reviewed: src.reviewed !== false, disabled: !!src.disabled, note: src.note ?? null, added_on: src.added_on ?? null,
        last_run: st.last_run ?? null, ok: st.ok ?? null, method: st.method ?? null, items_listed: st.items_listed ?? null, candidates_last_run: st.candidates ?? null, error: st.error ?? null, needs_manual: !!st.needs_manual, save_as: st.needs_manual ? rel(manualPathFor(src)) : null, manual_saved_on: st.manual_saved_on ?? null };
    }),
    inbox: inbox.map(({ canonical, ...i }) => i),
    blocked_case_sources: blocked,
  };
}
