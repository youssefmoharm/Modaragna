import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { visualPieces, wrap, type Piece } from './bidi.js';

export type Table = { title: string; columns: { key: string; label: string; align?: 'left' | 'right' }[]; rows: Record<string, unknown>[] };
export type ReportLang = 'en' | 'ar';
export type ReportDoc = { lang: ReportLang; title: string; subtitle: string; notes: string[]; tables: Table[] };

const WORDS: Record<ReportLang, { empty: string; generated: (d: Date) => string }> = {
  en: { empty: 'No data for this period.', generated: (d) => `Generated ${d.toISOString().replace('T', ' ').slice(0, 16)} UTC` },
  ar: { empty: 'لا توجد بيانات لهذه الفترة.', generated: (d) => `أُنشئ في ${d.toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} بالتوقيت العالمي` },
};

const fmt = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(v));

/** RFC 4180 CSV with a UTF-8 BOM so Excel shows Arabic names correctly. */
export function toCsv(doc: ReportDoc): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    // Neutralise spreadsheet formulas (CSV injection).
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const parts: string[] = [];
  for (const t of doc.tables) {
    if (doc.tables.length > 1) parts.push(esc(t.title));
    parts.push(t.columns.map((c) => esc(c.label)).join(','));
    for (const r of t.rows) parts.push(t.columns.map((c) => esc(r[c.key])).join(','));
    parts.push('');
  }
  return '﻿' + parts.join('\r\n');
}

const FONTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/fonts');
const fontFile = (script: 'arabic' | 'latin', weight: 400 | 600) => path.join(FONTS, `ibm-plex-sans-arabic-${script}-${weight}-normal.woff`);
const MARGIN = 48;
const INK = '#13294B';
const MUTED = '#5B6B82';
type Style = { size: number; bold?: boolean; color: string };

export function toPdf(doc: ReportDoc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const words = WORDS[doc.lang];
    const rtl = doc.lang === 'ar';
    const pdf = new PDFDocument({ size: 'A4', margin: MARGIN, lang: doc.lang, font: fontFile('latin', 400), info: { Title: doc.title, Author: 'Modaragna' } });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    for (const script of ['arabic', 'latin'] as const) for (const weight of [400, 600] as const) pdf.registerFont(`${script}-${weight}`, fontFile(script, weight));

    const pageWidth = pdf.page.width - MARGIN * 2;
    const bottom = pdf.page.height - MARGIN;
    // An empty feature list still makes the font engine shape a piece as a whole, so Arabic letters join.
    const pick = (p: Piece, st: Style) => pdf.font(`${p.arabic ? 'arabic' : 'latin'}-${st.bold ? 600 : 400}`).fontSize(st.size);
    const measure = (s: string, st: Style) => visualPieces(s, rtl).reduce((w, p) => w + pick(p, st).widthOfString(p.text, { features: [] }), 0);
    const lineHeight = (st: Style) => st.size * 1.55;
    const layout = (text: string, width: number, st: Style) => wrap(text, width, (s) => measure(s, st));

    /** Draw lines in a box. "start" is the left edge in English and the right edge in Arabic. */
    const draw = (lines: string[], x: number, y: number, width: number, st: Style, end = false) => {
      lines.forEach((line, i) => {
        let at = end === rtl ? x : x + width - measure(line, st);
        for (const p of visualPieces(line, rtl)) {
          pick(p, st).fillColor(st.color).text(p.text, at, y + i * lineHeight(st), { lineBreak: false, features: [] });
          at += pdf.widthOfString(p.text, { features: [] });
        }
      });
    };

    let y = MARGIN;
    const room = (height: number) => {
      if (y + height <= bottom) return false;
      pdf.addPage();
      y = MARGIN;
      return true;
    };
    const paragraph = (text: string, st: Style, before = 0) => {
      y += before;
      for (const line of layout(text, pageWidth, st)) {
        room(lineHeight(st));
        draw([line], MARGIN, y, pageWidth, st);
        y += lineHeight(st);
      }
    };

    paragraph('MODARAGNA', { size: 9, bold: true, color: INK });
    paragraph(doc.title, { size: 18, bold: true, color: INK }, 4);
    paragraph(doc.subtitle, { size: 10, color: MUTED });
    for (const n of doc.notes) paragraph(n, { size: 9, color: MUTED }, 4);

    for (const t of doc.tables) {
      const colW = pageWidth / t.columns.length;
      const head: Style = { size: 8.5, bold: true, color: MUTED };
      const body: Style = { size: 8.5, color: '#1B2433' };
      const row = (vals: string[], st: Style, repeatHead: boolean) => {
        const cells = vals.map((v) => layout(v, colW - 6, st));
        const h = Math.max(...cells.map((c) => c.length)) * lineHeight(st) + 5;
        if (room(h) && repeatHead) row(t.columns.map((c) => c.label), head, false);
        cells.forEach((lines, i) => {
          const x = MARGIN + (rtl ? t.columns.length - 1 - i : i) * colW;
          draw(lines, x + (rtl ? 6 : 0), y, colW - 6, st, t.columns[i]!.align === 'right');
        });
        y += h;
        pdf.moveTo(MARGIN, y - 2).lineTo(MARGIN + pageWidth, y - 2).lineWidth(0.4).strokeColor('#DDE2EA').stroke();
      };
      y += 14;
      room(60); // keep a table title with its first rows
      paragraph(t.title, { size: 11, bold: true, color: INK });
      y += 4;
      row(t.columns.map((c) => c.label), head, false);
      for (const r of t.rows) row(t.columns.map((c) => fmt(r[c.key])), body, true);
      if (!t.rows.length) paragraph(words.empty, { size: 9, color: MUTED }, 4);
    }
    paragraph(words.generated(new Date()), { size: 7.5, color: MUTED }, 18);
    pdf.end();
  });
}
