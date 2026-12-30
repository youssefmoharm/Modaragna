/**
 * Room utilisation and forecasts over a real Postgres database, with campus, user and attendance faked.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const INS = '00000000-0000-4000-8000-0000000000a1';
const C = { full: '00000000-0000-4000-8000-0000000000c1', light: '00000000-0000-4000-8000-0000000000c2' };
const R = { small: '00000000-0000-4000-8000-0000000000e1', big: '00000000-0000-4000-8000-0000000000e2', hall: '00000000-0000-4000-8000-0000000000e3', lab: '00000000-0000-4000-8000-0000000000e4' };
const room = (id: string, name: string, kind: string, capacity: number, over: Record<string, unknown> = {}) => ({
  id, name, nameAr: null, kind, capacity, status: 'available', restricted: false, buildingId: 'b-eng', buildingCode: 'ENG',
  buildingName: 'Engineering', effectiveDepartmentId: 'd-cse', equipment: [], ...over,
});
const DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu'];

describe.skipIf(!hasDb)('Room insights with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  const fullSessions: string[] = [];
  let lightSession = '';

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/spaces': () => ({
        items: [
          room(R.small, 'E101', 'classroom', 30),
          room(R.big, 'E201', 'classroom', 80),
          room(R.hall, 'S120', 'classroom', 120, { status: 'unavailable' }),
          room(R.lab, 'Networks Lab', 'laboratory', 25, { restricted: true }),
          { ...room('x', 'Cafeteria', 'shared_area', 200) },
        ],
      }),
      '/internal/courses/lookup': {
        items: [
          { id: C.full, code: 'FULL1', title: 'Full', titleAr: null, enrolled: 40 },
          { id: C.light, code: 'LITE1', title: 'Light', titleAr: null, enrolled: 20 },
        ],
      },
      // Each weekly class of the full course drew 33–36 people over its last four meetings; the light one has no history.
      '/internal/occurrence-history': () => ({
        items: fullSessions.flatMap((id) =>
          [36, 34, 33, 35, 10].map((present, i) => ({ sessionId: id, roomId: R.small, heldOn: new Date(Date.now() - (i + 1) * 7 * 86_400_000).toISOString().slice(0, 10), adHoc: false, present })),
        ),
      }),
    });
    for (const name of ['USER', 'CAMPUS', 'NOTIFICATION', 'ATTENDANCE']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp({ jobs: false });
    await resetSchema(ctx.sql);
    t.admin = await keys.sign('00000000-0000-4000-8000-0000000000a5', 'administrator');
    t.facility = await keys.sign('00000000-0000-4000-8000-0000000000a7', 'facility_manager');
    t.ins = await keys.sign(INS, 'instructor');
    for (const wd of DAYS) {
      const [r] = await ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min) values (${C.full}, ${INS}, ${R.small}, ${wd}, 600, 690) returning id`;
      fullSessions.push(String(r!.id));
    }
    const [l] = await ctx.sql`insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min) values (${C.light}, ${INS}, ${R.lab}, 'sun', 780, 900) returning id`;
    lightSession = String(l!.id);
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });
  const get = (url: string, token: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie: `mod_at=${token}` } });

  it('reports the share of the teaching day each room is booked and how full it was', async () => {
    const res = await get('/insights/rooms?from=2027-01-02&to=2027-01-08', t.admin!); // Saturday to Friday
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.openHours).toBe(72);
    const small = body.items.find((i: { roomId: string }) => i.roomId === R.small);
    expect(small).toMatchObject({ bookedHours: 9, timePercent: 12.5, underused: true });
    expect(body.items.find((i: { roomId: string }) => i.roomId === R.lab)).toMatchObject({ bookedHours: 2, classesHeld: 0, seatFillPercent: null });
    expect(body.items.some((i: { kind: string }) => i.kind === 'shared_area')).toBe(false);
  });

  it('seat fill comes from real headcounts in the period', async () => {
    const res = (await get('/insights/rooms', t.facility!)).json();
    const small = res.items.find((i: { roomId: string }) => i.roomId === R.small);
    expect(small.classesHeld).toBeGreaterThan(0);
    expect(small.peakPresent).toBe(36);
    expect(small.crowded).toBe(true);
  });

  it('forecasts an over-full class and recommends a free room that fits, never the unavailable hall', async () => {
    const res = await get('/insights/forecast', t.admin!);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const full = body.items.find((i: { kind: string; course: { code: string } }) => i.kind === 'class' && i.course.code === 'FULL1');
    expect(full).toMatchObject({ expected: 35, basis: 'history', samples: 4, verdict: 'over', percent: 117 });
    expect(full.alternatives.map((a: { roomId: string }) => a.roomId)).toEqual([R.big]);
    expect(full.alternatives[0].reasons.length).toBeGreaterThan(0);
    const light = body.items.find((i: { id: string }) => i.id === lightSession);
    expect(light).toMatchObject({ expected: 20, basis: 'enrolment', verdict: 'ok' });
    expect(body.summary.over).toBe(body.items.filter((i: { verdict: string }) => i.verdict === 'over').length);
    // Back-test: each class's latest meeting (36) predicted from the 4 before it (34, 33, 35, 10 → 28): off by 8.
    expect(body.method.backtest).toEqual({ mae: 8, classes: 6 });
    expect(body.labs[0]).toMatchObject({ roomId: R.lab });
    expect(body.peaks.length).toBeGreaterThan(0);
  });

  it('is for the administrator and facility manager only', async () => {
    expect((await get('/insights/forecast', t.ins!)).statusCode).toBe(403);
    expect((await get('/insights/rooms', t.ins!)).statusCode).toBe(403);
    expect((await get('/insights/rooms?from=2027-01-10&to=2027-01-01', t.admin!)).json().error.code).toBe('end_before_start');
  });
});
