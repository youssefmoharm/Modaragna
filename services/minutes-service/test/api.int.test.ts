/** From recording to published minutes (FR 9, FR 10.1), over a real Postgres database, with peers faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [COURSE, OTHER, HODA, KARIM, OMAR, SARA, REC, BAD] = [id(1), id(2), id(11), id(12), id(21), id(22), id(31), id(32)];
const lecture =
  'A data warehouse is a subject-oriented collection of data that supports decisions. The warehouse is kept separate from the operational database. ' +
  'A star schema is a fact table in the middle connected to dimension tables. A data cube is a lattice of cuboids that shows data in several dimensions. ' +
  'Online analytical processing is a way to explore the data cube quickly. A snowflake schema is a star schema with normalised dimension tables. ' +
  'Metadata is the data that defines the objects in the warehouse. Please read chapter four before next Monday.';
const recording = (rid: string) => ({ id: rid, courseId: COURSE, instructorId: HODA, title: 'Data warehouses', lectureDate: '2026-11-02', originalName: 'w3.mp3', filePath: '/none.mp3', providedTranscript: rid === REC ? lecture : null });

describe.skipIf(!hasDb)('Lecture minutes', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/recordings/': (p: string) => (p.endsWith('/status') ? { ok: true } : { recording: recording(p.split('/').at(-1)!) }),
      '/internal/courses/': { course: { id: COURSE, code: 'IS301', title: 'Data warehousing' }, instructorIds: [HODA], students: [] },
      '/internal/index': { ok: true },
      '/internal/users/': (p: string) => (p.includes(HODA) ? { teaching: [COURSE], studying: [] } : { teaching: [], studying: p.includes(SARA) ? [OTHER] : p.includes(KARIM) ? [] : [COURSE] }),
    });
  beforeAll(async () => {
    process.env.SIMULATE_EXTERNALS = 'false';
    for (const k of ['ANTHROPIC_API_KEY', 'ASR_URL', 'OPENAI_API_KEY']) delete process.env[k];
    t = await setup();
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    await t?.close();
  });
  const hoda = () => t.as('instructor', HODA);
  const finished = async (rid: string) => {
    for (let i = 0; i < 100; i++) {
      const [job] = await t.ctx.sql`select state from jobs where recording_id = ${rid}`;
      if (job && ['done', 'failed'].includes(String(job.state))) return job.state;
      await new Promise((r) => setTimeout(r, 30));
    }
    return 'timeout';
  };
  const statuses = (rid: string) => t.peers.calls.filter((c) => c.path === `/internal/recordings/${rid}/status`).map((c) => (c.body as { status: string }).status);

  it('writes a draft with a summary, concepts and at least 5 questions, and tells the instructor', async () => {
    expect((await t.service('POST', '/internal/jobs', { recordingId: REC })).body).toEqual({ queued: true });
    expect(await finished(REC)).toBe('done');
    const { minutes, transcript } = (await hoda()('GET', `/recordings/${REC}`)).body;
    expect(minutes).toMatchObject({ status: 'draft', generator: 'builtin', lectureTitle: 'Data warehouses' });
    expect(minutes.content.quiz.length).toBeGreaterThanOrEqual(5);
    expect(minutes.content.actionItems.join()).toContain('chapter four');
    expect(transcript).toMatchObject({ source: 'provided', language: 'en' });
    await expect.poll(() => statuses(REC)).toEqual(['processing', 'ready']);
    await expect.poll(() => t.notified().map((n) => n.titleKey)).toEqual(['minutes_ready.title']);
    expect((await hoda()('GET', '/review-queue')).body.items).toHaveLength(1);
  });

  it('says why a recording failed, and tells the instructor', async () => {
    await t.service('POST', '/internal/jobs', { recordingId: BAD });
    expect(await finished(BAD)).toBe('failed');
    const { minutes, job } = (await hoda()('GET', `/recordings/${BAD}`)).body;
    expect(minutes).toBeNull();
    expect(job.lastError).toContain('speech-to-text is not set up');
    await expect.poll(() => t.notified().map((n) => n.titleKey)).toContain('minutes_failed.title');
    expect(await t.ctx.processNext()).toBe(false);
    // IT hears about it through the Smart Alarm.
    const [event] = await t.ctx.sql`select type, body from event_outbox`;
    expect(event!.type).toBe('system.processing_failed');
    expect(JSON.parse(String(event!.body))).toMatchObject({ key: BAD, params: { error: expect.stringContaining('speech-to-text') } });
  });

  it('hides drafts from students and from other instructors', async () => {
    const [m] = await t.ctx.sql`select id from minutes where recording_id = ${REC}`;
    expect((await t.as('student', OMAR)('GET', '/published')).body.items).toEqual([]);
    expect((await t.as('student', OMAR)('GET', `/published/${m!.id}`)).status).toBe(404);
    expect((await t.as('instructor', KARIM)('GET', `/recordings/${REC}`)).status).toBe(403);
    expect((await t.as('instructor', KARIM)('POST', `/recordings/${REC}/publish`)).status).toBe(403);
    expect((await hoda()('POST', `/recordings/${id(77)}/publish`)).status).toBe(404);
  });

  it('saves edits and keeps the earlier version', async () => {
    const { content } = (await hoda()('GET', `/recordings/${REC}`)).body.minutes;
    const saved = await hoda()('PUT', `/recordings/${REC}`, { ...content, summary: 'Edited by hand.' });
    expect(saved.body.minutes.content.summary).toBe('Edited by hand.');
    expect(await t.ctx.sql`select 1 from minutes_versions`).toHaveLength(1);
    const wrong = { ...content, quiz: content.quiz.map((q: { options: string[] }) => ({ ...q, answerIndex: q.options.length })) };
    expect((await hoda()('PUT', `/recordings/${REC}`, wrong)).status).toBe(400);
    expect((await hoda()('PUT', `/recordings/${REC}`, { ...content, quiz: [] })).status).toBe(400);
  });

  it('publishes to the enrolled students and to the search index (FR 9.6, 10.1)', async () => {
    expect((await hoda()('POST', `/recordings/${REC}/publish`)).body.minutes.status).toBe('published');
    expect(t.peers.calls.find((c) => c.path === '/internal/index')?.body).toMatchObject({ courseId: COURSE, lectureDate: '2026-11-02', content: { summary: 'Edited by hand.' }, transcript: lecture });
    const { items } = (await t.as('student', OMAR)('GET', `/published?courseId=${COURSE}&from=2026-11-01&to=2026-11-30`)).body;
    expect(items).toMatchObject([{ lectureTitle: 'Data warehouses', excerpt: 'Edited by hand.' }]);
    expect((await t.as('student', OMAR)('GET', `/published/${items[0].id}`)).body.minutes.content.summary).toBe('Edited by hand.');
    expect((await t.as('student', SARA)('GET', `/published/${items[0].id}`)).status).toBe(403);
    expect((await t.as('student', SARA)('GET', `/published?courseId=${COURSE}`)).status).toBe(403);
    expect((await t.as('instructor', KARIM)('GET', '/published')).body.items).toEqual([]);
  });

  it('must be unpublished before editing', async () => {
    const { content } = (await hoda()('GET', `/recordings/${REC}`)).body.minutes;
    expect((await hoda()('PUT', `/recordings/${REC}`, content)).status).toBe(409);
    expect((await hoda()('POST', `/recordings/${REC}/unpublish`)).body.minutes).toMatchObject({ status: 'draft', publishedAt: null });
    expect(t.peers.calls.some((c) => c.method === 'DELETE' && c.path.startsWith('/internal/index/'))).toBe(true);
    expect((await hoda()('PUT', `/recordings/${REC}`, content)).status).toBe(200);
  });

  it('forgets everything when the recording is deleted (FR 8.4)', async () => {
    expect((await t.service('DELETE', `/internal/recordings/${REC}`)).status).toBe(200);
    for (const table of ['minutes', 'transcripts', 'jobs']) expect(await t.ctx.sql`select 1 from ${t.ctx.sql(table)} where recording_id = ${REC}`).toHaveLength(0);
    expect((await t.service('DELETE', `/internal/recordings/${id(78)}`)).status).toBe(200);
  });
});
