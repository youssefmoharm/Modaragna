/**
 * The operations assistant over a real database, with peers faked. It must answer only from rows its
 * asker may read, say so when there are none, and refuse what the asker's role cannot see.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';
import { match, normalise } from '../src/assistant.js';
import { campusToday } from '../src/requests.js';

describe('question matching', () => {
  it('maps English and Arabic questions to the fixed set, and nothing else', () => {
    expect(match('Which labs are available right now?').intent).toBe('available_labs');
    expect(match('ما هي المعامل المتاحة الآن؟').intent).toBe('available_labs');
    expect(match('Which building has the highest utilization?').intent).toBe('busiest_building');
    expect(match('أي مبنى لديه أعلى نسبة استخدام؟').intent).toBe('busiest_building');
    expect(match('Show pending urgent requests').intent).toBe('urgent_requests');
    expect(match('الطلبات العاجلة المعلقة').intent).toBe('urgent_requests');
    expect(match('Which labs have the most unauthorized access attempts?').intent).toBe('lab_violations');
    expect(match('Suggest an alternative room for Dr. Hana').intent).toBe('alternative_room');
    expect(match('Which rooms will be overcrowded next week?').intent).toBe('overcrowded_next_week');
    expect(match('ما القاعات المزدحمة الأسبوع القادم').intent).toBe('overcrowded_next_week');
    expect(match('What is the weather like?').intent).toBeNull();
    expect(match('labs').intent).toBeNull();
    expect(normalise('أَهلاً بالمعلّمة')).toBe('اهلا بالمعلمه');
  });
});

const hasDb = useTestDatabase();
const B = '00000000-0000-4000-8000-0000000000b1';
const D = '00000000-0000-4000-8000-0000000000d1';
const U = { hana: '00000000-0000-4000-8000-0000000000a1', omar: '00000000-0000-4000-8000-0000000000a2' };
const R = { e101: '00000000-0000-4000-8000-0000000000e1', e102: '00000000-0000-4000-8000-0000000000e3', lab: '00000000-0000-4000-8000-0000000000e2' };
const C = '00000000-0000-4000-8000-0000000000c1';
const room = (id: string, name: string, kind: string, capacity: number, over: Record<string, unknown> = {}) => ({
  id, name, nameAr: null, kind, capacity, status: 'available', restricted: false, buildingId: B, buildingCode: 'ENG',
  buildingName: 'Engineering', effectiveDepartmentId: D, equipment: [], ...over,
});
const today = campusToday();

describe.skipIf(!hasDb)('Assistant with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  const people = [
    { id: U.hana, fullName: 'Hana Adel', fullNameAr: 'هناء عادل', role: 'instructor', departmentId: D },
    { id: U.omar, fullName: 'Omar Said', fullNameAr: null, role: 'instructor', departmentId: D },
  ];

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/notify': { ok: true },
      '/internal/spaces': { items: [room(R.e101, 'E101', 'classroom', 40), room(R.e102, 'E102', 'classroom', 60), room(R.lab, 'Networks Lab', 'laboratory', 30)] },
      '/internal/buildings': { items: [{ id: B, code: 'ENG', name: 'Engineering', nameAr: null, departmentId: D }] },
      '/internal/users/lookup': { items: people },
      '/internal/users/': (path: string) => {
        const p = people.find((x) => path.includes(x.id));
        return p ? { user: { ...p, email: 'x@test.edu', active: true } } : null;
      },
      '/internal/courses/lookup': { items: [{ id: C, code: 'CS101', title: 'Intro', titleAr: null, enrolled: 30 }] },
      '/internal/occurrence-history': { items: [] },
      '/internal/lab-access/stats': { attempts: [{ spaceId: R.lab, userId: U.omar, decision: 'denied', day: today, n: 4 }], incidents: [] },
      '/internal/maintenance/stats': { items: [] },
      '/internal/current': { items: [] },
    });
    for (const name of ['USER', 'CAMPUS', 'NOTIFICATION', 'ATTENDANCE', 'OCCUPANCY']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp({ jobs: false });
    await resetSchema(ctx.sql);
    t.admin = await keys.sign('00000000-0000-4000-8000-0000000000a5', 'administrator');
    t.it = await keys.sign('00000000-0000-4000-8000-0000000000a6', 'it_administrator');
    t.ins = await keys.sign(U.hana, 'instructor');
    t.fm = await keys.sign('00000000-0000-4000-8000-0000000000a7', 'facility_manager');
    const later = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    await ctx.sql`
      insert into room_requests (requester_id, requester_role, kind, course_id, current_room_id, on_date, weekday, start_min, end_min, expected_size, room_kind,
        equipment, reason_category, purpose, emergency, reason, priority, priority_detail, status)
      values (${U.hana}, 'instructor', 'one_off', ${C}, ${R.e101}, ${later}, 'sun', 780, 840, 45, 'classroom', '{}', 'too_small', 'lecture', false, 'Need a bigger room.', 75, '{}', 'pending')`;
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });
  const ask = (token: string, question: string) => ctx.app.inject({ method: 'POST', url: '/assistant/ask', headers: { cookie: `mod_at=${token}` }, payload: { question } });

  it('answers from rows, naming the route and rule it used', async () => {
    const labs = (await ask(t.admin!, 'Which labs are available now?')).json();
    expect(labs).toMatchObject({ status: 'answered', intent: 'available_labs', source: { route: '/dashboard', rule: 'lab_free_now' } });
    expect(labs.rows).toEqual([{ room: 'ENG Networks Lab', roomAr: null, capacity: 30 }]);
    const v = (await ask(t.it!, 'Which labs have the most violations?')).json();
    expect(v).toMatchObject({ status: 'answered', summary: { params: { room: 'ENG Networks Lab', count: 4 } } });
    const urgent = (await ask(t.admin!, 'الطلبات العاجلة')).json();
    expect(urgent).toMatchObject({ status: 'answered', summary: { key: 'urgent_requests.some', params: { count: 1 } } });
    expect(urgent.rows[0]).toMatchObject({ priority: 75, course: 'CS101', person: 'Hana Adel' });
  });

  it('suggests alternatives for a named instructor, and asks who when no one is named', async () => {
    const who = (await ask(t.admin!, 'Suggest an alternative room')).json();
    expect(who).toMatchObject({ status: 'needs_detail', rows: [{ person: 'Hana Adel', personAr: 'هناء عادل' }] });
    const alt = (await ask(t.admin!, 'اقترح قاعة بديلة لهناء')).json();
    expect(alt).toMatchObject({ status: 'answered', summary: { params: { person: 'Hana Adel' } } });
    expect((await ask(t.admin!, 'Suggest an alternative room for Dr. Han')).json().status).toBe('needs_detail'); // no guessing on part of a name
    const named = (await ask(t.admin!, 'Suggest an alternative room for Hana')).json();
    expect(named).toMatchObject({ status: 'answered', summary: { params: { person: 'Hana Adel', people: 45 } } });
    expect(named.rows.map((r: { room: string }) => r.room)).toEqual(['ENG E102']);
  });

  it('says when there is nothing, instead of answering', async () => {
    const res = (await ask(t.admin!, 'Which rooms will be overcrowded next week?')).json();
    expect(res).toMatchObject({ status: 'no_data', rows: [], summary: { key: 'overcrowded_next_week.none' } });
    expect((await ask(t.admin!, 'Tell me a joke about pizza')).json()).toMatchObject({ status: 'not_understood', rows: [] });
  });

  it('refuses data outside the asker’s role, and refuses roles without the assistant', async () => {
    // IT may use the assistant but not read room requests or room forecasts.
    const urgent = (await ask(t.it!, 'Show pending urgent requests')).json();
    expect(urgent).toMatchObject({ status: 'forbidden', rows: [], source: { route: '/requests?status=open' } });
    expect((await ask(t.it!, 'Which rooms will be overcrowded next week?')).json()).toMatchObject({ status: 'forbidden', rows: [] });
    expect((await ask(t.ins!, 'Which labs are available now?')).statusCode).toBe(403);
    expect((await ask(t.fm!, 'Which labs are available now?')).statusCode).toBe(403);
    const audits = peers.calls.filter((c) => c.path === '/internal/audit' && (c.body as { action: string }).action === 'assistant_asked');
    expect(audits.some((a) => (a.body as { result: string }).result === 'denied')).toBe(true);
  });
});
