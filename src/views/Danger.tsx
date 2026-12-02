import { useMemo, useState } from 'react';
import { EChart, Empty, Panel, Select } from '../components/EChart';
import { caseTip, countBars, heat, metricOverTime, strip } from '../lib/charts';
import { esc, mean, round } from '../lib/fields';
import { breakdown } from '../lib/score';
import { go, useStore } from '../lib/store';
import { axis, baseOption } from '../lib/theme';
import type { Case } from '../lib/types';
import { measureLabel, useDimOptions, useGetter } from './Overview';

const openCase = (p: any) => { const id = p?.data?.id ?? p?.data?.c?.id; if (id) go(`case/${id}`); };

function Weights() {
  const { scoring, setScoring, resetScoring, scoringChanged, fields } = useStore();
  const cat = fields.get('category');
  return (
    <section className="panel weights">
      <header className="panel-head"><div><h3>Danger score weights</h3><p className="note">The score is a weighted average of the parts below (0 to 100). Move a slider to say how much each part matters; every chart on the site updates. Set one to 0 to leave it out.</p></div>
        <div className="panel-tools">{scoringChanged && <button className="ghost" onClick={resetScoring}>Reset to defaults</button>}</div></header>
      <div className="sliders">
        {scoring.components.map((comp, i) => (
          <label key={comp.key} className="slider">
            <span>{comp.label}</span>
            <input type="range" min={0} max={5} step={0.5} value={comp.weight} onChange={(e) => setScoring({ ...scoring, components: scoring.components.map((c, j) => (j === i ? { ...c, weight: Number(e.target.value) } : c)) })} />
            <b>{comp.weight}</b>
          </label>
        ))}
      </div>
      <h4>Multiplier by boundary type</h4>
      <p className="note">Use these to say some kinds of event are inherently more dangerous than others. 1 means no adjustment.</p>
      <div className="sliders">
        {cat.values!.map((v) => (
          <label key={String(v.v)} className="slider">
            <span>{v.label}</span>
            <input type="range" min={0.5} max={1.5} step={0.05} value={scoring.category_multipliers[String(v.v)] ?? 1} onChange={(e) => setScoring({ ...scoring, category_multipliers: { ...scoring.category_multipliers, [String(v.v)]: Number(e.target.value) } })} />
            <b>{(scoring.category_multipliers[String(v.v)] ?? 1).toFixed(2)}</b>
          </label>
        ))}
      </div>
    </section>
  );
}

