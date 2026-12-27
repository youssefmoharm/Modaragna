/** Creating, opening and exporting reports (FR 13), over a real Postgres database, with peers faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LIB, CAFE, HALL, ME] = [id(1), id(11), id(12), id(100)];
const period = { from: '2026-11-01', to: '2026-11-30' };
const columns = ['area_id', 'counted_at', 'people'];
let countsColumns = columns;

describe.skipIf(!hasDb)('Reports', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp(), {
      '/internal/spaces': { items: [['Cafe', 'المقهى', CAFE, 'shared_area'], ['Hall', null, HALL, 'shared_area'], ['Room 1', null, id(13), 'lecture_room']].map(([name, nameAr, sid, kind]) => ({ id: sid, name, nameAr, kind, capacity: 100, buildingId: LIB, buildingCode: 'LIB', buildingName: 'Library' })) },
      '/internal/buildings': { items: [{ id: LIB, code: 'LIB', name: 'Library', nameAr: 'المكتبة' }] },
      '/internal/series': { items: [{ areaId: CAFE, t: '2026-11-02T10:00:00Z', avg: 40, max: 60 }, { areaId: CAFE, t: '2026-11-02T11:00:00Z', avg: 20, max: 30 }, { areaId: HALL, t: '2026-11-02T10:00:00Z', avg: 10, max: 15 }, { areaId: CAFE, t: '2026-11-02T00:00:00Z', avg: 0, max: 0 }] },
      '/internal/report': { items: [{ code: 'LIB', name: 'Library', nameAr: 'المكتبة', kwh: 250.5, readingDays: 2, avgOccupancy: 30, avgOccupancyPercent: 30 }] },
      '/internal/accuracy': { overallAreaErrorPercent: 7.26, buildings: [{ id: LIB, errorPercent: 6.04, samples: 12 }] },
      '/internal/privacy': () => ({ countsColumns, tables: [{ tableName: 'counts', columns: countsColumns }, { tableName: 'records', columns: ['student_id', 'recorded_at'] }], storesImages: false, storesFrames: false }),
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  const admin = () => t.as('administrator', ME);
  const make = async (body: object) => (await admin()('POST', '/', body)).body.report;

  it('averages occupancy over opening hours per area and building (FR 13.1)', async () => {
    const { data } = await make({ type: 'utilization', ...period });
    expect(data.areas).toMatchObject([{ area: 'Cafe', avg: 30, peak: 60, peakPercent: 60 }, { area: 'Hall', avg: 10 }]);
    expect(data.buildings).toMatchObject([{ building: 'LIB', capacity: 200, avg: 35, avgPercent: 17.5, peak: 75 }]);
  });

  it('builds the other reports', async () => {
    expect((await make({ type: 'energy', ...period })).data.items[0].kwh).toBe(250.5);
    expect((await make({ type: 'prediction_accuracy', ...period })).data).toMatchObject({ overallAreaErrorPercent: 7.3, buildings: [{ errorPercent: 6, samples: 12 }] });
    expect((await admin()('POST', '/', { type: 'energy' })).status).toBe(400);
    expect((await admin()('POST', '/', { type: 'energy', from: '2026-11-30', to: '2026-11-01' })).status).toBe(400);
  });

  it('raises the alarm if occupancy data ever holds more than area, time and count (FR 13.4)', async () => {
    const it_ = t.as('it_administrator', id(101));
    const doc = async () => {
      const { report } = (await it_('POST', '/', { type: 'privacy' })).body;
      return (await it_('GET', `/${report.id}`)).body.doc;
    };
    expect((await doc()).notes[0]).toContain('holds no image and no personal identifier');
    countsColumns = [...columns, 'face_image'];
    expect((await doc()).notes[0]).toContain('WARNING');
    countsColumns = columns;
  });

  it('exports in the language of the reader, and records every export (FR 13.5, 11.2)', async () => {
    const r = await make({ type: 'utilization', ...period });
    const get = (q: string) => admin()('GET', `/${r.id}/export?${q}`);
    const csv = await get('format=csv&lang=ar');
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('المكتبة');
    expect((await get('format=csv')).body).toContain('Shared capacity');
    const pdf = await get('lang=ar');
    expect(pdf.headers['content-disposition']).toBe('attachment; filename="modaragna-utilization-2026-11-01.pdf"');
    expect(String(pdf.body).startsWith('%PDF-')).toBe(true);
    expect((await get('format=xls')).status).toBe(400);
    expect((await get('lang=fr')).status).toBe(400);
    expect(await t.ctx.sql`select format from exports order by format`).toEqual([{ format: 'csv' }, { format: 'csv' }, { format: 'pdf' }]);
    expect(t.peers.calls.filter((c) => (c.body as { action?: string })?.action === 'report_exported')).toHaveLength(3);
    expect((await admin()('GET', `/${r.id}?lang=ar`)).body.doc.title).toBe('تقرير استخدام المساحات');
  });

  it('shows each role only its own reports (FR 13.6)', async () => {
    const { access } = (await admin()('GET', '/access')).body;
    for (const role of ['administrator', 'facility_manager', 'it_administrator'] as const) {
      const { types } = (await t.as(role, id(102))('GET', '/')).body;
      expect(types).toEqual(Object.keys(access).filter((k) => access[k].includes(role)));
    }
    const hidden = Object.keys(access).find((k) => !access[k].includes('facility_manager'))!;
    expect((await t.as('facility_manager', id(102))('POST', '/', { type: hidden, ...period })).status).toBe(403);
    const [row] = await t.ctx.sql`select id from reports where type = ${hidden} limit 1`;
    expect((await t.as('facility_manager', id(102))('GET', `/${row!.id}`)).status).toBe(403);
    expect((await admin()('GET', `/${id(9)}`)).status).toBe(404);
    expect((await t.as('student', id(5))('GET', '/')).status).toBe(403);
  });
});
