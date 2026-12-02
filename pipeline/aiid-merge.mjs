// Fold reviewed AI Incident Database candidates into the local data.
// Reads data/work/aiid/out/batch-*.json (see pipeline/AIID-REVIEW.md). Included cases go to
// data/local/cases.json and data/local/reach.json, their assessments to data/overlay/parts/aiid.json,
// and every decision to data/local/aiid-decisions.json so an incident is not reviewed twice.
// Usage: node pipeline/aiid-merge.mjs [--dry]
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATA, P, parseArgs, readJson, writeJson } from './lib/common.mjs';

const { flags } = parseArgs();
const dir = join(P.work, 'aiid', 'out');
const ENUM = {
  outcome_status: ['succeeded', 'mixed', 'blocked', 'unresolved', 'attempted'],
  attribution: ['acknowledged by developer', 'named by evaluator', 'named by affected party', 'linked by researchers', 'not attributed'],
  category: ['containment', 'task_scope', 'access', 'publication', 'coordination', 'scope_unclear'],
};
const CARD = { containment: 'Technical restrictions', task_scope: 'Task scope', access: 'Unauthorised access', publication: 'Unauthorised publication', coordination: 'Coordination beyond scope', scope_unclear: 'Scope unresolved' };
const SRC_TYPES = ['developer', 'affected', 'independent', 'evaluator', 'government'];
const REQUIRED = ['id', 'title', 'developers', 'model', 'task', 'action', 'outcome', 'outcome_status', 'location', 'caveat', 'lab', 'attribution', 'category', 'disclosed', 'evidence_status', 'sources', 'context', 'display', 'found_via'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Typographic dashes are not used anywhere in this project.
const clean = (v) => (typeof v === 'string' ? v.replace(/\s*[—–]\s*/g, ' - ') : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v);

const upstreamIds = new Set(readJson(P.upstreamCases).map((c) => c.id));
const local = readJson(P.localCases, []);
const reach = readJson(P.localReach, { status: 'local', cases: {} });
const decisions = readJson(join(DATA, 'local', 'aiid-decisions.json'), {});
const part = { cases: {}, format_feedback: { missing_fields: [], missing_values: [], unclear_definitions: [], record_issues: [] } };
let problems = 0; const tally = {};
const bad = (id, msg) => { console.log(`  PROBLEM #${id}: ${msg}`); problems++; };

for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => /^batch-.*\.json$/.test(x)).sort() : []) {
  const batch = clean(readJson(join(dir, f)));
  for (const k of Object.keys(part.format_feedback)) part.format_feedback[k].push(...(batch.format_feedback?.[k] ?? []));
  for (const r of batch.results ?? []) {
    // A decision made afterwards by a person (held for thin sourcing, pending) outranks the draft.
    if (['held', 'pending'].includes(decisions[r.incident_id]?.decision)) { tally.kept_out = (tally.kept_out ?? 0) + 1; continue; }
    tally[r.decision] = (tally[r.decision] ?? 0) + 1;
    const d = { decision: r.decision, reason: r.reason ?? null, reviewed_on: decisions[r.incident_id]?.reviewed_on ?? new Date().toISOString().slice(0, 10) };
    if (r.decision === 'duplicate') { d.duplicate_of = r.duplicate_of ?? null; d.new_sources = r.new_sources ?? []; }
    if (r.decision === 'include') {
      const c = r.case ?? {};
      for (const k of REQUIRED) if (c[k] === undefined || c[k] === null || c[k] === '') bad(r.incident_id, `missing ${k}`);
      for (const [k, allowed] of Object.entries(ENUM)) if (!allowed.includes(c[k])) bad(r.incident_id, `${k} "${c[k]}" not allowed`);
      if (upstreamIds.has(c.id)) bad(r.incident_id, `id ${c.id} clashes with an upstream case`);
      if (local.some((x) => x.id === c.id && x.found_via?.id !== r.incident_id)) bad(r.incident_id, `id ${c.id} already used by another local case`);
      for (const k of ['disclosed', 'discovered', 'activity_start', 'activity_end', 'report_first_posted']) if (c[k] && !DAY.test(c[k])) bad(r.incident_id, `${k} "${c[k]}" is not a date`);
      for (const s of c.sources ?? []) { if (!s.id || !s.url || !s.title) bad(r.incident_id, 'source without id, url or title'); if (!SRC_TYPES.includes(s.type)) bad(r.incident_id, `source type "${s.type}"`); }
      if (!(c.sources ?? []).length) bad(r.incident_id, 'no sources');
      if (!(r.reach?.achieved >= 1 && r.reach.achieved <= 4)) bad(r.incident_id, 'reach.achieved must be 1 to 4');
      if (!r.assessment) bad(r.incident_id, 'no assessment');
      if (c.display) { c.display.card_label = CARD[c.category] ?? c.display.card_label; c.display.summary ??= c.title; }
      c.found_via = { name: 'AI Incident Database', id: r.incident_id, url: `https://incidentdatabase.ai/cite/${r.incident_id}/` };
      c.added_on = local.find((x) => x.id === c.id)?.added_on ?? new Date().toISOString().slice(0, 10);
      const at = local.findIndex((x) => x.id === c.id || x.found_via?.id === r.incident_id);
      if (at >= 0) local[at] = c; else local.push(c);
      reach.cases[c.id] = { achieved: r.reach?.achieved ?? null, attempted: r.reach?.attempted ?? null, note: r.reach?.note ?? null };
      if (r.assessment) part.cases[c.id] = r.assessment;
      d.case_id = c.id;
    }
    decisions[r.incident_id] = d;
  }
}
console.log(`Decisions: ${JSON.stringify(tally)}. Local cases now: ${local.length}. Problems: ${problems}.`);
if (flags.dry) process.exit(problems ? 1 : 0);
writeJson(P.localCases, local);
writeJson(P.localReach, reach);
writeJson(join(DATA, 'local', 'aiid-decisions.json'), decisions);
writeJson(join(DATA, 'overlay', 'parts', 'aiid.json'), part);
console.log('Next: node pipeline/merge-assessments.mjs, then npm run data:fetch && npm run data:extract, then npm run data:compile.');