export function Danger() {
  const { cases, fields, palette: p, scoring } = useStore();
  const { dims } = useDimOptions();
  const [by, setBy] = useState('category');
  const get = useGetter('danger_score');
  const scored = useMemo(() => cases.filter((c) => c.danger_score !== null).sort((a, b) => (b.danger_score as number) - (a.danger_score as number)), [cases]);
  // Top cases, with the score split into what contributes to it.
  const top = useMemo(() => {
    const rows = scored.slice(0, 20);
    const parts = rows.map((c) => breakdown(c, scoring));
    return {
      table: { columns: ['Case', 'Danger score', ...scoring.components.map((c) => c.label)], rows: rows.map((c, i) => [c.title, c.danger_score, ...parts[i].parts.map((x) => round(x.points, 1))]) },
      option: {
        ...baseOption(p),
        grid: { left: 8, right: 40, top: 44, bottom: 4, containLabel: true },
        legend: { ...baseOption(p).legend, top: 0, left: 0 },
        tooltip: { ...baseOption(p).tooltip, trigger: 'axis', axisPointer: { type: 'shadow', shadowStyle: { color: p.grid, opacity: 0.4 } }, valueFormatter: (v: number) => `${round(v, 1)} points` },
        xAxis: { type: 'value', max: 100, name: 'Danger score', nameLocation: 'middle', nameGap: 26, ...axis(p) },
        yAxis: { type: 'category', inverse: true, data: rows.map((c) => c.title), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 260, overflow: 'truncate' } }) },
        series: scoring.components.map((comp, ci) => ({ name: comp.label, type: 'bar', stack: 's', barMaxWidth: 16, itemStyle: { color: ci < 8 ? p.series[ci] : p.other, borderColor: p.surface, borderWidth: 1 }, data: rows.map((c, i) => ({ value: round(parts[i].parts[ci].points, 2), id: c.id })) })),
      },
    };
  }, [scored, scoring, p]);
  // Harm that happened against harm that could have happened; dot size is the number of cases.
  const harm = useMemo(() => {
    const cell = new Map<string, Case[]>();
    for (const c of cases) if (typeof c.harm_realised === 'number' && typeof c.harm_potential === 'number') { const k = `${c.harm_potential}|${c.harm_realised}`; cell.set(k, [...(cell.get(k) ?? []), c]); }
    const data = [...cell.entries()].map(([k, cs]) => { const [x, y] = k.split('|').map(Number); return { value: [x, y, cs.length], cs }; });
    const fp = fields.get('harm_potential'); const fr = fields.get('harm_realised');
    return {
      empty: !data.length,
      table: { columns: ['Could have resulted', 'Actually resulted', 'Cases'], rows: data.map((d) => [fields.label(fp, String(d.value[0])), fields.label(fr, String(d.value[1])), d.value[2]]) },
      option: {
        ...baseOption(p),
        grid: { left: 34, right: 20, top: 12, bottom: 30, containLabel: true },
        tooltip: { ...baseOption(p).tooltip, formatter: (q: any) => `<b>${q.data.value[2]} case${q.data.value[2] === 1 ? '' : 's'}</b><br/>Could have: ${esc(fields.label(fp, String(q.data.value[0])))}<br/>Actually: ${esc(fields.label(fr, String(q.data.value[1])))}<br/><span style="opacity:.7">${q.data.cs.slice(0, 6).map((c: Case) => esc(c.title)).join('<br/>')}${q.data.cs.length > 6 ? '<br/>...' : ''}</span>` },
        xAxis: { type: 'value', min: 0.5, max: 5.5, interval: 1, name: 'Harm that could have resulted (1 to 5)', nameLocation: 'middle', nameGap: 28, ...axis(p) },
        yAxis: { type: 'value', min: -0.5, max: 4.5, interval: 1, name: 'Harm that actually resulted (0 to 4)', nameLocation: 'middle', nameGap: 30, ...axis(p) },
        series: [{ type: 'scatter', data, symbolSize: (v: number[]) => 14 + Math.sqrt(v[2]) * 11, itemStyle: { color: p.series[0], opacity: 0.8, borderColor: p.surface, borderWidth: 2 }, label: { show: true, formatter: (q: any) => q.data.value[2], color: '#fff', fontSize: 11, fontWeight: 600 } }],
      },
    };
  }, [cases, fields, p]);
  const mot = useMemo(() => metricOverTime(cases, get, 'Danger score', p, 'disclosed', 'month', 100), [cases, get, p]);
  const st = useMemo(() => strip(cases, fields.get(by), get, 'Danger score', fields, p, 12), [cases, by, get, fields, p]);
  // Average danger for each technique, with how often it appears.
  const tech = useMemo(() => {
    const f = fields.get('techniques'); const m = new Map<string, number[]>();
    for (const c of cases) if (c.danger_score !== null) for (const v of fields.raw(c, f)) m.set(String(v), [...(m.get(String(v)) ?? []), c.danger_score]);
    const rows = [...m.entries()].filter(([, a]) => a.length >= 2).map(([v, a]) => ({ v, label: fields.label(f, v), n: a.length, avg: round(mean(a), 1) as number })).sort((a, b) => b.avg - a.avg);
    return {
      empty: !rows.length,
      table: { columns: ['Technique', 'Cases', 'Average danger score'], rows: rows.map((r) => [r.label, r.n, r.avg]) },
      option: {
        ...baseOption(p),
        grid: { left: 8, right: 60, top: 6, bottom: 28, containLabel: true },
        tooltip: { ...baseOption(p).tooltip, formatter: (q: any) => `<b>${esc(q.name)}</b><br/>Average danger score: <b>${q.value}</b><br/>${rows[q.dataIndex].n} cases` },
        xAxis: { type: 'value', max: 100, name: 'Average danger score of cases using it', nameLocation: 'middle', nameGap: 26, ...axis(p) },
        yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.label), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 250, overflow: 'truncate' } }) },
        series: [{ type: 'bar', barMaxWidth: 14, data: rows.map((r) => r.avg), itemStyle: { color: p.series[0], borderRadius: [0, 4, 4, 0] }, label: { show: true, position: 'right', color: p.ink2, fontSize: 11, formatter: (q: any) => `${q.value}  (${rows[q.dataIndex].n})` } }],
      },
    };
  }, [cases, fields, p]);
  return (
    <>
      <p className="lede">Danger here is a composite judgement, not a measurement. It combines how far an action got, the harm that resulted and could have resulted, how sophisticated it was and whether the AI knew it was off limits. The weights are yours to change.</p>
      <Weights />
      {!scored.length ? <Empty>No assessed cases match the current filters.</Empty> : (
        <div className="grid">
          <Panel wide title="Most dangerous cases" note="Top 20 by score. Each bar is split by what contributes to it. Click a bar for the case." table={top.table}><EChart option={top.option} height={Math.max(300, top.table.rows.length * 24 + 80)} onClick={openCase} /></Panel>
          <Panel title="Harm: what happened against what could have" note="Dots well below the diagonal are near misses: serious potential, little actual harm." table={harm.table}>{harm.empty ? <Empty>No data.</Empty> : <EChart option={harm.option} height={360} />}</Panel>
          <Panel title="Danger by group" table={st.table} controls={<Select label="Group by" value={by} onChange={setBy} options={dims} />}><EChart option={st.option} height={360} onClick={openCase} /></Panel>
          <Panel wide title="Is danger rising?" note="Each dot is a case, placed by the date it was reported." table={mot.table}><EChart option={mot.option} height={340} onClick={openCase} /></Panel>
          <Panel wide title="Which techniques go with the most dangerous cases" note="Techniques seen in at least two cases. The number in brackets is how many cases used it." table={tech.table}>{tech.empty ? <Empty>No data.</Empty> : <EChart option={tech.option} height={Math.max(280, tech.table.rows.length * 22 + 60)} />}</Panel>
        </div>
      )}
    </>
  );
}

