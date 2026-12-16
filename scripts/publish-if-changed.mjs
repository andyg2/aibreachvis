// Publish step of the unattended daily run.
// Compares the corpus compiled on this machine with the one on the live site and, only when the
// cases, sources or field definitions differ, runs the normal publish (npm run deploy).
// The daily run itself never adds cases: what gets published is upstream changes picked up by the
// sync plus whatever was approved and merged in a session with the user.
// Usage: node scripts/publish-if-changed.mjs [--dry]
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const dry = process.argv.includes('--dry');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const LIVE = (pkg.homepage ?? 'https://andyg2.github.io/aibreachvis/').replace(/\/?$/, '/') + 'data/corpus.json';
// Everything except the build date, in a stable order.
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const print = (c) => { const { generated_on, ...meta } = c.meta ?? {}; return createHash('sha256').update(JSON.stringify(sortKeys({ ...c, meta }))).digest('hex'); };
const ids = (c) => new Set((c.cases ?? []).map((x) => x.id));

const local = JSON.parse(readFileSync('public/data/corpus.json', 'utf8'));
let live;
try {
  const res = await fetch(LIVE + '?t=' + Date.now(), { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error('http ' + res.status);
  live = await res.json();
} catch (e) { console.log(`Publish check: could not read the live corpus (${e.message}). Nothing published.`); process.exit(1); }

if (print(local) === print(live)) { console.log(`Publish check: the live site already matches this machine (${local.cases.length} cases). Nothing to publish.`); process.exit(0); }
const a = ids(local), b = ids(live);
const added = [...a].filter((x) => !b.has(x)), removed = [...b].filter((x) => !a.has(x));
console.log(`Publish check: this machine has ${local.cases.length} cases, the live site ${live.cases.length}. Added: ${added.join(', ') || 'none'}. Removed: ${removed.join(', ') || 'none'}.${added.length || removed.length ? '' : ' Same cases, changed content.'}`);
// A sudden drop in cases is more likely a fault than an intention: leave that to a person.
if (removed.length > 3) { console.log('More than 3 cases would disappear from the live site. Not publishing; check by hand.'); process.exit(1); }
if (dry) { console.log('Dry run: nothing published.'); process.exit(0); }
const r = spawnSync('npm', ['run', 'deploy'], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
