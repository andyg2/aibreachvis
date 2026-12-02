// Build a review packet per shortlisted AI Incident Database incident: the database's own summary
// plus the text of its linked reports (as held in the public snapshot).
// Usage: node pipeline/aiid-packets.mjs <incident_id> [<incident_id> ...] [--batches=4]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA, P, parseArgs, writeJson, writeText } from './lib/common.mjs';
import { parseCsv } from './lib/csv.mjs';

const { flags, rest } = parseArgs();
const ids = rest.map(String);
const dir = join(DATA, 'aiid', 'mongodump_full_snapshot');
const incidents = new Map(parseCsv(readFileSync(join(dir, 'incidents.csv'), 'utf8')).map((i) => [i.incident_id, i]));
const reports = new Map(parseCsv(readFileSync(join(dir, 'reports.csv'), 'utf8')).map((r) => [String(r.report_number), r]));
const out = join(P.work, 'aiid');
const PER_REPORT = 7000; const MAX_REPORTS = 7;

for (const id of ids) {
  const i = incidents.get(id);
  if (!i) { console.log(`No incident ${id}`); continue; }
  const reps = JSON.parse(i.reports || '[]').map((n) => reports.get(String(n))).filter(Boolean).sort((a, b) => (a.date_published ?? '').localeCompare(b.date_published ?? ''));
  let md = `# AIID incident ${id}\n\nAIID page: https://incidentdatabase.ai/cite/${id}/\nAIID date: ${i.date}\nAIID title: ${i.title}\nAIID description (do not copy the wording): ${i.description}\nAlleged deployer: ${i['Alleged deployer of AI system']}\nAlleged developer: ${i['Alleged developer of AI system']}\nAlleged harmed: ${i['Alleged harmed or nearly harmed parties']}\nLinked reports: ${reps.length}\n`;
  reps.slice(0, MAX_REPORTS).forEach((r, n) => {
    const text = (r.text ?? '').replace(/\n{3,}/g, '\n\n');
    md += `\n---\n## Report ${n + 1}: ${r.title}\nURL: ${r.url}\nSite: ${r.source_domain}\nAuthors: ${r.authors}\nPublished: ${(r.date_published ?? '').slice(0, 10)}\n\n${text.slice(0, PER_REPORT)}${text.length > PER_REPORT ? `\n[... cut, ${text.length - PER_REPORT} more characters]` : ''}\n`;
  });
  if (reps.length > MAX_REPORTS) md += `\n---\nOther linked reports (not shown):\n${reps.slice(MAX_REPORTS).map((r) => `- ${(r.date_published ?? '').slice(0, 10)} ${r.source_domain}: ${r.title} ${r.url}`).join('\n')}\n`;
  writeText(join(out, 'packets', `${id}.md`), md);
}
const n = Number(flags.batches ?? 4);
const batches = Array.from({ length: n }, () => []);
ids.forEach((id, k) => batches[k % n].push(Number(id)));
batches.forEach((b, k) => writeJson(join(out, `batch-${k + 1}.json`), b));
console.log(`Wrote ${ids.length} packets to data/work/aiid/packets and ${n} batch lists.`);
