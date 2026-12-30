/**
 * Laboratory access control and IT alerts over a real Postgres database, with peers faked.
 * Covers the lab scenarios of the smart campus brief. Skipped when no test database is configured.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakePeers, resetSchema, testKeys, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const CSE = '00000000-0000-4000-8000-0000000000d1';
const SCI = '00000000-0000-4000-8000-0000000000d2';
const U = {
  insCse: '00000000-0000-4000-8000-0000000000b1',
  insSci: '00000000-0000-4000-8000-0000000000b2',
  ta: '00000000-0000-4000-8000-0000000000b3',
  admin: '00000000-0000-4000-8000-0000000000b4',
  it: '00000000-0000-4000-8000-0000000000b5',
};
const profiles: Record<string, { role: string; departmentId: string | null; fullName: string }> = {
  [U.insCse]: { role: 'instructor', departmentId: CSE, fullName: 'Hana' },
  [U.insSci]: { role: 'instructor', departmentId: SCI, fullName: 'Omar' },
  [U.ta]: { role: 'teaching_assistant', departmentId: CSE, fullName: 'Mohamed' },
  [U.admin]: { role: 'administrator', departmentId: null, fullName: 'Mariam' },
  [U.it]: { role: 'it_administrator', departmentId: null, fullName: 'Nour' },
};

/** The next campus teaching day (not Friday) at 10:00 Cairo time, which is 08:00 UTC. */
function openTime() {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 5) d.setUTCDate(d.getUTCDate() + 1);
  return `${d.toISOString().slice(0, 10)}T08:00:00Z`;
}

