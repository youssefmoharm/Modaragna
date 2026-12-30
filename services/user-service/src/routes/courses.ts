import { z } from 'zod';
import { simulateExternals } from '@modaragna/contracts';
import { conflict, notFound, forbidden, type ServiceContext } from '@modaragna/service-kit';
import { recordAudit } from '../audit.js';
import type { UserConfig } from '../config.js';
import { syncFromSis } from '../sis.js';

/** FR 2.5 (read-only SIS enrollment) and FR 2.6 (instructor assignment). */
export function courseRoutes(ctx: ServiceContext<UserConfig>) {
  const { app, sql } = ctx;

  /* Courses visible to the caller: students their enrollments, instructors their assignments, staff everything. */
  app.get('/courses', { preHandler: ctx.authenticate }, async (req) => {
    const me = ctx.user(req);
    const base = sql`
      select c.id, c.code, c.title, c.title_ar, c.term,
        (select count(*)::int from enrollments e where e.course_id = c.id) as enrolled,
        coalesce((select json_agg(json_build_object('id', u.id, 'fullName', u.full_name) order by u.full_name)
                  from course_instructors ci join users u on u.id = ci.instructor_id where ci.course_id = c.id), '[]') as instructors,
        coalesce((select json_agg(json_build_object('id', u.id, 'fullName', u.full_name) order by u.full_name)
                  from ta_assignments t join users u on u.id = t.ta_id where t.course_id = c.id), '[]') as tas
      from courses c`;
    if (me.role === 'student')
      return { items: await sql`${base} where exists (select 1 from enrollments e where e.course_id = c.id and e.student_id = ${me.userId}) order by c.code` };
    if (me.role === 'teaching_assistant')
      return { items: await sql`${base} where exists (select 1 from ta_assignments t where t.course_id = c.id and t.ta_id = ${me.userId}) order by c.code` };
    if (me.role === 'instructor')
      return { items: await sql`${base} where exists (select 1 from course_instructors ci where ci.course_id = c.id and ci.instructor_id = ${me.userId}) order by c.code` };
    return { items: await sql`${base} order by c.code` };
  });

  app.get<{ Params: { id: string } }>('/courses/:id/students', { preHandler: ctx.requirePermission('courses.assign', 'attendance.session') }, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    if (me.role === 'instructor') {
      const [own] = await sql`select 1 from course_instructors where course_id = ${id} and instructor_id = ${me.userId}`;
      if (!own) {
        ctx.auditDenied(req, 'course.students');
        throw forbidden();
      }
    }
    return {
      items: await sql`select u.id, u.full_name, u.full_name_ar, u.student_number, u.email from enrollments e join users u on u.id = e.student_id where e.course_id = ${id} order by u.full_name`,
    };
  });

  app.put<{ Params: { id: string } }>('/courses/:id/instructors', { preHandler: ctx.requirePermission('courses.assign') }, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const { instructorIds } = ctx.parse(z.object({ instructorIds: z.array(z.uuid()).max(10) }), req.body);
    const [course] = await sql`select id, code from courses where id = ${id}`;
    if (!course) throw notFound('course');
    if (instructorIds.length) {
      const valid = await sql`select id from users where id in ${sql(instructorIds)} and role = 'instructor' and active`;
      if (valid.length !== instructorIds.length) throw forbidden('Only active instructors can be assigned to a course.');
    }
    await sql.begin(async (tx) => {
      await tx`delete from course_instructors where course_id = ${id}`;
      for (const iid of instructorIds) await tx`insert into course_instructors (course_id, instructor_id, assigned_by) values (${id}, ${iid}, ${me.userId})`;
    });
    await recordAudit(sql, { userId: me.userId, action: 'instructors_assigned', result: 'success', detail: { courseId: id, code: course.code, instructorIds }, ip: req.ip });
    return { ok: true };
  });

  /* Phase 1: teaching assistants who support a course. */
  app.put<{ Params: { id: string } }>('/courses/:id/tas', { preHandler: ctx.requirePermission('courses.assign') }, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const { taIds } = ctx.parse(z.object({ taIds: z.array(z.uuid()).max(10) }), req.body);
    const [course] = await sql`select id, code from courses where id = ${id}`;
    if (!course) throw notFound('course');
    if (taIds.length) {
      const valid = await sql`select id from users where id in ${sql(taIds)} and role = 'teaching_assistant' and active`;
      if (valid.length !== new Set(taIds).size) throw forbidden('Only active teaching assistants can be assigned to a course.');
    }
    await sql.begin(async (tx) => {
      await tx`delete from ta_assignments where course_id = ${id}`;
      for (const tid of new Set(taIds)) await tx`insert into ta_assignments (course_id, ta_id, assigned_by) values (${id}, ${tid}, ${me.userId})`;
    });
    await recordAudit(sql, { userId: me.userId, action: 'tas_assigned', result: 'success', detail: { courseId: id, code: course.code, taIds }, ip: req.ip });
    return { ok: true };
  });

  app.get('/sis/status', { preHandler: ctx.requirePermission('courses.assign') }, async () => {
    const [last] = await sql`select * from sis_sync_runs order by id desc limit 1`;
    return { last: last ?? null, intervalMinutes: ctx.config.SIS_SYNC_MINUTES };
  });

  app.post('/sis/sync', { preHandler: ctx.requirePermission('courses.assign') }, async (req) => {
    const me = ctx.user(req);
    if (!simulateExternals()) throw conflict('sis_not_connected', 'No student information system is connected. Import courses from a file instead.');
    const result = await syncFromSis(ctx);
    await recordAudit(sql, { userId: me.userId, action: 'sis_sync', result: 'success', detail: result, ip: req.ip });
    return result;
  });
}
