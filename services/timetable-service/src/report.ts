/** Figures for the timetable and rooms reports. Names are joined here, so the report service only lays them out. */
import { z } from 'zod';
import type { ServiceContext } from '@modaragna/service-kit';
import { datesBetween, weekdayOf } from './forecast.js';
import { roomUse, type BookingRow, type History, type SessionRow, type Space as RoomSpace } from './insights.js';
import { cancelledDates, type Session, type Space } from './schedule.js';
import { toTime } from './time.js';

const ymd = (d: string | Date) => (d instanceof Date ? d.toISOString().slice(0, 10) : d.slice(0, 10));
const TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
type Person = { id: string; fullName: string; fullNameAr: string | null };
type Course = { id: string; code: string; title: string; titleAr: string | null };

export function timetableReportRoutes(ctx: ServiceContext, deps: { spaces: () => Promise<Space[]> }) {
  const { app, sql, call } = ctx;
  app.post('/internal/timetable/report', { preHandler: ctx.requireService }, async (req) => {
    const q = ctx.parse(z.object({ from: z.iso.date(), to: z.iso.date(), buildingId: z.uuid().optional() }), req.body);
    const rooms = (await deps.spaces()).filter((r) => r.kind !== 'shared_area' && (!q.buildingId || r.buildingId === q.buildingId));
    const ids = new Set(rooms.map((r) => r.id));
    const [allSessions, allBookings, changes, cancellations, conflicts, requests, held, off] = await Promise.all([
      sql`select * from sessions` as unknown as Promise<Session[]>,
      sql`select b.*, r.expected_size, r.requester_id from bookings b join room_requests r on r.id = b.request_id where b.on_date between ${q.from}::date and ${q.to}::date` as unknown as Promise<(BookingRow & { requesterId: string })[]>,
      sql`select source, count(*)::int as n from changes where (changed_at at time zone ${TZ})::date between ${q.from}::date and ${q.to}::date group by 1`,
      sql`select c.*, s.course_id, s.instructor_id, s.room_id, s.start_min, s.end_min from session_cancellations c join sessions s on s.id = c.session_id
          where c.restored_at is null and c.on_date between ${q.from}::date and ${q.to}::date order by c.on_date`,
      sql`select room_id, count(*)::int as n from booking_conflicts where (occurred_at at time zone ${TZ})::date between ${q.from}::date and ${q.to}::date group by 1 order by 2 desc`,
      sql`select status, count(*)::int as n, round(avg(priority)::numeric, 1)::float as average_priority,
            round((avg(extract(epoch from decided_at - created_at)) / 3600)::numeric, 1)::float as average_hours
          from room_requests where (created_at at time zone ${TZ})::date between ${q.from}::date and ${q.to}::date group by 1`,
      call<{ items: History[] }>('attendance', '/internal/occurrence-history', { body: { from: q.from, to: q.to }, timeoutMs: 20000 }).then((r) => r.items.map((h) => ({ ...h, heldOn: ymd(h.heldOn) }))),
      cancelledDates(sql, q.from, q.to),
    ]);
    const sessions = allSessions.filter((s) => ids.has(s.roomId));
    const bookings = allBookings.filter((b) => ids.has(b.roomId));
    const [people, courses] = await Promise.all([
      sessions.length ? call<{ items: Person[] }>('user', '/internal/users/lookup', { body: { ids: [...new Set(sessions.map((s) => s.instructorId))] } }).then((r) => r.items) : [],
      cancellations.length ? call<{ items: Course[] }>('user', '/internal/courses/lookup', { body: { ids: [...new Set(cancellations.map((c) => c.courseId as string))] } }).then((r) => r.items) : [],
    ]);
    const label = (id: string) => {
      const r = rooms.find((x) => x.id === id);
      return { room: r ? `${r.buildingCode} ${r.name}` : '', roomAr: r ? `${r.buildingCode} ${r.nameAr ?? r.name}` : '' };
    };
    const dates = datesBetween(q.from, q.to);
    /** Dates the weekly class is held in the period. */
    const meetings = (s: Session) => dates.filter((d) => weekdayOf(d) === s.weekday && !off.has(`${s.id}|${d}`)).length;
    const hours = (s: { startMin: number; endMin: number }) => (s.endMin - s.startMin) / 60;
    const round = (n: number) => Math.round(n * 10) / 10;
    const group = <K extends string>(key: (s: Session) => K) => {
      const m = new Map<K, { classes: number; meetings: number; hours: number }>();
      for (const s of sessions) {
        const x = m.get(key(s)) ?? { classes: 0, meetings: 0, hours: 0 };
        const n = meetings(s);
        m.set(key(s), { classes: x.classes + 1, meetings: x.meetings + n, hours: x.hours + n * hours(s) });
      }
      return m;
    };
    const byDay = group((s) => s.weekday);
    const byInstructor = group((s) => s.instructorId);
    const source = (k: string) => (changes.find((c) => c.source === k)?.n as number | undefined) ?? 0;
    const cancelled = cancellations.filter((c) => ids.has(c.roomId as string));
    return {
      from: q.from, to: q.to,
      totals: {
        classes: sessions.length, meetings: [...byDay.values()].reduce((a, x) => a + x.meetings, 0), bookings: bookings.length, cancelled: cancelled.length,
        added: source('create'), moved: source('edit') + source('simulation') + source('request'), removed: source('delete'), conflicts: conflicts.filter((c) => ids.has(c.roomId as string)).reduce((a, c) => a + (c.n as number), 0),
      },
      byDay: ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'].map((d) => ({ weekday: d, ...(byDay.get(d) ?? { classes: 0, meetings: 0, hours: 0 }) })).map((x) => ({ ...x, hours: round(x.hours) })),
      byInstructor: [...byInstructor].map(([id, x]) => {
        const p = people.find((y) => y.id === id);
        return { fullName: p?.fullName ?? '', fullNameAr: p?.fullNameAr ?? null, ...x, hours: round(x.hours) };
      }).sort((a, b) => b.hours - a.hours || a.fullName.localeCompare(b.fullName)),
      cancellations: cancelled.map((c) => {
        const k = courses.find((x) => x.id === c.courseId);
        return { date: ymd(c.onDate as Date), course: k?.code ?? '', ...label(c.roomId as string), startTime: toTime(Number(c.startMin)), endTime: toTime(Number(c.endMin)), reason: c.reason as string };
      }),
      conflicts: conflicts.filter((c) => ids.has(c.roomId as string)).map((c) => ({ ...label(c.roomId as string), count: c.n as number })),
      requests: requests.map((r) => ({ status: r.status as string, count: r.n as number, averagePriority: r.averagePriority as number | null, averageHours: r.averageHours as number | null })),
      rooms: roomUse({
        rooms: rooms as unknown as RoomSpace[], sessions: sessions as unknown as SessionRow[], bookings, held: held.filter((h) => ids.has(h.roomId)), from: q.from, to: q.to, cancelled: off,
      }).sort((a, b) => b.timePercent - a.timePercent || a.name.localeCompare(b.name)),
    };
  });
}
