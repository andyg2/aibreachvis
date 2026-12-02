// Thin wrapper around ECharts: creates the chart, keeps it sized, re-applies options,
// and offers a table view of the same numbers for people who prefer or need one.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as echarts from 'echarts';
import { downloadCsv } from '../lib/export';

export type EOption = Record<string, unknown>;
export interface TableData { columns: string[]; rows: (string | number | null)[][] }

interface Props {
  option: EOption; height?: number; onClick?: (params: any) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
  gl?: boolean; // needs the 3D extension, loaded on demand
}

let glLoaded: Promise<unknown> | null = null;

export function EChart({ option, height = 320, onClick, gl }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const click = useRef(onClick);
  click.current = onClick;
  const [ready, setReady] = useState(!gl);

  useEffect(() => {
    if (!gl) return;
    glLoaded ??= import('echarts-gl');
    let live = true;
    glLoaded.then(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [gl]);

  useEffect(() => {
    if (!ready || !ref.current) return;
    const inst = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    chart.current = inst;
    inst.on('click', (p) => click.current?.(p));
    const ro = new ResizeObserver(() => inst.resize());
    ro.observe(ref.current);
    return () => { ro.disconnect(); inst.dispose(); chart.current = null; };
  }, [ready]);

  useEffect(() => {
    if (ready) chart.current?.setOption(option, { notMerge: true });
  }, [option, ready]);

  return <div ref={ref} style={{ height, width: '100%', cursor: onClick ? 'pointer' : undefined }} role="img" />;
}

// A titled panel holding a chart, with an optional "Table" switch.
export function Panel({ title, note, children, table, controls, wide }: { title: string; note?: ReactNode; children: ReactNode; table?: TableData; controls?: ReactNode; wide?: boolean }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`panel${wide ? ' wide' : ''}`}>
      <header className="panel-head">
        <div>
          <h3>{title}</h3>
          {note && <p className="note">{note}</p>}
        </div>
        <div className="panel-tools">
          {controls}
          {table && <button className="ghost" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>{asTable ? 'Chart' : 'Table'}</button>}
          {table && <button className="ghost" onClick={() => downloadCsv(title, table)} title="Download the numbers behind this chart as a CSV file">CSV</button>}
        </div>
      </header>
      {asTable && table ? (
        <div className="table-wrap" style={{ maxHeight: 360 }}>
          <table className="data">
            <thead><tr>{table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className={typeof v === 'number' ? 'num' : ''}>{v ?? ''}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : children}
    </section>
  );
}

export function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string; group?: string }[] }) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  return (
    <label className="select">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {groups.map((g) => g
          ? <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>
          : options.filter((o) => !o.group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>))}
      </select>
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
