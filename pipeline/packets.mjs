// Build one review packet per case: the case record plus the most relevant passages
// from each of its scraped sources. Packets are what gets read (by the assistant or a
// person) when filling in or revising the assessed fields in data/overlay/assessments.json.
// Output: data/work/packets/<case-id>.md and data/work/packets/index.json
// Usage: node pipeline/packets.mjs [--only=<case-id substring>] [--words=1800]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { P, loadCases, parseArgs, readJson, writeJson, writeText, urlKey } from './lib/common.mjs';

const { flags } = parseArgs();
const BUDGET = Number(flags.words ?? 1800); // words of excerpt per source
const STOP = new Set('the a an and or of to in on for with by from at as is was were be been it its that this which their they them than then not no had has have during after before into over under about also one two more most other such only when what where who how did does can could would should may might all any each per via report reports reported section says said'.split(' '));
const terms = (s) => [...new Set(String(s ?? '').toLowerCase().replace(/[^a-z0-9\s.-]/g, ' ').split(/\s+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, '')).filter((w) => w.length > 2 && !STOP.has(w)))];

// Pick the paragraphs that best match the case, keeping document order and a little context.
function excerpts(text, strong, weak, budget) {
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const total = text.split(/\s+/).length;
  if (total <= budget) return { body: text.trim(), whole: true };
  const scored = paras.map((p, i) => {
    const low = p.toLowerCase();
    let score = 0;
    for (const t of strong) if (low.includes(t)) score += 3;
    for (const t of weak) if (low.includes(t)) score += 1;
    return { i, score: score / Math.sqrt(8 + p.split(/\s+/).length / 20), words: p.split(/\s+/).length };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const keep = new Set(); let used = 0;
  for (const s of scored) {
    for (const j of [s.i - 1, s.i, s.i + 1]) {
      if (j < 0 || j >= paras.length || keep.has(j)) continue;
      const w = paras[j].split(/\s+/).length;
      if (used + w > budget && keep.size) continue;
      keep.add(j); used += w;
    }
    if (used >= budget) break;
  }
  const order = [...keep].sort((a, b) => a - b);
  let body = ''; let last = -2;
  for (const j of order) { body += (j === last + 1 ? '\n\n' : '\n\n[...]\n\n') + paras[j]; last = j; }
  return { body: body.trim(), whole: false };
}

const reach = { ...(readJson(P.upstreamReach, { cases: {} }).cases), ...(readJson(P.localReach, { cases: {} }).cases) };
const assessed = readJson(P.assessments, { cases: {} }).cases ?? {};
let cases = loadCases();
if (typeof flags.only === 'string') cases = cases.filter((c) => c.id.includes(flags.only));
const index = [];
for (const c of cases) {
  const { sources = [], display, _origin, ...record } = c;
  const strong = terms(`${c.title} ${c.model} ${c.location?.label ?? ''}`);
  let md = `# Case ${c.id}: ${c.title}\n\nOrigin: ${_origin}. Reach (1 task environment, 2 operator's own systems, 3 public internet, 4 other organisations): ${JSON.stringify(reach[c.id] ?? null)}\n\n## Current record\n\n\`\`\`json\n${JSON.stringify(record, null, 1)}\n\`\`\`\n\n## Current assessed fields\n\n\`\`\`json\n${JSON.stringify(assessed[c.id] ?? null, null, 1)}\n\`\`\`\n`;
  let missing = 0; let words = 0;
  for (const s of sources) {
    const key = urlKey(s.url);
    const txt = join(P.text, `${key}.txt`);
    const meta = readJson(join(P.text, `${key}.json`), null);
    md += `\n## Source ${s.id} (${s.type}) - ${s.publisher}\n\n- Title: ${s.title}\n- URL: ${s.url}\n- Published: ${s.published}${s.updated ? `, updated ${s.updated}` : ''}\n- Where to look: ${s.locator}\n`;
    if (!existsSync(txt)) { md += `- Scraped text: NOT AVAILABLE (fetch or extract failed)\n`; missing++; continue; }
    const text = readFileSync(txt, 'utf8');
    const weak = terms(`${s.locator} ${c.action} ${c.task}`);
    const ex = excerpts(text, strong, weak, BUDGET);
    md += `- Scraped text: data/text/${key}.txt (${meta?.words ?? '?'} words; page dates: published ${meta?.published ?? 'n/a'}, modified ${meta?.modified ?? 'n/a'})\n\n### ${ex.whole ? 'Full text' : 'Most relevant passages (read the full file if these do not settle a field)'}\n\n${ex.body}\n`;
    words += ex.body.split(/\s+/).length;
  }
  writeText(join(P.packets, `${c.id}.md`), md);
  index.push({ id: c.id, title: c.title, sources: sources.length, sources_missing_text: missing, packet_words: words, assessed: !!assessed[c.id], packet: `data/work/packets/${c.id}.md` });
}
writeJson(join(P.packets, 'index.json'), index);
console.log(`Wrote ${index.length} packets. Not yet assessed: ${index.filter((x) => !x.assessed).length}. Cases with a source lacking text: ${index.filter((x) => x.sources_missing_text).length}.`);
