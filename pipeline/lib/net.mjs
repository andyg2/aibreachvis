// Fetching pages: plain HTTP first, a real browser (system Chrome) for pages that need JavaScript.
// Sites that refuse automated visits are reported as blocked, never worked around.
import { execFile } from 'node:child_process';
import { sleep } from './common.mjs';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EXT = { 'text/html': 'html', 'application/xhtml+xml': 'html', 'application/pdf': 'pdf', 'application/json': 'json', 'text/plain': 'txt', 'application/rss+xml': 'xml', 'application/atom+xml': 'xml', 'application/xml': 'xml', 'text/xml': 'xml' };
const BLOCK = /just a moment|enable javascript and cookies|attention required|access denied|are you a robot|verify you are human|captcha|JavaScript is not available/i;

export function looksBlocked(status, type, buf) {
  if (status >= 400) return `http ${status}`;
  if (type === 'pdf') return buf.subarray(0, 5).toString() === '%PDF-' ? null : 'not a pdf';
  if (type !== 'html') return null;
  const html = buf.toString('utf8');
  const visible = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  if (visible.length < 2500) return 'thin page';
  if (visible.length < 4000 && BLOCK.test(visible)) return 'bot wall';
  return null;
}

export async function viaHttp(url, accept = 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8') {
  try { return await viaNode(url, accept); } catch (e) {
    // Some hosts cannot be reached by Node's own client on this network; curl often still can.
    const code = String(e?.cause?.code ?? e?.name ?? '');
    if (!/TIMEOUT|ETIMEDOUT|ECONNRESET|ENETUNREACH|EAI_AGAIN|TimeoutError/.test(code)) throw e;
    return viaCurl(url, accept);
  }
}

function viaCurl(url, accept) {
  return new Promise((done, fail) => {
    execFile('curl', ['-sS', '-L', '--max-time', '60', '-A', UA, '-H', `Accept: ${accept}`, '-H', 'Accept-Language: en-US,en;q=0.9', '-w', '\n%{http_code} %{content_type} %{url_effective}', url], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err) return fail(new Error(`curl: ${String(err.message).split('\n')[0].slice(0, 120)}`));
      const cut = stdout.lastIndexOf(10);
      const [status, ...restParts] = stdout.subarray(cut + 1).toString().split(' ');
      const final_url = restParts.pop();
      const ct = restParts.join(' ').split(';')[0].trim().toLowerCase();
      const buf = stdout.subarray(0, cut);
      const head = buf.subarray(0, 300).toString();
      const type = head.startsWith('%PDF-') ? 'pdf' : /^\s*<\?xml|<rss[\s>]|<feed[\s>]/.test(head) ? 'xml' : (EXT[ct] ?? 'html');
      done({ status: Number(status), final_url, content_type: ct, type, buf, last_modified: null, via: 'curl' });
    });
  });
}

async function viaNode(url, accept) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept, 'accept-language': 'en-US,en;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(60000) });
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const head = buf.subarray(0, 300).toString();
  const type = head.startsWith('%PDF-') ? 'pdf' : /^\s*<\?xml|<rss[\s>]|<feed[\s>]/.test(head) ? 'xml' : (EXT[ct] ?? 'html');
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
export async function viaBrowser(url) {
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
export async function closeBrowser() {
  if (browserPromise) { await (await browserPromise).close(); browserPromise = null; }
}
