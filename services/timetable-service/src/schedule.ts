/**
 * The timetable by date: single dates called off or brought back, the calendar, the history of changes,
 * and the watch that reports trouble to the Smart Alarm (rooms that became unusable, rooms that keep
 * colliding, classes with more people than seats).
 */
import { z } from 'zod';
import { cancellationInput, WEEKDAYS } from '@modaragna/contracts';
import { badRequest, conflict, every, forbidden, notFound, notify, type Db, type NotifyInput, type Outbox, type ServiceContext, type Sql } from '@modaragna/service-kit';
import { addDays, datesBetween, weekdayOf } from './forecast.js';
import { campusToday } from './requests.js';
import { toTime } from './time.js';

export type Space = {
  id: string; name: string; nameAr: string | null; kind: string; capacity: number; status?: string; unavailableReason?: string | null; restricted?: boolean;
  buildingId?: string; buildingCode: string; buildingName: string; effectiveDepartmentId?: string | null; buildingOpenDays?: string[] | null; buildingOpenMin?: number | null; buildingCloseMin?: number | null; hasAttendanceCamera: boolean; equipment?: { code: string; quantity: number }[];
};
/** False when the building has opening hours and they do not cover this time. A building without hours is always open. */
export const buildingOpen = (r: Pick<Space, 'buildingOpenDays' | 'buildingOpenMin' | 'buildingCloseMin'>, t: { weekday: string; startMin: number; endMin: number }) =>
  !r.buildingOpenDays || (r.buildingOpenDays.includes(t.weekday) && t.startMin >= (r.buildingOpenMin ?? 0) && t.endMin <= (r.buildingCloseMin ?? 1440));
export type CourseInfo = {
  course: { id: string; code: string; title: string; titleAr: string | null; term?: string };
  instructorIds: string[]; assistantIds?: string[]; students: { id: string }[];
};
export type Session = { id: string; courseId: string; instructorId: string; roomId: string; weekday: string; startMin: number; endMin: number };
type EventType = 'timetable.room_unavailable' | 'timetable.over_capacity' | 'room.booking_conflicts';
type Emit = Parameters<Outbox['emit']>[1];

export const CONFLICT_ALERT_COUNT = 3;
const TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
const ymd = (d: string | Date) => (d instanceof Date ? d.toISOString().slice(0, 10) : d.slice(0, 10));
const nowMinutes = () => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const get = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return get('hour') * 60 + get('minute');
};

/** The dates in the range on which a weekly class is called off, as `sessionId|date`. */
export async function cancelledDates(sql: Sql | Db, from: string, to: string) {
  const rows = await sql`select session_id, on_date from session_cancellations where restored_at is null and on_date between ${from}::date and ${to}::date`;
  return new Set(rows.map((r) => `${r.sessionId as string}|${ymd(r.onDate as Date)}`));
}

