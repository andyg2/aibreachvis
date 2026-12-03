// Chart builders. Each returns an ECharts option plus the same numbers as a table.
import type { Case, Field } from './types';
import { Fields, NONE, OTHER, type DateBasis, DATE_LABEL, esc, fmtDate, mean, median, period, periodLabel, periodRange, quantile, regression, round, ts } from './fields';
import { axis, baseOption, seqColor, type Palette } from './theme';
import type { EOption, TableData } from '../components/EChart';

export interface Built { option: EOption; table: TableData; empty?: boolean }
type Getter = (c: Case) => number | null;

export const caseTip = (c: Case, extra = '') =>
  `<b>${esc(c.title)}</b><br/><span style="opacity:.75">${esc(c.lab)} · reported ${fmtDate(c.disclosed)}</span>${extra ? `<br/>${extra}` : ''}<br/><span style="opacity:.6">Click for the full case</span>`;

// Horizontal bars: number of cases for each value of a field.
export function countBars(cases: Case[], f: Field, F: Fields, p: Palette, selected: string[] = [], top = 14): Built {
  const counts = new Map<string, number>();
  for (const c of cases) for (const v of F.values(c, f)) counts.set(v, (counts.get(v) ?? 0) + 1);
  let vals = F.sort(f, [...counts.keys()]);
  if (f.kind !== 'ordinal') vals = vals.sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : (counts.get(b) ?? 0) - (counts.get(a) ?? 0)));
  const hidden = vals.length - top;
  if (hidden > 0) vals = vals.slice(0, top);
  const rows = vals.map((v) => ({ v, label: F.label(f, v), n: counts.get(v) ?? 0 }));
  const one = f.kind === 'multi' || f.kind === 'ordinal' ? null : p.series[0];
  return {
    empty: !rows.length,
    table: { columns: [f.label, 'Cases'], rows: rows.map((r) => [r.label, r.n]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 44, top: 6, bottom: hidden > 0 ? 22 : 4, containLabel: true },
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => `<b>${esc(q.name)}</b><br/>${q.value} case${q.value === 1 ? '' : 's'} (${Math.round((100 * q.value) / Math.max(1, cases.length))}% of those shown)` },
      xAxis: { type: 'value', ...axis(p), minInterval: 1 },
      yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.label), ...axis(p, { axisLabel: { color: p.ink2, fontSize: 12, width: 190, overflow: 'truncate' }, splitLine: { show: false } }) },
      series: [{
        type: 'bar', barMaxWidth: 16, barCategoryGap: '34%',
        data: rows.map((r) => ({ value: r.n, raw: r.v, itemStyle: { color: one ?? (f.kind === 'ordinal' ? F.color(f, r.v, p) : p.series[0]), opacity: selected.length && !selected.includes(r.v) ? 0.35 : 1, borderRadius: [0, 4, 4, 0] } })),
        label: { show: true, position: 'right', color: p.ink2, fontSize: 11 },
      }],
      ...(hidden > 0 ? { title: { text: `+ ${hidden} more not shown (see Table)`, left: 8, bottom: 0, textStyle: { color: p.muted, fontSize: 11, fontWeight: 'normal' } } } : {}),
    },
  };
}

