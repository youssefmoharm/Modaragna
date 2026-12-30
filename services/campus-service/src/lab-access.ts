/**
 * Laboratory access control, grants and IT alerts (smart campus phase 3).
 *
 * In the demo every attempt comes from a simulated source. In a live installation attempts come only
 * from card readers at the doors (door-readers.ts), stored with verified_physical = true. A refused
 * attempt is never stored as an entry; the database enforces both. Refusals raise an IT incident, grouped per person and laboratory over 15 minutes.
 */
import { z } from 'zod';
import { simulateExternals, incidentActionInput, labGrantDecisionInput, labGrantInput, labGrantRequestInput, labPolicyInput } from '@modaragna/contracts';
import { badRequest, conflict, every, notFound, notify, type Db, type Outbox, type ServiceContext } from '@modaragna/service-kit';
import { doorReaderRoutes } from './door-readers.js';
import { decide, severity, type Grant, type Lab, type Person } from './lab-rules.js';

export type Profile = { id: string; fullName: string; email: string; role: string; active: boolean; departmentId: string | null };
const RANK = { low: 0, medium: 1, high: 2 } as const;
const toTime = (m: number) => (m === 1440 ? '24:00' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Days before a grant ends at which the administrator hears about it. */
const GRANT_WARN_DAYS = 3;

export function labAccessRoutes(ctx: ServiceContext, outbox: Outbox, opts: { jobs?: boolean } = {}) {
  const { app, sql, call } = ctx;
  const guard = (...p: Parameters<typeof ctx.requirePermission>) => ({ preHandler: ctx.requirePermission(...p) });
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>, result = 'success') =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result, detail, ip: req.ip } }).catch(() => {});
  const profile = (id: string) =>
    call<{ user: Profile }>('user', `/internal/users/${id}/profile`).then(
      (r) => r.user,
      (e: { status?: number }) => {
        if (e?.status === 404) throw badRequest('unknown_user', 'Choose an existing person.');
        throw e;
      },
    );
  const people = async (ids: (string | null)[]) => {
    const list = [...new Set(ids.filter(Boolean) as string[])];
    if (!list.length) return new Map<string, { fullName: string; fullNameAr: string | null; role?: string }>();
    const r = await call<{ items: { id: string; fullName: string; fullNameAr: string | null; role?: string }[] }>('user', '/internal/users/lookup', { body: { ids: list } });
    return new Map(r.items.map((p) => [p.id, p]));
  };

  const labSelect = (db: Db) => db`
    select s.id, s.name, s.name_ar, s.kind, s.status, s.restricted, s.capacity, s.access_days, s.access_open_min, s.access_close_min,
      b.code as building_code, coalesce(s.department_id, b.department_id) as effective_department_id
    from spaces s join buildings b on b.id = s.building_id`;
  const loadLab = async (db: Db, id: string) => {
    const [lab] = (await db`${labSelect(db)} where s.id = ${id}`) as unknown as (Lab & { name: string; buildingCode: string })[];
    if (!lab) throw notFound('laboratory');
    if (lab.kind !== 'laboratory') throw badRequest('not_a_laboratory', 'Access control applies to laboratories only.');
    return lab;
  };
  const activeGrants = (db: Db, userId: string, spaceId: string) =>
    db`select id, valid_from, valid_until from lab_access_grants where user_id = ${userId} and space_id = ${spaceId} and status = 'active'` as unknown as Promise<Grant[]>;
  const labView = (l: Lab & { name: string; nameAr?: string | null; buildingCode: string; capacity?: number }) => ({
    id: l.id, name: l.name, nameAr: l.nameAr ?? null, building: l.buildingCode, capacity: l.capacity, status: l.status, restricted: l.restricted,
    departmentId: l.effectiveDepartmentId, accessDays: l.accessDays, openTime: toTime(l.accessOpenMin), closeTime: toTime(l.accessCloseMin),
  });

  /**
   * Decides one attempt and records it, raising or escalating an incident when refused.
   * Serialised per person and laboratory so repeated attempts are counted exactly.
   */
  async function simulated(req: Parameters<typeof ctx.user>[0], userId: string, spaceId: string, at: Date, source: 'self_service_simulated' | 'it_simulator') {
    // Made-up entries have no place in a live installation's access log.
    if (!simulateExternals()) throw conflict('simulation_off', 'Simulated entries are turned off in this installation.');
    return attempt({ person: await profile(userId), spaceId, at, source, actorId: ctx.user(req).userId, ip: req.ip });
  }

  type Attempt = { person: Profile | null; spaceId: string; at: Date; ip: string } & (
    | { source: 'self_service_simulated' | 'it_simulator'; actorId: string; readerId?: undefined }
    | { source: 'door_reader'; readerId: string; actorId?: undefined }
  );
  async function attempt({ person, spaceId, at, source, actorId, readerId, ip }: Attempt) {
    const userId = person?.id ?? null;
    const physical = source === 'door_reader';
    const record = (action: string, detail: Record<string, unknown>, outcome: string) =>
      call('user', '/internal/audit', { body: { userId: actorId ?? userId, action, result: outcome, detail, ip } }).catch(() => {});
    const result = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${`lab:${userId ?? 'unknown'}:${spaceId}`}, 0))`;
      const lab = await loadLab(tx, spaceId);
      const d = person ? decide(lab, person, await activeGrants(tx, person.id, spaceId), at) : { decision: 'denied' as const, rule: 'unknown_card', grantId: null };
      let incident: Record<string, unknown> | null | undefined = null;
      if (d.decision === 'denied') {
        const [{ n }] = (await tx`
          select count(*)::int as n from lab_access_attempts
          where user_id is not distinct from ${userId}::uuid and space_id = ${spaceId} and decision = 'denied' and attempted_at > ${at}::timestamptz - interval '15 minutes'`) as unknown as [{ n: number }];
        const recent = n + 1;
        const sev = severity(d.rule, recent);
        const [open] = await tx`
          select * from lab_incidents where user_id is not distinct from ${userId}::uuid and space_id = ${spaceId} and status <> 'resolved'
            and last_at > ${at}::timestamptz - interval '15 minutes' order by last_at desc limit 1 for update`;
        if (open) {
          const raised = RANK[sev] > RANK[open.severity as keyof typeof RANK] ? sev : (open.severity as string);
          [incident] = (await tx`
            update lab_incidents set attempt_count = attempt_count + 1, last_at = ${at}, severity = ${raised}, reason = ${d.rule}
            where id = ${open.id as string} returning *`) as unknown as Record<string, unknown>[];
        } else {
          [incident] = (await tx`
            insert into lab_incidents (space_id, user_id, severity, reason, first_at, last_at)
            values (${spaceId}, ${userId}, ${sev}, ${d.rule}, ${at}, ${at}) returning *`) as unknown as Record<string, unknown>[];
        }
        (incident as Record<string, unknown>).recent = recent;
        const place = `${lab.buildingCode} ${lab.name}`;
        await outbox.emit(tx, {
          type: 'lab.incident', key: String(incident!.id), severity: incident!.severity as 'low' | 'medium' | 'high', occurredAt: new Date().toISOString(),
          params: { lab: place, person: person?.fullName ?? '?', count: recent }, spaceId, place, link: `/incidents?open=${incident!.id as string}`,
          // The notice below already tells IT, with the exact reason.
          simulated: !physical, informed: ['it_administrator'],
        });
      }
      const [row] = await tx`
        insert into lab_access_attempts (space_id, user_id, user_role, user_department_id, attempted_at, decision, reason, rule, grant_id,
          source, verified_physical, reader_id, entry_recorded, incident_id, actor_id)
        values (${spaceId}, ${userId}, ${person?.role ?? null}, ${person?.departmentId ?? null}, ${at}, ${d.decision}, ${d.rule}, ${d.rule}, ${d.grantId},
          ${source}, ${physical}, ${readerId ?? null}, ${d.decision === 'allowed'}, ${(incident?.id as string) ?? null}, ${actorId ?? null})
        returning *`;
      return { lab, d, incident, row: row! };
    });
    if (result.incident) outbox.kick();
    const labName = `${result.lab.buildingCode} ${result.lab.name}`;
    if (result.d.decision === 'denied' && result.incident) {
      const inc = result.incident;
      await record('lab_access_denied', { spaceId, userId, rule: result.d.rule, incidentId: inc.id, source }, 'denied');
      // One alert per incident and severity: a repeat that raises the severity alerts again.
      await notify(call, {
        roles: ['it_administrator'],
        type: 'lab_access_alert',
        titleKey: `lab_access_alert.title.${inc.severity as string}`,
        bodyKey: `${physical ? 'lab_door_alert' : 'lab_access_alert'}.body.${result.d.rule}`,
        params: { lab: labName, person: person?.fullName ?? '', count: Number(inc.recent) },
        link: `/incidents?open=${inc.id as string}`,
        dedupeKey: `lab_incident:${inc.id as string}:${inc.severity as string}`,
      }).catch((err) => app.log.error({ err }, 'lab access alert failed'));
    } else {
      await record('lab_access_allowed', { spaceId, userId, rule: result.d.rule, source }, 'success');
    }
    return {
      attempt: {
        id: Number(result.row.id), decision: result.d.decision, rule: result.d.rule, attemptedAt: result.row.attemptedAt, source,
        simulated: !physical, verifiedPhysical: physical, entryRecorded: result.row.entryRecorded,
      },
      lab: labView(result.lab),
      incident: result.incident ? { id: result.incident.id, severity: result.incident.severity, attemptCount: result.incident.attemptCount } : null,
    };
  }

  /* ---------- laboratories and their policies ---------- */
  app.get('/lab-access/labs', guard('campus.read'), async (req) => {
    const me = ctx.user(req);
    const labs = (await sql`${labSelect(sql)} where s.kind = 'laboratory' order by b.code, s.name`) as unknown as (Lab & { name: string; buildingCode: string })[];
    const teaching = me.role === 'instructor' || me.role === 'teaching_assistant';
    if (!teaching) return { items: labs.map(labView) };
    // For instructors and TAs: would they be let in right now, and why.
    const person = await profile(me.userId);
    const grants = (await sql`
      select id, space_id, status, valid_from, valid_until, decision_note from lab_access_grants
      where user_id = ${me.userId} and status in ('active','requested','rejected') order by created_at desc`) as unknown as (Grant & { spaceId: string; status: string; decisionNote: string | null })[];
    const now = new Date();
    return {
      items: labs.map((l) => {
        const mine = grants.filter((g) => g.spaceId === l.id);
        return {
          ...labView(l),
          now: decide(l, person as Person, mine.filter((g) => g.status === 'active'), now),
          grants: mine.map((g) => ({ id: g.id, status: g.status, validFrom: g.validFrom, validUntil: g.validUntil, note: g.decisionNote })),
        };
      }),
    };
  });

  app.put<{ Params: { id: string } }>('/lab-access/labs/:id/policy', guard('labaccess.policy'), async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const p = ctx.parse(labPolicyInput, req.body);
    await loadLab(sql, id);
    await sql`update spaces set access_days = ${sql.array(p.accessDays)}, access_open_min = ${toMin(p.openTime)}, access_close_min = ${toMin(p.closeTime)} where id = ${id}`;
    await audit(req, 'lab_policy_changed', { id, ...p });
    return { lab: labView(await loadLab(sql, id)) };
  });

  /* ---------- attempts (simulated) ---------- */
  app.post('/lab-access/attempts', guard('labaccess.attempt'), async (req) => {
    const me = ctx.user(req);
    const { spaceId } = ctx.parse(z.object({ spaceId: z.uuid() }), req.body);
    return simulated(req, me.userId, spaceId, new Date(), 'self_service_simulated');
  });

  app.post('/lab-access/simulate', guard('labaccess.simulate'), async (req) => {
    const b = ctx.parse(z.object({ userId: z.uuid(), spaceId: z.uuid(), at: z.iso.datetime({ offset: true }).optional() }), req.body);
    const at = b.at ? new Date(b.at) : new Date();
    if (Math.abs(at.getTime() - Date.now()) > 7 * 86_400_000) throw badRequest('time_out_of_range', 'Simulate a time within a week of now.');
    return simulated(req, b.userId, b.spaceId, at, 'it_simulator');
  });

  app.get('/lab-access/attempts', guard('labaccess.read'), async (req) => {
    const q = ctx.parse(z.object({ spaceId: z.uuid().optional(), userId: z.uuid().optional(), decision: z.enum(['allowed', 'denied']).optional() }), req.query);
    const rows = await sql`
      select a.*, s.name as space_name, s.name_ar as space_name_ar, b.code as building_code
      from lab_access_attempts a join spaces s on s.id = a.space_id join buildings b on b.id = s.building_id
      where (${q.spaceId ?? null}::uuid is null or a.space_id = ${q.spaceId ?? null})
        and (${q.userId ?? null}::uuid is null or a.user_id = ${q.userId ?? null})
        and (${q.decision ?? null}::text is null or a.decision = ${q.decision ?? null})
      order by a.attempted_at desc limit 200`;
    const who = await people(rows.map((r) => r.userId as string));
    return { items: rows.map((r) => ({ ...r, id: Number(r.id), person: who.get(r.userId as string) ?? null })) };
  });

  /* ---------- grants ---------- */
  app.get('/lab-access/grants', guard('campus.read'), async (req) => {
    const me = ctx.user(req);
    const all = me.role === 'administrator' || me.role === 'it_administrator';
    const rows = await sql`
      select g.*, s.name as space_name, s.name_ar as space_name_ar, b.code as building_code
      from lab_access_grants g join spaces s on s.id = g.space_id join buildings b on b.id = s.building_id
      where ${all ? sql`true` : sql`g.user_id = ${me.userId}`}
      order by (g.status = 'requested') desc, g.created_at desc limit 300`;
    const who = await people(rows.flatMap((r) => [r.userId as string, r.decidedBy as string]));
    return { items: rows.map((r) => ({ ...r, person: who.get(r.userId as string) ?? null, decider: who.get(r.decidedBy as string) ?? null })) };
  });

  const grantableUser = async (userId: string) => {
    const p = await profile(userId);
    if (!p.active) throw badRequest('inactive_account', 'This account is deactivated.');
    return p;
  };

  app.post('/lab-access/grants', guard('labaccess.grant'), async (req, reply) => {
    const me = ctx.user(req);
    const g = ctx.parse(labGrantInput, req.body);
    const lab = await loadLab(sql, g.spaceId);
    const person = await grantableUser(g.userId);
    const [row] = await sql`
      insert into lab_access_grants (space_id, user_id, status, reason, valid_from, valid_until, requested_by, decided_by, decided_at)
      values (${g.spaceId}, ${g.userId}, 'active', ${g.reason}, ${g.validFrom ?? new Date().toISOString()}, ${g.validUntil ?? null}, ${me.userId}, ${me.userId}, now())
      returning *`;
    await audit(req, 'lab_access_granted', { id: row!.id, spaceId: g.spaceId, userId: g.userId, validUntil: g.validUntil ?? null });
    await notify(call, {
      userIds: [g.userId], type: 'lab_access_grant', titleKey: 'lab_access_grant_approved.title', bodyKey: 'lab_access_grant_approved.body',
      params: { lab: `${lab.buildingCode} ${lab.name}`, note: g.reason }, link: '/lab-access', dedupeKey: `lab_grant:${row!.id as string}:active`,
    }).catch(() => {});
    return reply.status(201).send({ grant: { ...row, person: { fullName: person.fullName } } });
  });

  app.post('/lab-access/grant-requests', guard('labaccess.request'), async (req, reply) => {
    const me = ctx.user(req);
    const b = ctx.parse(labGrantRequestInput, req.body);
    const lab = await loadLab(sql, b.spaceId);
    const person = await profile(me.userId);
    let row;
    try {
      [row] = await sql`
        insert into lab_access_grants (space_id, user_id, status, reason, requested_by)
        values (${b.spaceId}, ${me.userId}, 'requested', ${b.reason}, ${me.userId}) returning *`;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('already_requested', 'You already have an open request for this laboratory.');
      throw err;
    }
    await audit(req, 'lab_access_requested', { id: row!.id, spaceId: b.spaceId });
    await notify(call, {
      roles: ['administrator'], type: 'lab_access_grant', titleKey: 'lab_access_grant_requested.title', bodyKey: 'lab_access_grant_requested.body',
      params: { lab: `${lab.buildingCode} ${lab.name}`, person: person.fullName }, link: '/lab-access', dedupeKey: `lab_grant:${row!.id as string}:requested`,
    }).catch(() => {});
    return reply.status(201).send({ grant: row });
  });

  app.post<{ Params: { id: string } }>('/lab-access/grants/:id/decision', guard('labaccess.grant'), async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const d = ctx.parse(labGrantDecisionInput, req.body);
    const [pre] = await sql`select * from lab_access_grants where id = ${id}`;
    if (!pre) throw notFound('grant');
    if (pre.status !== 'requested') throw conflict('already_decided', 'This request has already been decided.');
    if (d.decision === 'approve') await grantableUser(pre.userId as string);
    const [row] =
      d.decision === 'approve'
        ? await sql`update lab_access_grants set status = 'active', valid_from = now(), valid_until = ${d.validUntil ?? null}, decision_note = ${d.note ?? null},
            decided_by = ${me.userId}, decided_at = now() where id = ${id} and status = 'requested' returning *`
        : await sql`update lab_access_grants set status = 'rejected', decision_note = ${d.note}, decided_by = ${me.userId}, decided_at = now()
            where id = ${id} and status = 'requested' returning *`;
    if (!row) throw conflict('already_decided', 'This request has already been decided.');
    const lab = await loadLab(sql, row.spaceId as string);
    const ok = d.decision === 'approve';
    await audit(req, ok ? 'lab_access_granted' : 'lab_access_request_rejected', { id, spaceId: row.spaceId, userId: row.userId });
    await notify(call, {
      userIds: [row.userId as string], type: 'lab_access_grant',
      titleKey: ok ? 'lab_access_grant_approved.title' : 'lab_access_grant_rejected.title',
      bodyKey: ok ? 'lab_access_grant_approved.body' : 'lab_access_grant_rejected.body',
      params: { lab: `${lab.buildingCode} ${lab.name}`, note: d.note ?? '' }, link: '/lab-access', dedupeKey: `lab_grant:${id}:${row.status as string}`,
    }).catch(() => {});
    return { grant: row };
  });

  app.post<{ Params: { id: string } }>('/lab-access/grants/:id/revoke', guard('labaccess.grant'), async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const { note } = ctx.parse(z.object({ note: z.string().trim().min(5, 'reason_required').max(1000) }), req.body);
    const [row] = await sql`
      update lab_access_grants set status = 'revoked', decision_note = ${note}, decided_by = ${me.userId}, decided_at = now()
      where id = ${id} and status = 'active' returning *`;
    if (row?.expiryAlertedAt) {
      await outbox.emit(sql, { type: 'lab.grant_expiring', phase: 'cleared', key: id });
      outbox.kick();
    }
    if (!row) throw conflict('not_active', 'Only active access can be revoked.');
    await audit(req, 'lab_access_revoked', { id, spaceId: row.spaceId, userId: row.userId, note });
    return { grant: row };
  });

  /* ---------- incidents ---------- */
  app.get('/incidents', guard('incidents.read'), async (req) => {
    const q = ctx.parse(z.object({ status: z.enum(['open', 'resolved', 'all']).default('open') }), req.query);
    const filter = q.status === 'all' ? sql`true` : q.status === 'open' ? sql`i.status <> 'resolved'` : sql`i.status = 'resolved'`;
    const rows = await sql`
      select i.*, s.name as space_name, s.name_ar as space_name_ar, b.code as building_code
      from lab_incidents i join spaces s on s.id = i.space_id join buildings b on b.id = s.building_id
      where ${filter}
      order by case i.severity when 'high' then 0 when 'medium' then 1 else 2 end, i.last_at desc limit 300`;
    const who = await people(rows.flatMap((r) => [r.userId as string, r.assignedTo as string]));
    return { items: rows.map((r) => ({ ...r, person: who.get(r.userId as string) ?? null })) };
  });

  app.get<{ Params: { id: string } }>('/incidents/:id', guard('incidents.read'), async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [inc] = await sql`
      select i.*, s.name as space_name, s.name_ar as space_name_ar, b.code as building_code
      from lab_incidents i join spaces s on s.id = i.space_id join buildings b on b.id = s.building_id where i.id = ${id}`;
    if (!inc) throw notFound('incident');
    const [notes, attempts] = await Promise.all([
      sql`select * from lab_incident_notes where incident_id = ${id} order by created_at`,
      sql`select * from lab_access_attempts where incident_id = ${id} order by attempted_at`,
    ]);
    const who = await people([inc.userId as string, ...notes.map((n) => n.authorId as string)]);
    const p = inc.userId ? await profile(inc.userId as string).catch(() => null) : null;
    return {
      incident: { ...inc, person: p ? { fullName: p.fullName, email: p.email, role: p.role, departmentId: p.departmentId } : null },
      notes: notes.map((n) => ({ ...n, id: Number(n.id), author: who.get(n.authorId as string) ?? null })),
      attempts: attempts.map((a) => ({ ...a, id: Number(a.id) })),
    };
  });

  app.post<{ Params: { id: string } }>('/incidents/:id/actions', guard('incidents.manage'), async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const a = ctx.parse(incidentActionInput, req.body);
    const row = await sql.begin(async (tx) => {
      const [inc] = await tx`select * from lab_incidents where id = ${id} for update`;
      if (!inc) throw notFound('incident');
      const resolved = inc.status === 'resolved';
      if (a.action === 'reopened' ? !resolved : resolved && a.action !== 'note') throw conflict('bad_transition', 'That step does not apply to this incident now.');
      if (a.action === 'acknowledged' && inc.status !== 'open') throw conflict('bad_transition', 'Only a new incident can be acknowledged.');
      const [updated] =
        a.action === 'note'
          ? [inc]
          : a.action === 'resolved'
            ? await tx`update lab_incidents set status = 'resolved', resolution = ${a.text}, resolved_by = ${me.userId}, resolved_at = now() where id = ${id} returning *`
            : a.action === 'reopened'
              ? await tx`update lab_incidents set status = 'investigating', resolution = null, resolved_by = null, resolved_at = null where id = ${id} returning *`
              : await tx`update lab_incidents set status = ${a.action}, assigned_to = coalesce(assigned_to, ${me.userId}) where id = ${id} returning *`;
      await tx`insert into lab_incident_notes (incident_id, author_id, action, text) values (${id}, ${me.userId}, ${a.action}, ${a.text ?? null})`;
      if (a.action === 'resolved') await outbox.emit(tx, { type: 'lab.incident', phase: 'cleared', key: id });
      if (a.action === 'reopened') {
        const lab = await loadLab(tx, inc.spaceId as string);
        const place = `${lab.buildingCode} ${lab.name}`;
        const name = inc.userId ? ((await people([inc.userId as string])).get(inc.userId as string)?.fullName ?? '?') : '?';
        await outbox.emit(tx, {
          type: 'lab.incident', key: id, severity: inc.severity as 'low' | 'medium' | 'high', spaceId: lab.id, place, link: `/incidents?open=${id}`,
          params: { lab: place, person: name, count: Number(inc.attemptCount) },
        });
      }
      return updated!;
    });
    outbox.kick();
    await audit(req, `incident_${a.action}`, { id });
    return { incident: row };
  });

  /* Counts for the incidents page, dashboards (phase 5) and the IT home page. */
  const summary = async () => {
    const [s] = await sql`
      select
        (select count(*)::int from lab_incidents where status <> 'resolved') as open_incidents,
        (select count(*)::int from lab_incidents where status <> 'resolved' and severity = 'high') as high_incidents,
        (select count(*)::int from lab_access_attempts where decision = 'denied' and attempted_at > now() - interval '7 days') as denied_7d,
        (select count(*)::int from lab_access_grants where status = 'requested') as pending_grants`;
    return s as { openIncidents: number; highIncidents: number; denied7d: number; pendingGrants: number };
  };
  app.get('/lab-access/summary', guard('labaccess.read'), summary);
  app.get('/internal/lab-access/summary', { preHandler: ctx.requireService }, summary);

  doorReaderRoutes(ctx, { attempt, audit, loadLab: (id) => loadLab(sql, id) });

  /* May this person use the laboratory at all, whatever the hour? For the timetable, which plans ahead. */
  app.post('/internal/lab-access/may-use', { preHandler: ctx.requireService }, async (req) => {
    const b = ctx.parse(z.object({ userId: z.uuid(), spaceId: z.uuid() }), req.body);
    const lab = await loadLab(sql, b.spaceId);
    if (!lab.restricted) return { allowed: true };
    const person = await profile(b.userId);
    if (person.role === 'instructor' && person.departmentId && person.departmentId === lab.effectiveDepartmentId) return { allowed: true };
    const now = Date.now();
    const grants = await activeGrants(sql, b.userId, b.spaceId);
    return { allowed: grants.some((g) => new Date(g.validFrom).getTime() <= now && (g.validUntil === null || new Date(g.validUntil).getTime() > now)) };
  });

  /* Attempts per lab, person, decision and campus day, and incidents open or active in the range: for dashboards. */
  app.post('/internal/lab-access/stats', { preHandler: ctx.requireService }, async (req) => {
    const b = ctx.parse(z.object({ from: z.iso.date(), to: z.iso.date() }), req.body);
    const tz = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
    const [attempts, incidents] = await Promise.all([
      sql`
        select space_id, user_id, decision, (attempted_at at time zone ${tz})::date::text as day, count(*)::int as n
        from lab_access_attempts
        where (attempted_at at time zone ${tz})::date between ${b.from}::date and ${b.to}::date
        group by 1, 2, 3, 4`,
      sql`
        select id, space_id, user_id, severity, status, first_at, last_at from lab_incidents
        where status <> 'resolved' or (last_at at time zone ${tz})::date between ${b.from}::date and ${b.to}::date`,
    ]);
    return { attempts, incidents };
  });

  /** Tells the administrator once about access that ends soon, and closes the alarm when it has ended. */
  async function expiringGrants() {
    const n = await sql.begin(async (tx) => {
      const ending = await tx`
        update lab_access_grants g set expiry_alerted_at = now() from spaces s, buildings b
        where s.id = g.space_id and b.id = s.building_id and g.status = 'active' and g.expiry_alerted_at is null
          and g.valid_until between now() and now() + make_interval(days => ${GRANT_WARN_DAYS})
          -- Access given for a day or two was meant to be short.
          and g.valid_until - g.valid_from > make_interval(days => ${GRANT_WARN_DAYS})
        returning g.id, g.user_id, g.space_id, g.valid_until, s.name, s.name_ar, b.code, b.id as building_id`;
      const who = await people(ending.map((g) => g.userId as string));
      for (const g of ending) {
        const place = `${g.code as string} ${g.name as string}`;
        const placeAr = `${g.code as string} ${(g.nameAr as string | null) ?? (g.name as string)}`;
        const p = who.get(g.userId as string);
        await outbox.emit(tx, {
          type: 'lab.grant_expiring', key: String(g.id), spaceId: String(g.spaceId), buildingId: String(g.buildingId), place, placeAr, link: '/lab-access',
          params: { lab: place, labAr: placeAr, person: p?.fullName ?? '?', personAr: p?.fullNameAr ?? p?.fullName ?? '?', due: (g.validUntil as Date).toISOString() },
        });
      }
      const over = await tx`
        select id from lab_access_grants where status = 'active' and expiry_alerted_at is not null and valid_until <= now() and valid_until > now() - interval '1 hour'`;
      for (const g of over) await outbox.emit(tx, { type: 'lab.grant_expiring', phase: 'cleared', key: String(g.id) });
      return ending.length + over.length;
    });
    if (n) outbox.kick();
    return n;
  }
  if (opts.jobs !== false) every(sql, 'campus.expiring_grants', 3000, async () => void (await expiringGrants()), app.log);
  return { expiringGrants };
}
