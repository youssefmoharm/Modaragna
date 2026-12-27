/** Questions about published lectures (FR 10.2 to 10.6), over a real Postgres database, with the User service faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [IS, AR, MATH, OMAR, SARA, M1, M2, M3] = [id(1), id(2), id(3), id(21), id(22), id(31), id(32), id(33)];
const quiz = Array.from({ length: 5 }, (_, i) => ({ question: `Question ${i}?`, options: ['a', 'b'], answerIndex: 0 }));
const lecture = (minutesId: string, courseId: string, lectureTitle: string, summary: string, transcript: string) => ({
  minutesId, recordingId: minutesId, courseId, lectureTitle, lectureDate: '2026-11-02', content: { summary, keyConcepts: ['Data cube'], actionItems: ['Read chapter four'], quiz }, transcript,
});

describe.skipIf(!hasDb)('Asking about lectures', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp(), {
      '/internal/users/': (p: string) => ({ teaching: [], studying: p.includes(OMAR) ? [IS, AR] : [] }),
    });
  beforeAll(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    t = await setup();
    const add = (b: object) => t.service('POST', '/internal/index', b);
    await add(lecture(M1, IS, 'Data warehouses', 'This lecture introduces warehouses.', 'The warehouse is loaded every night. A star schema is a fact table connected to dimension tables. The star schema is used by most tools. Snowflake schema: a star schema with normalised dimensions.'));
    await add(lecture(M2, AR, 'مستودعات البيانات', 'محاضرة عن المستودعات.', 'المستودع هو مجموعة من البيانات تدعم اتخاذ القرار. نقوم بتحميل المستودع كل ليلة.'));
    await add(lecture(M3, MATH, 'Matrices', 'About matrices.', 'An eigenvalue is a number that scales an eigenvector.'));
  });
  afterAll(() => t?.close());
  const ask = async (question: string, extra: object = {}, who = OMAR) => (await t.as('student', who)('POST', '/ask', { question, ...extra })).body;

  it('answers from the lecture, with the definition first and the source named', async () => {
    const a = await ask('What is a star schema?');
    expect(a).toMatchObject({ found: true, generator: 'builtin', language: 'en', sources: [{ minutesId: M1, lectureTitle: 'Data warehouses', lectureDate: '2026-11-02' }] });
    expect(a.answer).toMatch(/^A star schema is a fact table/);
    expect(a.latencyMs).toBeLessThan(5000); // NFR4
  });

  it('answers Arabic questions about Arabic lectures', async () => {
    const a = await ask('ما هو المستودع؟');
    expect(a).toMatchObject({ found: true, language: 'ar', sources: [{ minutesId: M2 }] });
    expect(a.answer).toContain('مجموعة من البيانات');
  });

  it('says so when the lectures do not cover it, and never uses a course the student is not in', async () => {
    expect(await ask('What is photosynthesis?')).toMatchObject({ found: false, answer: 'no_answer_found', sources: [] });
    expect(await ask('What is an eigenvalue?')).toMatchObject({ found: false, sources: [] });
    expect(await ask('What is a star schema?', { courseId: AR })).toMatchObject({ found: false });
    expect((await ask('What is an eigenvalue?', { courseId: MATH })).error.code).toBe('forbidden');
    expect(await ask('What is a star schema?', {}, SARA)).toMatchObject({ found: false });
  });

  it('keeps my questions and my rating to myself', async () => {
    const { items } = (await t.as('student', OMAR)('GET', '/history')).body;
    expect(items.length).toBeGreaterThan(3);
    const answered = items.find((i: { found: boolean }) => i.found);
    expect((await t.as('student', SARA)('POST', `/answers/${answered.answerId}/rating`, { helpful: true })).status).toBe(404);
    expect((await t.as('student', OMAR)('POST', `/answers/${answered.answerId}/rating`, { helpful: true })).status).toBe(200);
    expect((await t.as('student', OMAR)('GET', '/history')).body.items.some((i: { helpful: boolean | null }) => i.helpful === true)).toBe(true);
    expect((await t.as('instructor', id(9))('POST', '/ask', { question: 'What is a star schema?' })).status).toBe(403);
  });

  it('replaces a lecture that is published again, and forgets one that is unpublished', async () => {
    await t.service('POST', '/internal/index', lecture(M1, IS, 'Data warehouses', 'New version.', 'A galaxy schema is several fact tables that share dimensions.'));
    expect((await ask('What is a star schema?')).answer).not.toContain('dimension tables');
    expect(await ask('What is a galaxy schema?')).toMatchObject({ found: true });
    await t.service('DELETE', `/internal/index/${M1}`);
    expect(await ask('What is a galaxy schema?')).toMatchObject({ found: false });
  });
});
