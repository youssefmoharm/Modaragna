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
      '/internal/attendance/report': { corrections: 2, classes: [{ courseId: id(21), heldOn: '2026-11-02', present: 6, late: 2 }, { courseId: id(21), heldOn: '2026-11-09', present: 4, late: 0 }] },
      '/internal/courses': { items: [{ id: id(21), code: 'DBS', title: 'Databases', titleAr: 'قواعد البيانات', enrolled: 10 }, { id: id(22), code: 'NET', title: 'Networks', titleAr: null, enrolled: 5 }] },
      '/internal/timetable/report': {
        totals: { classes: 1, meetings: 4, bookings: 0, cancelled: 1, added: 1, moved: 0, removed: 0 }, byDay: [{ weekday: 'mon', classes: 1, meetings: 4, hours: 6 }], byInstructor: [], conflicts: [], requests: [{ status: 'approved', count: 3, averagePriority: 20, averageHours: 5 }],
        cancellations: [{ date: '2026-11-09', course: 'DBS', room: 'LIB Room 1', roomAr: 'LIB قاعة 1', startTime: '10:00', endTime: '11:00', reason: 'Travelling' }],
        rooms: [{ name: 'Room 1', nameAr: 'قاعة 1', building: 'LIB', kind: 'classroom', capacity: 40, status: 'available', timePercent: 12.5, classesHeld: 4, averagePresent: 30, seatFillPercent: 75, underused: true, crowded: false }],
      },
      '/internal/maintenance/report': {
        totals: { reported: 5, resolved: 3, late: 1, reopened: 0, medianHours: 6.5 }, byBuilding: [{ code: 'LIB', name: 'Library', nameAr: 'المكتبة', reported: 5, resolved: 3, late: 1, averageHours: 8 }], byCategory: [{ category: 'electrical', reported: 5, resolved: 3, late: 1, averageHours: 8 }],
        byPriority: [], technicians: [], recurring: [{ buildingCode: 'LIB', spaceName: 'Room 1', equipmentName: null, category: 'electrical', n: 3 }], overdue: [],
      },
      '/internal/alarms/report': { items: [{ type: 'occupancy.over_threshold', category: 'occupancy', raised: 4, serious: 1, resolved: 4, escalated: 0, acknowledgeMinutes: 3, resolveMinutes: 40 }, { type: 'lab.incident', category: 'lab_access', raised: 2, serious: 0, resolved: 1, escalated: 0, acknowledgeMinutes: null, resolveMinutes: null }] },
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

  it('adds up attendance per course and per week, late students included', async () => {
    const { data } = await make({ type: 'attendance', ...period });
    expect(data.courses).toEqual([{ code: 'DBS', title: 'Databases', titleAr: 'قواعد البيانات', enrolled: 10, held: 2, present: 10, late: 2, absent: 8, percent: 60 }]);
    // Weeks start on Saturday.
    expect(data.weeks.map((w: { week: string; percent: number }) => [w.week, w.percent])).toEqual([['2026-10-31', 80], ['2026-11-07', 40]]);
  });

  // One test for each report: every one writes two PDFs, which takes seconds on a busy build machine.
  it.each(['rooms', 'attendance', 'timetable', 'maintenance', 'operations'])('lays out the %s report in both languages, and exports it', async (type) => {
    const r = await make({ type, ...period });
    for (const lang of ['en', 'ar']) {
      const { doc } = (await admin()('GET', `/${r.id}?lang=${lang}`)).body;
      const text = [doc.title, ...doc.notes, ...doc.tables.flatMap((x: { title: string; columns: { label: string }[] }) => [x.title, ...x.columns.map((c) => c.label)])];
      for (const s of text) {
        expect(s, `${type} ${lang}`).toBeTruthy();
        if (lang === 'ar') expect(s, `${type}: ${s}`).toMatch(/[\u0600-\u06FF]/);
      }
      expect(JSON.stringify(doc)).not.toContain('undefined');
      expect(String((await admin()('GET', `/${r.id}/export?lang=${lang}`)).body).startsWith('%PDF-')).toBe(true);
    }
    await t.ctx.sql`delete from reports where id = ${r.id as string}`;
  });

  it('shows a facility manager only the alarms of their own fields, even in a report the administrator made', async () => {
    const r = await make({ type: 'operations', ...period });
    const names = async (role: 'administrator' | 'facility_manager') => (await t.as(role, ME)('GET', `/${r.id}`)).body.doc.tables[0].rows.map((x: { alarm: string }) => x.alarm);
    expect(await names('administrator')).toEqual(['Area near or over its limit', 'Refused laboratory entry']);
    expect(await names('facility_manager')).toEqual(['Area near or over its limit']);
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
    expect(t.peers.calls.filter((c) => (c.body as { action?: string; detail?: { reportId?: string } })?.action === 'report_exported' && (c.body as { detail: { reportId: string } }).detail.reportId === r.id)).toHaveLength(3);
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
