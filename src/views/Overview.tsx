import { useMemo, useState } from 'react';
import { EChart, Empty, Panel, Select } from '../components/EChart';
import { countBars, heat, histogram, metricOverTime, sankey, strip, timeStack } from '../lib/charts';
import { DATE_LABEL, median, round, type DateBasis } from '../lib/fields';
import { go, useStore } from '../lib/store';
import type { Case } from '../lib/types';

const openCase = (p: any) => { const id = p?.data?.id ?? p?.data?.c?.id; if (id) go(`case/${id}`); };

export function useDimOptions(kinds?: ('number' | 'dim')[]) {
  const { fields } = useStore();
  return useMemo(() => {
    const dims = fields.dimensions().map((f) => ({ value: f.key, label: f.label, group: f.group }));
    const nums = [{ value: 'danger_score', label: 'Danger score', group: 'Impact' }, ...fields.measures().map((f) => ({ value: f.key, label: f.label, group: f.group }))];
    return { dims, nums, kinds };
  }, [fields, kinds]);
}
export function useGetter(key: string): (c: Case) => number | null {
  const { fields } = useStore();
  return useMemo(() => (key === 'danger_score' ? (c: Case) => c.danger_score : (c: Case) => fields.num(c, fields.get(key))), [key, fields]);
}
export function measureLabel(key: string, fields: ReturnType<typeof useStore>['fields']) { return key === 'danger_score' ? 'Danger score' : fields.get(key).label; }

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="tile"><div className="tile-label">{label}</div><div className="tile-value">{value}</div>{sub && <div className="tile-sub">{sub}</div>}</div>;
}

export function Overview() {
  const { cases, all, fields, palette: p, filters, toggle } = useStore();
  const [split, setSplit] = useState('category');
  const { dims } = useDimOptions();
  const lags = cases.map((c) => c.lag_activity_to_disclosure).filter((n): n is number => n !== null);
  const real = cases.filter((c) => c.real_world_target === 'yes').length;
  const harmed = cases.filter((c) => typeof c.harm_realised === 'number' && (c.harm_realised as number) >= 2).length;
  const scores = cases.map((c) => c.danger_score).filter((n): n is number => n !== null);
  const time = useMemo(() => timeStack(cases, fields.get(split), fields, p, 'disclosed', 'month', 'count'), [cases, split, fields, p]);
  const small = ['category', 'outcome_status', 'developers', 'setting', 'technique_families', 'harm_realised'];
  if (!cases.length) return <Empty>No cases match the current filters.</Empty>;
  return (
    <>
      <div className="tiles">
        <Tile label="Reported cases" value={String(cases.length)} sub={cases.length === all.length ? 'whole corpus' : `of ${all.length} in the corpus`} />
        <Tile label="Reached real systems or people" value={`${Math.round((100 * real) / cases.length)}%`} sub={`${real} cases`} />
        <Tile label="Caused real harm" value={`${Math.round((100 * harmed) / cases.length)}%`} sub={`${harmed} cases at harm level 2 or above`} />
        <Tile label="Typical time to public report" value={lags.length ? `${round(median(lags), 0)} days` : 'n/a'} sub={`median, from ${lags.length} cases with both dates`} />
        <Tile label="Median danger score" value={scores.length ? String(round(median(scores), 0)) : 'n/a'} sub="0 to 100, weights adjustable" />
      </div>
      <div className="grid">
        <Panel wide title="Cases reported each month" note="By the date each case was first reported in public. Counts reflect what gets disclosed, not everything that happens." table={time.table}
          controls={<Select label="Split by" value={split} onChange={setSplit} options={dims} />}>
          <EChart option={time.option} height={340} />
        </Panel>
        {small.map((key) => {
          const f = fields.get(key);
          const b = countBars(cases, f, fields, p, filters.sel[key] ?? [], 9);
          return (
            <Panel key={key} title={f.label} note={f.kind === 'multi' ? 'A case can count under more than one. Click a bar to filter.' : 'Click a bar to filter.'} table={b.table}>
              <EChart option={b.option} height={Math.max(150, b.table.rows.length * 28 + 20)} onClick={(q) => q?.data?.raw && toggle(key, q.data.raw)} />
            </Panel>
          );
        })}
      </div>
    </>
  );
}

