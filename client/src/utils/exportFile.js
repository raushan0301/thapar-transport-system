// Saving a table as an Excel file and printing it, for Export Data and Audit Logs.
// columns: [{ label, value(row, index), type, width, print }]
//   type: 'date' ('2026-12-26' or a time), 'money', 'number' or text when left out; in Excel also
//     'time', the date with the time in India
//   print: the width in % on paper; without it the column is only in the Excel file

import toast from 'react-hot-toast';
import { escapeHtml } from './helpers';
import loadPart from './loadPart';

const IST = 'Asia/Kolkata';
const SHEET_ROWS = 1000000; // an Excel sheet holds 1,048,576; more goes on a second sheet

/** '2026-12-26' of a time in India; a date without a time stays as it is. */
export const istDay = (value = new Date()) => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Date(value).toLocaleDateString('en-CA', { timeZone: IST });
};

const showDate = (value) => {
  const [y, m, d] = istDay(value).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

const isEmpty = (value) => value === null || value === undefined || value === '';

/** A value as people read it, on the page and on paper. */
export const showValue = (value, type) => {
  if (isEmpty(value)) return '—';
  if (type === 'date') return showDate(value);
  if (type === 'money') return `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return String(value);
};

const DAY = 86400000;
const EXCEL_DAY_0 = Date.UTC(1899, 11, 30);

const excelCell = (value, type) => {
  if (isEmpty(value)) return null;
  if (type === 'date') {
    const [y, m, d] = istDay(value).split('-').map(Number);
    return { t: 'n', v: (Date.UTC(y, m - 1, d) - EXCEL_DAY_0) / DAY, z: 'dd mmm yyyy' };
  }
  if (type === 'time') return { t: 'n', v: (Date.parse(value) + 5.5 * 3600000 - EXCEL_DAY_0) / DAY, z: 'dd mmm yyyy hh:mm' }; // in India
  if (type === 'money') return { t: 'n', v: Number(value), z: '#,##0.00' };
  if (type === 'number' && Number.isFinite(Number(value))) return { t: 'n', v: Number(value) };
  return { t: 's', v: String(value).slice(0, 32767) }; // as text, so nothing runs as a formula
};

/** Saves an Excel file with several sheets: [{ name, columns, rows }] */
export const saveBook = async (file, sheets) => {
  const XLSX = await loadPart(() => import('xlsx'));
  const book = XLSX.utils.book_new();
  sheets.forEach(({ name, columns, rows }) => {
    for (let from = 0; from === 0 || from < rows.length; from += SHEET_ROWS) {
      const sheet = XLSX.utils.aoa_to_sheet([
        columns.map((c) => ({ t: 's', v: c.label })),
        ...rows.slice(from, from + SHEET_ROWS).map((row, i) => columns.map((c) => excelCell(c.value(row, from + i), c.type))),
      ]);
      sheet['!cols'] = columns.map((c) => ({ wch: c.width || Math.max(10, c.label.length + 2) }));
      sheet['!autofilter'] = { ref: sheet['!ref'] };
      XLSX.utils.book_append_sheet(book, sheet, from ? `${name.slice(0, 25)} ${from / SHEET_ROWS + 1}` : name);
    }
  });
  XLSX.writeFile(book, file, { compression: true });
  return file;
};

/** Saves the rows as a real Excel file: dates and numbers can be sorted and added up there. */
export const saveExcel = (name, columns, rows) => saveBook(`${name}_${istDay()}.xlsx`, [{ name: 'Report', columns, rows }]);

/**
 * Prints the columns that have a `print` width, always as wide as the A4 page.
 * summary: [[value, label], …] above the table.
 */
export const printTable = ({ title, note, summary, columns, rows }) => {
  const w = window.open('', '_blank', 'width=1400,height=900');
  if (!w) {
    toast.error('Your browser blocked the print window. Allow pop-ups for this site, then try again.');
    return;
  }
  const shown = columns.filter((c) => c.print);
  const all = shown.reduce((sum, c) => sum + c.print, 0);
  const now = new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
  w.document.write(`<!DOCTYPE html><html><head><title>Thapar Transport - ${escapeHtml(title)}</title><style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{font-family:'Segoe UI',Arial,sans-serif;font-size:10px;color:#111;padding:20px}
    .header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px;border-bottom:2px solid #1d4ed8;padding-bottom:10px}
    h1{font-size:17px;color:#1d4ed8}
    .sub{font-size:11px;color:#374151;margin-top:3px}
    .meta{text-align:right;font-size:9px;color:#6b7280}
    .summary{display:flex;gap:24px;margin-bottom:12px;padding:8px 14px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:6px}
    .summary div{font-size:12px;color:#1e40af;font-weight:700}
    .summary span{display:block;font-size:8.5px;color:#475569;font-weight:400}
    table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:9px}
    th{background:#1d4ed8;color:#fff;padding:6px 5px;text-align:left;font-size:8.5px;overflow-wrap:break-word}
    td{padding:4px 5px;border-bottom:1px solid #e5e7eb;vertical-align:top;overflow-wrap:anywhere}
    .n{text-align:right}
    tr{break-inside:avoid} thead{display:table-header-group}
    tr:nth-child(even) td{background:#f8fafc}
    .footer{margin-top:14px;font-size:8.5px;color:#6b7280;text-align:center}
    @media print{@page{margin:10mm;size:A4 landscape}body{padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
    <div class="header">
      <div><h1>Thapar Institute of Engineering &amp; Technology</h1><div class="sub">Transport Management System: ${escapeHtml(title)}${note ? ` (${escapeHtml(note)})` : ''}</div></div>
      <div class="meta">Printed on ${now} IST<br>${rows.length} rows</div>
    </div>
    <div class="summary">${summary.map(([value, label]) => `<div>${escapeHtml(value)}<span>${escapeHtml(label)}</span></div>`).join('')}</div>
    <table><colgroup>${shown.map((c) => `<col style="width:${(c.print / all) * 100}%">`).join('')}</colgroup>
      <thead><tr>${shown.map((c) => `<th${c.type === 'number' || c.type === 'money' ? ' class="n"' : ''}>${escapeHtml(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row, i) => `<tr>${shown.map((c) => `<td${c.type === 'number' || c.type === 'money' ? ' class="n"' : ''}>${escapeHtml(showValue(c.value(row, i), c.type))}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <div class="footer">Thapar Institute of Engineering &amp; Technology, Transport Management System. Confidential.</div>
    <script>window.onload=()=>window.print();</script></body></html>`);
  w.document.close();
};
