import fs from 'node:fs';
import { extractText, getDocumentProxy } from 'unpdf';
import { describe, expect, it, vi } from 'vitest';
import { visualPieces, wrap } from '../src/bidi.js';
import { toDoc } from '../src/doc.js';
import { toCsv, toPdf, type ReportDoc } from '../src/render.js';

const doc: ReportDoc = {
  lang: 'en',
  title: 'Utilization report',
  subtitle: '2026-11-01 to 2026-11-30',
  notes: [],
  tables: [{ title: 'Areas', columns: [{ key: 'name', label: 'Name' }, { key: 'avg', label: 'Average', align: 'right' }], rows: [{ name: 'المكتبة, "Main"', avg: 42.25 }, { name: '=HYPERLINK("x")', avg: null }] }],
};
const area = (i: number) => ({ building: 'LIB', area: `Reading room ${i}`, areaAr: `قاعة القراءة ${i}`, capacity: 80, avg: 41.5, avgPercent: 51.9, peak: 77, peakPercent: 96.3 });
const from = new Date('2026-11-01T00:00:00Z');
const to = new Date('2026-11-30T00:00:00Z');
const usage = (n: number) => ({ buildings: [{ building: 'LIB', name: 'Library', nameAr: 'المكتبة', capacity: 400, avg: 120, avgPercent: 30, peak: 390, peakPercent: 97.5 }], areas: Array.from({ length: n }, (_, i) => area(i + 1)) });

describe('report export (FR 13.5)', () => {
  it('writes CSV with a BOM, quoting and formula neutralisation', () => {
    const csv = toCsv(doc);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('"المكتبة, ""Main"""');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('writes a PDF whose text can be read back', async () => {
    const pdf = await getDocumentProxy(new Uint8Array(await toPdf(doc)));
    const { text } = await extractText(pdf, { mergePages: true });
    expect(text).toContain('Utilization report');
    expect(text).toContain('42.3');
  });

  it('opens each font file once, however long the report', async () => {
    const open = vi.spyOn(fs, 'readFileSync');
    await toPdf(toDoc('utilization', usage(40), from, to));
    const fonts = open.mock.calls.filter(([f]) => String(f).endsWith('.woff')).length;
    open.mockRestore();
    expect(fonts).toBeGreaterThan(0);
    expect(fonts).toBeLessThanOrEqual(4);
  });

  it('continues a long table on new pages and repeats its header', async () => {
    const pdf = await getDocumentProxy(new Uint8Array(await toPdf(toDoc('utilization', usage(120), from, to))));
    const { text } = await extractText(pdf, { mergePages: false });
    expect(text.length).toBeGreaterThan(2);
    for (const page of text.slice(1)) expect(page).toContain('Capacity');
    expect(text.join(' ').replace(/\s+/g, ' ')).toContain('Reading room 120');
  });
});

describe('reports in Arabic (NFR 13)', () => {
  it('translates every title, column and name', () => {
    const csv = toCsv(toDoc('utilization', usage(1), from, to, 'ar'));
    expect(csv).toContain('المبنى,الاسم,السعة المشتركة,المتوسط,المتوسط %,الذروة,الذروة %');
    expect(csv).toContain('LIB,المكتبة,400');
    expect(csv).toContain('قاعة القراءة 1');
    expect(csv).not.toContain('Reading room');
  });

  it('has Arabic wording for every report type', () => {
    const features = [{ feature: 'Camera health', stores: 'area_id, checked_at', personal: 'No', images: 'No' }];
    for (const [type, data] of [['utilization', usage(1)], ['energy', { items: [] }], ['prediction_accuracy', { buildings: [], overallAreaErrorPercent: 8.4 }], ['privacy', { features, occupancyCountColumns: ['area_id'] }]] as const) {
      const d = toDoc(type, data as never, from, to, 'ar');
      for (const s of [d.title, d.subtitle, ...d.notes, ...d.tables.flatMap((t) => [t.title, ...t.columns.map((c) => c.label)])]) expect(s).toMatch(/[\u0600-\u06FF]/);
    }
    expect(toDoc('privacy', { features }, null, null, 'ar').tables[0]!.rows[0]).toMatchObject({ feature: 'حالة الكاميرات', personal: 'لا', stores: 'area_id, checked_at' });
  });

  it('writes the Arabic PDF with embedded fonts', async () => {
    const buf = await toPdf(toDoc('utilization', usage(2), from, to, 'ar'));
    expect(buf.toString('latin1')).toContain('IBMPlexSansArabic');
    const { totalPages } = await extractText(await getDocumentProxy(new Uint8Array(buf)));
    expect(totalPages).toBe(1);
  });

  it('puts mixed Arabic, numbers and brackets in reading order', () => {
    const drawn = visualPieces('ساعات العمل (07:00) فقط', true).map((p) => p.text);
    // Drawn left to right, so the last word comes first and the brackets are mirrored.
    expect(drawn[0]!.trim()).toBe('فقط');
    expect(drawn.join('')).toContain('(07:00)');
    expect(drawn.at(-1)!.trim()).toBe('ساعات');
    expect(visualPieces('7:30 to 9:00', false)).toEqual([{ text: '7:30 to 9:00', arabic: false }]);
  });

  it('wraps on words and cuts a word that is wider than the line', () => {
    expect(wrap('one two three', 7, (s) => s.length)).toEqual(['one two', 'three']);
    expect(wrap('abcdefghij', 4, (s) => s.length)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrap('', 4, (s) => s.length)).toEqual(['']);
  });
});