export function Trends() {
  const { cases, fields, palette: p } = useStore();
  const { dims, nums } = useDimOptions();
  const [split, setSplit] = useState('technique_families');
  const [basis, setBasis] = useState<DateBasis>('disclosed');
  const [grain, setGrain] = useState<'month' | 'quarter'>('month');
  const [mode, setMode] = useState<'count' | 'cumulative' | 'share'>('count');
  const [metric, setMetric] = useState('complexity');
  const [rowDim, setRowDim] = useState('techniques');
  const get = useGetter(metric);
  const stack = useMemo(() => timeStack(cases, fields.get(split), fields, p, basis, grain, mode), [cases, split, basis, grain, mode, fields, p]);
  const mot = useMemo(() => metricOverTime(cases, get, measureLabel(metric, fields), p, basis, grain), [cases, get, metric, basis, grain, fields, p]);
  // Which values of a field show up in which period: a grid with time across the top.
  const emergence = useMemo(() => {
    const dated = cases.filter((c) => c[basis]).map((c) => ({ ...c, _period: (c[basis] as string).slice(0, 7) }));
    const pf = { key: '_period', label: 'Month', group: '', kind: 'category' as const, origin: 'derived' as const, description: '', open: true };
    const b = heat(dated as Case[], pf, fields.get(rowDim), fields, p);
    return b;
  }, [cases, basis, rowDim, fields, p]);
  if (!cases.length) return <Empty>No cases match the current filters.</Empty>;
  const basisOpts = (Object.keys(DATE_LABEL) as DateBasis[]).map((k) => ({ value: k, label: DATE_LABEL[k] }));
  return (
    <>
      <div className="controls">
        <Select label="Place cases by" value={basis} onChange={(v) => setBasis(v as DateBasis)} options={basisOpts} />
        <Select label="Group time by" value={grain} onChange={(v) => setGrain(v as 'month' | 'quarter')} options={[{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }]} />
        <span className="hint">{cases.filter((c) => c[basis]).length} of {cases.length} cases have this date.</span>
      </div>
      <div className="grid">
        <Panel wide title="How the mix of cases changes over time" table={stack.table}
          controls={<><Select label="Split by" value={split} onChange={setSplit} options={dims} /><Select label="Show" value={mode} onChange={(v) => setMode(v as typeof mode)} options={[{ value: 'count', label: 'Cases per period' }, { value: 'cumulative', label: 'Running total' }, { value: 'share', label: 'Share of each period' }]} /></>}>
          <EChart option={stack.option} height={380} />
        </Panel>
        <Panel wide title={`${measureLabel(metric, fields)} over time`} note="Each dot is a case; the line is the average for each period and the dashed line is the overall direction. With few cases per period, treat the direction as a hint rather than a finding." table={mot.table}
          controls={<Select label="Measure" value={metric} onChange={setMetric} options={nums} />}>
          {mot.empty ? <Empty>No cases have both this date and this measure.</Empty> : <EChart option={mot.option} height={360} onClick={openCase} />}
        </Panel>
        <Panel wide title="What appears when" note="Number of cases each month for every value of the chosen field. Read across a row to see when something first shows up and whether it persists." table={emergence.table}
          controls={<Select label="Rows" value={rowDim} onChange={setRowDim} options={dims} />}>
          <EChart option={emergence.option} height={Math.max(260, emergence.table.rows.length * 24 + 110)} />
        </Panel>
      </div>
    </>
  );
}