// Cases over time, split by a field. mode: count per period, running total, or share of each period.
export function timeStack(cases: Case[], f: Field | null, F: Fields, p: Palette, basis: DateBasis, grain: 'month' | 'quarter', mode: 'count' | 'cumulative' | 'share'): Built {
  const dated = cases.filter((c) => c[basis]);
  const periods = periodRange(dated.map((c) => c[basis] as string), grain);
  let keys = f ? F.present(dated, f) : ['Cases'];
  let folded = new Set<string>();
  if (f) { const r = F.fold(f, keys); keys = r.shown; folded = r.folded; if (folded.size) keys.push(OTHER); }
  const grid = new Map<string, number[]>(keys.map((k) => [k, periods.map(() => 0)]));
  const totals = periods.map(() => 0);
  for (const c of dated) {
    const i = periods.indexOf(period(c[basis] as string, grain));
    totals[i]++;
    for (const v of f ? F.values(c, f) : ['Cases']) { const k = folded.has(v) ? OTHER : v; grid.get(k)![i]++; }
  }
  if (mode === 'cumulative') for (const arr of grid.values()) for (let i = 1; i < arr.length; i++) arr[i] += arr[i - 1];
  const stackTotals = periods.map((_, i) => keys.reduce((s, k) => s + grid.get(k)![i], 0));
  const val = (k: string, i: number) => (mode === 'share' ? (stackTotals[i] ? round((100 * grid.get(k)![i]) / stackTotals[i], 1) : 0) : grid.get(k)![i]);
  const label = (k: string) => (k === OTHER ? 'Other' : f ? F.label(f, k) : k);
  const color = (k: string) => (k === OTHER ? p.other : f ? F.color(f, k, p) : p.series[0]);
  const line = mode === 'cumulative';
  return {
    empty: !dated.length,
    table: { columns: ['Period', ...keys.map(label)], rows: periods.map((pd, i) => [periodLabel(pd), ...keys.map((k) => val(k, i))]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 16, top: keys.length > 1 ? 40 : 14, bottom: 4, containLabel: true },
      legend: keys.length > 1 ? { ...baseOption(p).legend, top: 0, left: 0 } : undefined,
      tooltip: { ...baseOption(p).tooltip, trigger: 'axis', axisPointer: { type: line ? 'line' : 'shadow', lineStyle: { color: p.axis }, shadowStyle: { color: p.grid, opacity: 0.4 } }, valueFormatter: (v: number) => (mode === 'share' ? `${v}%` : String(v)) },
      xAxis: { type: 'category', data: periods.map(periodLabel), ...axis(p, { splitLine: { show: false } }), boundaryGap: !line },
      yAxis: { type: 'value', ...axis(p), minInterval: mode === 'share' ? undefined : 1, max: mode === 'share' ? 100 : undefined, axisLabel: { color: p.muted, fontSize: 11, formatter: mode === 'share' ? '{value}%' : '{value}' } },
      series: keys.map((k) => ({
        name: label(k), type: line ? 'line' : 'bar', stack: 'all', barMaxWidth: 34,
        data: periods.map((_, i) => val(k, i)),
        itemStyle: { color: color(k), borderColor: p.surface, borderWidth: line ? 0 : 1 },
        ...(line ? { areaStyle: { opacity: 0.85, color: color(k) }, lineStyle: { width: 1, color: p.surface }, symbol: 'none', smooth: false } : {}),
        emphasis: { focus: 'series' },
      })),
    },
  };
}

