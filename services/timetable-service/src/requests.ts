/**
 * Room change and reservation requests (smart campus phase 2).
 *
 * Flow: an instructor or TA submits → the service checks their permission, the course and the room,
 * and scores the request → administrators are notified → an administrator approves (the room is
 * booked in one transaction that the database guards against double booking), rejects with a reason,
 * or offers another room that the requester accepts or declines → the requester is notified.
 */
import { z } from 'zod';
import { compareRequests, priorityScore, requestDecisionInput, roomRequestInput, WEEKDAYS, type RequestStatus } from '@modaragna/contracts';
import { badRequest, conflict, forbidden, HttpError, notFound, notify, type Db, type Outbox, type ServiceContext } from '@modaragna/service-kit';
import { recommend, exclusionOf, type CandidateRoom, type RecommendNeed } from './recommend.js';
import { buildingOpen, type Schedule } from './schedule.js';
import { toMin, toTime } from './time.js';

const CAMPUS_TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
const JS_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

type Space = CandidateRoom & { buildingName: string; buildingOpenDays?: string[] | null; buildingOpenMin?: number | null; buildingCloseMin?: number | null };
type RequestRow = {
  id: string; seq: number; requesterId: string; requesterRole: string; kind: 'one_off' | 'permanent'; sessionId: string | null;
  courseId: string; currentRoomId: string | null; onDate: string | null; weekday: string; startMin: number; endMin: number;
  expectedSize: number; roomKind: 'classroom' | 'laboratory' | 'any'; requestedRoomId: string | null; preferredBuildingId: string | null;
  equipment: string[]; reasonCategory: string; purpose: string; emergency: boolean; reason: string; notes: string | null;
  priority: number; priorityDetail: unknown; status: RequestStatus; offeredRoomId: string | null; assignedRoomId: string | null;
  decisionNote: string | null; decidedBy: string | null; decidedAt: string | null; createdAt: string; updatedAt: string;
};
type Session = { id: string; courseId: string; instructorId: string; roomId: string; weekday: string; startMin: number; endMin: number };

