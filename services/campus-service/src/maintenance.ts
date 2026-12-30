/**
 * Maintenance tickets and the campus-side smart alerts (smart campus phase 6).
 *
 * Smart alerts are counting rules with stated thresholds, not a trained model:
 *  - repeat fault: the same room and item reported REPEAT_FAULT_COUNT times within REPEAT_FAULT_DAYS;
 *  - unusual lab usage: today's allowed entries to a lab above mean + 3 standard deviations of its
 *    previous 8 weeks of days (needs 14 days with entries and some variation, otherwise no verdict);
 *  - repeat violator: one person in 3 or more lab incidents within 30 days.
 */
import { z } from 'zod';
import { maintenanceInput, maintenanceUpdateInput, REPEAT_FAULT_COUNT, REPEAT_FAULT_DAYS } from '@modaragna/contracts';
import { badRequest, conflict, notFound, notify, type ServiceContext } from '@modaragna/service-kit';

const TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';

/** Mean and the upper limit mean + 3σ of a daily series; null when there is too little history to judge. */
export function usageLimit(daily: number[], minDays = 14): { mean: number; limit: number } | null {
  if (daily.length < minDays) return null;
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length;
  const sd = Math.sqrt(daily.reduce((a, b) => a + (b - mean) ** 2, 0) / daily.length);
  if (sd === 0) return null;
  return { mean: Math.round(mean * 10) / 10, limit: Math.round((mean + 3 * sd) * 10) / 10 };
}

