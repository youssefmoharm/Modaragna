/**
 * Maintenance tickets and the campus-side smart alerts over a real Postgres database, with peers faked.
 * Skipped when no test database is configured.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signServiceToken } from '@modaragna/service-kit';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';
import { usageLimit } from '../src/maintenance.js';

const hasDb = useTestDatabase();
const U = {
  ins: '00000000-0000-4000-8000-0000000000c1',
  ta: '00000000-0000-4000-8000-0000000000c2',
  it: '00000000-0000-4000-8000-0000000000c3',
  admin: '00000000-0000-4000-8000-0000000000c4',
  student: '00000000-0000-4000-8000-0000000000c5',
};
const profiles: Record<string, { role: string; fullName: string }> = {
  [U.ins]: { role: 'instructor', fullName: 'Hana' },
  [U.ta]: { role: 'teaching_assistant', fullName: 'Mohamed' },
  [U.it]: { role: 'it_administrator', fullName: 'Nour' },
  [U.admin]: { role: 'administrator', fullName: 'Mariam' },
  [U.student]: { role: 'student', fullName: 'Ali' },
};

describe('usage limit rule', () => {
  it('needs two weeks of history and some variation before it judges', () => {
    expect(usageLimit([5, 6, 7])).toBeNull();
    expect(usageLimit(Array(20).fill(5))).toBeNull();
    const lim = usageLimit([4, 6, 4, 6, 4, 6, 4, 6, 4, 6, 4, 6, 4, 6]);
    expect(lim).toEqual({ mean: 5, limit: 8 });
  });
});

describe.skipIf(!hasDb)('Maintenance with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  let room: string;
  let other: string;
  let projector: string;
  let ticket: string;

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/notify': { ok: true },
      '/internal/users/lookup': { items: Object.entries(profiles).map(([id, p]) => ({ id, fullName: p.fullName, fullNameAr: null })) },
      '/internal/users/': (path: string) => {
        const id = path.split('/')[3]!;
        const p = profiles[id];
        return p ? { user: { id, email: `${p.fullName.toLowerCase()}@test.edu`, active: true, departmentId: null, ...p } } : null;
      },
    });
    for (const name of ['USER', 'EXTERNALS', 'OCCUPANCY', 'ATTENDANCE', 'NOTIFICATION']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp();
    await resetSchema(ctx.sql);
    for (const [k, id] of Object.entries(U)) t[k] = await keys.sign(id, profiles[id]!.role as Parameters<typeof keys.sign>[1]);
    const [b] = await ctx.sql`insert into buildings (code, name, latitude, longitude, plan_x, plan_y, plan_w, plan_h)
      values ('ENG', 'Engineering', 30, 31, 0, 0, 10, 10) returning id`;
    const [r] = await ctx.sql`insert into spaces (building_id, name, kind, floor, capacity) values (${b!.id as string}, 'E101', 'classroom', 1, 40) returning id`;
    const [o] = await ctx.sql`insert into spaces (building_id, name, kind, floor, capacity) values (${b!.id as string}, 'E102', 'classroom', 1, 40) returning id`;
    const [e] = await ctx.sql`insert into equipment (code, name) values ('projector', 'Projector') returning id`;
    room = String(r!.id);
    other = String(o!.id);
    projector = String(e!.id);
    await ctx.sql`insert into space_equipment (space_id, equipment_id) values (${room}, ${projector})`;
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });

  const post = (url: string, token: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: { cookie: `mod_at=${token}` }, payload });
  const get = (url: string, token: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie: `mod_at=${token}` } });
  const notes = (type: string) => peers.calls.filter((c) => c.path === '/internal/notify' && (c.body as { type: string }).type === type);
  const report = (token: string, extra: object = {}) =>
    post('/maintenance', token, { spaceId: room, equipmentId: projector, title: 'Projector flickers', description: 'The image flickers every few seconds.', priority: 'medium', ...extra });

  it('lets staff report a fault and tells IT', async () => {
    const res = await report(t.ins!);
    expect(res.statusCode).toBe(201);
    ticket = res.json().ticket.id;
    expect(res.json()).toMatchObject({ recentReports: 1, repeat: false });
    const n = notes('maintenance').at(-1)!.body as { roles: string[]; params: { room: string } };
    expect(n.roles).toEqual(['it_administrator']);
    expect(n.params.room).toBe('ENG E101');
    expect(peers.calls.some((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'maintenance_reported')).toBe(true);
  });

  it('refuses students, equipment that is not in the room, and bad input', async () => {
    expect((await report(t.student!)).statusCode).toBe(403);
    const wrong = await report(t.ins!, { spaceId: other });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe('equipment_not_in_room');
    expect((await report(t.ins!, { title: 'x' })).statusCode).toBe(400);
  });

  it('raises a repeat-fault alert on the third report of the same item within the window', async () => {
    expect((await report(t.ta!)).json().repeat).toBe(false);
    const third = await report(t.ta!);
    expect(third.json()).toMatchObject({ recentReports: 3, repeat: true });
    const alert = notes('pattern_alert').at(-1)!.body as { roles: string[]; params: { count: number; item: string } };
    expect(alert.roles).toEqual(['it_administrator', 'administrator']);
    expect(alert.params).toMatchObject({ count: 3, item: 'Projector' });
  });

  it('shows reporters only their own tickets, and IT all of them', async () => {
    const mine = (await get('/maintenance?status=all', t.ins!)).json().items;
    expect(mine).toHaveLength(1);
    expect(mine[0].recentReports).toBe(3);
    expect((await get('/maintenance?status=all', t.it!)).json().items).toHaveLength(3);
    expect((await get('/maintenance', t.student!)).statusCode).toBe(403);
  });

  it('lets only IT move a ticket, needs a resolution, and tells the reporter', async () => {
    expect((await post(`/maintenance/${ticket}/status`, t.ins!, { status: 'in_progress' })).statusCode).toBe(403);
    expect((await post(`/maintenance/${ticket}/status`, t.it!, { status: 'resolved' })).statusCode).toBe(400);
    expect((await post(`/maintenance/${ticket}/status`, t.it!, { status: 'in_progress' })).json().ticket).toMatchObject({ status: 'in_progress', assignedTo: U.it });
    const done = await post(`/maintenance/${ticket}/status`, t.it!, { status: 'resolved', resolution: 'Replaced the HDMI cable.' });
    expect(done.json().ticket).toMatchObject({ status: 'resolved', resolvedBy: U.it });
    const n = notes('maintenance').at(-1)!.body as { userIds: string[]; titleKey: string };
    expect(n).toMatchObject({ userIds: [U.ins], titleKey: 'maintenance_resolved.title' });
    expect((await post(`/maintenance/${ticket}/status`, t.it!, { status: 'resolved', resolution: 'Again.' })).statusCode).toBe(409);
  });

  it('keeps the history: a room or item with tickets cannot be deleted', async () => {
    const res = await ctx.app.inject({ method: 'DELETE', url: `/spaces/${room}?confirm=true`, headers: { cookie: `mod_at=${t.admin}` } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('space_has_maintenance_history');
  });

  it('reports repeat faults to the pattern check, and only to services', async () => {
    expect((await get('/internal/patterns', t.it!)).statusCode).toBe(401);
    const res = await ctx.app.inject({ method: 'GET', url: '/internal/patterns', headers: { authorization: `Service ${await signServiceToken('timetable', process.env.INTERNAL_SERVICE_SECRET!)}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().repeatFaults).toEqual([{ spaceId: room, equipmentId: projector, equipmentName: 'Projector', equipmentNameAr: null, count: 3 }]);
    expect(res.json().labUsage).toEqual([]);
  });
});
