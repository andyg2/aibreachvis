// Turn each downloaded source (HTML or PDF) into clean text plus page metadata.
// Output: data/text/<key>.txt and data/text/<key>.json
// Usage: node pipeline/extract.mjs [--force] [--only=<substring>]
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { P, parseArgs, readJson, writeJson, writeText, sha256 } from './lib/common.mjs';

const { flags } = parseArgs();
const clean = (s) => s.replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();

// Convert an element to text, keeping paragraph and heading structure.
function blockText(el) {
  const out = [];
  const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'LI', 'TR', 'BLOCKQUOTE', 'PRE', 'TABLE', 'UL', 'OL', 'FIGCAPTION', 'DT', 'DD']);
  const walk = (node) => {
    if (node.nodeType === 3) { out.push(node.textContent.replace(/\s+/g, ' ')); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IFRAME', 'TEMPLATE'].includes(tag)) return;
    const h = /^H([1-6])$/.exec(tag);
    if (h) { out.push(`\n\n${'#'.repeat(Number(h[1]))} ${node.textContent.replace(/\s+/g, ' ').trim()}\n\n`); return; }
    if (tag === 'BR') { out.push('\n'); return; }
    if (tag === 'LI') out.push('\n- ');
    if (tag === 'TD' || tag === 'TH') out.push(' | ');
    for (const c of node.childNodes) walk(c);
    if (BLOCK.has(tag)) out.push('\n\n');
  };
  walk(el);
  return clean(out.join(''));
}

function metaDates(doc) {
  const get = (sel, attr = 'content') => doc.querySelector(sel)?.getAttribute(attr) ?? null;
  const out = {
    published: get('meta[property="article:published_time"]') ?? get('meta[name="date"]') ?? get('meta[name="pubdate"]') ?? get('meta[name="citation_publication_date"]') ?? get('meta[name="citation_online_date"]') ?? get('meta[itemprop="datePublished"]') ?? get('time[datetime]', 'datetime'),
    modified: get('meta[property="article:modified_time"]') ?? get('meta[property="og:updated_time"]') ?? get('meta[itemprop="dateModified"]'),
  };
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) return o.forEach(walk);
        out.published ??= o.datePublished ?? null;
        out.modified ??= o.dateModified ?? null;
        if (o['@graph']) walk(o['@graph']);
      };
      walk(JSON.parse(s.textContent));
    } catch { /* ignore malformed JSON-LD */ }
  }
  return out;
}

function fromHtml(html, url) {
  const dom = new JSDOM(html, { url, virtualConsole: new VirtualConsole() });
  const doc = dom.window.document;
  const dates = metaDates(doc);
  const site = doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ?? null;
  const pageTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? doc.title ?? null;
  const fullText = blockText(doc.body ?? doc.documentElement);
  let article = null;
  try { article = new Readability(doc.cloneNode(true)).parse(); } catch { /* fall back to full text */ }
  let text = fullText; let mode = 'full-page';
  if (article?.content) {
    const adom = new JSDOM(article.content, { virtualConsole: new VirtualConsole() });
    const articleText = blockText(adom.window.document.body);
    // Keep the article view only when it did not throw away most of the page.
    if (articleText.length > 1500 && articleText.length > fullText.length * 0.7) { text = articleText; mode = 'article'; }
  }
  dom.window.close();
  return { text, mode, title: article?.title || pageTitle, byline: article?.byline ?? null, site, ...dates };
}

async function fromPdf(buf) {
  const { extractText, getDocumentProxy, getMeta } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  let info = {};
  try { info = (await getMeta(pdf)).info ?? {}; } catch { /* no metadata */ }
  const pdfDate = (d) => { const m = /D:(\d{4})(\d{2})(\d{2})/.exec(d ?? ''); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
  const body = text.map((t, i) => `\n\n[page ${i + 1}]\n${t}`).join('');
  return { text: clean(body), mode: 'pdf', title: info.Title ?? null, byline: info.Author ?? null, site: null, published: pdfDate(info.CreationDate), modified: pdfDate(info.ModDate), pages: totalPages };
}

if (!existsSync(P.raw)) { console.log('Nothing fetched yet. Run: npm run data:fetch'); process.exit(0); }
let metas = readdirSync(P.raw).filter((f) => f.endsWith('.meta.json')).map((f) => readJson(join(P.raw, f)));
if (typeof flags.only === 'string') metas = metas.filter((m) => m.url.includes(flags.only) || m.key.includes(flags.only));
let done = 0; let skipped = 0; const thin = [];
for (const m of metas) {
  if (!m.ok) continue;
  const outJson = join(P.text, `${m.key}.json`);
  const prev = readJson(outJson, null);
  if (!flags.force && prev?.source_sha256 === m.sha256) { skipped++; continue; }
  try {
    const buf = readFileSync(join(P.raw, m.file));
    const r = m.type === 'pdf' ? await fromPdf(buf) : m.type === 'html' ? fromHtml(buf.toString('utf8'), m.final_url || m.url) : { text: clean(buf.toString('utf8')), mode: m.type, title: null, byline: null, site: null, published: null, modified: null };
    if (m.companion && existsSync(join(P.raw, m.companion))) {
      const full = m.companion.endsWith('.pdf') ? await fromPdf(readFileSync(join(P.raw, m.companion))) : fromHtml(readFileSync(join(P.raw, m.companion), 'utf8'), m.url);
      r.text = `${r.text}\n\n[full paper]\n\n${full.text}`;
    }
    const words = r.text.split(/\s+/).filter(Boolean).length;
    writeText(join(P.text, `${m.key}.txt`), r.text + '\n');
    const { text, ...rest } = r;
    writeJson(outJson, { key: m.key, url: m.url, fetch_method: m.method, source_sha256: m.sha256, text_sha256: sha256(r.text), words, ...rest, extracted_at: new Date().toISOString() });
    if (words < 150) thin.push(`${m.url} (${words} words)`);
    done++;
  } catch (e) {
    console.log(`FAILED  ${m.url}  <- ${String(e?.message ?? e).slice(0, 200)}`);
  }
}
console.log(`Extracted ${done}, unchanged ${skipped}, of ${metas.filter((m) => m.ok).length} fetched documents.`);
if (thin.length) console.log(`Very little text (check these by hand):\n  ${thin.join('\n  ')}`);
