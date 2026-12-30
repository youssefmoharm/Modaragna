/**
 * Delivery: who gets a notification, whether it may pop up now, and its copies by email and push.
 *
 * Emails wait in the notification row until the mail server has taken them, so a mail server that is
 * away for a while loses nothing. Personal settings are applied here, once, for every kind of message;
 * a critical alarm ignores them, because it follows the university's escalation rules instead.
 */
import { z } from 'zod';
import { ALARM_CATEGORIES, ALARM_SEVERITIES, NOTIFICATION_TYPES, quietMinutesLeft, ROLES, severityRank, type AlarmCategory, type AlarmSeverity, type Role } from '@modaragna/contracts';
import { emailLayout, escapeHtml, type Mailer, type ServiceContext } from '@modaragna/service-kit';
import { render } from './messages.js';
import { pushEnabled, type Push } from './push.js';

export const notifyBody = z.object({
  userIds: z.array(z.uuid()).max(5000).optional(),
  roles: z.array(z.enum(ROLES)).optional(),
  type: z.enum(NOTIFICATION_TYPES),
  titleKey: z.string().max(80),
  bodyKey: z.string().max(80),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  link: z.string().max(300).optional(),
  dedupeKey: z.string().max(200).optional(),
  severity: z.enum(ALARM_SEVERITIES).optional(),
  category: z.enum(ALARM_CATEGORIES).optional(),
});
export type Notify = z.infer<typeof notifyBody>;
type Recipient = { id: string; email: string; locale: string; role: Role };

export const MAX_EMAIL_ATTEMPTS = 6;
const TZ = process.env.CAMPUS_TZ ?? 'Africa/Cairo';
/** Minutes since midnight on campus. */
export function campusMinutes(at = new Date()): number {
  const [h, m] = at.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number);
  return (h! % 24) * 60 + m!;
}

type Settings = { userId: string; minSeverity: AlarmSeverity; mutedCategories: AlarmCategory[]; quietFrom: string | null; quietTo: string | null };

export function createDelivery(ctx: ServiceContext, mailer: Mailer, push: Push) {
  const { app, sql, call } = ctx;

  /** INotification.notify: FR 12.1, 12.3, 12.4. Returns how many people it reached. */
  async function deliver(n: Notify, now = new Date()): Promise<number> {
    const { items } = await call<{ items: Recipient[] }>('user', '/internal/users/lookup', { body: { ids: n.userIds, roles: n.roles } });
    if (!items.length) return 0;
    const ids = items.map((i) => i.id);
    const [prefRows, settingRows] = await Promise.all([
      sql`select user_id, enabled, email, push from preferences where type = ${n.type} and user_id in ${sql(ids)}`,
      sql`select * from alert_settings where user_id in ${sql(ids)}` as unknown as Promise<Settings[]>,
    ]);
    const pref = new Map(prefRows.map((p) => [String(p.userId), p]));
    const settings = new Map(settingRows.map((s) => [s.userId, s]));
    const critical = n.severity === 'critical';
    let delivered = 0;
    for (const u of items) {
      const p = pref.get(u.id);
      const s = settings.get(u.id);
      if (!critical) {
        if (p && !p.enabled) continue; // the user turned this type off
        if (n.severity && s && severityRank(n.severity) < severityRank(s.minSeverity)) continue;
        if (n.category && s?.mutedCategories.includes(n.category)) continue;
      }
      const wait = critical || !s ? 0 : quietMinutesLeft(campusMinutes(now), s.quietFrom, s.quietTo);
      const email = critical || !!p?.email;
      const toDevices = pushEnabled() && (critical || (p?.push ?? true));
      const due = new Date(now.getTime() + wait * 60_000);
      const [row] = await sql`
        with added as (insert into notifications (user_id, type, title_key, body_key, params, link, dedupe_key, severity, quiet, email_state, email_to, email_locale, email_due_at)
        values (${u.id}, ${n.type}, ${n.titleKey}, ${n.bodyKey}, ${sql.json((n.params ?? {}) as never)}, ${n.link ?? null}, ${n.dedupeKey ?? null}, ${n.severity ?? null},
          ${wait > 0}, ${email ? 'waiting' : 'none'}, ${email ? u.email : null}, ${email ? u.locale : null}, ${email ? due : null})
        on conflict (user_id, dedupe_key) do nothing
        returning id),
        pushed as (insert into push_deliveries (notification_id, device_id, locale, due_at)
          select added.id, d.id, ${u.locale}, ${due} from added, push_devices d where d.user_id = ${u.id} and ${toDevices})
        select id from added`;
      if (row) delivered++;
    }
    if (delivered) {
      void sendEmails().catch((err) => app.log.error({ err }, 'sending emails failed'));
      void push.sendPushes().catch((err) => app.log.error({ err }, 'sending push notifications failed'));
    }
    return delivered;
  }

  let sending: Promise<number> | null = null;
  async function sendBatch() {
    let sent = 0;
    const due = await sql`
      update notifications set email_attempts = email_attempts + 1, email_due_at = now() + interval '2 minutes'
      where id in (select id from notifications where email_state = 'waiting' and email_due_at <= now() order by email_due_at limit 50 for update skip locked)
      returning id, title_key, body_key, params, link, email_to, email_locale, email_attempts`;
    for (const r of due) {
      const locale = String(r.emailLocale);
      const params = r.params as Record<string, string | number>;
      const title = render(locale, String(r.titleKey), params);
      const body = render(locale, String(r.bodyKey), params);
      const url = `${ctx.config.PUBLIC_APP_URL}${r.link ?? ''}`;
      try {
        await mailer.send(String(r.emailTo), title, `${body}\n\n${url}`, emailLayout(title, `<p>${escapeHtml(body)}</p>`, { label: locale === 'ar' ? 'فتح في مدرجنا' : 'Open in Modaragna', url }));
        await sql`update notifications set email_state = 'sent', emailed_at = now(), email_error = null where id = ${r.id as string}`;
        sent++;
      } catch (err) {
        const attempts = Number(r.emailAttempts);
        await sql`
          update notifications set email_error = ${(err as Error).message.slice(0, 300)}, email_state = ${attempts >= MAX_EMAIL_ATTEMPTS ? 'failed' : 'waiting'},
            email_due_at = now() + make_interval(mins => ${2 ** attempts}) where id = ${r.id as string}`;
      }
    }
    return sent;
  }
  /** Sends every email that is due. One run at a time in each process; the row locks keep replicas apart. */
  const sendEmails = () => (sending ??= sendBatch().finally(() => (sending = null)));

  return { deliver, sendEmails };
}
export type Delivery = ReturnType<typeof createDelivery>;
