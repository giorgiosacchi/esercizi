'use strict';
const page = new URL('./index.html', self.location);
const home = new URL('./', self.location);
const prefix = 'unige-inf:' + page.href + ':';
const cacheName = prefix + '3';
const assets = ['./inf.webmanifest','./inf-icon-192.png','./inf-icon-512.png','./fogli-aifa.js?v=2','./scansione-aifa.js?v=1'].map(path => new URL(path, self.location).href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(['./index.html','./inf.webmanifest','./inf-icon-192.png','./inf-icon-512.png','./fogli-aifa.js?v=2','./scansione-aifa.js?v=1'].map(path => new Request(new URL(path, self.location), {cache:'reload'})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const target = new URL(event.request.url);
  if (assets.includes(target.href)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(target.href)).then(saved => saved || fetch(event.request)));
    return;
  }
  if (event.request.mode !== 'navigate') return;
  if (target.origin !== page.origin || (target.pathname !== page.pathname && target.pathname !== home.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(event.request);
      if (response.ok) {
        try { await cache.put(page.href, response.clone()); } catch {}
      }
      return response;
    } catch (error) {
      return (await cache.match(page.href)) || Response.error();
    }
  })());
});
