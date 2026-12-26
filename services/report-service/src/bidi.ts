import bidiFactory from 'bidi-js';

const bidi = bidiFactory();
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;

/** A piece of one line, drawn left to right. `text` stays in reading order; the PDF font engine shapes and turns Arabic. */
export type Piece = { text: string; arabic: boolean };

/**
 * Split one line of mixed Arabic and Latin text into the pieces to draw from left to right
 * (Unicode bidirectional algorithm). Without this, "7 أيام (07:00)" comes out in the wrong order.
 */
export function visualPieces(line: string, rtl: boolean): Piece[] {
  if (!line) return [];
  const levels = bidi.getEmbeddingLevels(line, rtl ? 'rtl' : 'ltr');
  const idx = Array.from({ length: line.length }, (_, i) => i);
  for (const [start, end] of bidi.getReorderSegments(line, levels)) {
    const part = idx.slice(start, end + 1).reverse();
    idx.splice(start, part.length, ...part);
  }
  const pieces: (Piece & { rtl: boolean })[] = [];
  for (const i of idx) {
    const odd = (levels.levels[i]! & 1) === 1;
    const arabic = ARABIC.test(line[i]!);
    const ch = odd ? (bidi.getMirroredCharacter(line[i]!) ?? line[i]!) : line[i]!;
    const last = pieces.at(-1);
    if (last && last.arabic === arabic && last.rtl === odd) {
      // Arabic is walked from its end here, so put each letter back in front of the previous one.
      if (arabic && odd) last.text = ch + last.text;
      else last.text += ch;
    } else pieces.push({ text: ch, arabic, rtl: odd });
  }
  return pieces.map(({ text, arabic }) => ({ text, arabic }));
}

/** Break text into lines no wider than `width`. A word longer than the line is cut. */
export function wrap(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined) <= width) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    while (measure(word) > width && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && measure(word.slice(0, n)) > width) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}
