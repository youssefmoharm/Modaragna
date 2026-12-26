import { readFile } from 'node:fs/promises';
import { getDocumentProxy } from 'unpdf';

const MAX_PAGES = 500;
const BULLET = /^[•●▪■◦○‣➢➤❖✓\uf0a7\uf0b7\uf0d8\uf0fc]\s*|^[-–*]\s+/u;

export type Piece = { str: string; x: number; y: number; width: number; size: number };
type Line = { text: string; x: number; end: number; y: number; size: number; columns: boolean };
type Item = { text: string; indent: number; bullet: boolean; columns: boolean };

/**
 * Reads the text of a PDF of slides. Each slide becomes one line of full statements, so the minutes, the quiz
 * and the students' questions work on slides as they do on a transcript. Tables and the labels of diagrams are
 * left out: without their layout they read as nonsense. Error messages are shown to the instructor.
 */
export async function readSlides(filePath: string): Promise<string> {
  const data = new Uint8Array(await readFile(filePath));
  const pdf = await getDocumentProxy(data, { verbosity: 0 }).catch((err: Error) => {
    throw new Error(
      err.name === 'PasswordException'
        ? 'This PDF is protected with a password. Save a copy without one and upload that.'
        : 'This PDF could not be read. Export the slides to PDF again and upload the new file.',
    );
  });
  try {
    if (pdf.numPages > MAX_PAGES) throw new Error(`This PDF has more than ${MAX_PAGES} pages. Upload one lecture at a time.`);
    const slides: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const i of items)
        if ('str' in i && i.str.trim()) pieces.push({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, size: Math.hypot(i.transform[2], i.transform[3]) || 1 });
      slides.push(slideText(pieces));
      page.cleanup();
    }
    const text = slides.filter(Boolean).join('\n');
    if (text.length <= 40) throw new Error('No sentences were found in this PDF. If its pages are pictures, export the slides to PDF from the program they were made in.');
    return text;
  } finally {
    await pdf.cleanup();
  }
}

/** Joins the pieces that sit on one line. A wide gap means a table or a diagram. */
function toLines(pieces: Piece[]): Line[] {
  const lines: Line[] = [];
  for (const p of pieces) {
    const last = lines.at(-1);
    if (last && Math.abs(last.y - p.y) < Math.max(last.size, p.size) * 0.4) {
      const gap = Math.max(p.x - last.end, last.x - (p.x + p.width)); // to the right, or to the left in Arabic
      last.text += gap > p.size * 0.12 ? ` ${p.str}` : p.str;
      if (gap > p.size * 2 && !BULLET.test(last.text)) last.columns = true;
      last.x = Math.min(last.x, p.x);
      last.end = Math.max(last.end, p.x + p.width);
      last.size = Math.max(last.size, p.size);
    } else lines.push({ text: p.str, x: p.x, end: p.x + p.width, y: p.y, size: p.size, columns: false });
  }
  for (const l of lines) l.text = l.text.replace(/\s+/g, ' ').trim();
  return lines;
}

const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const sentence = (s: string) => (/[.!?؟…]["”»)]*$/u.test(s) ? s : `${s.replace(/[:;,،؛]$/u, '')}.`);

export function slideText(pieces: Piece[]): string {
  const lines = toLines(pieces);
  if (!lines.length) return '';
  const largest = Math.max(...lines.map((l) => l.size));
  const body = lines.findIndex((l) => l.size < largest * 0.92 || BULLET.test(l.text));
  const title = lines.slice(0, body < 0 ? lines.length : body).map((l) => l.text).join(' ');
  if (body < 0) return '';

  const items: Item[] = [];
  let previous: Line | null = null;
  for (const l of lines.slice(body)) {
    const bullet = BULLET.test(l.text);
    const text = l.text.replace(BULLET, '');
    const arabic = /[\u0600-\u06ff]/.test(text);
    const last = items.at(-1);
    const near = previous && Math.abs(previous.y - l.y) < Math.max(previous.size, l.size) * 1.9;
    if (!bullet && last && near && !l.columns && !last.columns) last.text += ` ${text}`;
    else if (text || bullet) items.push({ text, indent: arabic ? -l.end : l.x, bullet, columns: l.columns });
    previous = l;
  }

  const paragraphs = !items.some((i) => i.bullet || i.columns);
  const out: string[] = [];
  const parents: Item[] = [];
  for (const [i, item] of items.entries()) {
    if (!item.text) continue;
    while (parents.length && parents.at(-1)!.indent >= item.indent - 2) parents.pop();
    const parent = parents.at(-1);
    parents.push(item);
    const next = items[i + 1];
    // A short heading such as "Data cleaning" is said together with each point under it.
    if (next?.bullet && next.indent > item.indent + 2 && words(item.text) <= 6) continue;
    const lead = parent && words(parent.text) <= 6 ? `${parent.text.replace(/[:.]$/, '')}: ` : '';
    const full = lead + item.text;
    // Text without a bullet is a paragraph if it reads like one; the rest are labels of a diagram or table cells.
    if (!item.bullet && !(words(item.text) >= 7 && !item.columns && (/[.!?؟]$/.test(item.text) || paragraphs))) continue;
    if (words(full) < 3) continue;
    out.push(sentence(full));
  }
  if (!out.length) return '';
  const heading = title && (/[?؟!]$/.test(title) ? `${title} ` : `${title.replace(/[:.]$/, '')}: `);
  return heading + out.join(' ');
}
