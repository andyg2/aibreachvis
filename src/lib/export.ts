// Download the data behind a chart or table as a CSV file.
// File name: ai-breach-vis_<what>_<first-column>_YYYY-MM-DD-HH-MM.csv (hyphens within a part,
// underscores between parts, no spaces; the time is the visitor's local time).
export interface TableData { columns: string[]; rows: (string | number | null)[][] }

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const two = (n: number) => String(n).padStart(2, '0');
export function stamp(d = new Date()) {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}-${two(d.getMinutes())}`;
}
export function csvName(title: string, detail?: string) {
  const parts = ['ai-breach-vis', slug(title), detail ? slug(detail) : ''].filter(Boolean);
  // Do not repeat the detail when the title already says it.
  if (parts.length === 3 && parts[1].includes(parts[2])) parts.pop();
  return `${parts.join('_')}_${stamp()}.csv`;
}
const cell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(t: TableData) {
  return [t.columns, ...t.rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
export function downloadCsv(title: string, t: TableData) {
  // The leading mark makes spreadsheet programs read accented characters correctly.
  const blob = new Blob(['﻿' + toCsv(t)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = csvName(title, t.columns[0]);
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
