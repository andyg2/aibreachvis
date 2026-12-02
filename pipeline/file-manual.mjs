// File pages that were saved by hand under any name.
// A browser saves a page as "<page title>.htm". This reads the page's own address from inside the
// file (its canonical link), renames the file to data/manual/<key>.html so the fetch step finds it,
// and takes it in as a candidate if we do not already hold it.
// Usage: node pipeline/file-manual.mjs [--dry]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { P, ROOT, loadSources, parseArgs, urlKey } from './lib/common.mjs';

const { flags } = parseArgs();
if (!existsSync(P.manual)) process.exit(0);
const FILED = /^(watch-.+|.+-[0-9a-f]{8})\.(html|xml|pdf|txt)$/;
const attr = (tag, name) => new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1];

function addressOf(html) {
  for (const tag of html.match(/<(link|meta)\b[^>]*>/gi) ?? []) {
    if (/rel\s*=\s*["']canonical["']/i.test(tag) && attr(tag, 'href')) return attr(tag, 'href');
    if (/property\s*=\s*["']og:url["']/i.test(tag) && attr(tag, 'content')) return attr(tag, 'content');
  }
  return /<!--\s*saved from url=\(\d+\)(\S+)\s*-->/i.exec(html)?.[1] ?? null;
}

const known = new Map(loadSources().map((s) => [s.key, s]));
const toIngest = [];
for (const name of readdirSync(P.manual)) {
  if (FILED.test(name) || !/\.(html?|mhtml)$/i.test(name)) continue;
  const url = addressOf(readFileSync(join(P.manual, name), 'utf8').slice(0, 400000));
  if (!url || !/^https?:\/\//.test(url)) { console.log(`Could not tell which page this is: ${name}\n  Rename it to <key>.html, or run: npm run data:ingest -- <url> to see the key.`); continue; }
  const key = urlKey(url);
  const target = join(P.manual, `${key}.html`);
  console.log(`${name}\n  is ${url}\n  filed as ${key}.html`);
  if (flags.dry) continue;
  if (existsSync(target)) { console.log('  a filed copy already exists; left the new file alone'); continue; }
  renameSync(join(P.manual, name), target);
  const hit = known.get(key);
  if (hit?.case_ids.length) console.log(`  already a source for: ${hit.case_ids.join(', ')}. Run npm run data:fetch to use this copy.`);
  else toIngest.push(url);
}
if (toIngest.length) execFileSync(process.execPath, [join(ROOT, 'pipeline', 'ingest.mjs'), ...toIngest, '--note=Saved by hand'], { stdio: 'inherit' });
