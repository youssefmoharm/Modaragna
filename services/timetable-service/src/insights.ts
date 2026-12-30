/**
 * Room utilisation, room-level forecasts and expected shortages (smart campus phase 4).
 * Every figure comes from stored classes, bookings and attendance headcounts; see forecast.ts for the method.
 */
import { z } from 'zod';
import { badRequest, type ServiceContext } from '@modaragna/service-kit';
import {
  addDays, backtest, datesBetween, expectedAttendance, openMinutes, teachingOverlap, verdict, weekdayOf,
  TEACHING_CLOSE_MIN, TEACHING_DAYS, TEACHING_OPEN_MIN, TIGHT_RATIO, UNDERUSED_RATIO, HISTORY_MEETINGS, MIN_HISTORY,
} from './forecast.js';
import { recommend, type CandidateRoom } from './recommend.js';
import { campusToday } from './requests.js';
import { cancelledDates } from './schedule.js';

export type Space = CandidateRoom & { buildingName: string };
export type SessionRow = { id: string; courseId: string; roomId: string; weekday: string; startMin: number; endMin: number };
export type BookingRow = { id: string; roomId: string; courseId: string; onDate: string | Date; startMin: number; endMin: number; expectedSize: number };
export type History = { sessionId: string; roomId: string; heldOn: string; adHoc: boolean; present: number };
type Course = { id: string; code: string; title: string; titleAr: string | null; enrolled: number };

const ymd = (d: string | Date) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);
const teachingRoom = (s: Space) => s.kind === 'classroom' || s.kind === 'laboratory';


/** Booked share of the teaching day and seat fill per room, from weekly classes, bookings and headcounts in [from, to]. */
export function roomUse(input: { rooms: Space[]; sessions: SessionRow[]; bookings: BookingRow[]; held: History[]; from: string; to: string; cancelled?: Set<string> }) {
  const { rooms, sessions, bookings, held, from, to } = input;
  const open = openMinutes(from, to);
  const dates = datesBetween(from, to);
  const booked = new Map<string, number>();
  const add = (room: string, m: number) => booked.set(room, (booked.get(room) ?? 0) + m);
  for (const d of dates) {
    const wd = weekdayOf(d);
    for (const s of sessions) if (s.weekday === wd && !input.cancelled?.has(`${s.id}|${d}`)) add(s.roomId, teachingOverlap(s.startMin, s.endMin));
  }
  for (const b of bookings) add(b.roomId, teachingOverlap(b.startMin, b.endMin));
  const byRoom = new Map<string, number[]>();
  for (const h of held) byRoom.set(h.roomId, [...(byRoom.get(h.roomId) ?? []), h.present]);

  const items = rooms.map((r) => {
    const heads = byRoom.get(r.id) ?? [];
    const avg = heads.length ? heads.reduce((a, b) => a + b, 0) / heads.length : null;
    const time = open ? (booked.get(r.id) ?? 0) / open : 0;
    const fill = avg === null || !r.capacity ? null : avg / r.capacity;
    return {
      roomId: r.id, name: r.name, nameAr: r.nameAr, building: r.buildingCode, buildingId: r.buildingId, kind: r.kind, capacity: r.capacity,
      status: r.status, departmentId: r.effectiveDepartmentId,
      bookedHours: Math.round(((booked.get(r.id) ?? 0) / 60) * 10) / 10,
      timePercent: Math.round(time * 1000) / 10,
      classesHeld: heads.length,
      averagePresent: avg === null ? null : Math.round(avg * 10) / 10,
      peakPresent: heads.length ? Math.max(...heads) : null,
      seatFillPercent: fill === null ? null : Math.round(fill * 1000) / 10,
      underused: time < UNDERUSED_RATIO,
      crowded: heads.some((h) => h > r.capacity) || (fill !== null && fill >= TIGHT_RATIO),
    };
  });
  return items;
}

