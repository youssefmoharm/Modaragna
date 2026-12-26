import { describe, expect, it } from 'vitest';
import { missingColumns, parseCsv } from './csv.js';

describe('parseCsv', () => {
  it('reads what Excel writes: BOM, semicolons, CRLF and header names with spaces', () => {
    const t = parseCsv('\uFEFFEmail;Full name;ROLE\r\na@x.edu;Ahmed Ali;student\r\n');
    expect(t.columns).toEqual(['email', 'full_name', 'role']);
    expect(t.rows).toEqual([{ line: 2, values: { email: 'a@x.edu', full_name: 'Ahmed Ali', role: 'student' } }]);
  });

  it('keeps commas, doubled quotes and line breaks inside quotes, and still numbers lines correctly', () => {
    const t = parseCsv('name,note\n"Ali, Ahmed","said ""hi""\nthere"\n\nSara,x');
    expect(t.rows[0]).toEqual({ line: 2, values: { name: 'Ali, Ahmed', note: 'said "hi"\nthere' } });
    expect(t.rows[1]).toEqual({ line: 5, values: { name: 'Sara', note: 'x' } });
  });

  it('keeps Arabic text and fills short rows with empty values', () => {
    expect(parseCsv('a,b\nأحمد').rows[0]!.values).toEqual({ a: 'أحمد', b: '' });
  });

  it('names the problem with a file it cannot use', () => {
    expect(parseCsv('').problem).toBe('empty_file');
    expect(parseCsv('email,role\n').problem).toBe('empty_file');
    expect(parseCsv('a,b\n"open,1').problem).toBe('unclosed_quote');
  });

  it('lists missing required columns', () => {
    expect(missingColumns('people', ['email', 'role'])).toEqual(['full_name']);
  });
});
