// Screenshot one part of a page from the built site, for checking a change up close.
// Usage: node scripts/shot-el.mjs <route> "<css selector>" [name] [--dark]
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const [route = 'about', selector = 'main', name = 'part'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const server = await preview({ preview: { port: 4190, host: '127.0.0.1' }, logLevel: 'silent' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: process.argv.includes('--dark') ? 'dark' : 'light' });
await page.goto(`${server.resolvedUrls.local[0]}#/${route}`);
await page.waitForSelector(selector, { timeout: 30000 });
await page.waitForTimeout(800);
mkdirSync(resolve('data', 'work', 'shots'), { recursive: true });
const out = resolve('data', 'work', 'shots', `${name}.png`);
await page.locator(selector).first().screenshot({ path: out });
await browser.close(); await server.close();
console.log(out);
process.exit(0);