export function insightRoutes(ctx: ServiceContext) {
  const { app, sql, call } = ctx;
  const guard = { preHandler: ctx.requirePermission('rooms.insight') };

  const spaces = async () => (await call<{ items: Space[] }>('campus', '/internal/spaces')).items.filter(teachingRoom);
  const courses = async (ids: string[]) => {
    if (!ids.length) return new Map<string, Course>();
    const r = await call<{ items: Course[] }>('user', '/internal/courses/lookup', { body: { ids: [...new Set(ids)] } });
    return new Map(r.items.map((c) => [c.id, c]));
  };
  const history = async (from: string, to: string) =>
    (await call<{ items: History[] }>('attendance', '/internal/occurrence-history', { body: { from, to }, timeoutMs: 20000 })).items.map((h) => ({
      ...h,
      heldOn: ymd(h.heldOn),
    }));
  const bookingsBetween = (from: string, to: string) =>
    sql`select b.id, b.room_id, b.course_id, b.on_date, b.start_min, b.end_min, r.expected_size
        from bookings b join room_requests r on r.id = b.request_id
        where b.on_date between ${from}::date and ${to}::date` as unknown as Promise<BookingRow[]>;
  const range = (q: { from?: string; to?: string }, defaultDays: number, past: boolean) => {
    const today = campusToday();
    const from = q.from ?? (past ? addDays(today, -defaultDays) : today);
    const to = q.to ?? (past ? addDays(today, -1) : addDays(today, defaultDays - 1));
    if (from > to) throw badRequest('end_before_start', 'The end date is before the start date.');
    if (datesBetween(from, to).length > 62) throw badRequest('range_too_long', 'Choose at most 62 days.');
    return { from, to };
  };

  /* How much each classroom and laboratory was used: share of the teaching day booked, and seats filled. */
  app.get('/insights/rooms', guard, async (req) => {
    const q = ctx.parse(z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }), req.query);
    const { from, to } = range(q, 28, true);
    const [rooms, sessions, bookings, held] = await Promise.all([
      spaces(),
      sql`select id, course_id, room_id, weekday, start_min, end_min from sessions` as unknown as Promise<SessionRow[]>,
      bookingsBetween(from, to),
      history(from, to),
    ]);
    const items = roomUse({ rooms, sessions, bookings, held, from, to, cancelled: await cancelledDates(sql, from, to) });
    items.sort((a, b) => b.timePercent - a.timePercent || a.name.localeCompare(b.name));
    return {
      from, to,
      openHours: openMinutes(from, to) / 60,
      method: { teachingDay: [TEACHING_OPEN_MIN, TEACHING_CLOSE_MIN], days: TEACHING_DAYS, underusedBelow: UNDERUSED_RATIO * 100, tightFrom: TIGHT_RATIO * 100 },
      items,
    };
  });

  /* Expected people in every class and booking over the coming days, shortages, peaks and lab demand. */
  app.get('/insights/forecast', guard, async (req) => {
    const q = ctx.parse(z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() }), req.query);
    const { from, to } = range(q, 7, false);
    const [rooms, sessions, bookings, past, labRequests] = await Promise.all([
      spaces(),
      sql`select id, course_id, room_id, weekday, start_min, end_min from sessions` as unknown as Promise<SessionRow[]>,
      bookingsBetween(from, to),
      // 10 weeks back is enough for 4 meetings of a weekly class even with a holiday or two.
      history(addDays(campusToday(), -70), addDays(campusToday(), -1)),
      sql`select count(*)::int as n from room_requests where status in ('pending','alternative_offered') and room_kind = 'laboratory'`,
    ]);
    const room = new Map(rooms.map((r) => [r.id, r]));
    const course = await courses([...sessions.map((s) => s.courseId), ...bookings.map((b) => b.courseId)]);
    const heads = new Map<string, number[]>();
    for (const h of past.filter((x) => !x.adHoc)) heads.set(h.sessionId, [...(heads.get(h.sessionId) ?? []), h.present]); // already most recent first

    type Slot = {
      kind: 'class' | 'booking'; id: string; date: string; weekday: string; startMin: number; endMin: number; roomId: string;
      course: { code: string; title: string; titleAr: string | null } | null; enrolled: number | null;
    } & ReturnType<typeof expectedAttendance>;
    const slots: Slot[] = [];
    const off = await cancelledDates(sql, from, to);
    for (const d of datesBetween(from, to)) {
      const wd = weekdayOf(d);
      for (const s of sessions.filter((x) => x.weekday === wd && !off.has(`${x.id}|${d}`))) {
        const c = course.get(s.courseId) ?? null;
        slots.push({
          kind: 'class', id: s.id, date: d, weekday: wd, startMin: s.startMin, endMin: s.endMin, roomId: s.roomId,
          course: c && { code: c.code, title: c.title, titleAr: c.titleAr }, enrolled: c?.enrolled ?? null,
          ...expectedAttendance(heads.get(s.id) ?? [], c?.enrolled ?? null),
        });
      }
    }
    for (const b of bookings) {
      const c = course.get(b.courseId) ?? null;
      const d = ymd(b.onDate);
      slots.push({
        kind: 'booking', id: b.id, date: d, weekday: weekdayOf(d), startMin: b.startMin, endMin: b.endMin, roomId: b.roomId,
        course: c && { code: c.code, title: c.title, titleAr: c.titleAr }, enrolled: c?.enrolled ?? null,
        expected: b.expectedSize, basis: 'request', samples: 0, low: b.expectedSize, high: b.expectedSize,
      });
    }
    slots.sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);

    // A shortage gets suggested rooms that are free at that time and fit, by the same rules as room requests.
    const busyAt = (s: Slot) =>
      new Set(slots.filter((o) => o.date === s.date && o.startMin < s.endMin && s.startMin < o.endMin).map((o) => o.roomId));
    const items = slots.map((s) => {
      const r = room.get(s.roomId);
      const cap = r?.capacity ?? 0;
      const v = verdict(s.expected, cap);
      const alternatives =
        v === 'over' && r
          ? recommend(rooms, {
              expectedSize: s.expected,
              roomKind: r.kind === 'laboratory' ? 'laboratory' : 'classroom',
              equipment: r.equipment.map((e) => e.code),
              preferredBuildingId: r.buildingId,
              requestedRoomId: null,
              requesterRole: 'instructor',
              requesterDepartmentId: r.effectiveDepartmentId,
              busyRoomIds: busyAt(s),
              excludeRoomIds: new Set([r.id]),
            }).items.slice(0, 3)
          : [];
      return {
        ...s,
        room: r ? { id: r.id, name: r.name, nameAr: r.nameAr, building: r.buildingCode, kind: r.kind, capacity: r.capacity } : null,
        verdict: v,
        percent: cap ? Math.round((s.expected / cap) * 100) : null,
        alternatives,
      };
    });

    // Peak periods: total expected people by weekday and hour of the teaching day.
    const load = new Map<string, number>();
    for (const s of slots)
      for (let h = Math.floor(s.startMin / 60); h * 60 < s.endMin; h++) {
        const k = `${s.date}|${h}`;
        load.set(k, (load.get(k) ?? 0) + s.expected);
      }
    const peaks = [...load.entries()]
      .map(([k, people]) => ({ date: k.split('|')[0]!, hour: Number(k.split('|')[1]), people }))
      .sort((a, b) => b.people - a.people)
      .slice(0, 5);

    // Lab demand: share of the teaching day booked over the period.
    const open = openMinutes(from, to);
    const labs = rooms
      .filter((r) => r.kind === 'laboratory')
      .map((r) => {
        const mins = slots.filter((s) => s.roomId === r.id).reduce((a, s) => a + teachingOverlap(s.startMin, s.endMin), 0);
        return { roomId: r.id, name: r.name, nameAr: r.nameAr, building: r.buildingCode, bookedHours: Math.round((mins / 60) * 10) / 10, timePercent: open ? Math.round((mins / open) * 1000) / 10 : 0 };
      })
      .sort((a, b) => b.timePercent - a.timePercent);

    const check = backtest([...heads.values()]);
    return {
      from, to,
      method: { historyMeetings: HISTORY_MEETINGS, minHistory: MIN_HISTORY, tightFrom: TIGHT_RATIO * 100, backtest: check },
      summary: {
        classes: items.length,
        over: items.filter((i) => i.verdict === 'over').length,
        tight: items.filter((i) => i.verdict === 'tight').length,
        fromEnrolment: items.filter((i) => i.basis === 'enrolment').length,
        pendingLabRequests: (labRequests[0] as { n: number }).n,
      },
      items,
      peaks,
      labs,
    };
  });
}
