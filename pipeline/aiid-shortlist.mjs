// Shortlist AI Incident Database incidents that may fit this corpus: an AI system itself acting
// beyond its limits (not people misusing AI, and not plain errors such as wrong answers).
// Reads the public weekly snapshot unpacked under data/aiid/mongodump_full_snapshot.
// Usage: node pipeline/aiid-shortlist.mjs [--min=4]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA, P, loadCases, parseArgs, readJson, writeJson, canonicalUrl } from './lib/common.mjs';
import { parseCsv } from './lib/csv.mjs';
import { scoreIncident } from './lib/aiid-score.mjs';

const { flags } = parseArgs();
const MIN = Number(flags.min ?? 4);
const dir = join(DATA, 'aiid', 'mongodump_full_snapshot');
const incidents = parseCsv(readFileSync(join(dir, 'incidents.csv'), 'utf8'));
const reports = parseCsv(readFileSync(join(dir, 'reports.csv'), 'utf8'));
const mit = new Map(parseCsv(readFileSync(join(dir, 'classifications_MIT.csv'), 'utf8')).map((m) => [m['Incident ID'], m]));
const repByNum = new Map(reports.map((r) => [String(r.report_number), r]));

const known = new Set();
for (const c of loadCases()) for (const s of c.sources ?? []) if (s.url) known.add(canonicalUrl(s.url));

const decided = readJson(join(DATA, 'local', 'aiid-decisions.json'), {});
const out = [];
for (const i of incidents) {
  let { score, hits } = scoreIncident(i.title, i.description);
  const m = mit.get(i.incident_id);
  if (m && /^7\.1|^7\.2|^2\.2/.test(m['Risk Subdomain'])) { score += 3; hits.push(`MIT ${m['Risk Subdomain'].slice(0, 3)}`); }
  if (m?.Entity === 'AI' && /^7\.|^2\./.test(m['Risk Subdomain'] ?? '')) score += 1;
  if (score < MIN || (decided[i.incident_id] && !flags.all)) continue;
  const nums = JSON.parse(i.reports || '[]');
  const reps = nums.map((n) => repByNum.get(String(n))).filter(Boolean).map((r) => ({ report_number: Number(r.report_number), url: r.url, title: r.title, source_domain: r.source_domain, date_published: r.date_published?.slice(0, 10) || null }));
  const overlap = reps.filter((r) => known.has(canonicalUrl(r.url))).length;
  out.push({ incident_id: Number(i.incident_id), date: i.date, title: i.title, description: i.description, deployer: i['Alleged deployer of AI system'], developer: i['Alleged developer of AI system'], harmed: i['Alleged harmed or nearly harmed parties'], mit: m ? { domain: m['Risk Domain'], subdomain: m['Risk Subdomain'], entity: m.Entity, intent: m.Intent, timing: m.Timing } : null, score, hits, reports: reps, shares_source_with_existing_case: overlap });
}
out.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
writeJson(join(P.work, 'aiid-shortlist.json'), out);
console.log(`${incidents.length} incidents, ${out.length} shortlisted (score >= ${MIN}), ${out.filter((o) => o.shares_source_with_existing_case).length} share a source with an existing case.`);
const yr = {}; for (const o of out) yr[o.date.slice(0, 4)] = (yr[o.date.slice(0, 4)] ?? 0) + 1; console.log(JSON.stringify(yr));
for (const o of out) console.log(`${String(o.score).padStart(3)} #${o.incident_id} ${o.date} ${o.shares_source_with_existing_case ? '[known] ' : ''}${o.title.slice(0, 110)}`);
