/** Bulk imports and live-mode rules over a real Postgres database. Skipped when none is configured. */
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hash } from '@node-rs/argon2';
import { signServiceToken } from '@modaragna/service-kit';
import { resetSchema, useTestDatabase } from '@modaragna/service-kit/testing';

const hasDb = useTestDatabase();
const PASSWORD = 'Correct-horse-42';

/** A mail server small enough for a test: accepts everything and keeps the messages. */
async function mailServer() {
  const messages: string[] = [];
  const server: Server = createServer((s) => {
    let data = false;
    let body = '';
    s.write('220 test\r\n');
    s.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n')) {
        if (data) {
          if (line === '.') { messages.push(body); body = ''; data = false; s.write('250 ok\r\n'); } else body += `${line}\n`;
        } else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) { s.write('221 bye\r\n'); s.end(); }
        else if (line) s.write('250 ok\r\n');
      }
    });
    s.on('error', () => {});
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { messages, port: (server.address() as { port: number }).port, close: () => server.close() };
}

describe.skipIf(!hasDb)('Imports with a real database', () => {
  let ctx: Awaited<ReturnType<typeof import('../src/app.js').buildApp>>;
  let mail: Awaited<ReturnType<typeof mailServer>>;
  const cookies: Record<string, string> = {};
  const post = (who: string, url: string, payload: object) => ctx.app.inject({ method: 'POST', url, headers: { cookie: cookies[who]! }, payload });

  beforeAll(async () => {
    mail = await mailServer();
    process.env.SMTP_PORT = String(mail.port);
    process.env.SIMULATE_EXTERNALS = 'false';
    const { privateKey } = generateKeyPairSync('ed25519');
    process.env.JWT_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const { config } = await import('../src/config.js');
    const { buildApp } = await import('../src/app.js');
    ctx = await buildApp(config(), { jobs: false });
    await resetSchema(ctx.sql);
    await ctx.sql`insert into departments (code, name) values ('CS', 'Computer Science')`;
    const pw = await hash(PASSWORD, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    for (const [who, role] of [['admin', 'administrator'], ['it', 'it_administrator'], ['teacher', 'instructor']] as const) {
      const [u] = await ctx.sql`insert into users (email, full_name, role) values (${`${who}@test.edu`}, ${who}, ${role}) returning id`;
      await ctx.sql`insert into credentials (user_id, password_hash) values (${u!.id as string}, ${pw})`;
      const res = await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { email: `${who}@test.edu`, password: PASSWORD } });
      cookies[who] = `mod_at=${res.cookies.find((c) => c.name === 'mod_at')!.value}`;
    }
  });
  afterAll(async () => {
    delete process.env.SIMULATE_EXTERNALS;
    mail?.close();
    await ctx?.app.close();
  });

  const people = [
    'email,full_name,full_name_ar,role,student_number,department',
    'S1@test.edu,Sara Adel,سارة عادل,student,2026001,cs',
    's2@test.edu,"Ali, Omar",,Student,2026002,',
    'not-an-email,X Y,,student,,',
    's3@test.edu,Mona Samy,,student,2026001,CS',
    's4@test.edu,Dina Fathy,,student,,PHYS',
    'teacher@test.edu,Teacher,,student,,',
    's1@test.edu,Sara Again,,student,,',
  ].join('\n');

  it('previews without saving, and names each problem with its line', async () => {
    const res = await post('admin', '/imports/people', { csv: people });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ applied: false, rows: 7, counts: { create: 2, update: 0, unchanged: 0 } });
    expect(res.json().errors.map((e: { line: number; reason: string }) => [e.line, e.reason])).toEqual([
      [4, 'invalid_email'], [5, 'student_number_taken'], [6, 'unknown_department'], [7, 'role_differs'], [8, 'duplicate_row'],
    ]);
    expect((await ctx.sql`select count(*)::int as n from users`)[0]!.n).toBe(3);
  });

  it('saves the good rows, sends each person one link, and the link sets a password', async () => {
    expect((await post('admin', '/imports/people', { csv: people, apply: true })).json()).toMatchObject({ applied: true, counts: { create: 2 } });
    const { sendWelcomeEmails } = await import('../src/password-link.js');
    await sendWelcomeEmails(ctx);
    await sendWelcomeEmails(ctx);
    expect(mail.messages).toHaveLength(2);
    const token = /token=(?:3D)?([\w-]+)/.exec(mail.messages.find((x) => x.includes('To: s1@test.edu'))!.replace(/=\n/g, ''))![1]!;
    expect((await ctx.sql`select 1 from password_resets where token_hash = ${createHash('sha256').update(token).digest('hex')}`).length).toBe(1);
    expect((await ctx.app.inject({ method: 'POST', url: '/auth/password-reset/confirm', payload: { token, password: 'My-own-pass-1' } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { email: 's1@test.edu', password: 'My-own-pass-1' } })).statusCode).toBe(200);
  });

  it('keeps a welcome email pending while the mail server is down', async () => {
    await ctx.sql`insert into users (email, full_name, role, welcome_pending, locale) values ('not deliverable', 'Late', 'student', true, 'en')`;
    const { sendWelcomeEmails } = await import('../src/password-link.js');
    const links = (await ctx.sql`select count(*)::int as n from password_resets`)[0]!.n;
    await expect(sendWelcomeEmails(ctx)).rejects.toThrow();
    expect((await ctx.sql`select welcome_pending from users where full_name = 'Late'`)[0]!.welcomePending).toBe(true);
    expect((await ctx.sql`select count(*)::int as n from password_resets`)[0]!.n).toBe(links);
    await ctx.sql`delete from users where full_name = 'Late'`;
  });

  it('lets a whole class sign in from one campus address, and limits reset emails per person', async () => {
    const many = await Promise.all(Array.from({ length: 30 }, () => ctx.app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'nobody@test.edu', password: 'wrong-pass-1' } })));
    expect(new Set(many.map((r) => r.statusCode))).toEqual(new Set([401]));
    const links = async () => Number((await ctx.sql`select count(*)::int as n from password_resets r join users u on u.id = r.user_id where u.email = 'it@test.edu'`)[0]!.n);
    for (let i = 0; i < 5; i++)
      expect((await ctx.app.inject({ method: 'POST', url: '/auth/password-reset', payload: { email: 'it@test.edu' } })).statusCode).toBe(202);
    expect(await links()).toBe(3);
  });

  it('updates on a second import and never clears a value with an empty cell', async () => {
    const res = await post('admin', '/imports/people', { csv: 'email,full_name,role,student_number\ns1@test.edu,Sara Adel Hassan,student,\ns2@test.edu,"Ali, Omar",student,2026002', apply: true });
    expect(res.json().counts).toEqual({ create: 0, update: 1, unchanged: 1 });
    const [s] = await ctx.sql`select full_name, full_name_ar, student_number from users where email = 's1@test.edu'`;
    expect(s).toMatchObject({ fullName: 'Sara Adel Hassan', fullNameAr: 'سارة عادل', studentNumber: '2026001' });
  });

  it('imports courses, class lists and instructors; removes students only when asked and only from a clean list', async () => {
    const head = 'course_code,course_title,term,student_number,instructor_email';
    const first = await post('admin', '/imports/enrolments', { csv: `${head}\ncs101,Programming,Fall 2026,2026001,teacher@test.edu\nCS101,Programming,Fall 2026,2026002,\nCS101,Programming,Fall 2026,999,\nCS102,Data,Fall 2026,,`, apply: true });
    expect(first.json()).toMatchObject({ counts: { newCourses: 2, courses: 2, enrol: 2, remove: 0, instructors: 1 }, errors: [{ line: 4, reason: 'unknown_student', value: '999' }] });
    const enrolled = async () => (await ctx.sql`select count(*)::int as n from enrollments`)[0]!.n;
    expect(await enrolled()).toBe(2);
    const only1 = `${head}\nCS101,Programming,Fall 2026,2026001,`;
    expect((await post('admin', '/imports/enrolments', { csv: only1, apply: true })).json().counts.remove).toBe(0);
    expect((await post('admin', '/imports/enrolments', { csv: `${only1}\nCS101,Programming,Fall 2026,999,`, apply: true, replace: true })).json().counts).toMatchObject({ remove: 0, kept: 1 });
    expect(await enrolled()).toBe(2);
    expect((await post('admin', '/imports/enrolments', { csv: only1, apply: true, replace: true })).json().counts).toMatchObject({ remove: 1, newCourses: 0 });
    expect(await enrolled()).toBe(1);
  });

  it('refuses a file without the needed columns, and anyone but the administrator', async () => {
    const bad = await post('admin', '/imports/people', { csv: 'email\na@test.edu' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({ code: 'missing_columns', details: { columns: 'full_name, role' } });
    for (const who of ['it', 'teacher']) {
      expect((await post(who, '/imports/people', { csv: people, apply: true })).statusCode).toBe(403);
      expect((await post(who, '/imports/enrolments', { csv: people, apply: true })).statusCode).toBe(403);
    }
  });

  it('says that nothing is simulated and that no student information system is connected', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/platform', headers: { cookie: cookies.teacher! } })).json()).toMatchObject({ simulated: false });
    expect((await post('admin', '/sis/sync', {})).json().error.code).toBe('sis_not_connected');
  });

  it('answers a duplicate student number with a clear conflict instead of a server error', async () => {
    const res = await post('admin', '/users', { email: 'new@test.edu', fullName: 'New One', role: 'student', studentNumber: '2026002' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('student_number_taken');
  });

  it('imports access cards, stores one spelling, and finds the holder', async () => {
    const res = await post('admin', '/imports/people', {
      csv: 'email,full_name,role,card_number\nteacher@test.edu,teacher,instructor,04:a2:1b:9c\nit@test.edu,it,it_administrator,04A21B9C\nadmin@test.edu,admin,administrator,x!', apply: true,
    });
    expect(res.json()).toMatchObject({ counts: { update: 1 } });
    expect(res.json().errors.map((e: { reason: string }) => e.reason)).toEqual(['card_number_taken', 'invalid_card_number']);
    const headers = { authorization: `Service ${await signServiceToken('campus', process.env.INTERNAL_SERVICE_SECRET!)}` };
    const find = async (card: string) => (await ctx.app.inject({ method: 'POST', url: '/internal/users/by-card', headers, payload: { card } })).json().user;
    expect(await find('04 A2 1B 9C')).toMatchObject({ email: 'teacher@test.edu', role: 'instructor', active: true });
    expect(await find('FFFFFFFF')).toBeNull();
    const [it_] = await ctx.sql`select id from users where email = 'it@test.edu'`;
    const patch = await ctx.app.inject({ method: 'PATCH', url: `/users/${it_!.id}`, headers: { cookie: cookies.admin! }, payload: { cardNumber: '04a21b9c' } });
    expect(patch.json().error.code).toBe('card_number_taken');
  });

  it('lists every course with its instructors for the timetable import', async () => {
    const headers = { authorization: `Service ${await signServiceToken('timetable', process.env.INTERNAL_SERVICE_SECRET!)}` };
    const { items } = (await ctx.app.inject({ method: 'GET', url: '/internal/courses/teaching', headers })).json();
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((c: { instructors: unknown }) => Array.isArray(c.instructors))).toBe(true);
  });
});
