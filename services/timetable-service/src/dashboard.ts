/**
 * Campus operations dashboard (smart campus phase 5). Every figure is counted from stored records
 * at request time: rooms from the campus model, classes and bookings from the timetable, headcounts
 * from attendance, live shared-area counts from occupancy, and access attempts and incidents from
 * the lab access log. Nothing is estimated or cached.
 *
 * Filters narrow the rooms (building, department, room type, a single lab), the people (department,
 * instructor) and the period (dates). Each section says which filters apply to it.
 */
import { z } from 'zod';
import { badRequest, type ServiceContext } from '@modaragna/service-kit';
import { addDays, datesBetween } from './forecast.js';
import { roomUse, type BookingRow, type History, type SessionRow, type Space } from './insights.js';
import { campusToday } from './requests.js';
import { cancelledDates } from './schedule.js';

type Building = { id: string; code: string; name: string; nameAr: string | null; departmentId: string | null };
type Staff = { id: string; fullName: string; fullNameAr: string | null; role: string; departmentId: string | null };
type Area = { areaId: string; buildingId: string; capacity: number; count: number | null };
type Attempts = { spaceId: string; userId: string; decision: 'allowed' | 'denied'; day: string; n: number };
type Incident = { id: string; spaceId: string; userId: string; severity: 'low' | 'medium' | 'high'; status: string };
type Ticket = { id: string; spaceId: string; equipmentId: string | null; priority: 'low' | 'medium' | 'high' | 'emergency'; status: string; createdAt: string | Date; dueAt?: string | Date };
type RequestRow = {
  id: string; requesterId: string; requesterRole: string; status: string; priority: number; roomKind: string; createdAt: Date;
  currentRoomId: string | null; requestedRoomId: string | null; assignedRoomId: string | null; preferredBuildingId: string | null;
};

const filterSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  buildingId: z.uuid().optional(),
  departmentId: z.uuid().optional(),
  roomKind: z.enum(['classroom', 'laboratory']).optional(),
  instructorId: z.uuid().optional(),
  labId: z.uuid().optional(),
});
export type DashboardFilters = z.infer<typeof filterSchema>;

const CAMPUS_TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
/** Campus weekday and minute of the day, for "occupied now". */
function campusNow(at = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: CAMPUS_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { weekday: get('weekday').toLowerCase().slice(0, 3), minute: Number(get('hour')) * 60 + Number(get('minute')), today: campusToday(at) };
}
const ymd = (d: string | Date) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);
const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

