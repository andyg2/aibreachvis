// Check the local Pipeline page against the dev server: it loads, lists the watchlist and queue,
// and (with --add=<url>) can add a watch source through the page.
// Usage: node scripts/check-pipeline.mjs [--add=<url>] [--name="..."]
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const server = await createServer({ server: { port: 4181, strictPort: false, host: '127.0.0.1' }, logLevel: 'silent' });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${base}#/pipeline`);
await page.waitForSelector('text=Watchlist', { timeout: 60000 });
const navShown = await page.locator('nav a', { hasText: 'Pipeline' }).count();
const rows = await page.locator('section:has(h3:has-text("Watchlist")) tbody tr').count();
const queue = await page.locator('section:has(h3:has-text("Candidates")) tbody tr').count();
let added = null;
if (arg('add')) {
  await page.getByPlaceholder('https://example.org/blog').fill(arg('add'));
  if (arg('name')) await page.locator('label:has-text("Name (optional)") input').fill(arg('name'));
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForSelector('section:has(h3:has-text("Add a place")) p b', { timeout: 120000 });
  added = await page.locator('section:has(h3:has-text("Add a place")) p b').innerText();
}
mkdirSync(resolve('data', 'work', 'shots'), { recursive: true });
await page.screenshot({ path: resolve('data', 'work', 'shots', 'pipeline.png'), fullPage: true });
await browser.close(); await server.close();
console.log(JSON.stringify({ navShown, watchlistRows: rows, queueRows: queue, added, errors }, null, 1));
process.exit(navShown && rows > 0 && !errors.length ? 0 : 1);
