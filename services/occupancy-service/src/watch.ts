/**
 * Reports crowding, unusual counts and silent cameras to the Smart Alarm. All three are counting rules:
 *
 *  - over the limit: people ÷ capacity. Reported from 85% on, again at every further 5 points, and as over
 *    below 85%. Which share is medium, high or critical is a setting of the alarm rule, not of this service.
 *  - unusual: more people than the mean plus 3 standard deviations of the same weekday and hour over the
 *    last 8 weeks. Needs 4 such weeks and at least 20 people, otherwise there is no verdict.
 *  - camera offline: no picture (or no report) for longer than the offline limit.
 */
import { simulateExternals, type DomainEventInput } from '@modaragna/contracts';
import type { Outbox, ServiceContext } from '@modaragna/service-kit';

export const REPORT_FROM_PERCENT = 85;
export const STEP_PERCENT = 5;
export const MIN_WEEKS = 4;
export const MIN_PEOPLE = 20;

export type Area = { areaId: string; name: string; nameAr: string | null; buildingId: string; buildingCode: string; capacity: number; count: number | null };
type Type = 'occupancy.over_threshold' | 'occupancy.unusual' | 'occupancy.sensor_offline';
type Now = Map<string, { fingerprint: string; event: Omit<DomainEventInput, 'type' | 'key'> }>;

/** Mean and limit of the counts seen at this weekday and hour; null when there is too little to judge. */
export function unusualLimit(samples: number[]): { mean: number; limit: number } | null {
  if (samples.length < MIN_WEEKS) return null;
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const sd = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / samples.length);
  // A perfectly regular hour has no spread; allow at least 10% so one extra person is not "unusual".
  return { mean: Math.round(mean), limit: Math.round(mean + 3 * Math.max(sd, mean * 0.1)) };
}

export function createWatch(ctx: ServiceContext, outbox: Outbox) {
  const { sql } = ctx;
  const tz = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
  const placeOf = (a: Area) => ({ spaceId: a.areaId, buildingId: a.buildingId, place: `${a.buildingCode} ${a.name}`, placeAr: `${a.buildingCode} ${a.nameAr ?? a.name}`, simulated: simulateExternals() });
  const names = (a: Area) => ({ area: a.name, areaAr: a.nameAr ?? a.name });

  /** `silent`: keys with no number now. What was reported about them stays as it is, neither repeated nor cleared. */
  async function sync(type: Type, now: Now, silent = new Set<string>()) {
    const n = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${`watch:${type}`}))`;
      const before = new Map((await tx`select key, fingerprint from watch_state where type = ${type}`).map((r) => [r.key as string, r.fingerprint as string]));
      let n = 0;
      for (const [key, x] of now) {
        if (before.get(key) === x.fingerprint) continue;
        await tx`insert into watch_state (type, key, fingerprint) values (${type}, ${key}, ${x.fingerprint}) on conflict (type, key) do update set fingerprint = excluded.fingerprint`;
        await outbox.emit(tx, { ...x.event, type, key });
        n++;
      }
      for (const key of before.keys()) {
        if (now.has(key) || silent.has(key)) continue;
        await tx`delete from watch_state where type = ${type} and key = ${key}`;
        await outbox.emit(tx, { type, key, phase: 'cleared' });
        n++;
      }
      return n;
    });
    if (n) outbox.kick();
    return n;
  }

  async function areas(list: Area[]) {
    const silent = new Set(list.filter((a) => a.count === null).map((a) => a.areaId));
    const crowded: Now = new Map();
    for (const a of list) {
      if (a.count === null || !a.capacity) continue;
      const percent = Math.round((a.count / a.capacity) * 100);
      if (percent < REPORT_FROM_PERCENT) continue;
      crowded.set(a.areaId, {
        fingerprint: String(Math.floor(percent / STEP_PERCENT)),
        event: { value: percent, params: { ...names(a), people: a.count, capacity: a.capacity }, ...placeOf(a), link: `/twin?area=${a.areaId}` },
      });
    }
    await sync('occupancy.over_threshold', crowded, silent);

    // One sample per past week: the average of that hour on the same weekday.
    const past = await sql`
      select area_id, (counted_at at time zone ${tz})::date as day, avg(people)::float as people from counts
      where counted_at > now() - interval '57 days' and counted_at < now() - interval '1 day'
        and extract(dow from counted_at at time zone ${tz}) = extract(dow from now() at time zone ${tz})
        and extract(hour from counted_at at time zone ${tz}) = extract(hour from now() at time zone ${tz})
      group by 1, 2`;
    const samples = new Map<string, number[]>();
    for (const r of past) samples.set(String(r.areaId), [...(samples.get(String(r.areaId)) ?? []), r.people as number]);
    const odd: Now = new Map();
    for (const a of list) {
      const lim = a.count !== null && a.count >= MIN_PEOPLE ? unusualLimit(samples.get(a.areaId) ?? []) : null;
      if (!lim || a.count! <= lim.limit) continue;
      odd.set(a.areaId, { fingerprint: 'on', event: { params: { ...names(a), people: a.count!, mean: lim.mean, limit: lim.limit }, ...placeOf(a), link: `/twin?area=${a.areaId}` } });
    }
    await sync('occupancy.unusual', odd, silent);
  }

  async function cameras(offline: { cameraId: string; label: string; area: string; areaAr?: string; spaceId: string | null; buildingId: string | null; minutes: number }[]) {
    await sync(
      'occupancy.sensor_offline',
      new Map(offline.map((c) => [c.cameraId, {
        fingerprint: 'off',
        event: {
          params: { camera: c.label, area: c.area, areaAr: c.areaAr ?? c.area, minutes: c.minutes }, spaceId: c.spaceId, buildingId: c.buildingId, place: c.area || null, placeAr: c.areaAr || null, link: '/campus/cameras', simulated: simulateExternals(),
          // The camera notice already told IT.
          informed: ['it_administrator'],
        },
      }])),
    );
  }
  return { areas, cameras };
}
