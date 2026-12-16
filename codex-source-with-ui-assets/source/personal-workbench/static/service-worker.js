'use strict';

// 个人工作台 Service Worker
// 职责：① Web Push 通知（原有）② PWA 应用壳离线兜底
// 缓存策略刻意保守：只缓存壳与静态资源，绝不缓存 API / 反代（/ekko、/openlist、/hermes）。

const SHELL_CACHE = 'wb-shell-v40';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/favicon.svg',
  '/favicon.png',
  '/app-icon.svg',
  '/manifest.webmanifest',
  '/icon-192.png',
];
const BYPASS_PREFIXES = ['/api/', '/ekko/', '/openlist', '/hermes', '/control'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys => Promise.all(keys.filter(key => key !== SHELL_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PREFIXES.some(prefix => url.pathname.startsWith(prefix))) return;

  // 页面导航：网络优先，断网时回退到缓存的壳
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match('/index.html');
        return cached || Response.error();
      }),
    );
    return;
  }

  // 代码与样式：网络优先，断网回退缓存。很多模块 import 不带 ?v=，
  // 缓存优先会让旧模块代码一直粘住，出现「改完没生效」。
  if (/\.(css|js)$/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        try {
          const response = await fetch(request);
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then(cache => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        } catch (_) {
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // 图片与字体：缓存优先，后台静默更新。
  if (/\.(svg|png|webmanifest|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        const network = fetch(request)
          .then(response => {
            if (response && response.ok) {
              const copy = response.clone();
              caches.open(SHELL_CACHE).then(cache => cache.put(request, copy)).catch(() => undefined);
            }
            return response;
          })
          .catch(() => cached);
        return cached || network;
      })(),
    );
  }
});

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
    icon: '/icon-192.png',
    badge: '/icon-192.png',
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