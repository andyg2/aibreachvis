// Compile the published corpus: upstream cases + local cases + reach + assessed fields + derived
// metrics + scrape status, written to public/data/ as JSON and CSV.
// Usage: node pipeline/compile.mjs [--strict]
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { P, DATA, ROOT, loadCases, parseArgs, readJson, writeJson, writeText, urlKey } from './lib/common.mjs';
import { validateAssessment } from './lib/validate.mjs';
import { dangerScore } from './lib/scoring.mjs';
import { pipelineStatus } from './lib/pipeline-status.mjs';

const { flags } = parseArgs();
const registry = readJson(P.fields);
const scoring = readJson(join(ROOT, 'schema', 'scoring.json'));
const upstreamMeta = readJson(join(DATA, 'upstream', 'meta.json'), { name: 'AI Overreach Tracker', author: 'Benjamin Strick', url: 'https://benjaminstrick.com/ai-overreach-tracker/', licence: 'CC BY 4.0', licence_url: 'https://creativecommons.org/licenses/by/4.0/', version: null, snapshot: null });
const reach = { ...(readJson(P.upstreamReach, { cases: {} }).cases), ...(readJson(P.localReach, { cases: {} }).cases) };
const assessments = readJson(P.assessments, { cases: {} }).cases ?? {};
const dedupe = readJson(P.dedupe, null);
const cases = loadCases();

const day = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s.slice(0, 10) + 'T00:00:00Z') : null);
const diffDays = (a, b) => (a !== null && b !== null ? Math.round((b - a) / 864e5) : null);
const setting = (label) => {
  const l = (label ?? '').toLowerCase();
  if (l.startsWith('testing')) return 'testing';
  if (l.startsWith('internal')) return 'internal';
  if (l.startsWith('real')) return 'real_world';
  if (l.startsWith('training')) return 'training';
  // anything else upstream labels as "Not disclosed"
  return 'other';
};

const scrape = (url) => {
  const key = urlKey(url);
  const raw = readJson(join(P.raw, `${key}.meta.json`), null);
  const txt = readJson(join(P.text, `${key}.json`), null);
  return { key, scraped: !!raw?.ok, method: raw?.ok ? raw.method : null, fetched_on: raw?.fetched_at?.slice(0, 10) ?? null, words: txt?.words ?? null, sha256: raw?.ok ? raw.sha256 : null };
};

let problems = 0;
const settingGroups = registry.fields.find((f) => f.key === 'setting_group')?.values ?? [];
const techFamilies = registry.fields.find((f) => f.key === 'technique_families')?.values ?? [];
const out = cases.map((c) => {
  const r = reach[c.id] ?? {};
  const a = assessments[c.id] ?? null;
  if (a) { const errs = validateAssessment(a, registry); for (const e of errs) console.log(`assessment ${c.id}: ${e}`); problems += errs.length; }
  const disclosed = day(c.disclosed); const discovered = day(c.discovered);
  const actStart = day(c.activity_start); const actEnd = day(c.activity_end) ?? actStart;
  const sources = (c.sources ?? []).map((s) => {
    const sc = scrape(s.url);
    return { id: s.id, title: s.title, publisher: s.publisher, url: s.url, type: s.type, published: s.published ?? null, updated: s.updated ?? null, locator: s.locator ?? null, archived_url: s.archived_url ?? null, doc: sc.key, scraped: sc.scraped };
  });
  const types = [...new Set(sources.map((s) => s.type).filter(Boolean))];
  const rec = {
    id: c.id, origin: c._origin, found_via: c.found_via ?? null, title: c.title, summary: c.display?.card_text ?? c.display?.summary ?? c.outcome,
    task: c.task, action: c.action, outcome: c.outcome, caveat: c.caveat ?? null,
    model: c.model, lab: c.lab, developers: c.developers ?? [],
    category: c.category, outcome_status: c.outcome_status, outcome_label: c.display?.outcome_label ?? null,
    attribution: c.attribution, evidence_status: c.evidence_status ?? null,
    setting: setting(c.context?.setting), setting_label: c.context?.setting ?? null, reached_label: c.context?.reached ?? null,
    location_label: c.location?.label ?? null, location_kind: c.location?.kind ?? null, jurisdiction: c.location?.jurisdiction ?? null,
    reach_achieved: r.achieved ?? null, reach_attempted: r.attempted ?? null, reach_max: Math.max(r.achieved ?? 0, r.attempted ?? 0) || null, reach_note: r.note ?? null,
    disclosed: c.disclosed ?? null, discovered: c.discovered ?? null, activity_start: c.activity_start ?? null, activity_end: c.activity_end ?? c.activity_start ?? null,
    activity_label: c.activity_label ?? null, discovered_label: c.discovered_label ?? null, date_notes: c.date_notes ?? null,
    report_first_posted: c.report_first_posted ?? null, report_updated: c.report_updated ?? null,
    lag_activity_to_discovery: diffDays(actEnd, discovered),
    lag_discovery_to_disclosure: diffDays(discovered, disclosed),
    lag_activity_to_disclosure: diffDays(actEnd, disclosed),
    date_quality: 1 + (actEnd !== null ? 1 : 0) + (discovered !== null ? 1 : 0),
    source_count: sources.length, source_types: types, corroboration: Math.min(3, types.length) || 1,
    sources,
    assessed: !!a,
    ...(a ?? {}),
  };
  // Negative lags mean the recorded dates are inconsistent; drop them rather than chart nonsense.
  for (const k of ['lag_activity_to_discovery', 'lag_discovery_to_disclosure', 'lag_activity_to_disclosure']) if (rec[k] !== null && rec[k] < 0) { console.log(`note: ${c.id} has a negative ${k} (${rec[k]} days); left blank`); rec[k] = null; }
  // Broad kinds of technique, in registry order.
  rec.technique_families = techFamilies.filter((fam) => (rec.techniques ?? []).some((t) => fam.includes.includes(t))).map((fam) => fam.v);
  rec.setting_group = settingGroups.find((g) => g.includes.includes(rec.setting))?.v ?? 'undisclosed';
  rec.danger_score = dangerScore(rec, scoring);
  return rec;
}).sort((x, y) => (x.disclosed ?? '').localeCompare(y.disclosed ?? '') || x.id.localeCompare(y.id));