// One dot per case against time, the average per period, and a straight trend line.
export function metricOverTime(cases: Case[], get: Getter, label: string, p: Palette, basis: DateBasis, grain: 'month' | 'quarter', yMax?: number): Built {
  const pts = cases.map((c) => ({ c, x: ts(c[basis] as string | null), y: get(c) })).filter((q): q is { c: Case; x: number; y: number } => q.x !== null && q.y !== null);
  const periods = periodRange(pts.map((q) => q.c[basis] as string), grain);
  const mid = (pd: string) => {
    if (grain === 'month') return Date.parse(`${pd}-15T00:00:00Z`);
    const q = Number(pd.slice(-1)); return Date.parse(`${pd.slice(0, 4)}-${String(q * 3 - 1).padStart(2, '0')}-15T00:00:00Z`);
  };
  const avg = periods.map((pd) => { const ys = pts.filter((q) => period(q.c[basis] as string, grain) === pd).map((q) => q.y); return { pd, n: ys.length, m: round(mean(ys), 2) }; });
  const reg = regression(pts.map((q) => [q.x / 864e5, q.y]));
  const xs = pts.map((q) => q.x);
  const trend = reg && xs.length ? [Math.min(...xs), Math.max(...xs)].map((x) => [x, reg.slope * (x / 864e5) + reg.intercept]) : [];
  // Spread out dots that would sit exactly on top of each other.
  const seen = new Map<string, number>();
  const jit = pts.map((q) => { const k = `${q.x}|${q.y}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); return n; });
  const span = yMax ?? Math.max(1, ...pts.map((q) => q.y));
  return {
    empty: !pts.length,
    table: { columns: ['Period', 'Cases', `Average ${label.toLowerCase()}`], rows: avg.map((a) => [periodLabel(a.pd), a.n, a.m]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 20, top: 36, bottom: 4, containLabel: true },
      legend: { ...baseOption(p).legend, top: 0, left: 0, data: ['Each case', 'Average per period', ...(trend.length ? ['Trend'] : [])] },
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => (q.seriesName === 'Each case' ? caseTip(q.data.c, `${esc(label)}: <b>${q.data.raw}</b>`) : q.seriesName === 'Average per period' ? `<b>${periodLabel(q.data.pd)}</b><br/>Average ${esc(label.toLowerCase())}: <b>${q.data.value[1]}</b> across ${q.data.n} case${q.data.n === 1 ? '' : 's'}` : `Trend: ${reg && reg.slope * 30 >= 0 ? '+' : ''}${reg ? round(reg.slope * 30, 2) : ''} per month`) },
      xAxis: { type: 'time', ...axis(p, { splitLine: { show: false } }) },
      yAxis: { type: 'value', min: 0, max: yMax, ...axis(p) },
      series: [
        { name: 'Each case', type: 'scatter', symbolSize: 9, itemStyle: { color: p.series[0], opacity: 0.55, borderColor: p.surface, borderWidth: 1 }, data: pts.map((q, i) => ({ value: [q.x, q.y + (jit[i] ? ((jit[i] % 2 ? 1 : -1) * Math.ceil(jit[i] / 2) * span) / 60 : 0)], raw: q.y, c: q.c, id: q.c.id })) },
        { name: 'Average per period', type: 'line', symbolSize: 8, lineStyle: { width: 2, color: p.series[1] }, itemStyle: { color: p.series[1], borderColor: p.surface, borderWidth: 2 }, connectNulls: true, data: avg.filter((a) => a.m !== null).map((a) => ({ value: [mid(a.pd), a.m], pd: a.pd, n: a.n })) },
        ...(trend.length ? [{ name: 'Trend', type: 'line', symbol: 'none', lineStyle: { width: 2, type: 'dashed', color: p.ink2 }, itemStyle: { color: p.ink2 }, data: trend }] : []),
      ],
    },
  };
}

// Grid of counts (or the average of a measure) for two fields.
export function heat(cases: Case[], fx: Field, fy: Field, F: Fields, p: Palette, get?: Getter, measureLabel?: string): Built {
  const xs = F.present(cases, fx); const ys = F.present(cases, fy);
  const cell = new Map<string, Case[]>();
  for (const c of cases) for (const x of F.values(c, fx)) for (const y of F.values(c, fy)) { const k = `${x}\u0001${y}`; cell.set(k, [...(cell.get(k) ?? []), c]); }
  const data: { value: [number, number, number]; n: number }[] = [];
  xs.forEach((x, i) => ys.forEach((y, j) => {
    const cs = cell.get(`${x}\u0001${y}`) ?? [];
    if (!cs.length) return;
    const v = get ? round(mean(cs.map(get).filter((n): n is number => n !== null)), 1) : cs.length;
    if (v !== null) data.push({ value: [i, j, v], n: cs.length });
  }));
  const max = Math.max(1, ...data.map((d) => d.value[2]));
  const what = get ? `Average ${(measureLabel ?? '').toLowerCase()}` : 'Cases';
  return {
    empty: !data.length,
    table: { columns: [fy.label, ...xs.map((x) => F.label(fx, x))], rows: ys.map((y, j) => [F.label(fy, y), ...xs.map((_, i) => data.find((d) => d.value[0] === i && d.value[1] === j)?.value[2] ?? null)]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 12, top: 8, bottom: 56, containLabel: true },
      tooltip: { ...baseOption(p).tooltip, formatter: (q: any) => `<b>${esc(F.label(fy, ys[q.data.value[1]]))}</b> × <b>${esc(F.label(fx, xs[q.data.value[0]]))}</b><br/>${what}: <b>${q.data.value[2]}</b>${get ? ` (${q.data.n} case${q.data.n === 1 ? '' : 's'})` : ''}` },
      xAxis: { type: 'category', data: xs.map((x) => F.label(fx, x)), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, rotate: xs.length > 5 ? 35 : 0, width: 120, overflow: 'truncate', interval: 0 } }) },
      yAxis: { type: 'category', inverse: true, data: ys.map((y) => F.label(fy, y)), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 11, width: 200, overflow: 'truncate' } }) },
      visualMap: { min: get && data.length ? Math.floor(Math.min(...data.map((d) => d.value[2]))) : 0, max, calculable: false, orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 120, itemWidth: 10, text: get ? ['Higher', 'Lower'] : ['More', 'Fewer'], textStyle: { color: p.muted, fontSize: 11 }, inRange: { color: [seqColor(p, 0.05), seqColor(p, 0.5), seqColor(p, 1)] } },
      series: [{ type: 'heatmap', data, itemStyle: { borderColor: p.surface, borderWidth: 2, borderRadius: 3 }, label: { show: xs.length * ys.length <= 220, color: p.ink, fontSize: 11, formatter: (q: any) => q.data.value[2] }, emphasis: { itemStyle: { borderColor: p.ink, borderWidth: 1 } } }],
    },
  };
}

// Flow of cases through a sequence of fields.
export function sankey(cases: Case[], fs: Field[], F: Fields, p: Palette): Built {
  const nodes = new Map<string, { name: string; label: string; color: string; depth: number }>();
  const links = new Map<string, number>();
  const pick = (c: Case, f: Field) => { const v = F.values(c, f)[0]; const { folded } = F.fold(f, [v]); return folded.size ? OTHER : v; };
  for (const c of cases) {
    const path = fs.map((f, i) => { const v = pick(c, f); const name = `${i}:${v}`; if (!nodes.has(name)) nodes.set(name, { name, label: v === OTHER ? 'Other' : F.label(f, v), color: v === OTHER ? p.other : F.color(f, v, p), depth: i }); return name; });
    for (let i = 0; i + 1 < path.length; i++) { const k = `${path[i]}\u0001${path[i + 1]}`; links.set(k, (links.get(k) ?? 0) + 1); }
  }
  const lk = [...links.entries()].map(([k, value]) => { const [source, target] = k.split('\u0001'); return { source, target, value }; });
  return {
    empty: !lk.length,
    table: { columns: ['From', 'To', 'Cases'], rows: lk.sort((a, b) => b.value - a.value).map((l) => [nodes.get(l.source)!.label, nodes.get(l.target)!.label, l.value]) },
    option: {
      ...baseOption(p),
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => (q.dataType === 'edge' ? `${esc(nodes.get(q.data.source)!.label)} → ${esc(nodes.get(q.data.target)!.label)}<br/><b>${q.data.value}</b> case${q.data.value === 1 ? '' : 's'}` : `<b>${esc(q.data.label)}</b><br/>${q.value} case${q.value === 1 ? '' : 's'}`) },
      series: [{
        type: 'sankey', left: 8, right: 150, top: 26, bottom: 10, nodeWidth: 12, nodeGap: 10, draggable: false, emphasis: { focus: 'adjacency' },
        data: [...nodes.values()].map((n) => ({ name: n.name, label: n.label, depth: n.depth, itemStyle: { color: n.color, borderWidth: 0 } })),
        links: lk, lineStyle: { color: 'source', opacity: 0.28, curveness: 0.5 },
        label: { color: p.ink2, fontSize: 11, formatter: (q: any) => q.data.label, width: 140, overflow: 'truncate' },
      }],
      graphic: fs.map((f, i) => ({ type: 'text', left: `${(fs.length === 1 ? 0 : (i / (fs.length - 1)) * 78) + 1}%`, top: 4, style: { text: f.label, fill: p.muted, fontSize: 11, fontWeight: 600 } })),
    },
  };
}

// Distribution of a number, in bins.
export function histogram(values: number[], p: Palette, unit: string, edges: number[]): Built {
  const labels = edges.map((e, i) => (i === edges.length - 1 ? `${e}+` : edges[i + 1] - e === 1 ? `${e}` : `${e}-${edges[i + 1] - 1}`));
  const counts = edges.map(() => 0);
  for (const v of values) { let i = edges.length - 1; while (i > 0 && v < edges[i]) i--; counts[i]++; }
  const med = median(values);
  return {
    empty: !values.length,
    table: { columns: [unit, 'Cases'], rows: labels.map((l, i) => [l, counts[i]]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 12, top: 26, bottom: 4, containLabel: true },
      title: med !== null ? { text: `Median ${round(med, 0)} ${unit.toLowerCase()} · middle half ${round(quantile(values, 0.25), 0)} to ${round(quantile(values, 0.75), 0)} · ${values.length} cases`, left: 0, top: 0, textStyle: { color: p.ink2, fontSize: 12, fontWeight: 'normal' } } : undefined,
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => `<b>${q.name} ${unit.toLowerCase()}</b><br/>${q.value} case${q.value === 1 ? '' : 's'}` },
      xAxis: { type: 'category', data: labels, name: unit, nameLocation: 'middle', nameGap: 26, ...axis(p, { splitLine: { show: false } }) },
      yAxis: { type: 'value', minInterval: 1, ...axis(p) },
      series: [{ type: 'bar', data: counts, barCategoryGap: '12%', itemStyle: { color: p.series[0], borderRadius: [4, 4, 0, 0] } }],
    },
  };
}

// Spread of a number for each value of a field: one dot per case plus the median.
export function strip(cases: Case[], f: Field, get: Getter, label: string, F: Fields, p: Palette, top = 10): Built {
  const groups = new Map<string, { c: Case; y: number }[]>();
  for (const c of cases) { const y = get(c); if (y === null) continue; for (const v of F.values(c, f)) groups.set(v, [...(groups.get(v) ?? []), { c, y }]); }
  const keys = [...groups.keys()].filter((k) => k !== NONE).sort((a, b) => groups.get(b)!.length - groups.get(a)!.length).slice(0, top);
  const meds = keys.map((k) => round(median(groups.get(k)!.map((q) => q.y)), 1));
  return {
    empty: !keys.length,
    table: { columns: [f.label, 'Cases', `Median ${label.toLowerCase()}`, 'Lowest', 'Highest'], rows: keys.map((k, i) => { const ys = groups.get(k)!.map((q) => q.y); return [F.label(f, k), ys.length, meds[i], Math.min(...ys), Math.max(...ys)]; }) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 20, top: 34, bottom: 4, containLabel: true },
      legend: { ...baseOption(p).legend, top: 0, left: 0, data: ['Each case', 'Median'] },
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => (q.seriesName === 'Each case' ? caseTip(q.data.c, `${esc(label)}: <b>${q.data.value[0]}</b>`) : `<b>${esc(q.name)}</b><br/>Median ${esc(label.toLowerCase())}: <b>${q.data.value[0]}</b>`) },
      xAxis: { type: 'value', name: label, nameLocation: 'middle', nameGap: 26, ...axis(p) },
      yAxis: { type: 'category', inverse: true, data: keys.map((k) => F.label(f, k)), ...axis(p, { splitLine: { show: false }, axisLabel: { color: p.ink2, fontSize: 12, width: 180, overflow: 'truncate' } }) },
      series: [
        { name: 'Each case', type: 'scatter', symbolSize: 9, itemStyle: { color: p.series[0], opacity: 0.5, borderColor: p.surface, borderWidth: 1 }, data: keys.flatMap((k, i) => groups.get(k)!.map((q) => ({ value: [q.y, i], c: q.c, id: q.c.id }))) },
        { name: 'Median', type: 'scatter', symbol: 'rect', symbolSize: [3, 20], itemStyle: { color: p.series[1] }, data: keys.map((k, i) => ({ name: F.label(f, k), value: [meds[i], i] })), z: 5 },
      ],
    },
  };
}

// Bars of equal length, one per group, divided by share. Used to compare groups of different sizes.
export function shareBars(first: string, rows: { raw: string; label: string }[], segs: { label: string; color: string }[], counts: number[][], p: Palette): Built {
  const tot = counts.map((r) => r.reduce((a, b) => a + b, 0));
  const pct = (i: number, j: number) => (tot[i] ? round((100 * counts[i][j]) / tot[i], 1) ?? 0 : 0);
  return {
    empty: !rows.length,
    table: { columns: [first, 'Cases', ...segs.map((s) => s.label)], rows: rows.map((r, i) => [r.label, tot[i], ...counts[i]]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 16, top: 58, bottom: 4, containLabel: true },
      legend: { ...baseOption(p).legend, type: 'plain', top: 0, left: 0, itemGap: 14 },
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => `<b>${esc(rows[q.dataIndex].label)}</b><br/>${esc(q.seriesName)}: <b>${q.data.n}</b> of ${tot[q.dataIndex]} case${tot[q.dataIndex] === 1 ? '' : 's'} (${q.data.value}%)<br/><span style="opacity:.6">Click to filter to this group</span>` },
      xAxis: { type: 'value', max: 100, ...axis(p), axisLabel: { color: p.muted, fontSize: 11, formatter: '{value}%' } },
      yAxis: { type: 'category', inverse: true, data: rows.map((r, i) => `${r.label}\n${tot[i]} case${tot[i] === 1 ? '' : 's'}`), ...axis(p, { axisLabel: { color: p.ink2, fontSize: 12, width: 150, overflow: 'break', lineHeight: 15 }, splitLine: { show: false } }) },
      series: segs.map((s, j) => ({
        name: s.label, type: 'bar', stack: 'all', barMaxWidth: 30, barCategoryGap: '30%',
        itemStyle: { color: s.color, borderColor: p.surface, borderWidth: 1 },
        label: { show: true, color: p.ink, fontSize: 11, textBorderColor: p.surface, textBorderWidth: 2, formatter: (q: any) => (q.data.value >= 7 ? q.data.n : '') },
        data: rows.map((r, i) => ({ value: pct(i, j), n: counts[i][j], raw: r.raw })),
      })),
    },
  };
}

// One dot per case on two measures of choice, sized by a third and coloured by a field.
// Axis ranges come from "scope" (not just the cases drawn) so two charts side by side line up.
export interface DotCfg { x: string; y: string; size: string; color: string }
export const DOT_DATE = 'disclosed';
export function dots(cases: Case[], scope: Case[], cfg: DotCfg, F: Fields, p: Palette): Built & { n: number } {
  const name = (k: string) => (k === DOT_DATE ? 'Date first reported' : k === 'danger_score' ? 'Danger score' : F.get(k).label);
  const val = (c: Case, k: string) => (k === DOT_DATE ? ts(c.disclosed) : k === 'danger_score' ? c.danger_score : F.num(c, F.get(k)));
  const show = (k: string, v: number | null) => (v === null ? 'n/a' : k === DOT_DATE ? fmtDate(new Date(v).toISOString().slice(0, 10)) : String(v));
  const ext = (k: string) => { const vs = scope.map((c) => val(c, k)).filter((n): n is number => n !== null); return vs.length ? [Math.min(...vs), Math.max(...vs)] : [0, 1]; };
  const ex = ext(cfg.x); const ey = ext(cfg.y); const es = cfg.size === 'none' ? [0, 1] : ext(cfg.size);
  const f = F.get(cfg.color);
  const pts = cases.map((c) => ({ c, x: val(c, cfg.x), y: val(c, cfg.y), s: cfg.size === 'none' ? null : val(c, cfg.size) })).filter((q): q is { c: Case; x: number; y: number; s: number | null } => q.x !== null && q.y !== null);
  const radius = (s: number | null) => (cfg.size === 'none' ? 10 : s === null ? 6 : 7 + 13 * Math.sqrt((s - es[0]) / Math.max(1e-9, es[1] - es[0])));
  // Cases with identical values would hide each other: fan them out around the true spot.
  const stepX = Math.max(1e-9, ex[1] - ex[0]) / 30; const stepY = Math.max(1e-9, ey[1] - ey[0]) / 30;
  const seen = new Map<string, number>();
  const place = (q: { x: number; y: number }) => { const k = `${q.x}|${q.y}`; const n = seen.get(k) ?? 0; seen.set(k, n + 1); const r = Math.sqrt(n); return [q.x + Math.cos(n * 2.4) * r * stepX, q.y + Math.sin(n * 2.4) * r * stepY]; };
  const groups = new Map<string, { value: number[]; c: Case; id: string; q: { x: number; y: number; s: number | null }; symbolSize: number }[]>();
  for (const q of [...pts].sort((a, b) => (b.s ?? 0) - (a.s ?? 0))) {
    const v0 = F.values(q.c, f)[0]; const v = F.fold(f, [v0]).folded.size ? OTHER : v0;
    groups.set(v, [...(groups.get(v) ?? []), { value: place(q), c: q.c, id: q.c.id, q, symbolSize: radius(q.s) }]);
  }
  const keys = F.sort(f, [...groups.keys()].filter((k) => k !== OTHER)).concat(groups.has(OTHER) ? [OTHER] : []);
  const ax = (k: string, e: number[], step: number) => (k === DOT_DATE
    ? { type: 'time', min: e[0] - step * 2, max: e[1] + step * 2 }
    : { type: 'value', min: Math.min(0, e[0]) - step * 2, max: e[1] + step * 2, minInterval: 1, axisLabel: { color: p.muted, fontSize: 11, showMinLabel: false, showMaxLabel: false } });
  return {
    n: pts.length, empty: !pts.length,
    table: { columns: ['Case', name(cfg.x), name(cfg.y), ...(cfg.size === 'none' ? [] : [name(cfg.size)]), f.label], rows: pts.map((q) => [q.c.title, cfg.x === DOT_DATE ? q.c.disclosed : q.x, cfg.y === DOT_DATE ? q.c.disclosed : q.y, ...(cfg.size === 'none' ? [] : [q.s]), F.label(f, F.values(q.c, f)[0])]) },
    option: {
      ...baseOption(p),
      grid: { left: 8, right: 16, top: 66, bottom: 26, containLabel: true },
      legend: { ...baseOption(p).legend, top: 0, left: 0 },
      tooltip: { ...baseOption(p).tooltip, trigger: 'item', formatter: (q: any) => caseTip(q.data.c, `${esc(name(cfg.x))}: <b>${show(cfg.x, q.data.q.x)}</b><br/>${esc(name(cfg.y))}: <b>${show(cfg.y, q.data.q.y)}</b>${cfg.size === 'none' ? '' : `<br/>${esc(name(cfg.size))}: <b>${show(cfg.size, q.data.q.s)}</b>`}<br/>${esc(f.label)}: ${esc(F.values(q.data.c, f).map((v) => F.label(f, v)).join(', '))}`) },
      xAxis: { name: name(cfg.x), nameLocation: 'middle', nameGap: 26, ...axis(p), ...ax(cfg.x, ex, stepX) },
      yAxis: { name: name(cfg.y), nameLocation: 'end', ...axis(p, { nameTextStyle: { color: p.muted, fontSize: 11, align: 'left' } }), ...ax(cfg.y, ey, stepY) },
      series: keys.map((k) => ({
        name: k === OTHER ? 'Other' : F.label(f, k), type: 'scatter', data: groups.get(k),
        itemStyle: { color: k === OTHER ? p.other : F.color(f, k, p), opacity: 0.72, borderColor: p.surface, borderWidth: 1.5 },
        emphasis: { itemStyle: { opacity: 1, borderColor: p.ink, borderWidth: 1.5 } },
      })),
    },
  };
}

export { DATE_LABEL };
