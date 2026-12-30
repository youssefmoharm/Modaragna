/**
 * Push notifications (Web Push): an alert reaches a person's phone or computer while the site is closed.
 *
 * Each browser gives an address at its maker's push service (Google, Mozilla, Apple or Microsoft). The message is
 * encrypted for that one browser, so the push service passes it on without being able to read it. No account or fee
 * is needed. Personal settings are applied in delivery.ts, the same way as for email.
 */
import { z } from 'zod';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { conflict, HttpError, notFound, type ServiceContext } from '@modaragna/service-kit';
import { render } from './messages.js';

export const MAX_PUSH_ATTEMPTS = 6;
export const MAX_DEVICES = 10;
const TEST_GAP_SECONDS = 10;
const BATCH = 100;
/** A phone that is off gets the message if it comes back within a day. */
const TTL_SECONDS = 24 * 3600;

/**
 * The address comes from the browser, and this service then sends requests to it. Only the browser makers' push
 * services are accepted, so nobody can point the service at another address, such as one inside the network.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'jmt17.google.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
export function isPushService(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const u = new URL(address);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
}

const bytes = (length: number) => z.string().max(200).regex(/^[A-Za-z0-9_-]+$/).refine((v) => Buffer.from(v, 'base64url').length === length);
const endpoint = z.string().max(1000).refine(isPushService, 'not the address of a push service');
const deviceBody = z.object({ endpoint, keys: z.object({ p256dh: bytes(65), auth: bytes(16) }) });

export type Device = { id: string; endpoint: string; p256dh: string; auth: string };
export type PushMessage = { id: string; title: string; body: string; link: string; locale: string; critical: boolean };
export type PushResult = { ok: true } | { ok: false; /** The browser no longer accepts messages. */ gone: boolean; /** Trying again can help. */ retry: boolean; error: string };
/** The one step that leaves the network; tests replace it. */
export type PushSend = (url: string, init: { method: string; headers: Record<string, string>; body?: Uint8Array }) => Promise<{ status: number; text: string }>;

const overTheNetwork: PushSend = async (url, init) => {
  const res = await fetch(url, { ...init, body: init.body as RequestInit['body'], redirect: 'error', signal: AbortSignal.timeout(10_000) });
  return { status: res.status, text: (await res.text()).slice(0, 200) };
};

export function pushEnabled(): boolean {
  return process.env.PUSH_ENABLED !== 'false';
}

/** Push services want to know whom to contact: the site's own address, or the sender of its emails. */
export function contact(appUrl: string, mailFrom = process.env.MAIL_FROM): string {
  if (appUrl.startsWith('https://') && !/^https:\/\/(localhost|127\.)/.test(appUrl)) return new URL(appUrl).origin;
  return `mailto:${mailFrom?.match(/[^\s<>]+@[^\s<>]+/)?.[0] ?? 'no-reply@modaragna.local'}`;
}

