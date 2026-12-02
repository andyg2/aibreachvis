import { DataFileLink } from './lib/apiLink';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NONE } from './lib/fields';
import { StoreProvider, useRoute, useStore } from './lib/store';
import type { Corpus, Field } from './lib/types';
import { CaseDetail, Cases, About, Sources } from './views/Cases';
import { Complexity, Danger } from './views/Danger';
import { Explore, Overview, Speed, Trends } from './views/Overview';
import { Space } from './views/Space';
import { Pipeline, loadPipeline } from './views/Pipeline';

import { CONTACT } from './lib/contact';

const NAV = [
  ['overview', 'Overview'], ['trends', 'Trends'], ['complexity', 'Complexity'], ['danger', 'Danger'], ['speed', 'Speed of reporting'],
  ['explore', 'Compare'], ['3d', '3D'], ['cases', 'Cases'], ['sources', 'Sources'], ['about', 'About'],
] as const;

function FilterMenu({ f }: { f: Field }) {
  const { all, fields, filters, toggle } = useStore();
  const ref = useRef<HTMLDetailsElement>(null);
  const sel = filters.sel[f.key] ?? [];
  const opts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of all) for (const v of fields.values(c, f)) counts.set(v, (counts.get(v) ?? 0) + 1);
    return fields.sort(f, [...counts.keys()]).filter((v) => v !== NONE).map((v) => ({ v, label: fields.label(f, v), n: counts.get(v) ?? 0 }));
  }, [all, f, fields]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  return (
    <details className={`menu${sel.length ? ' on' : ''}`} ref={ref}>
      <summary>{f.label}{sel.length ? ` (${sel.length})` : ''}</summary>
      <div className="menu-list">
        {opts.map((o) => (
          <label key={o.v}><input type="checkbox" checked={sel.includes(o.v)} onChange={() => toggle(f.key, o.v)} /><span>{o.label}</span><em>{o.n}</em></label>
        ))}
      </div>
    </details>
  );
}

function FilterBar() {
  const { fields, filters, setFilters, toggle, clear, cases, all } = useStore();
  const quick = ['developers', 'category', 'outcome_status', 'setting', 'techniques', 'harm_realised'];
  const [extra, setExtra] = useState<string[]>([]);
  const shown = [...new Set([...quick, ...extra, ...Object.keys(filters.sel)])];
  const rest = fields.dimensions().filter((f) => !shown.includes(f.key));
  const active = Object.entries(filters.sel).flatMap(([k, vs]) => vs.map((v) => ({ k, v })));
  const dirty = active.length > 0 || filters.q || filters.from || filters.to;
  return (
    <div className="filters">
      <div className="filter-row">
        <input className="search" type="search" placeholder="Search cases" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} aria-label="Search cases" />
        {shown.map((k) => <FilterMenu key={k} f={fields.get(k)} />)}
        {rest.length > 0 && (
          <select className="more" value="" onChange={(e) => e.target.value && setExtra([...extra, e.target.value])} aria-label="Add a filter">
            <option value="">+ More filters</option>
            {rest.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        )}
        <label className="date">Reported from <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} /></label>
        <label className="date">to <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} /></label>
      </div>
      {dirty && (
        <div className="filter-row active">
          <b>{cases.length} of {all.length} cases</b>
          {active.map(({ k, v }) => <button key={k + v} className="chip" onClick={() => toggle(k, v)} title="Remove this filter">{fields.get(k).label}: {fields.label(fields.get(k), v)} ×</button>)}
          <DataFileLink filters={filters} count={cases.length} />
          <button className="ghost" onClick={clear}>Clear all</button>
        </div>
      )}
    </div>
  );
}

function Shell() {
  const route = useRoute();
  const { mode, setMode, corpus } = useStore();
  const isCase = route.path === 'case' && route.arg;
  // The Pipeline page only appears where its status file exists, which is never on the published site.
  const [hasPipeline, setHasPipeline] = useState(false);
  useEffect(() => { loadPipeline().then((d) => setHasPipeline(!!d)); }, []);
  const view = isCase ? <CaseDetail id={route.arg as string} /> : {
    overview: <Overview />, trends: <Trends />, complexity: <Complexity />, danger: <Danger />, speed: <Speed />,
    explore: <Explore />, '3d': <Space />, cases: <Cases />, sources: <Sources />, about: <About />, pipeline: <Pipeline />,
  }[route.path] ?? <Overview />;
  const m = corpus.meta;
  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="#/overview"><b>AI Breach Vis</b><span>Reported cases of AI acting beyond its limits</span></a>
        <nav>{NAV.map(([path, label]) => <a key={path} href={`#/${path}`} className={(route.path === path || (path === 'cases' && isCase)) ? 'on' : ''}>{label}</a>)}{hasPipeline && <a href="#/pipeline" className={route.path === 'pipeline' ? 'on' : ''} title="Only on this machine">Pipeline</a>}</nav>
        <button className="ghost" onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')} aria-label="Switch between light and dark">{mode === 'dark' ? 'Light' : 'Dark'}</button>
      </header>
      {!isCase && !['about', 'pipeline'].includes(route.path) && <FilterBar />}
      <main>{view}</main>
      <footer>
        {m.counts.cases} cases drawn from {(m.datasets ?? []).length} datasets and {m.counts.source_documents} reports by {m.publishers} publishers, with assessed and computed fields added by this project. <a href="#/about">Sources, licences and credits</a>. <a href="llms.txt">For AI tools</a>. Built {m.generated_on}. New information, a correction, or just hello: <a href={CONTACT}>get in touch</a>.
      </footer>
    </div>
  );
}

export default function App() {
  const [corpus, setCorpus] = useState<Corpus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(`data/corpus.json?v=${__BUILD_ID__}`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(setCorpus).catch((e) => setError(String(e.message ?? e)));
  }, []);
  if (error) return <div className="empty">The data could not be loaded ({error}). Try reloading the page.</div>;
  if (!corpus) return <div className="empty">Loading the corpus...</div>;
  return <StoreProvider corpus={corpus}><Shell /></StoreProvider>;
}
