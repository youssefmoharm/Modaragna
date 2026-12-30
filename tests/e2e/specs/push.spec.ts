/**
 * Push notifications in the browser. The service worker, the notification and the server are real. Only the browser
 * maker's push service is replaced: its address is invented here, and the message is handed over by the browser's own test hook.
 */
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';
import { ACCOUNTS, signIn, useSession } from './helpers';

const origin = new URL(process.env.BASE_URL ?? 'http://localhost:3000').origin;

async function pushService(context: BrowserContext) {
  await context.grantPermissions(['notifications'], { origin });
  const ecdh = createECDH('prime256v1');
  const sub = { endpoint: `https://fcm.googleapis.com/fcm/send/test-${randomUUID()}`, keys: { p256dh: ecdh.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') } };
  await context.addInitScript((given) => {
    if (!('PushManager' in window)) return;
    // Headless browsers keep the permission at "denied" even after it was granted.
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
    const KEY = 'test-push';
    const make = () => ({ endpoint: given.endpoint, toJSON: () => given, unsubscribe: async () => { localStorage.removeItem(KEY); return true; } });
    PushManager.prototype.getSubscription = async () => (localStorage.getItem(KEY) ? make() : null) as never;
    PushManager.prototype.subscribe = async (o) => {
      if ((o?.applicationServerKey as Uint8Array).length !== 65 || !o?.userVisibleOnly) throw new Error('bad options');
      localStorage.setItem(KEY, '1');
      return make() as never;
    };
  }, sub);
  return sub;
}

test('push is turned on, shown by the browser, and turned off again', async ({ page, context }) => {
  await pushService(context);
  await useSession(page, ACCOUNTS.facility);
  await page.goto('/settings#push');
  await page.getByRole('button', { name: 'Turn on for this device' }).click();
  await expect(page.getByText('Push notifications are on for this device.')).toBeVisible();
  await page.reload();
  const list = page.getByRole('list', { name: 'Devices that receive your alerts' });
  await expect(list.getByText('This device')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on for this device' })).toHaveCount(0);

  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((found) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && found(e.registrations[0].registrationId)));
  await cdp.send('ServiceWorker.enable');
  // The page must be listening before the push is handed over: a message that nobody listens for is lost.
  const heard = await page.evaluateHandle(() => ({ message: new Promise((r) => navigator.serviceWorker.addEventListener('message', (e) => r(e.data), { once: true })) }));
  await cdp.send('ServiceWorker.deliverPushMessage', { origin, registrationId: await registration, data: JSON.stringify({ id: 'n1', title: 'مبنى المكتبة مزدحم', body: 'نص', link: '/alarms', locale: 'ar', critical: true }) });
  expect(await heard.evaluate((h) => h.message)).toEqual({ type: 'alert' }); // an open page looks at once

  await list.getByRole('button', { name: /^Turn off/ }).click();
  await expect(page.getByText('Push notifications are off for this device.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Turn on for this device' })).toBeVisible();
});

test('signing out stops push in this browser, also on the server', async ({ page, context, browser }) => {
  await pushService(context);
  await signIn(page, ACCOUNTS.ta);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Turn on for this device' }).click();
  await expect(page.getByText('Push notifications are on for this device.')).toBeVisible();
  const before = (await (await page.request.get('/api/notifications/push')).json()).devices.length;
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await page.waitForURL(/\/login/);
  expect(await page.evaluate(() => localStorage.getItem('test-push'))).toBeNull();

  const other = await browser.newContext();
  const again = await other.newPage();
  await signIn(again, ACCOUNTS.ta);
  expect((await (await again.request.get('/api/notifications/push')).json()).devices.length).toBe(before - 1);
  await other.close();
});

test('the app can be added to a home screen, and needs no sign-in for that', async ({ request }) => {
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/' });
  for (const { src } of manifest.icons) expect((await request.get(src)).headers()['content-type']).toBe('image/png');
  const worker = await request.get('/sw.js');
  expect(worker.url()).toContain('/sw.js');
  expect(worker.headers()['content-type']).toContain('javascript');
});