export function dashboardRoutes(ctx: ServiceContext) {
  const { app, sql, call } = ctx;

  app.get('/dashboard', { preHandler: ctx.requirePermission('dashboard.read') }, async (req) => {
    const f = ctx.parse(filterSchema, req.query);
    const today = campusToday();
    const from = f.from ?? addDays(today, -27);
    const to = f.to ?? today;
    if (from > to) throw badRequest('end_before_start', 'The end date is before the start date.');
    if (datesBetween(from, to).length > 92) throw badRequest('range_too_long', 'Choose at most 92 days.');

    const [allSpaces, buildings, staff, sessions, bookings, requests, held, lab, areas, tickets] = await Promise.all([
      call<{ items: Space[] }>('campus', '/internal/spaces').then((r) => r.items),
      call<{ items: Building[] }>('campus', '/internal/buildings').then((r) => r.items),
      call<{ items: Staff[] }>('user', '/internal/users/lookup', { body: { roles: ['instructor', 'teaching_assistant'] } }).then((r) => r.items),
      sql`select id, course_id, instructor_id, room_id, weekday, start_min, end_min from sessions` as unknown as Promise<(SessionRow & { instructorId: string })[]>,
      sql`select b.id, b.room_id, b.course_id, b.on_date, b.start_min, b.end_min, r.expected_size, r.requester_id
          from bookings b join room_requests r on r.id = b.request_id
          where b.on_date between ${from}::date and ${to}::date or b.on_date = ${today}::date` as unknown as Promise<(BookingRow & { requesterId: string })[]>,
      sql`select id, requester_id, requester_role, status, priority, room_kind, created_at, current_room_id, requested_room_id, assigned_room_id, preferred_building_id
          from room_requests` as unknown as Promise<RequestRow[]>,
      call<{ items: History[] }>('attendance', '/internal/occurrence-history', { body: { from, to }, timeoutMs: 20000 }).then((r) =>
        r.items.map((h) => ({ ...h, heldOn: ymd(h.heldOn) })),
      ),
      call<{ attempts: Attempts[]; incidents: Incident[] }>('campus', '/internal/lab-access/stats', { body: { from, to } }),
      // Live shared-area counts are best effort: the dashboard still loads if the occupancy service is down.
      call<{ items: Area[] }>('occupancy', '/internal/current').then((r) => r.items, () => null),
      call<{ items: Ticket[] }>('campus', '/internal/maintenance/stats', { body: { from, to } }).then((r) => r.items),
    ]);

    /* ---------- which rooms, people and records the filters keep ---------- */
    const bldDept = new Map(buildings.map((b) => [b.id, b.departmentId]));
    const teaching = allSpaces.filter((s) => s.kind === 'classroom' || s.kind === 'laboratory');
    const rooms = teaching.filter(
      (s) =>
        (!f.buildingId || s.buildingId === f.buildingId) &&
        (!f.departmentId || s.effectiveDepartmentId === f.departmentId) &&
        (!f.roomKind || s.kind === f.roomKind) &&
        (!f.labId || s.id === f.labId),
    );
    const roomIds = new Set(rooms.map((r) => r.id));
    const roomFiltered = !!(f.buildingId || f.departmentId || f.roomKind || f.labId);
    const shownBuildings = buildings.filter(
      (b) => (!f.buildingId || b.id === f.buildingId) && (!f.departmentId || b.departmentId === f.departmentId || rooms.some((r) => r.buildingId === b.id)),
    );
    const people = staff.filter((p) => (!f.departmentId || p.departmentId === f.departmentId) && (!f.instructorId || p.id === f.instructorId));
    const personIds = new Set(people.map((p) => p.id));
    const personFiltered = !!(f.departmentId || f.instructorId);

    const mySessions = sessions.filter((s) => roomIds.has(s.roomId) && (!f.instructorId || s.instructorId === f.instructorId));
    const periodBookings = bookings.filter((b) => ymd(b.onDate) >= from && ymd(b.onDate) <= to);
    const myBookings = periodBookings.filter((b) => roomIds.has(b.roomId) && (!f.instructorId || b.requesterId === f.instructorId));
    const sessionIds = new Set(mySessions.map((s) => s.id));
    const myHeld = held.filter((h) => roomIds.has(h.roomId) && (!f.instructorId || sessionIds.has(h.sessionId)));

    /* ---------- rooms right now (room filters only) ---------- */
    const now = campusNow();
    const off = await cancelledDates(sql, now.today, now.today);
    const busyNow = new Set([
      ...sessions.filter((s) => s.weekday === now.weekday && !off.has(`${s.id}|${now.today}`) && s.startMin <= now.minute && now.minute < s.endMin).map((s) => s.roomId),
      ...bookings.filter((b) => ymd(b.onDate) === now.today && b.startMin <= now.minute && now.minute < b.endMin).map((b) => b.roomId),
    ]);
    const stateOf = (r: Space) => (r.status !== 'available' ? 'unavailable' : busyNow.has(r.id) ? 'occupied' : 'available');
    const count = (pred: (r: Space) => boolean) => rooms.filter(pred).length;

    /* ---------- utilisation over the period (room and instructor filters) ---------- */
    const use = roomUse({ rooms, sessions: mySessions, bookings: myBookings, held: myHeld, from, to, cancelled: await cancelledDates(sql, from, to) });
    const usable = use.filter((u) => u.status === 'available');

    /* ---------- requests created in the period ---------- */
    const inPeriod = (d: Date) => {
      const day = campusToday(d);
      return day >= from && day <= to;
    };
    const touchesRooms = (r: RequestRow) =>
      !roomFiltered ||
      [r.currentRoomId, r.requestedRoomId, r.assignedRoomId].some((id) => id && roomIds.has(id)) ||
      (!!f.roomKind && r.roomKind === f.roomKind && !f.buildingId && !f.departmentId && !f.labId) ||
      (!!f.buildingId && r.preferredBuildingId === f.buildingId);
    const myRequests = requests.filter((r) => inPeriod(r.createdAt) && touchesRooms(r) && (!personFiltered || personIds.has(r.requesterId)));
    const open = (r: RequestRow) => r.status === 'pending' || r.status === 'alternative_offered';
    // Pending is a current state: every open request, whenever it was made.
    const openNow = requests.filter((r) => open(r) && touchesRooms(r) && (!personFiltered || personIds.has(r.requesterId)));

    /* ---------- lab access (lab and people filters) ---------- */
    const labs = rooms.filter((r) => r.kind === 'laboratory');
    const labIds = new Set(labs.map((l) => l.id));
    const attempts = lab.attempts.filter((a) => labIds.has(a.spaceId) && (!personFiltered || personIds.has(a.userId)));
    const denied = attempts.filter((a) => a.decision === 'denied');
    const incidents = lab.incidents.filter((i) => labIds.has(i.spaceId) && (!personFiltered || personIds.has(i.userId)));
    const openIncidents = incidents.filter((i) => i.status !== 'resolved');
    const sum = (xs: { n: number }[]) => xs.reduce((a, x) => a + x.n, 0);

    /* ---------- series per day for the charts ---------- */
    const days = datesBetween(from, to);
    const perDay = (pick: (d: string) => number) => days.map((d) => ({ date: d, value: pick(d) }));

    /* ---------- people ---------- */
    const sessionOwner = new Map(sessions.map((s) => [s.id, s.instructorId]));
    const activity = people
      .map((p) => {
        const mine = attempts.filter((a) => a.userId === p.id);
        return {
          userId: p.id, fullName: p.fullName, fullNameAr: p.fullNameAr, role: p.role, departmentId: p.departmentId,
          requests: myRequests.filter((r) => r.requesterId === p.id).length,
          classesHeld: myHeld.filter((h) => sessionOwner.get(h.sessionId) === p.id).length,
          labEntries: sum(mine.filter((a) => a.decision === 'allowed')),
          labDenied: sum(mine.filter((a) => a.decision === 'denied')),
        };
      })
      .map((a) => ({ ...a, total: a.requests + a.classesHeld + a.labEntries + a.labDenied }))
      .sort((a, b) => b.total - a.total || a.fullName.localeCompare(b.fullName));

    /* ---------- buildings ---------- */
    const liveAreas = areas ?? [];
    const perBuilding = shownBuildings.map((b) => {
      const u = usable.filter((x) => x.buildingId === b.id);
      const shared = liveAreas.filter((a) => a.buildingId === b.id);
      const counted = shared.filter((a) => a.count !== null);
      return {
        buildingId: b.id, code: b.code, name: b.name, nameAr: b.nameAr, departmentId: b.departmentId ?? null,
        classrooms: rooms.filter((r) => r.buildingId === b.id && r.kind === 'classroom').length,
        laboratories: rooms.filter((r) => r.buildingId === b.id && r.kind === 'laboratory').length,
        occupiedNow: rooms.filter((r) => r.buildingId === b.id && stateOf(r) === 'occupied').length,
        timePercent: mean(u.map((x) => x.timePercent)),
        seatFillPercent: mean(u.filter((x) => x.seatFillPercent !== null).map((x) => x.seatFillPercent!)),
        sharedPeopleNow: counted.length ? counted.reduce((a, x) => a + x.count!, 0) : null,
        sharedCapacity: counted.length ? counted.reduce((a, x) => a + x.capacity, 0) : null,
      };
    });

    const sharedShown = liveAreas.filter((a) => (!f.buildingId || a.buildingId === f.buildingId) && (!f.departmentId || bldDept.get(a.buildingId) === f.departmentId));
    const sharedCounted = sharedShown.filter((a) => a.count !== null);

    return {
      filters: { ...f, from, to },
      generatedAt: new Date().toISOString(),
      campus: {
        buildings: shownBuildings.length,
        classrooms: count((r) => r.kind === 'classroom'),
        laboratories: count((r) => r.kind === 'laboratory'),
        available: count((r) => stateOf(r) === 'available'),
        occupied: count((r) => stateOf(r) === 'occupied'),
        unavailable: count((r) => stateOf(r) === 'unavailable'),
      },
      utilisation: {
        timePercent: mean(usable.map((u) => u.timePercent)),
        seatFillPercent: mean(usable.filter((u) => u.seatFillPercent !== null).map((u) => u.seatFillPercent!)),
        classesHeld: myHeld.length,
        underused: usable.filter((u) => u.underused).length,
        crowded: usable.filter((u) => u.crowded).length,
      },
      sharedNow:
        areas === null
          ? null
          : {
              areas: sharedShown.length,
              counted: sharedCounted.length,
              people: sharedCounted.reduce((a, x) => a + x.count!, 0),
              capacity: sharedCounted.reduce((a, x) => a + x.capacity, 0),
              percent: pct(sharedCounted.reduce((a, x) => a + x.count!, 0), sharedCounted.reduce((a, x) => a + x.capacity, 0)),
            },
      labs: labs.map((l) => ({
        roomId: l.id, name: l.name, nameAr: l.nameAr, building: l.buildingCode, restricted: l.restricted, capacity: l.capacity,
        state: stateOf(l),
        deniedInPeriod: sum(denied.filter((a) => a.spaceId === l.id)),
        entriesInPeriod: sum(attempts.filter((a) => a.spaceId === l.id && a.decision === 'allowed')),
        openIncidents: openIncidents.filter((i) => i.spaceId === l.id).length,
      })),
      requests: {
        open: openNow.length,
        urgentOpen: openNow.filter((r) => r.priority >= 60).length,
        created: myRequests.length,
        approved: myRequests.filter((r) => r.status === 'approved').length,
        rejected: myRequests.filter((r) => r.status === 'rejected').length,
        cancelled: myRequests.filter((r) => r.status === 'cancelled').length,
        perDay: perDay((d) => myRequests.filter((r) => campusToday(r.createdAt) === d).length),
      },
      access: {
        attempts: sum(attempts),
        denied: sum(denied),
        openIncidents: openIncidents.length,
        bySeverity: {
          high: openIncidents.filter((i) => i.severity === 'high').length,
          medium: openIncidents.filter((i) => i.severity === 'medium').length,
          low: openIncidents.filter((i) => i.severity === 'low').length,
        },
        deniedPerDay: perDay((d) => sum(denied.filter((a) => a.day === d))),
      },
      maintenance: (() => {
        // Tickets follow the room filters only (any kind of room can have a fault); open ones count whenever they were reported.
        const placeOk = (id: string) => {
          const sp = allSpaces.find((x) => x.id === id);
          return !!sp && (!f.buildingId || sp.buildingId === f.buildingId) && (!f.departmentId || sp.effectiveDepartmentId === f.departmentId) &&
            (!f.roomKind || sp.kind === f.roomKind) && (!f.labId || sp.id === f.labId);
        };
        const mine = tickets.filter((t) => placeOk(t.spaceId));
        const fixed = (t: Ticket) => t.status === 'resolved' || t.status === 'closed';
        const open = mine.filter((t) => !fixed(t));
        const reported = mine.filter((t) => { const d = campusToday(new Date(t.createdAt)); return d >= from && d <= to; });
        return {
          open: open.length,
          inProgress: open.filter((t) => t.status === 'in_progress').length,
          overdue: open.filter((t) => t.dueAt && new Date(t.dueAt) < new Date()).length,
          byPriority: { emergency: open.filter((t) => t.priority === 'emergency').length, high: open.filter((t) => t.priority === 'high').length, medium: open.filter((t) => t.priority === 'medium').length, low: open.filter((t) => t.priority === 'low').length },
          reported: reported.length,
          resolved: reported.filter(fixed).length,
        };
      })(),
      buildings: perBuilding,
      activity: activity.slice(0, 25),
      rooms: use.map((u) => ({ ...u, state: stateOf(rooms.find((r) => r.id === u.roomId)!) })),
    };
  });

  /* Filter choices for the dashboard: rooms and teaching staff (names only). */
  app.get('/dashboard/options', { preHandler: ctx.requirePermission('dashboard.read') }, async () => {
    const [spaces, buildings, staff] = await Promise.all([
      call<{ items: Space[] }>('campus', '/internal/spaces').then((r) => r.items),
      call<{ items: Building[] }>('campus', '/internal/buildings').then((r) => r.items),
      call<{ items: Staff[] }>('user', '/internal/users/lookup', { body: { roles: ['instructor', 'teaching_assistant'] } }).then((r) => r.items),
    ]);
    return {
      buildings: buildings.map((b) => ({ id: b.id, code: b.code, name: b.name, nameAr: b.nameAr })),
      labs: spaces.filter((s) => s.kind === 'laboratory').map((s) => ({ id: s.id, name: s.name, nameAr: s.nameAr, building: s.buildingCode })),
      staff: staff
        .map((p) => ({ id: p.id, fullName: p.fullName, fullNameAr: p.fullNameAr, role: p.role }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    };
  });
}

