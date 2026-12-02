// A case page in other formats: Markdown, PDF and JSON. All three are made in the visitor's own
// browser from the data already loaded; nothing is fetched or sent anywhere.
// The page is first described once as a list of plain blocks (headings, paragraphs, label/value
// pairs, lists, a table) in the same order as the web page, and each format is written from that,
// so the formats stay in step with the page and with each other.
import { breakdown } from './score';
import { stamp } from './export';
import { fmtDate } from './fields';
import type { Fields } from './fields';
import type { Case, Corpus, Scoring } from './types';

type Item = { text: string; url?: string; sub?: string[] };
type Block =
  | { kind: 'h'; level: 1 | 2 | 3; text: string }
  | { kind: 'p'; text: string; muted?: boolean }
  | { kind: 'kv'; rows: [string, string][] }
  | { kind: 'prose'; rows: [string, string][] }
  | { kind: 'list'; items: Item[] }
  | { kind: 'table'; head: string[]; rows: string[][] };

export interface CaseDoc { id: string; title: string; blocks: Block[]; data: Record<string, unknown> }
interface Ctx { corpus: Corpus; fields: Fields; scoring: Scoring; related: { o: Case; sameSrc: boolean }[]; pageUrl: string }

const r1 = (n: number) => Math.round(n * 10) / 10;

export function buildCaseDoc(c: Case, { corpus, fields, scoring, related, pageUrl }: Ctx): CaseDoc {
  const bd = breakdown(c, scoring);
  const lab = (key: string, v: unknown) => fields.label(fields.get(key), String(v));
  const b: Block[] = [];
  b.push({ kind: 'h', level: 1, text: c.title });
  b.push({ kind: 'p', text: `${c.lab} · ${c.model} · reported ${fmtDate(c.disclosed)}`, muted: true });
  b.push({ kind: 'p', text: c.summary });
  b.push({ kind: 'kv', rows: [
    ['Danger score', `${bd.total ?? 'n/a'} (0 to 100, with the weights set on the site)`],
    ['Outcome', c.outcome_label ?? lab('outcome_status', c.outcome_status)],
    ['How far it got', `${c.reach_achieved ? lab('reach_achieved', c.reach_achieved) : 'Not established'}${c.reach_attempted ? ` (tried for: ${lab('reach_attempted', c.reach_attempted)})` : ''}`],
    ['Time to public report', c.lag_activity_to_disclosure !== null ? `${c.lag_activity_to_disclosure} days` : 'Not established'],
  ] });

  b.push({ kind: 'h', level: 2, text: 'What happened' });
  b.push({ kind: 'prose', rows: [['The task', c.task], ['What the AI did', c.action], ['Outcome', c.outcome], ...(c.caveat ? [['Caveats', c.caveat] as [string, string]] : [])] });

  b.push({ kind: 'h', level: 2, text: 'Dates' });
  b.push({ kind: 'kv', rows: [
    ['Happened', c.activity_label ?? fmtDate(c.activity_end)],
    ['Discovered', c.discovered ? fmtDate(c.discovered) : c.discovered_label ?? 'Not established'],
    ['First reported', fmtDate(c.disclosed)],
    ...(c.date_notes ? [['Notes', c.date_notes] as [string, string]] : []),
    ['Where', c.location_label ?? 'Not stated'],
    ['Evidence', c.evidence_status ?? 'Not stated'],
    ['Record from', c.origin === 'local' ? `Added by this project${c.found_via ? `, found through the ${c.found_via.name} (incident ${c.found_via.id}, ${c.found_via.url})` : ''}. Not part of the upstream tracker.` : 'AI Overreach Tracker'],
  ] });

  b.push({ kind: 'h', level: 2, text: 'What makes up the danger score' });
  b.push({ kind: 'table', head: ['Part', 'Level', 'Weight', 'Points'], rows: [
    ...bd.parts.map((x) => [x.label, x.value === null ? 'no data' : `${Math.round(x.value * 100)}% of maximum`, String(x.weight), String(r1(x.points))]),
    ['Total', '', '', String(bd.total ?? 'n/a')],
  ] });

  if (c.assessed) {
    b.push({ kind: 'h', level: 2, text: 'Our assessment' });
    b.push({ kind: 'p', text: `These fields are our reading of the cited sources, not statements by the sources or by the upstream tracker. Confidence: ${String(c.confidence)}. Assessed ${String(c.assessed_on)}.`, muted: true });
    if (c.rationale) b.push({ kind: 'p', text: String(c.rationale) });
    if (c.gaps) b.push({ kind: 'p', text: `What the sources leave open: ${String(c.gaps)}`, muted: true });
    for (const g of [...new Set(corpus.fields.map((f) => f.group))]) {
      const fs = corpus.fields.filter((f) => f.group === g && f.origin === 'assessed' && fields.raw(c, f).length);
      if (!fs.length) continue;
      b.push({ kind: 'h', level: 3, text: g });
      b.push({ kind: 'kv', rows: fs.map((f) => [f.label, fields.raw(c, f).map((v) => fields.label(f, String(v))).join('; ')]) });
    }
  }

  b.push({ kind: 'h', level: 2, text: `Sources (${c.sources.length})` });
  b.push({ kind: 'list', items: c.sources.map((s) => ({ text: s.title, url: s.url, sub: [
    `${s.publisher} · ${s.type} · published ${fmtDate(s.published)}${s.updated ? ` · updated ${fmtDate(s.updated)}` : ''} · ${s.scraped ? 'text checked' : 'text not retrieved'}`,
    ...(s.archived_url ? [`Archived copy: ${s.archived_url}`] : []),
    ...(s.locator ? [`Where to look: ${s.locator}`] : []),
  ] })) });

  if (related.length) {
    b.push({ kind: 'h', level: 2, text: 'Similar cases' });
    b.push({ kind: 'list', items: related.map(({ o, sameSrc }) => ({ text: o.title, url: `${pageUrl.split('#')[0]}#/case/${o.id}`, sub: [`${o.lab} · ${fmtDate(o.disclosed)} · danger ${o.danger_score ?? 'n/a'}${sameSrc ? ' · shares a source' : ''}`] })) });
  }

  const m = corpus.meta;
  b.push({ kind: 'p', muted: true, text: `From AI Breach Vis, ${pageUrl} . Corpus built ${m.generated_on}; this copy made ${new Date().toISOString().slice(0, 10)}. Licensed CC BY 4.0; ${c.origin === 'local' ? 'this case record was written by AI Breach Vis from the cited reports' : 'case record from the AI Overreach Tracker (Benjamin Strick, CC BY 4.0), with assessed and computed fields added by AI Breach Vis'}. When using a claim, cite the linked sources.` });

  const data = { exported_from: pageUrl, exported_on: new Date().toISOString(), corpus_built_on: m.generated_on, fields_version: m.fields_version, danger_score_with_current_weights: { total: bd.total, parts: bd.parts.map((x) => ({ part: x.key, label: x.label, level_0_to_1: x.value, weight: x.weight, points: r1(x.points) })) }, case: c, similar_cases: related.map(({ o, sameSrc }) => ({ id: o.id, title: o.title, shares_a_source: sameSrc })) };
  return { id: c.id, title: c.title, blocks: b, data };
}

