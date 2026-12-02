// Visual smoke test: serve the built site, open every page, save screenshots and report console errors.
// Usage: node scripts/shots.mjs [--dark] [--only=trends,3d]   (run "npm run build" first)
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const dark = args.includes('--dark');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const outDir = resolve('data', 'work', 'shots');
mkdirSync(outDir, { recursive: true });
const server = await preview({ preview: { port: 4179, strictPort: false }, logLevel: 'silent' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: dark ? 'dark' : 'light' });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url().split('#')[1] ?? ''}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`${page.url().split('#')[1] ?? ''}: ${e.message}`));
await page.goto(base);
await page.waitForSelector('.app');
const firstCase = await page.evaluate(() => fetch('data/corpus.json').then((r) => r.json()).then((c) => [...c.cases].sort((a, b) => (b.danger_score ?? 0) - (a.danger_score ?? 0))[0].id));
let routes = ['overview', 'trends', 'complexity', 'danger', 'speed', 'explore', '3d', 'cases', `case/${firstCase}`, 'sources', 'about'];
if (only) routes = routes.filter((r) => only.includes(r.split('/')[0]));
for (const r of routes) {
  await page.goto(`${base}#/${r}`);
  await page.waitForTimeout(r === '3d' ? 6000 : 1500);
  const file = join(outDir, `${r.replace(/\/.*/, '')}${dark ? '-dark' : ''}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`saved ${file}`);
}
await browser.close();
server.httpServer.close();
console.log(errors.length ? `Console errors (${errors.length}):\n  ${[...new Set(errors)].join('\n  ')}` : 'No console errors.');
process.exit(0);
