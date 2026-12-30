/**
 * Integration tests: the real User Service over a real Postgres database.
 * Needs the test database (scripts/test-db.sh); skipped with a message when none is configured.
 */
import { generateKeyPairSync, createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hash } from '@node-rs/argon2';
import { resetSchema, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const PASSWORD = 'Correct-horse-42';

describe.skipIf(!hasDb)('User Service with a real database', () => {
  let app: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>['app'];
  let sql: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>['sql'];
  const ids: Record<string, string> = {};

  // Sign-in is rate limited per address; give each test request its own.
  let n = 0;
  const login = (email: string, password = PASSWORD) =>
    app.inject({ method: 'POST', url: '/auth/login', payload: { email, password }, remoteAddress: `10.0.0.${++n}` });
  const cookieOf = (res: { cookies: { name: string; value: string }[] }, name: string) => res.cookies.find((c) => c.name === name)?.value;
  const as = async (email: string) => {
    const res = await login(email);
    expect(res.statusCode).toBe(200);
    return { cookie: `mod_at=${cookieOf(res, 'mod_at')}; mod_rt=${cookieOf(res, 'mod_rt')}`, refresh: cookieOf(res, 'mod_rt')! };
  };

  beforeAll(async () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    process.env.JWT_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const { config } = await import('../src/config.js');
    const { buildApp } = await import('../src/app.js');
    const ctx = await buildApp(config(), { jobs: false });
    app = ctx.app;
    sql = ctx.sql;
    await resetSchema(sql);
    const pw = await hash(PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    for (const [key, email, role] of [
      ['it', 'it@test.edu', 'it_administrator'],
      ['admin', 'admin@test.edu', 'administrator'],
      ['ta', 'ta@test.edu', 'teaching_assistant'],
      ['student', 'student@test.edu', 'student'],
      ['instructor', 'teacher@test.edu', 'instructor'],
    ] as const) {
      const [u] = await sql`insert into users (email, full_name, role, student_number) values (${email}, ${key}, ${role}, ${role === 'student' ? '2026001' : null}) returning id`;
      ids[key] = String(u!.id);
      await sql`insert into credentials (user_id, password_hash) values (${ids[key]!}, ${pw})`;
    }
  });
  afterAll(async () => {
    await app?.close();
  });

  it('signs in with httpOnly cookies and returns the profile', async () => {
    const res = await login('IT@test.edu ');
    expect(res.statusCode).toBe(200);
    const at = res.cookies.find((c) => c.name === 'mod_at')!;
    expect(at.httpOnly).toBe(true);
    expect(res.json().user).toMatchObject({ email: 'it@test.edu', role: 'it_administrator' });
    expect(JSON.stringify(res.json())).not.toContain('password');
  });

  it('counts down failed attempts, then locks the account for 15 minutes (FR 1.4)', async () => {
    for (let i = 1; i <= 4; i++) {
      const res = await login('teacher@test.edu', 'wrong-password-1');
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatchObject({ code: 'invalid_credentials', details: { remaining: 5 - i } });
    }
    expect((await login('teacher@test.edu', 'wrong-password-1')).json().error.code).toBe('account_locked');
    // Even the right password is refused while locked.
    expect((await login('teacher@test.edu')).json().error.code).toBe('account_locked');
    const [audit] = await sql`select count(*)::int as n from audit_events where action = 'account_locked'`;
    expect(audit!.n).toBe(1);
  });

  it('lets the administrator unlock the account', async () => {
    const it_ = await as('admin@test.edu');
    const res = await app.inject({ method: 'POST', url: `/users/${ids.instructor}/unlock`, headers: { cookie: it_.cookie } });
    expect(res.statusCode).toBe(200);
    expect((await login('teacher@test.edu')).statusCode).toBe(200);
  });

  it('answers an unknown email exactly like a wrong password', async () => {
    const res = await login('nobody@test.edu', 'whatever-123');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('invalid_credentials');
  });

  it('refuses the people list to anyone but the administrator and IT (FR 2.1)', async () => {
    const student = await as('student@test.edu');
    const res = await app.inject({ method: 'GET', url: '/users', headers: { cookie: student.cookie } });
    expect(res.statusCode).toBe(403);
    const [denied] = await sql`select count(*)::int as n from audit_events where action = 'access_denied' and user_id = ${ids.student!}`;
    expect(denied!.n).toBeGreaterThanOrEqual(1);
  });

  it('lets IT read accounts but not change them, and audits the refusal', async () => {
    const it_ = await as('it@test.edu');
    expect((await app.inject({ method: 'GET', url: '/users', headers: { cookie: it_.cookie } })).statusCode).toBe(200);
    const res = await app.inject({
      method: 'POST', url: '/users', headers: { cookie: it_.cookie }, payload: { email: 'x.y@test.edu', fullName: 'X Y', role: 'administrator' },
    });
    expect(res.statusCode).toBe(403);
    // The refusal is written to the audit trail just after the response.
    await expect
      .poll(async () => (await sql`select count(*)::int as n from audit_events where action = 'access_denied' and user_id = ${ids.it!}`)[0]!.n)
      .toBeGreaterThanOrEqual(1);
    const [made] = await sql`select count(*)::int as n from users where email = 'x.y@test.edu'`;
    expect(made!.n).toBe(0);
  });

  it('creates an account without a usable password and refuses duplicates', async () => {
    const it_ = await as('admin@test.edu');
    const body = { email: 'new.person@test.edu', fullName: 'New Person', role: 'facility_manager' };
    const res = await app.inject({ method: 'POST', url: '/users', headers: { cookie: it_.cookie }, payload: body });
    expect(res.statusCode).toBe(201);
    const id = res.json().user.id as string;
    // A set-password link was created for the welcome email, valid for 3 days.
    const [link] = await sql`select expires_at from password_resets where user_id = ${id}`;
    expect(new Date(link!.expiresAt as string).getTime() - Date.now()).toBeGreaterThan(71 * 3600_000);
    const dup = await app.inject({ method: 'POST', url: '/users', headers: { cookie: it_.cookie }, payload: body });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('email_taken');
  });

  it('ends every session of a person whose role changes (US6)', async () => {
    const student = await as('student@test.edu');
    const it_ = await as('admin@test.edu');
    const res = await app.inject({ method: 'PATCH', url: `/users/${ids.student}`, headers: { cookie: it_.cookie }, payload: { role: 'instructor' } });
    expect(res.statusCode).toBe(200);
    const refresh = await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: `mod_rt=${student.refresh}` } });
    expect(refresh.statusCode).toBe(401);
    await app.inject({ method: 'PATCH', url: `/users/${ids.student}`, headers: { cookie: it_.cookie }, payload: { role: 'student', studentNumber: '2026001' } });
  });

  it('stops the administrator from removing their own access', async () => {
    const it_ = await as('admin@test.edu');
    const res = await app.inject({ method: 'PATCH', url: `/users/${ids.admin}`, headers: { cookie: it_.cookie }, payload: { active: false } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('self_change');
  });

  it('resets a password with a one-time link and signs out other devices (FR 1.3)', async () => {
    const other = await as('student@test.edu');
    const token = 'x'.repeat(43);
    await sql`insert into password_resets (token_hash, user_id, expires_at)
      values (${createHash('sha256').update(token).digest('hex')}, ${ids.student!}, now() + interval '30 minutes')`;
    const weak = await app.inject({ method: 'POST', url: '/auth/password-reset/confirm', payload: { token, password: 'short' } });
    expect(weak.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/auth/password-reset/confirm', payload: { token, password: 'Brand-new-pass-7' } });
    expect(ok.statusCode).toBe(200);
    const again = await app.inject({ method: 'POST', url: '/auth/password-reset/confirm', payload: { token, password: 'Another-pass-88' } });
    expect(again.statusCode).toBe(400);
    expect((await login('student@test.edu', 'Brand-new-pass-7')).statusCode).toBe(200);
    const refresh = await app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: `mod_rt=${other.refresh}` } });
    expect(refresh.statusCode).toBe(401);
  });

  it('keeps the audit trail append-only (FR 11.2)', async () => {
    await expect(sql`update audit_events set action = 'x'`).rejects.toThrow(/append-only/);
    await expect(sql`delete from audit_events`).rejects.toThrow(/12 months/);
  });

  it('filters the audit log by user and result', async () => {
    const it_ = await as('it@test.edu');
    const res = await app.inject({ method: 'GET', url: '/audit?user=teacher&result=failure', headers: { cookie: it_.cookie } });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as { userEmail: string; result: string }[];
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.userEmail === 'teacher@test.edu' && i.result === 'failure')).toBe(true);
  });

  it('refuses text with a zero character instead of failing', async () => {
    const it_ = await as('it@test.edu');
    const res = await app.inject({ url: '/audit?user=a%00b', headers: { cookie: it_.cookie } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
  });

  it('manages departments and will not delete one that people belong to', async () => {
    const admin = await as('admin@test.edu');
    const bad = await app.inject({ method: 'POST', url: '/departments', headers: { cookie: admin.cookie }, payload: { code: 'cs dept', name: 'Bad' } });
    expect(bad.statusCode).toBe(400);
    const res = await app.inject({ method: 'POST', url: '/departments', headers: { cookie: admin.cookie }, payload: { code: 'CSE', name: 'Computer Engineering' } });
    expect(res.statusCode).toBe(201);
    const deptId = res.json().department.id as string;
    const dup = await app.inject({ method: 'POST', url: '/departments', headers: { cookie: admin.cookie }, payload: { code: 'CSE', name: 'Again' } });
    expect(dup.statusCode).toBe(409);
    // IT may not change departments.
    const it_ = await as('it@test.edu');
    expect((await app.inject({ method: 'POST', url: '/departments', headers: { cookie: it_.cookie }, payload: { code: 'IT', name: 'IT' } })).statusCode).toBe(403);
    const put = await app.inject({ method: 'PATCH', url: `/users/${ids.instructor}`, headers: { cookie: admin.cookie }, payload: { departmentId: deptId } });
    expect(put.statusCode).toBe(200);
    const [entry] = await sql`select detail from audit_events where action = 'user_updated' order by occurred_at desc limit 1`;
    expect(entry!.detail).toMatchObject({ before: { departmentId: null }, after: { departmentId: deptId } });
    const unknown = await app.inject({
      method: 'PATCH', url: `/users/${ids.instructor}`, headers: { cookie: admin.cookie }, payload: { departmentId: '00000000-0000-4000-8000-000000000000' },
    });
    expect(unknown.statusCode).toBe(400);
    const del = await app.inject({ method: 'DELETE', url: `/departments/${deptId}`, headers: { cookie: admin.cookie } });
    expect(del.statusCode).toBe(409);
    expect(del.json().error).toMatchObject({ code: 'department_in_use', details: { people: 1 } });
    // The database refuses too, whatever the route does.
    await expect(sql`delete from departments where id = ${deptId}`).rejects.toThrow(/foreign key/);
  });

  it('links teaching assistants to courses, and a TA sees only those courses', async () => {
    const admin = await as('admin@test.edu');
    const [c1] = await sql`insert into courses (sis_id, code, title, term) values ('SIS-T1', 'TST101', 'Test one', 'Fall') returning id`;
    const [c2] = await sql`insert into courses (sis_id, code, title, term) values ('SIS-T2', 'TST102', 'Test two', 'Fall') returning id`;
    // Only a teaching assistant can be assigned, and the database enforces it as well.
    const wrong = await app.inject({ method: 'PUT', url: `/courses/${c1!.id}/tas`, headers: { cookie: admin.cookie }, payload: { taIds: [ids.student] } });
    expect(wrong.statusCode).toBe(403);
    await expect(sql`insert into ta_assignments (course_id, ta_id) values (${c1!.id as string}, ${ids.student!})`).rejects.toThrow(/teaching assistant/);
    const ok = await app.inject({ method: 'PUT', url: `/courses/${c1!.id}/tas`, headers: { cookie: admin.cookie }, payload: { taIds: [ids.ta] } });
    expect(ok.statusCode).toBe(200);
    const ta = await as('ta@test.edu');
    const mine = await app.inject({ method: 'GET', url: '/courses', headers: { cookie: ta.cookie } });
    expect(mine.statusCode).toBe(200);
    expect((mine.json().items as { id: string }[]).map((c) => c.id)).toEqual([c1!.id]);
    expect((mine.json().items as { id: string }[]).some((c) => c.id === c2!.id)).toBe(false);
    // A TA cannot assign anyone.
    expect((await app.inject({ method: 'PUT', url: `/courses/${c2!.id}/tas`, headers: { cookie: ta.cookie }, payload: { taIds: [ids.ta] } })).statusCode).toBe(403);
    const [audit] = await sql`select count(*)::int as n from audit_events where action = 'tas_assigned'`;
    expect(audit!.n).toBe(1);
    // Changing the role away from TA removes the assignments.
    await app.inject({ method: 'PATCH', url: `/users/${ids.ta}`, headers: { cookie: admin.cookie }, payload: { role: 'instructor' } });
    const [left] = await sql`select count(*)::int as n from ta_assignments where ta_id = ${ids.ta!}`;
    expect(left!.n).toBe(0);
  });

  it('ends a session after 30 minutes without activity, and refuses its token from then on (FR 1.4)', async () => {
    const me = await as('teacher@test.edu');
    const refresh = () => app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie: me.cookie } });
    const active = await refresh();
    expect(active.statusCode).toBe(200);
    expect(active.json().user).toMatchObject({ email: 'teacher@test.edu' });

    await sql`update sessions set last_active_at = now() - interval '31 minutes' where token_hash = ${createHash('sha256').update(me.refresh).digest('hex')}`;
    const idle = await refresh();
    expect(idle.statusCode).toBe(401);
    expect(idle.json().error.code).toBe('session_expired');
    await sql`update sessions set last_active_at = now() where token_hash = ${createHash('sha256').update(me.refresh).digest('hex')}`;
    expect((await refresh()).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/auth/refresh' })).json().error.code).toBe('unauthenticated');
  });

  it('signs out this device only, and records it (FR 1.5)', async () => {
    const [here, elsewhere] = [await as('teacher@test.edu'), await as('teacher@test.edu')];
    const refresh = (cookie: string) => app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie } });
    const out = await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie: here.cookie } });
    expect(cookieOf(out, 'mod_rt')).toBe('');
    expect((await refresh(here.cookie)).statusCode).toBe(401);
    expect((await refresh(elsewhere.cookie)).statusCode).toBe(200);
    const [row] = await sql`select count(*)::int as n from audit_events where user_id = ${ids.instructor!} and action = 'sign_out'`;
    expect(row!.n).toBe(1);
  });

  it('changes a password only with the current one, and signs out every other device', async () => {
    const [here, elsewhere] = [await as('ta@test.edu'), await as('ta@test.edu')];
    const change = (currentPassword: string, newPassword: string) =>
      app.inject({ method: 'POST', url: '/auth/change-password', headers: { cookie: here.cookie }, payload: { currentPassword, newPassword } });
    expect((await change('not-my-password-1', 'Another-horse-43')).json().error.code).toBe('invalid_credentials');
    expect((await change(PASSWORD, 'Another-horse-43')).statusCode).toBe(200);
    const refresh = (cookie: string) => app.inject({ method: 'POST', url: '/auth/refresh', headers: { cookie } });
    expect((await refresh(elsewhere.cookie)).statusCode).toBe(401);
    expect((await refresh(here.cookie)).statusCode).toBe(200);
    expect((await login('ta@test.edu')).statusCode).toBe(401);
    expect((await login('ta@test.edu', 'Another-horse-43')).statusCode).toBe(200);
    expect((await change('Another-horse-43', PASSWORD)).statusCode).toBe(200);
  });

  it('gives other services only what they ask for, and nothing without a service token', async () => {
    const { signServiceToken } = await import('@modaragna/service-kit');
    const headers = { authorization: `Service ${await signServiceToken('notification', process.env.INTERNAL_SERVICE_SECRET!)}` };
    const lookup = (payload: object, h: Record<string, string> = headers) => app.inject({ method: 'POST', url: '/internal/users/lookup', headers: h, payload });
    const person = await as('admin@test.edu');
    expect((await lookup({ roles: ['student'] }, {})).statusCode).toBe(401);
    expect((await lookup({ roles: ['student'] }, { cookie: person.cookie })).statusCode).toBe(401);
    const found = (await lookup({ roles: ['student'], ids: [ids.instructor] })).json().items as { email: string }[];
    expect(found.map((u) => u.email)).toEqual(expect.arrayContaining(['student@test.edu', 'teacher@test.edu']));
    expect(found.some((u) => u.email === 'it@test.edu')).toBe(false);
    expect((await lookup({})).json()).toEqual({ items: [] });
    const missing = await app.inject({ url: '/internal/users/00000000-0000-4000-8000-000000000000/profile', headers });
    expect(missing.statusCode).toBe(404);
  });
});
