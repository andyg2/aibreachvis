// Check on the published site that choosing filters shows a link to the matching data file, and
// that the file's count equals the number of cases the site shows.
// Usage: node scripts/check-datalink.mjs [base-url]
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'https://andyg2.github.io/aibreachvis/';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let bad = 0;
// The filter state lives in the page; drive it through the menus the way a visitor would.
for (const picks of [[['Boundary crossed', 'Unauthorised access']], [['Boundary crossed', 'Unauthorised access'], ['Setting', 'Testing']], [['Developer', 'OpenAI'], ['Boundary crossed', 'Unauthorised access'], ['Outcome', 'Crossing occurred']]]) {
  await page.goto(`${base}#/cases`); await page.reload(); await page.waitForSelector('.filters');
  for (const [menu, value] of picks) {
    const details = page.locator('.filters details.menu').filter({ has: page.locator('summary', { hasText: new RegExp(`^${menu}`) }) }).first();
    await details.locator('summary').click();
    await details.locator('label').filter({ has: page.locator('span', { hasText: new RegExp(`^${value}$`) }) }).first().locator('input').check();
    await details.locator('summary').click();
  }
  const shown = Number((await page.locator('.filter-row.active b').first().innerText()).split(' ')[0]);
  const link = page.locator('a:has-text("This view as a data file")');
  await link.waitFor({ timeout: 15000 }).catch(() => {});
  if (!(await link.count())) { console.log(`NO LINK for ${picks.map((p) => p.join('=')).join(' + ')} (site shows ${shown})`); bad++; continue; }
  const href = await link.getAttribute('href');
  const j = await (await page.request.get(new URL(href, base).href)).json();
  const ok = j.count === shown; if (!ok) bad++;
  console.log(`${ok ? 'ok ' : 'BAD'} ${picks.map((p) => p.join('=')).join(' + ')} -> ${href}  site ${shown}, file ${j.count}`);
}
await browser.close();
console.log(errors.length ? `Page errors: ${errors.join('; ')}` : 'No page errors.');
process.exit(bad || errors.length ? 1 : 0);
