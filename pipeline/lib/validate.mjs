// Check one case's assessed fields against the field registry. Returns a list of problems.
export function validateAssessment(a, registry) {
  const errs = [];
  const assessed = registry.fields.filter((f) => f.origin === 'assessed');
  for (const f of assessed) {
    const v = a[f.key];
    const allowed = f.values ? new Set(f.values.map((x) => x.v)) : null;
    if (v === undefined) { errs.push(`missing field "${f.key}"`); continue; }
    if (f.kind === 'multi') {
      if (!Array.isArray(v)) { errs.push(`"${f.key}" must be a list`); continue; }
      if (allowed && !f.open) for (const x of v) if (!allowed.has(x)) errs.push(`"${f.key}" has unknown value "${x}"`);
    } else if (f.kind === 'number') {
      if (v !== null && typeof v !== 'number') errs.push(`"${f.key}" must be a number or null`);
    } else if (allowed && !f.open) {
      if (v !== null && !allowed.has(v)) errs.push(`"${f.key}" has unknown value ${JSON.stringify(v)}`);
    } else if (f.open && v !== null && typeof v !== 'string') {
      errs.push(`"${f.key}" must be text`);
    }
  }
  const knownKeys = new Set([...registry.fields.map((f) => f.key), 'rationale', 'gaps', 'assessed_from', 'assessed_on', 'schema_version']);
  for (const k of Object.keys(a)) if (!knownKeys.has(k)) errs.push(`field "${k}" is not in the registry`);
  for (const k of ['rationale', 'gaps']) if (typeof a[k] === 'string' && /[–—]/.test(a[k])) errs.push(`"${k}" contains a long dash`);
  return errs;
}
