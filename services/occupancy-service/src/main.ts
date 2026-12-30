import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { simulateExternals, areaStatus, COUNT_INTERVAL_SECONDS, OFFLINE_ALERT_MINUTES, OFFLINE_UNAVAILABLE_MINUTES } from '@modaragna/contracts';
import { conflict, createOutbox, createService, every, HttpError, loadConfig, notify, start, type ServiceContext } from '@modaragna/service-kit';
import { countPeople, type Frame } from './counter.js';
import { createWatch } from './watch.js';

const here = path.dirname(fileURLToPath(import.meta.url));

type Camera = { id: string; label: string; purpose: 'occupancy' | 'attendance'; active: boolean; spaceId: string; spaceName: string; spaceNameAr?: string | null; spaceKind: string; capacity: number; buildingId: string };
type Space = { id: string; name: string; nameAr: string | null; kind: string; areaType: string | null; capacity: number; buildingId: string; buildingCode: string; buildingName: string; floor: number; hasOccupancyCamera: boolean };

export async function buildApp(opts: { jobs?: boolean } = {}) {
  const config = loadConfig(4003);
  const ctx = await createService({
    name: 'occupancy',
    schema: 'occupancy',
    config,
    migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(here, '../migrations'),
  });
  const { app, sql, call } = ctx;
  const outbox = createOutbox(ctx, opts);
  const watch = createWatch(ctx, outbox);

  /* ---------- FR 4.1, 4.3, 4.7: count every 60 s, discard frames, never in teaching rooms ---------- */
  async function countCycle(now = new Date()) {
    const { items: cameras } = await call<{ items: Camera[] }>('campus', '/internal/cameras');
    if (!simulateExternals()) return liveCycle(cameras, now);
    const perArea = new Map<string, number>();
    for (const cam of cameras.filter((c) => c.active)) {
      try {
        let frame: Frame | null = await call<Frame>('externals', `/internal/cameras/${cam.id}/frame`, { timeoutMs: 4000 });
        await sql`
          insert into camera_health (camera_id, area_id, purpose, online, last_seen_at, offline_since, last_error, alerted_at, checked_at)
          values (${cam.id}, ${cam.spaceId}, ${cam.purpose}, true, now(), null, null, null, now())
          on conflict (camera_id) do update set online = true, last_seen_at = now(), offline_since = null, last_error = null,
            alerted_at = null, checked_at = now(), area_id = excluded.area_id, purpose = excluded.purpose`;
        if (cam.purpose === 'occupancy' && cam.spaceKind === 'shared_area') {
          perArea.set(cam.spaceId, (perArea.get(cam.spaceId) ?? 0) + countPeople(frame));
        }
        frame = null; // FR 4.3: the frame is discarded right after counting.
      } catch (err) {
        await sql`
          insert into camera_health (camera_id, area_id, purpose, online, offline_since, last_error, checked_at)
          values (${cam.id}, ${cam.spaceId}, ${cam.purpose}, false, now(), ${(err as Error).message.slice(0, 200)}, now())
          on conflict (camera_id) do update set online = false, offline_since = coalesce(camera_health.offline_since, now()),
            last_error = excluded.last_error, checked_at = now(), area_id = excluded.area_id, purpose = excluded.purpose`;
      }
    }
    const minute = new Date(Math.floor(now.getTime() / 60000) * 60000);
    for (const [areaId, people] of perArea)
      await sql`insert into counts (area_id, counted_at, people) values (${areaId}, ${minute}, ${people}) on conflict do nothing`;
    // Forget cameras that were removed from the registry.
    const ids = cameras.map((c) => c.id);
    await sql`delete from camera_health where ${ids.length ? sql`camera_id not in ${sql(ids)}` : sql`true`}`;
  }

  /**
   * Live installations: counters push their number (POST /counters/report). Every minute the areas whose
   * active counters have all reported recently get one count. An area with a silent counter gets none,
   * because a partial sum would look like a real, lower number.
   */
  async function liveCycle(all: Camera[], now: Date) {
    const cameras = all.filter((c) => c.active && c.purpose === 'occupancy' && c.spaceKind === 'shared_area');
    const ids = cameras.map((c) => c.id);
    await sql`delete from camera_health where ${ids.length ? sql`camera_id not in ${sql(ids)}` : sql`true`}`;
    await sql`delete from counter_reports where ${ids.length ? sql`camera_id not in ${sql(ids)}` : sql`true`}`;
    if (!ids.length) return;
    const reports = new Map((await sql`select camera_id, people, reported_at from counter_reports`).map((r) => [String(r.cameraId), r]));
    const fresh = (id: string) => {
      const r = reports.get(id);
      return !!r && now.getTime() - (r.reportedAt as Date).getTime() < OFFLINE_UNAVAILABLE_MINUTES * 60_000;
    };
    const areas = new Map<string, Camera[]>();
    for (const cam of cameras) {
      areas.set(cam.spaceId, [...(areas.get(cam.spaceId) ?? []), cam]);
      const last = (reports.get(cam.id)?.reportedAt as Date | undefined) ?? null;
      const online = fresh(cam.id);
      await sql`
        insert into camera_health (camera_id, area_id, purpose, online, last_seen_at, offline_since, last_error, checked_at)
        values (${cam.id}, ${cam.spaceId}, ${cam.purpose}, ${online}, ${last}, ${online ? null : (last ?? now)}, ${online ? null : 'no report'}, now())
        on conflict (camera_id) do update set online = excluded.online, last_seen_at = excluded.last_seen_at, area_id = excluded.area_id,
          offline_since = case when excluded.online then null else coalesce(camera_health.offline_since, excluded.offline_since) end,
          alerted_at = case when excluded.online then null else camera_health.alerted_at end, last_error = excluded.last_error, checked_at = now()`;
    }
    const minute = new Date(Math.floor(now.getTime() / 60000) * 60000);
    for (const [areaId, cams] of areas) {
      if (!cams.every((c) => fresh(c.id))) continue;
      const people = cams.reduce((n, c) => n + Number(reports.get(c.id)!.people), 0);
      await sql`insert into counts (area_id, counted_at, people) values (${areaId}, ${minute}, ${people}) on conflict do nothing`;
    }
  }

  /* A people counter reports how many people it sees now. It signs in with its own key, not as a person. */
  app.post('/counters/report', async (req) => {
    if (simulateExternals()) throw conflict('counters_simulated', 'Camera feeds are simulated in this installation.');
    const key = /^Bearer (mdk_\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!key) throw new HttpError(401, 'unauthenticated', 'Send the counter key in the Authorization header: Bearer mdk_...');
    const { camera } = await call<{ camera: { id: string } | null }>('campus', '/internal/cameras/verify-key', { body: { key } });
    if (!camera) throw new HttpError(401, 'unauthenticated', 'This counter key is not valid, or the counter is disabled.');
    // Strict: a device that tries to send images or anything else is refused, not quietly trimmed.
    const { people } = ctx.parse(z.strictObject({ people: z.number().int().min(0).max(20_000) }), req.body);
    await sql`
      insert into counter_reports (camera_id, people, reported_at) values (${camera.id}, ${people}, now())
      on conflict (camera_id) do update set people = excluded.people, reported_at = excluded.reported_at`;
    return { ok: true };
  });

  /* FR 4.6: alert IT administrators once per outage longer than 10 minutes. */
  async function offlineAlerts() {
    const due = await sql`
      update camera_health set alerted_at = now()
      where not online and alerted_at is null and offline_since < now() - make_interval(mins => ${OFFLINE_ALERT_MINUTES})
      returning camera_id, area_id, purpose, offline_since`;
    // Every camera that is past the limit now, and through what is missing here, those that came back.
    const off = await sql`select camera_id, offline_since from camera_health where not online and alerted_at is not null`;
    const [open] = await sql`select 1 from watch_state where type = 'occupancy.sensor_offline' limit 1`;
    if (!due.length && !off.length && !open) return;
    const { items: cameras } = await call<{ items: Camera[] }>('campus', '/internal/cameras');
    await watch.cameras(off.map((o) => {
      const cam = cameras.find((c) => c.id === o.cameraId);
      return { cameraId: String(o.cameraId), label: cam?.label ?? String(o.cameraId), area: cam?.spaceName ?? '', areaAr: cam?.spaceNameAr ?? cam?.spaceName ?? '', spaceId: cam?.spaceId ?? null, buildingId: cam?.buildingId ?? null, minutes: OFFLINE_ALERT_MINUTES };
    }));
    for (const d of due) {
      const cam = cameras.find((c) => c.id === d.cameraId);
      await notify(call, {
        roles: ['it_administrator'],
        type: 'camera_offline',
        titleKey: 'camera_offline.title',
        bodyKey: 'camera_offline.body',
        params: { camera: cam?.label ?? String(d.cameraId), area: cam?.spaceName ?? '', areaAr: cam?.spaceNameAr ?? cam?.spaceName ?? '', minutes: OFFLINE_ALERT_MINUTES },
        link: '/campus/cameras',
        dedupeKey: `camera_offline:${d.cameraId}:${(d.offlineSince as Date).toISOString()}`,
      }).catch((err) => app.log.error({ err }, 'camera alert failed'));
    }
  }

  /**
   * Current counts with the FR 4.5 rule: unavailable when every camera of the area has been offline over 3 minutes.
   * In a live installation one silent counter is enough: the area gets no new counts then (see liveCycle), so its
   * last number would stay on screen as if it were current.
   */
  async function currentAreas() {
    const { items: spaces } = await call<{ items: Space[] }>('campus', '/internal/spaces');
    const shared = spaces.filter((s) => s.kind === 'shared_area');
    if (!shared.length) return [];
    const ids = shared.map((s) => s.id);
    const latest = await sql`
      select distinct on (area_id) area_id, counted_at, people from counts
      where area_id in ${sql(ids)} and counted_at > now() - interval '15 minutes'
      order by area_id, counted_at desc`;
    const health = await sql`select area_id, bool_or(online) as any_online, bool_and(online) as all_online, min(offline_since) as offline_since, count(*)::int as cameras
      from camera_health where purpose = 'occupancy' and area_id in ${sql(ids)} group by area_id`;
    const byArea = new Map(latest.map((l) => [String(l.areaId), l]));
    const hByArea = new Map(health.map((h) => [String(h.areaId), h]));
    const cutoff = Date.now() - OFFLINE_UNAVAILABLE_MINUTES * 60_000;
    return shared.map((s) => {
      const l = byArea.get(s.id);
      const h = hByArea.get(s.id);
      let count: number | null = l ? Number(l.people) : null;
      let reason: string | null = null;
      if (!s.hasOccupancyCamera) {
        count = null;
        reason = 'no_camera';
      } else if (h && !(simulateExternals() ? h.anyOnline : h.allOnline) && h.offlineSince && (h.offlineSince as Date).getTime() < cutoff) {
        count = null;
        reason = 'camera_offline';
      } else if (!l) {
        reason = 'no_recent_count';
      }
      return {
        areaId: s.id,
        name: s.name,
        nameAr: s.nameAr,
        areaType: s.areaType,
        floor: s.floor,
        buildingId: s.buildingId,
        buildingCode: s.buildingCode,
        capacity: s.capacity,
        count,
        countedAt: count === null ? null : (l?.countedAt ?? null),
        status: areaStatus(count, s.capacity),
        unavailableReason: count === null ? reason : null,
      };
    });
  }

  const watchAreas = async () => watch.areas(await currentAreas());

  const readGuard = { preHandler: ctx.requirePermission('occupancy.read') };
  const range = z.object({
    from: z.iso.datetime({ offset: true }).or(z.iso.date()),
    to: z.iso.datetime({ offset: true }).or(z.iso.date()),
    bucket: z.enum(['5m', '15m', '1h', '1d']).optional(),
  });
  const bucketFor = (from: Date, to: Date, b?: string) => {
    if (b) return b;
    const hours = (to.getTime() - from.getTime()) / 3_600_000;
    return hours <= 6 ? '5m' : hours <= 48 ? '15m' : hours <= 24 * 14 ? '1h' : '1d';
  };
  const interval = (b: string) => ({ '5m': '5 minutes', '15m': '15 minutes', '1h': '1 hour', '1d': '1 day' })[b]!;

  async function series(areaIds: string[], from: Date, to: Date, bucket: string) {
    if (!areaIds.length) return [];
    return sql`
      select area_id, date_bin(${interval(bucket)}::interval, counted_at, timestamptz '2020-01-04') as t,
             round(avg(people))::int as avg, max(people)::int as max
      from counts where area_id in ${sql(areaIds)} and counted_at >= ${from} and counted_at < ${to}
      group by 1, 2 order by 2`;
  }

  app.get('/areas/current', readGuard, async () => ({ items: await currentAreas(), generatedAt: new Date().toISOString() }));

  /* FR 5.4: history of a shared area or a building for a chosen range. */
  app.get<{ Params: { id: string } }>('/areas/:id/history', readGuard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const q = ctx.parse(range, req.query);
    const from = new Date(q.from);
    const to = new Date(q.to.length === 10 ? new Date(new Date(q.to).getTime() + 86_400_000) : q.to);
    const bucket = bucketFor(from, to, q.bucket);
    const rows = await series([id], from, to, bucket);
    return { bucket, points: rows.map((r) => ({ t: r.t, avg: r.avg, max: r.max })) };
  });

  app.get<{ Params: { id: string } }>('/buildings/:id/history', readGuard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const q = ctx.parse(range, req.query);
    const from = new Date(q.from);
    const to = new Date(q.to.length === 10 ? new Date(new Date(q.to).getTime() + 86_400_000) : q.to);
    const bucket = bucketFor(from, to, q.bucket);
    const { items: spaces } = await call<{ items: Space[] }>('campus', '/internal/spaces');
    const areaIds = spaces.filter((s) => s.buildingId === id && s.kind === 'shared_area').map((s) => s.id);
    const rows = await series(areaIds, from, to, bucket);
    // Building occupancy = sum of its shared areas per time bucket.
    const byT = new Map<string, { t: Date; avg: number; max: number }>();
    for (const r of rows) {
      const k = (r.t as Date).toISOString();
      const p = byT.get(k) ?? { t: r.t as Date, avg: 0, max: 0 };
      p.avg += Number(r.avg);
      p.max += Number(r.max);
      byT.set(k, p);
    }
    return { bucket, capacity: spaces.filter((s) => areaIds.includes(s.id)).reduce((a, s) => a + s.capacity, 0), points: [...byT.values()] };
  });

  internal(ctx, { currentAreas, series });

  if (opts.jobs !== false) {
    every(sql, 'occupancy.count', COUNT_INTERVAL_SECONDS, () => countCycle(), app.log);
    every(sql, 'occupancy.offline-alerts', 60, offlineAlerts, app.log, false);
    every(sql, 'occupancy.watch', 60, watchAreas, app.log, false);
  }
  return Object.assign(ctx, { countCycle, offlineAlerts, currentAreas, watchAreas, outbox });
}

