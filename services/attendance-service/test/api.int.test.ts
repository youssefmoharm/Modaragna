/** Taking attendance by QR code and by camera (FR 15), over a real Postgres database, with peers faked. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [COURSE, OTHER_COURSE, HODA, KARIM, OMAR, SARA, OUTSIDER] = [id(1), id(2), id(11), id(12), id(21), id(22), id(23)];
const [ROOM, CAMERA_ROOM, S1, S2] = [id(31), id(32), id(41), id(42)];
const face = (n: number) => Array.from({ length: 64 }, (_, i) => (i === n ? 1 : 0));
const students = [{ id: OMAR, studentNumber: '1001', fullName: 'Omar', fullNameAr: 'عمر' }, { id: SARA, studentNumber: '1002', fullName: 'Sara', fullNameAr: null }];
const info = (courseId: string) => ({ course: { id: courseId, code: 'CS101', title: 'Databases', titleAr: null }, instructorIds: [HODA], students });
// A Monday, 10:00 in Cairo.
const MONDAY = new Date('2026-11-02T08:00:00Z');

describe.skipIf(!hasDb)('Attendance', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/cameras/': { detections: [{ label: 'face', embedding: face(1) }, { label: 'face', embedding: face(9) }, { label: 'person' }] },
      '/internal/cameras': { items: [{ id: id(51), purpose: 'attendance', active: true, spaceId: CAMERA_ROOM }, { id: id(52), purpose: 'attendance', active: false, spaceId: ROOM }] },
      '/internal/courses/lookup': { items: [{ id: COURSE, code: 'CS101', title: 'Databases', titleAr: null, enrolled: 2 }] },
      '/internal/courses/': (p: string) => info(p.split('/').at(-1)!),
      '/internal/portal/photos': { items: [{ studentNumber: '1001', signature: face(1) }, { studentNumber: '1002', signature: face(2) }] },
      '/internal/users/lookup': { items: students },
      '/internal/users/': (p: string) => (p.includes(HODA) ? { teaching: [COURSE], studying: [] } : { teaching: [], studying: p.includes(OUTSIDER) ? [] : [COURSE] }),
    });
  beforeAll(async () => {
    process.env.SIMULATE_EXTERNALS = 'true';
    t = await setup();
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    await t?.close();
  });
  const hoda = () => t.as('instructor', HODA);
  const student = (sid: string) => t.as('student', sid);

  const session = (sid: string, courseId: string, roomId: string, instructorId = HODA) => t.service('POST', '/internal/sessions', { id: sid, courseId, instructorId, roomId, weekday: 'mon', startMin: 600, endMin: 690 });
  const openQr = async (sid = S1) => (await hoda()('POST', `/sessions/${sid}/open`)).body.occurrence.id as string;
  const codeOf = async (o: string) => new URL((await hoda()('GET', `/occurrences/${o}/qr`)).body.url).searchParams.get('c')!;
  const submit = async (sid: string, sessionOccurrenceId: string, code: string) => (await student(sid)('POST', '/submit-qr', { sessionOccurrenceId, code })).body;

  beforeEach(async () => {
    await t.ctx.sql`truncate occurrences, records, corrections, attempts, sessions cascade`;
    await session(S1, COURSE, ROOM);
  });

  it('opens a class 10 minutes before it starts, once, and closes it at the end', async () => {
    await t.ctx.scheduleCycle(new Date(MONDAY.getTime() - 15 * 60_000));
    expect(await t.ctx.sql`select 1 from occurrences`).toHaveLength(0);
    await t.ctx.scheduleCycle(new Date(MONDAY.getTime() - 9 * 60_000));
    const [o] = await t.ctx.sql`select starts_at, ends_at, method from occurrences`;
    expect(o).toMatchObject({ startsAt: MONDAY, endsAt: new Date('2026-11-02T09:30:00Z'), method: 'qr_code' });
    await t.ctx.scheduleCycle(MONDAY);
    expect(await t.ctx.sql`select 1 from occurrences where closed_at is not null`).toHaveLength(1); // that Monday is over
  });

  it('marks an enrolled student present with the code on the screen, once', async () => {
    const o = await openQr();
    const code = await codeOf(o);
    expect(await submit(OMAR, o, code)).toMatchObject({ accepted: true, course: { code: 'CS101' } });
    expect(await submit(OMAR, o, code)).toEqual({ accepted: false, reason: 'duplicate' });
    expect(await submit(OUTSIDER, o, code)).toEqual({ accepted: false, reason: 'not_enrolled' });
    const { short, svg } = (await hoda()('GET', `/occurrences/${o}/qr`)).body;
    expect(svg).toContain('<svg');
    expect(await submit(SARA, o, short)).toMatchObject({ accepted: true });
    const { body } = await hoda()('GET', `/occurrences/${o}`);
    expect(body).toMatchObject({ enrolled: 2, present: 2 });
    expect(JSON.stringify(body)).not.toContain('qrSecret');
  });

  it('explains every refusal (FR 15.7 to 15.9)', async () => {
    await session(S2, OTHER_COURSE, id(33));
    const [o1, o2] = [await openQr(S1), await openQr(S2)];
    expect(await submit(OMAR, o1, 'WRONG1')).toMatchObject({ reason: 'invalid_code' });
    expect(await submit(OMAR, id(99), 'WRONG1')).toMatchObject({ reason: 'invalid_code' });
    expect(await submit(OMAR, o1, await codeOf(o2))).toMatchObject({ reason: 'wrong_session' });
    const code = await codeOf(o1);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
    // The sign-in token is made and checked with the same clock, so only the code is old.
    expect(await submit(OMAR, o1, code)).toMatchObject({ reason: 'expired_code' });
    vi.restoreAllMocks();
    await hoda()('POST', `/occurrences/${o1}/close`);
    expect((await hoda()('GET', `/occurrences/${o1}/qr`)).status).toBe(409);
    expect(await submit(OMAR, o1, code)).toMatchObject({ reason: 'session_not_open' });
    expect(await t.ctx.sql`select 1 from records`).toHaveLength(0);
  });

  it('recognises faces only in a room with an active attendance camera, and keeps no picture (FR 15.2 to 15.5)', async () => {
    await session(S2, COURSE, CAMERA_ROOM);
    const o = await openQr(S2);
    expect((await hoda()('GET', `/occurrences/${o}`)).body.occurrence.method).toBe('face_recognition');
    await t.ctx.faceCycle();
    const rows = await t.ctx.sql`select student_id, method from records`;
    expect(rows).toEqual([{ studentId: OMAR, method: 'face_recognition' }]); // the visitor matched nobody
    expect(await submit(SARA, o, await codeOf(o))).toMatchObject({ reason: 'camera_room' });
    const { body } = await t.service('GET', '/internal/privacy');
    expect(body.storesFrames).toBe(false);
    expect(body.tables.find((x: { tableName: string }) => x.tableName === 'records').columns.join()).not.toMatch(/image|frame|embedding|signature/);
  });

  it('lets the instructor correct attendance with a written reason, and keeps the history (FR 15.14)', async () => {
    const o = await openQr();
    const fix = (sid: string, body: object) => hoda()('POST', `/occurrences/${o}/students/${sid}/correction`, body);
    expect((await fix(OMAR, { status: 'present', reason: '' })).status).toBe(400);
    expect((await fix(OMAR, { status: 'present', reason: 'His phone was broken' })).body.correction).toMatchObject({ previousStatus: 'absent', updatedStatus: 'present' });
    expect((await fix(OMAR, { status: 'present', reason: 'Once more for luck' })).status).toBe(409);
    expect((await fix(OMAR, { status: 'absent', reason: 'Left after 5 minutes' })).body.correction).toMatchObject({ previousStatus: 'present' });
    expect((await fix(OUTSIDER, { status: 'present', reason: 'Not on my list' })).body.error.code).toBe('not_enrolled');
    const { students: list } = (await hoda()('GET', `/occurrences/${o}`)).body;
    expect(list.find((s: { studentId: string }) => s.studentId === OMAR)).toMatchObject({ status: 'absent', corrections: [{ reason: 'Left after 5 minutes' }, { reason: 'His phone was broken' }] });
  });

  it('keeps instructors to their own classes', async () => {
    const o = await openQr();
    const karim = t.as('instructor', KARIM);
    expect((await karim('POST', `/sessions/${S1}/open`)).status).toBe(403);
    expect((await karim('GET', `/occurrences/${o}`)).status).toBe(403);
    expect((await karim('POST', `/occurrences/${o}/close`)).status).toBe(403);
    expect((await hoda()('POST', `/sessions/${id(98)}/open`)).status).toBe(404);
    expect((await hoda()('GET', `/occurrences/${id(98)}`)).status).toBe(404);
    expect((await hoda()('GET', '/teaching')).body).toMatchObject({ sessions: [{ id: S1 }], occurrences: [{ id: o, present: 0 }] });
  });

  it('shows students their own records and nobody else’s (FR 15.16, 15.17)', async () => {
    const o = await openQr();
    expect((await student(OMAR)('GET', '/now')).body.items).toMatchObject([{ id: o, status: null }]);
    await submit(OMAR, o, await codeOf(o));
    expect((await student(OMAR)('GET', '/now')).body.items).toMatchObject([{ status: 'present' }]);
    expect((await student(OMAR)('GET', '/mine')).body).toMatchObject({ records: [{ courseId: COURSE, status: 'present' }], heldPerCourse: [{ held: 1 }], attempts: [{ accepted: true }] });
    expect((await student(SARA)('GET', `/students/${OMAR}/records`)).status).toBe(403);
    expect((await student(OMAR)('GET', `/students/${OMAR}/records`)).body.records).toHaveLength(1);
    expect((await hoda()('GET', `/students/${OMAR}/records`)).body.records).toHaveLength(1);
    expect((await t.as('instructor', KARIM)('GET', `/students/${OMAR}/records`)).body.records).toHaveLength(0);
    expect((await student(OUTSIDER)('GET', '/now')).body.items).toEqual([]);
    expect((await student(OUTSIDER)('GET', '/mine')).body).toMatchObject({ records: [], heldPerCourse: [] });
  });

  it('gives the timetable headcounts without names (FR 14.7, 14.12)', async () => {
    const o = await openQr();
    await submit(OMAR, o, await codeOf(o));
    await t.ctx.sql`update occurrences set starts_at = now() - interval '1 minute'`;
    const slot = { roomId: ROOM, weekday: 'mon', startMin: 600, endMin: 660 };
    expect((await t.service('POST', '/internal/average-attendance', slot)).body).toEqual({ average: 1, sessions: 1 });
    expect((await t.service('POST', '/internal/average-attendance', { ...slot, weekday: 'tue' })).body).toEqual({ average: null, sessions: 0 });
    expect((await t.service('GET', `/internal/sessions/${S1}/peaks`)).body.items).toMatchObject([{ present: 1, method: 'qr_code' }]);
    expect((await t.service('GET', `/internal/rooms/${ROOM}/history-size`)).body.records).toBe(1);
    const day = new Date();
    const range = { from: new Date(day.getTime() - 2 * 86_400_000).toISOString().slice(0, 10), to: new Date(day.getTime() + 86_400_000).toISOString().slice(0, 10) };
    const { items } = (await t.service('POST', '/internal/occurrence-history', range)).body;
    expect(items).toMatchObject([{ present: 1, adHoc: true }]);
    expect(JSON.stringify(items)).not.toContain(OMAR);
  });

  it('stops opening a class that was removed from the timetable', async () => {
    await t.service('POST', '/internal/sessions', { id: S1, deleted: true });
    await t.ctx.scheduleCycle(MONDAY);
    expect(await t.ctx.sql`select 1 from occurrences`).toHaveLength(0);
    expect((await hoda()('POST', `/sessions/${S1}/open`)).status).toBe(404);
  });

  it('always uses the QR code in a live installation, because there is no real face recognition', async () => {
    process.env.SIMULATE_EXTERNALS = 'false';
    await session(S2, COURSE, CAMERA_ROOM);
    expect((await hoda()('POST', `/sessions/${S2}/open`)).body.occurrence.method).toBe('qr_code');
    process.env.SIMULATE_EXTERNALS = 'true';
  });

  it('marks a check-in after the first 15 minutes as late, and still counts the student as there', async () => {
    const o = await openQr();
    await t.ctx.sql`update occurrences set starts_at = now() - interval '14 minutes' where id = ${o}`;
    expect(await submit(OMAR, o, await codeOf(o))).toMatchObject({ accepted: true, status: 'present' });
    await t.ctx.sql`update occurrences set starts_at = now() - interval '16 minutes' where id = ${o}`;
    expect(await submit(SARA, o, await codeOf(o))).toMatchObject({ accepted: true, status: 'late' });
    expect((await hoda()('GET', `/occurrences/${o}`)).body).toMatchObject({ present: 2, late: 1, lateAfterMinutes: 15 });
    const day = (await t.ctx.sql`select held_on::text as d from occurrences where id = ${o}`)[0]!.d as string;
    expect((await t.service('POST', '/internal/occurrence-history', { from: day, to: day })).body.items[0]).toMatchObject({ present: 2 });
    // The instructor can turn a late mark into present, with a reason.
    const fix = await hoda()('POST', `/occurrences/${o}/students/${SARA}/correction`, { status: 'present', reason: 'Came with a note.' });
    expect(fix.body.correction).toMatchObject({ previousStatus: 'late', updatedStatus: 'present' });
    expect((await t.service('POST', '/internal/attendance/report', { from: day, to: day })).body).toMatchObject({ corrections: 1, classes: [{ present: 2, late: 0 }] });
  });

  it('does not open a class on a date that is called off', async () => {
    const put = (dates: string[]) => t.service('PUT', `/internal/sessions/${S1}/cancellations`, { dates });
    await put(['2026-11-02']);
    await t.ctx.scheduleCycle(MONDAY);
    expect(await t.ctx.sql`select 1 from occurrences`).toHaveLength(0);
    await t.ctx.sql`delete from cancelled_dates`;
    await t.ctx.scheduleCycle(MONDAY);
    expect(await t.ctx.sql`select 1 from occurrences`).toHaveLength(1);
    // Called off today, after it opened: it goes away unless somebody has already checked in.
    await t.ctx.sql`delete from occurrences`;
    const o = await openQr();
    const today = (await t.ctx.sql`select held_on::text as d from occurrences where id = ${o}`)[0]!.d as string;
    await put([today]);
    expect(await t.ctx.sql`select 1 from occurrences`).toHaveLength(0);
    expect((await hoda()('POST', `/sessions/${S1}/open`)).body.error.code).toBe('class_cancelled');
    await put([]);
    const again = await openQr();
    await submit(OMAR, again, await codeOf(again));
    await put([today]);
    expect(await t.ctx.sql`select 1 from occurrences`).toHaveLength(1);
    await put([]);
  });

  it('gives a student their whole history with absences, and an instructor the course report', async () => {
    for (const [i, d] of ['2026-10-05', '2026-10-12', '2026-10-19'].entries()) {
      const [o] = await t.ctx.sql`insert into occurrences (session_id, course_id, room_id, held_on, starts_at, ends_at, method, qr_secret, closed_at)
        values (${S1}, ${COURSE}, ${ROOM}, ${d}, ${`${d}T08:00:00Z`}, ${`${d}T09:30:00Z`}, 'qr_code', 'x', now()) returning id`;
      if (i < 2) await t.ctx.sql`insert into records (occurrence_id, session_id, course_id, student_id, method, status) values (${o!.id as string}, ${S1}, ${COURSE}, ${OMAR}, 'qr_code', ${i ? 'late' : 'present'})`;
    }
    const h = (await student(OMAR)('GET', '/mine/history?pageSize=2')).body;
    expect(h).toMatchObject({ total: 3, counts: { present: 1, late: 1, absent: 1 }, items: [{ status: 'absent', heldOn: '2026-10-19' }, { status: 'late' }] });
    expect((await student(OMAR)('GET', '/mine/history?status=absent')).body.total).toBe(1);
    expect((await student(OMAR)('GET', '/mine/history?to=2026-10-06')).body.total).toBe(1);
    expect((await student(OMAR)('GET', `/mine/history?courseId=${OTHER_COURSE}`)).body.total).toBe(0);
    const r = (await hoda()('GET', `/courses/${COURSE}/report`)).body;
    expect(r).toMatchObject({ enrolled: 2, held: 3 });
    expect(r.students).toMatchObject([{ fullName: 'Sara', absent: 3, percent: 0 }, { fullName: 'Omar', present: 1, late: 1, absent: 1, percent: 66.7 }]);
    expect((await t.as('instructor', KARIM)('GET', `/courses/${COURSE}/report`)).status).toBe(403);
    expect((await student(OMAR)('GET', `/courses/${COURSE}/report`)).status).toBe(403);
  });

  it('gives only the administrator the attendance of the whole campus', async () => {
    for (const [i, ago] of [7, 14].entries()) {
      const [o] = await t.ctx.sql`insert into occurrences (session_id, course_id, room_id, held_on, starts_at, ends_at, method, qr_secret, closed_at)
        values (${S1}, ${COURSE}, ${ROOM}, current_date - ${ago}::int, now() - make_interval(days => ${ago}), now() - make_interval(days => ${ago}) + interval '1 hour', 'qr_code', 'x', now()) returning id`;
      await t.ctx.sql`insert into records (occurrence_id, session_id, course_id, student_id, method, status) values (${o!.id as string}, ${S1}, ${COURSE}, ${OMAR}, 'qr_code', ${i ? 'late' : 'present'})`;
    }
    const all = await t.as('administrator', id(90))('GET', '/overview');
    expect(all.body).toMatchObject({ held: 2, present: 1, late: 1, absent: 2, percent: 50, courses: [{ id: COURSE, held: 2, percent: 50 }] });
    expect(all.body.weeks).toHaveLength(2);
    for (const [role, who] of [['student', OMAR], ['instructor', HODA], ['it_administrator', id(91)], ['facility_manager', id(92)]] as const) expect((await t.as(role, who)('GET', '/overview')).status).toBe(403);
  });
});