export function createSchedule(ctx: ServiceContext, outbox: Outbox) {
  const { app, sql, call } = ctx;
  const spaces = async () => (await call<{ items: Space[] }>('campus', '/internal/spaces')).items;
  const courseInfo = (id: string) => call<CourseInfo>('user', `/internal/courses/${id}`).catch(() => null);
  const roomName = (r?: Space) => (r ? `${r.buildingCode} ${r.name}`.trim() : '');
  const roomNameAr = (r?: Space) => (r ? `${r.buildingCode} ${r.nameAr ?? r.name}`.trim() : '');
  const placeOf = (r?: Space) => ({ spaceId: r?.id ?? null, buildingId: r?.buildingId ?? null, place: roomName(r) || null, placeAr: roomNameAr(r) || null });
  const slot = (s: Session, r?: Space, code = '') => ({ course: code, room: roomName(r), roomAr: roomNameAr(r), day: s.weekday, start: toTime(s.startMin), end: toTime(s.endMin) });

  /** FR 14.10, 14.11: the instructor, the teaching assistants and the enrolled students of a class. */
  async function tellClass(kind: 'change' | 'new' | 'removed' | 'cancelled' | 'restored', s: Session, more: { before?: Session; params?: Record<string, string | number>; actor?: string } = {}) {
    const [course, sp] = await Promise.all([courseInfo(s.courseId), spaces().catch(() => [] as Space[])]);
    const userIds = [...new Set([s.instructorId, more.before?.instructorId, ...(course?.assistantIds ?? []), ...(course?.students.map((x) => x.id) ?? [])])].filter((x): x is string => !!x && x !== more.actor);
    if (!userIds.length) return;
    const input: NotifyInput = {
      userIds, type: 'timetable_change', titleKey: `timetable_${kind}.title`, bodyKey: `timetable_${kind}.body`,
      params: { ...slot(s, sp.find((x) => x.id === s.roomId), course?.course.code), ...more.params },
      link: '/timetable', dedupeKey: `timetable:${s.id}:${kind}:${Date.now()}`,
    };
    await notify(call, input).catch((err) => app.log.error({ err }, 'timetable notification failed'));
  }

  /** The Smart Alarm entry for a moved class. Call it inside the transaction that moves the class. */
  const emitMoved = async (tx: Db, s: Session) => {
    const [course, sp] = await Promise.all([courseInfo(s.courseId), spaces()]);
    const room = sp.find((x) => x.id === s.roomId);
    await outbox.emit(tx, { type: 'timetable.session_changed', key: s.id, params: slot(s, room, course?.course.code), ...placeOf(room), link: '/timetable' });
  };

  /* ---------------- one date called off ---------------- */
  const loadSession = async (id: string) => {
    const [s] = (await sql`select * from sessions where id = ${id}`) as unknown as Session[];
    if (!s) throw notFound('session');
    return s;
  };
  /** Attendance opens classes by itself, so it has to know which dates are off. */
  const pushCancellations = async (sessionId: string) => {
    const rows = await sql`select on_date from session_cancellations where session_id = ${sessionId} and restored_at is null and on_date >= ${campusToday()}::date`;
    await call('attendance', `/internal/sessions/${sessionId}/cancellations`, { method: 'PUT', body: { dates: rows.map((r) => ymd(r.onDate as Date)) } }).catch((err) =>
      app.log.error({ err }, 'could not send cancellations to attendance'),
    );
  };
  const cancelGuard = { preHandler: ctx.requirePermission('timetable.manage', 'attendance.session') };
  type Req = Parameters<typeof ctx.user>[0];
  const mayCancel = (req: Req, s: Session) => {
    const me = ctx.user(req);
    if (me.role === 'administrator' || s.instructorId === me.userId) return;
    ctx.auditDenied(req, 'timetable.cancel');
    throw forbidden('You can only cancel your own classes.');
  };
  const audit = (req: Req, action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});
  const timeOf = (s: Session, date: string) => sql`(${date}::date + ${s.endMin} * interval '1 minute') at time zone ${TZ}`;

  app.post<{ Params: { id: string } }>('/sessions/:id/cancellations', cancelGuard, async (req, reply) => {
    const me = ctx.user(req);
    const s = await loadSession(ctx.parse(z.uuid(), req.params.id));
    mayCancel(req, s);
    const b = ctx.parse(cancellationInput, req.body);
    if (weekdayOf(b.date) !== s.weekday) throw badRequest('wrong_weekday', 'This class is not held on that date.');
    const [t] = await sql`select ${timeOf(s, b.date)} < now() as over`;
    if (t!.over) throw badRequest('date_in_past', 'That class is already over.');
    if (b.date > addDays(campusToday(), 366)) throw badRequest('date_too_far', 'Choose a date within a year.');
    const [course, sp] = await Promise.all([courseInfo(s.courseId), spaces()]);
    const room = sp.find((x) => x.id === s.roomId);
    try {
      await sql.begin(async (tx) => {
        await tx`insert into session_cancellations (session_id, on_date, reason, cancelled_by) values (${s.id}, ${b.date}::date, ${b.reason}, ${me.userId})`;
        await tx`insert into changes (session_id, before, changed_by, source, reason, on_date) values (${s.id}, ${sql.json(s as never)}, ${me.userId}, 'cancel', ${b.reason}, ${b.date}::date)`;
        await outbox.emit(tx, {
          type: 'timetable.session_cancelled', key: `${s.id}:${b.date}`, params: { ...slot(s, room, course?.course.code), date: b.date, reason: b.reason }, ...placeOf(room), link: `/timetable?view=day&date=${b.date}`,
        });
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('already_cancelled', 'This class is already cancelled on that date.');
      throw err;
    }
    outbox.kick();
    await pushCancellations(s.id);
    await tellClass('cancelled', s, { params: { date: b.date, reason: b.reason }, actor: me.userId });
    await audit(req, 'session_cancelled', { id: s.id, date: b.date, reason: b.reason });
    return reply.status(201).send({ ok: true });
  });

  app.delete<{ Params: { id: string; date: string } }>('/sessions/:id/cancellations/:date', cancelGuard, async (req) => {
    const me = ctx.user(req);
    const s = await loadSession(ctx.parse(z.uuid(), req.params.id));
    mayCancel(req, s);
    const date = ctx.parse(z.iso.date(), req.params.date);
    if (date < campusToday()) throw badRequest('date_in_past', 'That date has passed.');
    try {
      await sql.begin(async (tx) => {
        const [row] = await tx`update session_cancellations set restored_at = now(), restored_by = ${me.userId} where session_id = ${s.id} and on_date = ${date}::date and restored_at is null returning id`;
        if (!row) throw conflict('not_cancelled', 'This class is not cancelled on that date.');
        await tx`insert into changes (session_id, after, changed_by, source, on_date) values (${s.id}, ${sql.json(s as never)}, ${me.userId}, 'restore', ${date}::date)`;
        await outbox.emit(tx, { type: 'timetable.session_cancelled', phase: 'cleared', key: `${s.id}:${date}` });
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23P01') throw conflict('room_taken', 'The room was booked for something else on that date. Ask for another room instead.');
      throw err;
    }
    outbox.kick();
    await pushCancellations(s.id);
    await tellClass('restored', s, { params: { date }, actor: me.userId });
    await audit(req, 'session_restored', { id: s.id, date });
    return { ok: true };
  });

  /* ---------------- history ---------------- */
  app.get('/changes', { preHandler: ctx.requirePermission('timetable.manage') }, async (req) => {
    const q = ctx.parse(z.object({ sessionId: z.uuid().optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }), req.query);
    const where = q.sessionId ? sql`session_id = ${q.sessionId}` : sql`true`;
    const [rows, [total], sp] = await Promise.all([
      sql`select * from changes where ${where} order by id desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`,
      sql`select count(*)::int as n from changes where ${where}`,
      spaces(),
    ]);
    const sides = rows.flatMap((r) => [r.before as Session | null, r.after as Session | null]).filter((x): x is Session => !!x);
    const [courses, people] = await Promise.all([
      sides.length ? call<{ items: { id: string; code: string }[] }>('user', '/internal/courses/lookup', { body: { ids: [...new Set(sides.map((s) => s.courseId))] } }) : { items: [] },
      rows.length ? call<{ items: { id: string; fullName: string; fullNameAr: string | null }[] }>('user', '/internal/users/lookup', { body: { ids: [...new Set([...rows.map((r) => r.changedBy as string), ...sides.map((s) => s.instructorId)])] } }) : { items: [] },
    ]);
    const person = (id: string) => {
      const p = people.items.find((x) => x.id === id);
      return p ? { fullName: p.fullName, fullNameAr: p.fullNameAr } : null;
    };
    const side = (s: Session | null) => {
      if (!s) return null;
      const r = sp.find((x) => x.id === s.roomId);
      return { course: courses.items.find((c) => c.id === s.courseId)?.code ?? null, instructor: person(s.instructorId), room: r ? { name: r.name, nameAr: r.nameAr, building: r.buildingCode } : null, weekday: s.weekday, startTime: toTime(s.startMin), endTime: toTime(s.endMin) };
    };
    return {
      total: total!.n as number, page: q.page, pageSize: q.pageSize,
      items: rows.map((r) => ({
        id: Number(r.id), sessionId: r.sessionId, source: r.source, reason: r.reason ?? null, onDate: r.onDate ? ymd(r.onDate as Date) : null, changedAt: r.changedAt,
        changedBy: person(r.changedBy as string), before: side(r.before as Session | null), after: side(r.after as Session | null),
      })),
    };
  });

  /* ---------------- watch ---------------- */
  /** Reports what started or changed since the last run and clears what is over. */
  async function sync(type: EventType, now: Map<string, { fingerprint: string; event: Omit<Emit, 'type' | 'key'> }>, only?: string) {
    const n = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`watch:${type}`}))`;
      const before = new Map((await tx`select key, fingerprint from watch_state where type = ${type} and (${only ?? null}::text is null or key = ${only ?? null})`).map((r) => [r.key as string, r.fingerprint as string]));
      let n = 0;
      for (const [key, x] of now) {
        if (before.get(key) === x.fingerprint) continue;
        await tx`insert into watch_state (type, key, fingerprint) values (${type}, ${key}, ${x.fingerprint}) on conflict (type, key) do update set fingerprint = excluded.fingerprint`;
        await outbox.emit(tx, { ...x.event, type, key });
        n++;
      }
      for (const key of before.keys()) {
        if (now.has(key)) continue;
        await tx`delete from watch_state where type = ${type} and key = ${key}`;
        await outbox.emit(tx, { type, key, phase: 'cleared' });
        n++;
      }
      return n;
    });
    if (n) outbox.kick();
    return n;
  }

  /** A room the database refused again and again within a week. */
  async function watchConflicts(roomId?: string) {
    const rows = await sql`
      select room_id, count(*)::int as n from booking_conflicts where occurred_at > now() - interval '7 days' and (${roomId ?? null}::uuid is null or room_id = ${roomId ?? null})
      group by 1 having count(*) >= ${CONFLICT_ALERT_COUNT}`;
    const sp = rows.length ? await spaces() : [];
    return sync(
      'room.booking_conflicts',
      new Map(rows.map((r) => {
        const room = sp.find((x) => x.id === r.roomId);
        return [String(r.roomId), { fingerprint: String(r.n), event: { value: r.n as number, params: { room: roomName(room), roomAr: roomNameAr(room) }, ...placeOf(room), link: '/requests' } }];
      })),
      roomId,
    );
  }

  /** Classes and coming bookings planned in rooms that are out of use. */
  async function watchRooms(sp?: Space[]) {
    const list = sp ?? (await spaces());
    const off = list.filter((r) => r.status === 'unavailable' && r.kind !== 'shared_area');
    const now = new Map<string, { fingerprint: string; event: Omit<Emit, 'type' | 'key'> }>();
    if (off.length) {
      const ids = off.map((r) => r.id);
      const today = campusToday();
      const [weekly, booked] = await Promise.all([
        sql`select * from sessions where room_id in ${sql(ids)}` as unknown as Promise<Session[]>,
        sql`select room_id, course_id, on_date, start_min, end_min from bookings where room_id in ${sql(ids)} and on_date between ${today}::date and ${addDays(today, 30)}::date order by on_date, start_min`,
      ]);
      const at = nowMinutes();
      // Days from now to each planned use, to name the next one.
      const days = datesBetween(today, addDays(today, 7));
      for (const r of off) {
        const uses = [
          ...weekly.filter((s) => s.roomId === r.id).map((s) => ({ courseId: s.courseId, date: days.find((d) => weekdayOf(d) === s.weekday && (d !== today || s.startMin > at)) ?? days.at(-1)!, start: s.startMin })),
          ...booked.filter((b) => b.roomId === r.id).map((b) => ({ courseId: b.courseId as string, date: ymd(b.onDate as Date), start: Number(b.startMin) })),
        ].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
        if (!uses.length) continue;
        const next = uses[0]!;
        const code = (await courseInfo(next.courseId))?.course.code ?? '';
        now.set(r.id, {
          fingerprint: `${uses.length}|${r.unavailableReason ?? ''}`,
          event: { params: { count: uses.length, room: roomName(r), roomAr: roomNameAr(r), reason: r.unavailableReason ?? '', course: code, day: weekdayOf(next.date), start: toTime(next.start) }, ...placeOf(r), link: `/timetable?room=${r.id}` },
        });
      }
    }
    return sync('timetable.room_unavailable', now);
  }

  /** Classes that had more people than seats in the last 14 days and are still in a room that is too small. */
  async function watchCapacity(sp?: Space[]) {
    const list = sp ?? (await spaces());
    const today = campusToday();
    const { items } = await call<{ items: { sessionId: string; roomId: string; heldOn: string; present: number }[] }>('attendance', '/internal/occurrence-history', { body: { from: addDays(today, -14), to: today }, timeoutMs: 20000 });
    const sessions = new Map(((await sql`select * from sessions`) as unknown as Session[]).map((s) => [s.id, s]));
    const now = new Map<string, { fingerprint: string; event: Omit<Emit, 'type' | 'key'> }>();
    for (const h of [...items].sort((a, b) => ymd(a.heldOn).localeCompare(ymd(b.heldOn)))) {
      const s = sessions.get(h.sessionId);
      const room = s && list.find((r) => r.id === s.roomId);
      if (!s || !room || h.present <= room.capacity) continue;
      now.set(s.id, {
        fingerprint: `${ymd(h.heldOn)}|${s.roomId}`,
        event: { params: { course: s.courseId, present: h.present, capacity: room.capacity, room: roomName(room), roomAr: roomNameAr(room), date: ymd(h.heldOn) }, ...placeOf(room), link: `/timetable?simulate=${s.id}` },
      });
    }
    for (const x of now.values()) x.event.params!.course = (await courseInfo(String(x.event.params!.course)))?.course.code ?? '';
    return sync('timetable.over_capacity', now);
  }

  async function watch() {
    const sp = await spaces();
    // One part failing (a peer is down) does not stop the others; the next run tries again.
    const run = (name: string, fn: () => Promise<number>) => fn().catch((err) => (app.log.warn({ err, name }, 'timetable watch failed'), 0));
    return { rooms: await run('rooms', () => watchRooms(sp)), capacity: await run('capacity', () => watchCapacity(sp)), conflicts: await run('conflicts', () => watchConflicts()) };
  }
  const startWatch = () => every(sql, 'timetable.watch', 300, async () => void (await watch()), app.log);

  /** A person asked for a room they may not use. Counted over 7 days by the Smart Alarm rule. */
  async function refused(userId: string, reason: string, room: Space | undefined, person: string) {
    await sql.begin(async (tx) => {
      await tx`insert into refused_requests (user_id, room_id, reason) values (${userId}, ${room?.id ?? null}, ${reason})`;
      const [c] = await tx`select count(*)::int as n from refused_requests where user_id = ${userId} and occurred_at > now() - interval '7 days'`;
      await outbox.emit(tx, { type: 'room.unauthorised_request', key: userId, value: c!.n as number, params: { person, room: roomName(room) || '—', roomAr: roomNameAr(room) || '—' }, ...placeOf(room), link: '/requests' });
    });
    outbox.kick();
  }

  /* Is anything planned in the room in the next 24 hours? Used to score a fault report. */
  app.get<{ Params: { id: string } }>('/internal/rooms/:id/next-day', { preHandler: ctx.requireService }, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const today = campusToday();
    const tomorrow = addDays(today, 1);
    const m = nowMinutes();
    const off = await cancelledDates(sql, today, tomorrow);
    const weekly = (await sql`select * from sessions where room_id = ${id} and ((weekday = ${weekdayOf(today)} and end_min > ${m}) or (weekday = ${weekdayOf(tomorrow)} and start_min <= ${m}))`) as unknown as Session[];
    const [booked] = await sql`select 1 from bookings where room_id = ${id} and ((on_date = ${today}::date and end_min > ${m}) or (on_date = ${tomorrow}::date and start_min <= ${m})) limit 1`;
    return { booked: !!booked || weekly.some((s) => !off.has(`${s.id}|${s.weekday === weekdayOf(today) ? today : tomorrow}`)) };
  });

  return { spaces, courseInfo, tellClass, emitMoved, watch, watchRooms, watchCapacity, watchConflicts, startWatch, refused, pushCancellations };
}
export type Schedule = ReturnType<typeof createSchedule>;

export const sessionFilters = z.object({
  roomId: z.uuid().optional(),
  instructorId: z.uuid().optional(),
  courseId: z.uuid().optional(),
  buildingId: z.uuid().optional(),
  /** The department of the instructor. */
  departmentId: z.uuid().optional(),
  weekday: z.enum(WEEKDAYS).optional(),
  term: z.string().max(60).optional(),
});