export function Speed() {
  const { cases, fields, palette: p } = useStore();
  const { dims } = useDimOptions();
  const [by, setBy] = useState('developers');
  const lagKeys = ['lag_activity_to_discovery', 'lag_discovery_to_disclosure', 'lag_activity_to_disclosure'] as const;
  const edges = [0, 1, 3, 7, 14, 30, 60, 90, 180, 365];
  const [lag, setLag] = useState<string>('lag_activity_to_disclosure');
  const get = useGetter(lag);
  const lagOpts = lagKeys.map((k) => ({ value: k, label: fields.get(k).label }));
  const mot = useMemo(() => metricOverTime(cases, get, 'Days', p, 'disclosed', 'month'), [cases, get, p]);
  const st = useMemo(() => strip(cases, fields.get(by), get, 'Days', fields, p), [cases, by, get, fields, p]);
  // One row per case: when it happened, when it was found, when it was made public.
  const dumb = useMemo(() => {
    const rows = cases.filter((c) => c.disclosed && (c.activity_end || c.discovered)).sort((a, b) => (a.disclosed as string).localeCompare(b.disclosed as string));
    const t = (s: string | null) => (s ? Date.parse(s + 'T00:00:00Z') : null);
    const names = rows.map((c) => c.title);
    const pt = (key: 'activity_end' | 'discovered' | 'disclosed', color: string, name: string, symbol: string) => ({
      name, type: 'scatter', symbol, symbolSize: 9, itemStyle: { color, borderColor: p.surface, borderWidth: 1 }, z: 3,
      data: rows.map((c, i) => (c[key] ? { value: [t(c[key]), i], id: c.id, c } : null)).filter(Boolean),
    });
    return {
      n: rows.length,
      table: { columns: ['Case', 'Happened', 'Discovered', 'Reported'], rows: rows.map((c) => [c.title, c.activity_end, c.discovered, c.disclosed]) },
      option: {
        backgroundColor: 'transparent', textStyle: { fontFamily: 'system-ui, sans-serif' },
        grid: { left: 8, right: 20, top: 34, bottom: 4, containLabel: true },
        legend: { top: 0, left: 0, textStyle: { color: p.ink2, fontSize: 12 }, data: ['Happened', 'Discovered', 'Reported'] },
        tooltip: { backgroundColor: p.surface, borderColor: p.axis, textStyle: { color: p.ink, fontSize: 12 }, confine: true, formatter: (q: any) => (q.data?.c ? `<b>${q.data.c.title}</b><br/>Happened: ${q.data.c.activity_label ?? q.data.c.activity_end ?? 'not established'}<br/>Discovered: ${q.data.c.discovered ?? 'not established'}<br/>Reported: ${q.data.c.disclosed}` : '') },
        xAxis: { type: 'time', axisLine: { lineStyle: { color: p.axis } }, axisLabel: { color: p.muted, fontSize: 11 }, splitLine: { lineStyle: { color: p.grid } } },
        yAxis: { type: 'category', inverse: true, data: names, axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 250, overflow: 'truncate' } },
        series: [
          { type: 'custom', silent: true, z: 1, renderItem: (_: unknown, api: any) => { const a = api.coord([api.value(0), api.value(2)]); const b = api.coord([api.value(1), api.value(2)]); return { type: 'line', shape: { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, style: { stroke: p.axis, lineWidth: 2 } }; },
            data: rows.map((c, i) => { const xs = [t(c.activity_end), t(c.discovered), t(c.disclosed)].filter((x): x is number => x !== null); return [Math.min(...xs), Math.max(...xs), i]; }) },
          pt('activity_end', p.series[1], 'Happened', 'circle'), pt('discovered', p.series[3], 'Discovered', 'diamond'), pt('disclosed', p.series[0], 'Reported', 'rect'),
        ],
      },
    };
  }, [cases, p]);
  if (!cases.length) return <Empty>No cases match the current filters.</Empty>;
  return (
    <>
      <p className="lede">Three dates are tracked for each case: when it happened, when it was discovered, and when it was first reported in public. Many sources give only some of them, so each chart says how many cases it rests on.</p>
      <div className="grid">
        {lagKeys.map((k) => {
          const vals = cases.map((c) => c[k]).filter((n): n is number => typeof n === 'number');
          const h = histogram(vals, p, 'Days', edges);
          return <Panel key={k} title={fields.get(k).label} table={h.table}>{h.empty ? <Empty>No cases have both dates.</Empty> : <EChart option={h.option} height={240} />}</Panel>;
        })}
        <Panel wide title="Is reporting getting faster?" note="Each dot is a case, placed by the date it was reported." table={mot.table} controls={<Select label="Delay" value={lag} onChange={setLag} options={lagOpts} />}>
          {mot.empty ? <Empty>No cases have the dates needed.</Empty> : <EChart option={mot.option} height={340} onClick={openCase} />}
        </Panel>
        <Panel wide title="Who reports fastest" note="Groups with the most dated cases are shown. A short delay can also mean the report was the trigger for looking." table={st.table} controls={<><Select label="Delay" value={lag} onChange={setLag} options={lagOpts} /><Select label="Group by" value={by} onChange={setBy} options={dims} /></>}>
          {st.empty ? <Empty>No cases have the dates needed.</Empty> : <EChart option={st.option} height={Math.max(220, st.table.rows.length * 34 + 70)} onClick={openCase} />}
        </Panel>
        <Panel wide title="From event to public report, case by case" note={`${dumb.n} cases with at least two known dates, in order of reporting. Longer lines mean longer delays.`} table={dumb.table}>
          {dumb.n ? <EChart option={dumb.option} height={Math.max(300, dumb.n * 18 + 60)} onClick={openCase} /> : <Empty>No cases have two known dates.</Empty>}
        </Panel>
      </div>
    </>
  );
}