function internal(
  ctx: ServiceContext,
  fns: { currentAreas: () => Promise<unknown[]>; series: (ids: string[], from: Date, to: Date, bucket: string) => Promise<unknown> },
) {
  const { app, sql } = ctx;
  const svc = { preHandler: ctx.requireService };
  app.get('/internal/current', svc, async () => ({ items: await fns.currentAreas() }));
  app.post('/internal/series', svc, async (req) => {
    const b = ctx.parse(
      z.object({ areaIds: z.array(z.uuid()).max(500), from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }), bucket: z.enum(['5m', '15m', '1h', '1d']) }),
      req.body,
    );
    return { items: await fns.series(b.areaIds, new Date(b.from), new Date(b.to), b.bucket) };
  });
  app.post('/internal/history-days', svc, async (req) => {
    const { areaIds } = ctx.parse(z.object({ areaIds: z.array(z.uuid()).max(500) }), req.body);
    if (!areaIds.length) return { items: [] };
    return {
      items: await sql`select area_id, extract(epoch from (now() - min(counted_at))) / 86400 as days from counts where area_id in ${sql(areaIds)} group by area_id`,
    };
  });
  /* People counters: simulated, connected and reporting, connected but silent, or not set up. */
  app.get('/internal/integrations', svc, async () => {
    if (simulateExternals()) return { items: [{ key: 'people_counters', state: 'simulated' }] };
    const [c] = await sql`select count(*)::int as n, count(*) filter (where online)::int as online from camera_health where purpose = 'occupancy'`;
    const n = c!.n as number;
    return { items: [{ key: 'people_counters', state: !n ? 'not_configured' : (c!.online as number) ? 'connected' : 'unavailable', detail: { devices: n, online: c!.online as number } }] };
  });
  app.get('/internal/camera-health', svc, async () => ({
    items: await sql`select camera_id, area_id, purpose, online, last_seen_at, offline_since, last_error, alerted_at from camera_health`,
  }));
  app.get<{ Params: { id: string } }>('/internal/areas/:id/history-size', svc, async (req) => {
    const [r] = await sql`select count(*)::int as records from counts where area_id = ${ctx.parse(z.uuid(), req.params.id)}`;
    return { records: r!.records };
  });
  /* For the privacy report (FR 13.4): the exact columns held in occupancy data. */
  app.get('/internal/privacy', svc, async () => {
    const [c] = await sql`select counts_columns() as columns`;
    const tables = await sql`select table_name, array_agg(column_name::text order by ordinal_position) as columns
      from information_schema.columns where table_schema = current_schema() group by table_name order by table_name`;
    return { countsColumns: c!.columns, tables, storesImages: false };
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) await start(await buildApp());