export function Complexity() {
  const { cases, fields, palette: p, filters, toggle } = useStore();
  const { nums } = useDimOptions();
  const [metric, setMetric] = useState('complexity');
  const get = useGetter(metric);
  const nTech = useMemo(() => (c: Case) => (Array.isArray(c.techniques) ? (c.techniques as string[]).length : null), []);
  const mot = useMemo(() => metricOverTime(cases, get, measureLabel(metric, fields), p, 'disclosed', 'month'), [cases, get, metric, fields, p]);
  const motT = useMemo(() => metricOverTime(cases, nTech, 'Techniques per case', p, 'disclosed', 'month'), [cases, nTech, p]);
  const cx = useMemo(() => heat(cases.filter((c) => c.assessed), fields.get('complexity'), fields.get('safeguards_bypassed'), fields, p), [cases, fields, p]);
  const cs = useMemo(() => heat(cases.filter((c) => c.assessed), fields.get('complexity'), fields.get('setting'), fields, p), [cases, fields, p]);
  const tb = useMemo(() => countBars(cases, fields.get('techniques'), fields, p, filters.sel.techniques ?? [], 30), [cases, fields, p, filters]);
  // The first date each technique shows up in the record.
  const first = useMemo(() => {
    const f = fields.get('techniques'); const m = new Map<string, { first: string; c: Case; n: number }>();
    for (const c of [...cases].sort((a, b) => (a.disclosed ?? '').localeCompare(b.disclosed ?? ''))) for (const v of fields.raw(c, f)) { const k = String(v); const cur = m.get(k); if (!cur) m.set(k, { first: c.disclosed as string, c, n: 1 }); else cur.n++; }
    const rows = [...m.entries()].sort((a, b) => a[1].first.localeCompare(b[1].first));
    return {
      empty: !rows.length,
      table: { columns: ['Technique', 'First reported', 'First case', 'Cases since'], rows: rows.map(([k, v]) => [fields.label(f, k), v.first, v.c.title, v.n]) },
      option: {
        ...baseOption(p),
        grid: { left: 8, right: 20, top: 8, bottom: 4, containLabel: true },
        tooltip: { ...baseOption(p).tooltip, formatter: (q: any) => caseTip(q.data.c, `First reported use of: <b>${esc(q.data.name)}</b><br/>${q.data.n} case${q.data.n === 1 ? '' : 's'} in total`) },
        xAxis: { type: 'time', ...axis(p) },
        yAxis: { type: 'category', inverse: true, data: rows.map(([k]) => fields.label(f, k)), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 250, overflow: 'truncate' } }) },
        series: [{ type: 'scatter', symbolSize: (_: unknown, q: any) => 8 + Math.sqrt(q.data.n) * 3, itemStyle: { color: p.series[0], borderColor: p.surface, borderWidth: 2 }, data: rows.map(([k, v], i) => ({ value: [Date.parse(v.first + 'T00:00:00Z'), i], name: fields.label(f, k), c: v.c, id: v.c.id, n: v.n })) }],
      },
    };
  }, [cases, fields, p]);
  if (!cases.filter((c) => c.assessed).length) return <Empty>No assessed cases match the current filters.</Empty>;
  return (
    <>
      <p className="lede">Complexity describes the chain of actions, from a single direct step (1) to a sustained campaign across systems (5). It is separate from harm: a one-line command can do great damage, and an elaborate attempt can be blocked.</p>
      <div className="grid">
        <Panel wide title={`${measureLabel(metric, fields)} over time`} note="Each dot is a case; the dashed line is the overall direction. Bear in mind reports lag events and a few publishers dominate the record." table={mot.table} controls={<Select label="Measure" value={metric} onChange={setMetric} options={nums} />}>
          {mot.empty ? <Empty>No data.</Empty> : <EChart option={mot.option} height={340} onClick={openCase} />}
        </Panel>
        <Panel wide title="Number of techniques combined in one case" note="A rough second view of sophistication: how many different techniques a single case used." table={motT.table}><EChart option={motT.option} height={300} onClick={openCase} /></Panel>
        <Panel title="Complexity and safeguards bypassed" table={cx.table}><EChart option={cx.option} height={300} /></Panel>
        <Panel title="Complexity by setting" table={cs.table}><EChart option={cs.option} height={300} /></Panel>
        <Panel title="How often each technique is used" note="Click a bar to filter to cases using it." table={tb.table}><EChart option={tb.option} height={Math.max(300, tb.table.rows.length * 24 + 20)} onClick={(q) => q?.data?.raw && toggle('techniques', q.data.raw)} /></Panel>
        <Panel title="When each technique first appeared" note="Placed by the first public report of a case using it. Dot size is how many cases have used it since." table={first.table}>{first.empty ? <Empty>No data.</Empty> : <EChart option={first.option} height={Math.max(300, first.table.rows.length * 24 + 20)} onClick={openCase} />}</Panel>
      </div>
    </>
  );
}
