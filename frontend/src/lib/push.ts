'use client';

import { api } from './api-client';

export type PushDevice = { id: string; browser: string | null; system: string | null; createdAt: string; lastSentAt: string | null };
export type PushInfo = { enabled: boolean; publicKey: string | null; devices: PushDevice[] };
/** What this browser can do. `install`: an iPhone or iPad, where only a site on the home screen may send push. */
export type PushSupport = 'ready' | 'blocked' | 'install' | 'insecure' | 'unsupported';

export function pushSupport(): PushSupport {
  if (!window.isSecureContext) return 'insecure';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return Notification.permission === 'denied' ? 'blocked' : 'ready';
  // An iPad says it is a Mac, but a Mac has no touch screen.
  const ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return ios && !window.matchMedia('(display-mode: standalone)').matches ? 'install' : 'unsupported';
}

async function subscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager?.getSubscription()) ?? null;
}
const mine = async (sub: PushSubscription) => (await api<{ device: PushDevice | null }>('/notifications/push/devices/current', { method: 'POST', body: { endpoint: sub.endpoint }, background: true })).device;

/** This browser's entry in my list of devices, if push is on here. */
export async function thisDevice(): Promise<PushDevice | null> {
  const sub = await subscription();
  return sub ? mine(sub) : null;
}

/** Turns push on in this browser. Call it from a click: browsers only ask for permission then. */
export async function turnOnPush(publicKey: string): Promise<PushDevice | 'blocked' | 'dismissed' | 'refused'> {
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') return answer === 'denied' ? 'blocked' : 'dismissed';
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  // One left by someone else, or made with an older key, cannot be used again.
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const key = Uint8Array.from(atob(publicKey.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  // The browser asks its maker's push service here, which a private window or a strict network can prevent.
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }).catch(() => null);
  if (!sub) return 'refused';
  const { endpoint, keys } = sub.toJSON();
  try {
    return (await api<{ device: PushDevice }>('/notifications/push/devices', { method: 'POST', body: { endpoint, keys } })).device;
  } catch (err) {
    await sub.unsubscribe();
    throw err;
  }
}

/** Turns push off in this browser. The browser stops first, so it is off even if the server cannot be reached. */
export async function turnOffPush(): Promise<void> {
  const sub = await subscription();
  if (!sub) return;
  const device = await mine(sub).catch(() => null);
  await sub.unsubscribe();
  if (device) await api(`/notifications/push/devices/${device.id}`, { method: 'DELETE', background: true }).catch(() => undefined);
}

/** Someone else signed in here, or the device was removed from the list elsewhere: this browser stops receiving. */
export async function checkPush(): Promise<void> {
  const sub = await subscription();
  if (sub && !(await mine(sub))) await sub.unsubscribe();
}
