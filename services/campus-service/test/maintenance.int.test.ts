/**
 * Maintenance tickets and the campus-side smart alerts over a real Postgres database, with peers faked.
 * Skipped when no test database is configured.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signServiceToken } from '@modaragna/service-kit';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';
import { photoType, usageLimit } from '../src/maintenance.js';

const hasDb = useTestDatabase();
const U = {
  ins: '00000000-0000-4000-8000-0000000000c1',
  ta: '00000000-0000-4000-8000-0000000000c2',
  it: '00000000-0000-4000-8000-0000000000c3',
  admin: '00000000-0000-4000-8000-0000000000c4',
  student: '00000000-0000-4000-8000-0000000000c5',
  fac: '00000000-0000-4000-8000-0000000000c6',
};
const profiles: Record<string, { role: string; fullName: string }> = {
  [U.ins]: { role: 'instructor', fullName: 'Hana' },
  [U.ta]: { role: 'teaching_assistant', fullName: 'Mohamed' },
  [U.it]: { role: 'it_administrator', fullName: 'Nour' },
  [U.admin]: { role: 'administrator', fullName: 'Mariam' },
  [U.fac]: { role: 'facility_manager', fullName: 'Karim' },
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
  let classSoon = false;

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/notify': { ok: true },
      '/internal/events': { ok: true },
      '/internal/rooms/': () => ({ booked: classSoon }),
      '/internal/users/lookup': { items: Object.entries(profiles).map(([id, p]) => ({ id, fullName: p.fullName, fullNameAr: null })) },
      '/internal/users/': (path: string) => {
        const id = path.split('/')[3]!;
        const p = profiles[id];
        return p ? { user: { id, email: `${p.fullName.toLowerCase()}@test.edu`, active: true, departmentId: null, ...p } } : null;
      },
    });
    for (const name of ['USER', 'EXTERNALS', 'OCCUPANCY', 'ATTENDANCE', 'NOTIFICATION', 'TIMETABLE']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp({ jobs: false });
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
  const events = async (type: string) => {
    await ctx.outbox.flush();
    return peers.calls.filter((c) => c.path === '/internal/events' && (c.body as { type: string }).type === type).map((c) => c.body as { phase?: string; severity?: string; key: string; value?: number; params: Record<string, unknown> });
  };
  const act = (id: string, token: string, payload: object) => post(`/maintenance/${id}/actions`, token, payload);
  const report = (token: string, extra: object = {}) =>
    post('/maintenance', token, { spaceId: room, equipmentId: projector, title: 'Projector flickers', description: 'The image flickers every few seconds.', category: 'classroom_equipment', disruption: 'partial', affectedPeople: 40, ...extra });

  it('holds the technician rule for every ticket, also those from before technicians existed', async () => {
    const [c] = await ctx.sql`select convalidated from pg_constraint where conname = 'maintenance_has_technician' and connamespace = current_schema()::regnamespace`;
    expect(c).toEqual({ convalidated: true });
  });

  it('lets staff report a fault, works out the priority, and tells the team', async () => {
    const res = await report(t.ins!);
    expect(res.statusCode).toBe(201);
    ticket = res.json().ticket.id;
    // 0 safety + 8 people + 10 disruption + 8 classroom + 0 urgency
    expect(res.json()).toMatchObject({ recentReports: 1, repeat: false, ticket: { priority: 'medium', status: 'reported', category: 'classroom_equipment', reference: expect.stringMatching(/^MT-\d{5}$/) } });
    const due = Date.parse(res.json().ticket.dueAt) - Date.parse(res.json().ticket.createdAt);
    expect(Math.round(due / 3600_000)).toBe(72);
    const n = notes('maintenance').at(-1)!.body as { roles: string[]; params: { room: string } };
    expect(n.roles).toEqual(['facility_manager', 'it_administrator']);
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

  it('raises a repeat-fault alarm on the third report of the same item within the window', async () => {
    expect((await report(t.ta!)).json().repeat).toBe(false);
    const third = await report(t.ta!);
    expect(third.json()).toMatchObject({ recentReports: 3, repeat: true });
    const [alarm, ...more] = await events('maintenance.repeat_fault');
    expect(more).toEqual([]);
    expect(alarm).toMatchObject({ value: 3, key: `${room}:${projector}`, params: { count: 3, item: 'Projector' } });
  });

  it('grades danger as an emergency, raises a critical alarm and does not also send the plain notice', async () => {
    classSoon = true;
    const before = notes('maintenance').length;
    const res = await report(t.ta!, { spaceId: other, equipmentId: null, title: 'Exposed wire', category: 'electrical', safety: 'danger', disruption: 'stopped', affectedPeople: 20 });
    classSoon = false;
    const id = res.json().ticket.id as string;
    expect(res.json().ticket).toMatchObject({ priority: 'emergency' });
    expect(Math.round((Date.parse(res.json().ticket.dueAt) - Date.now()) / 3600_000)).toBe(4);
    expect((await events('maintenance.urgent')).at(-1)).toMatchObject({ key: id, severity: 'critical', params: { person: 'Mohamed', room: 'ENG E102' } });
    expect(notes('maintenance')).toHaveLength(before);
    // The formula, with its parts, is shown to the team and not to the reporter.
    const seen = (await get(`/maintenance/${id}`, t.fac!)).json().ticket;
    expect(seen).toMatchObject({ score: 107, scoreParts: expect.arrayContaining([{ factor: 'urgency', points: 10 }]) });
    expect((await get(`/maintenance/${id}`, t.ta!)).json().ticket.score).toBeNull();
    // Lowering it clears the alarm, needs a reason, and moves the deadline.
    expect((await act(id, t.fac!, { action: 'prioritise', priority: 'low' })).statusCode).toBe(400);
    const low = await act(id, t.fac!, { action: 'prioritise', priority: 'low', text: 'The wire is not live.' });
    expect(low.json().ticket.priority).toBe('low');
    expect(Math.round((Date.parse(low.json().ticket.dueAt) - Date.now()) / 3600_000)).toBe(168);
    expect((await events('maintenance.urgent')).at(-1)).toMatchObject({ key: id, phase: 'cleared' });
  });

  it('shows reporters only their own tickets, and the team all of them', async () => {
    const mine = (await get('/maintenance?status=all', t.ins!)).json().items;
    expect(mine).toHaveLength(1);
    expect(mine[0].recentReports).toBe(3);
    expect((await get('/maintenance?status=all', t.it!)).json()).toMatchObject({ total: 4 });
    expect((await get('/maintenance', t.student!)).statusCode).toBe(403);
    expect((await get(`/maintenance/${ticket}`, t.ta!)).statusCode).toBe(404);
    expect((await act(ticket, t.ta!, { action: 'comment', text: 'Hello' })).statusCode).toBe(404);
  });

  it('filters, searches, sorts and pages in the database', async () => {
    const n = async (q: string) => (await get(`/maintenance?status=all&${q}`, t.fac!)).json().total as number;
    expect(await n('category=electrical')).toBe(1);
    expect(await n('priority=medium')).toBe(3);
    expect(await n(`spaceId=${other}`)).toBe(1);
    expect(await n('q=wire')).toBe(1);
    expect(await n('q=%25')).toBe(0);
    expect(await n('technicianId=none')).toBe(4);
    expect(await n('from=2020-01-01&to=2020-01-02')).toBe(0);
    const p2 = (await get('/maintenance?status=all&sort=oldest&pageSize=3&page=2', t.fac!)).json();
    expect(p2).toMatchObject({ total: 4, page: 2 });
    expect(p2.items).toHaveLength(1);
    const ref = p2.items[0].reference as string;
    expect((await get(`/maintenance?status=all&q=${ref}`, t.fac!)).json().items.map((x: { reference: string }) => x.reference)).toEqual([ref]);
    expect((await get('/maintenance?from=2026-02-02&to=2026-02-01', t.fac!)).statusCode).toBe(400);
  });

  let tech: string;
  it('keeps the technician list with the people who may manage it', async () => {
    const body = { fullName: 'Sami Adel', trade: 'classroom_equipment', phone: '+20 100 000 0000', userId: U.ta };
    expect((await post('/maintenance/technicians', t.ins!, body)).statusCode).toBe(403);
    const res = await post('/maintenance/technicians', t.fac!, body);
    expect(res.statusCode).toBe(201);
    tech = res.json().technician.id;
    expect((await post('/maintenance/technicians', t.fac!, { ...body, fullName: 'Second' })).json().error.code).toBe('technician_account_taken');
    expect((await post('/maintenance/technicians', t.fac!, { ...body, userId: U.student })).json().error.code).toBe('technician_account');
    expect((await get('/maintenance/technicians', t.it!)).json().items).toHaveLength(1);
  });

  it('moves a ticket one step at a time, by the right people, and tells the reporter', async () => {
    expect((await act(ticket, t.ins!, { action: 'review' })).statusCode).toBe(403);
    expect((await act(ticket, t.it!, { action: 'assign', technicianId: tech })).json().error.code).toBe('bad_transition');
    expect((await act(ticket, t.it!, { action: 'review', category: 'electrical' })).json().ticket).toMatchObject({ status: 'reviewed', category: 'electrical' });
    expect((await act(ticket, t.it!, { action: 'start' })).statusCode).toBe(409);
    expect((await act(ticket, t.it!, { action: 'assign', technicianId: '00000000-0000-4000-8000-00000000dead' })).json().error.code).toBe('unknown_technician');
    expect((await act(ticket, t.it!, { action: 'assign', technicianId: tech })).json().ticket).toMatchObject({ status: 'assigned', technician: { fullName: 'Sami Adel' } });
    expect(notes('maintenance').some((c) => (c.body as { titleKey: string; userIds?: string[] }).titleKey === 'maintenance_assigned.title' && (c.body as { userIds: string[] }).userIds[0] === U.ta)).toBe(true);
    // A technician with open work cannot be switched off.
    const off = await ctx.app.inject({ method: 'PUT', url: `/maintenance/technicians/${tech}`, headers: { cookie: `mod_at=${t.fac}` }, payload: { fullName: 'Sami Adel', trade: 'general', active: false } });
    expect(off.json().error.code).toBe('technician_busy');
    // The technician works the ticket with their own account, but cannot review or assign.
    expect((await act(ticket, t.ta!, { action: 'start' })).json().ticket.status).toBe('in_progress');
    expect((await act(ticket, t.ta!, { action: 'prioritise', priority: 'low', text: 'No hurry here' })).statusCode).toBe(403);
    expect((await act(ticket, t.ta!, { action: 'resolve' })).statusCode).toBe(400);
    const done = await act(ticket, t.ta!, { action: 'resolve', text: 'Replaced the HDMI cable.' });
    expect(done.json().ticket).toMatchObject({ status: 'resolved', resolvedBy: U.ta, resolution: 'Replaced the HDMI cable.' });
    expect(notes('maintenance').at(-1)!.body).toMatchObject({ userIds: [U.ins], titleKey: 'maintenance_resolved.title' });
    expect((await act(ticket, t.ta!, { action: 'resolve', text: 'Again, please.' })).statusCode).toBe(409);
  });

  it('keeps internal comments from the reporter', async () => {
    expect((await act(ticket, t.it!, { action: 'comment', text: 'The cable was cheap.', internal: true })).statusCode).toBe(200);
    expect((await act(ticket, t.it!, { action: 'comment', text: 'Please try it in your next class.' })).statusCode).toBe(200);
    expect((await act(ticket, t.ins!, { action: 'comment', text: 'A note', internal: true })).statusCode).toBe(403);
    const reporter = (await get(`/maintenance/${ticket}`, t.ins!)).json();
    expect(JSON.stringify(reporter.history)).toContain('next class');
    expect(JSON.stringify(reporter.history)).not.toContain('cheap');
    expect(reporter.allowed).toEqual(['close', 'reopen', 'comment']);
    expect(JSON.stringify((await get(`/maintenance/${ticket}`, t.fac!)).json().history)).toContain('cheap');
  });

  it('lets the reporter reopen, which starts a new round, and later close', async () => {
    const again = await act(ticket, t.ins!, { action: 'reopen', text: 'It flickers again.' });
    expect(again.json().ticket).toMatchObject({ status: 'reviewed', technician: null, resolution: null, reopenedCount: 1 });
    await act(ticket, t.fac!, { action: 'assign', technicianId: tech });
    await act(ticket, t.ta!, { action: 'start' });
    await act(ticket, t.ta!, { action: 'resolve', text: 'Changed the projector lamp.' });
    expect((await act(ticket, t.ins!, { action: 'close' })).json().ticket.status).toBe('closed');
    const h = (await get(`/maintenance/${ticket}`, t.fac!)).json().history.map((e: { action: string }) => e.action);
    expect(h.filter((a: string) => a !== 'commented')).toEqual(['reported', 'reviewed', 'assigned', 'started', 'resolved', 'reopened', 'assigned', 'started', 'resolved', 'closed']);
    await expect(ctx.sql`delete from maintenance_events where ticket_id = ${ticket}`).rejects.toThrow(/append-only/);
  });

  it('lets only one of two simultaneous reviews through', async () => {
    const { json } = await report(t.ta!, { equipmentId: null, title: 'Door handle loose', category: 'furniture', disruption: 'none', affectedPeople: 1 });
    const id = json().ticket.id as string;
    const r = await Promise.all([act(id, t.fac!, { action: 'review' }), act(id, t.it!, { action: 'review' })]);
    expect(r.map((x) => x.statusCode).sort()).toEqual([200, 409]);
  });

  it('takes real pictures only, at most four, and shows them only to people who see the ticket', async () => {
    const id = (await report(t.ta!, { equipmentId: null, title: 'Broken window', category: 'general' })).json().ticket.id as string;
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
    const send = (payload: Buffer, token = t.ta!) => ctx.app.inject({ method: 'POST', url: `/maintenance/${id}/photos`, headers: { cookie: `mod_at=${token}`, 'content-type': 'image/png' }, payload });
    expect(photoType(Buffer.from('<svg onload=alert(1)>'))).toBeNull();
    expect((await send(Buffer.from('<html>not a picture</html>'))).json().error.code).toBe('photo_type');
    expect((await send(Buffer.alloc(3 * 1024 * 1024 + 1))).statusCode).toBe(413);
    expect((await send(png, t.ins!)).statusCode).toBe(404);
    const first = await send(png);
    expect(first.statusCode).toBe(201);
    for (let i = 0; i < 3; i++) await send(png);
    expect((await send(png)).json().error.code).toBe('too_many_photos');
    const url = `/maintenance/${id}/photos/${first.json().photo.id as string}`;
    const got = await get(url, t.it!);
    expect(got.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff' });
    expect(got.rawPayload.equals(png)).toBe(true);
    expect((await get(url, t.ins!)).statusCode).toBe(404);
  });

  it('reminds before the deadline and raises one alarm after it', async () => {
    const id = (await report(t.ta!, { equipmentId: null, title: 'Cold room', category: 'air_conditioning' })).json().ticket.id as string;
    await ctx.sql`update maintenance_tickets set due_at = now() + interval '1 hour', clock_from = now() - interval '9 hours' where id = ${id}`;
    expect(await ctx.deadlines()).toEqual({ warned: 1, late: 0 });
    expect(notes('maintenance').at(-1)!.body).toMatchObject({ titleKey: 'maintenance_due.title', roles: ['facility_manager', 'it_administrator'] });
    await ctx.sql`update maintenance_tickets set due_at = now() - interval '1 minute' where id = ${id}`;
    expect(await ctx.deadlines()).toEqual({ warned: 0, late: 1 });
    expect(await ctx.deadlines()).toEqual({ warned: 0, late: 0 });
    expect(await events('maintenance.overdue')).toMatchObject([{ key: id, severity: 'medium' }]);
    expect((await get('/maintenance?overdue=true', t.fac!)).json().total).toBe(1);
    expect((await get('/maintenance/summary', t.fac!)).json()).toMatchObject({ overdue: 1 });
  });

  it('counts what was reported, fixed and late for the figures page', async () => {
    const day = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
    const url = `/maintenance/analytics?from=${day(-2)}&to=${day(1)}`;
    expect((await get(url, t.ins!)).statusCode).toBe(403);
    const f = (await get(url, t.fac!)).json();
    expect(f.totals).toMatchObject({ reported: 7, resolved: 1, late: 1, reopened: 1 });
    expect(f.technicians).toMatchObject([{ fullName: 'Sami Adel', open: 0, resolved: 1 }]);
    expect(f.recurring[0]).toMatchObject({ equipmentName: 'Projector', n: 3 });
    expect(f.byPriority.map((p: { priority: string }) => p.priority)).toEqual(['emergency', 'high', 'medium', 'low']);
    expect(f.perDay.reduce((a: number, d: { reported: number }) => a + d.reported, 0)).toBe(7);
    expect(f.overdue).toHaveLength(1);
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
    expect(res.json().repeatFaults).toEqual([{ spaceId: room, equipmentId: projector, equipmentName: 'Projector', equipmentNameAr: null, category: null, count: 3 }]);
    expect(res.json().labUsage).toEqual([]);
  });
});
