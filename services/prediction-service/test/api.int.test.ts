/** Next-hour forecasts and their measured error (FR 6), over a real Postgres database, with peers faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LIB, CAFE, HALL, NEW] = [id(1), id(11), id(12), id(13)];
const SLOT = 15 * 60_000;
let areas = [{ areaId: CAFE, name: 'Cafe', buildingId: LIB, capacity: 100, count: 95 as number | null }, { areaId: HALL, name: 'Hall', buildingId: LIB, capacity: 100, count: 85 as number | null }];
const level: Record<string, number> = { [CAFE]: 95, [HALL]: 85 };

describe.skipIf(!hasDb)('Occupancy forecasts', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/current': () => ({ items: areas }),
      '/internal/buildings': { items: [{ id: LIB, code: 'LIB', name: 'Library', nameAr: null }] },
      '/internal/spaces': { items: [{ id: CAFE, buildingId: LIB, kind: 'shared_area' }, { id: HALL, buildingId: LIB, kind: 'shared_area' }, { id: id(20), buildingId: LIB, kind: 'lecture_room' }] },
      '/internal/history-days': { items: [{ areaId: CAFE, days: 25 }, { areaId: HALL, days: 3 }] },
      '/internal/series': (_p: string, b: unknown) => {
        const { areaIds, from, to } = b as { areaIds: string[]; from: string; to: string };
        const items: { areaId: string; t: string; avg: number }[] = [];
        for (let s = Math.ceil(Date.parse(from) / SLOT) * SLOT; s < Date.parse(to); s += SLOT) for (const areaId of areaIds) if (level[areaId]) items.push({ areaId, t: new Date(s).toISOString(), avg: level[areaId]! });
        return { items };
      },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  const admin = () => t.as('administrator', id(100));

  it('forecasts areas and adds them up per building, marking short history as low confidence', async () => {
    await t.ctx.forecastCycle();
    const { body } = await admin()('GET', '/forecast');
    const cafe = body.areas.find((a: { targetId: string }) => a.targetId === CAFE);
    const hall = body.areas.find((a: { targetId: string }) => a.targetId === HALL);
    expect(cafe.lowConfidence).toBe(false);
    expect(hall.lowConfidence).toBe(true);
    expect(cafe.predicted).toBeGreaterThan(85);
    expect(body.buildings).toHaveLength(1);
    expect(body.buildings[0]).toMatchObject({ targetId: LIB, capacity: 200, lowConfidence: true });
    expect(body.buildings[0].predicted).toBeCloseTo(cafe.predicted + hall.predicted, 1);
  });

  it('warns administrators and facility managers about a building expected to be over 80% full', () => {
    expect(t.notified()).toHaveLength(1);
    expect(t.notified()[0]).toMatchObject({ type: 'occupancy_forecast_high', roles: ['administrator', 'facility_manager'], params: { building: 'Library' } });
  });

  it('replaces the forecast of the same quarter hour, and skips an area with nothing to go on', async () => {
    areas = [...areas, { areaId: NEW, name: 'New', buildingId: LIB, capacity: 40, count: null }];
    expect((await t.service('POST', '/internal/run')).status).toBe(200);
    const { areas: got } = (await t.service('GET', '/internal/forecast')).body;
    expect(got.map((a: { targetId: string }) => a.targetId).sort()).toEqual([CAFE, HALL]);
  });

  it('compares past forecasts with what happened (FR 6.4)', async () => {
    const start = new Date(Math.floor(Date.now() / SLOT) * SLOT - 2 * 3_600_000);
    const end = new Date(start.getTime() + 3_600_000);
    await t.ctx.sql`delete from predictions`;
    for (const [kind, target, p, cap] of [['area', CAFE, 85, 100], ['area', HALL, 85, 100], ['building', LIB, 200, 200]] as const)
      await t.ctx.sql`insert into predictions (target_kind, target_id, window_start, window_end, predicted, capacity, history_days, low_confidence) values (${kind}, ${target}, ${start}, ${end}, ${p}, ${cap}, 20, false)`;
    await t.ctx.settleActuals();
    const { body } = await admin()('GET', '/accuracy?hours=24');
    // Cafe is off by 10 people in 100, Hall by none; the building by 20 in 200.
    expect(body).toMatchObject({ samples: 2, overallAreaErrorPercent: 5, buildings: [{ id: LIB, errorPercent: 10, samples: 1 }] });
    const range = { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date().toISOString() };
    expect((await t.service('POST', '/internal/accuracy', range)).body.overallAreaErrorPercent).toBe(5);
    await t.ctx.settleActuals(); // nothing left to settle
  });

  it('reports no accuracy when nothing has been measured, and does nothing without areas', async () => {
    await t.ctx.sql`delete from predictions`;
    areas = [];
    await t.ctx.forecastCycle();
    expect((await admin()('GET', '/accuracy')).body).toMatchObject({ samples: 0, overallAreaErrorPercent: null });
    expect((await admin()('GET', '/accuracy?hours=0')).status).toBe(400);
    expect((await t.as('student', id(5))('GET', '/forecast')).status).toBe(403);
  });
});
