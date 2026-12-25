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
  const post = (who: string, url: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: { authorization: `Bearer ${t[who]}` }, payload });
  const verify = async (key: string) =>
    (await ctx.app.inject({
      method: 'POST', url: '/internal/cameras/verify-key', payload: { key },
      headers: { authorization: `Service ${await signServiceToken('occupancy', process.env.INTERNAL_SERVICE_SECRET!)}` },
    })).json().camera;

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk as Record<string, unknown>, { '/internal/departments': { items: [{ id: CS, code: 'CS' }] }, '/internal/audit': { ok: true } });
    process.env.USER_SERVICE_URL = peers.url;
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
});
