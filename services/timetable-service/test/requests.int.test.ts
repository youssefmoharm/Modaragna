/**
 * Room requests over a real Postgres database, with the other services faked.
 * Covers the request scenarios of the smart campus brief. Skipped when no test database is configured.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();

const U = {
  ins1: '00000000-0000-4000-8000-0000000000a1', // CSE, teaches C1
  ins2: '00000000-0000-4000-8000-0000000000a2', // CSE, teaches C2
  ins3: '00000000-0000-4000-8000-0000000000a3', // SCI, teaches C3
  ta: '00000000-0000-4000-8000-0000000000a4', // assists C1
  admin: '00000000-0000-4000-8000-0000000000a5',
  student: '00000000-0000-4000-8000-0000000000a6',
};
const C = { c1: '00000000-0000-4000-8000-0000000000c1', c2: '00000000-0000-4000-8000-0000000000c2', c3: '00000000-0000-4000-8000-0000000000c3' };
const R = {
  small: '00000000-0000-4000-8000-0000000000e1',
  big: '00000000-0000-4000-8000-0000000000e2',
  hall: '00000000-0000-4000-8000-0000000000e3',
  labCse: '00000000-0000-4000-8000-0000000000e4',
  labSci: '00000000-0000-4000-8000-0000000000e5',
};
const room = (id: string, name: string, kind: string, capacity: number, over: Record<string, unknown> = {}) => ({
  id, name, nameAr: null, kind, capacity, status: 'available', restricted: false, buildingId: 'b-eng', buildingCode: 'ENG',
  buildingName: 'Engineering', effectiveDepartmentId: 'd-cse', equipment: [], ...over,
});
const rooms = [
  room(R.small, 'E101', 'classroom', 30),
  room(R.big, 'E201', 'classroom', 80, { equipment: [{ code: 'projector', quantity: 1 }] }),
  room(R.hall, 'S120', 'classroom', 120, { buildingId: 'b-sci', buildingCode: 'SCI', effectiveDepartmentId: 'd-sci' }),
  room(R.labCse, 'Networks Lab', 'laboratory', 30, { restricted: true }),
  room(R.labSci, 'Chem Lab', 'laboratory', 30, { restricted: true, buildingId: 'b-sci', buildingCode: 'SCI', effectiveDepartmentId: 'd-sci' }),
];
const dept: Record<string, string | null> = { [U.ins1]: 'd-cse', [U.ins2]: 'd-cse', [U.ins3]: 'd-sci', [U.ta]: 'd-cse', [U.admin]: null };
const courses: Record<string, { teaching: string[]; studying: string[]; assisting: string[] }> = {
  [U.ins1]: { teaching: [C.c1], studying: [], assisting: [] },
  [U.ins2]: { teaching: [C.c2], studying: [], assisting: [] },
  [U.ins3]: { teaching: [C.c3], studying: [], assisting: [] },
  [U.ta]: { teaching: [], studying: [], assisting: [C.c1] },
};

describe.skipIf(!hasDb)('Room requests with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  let s1: string;
  let future: string;

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/notify': { ok: true },
      '/internal/sessions': { ok: true },
      '/internal/spaces': () => ({ items: rooms }),
      '/internal/users/lookup': { items: Object.keys(dept).map((id) => ({ id, fullName: `User ${id.slice(-2)}`, fullNameAr: null })) },
      '/internal/users/': (path: string) => {
        const id = path.split('/')[3]!;
        if (path.endsWith('/courses')) return courses[id] ?? { teaching: [], studying: [], assisting: [] };
        return { user: { id, fullName: `User ${id.slice(-2)}`, role: 'instructor', departmentId: dept[id] ?? null } };
      },
      '/internal/courses/lookup': { items: Object.values(C).map((id, i) => ({ id, code: `CRS${i + 1}`, title: `Course ${i + 1}`, titleAr: null, enrolled: 40 })) },
      '/internal/courses/': (path: string) => ({ course: { id: path.split('/')[3], code: 'CRS', title: 'Course', titleAr: null }, instructorIds: [U.ins1], students: [] }),
    });
    for (const name of ['USER', 'CAMPUS', 'NOTIFICATION', 'ATTENDANCE']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp({ jobs: false });
    await resetSchema(ctx.sql);
    t.ins1 = await keys.sign(U.ins1, 'instructor');
    t.ins2 = await keys.sign(U.ins2, 'instructor');
    t.ins3 = await keys.sign(U.ins3, 'instructor');
    t.ta = await keys.sign(U.ta, 'teaching_assistant');
    t.admin = await keys.sign(U.admin, 'administrator');
    t.student = await keys.sign(U.student, 'student');
    const [row] = await ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min)
      values (${C.c1}, ${U.ins1}, ${R.small}, 'sun', 600, 690) returning id`;
    s1 = String(row!.id);
    await ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min) values (${C.c2}, ${U.ins2}, ${R.hall}, 'mon', 600, 690)`;
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + 30);
    future = d.toISOString().slice(0, 10);
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });

  const as = (token: string) => ({ cookie: `mod_at=${token}` });
  const post = (url: string, token: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: as(token), payload });
  const get = (url: string, token: string) => ctx.app.inject({ method: 'GET', url, headers: as(token) });
  const oneOff = (over: Record<string, unknown> = {}) => ({
    kind: 'one_off', courseId: C.c1, date: future, startTime: '14:00', endTime: '15:00', expectedSize: 60, roomKind: 'classroom',
    reasonCategory: 'specific_room', purpose: 'lecture', reason: 'Guest lecture with a visiting class.', ...over,
  });
  const denied = () => peers.calls.filter((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'access_denied');

  it('an instructor asks for a larger classroom; it is scored, explained and approved into the timetable', async () => {
    const res = await post('/requests', t.ins1!, {
      kind: 'permanent', sessionId: s1, courseId: C.c1, startTime: '10:00', endTime: '11:30', expectedSize: 50, roomKind: 'classroom',
      reasonCategory: 'too_small', purpose: 'lecture', reason: 'Fifty students enrolled; the room seats thirty.',
    });
    expect(res.statusCode).toBe(201);
    const { request, recommendations } = res.json();
    expect(request).toMatchObject({ status: 'pending', currentRoom: { id: R.small }, expectedSize: 50 });
    const parts = request.priorityDetail.parts as { factor: string; points: number }[];
    expect(parts.find((p) => p.factor === 'capacity')!.points).toBe(25); // 50 people in 30 seats
    expect(parts.find((p) => p.factor === 'academic')!.points).toBe(8);
    expect(request.priority).toBe(parts.reduce((a, p) => a + p.points, 0));
    // The just-big-enough room comes first; the restricted labs and the current room are left out.
    expect(recommendations.items[0]).toMatchObject({ roomId: R.big });
    expect(recommendations.excluded).toMatchObject({ current_room: 1, wrong_kind: 2 });
    expect(peers.calls.some((c) => c.path === '/internal/notify' && (c.body as { roles?: string[] }).roles?.includes('administrator'))).toBe(true);

    const ok = await post(`/requests/${request.id}/decision`, t.admin!, { decision: 'approve', roomId: R.big });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().request).toMatchObject({ status: 'approved', assignedRoom: { id: R.big } });
    const [s] = await ctx.sql`select room_id from sessions where id = ${s1}`;
    expect(s!.roomId).toBe(R.big);
    expect(peers.calls.some((c) => c.path === '/internal/notify' && (c.body as { titleKey: string }).titleKey === 'room_request_approved.title')).toBe(true);
    const again = await post(`/requests/${request.id}/decision`, t.admin!, { decision: 'approve', roomId: R.big });
    expect(again.json().error.code).toBe('already_decided');
  });

  it('two instructors ask for the same room at the same time: one is booked, the other is offered alternatives', async () => {
    const a = (await post('/requests', t.ins1!, oneOff({ requestedRoomId: R.hall }))).json().request;
    const b = (await post('/requests', t.ins2!, oneOff({ courseId: C.c2, requestedRoomId: R.hall }))).json().request;
    expect(a.date).toBe(future);
    const [ra, rb] = await Promise.all([
      post(`/requests/${a.id}/decision`, t.admin!, { decision: 'approve', roomId: R.hall }),
      post(`/requests/${b.id}/decision`, t.admin!, { decision: 'approve', roomId: R.hall }),
    ]);
    const codes = [ra.statusCode, rb.statusCode].sort();
    expect(codes).toEqual([200, 409]);
    const lost = ra.statusCode === 409 ? ra : rb;
    expect(lost.json().error.code).toBe('room_taken');
    expect(lost.json().error.details.alternatives.map((x: { roomId: string }) => x.roomId)).toContain(R.big);
    const [n] = await ctx.sql`select count(*)::int as n from bookings where room_id = ${R.hall} and on_date = ${future}`;
    expect(n!.n).toBe(1);
    // The refusal is kept for the repeated-conflict alert.
    const [logged] = await ctx.sql`select count(*)::int as n from booking_conflicts where room_id = ${R.hall} and request_id = ${lost === ra ? a.id : b.id}`;
    expect(logged!.n).toBe(1);
    const [still] = await ctx.sql`select status from room_requests where id = ${lost === ra ? a.id : b.id}`;
    expect(still!.status).toBe('pending');
  });

  it('the database itself refuses a booking on top of a weekly class, and a class moved onto a booking', async () => {
    // S120 hosts a weekly class on Mondays 10:00–11:30.
    const d = new Date(`${future}T00:00:00Z`);
    while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
    const monday = d.toISOString().slice(0, 10);
    const [req] = await ctx.sql`select id from room_requests limit 1`;
    await expect(ctx.sql`insert into bookings (room_id, request_id, course_id, on_date, start_min, end_min, created_by)
      values (${R.hall}, ${req!.id as string}, ${C.c1}, ${monday}, 630, 700, ${U.admin})`).rejects.toThrow(/weekly class/);
    // The hall is booked on `future` 14:00–15:00; a weekly class there at that time on that weekday is refused.
    const wd = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${future}T00:00:00Z`).getUTCDay()]!;
    await expect(ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min)
      values (${C.c3}, ${U.ins3}, ${R.hall}, ${wd}, 840, 900)`).rejects.toThrow(/booking/);
  });

  it('a teaching assistant cannot ask for a restricted laboratory, and the attempt is recorded', async () => {
    const before = denied().length;
    const res = await post('/requests', t.ta!, oneOff({ roomKind: 'laboratory', requestedRoomId: R.labCse, expectedSize: 20 }));
    expect(res.statusCode).toBe(403);
    expect(denied().length).toBeGreaterThan(before);
    // A classroom for the course they assist is fine.
    expect((await post('/requests', t.ta!, oneOff({ expectedSize: 25 }))).statusCode).toBe(201);
  });

  it('an instructor cannot get a restricted laboratory of another department, but can get their own', async () => {
    const other = await post('/requests', t.ins1!, oneOff({ roomKind: 'laboratory', requestedRoomId: R.labSci, expectedSize: 20, purpose: 'lab' }));
    expect(other.statusCode).toBe(403);
    const own = await post('/requests', t.ins1!, oneOff({ roomKind: 'laboratory', requestedRoomId: R.labCse, expectedSize: 20, purpose: 'lab' }));
    expect(own.statusCode).toBe(201);
    // Nor can anyone ask for a room for a course that is not theirs.
    expect((await post('/requests', t.ins3!, oneOff())).statusCode).toBe(403);
  });

  it('serves equal scores first come, first served, then by sequence number', async () => {
    const x = (await post('/requests', t.ins2!, oneOff({ courseId: C.c2, startTime: '16:00', endTime: '17:00' }))).json().request;
    const y = (await post('/requests', t.ins2!, oneOff({ courseId: C.c2, startTime: '17:00', endTime: '18:00' }))).json().request;
    expect(x.priority).toBe(y.priority);
    // Same second of submission: the sequence number decides, and it never repeats.
    await ctx.sql`update room_requests set created_at = '2026-01-01T10:00:00Z' where id in ${ctx.sql([x.id, y.id])}`;
    const queue = (await get('/requests?status=pending', t.admin!)).json().items as { id: string; priority: number; seq: number }[];
    const same = queue.filter((r) => r.priority === x.priority).map((r) => r.id);
    expect(same.indexOf(x.id)).toBeLessThan(same.indexOf(y.id));
    expect(x.seq).toBeLessThan(y.seq);
    // Whole queue is in score order.
    expect(queue.map((r) => r.priority)).toEqual([...queue.map((r) => r.priority)].sort((a, b) => b - a));
  });

  it('refuses a room that became unavailable after the request, and suggests others', async () => {
    const r = (await post('/requests', t.ins1!, oneOff({ startTime: '08:00', endTime: '09:00', requestedRoomId: R.big }))).json().request;
    rooms.find((x) => x.id === R.big)!.status = 'unavailable';
    try {
      const res = await post(`/requests/${r.id}/decision`, t.admin!, { decision: 'approve', roomId: R.big });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('room_unavailable');
      const alts = res.json().error.details.alternatives as { roomId: string; reasons: { code: string }[] }[];
      expect(alts.map((a) => a.roomId)).toEqual([R.hall]);
      expect(alts[0]!.reasons.map((x) => x.code)).toContain('fit');
    } finally {
      rooms.find((x) => x.id === R.big)!.status = 'available';
    }
  });

  it('the administrator offers another room, and the requester accepts it', async () => {
    const r = (await post('/requests', t.ins1!, oneOff({ startTime: '12:00', endTime: '13:00', expectedSize: 25 }))).json().request;
    const offer = await post(`/requests/${r.id}/decision`, t.admin!, { decision: 'offer_alternative', roomId: R.small, note: 'E101 is closer.' });
    expect(offer.json().request).toMatchObject({ status: 'alternative_offered', offeredRoom: { id: R.small } });
    // Someone else cannot accept it for them.
    expect((await post(`/requests/${r.id}/accept`, t.ins2!, {})).statusCode).toBe(403);
    const ok = await post(`/requests/${r.id}/accept`, t.ins1!, {});
    expect(ok.statusCode).toBe(200);
    expect(ok.json().request).toMatchObject({ status: 'approved', assignedRoom: { id: R.small } });
    const [b] = await ctx.sql`select room_id from bookings where request_id = ${r.id}`;
    expect(b!.roomId).toBe(R.small);
  });

  it('needs a reason to reject, and lets the requester withdraw an open request', async () => {
    const r = (await post('/requests', t.ins1!, oneOff({ startTime: '18:00', endTime: '19:00' }))).json().request;
    expect((await post(`/requests/${r.id}/decision`, t.admin!, { decision: 'reject', note: '' })).statusCode).toBe(400);
    const no = await post(`/requests/${r.id}/decision`, t.admin!, { decision: 'reject', note: 'Exams week, no bookings.' });
    expect(no.json().request).toMatchObject({ status: 'rejected', decisionNote: 'Exams week, no bookings.' });
    const r2 = (await post('/requests', t.ins1!, oneOff({ startTime: '19:00', endTime: '20:00' }))).json().request;
    expect((await post(`/requests/${r2.id}/cancel`, t.ins1!, {})).json().request.status).toBe('cancelled');
    expect((await post(`/requests/${r2.id}/cancel`, t.ins1!, {})).statusCode).toBe(409);
  });

  it('keeps requests and decisions to the people allowed to see and make them', async () => {
    expect((await post('/requests', t.student!, oneOff())).statusCode).toBe(403);
    const mine = (await post('/requests', t.ins1!, oneOff({ startTime: '20:00', endTime: '21:00' }))).json().request;
    expect((await post(`/requests/${mine.id}/decision`, t.ins1!, { decision: 'approve', roomId: R.big })).statusCode).toBe(403);
    expect((await get(`/requests/${mine.id}`, t.ins2!)).statusCode).toBe(403);
    const own = (await get('/requests', t.ins2!)).json().items as { requester: { id: string } }[];
    expect(own.every((r) => r.requester.id === U.ins2)).toBe(true);
    // A one-off date in the past is refused.
    expect((await post('/requests', t.ins1!, oneOff({ date: '2020-01-01' }))).json().error.code).toBe('date_in_past');
  });
});
