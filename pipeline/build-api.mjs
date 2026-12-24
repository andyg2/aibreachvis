// Build the static data service for AI tools and developers: llms.txt, per-case files, and one
// pre-computed "view" file per filter combination, named after the filters it answers.
//
// Naming convention (all lower case, no spaces):
//   a filter key is  <field>.<value>            e.g.  category.access   harm_realised.3   year.2026
//   a view is        view/<key>/<key>/<key>.json  with the keys sorted in ASCII order; all keys are ANDed
//   no filter is     view/all.json
// Every view lists how many cases remain for each further key ("breakdown"), so the next level
// down can be read off without fetching it, and deeper combinations can always be worked out by
// intersecting the case lists of single-filter views.
//
// Usage: node pipeline/build-api.mjs [--out=dist] [--min3=5] [--min4=0] [--urls-depth=2] [--stats]
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { P, ROOT, parseArgs, readJson } from './lib/common.mjs';
import { componentValue } from './lib/scoring.mjs';

const { flags } = parseArgs();
const pkg = readJson(join(ROOT, 'package.json'));
const cfg = readJson(join(ROOT, 'schema', 'api.json'));
const OUT = resolve(ROOT, typeof flags.out === 'string' ? flags.out : 'dist');
const SITE = String(flags.base ?? cfg.site_url).replace(/\/*$/, '/');
const API = `${SITE}api/v1/`;
// Smallest number of cases a combination needs before it gets its own file, by number of filters.
// 0 switches a depth off. Thresholds may not fall as depth grows.
const AUTO3 = flags.min3 === undefined && cfg.min_cases[3] === 'auto';
const MIN = [0, 1, Number(flags.min2 ?? cfg.min_cases[2]), AUTO3 ? 1 : Number(flags.min3 ?? cfg.min_cases[3]), Number(flags.min4 ?? cfg.min_cases[4]), Number(flags.min5 ?? cfg.min_cases[5] ?? 0)];
const MAX_DEPTH = MIN.findLastIndex((n) => n > 0);
const URLS_DEPTH = Number(flags['urls-depth'] ?? cfg.explicit_urls_to_depth); // views up to this depth list the full URL of each narrower view
const STATS_ONLY = !!flags.stats;
// The deepest level is kept small so that many more combinations fit: case ids without titles, and
// the breakdown only for the main fields.
const CORE = new Set(cfg.core_fields);

const corpus = readJson(join(P.out, 'corpus.json'));
const cases = corpus.cases; const N = cases.length; const W = Math.ceil(N / 32);
const regField = new Map(corpus.fields.map((f) => [f.key, f]));

// ---------- filter fields and keys ----------
const slug = (v) => String(v).toLowerCase().normalize('NFKD').replace(/[^a-z0-9._]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'blank';
const quarter = (d) => `${d.slice(0, 4)}-q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
const band = (v, steps) => { if (typeof v !== 'number') return null; for (const [limit, name] of steps) if (v < limit) return name; return steps[steps.length - 1][1]; };
const VIRTUAL = [
  { key: 'year', label: 'Year first reported', group: 'When', description: 'Calendar year of the first public report.', get: (c) => c.disclosed?.slice(0, 4) ?? null },
  { key: 'quarter', label: 'Quarter first reported', group: 'When', description: 'Calendar quarter of the first public report, written yyyy-qN.', get: (c) => (c.disclosed ? quarter(c.disclosed) : null) },
  { key: 'month', label: 'Month first reported', group: 'When', description: 'Calendar month of the first public report, written yyyy-mm.', get: (c) => c.disclosed?.slice(0, 7) ?? null },
  { key: 'danger_band', label: 'Danger score band', group: 'Impact', description: 'The default danger score (0 to 100) in four bands: low is under 25, moderate 25 to under 50, high 50 to under 75, very-high 75 and over.', get: (c) => band(c.danger_score, [[25, 'low'], [50, 'moderate'], [75, 'high'], [Infinity, 'very-high']]), labels: { low: 'Low (under 25)', moderate: 'Moderate (25 to under 50)', high: 'High (50 to under 75)', 'very-high': 'Very high (75 and over)' } },
  { key: 'report_delay', label: 'Time from event to public report', group: 'Speed of reporting', description: 'Days from the end of the activity to the first public report, in bands: within-a-week is 0 to 7 days, within-a-month 8 to 30, within-three-months 31 to 91, over-three-months 92 or more. Cases without both dates have no value.', get: (c) => band(c.lag_activity_to_disclosure, [[8, 'within-a-week'], [31, 'within-a-month'], [92, 'within-three-months'], [Infinity, 'over-three-months']]), labels: { 'within-a-week': 'Within a week', 'within-a-month': 'Over a week, within a month', 'within-three-months': 'Over a month, within three months', 'over-three-months': 'Over three months' } },
];
const fields = [
  ...corpus.fields.filter((f) => ['category', 'ordinal', 'multi'].includes(f.kind) && !(cfg.exclude_fields ?? []).includes(f.key)).map((f) => ({ key: f.key, label: f.label, group: f.group, kind: f.kind, origin: f.origin, description: f.description, scale: f.open ? null : f.values ?? null, get: (c) => c[f.key], labelOf: (raw) => f.values?.find((x) => String(x.v) === String(raw))?.label ?? String(raw) })),
  ...VIRTUAL.map((v) => ({ ...v, kind: 'category', origin: 'derived', virtual: true, scale: v.labels ? Object.entries(v.labels).map(([x, label]) => ({ v: x, label })) : null, labelOf: (raw) => v.labels?.[raw] ?? String(raw) })),
];
const fieldByKey = new Map(fields.map((f) => [f.key, f]));
fields.forEach((f, i) => { f.i = i; });
const MULTI = fields.filter((f) => f.kind === 'multi').map((f) => f.key);
const valuesOf = (f, c) => { const v = f.get(c); return (Array.isArray(v) ? v : [v]).filter((x) => x !== null && x !== undefined && x !== ''); };

const keyMap = new Map(); // "<field>.<slug>" -> key object
for (const f of fields) {
  const slugs = new Map(); // raw -> slug (kept unique within the field)
  for (let i = 0; i < N; i++) for (const raw of valuesOf(f, cases[i])) {
    const r = String(raw);
    if (!slugs.has(r)) { let s = slug(r); let n = 2; const used = new Set(slugs.values()); while (used.has(s)) s = `${slug(r)}-${n++}`; slugs.set(r, s); }
    const id = `${f.key}.${slugs.get(r)}`;
    let k = keyMap.get(id);
    if (!k) { k = { key: id, field: f.key, value: slugs.get(r), raw: r, field_label: f.label, value_label: f.labelOf(r), mask: new Uint32Array(W), count: 0 }; keyMap.set(id, k); }
    if (!(k.mask[i >> 5] & (1 << (i & 31)))) { k.mask[i >> 5] |= 1 << (i & 31); k.count++; }
  }
}
const hasValue = fields.map((f) => cases.map((c) => valuesOf(f, c).length > 0));
// ASCII order of the key text is the one canonical order used in every path.
const keys = [...keyMap.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
keys.forEach((k, i) => { k.i = i; });
// The same keys in reading order: field by field, and within a field in the order of its scale.
const scaleRank = (k) => { const i = (fieldByKey.get(k.field).scale ?? []).findIndex((x) => slug(x.v) === k.value); return i < 0 ? 1e6 + k.i : i; };
const shownKeys = [...keys].sort((a, b) => fieldByKey.get(a.field).i - fieldByKey.get(b.field).i || scaleRank(a) - scaleRank(b));
const keysOfField = (fk) => shownKeys.filter((k) => k.field === fk);
const K = keys.length;

// ---------- small helpers ----------
const pop = (x) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
const members = (mask) => { const out = []; for (let w = 0; w < W; w++) { let m = mask[w]; while (m) { const b = m & -m; out.push(w * 32 + 31 - Math.clz32(b)); m ^= b; } } return out; };
const round1 = (n) => Math.round(n * 10) / 10;
const mean = (a) => (a.length ? round1(a.reduce((x, y) => x + y, 0) / a.length) : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return round1(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };
const nums = (idx, key) => idx.map((i) => cases[i][key]).filter((v) => typeof v === 'number');
const viewPath = (ks) => (ks.length ? `view/${ks.map((k) => k.key).join('/')}` : 'view/all');
const viewUrl = (ks, ext = 'json') => `${API}${viewPath(ks)}.${ext}`;
const byReported = (a, b) => (cases[a].disclosed ?? '').localeCompare(cases[b].disclosed ?? '') || cases[a].id.localeCompare(cases[b].id);
const caseBrief = (i) => ({ id: cases[i].id, title: cases[i].title, reported: cases[i].disclosed, danger: cases[i].danger_score });
const mdEsc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

let files = 0; let bytes = 0; const tally = {}; const madeDirs = new Set();
function emit(rel, content, kind) {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  files++; bytes += Buffer.byteLength(text); const t = (tally[kind] ??= { files: 0, bytes: 0 }); t.files++; t.bytes += Buffer.byteLength(text);
  if (STATS_ONLY) return;
  const full = join(OUT, rel); const dir = dirname(full);
  if (!madeDirs.has(dir)) { mkdirSync(dir, { recursive: true }); madeDirs.add(dir); }
  writeFileSync(full, text);
}

// ---------- views ----------
function buildView(ks, mask, idx) {
  const depth = ks.length; const inFilter = new Set(ks.map((k) => k.i));
  const lean = depth >= 3 && depth >= MAX_DEPTH;
  const breakdown = {}; const narrower = [];
  for (const k of shownKeys) {
    if (lean && !CORE.has(k.field)) continue;
    let n = 0; for (let w = 0; w < W; w++) n += pop(mask[w] & k.mask[w]);
    if (!n) continue;
    (breakdown[k.field] ??= {})[k.value] = n;
    if (!inFilter.has(k.i) && depth < MAX_DEPTH && n >= MIN[depth + 1]) narrower.push(k);
  }
  // Fields where some of these cases have no value: shares must not be worked out over the full count.
  const noValue = {};
  for (const f of fields) { if (lean && !CORE.has(f.key)) continue; let n = 0; for (const i of idx) if (!hasValue[f.i][i]) n++; if (n) noValue[f.key] = n; }
  const sorted = [...idx].sort(byReported);
  const danger = nums(idx, 'danger_score'); const lag = nums(idx, 'lag_activity_to_disclosure');
  const byMonth = {}; for (const i of sorted) if (cases[i].disclosed) { const m = cases[i].disclosed.slice(0, 7); byMonth[m] = (byMonth[m] ?? 0) + 1; }
  const view = {
    guide: `${SITE}llms.txt`,
    how_to_read: `${API}reading-a-view.md`,
    url: viewUrl(ks),
    built_on: corpus.meta.generated_on, corpus_version: corpus.meta.corpus_version,
    filter: ks.map((k) => ({ key: k.key, field: k.field_label, value: k.value_label })),
    count: idx.length,
    total_cases: N,
    stats: {
      danger_score: danger.length ? { mean: mean(danger), median: median(danger), min: Math.min(...danger), max: Math.max(...danger) } : null,
      mean_complexity: mean(nums(idx, 'complexity')), mean_harm_realised: mean(nums(idx, 'harm_realised')), mean_harm_potential: mean(nums(idx, 'harm_potential')),
      median_days_event_to_report: median(lag), cases_with_both_dates: lag.length, // event = the end of the activity
      first_reported: cases[sorted[0]]?.disclosed ?? null, last_reported: cases[sorted[sorted.length - 1]]?.disclosed ?? null,
    },
    by_month: byMonth,
    cases: sorted.map(caseBrief),
    ...(lean ? { slim: 'Breakdown covers the main fields only; a field not shown is not zero.' } : {}),
    breakdown,
    no_value: noValue,
    narrower: depth >= MAX_DEPTH
      ? { available: false }
      : { available: narrower.length > 0, filter_count: depth + 1, min_cases: MIN[depth + 1], rule: `A narrower view exists for every key in "breakdown" that is not already in the filter and has at least ${MIN[depth + 1]} case${MIN[depth + 1] === 1 ? '' : 's'}. Its address is ${API}view/ followed by all the keys sorted in ASCII order ("-" then "." then digits then "_" then letters, comparing the whole key texts) and joined by "/", then ".json".${depth === 1 ? ' An address with the two keys reversed holds the count and the right address.' : ''}${depth + 1 >= 3 ? ' Three-filter views have no file for a wrong order and no Markdown twin.' : ''}`, ...(depth === 0 ? { all_keys: `${API}filters/index.json` } : {}) },
    broader: depth === 0 ? [] : ks.map((drop) => viewUrl(ks.filter((k) => k !== drop))),
  };
  return { view, narrower, sorted };
}

const ORDER_RULE = 'Keys in an address are sorted in ASCII order, comparing the whole key texts character by character: "-" then "." then digits then "_" then letters.';
const titleOf = (ks) => (ks.length ? ks.map((k) => `${k.field_label}: ${k.value_label}`).join(' AND ') : 'All cases');
const caseTable = (v) => ['| Case id | Title | Reported | Danger |', '|---|---|---|---|', ...v.cases.map((c) => `| ${c.id} | ${mdEsc(c.title)} | ${c.reported ?? ''} | ${c.danger ?? ''} |`), '', `Each case has a readable page at ${API}cases/<id>.md (swap in the id).`, ''];

function viewMarkdown(ks, v) {
  const depth = ks.length;
  const L = [`# ${titleOf(ks)}`, '', `${v.count} of ${v.total_cases} ${v.total_cases === 1 ? 'case matches' : 'cases match'}. Data file: ${v.url}`, '', `Built ${v.built_on}, corpus version ${v.corpus_version}.`, ''];
  if (depth) L.push('| Filter key | Field | Value |', '|---|---|---|', ...ks.map((k) => `| ${k.key} | ${mdEsc(k.field_label)} | ${mdEsc(k.value_label)} |`), '', `Broader views: ${v.broader.map((u) => u.replace(/\.json$/, '.md')).join(' and ')}`, '');
  L.push(`Adding a filter: ${depth === 0 ? `one filter is ${API}view/<key>.md (or .json); two are view/<key>/<key>.md with the keys in order. ` : depth === 1 ? `the address is ${API}view/<key>/<key>.md (or .json) with the two keys in order. ` : `three-filter views are JSON only: ${API}view/<key>/<key>/<key>.json, and exist when at least ${MIN[3]} cases match. `}${ORDER_RULE}`, '');
  const s = v.stats;
  L.push('## Summary', '', '| Measure | Value |', '|---|---|');
  if (s.danger_score) L.push(`| Danger score (0 to 100), mean | ${s.danger_score.mean} |`, `| Danger score, median | ${s.danger_score.median} |`, `| Danger score, lowest to highest | ${s.danger_score.min} to ${s.danger_score.max} |`);
  L.push(`| Mean complexity (1 to 5) | ${s.mean_complexity ?? 'n/a'} |`, `| Mean harm that resulted (0 to 4) | ${s.mean_harm_realised ?? 'n/a'} |`, `| Mean harm that could have resulted (1 to 5) | ${s.mean_harm_potential ?? 'n/a'} |`, `| Median days from event to public report | ${s.median_days_event_to_report ?? 'n/a'} (from ${s.cases_with_both_dates} cases with both dates) |`, `| First and last reported | ${s.first_reported ?? 'n/a'} to ${s.last_reported ?? 'n/a'} |`, '');
  if (depth) L.push('## Cases', '', ...caseTable(v));
  else L.push('## Cases', '', `All ${v.count} cases in one table: ${API}cases/compact.md`, '');
  if (depth >= 2) {
    L.push('## Breakdown', '', `This short page has no breakdown by field. The data file has it: ${v.url} (how many of these cases have each value of every field).`, '');
    return L.join('\n');
  }
  L.push('## Cases reported per month', '', '| Month | Cases |', '|---|---|', ...Object.entries(v.by_month).map(([m, n]) => `| ${m} | ${n} |`), '');
  L.push('## Breakdown by every field', '', `One row per value: how many of the ${v.count} matching cases have it. That number is also the count you get by adding that key as a filter. A value with no row has zero cases. "Nothing recorded" rows count cases with no value for the field; leave them out when working out shares. Fields where a case can have several values (rows can add up to more than ${v.count}): ${MULTI.join(', ')}.`, '', `The part of a key before the first "." is the field; what each field is: ${API}fields.md`, '', '| Filter key | Value | Cases |', '|---|---|---|');
  for (const f of fields) {
    for (const [val, n] of Object.entries(v.breakdown[f.key] ?? {})) L.push(`| ${f.key}.${val} | ${mdEsc(keyMap.get(`${f.key}.${val}`).value_label)} | ${n} |`);
    if (v.no_value[f.key]) L.push(`| (no key) ${f.key} | Nothing recorded | ${v.no_value[f.key]} |`);
  }
  L.push('', `How to read these numbers: ${API}reading-a-view.md`, '');
  return L.join('\n');
}

const depthCount = [0, 0, 0, 0, 0, 0];
function walk(ks, mask) {
  const idx = members(mask);
  const { view, narrower } = buildView(ks, mask, idx);
  const depth = ks.length; depthCount[depth]++;
  emit(`api/v1/${viewPath(ks)}.json`, view, `view depth ${depth}`);
  if (depth <= 2) emit(`api/v1/${viewPath(ks)}.md`, viewMarkdown(ks, view), `view depth ${depth} (markdown)`);
  if (depth === 2) {
    // The same two keys the wrong way round: a small pointer to the right address, since a missing
    // file gives a fetch tool nothing to go on.
    const wrong = `view/${ks[1].key}/${ks[0].key}`;
    emit(`api/v1/${wrong}.json`, { wrong_order: true, correct_url: view.url, count: view.count, total_cases: N, filter: ks.map((k) => k.key) }, 'pointer (wrong key order)');
    emit(`api/v1/${wrong}.md`, `# ${titleOf(ks)}\n\n${view.count} of ${N} cases match.\n\nThis address has its two keys in reverse order. The full view for this combination is at ${viewUrl(ks, 'md')}\n`, 'pointer (wrong key order)');
  }

  if (depth >= MAX_DEPTH) return;
  // Children in canonical order only: each combination is written once, under its sorted path.
  const last = depth ? ks[depth - 1].i : -1;
  for (const k of narrower) {
    if (k.i <= last) continue;
    const m = new Uint32Array(W); for (let w = 0; w < W; w++) m[w] = mask[w] & k.mask[w];
    walk([...ks, k], m);
  }
}

// ---------- everything else ----------
const scoring = corpus.scoring;
const keysOfCase = (c) => keys.filter((k) => valuesOf(fieldByKey.get(k.field), c).some((raw) => String(raw) === k.raw)).map((k) => k.key);
function caseRecord(c) {
  const parts = scoring.components.map((comp) => ({ component: comp.key, label: comp.label, weight: comp.weight, value_0_to_1: componentValue(comp.key, c, scoring) }));
  const myKeys = keysOfCase(c);
  return { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, url: `${API}cases/${c.id}.json`, readable: `${API}cases/${c.id}.md`, page: `${SITE}#/case/${c.id}`, fields_version: corpus.meta.fields_version, filter_keys_note: 'filter_keys lists the exact keys this case matches. Use these (or the field files) when building a view address; values of free-text fields such as models and developers are written differently in keys.', ...(({ schema_version, ...rest }) => ({ ...rest, assessed_under_fields_version: schema_version ?? null }))(c), danger_score_parts: parts, filter_keys: myKeys };
}
function caseMarkdown(c) {
  const lab = (fk, raw) => { const f = regField.get(fk); return f?.values?.find((x) => String(x.v) === String(raw))?.label ?? String(raw); };
  const show = (fk) => { const v = c[fk]; if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null; return (Array.isArray(v) ? v : [v]).map((x) => lab(fk, x)).join('; '); };
  const L = [`# ${c.title}`, '', c.summary ?? '', '', `- Case id: \`${c.id}\``, `- Developer: ${c.lab}`, `- Model: ${c.model}`, `- First reported: ${c.disclosed ?? 'not established'}`, `- Happened: ${c.activity_label ?? c.activity_end ?? 'not established'}`, `- Discovered: ${c.discovered ?? c.discovered_label ?? 'not established'}`, `- Days from event to public report: ${c.lag_activity_to_disclosure ?? 'not established'}`, `- Where: ${c.location_label ?? 'not stated'}`, `- Evidence: ${c.evidence_status ?? 'not stated'}`, `- Danger score (0 to 100, default weights): ${c.danger_score ?? 'n/a'}`,
    `- Record from: ${c.origin === 'local' ? `added by AI Breach Vis${c.found_via ? `, found through the ${c.found_via.name} (incident ${c.found_via.id}, ${c.found_via.url})` : ''}` : 'AI Overreach Tracker (Benjamin Strick, CC BY 4.0)'}`, `- Web page: ${SITE}#/case/${c.id}`, `- Data file: ${API}cases/${c.id}.json`, '',
    '## What happened', '', `**The task.** ${c.task ?? ''}`, '', `**What the AI did.** ${c.action ?? ''}`, '', `**Outcome.** ${c.outcome ?? ''}`, ''];
  if (c.caveat) L.push(`**Caveats.** ${c.caveat}`, '');
  if (c.date_notes) L.push(`**Dates.** ${c.date_notes}`, '');
  L.push('## Fields', '', 'Fields marked (assessed) are this project\'s reading of the cited sources, not statements by the sources.', '');
  for (const g of [...new Set(corpus.fields.map((f) => f.group))]) {
    const rows = corpus.fields.filter((f) => f.group === g).map((f) => [f, show(f.key)]).filter(([, v]) => v !== null);
    if (!rows.length) continue;
    L.push(`### ${g}`, '', ...rows.map(([f, v]) => `- ${f.label}${f.origin === 'assessed' ? ' (assessed)' : ''}: ${v}`), '');
  }
  if (c.rationale) L.push('## Why it was assessed this way', '', c.rationale, '');
  if (c.gaps) L.push(`What the sources leave open: ${c.gaps}`, '');
  if (c.confidence) L.push(`Confidence in the assessment: ${c.confidence}.`, '');
  L.push('## Sources', '', ...c.sources.map((s) => `- [${mdEsc(s.title)}](${s.url}) - ${s.publisher ?? ''}${s.published ? `, ${s.published}` : ''} (${s.type})${s.locator ? `. ${s.locator}` : ''}`), '');
  L.push('## Filter keys this case matches', '', `For building view addresses (${API}view/<key>.md).`, '', '| Field | Filter keys |', '|---|---|', ...fields.map((f) => [f, keysOfCase(c).filter((k) => keyMap.get(k).field === f.key)]).filter(([, ks]) => ks.length).map(([f, ks]) => `| ${mdEsc(f.label)} | ${ks.join(', ')} |`), '');
  return L.join('\n');
}

function build() {
  if (!STATS_ONLY) { rmSync(join(OUT, 'api'), { recursive: true, force: true }); mkdirSync(join(OUT, 'api', 'v1'), { recursive: true }); }
  const all = new Uint32Array(W); for (let i = 0; i < N; i++) all[i >> 5] |= 1 << (i & 31);
  walk([], all);

  // Cases.
  const order = cases.map((_, i) => i).sort(byReported);
  for (const c of cases) { emit(`api/v1/cases/${c.id}.json`, caseRecord(c), 'case'); emit(`api/v1/cases/${c.id}.md`, caseMarkdown(c), 'case (markdown)'); }
  emit('api/v1/cases/index.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, count: N, cases: order.map((i) => ({ ...caseBrief(i), developer_keys: keysOfCase(cases[i]).filter((k) => k.startsWith('developers.')), developer_as_written: cases[i].lab, model_as_written: cases[i].model, category: cases[i].category, outcome_status: cases[i].outcome_status })), case_url: `${API}cases/<id>.json`, readable: `${API}cases/<id>.md is a readable page with the summary, fields and sources.`, one_table: `${API}cases/compact.md`, note: 'developer_as_written and model_as_written are free text, not filter values; the filter keys of a case are in its own file (filter_keys).' }, 'index');
  const devKeys = (c) => keysOfCase(c).filter((k) => k.startsWith('developers.'));
  emit('api/v1/cases/index.md', ['# All cases', '', `${N} cases, oldest report first. Each case has a readable page at ${API}cases/<id>.md and a data file at ${API}cases/<id>.json. To find a case from a name or a description, scan the titles here. The developer column is the filter key, not the name as written. More columns per case: ${API}cases/compact.md`, '', '| Case id | Title | Reported | Developer keys | Danger |', '|---|---|---|---|---|', ...order.map((i) => `| ${cases[i].id} | ${mdEsc(cases[i].title)} | ${cases[i].disclosed ?? ''} | ${devKeys(cases[i]).join(', ')} | ${cases[i].danger_score ?? ''} |`), ''].join('\n'), 'index');
  // The whole corpus as one small table: one fetch answers most questions without building an address.
  const COMPACT = ['category', 'setting', 'outcome_status', 'real_world_target', 'harm_realised', 'harm_potential', 'complexity', 'reach_max', 'stopped_by', 'oversight'];
  const cell = (c, fk) => valuesOf(fieldByKey.get(fk), c).map((raw) => slug(raw)).join(', ');
  const compactRows = order.map((i) => { const c = cases[i]; return [c.id, c.title, c.disclosed ?? '', devKeys(c).map((k) => k.slice('developers.'.length)).join(', '), ...COMPACT.map((fk) => cell(c, fk)), c.danger_score ?? '']; });
  const compactCols = ['id', 'title', 'reported', 'developers', ...COMPACT, 'danger_score'];
  const compactNote = `${N} cases, oldest report first, one row each. Columns from "developers" to "${COMPACT[COMPACT.length - 1]}" hold filter values: the filter key is <column>.<value> (developers.openai, category.access, harm_realised.2), and what each value means is at ${API}fields/<column>.md. The scales and what each value means are in the first table below; danger_score is 0 to 100, higher is worse. An empty cell means nothing is recorded. Each case in full: ${API}cases/<id>.md. Built ${corpus.meta.generated_on}, corpus version ${corpus.meta.corpus_version}.`;
  const legend = ['## What the values mean', '', '| Column | Values |', '|---|---|', ...COMPACT.map((fk) => `| ${fk} | ${(fieldByKey.get(fk).scale ?? []).map((x) => (/^\d/.test(x.label) ? mdEsc(x.label) : `${slug(x.v)} = ${mdEsc(x.label)}`)).join('; ')} |`), '| developers | the developer name in lower case, with "-" in place of spaces |', ''];
  emit('api/v1/cases/compact.md', ['# Every case in one table', '', compactNote, '', ...legend, '## The cases', '', `| ${compactCols.join(' | ')} |`, `|${compactCols.map(() => '---').join('|')}|`, ...compactRows.map((r) => `| ${r.map(mdEsc).join(' | ')} |`), ''].join('\n'), 'index');
  emit('api/v1/cases/compact.tsv', [compactCols.join('\t'), ...compactRows.map((r) => r.map((x) => String(x).replace(/[\t\r\n]+/g, ' ')).join('\t'))].join('\n') + '\n', 'index');

  // Field dictionary and the list of every filter key.
  const fieldDoc = fields.map((f) => ({ field: f.key, label: f.label, group: f.group, kind: f.kind, from: f.virtual ? 'derived for this service' : f.origin, description: f.description, values: keys.filter((k) => k.field === f.key).sort((a, b) => { const o = (k) => { const i = (f.scale ?? []).findIndex((x) => slug(x.v) === k.value); return i < 0 ? 1e6 + k.i : i; }; return o(a) - o(b); }).map((k) => ({ key: k.key, value: k.value, label: k.value_label, cases: k.count, url: viewUrl([k]) })) }));
  const numberFields = corpus.fields.filter((f) => f.kind === 'number').map((f) => ({ field: f.key, label: f.label, group: f.group, description: f.description, note: 'A number, not a filter. Read it from the case files.' }));
  const fieldUrl = (f, ext = 'json') => `${API}fields/${f}.${ext}`;
  const fieldIndex = fieldDoc.map((f) => ({ field: f.field, label: f.label, group: f.group, kind: f.kind, from: f.from, description: f.description, values: f.values.length, url: fieldUrl(f.field), readable: fieldUrl(f.field, 'md') }));
  emit('api/v1/fields.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, fields_version: corpus.meta.fields_version, how: 'A filter key is <field>.<value>. Open a field\'s url for its values, their labels, how many cases have each, and the address of each single-filter view.', filter_fields: fieldIndex, number_fields: numberFields, danger_score: scoring }, 'index');
  emit('api/v1/filters/index.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, how: `Every filter key with the number of cases that have it. The single-filter view for a key is ${API}view/<key>.json (readable: .md). What a key means: ${API}fields/<field>.json, where <field> is the part before the first ".".`, filter_keys: K, total_cases: N, keys: Object.fromEntries(fieldDoc.map((f) => [f.field, Object.fromEntries(f.values.map((v) => [v.value, v.cases]))])) }, 'index');
  for (const f of fieldDoc) {
    emit(`api/v1/fields/${f.field}.json`, { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, ...f, note: f.kind === 'multi' ? 'A case can have several values in this field, so the counts can add up to more than the number of cases.' : 'A case has at most one value in this field; cases with no value are not counted under any key.', cases_with_a_value: cases.filter((c) => valuesOf(fieldByKey.get(f.field), c).length).length, cases_with_no_value: cases.filter((c) => !valuesOf(fieldByKey.get(f.field), c).length).length, total_cases: N, ...(fieldByKey.get(f.field).scale ? { full_scale: fieldByKey.get(f.field).scale.map((x) => ({ value: slug(x.v), label: x.label, cases: keyMap.get(`${f.field}.${slug(x.v)}`)?.count ?? 0 })), full_scale_note: 'Every value the field can take. Values with 0 cases have no key and no view.' } : { values_note: 'Open-ended field: values lists every value present in the corpus. Anything else has no cases.' }), values: f.values.map((v) => ({ ...v, readable: v.url.replace(/\.json$/, '.md') })), time_series: f.field === 'year' || f.field === 'quarter' || f.field === 'month' ? undefined : { month: `${API}series/month/${f.field}.json`, quarter: `${API}series/quarter/${f.field}.json` } }, 'field');
    emit(`api/v1/fields/${f.field}.md`, [`# ${f.label} (\`${f.field}\`)`, '', `${f.description}${f.from === 'assessed' ? ' Assessed by this project from the cited sources.' : ''}`, '', f.kind === 'multi' ? 'A case can have several values in this field, so the counts can add up to more than the number of cases.' : 'A case has at most one value in this field.', '', '| Filter key | Meaning | Cases |', '|---|---|---|', ...f.values.map((v) => `| [\`${v.key}\`](${v.url.replace(/\.json$/, '.md')}) | ${mdEsc(v.label)} | ${v.cases} |`), '', ...(() => { const none = cases.filter((c) => !valuesOf(fieldByKey.get(f.field), c).length).length; const unused = (fieldByKey.get(f.field).scale ?? []).filter((x) => !keyMap.has(`${f.field}.${slug(x.v)}`)); return [none ? `${none} of the ${N} cases have nothing recorded for this field.` : `All ${N} cases have a value for this field.`, ...(unused.length ? ['', `Values on the scale that no case has (so they have no key): ${unused.map((x) => `${x.label} (${x.v})`).join('; ')}.`] : []), '']; })(), `Data file: ${fieldUrl(f.field)}`, ''].join('\n'), 'field (markdown)');
  }
  const fmd = ['# Fields and filter keys', '', `Every filter key is \`<field>.<value>\`. ${K} keys across ${fields.length} fields. Open a field for its values, what each means and how many of the ${N} cases have it.`, ''];
  for (const g of [...new Set(fields.map((f) => f.group))]) {
    fmd.push(`## ${g}`, '', '| Field | Called | Values | What it is |', '|---|---|---|---|', ...fieldIndex.filter((x) => x.group === g).map((f) => `| [\`${f.field}\`](${f.readable}) | ${mdEsc(f.label)} | ${f.values} | ${mdEsc(f.description)}${f.from === 'assessed' ? ' (assessed)' : ''} |`), '');
  }
  fmd.push('## Number fields (not filters)', '', ...numberFields.map((f) => `- ${f.label} (\`${f.field}\`): ${f.description}`), '');
  emit('api/v1/fields.md', fmd.join('\n'), 'index');

  // Time series: cases per period split by each field.
  const periodsOf = (grain) => { const ps = [...new Set(cases.filter((c) => c.disclosed).map((c) => (grain === 'month' ? c.disclosed.slice(0, 7) : quarter(c.disclosed))))].sort(); if (!ps.length) return ps; if (grain !== 'month') { const out = []; let [y, n] = [Number(ps[0].slice(0, 4)), Number(ps[0].slice(-1))]; const end = ps[ps.length - 1]; for (;;) { const p = `${y}-q${n}`; out.push(p); if (p >= end) break; n++; if (n > 4) { n = 1; y++; } } return out; } const out = []; let [y, m] = ps[0].split('-').map(Number); const end = ps[ps.length - 1]; for (;;) { const p = `${y}-${String(m).padStart(2, '0')}`; out.push(p); if (p >= end) break; m++; if (m > 12) { m = 1; y++; } } return out; };
  const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const seriesIndex = [];
  for (const grain of ['month', 'quarter']) {
    const periods = periodsOf(grain); const pi = new Map(periods.map((p, i) => [p, i]));
    const pOf = (c) => (c.disclosed ? (grain === 'month' ? c.disclosed.slice(0, 7) : quarter(c.disclosed)) : null);
    for (const f of fields.filter((x) => !['year', 'quarter', 'month'].includes(x.key))) {
      const ks = keysOfField(f.key);
      const total = periods.map(() => 0); const dsum = periods.map(() => 0); const dn = periods.map(() => 0);
      cases.forEach((c) => { const p = pi.get(pOf(c)); if (p === undefined) return; total[p]++; if (typeof c.danger_score === 'number') { dsum[p] += c.danger_score; dn[p]++; } });
      const series = ks.map((k) => { const counts = periods.map(() => 0); for (const i of members(k.mask)) { const p = pi.get(pOf(cases[i])); if (p !== undefined) counts[p]++; } return { key: k.key, value: k.value, label: k.value_label, counts }; });
      const rel = `series/${grain}/${f.key}`;
      emit(`api/v1/${rel}.json`, { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, url: `${API}${rel}.json`, csv: `${API}${rel}.csv`, what: `Cases first reported per ${grain}, split by ${f.label}.`, note: f.kind === 'multi' ? `A case can have several values in this field, so the series can add up to more than the total. ${cases.filter((c) => !valuesOf(f, c).length).length} of ${N} cases have nothing recorded for it and are in all_cases only.` : `Each case has at most one value in this field. ${cases.filter((c) => !valuesOf(f, c).length).length} of ${N} cases have nothing recorded for it and are in all_cases only.`, field: f.key, field_label: f.label, grain, periods, all_cases: total, mean_danger_score: dsum.map((s, i) => (dn[i] ? round1(s / dn[i]) : null)), series }, 'series');
      emit(`api/v1/${rel}.csv`, [['period', 'all_cases', ...series.map((s) => s.label)].map(csvCell).join(','), ...periods.map((p, i) => [p, total[i], ...series.map((s) => s.counts[i])].map(csvCell).join(','))].join('\n') + '\n', 'series (csv)');
      seriesIndex.push({ grain, field: f.key, label: f.label, url: `${API}${rel}.json`, csv: `${API}${rel}.csv` });
    }
  }
  emit('api/v1/series/index.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, how: `${API}series/<month|quarter>/<field>.json (or .csv). There is one for every filter field except year, quarter and month, which are the periods themselves.`, series: seriesIndex }, 'index');

  // Cross-tabulations of every pair of fields.
  const xf = fields; const xIndex = [];
  for (let a = 0; a < xf.length; a++) for (let b = a + 1; b < xf.length; b++) {
    const [fa, fb] = [xf[a], xf[b]].sort((x, y) => (x.key < y.key ? -1 : 1));
    const ra = keysOfField(fa.key); const cb = keysOfField(fb.key);
    const counts = ra.map((r) => cb.map((c) => { let n = 0; for (let w = 0; w < W; w++) n += pop(r.mask[w] & c.mask[w]); return n; }));
    const rel = `crosstab/${fa.key}/${fb.key}`;
    emit(`api/v1/${rel}.json`, { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, url: `${API}${rel}.json`, what: `Number of cases for each combination of ${fa.label} (rows) and ${fb.label} (columns).`, rows_field: fa.key, columns_field: fb.key, notes: [...(fa.kind === 'multi' || fb.kind === 'multi' ? [`A case can hold several values in ${[fa, fb].filter((x) => x.kind === 'multi').map((x) => x.key).join(' and ')}, so cells can add up to more than the number of cases.`] : []), `Cases with nothing recorded for either field are in no cell: ${cases.filter((c) => !valuesOf(fa, c).length || !valuesOf(fb, c).length).length} of ${N}.`], rows: ra.map((k, i) => ({ key: k.key, label: k.value_label, cases_in_corpus: k.count, row_total: counts[i].reduce((x, y) => x + y, 0) })), columns: cb.map((k, j) => ({ key: k.key, label: k.value_label, cases_in_corpus: k.count, column_total: counts.reduce((x, row) => x + row[j], 0) })), totals_note: 'cases_in_corpus is every case with that value; row_total and column_total add up the cells of this table only.', counts }, 'crosstab');
    xIndex.push(`${fa.key}/${fb.key}`);
  }
  const xByFirst = {}; for (const pair of xIndex) { const [x, y] = pair.split('/'); (xByFirst[x] ??= []).push(y); }
  emit('api/v1/crosstab/index.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, how: `${API}crosstab/<fieldA>/<fieldB>.json with the two field names in ASCII order (compare the names character by character; "_" sorts after digits and before letters). Every pair of filter fields has one. The other order does not exist.`, base: `${API}crosstab/`, example: `${API}crosstab/category/setting.json`, second_fields_by_first: xByFirst }, 'index');

  // Rankings.
  const ranked = cases.map((c, i) => i).filter((i) => typeof cases[i].danger_score === 'number').sort((a, b) => cases[b].danger_score - cases[a].danger_score || cases[a].id.localeCompare(cases[b].id));
  emit('api/v1/rank/danger.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, what: 'Every case ranked by the default danger score, highest first.', formula: scoring.about, weights: scoring.components, parts_note: `The parts of each case's score are in its own file: ${API}cases/<id>.json (danger_score_parts).`, cases: ranked.map((i, r) => ({ rank: r + 1, ...caseBrief(i), developer: cases[i].lab })) }, 'index');
  const lagged = cases.map((c, i) => i).filter((i) => typeof cases[i].lag_activity_to_disclosure === 'number').sort((a, b) => cases[a].lag_activity_to_disclosure - cases[b].lag_activity_to_disclosure);
  emit('api/v1/rank/report-delay.json', { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, what: 'Every case with both dates, ordered by days from the event (the end of the activity) to the first public report, fastest first.', cases: lagged.map((i) => ({ ...caseBrief(i), developer: cases[i].lab, days_event_to_report: cases[i].lag_activity_to_disclosure, days_event_to_discovery: cases[i].lag_activity_to_discovery, days_discovery_to_report: cases[i].lag_discovery_to_disclosure })) }, 'index');

  // How to read a view: one short page that every view links to.
  emit('api/v1/reading-a-view.md', ['# How to read a view', '',
    'A view is the answer for one filter combination: `count` cases out of `total_cases` match every filter listed in `filter` (each entry gives the key, the field\'s name and the value\'s meaning).', '',
    'In the `cases` list, `reported` is the date first reported (called `disclosed` in the case files) and `danger` is the danger score (`danger_score` in the case files).', '',
    '- `cases`: the matching cases, oldest report first, with id, title, date first reported and danger score. Each case has its own file at `cases/<id>.json` and `cases/<id>.md`.',
    '- `breakdown`: for every field, how many of the matching cases have each value. That number is also the count you would get by adding that key to the filter. A value that is not listed has zero matching cases, as long as the view covers that field (slim views cover the main fields only, see below) and the value exists (check the field page if unsure). Values are listed in the order of the field\'s scale where it has one.',
    '- `no_value`: for each field, how many of the matching cases have nothing recorded. They are in no line of that field\'s breakdown, so work out shares over `count` minus `no_value`.',
    `- Fields that can hold several values per case, whose breakdown lines can add up to more than \`count\`: ${MULTI.map((k) => `\`${k}\``).join(', ')}.`,
    '- `stats`: danger score (0 to 100, default weights), mean complexity (1 to 5), mean harm that resulted (0 to 4) and could have resulted (1 to 5), and the median days from the event (the end of the activity) to the first public report. Means and medians cover only the cases that have the number; `cases_with_both_dates` says how many that is for the delay.',
    '- `by_month`: matching cases by month first reported; months with none are left out.',
    '- `narrower`: `available` says whether any view with one more filter exists for this combination, `filter_count` is how many filters those views have, and `min_cases` the smallest number of cases such a view needs to have a file. At the deepest level there are none: for a further filter, intersect the case ids with the `cases` list of that filter\'s own view. `broader`: the views with one filter fewer.', '',
    `## The slim level`, '', `Views with ${MAX_DEPTH >= 3 ? MAX_DEPTH : 3} filters are kept small so that many more of them fit. They carry a \`slim\` note and have no Markdown twin. In them, \`breakdown\` and \`no_value\` cover only these fields: ${[...CORE].map((k) => `\`${k}\``).join(', ')}. For any other field use a view one level up, or the case files. Being slim limits what the view reports, not which filters it can have: any field can be one of the filters in its address.`, '',
    `Guide: ${SITE}llms.txt`, ''].join('\n'), 'guide');

  // Entry points.
  const levels = [];
  for (let d = 1; d <= MAX_DEPTH; d++) levels.push({ filters: d, files: depthCount[d], min_cases: MIN[d] });
  const m = corpus.meta;
  const manifest = { service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, built_on: m.generated_on, corpus_version: m.corpus_version, fields_version: m.fields_version, cases: N, filter_fields: fields.length, filter_keys: K, view_levels: levels, deepest_level: MAX_DEPTH, files, bytes, by_kind: tally };
  const index = {
    service: 'AI Breach Vis static data service v1', guide: `${SITE}llms.txt`, website: SITE, licence: `${SITE}data/LICENSE.txt`,
    what: `${N} publicly reported cases of AI systems acting beyond their instructions or authorised limits, with ${fields.length} filter fields. Everything is a static file; there is nothing to query, only addresses to fetch.`,
    naming: { filter_key: '<field>.<value>, lower case, for example category.access or year.2026', view: `${API}view/${Array.from({ length: MAX_DEPTH }, () => '<key>').join('/')}.json - one to ${MAX_DEPTH} filter keys, sorted in ASCII order and joined by "/". All keys are ANDed.`, key_values: "A value made only of lower-case letters, digits, \".\" and \"_\" is used unchanged (category.task_scope, harm_realised.3). Any other value is lower-cased, each run of other characters becomes one \"-\", and \"-\" or \".\" at either end is dropped (United States gives jurisdiction.united-states; Claude Opus 4.6 gives models.claude-opus-4.6). Five fields are worked out for this service and are not fields in the case files: year, quarter (quarter.2026-q3), month (month.2026-09), danger_band and report_delay. The safest source of a key is a field file or a case file's filter_keys list.", missing_file: 'A missing file is not proof of zero: it can mean a misspelt key, keys out of order, or too few cases for that level. For a reliable count use the breakdown of the view one level up; a key absent from a breakdown has zero cases.', same_field: 'Two values of one field can be combined only for fields that hold several values per case.', no_filter: `${API}view/all.json`, ascii_order: 'Compare the whole key texts character by character using ASCII codes: "-" then "." then digits then "_" then letters. Not a dictionary sort and not a sort by field name: technique_families.deception < techniques.spending < techniques_attempted.spending.', levels, deeper: 'Views with one or two filters give the count for every further key in "breakdown"; the deepest level is slim and covers the main fields only. Beyond the deepest level, intersect the "cases" lists of the single-filter views.', how_to_read_a_view: `${API}reading-a-view.md`, either_or: 'For "this value OR that value", take the union of the "cases" lists of the two views.' },
    start_here: { every_case_in_one_table: `${API}cases/compact.md`, every_case_in_one_table_tsv: `${API}cases/compact.tsv`, all_cases_view: `${API}view/all.json`, fields: `${API}fields.json`, one_field: `${API}fields/<field>.json`, all_filter_keys: `${API}filters/index.json`, how_to_read_a_view: `${API}reading-a-view.md`, cases: `${API}cases/index.json`, time_series: `${API}series/index.json`, cross_tabs: `${API}crosstab/index.json`, danger_ranking: `${API}rank/danger.json`, report_delay_ranking: `${API}rank/report-delay.json`, whole_corpus_json: `${SITE}data/corpus.json`, whole_corpus_csv: `${SITE}data/corpus.csv`, manifest: `${API}manifest.json` },
    readable_versions: 'Markdown twins exist for: index.md, fields.md, fields/<field>.md, cases/index.md, cases/compact.md, cases/<id>.md, view/all.md and every view with one or two filters (swap .json for .md; the two-filter page is short and leaves the breakdown to the data file). Three-filter views are JSON only.',
    wrong_order: 'A two-filter address with its keys the wrong way round has a small file that gives the right address ("correct_url") and the count. Three-filter addresses in the wrong order have no file.',
    credits: m.datasets.map((d) => ({ name: d.name, by: d.by, licence: d.licence, url: d.url, cases: d.cases })),
  };
  emit('api/v1/index.json', index, 'index');

  const eg1 = keys.find((k) => k.key === 'category.access') ?? keys[0]; const eg2 = keys.find((k) => k.key === 'setting.testing') ?? keys[1]; const eg3 = keys.find((k) => k.key === 'year.2026') ?? keys[2];
  const guide = [
    '# AI Breach Vis', '',
    `> ${N} publicly reported cases of AI systems acting beyond their instructions or authorised limits (reaching systems they were not meant to, getting past technical restrictions, publishing without permission, going against explicit instructions), each with sources, dates and structured fields. ${fields.length} of the fields can be used as filters. Everything here is a static file: there is no query endpoint, only addresses to fetch. Built ${m.generated_on}.`, '',
    'Read this before using the numbers:', '',
    '- The record counts what gets disclosed, not what happens. Developers and evaluators that publish more appear more often, so counts per company are not a safety ranking.',
    '- A case is included only when the account is corroborated to a reasonable degree (confirmed at least in part by the developer, the affected organisation, a government body or an evaluator, or backed by public records an independent party has checked).',
    '- Fields marked "assessed" are this project\'s reading of the cited sources, each with a stated confidence. The danger score (0 to 100) is a weighted composite of those judgements, not a measurement.',
    '- When you repeat a claim about a case, cite the case\'s own linked sources.', '',
    '## Fastest route: every case in one small table', '',
    `[${API}cases/compact.md](${API}cases/compact.md) has one row per case (also as [TSV](${API}cases/compact.tsv)): id, title, date reported, developer, boundary crossed, setting, outcome, whether real systems were touched, harm, complexity, reach, what stopped it, oversight and danger score. It is small enough to read whole, so most counts, lists and comparisons can be answered from that one fetch without building any address. Use the views below for exact breakdowns across all ${fields.length} fields.`, '',
    '## How to get an answer', '',
    `- One case: each case is at \`${API}cases/<id>.md\` (readable) and \`.json\` (data). To find a case from a name or a description ("the Wikimedia one"), scan the titles in [${API}cases/index.md](${API}cases/index.md) or the table above and take the id from the same row.`,
    `- Readable or data: \`.md\` exists for cases, fields, \`view/all\` and every view with one or two filters (the two-filter page is short: count and cases, with the breakdown left to the \`.json\`). Three-filter views are \`.json\` only.`,
    `- A count or a list for one filter: \`${API}view/<key>.json\`. A filter key is \`<field>.<value>\`, for example \`${eg1.key}\`. The fields are listed below; each field's page lists its keys with their addresses (as data: \`${API}fields/<field>.json\`).`,
    `- Several filters at once (AND), up to ${MAX_DEPTH}: \`${API}view/${Array.from({ length: MAX_DEPTH }, () => '<key>').join('/')}.json\` with the keys sorted and joined by "/". Example: ${viewUrl([eg1, eg2, eg3].slice(0, Math.max(2, MAX_DEPTH)).sort((x, y) => x.i - y.i))}`,
    '- Sorting the keys: compare the whole key texts character by character by ASCII code ("-" then "." then digits then "_" then letters). This is not a dictionary sort and not a sort by field name: `technique_families.deception` comes before `techniques.spending`, which comes before `techniques_attempted.spending`. Keys are lower case. If two keys are the wrong way round, the file at that address still gives the count and the right address; a three-filter address in the wrong order simply has no file.',
    '- Key values: a value made only of lower-case letters, digits, "." and "_" is used unchanged (`category.task_scope`, `harm_realised.3`). Any other value is lower-cased, each run of other characters becomes one "-", and "-" or "." at either end is dropped (`United States` gives `jurisdiction.united-states`, `Claude Opus 4.6` gives `models.claude-opus-4.6`, `acknowledged by developer` gives `attribution.acknowledged-by-developer`). Five fields are worked out for this service and are not fields in the case files: `year`, `quarter` (`quarter.2026-q3`), `month` (`month.2026-09`), `danger_band` and `report_delay`. The safest source of a key is a field page or a case file\'s `filter_keys` list.',
    '- Two values of the same field can be combined only for fields that hold several values per case (for example two techniques used together). For other fields that combination is always empty.',
    `- Pre-computed levels: ${levels.map((l) => `${l.filters} filter${l.filters === 1 ? '' : 's'}: ${l.files.toLocaleString('en-GB')} views (${l.min_cases > 1 ? `a ${l.filters}-filter combination has a file only if at least ${l.min_cases} cases match it` : 'every combination that matches at least one case'})`).join('; ')}.`,
    '- A missing file is not proof of zero. It can also mean a misspelt key, keys out of order, or too few cases for that level. The reliable way to get a count is the `breakdown` of the view one level up: it gives the number of cases for every further key, and a key that is absent there has zero (three-filter views are slim and cover the main fields only, so do not read a missing field there as zero). So for two filters you can read the answer from either single-filter view without fetching the pair at all.',
    `- How to read a view (what breakdown, no_value and stats mean): [${API}reading-a-view.md](${API}reading-a-view.md). Views at the deepest level are slimmed down: their breakdown covers the main fields only. Every view, at every level, lists its cases with id, title, date reported and danger score.`,
    `- Is zero really zero? A value missing from a breakdown has no matching cases, provided the value exists. Each field page lists every value the field can take (\`full_scale\`; open-ended fields such as models and developers list every value present), and [${API}filters/index.json](${API}filters/index.json) lists every key that has at least one case. If the view one level up is missing too, go up again: a single-filter view always exists for every key in that list.`,
    '- More filters than the deepest level, or "this OR that": every view has a `cases` list of ids. Intersect the lists for AND, take the union for OR.',
    '- Shares and averages: some fields are blank for some cases. Each view has `no_value` (cases with nothing recorded, per field); work out shares over `count` minus that. Fields that hold several values per case can add up to more than `count`. Means and medians in `stats` cover only cases that have the number.',
    `- Trends over time: \`${API}series/<month|quarter>/<field>.json\` (or \`.csv\`) gives cases per period split by that field, for every filter field except year, quarter and month. Each view also has its own \`by_month\` (months with no cases are left out).`,
    `- Two fields against each other: \`${API}crosstab/<fieldA>/<fieldB>.json\`, the two field names in ASCII order; only that order exists.`,
    `- Anything else: the whole corpus is one file, [${SITE}data/corpus.json](${SITE}data/corpus.json) (or [CSV](${SITE}data/corpus.csv)). It is large (about ${Math.round(JSON.stringify(corpus).length / 1000)} thousand characters), so use it only if you can run code over it.`, '',
    '## Fields you can filter by', '',
    'The name on the left is what goes in a filter key; open it for the values it takes.', '',
    ...fields.map((f) => `- [\`${f.key}\`](${API}fields/${f.key}.md): ${f.label}`), '',
    '## Start here', '',
    `- [Every case in one table](${API}cases/compact.md): the whole corpus in one small file`,
    `- [Service index](${API}index.json): every entry point and the naming rules, as JSON`,
    `- [All cases, unfiltered view](${API}view/all.md): totals, monthly counts, and the breakdown by every field`,
    `- [Fields and filter keys](${API}fields.md): what every field means (as data: [fields.json](${API}fields.json))`,
    `- [All cases](${API}cases/index.md): one line per case`,
    `- [Danger ranking](${API}rank/danger.json): every case by danger score, with the parts of the score`,
    `- [Reporting delay](${API}rank/report-delay.json): days from event to public report, case by case`,
    `- [Time series index](${API}series/index.json) and [cross-tab index](${API}crosstab/index.json)`, '',
    '## Licence and credits', '',
    `- This project's own work (assessed and computed fields, summaries of cases it added) is CC BY 4.0. Full terms: [${SITE}data/LICENSE.txt](${SITE}data/LICENSE.txt)`,
    ...m.datasets.map((d) => `- [${d.name}](${d.url}) by ${d.by}, ${d.licence}: ${d.cases} cases. ${d.use}`),
    '- Reports and statements linked from each case belong to their publishers and are not reproduced here.', '',
    '## Optional', '',
    `- [The website](${SITE}): interactive charts of the same data`,
    `- [Everything in one file](${SITE}llms-full.txt): this guide, the field dictionary and every case as text. Far too large for a fetch tool (over 800 thousand characters); only for tools that download and search files. For a whole-corpus read, use the compact table above.`,
    `- [Build details](${API}manifest.json): how many files of each kind, and the thresholds used`, '',
  ].join('\n');
  emit('llms.txt', guide, 'guide');
  emit('api/v1/index.md', guide, 'guide');
  emit('llms-full.txt', [guide, '', '---', '', fmd.join('\n'), '', '---', '', ...order.map((i) => caseMarkdown(cases[i]) + '\n\n---\n')].join('\n'), 'guide');
  // The visitor-count snippet is kept in one place (index.html) and copied onto this page.
  const analytics = (readFileSync(join(ROOT, 'index.html'), 'utf8').match(/<!-- Matomo -->[\s\S]*?<!-- End Matomo Code -->/) ?? [''])[0].replace(/\n\s*/g, '\n');
  emit('404.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not found - AI Breach Vis</title><meta name="robots" content="noindex">${analytics}</head><body><h1>Nothing at this address</h1><p>If you were fetching a data view: the filter keys in the address must be sorted in ASCII order ("-" then "." then digits then "_" then letters), and a combination only has a file when enough cases match it (${levels.map((l) => `${l.filters} filter${l.filters === 1 ? '' : 's'}: at least ${l.min_cases}`).join('; ')}). No file means no cases, too few cases, a misspelt key, or keys out of order; the "breakdown" in a one-filter or two-filter view gives the true count for any further key (three-filter views are slim and list the main fields only). Cross-tab addresses take the two field names in ASCII order.</p><p>Guide for AI tools: <a href="${SITE}llms.txt">${SITE}llms.txt</a>. All filter keys: <a href="${API}filters/index.json">${API}filters/index.json</a>. Website: <a href="${SITE}">${SITE}</a>.</p></body></html>\n`, 'guide');
  manifest.files = files + 1; emit('api/v1/manifest.json', { ...manifest, bytes, by_kind: tally }, 'index');
  return { levels };
}

