// Fold assessment part files into data/overlay/assessments.json.
// A part file is any JSON in data/overlay/parts/ shaped { cases: { <id>: {...} }, format_feedback?: {...} }.
// Later files win for the same case. Values are checked against schema/fields.json.
// Usage: node pipeline/merge-assessments.mjs [--strict]
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { P, DATA, loadCases, parseArgs, readJson, writeJson } from './lib/common.mjs';
import { validateAssessment } from './lib/validate.mjs';

const { flags } = parseArgs();
const partsDir = join(DATA, 'overlay', 'parts');
const registry = readJson(P.fields);
const known = new Set(loadCases().map((c) => c.id));
const store = readJson(P.assessments, { schema_version: registry.version, cases: {} });
const feedback = { missing_fields: [], missing_values: [], unclear_definitions: [], record_issues: [] };
let problems = 0; let merged = 0;
const files = existsSync(partsDir) ? readdirSync(partsDir).filter((f) => f.endsWith('.json')).sort((a, b) => statSync(join(partsDir, a)).mtimeMs - statSync(join(partsDir, b)).mtimeMs) : [];
for (const f of files) {
  let part;
  try { part = readJson(join(partsDir, f)); } catch (e) { console.log(`SKIPPED ${f}: not valid JSON (${e.message})`); problems++; continue; }
  for (const [id, a] of Object.entries(part.cases ?? {})) {
    if (!known.has(id)) { console.log(`${f}: unknown case id "${id}"`); problems++; continue; }
    const errs = validateAssessment(a, registry);
    for (const e of errs) console.log(`${f}: ${id}: ${e}`);
    problems += errs.length;
    const prev = store.cases[id];
    const { assessed_on: _a, schema_version: _s, ...body } = a;
    const same = prev && JSON.stringify({ ...prev, assessed_on: undefined, schema_version: undefined }) === JSON.stringify({ ...body, assessed_on: undefined, schema_version: undefined });
    store.cases[id] = { ...body, assessed_on: same ? prev.assessed_on : new Date().toISOString().slice(0, 10), schema_version: registry.version };
    merged++;
  }
  for (const k of Object.keys(feedback)) for (const item of part.format_feedback?.[k] ?? []) feedback[k].push({ ...item, from: f });
}
store.schema_version = registry.version;
writeJson(P.assessments, store);
writeJson(join(P.work, 'format-feedback.json'), feedback);
const missing = [...known].filter((id) => !store.cases[id]);
console.log(`Merged ${merged} assessments from ${files.length} part files. Assessed ${Object.keys(store.cases).length}/${known.size} cases. Validation problems: ${problems}.`);
if (missing.length) console.log(`Not yet assessed: ${missing.join(', ')}`);
console.log(`Format feedback collected: ${feedback.missing_fields.length} field ideas, ${feedback.missing_values.length} value ideas, ${feedback.unclear_definitions.length} definition notes, ${feedback.record_issues.length} record issues -> data/work/format-feedback.json`);
if (flags.strict && problems) process.exit(1);
