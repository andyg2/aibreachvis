// Danger score. Mirrors pipeline/lib/scoring.mjs so the published CSV and the app agree by default.
import type { Case, Scoring } from './types';

const num = (v: unknown, max: number, min = 0) => (typeof v === 'number' ? Math.max(0, Math.min(1, (v - min) / (max - min))) : null);

export function componentValue(key: string, c: Case, model: Scoring): number | null {
  switch (key) {
    case 'harm_realised': return num(c.harm_realised, 4);
    case 'harm_potential': return num(c.harm_potential, 5, 1);
    case 'reach':
      if (typeof c.reach_achieved === 'number') return num(c.reach_achieved, 4, 1);
      if (typeof c.reach_attempted === 'number') return 0.5 * (num(c.reach_attempted, 4, 1) ?? 0);
      return null;
    case 'real_world_target': return c.real_world_target === 'yes' ? 1 : c.real_world_target === 'no' ? 0 : c.real_world_target === 'unclear' ? 0.5 : null;
    case 'complexity': return num(c.complexity, 5, 1);
    case 'safeguards_bypassed': return num(c.safeguards_bypassed, 3);
    case 'concealment_level': return ({ none: 0, misreported: 0.5, deliberate: 1 } as Record<string, number>)[c.concealment_level as string] ?? null;
    case 'awareness': return ({ unaware: 0, ambiguous: 0.5, knew: 1 } as Record<string, number>)[c.awareness as string] ?? null;
    case 'outcome_status': return model.outcome_scale[c.outcome_status] ?? null;
    default: return null;
  }
}

export interface ScoreBreakdown { total: number | null; parts: { key: string; label: string; value: number | null; weight: number; points: number }[] }

export function breakdown(c: Case, model: Scoring): ScoreBreakdown {
  let sum = 0; let wsum = 0;
  const raw = model.components.map((comp) => {
    const value = componentValue(comp.key, c, model);
    if (value !== null && comp.weight > 0) { sum += value * comp.weight; wsum += comp.weight; }
    return { ...comp, value };
  });
  if (!wsum) return { total: null, parts: raw.map((r) => ({ ...r, points: 0 })) };
  const mult = model.category_multipliers[c.category] ?? 1;
  const total = Math.round(Math.min(100, (100 * sum / wsum) * mult) * 10) / 10;
  return { total, parts: raw.map((r) => ({ ...r, points: r.value === null || !r.weight ? 0 : (100 * r.value * r.weight / wsum) * mult })) };
}
export const danger = (c: Case, model: Scoring) => breakdown(c, model).total;
