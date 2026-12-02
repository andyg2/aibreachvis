// Find duplicates at three levels and write a report to data/work/dedupe.json
//  1. the same document listed under different URLs (identical bytes or identical text)
//  2. near-identical documents (syndicated or lightly edited copies)
//  3. cases that look like the same incident recorded twice
// Nothing is deleted. The compile step uses level 1 and 2 to count unique sources;
// level 3 is a review list for a person (or the assistant) to decide on.
// Usage: node pipeline/dedupe.mjs [--near=0.8] [--case=0.45]
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { P, loadCases, loadSources, parseArgs, readJson, writeJson, shingles, jaccard, containment } from './lib/common.mjs';

const { flags } = parseArgs();
const NEAR = Number(flags.near ?? 0.8);
const CASE = Number(flags.case ?? 0.45);

const sources = loadSources().map((s) => {
  const raw = readJson(join(P.raw, `${s.key}.meta.json`), null);
  const meta = readJson(join(P.text, `${s.key}.json`), null);
  const txtPath = join(P.text, `${s.key}.txt`);
  const text = existsSync(txtPath) ? readFileSync(txtPath, 'utf8') : '';
  return { ...s, raw_sha: raw?.ok ? raw.sha256 : null, text_sha: meta?.text_sha256 ?? null, words: meta?.words ?? 0, sh: text ? shingles(text) : new Set() };
});

// Union-find to build clusters.
const parent = new Map(sources.map((s) => [s.key, s.key]));
const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
const union = (a, b) => { const [ra, rb] = [find(a), find(b)]; if (ra !== rb) parent.set(rb, ra); };

const links = [];
for (let i = 0; i < sources.length; i++) {
  for (let j = i + 1; j < sources.length; j++) {
    const [a, b] = [sources[i], sources[j]];
    let reason = null; let score = 1;
    if (a.raw_sha && a.raw_sha === b.raw_sha) reason = 'identical file';
    else if (a.text_sha && a.text_sha === b.text_sha) reason = 'identical text';
    else if (a.words > 150 && b.words > 150) {
      const jac = jaccard(a.sh, b.sh);
      const con = containment(a.sh, b.sh);
      const ratio = Math.min(a.words, b.words) / Math.max(a.words, b.words);
      if (jac >= NEAR) { reason = 'near-identical text'; score = jac; }
      else if (con >= 0.9 && ratio >= 0.5) { reason = 'one mostly contains the other'; score = con; }
      else if (con >= 0.5) links.push({ a: a.url, b: b.url, kind: 'substantial overlap (not merged)', score: Number(con.toFixed(3)) });
    }
    if (reason) { union(a.key, b.key); links.push({ a: a.url, b: b.url, kind: reason, score: Number(score.toFixed(3)) }); }
  }
}
const clusters = new Map();
for (const s of sources) { const r = find(s.key); clusters.set(r, [...(clusters.get(r) ?? []), s]); }
const duplicateSources = [...clusters.values()].filter((c) => c.length > 1).map((c) => ({ urls: c.map((s) => s.url), publishers: [...new Set(c.map((s) => s.publisher))], cases: [...new Set(c.flatMap((s) => s.case_ids))] }));

// Case level: compare the descriptive text of every pair of cases.
const cases = loadCases();
const STOP = new Set('the a an and or of to in on for with by from at as is was were be been it its that this which their they them than then not no had has have during after before into over under about model models agent agents ai test tests run runs task tasks'.split(' '));
const bag = (c) => new Set(`${c.title} ${c.task} ${c.action} ${c.outcome} ${c.location?.label ?? ''}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
const bags = cases.map(bag);
const possibleDuplicateCases = [];
for (let i = 0; i < cases.length; i++) {
  for (let j = i + 1; j < cases.length; j++) {
    const [a, b] = [cases[i], cases[j]];
    const sim = jaccard(bags[i], bags[j]);
    const sharedDev = a.developers?.some((d) => b.developers?.includes(d));
    const sharedSource = a.sources?.some((s) => b.sources?.some((t) => t.url === s.url));
    const sameModel = a.model && a.model === b.model;
    // Sharing a source is normal (one report often lists several incidents), so text similarity must carry it.
    const score = sim + (sharedDev ? 0.05 : 0) + (sameModel ? 0.05 : 0) + (sharedSource ? 0.05 : 0);
    if (score >= CASE) possibleDuplicateCases.push({ a: a.id, b: b.id, a_title: a.title, b_title: b.title, text_similarity: Number(sim.toFixed(3)), shared_developer: !!sharedDev, same_model: !!sameModel, shared_source: !!sharedSource });
  }
}
possibleDuplicateCases.sort((x, y) => y.text_similarity - x.text_similarity);

// Inbox items (new candidate sources) that overlap with something we already hold.
const inboxKeys = new Set(readJson(P.inbox, []).map((s) => s.url));
const inboxOverlap = links.filter((l) => inboxKeys.has(l.a) || inboxKeys.has(l.b));

const report = {
  generated_at: new Date().toISOString(),
  thresholds: { near_duplicate_text: NEAR, case_similarity: CASE },
  totals: { source_urls: sources.length, with_text: sources.filter((s) => s.words > 0).length, unique_documents: clusters.size, duplicate_groups: duplicateSources.length, possible_duplicate_cases: possibleDuplicateCases.length },
  duplicate_sources: duplicateSources,
  overlapping_sources: links.filter((l) => l.kind.startsWith('substantial')).sort((x, y) => y.score - x.score),
  possible_duplicate_cases: possibleDuplicateCases,
  inbox_overlap: inboxOverlap,
  cluster_of: Object.fromEntries(sources.map((s) => [s.url, find(s.key)])),
};
writeJson(P.dedupe, report);
console.log(JSON.stringify(report.totals, null, 2));
for (const d of duplicateSources) console.log('Duplicate documents:\n  ' + d.urls.join('\n  '));
for (const c of possibleDuplicateCases.slice(0, 15)) console.log(`Possible duplicate cases (${c.text_similarity}): ${c.a}  <>  ${c.b}`);