export function Explore() {
  const { cases, fields, palette: p } = useStore();
  const { dims, nums } = useDimOptions();
  const [x, setX] = useState('category'); const [y, setY] = useState('techniques');
  const [cellMode, setCellMode] = useState('count');
  const [flow, setFlow] = useState(['setting', 'category', 'outcome_status', 'harm_realised']);
  const get = useGetter(cellMode === 'count' ? 'danger_score' : cellMode);
  const h = useMemo(() => heat(cases, fields.get(x), fields.get(y), fields, p, cellMode === 'count' ? undefined : get, cellMode === 'count' ? undefined : measureLabel(cellMode, fields)), [cases, x, y, cellMode, get, fields, p]);
  const s = useMemo(() => sankey(cases, flow.map((k) => fields.get(k)), fields, p), [cases, flow, fields, p]);
  const co = useMemo(() => heat(cases, fields.get('techniques'), fields.get('techniques'), fields, p), [cases, fields, p]);
  // Parallel lines: one per case across the ordered measures.
  const par = useMemo(() => {
    const keys = ['reach_max', 'complexity', 'safeguards_bypassed', 'harm_potential', 'harm_realised', 'danger_score'];
    const rows = cases.filter((c) => c.assessed);
    const val = (c: Case, k: string) => (k === 'danger_score' ? c.danger_score : fields.num(c, fields.get(k)));
    return {
      option: {
        backgroundColor: 'transparent',
        tooltip: { backgroundColor: p.surface, borderColor: p.axis, textStyle: { color: p.ink, fontSize: 12 }, formatter: (q: any) => `<b>${q.data.c.title}</b><br/>${keys.map((k, i) => `${measureLabel(k, fields)}: ${q.data.value[i] ?? 'n/a'}`).join('<br/>')}` },
        parallel: { left: 90, right: 70, top: 46, bottom: 20, parallelAxisDefault: { nameTextStyle: { color: p.ink2, fontSize: 11, width: 110, overflow: 'break' }, axisLine: { lineStyle: { color: p.axis } }, axisLabel: { color: p.muted, fontSize: 10 }, axisTick: { show: false }, minInterval: 1 } },
        parallelAxis: keys.map((k, i) => ({ dim: i, name: measureLabel(k, fields), min: 0, max: k === 'danger_score' ? 100 : undefined })),
        visualMap: { show: false, dimension: keys.length - 1, min: 0, max: 100, inRange: { color: [p.seq[2], p.seq[6], p.seq[10]] } },
        series: [{ type: 'parallel', lineStyle: { width: 1.5, opacity: 0.45 }, emphasis: { lineStyle: { width: 3, opacity: 1 } }, data: rows.map((c) => ({ value: keys.map((k) => val(c, k)), c, id: c.id })) }],
      },
      table: { columns: ['Case', ...keys.map((k) => measureLabel(k, fields))], rows: rows.map((c) => [c.title, ...keys.map((k) => val(c, k))]) },
    };
  }, [cases, fields, p]);
  if (!cases.length) return <Empty>No cases match the current filters.</Empty>;
  return (
    <div className="grid">
      <Panel wide title="Compare any two fields" note="Pick what goes across and what goes down. Cells show the number of cases, or the average of a measure for the cases in that cell." table={h.table}
        controls={<><Select label="Across" value={x} onChange={setX} options={dims} /><Select label="Down" value={y} onChange={setY} options={dims} /><Select label="Cell shows" value={cellMode} onChange={setCellMode} options={[{ value: 'count', label: 'Number of cases' }, ...nums.map((n) => ({ ...n, label: `Average: ${n.label}` }))]} /></>}>
        <EChart option={h.option} height={Math.max(300, h.table.rows.length * 26 + 130)} />
      </Panel>
      <Panel wide title="How cases flow from one field to the next" note="Band width is the number of cases. For fields where a case can have several values, the first is used." table={s.table}
        controls={<>{flow.map((k, i) => <Select key={i} label={`Step ${i + 1}`} value={k} onChange={(v) => setFlow(flow.map((o, j) => (j === i ? v : o)))} options={dims} />)}</>}>
        <EChart option={s.option} height={460} />
      </Panel>
      <Panel wide title="Each case across the main scales" note="One line per case, coloured by danger score. Lines that stay high across the chart are the cases that score badly on everything." table={par.table}>
        <EChart option={par.option} height={380} onClick={openCase} />
      </Panel>
      <Panel wide title="Techniques that appear together" note="Number of cases in which both techniques were used. The diagonal is the total for each technique." table={co.table}>
        <EChart option={co.option} height={Math.max(420, co.table.rows.length * 24 + 190)} />
      </Panel>
    </div>
  );
}
