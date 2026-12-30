/**
 * Maintenance: reports, workflow, technicians, photos and figures; and the campus-side smart patterns.
 *
 * A ticket moves reported, reviewed, assigned, in progress, resolved, closed, one step at a time, and can
 * be reopened. Its priority comes from a published formula (@modaragna/contracts, maintenance.ts); a
 * person may change it with a written reason. Every step is kept in an append-only history.
 *
 * Smart alerts are counting rules with stated thresholds, not a trained model:
 *  - repeat fault: the same room and item reported REPEAT_FAULT_COUNT times within REPEAT_FAULT_DAYS;
 *  - unusual lab usage: today's allowed entries to a lab above mean + 3 standard deviations of its
 *    previous 8 weeks of days (needs 14 days with entries and some variation, otherwise no verdict);
 *  - repeat violator: one person in 3 or more lab incidents within 30 days.
 */
import { z } from 'zod';
import {
  canMoveTicket, can, isOpenTicket, MAINTENANCE_CATEGORIES, MAINTENANCE_PHOTO_TYPES, MAINTENANCE_PRIORITIES, MAINTENANCE_STATUSES,
  MAINTENANCE_TARGET_HOURS, MAINTENANCE_WARN_SHARE, maintenanceActionInput, maintenanceInput, maintenanceReference, maintenanceScore, MAX_MAINTENANCE_PHOTO_BYTES,
  MAX_MAINTENANCE_PHOTOS, REPEAT_FAULT_COUNT, REPEAT_FAULT_DAYS, technicianInput,
  type MaintenanceAction, type MaintenancePriority, type MaintenanceStatus,
} from '@modaragna/contracts';
import { badRequest, conflict, every, forbidden, notFound, notify, type Db, type NotifyInput, type Outbox, type ServiceContext } from '@modaragna/service-kit';

const TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
const TEAM = ['facility_manager', 'it_administrator'] as const;

/** Mean and the upper limit mean + 3σ of a daily series; null when there is too little history to judge. */
export function usageLimit(daily: number[], minDays = 14): { mean: number; limit: number } | null {
  if (daily.length < minDays) return null;
  const mean = daily.reduce((a, b) => a + b, 0) / daily.length;
  const sd = Math.sqrt(daily.reduce((a, b) => a + (b - mean) ** 2, 0) / daily.length);
  if (sd === 0) return null;
  return { mean: Math.round(mean * 10) / 10, limit: Math.round((mean + 3 * sd) * 10) / 10 };
}

/** The picture type from its first bytes. What the browser says it is does not count. */
export function photoType(b: Buffer): (typeof MAINTENANCE_PHOTO_TYPES)[number] | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** What counts as "the same fault" in one room: the item or, when none is named, the category. */
const FAULT_OF = 'coalesce(t.equipment_id::text, t.category)';

type Ticket = {
  id: string; number: string; spaceId: string; equipmentId: string | null; title: string; status: MaintenanceStatus; priority: MaintenancePriority;
  category: string; reportedBy: string; technicianId: string | null; technicianUserId: string | null; technicianName: string | null; technicianNameAr: string | null;
  buildingId: string; buildingCode: string; spaceName: string; spaceNameAr: string | null; equipmentName: string | null;
  dueAt: Date; clockFrom: Date; scoreParts: string | null; resolution: string | null; [k: string]: unknown;
};

