/**
 * Smart Alarm: turns events into alarms and carries each one to its end.
 *
 *   event → known source? → rule → severity → already open? → alarm → people told → acknowledged → resolved
 *
 * Everything about one condition happens under one lock (type and key), and the database allows one open
 * alarm per condition, so events that arrive twice or together cannot open two alarms.
 */
import { z } from 'zod';
import {
  ALARM_ACTIONS, ALARM_CATEGORIES, ALARM_EVENT_TYPES, ALARM_FLAP_MINUTES, ALARM_RULES, ALARM_SEVERITIES, ALARM_STATUSES, alarmActionInput, alarmCategoriesFor, alarmRuleInput,
  alertSettingsInput, domainEvent, MAX_ESCALATIONS, severityFor, severityRank,
  type AlarmCategory, type AlarmEventType, type AlarmRule, type AlarmSeverity, type AlarmStatus, type AlarmTeam, type DomainEvent, type Role,
} from '@modaragna/contracts';
import { badRequest, conflict, forbidden, HttpError, notFound, type Db, type ServiceContext } from '@modaragna/service-kit';
import type { Delivery } from './delivery.js';

type Params = Record<string, string | number>;
type AlarmRow = {
  id: string; number: string; type: AlarmEventType; key: string; category: AlarmCategory; source: string; severity: AlarmSeverity; status: AlarmStatus;
  params: string; value: number | null; buildingId: string | null; spaceId: string | null; place: string | null; placeAr: string | null; link: string | null; simulated: boolean;
  occurrences: number; assignedTeam: AlarmTeam | null; assignedTo: string | null; informed: AlarmTeam[]; escalationLevel: number; nextEscalationAt: Date | null;
  detectedAt: Date; lastSeenAt: Date; acknowledgedAt: Date | null; acknowledgedBy: string | null; resolvedAt: Date | null; resolvedBy: string | null; resolution: string | null;
  closedAt: Date | null; closedBy: string | null; updatedAt: Date;
};
type Rule = AlarmRule & { enabled: boolean; changedAt: Date | null };
type Person = { id: string; fullName: string; fullNameAr: string | null; role: Role };
export type Outcome = 'created' | 'repeated' | 'continued' | 'cleared' | 'below_threshold' | 'rule_off' | 'nothing_open' | 'duplicate';

