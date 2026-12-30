/** Timetable import over a real Postgres database, with the other services faked. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';
import { readDay, readTime } from '../src/imports.js';

const id = (n: string) => `00000000-0000-4000-8000-0000000000${n}`;
const hoda = { id: id('a1'), email: 'hoda@test.edu' };
const ali = { id: id('a2'), email: 'ali@test.edu' };
const courses = [
  { id: id('c1'), code: 'CS101', term: 'Fall 2026', instructors: [hoda] },
  { id: id('c2'), code: 'CS102', term: 'Fall 2026', instructors: [hoda, ali] },
  { id: id('c3'), code: 'CS103', term: 'Fall 2026', instructors: [ali] },
  { id: id('c4'), code: 'CS103', term: 'Spring 2027', instructors: [ali] },
];
const spaces = [
  { id: id('e1'), name: 'Hall 1', kind: 'classroom', buildingCode: 'ENG' },
  { id: id('e2'), name: 'Hall 2', kind: 'classroom', buildingCode: 'ENG' },
  { id: id('e3'), name: 'Cafe', kind: 'shared_area', buildingCode: 'ENG' },
];

describe('reading days and times', () => {
  it('accepts what spreadsheets and people write', () => {
    expect(['sun', 'Sunday', ' MON ', 'الأحد', 'الاربعاء', 'someday', ''].map(readDay)).toEqual(['sun', 'sun', 'mon', 'sun', 'wed', null, null]);
    expect(['9:00', '09:00:00', '1:30 PM', '12:00 am', '12:15pm', '24:00', '9', '13:00 pm'].map(readTime)).toEqual([540, 540, 810, 0, 735, null, null, null]);
  });
});

describe.skipIf(!useTestDatabase())('Timetable import with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  const send = (who: string, csv: string, apply = false) =>
    ctx.app.inject({ method: 'POST', url: '/imports/timetable', headers: { authorization: `Bearer ${t[who]}` }, payload: { csv, apply } });
  const count = async () => Number((await ctx.sql`select count(*)::int as n from sessions`)[0]!.n);
  const pushed = () => peers.calls.filter((c) => c.path === '/internal/sessions').length;

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true }, '/internal/sessions': { ok: true }, '/internal/spaces': { items: spaces }, '/internal/courses/teaching': { items: courses },
    });
    for (const name of ['USER', 'CAMPUS', 'NOTIFICATION', 'ATTENDANCE']) process.env[`${name}_SERVICE_URL`] = peers.url;
    ctx = await (await import('../src/main.js')).buildApp({ jobs: false });
    await resetSchema(ctx.sql);
    t.admin = await keys.sign(crypto.randomUUID(), 'administrator');
    t.teacher = await keys.sign(crypto.randomUUID(), 'instructor');
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });

  const csv = [
    'course_code,building_code,room,day,start_time,end_time,term,instructor_email',
    'cs101,eng,hall 1,Sunday,9:00,10:30,,',
    'CS102,ENG,Hall 2,mon,09:00,10:30,,ALI@test.edu',
    'CS102,ENG,Hall 2,tue,09:00,10:30,,',
    'CS103,ENG,Hall 2,tue,09:00,10:30,,',
    'CS103,ENG,Hall 2,tue,09:00,10:30,spring 2027,',
    'CS101,ENG,Hall 9,tue,09:00,10:30,,',
    'CS101,ENG,Cafe,tue,09:00,10:30,,',
    'CS101,ENG,Hall 1,tue,11:00,10:30,,',
    'CS101,ENG,Hall 1,tue,11:00,12:00,,ali@test.edu',
    'CS103,ENG,Hall 1,sun,10:00,11:00,Fall 2026,',
    'CS101,ENG,Hall 2,sun,10:00,11:00,,',
    'cs101,eng,hall 1,Sunday,9:00,10:30,,',
  ].join('\n');

  it('previews with the database rules and keeps nothing', async () => {
    const res = (await send('admin', csv)).json();
    expect(res).toMatchObject({ applied: false, rows: 12, counts: { create: 3, unchanged: 0 } });
    expect(res.errors.map((e: { line: number; reason: string }) => [e.line, e.reason])).toEqual([
      [4, 'needs_instructor'], [5, 'course_needs_term'], [7, 'unknown_room'], [8, 'not_teaching_room'], [9, 'invalid_time'],
      [10, 'instructor_not_assigned'], [11, 'room_clash'], [12, 'instructor_clash'], [13, 'duplicate_row'],
    ]);
    expect(await count()).toBe(0);
    expect(pushed()).toBe(0);
  });

  it('saves the good rows, tells Attendance, and changes nothing the second time', async () => {
    expect((await send('admin', csv, true)).json()).toMatchObject({ applied: true, counts: { create: 3 } });
    expect(await count()).toBe(3);
    expect(pushed()).toBe(3);
    expect((await ctx.sql`select count(*)::int as n from changes where source = 'create'`)[0]!.n).toBe(3);
    expect((await send('admin', csv, true)).json().counts).toEqual({ create: 0, unchanged: 3 });
    expect(await count()).toBe(3);
  });

  it('is for the administrator only, and names a missing column', async () => {
    expect((await send('teacher', csv, true)).statusCode).toBe(403);
    expect((await send('admin', 'course_code,room\nCS101,Hall 1')).json().error.code).toBe('missing_columns');
  });
});
