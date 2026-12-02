// Danger score shared by the compile step. The web app has the same logic in src/lib/score.ts.
export function componentValue(key, c, model) {
  const num = (v, max, min = 0) => (typeof v === 'number' ? Math.max(0, Math.min(1, (v - min) / (max - min))) : null);
  switch (key) {
    case 'harm_realised': return num(c.harm_realised, 4);
    case 'harm_potential': return num(c.harm_potential, 5, 1);
    case 'reach':
      if (typeof c.reach_achieved === 'number') return num(c.reach_achieved, 4, 1);
      if (typeof c.reach_attempted === 'number') return 0.5 * num(c.reach_attempted, 4, 1); // tried but did not get there
      return null;
    case 'real_world_target': return c.real_world_target === 'yes' ? 1 : c.real_world_target === 'no' ? 0 : c.real_world_target === 'unclear' ? 0.5 : null;
    case 'complexity': return num(c.complexity, 5, 1);
    case 'safeguards_bypassed': return num(c.safeguards_bypassed, 3);
    case 'concealment_level': return { none: 0, misreported: 0.5, deliberate: 1 }[c.concealment_level] ?? null;
    case 'awareness': return { unaware: 0, ambiguous: 0.5, knew: 1 }[c.awareness] ?? null;
    case 'outcome_status': return model.outcome_scale[c.outcome_status] ?? null;
    default: return null;
  }
}
export function dangerScore(c, model) {
  let sum = 0; let wsum = 0;
  for (const comp of model.components) {
    const v = componentValue(comp.key, c, model);
    if (v === null || !comp.weight) continue;
    sum += v * comp.weight; wsum += comp.weight;
  }
  if (!wsum) return null;
  const mult = model.category_multipliers?.[c.category] ?? 1;
  return Math.round(Math.min(100, (100 * sum / wsum) * mult) * 10) / 10;
}
