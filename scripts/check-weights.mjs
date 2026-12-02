// Check that danger-score weights survive a page reload and that Reset clears them.
// Usage: node scripts/check-weights.mjs   (run "npm run build" first)
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const server = await preview({ preview: { port: 4180, strictPort: false }, logLevel: 'silent' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const first = () => page.locator('.sliders .slider').first();
const read = async () => ({ value: await first().locator('input').inputValue(), shown: await first().locator('b').innerText(), stored: await page.evaluate(() => localStorage.getItem('danger-weights-v1')), top: await page.evaluate(() => fetch('data/corpus.json').then(() => document.querySelector('.tile-value')?.textContent ?? null)) });
await page.goto(`${base}#/danger`); await page.waitForSelector('.sliders');
const before = await read();
await first().locator('input').fill('5');
await page.waitForTimeout(300);
const changed = await read();
await page.reload(); await page.waitForSelector('.sliders');
const reloaded = await read();
await page.getByRole('button', { name: 'Reset to defaults' }).click();
await page.waitForTimeout(300);
const reset = await read();
await page.reload(); await page.waitForSelector('.sliders');
const afterReset = await read();
await browser.close(); server.httpServer.close();
console.log(JSON.stringify({ before, changed, reloaded, reset, afterReset }, null, 1));
const ok = before.value === '3' && changed.value === '5' && reloaded.value === '5' && reloaded.shown === '5' && reloaded.stored && reset.value === '3' && reset.stored === null && afterReset.value === '3';
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
