import { describe, expect, it } from 'vitest';
import { coverage, defines, extractAnswer, relevant, stem, toTsQuery } from '../src/retrieval.js';

describe('retrieval', () => {
  it('builds an OR query and drops stopwords', () => {
    const q = toTsQuery('What did the lecturer explain about Federated Learning?')!;
    expect(q.terms).toEqual(['federated', 'learning']);
    expect(q.query).toBe('federated | learning');
  });
  it('handles Arabic clitics', () => {
    expect(stem('والطلاب')).toBe('طلاب');
    expect(stem('المعلمين')).toBe('معلم');
    expect(toTsQuery('ما هو التعلم الموحد؟')!.query).toBe('تعلم:* | موحد:*');
  });
  it('returns null for an empty question', () => expect(toTsQuery('the and of')).toBeNull());
  it('measures how much of the question a passage covers', () => {
    expect(coverage(['federated', 'learning'], 'federated learning trains shared model')).toBe(1);
    expect(coverage(['federated', 'learning'], 'tcp congestion window')).toBe(0);
  });
  it('keeps only passages that cover enough of the question (FR 10.5)', () => {
    const c = (terms: string) => ({ id: 1, minutesId: 'm', lectureTitle: 't', lectureDate: '2026-01-01', section: 'summary', text: terms, terms, rank: 0.1 });
    expect(relevant(['federated', 'learning', 'privacy'], [c('federated learning privacy'), c('tcp window')])).toHaveLength(1);
    expect(relevant(['quantum', 'chromodynamics'], [c('federated learning privacy')])).toHaveLength(0);
  });
  it('prefers the sentence that says what the thing is', () => {
    const text = 'Queries run on the data warehouse at night. The data warehouse needs more disks. A data warehouse is a store of historical data. Old data warehouse tools were slow.';
    expect(extractAnswer(['data', 'warehouse'], [{ text }], 1)).toBe('A data warehouse is a store of historical data.');
    expect(defines(['snowflake', 'schema'], 'Snowflake schema: a refinement of the star schema.')).toBe(true);
    expect(defines(['مستودع', 'بيان'], 'مستودع البيانات هو مخزن منفصل.')).toBe(true);
    expect(defines(['data', 'warehouse'], 'We load the data warehouse nightly.')).toBe(false);
    expect(defines(['data', 'warehouse'], 'The data warehouse is used by every department.')).toBe(false);
    expect(defines(['data', 'warehouse'], 'The time horizon for the data warehouse is long.')).toBe(false);
  });
  it('extracts the most relevant sentences', () => {
    const a = extractAnswer(['federated', 'averaging'], [{ text: 'TCP uses windows. The server combines updates with federated averaging. Lunch is at noon.' }]);
    expect(a).toBe('The server combines updates with federated averaging.');
  });
});
