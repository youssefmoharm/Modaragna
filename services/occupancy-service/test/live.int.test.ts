/** Counts from real people counters, over a real Postgres database, with the Campus service faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const AREA = '00000000-0000-4000-8000-0000000000a1';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const C2 = '00000000-0000-4000-8000-0000000000c2';
const cam = (id: string) => ({ id, label: id.slice(-2), purpose: 'occupancy', active: true, spaceId: AREA, spaceName: 'Cafe', spaceKind: 'shared_area', capacity: 100, buildingId: AREA });

describe.skipIf(!hasDb)('Occupancy in a live installation', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const report = (key: string, payload: object) => ctx.app.inject({ method: 'POST', url: '/counters/report', headers: { authorization: `Bearer ${key}` }, payload });

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk as Record<string, unknown>, {
      '/internal/cameras/verify-key': (_p: string, b: unknown) => ({ camera: { mdk_one: { id: C1 }, mdk_two: { id: C2 } }[(b as { key: string }).key] ?? null }),
      '/internal/cameras': { items: [cam(C1), cam(C2)] },
      '/internal/spaces': { items: [{ id: AREA, name: 'Cafe', kind: 'shared_area', capacity: 100, buildingId: AREA, hasOccupancyCamera: true }] },
    });
    process.env.CAMPUS_SERVICE_URL = peers.url;
    process.env.SIMULATE_EXTERNALS = 'false';
    ctx = await (await import('../src/main.js')).buildApp({ jobs: false });
    await resetSchema(ctx.sql);
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    await ctx?.app.close();
    await peers?.close();
  });

  const counts = async () => (await ctx.sql`select people from counts order by counted_at`).map((c) => c.people);

  it('makes nothing up: no reports, no counts', async () => {
    await ctx.countCycle();
    expect(await counts()).toEqual([]);
    expect(peers.calls.some((c) => c.path.includes('/frame'))).toBe(false);
  });

  it('refuses an unknown key, a wrong number and any extra data such as an image', async () => {
    expect((await report('mdk_bad', { people: 3 })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: '/counters/report', payload: { people: 3 } })).statusCode).toBe(401);
    expect((await report('mdk_one', { people: -1 })).statusCode).toBe(400);
    expect((await report('mdk_one', { people: 3, image: 'x' })).statusCode).toBe(400);
  });

  it('waits until every counter of the area has reported, then stores the sum', async () => {
    expect((await report('mdk_one', { people: 12 })).statusCode).toBe(200);
    await ctx.countCycle();
    expect(await counts()).toEqual([]);
    await report('mdk_two', { people: 30 });
    await ctx.countCycle();
    expect(await counts()).toEqual([42]);
    expect((await ctx.currentAreas())[0]).toMatchObject({ count: 42, status: 'normal' });
  });

  it('marks a silent counter offline and stops counting the area', async () => {
    await ctx.sql`update counter_reports set reported_at = now() - interval '5 minutes' where camera_id = ${C2}`;
    await ctx.countCycle(new Date(Date.now() + 60_000));
    expect(await counts()).toEqual([42]);
    const health = await ctx.sql`select camera_id, online from camera_health order by camera_id`;
    expect(health.map((h) => h.online)).toEqual([true, false]);
    // The last sum must not stay on screen as if it were current.
    expect((await ctx.currentAreas())[0]).toMatchObject({ count: null, unavailableReason: 'camera_offline' });
  });
});
