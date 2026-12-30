/**
 * Integration tests: the real Campus Service over a real Postgres database, with its peers faked.
 * Needs the test database (scripts/test-db.sh); skipped with a message when none is configured.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signServiceToken } from '@modaragna/service-kit';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const DEPT = '00000000-0000-4000-8000-0000000000d1';

describe.skipIf(!hasDb)('Campus Service with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  let it_: string;
  let admin: string;
  let student: string;
  let buildingId: string;
  const auth = (token: string) => ({ cookie: `mod_at=${token}` });

  beforeAll(async () => {
    const keys = await testKeys();
    // Occupancy and attendance are "down" (no answer configured), so history checks cannot be confirmed.
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/cameras': { ok: true },
      '/internal/departments/': { department: { id: DEPT, code: 'CSE' } },
    });
    for (const name of ['USER', 'EXTERNALS', 'OCCUPANCY', 'ATTENDANCE']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp();
    await resetSchema(ctx.sql);
    it_ = await keys.sign('00000000-0000-4000-8000-000000000001', 'it_administrator');
    student = await keys.sign('00000000-0000-4000-8000-000000000002', 'student');
    admin = await keys.sign('00000000-0000-4000-8000-000000000003', 'administrator');
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });

  const post = (url: string, token: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: auth(token), payload });
  const building = { code: 'TST', name: 'Test Hall', latitude: 30, longitude: 31, planX: 10, planY: 10, planW: 100, planH: 80 };

  it('lets only the administrator change the campus model and records the change', async () => {
    expect((await post('/buildings', student, building)).statusCode).toBe(403);
    expect((await post('/buildings', it_, building)).statusCode).toBe(403);
    const res = await post('/buildings', admin, building);
    expect(res.statusCode).toBe(201);
    buildingId = res.json().building.id;
    expect(peers.calls.some((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'building_created')).toBe(true);
    const dup = await post('/buildings', admin, building);
    expect(dup.json().error.code).toBe('code_taken');
  });

  it('never allows occupancy counting in classrooms or laboratories (FR 4.7)', async () => {
    const room = (await post('/spaces', admin, { buildingId, name: 'Room 1', kind: 'classroom', floor: 1, capacity: 30 })).json().space;
    const lab = (await post('/spaces', admin, { buildingId, name: 'Lab 1', kind: 'laboratory', floor: 1, capacity: 20 })).json().space;
    for (const spaceId of [room.id, lab.id]) {
      const res = await post('/cameras', it_, { spaceId, label: 'C1', purpose: 'occupancy' });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('purpose_not_allowed');
    }
    expect((await post('/cameras', it_, { spaceId: room.id, label: 'ATT-1', purpose: 'attendance' })).statusCode).toBe(201);
  });

  it('keeps attendance cameras out of shared areas', async () => {
    const hall = (await post('/spaces', admin, { buildingId, name: 'Lobby', kind: 'shared_area', areaType: 'entrance', floor: 0, capacity: 50 })).json().space;
    const res = await post('/cameras', it_, { spaceId: hall.id, label: 'X', purpose: 'attendance' });
    expect(res.json().error.code).toBe('purpose_not_allowed');
    expect((await post('/cameras', it_, { spaceId: hall.id, label: 'OCC-1', purpose: 'occupancy' })).statusCode).toBe(201);
  });

  it('needs an area type for shared areas', async () => {
    const res = await post('/spaces', admin, { buildingId, name: 'Corridor', kind: 'shared_area', floor: 0, capacity: 10 });
    expect(res.statusCode).toBe(400);
  });

  it('refuses to change a space type while it has cameras', async () => {
    const [room] = await ctx.sql`select id from spaces where name = 'Room 1'`;
    const res = await ctx.app.inject({
      method: 'PATCH', url: `/spaces/${room!.id}`, headers: auth(admin),
      payload: { buildingId, name: 'Room 1', kind: 'shared_area', areaType: 'lounge', floor: 1, capacity: 30 },
    });
    expect(res.json().error.code).toBe('kind_has_cameras');
  });

  it('asks for confirmation before deleting a space whose history cannot be checked (FR 3.5)', async () => {
    const [lab] = await ctx.sql`select id from spaces where name = 'Lab 1'`;
    const first = await ctx.app.inject({ method: 'DELETE', url: `/spaces/${lab!.id}`, headers: auth(admin) });
    expect(first.statusCode).toBe(409);
    expect(first.json().error.code).toBe('confirmation_required');
    const confirmed = await ctx.app.inject({ method: 'DELETE', url: `/spaces/${lab!.id}?confirm=true`, headers: auth(admin) });
    expect(confirmed.statusCode).toBe(200);
  });

  it('refuses to delete a building that still has spaces', async () => {
    const res = await ctx.app.inject({ method: 'DELETE', url: `/buildings/${buildingId}`, headers: auth(admin) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('building_has_spaces');
  });

  it('lets every signed-in role read the campus, and nobody anonymous', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/buildings', headers: auth(student) })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'GET', url: '/buildings' })).statusCode).toBe(401);
  });

  it('keeps opening hours, and records what a change replaced', async () => {
    const patch = (payload: object, token = admin) => ctx.app.inject({ method: 'PATCH', url: `/buildings/${buildingId}`, headers: auth(token), payload });
    const hours = { days: ['sun', 'mon'], opens: '08:00', closes: '18:00' };
    expect((await patch({ ...building, hours }, it_)).statusCode).toBe(403);
    expect((await patch({ ...building, hours: { ...hours, closes: '07:00' } })).statusCode).toBe(400);
    expect((await patch({ ...building, hours })).statusCode).toBe(200);
    const read = async () => (await ctx.sql`select open_days, open_min, close_min from buildings where id = ${buildingId}`)[0];
    expect(await read()).toEqual({ openDays: ['sun', 'mon'], openMin: 480, closeMin: 1080 });
    // Saving without the field keeps the hours; null removes them.
    expect((await patch({ ...building, name: 'New Hall' })).statusCode).toBe(200);
    expect(await read()).toMatchObject({ openMin: 480 });
    const audit = peers.calls.filter((c) => c.path === '/internal/audit').map((c) => c.body as { action: string; detail: Record<string, unknown> }).filter((c) => c.action === 'building_updated').at(-1)!;
    expect(audit.detail).toMatchObject({ before: { name: 'Test Hall' }, after: { name: 'New Hall' } });
    expect((await patch({ ...building, hours: null })).statusCode).toBe(200);
    expect(await read()).toEqual({ openDays: null, openMin: null, closeMin: null });
    await expect(ctx.sql`update buildings set open_days = array['sun'], open_min = 600, close_min = 500 where id = ${buildingId}`).rejects.toMatchObject({ code: '23514' });
  });

  it('restricts only laboratories, to a department, and the database agrees', async () => {
    const room = await post('/spaces', admin, { buildingId, name: 'Room R', kind: 'classroom', floor: 1, capacity: 30, restricted: true });
    expect(room.statusCode).toBe(400);
    const lab = await post('/spaces', admin, { buildingId, name: 'Lab R', kind: 'laboratory', floor: 2, capacity: 20, restricted: true, departmentId: DEPT });
    expect(lab.statusCode).toBe(201);
    expect(lab.json().space).toMatchObject({ restricted: true, departmentId: DEPT, status: 'available' });
    const [classroom] = await ctx.sql`select id from spaces where name = 'Room 1'`;
    await expect(ctx.sql`update spaces set restricted = true where id = ${classroom!.id as string}`).rejects.toThrow(/only_labs_restricted/);
  });

  it('needs a reason to mark a room unavailable, and records the change', async () => {
    const [lab] = await ctx.sql`select id from spaces where name = 'Lab R'`;
    const patch = (payload: object) => ctx.app.inject({ method: 'PATCH', url: `/spaces/${lab!.id}`, headers: auth(admin), payload });
    const base = { buildingId, name: 'Lab R', kind: 'laboratory', floor: 2, capacity: 20, restricted: true, departmentId: DEPT };
    expect((await patch({ ...base, status: 'unavailable' })).statusCode).toBe(400);
    const ok = await patch({ ...base, status: 'unavailable', unavailableReason: 'Power maintenance' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().space).toMatchObject({ status: 'unavailable', unavailableReason: 'Power maintenance' });
    expect(peers.calls.some((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'space_status_changed')).toBe(true);
    await expect(ctx.sql`update spaces set unavailable_reason = null where id = ${lab!.id as string}`).rejects.toThrow(/unavailable_has_reason/);
  });

  it('tracks room equipment, which IT may manage too', async () => {
    const proj = await post('/equipment', it_, { code: 'projector', name: 'Projector' });
    expect(proj.statusCode).toBe(201);
    expect((await post('/equipment', student, { code: 'board', name: 'Board' })).statusCode).toBe(403);
    expect((await post('/equipment', it_, { code: 'Bad Code', name: 'Bad' })).statusCode).toBe(400);
    const eqId = proj.json().equipment.id as string;
    const [lab] = await ctx.sql`select id from spaces where name = 'Lab R'`;
    const [hall] = await ctx.sql`select id from spaces where name = 'Lobby'`;
    const put = (spaceId: string, items: object[]) =>
      ctx.app.inject({ method: 'PUT', url: `/spaces/${spaceId}/equipment`, headers: auth(admin), payload: { items } });
    expect((await put(hall!.id as string, [{ equipmentId: eqId, quantity: 1 }])).json().error.code).toBe('not_a_room');
    expect((await put(lab!.id as string, [{ equipmentId: eqId, quantity: 1 }, { equipmentId: eqId, quantity: 2 }])).json().error.code).toBe('duplicate_equipment');
    expect((await put(lab!.id as string, [{ equipmentId: eqId, quantity: 2 }])).statusCode).toBe(200);
    const spaces = await ctx.app.inject({ method: 'GET', url: '/spaces', headers: auth(student) });
    const labRow = (spaces.json().items as { id: string; equipment: { code: string; quantity: number }[] }[]).find((x) => x.id === lab!.id)!;
    expect(labRow.equipment).toEqual([expect.objectContaining({ code: 'projector', quantity: 2 })]);
    const del = await ctx.app.inject({ method: 'DELETE', url: `/equipment/${eqId}`, headers: auth(it_) });
    expect(del.json().error.code).toBe('equipment_in_use');
  });

  it('reports which buildings and rooms use a department, for the user service', async () => {
    await ctx.app.inject({ method: 'PATCH', url: `/buildings/${buildingId}`, headers: auth(admin), payload: { ...building, departmentId: DEPT } });
    const res = await ctx.app.inject({ method: 'GET', url: `/internal/departments/${DEPT}/usage`, headers: { authorization: `Service ${await signServiceToken('user', process.env.INTERNAL_SERVICE_SECRET!)}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ buildings: 1, spaces: 1 });
  });
});