export const exportName = (id: string, ext: string) => `ai-breach-vis_case_${id}_${stamp()}.${ext}`;

// ---------- Markdown ----------
const mdCell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
export function toMarkdown(doc: CaseDoc): string {
  const L: string[] = [];
  for (const k of doc.blocks) {
    if (k.kind === 'h') L.push(`${'#'.repeat(k.level)} ${k.text}`, '');
    else if (k.kind === 'p') L.push(k.muted ? `*${k.text.trim()}*` : k.text, '');
    else if (k.kind === 'kv') L.push('| | |', '|---|---|', ...k.rows.map(([a, v]) => `| **${mdCell(a)}** | ${mdCell(v)} |`), '');
    else if (k.kind === 'prose') for (const [a, v] of k.rows) L.push(`**${a}.** ${v}`, '');
    else if (k.kind === 'table') L.push(`| ${k.head.join(' | ')} |`, `|${k.head.map(() => '---').join('|')}|`, ...k.rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`), '');
    else if (k.kind === 'list') { for (const it of k.items) { L.push(`- ${it.url ? `[${it.text.replace(/[[\]]/g, '')}](${it.url})` : it.text}`); for (const s of it.sub ?? []) L.push(`  - ${s}`); } L.push(''); }
  }
  return L.join('\n');
}

export const toJson = (doc: CaseDoc) => JSON.stringify(doc.data, null, 2);

// ---------- PDF ----------
// The built-in PDF fonts cover Western European characters only; anything else is swapped for a near match.
const SWAP: Record<string, string> = { '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '−': '-', '×': 'x', '…': '...', ' ': ' ', ' ': ' ', ' ': ' ' };
const WIN = '€‚ƒ„†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const clean = (s: string) => [...String(s)].map((ch) => SWAP[ch] ?? (ch.charCodeAt(0) < 256 || WIN.includes(ch) ? ch : '?')).join('');

export async function toPdf(doc: CaseDoc): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210; const H = 297; const M = 16; const width = W - 2 * M;
  let y = M;
  const INK: [number, number, number] = [26, 26, 25]; const MUTED: [number, number, number] = [95, 94, 90]; const LINK: [number, number, number] = [30, 90, 200]; const RULE: [number, number, number] = [210, 208, 200];
  const need = (h: number) => { if (y + h > H - M) { pdf.addPage(); y = M; } };
  const lh = (size: number) => size * 0.3528 * 1.38; // points to mm, with line spacing
  const write = (text: string, opts: { size?: number; bold?: boolean; italic?: boolean; color?: [number, number, number]; x?: number; w?: number; url?: string; gap?: number } = {}) => {
    const size = opts.size ?? 10; const x = opts.x ?? M; const w = opts.w ?? width - (x - M);
    pdf.setFont('helvetica', opts.bold ? 'bold' : opts.italic ? 'italic' : 'normal'); pdf.setFontSize(size); pdf.setTextColor(...(opts.color ?? INK));
    const lines = pdf.splitTextToSize(clean(text), w) as string[];
    for (const line of lines) { need(lh(size)); if (opts.url) pdf.textWithLink(line, x, y + size * 0.3528, { url: opts.url }); else pdf.text(line, x, y + size * 0.3528); y += lh(size); }
    y += opts.gap ?? 0;
  };
  const measure = (text: string, size: number, w: number, bold = false) => { pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size); return (pdf.splitTextToSize(clean(text), w) as string[]).length * lh(size); };
  const LABEL = 46;
  for (const k of doc.blocks) {
    if (k.kind === 'h') {
      if (k.level === 1) write(k.text, { size: 18, bold: true, gap: 1.5 });
      else if (k.level === 2) { y += 3; need(36); write(k.text, { size: 13, bold: true, gap: 0.5 }); pdf.setDrawColor(...RULE); pdf.setLineWidth(0.2); pdf.line(M, y, W - M, y); y += 2.5; }
      else { y += 1.5; need(10); write(k.text.toUpperCase(), { size: 8.5, bold: true, color: MUTED, gap: 1 }); }
    } else if (k.kind === 'p') write(k.text, { size: k.muted ? 9 : 10.5, color: k.muted ? MUTED : INK, italic: false, gap: 2.2 });
    else if (k.kind === 'prose') for (const [a, v] of k.rows) { write(a, { size: 9, bold: true, color: MUTED, gap: 0.3 }); write(v, { size: 10, gap: 2.2 }); }
    else if (k.kind === 'kv') {
      for (const [a, v] of k.rows) {
        const h = Math.max(measure(a, 9, LABEL - 3, true), measure(v, 9.5, width - LABEL));
        need(h + 1);
        const top = y; write(a, { size: 9, bold: true, color: MUTED, w: LABEL - 3 }); const afterLabel = y;
        y = top; write(v, { size: 9.5, x: M + LABEL }); y = Math.max(y, afterLabel) + 1.3;
      }
      y += 1.5;
    } else if (k.kind === 'table') {
      const cols = [width * 0.46, width * 0.26, width * 0.14, width * 0.14]; const xs = cols.map((_, i) => M + cols.slice(0, i).reduce((a, n) => a + n, 0));
      const row = (cells: string[], bold: boolean, color: [number, number, number]) => {
        const h = Math.max(...cells.map((t, i) => measure(t, 9, cols[i] - 2, bold))); need(h + 1.2);
        const top = y; let bottom = y;
        cells.forEach((t, i) => { y = top; write(t, { size: 9, bold, color, x: xs[i], w: cols[i] - 2 }); bottom = Math.max(bottom, y); });
        y = bottom + 0.6; pdf.setDrawColor(...RULE); pdf.setLineWidth(0.1); pdf.line(M, y, W - M, y); y += 1.2;
      };
      row(k.head, true, MUTED); k.rows.forEach((r, i) => row(r, i === k.rows.length - 1, INK)); y += 2;
    } else if (k.kind === 'list') {
      for (const it of k.items) {
        need(9); pdf.setFillColor(...MUTED); pdf.circle(M + 1.2, y + 1.9, 0.55, 'F');
        write(it.text, { size: 10, x: M + 4, color: it.url ? LINK : INK, url: it.url, bold: false, gap: 0.2 });
        for (const s of it.sub ?? []) write(s, { size: 8.5, color: MUTED, x: M + 4 });
        y += 1.8;
      }
      y += 1;
    }
  }
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { pdf.setPage(i); pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(...MUTED); pdf.text(clean(`AI Breach Vis · ${doc.title}`).slice(0, 110), M, H - 8); pdf.text(`${i} / ${pages}`, W - M, H - 8, { align: 'right' }); }
  pdf.setProperties({ title: clean(doc.title), subject: 'AI Breach Vis case', creator: 'AI Breach Vis' });
  return pdf.output('blob');
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
