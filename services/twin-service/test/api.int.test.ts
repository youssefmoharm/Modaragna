/** The campus picture (FR 5), over a real Postgres database, with the services it gathers from faked. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LIB, ENG, CAFE, HALL, LAB] = [id(1), id(2), id(11), id(12), id(13)];
const area = (areaId: string, buildingId: string, name: string, count: number | null, capacity = 100, floor = 0) => ({ areaId, buildingId, name, nameAr: null, areaType: null, floor, capacity, count, countedAt: null, status: 'normal', unavailableReason: null });
let areas = [area(CAFE, LIB, 'Cafe', 30, 100, 1), area(HALL, LIB, 'Hall', null, 300), area(LAB, ENG, 'Lobby', 20, 50)];
let series: { areaId: string; t: string; avg: number; max: number }[] = [];
let forecastUp = true;

describe.skipIf(!hasDb)('Digital twin', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false }), {
      '/internal/buildings': { items: [{ id: LIB, code: 'LIB', name: 'Library', nameAr: null }, { id: ENG, code: 'ENG', name: 'Engineering', nameAr: null }] },
      '/internal/current': () => ({ items: areas }),
      '/internal/series': () => ({ items: series }),
      '/internal/forecast': () => {
        if (!forecastUp) return null;
        const f = (targetId: string, predicted: number, capacity: number) => ({ targetId, predicted, capacity, lowConfidence: false, historyDays: 20.7, windowStart: '', windowEnd: '' });
        return { areas: [f(CAFE, 44.6, 100)], buildings: [f(LIB, 200, 400)] };
      },
      '/internal/recommendations': { items: [{ id: id(90), buildingId: ENG, kind: 'reduce_cooling_lighting' }] },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  beforeEach(() => { forecastUp = true; });

  it('adds up only the areas that are reporting, and says how many are not', async () => {
    const { status, body } = await t.as('facility_manager', id(100))('GET', '/map');
    expect(status).toBe(200);
    expect(body.buildings[0]).toMatchObject({ code: 'LIB', count: 30, capacity: 400, percent: 30, sharedAreas: 2, unavailableAreas: 1, prediction: { predicted: 200, percent: 50 } });
    expect(body.buildings[1]).toMatchObject({ code: 'ENG', count: 20, percent: 40, prediction: null, openRecommendations: [{ kind: 'reduce_cooling_lighting' }] });
    expect(body.areas[0].prediction).toMatchObject({ predicted: 45, historyDays: 20 });
  });

  it('still shows live counts when forecasts are down', async () => {
    forecastUp = false;
    const { status, body } = await t.as('administrator', id(100))('GET', '/map');
    expect(status).toBe(200);
    expect(body.buildings[0]).toMatchObject({ count: 30, prediction: null });
  });

  it('shows one building with its areas in floor order, and refuses an unknown one', async () => {
    const get = t.as('administrator', id(100));
    expect((await get('GET', `/buildings/${LIB}`)).body.areas.map((a: { name: string }) => a.name)).toEqual(['Hall', 'Cafe']);
    expect((await get('GET', `/buildings/${id(5)}`)).status).toBe(404);
    expect((await get('GET', '/buildings/nope')).status).toBe(400);
  });

  it('is closed to students and to people who are not signed in', async () => {
    expect((await t.as('student', id(101))('GET', '/map')).status).toBe(403);
    expect((await t.ctx.app.inject({ url: '/map' })).statusCode).toBe(401);
  });

  it('finds under-used areas from opening hours only (FR 5.5)', async () => {
    series = [
      { areaId: CAFE, t: '2026-11-02T10:00:00Z', avg: 20, max: 35 },
      { areaId: CAFE, t: '2026-11-02T23:00:00Z', avg: 0, max: 0 }, // 01:00 on campus: closed
      { areaId: LAB, t: '2026-11-02T10:00:00Z', avg: 40, max: 48 },
    ];
    const { body } = await t.as('facility_manager', id(100))('GET', '/utilization?from=2026-11-01&to=2026-11-07');
    expect(body.threshold).toBe(30);
    expect(body.items.map((i: { areaId: string; percent: number | null; underused: boolean }) => [i.areaId, i.percent, i.underused])).toEqual([[CAFE, 20, true], [LAB, 80, false], [HALL, null, false]]);
  });

  it('records when an area became and stopped being overcrowded (FR 5.6)', async () => {
    const get = t.as('facility_manager', id(100));
    const set = async (n: number) => { areas = areas.map((a) => (a.areaId === LAB ? { ...a, count: n } : a)); await t.ctx.trackFlags(); };
    await set(60);
    await set(72);
    await set(65);
    expect((await get('GET', '/map')).body.buildings[1].overcrowdedAreas).toBe(1);
    await set(40);
    const { items } = (await get('GET', '/flags/history')).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ areaId: LAB, peak: 72, capacity: 50 });
    expect(items[0].endedAt).not.toBeNull();
    expect((await get('GET', '/map')).body.buildings[1].overcrowdedAreas).toBe(0);
  });
});
