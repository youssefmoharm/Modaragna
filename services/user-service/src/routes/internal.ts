import { z } from 'zod';
import { notFound, type ServiceContext } from '@modaragna/service-kit';
import { cardNumber, ROLES, simulateExternals } from '@modaragna/contracts';
import { recordAudit } from '../audit.js';
import type { UserConfig } from '../config.js';

const auditBody = z.object({
  userId: z.uuid().nullable().optional(),
  userEmail: z.string().max(254).nullable().optional(),
  action: z.string().min(1).max(60),
  result: z.enum(['success', 'failure', 'denied']),
  detail: z.record(z.string(), z.unknown()).optional(),
  ip: z.string().max(64).nullable().optional(),
});

/** IUserService operations used by other services (Table 2.6). Service tokens only. */
export function internalRoutes(ctx: ServiceContext<UserConfig>) {
  const { app, sql } = ctx;
  const guard = { preHandler: ctx.requireService };

  app.post('/internal/audit', guard, async (req) => {
    await recordAudit(sql, ctx.parse(auditBody, req.body));
    return { ok: true };
  });

  /* Recipients by id or by role, with the language each one reads. */
  app.post('/internal/users/lookup', guard, async (req) => {
    const { ids, roles } = ctx.parse(z.object({ ids: z.array(z.uuid()).max(5000).optional(), roles: z.array(z.enum(ROLES)).optional() }), req.body);
    if (!ids?.length && !roles?.length) return { items: [] };
    const items = await sql`
      select id, email, full_name, full_name_ar, role, locale, student_number, department_id from users
      where active and (${ids?.length ? sql`id in ${sql(ids)}` : sql`false`} or ${roles?.length ? sql`role in ${sql(roles)}` : sql`false`})`;
    return { items };
  });

  app.get<{ Params: { id: string } }>('/internal/courses/:id', guard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [c] = await sql`select id, code, title, title_ar, term from courses where id = ${id}`;
    if (!c) throw notFound('course');
    const instructors = await sql`select instructor_id as id from course_instructors where course_id = ${id}`;
    const students = await sql`select e.student_id as id, u.student_number from enrollments e join users u on u.id = e.student_id where e.course_id = ${id}`;
    const assistants = await sql`select ta_id as id from ta_assignments where course_id = ${id}`;
    return { course: c, instructorIds: instructors.map((r) => r.id), assistantIds: assistants.map((r) => r.id), students };
  });

  app.post('/internal/courses/lookup', guard, async (req) => {
    const { ids } = ctx.parse(z.object({ ids: z.array(z.uuid()).max(2000) }), req.body);
    if (!ids.length) return { items: [] };
    return {
      items: await sql`
        select c.id, c.code, c.title, c.title_ar, c.term, (select count(*)::int from enrollments e where e.course_id = c.id) as enrolled
        from courses c where id in ${sql(ids)}`,
    };
  });

  /* getEnrollment: the courses a user studies or teaches. */
  app.get<{ Params: { id: string } }>('/internal/users/:id/courses', guard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const teaching = await sql`select course_id as id from course_instructors where instructor_id = ${id}`;
    const studying = await sql`select course_id as id from enrollments where student_id = ${id}`;
    const assisting = await sql`select course_id as id from ta_assignments where ta_id = ${id}`;
    return { teaching: teaching.map((r) => r.id), studying: studying.map((r) => r.id), assisting: assisting.map((r) => r.id) };
  });

  /* Department of a user, and whether a department exists (used by campus and access checks). */
  app.get<{ Params: { id: string } }>('/internal/users/:id/profile', guard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [u] = await sql`select id, email, full_name, role, active, department_id from users where id = ${id}`;
    if (!u) throw notFound('user');
    return { user: u };
  });
  /* Who holds an access card, for laboratory door readers. Deactivated people are included, so the refusal names them. */
  app.post('/internal/users/by-card', guard, async (req) => {
    const { card } = ctx.parse(z.object({ card: cardNumber }), req.body);
    const [u] = await sql`select id, email, full_name, role, active, department_id from users where card_number = ${card}`;
    return { user: u ?? null };
  });
  app.get('/internal/departments', guard, async () => ({ items: await sql`select id, code from departments` }));
  app.get<{ Params: { id: string } }>('/internal/departments/:id', guard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [d] = await sql`select id, code, name, name_ar from departments where id = ${id}`;
    if (!d) throw notFound('department');
    return { department: d };
  });

  /* What a timetable file refers to: every course with its instructors' emails. */
  app.get('/internal/courses/teaching', guard, async () => ({
    items: await sql`
      select c.id, c.code, c.term,
             coalesce((select json_agg(json_build_object('id', u.id, 'email', u.email::text)) from course_instructors ci join users u on u.id = ci.instructor_id
                       where ci.course_id = c.id and u.active), '[]') as instructors
      from courses c order by c.code`,
  }));

  app.get('/internal/courses', guard, async () => ({
    items: await sql`
      select c.id, c.code, c.title, c.title_ar, (select count(*)::int from enrollments e where e.course_id = c.id) as enrolled,
             (select array_agg(instructor_id) from course_instructors ci where ci.course_id = c.id) as instructor_ids
      from courses c order by code`,
  }));

  /* The student information system: the demo reads a simulated one; a live installation imports files instead. */
  app.get('/internal/integrations', guard, async () => {
    if (!simulateExternals()) return { items: [{ key: 'sis', state: 'not_configured' }] };
    const [last] = await sql`select finished_at, error from sis_sync_runs order by id desc limit 1`;
    return { items: [{ key: 'sis', state: last?.error ? 'unavailable' : 'simulated', detail: last?.finishedAt ? { lastSync: (last.finishedAt as Date).toISOString() } : undefined }] };
  });
}
