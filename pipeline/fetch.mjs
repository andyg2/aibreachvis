// Download every source document to data/raw.
// Order of attempts per URL: plain HTTP, then a real browser (system Chrome), then the archived copy.
// Usage: node pipeline/fetch.mjs [--force] [--only=<substring>] [--max-age-days=30] [--no-browser]
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { P, loadSources, parseArgs, pool, readJson, writeJson, sha256, sleep } from './lib/common.mjs';

const { flags } = parseArgs();
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_AGE = Number(flags['max-age-days'] ?? 30) * 864e5;
mkdirSync(P.raw, { recursive: true });

const EXT = { 'text/html': 'html', 'application/xhtml+xml': 'html', 'application/pdf': 'pdf', 'application/json': 'json', 'text/plain': 'txt' };
const BLOCK = /just a moment|enable javascript and cookies|attention required|access denied|are you a robot|verify you are human|captcha|JavaScript is not available/i;

function looksBlocked(status, type, buf) {
  if (status >= 400) return `http ${status}`;
  if (type === 'pdf') return buf.subarray(0, 5).toString() === '%PDF-' ? null : 'not a pdf';
  if (type !== 'html') return null;
  const html = buf.toString('utf8');
  const visible = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (visible.length < 2500) return 'thin page';
  if (visible.length < 4000 && BLOCK.test(visible)) return 'bot wall';
  return null;
}

async function viaHttp(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(60000) });
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const type = buf.subarray(0, 5).toString() === '%PDF-' ? 'pdf' : (EXT[ct] ?? 'html');
  return { status: res.status, final_url: res.url, content_type: ct, type, buf, last_modified: res.headers.get('last-modified') };
}

let browserPromise = null;
async function getBrowser() {
  browserPromise ??= (async () => {
    const { chromium } = await import('playwright-core');
    try { return await chromium.launch({ channel: 'chrome', headless: true }); } catch { return await chromium.launch({ headless: true }); }
  })();
  return browserPromise;
}
async function viaBrowser(url) {
  const browser = await getBrowser();
  const ctx = await browser.newContext({ userAgent: UA, locale: 'en-US', viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 1200) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); } }).catch(() => {});
    await sleep(1500);
    const html = await page.content();
    return { status: res?.status() ?? 0, final_url: page.url(), content_type: 'text/html', type: 'html', buf: Buffer.from(html, 'utf8'), last_modified: null };
  } finally { await ctx.close(); }
}

