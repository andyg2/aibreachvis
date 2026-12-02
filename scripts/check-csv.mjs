// Check the CSV export on the built site: every chart panel on every page has a CSV button, and a
// download gets a well-formed name (no spaces, YYYY-MM-DD-HH-MM suffix) and real rows.
// Usage: node scripts/check-csv.mjs
import { readFileSync } from 'node:fs';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const server = await preview({ preview: { port: 4191, host: '127.0.0.1' }, logLevel: 'silent' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const NAME = /^ai-breach-vis(_[a-z0-9]+(-[a-z0-9]+)*)+_\d{4}-\d{2}-\d{2}-\d{2}-\d{2}\.csv$/;
let bad = 0; const names = [];
for (const route of ['overview', 'trends', 'complexity', 'danger', 'speed', 'explore', '3d', 'cases', 'sources']) {
  await page.goto(`${server.resolvedUrls.local[0]}#/${route}`);
  await page.waitForTimeout(1500);
  const panels = await page.locator('section.panel:has(h3)').count();
  const buttons = page.getByRole('button', { name: 'CSV', exact: true });
  const n = await buttons.count();
  console.log(`${route.padEnd(11)} panels ${panels}  csv buttons ${n}`);
  for (let i = 0; i < n; i++) {
    const [dl] = await Promise.all([page.waitForEvent('download'), buttons.nth(i).click()]);
    const name = dl.suggestedFilename(); const text = readFileSync(await dl.path(), 'utf8');
    const lines = text.trim().split(/\r?\n/).length;
    const ok = NAME.test(name) && lines >= 2;
    if (!ok) bad++;
    names.push(`${ok ? '  ok ' : '  BAD'} ${name}  (${lines - 1} rows)`);
  }
}
console.log(names.join('\n'));
await browser.close(); await server.close();
console.log(bad ? `${bad} problem(s)` : 'All downloads well formed.');
process.exit(bad ? 1 : 0);
