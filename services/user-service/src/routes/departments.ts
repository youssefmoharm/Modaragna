import { z } from 'zod';
import { departmentInput } from '@modaragna/contracts';
import { conflict, notFound, type ServiceContext } from '@modaragna/service-kit';
import { recordAudit } from '../audit.js';
import type { UserConfig } from '../config.js';

/** Phase 1: academic departments. Everyone signed in can read them; only administrators change them. */
export function departmentRoutes(ctx: ServiceContext<UserConfig>) {
  const { app, sql } = ctx;
  const manage = { preHandler: ctx.requirePermission('departments.manage') };

  const list = () => sql`
    select d.id, d.code, d.name, d.name_ar,
      (select count(*)::int from users u where u.department_id = d.id and u.active) as people
    from departments d order by d.code`;

  app.get('/departments', { preHandler: ctx.authenticate }, async () => ({ items: await list() }));

  app.post('/departments', manage, async (req, reply) => {
    const me = ctx.user(req);
    const d = ctx.parse(departmentInput, req.body);
    const [dup] = await sql`select 1 from departments where code = ${d.code}`;
    if (dup) throw conflict('code_taken', 'Another department already uses this code.');
    const [row] = await sql`insert into departments (code, name, name_ar) values (${d.code}, ${d.name}, ${d.nameAr ?? null}) returning id, code, name, name_ar`;
    await recordAudit(sql, { userId: me.userId, action: 'department_created', result: 'success', detail: { id: row!.id, code: d.code }, ip: req.ip });
    return reply.status(201).send({ department: row });
  });

  app.patch<{ Params: { id: string } }>('/departments/:id', manage, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const d = ctx.parse(departmentInput, req.body);
    const [dup] = await sql`select 1 from departments where code = ${d.code} and id <> ${id}`;
    if (dup) throw conflict('code_taken', 'Another department already uses this code.');
    const [row] = await sql`update departments set code = ${d.code}, name = ${d.name}, name_ar = ${d.nameAr ?? null}, updated_at = now() where id = ${id} returning id, code, name, name_ar`;
    if (!row) throw notFound('department');
    await recordAudit(sql, { userId: me.userId, action: 'department_updated', result: 'success', detail: { id, code: d.code }, ip: req.ip });
    return { department: row };
  });

  /* A department still used by people, buildings or rooms cannot be removed. */
  app.delete<{ Params: { id: string } }>('/departments/:id', manage, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const [d] = await sql`select code from departments where id = ${id}`;
    if (!d) throw notFound('department');
    const [{ people }] = (await sql`select count(*)::int as people from users where department_id = ${id}`) as unknown as [{ people: number }];
    const inUse = (details: Record<string, number>) =>
      conflict('department_in_use', 'Move its people, buildings and rooms to another department first.', details);
    if (people > 0) throw inUse({ people });
    // Buildings and rooms live in the Campus service; refuse rather than guess if it cannot answer.
    const campus = await ctx.call<{ buildings: number; spaces: number }>('campus', `/internal/departments/${id}/usage`).catch(() => null);
    if (!campus) throw conflict('usage_unknown', 'Could not check whether buildings use this department. Try again.');
    if (campus.buildings > 0 || campus.spaces > 0) throw inUse({ people, ...campus });
    await sql`delete from departments where id = ${id}`;
    await recordAudit(sql, { userId: me.userId, action: 'department_deleted', result: 'success', detail: { id, code: d.code }, ip: req.ip });
    return { ok: true };
  });
}
