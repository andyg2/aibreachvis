// Check the Markdown, PDF and JSON links on a case page of the built site: each downloads a file
// with a well-formed name, and the three hold the same content as the page.
// Usage: node scripts/check-case-formats.mjs [case-id ...]
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { extractText, getDocumentProxy } from 'unpdf';

const ids = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!ids.length) ids.push('hf-intrusion', 'aws-kiro-cost-explorer-outage', 'rome-mining');
const server = await preview({ preview: { port: 4192, host: '127.0.0.1' }, logLevel: 'silent' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
const out = resolve('data', 'work', 'shots'); mkdirSync(out, { recursive: true });
const NAME = (id, ext) => new RegExp(`^ai-breach-vis_case_${id}_\\d{4}-\\d{2}-\\d{2}-\\d{2}-\\d{2}\\.${ext}$`);
let bad = 0; const fail = (m) => { bad++; console.log(`  PROBLEM ${m}`); };
for (const id of ids) {
  await page.goto(`${server.resolvedUrls.local[0]}#/case/${id}`);
  await page.waitForSelector('.case-formats');
  const title = await page.locator('article.case h2').innerText();
  const headings = await page.locator('article.case h3').allInnerTexts();
  const sources = await page.locator('article.case section:has(h3:has-text("Sources")) li > a').allInnerTexts();
  const get = async (label, ext) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.locator('.case-formats a', { hasText: label }).click()]);
    const name = dl.suggestedFilename(); if (!NAME(id, ext).test(name)) fail(`${id}: file name ${name}`);
    const path = await dl.path(); copyFileSync(path, resolve(out, `case-${id}.${ext}`)); return readFileSync(path);
  };
  const md = (await get('Markdown', 'md')).toString('utf8');
  const json = JSON.parse((await get('JSON', 'json')).toString('utf8'));
  const pdfBuf = await get('PDF', 'pdf');
  if (!md.startsWith(`# ${title}`)) fail(`${id}: markdown does not start with the title`);
  for (const h of headings) if (!md.includes(`## ${h}`)) fail(`${id}: markdown lacks the section "${h}"`);
  for (const s of sources) if (!md.includes(s.replace(/[[\]]/g, ''))) fail(`${id}: markdown lacks the source "${s.slice(0, 50)}"`);
  if (json.case?.id !== id || json.case.title !== title || !json.danger_score_with_current_weights) fail(`${id}: json content`);
  if (pdfBuf.subarray(0, 5).toString() !== '%PDF-') fail(`${id}: not a PDF`);
  const pdf = await getDocumentProxy(new Uint8Array(pdfBuf)); const { text } = await extractText(pdf, { mergePages: true });
  const flat = text.replace(/\s+/g, ' ');
  for (const h of headings) if (!flat.includes(h.replace(/\s+/g, ' '))) fail(`${id}: pdf lacks the section "${h}"`);
  if (!flat.includes(title.slice(0, 40))) fail(`${id}: pdf lacks the title`);
  if (/\?{3,}/.test(flat)) fail(`${id}: pdf has unreadable characters`);
  console.log(`${id}: markdown ${md.length} chars, json ${JSON.stringify(json).length} chars, pdf ${pdf.numPages} page(s) ${Math.round(pdfBuf.length / 1024)} KB, sections ${headings.length}, sources ${sources.length}`);
}
await page.locator('.case-top').screenshot({ path: resolve(out, 'case-top.png') });
await browser.close(); await server.close();
if (errors.length) { bad++; console.log(`Page errors: ${errors.join('; ')}`); }
console.log(bad ? `${bad} problem(s).` : `All three formats check out. Copies saved in ${out}`);
process.exit(bad ? 1 : 0);
