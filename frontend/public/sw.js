/*
 * Shows push notifications while Modaragna is closed. It does nothing else: pages and data always come from the server.
 * The message was encrypted for this browser by services/notification-service/src/push.ts.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let msg = {};
  try {
    msg = e.data.json();
  } catch {
    /* shown with the name of the site only: browsers require that every push shows something */
  }
  const ar = msg.locale === 'ar';
  e.waitUntil(
    Promise.all([
      self.registration.showNotification(msg.title || 'Modaragna · مدرجنا', {
        body: msg.body || '',
        lang: ar ? 'ar' : 'en',
        dir: ar ? 'rtl' : 'ltr',
        icon: '/icons/icon-192.png',
        badge: '/icons/badge.png',
        tag: msg.id,
        requireInteraction: msg.critical === true,
        data: { link: msg.link || '/notifications' },
      }),
      // An open page looks for new alerts at once instead of at its next check.
      self.clients.matchAll({ type: 'window' }).then((pages) => pages.forEach((p) => p.postMessage({ type: 'alert' }))),
    ]),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const home = self.location.origin;
  const wanted = new URL(e.notification.data?.link || '/notifications', home);
  const url = wanted.origin === home ? wanted.href : `${home}/notifications`;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((pages) => {
      // A page that shows something else is left alone, because it may hold a half-written form.
      const there = pages.find((p) => p.url === url);
      return there ? there.focus() : self.clients.openWindow(url);
    }),
  );
});