const t0 = Date.now();
if (AUTO3) {
  // Try thresholds from generous to strict and keep the first whose total size fits the budget.
  const budget = Number(flags.budget ?? cfg.size_budget_mb);
  let chosen = null;
  for (const m of cfg.auto_candidates) {
    const out = execFileSync(process.execPath, ['--max-old-space-size=6144', fileURLToPath(import.meta.url), '--stats', `--min3=${m}`], { maxBuffer: 64 * 1024 * 1024 }).toString();
    const mb = Number(/([\d.]+) MB/.exec(out)?.[1]);
    console.log(`  sizing: three-filter views with at least ${m} cases -> ${mb} MB`);
    if (mb <= budget) { chosen = m; break; }
  }
  MIN[3] = chosen ?? cfg.auto_candidates[cfg.auto_candidates.length - 1];
  console.log(`Three-filter threshold set to ${MIN[3]} cases (size budget ${budget} MB).`);
}
if (MIN.slice(2).some((n, i, a) => i > 0 && n > 0 && a[i - 1] > n)) { console.error('Thresholds may not fall as depth grows.'); process.exit(1); }
const { levels } = build();
console.log(`${STATS_ONLY ? 'Would write' : 'Wrote'} ${files.toLocaleString('en-GB')} files, ${(bytes / 1048576).toFixed(1)} MB, in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${STATS_ONLY ? '(nothing written)' : join(OUT, 'api', 'v1')}`);
console.log(`Filter keys: ${K} across ${fields.length} fields. Views: ${levels.map((l) => `${l.filters} filter${l.filters === 1 ? '' : 's'} ${l.files.toLocaleString('en-GB')}${l.min_cases > 1 ? ` (min ${l.min_cases} cases)` : ''}`).join(', ')}.`);
for (const [k, v] of Object.entries(tally)) console.log(`  ${k.padEnd(28)} ${String(v.files).padStart(8)} files ${(v.bytes / 1048576).toFixed(1).padStart(8)} MB  avg ${(v.bytes / v.files / 1024).toFixed(1)} KB`);
