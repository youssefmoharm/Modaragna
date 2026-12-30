/**
 * Smart alerts (smart campus phase 6): unusual patterns, each a counting rule with its threshold
 * stated in the response. Timetable-side rules are here; laboratory and maintenance rules come
 * from the campus service.
 *
 *  - booking conflicts: a room the database refused 3 or more times in 7 days;
 *  - over capacity: a class whose headcount exceeded its room's seats in the last 14 days.
 */
import { REPEAT_FAULT_COUNT, REPEAT_FAULT_DAYS } from '@modaragna/contracts';
import { type ServiceContext } from '@modaragna/service-kit';
import { addDays } from './forecast.js';
import type { History, Space } from './insights.js';
import { campusToday } from './requests.js';
import { CONFLICT_ALERT_COUNT } from './schedule.js';


type CampusPatterns = {
  labUsage: { spaceId: string; count: number; mean: number; limit: number }[];
  repeatViolators: { userId: string; count: number }[];
  repeatFaults: { spaceId: string; equipmentId: string | null; equipmentName: string | null; equipmentNameAr: string | null; category?: string | null; count: number }[];
};

export function patternRoutes(ctx: ServiceContext) {
  const { app, sql, call } = ctx;

  app.get('/patterns', { preHandler: ctx.requirePermission('dashboard.read') }, async () => {
    const today = campusToday();
    const [spaces, conflicts, held, campus] = await Promise.all([
      call<{ items: Space[] }>('campus', '/internal/spaces').then((r) => r.items),
      sql`select room_id, count(*)::int as n from booking_conflicts where occurred_at > now() - interval '7 days'
          group by 1 having count(*) >= ${CONFLICT_ALERT_COUNT} order by 2 desc`,
      call<{ items: History[] }>('attendance', '/internal/occurrence-history', { body: { from: addDays(today, -14), to: today }, timeoutMs: 20000 }).then((r) => r.items),
      call<CampusPatterns>('campus', '/internal/patterns'),
    ]);
    const room = new Map(spaces.map((s) => [s.id, s]));
    const label = (id: string) => {
      const r = room.get(id);
      return r ? { roomId: id, name: r.name, nameAr: r.nameAr, building: r.buildingCode, capacity: r.capacity } : { roomId: id, name: '?', nameAr: null, building: '', capacity: 0 };
    };
    const people = campus.repeatViolators.length
      ? new Map(
          (await call<{ items: { id: string; fullName: string; fullNameAr: string | null; role: string }[] }>('user', '/internal/users/lookup', { body: { ids: campus.repeatViolators.map((v) => v.userId) } })).items.map((p) => [p.id, p]),
        )
      : new Map();
    const over = held
      .filter((h) => {
        const r = room.get(h.roomId);
        return r && h.present > r.capacity;
      })
      .map((h) => ({ ...label(h.roomId), date: typeof h.heldOn === 'string' ? h.heldOn.slice(0, 10) : String(h.heldOn), present: h.present }));
    return {
      rules: { conflictCount: CONFLICT_ALERT_COUNT, conflictDays: 7, overCapacityDays: 14, labUsageSigma: 3, labUsageHistoryDays: 56, violatorIncidents: 3, violatorDays: 30, faultCount: REPEAT_FAULT_COUNT, faultDays: REPEAT_FAULT_DAYS },
      bookingConflicts: conflicts.map((c) => ({ ...label(String(c.roomId)), count: c.n as number })),
      overCapacity: over,
      labUsage: campus.labUsage.map((l) => ({ ...label(l.spaceId), count: l.count, mean: l.mean, limit: l.limit })),
      repeatViolators: campus.repeatViolators.map((v) => ({ userId: v.userId, count: v.count, person: people.get(v.userId) ?? null })),
      repeatFaults: campus.repeatFaults.map((f) => ({ ...label(f.spaceId), equipmentId: f.equipmentId, equipmentName: f.equipmentName, equipmentNameAr: f.equipmentNameAr, category: f.category ?? null, count: f.count })),
    };
  });
}
