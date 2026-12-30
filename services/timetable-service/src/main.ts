import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { sessionInput, simulationInput, WEEKDAYS } from '@modaragna/contracts';
import { badRequest, conflict, createOutbox, createService, forbidden, HttpError, loadConfig, notFound, start, type Db } from '@modaragna/service-kit';
import { toMin, toTime } from './time.js';
import { dashboardRoutes } from './dashboard.js';
import { patternRoutes } from './patterns.js';
import { assistantRoutes } from './assistant.js';
import { timetableImportRoutes } from './imports.js';
import { insightRoutes } from './insights.js';
import { campusToday, requestRoutes } from './requests.js';
import { addDays, datesBetween, weekdayOf } from './forecast.js';
import { recommend, type CandidateRoom } from './recommend.js';
import { buildingOpen, createSchedule, sessionFilters, type CourseInfo, type Session } from './schedule.js';
import { timetableReportRoutes } from './report.js';

const isoDate = (d: Date | string) => (d instanceof Date ? d.toISOString().slice(0, 10) : d.slice(0, 10));
const here = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp(opts: { jobs?: boolean } = {}) {
  const config = loadConfig(4012);
  const ctx = await createService({
    name: 'timetable',
    schema: 'timetable',
    config,
    migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(here, '../migrations'),
  });
  const { app, sql, call } = ctx;
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});

  const outbox = createOutbox(ctx, opts);
  const schedule = createSchedule(ctx, outbox);
  const { spaces, tellClass, emitMoved } = schedule;

  type At = { weekday: string; startMin: number; endMin: number };
  const atOf = (b: { weekday: string; startTime: string; endTime: string }): At => ({ weekday: b.weekday, startMin: toMin(b.startTime), endMin: toMin(b.endTime) });
  /** What stands against holding this instructor's class in this room, apart from other classes. */
  const roomProblem = async (room: Awaited<ReturnType<typeof spaces>>[number], instructorId: string, at?: At): Promise<'room_unavailable' | 'building_closed' | 'room_not_permitted' | null> => {
    if (room.status === 'unavailable') return 'room_unavailable';
    if (at && !buildingOpen(room, at)) return 'building_closed';
    if (room.kind === 'laboratory' && room.restricted) {
      const { allowed } = await call<{ allowed: boolean }>('campus', '/internal/lab-access/may-use', { body: { userId: instructorId, spaceId: room.id } });
      if (!allowed) return 'room_not_permitted';
    }
    return null;
  };
  /** `keeps`: the class is already in this room, so changing only its time or instructor stays possible while the room is out of use. */
  const teachingRoom = async (roomId: string, check?: { instructorId: string; at: At; keeps?: Session }) => {
    const s = (await spaces()).find((x) => x.id === roomId);
    if (!s) throw badRequest('unknown_room', 'Choose an existing room.');
    if (s.kind === 'shared_area') throw badRequest('not_teaching_room', 'Sessions can only be held in classrooms or laboratories.');
    const same = !!check?.keeps && check.keeps.roomId === roomId && check.keeps.weekday === check.at.weekday && check.keeps.startMin === check.at.startMin && check.keeps.endMin === check.at.endMin;
    if (check && !same && !buildingOpen(s, check.at)) throw conflict('building_closed', `${s.buildingName} is not open at that time. Choose another time or room.`);
    if (check && !(check.keeps?.roomId === roomId && check.keeps.instructorId === check.instructorId)) {
      const why = await roomProblem(s, check.instructorId);
      if (why === 'room_unavailable') throw conflict(why, `${s.buildingCode} ${s.name} is out of use at the moment. Choose another room.`, { reason: s.unavailableReason ?? null });
      if (why) throw conflict(why, `${s.buildingCode} ${s.name} is restricted, and this instructor has no access to it. Grant access first or choose another room.`);
    }
    return s;
  };

  /** FR 14.2: explain any room or instructor clash before the database would refuse it. */
  async function findClashes(tx: Db, s: { roomId: string; instructorId: string; weekday: string; startMin: number; endMin: number }, excludeId?: string) {
    return tx`
      select id, course_id, instructor_id, room_id, weekday, start_min, end_min,
             case when room_id = ${s.roomId} then 'room' else 'instructor' end as kind
      from sessions
      where weekday = ${s.weekday} and int4range(start_min, end_min) && int4range(${s.startMin}, ${s.endMin})
        and (room_id = ${s.roomId} or instructor_id = ${s.instructorId})
        and (${excludeId ?? null}::uuid is null or id <> ${excludeId ?? null})`;
  }

  async function describeClash(clashes: Record<string, unknown>[]) {
    // No weekly class clashes, so the database refused because of a one-off booking in that room.
    if (!clashes.length) return new HttpError(409, 'booking_clash', 'This room has a one-off booking at that time on a coming date. Choose another room or time.');
    const c = clashes[0]!;
    const course = await call<CourseInfo>('user', `/internal/courses/${c.courseId}`).catch(() => null);
    const room = (await spaces()).find((s) => s.id === c.roomId);
    const code = c.kind === 'room' ? 'room_clash' : 'instructor_clash';
    const when = `${c.weekday} ${toTime(Number(c.startMin))}–${toTime(Number(c.endMin))}`;
    const msg =
      c.kind === 'room'
        ? `${room?.buildingCode ?? ''} ${room?.name ?? 'This room'} is already booked for ${course?.course.code ?? 'another course'} on ${when}.`
        : `The instructor already teaches ${course?.course.code ?? 'another course'} on ${when}.`;
    return new HttpError(409, code, msg.trim(), { clashes: clashes.map((x) => ({ ...x, course: course?.course.code })) });
  }

  /** Timetable sends sessions to Attendance (Table 2.7), so Attendance never calls back. */
  const pushToAttendance = (s: Session | { id: string; deleted: true }) =>
    call('attendance', '/internal/sessions', { body: s }).catch((err) => app.log.error({ err }, 'could not register session with attendance'));

  const brief = (s: Session) => ({ courseId: s.courseId, instructorId: s.instructorId, roomId: s.roomId, weekday: s.weekday, start: toTime(s.startMin), end: toTime(s.endMin) });
  /** Moves a class: the class, its history and the alarm event are written together or not at all. */
  const moveSession = async (before: Session, to: Omit<Session, 'id'>, by: string, source: 'edit' | 'simulation', more?: (tx: Db) => Promise<unknown>) => {
    try {
      return await sql.begin(async (tx) => {
        const [row] = (await tx`
          update sessions set course_id = ${to.courseId}, instructor_id = ${to.instructorId}, room_id = ${to.roomId}, weekday = ${to.weekday},
            start_min = ${to.startMin}, end_min = ${to.endMin}, updated_at = now()
          where id = ${before.id} returning *`) as unknown as [Session];
        if (!row) throw notFound('session');
        await more?.(tx);
        await tx`insert into changes (session_id, before, after, changed_by, source) values (${row.id}, ${sql.json(before as never)}, ${sql.json(row as never)}, ${by}, ${source})`;
        await emitMoved(tx, row);
        return row;
      });
    } catch (err) {
      // A concurrent change won the race; the exclusion constraint has the final word.
      if ((err as { code?: string }).code === '23P01') throw await describeClash(await findClashes(sql, to, before.id));
      throw err;
    }
  };
  const afterMove = async (row: Session, before: Session) => {
    outbox.kick();
    await pushToAttendance(row);
    await schedule.pushCancellations(row.id);
    await tellClass('change', row, { before });
  };

  const manage = { preHandler: ctx.requirePermission('timetable.manage') };
  const readG = { preHandler: ctx.requirePermission('timetable.read') };

  const enrich = async (rows: Session[]) => {
    const [sp, courses] = await Promise.all([
      spaces(),
      rows.length ? call<{ items: { id: string; code: string; title: string; titleAr: string | null; term?: string; enrolled: number }[] }>('user', '/internal/courses/lookup', { body: { ids: [...new Set(rows.map((r) => r.courseId))] } }) : { items: [] },
    ]);
    const instructors = rows.length
      ? (await call<{ items: { id: string; fullName: string; fullNameAr: string | null; departmentId?: string | null }[] }>('user', '/internal/users/lookup', { body: { ids: [...new Set(rows.map((r) => r.instructorId))] } })).items
      : [];
    return rows.map((r) => {
      const room = sp.find((s) => s.id === r.roomId);
      const c = courses.items.find((x) => x.id === r.courseId);
      const ins = instructors.find((i) => i.id === r.instructorId);
      return {
        id: r.id, courseId: r.courseId, instructorId: r.instructorId, roomId: r.roomId, weekday: r.weekday,
        startTime: toTime(r.startMin), endTime: toTime(r.endMin),
        course: c ? { code: c.code, title: c.title, titleAr: c.titleAr, enrolled: c.enrolled, term: c.term ?? null } : null,
        instructor: ins ? { fullName: ins.fullName, fullNameAr: ins.fullNameAr, departmentId: ins.departmentId ?? null } : null,
        room: room ? { name: room.name, nameAr: room.nameAr, building: room.buildingCode, buildingId: room.buildingId ?? null, capacity: room.capacity, kind: room.kind, status: room.status ?? 'available', hasAttendanceCamera: room.hasAttendanceCamera } : null,
      };
    });
  };

  type Req = Parameters<typeof ctx.user>[0];
  /** The courses whose classes a person sees; null for everyone's (the administrator). */
  const myCourses = async (req: Req) => {
    const me = ctx.user(req);
    if (me.role === 'administrator') return null;
    const mine = await call<{ teaching: string[]; studying: string[]; assisting: string[] }>('user', `/internal/users/${me.userId}/courses`);
    return me.role === 'instructor' ? mine.teaching : me.role === 'teaching_assistant' ? mine.assisting : mine.studying;
  };
  const visibleSessions = async (req: Req, q: { roomId?: string; instructorId?: string; courseId?: string; weekday?: string }, ids: string[] | null) => {
    const me = ctx.user(req);
    const own = ids === null ? sql`true` : sql`(${ids.length ? sql`course_id in ${sql(ids)}` : sql`false`} ${me.role === 'instructor' ? sql`or instructor_id = ${me.userId}` : sql``})`;
    return (await sql`
      select * from sessions
      where ${own}
        and (${q.roomId ?? null}::uuid is null or room_id = ${q.roomId ?? null})
        and (${q.instructorId ?? null}::uuid is null or instructor_id = ${q.instructorId ?? null})
        and (${q.courseId ?? null}::uuid is null or course_id = ${q.courseId ?? null})
        and (${q.weekday ?? null}::text is null or weekday = ${q.weekday ?? null})
      order by array_position(${sql.array([...WEEKDAYS])}::text[], weekday), start_min`) as unknown as Session[];
  };
  /** Building, department and term belong to other services, so they are applied after the names are joined. */
  const narrow = <T extends { room: { buildingId: string | null } | null; instructor: { departmentId: string | null } | null; course: { term: string | null } | null }>(items: T[], q: z.infer<typeof sessionFilters>) =>
    items.filter((x) => (!q.buildingId || x.room?.buildingId === q.buildingId) && (!q.departmentId || x.instructor?.departmentId === q.departmentId) && (!q.term || x.course?.term === q.term));

  /* FR 14.3, 14.4: weekly timetable of a room, instructor or course; everyone but the administrator sees their own */
  app.get('/sessions', readG, async (req) => {
    const q = ctx.parse(sessionFilters, req.query);
    const today = campusToday();
    const items = narrow(await enrich(await visibleSessions(req, q, await myCourses(req))), q);
    const off = await sql`select session_id, on_date, reason from session_cancellations where restored_at is null and on_date between ${today}::date and ${addDays(today, 60)}::date order by on_date`;
    return {
      items: items.map((x) => ({ ...x, cancelled: off.filter((c) => c.sessionId === x.id && weekdayOf(isoDate(c.onDate as Date)) === x.weekday).map((c) => ({ date: isoDate(c.onDate as Date), reason: c.reason as string })) })),
    };
  });

  /* The timetable by date: weekly classes on each of their dates, one-off bookings, and what is called off. */
  app.get('/calendar', readG, async (req) => {
    const q = ctx.parse(sessionFilters.extend({ from: z.iso.date(), to: z.iso.date() }), req.query);
    if (q.from > q.to) throw badRequest('end_before_start', 'The end date is before the start date.');
    const dates = datesBetween(q.from, q.to);
    if (dates.length > 45) throw badRequest('range_too_long', 'Choose at most 45 days.');
    const ids = await myCourses(req);
    const me = ctx.user(req);
    const [sessions, booked, off] = await Promise.all([
      visibleSessions(req, q, ids),
      sql`select b.id, b.course_id, r.requester_id as instructor_id, b.room_id, b.on_date, b.start_min, b.end_min, r.purpose
          from bookings b join room_requests r on r.id = b.request_id
          where b.on_date between ${q.from}::date and ${q.to}::date
            and ${ids === null ? sql`true` : sql`(${ids.length ? sql`b.course_id in ${sql(ids)}` : sql`false`} or r.requester_id = ${me.userId})`}
            and (${q.roomId ?? null}::uuid is null or b.room_id = ${q.roomId ?? null})
            and (${q.instructorId ?? null}::uuid is null or r.requester_id = ${q.instructorId ?? null})
            and (${q.courseId ?? null}::uuid is null or b.course_id = ${q.courseId ?? null})`,
      sql`select session_id, on_date, reason from session_cancellations where restored_at is null and on_date between ${q.from}::date and ${q.to}::date`,
    ]);
    const why = new Map(off.map((c) => [`${c.sessionId as string}|${isoDate(c.onDate as Date)}`, c.reason as string]));
    const [weekly, single] = await Promise.all([
      enrich(sessions),
      enrich(booked.map((b) => ({ ...(b as unknown as Session), weekday: weekdayOf(isoDate(b.onDate as Date)) }))),
    ]);
    const items = [
      ...narrow(weekly, q).flatMap((s) =>
        dates.filter((d) => weekdayOf(d) === s.weekday).map((date) => {
          const reason = why.get(`${s.id}|${date}`);
          return { kind: 'class' as const, date, ...s, purpose: null as string | null, cancelled: reason === undefined ? null : { reason } };
        }),
      ),
      ...narrow(single, q).filter((b) => !q.weekday || b.weekday === q.weekday).map((b) => {
        const raw = booked.find((x) => x.id === b.id)!;
        return { kind: 'booking' as const, date: isoDate(raw.onDate as Date), ...b, purpose: raw.purpose as string, cancelled: null };
      }),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || (a.course?.code ?? '').localeCompare(b.course?.code ?? ''));
    return { from: q.from, to: q.to, today: campusToday(), items };
  });

  /* FR 14.1, 14.2 */
  app.post('/sessions', manage, async (req, reply) => {
    const me = ctx.user(req);
    const b = ctx.parse(sessionInput, req.body);
    await teachingRoom(b.roomId, { instructorId: b.instructorId, at: atOf(b) });
    const course = await call<CourseInfo>('user', `/internal/courses/${b.courseId}`).catch(() => null);
    if (!course) throw badRequest('unknown_course', 'Choose an existing course.');
    if (!course.instructorIds.includes(b.instructorId)) throw badRequest('instructor_not_assigned', 'This instructor is not assigned to the course. Assign them first.');
    const s = { roomId: b.roomId, instructorId: b.instructorId, weekday: b.weekday, startMin: toMin(b.startTime), endMin: toMin(b.endTime) };
    const clashes = await findClashes(sql, s);
    if (clashes.length) throw await describeClash(clashes);
    let row: Session;
    try {
      row = await sql.begin(async (tx) => {
        const [r] = (await tx`
          insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min)
          values (${b.courseId}, ${b.instructorId}, ${b.roomId}, ${b.weekday}, ${s.startMin}, ${s.endMin}) returning *`) as unknown as [Session];
        await tx`insert into changes (session_id, after, changed_by, source) values (${r.id}, ${sql.json(r as never)}, ${me.userId}, 'create')`;
        return r;
      });
    } catch (err) {
      // A concurrent insert won the race; the exclusion constraint has the final word.
      if ((err as { code?: string }).code === '23P01') throw await describeClash(await findClashes(sql, s));
      throw err;
    }
    await pushToAttendance(row);
    await tellClass('new', row);
    await audit(req, 'session_created', { id: row.id, after: brief(row) });
    return reply.status(201).send({ session: (await enrich([row]))[0] });
  });

  app.patch<{ Params: { id: string } }>('/sessions/:id', manage, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const b = ctx.parse(sessionInput, req.body);
    const [before] = (await sql`select * from sessions where id = ${id}`) as unknown as Session[];
    if (!before) throw notFound('session');
    await teachingRoom(b.roomId, { instructorId: b.instructorId, at: atOf(b), keeps: before });
    // The same rule as for a new class.
    if (b.courseId !== before.courseId || b.instructorId !== before.instructorId) {
      const course = await schedule.courseInfo(b.courseId);
      if (!course) throw badRequest('unknown_course', 'Choose an existing course.');
      if (!course.instructorIds.includes(b.instructorId)) throw badRequest('instructor_not_assigned', 'This instructor is not assigned to the course. Assign them first.');
    }
    const to = { courseId: b.courseId, roomId: b.roomId, instructorId: b.instructorId, weekday: b.weekday, startMin: toMin(b.startTime), endMin: toMin(b.endTime) };
    const clashes = await findClashes(sql, to, id);
    if (clashes.length) throw await describeClash(clashes);
    const row = await moveSession(before, to, me.userId, 'edit');
    await afterMove(row, before);
    await audit(req, 'session_updated', { id, before: brief(before), after: brief(row) });
    return { session: (await enrich([row]))[0] };
  });

  app.delete<{ Params: { id: string } }>('/sessions/:id', manage, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const row = await sql.begin(async (tx) => {
      const [row] = (await tx`delete from sessions where id = ${id} returning *`) as unknown as Session[];
      if (!row) throw notFound('session');
      await tx`insert into changes (session_id, before, changed_by, source) values (${id}, ${sql.json(row as never)}, ${me.userId}, 'delete')`;
      return row;
    });
    await pushToAttendance({ id, deleted: true });
    await tellClass('removed', row);
    await audit(req, 'session_deleted', { id, before: brief(row) });
    return { ok: true };
  });

  /** Everything a move would touch: people, students' other classes, bookings, better rooms, and the day as it would look. */
  async function whatIf(session: Session, to: { roomId: string; instructorId: string; weekday: string; startMin: number; endMin: number }, room: Awaited<ReturnType<typeof spaces>>[number], course: CourseInfo) {
    const today = campusToday();
    const [sp, sameTime, bookings, day, problem] = await Promise.all([
      spaces(),
      sql`select * from sessions where weekday = ${to.weekday} and id <> ${session.id} and int4range(start_min, end_min) && int4range(${to.startMin}, ${to.endMin})` as unknown as Promise<Session[]>,
      sql`select b.room_id, b.on_date, b.start_min, b.end_min from bookings b where b.on_date >= ${today}::date and weekday_of(b.on_date) = ${to.weekday}
            and int4range(b.start_min, b.end_min) && int4range(${to.startMin}, ${to.endMin})
            and not exists (select 1 from session_cancellations c where c.session_id = ${session.id} and c.on_date = b.on_date and c.restored_at is null) order by b.on_date`,
      sql`select * from sessions where weekday = ${to.weekday} and id <> ${session.id} and (room_id = ${to.roomId} or instructor_id = ${to.instructorId}) order by start_min` as unknown as Promise<Session[]>,
      roomProblem(room, to.instructorId, to),
    ]);
    // Students of this course who would have two classes at once.
    const students = new Set(course.students.map((x) => x.id));
    const others = [...new Set(sameTime.map((x) => x.courseId))].filter((id) => id !== session.courseId);
    const studentClashes: { course: string; students: number }[] = [];
    for (let i = 0; i < others.length; i += 10)
      for (const c of await Promise.all(others.slice(i, i + 10).map((id) => schedule.courseInfo(id)))) {
        const n = c?.students.filter((x) => students.has(x.id)).length ?? 0;
        if (n) studentClashes.push({ course: c!.course.code, students: n });
      }
    const rooms = sp.filter((r) => r.buildingId && r.equipment && buildingOpen(r, to)) as unknown as CandidateRoom[];
    const present = sp.find((r) => r.id === session.roomId);
    const who = await call<{ user: { departmentId: string | null } }>('user', `/internal/users/${to.instructorId}/profile`).catch(() => null);
    const alternatives = recommend(rooms, {
      expectedSize: Math.max(1, course.students.length),
      roomKind: present?.kind === 'laboratory' ? 'laboratory' : 'classroom',
      equipment: [], preferredBuildingId: present?.buildingId ?? null, requestedRoomId: null, requesterRole: 'instructor', requesterDepartmentId: who?.user.departmentId ?? null,
      busyRoomIds: new Set([...sameTime.map((x) => x.roomId), ...bookings.map((b) => String(b.roomId))]), excludeRoomIds: new Set([to.roomId]),
    }, 4).items;
    const after = (await enrich([...day, { ...session, ...to }])).sort((a, b) => a.startTime.localeCompare(b.startTime));
    return {
      problem,
      affected: { students: course.students.length, assistants: course.assistantIds?.length ?? 0, instructor: after.find((x) => x.id === session.id)?.instructor ?? null },
      studentClashes: studentClashes.sort((a, b) => b.students - a.students),
      bookings: bookings.filter((b) => b.roomId === to.roomId).map((b) => ({ date: isoDate(b.onDate as Date), startTime: toTime(Number(b.startMin)), endTime: toTime(Number(b.endMin)) })),
      alternatives: alternatives.map((r) => ({ id: r.roomId, name: r.name, nameAr: r.nameAr, building: r.building, capacity: r.capacity })),
      resulting: after.map((x) => ({
        id: x.id, moved: x.id === session.id, startTime: x.startTime, endTime: x.endTime, course: x.course?.code ?? null, instructor: x.instructor, room: x.room ? { name: x.room.name, nameAr: x.room.nameAr, building: x.room.building } : null,
        inRoom: x.roomId === to.roomId, byInstructor: x.instructorId === to.instructorId,
      })),
    };
  }

  /* FR 14.5–14.8, 14.7: simulate a move without touching the real timetable */
  app.post('/simulations', manage, async (req, reply) => {
    const me = ctx.user(req);
    const b = ctx.parse(simulationInput, req.body);
    const [session] = (await sql`select * from sessions where id = ${b.sessionId}`) as unknown as Session[];
    if (!session) throw notFound('session');
    const room = await teachingRoom(b.roomId);
    const s = { roomId: b.roomId, instructorId: session.instructorId, weekday: b.weekday, startMin: toMin(b.startTime), endMin: toMin(b.endTime) };
    const clashes = await findClashes(sql, s, session.id);
    const course = await call<CourseInfo>('user', `/internal/courses/${session.courseId}`);
    const enrolled = course.students.length;
    const extra = await whatIf(session, s, room, course);
    const avg = await call<{ average: number | null; sessions: number }>('attendance', '/internal/average-attendance', {
      body: { roomId: b.roomId, weekday: b.weekday, startMin: s.startMin, endMin: s.endMin },
    }).catch(() => ({ average: null, sessions: 0 }));
    const clashList = await Promise.all(
      clashes.map(async (c) => {
        const cc = await call<CourseInfo>('user', `/internal/courses/${c.courseId}`).catch(() => null);
        return { kind: c.kind, course: cc?.course.code ?? null, weekday: c.weekday, startTime: toTime(Number(c.startMin)), endTime: toTime(Number(c.endMin)) };
      }),
    );
    const result = {
      room: { id: room.id, name: room.name, nameAr: room.nameAr, building: room.buildingCode, capacity: room.capacity },
      enrolled,
      overCapacity: enrolled > room.capacity,
      averageAttendance: avg.average === null ? null : Math.round(avg.average * 10) / 10,
      averageBasedOn: avg.sessions,
      clashes: clashList,
      ...extra,
      canApply: clashList.length === 0 && !extra.problem && extra.bookings.length === 0,
    };
    const [sim] = await sql`
      insert into simulations (session_id, room_id, weekday, start_min, end_min, result, created_by)
      values (${session.id}, ${b.roomId}, ${b.weekday}, ${s.startMin}, ${s.endMin}, ${sql.json(result as never)}, ${me.userId})
      returning id, created_at`;
    return reply.status(201).send({ simulation: { id: sim!.id, sessionId: session.id, weekday: b.weekday, startTime: b.startTime, endTime: b.endTime, ...result } });
  });

  /* FR 14.9: apply an approved simulation */
  app.post<{ Params: { id: string } }>('/simulations/:id/apply', manage, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const [sim] = await sql`select * from simulations where id = ${id}`;
    if (!sim) throw notFound('simulation');
    if (sim.status !== 'draft') throw conflict('already_applied', 'This simulation was already applied or discarded.');
    const [before] = (await sql`select * from sessions where id = ${sim.sessionId as string}`) as unknown as Session[];
    if (!before) throw notFound('session');
    const to = { courseId: before.courseId, roomId: String(sim.roomId), instructorId: before.instructorId, weekday: String(sim.weekday), startMin: Number(sim.startMin), endMin: Number(sim.endMin) };
    // The timetable and the room may have changed since the simulation ran.
    await teachingRoom(to.roomId, { instructorId: to.instructorId, at: to, keeps: before });
    const clashes = await findClashes(sql, to, before.id);
    if (clashes.length) throw await describeClash(clashes);
    const row = await moveSession(before, to, me.userId, 'simulation', async (tx) => {
      const [mine] = await tx`update simulations set status = 'applied', applied_at = now() where id = ${id} and status = 'draft' returning id`;
      if (!mine) throw conflict('already_applied', 'This simulation was already applied or discarded.');
    });
    await afterMove(row, before);
    await audit(req, 'timetable_change_applied', { sessionId: row.id, simulationId: id, before: brief(before), after: brief(row) });
    return { session: (await enrich([row]))[0] };
  });

  app.post<{ Params: { id: string } }>('/simulations/:id/discard', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    await sql`update simulations set status = 'discarded' where id = ${id} and status = 'draft'`;
    return { ok: true };
  });

  /* FR 14.12: peak attendance of past occurrences next to enrolment */
  app.get<{ Params: { id: string } }>('/sessions/:id/attendance', { preHandler: ctx.requirePermission('timetable.manage', 'attendance.session') }, async (req) => {
    const me = ctx.user(req);
    const id = ctx.parse(z.uuid(), req.params.id);
    const [s] = (await sql`select * from sessions where id = ${id}`) as unknown as Session[];
    if (!s) throw notFound('session');
    if (me.role === 'instructor' && s.instructorId !== me.userId) {
      ctx.auditDenied(req, 'timetable.attendance');
      throw forbidden();
    }
    const course = await call<CourseInfo>('user', `/internal/courses/${s.courseId}`);
    const peaks = await call<{ items: { date: string; present: number; peak: number }[] }>('attendance', `/internal/sessions/${id}/peaks`);
    return { enrolled: course.students.length, occurrences: peaks.items, session: (await enrich([s]))[0] };
  });

  app.get('/internal/sessions', { preHandler: ctx.requireService }, async () => ({ items: await sql`select * from sessions` }));


  requestRoutes(ctx, {
    pushToAttendance,
    notifyChange: (after, before) => tellClass('change', after, { before }),
    emitMoved,
    outbox,
    schedule,
  });
  timetableImportRoutes(ctx, { pushToAttendance });
  timetableReportRoutes(ctx, { spaces });
  insightRoutes(ctx);
  dashboardRoutes(ctx);
  patternRoutes(ctx);
  assistantRoutes(ctx);
  if (opts.jobs !== false) schedule.startWatch();

  return { ...ctx, outbox, watch: schedule.watch };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) await start(await buildApp());
