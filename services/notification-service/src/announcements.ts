/** Announcements: news from the administration, shown on the start pages of the roles it is for. */
import { z } from 'zod';
import { announcementInput, ROLES } from '@modaragna/contracts';
import { notFound, type ServiceContext } from '@modaragna/service-kit';
import type { Delivery } from './delivery.js';

const TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';

export function announcementRoutes(ctx: ServiceContext, delivery: Delivery) {
  const { app, sql, call } = ctx;
  const own = { preHandler: ctx.requirePermission('notifications.own') };
  const manage = { preHandler: ctx.requirePermission('announcements.manage') };
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});
  const live = sql`withdrawn_at is null and (expires_on is null or expires_on >= (now() at time zone ${TZ})::date)`;

  app.get('/announcements', own, async (req) => {
    const role = ctx.user(req).role;
    const q = ctx.parse(z.object({ limit: z.coerce.number().int().min(1).max(50).default(5) }), req.query);
    return {
      items: await sql`
        select id, title, title_ar, body, body_ar, important, expires_on::text as expires_on, created_at from announcements
        where ${live} and (cardinality(audience) = 0 or ${role} = any(audience))
        order by important desc, created_at desc limit ${q.limit}`,
    };
  });

  app.get('/announcements/all', manage, async () => ({
    items: await sql`select id, title, title_ar, body, body_ar, audience, important, expires_on::text as expires_on, created_at, withdrawn_at, (${live}) as live
      from announcements order by created_at desc limit 200`,
  }));

  app.post('/announcements', manage, async (req, reply) => {
    const a = ctx.parse(announcementInput, req.body);
    const [row] = await sql`
      insert into announcements (title, title_ar, body, body_ar, audience, important, expires_on, created_by)
      values (${a.title}, ${a.titleAr || null}, ${a.body}, ${a.bodyAr || null}, ${sql.array([...new Set(a.audience)])}, ${a.important}, ${a.expiresOn ?? null}, ${ctx.user(req).userId})
      returning id, title, created_at`;
    await audit(req, 'announcement_published', { id: row!.id, title: a.title, audience: a.audience });
    const short = (t: string) => (t.length > 200 ? `${t.slice(0, 199)}…` : t);
    const reached = await delivery
      .deliver({
        roles: a.audience.length ? a.audience : [...ROLES], type: 'announcement', titleKey: 'announcement.title', bodyKey: 'announcement.body',
        params: { title: a.title, body: short(a.body), ...(a.titleAr ? { titleAr: a.titleAr } : {}), ...(a.bodyAr ? { bodyAr: short(a.bodyAr) } : {}) },
        link: '/', dedupeKey: `announcement:${row!.id as string}`,
      })
      .catch((err) => {
        app.log.error({ err }, 'announcement notifications failed');
        return 0;
      });
    return reply.status(201).send({ announcement: row, reached });
  });

  /* Withdrawing keeps the record; it only stops showing. */
  app.delete<{ Params: { id: string } }>('/announcements/:id', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [row] = await sql`update announcements set withdrawn_at = now() where id = ${id} and withdrawn_at is null returning title`;
    if (!row) throw notFound('announcement');
    await audit(req, 'announcement_withdrawn', { id, title: row.title });
    return { ok: true };
  });
}
