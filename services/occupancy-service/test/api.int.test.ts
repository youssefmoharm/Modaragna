/** Counting from simulated camera feeds, offline cameras and history (FR 4, FR 5.4), over a real Postgres database. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LIB, CAFE, HALL, BARE, C1, C2, C3] = [id(1), id(11), id(12), id(13), id(21), id(22), id(23)];
const cam = (cid: string, spaceId: string, purpose = 'occupancy') => ({ id: cid, label: `Cam ${cid.slice(-2)}`, purpose, active: true, spaceId, spaceName: 'Cafe', spaceKind: purpose === 'occupancy' ? 'shared_area' : 'lecture_room', capacity: 100, buildingId: LIB });
let cameras = [cam(C1, CAFE), cam(C2, CAFE), cam(C3, id(14), 'attendance')];
const frames: Record<string, number | null> = { [C1]: 10, [C2]: 15, [C3]: 3 };
const space = (sid: string, name: string, hasOccupancyCamera: boolean) => ({ id: sid, name, nameAr: null, kind: 'shared_area', areaType: null, floor: 0, capacity: 50, buildingId: LIB, buildingCode: 'LIB', hasOccupancyCamera });

describe.skipIf(!hasDb)('Occupancy', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/cameras/': (p: string) => {
        const n = frames[p.split('/')[3]!];
        if (n === null || n === undefined) return null;
        const seen = (confidence: number, count: number) => Array.from({ length: count }, () => ({ label: 'person', confidence }));
        return { cameraId: p.split('/')[3], capturedAt: '', detections: [...seen(0.9, n), ...seen(0.3, 2), { label: 'dog', confidence: 0.99 }] };
      },
      '/internal/cameras': () => ({ items: cameras }),
      '/internal/spaces': { items: [space(CAFE, 'Cafe', true), space(HALL, 'Hall', true), space(BARE, 'Terrace', false)] },
    });
  beforeAll(async () => {
    process.env.SIMULATE_EXTERNALS = 'true';
    t = await setup();
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    await t?.close();
  });
  const manager = () => t.as('facility_manager', id(100));

  it('adds up the cameras of an area and keeps only the number (FR 4.2 to 4.4)', async () => {
    await t.ctx.countCycle();
    const rows = await t.ctx.sql`select * from counts`;
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual(['areaId', 'countedAt', 'people']);
    expect(rows[0]).toMatchObject({ areaId: CAFE, people: 25 });
    const { items } = (await manager()('GET', '/areas/current')).body;
    expect(items.map((a: { count: number | null; unavailableReason: string | null }) => [a.count, a.unavailableReason])).toEqual([[25, null], [null, 'no_recent_count'], [null, 'no_camera']]);
  });

  it('shows an area as unavailable once its cameras are silent for over 3 minutes (FR 4.5)', async () => {
    Object.assign(frames, { [C1]: null, [C2]: null });
    await t.ctx.countCycle(new Date(Date.now() + 60_000));
    await t.ctx.sql`update camera_health set offline_since = now() - interval '4 minutes' where not online`;
    const [cafe] = (await t.service('GET', '/internal/current')).body.items;
    expect(cafe).toMatchObject({ count: null, countedAt: null, status: 'unavailable', unavailableReason: 'camera_offline' });
  });

  it('alerts IT administrators once per outage longer than 10 minutes (FR 4.6)', async () => {
    await t.ctx.offlineAlerts();
    expect(t.notified()).toEqual([]);
    await t.ctx.sql`update camera_health set offline_since = now() - interval '11 minutes' where camera_id = ${C1}`;
    await t.ctx.offlineAlerts();
    await t.ctx.offlineAlerts();
    expect(t.notified()).toHaveLength(1);
    expect(t.notified()[0]).toMatchObject({ type: 'camera_offline', roles: ['it_administrator'], params: { camera: 'Cam 21', area: 'Cafe' } });
  });

  it('clears the outage when the camera returns, and forgets removed cameras', async () => {
    Object.assign(frames, { [C1]: 12 });
    cameras = cameras.filter((c) => c.id !== C2);
    await t.ctx.countCycle(new Date(Date.now() + 120_000));
    const { items } = (await t.service('GET', '/internal/camera-health')).body;
    expect(items.map((h: { cameraId: string; online: boolean; alertedAt: string | null }) => [h.cameraId, h.online, h.alertedAt]).sort()).toEqual([[C1, true, null], [C3, true, null]]);
  });

  it('returns history for an area and sums areas for a building (FR 5.4)', async () => {
    await t.ctx.sql`delete from counts`;
    for (const [a, time, n] of [[CAFE, '2026-11-02T10:01:00Z', 10], [CAFE, '2026-11-02T10:02:00Z', 20], [HALL, '2026-11-02T10:03:00Z', 7]] as const)
      await t.ctx.sql`insert into counts (area_id, counted_at, people) values (${a}, ${time}, ${n})`;
    const one = (await manager()('GET', `/areas/${CAFE}/history?from=2026-11-02&to=2026-11-02&bucket=1h`)).body;
    expect(one).toEqual({ bucket: '1h', points: [{ t: '2026-11-02T10:00:00.000Z', avg: 15, max: 20 }] });
    const all = (await manager()('GET', `/buildings/${LIB}/history?from=2026-11-01&to=2026-11-03`)).body;
    expect(all).toMatchObject({ bucket: '1h', capacity: 150, points: [{ avg: 22, max: 27 }] });
    expect((await manager()('GET', `/areas/${CAFE}/history?from=2026-11-02T08:00:00Z&to=2026-11-02T12:00:00Z`)).body.bucket).toBe('5m');
    expect((await manager()('GET', `/areas/${CAFE}/history?from=2025-11-02&to=2026-11-02`)).body.bucket).toBe('1d');
    expect((await manager()('GET', `/areas/${CAFE}/history?from=yesterday&to=2026-11-02`)).status).toBe(400);
  });

  it('serves the other services', async () => {
    const range = { from: '2026-11-02T00:00:00Z', to: '2026-11-03T00:00:00Z', bucket: '15m' };
    expect((await t.service('POST', '/internal/series', { areaIds: [CAFE, HALL], ...range })).body.items).toHaveLength(2);
    expect((await t.service('POST', '/internal/series', { areaIds: [], ...range })).body.items).toEqual([]);
    expect(Number((await t.service('POST', '/internal/history-days', { areaIds: [CAFE] })).body.items[0].days)).toBeGreaterThan(0);
    expect((await t.service('POST', '/internal/history-days', { areaIds: [] })).body.items).toEqual([]);
    expect((await t.service('GET', `/internal/areas/${CAFE}/history-size`)).body.records).toBe(2);
    expect((await t.service('GET', '/internal/privacy')).body).toMatchObject({ countsColumns: ['area_id', 'counted_at', 'people'], storesImages: false });
    expect((await manager()('GET', '/internal/current')).status).toBe(401);
  });

  it('takes no counts from devices while feeds are simulated', async () => {
    expect((await t.ctx.app.inject({ method: 'POST', url: '/counters/report', headers: { authorization: 'Bearer mdk_x' }, payload: { people: 1 } })).statusCode).toBe(409);
  });

  const events = async (type: string) => {
    const rows = await t.ctx.sql`select body from event_outbox where type = ${type} order by seq`;
    return rows.map((r) => JSON.parse(String(r.body)) as { key: string; phase?: string; value?: number; params?: Record<string, unknown>; simulated?: boolean });
  };
  const people = async (n: number) => {
    await t.ctx.sql`delete from counts where counted_at > now() - interval '15 minutes'`;
    await t.ctx.sql`insert into counts (area_id, counted_at, people) values (${CAFE}, now(), ${n})`;
    await t.ctx.sql`update camera_health set online = true, offline_since = null`;
    await t.ctx.watchAreas();
  };

  it('reports crowding when it starts, when it grows and when it ends, and not every minute', async () => {
    for (const n of [40, 45, 45, 46, 61, 20, 20]) await people(n);
    expect((await events('occupancy.over_threshold')).map((e) => e.phase ?? e.value)).toEqual([90, 122, 'cleared']);
    expect((await events('occupancy.over_threshold'))[0]).toMatchObject({ key: CAFE, simulated: true, params: { area: 'Cafe', people: 45, capacity: 50 } });
  });

  it('reports a count far above the usual for that weekday and hour, once', async () => {
    for (let w = 1; w <= 5; w++) await t.ctx.sql`insert into counts (area_id, counted_at, people) values (${CAFE}, now() - make_interval(weeks => ${w}), ${10 + w})`;
    await people(18); // fewer than 20 people is never unusual
    await people(30);
    await people(31);
    expect(await events('occupancy.unusual')).toMatchObject([{ key: CAFE, params: { people: 30, mean: 13 } }]);
    // No number is no verdict: the alarm stays until there is a count again.
    await t.ctx.sql`delete from counts where counted_at > now() - interval '15 minutes'`;
    await t.ctx.watchAreas();
    expect(await events('occupancy.unusual')).toHaveLength(1);
    await people(12);
    expect((await events('occupancy.unusual')).at(-1)).toMatchObject({ phase: 'cleared' });
  });

  it('raises one alarm for a silent camera and clears it when the camera is back', async () => {
    await t.ctx.sql`delete from event_outbox`;
    await t.ctx.sql`delete from watch_state`;
    await t.ctx.sql`update camera_health set online = false, alerted_at = null, offline_since = now() - interval '20 minutes' where camera_id = ${C1}`;
    await t.ctx.offlineAlerts();
    await t.ctx.offlineAlerts();
    expect(await events('occupancy.sensor_offline')).toMatchObject([{ key: C1, informed: ['it_administrator'] }]);
    await t.ctx.sql`update camera_health set online = true, alerted_at = null, offline_since = null where camera_id = ${C1}`;
    await t.ctx.offlineAlerts();
    expect((await events('occupancy.sensor_offline')).at(-1)).toMatchObject({ key: C1, phase: 'cleared' });
    expect((await t.service('GET', '/internal/integrations')).body.items).toEqual([{ key: 'people_counters', state: 'simulated' }]);
  });
});
