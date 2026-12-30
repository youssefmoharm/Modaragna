/** Single dates called off, the calendar, what-if, room permission, change history and the watch, over a real database. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';
import { addDays, weekdayOf } from '../src/forecast.js';
import { campusToday } from '../src/requests.js';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [DBS, NET, HODA, KARIM, TA, S1, S2, E101, E201, LAB, ADMIN, ENG, SCI, DEPT] = [1, 2, 11, 12, 13, 14, 15, 21, 22, 23, 100, 31, 32, 41].map(id) as [string, string, string, string, string, string, string, string, string, string, string, string, string, string];
const room = (rid: string, name: string, over: object = {}) => ({
  id: rid, name, nameAr: null, kind: 'classroom', capacity: 40, status: 'available', restricted: false, buildingId: ENG, buildingCode: 'ENG', buildingName: 'Engineering',
  effectiveDepartmentId: DEPT, hasAttendanceCamera: false, equipment: [], ...over,
});

describe.skipIf(!hasDb)('Timetable by date', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const rooms = [room(E101, 'E101'), room(E201, 'S201', { buildingId: SCI, buildingCode: 'SCI', capacity: 60 }), room(LAB, 'Lab', { kind: 'laboratory', restricted: true })];
  let mayUse = false;
  let history: object[] = [];
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/spaces': () => ({ items: rooms }),
      '/internal/lab-access/may-use': () => ({ allowed: mayUse }),
      '/internal/occurrence-history': () => ({ items: history }),
      '/internal/average-attendance': { average: null, sessions: 0 },
      '/internal/courses/lookup': { items: [{ id: DBS, code: 'DBS', title: 'Databases', titleAr: null, term: 'Fall', enrolled: 2 }, { id: NET, code: 'NET', title: 'Networks', titleAr: null, term: 'Spring', enrolled: 1 }] },
      '/internal/courses/': (p: string) => {
        const c = p.split('/').at(-1);
        return { course: { id: c, code: c === DBS ? 'DBS' : 'NET', title: 'Course', titleAr: null }, instructorIds: [c === DBS ? HODA : KARIM], assistantIds: [TA], students: c === DBS ? [{ id: S1 }, { id: S2 }] : [{ id: S1 }] };
      },
      '/internal/users/lookup': { items: [{ id: HODA, fullName: 'Hoda', fullNameAr: null, departmentId: DEPT }, { id: KARIM, fullName: 'Karim', fullNameAr: null, departmentId: null }, { id: ADMIN, fullName: 'Mariam', fullNameAr: null }] },
      '/internal/users/': (p: string) => (p.endsWith('/courses') ? (p.includes(S2) ? { teaching: [], studying: [DBS], assisting: [] } : { teaching: [NET], studying: [], assisting: [] }) : { user: { id: p.split('/')[3], departmentId: DEPT } }),
      '/internal/': { ok: true },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  const admin = () => t.as('administrator', ADMIN);
  const notices = (key: string) => t.peers.calls.filter((c) => c.path === '/internal/notify' && (c.body as { titleKey: string }).titleKey === key).map((c) => c.body as { userIds: string[]; params: Record<string, string> });
  const events = async (type: string) => {
    await t.ctx.outbox.flush();
    return t.peers.calls.filter((c) => c.path === '/internal/events' && (c.body as { type: string }).type === type).map((c) => c.body as { key: string; phase?: string; params: Record<string, unknown>; value?: number });
  };
  const day = addDays(campusToday(), 2);
  const weekday = weekdayOf(day);
  const body = { courseId: DBS, instructorId: HODA, roomId: E101, weekday, startTime: '10:00', endTime: '11:30' };
  let dbs: string;
  let net: string;

  it('tells the instructor, the assistants and the students about a new class', async () => {
    dbs = (await admin()('POST', '/sessions', body)).body.session.id;
    net = (await admin()('POST', '/sessions', { ...body, courseId: NET, instructorId: KARIM, startTime: '12:00', endTime: '13:00' })).body.session.id;
    expect(new Set(notices('timetable_new.title')[0]!.userIds)).toEqual(new Set([HODA, TA, S1, S2]));
  });

  it('refuses a room that is out of use and a restricted laboratory the instructor may not use', async () => {
    rooms[1]!.status = 'unavailable';
    const late = { ...body, startTime: '16:00', endTime: '17:00' };
    expect((await admin()('POST', '/sessions', { ...late, roomId: E201 })).body.error.code).toBe('room_unavailable');
    rooms[1]!.status = 'available';
    expect((await admin()('POST', '/sessions', { ...late, roomId: LAB })).body.error.code).toBe('room_not_permitted');
    mayUse = true;
    const ok = await admin()('POST', '/sessions', { ...late, roomId: LAB });
    expect(ok.status).toBe(201);
    expect((await admin()('DELETE', `/sessions/${ok.body.session.id}`)).status).toBe(200);
    expect(notices('timetable_removed.title')).toHaveLength(1);
    mayUse = false;
  });

  it('refuses a class in a building that is closed then, and offers no closed room', async () => {
    const hours = (days: string[] | null, from: number | null, to: number | null) => Object.assign(rooms[1]!, { buildingOpenDays: days, buildingOpenMin: from, buildingCloseMin: to });
    const add = (startTime: string, endTime: string) => admin()('POST', '/sessions', { ...body, roomId: E201, startTime, endTime });
    hours([weekday], 480, 1020);
    expect((await add('16:30', '17:30')).body.error.code).toBe('building_closed');
    hours([weekdayOf(addDays(day, 1))], 480, 1020);
    expect((await add('15:00', '16:00')).body.error.code).toBe('building_closed');
    hours([weekday], 480, 1020);
    const ok = await add('16:00', '17:00');
    expect(ok.status).toBe(201);
    expect((await admin()('DELETE', `/sessions/${ok.body.session.id}`)).status).toBe(200);
    // E101 is taken at 10:00 and the other building opens later, so nothing is offered.
    hours([weekday], 780, 1020);
    const clash = await admin()('POST', '/sessions', { ...body, courseId: NET, instructorId: KARIM });
    expect(clash.status).toBe(409);
    expect(JSON.stringify(clash.body)).not.toContain(E201);
    hours(null, null, null);
    // The figures checked further down count the other tests' changes only.
    await t.ctx.sql`delete from changes where session_id = ${ok.body.session.id as string}`;
    t.peers.calls.length = 0;
  });

  it('filters by building, department, term, day and course', async () => {
    const n = async (q: string) => (await admin()('GET', `/sessions?${q}`)).body.items.length as number;
    expect(await n(`buildingId=${ENG}`)).toBe(2);
    expect(await n(`buildingId=${SCI}`)).toBe(0);
    expect(await n(`departmentId=${DEPT}`)).toBe(1);
    expect(await n('term=Spring')).toBe(1);
    expect(await n(`courseId=${DBS}&weekday=${weekday}`)).toBe(1);
    // A student sees only their own classes, whatever filter they send.
    expect((await t.as('student', S2)('GET', `/sessions?courseId=${NET}`)).body.items).toEqual([]);
  });

  it('calls off one date: only its own instructor or the administrator, with a reason, once', async () => {
    const url = `/sessions/${dbs}/cancellations`;
    expect((await t.as('instructor', KARIM)('POST', url, { date: day, reason: 'I am travelling.' })).status).toBe(403);
    expect((await t.as('student', S2)('POST', url, { date: day, reason: 'I am travelling.' })).status).toBe(403);
    const hoda = t.as('instructor', HODA);
    expect((await hoda('POST', url, { date: day, reason: '' })).status).toBe(400);
    expect((await hoda('POST', url, { date: addDays(day, 1), reason: 'Wrong day chosen.' })).body.error.code).toBe('wrong_weekday');
    expect((await hoda('POST', url, { date: addDays(day, -7), reason: 'Last week already.' })).body.error.code).toBe('date_in_past');
    expect((await hoda('POST', url, { date: day, reason: 'I am travelling.' })).status).toBe(201);
    expect((await hoda('POST', url, { date: day, reason: 'I am travelling.' })).body.error.code).toBe('already_cancelled');
    // Everyone but the person who did it is told, and Attendance learns the date.
    expect(new Set(notices('timetable_cancelled.title')[0]!.userIds)).toEqual(new Set([TA, S1, S2]));
    expect(t.peers.calls.filter((c) => c.path.endsWith('/cancellations')).at(-1)!.body).toEqual({ dates: [day] });
    expect(await events('timetable.session_cancelled')).toMatchObject([{ key: `${dbs}:${day}`, params: { reason: 'I am travelling.', course: 'DBS' } }]);
  });

  it('shows the calendar by date with the cancelled class marked', async () => {
    const cal = (await admin()('GET', `/calendar?from=${day}&to=${addDays(day, 7)}`)).body;
    const mine = cal.items.filter((x: { id: string }) => x.id === dbs);
    expect(mine.map((x: { date: string; cancelled: unknown }) => [x.date, x.cancelled])).toEqual([[day, { reason: 'I am travelling.' }], [addDays(day, 7), null]]);
    expect((await t.as('student', S2)('GET', `/calendar?from=${day}&to=${day}`)).body.items.map((x: { id: string }) => x.id)).toEqual([dbs]);
    expect((await admin()('GET', '/calendar?from=2026-01-01&to=2026-06-01')).status).toBe(400);
  });

  it('frees the room on the cancelled date, and does not bring the class back over a booking', async () => {
    const [rq] = await t.ctx.sql`
      insert into room_requests (requester_id, requester_role, kind, course_id, on_date, weekday, start_min, end_min, expected_size, room_kind, equipment, reason_category, purpose, emergency, reason, priority, priority_detail)
      values (${KARIM}, 'instructor', 'one_off', ${NET}, ${day}, ${weekday}, 600, 660, 10, 'any', '{}', 'other', 'lecture', false, 'Make-up class.', 1, '{}') returning id`;
    const book = (d: string) => t.ctx.sql`insert into bookings (room_id, request_id, course_id, on_date, start_min, end_min, created_by) values (${E101}, ${rq!.id as string}, ${NET}, ${d}, 600, 660, ${ADMIN})`;
    await expect(book(addDays(day, 7))).rejects.toMatchObject({ code: '23P01' });
    await book(day);
    const undo = `/sessions/${dbs}/cancellations/${day}`;
    expect((await admin()('DELETE', undo)).body.error.code).toBe('room_taken');
    const cal = (await admin()('GET', `/calendar?from=${day}&to=${day}&roomId=${E101}`)).body.items;
    expect(cal.map((x: { kind: string; startTime: string }) => `${x.kind} ${x.startTime}`).sort()).toEqual(['booking 10:00', 'class 10:00', 'class 12:00']);
    await t.ctx.sql`delete from bookings`;
    expect((await admin()('DELETE', undo)).status).toBe(200);
    expect((await admin()('DELETE', undo)).body.error.code).toBe('not_cancelled');
    expect(notices('timetable_restored.title')).toHaveLength(1);
  });

  it('shows what a move would touch before it is made, then applies it once', async () => {
    const sim = await admin()('POST', '/simulations', { sessionId: dbs, roomId: E101, weekday, startTime: '12:30', endTime: '14:00' });
    expect(sim.body.simulation).toMatchObject({
      canApply: false, problem: null, affected: { students: 2, assistants: 1, instructor: { fullName: 'Hoda' } },
      clashes: [{ kind: 'room', course: 'NET' }], studentClashes: [{ course: 'NET', students: 1 }], alternatives: [{ id: E201 }],
    });
    expect(sim.body.simulation.resulting.map((x: { course: string; moved: boolean }) => [x.course, x.moved])).toEqual([['NET', false], ['DBS', true]]);
    const good = (await admin()('POST', '/simulations', { sessionId: dbs, roomId: E201, weekday, startTime: '10:00', endTime: '11:30' })).body.simulation;
    expect(good).toMatchObject({ canApply: true, clashes: [], studentClashes: [] });
    const twice = await Promise.all([1, 2].map(() => admin()('POST', `/simulations/${good.id}/apply`)));
    expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await events('timetable.session_changed')).toMatchObject([{ key: dbs, params: { room: 'SCI S201' } }]);
    expect(notices('timetable_change.title')[0]!.userIds).toContain(TA);
  });

  it('keeps who changed what, from and to', async () => {
    const h = (await admin()('GET', `/changes?sessionId=${dbs}`)).body;
    expect(h.items.map((x: { source: string }) => x.source)).toEqual(['simulation', 'restore', 'cancel', 'create']);
    expect(h.items[0]).toMatchObject({ changedBy: { fullName: 'Mariam' }, before: { room: { name: 'E101' } }, after: { room: { name: 'S201' } } });
    expect((await t.as('instructor', HODA)('GET', '/changes')).status).toBe(403);
  });

  it('reports a room that goes out of use once, and clears it when it is back', async () => {
    rooms[0]!.status = 'unavailable';
    (rooms[0] as { unavailableReason?: string }).unavailableReason = 'Ceiling repair';
    await t.ctx.watch();
    await t.ctx.watch();
    expect(await events('timetable.room_unavailable')).toMatchObject([{ key: E101, params: { count: 1, course: 'NET', reason: 'Ceiling repair' } }]);
    // Its class can still be retimed there; a class cannot be moved into it.
    expect((await admin()('PATCH', `/sessions/${net}`, { ...body, courseId: NET, instructorId: KARIM, startTime: '13:00', endTime: '14:00' })).status).toBe(200);
    expect((await admin()('PATCH', `/sessions/${dbs}`, body)).body.error.code).toBe('room_unavailable');
    rooms[0]!.status = 'available';
    await t.ctx.watch();
    expect((await events('timetable.room_unavailable')).at(-1)).toMatchObject({ key: E101, phase: 'cleared' });
  });

  it('reports a class with more people than seats until it has a room that fits', async () => {
    history = [{ sessionId: net, roomId: E101, heldOn: campusToday(), adHoc: false, present: 47 }];
    await t.ctx.watch();
    expect(await events('timetable.over_capacity')).toMatchObject([{ key: net, params: { present: 47, capacity: 40, course: 'NET' } }]);
    rooms[0]!.capacity = 50;
    await t.ctx.watch();
    expect((await events('timetable.over_capacity')).at(-1)).toMatchObject({ phase: 'cleared' });
  });

  it('answers other services: is the room needed soon, and the figures for the reports', async () => {
    expect((await t.service('GET', `/internal/rooms/${LAB}/next-day`)).body).toEqual({ booked: false });
    const at = addDays(campusToday(), 1);
    await t.ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min) values (${NET}, ${KARIM}, ${LAB}, ${weekdayOf(at)}, 0, 60)`;
    expect((await t.service('GET', `/internal/rooms/${LAB}/next-day`)).body).toEqual({ booked: true });
    const r = await t.service('POST', '/internal/timetable/report', { from: campusToday(), to: addDays(campusToday(), 6) });
    expect(r.body.totals).toMatchObject({ classes: 3, meetings: 3, moved: 2, added: 3, removed: 1 });
    expect(r.body.byInstructor.map((x: { fullName: string; classes: number }) => [x.fullName, x.classes])).toEqual(expect.arrayContaining([['Hoda', 1], ['Karim', 2]]));
    expect(r.body.rooms).toHaveLength(3);
    expect((await admin()('GET', `/internal/rooms/${LAB}/next-day`)).status).toBe(401);
  });
});
