/**
 * System watch: asks every service for its health and for events it could not deliver, and reports
 * trouble to the Smart Alarm. Also collects the state of every integration for the IT page.
 */
import { randomUUID } from 'node:crypto';
import { SERVICES, serviceUrl, simulateExternals, type DomainEventInput, type Integration, type ServiceName } from '@modaragna/contracts';
import type { Mailer, ServiceContext } from '@modaragna/service-kit';
import type { Alarms } from './alarms.js';
import { pushEnabled, type Push } from './push.js';

export const FAILURES_BEFORE_ALARM = 3;
export const EMAIL_FAILURES_PER_HOUR = 3;
/** Services with an outbox (they report events). */
const SENDERS: ServiceName[] = ['campus', 'occupancy', 'timetable', 'minutes'];

export function createMonitor(ctx: ServiceContext, alarms: Alarms, mailer: Mailer, push: Push) {
  const { app, sql, call } = ctx;
  const report = (e: DomainEventInput) =>
    alarms.ingest({ phase: 'raised', params: {}, simulated: false, informed: [], ...e, id: randomUUID(), occurredAt: new Date().toISOString() }, 'notification');
  const isOpen = async (type: string, key: string) => (await sql`select 1 from alarms where type = ${type} and key = ${key} and status not in ('resolved','closed')`).length > 0;
  /** Clearing is only an event when something is open; otherwise every check would write one. */
  const clear = async (type: DomainEventInput['type'], key: string) => {
    if (await isOpen(type, key)) await report({ type, key, phase: 'cleared' });
  };

  async function checkServices() {
    const names = (Object.keys(SERVICES) as ServiceName[]).filter((n) => n !== 'notification' && (n !== 'externals' || simulateExternals()));
    const results = await Promise.all(
      names.map(async (name) => {
        const started = performance.now();
        const error = await fetch(`${serviceUrl(name)}/health`, { signal: AbortSignal.timeout(4000) })
          .then((r) => (r.ok ? null : `HTTP ${r.status}`))
          .catch((e: Error) => (e.name === 'TimeoutError' ? 'no answer within 4 s' : ((e.cause as Error | undefined)?.message || e.message).slice(0, 200)));
        return { name, error, ms: Math.round(performance.now() - started) };
      }),
    );
    for (const r of results) {
      const [row] = await sql`
        insert into service_checks (service, ok, failures, latency_ms, last_ok_at, error)
        values (${r.name}, ${!r.error}, ${r.error ? 1 : 0}, ${r.ms}, ${r.error ? null : sql`now()`}, ${r.error})
        on conflict (service) do update set ok = excluded.ok, failures = case when excluded.ok then 0 else service_checks.failures + 1 end,
          latency_ms = excluded.latency_ms, last_ok_at = coalesce(excluded.last_ok_at, service_checks.last_ok_at), checked_at = now(), error = excluded.error
        returning failures`;
      if (r.error && (row!.failures as number) === FAILURES_BEFORE_ALARM)
        await report({ type: 'system.service_down', key: r.name, params: { service: r.name, error: r.error }, link: '/integrations' });
      if (!r.error) await clear('system.service_down', r.name);
    }
    for (const name of SENDERS) {
      const box = await call<{ waiting: number; dead: number; lastError: string | null }>(name, '/internal/outbox').catch(() => null);
      if (!box) continue;
      if (box.dead > 0) {
        if (!(await isOpen('system.events_stuck', name)))
          await report({ type: 'system.events_stuck', key: name, params: { service: name, count: box.dead }, link: '/integrations' });
      } else await clear('system.events_stuck', name);
    }
    const [mail] = await sql`
      select count(*) filter (where email_error is not null and email_state in ('waiting','failed'))::int as failing, max(email_error) as error,
        count(*) filter (where email_state = 'sent')::int as sent
      from notifications where email_state <> 'none' and created_at > now() - interval '1 hour'`;
    if ((mail!.failing as number) >= EMAIL_FAILURES_PER_HOUR) {
      if (!(await isOpen('system.email_failing', 'smtp')))
        await report({ type: 'system.email_failing', key: 'smtp', params: { count: mail!.failing as number, error: String(mail!.error) }, link: '/integrations' });
    } else await clear('system.email_failing', 'smtp');
  }

  /**
   * Four answers only: connected (asked just now, and it answered), simulated, not configured, unavailable.
   * Each service speaks for the systems it talks to; a service that does not answer makes its systems unavailable.
   */
  async function integrations(): Promise<Integration[]> {
    const checkedAt = new Date().toISOString();
    const from = (name: ServiceName, keys: string[]) =>
      call<{ items: Omit<Integration, 'checkedAt'>[] }>(name, '/internal/integrations', { timeoutMs: 8000 })
        .then((r) => r.items)
        .catch(() => keys.map((key) => ({ key, state: 'unavailable' as const })));
    const email = async (): Promise<Omit<Integration, 'checkedAt'>[]> => {
      const host = process.env.SMTP_HOST;
      if (!host) return [{ key: 'email', state: 'not_configured' }];
      const ok = await Promise.race([mailer.verify().then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 6000).unref())]).catch(() => false);
      // Mailpit, the demo's mail server, catches every message instead of sending it.
      return [{ key: 'email', state: !ok ? 'unavailable' : simulateExternals() ? 'simulated' : 'connected', detail: { host } }];
    };
    const pushState = async (): Promise<Omit<Integration, 'checkedAt'>[]> =>
      !pushEnabled() ? [{ key: 'push', state: 'not_configured' }] : [{ key: 'push', state: (await push.reachable()) ? 'connected' : 'unavailable', detail: { devices: (await push.stats()).devices } }];
    const lists = await Promise.all([
      from('user', ['sis']),
      from('occupancy', ['people_counters']),
      from('campus', ['door_readers']),
      from('attendance', ['face_recognition']),
      from('minutes', ['transcription', 'lecture_ai']),
      email(),
      pushState(),
    ]);
    return lists.flat().map((i) => ({ ...i, checkedAt }));
  }

  const guard = { preHandler: ctx.requirePermission('integrations.read') };
  app.get('/integrations', guard, async () => {
    const [items, services, boxes] = await Promise.all([
      integrations(),
      sql`select service, ok, failures, latency_ms, last_ok_at, checked_at, error from service_checks order by service`,
      Promise.all(SENDERS.map(async (service) => ({ service, ...(await call<{ waiting: number; dead: number; lastError: string | null }>(service, '/internal/outbox').catch(() => ({ waiting: null, dead: null, lastError: null }))) }))),
    ]);
    const [mail] = await sql`
      select count(*) filter (where email_state = 'waiting')::int as waiting, count(*) filter (where email_state = 'failed')::int as failed,
        count(*) filter (where email_state = 'sent' and emailed_at > now() - interval '24 hours')::int as sent_today
      from notifications`;
    return { items, services, events: boxes, mail, push: await push.stats() };
  });
  /* Dead letters are sent again after the cause is fixed. IT only: it changes what other services do. */
  app.post<{ Params: { service: string } }>('/integrations/:service/retry', { preHandler: ctx.requirePermission('cameras.manage') }, async (req) => {
    const service = SENDERS.find((s) => s === req.params.service);
    if (!service) return { retried: 0 };
    const r = await call<{ retried: number }>(service, '/internal/outbox/retry', { method: 'POST' });
    await call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action: 'events_resent', result: 'success', detail: { service, count: r.retried }, ip: req.ip } }).catch(() => {});
    return r;
  });
  return { checkServices, integrations };
}
