// Helpers that turn the field registry into chartable dimensions and measures.
import type { Case, Corpus, Field } from './types';
import type { Palette } from './theme';
import { seqColor } from './theme';

export const NONE = '(not recorded)';
const UNKNOWN = new Set(['unknown', 'Not stated', 'not_relevant']);

export class Fields {
  byKey = new Map<string, Field>();
  private rank = new Map<string, Map<string, number>>(); // stable order for open-ended fields
  constructor(public corpus: Corpus) {
    for (const f of corpus.fields) this.byKey.set(f.key, f);
    for (const f of corpus.fields) {
      if (f.values && !f.open) continue;
      const counts = new Map<string, number>();
      for (const c of corpus.cases) for (const v of this.raw(c, f)) counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
      this.rank.set(f.key, new Map([...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v], i) => [v, i])));
    }
  }
  get(key: string): Field {
    const f = this.byKey.get(key);
    if (!f) throw new Error(`Unknown field ${key}`);
    return f;
  }
  // Fields that can split a chart into groups.
  dimensions(): Field[] { return this.corpus.fields.filter((f) => f.kind === 'category' || f.kind === 'multi' || f.kind === 'ordinal'); }
  // Fields that have a number (for averages and axes).
  measures(): Field[] { return this.corpus.fields.filter((f) => f.kind === 'number' || (f.kind === 'ordinal' && this.isNumeric(f))); }
  isNumeric(f: Field): boolean { return f.kind === 'number' || (f.kind === 'ordinal' && !!f.values?.some((v) => typeof v.v === 'number' || typeof v.n === 'number')); }

  raw(c: Case, f: Field): (string | number)[] {
    const v = c[f.key];
    if (v === null || v === undefined) return [];
    return Array.isArray(v) ? (v as (string | number)[]) : [v as string | number];
  }
  // Values as strings, always at least one entry so every case lands in some bucket.
  values(c: Case, f: Field): string[] {
    const r = this.raw(c, f).map(String);
    return r.length ? r : [NONE];
  }
  label(f: Field, v: string): string {
    if (v === NONE) return f.origin === 'assessed' ? 'Not assessed' : 'Not recorded';
    return f.values?.find((x) => String(x.v) === v)?.label ?? v;
  }
  // Numeric reading of a field for one case, or null.
  num(c: Case, f: Field): number | null {
    const v = c[f.key];
    if (v === null || v === undefined || Array.isArray(v)) return null;
    if (f.kind === 'number') return typeof v === 'number' ? v : null;
    const def = f.values?.find((x) => x.v === v);
    if (def && 'n' in def) return def.n ?? null;
    return typeof v === 'number' ? v : null;
  }
  // Ordered list of the values present in a set of cases.
  present(cases: Case[], f: Field): string[] {
    const seen = new Set<string>();
    for (const c of cases) for (const v of this.values(c, f)) seen.add(v);
    return this.sort(f, [...seen]);
  }
  sort(f: Field, vals: string[]): string[] {
    const idx = (v: string) => {
      if (v === NONE) return 1e9;
      if (f.values && !f.open) { const i = f.values.findIndex((x) => String(x.v) === v); return i < 0 ? 1e8 : i; }
      return this.rank.get(f.key)?.get(v) ?? 1e8;
    };
    return [...vals].sort((a, b) => idx(a) - idx(b));
  }
  // Colour follows the value itself (its place in the registry or its overall frequency rank),
  // so filtering never repaints the values that remain.
  color(f: Field, v: string, p: Palette): string {
    if (v === NONE || UNKNOWN.has(v)) return p.other;
    if (f.kind === 'ordinal' && f.values) {
      const known = f.values.filter((x) => !UNKNOWN.has(String(x.v)));
      const i = known.findIndex((x) => String(x.v) === v);
      return i < 0 ? p.other : seqColor(p, known.length > 1 ? i / (known.length - 1) : 1, true);
    }
    const i = f.values && !f.open ? f.values.findIndex((x) => String(x.v) === v) : this.rank.get(f.key)?.get(v) ?? -1;
    return i >= 0 && i < p.series.length ? p.series[i] : p.other;
  }
  // Values beyond the eight palette slots are folded into "Other" for stacked charts.
  fold(f: Field, vals: string[]): { shown: string[]; folded: Set<string> } {
    if (f.kind === 'ordinal') return { shown: vals, folded: new Set() };
    const shown: string[] = []; const folded = new Set<string>();
    for (const v of vals) {
      if (v === NONE) { shown.push(v); continue; }
      const i = f.values && !f.open ? f.values.findIndex((x) => String(x.v) === v) : this.rank.get(f.key)?.get(v) ?? 99;
      if (i >= 0 && i < 8) shown.push(v); else folded.add(v);
    }
    return { shown, folded };
  }
}

export const OTHER = '(other)';

// Date helpers. All dates are ISO yyyy-mm-dd strings.
export type DateBasis = 'disclosed' | 'activity_end' | 'discovered';
export const DATE_LABEL: Record<DateBasis, string> = { disclosed: 'Date first reported', activity_end: 'Date it happened', discovered: 'Date discovered' };
export const ts = (s: string | null | undefined) => (s ? Date.parse(s.slice(0, 10) + 'T00:00:00Z') : null);
export function period(s: string, grain: 'month' | 'quarter'): string {
  if (grain === 'month') return s.slice(0, 7);
  return `${s.slice(0, 4)} Q${Math.floor((Number(s.slice(5, 7)) - 1) / 3) + 1}`;
}
// Every period between the first and last date, so gaps show as gaps.
export function periodRange(dates: string[], grain: 'month' | 'quarter'): string[] {
  if (!dates.length) return [];
  const sorted = [...dates].sort();
  const out: string[] = [];
  let y = Number(sorted[0].slice(0, 4)); let m = Number(sorted[0].slice(5, 7));
  const endY = Number(sorted[sorted.length - 1].slice(0, 4)); const endM = Number(sorted[sorted.length - 1].slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    const p = period(`${y}-${String(m).padStart(2, '0')}-01`, grain);
    if (out[out.length - 1] !== p) out.push(p);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const periodLabel = (p: string) => (/^\d{4}-\d{2}$/.test(p) ? `${MONTHS[Number(p.slice(5)) - 1]} ${p.slice(2, 4)}` : p);
export const fmtDate = (s: string | null | undefined) => (s ? `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}` : 'Not established');

// Small statistics kit.
export const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export function quantile(a: number[], q: number): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y); const pos = (s.length - 1) * q; const lo = Math.floor(pos);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo);
}
export const median = (a: number[]) => quantile(a, 0.5);
// Least-squares line through points; returns null when there is nothing to fit.
export function regression(pts: [number, number][]): { slope: number; intercept: number; r2: number } | null {
  const n = pts.length; if (n < 3) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n; const my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  if (!sxx) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy ? (sxy * sxy) / (sxx * syy) : 0 };
}
export const round = (v: number | null, d = 1) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));
