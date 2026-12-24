// Local-only page: how the collection is going and what needs a person.
// It reads data/pipeline.json, which is never published. While "npm run dev" is running it can
// also add a watch source, triage a candidate and run discovery through a local helper.
import { useEffect, useState } from 'react';
import { fmtDate } from '../lib/fields';

interface Watch { id: string; name: string; group: string; type: string; url: string | null; feed_url: string | null; queries: string[] | null; filter: string; reviewed: boolean; disabled: boolean; note: string | null; last_run: string | null; ok: boolean | null; method: string | null; items_listed: number | null; candidates_last_run: number | null; error: string | null; needs_manual: boolean; save_as: string | null }
interface Item { id: string; url: string; title?: string; published?: string | null; summary?: string | null; found_by?: string; found_on?: string; score?: number; matched?: string[]; discussion?: string; points?: number; status: string; note?: string | null; added_on?: string }
interface Blocked { url: string; title: string; publisher: string | null; case_ids: string[]; save_as: string; tried: string; last_tried: string | null }
export interface PipelineData { generated_at: string; watch: Watch[]; inbox: Item[]; blocked_case_sources: Blocked[] }

const LIVE = import.meta.env.DEV;
// The status file only ever exists on this machine, so the published site does not ask for it
// (asking produced a "not found" error on every visit).
const ON_THIS_MACHINE = LIVE || ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
export async function loadPipeline(): Promise<PipelineData | null> {
  if (!ON_THIS_MACHINE) return null;
  try {
    const r = await fetch(LIVE ? '/__pipeline' : 'data/pipeline.json');
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function post(action: string, body: unknown) {
  const r = await fetch(`/__pipeline/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
const Ext = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const OPEN = ['new', 'reading', 'watching', 'needs_manual'];
const STATUS_LABEL: Record<string, string> = { new: 'New', reading: 'Being read', watching: 'Watching', needs_manual: 'Needs a manual visit', case_added: 'Became a case', source_added: 'Added as a source', rejected: 'Not relevant' };

export function Pipeline() {
  const [data, setData] = useState<PipelineData | null>(null);
  const [busy, setBusy] = useState(''); const [msg, setMsg] = useState(''); const [log, setLog] = useState('');
  const [url, setUrl] = useState(''); const [name, setName] = useState(''); const [note, setNote] = useState('');
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { loadPipeline().then(setData); }, []);
  if (!data) return <div className="empty">No pipeline status found. Run <code>npm run data:compile</code> on this machine. This page is not part of the published site.</div>;

  const act = async (label: string, action: string, body: unknown, done: (j: any) => string) => {
    setBusy(label); setMsg(''); setLog('');
    try { const j = await post(action, body); if (j.status) setData(j.status); if (j.log) setLog(j.log); setMsg(done(j)); } catch (e) { setMsg(`Could not do that: ${e instanceof Error ? e.message : String(e)}`); }
    setBusy('');
  };
  const manualWatch = data.watch.filter((w) => w.needs_manual);
  const failed = data.watch.filter((w) => w.ok === false && !w.needs_manual);
  const unreviewed = data.watch.filter((w) => !w.reviewed);
  const queue = data.inbox.filter((i) => (showDone ? true : OPEN.includes(i.status))).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const groups = [...new Set(data.watch.map((w) => w.group))];
  const needs = manualWatch.length + data.blocked_case_sources.length + unreviewed.length;
  const cmd = (c: string) => <code className="cmd">{c}</code>;

  return (
    <div className="about" style={{ maxWidth: 1200 }}>
      <p className="lede">Where new reports are looked for, what turned up, and what needs you. This page exists only on this machine. Status as of {when(data.generated_at)}.{!LIVE && <> To add sources or triage from here, start {cmd('npm run dev')} and open the address it prints; otherwise use the commands shown.</>}</p>

      <section className="panel">
        <header className="panel-head"><div><h3>Needs you ({needs})</h3><p className="note">Automation is tried first (a plain request, then a real browser). Anything listed here could not be read that way. Open the link, save the page with Ctrl+S as "Web page, HTML only" to the path shown, then run the step again.</p></div></header>
        {needs === 0 && <p>Nothing right now.</p>}
        {manualWatch.length > 0 && <><h4>Watched pages that refused automated reading</h4>
          <ul className="sources">{manualWatch.map((w) => <li key={w.id}><Ext href={w.url ?? '#'}>{w.name}</Ext><div className="sub">Save as {cmd(w.save_as ?? '')} then run {cmd(`npm run data:discover -- --only=${w.id}`)}</div><div className="sub">What was tried: {w.error}</div></li>)}</ul></>}
        {data.blocked_case_sources.length > 0 && <><h4>Case sources that could not be retrieved</h4>
          <ul className="sources">{data.blocked_case_sources.map((b) => <li key={b.url}><Ext href={b.url}>{b.title}</Ext><div className="sub">{b.publisher} · used by {b.case_ids.map((id, i) => <span key={id}>{i ? ', ' : ''}<a href={`#/case/${id}`}>{id}</a></span>)}</div><div className="sub">Save as {cmd(b.save_as)} then run {cmd('npm run data:fetch')}</div><div className="sub">What was tried: {b.tried}</div></li>)}</ul></>}
        {unreviewed.length > 0 && <><h4>Sources added but not yet reviewed together</h4>
          <ul className="sources">{unreviewed.map((w) => <li key={w.id}><Ext href={w.url ?? '#'}>{w.name}</Ext><div className="sub">Read as a {w.type === 'rss' ? 'feed' : 'listing page'}{w.items_listed !== null ? `, ${w.items_listed} items listed last run` : ', not read yet'}. Ask the assistant to review it so the right links and filter are set.{w.note ? ` Note: ${w.note}` : ''}</div></li>)}</ul></>}
      </section>

      <section className="panel">
        <header className="panel-head"><div><h3>Add a place to watch</h3><p className="note">A blog, newsroom, listing page or feed. A first guess is made at how to read it; it then waits under "Needs you" until we review it together, and is included in every discovery run from then on.</p></div></header>
        <div className="controls">
          <label className="select" style={{ flex: 2, minWidth: 280 }}><span>Address</span><input className="search" style={{ width: '100%' }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.org/blog" /></label>
          <label className="select"><span>Name (optional)</span><input className="search" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="select" style={{ flex: 1, minWidth: 200 }}><span>Why it matters (optional)</span><input className="search" style={{ width: '100%' }} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {LIVE && <button className="ghost" disabled={!url || !!busy} onClick={() => act('add', 'add-source', { url, name, note }, (j) => { setUrl(''); setName(''); setNote(''); return `Added "${j.entry.name}". ${j.findings.join(' ')}`; })}>{busy === 'add' ? 'Checking the page...' : 'Add'}</button>}
        </div>
        {!LIVE && url && <p>Run: {cmd(`npm run data:watch -- "${url}"${name ? ` --name="${name}"` : ''}${note ? ` --note="${note}"` : ''}`)}</p>}
        {msg && <p><b>{msg}</b></p>}
      </section>

      <section className="panel">
        <header className="panel-head"><div><h3>Candidates ({data.inbox.filter((i) => OPEN.includes(i.status)).length} open)</h3><p className="note">Items found by discovery that mention both an AI system and an incident. Score is a rough keyword match, highest first. Each is read against the inclusion rules before anything is added to the corpus.</p></div>
          <div className="panel-tools"><button className="ghost" onClick={() => setShowDone(!showDone)}>{showDone ? 'Open only' : 'Show all'}</button>{LIVE && <button className="ghost" disabled={!!busy} onClick={() => act('discover', 'discover', {}, () => 'Discovery finished.')}>{busy === 'discover' ? 'Looking (takes a minute)...' : 'Run discovery now'}</button>}</div></header>
        {!queue.length ? <p>The queue is empty.</p> : (
          <div className="table-wrap" style={{ maxHeight: 620 }}>
            <table className="data">
              <thead><tr><th className="num">Score</th><th>Item</th><th>Found by</th><th>Published</th><th>Status</th>{LIVE && <th>Mark as</th>}</tr></thead>
              <tbody>{queue.map((i) => (
                <tr key={i.id}>
                  <td className="num">{i.score ?? ''}</td>
                  <td><Ext href={i.url}>{i.title || i.url}</Ext>{i.discussion && <> · <Ext href={i.discussion}>discussion ({i.points} points)</Ext></>}<div className="sub">{i.matched?.length ? `Matched: ${i.matched.join(', ')}` : ''}{i.note ? ` Note: ${i.note}` : ''}</div></td>
                  <td>{data.watch.find((w) => w.id === i.found_by)?.name ?? i.found_by ?? 'Added by hand'}</td>
                  <td className="nowrap">{i.published ? fmtDate(i.published) : ''}</td>
                  <td className="nowrap">{STATUS_LABEL[i.status] ?? i.status}</td>
                  {LIVE && <td className="nowrap">{['watching', 'rejected'].filter((s) => s !== i.status).map((s) => <button key={s} className="chip" style={{ marginRight: 4 }} disabled={!!busy} onClick={() => act(i.id, 'triage', { id: i.id, status: s }, () => '')}>{STATUS_LABEL[s]}</button>)}</td>}
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
        {log && <pre className="log">{log}</pre>}
      </section>

      <section className="panel">
        <header className="panel-head"><div><h3>Watchlist ({data.watch.length} places)</h3><p className="note">Checked by {cmd('npm run data:discover')}. "Listed" is how many items the page or feed showed on the last run; "queued" is how many of those were new and relevant.{failed.length ? ` ${failed.length} failed for a passing reason such as a timeout and will be retried next run.` : ''}</p></div></header>
        {groups.map((g) => (
          <div key={g}><h4>{g}</h4>
            <table className="data"><thead><tr><th>Source</th><th>Read as</th><th>Takes</th><th>Last run</th><th>Result</th><th className="num">Listed</th><th className="num">Queued</th></tr></thead>
              <tbody>{data.watch.filter((w) => w.group === g).map((w) => (
                <tr key={w.id}>
                  <td>{w.url ? <Ext href={w.url}>{w.name}</Ext> : w.name}{w.queries && <div className="sub">Searches: {w.queries.join('; ')}</div>}</td>
                  <td>{{ rss: 'Feed', page: 'Listing page', hn: 'Search', arxiv: 'Search' }[w.type] ?? w.type}</td>
                  <td>{w.filter === 'all' ? 'Every new item' : 'Keyword matches'}</td>
                  <td className="nowrap">{w.last_run ? when(w.last_run) : 'Never'}</td>
                  <td>{w.ok === null ? 'Not run yet' : w.ok ? `Read (${w.method})` : w.needs_manual ? 'Needs a manual visit' : `Failed: ${w.error}`}</td>
                  <td className="num">{w.items_listed ?? ''}</td><td className="num">{w.candidates_last_run ?? ''}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
    </div>
  );
}
