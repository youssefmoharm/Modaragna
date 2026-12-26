import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { transcribe } from '../src/adapters.js';
import { generateBuiltin } from '../src/builtin.js';
import { readSlides, slideText, type Piece } from '../src/slides.js';

/** A small, valid PDF with one text line per entry: [text, x, y, size]. */
function pdf(pages: [string, number, number, number][][]): Buffer {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((lines, i) => {
    const stream = lines.map(([t, x, y, size]) => `BT /F1 ${size} Tf ${x} ${y} Td (${t.replace(/([()\\])/g, '\\$1')}) Tj ET`).join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const line = (str: string, x: number, y: number, size = 24): Piece => ({ str, x, y, width: str.length * size * 0.5, size });

let dir: string;
beforeAll(async () => void (dir = await mkdtemp(path.join(tmpdir(), 'slides-'))));
const save = async (name: string, data: Buffer) => {
  const file = path.join(dir, name);
  await writeFile(file, data);
  return file;
};

describe('slides', () => {
  it('turns a slide into statements: title first, wrapped lines joined, short headings said with their points', () => {
    const text = slideText([
      line('Loading data', 200, 480, 44),
      line('•', 60, 400, 24), line('Data cleaning', 80, 400),
      line('•', 100, 360, 24), line('detect errors in the data and', 120, 360), line('rectify them', 120, 332),
      line('•', 60, 290, 24), line('Refresh the warehouse every night', 80, 290),
    ]);
    expect(text).toBe('Loading data: Data cleaning: detect errors in the data and rectify them. Refresh the warehouse every night.');
  });

  it('leaves out tables and the labels of diagrams', () => {
    const cells = [line('users', 60, 400), line('clerk', 300, 400), line('knowledge worker', 600, 400), line('size', 60, 370), line('100MB', 300, 370), line('100GB', 600, 370)];
    expect(slideText([line('OLTP and OLAP', 200, 480, 44), ...cells])).toBe('');
    expect(slideText([line('Architecture', 200, 480, 44), line('Extract', 60, 400), line('Data marts', 300, 200)])).toBe('');
  });

  it('reads Arabic points, where the bullet is on the right', () => {
    const p = (str: string, x: number, y: number, width: number, size = 24): Piece => ({ str, x, y, width, size });
    expect(slideText([p('مستودع البيانات', 500, 480, 300, 44), p('•', 890, 400, 8), p('مخزن بيانات منفصل عن قاعدة التشغيل', 500, 400, 380)])).toBe('مستودع البيانات: مخزن بيانات منفصل عن قاعدة التشغيل.');
  });

  it('reads a PDF file without speech-to-text, and makes minutes with five questions from it', async () => {
    const points = ['A data warehouse keeps historical data for decision support.', 'A data cube shows sales by product and region.', 'A fact table holds the measures of the data cube.', 'Dimension tables describe the products and regions.', 'A star schema joins one fact table to its dimension tables.', 'Decision support needs consolidated historical data.'];
    const file = await save('lecture.pdf', pdf([[['Data warehousing', 200, 480, 44], ...points.map((t, i): [string, number, number, number] => [`- ${t}`, 60, 400 - i * 60, 24])]]));
    const t = await transcribe({ filePath: file, fileName: 'Lecture.PDF', provided: null, simulatedText: () => 'not used', env: { SIMULATE_EXTERNALS: 'false' } });
    expect(t).toMatchObject({ source: 'slides', language: 'en' });
    expect(t.text).toContain('Data warehousing: A data warehouse keeps historical data for decision support.');
    expect(generateBuiltin(t.text).quiz.length).toBeGreaterThanOrEqual(5);
  });

  it('says what to do when the file has no text or is damaged', async () => {
    await expect(readSlides(await save('pictures.pdf', pdf([[]])))).rejects.toThrow(/pages are pictures/);
    await expect(readSlides(await save('bad.pdf', Buffer.from('%PDF-1.4 nothing here')))).rejects.toThrow(/could not be read/);
  });
});
