// Three-dimensional views: a scatter, a bar landscape and a force-directed network.
import { useEffect, useMemo, useRef, useState } from 'react';
import { EChart, Empty, Panel, Select } from '../components/EChart';
import { esc, fmtDate, NONE, OTHER, period, periodLabel, periodRange } from '../lib/fields';
import { go, useStore } from '../lib/store';
import type { Case } from '../lib/types';
import { measureLabel, useDimOptions } from './Overview';

const openCase = (p: any) => { const id = p?.data?.id; if (id) go(`case/${id}`); };

export function Space() {
  const { cases, fields, palette: p, mode } = useStore();
  const { dims, nums } = useDimOptions();
  const [yk, setYk] = useState('complexity'); const [zk, setZk] = useState('danger_score');
  const [color, setColor] = useState('category'); const [barDim, setBarDim] = useState('category');
  const val = (c: Case, k: string) => (k === 'danger_score' ? c.danger_score : fields.num(c, fields.get(k)));
  const ax = { axisLine: { lineStyle: { color: p.axis } }, axisLabel: { color: p.muted, fontSize: 10 }, nameTextStyle: { color: p.ink2, fontSize: 12 }, splitLine: { lineStyle: { color: p.grid } }, axisPointer: { lineStyle: { color: p.muted } } };

  const scatter = useMemo(() => {
    const f = fields.get(color);
    const pts = cases.map((c) => ({ c, x: c.disclosed ? Date.parse(c.disclosed + 'T00:00:00Z') : null, y: val(c, yk), z: val(c, zk) })).filter((q) => q.x !== null && q.y !== null && q.z !== null);
    const groups = new Map<string, typeof pts>();
    for (const q of pts) { const v0 = fields.values(q.c, f)[0]; const v = fields.fold(f, [v0]).folded.size ? OTHER : v0; groups.set(v, [...(groups.get(v) ?? []), q]); }
    const keys = fields.sort(f, [...groups.keys()].filter((k) => k !== OTHER)).concat(groups.has(OTHER) ? [OTHER] : []);
    return {
      n: pts.length,
      table: { columns: ['Case', 'Reported', measureLabel(yk, fields), measureLabel(zk, fields), f.label], rows: pts.map((q) => [q.c.title, q.c.disclosed, q.y, q.z, fields.label(f, fields.values(q.c, f)[0])]) },
      option: {
        backgroundColor: 'transparent',
        legend: { top: 0, left: 0, textStyle: { color: p.ink2, fontSize: 12 }, type: 'scroll' },
        tooltip: { backgroundColor: p.surface, borderColor: p.axis, textStyle: { color: p.ink, fontSize: 12 }, formatter: (q: any) => `<b>${esc(q.data.c.title)}</b><br/>${esc(q.data.c.lab)} · ${fmtDate(q.data.c.disclosed)}<br/>${esc(measureLabel(yk, fields))}: <b>${q.data.value[1]}</b><br/>${esc(measureLabel(zk, fields))}: <b>${q.data.value[2]}</b>` },
        grid3D: { boxWidth: 170, boxDepth: 90, boxHeight: 80, top: 10, viewControl: { alpha: 18, beta: 28, distance: 215, autoRotate: false }, axisLine: { lineStyle: { color: p.axis } }, splitLine: { lineStyle: { color: p.grid } }, axisPointer: { lineStyle: { color: p.muted } }, light: { main: { intensity: 1.1 }, ambient: { intensity: 0.5 } }, environment: 'none' },
        xAxis3D: { type: 'value', name: 'Reported', min: 'dataMin', max: 'dataMax', ...ax, axisLabel: { color: p.muted, fontSize: 10, formatter: (v: number) => periodLabel(new Date(v).toISOString().slice(0, 7)) } },
        yAxis3D: { type: 'value', name: measureLabel(yk, fields), ...ax },
        zAxis3D: { type: 'value', name: measureLabel(zk, fields), ...ax },
        series: keys.map((k) => ({
          name: k === OTHER ? 'Other' : fields.label(f, k), type: 'scatter3D', symbolSize: 11,
          itemStyle: { color: k === OTHER ? p.other : fields.color(f, k, p), opacity: 0.9, borderColor: p.surface, borderWidth: 1 },
          emphasis: { itemStyle: { borderColor: p.ink, borderWidth: 2 }, label: { show: false } },
          // A little sideways spread so cases with the same values do not hide each other.
          data: groups.get(k)!.map((q, i) => ({ value: [q.x, (q.y as number) + ((i % 5) - 2) * 0.03, q.z], c: q.c, id: q.c.id })),
        })),
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cases, yk, zk, color, fields, p]);

  const bars = useMemo(() => {
    const f = fields.get(barDim);
    const dated = cases.filter((c) => c.disclosed);
    const periods = periodRange(dated.map((c) => c.disclosed as string), 'month');
    const present = fields.present(dated, f).filter((v) => v !== NONE);
    const { shown } = fields.fold(f, present);
    const keys = shown.slice(0, 12);
    const grid = new Map<string, number>();
    for (const c of dated) for (const v of fields.values(c, f)) { const k = `${period(c.disclosed as string, 'month')}|${v}`; grid.set(k, (grid.get(k) ?? 0) + 1); }
    const data: { value: number[]; itemStyle: { color: string } }[] = [];
    periods.forEach((pd, i) => keys.forEach((k, j) => { const n = grid.get(`${pd}|${k}`) ?? 0; if (n) data.push({ value: [i, j, n], itemStyle: { color: fields.color(f, k, p) } }); }));
    return {
      n: data.length,
      table: { columns: ['Month', ...keys.map((k) => fields.label(f, k))], rows: periods.map((pd) => [periodLabel(pd), ...keys.map((k) => grid.get(`${pd}|${k}`) ?? 0)]) },
      option: {
        backgroundColor: 'transparent',
        tooltip: { backgroundColor: p.surface, borderColor: p.axis, textStyle: { color: p.ink, fontSize: 12 }, formatter: (q: any) => `<b>${esc(fields.label(f, keys[q.data.value[1]]))}</b><br/>${periodLabel(periods[q.data.value[0]])}: <b>${q.data.value[2]}</b> case${q.data.value[2] === 1 ? '' : 's'}` },
        grid3D: { boxWidth: 190, boxDepth: Math.min(140, 30 + keys.length * 14), boxHeight: 70, viewControl: { alpha: 24, beta: 32, distance: 240 }, axisLine: { lineStyle: { color: p.axis } }, splitLine: { lineStyle: { color: p.grid } }, light: { main: { intensity: 1.2, shadow: false }, ambient: { intensity: 0.45 } }, environment: 'none' },
        xAxis3D: { type: 'category', data: periods.map(periodLabel), name: '', ...ax },
        yAxis3D: { type: 'category', data: keys.map((k) => fields.label(f, k)), name: '', ...ax, axisLabel: { color: p.ink2, fontSize: 10, interval: 0 } },
        zAxis3D: { type: 'value', name: 'Cases', minInterval: 1, ...ax },
        series: [{ type: 'bar3D', data, shading: 'lambert', bevelSize: 0.2, barSize: 6, emphasis: { itemStyle: { color: p.ink }, label: { show: false } } }],
      },
    };
  }, [cases, barDim, fields, p]);

  if (!cases.length) return <Empty>No cases match the current filters.</Empty>;
  return (
    <>
      <p className="lede">Drag to rotate, scroll to zoom, right-drag to pan. Three-dimensional views are good for spotting clusters and outliers; use the flat charts or the Table switch when you need to read exact values.</p>
      <div className="grid">
        <Panel wide title="Cases in three dimensions" note={`${scatter.n} cases, placed by report date and two measures of your choice. Click a dot for the case.`} table={scatter.table}
          controls={<><Select label="Depth" value={yk} onChange={setYk} options={nums} /><Select label="Height" value={zk} onChange={setZk} options={nums} /><Select label="Colour" value={color} onChange={setColor} options={dims} /></>}>
          {scatter.n ? <EChart key={`s-${mode}`} gl option={scatter.option} height={560} onClick={openCase} /> : <Empty>No cases have all three values.</Empty>}
        </Panel>
        <Panel wide title="Landscape of cases by month" note="Bar height is the number of cases reported that month for each value of the chosen field." table={bars.table}
          controls={<Select label="Rows" value={barDim} onChange={setBarDim} options={dims} />}>
          {bars.n ? <EChart key={`b-${mode}`} gl option={bars.option} height={540} /> : <Empty>No dated cases.</Empty>}
        </Panel>
        <Network />
      </div>
    </>
  );
}

// Cases linked to the things they share. Hubs are values of the chosen field.
function Network() {
  const { cases, fields, palette: p } = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const graph = useRef<any>(null);
  const fit = useRef(true); // zoom to fit once after each layout
  const [link, setLink] = useState('techniques');
  const [hover, setHover] = useState<string>('');
  const linkOpts = ['techniques', 'developers', 'models', 'affected_parties', 'harm_types', 'response', 'sensitive_data', 'source_types'].map((k) => ({ value: k, label: fields.get(k).label }));
  const data = useMemo(() => {
    const f = fields.get(link); const cat = fields.get('category');
    const hubs = new Map<string, number>();
    const links: { source: string; target: string }[] = [];
    for (const c of cases) for (const v of fields.raw(c, f)) { const s = String(v); if (['none', 'Undisclosed', 'none_stated'].includes(s)) continue; hubs.set(s, (hubs.get(s) ?? 0) + 1); links.push({ source: `c:${c.id}`, target: `h:${s}` }); }
    const nodes = [
      ...cases.map((c) => ({ id: `c:${c.id}`, caseId: c.id, name: c.title, sub: `${c.lab} · ${fmtDate(c.disclosed)}`, val: 1 + (c.danger_score ?? 20) / 18, color: fields.color(cat, c.category, p), hub: false })),
      ...[...hubs.entries()].map(([v, n]) => ({ id: `h:${v}`, caseId: null, name: fields.label(f, v), sub: `${n} case${n === 1 ? '' : 's'}`, val: 3 + n * 0.9, color: p.ink2, hub: true })),
    ];
    return { nodes, links };
  }, [cases, link, fields, p]);

  useEffect(() => {
    let dead = false; let ro: ResizeObserver | null = null;
    import('3d-force-graph').then(({ default: ForceGraph3D }) => {
      if (dead || !ref.current) return;
      const el = ref.current;
      const g = new (ForceGraph3D as any)(el, { controlType: 'orbit' })
        .width(el.clientWidth).height(560).showNavInfo(false)
        .nodeRelSize(4).nodeOpacity(0.95).nodeResolution(12)
        .linkOpacity(0.25).linkWidth(0.4).cooldownTime(4000)
        .nodeLabel(() => '')
        .onNodeHover((n: any) => { setHover(n ? `${n.name} - ${n.sub}${n.hub ? '' : ' (click to open)'}` : ''); el.style.cursor = n && !n.hub ? 'pointer' : 'grab'; })
        .onNodeClick((n: any) => { if (n.caseId) go(`case/${n.caseId}`); });
      g.onEngineStop(() => { if (fit.current) { fit.current = false; g.zoomToFit(500, 30); } });
      graph.current = g;
      ro = new ResizeObserver(() => g.width(el.clientWidth));
      ro.observe(el);
      apply();
    });
    return () => { dead = true; ro?.disconnect(); graph.current?._destructor?.(); graph.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const apply = () => {
    const g = graph.current; if (!g) return;
    fit.current = true;
    g.backgroundColor(p.surface).linkColor(() => p.muted).nodeColor((n: any) => n.color).nodeVal((n: any) => n.val)
      .graphData({ nodes: data.nodes.map((n) => ({ ...n })), links: data.links.map((l) => ({ ...l })) });
  };
  useEffect(apply, [data, p]); // eslint-disable-line react-hooks/exhaustive-deps

  const cat = fields.get('category');
  return (
    <Panel wide title="Network of cases and what they share" note="Coloured spheres are cases (colour is the boundary crossed, size is the danger score). Grey spheres are the values they share; the bigger the grey sphere, the more cases connect to it."
      controls={<Select label="Link cases by" value={link} onChange={setLink} options={linkOpts} />}
      table={{ columns: [fields.get(link).label, 'Cases'], rows: data.nodes.filter((n) => n.hub).sort((a, b) => b.val - a.val).map((n) => [n.name, n.sub]) }}>
      <div className="legend-row">{cat.values!.map((v) => <span key={String(v.v)}><i style={{ background: fields.color(cat, String(v.v), p) }} />{v.label}</span>)}<span><i style={{ background: p.ink2 }} />{fields.get(link).label}</span></div>
      <div ref={ref} className="net" />
      <div className="net-hover" aria-live="polite">{hover || 'Hover over a sphere to see what it is.'}</div>
    </Panel>
  );
}
