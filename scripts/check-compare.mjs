// Check the first-page "controlled against live" charts, the side-by-side pair on the Compare
// page (left settings drive both charts, right settings only the right) and the colouring choice
// on the technique grid, on the built site. Usage: node scripts/check-compare.mjs
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

const server = await preview({ preview: { port: 4193, host: '127.0.0.1' }, logLevel: 'silent' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const out = resolve('data', 'work', 'shots'); mkdirSync(out, { recursive: true });
let bad = 0; const check = (ok, m) => { if (!ok) bad++; console.log(`${ok ? 'ok ' : 'BAD'} ${m}`); };
const base = server.resolvedUrls.local[0];

await page.goto(`${base}#/overview`); await page.waitForSelector('.grid');
const versus = page.locator('section.panel:has(h3:has-text("Controlled settings against live use"))');
check((await versus.count()) === 2, 'first page has the two controlled-against-live charts');
await versus.first().locator('button', { hasText: 'Table' }).click();
const cells = await versus.first().locator('table.data tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
check(cells.every((r) => Number(r[1]) === r.slice(2).reduce((a, b) => a + Number(b), 0)), `each row's parts add up to its total: ${cells.map((r) => `${r[0]} ${r[1]}`).join(', ')}`);

await page.goto(`${base}#/explore`); await page.waitForSelector('.pair');
const side = (i) => page.locator('.pair .side').nth(i);
const pick = (i, label) => side(i).locator('label.select').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) }).locator('select');
const val = (i, label) => pick(i, label).inputValue();
check((await val(0, 'is')) !== (await val(1, 'is')), `starts as a comparison: left ${await val(0, 'is')}, right ${await val(1, 'is')}`);
await pick(0, 'Across').selectOption('complexity');
check((await val(1, 'Across')) === 'complexity', 'changing Across on the left changes the right');
await pick(1, 'Up').selectOption('danger_score');
check((await val(0, 'Up')) === 'harm_realised' && (await val(1, 'Up')) === 'danger_score', 'changing Up on the right leaves the left alone');
await pick(0, 'Colour').selectOption('outcome_status');
check((await val(1, 'Colour')) === 'outcome_status' && (await val(1, 'Up')) === 'danger_score', 'a later left change still reaches the right and keeps the right-only setting');
await pick(0, 'Up').selectOption('reach_max');
check((await val(1, 'Up')) === 'reach_max', 'changing the same setting on the left takes over the right again');
await pick(1, 'Cases where').selectOption('');
check((await side(1).locator('h4').innerText()).toLowerCase().includes('all cases'), 'right chart can show all cases');
await page.waitForTimeout(500);
await page.locator('section.panel:has(.pair)').screenshot({ path: resolve(out, 'v-pair2.png') });
await side(1).locator('button', { hasText: 'Match left' }).click();
check((await val(1, 'is')) === (await val(0, 'is')), 'Match left makes the right the same as the left');

const tech = page.locator('section.panel:has(h3:has-text("Techniques that appear together"))');
const before = await tech.locator('p.note').innerText();
await tech.locator('select').selectOption('danger_score');
const after = await tech.locator('p.note').innerText();
check(before !== after && /danger score/i.test(after), `technique grid can be coloured by danger: "${after.slice(0, 60)}..."`);
await page.waitForTimeout(600);
await page.evaluate(() => document.querySelector('.filters')?.setAttribute('style', 'position:static'));
await tech.screenshot({ path: resolve(out, 'v-tech2.png') });
await browser.close(); await server.close();
if (errors.length) { bad++; console.log(`Page errors: ${errors.join('; ')}`); }
console.log(bad ? `${bad} problem(s).` : 'All checks passed.');
process.exit(bad ? 1 : 0);
