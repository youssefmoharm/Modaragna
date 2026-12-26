/** Room import, counter keys and live-mode rules over a real Postgres database, with peers faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signServiceToken } from '@modaragna/service-kit';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const CS = '00000000-0000-4000-8000-0000000000d1';

describe.skipIf(!hasDb)('Campus in a live installation', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  const holder = (role: string, over = {}) => ({ id: crypto.randomUUID(), fullName: `The ${role}`, email: `${role}@test.edu`, role, active: true, departmentId: CS, ...over });
  const holders: Record<string, ReturnType<typeof holder>> = { AAAA1111: holder('instructor'), BBBB2222: holder('teaching_assistant'), CCCC3333: holder('instructor', { active: false }) };
  const post = (who: string, url: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${t[who]}` }, payload });
  const verify = async (key: string) =>
    (await ctx.app.inject({
      method: 'POST', url: '/internal/cameras/verify-key', payload: { key },
      headers: { authorization: `Service ${await signServiceToken('occupancy', process.env.INTERNAL_SERVICE_SECRET!)}` },
    })).json().camera;

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk as Record<string, unknown>, { '/internal/departments': { items: [{ id: CS, code: 'CS' }] }, '/internal/audit': { ok: true }, '/internal/notify': { ok: true },
      '/internal/users/by-card': (_: string, body: unknown) => ({ user: holders[(body as { card: string }).card] ?? null }),
    });
    for (const name of ['USER', 'NOTIFICATION']) process.env[`${name}_SERVICE_URL`] = peers.url;
    process.env.SIMULATE_EXTERNALS = 'false';
    for (const [who, role] of [['admin', 'administrator'], ['it', 'it_administrator'], ['teacher', 'instructor']] as const) t[who] = await keys.sign(crypto.randomUUID(), role);
    ctx = await (await import('../src/main.js')).buildApp();
    await resetSchema(ctx.sql);
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    await ctx?.app.close();
    await peers?.close();
  });

  const head = 'building_code,building_name,latitude,longitude,name,kind,area_type,floor,capacity,department,restricted';
  const csv = [
    head,
    'A,Building A,30.02,31.23,Hall 1,classroom,,0,120,CS,',
    'A,,,,Lab 1,Laboratory,,1,30,cs,yes',
    'A,,,,Cafe,shared area,cafeteria,0,200,,',
    'B,,,,Hall 9,classroom,,0,50,,',
    'A,,,,Hall 2,classroom,,0,none,,',
    'A,,,,Foyer,shared_area,garden,0,20,,',
    'A,,,,Hall 3,classroom,,0,20,,yes',
    'A,,,,hall 1,classroom,,0,20,,',
  ].join('\n');

  it('previews, then creates the building and its good rooms', async () => {
    const preview = (await post('admin', '/imports/rooms', { csv })).json();
    expect(preview).toMatchObject({ applied: false, counts: { newBuildings: 1, create: 3 } });
    expect(preview.errors.map((e: { line: number; reason: string }) => [e.line, e.reason])).toEqual([
      [5, 'new_building_needs_details'], [6, 'invalid_capacity'], [7, 'unknown_area_type'], [8, 'invalid_restricted'], [9, 'duplicate_row'],
    ]);
    expect((await ctx.sql`select count(*)::int as n from buildings`)[0]!.n).toBe(0);
    expect((await post('admin', '/imports/rooms', { csv, apply: true })).json().applied).toBe(true);
    const lab = (await ctx.sql`select restricted, department_id, capacity from spaces where name = 'Lab 1'`)[0];
    expect(lab).toEqual({ restricted: true, departmentId: CS, capacity: 30 });
  });

  it('updates a room without clearing what the file leaves out', async () => {
    const res = await post('admin', '/imports/rooms', { csv: 'building_code,name,kind,floor,capacity\nA,Lab 1,laboratory,1,36\nA,Hall 1,classroom,0,120', apply: true });
    expect(res.json().counts).toEqual({ newBuildings: 0, create: 0, update: 1, unchanged: 1 });
    expect((await ctx.sql`select restricted, department_id, capacity from spaces where name = 'Lab 1'`)[0]).toEqual({ restricted: true, departmentId: CS, capacity: 36 });
  });

  it('is for the administrator only', async () => {
    expect((await post('it', '/imports/rooms', { csv, apply: true })).statusCode).toBe(403);
  });

  it('gives a counter a key once, keeps only its hash, and a new key replaces the old one', async () => {
    const id = async (name: string) => String((await ctx.sql`select id from spaces where name = ${name}`)[0]!.id);
    const cam = (await post('it', '/cameras', { spaceId: await id('Cafe'), label: 'Cafe door', purpose: 'occupancy' })).json().camera;
    const first = (await post('it', `/cameras/${cam.id}/key`, {})).json().key as string;
    expect(await verify(first)).toEqual({ id: cam.id });
    expect(await verify(`${first}x`)).toBeNull();
    expect(await verify('mdk_nonsense')).toBeNull();
    const second = (await post('it', `/cameras/${cam.id}/key`, {})).json().key as string;
    expect(await verify(first)).toBeNull();
    expect(await verify(second)).toEqual({ id: cam.id });
    const list = await ctx.app.inject({ method: 'GET', url: '/cameras', headers: { authorization: `Bearer ${t.it}` } });
    expect(list.body).not.toMatch(/mdk_|keyHash/);
    await ctx.app.inject({ method: 'PATCH', url: `/cameras/${cam.id}`, headers: { authorization: `Bearer ${t.it}` }, payload: { active: false } });
    expect(await verify(second)).toBeNull();
    expect((await post('teacher', `/cameras/${cam.id}/key`, {})).statusCode).toBe(403);
    expect((await post('it', '/cameras', { spaceId: await id('Hall 1'), label: 'Faces', purpose: 'attendance' })).json().error.code).toBe('face_recognition_off');
  });

  it('accepts no simulated laboratory entries', async () => {
    const lab = String((await ctx.sql`select id from spaces where name = 'Lab 1'`)[0]!.id);
    expect((await post('teacher', '/lab-access/attempts', { spaceId: lab })).json().error.code).toBe('simulation_off');
    expect((await post('it', '/lab-access/simulate', { spaceId: lab, userId: crypto.randomUUID() })).json().error.code).toBe('simulation_off');
    expect((await ctx.sql`select count(*)::int as n from lab_access_attempts`)[0]!.n).toBe(0);
  });

  it('opens a door for the right card, refuses the others, and logs both as physical', async () => {
    const lab = String((await ctx.sql`select id from spaces where name = 'Lab 1'`)[0]!.id);
    await ctx.sql`update spaces set access_days = '{sat,sun,mon,tue,wed,thu,fri}', access_open_min = 0, access_close_min = 1440 where id = ${lab}`;
    expect((await post('admin', '/lab-access/readers', { spaceId: lab, label: 'Main door' })).statusCode).toBe(403);
    const made = (await post('it', '/lab-access/readers', { spaceId: lab, label: 'Main door' })).json();
    const swipe = (card: unknown, key: string) => ctx.app.inject({ method: 'POST', url: '/lab-access/door', headers: { authorization: `Bearer ${key}` }, payload: { card } });

    // The same card however the reader writes it.
    expect((await swipe('aa:aa:11:11', made.key)).json()).toEqual({ open: true, reason: 'department' });
    expect((await swipe('BBBB2222', made.key)).json()).toEqual({ open: false, reason: 'ta_needs_grant' });
    expect((await swipe('CCCC3333', made.key)).json()).toEqual({ open: false, reason: 'inactive_account' });
    for (let i = 0; i < 3; i++) expect((await swipe('DDDD4444', made.key)).json()).toEqual({ open: false, reason: 'unknown_card' });
    expect((await swipe('!', made.key)).statusCode).toBe(400);
    expect((await swipe('AAAA1111', `${made.key}x`)).statusCode).toBe(401);
    expect((await swipe('AAAA1111', t.it!)).statusCode).toBe(401);

    const log = await ctx.sql`select decision, source, verified_physical, entry_recorded, actor_id, reader_id from lab_access_attempts order by id`;
    expect(log).toHaveLength(6);
    expect(log[0]).toEqual({ decision: 'allowed', source: 'door_reader', verifiedPhysical: true, entryRecorded: true, actorId: null, readerId: made.reader.id });
    // Repeats of the unknown card are one incident, raised to high.
    expect(await ctx.sql`select severity, attempt_count from lab_incidents where user_id is null`).toEqual([{ severity: 'high', attemptCount: 3 }]);
    const alerts = peers.calls.filter((c) => c.path === '/internal/notify').map((c) => (c.body as { bodyKey: string }).bodyKey);
    expect(alerts).toContain('lab_door_alert.body.unknown_card');
    expect(alerts.every((k) => k.startsWith('lab_door_alert.'))).toBe(true);
    const list = await ctx.app.inject({ method: 'GET', url: '/lab-access/readers', headers: { authorization: `Bearer ${t.it}` } });
    expect(list.body).not.toMatch(/mdr_|keyHash/);
    expect(list.json().items[0].lastSeenAt).not.toBeNull();

    const second = (await post('it', `/lab-access/readers/${made.reader.id}/key`, {})).json().key as string;
    expect((await swipe('AAAA1111', made.key)).statusCode).toBe(401);
    expect((await swipe('AAAA1111', second)).statusCode).toBe(200);
    await ctx.app.inject({ method: 'DELETE', url: `/lab-access/readers/${made.reader.id}`, headers: { authorization: `Bearer ${t.it}` } });
    expect((await swipe('AAAA1111', second)).statusCode).toBe(401);
  });

  it('keeps physical entries impossible to fake in the database', async () => {
    const lab = String((await ctx.sql`select id from spaces where name = 'Lab 1'`)[0]!.id);
    await expect(ctx.sql`insert into lab_access_attempts (space_id, user_id, decision, reason, rule, source, verified_physical, actor_id)
      values (${lab}, ${crypto.randomUUID()}, 'allowed', 'x', 'department', 'it_simulator', true, ${crypto.randomUUID()})`).rejects.toThrow(/lab_attempts_physical/);
  });
});
