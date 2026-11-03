'use strict';

self.addEventListener('push', event => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch (_) {
    message = {title: '个人工作台', body: event.data ? event.data.text() : ''};
  }
  const title = String(message.title || '个人工作台').slice(0, 120);
  const body = String(message.body || '').slice(0, 500);
  const notificationId = String(message.id || 'workbench-notification');
  const url = typeof message.url === 'string' && message.url.startsWith('/') && !message.url.startsWith('//')
    ? message.url : '/';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/favicon.svg',
    badge: '/favicon.svg',
    tag: notificationId,
    data: {url},
    renotify: false
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
