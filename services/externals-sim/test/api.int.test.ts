/** The stand-ins for the student system, portal and cameras, over a real Postgres database. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';
import { signatureFor } from '../src/signatures.js';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [CAFE_CAM, ROOM_CAM] = [id(1), id(2)];

describe.skipIf(!hasDb)('Simulated systems', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  const setup = () => testService(async () => (await import('../src/main.js')).buildApp());
  beforeAll(async () => {
    process.env.SIMULATE_EXTERNALS = 'true';
    t = await setup();
    const { sql } = t.ctx;
    await sql`insert into sis_courses (sis_id, code, title, term) values ('S1', 'CS101', 'Databases', '2026-1'), ('S2', 'CS102', 'Networks', '2026-1')`;
    await sql`insert into sis_enrollments values ('S1', '1002'), ('S1', '1001')`;
    for (const [n, name] of [['1001', 'Omar <b>'], ['1002', 'Sara Ali']] as const) await sql`insert into portal_students values (${n}, ${name}, ${signatureFor(n)})`;
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    await t?.close();
  });
  const it_ = () => t.as('it_administrator', id(100));

  it('returns enrolments and photos, always marked as simulated', async () => {
    const sis = (await t.service('GET', '/internal/sis/enrollments')).body;
    expect(sis).toMatchObject({ simulated: true, courses: [{ code: 'CS101', studentNumbers: ['1001', '1002'] }, { code: 'CS102', studentNumbers: [] }] });
    expect((await t.service('POST', '/internal/portal/photos', { studentNumbers: ['1001', '9'] })).body).toMatchObject({ simulated: true, items: [{ studentNumber: '1001' }] });
    expect((await t.service('POST', '/internal/portal/photos', { studentNumbers: [] })).body.items).toEqual([]);
  });

  it('draws a placeholder instead of a photo, with the name made safe', async () => {
    const r = await it_()('GET', '/portal/photos/1001.svg');
    expect(r.headers['content-type']).toContain('image/svg+xml');
    expect(r.body).not.toContain('<b>');
    expect((await it_()('GET', '/portal/photos/9.svg')).status).toBe(404);
  });

  it('gives an occupancy camera people and an attendance camera only expected faces', async () => {
    await t.service('PUT', `/internal/cameras/${CAFE_CAM}/profile`, { capacity: 100, areaType: 'cafeteria', purpose: 'occupancy' });
    await t.service('PUT', `/internal/cameras/${ROOM_CAM}/profile`, { capacity: 30, purpose: 'attendance' });
    const cafe = (await t.service('GET', `/internal/cameras/${CAFE_CAM}/frame?at=2026-11-02T10:45:00Z`)).body;
    expect(cafe.simulated).toBe(true);
    expect(cafe.detections.length).toBeGreaterThan(40); // lunch time
    const room = (await t.service('GET', `/internal/cameras/${ROOM_CAM}/frame?expected=1001,1002&at=2026-11-02T10:45:00Z`)).body;
    expect(room.detections.every((d: { label: string }) => d.label === 'face')).toBe(true);
    expect((await t.service('GET', `/internal/cameras/${id(9)}/frame`)).status).toBe(404);
  });

  it('lets the IT administrator switch a camera off and on', async () => {
    expect((await t.as('student', id(5))('POST', `/sim/cameras/${CAFE_CAM}`, { online: false })).status).toBe(403);
    await it_()('POST', `/sim/cameras/${CAFE_CAM}`, { online: false });
    expect((await t.service('GET', `/internal/cameras/${CAFE_CAM}/frame`)).status).toBe(503);
    expect((await it_()('GET', '/sim/cameras')).body.items.filter((c: { online: boolean }) => !c.online)).toHaveLength(1);
    expect((await it_()('POST', `/sim/cameras/${id(9)}`, { online: false })).status).toBe(404);
    await t.service('DELETE', `/internal/cameras/${CAFE_CAM}`);
    expect((await it_()('GET', '/sim/status')).body).toMatchObject({ simulated: true, counts: { courses: 2, students: 2, cameras: 1 } });
  });

  it('answers nothing in a live installation', async () => {
    process.env.SIMULATE_EXTERNALS = 'false';
    expect((await t.service('GET', '/internal/sis/enrollments')).status).toBe(503);
    expect((await it_()('GET', '/sim/status')).body.simulated).toBe(false);
    process.env.SIMULATE_EXTERNALS = 'true';
  });
});
