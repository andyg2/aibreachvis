// Publish the built site (dist/) to the gh-pages branch, which GitHub Pages serves.
// The data is not in the main branch, so the build always happens on this machine:
//   npm run deploy      = compile data, type-check, build the site and the data service, then publish
// The site can hold a few hundred thousand small files, so this does not copy it anywhere: a
// separate git store (data/pages.git) uses dist/ directly as its working folder. Each publish is a
// single commit with no history; because the store remembers what was sent last time, only files
// that changed are uploaded.
// Usage: node scripts/deploy.mjs [--dry] [--no-wait]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFileSync, execSync, spawn } from 'node:child_process';
import { join, resolve } from 'node:path';

const dry = process.argv.includes('--dry');
if (!existsSync('dist/index.html') || !existsSync('dist/data/corpus.json')) { console.error('dist/ is missing or has no data. Run "npm run build" first.'); process.exit(1); }
const corpus = JSON.parse(readFileSync('dist/data/corpus.json', 'utf8'));
const { counts } = corpus.meta;
if (counts.cases < 1) { console.error('The corpus is empty; refusing to publish.'); process.exit(1); }
// Nothing private may ship: no session links, no local paths. (The data service files are scanned by scripts/check-api.mjs.)
const blob = readFileSync('dist/data/corpus.json', 'utf8') + readFileSync('dist/index.html', 'utf8') + (existsSync('dist/llms.txt') ? readFileSync('dist/llms.txt', 'utf8') : '');
for (const bad of ['claude.ai', 'Claude-Session', 'C:\\\\', '/Users/']) if (blob.includes(bad)) { console.error(`Refusing to publish: found "${bad}" in the output.`); process.exit(1); }
// Only these may be published from data/. The pipeline status (watchlist health, triage queue) is for this machine only.
const allowed = ['corpus.json', 'corpus.csv', 'LICENSE.txt'];
const extra = readdirSync('dist/data').filter((f) => !allowed.includes(f) && f !== 'pipeline.json');
if (extra.length) { console.error(`Refusing to publish: unexpected files in data/: ${extra.join(', ')}`); process.exit(1); }
writeFileSync('dist/.nojekyll', '');
const manifest = existsSync('dist/api/v1/manifest.json') ? JSON.parse(readFileSync('dist/api/v1/manifest.json', 'utf8')) : null;
const sha = execSync('git rev-parse --short HEAD').toString().trim();
const dirty = execSync('git status --porcelain').toString().trim() ? ' (with uncommitted changes)' : '';
const message = `Publish site: ${counts.cases} cases, ${counts.source_documents} sources, corpus ${corpus.meta.corpus_version}, fields ${corpus.meta.fields_version}${manifest ? `, data service ${manifest.files} files` : ''}, code ${sha}${dirty}`;
console.log(message);
if (dry) { console.log('Dry run: nothing published.'); process.exit(0); }

const remote = execSync('git remote get-url origin').toString().trim();
const name = execSync('git config user.name').toString().trim(); const email = execSync('git config user.email').toString().trim();
const store = resolve('data', 'pages.git'); const tree = resolve('dist');
const t0 = Date.now(); const lap = (what) => console.log(`  ${what} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
const git = (args, opts = {}) => execFileSync('git', [`--git-dir=${store}`, `--work-tree=${tree}`, ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, ...opts }).toString().trim();
if (!existsSync(store)) {
  mkdirSync(store, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', store]);
  git(['config', 'core.bare', 'false']);
}
// Store files byte for byte, ignore no file, and cope with a very large number of them.
for (const [k, v] of [['core.autocrlf', 'false'], ['core.safecrlf', 'false'], ['core.excludesFile', ''], ['core.fsmonitor', 'false'], ['core.untrackedCache', 'false'], ['core.longpaths', 'true'], ['gc.auto', '0'], ['pack.threads', '0'], ['http.postBuffer', '524288000']]) git(['config', k, v]);
// Hand every file straight to git as one stream. This is many times faster than "git add" for a
// very large number of small files, and the result is a single commit with no parent.
const skip = new Set(['data/pipeline.json']);
const list = [];
(function walk(dir, rel) { for (const e of readdirSync(dir, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(join(dir, e.name), r); else if (!skip.has(r)) list.push(r); } })(tree, '');
const fi = spawn('git', [`--git-dir=${store}`, 'fast-import', '--quiet', '--force', '--date-format=now'], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((ok, fail) => fi.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`git fast-import exited ${code}`)))));
const put = (chunk) => new Promise((ok) => { if (fi.stdin.write(chunk)) ok(); else fi.stdin.once('drain', ok); });
const msg = Buffer.from(message);
await put(`commit refs/heads/gh-pages-next\ncommitter ${name} <${email}> now\ndata ${msg.length}\n`); await put(msg); await put('\n');
for (const r of list) {
  if (/[\n"]/.test(r)) throw new Error(`Unsupported file name: ${r}`);
  const body = readFileSync(join(tree, r));
  await put(`M 100644 inline ${r}\ndata ${body.length}\n`); await put(body); await put('\n');
}
fi.stdin.end();
await done;
const commit = git(['rev-parse', 'refs/heads/gh-pages-next']);
const fileCount = list.length;
let previous = ''; try { previous = git(['rev-parse', '--verify', '-q', 'refs/heads/gh-pages']); } catch { /* first publish from this store */ }
git(['update-ref', 'refs/heads/gh-pages', commit]);
git(['update-ref', '-d', 'refs/heads/gh-pages-next']);
lap(`commit made: ${fileCount.toLocaleString('en-GB')} files`);
execFileSync('git', [`--git-dir=${store}`, 'push', '--force', '--quiet', remote, 'refs/heads/gh-pages:refs/heads/gh-pages'], { stdio: ['ignore', 'inherit', 'inherit'] });
lap('uploaded');
// Keep the commit just published so the next upload can be worked out against it; drop older ones.
git(['update-ref', 'refs/published/last', commit]);
if (previous && previous !== commit) { try { execFileSync('git', [`--git-dir=${store}`, 'gc', '--quiet', '--prune=now'], { stdio: 'ignore' }); lap('old copies cleared'); } catch { /* tidy-up only */ } }

let url = '';
try { url = execSync('gh api repos/{owner}/{repo}/pages --jq .html_url', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* Pages not enabled yet */ }
if (process.argv.includes('--no-wait') || !url) { console.log(`Published.${url ? ` Live at ${url} once GitHub finishes building it.` : ' Enable GitHub Pages for the gh-pages branch to make it live.'}`); process.exit(0); }
// Wait for GitHub to finish putting it live, and say how long it took.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let status = ''; let build = null;
for (let i = 0; i < 90; i++) {
  await sleep(10000);
  try { build = JSON.parse(execSync('gh api repos/{owner}/{repo}/pages/builds/latest', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()); } catch { continue; }
  if (build.commit !== commit) continue;
  if (build.status !== status) { status = build.status; lap(`GitHub: ${status}`); }
  if (['built', 'errored'].includes(status)) break;
}
if (status === 'built') console.log(`Published and live at ${url} (GitHub took ${Math.round((build.duration ?? 0) / 1000)}s to build it).`);
else { console.error(`GitHub did not finish building: ${status || 'no status'}${build?.error?.message ? ` - ${build.error.message}` : ''}. The previous version stays live.`); process.exit(1); }
