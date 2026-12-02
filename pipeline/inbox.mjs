// The triage queue of candidate reports.
// Usage:
//   node pipeline/inbox.mjs                      list items awaiting triage
//   node pipeline/inbox.mjs --all                list everything
//   node pipeline/inbox.mjs set <id> <status> [--note="..."] [--case=<case id>]
// Statuses: new, reading (being looked at), case_added, source_added (extra source for an
// existing case), watching (not enough yet, keep an eye on it), rejected, needs_manual.
import { P, parseArgs, readJson, writeJson } from './lib/common.mjs';

const STATUSES = ['new', 'reading', 'case_added', 'source_added', 'watching', 'rejected', 'needs_manual'];
const { flags, rest } = parseArgs();
const inbox = readJson(P.inbox, []);
if (rest[0] === 'set') {
  const [, id, status] = rest;
  const item = inbox.find((i) => i.id === id || i.url === id);
  if (!item) { console.error(`No inbox item "${id}".`); process.exit(1); }
  if (!STATUSES.includes(status)) { console.error(`Status must be one of: ${STATUSES.join(', ')}`); process.exit(1); }
  item.status = status; item.triaged_on = new Date().toISOString().slice(0, 10);
  if (typeof flags.note === 'string') item.note = flags.note;
  if (typeof flags.case === 'string') item.case_id = flags.case;
  writeJson(P.inbox, inbox);
  console.log(`${item.id} -> ${status}${item.note ? ` (${item.note})` : ''}`);
} else {
  const show = flags.all ? inbox : inbox.filter((i) => ['new', 'reading', 'needs_manual', 'watching'].includes(i.status));
  for (const i of show.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) console.log(`${i.id}  ${i.status.padEnd(12)} [${String(i.score ?? '-').padStart(2)}] ${i.published ?? '          '} ${(i.found_by ?? 'added by hand').padEnd(26)} ${(i.title ?? '').slice(0, 80)}\n    ${i.url}${i.note ? `\n    note: ${i.note}` : ''}`);
  const tally = inbox.reduce((m, i) => ((m[i.status] = (m[i.status] ?? 0) + 1), m), {});
  console.log(`\n${show.length} shown. All items by status: ${JSON.stringify(tally)}`);
}