describe.skipIf(!hasDb)('Laboratory access with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/main.js').buildApp>>;
  let peers: Awaited<ReturnType<typeof fakePeers>>;
  const t: Record<string, string> = {};
  let lab: string;
  let classroom: string;
  const at = openTime();

  beforeAll(async () => {
    const keys = await testKeys();
    peers = await fakePeers(keys.jwk, {
      '/internal/audit': { ok: true },
      '/internal/notify': { ok: true },
      '/internal/events': { ok: true },
      '/internal/departments/': { department: { id: CSE, code: 'CSE' } },
      '/internal/users/lookup': { items: Object.entries(profiles).map(([id, p]) => ({ id, fullName: p.fullName, fullNameAr: null })) },
      '/internal/users/': (path: string) => {
        const id = path.split('/')[3]!;
        const p = profiles[id];
        return p ? { user: { id, email: `${p.fullName.toLowerCase()}@test.edu`, active: true, ...p } } : null;
      },
    });
    for (const name of ['USER', 'EXTERNALS', 'OCCUPANCY', 'ATTENDANCE', 'NOTIFICATION']) process.env[`${name}_SERVICE_URL`] = peers.url;
    const { buildApp } = await import('../src/main.js');
    ctx = await buildApp({ jobs: false });
    await resetSchema(ctx.sql);
    for (const [k, id] of Object.entries(U)) t[k] = await keys.sign(id, profiles[id]!.role as Parameters<typeof keys.sign>[1]);
    const [b] = await ctx.sql`insert into buildings (code, name, latitude, longitude, plan_x, plan_y, plan_w, plan_h, department_id)
      values ('ENG', 'Engineering', 30, 31, 0, 0, 10, 10, ${CSE}) returning id`;
    const [l] = await ctx.sql`insert into spaces (building_id, name, kind, floor, capacity, restricted) values (${b!.id as string}, 'Networks Lab', 'laboratory', 3, 30, true) returning id`;
    const [c] = await ctx.sql`insert into spaces (building_id, name, kind, floor, capacity) values (${b!.id as string}, 'E101', 'classroom', 1, 40) returning id`;
    lab = String(l!.id);
    classroom = String(c!.id);
  });
  afterAll(async () => {
    await ctx?.app.close();
    await peers?.close();
  });

  const post = (url: string, token: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: { cookie: `mod_at=${token}` }, payload });
  const get = (url: string, token: string) => ctx.app.inject({ method: 'GET', url, headers: { cookie: `mod_at=${token}` } });
  const simulate = (userId: string, when = at) => post('/lab-access/simulate', t.it!, { userId, spaceId: lab, at: when });
  const alerts = () => peers.calls.filter((c) => c.path === '/internal/notify' && (c.body as { type: string }).type === 'lab_access_alert');

  it('lets an instructor of the lab’s department in, recorded as a simulated event', async () => {
    const res = await simulate(U.insCse);
    expect(res.statusCode).toBe(200);
    expect(res.json().attempt).toMatchObject({ decision: 'allowed', rule: 'department', simulated: true, verifiedPhysical: false, source: 'it_simulator' });
  });

  it('refuses a teaching assistant, opens an incident and alerts IT; repeats escalate one incident to high', async () => {
    const first = (await simulate(U.ta)).json();
    expect(first.attempt).toMatchObject({ decision: 'denied', rule: 'ta_needs_grant', entryRecorded: false });
    expect(first.incident).toMatchObject({ severity: 'medium', attemptCount: 1 });
    expect(alerts().at(-1)!.body).toMatchObject({ roles: ['it_administrator'], titleKey: 'lab_access_alert.title.medium', bodyKey: 'lab_access_alert.body.ta_needs_grant' });
    await simulate(U.ta);
    const third = (await simulate(U.ta)).json();
    expect(third.incident).toMatchObject({ id: first.incident.id, severity: 'high', attemptCount: 3 });
    expect(alerts().at(-1)!.body).toMatchObject({ titleKey: 'lab_access_alert.title.high' });
    const [n] = await ctx.sql`select count(*)::int as n from lab_incidents where user_id = ${U.ta}`;
    expect(n!.n).toBe(1);
  });

  it('refuses outside opening hours with a low-severity alert', async () => {
    const night = at.replace('T08:00:00Z', 'T20:00:00Z'); // 22:00 on campus
    const res = (await simulate(U.insCse, night)).json();
    expect(res.attempt).toMatchObject({ decision: 'denied', rule: 'outside_hours' });
    expect(res.incident.severity).toBe('low');
  });

  it('an instructor of another department asks for access; the administrator grants it for a limited time', async () => {
    expect((await simulate(U.insSci)).json().attempt.rule).toBe('other_department');
    const ask = await post('/lab-access/grant-requests', t.insSci!, { spaceId: lab, reason: 'Joint networking project with the CSE department.' });
    expect(ask.statusCode).toBe(201);
    expect((await post('/lab-access/grant-requests', t.insSci!, { spaceId: lab, reason: 'Asking a second time for the same lab.' })).json().error.code).toBe('already_requested');
    // A TA may not ask for lab access at all.
    expect((await post('/lab-access/grant-requests', t.ta!, { spaceId: lab, reason: 'I would like to use the lab please.' })).statusCode).toBe(403);
    const until = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const ok = await post(`/lab-access/grants/${ask.json().grant.id}/decision`, t.admin!, { decision: 'approve', validUntil: until });
    expect(ok.json().grant.status).toBe('active');
    expect((await simulate(U.insSci)).json().attempt).toMatchObject({ decision: 'allowed', rule: 'grant' });
    // After it ends, access ends.
    const later = new Date(Date.now() + 5 * 86_400_000);
    while (later.getUTCDay() === 5) later.setUTCDate(later.getUTCDate() + 1);
    const res = await simulate(U.insSci, `${later.toISOString().slice(0, 10)}T08:00:00Z`);
    expect(res.json().attempt.rule).toBe('other_department');
  });

  it('the administrator grants a TA temporary access directly, and can revoke it', async () => {
    const g = await post('/lab-access/grants', t.admin!, { spaceId: lab, userId: U.ta, reason: 'Lab assistant for the networks course this week.', validUntil: new Date(Date.now() + 3 * 86_400_000).toISOString() });
    expect(g.statusCode).toBe(201);
    expect((await simulate(U.ta)).json().attempt).toMatchObject({ decision: 'allowed', rule: 'grant' });
    expect((await post(`/lab-access/grants/${g.json().grant.id}/revoke`, t.admin!, { note: 'Course week ended.' })).statusCode).toBe(200);
    expect((await simulate(U.ta)).json().attempt.decision).toBe('denied');
    // IT may not grant access.
    expect((await post('/lab-access/grants', t.it!, { spaceId: lab, userId: U.ta, reason: 'Trying to grant from IT.' })).statusCode).toBe(403);
  });

  it('IT acknowledges, investigates and resolves an incident with a written resolution', async () => {
    const [inc] = await ctx.sql`select id from lab_incidents where user_id = ${U.ta} order by created_at limit 1`;
    const act = (token: string, body: object) => post(`/incidents/${inc!.id}/actions`, token, body);
    expect((await act(t.admin!, { action: 'acknowledged' })).statusCode).toBe(403);
    expect((await act(t.it!, { action: 'acknowledged' })).json().incident.status).toBe('acknowledged');
    expect((await act(t.it!, { action: 'investigating', text: 'Called the TA; they were sent by the instructor.' })).json().incident.status).toBe('investigating');
    expect((await act(t.it!, { action: 'resolved', text: '' })).statusCode).toBe(400);
    expect((await act(t.it!, { action: 'resolved', text: 'Grant issued by the administrator; no misuse.' })).json().incident.status).toBe('resolved');
    const detail = (await get(`/incidents/${inc!.id}`, t.admin!)).json();
    expect(detail.notes.map((n: { action: string }) => n.action)).toEqual(['acknowledged', 'investigating', 'resolved']);
    // Three refusals at first, and one more after the grant was revoked, all within 15 minutes.
    expect(detail.attempts.length).toBe(4);
    expect((await get('/incidents', t.insCse!)).statusCode).toBe(403);
    const sum = (await get('/lab-access/summary', t.it!)).json();
    expect(sum.highIncidents).toBe(0);
    expect(sum.denied7d).toBeGreaterThanOrEqual(5);
    expect((await get('/lab-access/summary', t.insCse!)).statusCode).toBe(403);
  });

  it('never stores a refusal as an entry, never claims a physical event, and keeps attempts append-only', async () => {
    await expect(ctx.sql`insert into lab_access_attempts (space_id, user_id, decision, reason, rule, source, entry_recorded, actor_id)
      values (${lab}, ${U.ta}, 'denied', 'x', 'ta_needs_grant', 'it_simulator', true, ${U.it})`).rejects.toThrow(/check/);
    await expect(ctx.sql`insert into lab_access_attempts (space_id, user_id, decision, reason, rule, source, verified_physical, actor_id)
      values (${lab}, ${U.insCse}, 'allowed', 'x', 'department', 'it_simulator', true, ${U.it})`).rejects.toThrow(/check/);
    await expect(ctx.sql`insert into lab_access_attempts (space_id, user_id, decision, reason, rule, source, actor_id)
      values (${lab}, ${U.insCse}, 'allowed', 'x', 'department', 'door_reader', ${U.it})`).rejects.toThrow(/check/);
    await expect(ctx.sql`update lab_access_attempts set decision = 'allowed'`).rejects.toThrow(/append-only/);
    // An allowed attempt without a rule that permits it is refused too.
    await expect(ctx.sql`insert into lab_access_attempts (space_id, user_id, decision, reason, rule, source, actor_id)
      values (${lab}, ${U.ta}, 'allowed', 'x', 'ta_needs_grant', 'it_simulator', ${U.it})`).rejects.toThrow(/check/);
  });

  it('keeps simulation with IT, policies with the administrator, and access control to laboratories', async () => {
    expect((await post('/lab-access/simulate', t.insCse!, { userId: U.ta, spaceId: lab })).statusCode).toBe(403);
    expect((await post('/lab-access/simulate', t.it!, { userId: U.ta, spaceId: classroom })).json().error.code).toBe('not_a_laboratory');
    const policy = { accessDays: ['sun', 'mon'], openTime: '09:00', closeTime: '17:00' };
    expect((await ctx.app.inject({ method: 'PUT', url: `/lab-access/labs/${lab}/policy`, headers: { cookie: `mod_at=${t.it}` }, payload: policy })).statusCode).toBe(403);
    const ok = await ctx.app.inject({ method: 'PUT', url: `/lab-access/labs/${lab}/policy`, headers: { cookie: `mod_at=${t.admin}` }, payload: policy });
    expect(ok.json().lab).toMatchObject({ accessDays: ['sun', 'mon'], openTime: '09:00', closeTime: '17:00' });
    // Instructors see whether they would be let in now, and why.
    const mine = (await get('/lab-access/labs', t.insCse!)).json().items[0];
    expect(mine).toHaveProperty('now.rule');
    // A laboratory with access history cannot be deleted.
    const del = await ctx.app.inject({ method: 'DELETE', url: `/spaces/${lab}?confirm=true`, headers: { cookie: `mod_at=${t.admin}` } });
    expect(del.json().error.code).toBe('space_has_access_history');
  });

  const events = async (type: string) => {
    await ctx.outbox.flush();
    return peers.calls.filter((c) => c.path === '/internal/events' && (c.body as { type: string }).type === type).map((c) => c.body as { key: string; phase?: string });
  };
  it('reports each incident to the Smart Alarm and clears it when IT resolves it', async () => {
    const all = await events('lab.incident');
    expect(all[0]).toMatchObject({ simulated: true, informed: ['it_administrator'], params: { lab: 'ENG Networks Lab' } });
    const [done] = await ctx.sql`select id from lab_incidents where user_id = ${U.ta} and status = 'resolved' limit 1`;
    expect(all.filter((e) => e.key === done!.id).at(-1)).toMatchObject({ phase: 'cleared' });
  });

  it('warns the administrator once before long access ends, and clears it on revocation', async () => {
    const [g] = await ctx.sql`insert into lab_access_grants (space_id, user_id, status, reason, valid_from, valid_until, requested_by, decided_by)
      values (${lab}, ${U.insSci}, 'active', 'A whole term of labs.', now() - interval '30 days', now() + interval '2 days', ${U.admin}, ${U.admin}) returning id`;
    await ctx.expiringGrants();
    await ctx.expiringGrants();
    const mine = async () => (await events('lab.grant_expiring')).filter((e) => e.key === g!.id);
    expect(await mine()).toMatchObject([{ params: { lab: 'ENG Networks Lab', due: expect.any(String) } }]);
    await post(`/lab-access/grants/${g!.id as string}/revoke`, t.admin!, { note: 'The term ended early.' });
    expect((await mine()).at(-1)).toMatchObject({ phase: 'cleared' });
  });
});
