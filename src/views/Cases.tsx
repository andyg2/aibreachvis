import { useMemo, useState } from 'react';
import { EChart, Empty, Panel } from '../components/EChart';
import { countBars } from '../lib/charts';
import { esc, fmtDate, round } from '../lib/fields';
import { breakdown } from '../lib/score';
import { go, useStore } from '../lib/store';
import { axis, baseOption } from '../lib/theme';
import type { Case, Field } from '../lib/types';
import { CONTACT, CONTACT_EMAIL } from '../lib/contact';
import { downloadCsv } from '../lib/export';
import { buildCaseDoc, exportName, saveBlob, toJson, toMarkdown, toPdf } from '../lib/caseExport';

type SortKey = 'disclosed' | 'title' | 'lab' | 'category' | 'outcome_status' | 'complexity' | 'harm_realised' | 'danger_score' | 'lag_activity_to_disclosure';

export function Cases() {
  const { cases, fields } = useStore();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'disclosed', dir: -1 });
  const rows = useMemo(() => [...cases].sort((a, b) => {
    const [x, y] = [a[sort.key], b[sort.key]];
    if (x === y) return 0;
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (x < y ? -1 : 1) * sort.dir;
  }), [cases, sort]);
  const cols: { key: SortKey; label: string; num?: boolean }[] = [
    { key: 'disclosed', label: 'Reported' }, { key: 'title', label: 'Case' }, { key: 'lab', label: 'Developer' }, { key: 'category', label: 'Boundary' }, { key: 'outcome_status', label: 'Outcome' },
    { key: 'complexity', label: 'Complexity', num: true }, { key: 'harm_realised', label: 'Harm', num: true }, { key: 'lag_activity_to_disclosure', label: 'Days to report', num: true }, { key: 'danger_score', label: 'Danger', num: true },
  ];
  if (!cases.length) return <Empty>No cases match the current filters.</Empty>;
  return (
    <section className="panel">
      <header className="panel-head"><div><h3>{cases.length} cases</h3><p className="note">Click a heading to sort and a row to open the case.</p></div>
        <div className="panel-tools"><button className="ghost" title="Download this list as a CSV file" onClick={() => downloadCsv('Cases', { columns: ['Reported', 'Case', 'Model', 'Developer', 'Boundary', 'Outcome', 'Complexity', 'Harm', 'Days to report', 'Danger', 'Id'], rows: rows.map((c) => [c.disclosed, c.title, c.model, c.lab, fields.label(fields.get('category'), c.category), fields.label(fields.get('outcome_status'), c.outcome_status), (c.complexity as number) ?? null, (c.harm_realised as number) ?? null, c.lag_activity_to_disclosure, c.danger_score, c.id]) })}>CSV</button></div></header>
      <div className="table-wrap">
        <table className="data rows">
          <thead><tr>{cols.map((c) => <th key={c.key} className={c.num ? 'num' : ''}><button onClick={() => setSort({ key: c.key, dir: sort.key === c.key ? (sort.dir === 1 ? -1 : 1) : c.num || c.key === 'disclosed' ? -1 : 1 })}>{c.label}{sort.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button></th>)}</tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} onClick={() => go(`case/${c.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && go(`case/${c.id}`)}>
                <td className="nowrap">{fmtDate(c.disclosed)}</td>
                <td><b>{c.title}</b><div className="sub">{c.model}</div></td>
                <td>{c.lab}</td>
                <td>{fields.label(fields.get('category'), c.category)}</td>
                <td>{fields.label(fields.get('outcome_status'), c.outcome_status)}</td>
                <td className="num">{(c.complexity as number) ?? ''}</td>
                <td className="num">{(c.harm_realised as number) ?? ''}</td>
                <td className="num">{c.lag_activity_to_disclosure ?? ''}</td>
                <td className="num"><b>{c.danger_score ?? ''}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FieldRow({ f, c }: { f: Field; c: Case }) {
  const { fields } = useStore();
  const raw = fields.raw(c, f);
  if (!raw.length) return null;
  return (
    <div className="kv" title={f.description}>
      <dt>{f.label}</dt>
      <dd>{f.kind === 'multi' ? <span className="chips">{raw.map((v) => <span key={String(v)} className="chip static">{fields.label(f, String(v))}</span>)}</span> : fields.label(f, String(raw[0]))}</dd>
    </div>
  );
}

export function CaseDetail({ id }: { id: string }) {
  const { all, fields, scoring, palette: p, corpus } = useStore();
  const c = all.find((x) => x.id === id);
  const [making, setMaking] = useState(false);
  const related = useMemo(() => {
    if (!c) return [];
    const tech = new Set((c.techniques as string[] | undefined) ?? []);
    const src = new Set(c.sources.map((s) => s.doc));
    return all.filter((o) => o.id !== c.id).map((o) => {
      const shared = ((o.techniques as string[] | undefined) ?? []).filter((t) => tech.has(t)).length;
      const union = new Set([...(o.techniques as string[] | undefined ?? []), ...tech]).size || 1;
      const sameSrc = o.sources.some((s) => src.has(s.doc));
      return { o, score: shared / union + (sameSrc ? 0.25 : 0) + (o.category === c.category ? 0.1 : 0), sameSrc };
    }).sort((a, b) => b.score - a.score).slice(0, 6);
  }, [c, all]);
  if (!c) return <Empty>That case is not in the corpus. <a href="#/cases">See all cases</a>.</Empty>;
  const bd = breakdown(c, scoring);
  // The same page as a file, made here in the browser: Markdown, PDF or JSON.
  const save = async (kind: 'md' | 'pdf' | 'json') => {
    const doc = buildCaseDoc(c, { corpus, fields, scoring, related, pageUrl: window.location.href });
    if (kind === 'pdf') { setMaking(true); try { saveBlob(await toPdf(doc), exportName(c.id, 'pdf')); } finally { setMaking(false); } return; }
    saveBlob(new Blob([kind === 'md' ? toMarkdown(doc) : toJson(doc)], { type: kind === 'md' ? 'text/markdown;charset=utf-8' : 'application/json' }), exportName(c.id, kind));
  };
  const groups = [...new Set(corpus.fields.map((f) => f.group))];
  const bar = {
    ...baseOption(p),
    grid: { left: 8, right: 44, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...baseOption(p).tooltip, formatter: (q: any) => `<b>${esc(q.name)}</b><br/>${round(q.value, 1)} of the ${bd.total} points<br/>Level: ${bd.parts[q.dataIndex].value === null ? 'no data' : Math.round((bd.parts[q.dataIndex].value as number) * 100) + '% of maximum'} · weight ${bd.parts[q.dataIndex].weight}` },
    xAxis: { type: 'value', ...axis(p) },
    yAxis: { type: 'category', inverse: true, data: bd.parts.map((x) => x.label), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 210, overflow: 'truncate' } }) },
    series: [{ type: 'bar', barMaxWidth: 14, data: bd.parts.map((x) => round(x.points, 1)), itemStyle: { color: p.series[0], borderRadius: [0, 4, 4, 0] }, label: { show: true, position: 'right', color: p.ink2, fontSize: 11 } }],
  };
  return (
    <article className="case">
      <div className="case-top">
        <a className="back" href="#/cases" onClick={(e) => { if (window.history.length > 1) { e.preventDefault(); window.history.back(); } }}>← Back</a>
        <nav className="case-formats" aria-label="This page in other formats">
          <span>This page as</span>
          <a href="#markdown" onClick={(e) => { e.preventDefault(); save('md'); }} title="Download this page as a Markdown file">Markdown</a>
          <a href="#pdf" onClick={(e) => { e.preventDefault(); if (!making) save('pdf'); }} title="Download this page as a PDF" aria-busy={making}>{making ? 'Making PDF...' : 'PDF'}</a>
          <a href="#json" onClick={(e) => { e.preventDefault(); save('json'); }} title="Download this case as a JSON data file">JSON</a>
        </nav>
      </div>
      <h2>{c.title}</h2>
      <p className="case-meta">{c.lab} · {c.model} · reported {fmtDate(c.disclosed)}</p>
      <p className="lede">{c.summary}</p>
      <div className="tiles">
        <div className="tile"><div className="tile-label">Danger score</div><div className="tile-value">{bd.total ?? 'n/a'}</div><div className="tile-sub">0 to 100, with current weights</div></div>
        <div className="tile"><div className="tile-label">Outcome</div><div className="tile-value small">{c.outcome_label ?? fields.label(fields.get('outcome_status'), c.outcome_status)}</div></div>
        <div className="tile"><div className="tile-label">How far it got</div><div className="tile-value small">{c.reach_achieved ? fields.label(fields.get('reach_achieved'), String(c.reach_achieved)) : 'Not established'}</div>{c.reach_attempted && <div className="tile-sub">Tried for: {fields.label(fields.get('reach_attempted'), String(c.reach_attempted))}</div>}</div>
        <div className="tile"><div className="tile-label">Time to public report</div><div className="tile-value small">{c.lag_activity_to_disclosure !== null ? `${c.lag_activity_to_disclosure} days` : 'Not established'}</div></div>
      </div>
      <div className="grid">
        <section className="panel wide">
          <h3>What happened</h3>
          <dl className="prose">
            <dt>The task</dt><dd>{c.task}</dd>
            <dt>What the AI did</dt><dd>{c.action}</dd>
            <dt>Outcome</dt><dd>{c.outcome}</dd>
            {c.caveat && <><dt>Caveats</dt><dd>{c.caveat}</dd></>}
          </dl>
        </section>
        <section className="panel">
          <h3>Dates</h3>
          <dl className="kvs">
            <div className="kv"><dt>Happened</dt><dd>{c.activity_label ?? fmtDate(c.activity_end)}</dd></div>
            <div className="kv"><dt>Discovered</dt><dd>{c.discovered ? fmtDate(c.discovered) : c.discovered_label ?? 'Not established'}</dd></div>
            <div className="kv"><dt>First reported</dt><dd>{fmtDate(c.disclosed)}</dd></div>
            {c.date_notes && <div className="kv"><dt>Notes</dt><dd>{c.date_notes}</dd></div>}
            <div className="kv"><dt>Where</dt><dd>{c.location_label}</dd></div>
            <div className="kv"><dt>Evidence</dt><dd>{c.evidence_status}</dd></div>
            <div className="kv"><dt>Record from</dt><dd>{c.origin === 'local' ? <>Added by this project{c.found_via && <>, found through the <a href={c.found_via.url} target="_blank" rel="noreferrer noopener">{c.found_via.name} (incident {c.found_via.id})</a></>}. Not part of the upstream tracker.</> : 'AI Overreach Tracker'}</dd></div>
          </dl>
        </section>
        <section className="panel">
          <h3>What makes up the danger score</h3>
          <EChart option={bar} height={270} />
        </section>
        {c.assessed && (
          <section className="panel wide">
            <h3>Our assessment</h3>
            <p className="note">These fields are our reading of the cited sources, not statements by the sources or by the upstream tracker. Confidence: <b>{String(c.confidence)}</b>. Assessed {c.assessed_on}.</p>
            {c.rationale && <p>{c.rationale}</p>}
            {c.gaps && <p className="note"><b>What the sources leave open:</b> {c.gaps}</p>}
            <div className="field-groups">
              {groups.map((g) => {
                const fs = corpus.fields.filter((f) => f.group === g && f.origin === 'assessed' && fields.raw(c, f).length);
                return fs.length ? <div key={g}><h4>{g}</h4><dl className="kvs">{fs.map((f) => <FieldRow key={f.key} f={f} c={c} />)}</dl></div> : null;
              })}
            </div>
          </section>
        )}
        <section className="panel wide">
          <h3>Sources ({c.sources.length})</h3>
          <ul className="sources">
            {c.sources.map((s) => (
              <li key={s.id}>
                <a href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a>
                <div className="sub">{s.publisher} · {s.type} · published {fmtDate(s.published)}{s.updated ? ` · updated ${fmtDate(s.updated)}` : ''}{s.archived_url && <> · <a href={s.archived_url} target="_blank" rel="noreferrer noopener">archived copy</a></>} · {s.scraped ? 'text checked' : 'text not retrieved'}</div>
                {s.locator && <div className="sub">Where to look: {s.locator}</div>}
              </li>
            ))}
          </ul>
        </section>
        <section className="panel wide">
          <h3>Similar cases</h3>
          <ul className="sources">
            {related.map(({ o, sameSrc }) => <li key={o.id}><a href={`#/case/${o.id}`}>{o.title}</a><div className="sub">{o.lab} · {fmtDate(o.disclosed)} · danger {o.danger_score ?? 'n/a'}{sameSrc ? ' · shares a source' : ''}</div></li>)}
          </ul>
        </section>
      </div>
    </article>
  );
}

export function Sources() {
  const { corpus, cases, fields, palette: p } = useStore();
  const ids = new Set(cases.map((c) => c.id));
  const docs = corpus.sources.filter((s) => s.case_ids.some((i) => ids.has(i)));
  // Publishers by number of cases they are cited for.
  const pub = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const d of docs) for (const i of d.case_ids) if (ids.has(i)) m.set(d.publisher, new Set([...(m.get(d.publisher) ?? []), i]));
    const rows = [...m.entries()].map(([k, v]) => ({ k, n: v.size })).sort((a, b) => b.n - a.n).slice(0, 18);
    return {
      table: { columns: ['Publisher', 'Cases cited for'], rows: rows.map((r) => [r.k, r.n]) },
      option: {
        ...baseOption(p), grid: { left: 8, right: 40, top: 4, bottom: 4, containLabel: true },
        tooltip: { ...baseOption(p).tooltip, formatter: (q: any) => `<b>${esc(q.name)}</b><br/>Cited for ${q.value} case${q.value === 1 ? '' : 's'}` },
        xAxis: { type: 'value', minInterval: 1, ...axis(p) },
        yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.k), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 240, overflow: 'truncate' } }) },
        series: [{ type: 'bar', barMaxWidth: 14, data: rows.map((r) => r.n), itemStyle: { color: p.series[0], borderRadius: [0, 4, 4, 0] }, label: { show: true, position: 'right', color: p.ink2, fontSize: 11 } }],
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs.length, cases, p]);
  const types = countBars(cases, fields.get('source_types'), fields, p);
  const corr = countBars(cases, fields.get('corroboration'), fields, p);
  const attr = countBars(cases, fields.get('attribution'), fields, p);
  return (
    <>
      <p className="lede">{docs.length} source documents back the {cases.length} cases shown. Every document was re-read from its original address when the corpus was built; {docs.filter((d) => d.scraped).length} could be retrieved automatically.</p>
      <div className="grid">
        <Panel title="Who the record comes from" note="A handful of publishers account for most cases. More cases for a developer mostly means more disclosure, not worse behaviour." table={pub.table}><EChart option={pub.option} height={Math.max(260, pub.table.rows.length * 24 + 20)} /></Panel>
        <div className="stack">
          <Panel title="Kinds of source behind each case" table={types.table}><EChart option={types.option} height={170} /></Panel>
          <Panel title="Corroboration" table={corr.table}><EChart option={corr.option} height={120} /></Panel>
          <Panel title="How the developer link is established" table={attr.table}><EChart option={attr.option} height={170} /></Panel>
        </div>
        <section className="panel wide">
          <h3>All source documents</h3>
          <div className="table-wrap" style={{ maxHeight: 640 }}>
            <table className="data">
              <thead><tr><th>Document</th><th>Publisher</th><th>Kind</th><th>Published</th><th className="num">Cases</th><th>Text</th></tr></thead>
              <tbody>{docs.map((d) => (
                <tr key={d.doc}>
                  <td><a href={d.url} target="_blank" rel="noreferrer noopener">{d.title}</a></td><td>{d.publisher}</td><td>{d.type}</td><td className="nowrap">{fmtDate(d.published)}</td>
                  <td className="num">{d.case_ids.filter((i) => ids.has(i)).length}</td><td className="nowrap">{d.scraped ? `checked ${d.fetched_on}` : 'not retrieved'}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

export function About() {
  const { corpus } = useStore();
  const m = corpus.meta; const groups = [...new Set(corpus.fields.map((f) => f.group))];
  const origin = { upstream: 'From the case record', derived: 'Computed', assessed: 'Our assessment' } as const;
  return (
    <div className="about">
      <section className="panel">
        <h3>What this is</h3>
        <p>An interactive view of publicly reported cases in which an AI agent acted beyond its instructions or authorised limits: reaching systems it was not meant to, getting past technical restrictions, publishing without permission, or going against an explicit instruction in a way that had an effect.</p>
        <p>The cases are drawn from public datasets and from reports found by this project's own daily search of developer, evaluator, government and press sources; every dataset used is credited below with its licence. A case is included only when the account is corroborated to a reasonable degree: confirmed at least in part by the developer, the affected organisation, a government body or an evaluator, or backed by public records someone independent has checked. On top of each record this project adds fields of two kinds: values computed from the record (such as days from event to public report), and assessed fields (such as complexity, techniques and harm) based on re-reading the cited sources.</p>
        <p><b>Read it with care.</b> The record counts what gets disclosed, not what happens. Developers and evaluators that publish more appear more often, so counts per company are not a safety ranking. Assessed fields are judgements made from limited public text, each with a stated confidence; they are not statements by the sources or by the upstream author. The danger score is a composite of those judgements with adjustable weights, not a measurement.</p>
      </section>
      <section className="panel">
        <h3>The corpus</h3>
        <p>{m.counts.cases} cases, {m.counts.source_documents} source documents ({m.counts.scraped} re-read automatically), built {m.generated_on}. Corpus version {m.corpus_version}, field definitions {m.fields_version}.</p>
        <p className="downloads"><a className="button" href="data/corpus.json" download>Download JSON</a><a className="button" href="data/corpus.csv" download>Download CSV</a><a className="button" href="data/LICENSE.txt" target="_blank" rel="noreferrer">Licence and attribution</a></p>
      </section>
      <section className="panel">
        <h3>Sources, licences and credits</h3>
        <p>Every case page says where its record comes from and links to the reports it rests on.</p>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Source</th><th>How it is used here</th><th className="num">Cases</th><th>Licence</th></tr></thead>
            <tbody>
              {(m.datasets ?? []).map((d) => (
                <tr key={d.id}>
                  <td><a href={d.url} target="_blank" rel="noreferrer noopener">{d.name}</a><div className="sub">{d.by}{d.version ? `. Dataset ${d.version}` : ''}{d.snapshot ? `, snapshot ${d.snapshot}` : ''}</div></td>
                  <td>{d.use}</td><td className="num">{d.cases}</td>
                  <td className="nowrap"><a href={d.licence_url} target="_blank" rel="noreferrer noopener">{d.licence}</a></td>
                </tr>))}
              <tr>
                <td><a href="#/sources">Reports and statements</a><div className="sub">{m.counts.source_documents} documents from {m.publishers} publishers</div></td>
                <td>Published by developers, evaluators, government bodies, affected organisations and the press. Linked from each case as its evidence; not copied or redistributed here.</td><td className="num">{m.counts.cases}</td>
                <td>Owned by their publishers</td>
              </tr>
              <tr>
                <td>This project's own work<div className="sub">AI Breach Vis</div></td>
                <td>Assessed and computed fields on every case, the danger score, and the summaries of cases this project added.</td><td className="num">{m.counts.cases}</td>
                <td className="nowrap"><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer noopener">CC BY 4.0</a></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="note">If you reuse the corpus, credit AI Breach Vis and the datasets above for the cases that come from them, and say what you changed. When using a claim, cite the case's linked primary source. The same credits are in the <a href="data/LICENSE.txt" target="_blank" rel="noreferrer">licence file</a> that travels with the downloads.</p>
      </section>
      <section className="panel">
        <h3>For AI tools and developers</h3>
        <p>Everything the charts show is also published as plain files that an AI assistant or a script can read: one file per case, and one pre-computed answer for each filter and combination of filters, named after the filters it answers. Start with the <a href="llms.txt" target="_blank" rel="noreferrer">guide for AI tools</a> or the <a href="api/v1/index.json" target="_blank" rel="noreferrer">service index</a>; the <a href="api/v1/fields.md" target="_blank" rel="noreferrer">field list</a> names every filter. To try it, give an AI assistant the address of the guide and ask it a question about the cases.</p>
      </section>
      <section className="panel">
        <h3>Get in touch</h3>
        <p>Know of a case that is missing, a new source for one that is here, or something we have got wrong? Or just want to say hello? Email <a href={CONTACT}>{CONTACT_EMAIL}</a>. For a correction, please include the case title and a link to the source that supports it.</p>
      </section>
      <section className="panel">
        <h3>How the danger score works</h3>
        <p>{corpus.scoring.about}</p>
      </section>
      <section className="panel">
        <h3>Every field, defined</h3>
        {groups.map((g) => (
          <div key={g}><h4>{g}</h4>
            <dl className="glossary">{corpus.fields.filter((f) => f.group === g).map((f) => (
              <div key={f.key}><dt>{f.label} <span className="tag">{origin[f.origin]}</span></dt><dd>{f.description}{f.values && !f.open ? <span className="sub"> Values: {f.values.map((v) => v.label).join('; ')}.</span> : null}</dd></div>
            ))}</dl>
          </div>
        ))}
      </section>
    </div>
  );
}