const listQuery = z.object({
  status: z.enum(['open', 'done', 'all', ...MAINTENANCE_STATUSES]).default('open'),
  buildingId: z.uuid().optional(),
  spaceId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  category: z.enum(MAINTENANCE_CATEGORIES).optional(),
  priority: z.enum(MAINTENANCE_PRIORITIES).optional(),
  technicianId: z.union([z.uuid(), z.literal('none')]).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  overdue: z.enum(['true', 'false']).optional(),
  mine: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['urgent', 'newest', 'oldest', 'due']).default('urgent'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
const periodQuery = z.object({ from: z.iso.date(), to: z.iso.date(), buildingId: z.uuid().optional() });

export function maintenanceRoutes(ctx: ServiceContext, outbox: Outbox, opts: { jobs?: boolean } = {}) {
  const { app, sql, call } = ctx;
  const report = { preHandler: ctx.requirePermission('maintenance.report') };
  const manage = { preHandler: ctx.requirePermission('maintenance.manage') };
  const technicians = { preHandler: ctx.requirePermission('technicians.manage') };
  type Req = Parameters<typeof ctx.user>[0];
  const audit = (req: Req, action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});
  const tell = (input: NotifyInput) => notify(call, input).catch((err) => app.log.error({ err }, 'maintenance notice failed'));
  type Name = { fullName: string; fullNameAr: string | null; role?: string };
  const people = async (ids: (string | null)[]) => {
    const list = [...new Set(ids.filter(Boolean) as string[])];
    if (!list.length) return new Map<string, Name>();
    const r = await call<{ items: ({ id: string } & Name)[] }>('user', '/internal/users/lookup', { body: { ids: list } }).catch(() => ({ items: [] }));
    return new Map(r.items.map((p) => [p.id, { fullName: p.fullName, fullNameAr: p.fullNameAr, role: p.role }]));
  };

  const select = (db: Db = sql) => db`
    select t.*, s.name as space_name, s.name_ar as space_name_ar, s.kind as space_kind, b.id as building_id, b.code as building_code,
      b.name as building_name, b.name_ar as building_name_ar, coalesce(s.department_id, b.department_id) as department_id,
      e.name as equipment_name, e.name_ar as equipment_name_ar,
      w.full_name as technician_name, w.full_name_ar as technician_name_ar, w.trade as technician_trade, w.user_id as technician_user_id,
      (select count(*)::int from maintenance_photos p where p.ticket_id = t.id) as photo_count
    from maintenance_tickets t join spaces s on s.id = t.space_id join buildings b on b.id = s.building_id
    left join equipment e on e.id = t.equipment_id left join technicians w on w.id = t.technician_id`;
  const load = async (id: string, db: Db = sql) => {
    const [row] = (await db`${select(db)} where t.id = ${id}`) as unknown as Ticket[];
    if (!row) throw notFound('ticket');
    return row;
  };
  const isManager = (req: Req) => can(ctx.user(req).role, 'maintenance.manage');
  /** Managers see every ticket. Others see what they reported and what is assigned to them. */
  const visible = (req: Req) => {
    const me = ctx.user(req).userId;
    return isManager(req) ? sql`true` : sql`(t.reported_by = ${me} or w.user_id = ${me})`;
  };
  const loadVisible = async (req: Req, id: string) => {
    const t = await load(id);
    const me = ctx.user(req).userId;
    // The same answer as for a ticket that does not exist, so ids tell nothing.
    if (!isManager(req) && t.reportedBy !== me && t.technicianUserId !== me) throw notFound('ticket');
    return t;
  };
  const roomOf = (t: Ticket) => `${t.buildingCode} ${t.spaceName}`;
  const roomArOf = (t: Ticket) => `${t.buildingCode} ${t.spaceNameAr ?? t.spaceName}`;
  const linkOf = (t: { id: string }) => `/maintenance/${t.id}`;
  const refOf = (t: Ticket) => maintenanceReference(Number(t.number));
  const paramsOf = (t: Ticket) => ({ title: t.title, room: roomOf(t), roomAr: roomArOf(t), reference: refOf(t), due: t.dueAt.toISOString() });
  const placeOf = (t: Ticket) => ({ buildingId: t.buildingId, spaceId: t.spaceId, place: roomOf(t), placeAr: roomArOf(t), link: linkOf(t) });
  const view = (t: Ticket, who: Map<string, Name>, manager: boolean) => {
    const { scoreParts, technicianUserId: _u, dueWarnedAt: _w, overdueAlertedAt: _o, assignedTo: _a, technicianId, technicianName, technicianNameAr, ...rest } = t;
    return {
      ...rest,
      number: Number(t.number),
      reference: refOf(t),
      overdue: isOpenTicket(t.status) && t.dueAt < new Date(),
      scoreParts: scoreParts ? (JSON.parse(scoreParts) as unknown) : null,
      technician: technicianId ? { id: technicianId, fullName: technicianName, fullNameAr: technicianNameAr } : null,
      reporter: who.get(t.reportedBy) ?? null,
      ...(manager ? {} : { score: null, scoreParts: null }),
    };
  };

  const record = (db: Db, e: { id: string; actor: string | null; action: string; from?: string | null; to?: string | null; detail?: object; text?: string | null; internal?: boolean }) =>
    db`insert into maintenance_events (ticket_id, actor_id, action, from_status, to_status, detail, text, internal)
       values (${e.id}, ${e.actor}, ${e.action}, ${e.from ?? null}, ${e.to ?? null}, ${JSON.stringify(e.detail ?? {})}, ${e.text ?? null}, ${e.internal ?? false})`;
  const isUrgent = (p: string) => p === 'high' || p === 'emergency';
  const raiseUrgent = async (db: Db, t: Ticket, person: string) =>
    outbox.emit(db, {
      type: 'maintenance.urgent', key: t.id, severity: t.priority === 'emergency' ? 'critical' : 'high',
      params: { ...paramsOf(t), person }, ...placeOf(t),
    });
  const clear = (db: Db, type: 'maintenance.urgent' | 'maintenance.overdue', id: string) => outbox.emit(db, { type, phase: 'cleared', key: id });

  /* ---------------- lists and figures ---------------- */
  app.get('/maintenance', report, async (req) => {
    const me = ctx.user(req);
    const q = ctx.parse(listQuery, req.query);
    if (q.from && q.to && q.from > q.to) throw badRequest('end_before_start', 'The end date is before the start date.');
    const like = q.q ? `%${q.q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const ref = q.q ? Number(/^(?:mt-)?0*(\d{1,9})$/i.exec(q.q)?.[1] ?? NaN) : NaN;
    const status = q.status === 'all' ? sql`true` : q.status === 'open' ? sql`t.status not in ('resolved','closed')` : q.status === 'done' ? sql`t.status in ('resolved','closed')` : sql`t.status = ${q.status}`;
    const where = sql`${visible(req)} and ${status}
      and ${q.buildingId ? sql`b.id = ${q.buildingId}` : sql`true`}
      and ${q.spaceId ? sql`t.space_id = ${q.spaceId}` : sql`true`}
      and ${q.departmentId ? sql`coalesce(s.department_id, b.department_id) = ${q.departmentId}` : sql`true`}
      and ${q.category ? sql`t.category = ${q.category}` : sql`true`}
      and ${q.priority ? sql`t.priority = ${q.priority}` : sql`true`}
      and ${q.technicianId === 'none' ? sql`t.technician_id is null` : q.technicianId ? sql`t.technician_id = ${q.technicianId}` : sql`true`}
      and ${q.from ? sql`(t.created_at at time zone ${TZ})::date >= ${q.from}::date` : sql`true`}
      and ${q.to ? sql`(t.created_at at time zone ${TZ})::date <= ${q.to}::date` : sql`true`}
      and ${q.overdue === 'true' ? sql`t.due_at < now() and t.status not in ('resolved','closed')` : sql`true`}
      and ${q.mine === 'true' ? sql`(t.reported_by = ${me.userId} or w.user_id = ${me.userId})` : sql`true`}
      and ${like ? sql`(t.title ilike ${like} or t.description ilike ${like} or s.name ilike ${like} or b.code ilike ${like} or t.number = ${Number.isNaN(ref) ? -1 : ref})` : sql`true`}`;
    const order = {
      urgent: sql`(t.status in ('resolved','closed')), case t.priority when 'emergency' then 0 when 'high' then 1 when 'medium' then 2 else 3 end, t.due_at, t.number`,
      newest: sql`t.created_at desc, t.number desc`,
      oldest: sql`t.created_at, t.number`,
      due: sql`(t.status in ('resolved','closed')), t.due_at, t.number`,
    }[q.sort];
    const [rows, [total], repeats] = await Promise.all([
      sql`${select()} where ${where} order by ${order} limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}` as unknown as Promise<Ticket[]>,
      sql`select count(*)::int as n from maintenance_tickets t join spaces s on s.id = t.space_id join buildings b on b.id = s.building_id
          left join technicians w on w.id = t.technician_id where ${where}`,
      // How often the same room and item came up recently, so repeats stand out in the list.
      sql`select space_id, ${sql.unsafe(FAULT_OF)} as fault, count(*)::int as n from maintenance_tickets t
          where created_at > now() - make_interval(days => ${REPEAT_FAULT_DAYS}) group by 1, 2`,
    ]);
    const who = await people(rows.map((r) => r.reportedBy));
    const rep = new Map(repeats.map((r) => [`${r.spaceId as string}|${r.fault as string}`, r.n as number]));
    const manager = isManager(req);
    return {
      repeatThreshold: { count: REPEAT_FAULT_COUNT, days: REPEAT_FAULT_DAYS },
      total: total!.n as number,
      page: q.page,
      pageSize: q.pageSize,
      items: rows.map((r) => ({ ...view(r, who, manager), recentReports: rep.get(`${r.spaceId}|${r.equipmentId ?? r.category}`) ?? 1 })),
    };
  });

  /** Counts for the top of the maintenance page and the home pages, over the tickets the person may see. */
  app.get('/maintenance/summary', report, async (req) => {
    const [s] = await sql`
      select
        count(*) filter (where t.status not in ('resolved','closed'))::int as open,
        count(*) filter (where t.status = 'reported')::int as reported,
        count(*) filter (where t.status = 'reviewed')::int as reviewed,
        count(*) filter (where t.status = 'assigned')::int as assigned,
        count(*) filter (where t.status = 'in_progress')::int as in_progress,
        count(*) filter (where t.status = 'resolved')::int as awaiting_close,
        count(*) filter (where t.status not in ('resolved','closed') and t.priority = 'emergency')::int as emergency,
        count(*) filter (where t.status not in ('resolved','closed') and t.priority = 'high')::int as high,
        count(*) filter (where t.status not in ('resolved','closed') and t.due_at < now())::int as overdue,
        count(*) filter (where t.status not in ('resolved','closed') and t.technician_id is null)::int as unassigned,
        count(*) filter (where t.resolved_at > now() - interval '7 days')::int as resolved7d
      from maintenance_tickets t left join technicians w on w.id = t.technician_id where ${visible(req)}`;
    return s;
  });

  async function figures(p: z.infer<typeof periodQuery>) {
    if (p.from > p.to) throw badRequest('end_before_start', 'The end date is before the start date.');
    const inPeriod = sql`(t.created_at at time zone ${TZ})::date between ${p.from}::date and ${p.to}::date and ${p.buildingId ? sql`b.id = ${p.buildingId}` : sql`true`}`;
    const from = sql`from maintenance_tickets t join spaces s on s.id = t.space_id join buildings b on b.id = s.building_id`;
    // Hours from the report to the fix, for tickets that are fixed.
    const hours = sql`round((avg(extract(epoch from t.resolved_at - t.created_at)) filter (where t.resolved_at is not null) / 3600)::numeric, 1)::float`;
    const done = sql`count(*) filter (where t.status in ('resolved','closed'))::int`;
    const late = sql`count(*) filter (where coalesce(t.resolved_at, now()) > t.due_at)::int`;
    const [[totals], byBuilding, byCategory, byPriority, workload, recurring, perDay, overdue] = await Promise.all([
      sql`select count(*)::int as reported, ${done} as resolved, ${late} as late, coalesce(sum(t.reopened_count), 0)::int as reopened, ${hours} as average_hours,
            round((percentile_cont(0.5) within group (order by extract(epoch from t.resolved_at - t.created_at)) filter (where t.resolved_at is not null) / 3600)::numeric, 1)::float as median_hours
          ${from} where ${inPeriod}`,
      sql`select b.id as building_id, b.code, b.name, b.name_ar, count(*)::int as reported, ${done} as resolved, ${late} as late, ${hours} as average_hours ${from} where ${inPeriod} group by 1 order by 5 desc, 2`,
      sql`select t.category, count(*)::int as reported, ${done} as resolved, ${late} as late, ${hours} as average_hours ${from} where ${inPeriod} group by 1 order by 2 desc, 1`,
      sql`select t.priority, count(*)::int as reported, ${done} as resolved, ${late} as late, ${hours} as average_hours ${from} where ${inPeriod} group by 1`,
      sql`select w.id, w.full_name, w.full_name_ar, w.trade, w.active,
            count(t.id) filter (where t.status in ('assigned','in_progress'))::int as open,
            count(t.id) filter (where t.status in ('assigned','in_progress') and t.due_at < now())::int as overdue,
            count(t.id) filter (where t.status in ('resolved','closed') and (t.resolved_at at time zone ${TZ})::date between ${p.from}::date and ${p.to}::date)::int as resolved,
            round((avg(extract(epoch from t.resolved_at - t.assigned_at)) filter (where t.status in ('resolved','closed') and (t.resolved_at at time zone ${TZ})::date between ${p.from}::date and ${p.to}::date) / 3600)::numeric, 1)::float as average_hours
          from technicians w left join (select t.*, b.id as in_building ${from}) t on t.technician_id = w.id and ${p.buildingId ? sql`t.in_building = ${p.buildingId}` : sql`true`}
          group by w.id having w.active or count(t.id) > 0 order by 6 desc, w.full_name`,
      sql`select t.space_id, s.name as space_name, s.name_ar as space_name_ar, b.code as building_code, t.equipment_id, e.name as equipment_name, e.name_ar as equipment_name_ar,
            case when t.equipment_id is null then t.category end as category, count(*)::int as n
          ${from} left join equipment e on e.id = t.equipment_id where ${inPeriod} group by 1, 2, 3, 4, 5, 6, 7, 8 having count(*) >= ${REPEAT_FAULT_COUNT} order by n desc limit 20`,
      sql`select d::date::text as date,
            (select count(*)::int ${from} where (t.created_at at time zone ${TZ})::date = d::date and ${p.buildingId ? sql`b.id = ${p.buildingId}` : sql`true`}) as reported,
            (select count(*)::int ${from} where (t.resolved_at at time zone ${TZ})::date = d::date and ${p.buildingId ? sql`b.id = ${p.buildingId}` : sql`true`}) as resolved
          from generate_series(${p.from}::date, ${p.to}::date, interval '1 day') d order by d`,
      sql`${select()} where t.status not in ('resolved','closed') and t.due_at < now() and ${p.buildingId ? sql`b.id = ${p.buildingId}` : sql`true`} order by t.due_at limit 50` as unknown as Promise<Ticket[]>,
    ]);
    return {
      from: p.from, to: p.to,
      totals: totals!, byBuilding, byCategory,
      byPriority: [...MAINTENANCE_PRIORITIES].reverse().map((k) => byPriority.find((r) => r.priority === k) ?? { priority: k, reported: 0, resolved: 0, late: 0, averageHours: null }),
      technicians: workload, recurring, perDay,
      overdue: overdue.map((t) => ({
        id: t.id, reference: refOf(t), title: t.title, buildingCode: t.buildingCode, spaceName: t.spaceName, spaceNameAr: t.spaceNameAr, priority: t.priority, status: t.status, dueAt: t.dueAt,
        technician: t.technicianId ? { fullName: t.technicianName, fullNameAr: t.technicianNameAr } : null,
      })),
    };
  }
  app.get('/maintenance/analytics', manage, async (req) => {
    const p = ctx.parse(periodQuery, req.query);
    if (Date.parse(p.to) - Date.parse(p.from) > 366 * 864e5) throw badRequest('range_too_long', 'Choose at most a year.');
    return figures(p);
  });
  app.post('/internal/maintenance/report', { preHandler: ctx.requireService }, async (req) => figures(ctx.parse(periodQuery, req.body)));

  /* ---------------- technicians ---------------- */
  app.get('/maintenance/technicians', manage, async () => ({
    items: await sql`
      select w.*, count(t.id) filter (where t.status in ('assigned','in_progress'))::int as open_tickets
      from technicians w left join maintenance_tickets t on t.technician_id = w.id group by w.id order by w.active desc, w.full_name`,
  }));
  const checkAccount = async (userId: string | null | undefined, self?: string) => {
    if (!userId) return;
    const { user } = await call<{ user: { role: string; active: boolean } }>('user', `/internal/users/${userId}/profile`).catch((e: { status?: number }) => {
      if (e?.status === 404) throw badRequest('unknown_user', 'Choose an existing person.');
      throw e;
    });
    if (user.role === 'student' || !user.active) throw badRequest('technician_account', 'Link an active staff account.');
    const [taken] = await sql`select 1 from technicians where user_id = ${userId} and id is distinct from ${self ?? null}::uuid`;
    if (taken) throw conflict('technician_account_taken', 'That account already belongs to another technician.');
  };
  app.post('/maintenance/technicians', technicians, async (req, reply) => {
    const b = ctx.parse(technicianInput, req.body);
    await checkAccount(b.userId);
    const [row] = await sql`insert into technicians (full_name, full_name_ar, trade, phone, user_id, active)
      values (${b.fullName}, ${b.fullNameAr || null}, ${b.trade}, ${b.phone || null}, ${b.userId ?? null}, ${b.active}) returning *`;
    await audit(req, 'technician_added', { id: row!.id, after: b });
    return reply.status(201).send({ technician: row });
  });
  app.put<{ Params: { id: string } }>('/maintenance/technicians/:id', technicians, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const b = ctx.parse(technicianInput, req.body);
    await checkAccount(b.userId, id);
    const { before, row } = await sql.begin(async (tx) => {
      const [before] = await tx`select * from technicians where id = ${id} for update`;
      if (!before) throw notFound('technician');
      if (!b.active) {
        const [busy] = await tx`select count(*)::int as n from maintenance_tickets where technician_id = ${id} and status in ('assigned','in_progress')`;
        if ((busy!.n as number) > 0) throw conflict('technician_busy', 'Give their open tickets to someone else first.', { tickets: busy!.n });
      }
      const [row] = await tx`update technicians set full_name = ${b.fullName}, full_name_ar = ${b.fullNameAr || null}, trade = ${b.trade}, phone = ${b.phone || null},
        user_id = ${b.userId ?? null}, active = ${b.active}, updated_at = now() where id = ${id} returning *`;
      return { before, row };
    });
    await audit(req, 'technician_changed', { id, before: { fullName: before.fullName, trade: before.trade, phone: before.phone, userId: before.userId, active: before.active }, after: b });
    return { technician: row };
  });

  /* ---------------- one ticket ---------------- */
  app.get<{ Params: { id: string } }>('/maintenance/:id', report, async (req) => {
    const t = await loadVisible(req, ctx.parse(z.uuid(), req.params.id));
    const me = ctx.user(req);
    const manager = isManager(req);
    const works = manager || t.technicianUserId === me.userId;
    const [events, photos, related] = await Promise.all([
      sql`select * from maintenance_events where ticket_id = ${t.id} and ${works ? sql`true` : sql`not internal`} order by id`,
      sql`select id, content_type, created_at from maintenance_photos where ticket_id = ${t.id} order by created_at`,
      manager
        ? sql`select id, number, title, status, created_at from maintenance_tickets t
              where space_id = ${t.spaceId} and ${sql.unsafe(FAULT_OF)} = ${t.equipmentId ?? t.category} and id <> ${t.id} order by created_at desc limit 5`
        : [],
    ]);
    const who = await people([t.reportedBy, ...events.map((e) => e.actorId as string | null)]);
    const mine = t.reportedBy === me.userId;
    const allowed: MaintenanceAction['action'][] = (
      [
        ['review', manager && t.status === 'reported'],
        ['assign', manager && ['reviewed', 'assigned', 'in_progress'].includes(t.status)],
        ['start', works && t.status === 'assigned'],
        ['resolve', works && t.status === 'in_progress'],
        ['close', (manager || mine) && t.status === 'resolved'],
        ['reopen', (manager || mine) && ['resolved', 'closed'].includes(t.status)],
        ['prioritise', manager && isOpenTicket(t.status)],
        ['comment', true],
      ] as const
    ).flatMap(([a, ok]) => (ok ? [a] : []));
    return {
      ticket: view(t, who, manager),
      allowed,
      canSeeInternal: works,
      canAddPhoto: (works || mine) && t.status !== 'closed' && photos.length < MAX_MAINTENANCE_PHOTOS,
      photos,
      related: related.map((r) => ({ ...r, number: undefined, reference: maintenanceReference(Number(r.number)) })),
      history: events.map((e) => ({ ...e, id: Number(e.id), detail: JSON.parse(String(e.detail)) as unknown, actor: who.get(e.actorId as string) ?? null })),
    };
  });

  app.post('/maintenance', report, async (req, reply) => {
    const me = ctx.user(req);
    const b = ctx.parse(maintenanceInput, req.body);
    const [space] = await sql`select id, kind from spaces where id = ${b.spaceId}`;
    if (!space) throw notFound('space');
    if (b.equipmentId) {
      const [e] = await sql`select 1 from space_equipment where equipment_id = ${b.equipmentId} and space_id = ${b.spaceId}`;
      if (!e) throw badRequest('equipment_not_in_room', 'That equipment is not listed in this room.');
    }
    const [reporter, use] = await Promise.all([
      people([me.userId]).then((m) => m.get(me.userId)?.fullName ?? ''),
      // Without the timetable the report still goes in; it only misses the points for urgency.
      space.kind === 'shared_area'
        ? { booked: false }
        : call<{ booked: boolean }>('timetable', `/internal/rooms/${b.spaceId}/next-day`, { timeoutMs: 3000 }).catch(() => ({ booked: false })),
    ]);
    const s = maintenanceScore({ safety: b.safety, affectedPeople: b.affectedPeople, disruption: b.disruption, spaceKind: space.kind as string, classWithinDay: use.booked });
    const { t, n } = await sql.begin(async (tx) => {
      // Reports for one room take turns, so the third one is always the one that raises the alert.
      await tx`select pg_advisory_xact_lock(hashtextextended(${`maintenance:${b.spaceId}:${b.equipmentId ?? b.category}`}, 0))`;
      const [row] = await tx`
        insert into maintenance_tickets (space_id, equipment_id, title, description, category, safety, affected_people, disruption, priority, score, score_parts, reported_by, due_at)
        values (${b.spaceId}, ${b.equipmentId ?? null}, ${b.title}, ${b.description}, ${b.category}, ${b.safety}, ${b.affectedPeople}, ${b.disruption},
          ${s.priority}, ${s.score}, ${JSON.stringify(s.parts)}, ${me.userId}, now() + make_interval(hours => ${MAINTENANCE_TARGET_HOURS[s.priority]})) returning id`;
      const t = await load(row!.id as string, tx);
      await record(tx, { id: t.id, actor: me.userId, action: 'reported', to: 'reported', detail: { priority: s.priority, score: s.score } });
      const [c] = await tx`
        select count(*)::int as n from maintenance_tickets t where space_id = ${b.spaceId} and ${tx.unsafe(FAULT_OF)} = ${b.equipmentId ?? b.category}
          and created_at > now() - make_interval(days => ${REPEAT_FAULT_DAYS})`;
      const n = c!.n as number;
      if (isUrgent(t.priority)) await raiseUrgent(tx, t, reporter);
      if (n >= REPEAT_FAULT_COUNT)
        await outbox.emit(tx, {
          type: 'maintenance.repeat_fault', key: `${b.spaceId}:${b.equipmentId ?? b.category}`, value: n,
          params: { item: t.equipmentName ?? roomOf(t), itemAr: (t.equipmentNameAr as string | null) ?? t.equipmentName ?? roomArOf(t), room: roomOf(t), roomAr: roomArOf(t), count: n, days: REPEAT_FAULT_DAYS },
          ...placeOf(t),
        });
      return { t, n };
    });
    outbox.kick();
    await audit(req, 'maintenance_reported', { id: t.id, reference: refOf(t), spaceId: b.spaceId, equipmentId: b.equipmentId ?? null, priority: t.priority, score: s.score });
    // Urgent reports reach the same people as an alarm, so they are not told twice.
    if (!isUrgent(t.priority))
      await tell({
        roles: [...TEAM], type: 'maintenance', titleKey: 'maintenance_new.title', bodyKey: 'maintenance_new.body',
        params: { ...paramsOf(t), priority: t.priority, person: reporter }, link: linkOf(t), dedupeKey: `maintenance:${t.id}:new`,
      });
    return reply.status(201).send({ ticket: view(t, new Map(), isManager(req)), recentReports: n, repeat: n >= REPEAT_FAULT_COUNT });
  });

  const DONE: Record<MaintenanceAction['action'], string> = {
    review: 'reviewed', assign: 'assigned', start: 'started', resolve: 'resolved', close: 'closed', reopen: 'reopened', prioritise: 'prioritised', comment: 'commented',
  };
  const TARGET: Partial<Record<MaintenanceAction['action'], MaintenanceStatus>> = { review: 'reviewed', start: 'in_progress', resolve: 'resolved', close: 'closed', reopen: 'reviewed' };

  app.post<{ Params: { id: string } }>('/maintenance/:id/actions', report, async (req) => {
    const me = ctx.user(req);
    const manager = isManager(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const a = ctx.parse(maintenanceActionInput, req.body);
    await loadVisible(req, id);
    const actor = (await people([me.userId])).get(me.userId)?.fullName ?? '';
    const { before, after, action } = await sql.begin(async (tx) => {
      await tx`select 1 from maintenance_tickets where id = ${id} for update`;
      const t = await load(id, tx);
      const mine = t.reportedBy === me.userId;
      const works = manager || t.technicianUserId === me.userId;
      const may = { review: manager, assign: manager, prioritise: manager, start: works, resolve: works, close: manager || mine, reopen: manager || mine, comment: works || mine }[a.action];
      if (!may) throw forbidden('You cannot do this step on this ticket.');
      const to = TARGET[a.action] ?? null;
      const wrong = () => conflict('bad_transition', 'That step does not apply to this ticket now. Reload to see its present state.', { status: t.status });
      if (to && (!canMoveTicket(t.status, to) || (a.action === 'review' && t.status !== 'reported'))) throw wrong();
      let action = DONE[a.action];
      let detail: Record<string, unknown> = {};
      const setPriority = async (p: MaintenancePriority) => {
        detail = { ...detail, fromPriority: t.priority, toPriority: p };
        // The deadline follows the priority and still counts from the report (or the reopening).
        await tx`update maintenance_tickets set priority = ${p}, priority_changed = true, due_at = clock_from + make_interval(hours => ${MAINTENANCE_TARGET_HOURS[p]}),
          due_warned_at = null, overdue_alerted_at = null where id = ${id}`;
      };
      switch (a.action) {
        case 'review': {
          if (a.priority && a.priority !== t.priority) {
            if ((a.text ?? '').length < 5) throw badRequest('reason_required', 'Give a reason for changing the priority.');
            await setPriority(a.priority);
          }
          if (a.category && a.category !== t.category) detail = { ...detail, fromCategory: t.category, toCategory: a.category };
          await tx`update maintenance_tickets set status = 'reviewed', reviewed_at = now(), reviewed_by = ${me.userId}, category = ${a.category ?? t.category} where id = ${id}`;
          break;
        }
        case 'assign': {
          if (!['reviewed', 'assigned', 'in_progress'].includes(t.status)) throw wrong();
          if (a.technicianId === t.technicianId) throw conflict('already_assigned', 'This technician already has the ticket.');
          const [w] = await tx`select id, full_name, full_name_ar, active from technicians where id = ${a.technicianId} for share`;
          if (!w) throw badRequest('unknown_technician', 'Choose a technician from the list.');
          if (!w.active) throw badRequest('technician_inactive', 'That technician is not working at the moment.');
          if (t.technicianId) action = 'reassigned';
          detail = { technician: w.fullName, technicianAr: w.fullNameAr };
          await tx`update maintenance_tickets set technician_id = ${a.technicianId}, assigned_at = now(), status = ${t.status === 'reviewed' ? 'assigned' : t.status} where id = ${id}`;
          break;
        }
        case 'start':
          await tx`update maintenance_tickets set status = 'in_progress', started_at = coalesce(started_at, now()) where id = ${id}`;
          break;
        case 'resolve':
          await tx`update maintenance_tickets set status = 'resolved', resolution = ${a.text}, resolved_by = ${me.userId}, resolved_at = now() where id = ${id}`;
          break;
        case 'close':
          await tx`update maintenance_tickets set status = 'closed', closed_at = now(), closed_by = ${me.userId} where id = ${id}`;
          break;
        case 'reopen':
          // A new round: a fresh deadline, and a person decides again who does it.
          await tx`update maintenance_tickets set status = 'reviewed', resolution = null, resolved_by = null, resolved_at = null, closed_at = null, closed_by = null,
            technician_id = null, assigned_at = null, started_at = null, reopened_count = reopened_count + 1, clock_from = now(),
            due_at = now() + make_interval(hours => ${MAINTENANCE_TARGET_HOURS[t.priority]}), due_warned_at = null, overdue_alerted_at = null where id = ${id}`;
          break;
        case 'prioritise':
          if (!isOpenTicket(t.status)) throw wrong();
          if (a.priority === t.priority) throw conflict('same_priority', 'The ticket already has this priority.');
          await setPriority(a.priority);
          break;
        case 'comment':
          if (a.internal && !works) throw forbidden('Only the maintenance team writes internal comments.');
          break;
      }
      await tx`update maintenance_tickets set updated_at = now() where id = ${id}`;
      const after = await load(id, tx);
      await record(tx, { id, actor: me.userId, action, from: t.status, to: after.status, detail, text: a.text || null, internal: a.action === 'comment' && a.internal });
      if (a.action === 'resolve') {
        if (isUrgent(t.priority)) await clear(tx, 'maintenance.urgent', id);
        if (t.overdueAlertedAt) await clear(tx, 'maintenance.overdue', id);
      } else if (after.priority !== t.priority || a.action === 'reopen') {
        if (isUrgent(after.priority)) await raiseUrgent(tx, after, actor);
        else if (isUrgent(t.priority)) await clear(tx, 'maintenance.urgent', id);
        if (t.overdueAlertedAt && after.dueAt > new Date()) await clear(tx, 'maintenance.overdue', id);
      }
      return { before: t, after, action };
    });
    outbox.kick();
    // A comment's words stay in the ticket; the audit log only says that one was made.
    await audit(req, `maintenance_${action}`, {
      id, reference: refOf(after), before: { status: before.status, priority: before.priority, technicianId: before.technicianId }, after: { status: after.status, priority: after.priority, technicianId: after.technicianId },
      ...(a.action === 'comment' ? { internal: a.internal } : { reason: a.text || null }),
    });
    await tellAbout(a, after, me.userId);
    return { ticket: view(after, await people([after.reportedBy]), manager) };
  });

  async function tellAbout(a: MaintenanceAction, t: Ticket, actor: string) {
    const base = { type: 'maintenance' as const, link: linkOf(t) };
    const once = `maintenance:${t.id}:${a.action}:${Date.now()}`;
    const others = (ids: (string | null)[]) => [...new Set(ids.filter((x): x is string => !!x && x !== actor))];
    const reporter = others([t.reportedBy]);
    if (a.action === 'assign' && t.technicianUserId && t.technicianUserId !== actor)
      await tell({ ...base, userIds: [t.technicianUserId], titleKey: 'maintenance_assigned.title', bodyKey: 'maintenance_assigned.body', params: paramsOf(t), dedupeKey: `${once}:tech` });
    if (a.action === 'resolve') {
      if (reporter.length)
        await tell({ ...base, userIds: reporter, titleKey: 'maintenance_resolved.title', bodyKey: 'maintenance_resolved.body', params: { ...paramsOf(t), resolution: a.text }, dedupeKey: once });
    } else if (['review', 'assign', 'start', 'close'].includes(a.action) && reporter.length) {
      await tell({ ...base, userIds: reporter, titleKey: 'maintenance_progress.title', bodyKey: 'maintenance_progress.body', params: { ...paramsOf(t), status: t.status }, dedupeKey: once });
    } else if (a.action === 'reopen') {
      await tell({ ...base, roles: [...TEAM], titleKey: 'maintenance_reopened.title', bodyKey: 'maintenance_reopened.body', params: { ...paramsOf(t), text: a.text.slice(0, 300) }, dedupeKey: once });
    } else if (a.action === 'comment') {
      const to = others([a.internal ? null : t.reportedBy, t.technicianUserId]);
      const params = { ...paramsOf(t), text: a.text.slice(0, 300) };
      if (to.length) await tell({ ...base, userIds: to, titleKey: 'maintenance_comment.title', bodyKey: 'maintenance_comment.body', params, dedupeKey: once });
      // A reporter's comment is for the team.
      if (actor === t.reportedBy) await tell({ ...base, roles: [...TEAM], titleKey: 'maintenance_comment.title', bodyKey: 'maintenance_comment.body', params, dedupeKey: `${once}:team` });
    }
  }

  /* ---------------- photos ---------------- */
  app.addContentTypeParser([...MAINTENANCE_PHOTO_TYPES], { parseAs: 'buffer', bodyLimit: MAX_MAINTENANCE_PHOTO_BYTES }, (_req, body, done) => done(null, body));
  app.post<{ Params: { id: string } }>('/maintenance/:id/photos', { ...report, bodyLimit: MAX_MAINTENANCE_PHOTO_BYTES }, async (req, reply) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const t = await loadVisible(req, id);
    if (!Buffer.isBuffer(req.body)) throw badRequest('photo_type', 'Send a JPEG, PNG or WebP picture.');
    const bytes = req.body;
    const type = photoType(bytes);
    if (!type) throw badRequest('photo_type', 'Send a JPEG, PNG or WebP picture.');
    if (t.status === 'closed') throw conflict('bad_transition', 'A closed ticket takes no more photos.');
    const row = await sql.begin(async (tx) => {
      await tx`select 1 from maintenance_tickets where id = ${id} for update`;
      const [c] = await tx`select count(*)::int as n from maintenance_photos where ticket_id = ${id}`;
      if ((c!.n as number) >= MAX_MAINTENANCE_PHOTOS) throw conflict('too_many_photos', 'This ticket already has the most photos it can hold.', { max: MAX_MAINTENANCE_PHOTOS });
      const [row] = await tx`insert into maintenance_photos (ticket_id, content_type, bytes, added_by) values (${id}, ${type}, ${bytes}, ${me.userId}) returning id, content_type, created_at`;
      await record(tx, { id, actor: me.userId, action: 'photo_added', from: t.status, to: t.status });
      return row;
    });
    return reply.status(201).send({ photo: row });
  });
  app.get<{ Params: { id: string; photoId: string } }>('/maintenance/:id/photos/:photoId', report, async (req, reply) => {
    const t = await loadVisible(req, ctx.parse(z.uuid(), req.params.id));
    const [p] = await sql`select content_type, bytes from maintenance_photos where id = ${ctx.parse(z.uuid(), req.params.photoId)} and ticket_id = ${t.id}`;
    if (!p) throw notFound('photo');
    return reply
      .header('content-type', p.contentType as string)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'")
      .header('cache-control', 'private, max-age=3600')
      .send(p.bytes as Buffer);
  });

  /* ---------------- deadlines ---------------- */
  async function deadlines() {
    // One reminder while a quarter of the time is left, to the technician or, without one, to the team.
    const due = await sql`
      update maintenance_tickets set due_warned_at = now()
      where status not in ('resolved','closed') and due_warned_at is null and due_at > now()
        and now() > due_at - (due_at - clock_from) * ${MAINTENANCE_WARN_SHARE}::float returning id`;
    for (const d of due) {
      const t = await load(d.id as string);
      await tell({
        ...(t.technicianUserId ? { userIds: [t.technicianUserId] } : { roles: [...TEAM] }),
        type: 'maintenance', titleKey: 'maintenance_due.title', bodyKey: 'maintenance_due.body', params: paramsOf(t), link: linkOf(t), dedupeKey: `maintenance:${t.id}:due:${t.dueAt.toISOString()}`,
      });
    }
    const late = await sql.begin(async (tx) => {
      const rows = await tx`
        update maintenance_tickets set overdue_alerted_at = now()
        where status not in ('resolved','closed') and overdue_alerted_at is null and due_at <= now() returning id`;
      for (const r of rows) {
        const t = await load(r.id as string, tx);
        await record(tx, { id: t.id, actor: null, action: 'overdue', from: t.status, to: t.status });
        await outbox.emit(tx, {
          type: 'maintenance.overdue', key: t.id, severity: ({ emergency: 'critical', high: 'high', medium: 'medium', low: 'low' } as const)[t.priority], params: paramsOf(t), ...placeOf(t),
        });
      }
      return rows.length;
    });
    if (late) outbox.kick();
    return { warned: due.length, late };
  }
  if (opts.jobs !== false) every(sql, 'campus.maintenance_deadlines', 300, async () => void (await deadlines()), app.log);

  /* Counts for the dashboard. */
  app.post('/internal/maintenance/stats', { preHandler: ctx.requireService }, async (req) => {
    const b = ctx.parse(z.object({ from: z.iso.date(), to: z.iso.date() }), req.body);
    return {
      items: await sql`
        select id, space_id, equipment_id, category, priority, status, created_at, resolved_at, due_at from maintenance_tickets
        where status not in ('resolved','closed') or (created_at at time zone ${TZ})::date between ${b.from}::date and ${b.to}::date`,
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
        select t.space_id, t.equipment_id, e.name as equipment_name, e.name_ar as equipment_name_ar, case when t.equipment_id is null then t.category end as category, count(*)::int as n
        from maintenance_tickets t left join equipment e on e.id = t.equipment_id
        where t.created_at > now() - make_interval(days => ${REPEAT_FAULT_DAYS}) group by 1, 2, 3, 4, 5 having count(*) >= ${REPEAT_FAULT_COUNT}`,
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
        equipmentName: (f.equipmentName as string | null) ?? null, equipmentNameAr: (f.equipmentNameAr as string | null) ?? null, category: (f.category as string | null) ?? null, count: f.n as number,
      })),
    };
  });

  return { deadlines };
}
