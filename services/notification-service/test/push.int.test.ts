/** Push notifications over a real Postgres database. Only the last step, the request to the push service, is replaced. */
import { createECDH, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import ece from 'http_ece';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testService, useTestDatabase } from '@modaragna/service-kit/testing';
import { contact, describeAgent, isPushService, MAX_DEVICES, MAX_PUSH_ATTEMPTS, type PushSend } from '../src/push.js';

const hasDb = useTestDatabase();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [OMAR, SARA] = [id(1), id(2)];
const people = [{ id: OMAR, email: 'omar@test.edu', locale: 'ar', role: 'facility_manager' }, { id: SARA, email: 'sara@test.edu', locale: 'en', role: 'facility_manager' }];

/** A browser: it has its own keys, so it can read what is sent to it. */
function browser(host = 'https://fcm.googleapis.com/fcm/send/') {
  const ecdh = createECDH('prime256v1');
  const p256dh = ecdh.generateKeys('base64url');
  const auth = randomBytes(16).toString('base64url');
  const endpoint = host + randomUUID();
  return { endpoint, body: { endpoint, keys: { p256dh, auth } }, read: (b: Uint8Array) => JSON.parse(ece.decrypt(b, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth }).toString()) };
}

describe('push addresses', () => {
  it('accepts only the push services of browser makers', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(isPushService(ok), ok).toBe(true);
    for (const no of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://user:4001/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com/x', 'https://a:b@web.push.apple.com/x', 'nonsense']) expect(isPushService(no), no).toBe(false);
  });
  it('names a device from what the browser says about itself', () => {
    expect(describeAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toEqual({ browser: 'Edge', system: 'Windows' });
    expect(describeAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toEqual({ browser: 'Safari', system: 'iPhone' });
    expect(describeAgent(undefined)).toEqual({ browser: null, system: null });
  });
  it('gives push services a contact they accept', () => {
    expect(contact('https://campus.example.edu/')).toBe('https://campus.example.edu');
    expect(contact('http://localhost:8080', 'Modaragna <no-reply@example.edu>')).toBe('mailto:no-reply@example.edu');
  });
});

describe.skipIf(!hasDb)('Push notifications', () => {
  let t: Awaited<ReturnType<typeof setup>>;
  let sent: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
  let answer: number | 'down' = 201;
  const send: PushSend = async (url, init) => {
    if (answer === 'down') throw new Error('no network');
    sent.push({ url, headers: init.headers, body: init.body! });
    return { status: answer, text: '' };
  };
  const setup = () =>
    testService(async () => (await import('../src/main.js')).buildApp({ jobs: false, pushSend: send }), {
      '/internal/users/lookup': (_p: string, b: unknown) => {
        const { ids, roles } = b as { ids?: string[]; roles?: string[] };
        return { items: people.filter((p) => ids?.includes(p.id) || roles?.includes(p.role)) };
      },
    });
  beforeAll(async () => { t = await setup(); });
  afterAll(() => t?.close());
  beforeEach(async () => {
    sent = [];
    answer = 201;
    delete process.env.PUSH_ENABLED;
    if (t) await t.ctx.sql`truncate notifications, preferences, alert_settings, push_devices cascade`;
  });
  const omar = () => t.as('facility_manager', OMAR);
  const sara = () => t.as('facility_manager', SARA);
  const add = async (who: ReturnType<typeof omar>, b = browser()) => {
    const r = await who('POST', '/push/devices', b.body);
    expect(r.status).toBe(200);
    return { ...b, id: r.body.device.id as string };
  };
  const notify = async (extra: object = {}) => {
    const r = await t.service('POST', '/internal/notify', { roles: ['facility_manager'], type: 'energy_recommendation', titleKey: 'camera_offline.title', bodyKey: 'camera_offline.body', params: { camera: 'Library A' }, link: '/campus/cameras', ...extra });
    await t.ctx.push.sendPushes();
    return r.body.delivered as number;
  };
  const dueNow = () => t.ctx.sql`update push_deliveries set due_at = now() where state = 'waiting'`;
  const states = async () => (await t.ctx.sql`select state from push_deliveries`).map((r) => r.state);

  it('sends an alert to every device of each person, in their language, readable only by that browser', async () => {
    const [phone, laptop, saras] = [await add(omar()), await add(omar(), browser('https://web.push.apple.com/')), await add(sara())];
    expect(await notify()).toBe(2);
    expect(sent.map((s) => s.url).sort()).toEqual([phone.endpoint, laptop.endpoint, saras.endpoint].sort());
    const at = (b: { endpoint: string }) => sent.find((s) => s.url === b.endpoint)!;
    expect(saras.read(at(saras).body)).toMatchObject({ title: 'Camera offline: Library A', link: '/campus/cameras', locale: 'en', critical: false });
    expect(phone.read(at(phone).body).title).toMatch(/[\u0600-\u06ff]/);
    expect(() => laptop.read(at(phone).body)).toThrow();
    expect(await states()).toEqual(['sent', 'sent', 'sent']);
    await t.ctx.push.sendPushes();
    expect(sent).toHaveLength(3); // once each
  });

  it('signs each message with the key that browsers were given, for that push service', async () => {
    const d = await add(omar());
    const { publicKey } = (await omar()('GET', '/push')).body;
    await notify();
    const [, jwt, k] = sent.find((s) => s.url === d.endpoint)!.headers.Authorization!.match(/^vapid t=(.+), k=(.+)$/)!;
    expect(k).toBe(publicKey);
    const [h, p, s] = jwt!.split('.');
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString()).aud).toBe('https://fcm.googleapis.com');
    const raw = Buffer.from(publicKey, 'base64url');
    const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url'))).toBe(true);
    expect((await sara()('GET', '/push')).body.publicKey).toBe(publicKey);
  });

  it('sends nothing for a type that is off, or whose push copy is off', async () => {
    await add(omar());
    await omar()('PUT', '/preferences', { items: [{ type: 'energy_recommendation', enabled: true, email: false, push: false }] });
    expect(await notify()).toBe(2);
    expect(sent).toHaveLength(0);
    // An older page that does not know about push leaves the choice as it is.
    await omar()('PUT', '/preferences', { items: [{ type: 'energy_recommendation', enabled: true, email: false }] });
    expect((await omar()('GET', '/preferences')).body.items).toContainEqual({ type: 'energy_recommendation', enabled: true, email: false, push: false });
    await omar()('PUT', '/preferences', { items: [{ type: 'energy_recommendation', enabled: false, email: false, push: true }] });
    expect(await notify()).toBe(1);
    expect(sent).toHaveLength(0);
  });

  it('waits for quiet hours to end, and skips what was read by then', async () => {
    await add(omar());
    await omar()('PUT', '/alarms/settings', { minSeverity: 'low', mutedCategories: [], quietFrom: '00:00', quietTo: '23:59' });
    await notify();
    await notify();
    expect(sent).toHaveLength(0);
    const [first] = (await omar()('GET', '/')).body.items;
    await omar()('POST', `/${first.id}/read`);
    await dueNow();
    await t.ctx.push.sendPushes();
    expect(sent).toHaveLength(1);
    expect((await states()).sort()).toEqual(['sent', 'skipped']);
  });

  it('never holds back a critical alarm', async () => {
    const d = await add(omar());
    await omar()('PUT', '/alarms/settings', { minSeverity: 'high', mutedCategories: ['maintenance'], quietFrom: '00:00', quietTo: '23:59' });
    await omar()('PUT', '/preferences', { items: [{ type: 'energy_recommendation', enabled: false, email: false, push: false }] });
    await notify({ severity: 'critical', category: 'maintenance' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers.Urgency).toBe('high');
    expect(d.read(sent[0]!.body).critical).toBe(true);
  });

  it('forgets a browser that no longer accepts messages', async () => {
    await add(omar());
    answer = 410;
    await notify();
    expect((await omar()('GET', '/push')).body.devices).toEqual([]);
    expect(await states()).toEqual([]);
    expect((await omar()('GET', '/unread-count')).body.unread).toBe(1); // still in the app
  });

  it('tries again later when the push service is away, and gives up in the end', async () => {
    await add(omar());
    answer = 'down';
    await notify();
    expect(await t.ctx.sql`select state, attempts, error, due_at > now() + interval '1 minute' as later from push_deliveries`).toEqual([{ state: 'waiting', attempts: 1, error: 'no network', later: true }]);
    answer = 201;
    await dueNow();
    expect(await t.ctx.push.sendPushes()).toBe(1);
    answer = 503;
    await notify();
    for (let i = 1; i < MAX_PUSH_ATTEMPTS; i++) { await dueNow(); await t.ctx.push.sendPushes(); }
    expect((await states()).sort()).toEqual(['failed', 'sent']);
    answer = 400; // a refusal does not change by asking again
    await notify();
    expect((await states()).sort()).toEqual(['failed', 'failed', 'sent']);
  });

  it('refuses an address that is not a push service, and bad keys', async () => {
    const b = browser('https://10.0.0.5/');
    expect((await omar()('POST', '/push/devices', b.body)).status).toBe(400);
    const c = browser();
    expect((await omar()('POST', '/push/devices', { ...c.body, keys: { ...c.body.keys, p256dh: 'abc' } })).status).toBe(400);
  });

  it('keeps devices private, and gives a shared browser to the person who used it last', async () => {
    const d = await add(omar());
    expect(JSON.stringify((await omar()('GET', '/push')).body)).not.toContain(d.endpoint);
    expect((await sara()('GET', '/push')).body.devices).toEqual([]);
    expect((await sara()('DELETE', `/push/devices/${d.id}`)).status).toBe(404);
    expect((await sara()('POST', `/push/devices/${d.id}/test`, { locale: 'en' })).status).toBe(404);
    expect((await sara()('POST', '/push/devices/current', { endpoint: d.endpoint })).body.device).toBeNull();
    await add(sara(), d);
    expect((await omar()('GET', '/push')).body.devices).toEqual([]);
    await notify();
    expect(sent).toHaveLength(1);
    expect(d.read(sent[0]!.body).locale).toBe('en');
    const mine = (await sara()('POST', '/push/devices/current', { endpoint: d.endpoint })).body.device;
    expect((await sara()('DELETE', `/push/devices/${mine.id}`)).status).toBe(200);
    await notify();
    expect(sent).toHaveLength(1);
  });

  it('keeps the newest devices when someone adds too many', async () => {
    for (let i = 0; i < MAX_DEVICES + 2; i++) await add(omar());
    expect((await omar()('GET', '/push')).body.devices).toHaveLength(MAX_DEVICES);
  });

  it('sends a test on request, but not over and over', async () => {
    const d = await add(omar());
    expect((await omar()('POST', `/push/devices/${d.id}/test`, { locale: 'ar' })).body).toEqual({ result: 'sent' });
    expect(d.read(sent[0]!.body)).toMatchObject({ title: 'الإشعارات الفورية تعمل', link: '/settings#push' });
    expect((await omar()('POST', `/push/devices/${d.id}/test`, { locale: 'ar' })).status).toBe(429);
    await t.ctx.sql`update push_devices set last_test_at = null`;
    answer = 410;
    expect((await omar()('POST', `/push/devices/${d.id}/test`, { locale: 'ar' })).body).toEqual({ result: 'gone' });
  });

  it('can be turned off for the whole installation', async () => {
    await add(omar());
    process.env.PUSH_ENABLED = 'false';
    expect((await omar()('GET', '/push')).body).toEqual({ enabled: false, publicKey: null, devices: [] });
    expect((await omar()('POST', '/push/devices', browser().body)).status).toBe(409);
    await notify();
    expect(sent).toHaveLength(0);
  });
});