/** Enough to tell one's own devices apart, and nothing more. */
export function describeAgent(ua = ''): { browser: string | null; system: string | null } {
  const first = (list: [RegExp, string][]) => list.find(([re]) => re.test(ua))?.[1] ?? null;
  return {
    browser: first([[/Edg(A|iOS)?\//, 'Edge'], [/OPR\//, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/(Firefox|FxiOS)\//, 'Firefox'], [/(Chrome|CriOS)\//, 'Chrome'], [/Safari\//, 'Safari']]),
    system: first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'], [/Mac OS X|Macintosh/, 'Mac'], [/Linux/, 'Linux']]),
  };
}

export function createPush(ctx: ServiceContext, send: PushSend = overTheNetwork) {
  const { app, sql } = ctx;

  let keys: Promise<{ publicKey: string; privateKey: string }> | null = null;
  async function loadKeys() {
    const fresh = generateVAPIDKeys();
    await sql`insert into push_keys (public_key, private_key) values (${fresh.publicKey}, ${fresh.privateKey}) on conflict do nothing`;
    const [k] = await sql`select public_key, private_key from push_keys`;
    return { publicKey: String(k!.publicKey), privateKey: String(k!.privateKey) };
  }
  const vapid = () => (keys ??= loadKeys().catch((err) => { keys = null; throw err; }));

  async function sendTo(d: Device, msg: PushMessage): Promise<PushResult> {
    const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
    try {
      // Push services take at most 4 KB, and a phone shows only a few lines anyway.
      const r = generateRequestDetails({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify({ ...msg, title: short(msg.title, 150), body: short(msg.body, 400) }), {
        TTL: TTL_SECONDS, urgency: msg.critical ? 'high' : 'normal', vapidDetails: { subject: contact(ctx.config.PUBLIC_APP_URL), ...(await vapid()) },
      });
      // fetch counts the length itself.
      const headers = Object.fromEntries(Object.entries(r.headers).filter(([k]) => k !== 'Content-Length').map(([k, v]) => [k, String(v)]));
      const res = await send(d.endpoint, { method: 'POST', headers, body: r.body });
      if (res.status >= 200 && res.status < 300) return { ok: true };
      return { ok: false, gone: res.status === 404 || res.status === 410, retry: res.status === 429 || res.status >= 500, error: `HTTP ${res.status} ${res.text}`.trim() };
    } catch (err) {
      const e = err as Error;
      return { ok: false, gone: false, retry: true, error: ((e.cause as Error | undefined)?.message || e.message).slice(0, 200) };
    }
  }

  async function record(d: { id: string }, r: PushResult) {
    if (r.ok) await sql`update push_devices set last_sent_at = now(), error = null where id = ${d.id}`;
    else if (r.gone) await sql`delete from push_devices where id = ${d.id}`; // its waiting messages go with it
    else await sql`update push_devices set error = ${r.error} where id = ${d.id}`;
  }

  async function sendBatch(): Promise<{ taken: number; sent: number }> {
    // Read in the meantime, for example during quiet hours: a push would only repeat it.
    await sql`
      update push_deliveries d set state = 'skipped' from notifications n
      where n.id = d.notification_id and d.state = 'waiting' and d.due_at <= now() and n.read_at is not null`;
    // Taking a row moves its next try, so a crash halfway only delays it, and replicas never send it twice.
    const due = await sql`
      with taken as (
        update push_deliveries set attempts = attempts + 1, due_at = now() + interval '2 minutes'
        where (notification_id, device_id) in (
          select notification_id, device_id from push_deliveries where state = 'waiting' and due_at <= now() order by due_at limit ${BATCH} for update skip locked)
        returning notification_id, device_id, locale, attempts)
      select t.*, n.title_key, n.body_key, n.params, n.link, n.severity, v.endpoint, v.p256dh, v.auth
      from taken t join notifications n on n.id = t.notification_id join push_devices v on v.id = t.device_id`;
    let sent = 0;
    const one = async (r: (typeof due)[number]) => {
      const locale = String(r.locale);
      const params = r.params as Record<string, string | number>;
      const device = { id: String(r.deviceId), endpoint: String(r.endpoint), p256dh: String(r.p256dh), auth: String(r.auth) };
      const result = await sendTo(device, {
        id: String(r.notificationId), title: render(locale, String(r.titleKey), params), body: render(locale, String(r.bodyKey), params),
        link: (r.link as string | null) ?? '/notifications', locale, critical: r.severity === 'critical',
      });
      const row = sql`notification_id = ${r.notificationId as string} and device_id = ${device.id}`;
      if (result.ok) {
        sent++;
        await sql`update push_deliveries set state = 'sent', sent_at = now(), error = null where ${row}`;
      } else if (!result.gone) {
        const attempts = Number(r.attempts);
        await sql`
          update push_deliveries set error = ${result.error}, state = ${!result.retry || attempts >= MAX_PUSH_ATTEMPTS ? 'failed' : 'waiting'},
            due_at = now() + make_interval(mins => ${2 ** attempts}) where ${row}`;
      }
      await record(device, result);
    };
    for (let i = 0; i < due.length; i += 10) await Promise.all(due.slice(i, i + 10).map(one));
    return { taken: due.length, sent };
  }

  let sending: Promise<number> | null = null;
  let again = false;
  /** Sends every push that is due. A call during a run makes that run look once more, so nothing waits for the next job. */
  function sendPushes(): Promise<number> {
    if (!pushEnabled()) return Promise.resolve(0);
    if (sending) {
      again = true;
      return sending;
    }
    const run = async () => {
      let total = 0;
      let taken: number;
      do {
        again = false;
        const r = await sendBatch();
        total += r.sent;
        taken = r.taken;
      } while (again || taken === BATCH);
      return total;
    };
    return (sending = run().finally(() => (sending = null)));
  }

  /* ---------- a person's own devices ---------- */
  const own = { preHandler: ctx.requirePermission('notifications.own') };
  const listed = sql`id, browser, system, created_at, last_sent_at`;

  app.get('/push', own, async (req) => {
    if (!pushEnabled()) return { enabled: false, publicKey: null, devices: [] };
    return { enabled: true, publicKey: (await vapid()).publicKey, devices: await sql`select ${listed} from push_devices where user_id = ${ctx.user(req).userId} order by created_at` };
  });

  app.post('/push/devices', own, async (req) => {
    if (!pushEnabled()) throw conflict('push_off', 'Push notifications are turned off for this installation.');
    const me = ctx.user(req).userId;
    const b = ctx.parse(deviceBody, req.body);
    const { browser, system } = describeAgent(req.headers['user-agent']);
    const device = await sql.begin(async (tx) => {
      // A browser belongs to the person who last turned push on in it. What waited for someone else is dropped.
      await tx`delete from push_devices where endpoint = ${b.endpoint} and user_id <> ${me}`;
      const [d] = await tx`
        insert into push_devices (user_id, endpoint, p256dh, auth, browser, system) values (${me}, ${b.endpoint}, ${b.keys.p256dh}, ${b.keys.auth}, ${browser}, ${system})
        on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, browser = excluded.browser, system = excluded.system, error = null
        returning ${listed}`;
      await tx`delete from push_devices where user_id = ${me} and id not in (select id from push_devices where user_id = ${me} order by created_at desc limit ${MAX_DEVICES})`;
      return d;
    });
    return { device };
  });

  /* Whether this browser is registered for me. The address is sent in the body, because it is a secret. */
  app.post('/push/devices/current', own, async (req) => {
    const b = ctx.parse(z.object({ endpoint: z.string().max(1000) }), req.body);
    const [device] = await sql`select ${listed} from push_devices where endpoint = ${b.endpoint} and user_id = ${ctx.user(req).userId}`;
    return { device: device ?? null };
  });

  app.delete<{ Params: { id: string } }>('/push/devices/:id', own, async (req) => {
    const [d] = await sql`delete from push_devices where id = ${ctx.parse(z.uuid(), req.params.id)} and user_id = ${ctx.user(req).userId} returning id`;
    if (!d) throw notFound('device');
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/push/devices/:id/test', own, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const me = ctx.user(req).userId;
    const { locale } = ctx.parse(z.object({ locale: z.enum(['en', 'ar']) }), req.body);
    const [d] = await sql`
      update push_devices set last_test_at = now() where id = ${id} and user_id = ${me} and (last_test_at is null or last_test_at < now() - make_interval(secs => ${TEST_GAP_SECONDS}))
      returning id, endpoint, p256dh, auth`;
    if (!d) {
      const [exists] = await sql`select 1 from push_devices where id = ${id} and user_id = ${me}`;
      throw exists ? new HttpError(429, 'too_many_requests', 'Wait a few seconds before the next test.') : notFound('device');
    }
    const r = await sendTo(d as unknown as Device, { id: 'test', title: render(locale, 'push_test.title'), body: render(locale, 'push_test.body'), link: '/settings#push', locale, critical: false });
    await record({ id }, r);
    if (!r.ok) app.log.warn({ error: r.error }, 'test push failed');
    return { result: r.ok ? 'sent' : r.gone ? 'gone' : 'failed' };
  });

  const stats = async () => {
    const [r] = await sql`
      select count(*) filter (where state = 'waiting')::int as waiting, count(*) filter (where state = 'failed')::int as failed,
        count(*) filter (where state = 'sent' and sent_at > now() - interval '24 hours')::int as sent_today,
        (select count(*)::int from push_devices) as devices
      from push_deliveries`;
    return r as unknown as { waiting: number; failed: number; sentToday: number; devices: number };
  };
  /** Any answer from the largest push service means that the network lets messages out. */
  const reachable = () => send('https://fcm.googleapis.com/', { method: 'HEAD', headers: {} }).then(() => true, () => false);

  return { sendPushes, stats, reachable };
}
export type Push = ReturnType<typeof createPush>;