export function maintenanceRoutes(ctx: ServiceContext) {
  const { app, sql, call } = ctx;
  const report = { preHandler: ctx.requirePermission('maintenance.report') };
  const manage = { preHandler: ctx.requirePermission('maintenance.manage') };
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});
  const people = async (ids: (string | null)[]) => {
    const list = [...new Set(ids.filter(Boolean) as string[])];
    if (!list.length) return new Map<string, { fullName: string; fullNameAr: string | null }>();
    const r = await call<{ items: { id: string; fullName: string; fullNameAr: string | null }[] }>('user', '/internal/users/lookup', { body: { ids: list } });
    return new Map(r.items.map((p) => [p.id, p]));
  };
  const select = sql`
    select t.*, s.name as space_name, s.name_ar as space_name_ar, s.kind as space_kind, b.code as building_code,
      e.name as equipment_name, e.name_ar as equipment_name_ar
    from maintenance_tickets t join spaces s on s.id = t.space_id join buildings b on b.id = s.building_id
    left join equipment e on e.id = t.equipment_id`;

  /** IT and administrators see every ticket; others see the tickets they reported. */
  app.get('/maintenance', report, async (req) => {
    const me = ctx.user(req);
    const q = ctx.parse(z.object({ status: z.enum(['open', 'resolved', 'all']).default('open'), spaceId: z.uuid().optional() }), req.query);
    const all = me.role === 'it_administrator' || me.role === 'administrator';
    const status = q.status === 'all' ? sql`true` : q.status === 'open' ? sql`t.status <> 'resolved'` : sql`t.status = 'resolved'`;
    const rows = await sql`
      ${select}
      where ${status} and ${all ? sql`true` : sql`t.reported_by = ${me.userId}`}
        and (${q.spaceId ?? null}::uuid is null or t.space_id = ${q.spaceId ?? null})
      order by (t.status = 'resolved'), case t.priority when 'high' then 0 when 'medium' then 1 else 2 end, t.created_at desc
      limit 300`;
    const who = await people(rows.flatMap((r) => [r.reportedBy as string, r.resolvedBy as string]));
    // How often the same room and item came up recently, so repeats stand out in the list.
    const repeats = await sql`
      select space_id, equipment_id, count(*)::int as n from maintenance_tickets
      where created_at > now() - make_interval(days => ${REPEAT_FAULT_DAYS}) group by 1, 2`;
    const key = (s: unknown, e: unknown) => `${s}|${e ?? ''}`;
    const rep = new Map(repeats.map((r) => [key(r.spaceId, r.equipmentId), r.n as number]));
    return {
      repeatThreshold: { count: REPEAT_FAULT_COUNT, days: REPEAT_FAULT_DAYS },
      items: rows.map((r) => ({
        ...r,
        reporter: who.get(r.reportedBy as string) ?? null,
        resolver: who.get(r.resolvedBy as string) ?? null,
        recentReports: rep.get(key(r.spaceId, r.equipmentId)) ?? 1,
      })),
    };
  });

  app.post('/maintenance', report, async (req, reply) => {
    const me = ctx.user(req);
    const b = ctx.parse(maintenanceInput, req.body);
    const [space] = await sql`select s.id, s.name, b.code from spaces s join buildings b on b.id = s.building_id where s.id = ${b.spaceId}`;
    if (!space) throw notFound('space');
    let item: string | null = null;
    if (b.equipmentId) {
      const [e] = await sql`
        select e.name from equipment e join space_equipment se on se.equipment_id = e.id and se.space_id = ${b.spaceId} where e.id = ${b.equipmentId}`;
      if (!e) throw badRequest('equipment_not_in_room', 'That equipment is not listed in this room.');
      item = e.name as string;
    }
    const [row] = await sql`
      insert into maintenance_tickets (space_id, equipment_id, title, description, priority, reported_by)
      values (${b.spaceId}, ${b.equipmentId ?? null}, ${b.title}, ${b.description}, ${b.priority}, ${me.userId}) returning *`;
    const [{ n }] = (await sql`
      select count(*)::int as n from maintenance_tickets
      where space_id = ${b.spaceId} and equipment_id is not distinct from ${b.equipmentId ?? null}
        and created_at > now() - make_interval(days => ${REPEAT_FAULT_DAYS})`) as unknown as [{ n: number }];
    await audit(req, 'maintenance_reported', { id: row!.id, spaceId: b.spaceId, equipmentId: b.equipmentId ?? null, priority: b.priority });
    const room = `${space.code} ${space.name}`;
    const reporter = (await people([me.userId])).get(me.userId)?.fullName ?? '';
    await notify(call, {
      roles: ['it_administrator'], type: 'maintenance', titleKey: 'maintenance_new.title', bodyKey: 'maintenance_new.body',
      params: { room, title: b.title, priority: b.priority, person: reporter }, link: `/maintenance?open=${row!.id as string}`,
      dedupeKey: `maintenance:${row!.id as string}:new`,
    }).catch(() => {});
    if (n >= REPEAT_FAULT_COUNT)
      await notify(call, {
        roles: ['it_administrator', 'administrator'], type: 'pattern_alert', titleKey: 'maintenance_repeat.title', bodyKey: 'maintenance_repeat.body',
        params: { room, item: item ?? room, count: n, days: REPEAT_FAULT_DAYS }, link: `/maintenance?open=${row!.id as string}`,
        // One alert per room, item and count, so the 4th report alerts again but a retry does not.
        dedupeKey: `maintenance_repeat:${b.spaceId}:${b.equipmentId ?? '-'}:${n}`,
      }).catch(() => {});
    return reply.status(201).send({ ticket: row, recentReports: n, repeat: n >= REPEAT_FAULT_COUNT });
  });

  app.post<{ Params: { id: string } }>('/maintenance/:id/status', manage, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const u = ctx.parse(maintenanceUpdateInput, req.body);
    const [before] = await sql`select * from maintenance_tickets where id = ${id}`;
    if (!before) throw notFound('ticket');
    if (before.status === u.status) throw conflict('bad_transition', 'The ticket is already in that state.');
    const [row] =
      u.status === 'resolved'
        ? await sql`update maintenance_tickets set status = 'resolved', resolution = ${u.resolution}, resolved_by = ${me.userId}, resolved_at = now(), updated_at = now()
            where id = ${id} returning *`
        : await sql`update maintenance_tickets set status = ${u.status}, assigned_to = coalesce(assigned_to, ${me.userId}),
            resolution = null, resolved_by = null, resolved_at = null, updated_at = now() where id = ${id} returning *`;
    await audit(req, `maintenance_${u.status}`, { id });
    if (u.status === 'resolved') {
      const [space] = await sql`select s.name, b.code from spaces s join buildings b on b.id = s.building_id where s.id = ${row!.spaceId as string}`;
      await notify(call, {
        userIds: [row!.reportedBy as string], type: 'maintenance', titleKey: 'maintenance_resolved.title', bodyKey: 'maintenance_resolved.body',
        params: { room: `${space!.code} ${space!.name}`, title: row!.title as string, resolution: u.resolution }, link: '/maintenance',
        dedupeKey: `maintenance:${id}:resolved:${Date.now()}`,
      }).catch(() => {});
    }
    return { ticket: row };
  });

  /* Counts for the dashboard. */
  app.post('/internal/maintenance/stats', { preHandler: ctx.requireService }, async (req) => {
    const b = ctx.parse(z.object({ from: z.iso.date(), to: z.iso.date() }), req.body);
    return {
      items: await sql`
        select id, space_id, equipment_id, priority, status, created_at, resolved_at from maintenance_tickets
        where status <> 'resolved' or (created_at at time zone ${TZ})::date between ${b.from}::date and ${b.to}::date`,
    };
  });

  /* Unusual patterns on the campus side, each with the rule and figures that triggered it. */
  app.get('/internal/patterns', { preHandler: ctx.requireService }, async () => {
    const [labDays, today, violators, faults] = await Promise.all([
      sql`
        with days as (
          select s.id as space_id, d::date as day from spaces s
          cross join generate_series((now() at time zone ${TZ})::date - 56, (now() at time zone ${TZ})::date - 1, interval '1 day') d
          where s.kind = 'laboratory'
        )
        select days.space_id, days.day::text, count(a.id)::int as n
        from days left join lab_access_attempts a
          on a.space_id = days.space_id and a.decision = 'allowed' and (a.attempted_at at time zone ${TZ})::date = days.day
        group by 1, 2`,
      sql`
        select space_id, count(*)::int as n from lab_access_attempts
        where decision = 'allowed' and (attempted_at at time zone ${TZ})::date = (now() at time zone ${TZ})::date group by 1`,
      sql`select user_id, count(*)::int as n from lab_incidents where first_at > now() - interval '30 days' group by 1 having count(*) >= 3`,
      sql`
        select t.space_id, t.equipment_id, e.name as equipment_name, e.name_ar as equipment_name_ar, count(*)::int as n
        from maintenance_tickets t left join equipment e on e.id = t.equipment_id
        where t.created_at > now() - make_interval(days => ${REPEAT_FAULT_DAYS}) group by 1, 2, 3, 4 having count(*) >= ${REPEAT_FAULT_COUNT}`,
    ]);
    const bySpace = new Map<string, number[]>();
    for (const d of labDays) bySpace.set(String(d.spaceId), [...(bySpace.get(String(d.spaceId)) ?? []), d.n as number]);
    const labUsage = today.flatMap((t) => {
      const days = bySpace.get(String(t.spaceId)) ?? [];
      // Only days the lab was used count towards its usual range; empty weekends would drag the mean down.
      const lim = usageLimit(days.filter((n) => n > 0));
      return lim && (t.n as number) > lim.limit ? [{ spaceId: String(t.spaceId), count: t.n as number, ...lim }] : [];
    });
    return {
      labUsage,
      repeatViolators: violators.map((v) => ({ userId: String(v.userId), count: v.n as number })),
      repeatFaults: faults.map((f) => ({
        spaceId: String(f.spaceId), equipmentId: f.equipmentId ? String(f.equipmentId) : null,
        equipmentName: (f.equipmentName as string | null) ?? null, equipmentNameAr: (f.equipmentNameAr as string | null) ?? null, count: f.n as number,
      })),
    };
  });
}