async function fetchOne(src) {
  const metaPath = join(P.raw, `${src.key}.meta.json`);
  const prev = readJson(metaPath, null);
  if (prev?.ok && !flags.force && Date.now() - Date.parse(prev.fetched_at) < MAX_AGE && existsSync(join(P.raw, prev.file))) return { ...prev, skipped: true };

  const attempts = [];
  // A copy saved by hand always wins. Sites that refuse automated visits are not worked around:
  // open the page yourself, save it as data/manual/<key>.html (or .pdf / .txt) and re-run.
  for (const ext of ['html', 'pdf', 'txt']) {
    const manual = join(P.manual, `${src.key}.${ext}`);
    if (!existsSync(manual)) continue;
    const buf = readFileSync(manual);
    const hash = sha256(buf);
    if (prev?.ok && prev.sha256 === hash && !flags.force) return { ...prev, skipped: true };
    const file = `${src.key}.${ext}`;
    writeFileSync(join(P.raw, file), buf);
    const meta = { key: src.key, url: src.url, canonical: src.canonical, ok: true, method: 'manual', file, type: ext, status: 200, final_url: src.url, content_type: null, bytes: buf.length, sha256: hash, last_modified: null, fetched_at: new Date().toISOString(), changed_since_last: prev?.sha256 ? prev.sha256 !== hash : null, previous_sha256: prev?.sha256 ?? null, attempts: [{ method: 'manual' }] };
    writeJson(metaPath, meta);
    return meta;
  }
  let thin = null; // best short page seen, kept as a last resort
  const plans = [['http', () => viaHttp(src.url)]];
  const isPdf = /\.pdf($|\?)/i.test(src.url);
  if (!flags['no-browser'] && !isPdf) plans.push(['browser', () => viaBrowser(src.url)]);
  // "id_" asks the Wayback Machine for the original bytes without its toolbar.
  const rawCopy = (u) => u.replace(/^http:/, 'https:').replace(/\/web\/(\d+)\//, '/web/$1id_/');
  if (src.archived_url) plans.push(['archive', () => viaHttp(rawCopy(src.archived_url))]);
  else plans.push(['archive', async () => {
    // No archived copy on record: ask the Wayback Machine for its closest snapshot.
    const res = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(src.url)}`, { signal: AbortSignal.timeout(30000) });
    const snap = (await res.json())?.archived_snapshots?.closest;
    if (!snap?.available) throw new Error('no archived snapshot');
    const r = await viaHttp(rawCopy(snap.url));
    return { ...r, final_url: snap.url };
  }]);
  for (const [method, run] of plans) {
    try {
      const r = await run();
      const problem = looksBlocked(r.status, r.type, r.buf);
      attempts.push({ method, status: r.status, bytes: r.buf.length, problem });
      if (problem === 'thin page' && r.status < 400 && r.buf.length > (thin?.r.buf.length ?? 0)) thin = { method, r };
      if (problem) continue;
      const file = `${src.key}.${r.type}`;
      writeFileSync(join(P.raw, file), r.buf);
      // An arXiv abstract page holds only the summary: also keep the full paper where arXiv offers it as a web page.
      let companion = null;
      const arx = /^https?:\/\/arxiv\.org\/abs\/([\w.\/-]+)$/.exec(src.url);
      if (arx) {
        for (const kind of ['html', 'pdf']) {
          try {
            const full = await viaHttp(`https://arxiv.org/${kind}/${arx[1]}`);
            if (looksBlocked(full.status, full.type, full.buf) || full.type !== kind) continue;
            companion = `${src.key}.full.${kind}`; writeFileSync(join(P.raw, companion), full.buf); break;
          } catch { /* try the next form, else abstract only */ }
        }
      }
      const hash = sha256(companion ? Buffer.concat([r.buf, readFileSync(join(P.raw, companion))]) : r.buf);
      const meta = { key: src.key, url: src.url, canonical: src.canonical, ok: true, method, file, companion, type: r.type, status: r.status, final_url: r.final_url, content_type: r.content_type, bytes: r.buf.length, sha256: hash, last_modified: r.last_modified, fetched_at: new Date().toISOString(), changed_since_last: prev?.sha256 ? prev.sha256 !== hash : null, previous_sha256: prev?.sha256 ?? null, attempts };
      writeJson(metaPath, meta);
      return meta;
    } catch (e) {
      attempts.push({ method, error: String(e?.cause?.code ?? e?.message ?? e).slice(0, 160) });
    }
  }
  if (thin) {
    // Some pages really are short (a tweet, a notice). Keep the fullest copy and flag it.
    const { method, r } = thin;
    const file = `${src.key}.${r.type}`;
    writeFileSync(join(P.raw, file), r.buf);
    const hash = sha256(r.buf);
    const meta = { key: src.key, url: src.url, canonical: src.canonical, ok: true, thin: true, method, file, type: r.type, status: r.status, final_url: r.final_url, content_type: r.content_type, bytes: r.buf.length, sha256: hash, last_modified: r.last_modified, fetched_at: new Date().toISOString(), changed_since_last: prev?.sha256 ? prev.sha256 !== hash : null, previous_sha256: prev?.sha256 ?? null, attempts };
    writeJson(metaPath, meta);
    return meta;
  }
  const meta = { key: src.key, url: src.url, canonical: src.canonical, ok: false, fetched_at: new Date().toISOString(), attempts, file: prev?.file ?? null, sha256: prev?.sha256 ?? null };
  writeJson(metaPath, meta);
  return meta;
}

let sources = loadSources();
if (typeof flags.only === 'string') sources = sources.filter((s) => s.url.includes(flags.only) || s.key.includes(flags.only));
console.log(`Fetching ${sources.length} source documents...`);
const results = [];
// Group by host so one site is never hit in parallel.
const byHost = new Map();
for (const s of sources) { const h = new URL(s.url).hostname; byHost.set(h, [...(byHost.get(h) ?? []), s]); }
await pool([...byHost.values()], 5, async (group) => {
  for (const s of group) {
    const r = await fetchOne(s);
    results.push(r);
    const tag = r.skipped ? 'cached ' : r.ok ? r.method.padEnd(7) : 'FAILED ';
    console.log(`${tag} ${String(r.bytes ?? 0).padStart(9)}  ${s.url.slice(0, 110)}${r.ok ? '' : '  <- ' + JSON.stringify(r.attempts)}`);
    if (!r.skipped) await sleep(700);
  }
});
if (browserPromise) await (await browserPromise).close();
const ok = results.filter((r) => r.ok);
console.log(`\nDone. ${ok.length}/${results.length} fetched (${results.filter((r) => r.skipped).length} from cache). By method: ${JSON.stringify(ok.reduce((m, r) => ((m[r.method] = (m[r.method] ?? 0) + 1), m), {}))}`);
const changed = ok.filter((r) => r.changed_since_last);
if (changed.length) console.log(`Changed since last fetch (${changed.length}):\n` + changed.map((r) => '  ' + r.url).join('\n'));
const failed = results.filter((r) => !r.ok);
if (failed.length) console.log(`Failed (${failed.length}). To include one, save the page by hand to data/manual/<key>.html:\n` + failed.map((r) => `  ${r.url}\n    key: ${r.key}`).join('\n'));
