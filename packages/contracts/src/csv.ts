import { z } from './zod.js';

/** One rejected row: the line in the file, which column, and a stable reason the web app translates. */
export type ImportError = { line: number; value: string; reason: string };
/** `applied` is false for a preview: the same checks ran, and nothing was saved. */
export type ImportResult = { applied: boolean; rows: number; counts: Record<string, number>; errors: ImportError[] };

export const MAX_IMPORT_ROWS = 20_000;
export const importRequest = z.object({
  csv: z.string().min(1).max(4_000_000),
  /** Preview by default, so a caller has to ask for the change. */
  apply: z.boolean().default(false),
});

export type CsvRow = { line: number; values: Record<string, string> };
export type CsvTable = { columns: string[]; rows: CsvRow[]; problem: 'empty_file' | 'unclosed_quote' | 'too_many_rows' | null };

/**
 * Reads a CSV with a header row. Accepts what Excel and Google Sheets write: a byte-order mark,
 * comma, semicolon or tab separators, quoted fields with commas, line breaks and doubled quotes.
 * Header names ignore case, and spaces or dashes count as underscores ("Full name" is full_name).
 */
export function parseCsv(text: string): CsvTable {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.slice(0, src.search(/[\r\n]|$/));
  const sep = [',', ';', '\t'].reduce((best, c) => (firstLine.split(c).length > firstLine.split(best).length ? c : best), ',');
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endRecord = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) records.push({ line: startLine, cells });
    cells = [];
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === sep) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      startLine = line;
    } else cell += ch;
  }
  if (quoted) return { columns: [], rows: [], problem: 'unclosed_quote' };
  endRecord();
  const header = records.shift();
  if (!header || !records.length) return { columns: [], rows: [], problem: 'empty_file' };
  if (records.length > MAX_IMPORT_ROWS) return { columns: [], rows: [], problem: 'too_many_rows' };
  const columns = header.cells.map((c) => c.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return {
    columns,
    rows: records.map((r) => ({ line: r.line, values: Object.fromEntries(columns.map((c, i) => [c, (r.cells[i] ?? '').trim()])) })),
    problem: null,
  };
}

/** The columns each import understands. The web app shows them and builds the template file from them. */
export const IMPORT_COLUMNS = {
  people: { required: ['email', 'full_name', 'role'], optional: ['full_name_ar', 'student_number', 'department', 'card_number'] },
  enrolments: { required: ['course_code', 'course_title', 'term'], optional: ['course_title_ar', 'student_number', 'instructor_email'] },
  timetable: { required: ['course_code', 'building_code', 'room', 'day', 'start_time', 'end_time'], optional: ['term', 'instructor_email'] },
  rooms: {
    required: ['building_code', 'name', 'kind', 'floor', 'capacity'],
    optional: ['name_ar', 'area_type', 'department', 'restricted', 'building_name', 'building_name_ar', 'latitude', 'longitude'],
  },
} as const;
export type ImportKind = keyof typeof IMPORT_COLUMNS;

export const missingColumns = (kind: ImportKind, columns: string[]): string[] => IMPORT_COLUMNS[kind].required.filter((c) => !columns.includes(c));
