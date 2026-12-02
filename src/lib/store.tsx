// App state: the loaded corpus, the active filters, the danger-score weights and the theme.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Case, Corpus, Scoring } from './types';
import { Fields } from './fields';
import { danger } from './score';
import { PALETTES, currentMode, type Mode, type Palette } from './theme';

export interface Filters { sel: Record<string, string[]>; from: string; to: string; q: string; assessedOnly: boolean }
const EMPTY: Filters = { sel: {}, from: '', to: '', q: '', assessedOnly: false };

interface Store {
  corpus: Corpus; fields: Fields;
  all: Case[]; cases: Case[]; // all = whole corpus with live scores, cases = after filters
  filters: Filters; setFilters: (f: Filters) => void; toggle: (key: string, value: string) => void; clear: () => void;
  scoring: Scoring; setScoring: (s: Scoring) => void; resetScoring: () => void; scoringChanged: boolean;
  mode: Mode; palette: Palette; setMode: (m: Mode) => void;
}
const Ctx = createContext<Store | null>(null);
export const useStore = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('Store not ready');
  return s;
};

function matches(c: Case, f: Filters, fields: Fields): boolean {
  if (f.assessedOnly && !c.assessed) return false;
  if (f.from && (c.disclosed ?? '') < f.from) return false;
  if (f.to && (c.disclosed ?? '') > f.to) return false;
  for (const [key, vals] of Object.entries(f.sel)) {
    if (!vals.length) continue;
    const have = fields.values(c, fields.get(key));
    if (!vals.some((v) => have.includes(v))) return false;
  }
  if (f.q) {
    const hay = `${c.title} ${c.summary} ${c.model} ${c.lab} ${c.action} ${c.outcome} ${c.location_label ?? ''}`.toLowerCase();
    if (!f.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

export function StoreProvider({ corpus, children }: { corpus: Corpus; children: ReactNode }) {
  const fields = useMemo(() => new Fields(corpus), [corpus]);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [scoring, setScoring] = useState<Scoring>(corpus.scoring);
  const [mode, setModeState] = useState<Mode>(currentMode());

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setModeState(currentMode());
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const setMode = useCallback((m: Mode) => {
    document.documentElement.dataset.theme = m;
    try { localStorage.setItem('theme', m); } catch { /* private mode */ }
    setModeState(m);
  }, []);

  const all = useMemo(() => corpus.cases.map((c) => ({ ...c, danger_score: danger(c, scoring) })), [corpus, scoring]);
  const cases = useMemo(() => all.filter((c) => matches(c, filters, fields)), [all, filters, fields]);
  const toggle = useCallback((key: string, value: string) => setFilters((f) => {
    const cur = f.sel[key] ?? [];
    const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    const sel = { ...f.sel, [key]: next };
    if (!next.length) delete sel[key];
    return { ...f, sel };
  }), []);
  const clear = useCallback(() => setFilters(EMPTY), []);
  const resetScoring = useCallback(() => setScoring(corpus.scoring), [corpus]);

  const value: Store = {
    corpus, fields, all, cases, filters, setFilters, toggle, clear,
    scoring, setScoring, resetScoring, scoringChanged: JSON.stringify(scoring) !== JSON.stringify(corpus.scoring),
    mode, palette: PALETTES[mode], setMode,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// Minimal hash router: "#/trends", "#/case/<id>".
export function useRoute(): { path: string; arg: string | null } {
  const read = () => {
    const parts = window.location.hash.replace(/^#\/?/, '').split('/');
    return { path: parts[0] || 'overview', arg: parts[1] ? decodeURIComponent(parts[1]) : null };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
export const go = (path: string) => { window.location.hash = `#/${path}`; };
