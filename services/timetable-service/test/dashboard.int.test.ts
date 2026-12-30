/**
 * The operations dashboard over a real database, with campus, user, attendance and occupancy faked.
 * Each figure is checked against the records the test put in.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';
import { campusToday } from '../src/requests.js';

const hasDb = useTestDatabase();
const D = { cse: '00000000-0000-4000-8000-0000000000d1', sci: '00000000-0000-4000-8000-0000000000d2' };
const B = { eng: '00000000-0000-4000-8000-0000000000b1', sci: '00000000-0000-4000-8000-0000000000b2' };
const U = { hana: '00000000-0000-4000-8000-0000000000a1', omar: '00000000-0000-4000-8000-0000000000a2', ta: '00000000-0000-4000-8000-0000000000a3' };
const R = { e101: '00000000-0000-4000-8000-0000000000e1', lab: '00000000-0000-4000-8000-0000000000e2', s120: '00000000-0000-4000-8000-0000000000e3', l301: '00000000-0000-4000-8000-0000000000e4' };
const C = '00000000-0000-4000-8000-0000000000c1';
const room = (id: string, name: string, kind: string, capacity: number, over: Record<string, unknown> = {}) => ({
  id, name, nameAr: null, kind, capacity, status: 'available', restricted: false, buildingId: B.eng, buildingCode: 'ENG',
  buildingName: 'Engineering', effectiveDepartmentId: D.cse, equipment: [], ...over,
});
const today = campusToday();

describe.skipIf(!hasDb)('Operations dashboard with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  let s1 = '';

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/spaces': {
        items: [
          room(R.e101, 'E101', 'classroom', 40),
          room(R.lab, 'Networks Lab', 'laboratory', 30, { restricted: true }),
          room(R.s120, 'S120', 'classroom', 80, { buildingId: B.sci, buildingCode: 'SCI', effectiveDepartmentId: D.sci }),
          room(R.l301, 'L301', 'classroom', 30, { status: 'unavailable', buildingId: B.sci, buildingCode: 'SCI', effectiveDepartmentId: D.sci }),
          room('00000000-0000-4000-8000-0000000000f1', 'Cafeteria', 'shared_area', 200),
        ],
      },
      '/internal/buildings': {
        items: [
          { id: B.eng, code: 'ENG', name: 'Engineering', nameAr: null, departmentId: D.cse },
          { id: B.sci, code: 'SCI', name: 'Science', nameAr: null, departmentId: D.sci },
        ],
      },
      '/internal/users/lookup': {
        items: [
          { id: U.hana, fullName: 'Hana', fullNameAr: null, role: 'instructor', departmentId: D.cse },
          { id: U.omar, fullName: 'Omar', fullNameAr: null, role: 'instructor', departmentId: D.sci },
          { id: U.ta, fullName: 'Mohamed', fullNameAr: null, role: 'teaching_assistant', departmentId: D.cse },
        ],
      },
      '/internal/occurrence-history': () => ({
        items: [
          { sessionId: s1, roomId: R.e101, heldOn: today, adHoc: false, present: 30 },
          { sessionId: s1, roomId: R.e101, heldOn: today, adHoc: false, present: 34 },
        ],
      }),
      '/internal/lab-access/stats': {
        attempts: [
          { spaceId: R.lab, userId: U.ta, decision: 'denied', day: today, n: 3 },
          { spaceId: R.lab, userId: U.hana, decision: 'allowed', day: today, n: 2 },
        ],
        incidents: [{ id: 'i1', spaceId: R.lab, userId: U.ta, severity: 'high', status: 'open' }],
      },
      '/internal/maintenance/stats': {
        items: [
          { id: 'm1', spaceId: R.e101, equipmentId: null, priority: 'high', status: 'open', createdAt: new Date().toISOString() },
          { id: 'm2', spaceId: R.s120, equipmentId: null, priority: 'low', status: 'in_progress', createdAt: '2020-01-01T10:00:00Z' },
          { id: 'm3', spaceId: R.e101, equipmentId: null, priority: 'medium', status: 'resolved', createdAt: new Date().toISOString() },
        ],
      },
      '/internal/patterns': {
        labUsage: [{ spaceId: R.lab, count: 40, mean: 10, limit: 22 }],
        repeatViolators: [{ userId: U.ta, count: 3 }],
        repeatFaults: [{ spaceId: R.e101, equipmentId: null, count: 3 }],
      },
      '/internal/current': { items: [{ areaId: 'a1', buildingId: B.eng, capacity: 200, count: 50 }] },
    });
    for (const name of ['USER', 'CAMPUS', 'NOTIFICATION', 'ATTENDANCE', 'OCCUPANCY']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp({ jobs: false });
    await resetSchema(ctx.sql);
    t.admin = await keys.sign('00000000-0000-4000-8000-0000000000a5', 'administrator');
    t.it = await keys.sign('00000000-0000-4000-8000-0000000000a6', 'it_administrator');
    t.ins = await keys.sign(U.hana, 'instructor');
    const [r] = await ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min) values (${C}, ${U.hana}, ${R.e101}, 'sun', 600, 690) returning id`;
    s1 = String(r!.id);
    const req = (who: string, role: string, status: string, priority: number, kind = 'classroom', room: string | null = R.e101) => ctx.sql`
      insert into room_requests (requester_id, requester_role, kind, course_id, current_room_id, on_date, weekday, start_min, end_min, expected_size, room_kind,
        equipment, reason_category, purpose, emergency, reason, priority, priority_detail, status, decision_note)
      values (${who}, ${role}, 'one_off', ${C}, ${room}, ${today}, 'sun', 780, 840, 20, ${kind}, '{}', 'too_small', 'lecture', false, 'Need a room please.', ${priority}, '{}', ${status},
        ${status === 'rejected' ? 'No room is free.' : null})`;
    await req(U.hana, 'instructor', 'pending', 70);
    await req(U.hana, 'instructor', 'rejected', 20);
    await req(U.omar, 'instructor', 'pending', 30, 'classroom', R.s120);
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });
  const get = (url: string, token: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie: `mod_at=${token}` } });

  it('counts rooms, requests, access and people from the records', async () => {
    const res = await get('/dashboard', t.admin!);
    expect(res.statusCode).toBe(200);
    const d = res.json();
    expect(d.campus).toMatchObject({ buildings: 2, classrooms: 3, laboratories: 1, unavailable: 1 });
    expect(d.campus.available + d.campus.occupied).toBe(3);
    expect(d.requests).toMatchObject({ open: 2, urgentOpen: 1, created: 3, rejected: 1, approved: 0 });
    expect(d.requests.perDay.reduce((a: number, x: { value: number }) => a + x.value, 0)).toBe(3);
    expect(d.access).toMatchObject({ attempts: 5, denied: 3, openIncidents: 1, bySeverity: { high: 1, medium: 0, low: 0 } });
    expect(d.sharedNow).toMatchObject({ people: 50, capacity: 200, percent: 25 });
    expect(d.utilisation.classesHeld).toBe(2);
    const e101 = d.rooms.find((x: { roomId: string }) => x.roomId === R.e101);
    expect(e101).toMatchObject({ averagePresent: 32, peakPresent: 34, seatFillPercent: 80 });
    const hana = d.activity.find((a: { userId: string }) => a.userId === U.hana);
    expect(hana).toMatchObject({ requests: 2, classesHeld: 2, labEntries: 2, labDenied: 0 });
    expect(d.labs[0]).toMatchObject({ roomId: R.lab, deniedInPeriod: 3, entriesInPeriod: 2, openIncidents: 1 });
    // Open tickets count whenever reported; reported and resolved count within the period.
    expect(d.maintenance).toEqual({ open: 2, inProgress: 1, overdue: 0, byPriority: { emergency: 0, high: 1, medium: 0, low: 1 }, reported: 2, resolved: 1 });
    expect((await get(`/dashboard?buildingId=${B.sci}`, t.admin!)).json().maintenance.open).toBe(1);
  });

  it('lists unusual patterns with their rule, and records repeated booking conflicts', async () => {
    const [rq] = await ctx.sql`select id from room_requests limit 1`;
    for (let i = 0; i < 3; i++)
      await ctx.sql`insert into booking_conflicts (room_id, request_id, on_date, weekday, start_min, end_min) values (${R.e101}, ${rq!.id as string}, ${today}, 'sun', 600, 690)`;
    await expect(ctx.sql`delete from booking_conflicts`).rejects.toThrow(/append-only/);
    const res = await get('/patterns', t.admin!);
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p.rules).toMatchObject({ conflictCount: 3, labUsageSigma: 3, violatorIncidents: 3 });
    expect(p.bookingConflicts).toEqual([expect.objectContaining({ roomId: R.e101, count: 3, building: 'ENG' })]);
    expect(p.overCapacity).toEqual([]);
    expect(p.labUsage[0]).toMatchObject({ roomId: R.lab, count: 40, limit: 22 });
    expect(p.repeatViolators[0]).toMatchObject({ userId: U.ta, count: 3, person: { fullName: 'Mohamed' } });
    expect(p.repeatFaults[0]).toMatchObject({ roomId: R.e101, name: 'E101', count: 3 });
    expect((await get('/patterns', t.ins!)).statusCode).toBe(403);
  });

  it('narrows by building, department, room type, instructor and lab', async () => {
    const sci = (await get(`/dashboard?buildingId=${B.sci}`, t.admin!)).json();
    expect(sci.campus).toMatchObject({ buildings: 1, classrooms: 2, laboratories: 0 });
    expect(sci.requests.created).toBe(1);
    expect(sci.access.attempts).toBe(0);
    const dept = (await get(`/dashboard?departmentId=${D.cse}`, t.admin!)).json();
    expect(dept.activity.map((a: { userId: string }) => a.userId).sort()).toEqual([U.hana, U.ta].sort());
    const labs = (await get('/dashboard?roomKind=laboratory', t.admin!)).json();
    expect(labs.campus).toMatchObject({ classrooms: 0, laboratories: 1 });
    const omar = (await get(`/dashboard?instructorId=${U.omar}`, t.admin!)).json();
    expect(omar.requests).toMatchObject({ created: 1, open: 1 });
    expect(omar.utilisation.classesHeld).toBe(0);
    const one = (await get(`/dashboard?labId=${R.lab}`, t.it!)).json();
    expect(one.labs).toHaveLength(1);
    expect(one.campus.classrooms).toBe(0);
  });

  it('refuses teaching staff and bad ranges', async () => {
    expect((await get('/dashboard', t.ins!)).statusCode).toBe(403);
    expect((await get('/dashboard/options', t.ins!)).statusCode).toBe(403);
    expect((await get('/dashboard?from=2027-02-01&to=2027-01-01', t.admin!)).json().error.code).toBe('end_before_start');
    const opts = (await get('/dashboard/options', t.admin!)).json();
    expect(opts.labs).toHaveLength(1);
    expect(opts.staff).toHaveLength(3);
  });
});
