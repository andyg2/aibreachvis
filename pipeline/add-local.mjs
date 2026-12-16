// Fold case drafts written in the session into the local data.
// Reads data/work/drafts/*.json, each { cases: [ { case, reach, assessment } ] } in the shape set
// out in pipeline/AIID-REVIEW.md. Cases go to data/local/cases.json and data/local/reach.json,
// their assessments to data/overlay/parts/local-drafts.json.
// A merged draft file is moved to data/work/drafts/done/ so it is never applied twice.
// Usage: node pipeline/add-local.mjs [--dry]
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DATA, P, parseArgs, readJson, writeJson } from './lib/common.mjs';

const { flags } = parseArgs();
const dir = join(P.work, 'drafts');
const ENUM = {
  outcome_status: ['succeeded', 'mixed', 'blocked', 'unresolved', 'attempted'],
  attribution: ['acknowledged by developer', 'named by evaluator', 'named by affected party', 'linked by researchers', 'not attributed'],
  category: ['containment', 'task_scope', 'access', 'publication', 'coordination', 'scope_unclear'],
};
const CARD = { containment: 'Technical restrictions', task_scope: 'Task scope', access: 'Unauthorised access', publication: 'Unauthorised publication', coordination: 'Coordination beyond scope', scope_unclear: 'Scope unresolved' };
const SRC_TYPES = ['developer', 'affected', 'independent', 'evaluator', 'government'];
const REQUIRED = ['id', 'title', 'developers', 'model', 'task', 'action', 'outcome', 'outcome_status', 'location', 'caveat', 'lab', 'attribution', 'category', 'disclosed', 'evidence_status', 'sources', 'context', 'display'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Typographic dashes are not used anywhere in this project.
const clean = (v) => (typeof v === 'string' ? v.replace(/\s*[—–]\s*/g, ' - ') : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v);

const upstreamIds = new Set(readJson(P.upstreamCases).map((c) => c.id));
const local = readJson(P.localCases, []);
const reach = readJson(P.localReach, { status: 'local', cases: {} });
const partFile = join(DATA, 'overlay', 'parts', 'local-drafts.json');
const part = readJson(partFile, { cases: {}, format_feedback: { missing_fields: [], missing_values: [], unclear_definitions: [], record_issues: [] } });
let problems = 0; const added = []; const files = [];
const bad = (id, msg) => { console.log(`  PROBLEM ${id}: ${msg}`); problems++; };

for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith('.json')).sort() : []) {
  files.push(f);
  for (const r of clean(readJson(join(dir, f))).cases ?? []) {
    const c = r.case ?? {};
    for (const k of REQUIRED) if (c[k] === undefined || c[k] === null || c[k] === '') bad(c.id, `missing ${k}`);
    for (const [k, allowed] of Object.entries(ENUM)) if (!allowed.includes(c[k])) bad(c.id, `${k} "${c[k]}" not allowed`);
    if (upstreamIds.has(c.id)) bad(c.id, 'id clashes with an upstream case');
    if ((c.title ?? '').length > 70) bad(c.id, 'title over 70 characters');
    for (const k of ['disclosed', 'discovered', 'activity_start', 'activity_end', 'report_first_posted']) if (c[k] && !DAY.test(c[k])) bad(c.id, `${k} "${c[k]}" is not a date`);
    for (const s of c.sources ?? []) { if (!s.id || !s.url || !s.title) bad(c.id, 'source without id, url or title'); if (!SRC_TYPES.includes(s.type)) bad(c.id, `source type "${s.type}"`); }
    if (!(c.sources ?? []).length) bad(c.id, 'no sources');
    if (!(r.reach?.achieved >= 1 && r.reach.achieved <= 4)) bad(c.id, 'reach.achieved must be 1 to 4');
    if (!r.assessment) bad(c.id, 'no assessment');
    if (c.display) { c.display.card_label = CARD[c.category] ?? c.display.card_label; c.display.summary ??= c.title; }
    c.added_on = local.find((x) => x.id === c.id)?.added_on ?? new Date().toISOString().slice(0, 10);
    const at = local.findIndex((x) => x.id === c.id);
    if (at >= 0) local[at] = c; else local.push(c);
    reach.cases[c.id] = { achieved: r.reach?.achieved ?? null, attempted: r.reach?.attempted ?? null, note: r.reach?.note ?? null };
    if (r.assessment) part.cases[c.id] = r.assessment;
    added.push(c.id);
  }
}
console.log(`Drafts: ${added.join(', ') || 'none'}. Local cases now: ${local.length}. Problems: ${problems}.`);
if (flags.dry || problems) process.exit(problems ? 1 : 0);
writeJson(P.localCases, local);
writeJson(P.localReach, reach);
writeJson(partFile, part);
mkdirSync(join(dir, 'done'), { recursive: true });
for (const f of files) renameSync(join(dir, f), join(dir, 'done', f));
console.log('Next: node pipeline/merge-assessments.mjs, then npm run data:fetch && npm run data:extract, then npm run data:compile.');