/** Today's date on campus, as YYYY-MM-DD. */
export function campusToday(now = new Date(), tz = CAMPUS_TZ) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
/** The next date (today included) that falls on this weekday. */
export function nextDateOn(weekday: string, today: string) {
  const d = new Date(`${today}T00:00:00Z`);
  const want = JS_DAYS.indexOf(weekday as (typeof JS_DAYS)[number]);
  d.setUTCDate(d.getUTCDate() + ((want - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}
/** postgres.js reads a date column as a Date at UTC midnight; the API speaks YYYY-MM-DD. */
const day = (d: string | Date | null): string | null => (d instanceof Date ? d.toISOString().slice(0, 10) : d);
const weekdayOf = (date: string) => JS_DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;

export function requestRoutes(
  ctx: ServiceContext,
  deps: {
    pushToAttendance: (s: Session) => Promise<unknown>;
    notifyChange: (after: Session, before: Session) => Promise<unknown>;
    emitMoved: (tx: Db, s: Session) => Promise<unknown>;
    outbox: Outbox;
    schedule: Pick<Schedule, 'watchConflicts' | 'refused' | 'pushCancellations'>;
  },
) {
  const { app, sql, call } = ctx;
  const submit = { preHandler: ctx.requirePermission('requests.submit') };
  const review = { preHandler: ctx.requirePermission('requests.review') };
  const either = { preHandler: ctx.requirePermission('requests.submit', 'requests.review') };
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>, result = 'success') =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result, detail, ip: req.ip } }).catch(() => {});

  const spaces = async () => (await call<{ items: Space[] }>('campus', '/internal/spaces')).items;
  const profile = async (userId: string) =>
    (await call<{ user: { id: string; fullName: string; role: string; departmentId: string | null } }>('user', `/internal/users/${userId}/profile`)).user;

  /** Rooms already in use at this time: weekly classes, and bookings on the date (or on any coming date for a permanent move). */
  async function busyRooms(tx: Db, t: { onDate: string | null; weekday: string; startMin: number; endMin: number; excludeSessionId: string | null }) {
    const sessions = await tx`
      select room_id from sessions
      where weekday = ${t.weekday} and int4range(start_min, end_min) && int4range(${t.startMin}, ${t.endMin})
        and (${t.excludeSessionId}::uuid is null or id <> ${t.excludeSessionId})
        ${t.onDate ? tx`and not exists (select 1 from session_cancellations c where c.session_id = sessions.id and c.on_date = ${t.onDate}::date and c.restored_at is null)` : tx``}`;
    const bookings = t.onDate
      ? await tx`select room_id from bookings where on_date = ${t.onDate} and int4range(start_min, end_min) && int4range(${t.startMin}, ${t.endMin})`
      : await tx`select room_id from bookings where on_date >= ${campusToday()}::date and weekday_of(on_date) = ${t.weekday}
                   and int4range(start_min, end_min) && int4range(${t.startMin}, ${t.endMin})`;
    return new Set([...sessions, ...bookings].map((r) => String(r.roomId)));
  }

  async function needFor(r: Pick<RequestRow, 'expectedSize' | 'roomKind' | 'equipment' | 'preferredBuildingId' | 'requestedRoomId' | 'requesterRole' | 'requesterId' | 'onDate' | 'weekday' | 'startMin' | 'endMin' | 'sessionId' | 'currentRoomId'>): Promise<RecommendNeed> {
    const who = await profile(r.requesterId);
    return {
      expectedSize: r.expectedSize,
      roomKind: r.roomKind,
      equipment: r.equipment,
      preferredBuildingId: r.preferredBuildingId,
      requestedRoomId: r.requestedRoomId,
      requesterRole: r.requesterRole,
      requesterDepartmentId: who.departmentId,
      busyRoomIds: await busyRooms(sql, { onDate: day(r.onDate), weekday: r.weekday, startMin: r.startMin, endMin: r.endMin, excludeSessionId: r.sessionId }),
      excludeRoomIds: new Set(r.currentRoomId ? [r.currentRoomId] : []),
    };
  }

  /** A building that is closed at the time asked for has no usable rooms then. The ranking itself does not change. */
  const roomsFor = async (r: { weekday: string; startMin: number; endMin: number }) => (await spaces()).map((x) => (buildingOpen(x, r) ? x : { ...x, status: 'unavailable' }));
  const recommendFor = async (r: Parameters<typeof needFor>[0]) => recommend(await roomsFor(r), await needFor(r));

  const when = (r: Pick<RequestRow, 'kind' | 'onDate' | 'weekday' | 'startMin' | 'endMin'>) =>
    `${r.kind === 'one_off' ? day(r.onDate) : `every ${r.weekday}`} ${toTime(r.startMin)}–${toTime(r.endMin)}`;

  async function present(rows: RequestRow[]) {
    if (!rows.length) return [];
    const [sp, courses, people] = await Promise.all([
      spaces(),
      call<{ items: { id: string; code: string; title: string; titleAr: string | null; enrolled: number }[] }>('user', '/internal/courses/lookup', { body: { ids: [...new Set(rows.map((r) => r.courseId))] } }),
      call<{ items: { id: string; fullName: string; fullNameAr: string | null }[] }>('user', '/internal/users/lookup', {
        body: { ids: [...new Set(rows.flatMap((r) => [r.requesterId, r.decidedBy].filter(Boolean) as string[]))] },
      }),
    ]);
    const room = (id: string | null) => {
      const s = id ? sp.find((x) => x.id === id) : null;
      return s ? { id: s.id, name: s.name, nameAr: s.nameAr, building: s.buildingCode, capacity: s.capacity, kind: s.kind, status: s.status } : null;
    };
    const person = (id: string | null) => (id ? people.items.find((p) => p.id === id) ?? null : null);
    return rows.map((r) => {
      const c = courses.items.find((x) => x.id === r.courseId);
      return {
        id: r.id, seq: Number(r.seq), kind: r.kind, status: r.status, sessionId: r.sessionId,
        course: c ? { id: c.id, code: c.code, title: c.title, titleAr: c.titleAr, enrolled: c.enrolled } : null,
        requester: { ...(person(r.requesterId) ?? { fullName: '', fullNameAr: null }), id: r.requesterId, role: r.requesterRole },
        date: day(r.onDate), weekday: r.weekday, startTime: toTime(r.startMin), endTime: toTime(r.endMin),
        expectedSize: r.expectedSize, roomKind: r.roomKind, equipment: r.equipment, reasonCategory: r.reasonCategory,
        purpose: r.purpose, emergency: r.emergency, reason: r.reason, notes: r.notes,
        priority: r.priority, priorityDetail: r.priorityDetail,
        currentRoom: room(r.currentRoomId), requestedRoom: room(r.requestedRoomId), offeredRoom: room(r.offeredRoomId), assignedRoom: room(r.assignedRoomId),
        preferredBuildingId: r.preferredBuildingId,
        decisionNote: r.decisionNote, decidedBy: person(r.decidedBy), decidedAt: r.decidedAt, createdAt: r.createdAt,
      };
    });
  }

  const load = async (tx: Db, id: string, lock = false) =>
    ((await (lock ? tx`select * from room_requests where id = ${id} for update` : tx`select * from room_requests where id = ${id}`)) as unknown as RequestRow[])[0];

  /** The requester may see and act on their own requests; the administrator on all. */
  async function visible(req: Parameters<typeof ctx.user>[0], id: string) {
    const me = ctx.user(req);
    const row = await load(sql, id);
    if (!row) throw notFound('request');
    if (me.role !== 'administrator' && row.requesterId !== me.userId) {
      ctx.auditDenied(req, 'requests.read_other');
      throw forbidden();
    }
    return row;
  }

  /* ---------- submit ---------- */
  app.post('/requests', submit, async (req, reply) => {
    const me = ctx.user(req);
    const b = ctx.parse(roomRequestInput, req.body);
    const mine = await call<{ teaching: string[]; assisting: string[] }>('user', `/internal/users/${me.userId}/courses`);
    const myCourses = me.role === 'instructor' ? mine.teaching : mine.assisting;
    if (!myCourses.includes(b.courseId)) {
      ctx.auditDenied(req, 'requests.other_course');
      throw forbidden(me.role === 'instructor' ? 'You can only ask for rooms for courses you teach.' : 'You can only ask for rooms for courses you assist.');
    }
    let session: Session | undefined;
    if (b.sessionId) {
      [session] = (await sql`select * from sessions where id = ${b.sessionId}`) as unknown as Session[];
      if (!session || session.courseId !== b.courseId) throw badRequest('unknown_session', 'Choose one of this course’s weekly classes.');
    }
    const startMin = toMin(b.startTime);
    const endMin = toMin(b.endTime);
    const today = campusToday();
    let onDate: string | null = null;
    let weekday: string;
    if (b.kind === 'one_off') {
      onDate = b.date!;
      if (onDate < today) throw badRequest('date_in_past', 'Choose today or a later date.');
      weekday = weekdayOf(onDate);
    } else {
      weekday = b.weekday ?? session!.weekday;
    }
    if (!(WEEKDAYS as readonly string[]).includes(weekday)) throw badRequest('bad_weekday', 'Choose a weekday.');

    const sp = await spaces();
    const who = await profile(me.userId);
    // TAs cannot obtain laboratories through a request; that needs an administrator's explicit grant.
    if (me.role === 'teaching_assistant' && b.roomKind === 'laboratory') {
      ctx.auditDenied(req, 'requests.ta_laboratory');
      await audit(req, 'room_request_refused', { reason: 'ta_laboratory', courseId: b.courseId }, 'denied');
      await deps.schedule.refused(me.userId, 'ta_laboratory', sp.find((s) => s.id === b.requestedRoomId) as never, who.fullName);
      throw forbidden('Teaching assistants cannot request laboratories. Ask the course instructor or the administrator.');
    }
    if (b.requestedRoomId) {
      const room = sp.find((s) => s.id === b.requestedRoomId);
      if (!room || (room.kind !== 'classroom' && room.kind !== 'laboratory')) throw badRequest('unknown_room', 'Choose an existing classroom or laboratory.');
      if (room.kind === 'laboratory' && me.role === 'teaching_assistant') {
        ctx.auditDenied(req, 'requests.ta_laboratory');
        await deps.schedule.refused(me.userId, 'ta_laboratory', room as never, who.fullName);
        throw forbidden('Teaching assistants cannot request laboratories. Ask the course instructor or the administrator.');
      }
      if (room.kind === 'laboratory' && room.restricted && (!who.departmentId || who.departmentId !== room.effectiveDepartmentId)) {
        ctx.auditDenied(req, 'requests.restricted_lab');
        await audit(req, 'room_request_refused', { reason: 'restricted_lab', roomId: room.id }, 'denied');
        await deps.schedule.refused(me.userId, 'restricted_lab', room as never, who.fullName);
        throw forbidden('This laboratory is restricted to its own department.');
      }
    }
    const currentRoomId = session?.roomId ?? null;
    const current = currentRoomId ? sp.find((s) => s.id === currentRoomId) : undefined;
    const [{ hours }] = (await sql`
      select extract(epoch from ((${onDate ?? nextDateOn(weekday, today)}::date + ${startMin} * interval '1 minute') at time zone ${CAMPUS_TZ}) - now()) / 3600 as hours
    `) as unknown as [{ hours: number }];
    if (b.kind === 'one_off' && Number(hours) < 0) throw badRequest('date_in_past', 'That time has already passed.');
    const pr = priorityScore({
      emergency: b.emergency,
      expectedSize: b.expectedSize,
      currentCapacity: current?.capacity ?? null,
      currentRoomProblem: !!current && current.status !== 'available',
      purpose: b.purpose,
      hoursUntilNeeded: Number(hours),
    });

    const [row] = (await sql`
      insert into room_requests (requester_id, requester_role, kind, session_id, course_id, current_room_id, on_date, weekday, start_min, end_min,
        expected_size, room_kind, requested_room_id, preferred_building_id, equipment, reason_category, purpose, emergency, reason, notes,
        priority, priority_detail)
      values (${me.userId}, ${me.role}, ${b.kind}, ${b.sessionId ?? null}, ${b.courseId}, ${currentRoomId}, ${onDate}, ${weekday}, ${startMin}, ${endMin},
        ${b.expectedSize}, ${b.roomKind}, ${b.requestedRoomId ?? null}, ${b.preferredBuildingId ?? null}, ${sql.array(b.equipment)}, ${b.reasonCategory},
        ${b.purpose}, ${b.emergency}, ${b.reason}, ${b.notes ?? null}, ${pr.score}, ${sql.json(pr as never)})
      returning *`) as unknown as [RequestRow];
    const [view] = await present([row]);
    await audit(req, 'room_request_submitted', { id: row.id, courseId: b.courseId, priority: pr.score });
    await notify(call, {
      roles: ['administrator'],
      type: 'room_request',
      titleKey: 'room_request_new.title',
      bodyKey: 'room_request_new.body',
      params: { course: view!.course?.code ?? '', requester: who.fullName, when: when(row), score: pr.score },
      link: `/requests?open=${row.id}`,
      dedupeKey: `room_request:new:${row.id}`,
    }).catch((err) => app.log.error({ err }, 'room request notification failed'));
    return reply.status(201).send({ request: view, recommendations: await recommendFor(row) });
  });

  /* Suggestions while filling in the form, before anything is saved. */
  app.post('/requests/preview', submit, async (req) => {
    const me = ctx.user(req);
    const b = ctx.parse(
      z.object({
        sessionId: z.uuid().optional().nullable(),
        date: z.iso.date().optional().nullable(),
        weekday: z.enum(WEEKDAYS).optional().nullable(),
        startTime: z.string(), endTime: z.string(),
        expectedSize: z.number().int().min(1).max(2000),
        roomKind: z.enum(['classroom', 'laboratory', 'any']),
        equipment: z.array(z.string()).max(10).default([]),
        preferredBuildingId: z.uuid().optional().nullable(),
      }),
      req.body,
    );
    const [session] = b.sessionId ? ((await sql`select * from sessions where id = ${b.sessionId}`) as unknown as Session[]) : [];
    const weekday = b.date ? weekdayOf(b.date) : b.weekday ?? session?.weekday;
    if (!weekday) throw badRequest('date_required', 'Choose a date or a weekday.');
    return recommendFor({
      expectedSize: b.expectedSize, roomKind: b.roomKind, equipment: b.equipment, preferredBuildingId: b.preferredBuildingId ?? null,
      requestedRoomId: null, requesterRole: me.role, requesterId: me.userId, onDate: b.date ?? null, weekday,
      startMin: toMin(b.startTime), endMin: toMin(b.endTime), sessionId: session?.id ?? null, currentRoomId: session?.roomId ?? null,
    });
  });

  /* ---------- read ---------- */
  app.get('/requests', either, async (req) => {
    const me = ctx.user(req);
    const q = ctx.parse(z.object({ status: z.enum(['pending', 'approved', 'rejected', 'alternative_offered', 'cancelled', 'open', 'all']).default('all') }), req.query);
    const statusFilter =
      q.status === 'all' ? sql`true` : q.status === 'open' ? sql`status in ('pending','alternative_offered')` : sql`status = ${q.status}`;
    const own = me.role === 'administrator' ? sql`true` : sql`requester_id = ${me.userId}`;
    const rows = (await sql`select * from room_requests where ${own} and ${statusFilter} limit 500`) as unknown as RequestRow[];
    // Open requests in review order; decided ones newest first.
    const open = rows.filter((r) => r.status === 'pending' || r.status === 'alternative_offered').sort((a, b) => compareRequests(
      { priority: a.priority, createdAt: a.createdAt, seq: Number(a.seq) }, { priority: b.priority, createdAt: b.createdAt, seq: Number(b.seq) }));
    const closed = rows.filter((r) => !open.includes(r)).sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    return { items: await present([...open, ...closed]) };
  });

  app.get<{ Params: { id: string } }>('/requests/:id', either, async (req) => {
    const row = await visible(req, ctx.parse(z.uuid(), req.params.id));
    const [view] = await present([row]);
    const open = row.status === 'pending' || row.status === 'alternative_offered';
    return { request: view, recommendations: open ? await recommendFor(row) : null };
  });

  /* ---------- decide ---------- */
  /** Books the room for the request inside the caller's transaction. The database refuses any double booking. */
  async function allocate(tx: Db, row: RequestRow, roomId: string, by: string): Promise<{ before?: Session; after?: Session }> {
    if (row.kind === 'one_off') {
      await tx`insert into bookings (room_id, request_id, course_id, on_date, start_min, end_min, created_by)
               values (${roomId}, ${row.id}, ${row.courseId}, ${day(row.onDate)}::date, ${row.startMin}, ${row.endMin}, ${by})`;
      return {};
    }
    const [before] = (await tx`select * from sessions where id = ${row.sessionId} for update`) as unknown as Session[];
    if (!before) throw conflict('session_gone', 'The weekly class this request is about no longer exists.');
    const [after] = (await tx`
      update sessions set room_id = ${roomId}, weekday = ${row.weekday}, start_min = ${row.startMin}, end_min = ${row.endMin}, updated_at = now()
      where id = ${before.id} returning *`) as unknown as Session[];
    await tx`insert into changes (session_id, before, after, changed_by, source) values (${before.id}, ${sql.json(before as never)}, ${sql.json(after as never)}, ${by}, 'request')`;
    await deps.emitMoved(tx, after!);
    return { before, after };
  }

  /** Checks the room is still usable now: it may have become unavailable since the request was made. */
  async function checkRoom(row: RequestRow, roomId: string) {
    const sp = await roomsFor(row);
    const room = sp.find((s) => s.id === roomId);
    if (!room) throw badRequest('unknown_room', 'Choose an existing room.');
    const need = await needFor(row);
    need.excludeRoomIds = new Set(); // the administrator may keep the current room, e.g. for a new time
    need.busyRoomIds = new Set(); // the database has the final word on clashes, inside the transaction
    const why = exclusionOf(room, need);
    if (why) {
      const messages: Record<string, string> = {
        unavailable: `${room.buildingCode} ${room.name} is unavailable now.`,
        wrong_kind: `${room.buildingCode} ${room.name} is not the kind of room asked for.`,
        too_small: `${room.buildingCode} ${room.name} seats ${room.capacity}, fewer than the ${row.expectedSize} expected.`,
        missing_equipment: `${room.buildingCode} ${room.name} does not have all the equipment asked for.`,
        restricted_lab: `${room.buildingCode} ${room.name} is restricted to another department.`,
        not_a_teaching_room: 'Choose a classroom or laboratory.',
      };
      throw new HttpError(409, `room_${why}`, messages[why] ?? 'This room cannot be used.', { alternatives: (await recommendFor(row)).items });
    }
    return room;
  }

  const clashToConflict = async (err: unknown, row: RequestRow, roomId: string) => {
    if ((err as { code?: string }).code === '23P01') {
      await sql`
        insert into booking_conflicts (room_id, request_id, on_date, weekday, start_min, end_min)
        values (${roomId}, ${row.id}, ${day(row.onDate)}, ${row.weekday}, ${row.startMin}, ${row.endMin})`.catch((e) =>
        app.log.error({ err: e }, 'could not record booking conflict'),
      );
      // Smart Alarm: the same room refused again and again in a week.
      await deps.schedule.watchConflicts(roomId).catch((e) => app.log.error({ err: e }, 'could not report booking conflicts'));
      return new HttpError(409, 'room_taken', 'That room was booked for this time by another class or request. Choose another room.', {
        alternatives: (await recommendFor(row)).items,
      });
    }
    return err;
  };

  async function finishApproval(req: Parameters<typeof ctx.user>[0], row: RequestRow, room: Space, moved: { before?: Session; after?: Session }) {
    if (moved.after && moved.before) {
      deps.outbox.kick();
      await deps.pushToAttendance(moved.after);
      await deps.schedule.pushCancellations(moved.after.id);
      await deps.notifyChange(moved.after, moved.before);
    }
    const [view] = await present([row]);
    await notify(call, {
      userIds: [row.requesterId], type: 'room_request', titleKey: 'room_request_approved.title', bodyKey: 'room_request_approved.body',
      params: { course: view!.course?.code ?? '', when: when(row), room: `${room.buildingCode} ${room.name}` },
      link: `/requests?open=${row.id}`, dedupeKey: `room_request:approved:${row.id}`,
    }).catch((err) => app.log.error({ err }, 'room request notification failed'));
    return view;
  }

  app.post<{ Params: { id: string } }>('/requests/:id/decision', review, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const d = ctx.parse(requestDecisionInput, req.body);
    const pre = await load(sql, id);
    if (!pre) throw notFound('request');
    if (pre.status !== 'pending') throw conflict('already_decided', 'This request has already been decided.');

    if (d.decision === 'reject') {
      const [row] = (await sql`
        update room_requests set status = 'rejected', decision_note = ${d.note}, decided_by = ${me.userId}, decided_at = now(), updated_at = now()
        where id = ${id} and status = 'pending' returning *`) as unknown as RequestRow[];
      if (!row) throw conflict('already_decided', 'This request has already been decided.');
      await audit(req, 'room_request_rejected', { id, note: d.note });
      const [view] = await present([row]);
      await notify(call, {
        userIds: [row.requesterId], type: 'room_request', titleKey: 'room_request_rejected.title', bodyKey: 'room_request_rejected.body',
        params: { course: view!.course?.code ?? '', when: when(row), note: d.note }, link: `/requests?open=${id}`, dedupeKey: `room_request:rejected:${id}`,
      }).catch((err) => app.log.error({ err }, 'room request notification failed'));
      return { request: view };
    }

    const room = await checkRoom(pre, d.roomId);
    if (d.decision === 'offer_alternative') {
      const [row] = (await sql`
        update room_requests set status = 'alternative_offered', offered_room_id = ${room.id}, decision_note = ${d.note ?? null},
          decided_by = ${me.userId}, decided_at = now(), updated_at = now()
        where id = ${id} and status = 'pending' returning *`) as unknown as RequestRow[];
      if (!row) throw conflict('already_decided', 'This request has already been decided.');
      await audit(req, 'room_request_alternative_offered', { id, roomId: room.id });
      const [view] = await present([row]);
      await notify(call, {
        userIds: [row.requesterId], type: 'room_request', titleKey: 'room_request_alternative.title', bodyKey: 'room_request_alternative.body',
        params: { course: view!.course?.code ?? '', when: when(row), room: `${room.buildingCode} ${room.name}` },
        link: `/requests?open=${id}`, dedupeKey: `room_request:alternative:${id}`,
      }).catch((err) => app.log.error({ err }, 'room request notification failed'));
      return { request: view };
    }

    let row: RequestRow;
    let moved: { before?: Session; after?: Session };
    try {
      [row, moved] = await sql.begin(async (tx) => {
        const locked = await load(tx, id, true);
        if (!locked || locked.status !== 'pending') throw conflict('already_decided', 'This request has already been decided.');
        const m = await allocate(tx, locked, room.id, me.userId);
        const [r] = (await tx`
          update room_requests set status = 'approved', assigned_room_id = ${room.id}, decision_note = ${d.note ?? null},
            decided_by = ${me.userId}, decided_at = now(), updated_at = now()
          where id = ${id} returning *`) as unknown as RequestRow[];
        return [r!, m] as const;
      });
    } catch (err) {
      throw await clashToConflict(err, pre, room.id);
    }
    await audit(req, 'room_request_approved', { id, roomId: room.id, kind: row.kind });
    return { request: await finishApproval(req, row, room, moved) };
  });

  /* ---------- the requester's side ---------- */
  app.post<{ Params: { id: string } }>('/requests/:id/accept', submit, async (req) => {
    const me = ctx.user(req);
    const pre = await visible(req, ctx.parse(z.uuid(), req.params.id));
    if (pre.requesterId !== me.userId) throw forbidden();
    if (pre.status !== 'alternative_offered' || !pre.offeredRoomId) throw conflict('nothing_offered', 'There is no offer to accept.');
    const room = await checkRoom(pre, pre.offeredRoomId);
    let row: RequestRow;
    let moved: { before?: Session; after?: Session };
    try {
      [row, moved] = await sql.begin(async (tx) => {
        const locked = await load(tx, pre.id, true);
        if (!locked || locked.status !== 'alternative_offered') throw conflict('nothing_offered', 'There is no offer to accept.');
        const m = await allocate(tx, locked, room.id, me.userId);
        const [r] = (await tx`
          update room_requests set status = 'approved', assigned_room_id = ${room.id}, updated_at = now() where id = ${pre.id} returning *`) as unknown as RequestRow[];
        return [r!, m] as const;
      });
    } catch (err) {
      throw await clashToConflict(err, pre, room.id);
    }
    await audit(req, 'room_request_alternative_accepted', { id: pre.id, roomId: room.id });
    return { request: await finishApproval(req, row, room, moved) };
  });

  app.post<{ Params: { id: string } }>('/requests/:id/cancel', submit, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const pre = await visible(req, id);
    if (pre.requesterId !== me.userId) throw forbidden();
    const [row] = (await sql`
      update room_requests set status = 'cancelled', updated_at = now()
      where id = ${id} and status in ('pending','alternative_offered') returning *`) as unknown as RequestRow[];
    if (!row) throw conflict('already_decided', 'Only open requests can be withdrawn.');
    await audit(req, 'room_request_cancelled', { id });
    return { request: (await present([row]))[0] };
  });

  /* One-off bookings for the timetable view and for later dashboards. */
  app.get('/bookings', either, async (req) => {
    const me = ctx.user(req);
    const q = ctx.parse(z.object({ from: z.iso.date().optional() }), req.query);
    const rows = await sql`
      select b.*, r.requester_id from bookings b join room_requests r on r.id = b.request_id
      where b.on_date >= ${q.from ?? campusToday()}::date ${me.role === 'administrator' ? sql`` : sql`and r.requester_id = ${me.userId}`}
      order by b.on_date, b.start_min limit 500`;
    return { items: rows.map((b) => ({ ...b, onDate: day(b.onDate as Date), startTime: toTime(Number(b.startMin)), endTime: toTime(Number(b.endMin)) })) };
  });
}
