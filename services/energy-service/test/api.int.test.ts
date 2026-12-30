/** Energy recommendations, thresholds and meter readings (FR 7), over a real Postgres database, with peers faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LIB, ENG, CAFE, LOBBY, ME] = [id(1), id(2), id(11), id(12), id(100)];
let live: Record<string, number | null> = { [CAFE]: 5, [LOBBY]: 40 };
let predicted: Record<string, number> = { [LIB]: 10, [ENG]: 45 };

describe.skipIf(!hasDb)('Energy', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/buildings': { items: [{ id: LIB, code: 'LIB', name: 'Library', nameAr: 'المكتبة' }, { id: ENG, code: 'ENG', name: 'Engineering', nameAr: null }] },
      '/internal/spaces': { items: [{ id: CAFE, buildingId: LIB, kind: 'shared_area', capacity: 100 }, { id: LOBBY, buildingId: ENG, kind: 'shared_area', capacity: 50 }, { id: id(13), buildingId: LIB, kind: 'lecture_room', capacity: 80 }] },
      '/internal/current': () => ({ items: [{ areaId: CAFE, buildingId: LIB, capacity: 100, count: live[CAFE] }, { areaId: LOBBY, buildingId: ENG, capacity: 50, count: live[LOBBY] }] }),
      '/internal/forecast': () => ({ buildings: Object.entries(predicted).map(([targetId, p]) => ({ targetId, predicted: p, capacity: 100, lowConfidence: false })) }),
      '/internal/series': (_p: string, b: unknown) => ({
        items: (b as { areaIds: string[] }).areaIds.flatMap((areaId) => [
          { areaId, t: '2026-11-02T08:00:00Z', avg: 20 },
          { areaId, t: '2026-11-02T09:00:00Z', avg: 40 },
          { areaId, t: '2026-11-02T01:00:00Z', avg: 0 }, // closed
        ]),
      }),
    });
  beforeAll(async () => {
    t = await setup();
    await t.ctx.sql`insert into thresholds default values`;
  });
  afterAll(() => t?.close());
  const manager = () => t.as('facility_manager', ME);
  const open = async () => (await manager()('GET', '/recommendations')).body.items;

  it('recommends one action per building and tells facility managers once (FR 7.1, 7.2)', async () => {
    await t.ctx.checkCycle();
    await t.ctx.checkCycle();
    const items = await open();
    expect(items.map((r: { buildingId: string; kind: string }) => [r.buildingId, r.kind]).sort()).toEqual([[LIB, 'reduce_cooling_lighting'], [ENG, 'prepare_additional_cooling']]);
    expect(items.find((r: { buildingId: string }) => r.buildingId === LIB)).toMatchObject({ currentPercent: 5, predictedPercent: 10, rule: 'current < 20% and predicted < 20%' });
    expect(t.notified()).toHaveLength(2);
    expect(t.notified()[0]).toMatchObject({ roles: ['facility_manager'], params: { building: 'Library' } });
  });

  it('gives no advice about a building with a silent camera', async () => {
    await t.ctx.sql`delete from recommendations`;
    live = { [CAFE]: null, [LOBBY]: 20 };
    predicted = { [LIB]: 1, [ENG]: 20 };
    await t.ctx.checkCycle();
    expect(await open()).toEqual([]);
    live = { [CAFE]: 1, [LOBBY]: 20 };
    expect((await t.service('POST', '/internal/run')).status).toBe(200);
    expect(await open()).toHaveLength(1);
  });

  it('records who accepted a recommendation, once (FR 7.5 to 7.7)', async () => {
    const [r] = await open();
    expect((await t.as('student', id(5))('POST', `/recommendations/${r.id}/decision`, { decision: 'accepted' })).status).toBe(403);
    const done = await manager()('POST', `/recommendations/${r.id}/decision`, { decision: 'accepted', note: 'After 6 pm' });
    expect(done.status).toBe(200);
    expect((await manager()('POST', `/recommendations/${r.id}/decision`, { decision: 'dismissed' })).status).toBe(409);
    expect((await manager()('POST', `/recommendations/${id(77)}/decision`, { decision: 'dismissed' })).status).toBe(404);
    const { items } = (await manager()('GET', `/recommendations?status=accepted&buildingId=${LIB}`)).body;
    expect(items[0]).toMatchObject({ decidedBy: ME, decidedByName: ME, decisionNote: 'After 6 pm' });
    expect(t.peers.calls.some((c) => c.path === '/internal/audit' && (c.body as { action: string }).action.startsWith('energy'))).toBe(true);
  });

  it('changes the limits, and refuses a low limit above the high one', async () => {
    expect((await manager()('PUT', '/thresholds', { lowPercent: 60, highPercent: 40 })).status).toBe(400);
    expect((await manager()('PUT', '/thresholds', { lowPercent: 10, highPercent: 90 })).body.thresholds).toMatchObject({ lowPercent: 10, highPercent: 90, updatedByName: ME });
    expect((await manager()('GET', '/thresholds')).body.thresholds).toMatchObject({ lowPercent: 10 });
  });

  it('stores valid meter readings and lists the lines it refused (FR 7.10)', async () => {
    const up = (csv: string, buildingId = LIB) => manager()('POST', '/readings/upload', { buildingId, filename: 'nov.csv', csv });
    const r = await up('date,kwh\n2026-11-01,120.5\n2026-11-02,130\n2026-11-02,140\n02/11/2026,5\n2026-11-03,-4\n');
    expect(r).toMatchObject({ status: 201, body: { accepted: 2, rejected: 3 } });
    expect(r.body.errors.map((e: { line: number; reason: string }) => [e.line, e.reason])).toEqual([[4, 'duplicate_date'], [5, 'invalid_date'], [6, 'negative']]);
    expect((await up('date,kwh\n')).body.error.code).toBe('empty_file');
    expect((await up('2026-11-01,1', id(9))).body.error.code).toBe('unknown_building');
    expect((await manager()('GET', '/uploads')).body.items).toHaveLength(1);
  });

  it('compares energy with occupancy per day, counting opening hours only (FR 7.11)', async () => {
    const { days } = (await manager()('GET', `/comparison?buildingId=${LIB}&from=2026-11-01&to=2026-11-03`)).body;
    expect(days).toEqual([
      { date: '2026-11-01', kwh: 120.5, avgOccupancy: null, occupancyPercent: null },
      { date: '2026-11-02', kwh: 130, avgOccupancy: 30, occupancyPercent: 30 },
      { date: '2026-11-03', kwh: null, avgOccupancy: null, occupancyPercent: null },
    ]);
    const { items } = (await t.service('POST', '/internal/report', { from: '2026-11-01', to: '2026-11-03' })).body;
    expect(items[0]).toMatchObject({ code: 'LIB', nameAr: 'المكتبة', kwh: 250.5, readingDays: 2, avgOccupancy: 30 });
    expect(items[1]).toMatchObject({ code: 'ENG', kwh: null, readingDays: 0, avgOccupancyPercent: 60 });
    expect((await t.service('GET', '/internal/recommendations')).status).toBe(200);
  });
});
