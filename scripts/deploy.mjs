// Publish the site to GitHub Pages.
//   npm run deploy      = compile data, type-check, build the site, then publish
// Two parts:
//   1. The small hand-built part (the app and the corpus files in dist/) is pushed from this machine
//      to the gh-pages branch as a single commit with no history. The data never goes in main.
//   2. A GitHub Action ("Publish site", .github/workflows/pages.yml) then generates the static data
//      service on GitHub's machine (a few hundred thousand small files), checks it against the
//      corpus and deploys the lot. Nothing large is uploaded from here.
// Usage: node scripts/deploy.mjs [--dry] [--no-wait] [--min3=<n>] [--min4=<n>]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync, execSync, spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

const flag = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const dry = process.argv.includes('--dry');
if (!existsSync('dist/index.html') || !existsSync('dist/data/corpus.json')) { console.error('dist/ is missing or has no data. Run "npm run build" first.'); process.exit(1); }
const corpus = JSON.parse(readFileSync('dist/data/corpus.json', 'utf8'));
const { counts } = corpus.meta;
if (counts.cases < 1) { console.error('The corpus is empty; refusing to publish.'); process.exit(1); }
// Nothing private may ship: no session links, no local paths.
const blob = readFileSync('dist/data/corpus.json', 'utf8') + readFileSync('dist/index.html', 'utf8');
for (const bad of ['claude.ai', 'Claude-Session', 'C:\\\\', '/Users/']) if (blob.includes(bad)) { console.error(`Refusing to publish: found "${bad}" in the output.`); process.exit(1); }
// Only these may be published from data/. The pipeline status (watchlist health, triage queue) is for this machine only.
const allowed = ['corpus.json', 'corpus.csv', 'LICENSE.txt'];
const extra = readdirSync('dist/data').filter((f) => !allowed.includes(f) && f !== 'pipeline.json');
if (extra.length) { console.error(`Refusing to publish: unexpected files in data/: ${extra.join(', ')}`); process.exit(1); }
writeFileSync('dist/.nojekyll', '');

const sh = (cmd) => execSync(cmd, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const sha = sh('git rev-parse --short HEAD');
const dirty = sh('git status --porcelain') ? ' (with uncommitted changes)' : '';
const message = `Publish site: ${counts.cases} cases, ${counts.source_documents} sources, corpus ${corpus.meta.corpus_version}, fields ${corpus.meta.fields_version}, code ${sha}${dirty}`;
console.log(message);
// The Action runs the generator from main as it is on GitHub, so that must be up to date.
try { sh('git fetch -q origin main'); if (sh('git rev-parse HEAD') !== sh('git rev-parse origin/main')) console.log('Note: main on GitHub differs from this checkout. The data service is generated from the code on GitHub; push main first if the generator changed.'); } catch { /* offline check only */ }
if (dry) { console.log('Dry run: nothing published.'); process.exit(0); }

const remote = sh('git remote get-url origin');
const name = sh('git config user.name'); const email = sh('git config user.email');
const store = resolve('data', 'pages.git'); const tree = resolve('dist');
const t0 = Date.now(); const lap = (what) => console.log(`  ${what} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
const git = (args) => execFileSync('git', [`--git-dir=${store}`, ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }).toString().trim();
if (!existsSync(store)) { mkdirSync(store, { recursive: true }); execFileSync('git', ['init', '-q', '--bare', store]); }
git(['config', 'gc.auto', '0']);

// Everything in dist/ except what the Action generates and what must stay on this machine.
const generated = (r) => r === 'llms.txt' || r === 'llms-full.txt' || r === '404.html' || r.startsWith('api/');
const list = [];
(function walk(dir, rel) { for (const e of readdirSync(dir, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) { if (!generated(`${r}/`)) walk(join(dir, e.name), r); } else if (!generated(r) && r !== 'data/pipeline.json') list.push(r); } })(tree, '');
// Hand the files to git as one stream: one commit, no parent, no working copy needed.
const fi = spawn('git', [`--git-dir=${store}`, 'fast-import', '--quiet', '--force', '--date-format=now'], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((ok, fail) => fi.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`git fast-import exited ${code}`)))));
const put = (chunk) => new Promise((ok) => { if (fi.stdin.write(chunk)) ok(); else fi.stdin.once('drain', ok); });
const msg = Buffer.from(message);
await put(`commit refs/heads/gh-pages\ncommitter ${name} <${email}> now\ndata ${msg.length}\n`); await put(msg); await put('\n');
for (const r of list) {
  if (/[\n"]/.test(r)) throw new Error(`Unsupported file name: ${r}`);
  const body = readFileSync(join(tree, r));
  await put(`M 100644 inline ${r}\ndata ${body.length}\n`); await put(body); await put('\n');
}
fi.stdin.end();
await done;
execFileSync('git', [`--git-dir=${store}`, 'push', '--force', '--quiet', remote, 'refs/heads/gh-pages:refs/heads/gh-pages'], { stdio: ['ignore', 'inherit', 'inherit'] });
try { execFileSync('git', [`--git-dir=${store}`, 'gc', '--quiet', '--prune=now'], { stdio: 'ignore' }); } catch { /* tidy-up only */ }
lap(`site uploaded: ${list.length} files`);

// Start the Action that generates the data service and deploys.
const started = new Date(Date.now() - 180000).toISOString(); // generous: this machine and GitHub may disagree about the time
const inputs = ['min3', 'min4'].flatMap((k) => (flag(k) !== undefined ? ['-f', `${k}=${flag(k)}`] : []));
execFileSync('gh', ['workflow', 'run', 'pages.yml', '--ref', 'main', ...inputs], { stdio: ['ignore', 'pipe', 'inherit'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let run = null;
for (let i = 0; i < 20 && !run; i++) {
  await sleep(3000);
  const runs = JSON.parse(execFileSync('gh', ['run', 'list', '--workflow', 'pages.yml', '--limit', '5', '--json', 'databaseId,createdAt,status,url']).toString());
  run = runs.find((r) => r.createdAt >= started) ?? null;
}
if (!run) { console.error('The publish job did not start. Check the Actions tab on GitHub.'); process.exit(1); }
lap(`publish job started: ${run.url}`);
if (process.argv.includes('--no-wait')) { console.log('Not waiting. The site updates when that job finishes.'); process.exit(0); }
let state = null; let lastStep = '';
for (let i = 0; i < 360; i++) {
  await sleep(10000);
  try { state = JSON.parse(execFileSync('gh', ['run', 'view', String(run.databaseId), '--json', 'status,conclusion,jobs']).toString()); } catch { continue; }
  const step = state.jobs?.[0]?.steps?.find((s) => s.status === 'in_progress')?.name ?? '';
  if (step && step !== lastStep) { lastStep = step; lap(`GitHub: ${step}`); }
  if (state.status === 'completed') break;
}
if (state?.conclusion === 'success') {
  let url = ''; try { url = sh('gh api repos/{owner}/{repo}/pages --jq .html_url'); } catch { /* fine */ }
  lap('GitHub: finished');
  console.log(`Published and live at ${url}.`);
} else {
  console.error(`The publish job ended as "${state?.conclusion ?? state?.status ?? 'unknown'}". The previous version stays live. Details: ${run.url}`);
  try { console.error(execFileSync('gh', ['run', 'view', String(run.databaseId), '--log-failed']).toString().split('\n').slice(-25).join('\n')); } catch { /* log not available */ }
  process.exit(1);
}