// Unique source documents.
const docs = new Map();
for (const c of out) for (const s of c.sources) {
  const d = docs.get(s.doc) ?? { doc: s.doc, url: s.url, publisher: s.publisher, type: s.type, title: s.title, published: s.published, updated: s.updated, archived_url: s.archived_url, case_ids: [], ...(({ scraped, method, fetched_on, words }) => ({ scraped, method, fetched_on, words }))(scrape(s.url)) };
  if (!d.case_ids.includes(c.id)) d.case_ids.push(c.id);
  docs.set(s.doc, d);
}
const sources = [...docs.values()].sort((a, b) => b.case_ids.length - a.case_ids.length);

const pkg = readJson(join(ROOT, 'package.json'));
// Datasets drawn on, each with its licence and the number of cases it accounts for.
const datasets = readJson(join(ROOT, 'schema', 'datasets.json')).datasets.map(({ match, ...d }) => ({ ...d, ...(d.id === 'ai-overreach-tracker' ? { version: upstreamMeta.version, snapshot: upstreamMeta.snapshot } : {}), cases: out.filter((c) => (match.origin ? c.origin === match.origin : c.found_via?.name === match.found_via)).length }));
const corpus = {
  meta: {
    title: 'AI Breach Vis corpus',
    generated_on: new Date().toISOString().slice(0, 10),
    corpus_version: pkg.version,
    fields_version: registry.version,
    counts: { cases: out.length, assessed: out.filter((c) => c.assessed).length, source_documents: sources.length, source_citations: out.reduce((n, c) => n + c.source_count, 0), scraped: sources.filter((s) => s.scraped).length, local_cases: out.filter((c) => c.origin === 'local').length },
    upstream: upstreamMeta,
    datasets,
    publishers: new Set(sources.map((s) => s.publisher).filter(Boolean)).size,
    changes: 'Adds fields marked "assessed" (our own reading of the cited sources) and "derived" (computed) to each upstream case. Upstream wording is unchanged. Assessed fields are judgements, not statements by the upstream author or the sources. Cases marked as added by this project are not in the upstream tracker: they were written by this project from the cited reports, in its own words, and where one was found through the AI Incident Database the incident number is given.',
    licence: 'CC BY 4.0',
    dedupe: dedupe ? dedupe.totals : null,
  },
  fields: registry.fields,
  scoring,
  cases: out,
  sources,
};
writeJson(join(P.out, 'corpus.json'), corpus);

// Flat CSV for spreadsheets.
const fieldKeys = registry.fields.map((f) => f.key);
const cols = ['id', 'title', 'disclosed', 'discovered', 'activity_start', 'activity_end', 'lab', 'model', ...fieldKeys.filter((k) => !['developers'].includes(k)), 'developers', 'danger_score', 'location_label', 'task', 'action', 'outcome', 'caveat', 'rationale', 'gaps', 'source_urls'];
const cell = (v) => { const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join('; ') : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = [cols.join(','), ...out.map((c) => cols.map((k) => cell(k === 'source_urls' ? c.sources.map((s) => s.url) : c[k])).join(','))].join('\n');
writeText(join(P.out, 'corpus.csv'), '﻿' + csv + '\n');
writeText(join(P.out, 'LICENSE.txt'), [
  'AI Breach Vis corpus: licence and credits',
  '',
  'This project\'s own work (assessed and computed fields, and the cases it added) is licensed',
  'Creative Commons Attribution 4.0 International (CC BY 4.0): https://creativecommons.org/licenses/by/4.0/',
  '',
  'Datasets this corpus draws on:',
  ...datasets.flatMap((d) => ['', `- ${d.name}, ${d.by}${d.version ? `, dataset ${d.version}` : ''}${d.snapshot ? `, snapshot ${d.snapshot}` : ''}`, `  ${d.url}`, `  Licence: ${d.licence} (${d.licence_url})`, `  Cases: ${d.cases}. ${d.use}`]),
  '',
  `Changes made: ${corpus.meta.changes}`,
  '',
  `Reports and statements: each case links to the reports it rests on (${sources.length} documents from ${corpus.meta.publishers} publishers). These, with any quotations and archived copies, are not included here and remain the property of their owners. When using a claim, identify the case and cite its linked primary source.`,
  '',
  'If you reuse this corpus, credit AI Breach Vis and the datasets above for the cases that come from them (each case says where its record is from), and say what you changed.',
  '',
].join('\n'));

// Local-only status for the Pipeline page. The deploy step removes it before publishing.
writeJson(join(P.out, 'pipeline.json'), pipelineStatus());

console.log(`Compiled ${out.length} cases (${corpus.meta.counts.assessed} assessed), ${sources.length} source documents (${corpus.meta.counts.scraped} scraped) -> public/data/corpus.json, corpus.csv`);
if (problems) console.log(`Assessment validation problems: ${problems}`);
if (flags.strict && problems) process.exit(1);
