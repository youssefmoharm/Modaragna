/** Uploading, listing, playing and deleting recordings and slides (FR 8), over a real Postgres database and disk. */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [COURSE, OTHER, HODA, KARIM] = [id(1), id(2), id(11), id(12)];
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(997, 7)]);
const PDF = Buffer.from('%PDF-1.7\n%test\n');
let minutesUp = true;

describe.skipIf(!hasDb)('Lecture recordings', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let dir: string;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp(), {
      '/internal/users/': { teaching: [COURSE], studying: [] },
      '/internal/jobs': () => (minutesUp ? { queued: true } : undefined),
      '/internal/recordings/': { ok: true },
    });
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'recordings-'));
    process.env.RECORDINGS_DIR = dir;
    process.env.SIMULATE_EXTERNALS = 'false';
    for (const k of ['ASR_URL', 'OPENAI_API_KEY']) delete process.env[k];
    t = await setup();
  });
  afterAll(async () => {
    for (const k of ['RECORDINGS_DIR', 'SIMULATE_EXTERNALS']) delete process.env[k];
    await t?.close();
    await rm(dir, { recursive: true, force: true });
  });
  const hoda = () => t.as('instructor', HODA);

  async function upload(name: string | null, bytes: Buffer, fields: Record<string, string> = {}, role: 'instructor' | 'student' = 'instructor') {
    const form = new FormData();
    for (const [k, v] of Object.entries({ courseId: COURSE, title: 'Data warehouses', lectureDate: '2026-11-02', ...fields })) form.append(k, v);
    if (name) form.append('file', new Blob([new Uint8Array(bytes)]), name);
    const req = new Request('http://x', { method: 'POST', body: form });
    const r = await t.ctx.app.inject({
      method: 'POST', url: '/recordings', payload: Buffer.from(await req.arrayBuffer()),
      headers: { 'content-type': req.headers.get('content-type')!, authorization: `Bearer ${await t.keys.sign(HODA, role)}` },
    });
    return { status: r.statusCode, body: r.json() };
  }
  const files = async () => (await readdir(dir)).length;
  const transcript = 'Today we talk about the data warehouse and why it is separate.';

  it('stores a recording and hands it to the minutes service (FR 8.1, 9.1)', async () => {
    const { status, body } = await upload('week 3.mp3', MP3, { transcript });
    expect(status).toBe(201);
    expect(body.recording).toMatchObject({ courseId: COURSE, format: 'mp3', status: 'uploaded' });
    expect(t.peers.calls.find((c) => c.path === '/internal/jobs')?.body).toEqual({ recordingId: body.recording.id });
    expect(await files()).toBe(1);
  });

  it('accepts slides without a transcript, but asks for one with audio when nothing can write it', async () => {
    expect((await upload('slides.pdf', PDF)).status).toBe(201);
    expect((await upload('week 4.mp3', MP3)).body.error.code).toBe('transcript_required');
    expect(await files()).toBe(2);
  });

  it('refuses other types, renamed files, missing files and other people’s courses, and keeps nothing', async () => {
    expect(await upload('notes.docx', PDF)).toMatchObject({ status: 415, body: { error: { code: 'unsupported_format' } } });
    expect(await upload('fake.mp3', PDF, { transcript })).toMatchObject({ status: 415 });
    expect(await upload(null, MP3)).toMatchObject({ status: 400, body: { error: { code: 'file_missing' } } });
    expect(await upload('a.mp3', MP3, { transcript, courseId: OTHER })).toMatchObject({ status: 403 });
    expect(await upload('a.mp3', MP3, { transcript }, 'student')).toMatchObject({ status: 403 });
    expect(await upload('a.mp3', MP3, { transcript, title: 'x' })).toMatchObject({ status: 400 });
    expect(await files()).toBe(2);
  });

  it('keeps the recording when the minutes service is down', async () => {
    minutesUp = false;
    expect((await upload('week 5.pdf', PDF, { lectureDate: '2026-11-09' })).status).toBe(201);
    minutesUp = true;
  });

  it('lists and filters my recordings (FR 8.5)', async () => {
    const list = async (q = '') => (await hoda()('GET', `/recordings${q}`)).body.items;
    expect(await list()).toHaveLength(3);
    expect(await list('?from=2026-11-05')).toMatchObject([{ originalName: 'week 5.pdf', hasTranscript: false }]);
    expect(await list(`?courseId=${OTHER}`)).toEqual([]);
    expect(await list('?status=ready')).toEqual([]);
    expect((await t.as('instructor', KARIM)('GET', '/recordings')).body.items).toEqual([]);
  });

  it('plays a recording in parts, only for its instructor', async () => {
    const rec = (await hoda()('GET', '/recordings')).body.items.find((r: { format: string }) => r.format === 'mp3');
    const one = (await hoda()('GET', `/recordings/${rec.id}`)).body.recording;
    expect(one).toMatchObject({ hasTranscript: true });
    expect(one.storageKey ?? one.providedTranscript).toBeUndefined();
    const get = async (range?: string) => t.ctx.app.inject({ url: `/recordings/${rec.id}/media`, headers: { authorization: `Bearer ${await t.keys.sign(HODA, 'instructor')}`, ...(range ? { range } : {}) } });
    const whole = await get();
    expect([whole.statusCode, whole.headers['content-type'], whole.rawPayload.length]).toEqual([200, 'audio/mpeg', 1000]);
    const part = await get('bytes=10-19');
    expect([part.statusCode, part.headers['content-range'], part.rawPayload.length]).toEqual([206, 'bytes 10-19/1000', 10]);
    expect((await get('bytes=990-')).rawPayload).toHaveLength(10);
    expect((await get('bytes=5000-')).statusCode).toBe(416);
    expect((await t.as('instructor', KARIM)('GET', `/recordings/${rec.id}/media`)).status).toBe(403);
    expect((await t.service('GET', `/internal/recordings/${rec.id}/file`)).status).toBe(200);
  });

  it('processes a failed recording again, and only a failed one', async () => {
    const [rec] = (await hoda()('GET', '/recordings')).body.items;
    expect((await hoda()('POST', `/recordings/${rec.id}/retry`)).status).toBe(400);
    await t.service('PATCH', `/internal/recordings/${rec.id}/status`, { status: 'failed', reason: 'No text' });
    expect((await hoda()('GET', `/recordings/${rec.id}`)).body.recording).toMatchObject({ status: 'failed', failureReason: 'No text' });
    expect((await hoda()('POST', `/recordings/${rec.id}/retry`)).status).toBe(200);
    expect((await t.service('GET', `/internal/recordings/${rec.id}`)).body.recording).toMatchObject({ status: 'uploaded', failureReason: null });
  });

  it('deletes the recording, its file and its minutes (FR 8.4)', async () => {
    const [rec] = (await hoda()('GET', '/recordings')).body.items;
    expect((await t.as('instructor', KARIM)('DELETE', `/recordings/${rec.id}`)).status).toBe(403);
    const before = await files();
    expect((await hoda()('DELETE', `/recordings/${rec.id}`)).status).toBe(200);
    expect(await files()).toBe(before - 1);
    expect(t.peers.calls.some((c) => c.method === 'DELETE' && c.path === `/internal/recordings/${rec.id}`)).toBe(true);
    expect((await hoda()('GET', `/recordings/${rec.id}`)).status).toBe(404);
    expect((await t.service('GET', `/internal/recordings/${rec.id}`)).status).toBe(404);
  });
});