export const alarmReference = (n: number | string) => `AL-${String(n).padStart(5, '0')}`;
/** % and _ mean themselves in a search. */
const likeText = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createAlarms(ctx: ServiceContext, delivery: Delivery) {
  const { app, sql, call } = ctx;

  const effective = (type: AlarmEventType, row?: Record<string, unknown>): Rule => {
    const base = ALARM_RULES[type] as AlarmRule;
    if (!row) return { ...base, enabled: true, changedAt: null };
    return {
      ...base, enabled: row.enabled as boolean, severity: row.severity as AlarmSeverity, roles: row.roles as AlarmTeam[],
      thresholds: row.thresholds ? (JSON.parse(String(row.thresholds)) as Rule['thresholds']) : base.thresholds,
      escalateAfterMinutes: row.escalateAfterMinutes as number | null, escalateTo: row.escalateTo as AlarmTeam[], changedAt: row.updatedAt as Date,
    };
  };
  const ruleFor = async (db: Db, type: AlarmEventType) => effective(type, (await db`select * from alarm_rules where type = ${type}`)[0]);

  const record = (db: Db, alarmId: string, action: string, o: { actor?: string | null; from?: string | null; to?: string | null; detail?: object; text?: string | null } = {}) =>
    db`insert into alarm_actions (alarm_id, actor_id, action, from_status, to_status, detail, text)
       values (${alarmId}, ${o.actor ?? null}, ${action}, ${o.from ?? null}, ${o.to ?? null}, ${JSON.stringify(o.detail ?? {})}, ${o.text ?? null})`;

  /** Tells the teams. The alarm's own words are rendered per reader, so the params travel along unrendered. */
  async function tell(a: AlarmRow, kind: 'new' | 'raised' | 'escalated' | 'assigned', to: { roles?: AlarmTeam[]; userIds?: string[] }, extra: Params = {}, dedupe = '') {
    if (!to.roles?.length && !to.userIds?.length) return 0;
    return delivery.deliver({
      ...to, type: 'smart_alarm', severity: a.severity, category: a.category,
      titleKey: `alarm_${kind}.title`, bodyKey: kind === 'escalated' ? 'alarm_escalated.body' : `alarm.${a.type}.body`,
      params: { ...(JSON.parse(a.params) as Params), alarm: a.type, severity: a.severity, reference: alarmReference(a.number), ...extra },
      link: `/alarms/${a.id}`, dedupeKey: `alarm:${a.id}:${kind}:${a.severity}${dedupe}`,
    });
  }

  /** Detected → active: the responsible teams are told. Runs again from the job when it could not finish. */
  async function dispatch(id: string) {
    const [a] = (await sql`select * from alarms where id = ${id} and status = 'detected'`) as unknown as AlarmRow[];
    if (!a) return;
    const rule = await ruleFor(sql, a.type);
    const roles = rule.roles.filter((r) => a.severity === 'critical' || !a.informed.includes(r));
    const reached = await tell(a, 'new', { roles });
    await sql.begin(async (tx) => {
      const [row] = await tx`
        update alarms set status = 'active', updated_at = now(), assigned_team = coalesce(assigned_team, ${rule.roles[0] ?? null}),
          next_escalation_at = ${rule.escalateAfterMinutes === null ? null : sql`now() + make_interval(mins => ${rule.escalateAfterMinutes})`}
        where id = ${id} and status = 'detected' returning id`;
      if (row) await record(tx, id, 'notified', { from: 'detected', to: 'active', detail: { roles: rule.roles, people: reached } });
    });
  }

  /** One event in. Safe to repeat: the event id is remembered. */
  async function ingest(e: DomainEvent, source: string): Promise<{ outcome: Outcome; alarmId: string | null }> {
    if (ALARM_RULES[e.type].source !== source) throw forbidden(`The ${source} service does not report ${e.type}.`);
    const after: { dispatch?: string; raised?: AlarmRow } = {};
    const result = await sql.begin(async (tx): Promise<{ outcome: Outcome; alarmId: string | null }> => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${`alarm:${e.type}:${e.key}`}, 0))`;
      const [seen] = await tx`select alarm_id from alarm_events where id = ${e.id}`;
      if (seen) return { outcome: 'duplicate', alarmId: (seen.alarmId as string | null) ?? null };
      const log = async (outcome: Exclude<Outcome, 'duplicate'>, alarmId: string | null = null) => {
        await tx`insert into alarm_events (id, type, source, key, phase, body, occurred_at, outcome, alarm_id)
          values (${e.id}, ${e.type}, ${source}, ${e.key}, ${e.phase}, ${JSON.stringify(e)}, ${e.occurredAt}, ${outcome}, ${alarmId})`;
        return { outcome, alarmId };
      };
      const [open] = (await tx`select * from alarms where type = ${e.type} and key = ${e.key} and status not in ('resolved','closed') for update`) as unknown as AlarmRow[];
      const clear = async () => {
        if (!open) return log(e.phase === 'cleared' ? 'nothing_open' : 'below_threshold');
        await tx`update alarms set status = 'resolved', resolved_at = now(), next_escalation_at = null, updated_at = now() where id = ${open.id}`;
        await record(tx, open.id, 'condition_cleared', { from: open.status, to: 'resolved' });
        return log('cleared', open.id);
      };
      if (e.phase === 'cleared') return clear();

      const rule = await ruleFor(tx, e.type);
      if (!rule.enabled) return log('rule_off');
      const severity = rule.gradedBySource ? (e.severity ?? rule.severity) : rule.thresholds && e.value !== undefined ? severityFor(e.value, rule.thresholds) : rule.severity;
      if (!severity) return clear(); // the number fell below every threshold
      const params = JSON.stringify({ ...e.params, ...(e.value === undefined ? {} : { value: e.value }) });

      if (open) {
        const higher = severityRank(severity) > severityRank(open.severity);
        const [row] = (await tx`
          update alarms set occurrences = occurrences + 1, last_seen_at = greatest(last_seen_at, ${e.occurredAt}), params = ${params}, value = ${e.value ?? null},
            severity = ${higher ? severity : open.severity}, link = coalesce(${e.link ?? null}, link), updated_at = now()
          where id = ${open.id} returning *`) as unknown as [AlarmRow];
        if (higher) {
          await record(tx, open.id, 'severity_changed', { detail: { from: open.severity, to: severity } });
          if (open.status !== 'detected') after.raised = row;
        } else await record(tx, open.id, 'repeated', { detail: e.value === undefined ? {} : { value: e.value } });
        return log('repeated', open.id);
      }

      // Back within minutes of ending by itself: the same trouble, so the same alarm, and nobody is told again.
      const [recent] = (await tx`
        select * from alarms where type = ${e.type} and key = ${e.key} and status = 'resolved' and resolved_by is null
          and resolved_at > now() - make_interval(mins => ${ALARM_FLAP_MINUTES}) order by resolved_at desc limit 1 for update`) as unknown as AlarmRow[];
      if (recent && severityRank(severity) <= severityRank(recent.severity)) {
        const to = recent.acknowledgedAt ? 'acknowledged' : 'active';
        await tx`
          update alarms set status = ${to}, resolved_at = null, occurrences = occurrences + 1, last_seen_at = ${e.occurredAt}, params = ${params}, value = ${e.value ?? null},
            next_escalation_at = ${to === 'acknowledged' || rule.escalateAfterMinutes === null || recent.escalationLevel >= MAX_ESCALATIONS ? null : sql`now() + make_interval(mins => ${rule.escalateAfterMinutes})`},
            updated_at = now() where id = ${recent.id}`;
        await record(tx, recent.id, 'continued', { from: 'resolved', to });
        return log('continued', recent.id);
      }

      const [row] = await tx`
        insert into alarms (type, key, category, source, severity, params, value, building_id, space_id, place, place_ar, link, simulated, informed, last_seen_at, auto_resolve_at)
        values (${e.type}, ${e.key}, ${rule.category}, ${source}, ${severity}, ${params}, ${e.value ?? null}, ${e.buildingId ?? null}, ${e.spaceId ?? null}, ${e.place ?? null}, ${e.placeAr ?? null},
          ${e.link ?? null}, ${e.simulated}, ${tx.array([...e.informed])}, ${e.occurredAt}, ${rule.autoResolveHours ? sql`now() + make_interval(hours => ${rule.autoResolveHours})` : null})
        returning id`;
      const id = String(row!.id);
      await record(tx, id, 'detected', { to: 'detected', detail: { severity } });
      after.dispatch = id;
      return log('created', id);
    });
    // Outside the transaction: a slow user service must not hold the lock. The job finishes what fails here.
    try {
      if (after.dispatch) await dispatch(after.dispatch);
      if (after.raised) await tell(after.raised, 'raised', { roles: [...(await ruleFor(sql, e.type)).roles] });
    } catch (err) {
      app.log.warn({ err, alarmId: result.alarmId }, 'could not tell the team yet, will try again');
    }
    return result;
  }

  /* ---------- background work ---------- */
  async function tick() {
    const waiting = await sql`select id from alarms where status = 'detected' and detected_at < now() - interval '20 seconds' limit 50`;
    for (const w of waiting) await dispatch(String(w.id)).catch((err) => app.log.warn({ err, alarmId: w.id }, 'alarm still not dispatched'));

    // Nobody acknowledged in time. The next time moves (or ends) in the same statement, so each step is told once.
    const due = (await sql`select id, type from alarms where status = 'active' and next_escalation_at <= now() limit 50`) as unknown as { id: string; type: AlarmEventType }[];
    for (const d of due) {
      const rule = await ruleFor(sql, d.type);
      const a = await sql.begin(async (tx) => {
        const [row] = (await tx`
          update alarms set escalation_level = escalation_level + 1, updated_at = now(),
            next_escalation_at = case when escalation_level + 1 < ${MAX_ESCALATIONS} and ${rule.escalateAfterMinutes !== null}
              then now() + make_interval(mins => ${rule.escalateAfterMinutes ?? 0}) else null end
          where id = ${d.id} and status = 'active' and next_escalation_at <= now() returning *`) as unknown as AlarmRow[];
        if (row) await record(tx, row.id, 'escalated', { detail: { level: row.escalationLevel, roles: rule.escalateTo } });
        return row;
      });
      if (!a) continue;
      const minutes = Math.round((Date.now() - a.detectedAt.getTime()) / 60_000);
      await tell(a, 'escalated', { roles: [...rule.escalateTo] }, { minutes }, `:${a.escalationLevel}`).catch((err) => app.log.error({ err, alarmId: a.id }, 'escalation could not be sent'));
    }

    // News resolves itself after a while.
    const over = await sql`select id, status from alarms where auto_resolve_at <= now() and status not in ('resolved','closed') limit 200`;
    for (const o of over)
      await sql.begin(async (tx) => {
        const [row] = await tx`update alarms set status = 'resolved', resolved_at = now(), next_escalation_at = null, updated_at = now() where id = ${o.id as string} and status not in ('resolved','closed') returning id`;
        if (row) await record(tx, String(o.id), 'condition_cleared', { from: String(o.status), to: 'resolved', detail: { expired: 1 } });
      });
  }
  /** The event log is only needed to recognise resends; alarms and their history stay. */
  const removeOldEvents = async () => void (await sql`delete from alarm_events where received_at < now() - interval '30 days'`);

  /* ---------- the alarm center ---------- */
  const read = { preHandler: ctx.requirePermission('alarms.read') };
  const manage = { preHandler: ctx.requirePermission('alarms.manage') };
  const configure = { preHandler: ctx.requirePermission('alarms.configure') };
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});
  const people = async (ids: (string | null)[]) => {
    const list = [...new Set(ids.filter(Boolean) as string[])];
    if (!list.length) return new Map<string, Person>();
    const { items } = await call<{ items: Person[] }>('user', '/internal/users/lookup', { body: { ids: list } }).catch(() => ({ items: [] as Person[] }));
    return new Map(items.map((p) => [p.id, { id: p.id, fullName: p.fullName, fullNameAr: p.fullNameAr, role: p.role }]));
  };
  const view = (a: AlarmRow, who: Map<string, Person>) => {
    const { params, informed: _i, key: _k, ...rest } = a;
    return {
      ...rest, number: Number(a.number), reference: alarmReference(a.number), params: JSON.parse(params) as Params,
      assignee: a.assignedTo ? (who.get(a.assignedTo) ?? null) : null, acknowledger: a.acknowledgedBy ? (who.get(a.acknowledgedBy) ?? null) : null,
      resolver: a.resolvedBy ? (who.get(a.resolvedBy) ?? null) : null,
    };
  };
  const mine = (req: Parameters<typeof ctx.user>[0]) => [...alarmCategoriesFor(ctx.user(req).role)];

  const listQuery = z.object({
    status: z.enum(['open', 'unacknowledged', ...ALARM_STATUSES, 'all']).default('open'),
    severity: z.enum(ALARM_SEVERITIES).optional(),
    category: z.enum(ALARM_CATEGORIES).optional(),
    buildingId: z.uuid().optional(),
    escalated: z.enum(['true']).optional(),
    assigned: z.enum(['me']).optional(),
    q: z.string().trim().max(100).optional(),
    sort: z.enum(['severity', 'newest', 'oldest', 'recent']).default('severity'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  });
  app.get('/alarms', read, async (req) => {
    const q = ctx.parse(listQuery, req.query);
    const cats = mine(req);
    const number = /^(?:al-?)?0*(\d{1,9})$/i.exec(q.q ?? '')?.[1];
    const status =
      q.status === 'all' ? sql`true`
      : q.status === 'open' ? sql`status not in ('resolved','closed')`
      : q.status === 'unacknowledged' ? sql`status in ('detected','active')`
      : sql`status = ${q.status}`;
    const where = sql`
      ${status} and category in ${sql(cats)}
        and (${q.severity ?? null}::text is null or severity = ${q.severity ?? null})
        and (${q.category ?? null}::text is null or category = ${q.category ?? null})
        and (${q.buildingId ?? null}::uuid is null or building_id = ${q.buildingId ?? null})
        ${q.escalated ? sql`and escalation_level > 0` : sql``}
        ${q.assigned ? sql`and assigned_to = ${ctx.user(req).userId}` : sql``}
        ${q.q ? sql`and (params ilike ${likeText(q.q)} or place ilike ${likeText(q.q)} or place_ar ilike ${likeText(q.q)} ${number ? sql`or number = ${Number(number)}` : sql``})` : sql``}`;
    const order = {
      severity: sql`(status in ('resolved','closed')), array_position(array['critical','high','medium','low'], severity), detected_at desc`,
      newest: sql`detected_at desc`, oldest: sql`detected_at`, recent: sql`updated_at desc`,
    }[q.sort];
    const [rows, [count]] = await Promise.all([
      sql`select * from alarms where ${where} order by ${order}, id limit ${q.limit} offset ${(q.page - 1) * q.limit}` as unknown as Promise<AlarmRow[]>,
      sql`select count(*)::int as n from alarms where ${where}`,
    ]);
    const who = await people(rows.flatMap((r) => [r.assignedTo, r.acknowledgedBy, r.resolvedBy]));
    return { items: rows.map((r) => view(r, who)), total: count!.n as number, page: q.page, pages: Math.max(1, Math.ceil((count!.n as number) / q.limit)), categories: cats };
  });

  async function summary(cats: AlarmCategory[], from: string | null = null, to: string | null = null) {
    const inCats = sql`category in ${sql(cats)}`;
    const [[now], severity, category, building, daily, [times], activity] = await Promise.all([
      sql`select count(*) filter (where status not in ('resolved','closed'))::int as open,
            count(*) filter (where status not in ('resolved','closed') and severity = 'critical')::int as critical,
            count(*) filter (where status in ('detected','active'))::int as unacknowledged,
            count(*) filter (where status not in ('resolved','closed') and escalation_level > 0)::int as escalated,
            count(*) filter (where resolved_at > now() - interval '7 days')::int as resolved_week
          from alarms where ${inCats}`,
      sql`select severity, count(*)::int as n from alarms where ${inCats} and status not in ('resolved','closed') group by 1`,
      sql`select category, count(*)::int as n from alarms where ${inCats} and status not in ('resolved','closed') group by 1 order by 2 desc`,
      sql`select building_id, count(*)::int as n from alarms where ${inCats} and status not in ('resolved','closed') and building_id is not null group by 1 order by 2 desc`,
      sql`select d::date::text as day, count(a.id)::int as n from generate_series(current_date - 13, current_date, interval '1 day') d
          left join alarms a on a.detected_at::date = d::date and ${inCats} group by 1 order by 1`,
      sql`select avg(extract(epoch from acknowledged_at - detected_at)) / 60 as ack, avg(extract(epoch from resolved_at - detected_at)) / 60 as resolve,
            count(acknowledged_at)::int as acknowledged, count(resolved_at)::int as resolved, count(*)::int as raised, count(*) filter (where escalation_level > 0)::int as escalated
          from alarms where ${inCats} and detected_at >= coalesce(${from}::date, current_date - 30) and detected_at < coalesce(${to}::date, current_date) + 1`,
      sql`select x.id, x.alarm_id, x.action, x.actor_id, x.created_at, a.number, a.type, a.params, a.severity from alarm_actions x join alarms a on a.id = x.alarm_id
          where ${inCats} and x.action not in ('repeated','notified') order by x.id desc limit 12`,
    ]);
    const round = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));
    const who = await people(activity.map((x) => x.actorId as string | null));
    return {
      ...now, severity: Object.fromEntries(ALARM_SEVERITIES.map((s) => [s, (severity.find((x) => x.severity === s)?.n as number) ?? 0])),
      byCategory: category, byBuilding: building, daily,
      averages: { acknowledgeMinutes: round(times!.ack), resolveMinutes: round(times!.resolve), acknowledged: times!.acknowledged, resolved: times!.resolved, raised: times!.raised, escalated: times!.escalated },
      activity: activity.map((x) => ({ id: Number(x.id), alarmId: x.alarmId, action: x.action, at: x.createdAt, reference: alarmReference(String(x.number)), type: x.type, severity: x.severity, params: JSON.parse(String(x.params)) as Params, actor: x.actorId ? (who.get(String(x.actorId)) ?? null) : null })),
    };
  }
  app.get('/alarms/summary', read, async (req) => summary(mine(req)));

  /* Rules: everyone who works alarms may read them; only the administrator changes them. */
  app.get('/alarms/rules', read, async (req) => {
    const cats = mine(req);
    const rows = new Map((await sql`select * from alarm_rules`).map((r) => [String(r.type), r]));
    return { items: ALARM_EVENT_TYPES.filter((t) => cats.includes(ALARM_RULES[t].category)).map((type) => ({ type, ...effective(type, rows.get(type)) })) };
  });
  const ruleType = z.enum(ALARM_EVENT_TYPES);
  app.put<{ Params: { type: string } }>('/alarms/rules/:type', configure, async (req) => {
    const type = ctx.parse(ruleType, req.params.type);
    const b = ctx.parse(alarmRuleInput, req.body);
    const base = ALARM_RULES[type] as AlarmRule;
    // A role that cannot open this category would receive a link it may not follow.
    for (const r of [...b.roles, ...b.escalateTo])
      if (!alarmCategoriesFor(r).includes(base.category)) throw badRequest('role_cannot_see_category', 'That role does not work with this kind of alarm.', { role: r });
    if (base.thresholds && !Object.keys(b.thresholds ?? {}).length) throw badRequest('thresholds_required', 'This rule needs at least one threshold.');
    const before = await ruleFor(sql, type);
    await sql`
      insert into alarm_rules (type, enabled, severity, thresholds, roles, escalate_after_minutes, escalate_to, updated_by)
      values (${type}, ${b.enabled}, ${b.severity}, ${base.thresholds ? JSON.stringify(b.thresholds) : null}, ${sql.array(b.roles)}, ${b.escalateAfterMinutes}, ${sql.array(b.escalateTo)}, ${ctx.user(req).userId})
      on conflict (type) do update set enabled = excluded.enabled, severity = excluded.severity, thresholds = excluded.thresholds, roles = excluded.roles,
        escalate_after_minutes = excluded.escalate_after_minutes, escalate_to = excluded.escalate_to, updated_by = excluded.updated_by, updated_at = now()`;
    const pick = (r: Pick<Rule, 'enabled' | 'severity' | 'thresholds' | 'roles' | 'escalateAfterMinutes' | 'escalateTo'>) =>
      ({ enabled: r.enabled, severity: r.severity, thresholds: r.thresholds ?? null, roles: r.roles, escalateAfterMinutes: r.escalateAfterMinutes, escalateTo: r.escalateTo });
    await audit(req, 'alarm_rule_changed', { type, from: pick(before), to: b });
    return { rule: { type, ...(await ruleFor(sql, type)) } };
  });

  /* Personal settings: apply to every notification, except that critical alarms ignore them. */
  const own = { preHandler: ctx.requirePermission('notifications.own') };
  app.get('/alarms/settings', own, async (req) => {
    const [s] = await sql`select min_severity, muted_categories, quiet_from, quiet_to from alert_settings where user_id = ${ctx.user(req).userId}`;
    return { settings: s ?? { minSeverity: 'low', mutedCategories: [], quietFrom: null, quietTo: null }, categories: mine(req) };
  });
  app.put('/alarms/settings', own, async (req) => {
    const s = ctx.parse(alertSettingsInput, req.body);
    await sql`
      insert into alert_settings (user_id, min_severity, muted_categories, quiet_from, quiet_to)
      values (${ctx.user(req).userId}, ${s.minSeverity}, ${sql.array(s.mutedCategories)}, ${s.quietFrom}, ${s.quietTo})
      on conflict (user_id) do update set min_severity = excluded.min_severity, muted_categories = excluded.muted_categories,
        quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, updated_at = now()`;
    return { settings: s };
  });

  /* Who an alarm can be given to: active people of the teams that work with its category. */
  app.get('/alarms/people', read, async () => {
    const { items } = await call<{ items: Person[] }>('user', '/internal/users/lookup', { body: { roles: ['administrator', 'facility_manager', 'it_administrator'] } });
    return { items: items.map((p) => ({ id: p.id, fullName: p.fullName, fullNameAr: p.fullNameAr, role: p.role })) };
  });

  const loadOwn = async (db: Db, id: string, req: Parameters<typeof ctx.user>[0], lock = false) => {
    const [a] = (await db`select * from alarms where id = ${id} ${lock ? sql`for update` : sql``}`) as unknown as AlarmRow[];
    if (!a) throw notFound('alarm');
    if (!mine(req).includes(a.category)) {
      ctx.auditDenied(req, `alarm.${a.category}`);
      throw forbidden('This alarm belongs to another team.');
    }
    return a;
  };
  const detail = async (id: string, req: Parameters<typeof ctx.user>[0]) => {
    const a = await loadOwn(sql, id, req);
    const actions = await sql`select * from alarm_actions where alarm_id = ${id} order by id`;
    const who = await people([a.assignedTo, a.acknowledgedBy, a.resolvedBy, ...actions.map((x) => x.actorId as string | null)]);
    const rule = await ruleFor(sql, a.type);
    return {
      alarm: view(a, who),
      rule: { roles: rule.roles, escalateAfterMinutes: rule.escalateAfterMinutes, escalateTo: rule.escalateTo, thresholds: rule.thresholds ?? null, maxEscalations: MAX_ESCALATIONS },
      history: actions.map((x) => ({ id: Number(x.id), action: x.action, from: x.fromStatus, to: x.toStatus, detail: JSON.parse(String(x.detail)) as Record<string, unknown>, text: x.text, at: x.createdAt, actor: x.actorId ? (who.get(String(x.actorId)) ?? null) : null, system: !x.actorId })),
      allowed: (Object.keys(ALARM_ACTIONS) as (keyof typeof ALARM_ACTIONS)[]).filter((k) => ALARM_ACTIONS[k].from.includes(a.status)),
    };
  };
  app.get<{ Params: { id: string } }>('/alarms/:id', read, async (req) => detail(ctx.parse(z.uuid(), req.params.id), req));

  const VERB = { acknowledge: 'acknowledged', investigate: 'investigating', note: 'noted', assign: 'assigned', escalate: 'severity_changed', resolve: 'resolved', close: 'closed', reopen: 'reopened' } as const;
  app.post<{ Params: { id: string } }>('/alarms/:id/actions', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const me = ctx.user(req).userId;
    const b = ctx.parse(alarmActionInput, req.body);
    if (b.action === 'assign' && b.userId) {
      const { user } = await call<{ user: { role: Role; active: boolean } }>('user', `/internal/users/${b.userId}/profile`).catch((e: HttpError) => {
        if (e.status === 404) throw badRequest('unknown_user', 'Choose an existing person.');
        throw e;
      });
      if (!user.active || user.role !== b.team) throw badRequest('not_in_team', 'That person is not an active member of this team.');
    }
    const updated = await sql.begin(async (tx) => {
      const a = await loadOwn(tx, id, req, true);
      const step = ALARM_ACTIONS[b.action];
      if (!step.from.includes(a.status)) throw conflict('bad_transition', 'That step does not apply to this alarm now.', { status: a.status });
      if (b.action === 'assign' && !alarmCategoriesFor(b.team).includes(a.category)) throw badRequest('role_cannot_see_category', 'That role does not work with this kind of alarm.');
      if (b.action === 'escalate' && severityRank(b.severity) <= severityRank(a.severity)) throw badRequest('severity_must_rise', 'Choose a higher severity than the alarm has now.');
      const extra =
        b.action === 'acknowledge' ? sql`, acknowledged_at = now(), acknowledged_by = ${me}, next_escalation_at = null, assigned_to = coalesce(assigned_to, ${me})`
        : b.action === 'assign' ? sql`, assigned_team = ${b.team}, assigned_to = ${b.userId ?? null}`
        : b.action === 'escalate' ? sql`, severity = ${b.severity}`
        : b.action === 'resolve' ? sql`, resolved_at = now(), resolved_by = ${me}, resolution = ${b.text}, next_escalation_at = null`
        : b.action === 'close' ? sql`, closed_at = now(), closed_by = ${me}`
        : b.action === 'reopen' ? sql`, resolved_at = null, resolved_by = null, resolution = null`
        : sql``;
      const [row] = (await tx`update alarms set status = ${step.to ?? a.status}, updated_at = now() ${extra} where id = ${id} returning *`) as unknown as [AlarmRow];
      const info = b.action === 'escalate' ? { from: a.severity, to: b.severity } : b.action === 'assign' ? { team: b.team, userId: b.userId ?? null } : {};
      await record(tx, id, VERB[b.action], { actor: me, from: a.status, to: row.status, detail: info, text: b.text ?? null });
      return { row, before: a };
    });
    await audit(req, `alarm_${VERB[b.action]}`, {
      id, reference: alarmReference(updated.row.number), from: updated.before.status, to: updated.row.status,
      ...(b.action === 'escalate' ? { severityFrom: updated.before.severity, severityTo: b.severity } : {}), ...(b.action === 'assign' ? { team: b.team, assignedTo: b.userId ?? null } : {}),
      ...(b.text ? { reason: b.text } : {}),
    });
    const stamp = `:${Date.now()}`;
    if (b.action === 'assign') await tell(updated.row, 'assigned', b.userId ? { userIds: [b.userId] } : { roles: [b.team] }, {}, stamp).catch((err) => app.log.error({ err }, 'assignment could not be sent'));
    if (b.action === 'escalate') {
      const rule = await ruleFor(sql, updated.row.type);
      await tell(updated.row, 'raised', { roles: [...new Set([...rule.roles, ...rule.escalateTo])] }, {}, stamp).catch((err) => app.log.error({ err }, 'escalation could not be sent'));
    }
    return detail(id, req);
  });

  /* ---------- other services ---------- */
  const svc = { preHandler: ctx.requireService };
  app.post('/internal/events', svc, async (req) => ingest(ctx.parse(domainEvent, req.body), req.callerService!));
  /* Figures for reports: totals by type for a period, limited to what the reader's role may see. */
  app.post('/internal/alarms/report', svc, async (req) => {
    const b = ctx.parse(z.object({ from: z.iso.date(), to: z.iso.date(), role: z.enum(['administrator', 'facility_manager', 'it_administrator']) }), req.body);
    const cats = [...alarmCategoriesFor(b.role)];
    const items = await sql`
      select type, category, count(*)::int as raised, count(*) filter (where severity in ('high','critical'))::int as serious, count(resolved_at)::int as resolved,
        count(*) filter (where escalation_level > 0)::int as escalated,
        round(avg(extract(epoch from acknowledged_at - detected_at)) / 60)::int as acknowledge_minutes, round(avg(extract(epoch from resolved_at - detected_at)) / 60)::int as resolve_minutes
      from alarms where category in ${sql(cats)} and detected_at >= ${b.from}::date and detected_at < ${b.to}::date + 1 group by 1, 2 order by raised desc, type`;
    return { items };
  });

  return { ingest, dispatch, tick, removeOldEvents, summary };
}
export type Alarms = ReturnType<typeof createAlarms>;
