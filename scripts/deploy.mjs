// Publish the built site (dist/) to the gh-pages branch, which GitHub Pages serves.
// The data is not in the main branch, so the build always happens on this machine:
//   npm run deploy      = compile data, type-check, build, then publish
// Usage: node scripts/deploy.mjs [--dry]
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dry = process.argv.includes('--dry');
if (!existsSync('dist/index.html') || !existsSync('dist/data/corpus.json')) { console.error('dist/ is missing or has no data. Run "npm run build" first.'); process.exit(1); }
const corpus = JSON.parse(readFileSync('dist/data/corpus.json', 'utf8'));
const { counts } = corpus.meta;
if (counts.cases < 1) { console.error('The corpus is empty; refusing to publish.'); process.exit(1); }
// Nothing private may ship: no session links, no local paths.
const blob = readFileSync('dist/data/corpus.json', 'utf8') + readFileSync('dist/index.html', 'utf8');
for (const bad of ['claude.ai', 'Claude-Session', 'C:\\\\', '/Users/']) if (blob.includes(bad)) { console.error(`Refusing to publish: found "${bad}" in the output.`); process.exit(1); }
writeFileSync('dist/.nojekyll', '');
const sha = execSync('git rev-parse --short HEAD').toString().trim();
const dirty = execSync('git status --porcelain').toString().trim() ? ' (with uncommitted changes)' : '';
const message = `Publish site: ${counts.cases} cases, ${counts.source_documents} sources, corpus ${corpus.meta.corpus_version}, fields ${corpus.meta.fields_version}, code ${sha}${dirty}`;
console.log(message);
if (dry) { console.log('Dry run: nothing published.'); process.exit(0); }
// Build a one-commit repository from dist/ and force-push it as gh-pages. Files are added with
// --force because ignore rules (the project's and the machine-wide ones) would otherwise drop data/.
const tmp = mkdtempSync(join(tmpdir(), 'aibreachvis-pages-'));
cpSync('dist', tmp, { recursive: true });
// The pipeline status (watchlist health, triage queue) is for this machine only.
rmSync(join(tmp, 'data', 'pipeline.json'), { force: true });
const shipped = readdirSync(join(tmp, 'data'));
const allowed = ['corpus.json', 'corpus.csv', 'LICENSE.txt'];
const extra = shipped.filter((f) => !allowed.includes(f));
if (extra.length) { rmSync(tmp, { recursive: true, force: true }); console.error(`Refusing to publish: unexpected files in data/: ${extra.join(', ')}`); process.exit(1); }
const remote = execSync('git remote get-url origin').toString().trim();
const git = (args) => execFileSync('git', args, { cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
try {
  git(['init', '-q', '-b', 'gh-pages']);
  git(['add', '--all', '--force']);
  git(['-c', `user.name=${execSync('git config user.name').toString().trim()}`, '-c', `user.email=${execSync('git config user.email').toString().trim()}`, 'commit', '-q', '-m', message]);
  git(['push', '-q', '--force', remote, 'gh-pages']);
} finally { rmSync(tmp, { recursive: true, force: true }); }
let url = '';
try { url = execSync('gh api repos/{owner}/{repo}/pages --jq .html_url', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* Pages not enabled yet */ }
console.log(`Published.${url ? ` Live at ${url} (allow a minute or two).` : ' Enable GitHub Pages for the gh-pages branch to make it live.'}`);
