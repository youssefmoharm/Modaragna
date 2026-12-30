import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { NOTIFICATION_RETENTION_DAYS, NOTIFICATION_TYPES, NOTIFICATION_TYPES_BY_ROLE } from '@modaragna/contracts';
import { createMailer, createService, every, loadConfig, notFound, start } from '@modaragna/service-kit';
import { createAlarms } from './alarms.js';
import { announcementRoutes } from './announcements.js';
import { createDelivery, notifyBody } from './delivery.js';
import { createMonitor } from './monitor.js';
import { createPush, type PushSend } from './push.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp(opts: { jobs?: boolean; pushSend?: PushSend } = {}) {
  const config = loadConfig(4010);
  const ctx = await createService({
    name: 'notification',
    schema: 'notification',
    config,
    migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(here, '../migrations'),
  });
  const { app, sql } = ctx;
  const mailer = createMailer();

  const push = createPush(ctx, opts.pushSend);
  const delivery = createDelivery(ctx, mailer, push);
  const alarms = createAlarms(ctx, delivery);
  const monitor = createMonitor(ctx, alarms, mailer, push);
  announcementRoutes(ctx, delivery);

  /* INotification.notify: FR 12.1, 12.3, 12.4 */
  app.post('/internal/notify', { preHandler: ctx.requireService }, async (req) => ({ delivered: await delivery.deliver(ctx.parse(notifyBody, req.body)) }));

  const own = { preHandler: ctx.requirePermission('notifications.own') };
  const visible = sql`created_at > now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`;

  /* FR 12.2: list, unread count, mark as read */
  app.get('/', own, async (req) => {
    const me = ctx.user(req);
    const q = ctx.parse(z.object({ filter: z.enum(['all', 'unread']).default('all'), limit: z.coerce.number().int().min(1).max(100).default(30) }), req.query);
    const items = await sql`
      select id, type, title_key, body_key, params, link, severity, quiet, created_at, read_at from notifications
      where user_id = ${me.userId} and ${visible} ${q.filter === 'unread' ? sql`and read_at is null` : sql``}
      order by created_at desc limit ${q.limit}`;
    const [{ unread }] = (await sql`select count(*)::int as unread from notifications where user_id = ${me.userId} and read_at is null and ${visible}`) as unknown as [{ unread: number }];
    return { items, unread };
  });

  app.get('/unread-count', own, async (req) => {
    const me = ctx.user(req);
    const [{ unread }] = (await sql`select count(*)::int as unread from notifications where user_id = ${me.userId} and read_at is null and ${visible}`) as unknown as [{ unread: number }];
    return { unread };
  });

  app.post<{ Params: { id: string } }>('/:id/read', own, async (req) => {
    const me = ctx.user(req);
    const [r] = await sql`update notifications set read_at = coalesce(read_at, now()) where id = ${ctx.parse(z.uuid(), req.params.id)} and user_id = ${me.userId} returning id`;
    if (!r) throw notFound('notification');
    return { ok: true };
  });

  app.post('/read-all', own, async (req) => {
    const me = ctx.user(req);
    await sql`update notifications set read_at = now() where user_id = ${me.userId} and read_at is null`;
    return { ok: true };
  });

  /* FR 12.3: per-type on/off, FR 12.4: copies by email and push */
  app.get('/preferences', own, async (req) => {
    const me = ctx.user(req);
    const types = NOTIFICATION_TYPES_BY_ROLE[me.role];
    const rows = await sql`select type, enabled, email, push from preferences where user_id = ${me.userId}`;
    const byType = new Map(rows.map((r) => [String(r.type), r]));
    return { items: types.map((t) => ({ type: t, enabled: byType.get(t)?.enabled ?? true, email: byType.get(t)?.email ?? false, push: byType.get(t)?.push ?? true })) };
  });

  app.put('/preferences', own, async (req) => {
    const me = ctx.user(req);
    const { items } = ctx.parse(z.object({ items: z.array(z.object({ type: z.enum(NOTIFICATION_TYPES), enabled: z.boolean(), email: z.boolean(), push: z.boolean().optional() })).max(NOTIFICATION_TYPES.length) }), req.body);
    const allowed = new Set(NOTIFICATION_TYPES_BY_ROLE[me.role]);
    for (const it of items.filter((i) => allowed.has(i.type)))
      await sql`
        insert into preferences (user_id, type, enabled, email, push) values (${me.userId}, ${it.type}, ${it.enabled}, ${it.enabled && it.email}, ${it.push ?? true})
        on conflict (user_id, type) do update set enabled = excluded.enabled, email = excluded.email, push = coalesce(${it.push ?? null}::boolean, preferences.push), updated_at = now()`;
    return { ok: true };
  });

  /* FR 12.5: remove after 30 days */
  const removeOld = async () => {
    await sql`delete from notifications where created_at < now() - make_interval(days => ${NOTIFICATION_RETENTION_DAYS})`;
  };
  if (opts.jobs !== false) {
    every(sql, 'notification.retention', 3600, async () => {
      await removeOld();
      await alarms.removeOldEvents();
    }, app.log);
    every(sql, 'notification.emails', 30, async () => void (await delivery.sendEmails()), app.log);
    every(sql, 'notification.push', 30, async () => void (await push.sendPushes()), app.log);
    every(sql, 'alarms.tick', 20, alarms.tick, app.log);
    every(sql, 'system.watch', 60, monitor.checkServices, app.log, false);
  }

  return Object.assign(ctx, { removeOld, alarms, delivery, monitor, push });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) await start(await buildApp());
