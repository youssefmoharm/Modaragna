/** NFR 18: the timetable refuses every clash. More than 20 deliberate attempts, over a real Postgres database. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [DBS, NET, HODA, KARIM, E101, E201, CAFE, ADMIN] = [id(1), id(2), id(11), id(12), id(21), id(22), id(23), id(100)];
const room = (rid: string, name: string, kind = 'classroom') => ({ id: rid, name, nameAr: null, kind, capacity: 40, buildingCode: 'ENG', buildingName: 'Engineering', hasAttendanceCamera: false });

describe.skipIf(!hasDb)('Timetable clashes', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/spaces': { items: [room(E101, 'E101'), room(E201, 'E201'), room(CAFE, 'Cafe', 'shared_area')] },
      '/internal/courses/lookup': { items: [] },
      '/internal/courses/': (p: string) => ({ course: { id: p.split('/').at(-1), code: p.includes(DBS) ? 'DBS' : 'NET', title: 'Course', titleAr: null }, instructorIds: [HODA, KARIM], students: [] }),
      '/internal/users/lookup': { items: [] },
      '/internal/sessions': { ok: true },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  const admin = () => t.as('administrator', ADMIN);
  const add = (startTime: string, endTime: string, over: object = {}) => admin()('POST', '/sessions', { courseId: NET, instructorId: KARIM, roomId: E101, weekday: 'mon', startTime, endTime, ...over });
  const count = async () => Number((await t.ctx.sql`select count(*) as n from sessions`)[0]!.n);
  let first: string;

  // Hoda teaches Databases in E101 on Monday from 10:00 to 11:30. Everything below overlaps it.
  const overlaps: [string, string][] = [
    ['10:00', '11:30'], ['10:00', '11:00'], ['10:30', '11:30'], ['10:15', '11:15'], ['09:00', '12:00'],
    ['09:00', '10:15'], ['09:30', '10:30'], ['11:00', '12:30'], ['11:15', '13:00'], ['08:00', '11:30'], ['10:00', '14:00'],
  ];

  it('accepts the first class', async () => {
    const r = await add('10:00', '11:30', { courseId: DBS, instructorId: HODA });
    expect(r.status).toBe(201);
    first = r.body.session?.id ?? (await t.ctx.sql`select id from sessions`)[0]!.id;
  });

  it.each(overlaps)('refuses the same room from %s to %s, and names the course in it', async (from, to) => {
    const r = await add(from, to);
    expect(r).toMatchObject({ status: 409, body: { error: { code: 'room_clash' } } });
    expect(r.body.error.message).toContain('DBS');
    expect(await count()).toBe(1);
  });

  it.each(overlaps)('refuses the same instructor in another room from %s to %s', async (from, to) => {
    expect(await add(from, to, { roomId: E201, instructorId: HODA })).toMatchObject({ status: 409, body: { error: { code: 'instructor_clash' } } });
    expect(await count()).toBe(1);
  });

  it('accepts classes that only touch, are on another day, or share neither room nor instructor', async () => {
    const made = [await add('08:30', '10:00'), await add('11:30', '13:00'), await add('10:00', '11:30', { weekday: 'tue' }), await add('10:00', '11:30', { roomId: E201 })];
    expect(made.map((r) => r.status)).toEqual([201, 201, 201, 201]);
  });

  it('refuses to move a class onto another one, and leaves it where it was', async () => {
    const [other] = await t.ctx.sql`select id from sessions where weekday = 'tue'`;
    const r = await admin()('PATCH', `/sessions/${other!.id}`, { courseId: NET, instructorId: KARIM, roomId: E101, weekday: 'mon', startTime: '10:30', endTime: '11:00' });
    expect(r.status).toBe(409);
    expect((await t.ctx.sql`select weekday, start_min from sessions where id = ${other!.id as string}`)[0]).toEqual({ weekday: 'tue', startMin: 600 });
    expect((await t.ctx.sql`select 1 from sessions where id = ${first}`)).toHaveLength(1);
  });

  it('lets only one of 10 administrators win the same free slot at the same moment', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => add('15:00', '16:00', { weekday: 'thu' })));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.status === 409)).toHaveLength(9);
  });

  it('refuses a shared area, an unknown course or room, and a class that ends before it starts', async () => {
    expect((await add('12:00', '13:00', { weekday: 'wed', roomId: CAFE })).body.error.code).toBe('not_teaching_room');
    expect((await add('12:00', '13:00', { weekday: 'wed', roomId: id(99) })).body.error.code).toBe('unknown_room');
    expect((await add('12:00', '13:00', { weekday: 'wed', instructorId: id(98) })).body.error.code).toBe('instructor_not_assigned');
    expect((await add('13:00', '12:00', { weekday: 'wed' })).status).toBe(400);
  });
});
