/* Folio service worker: offline shell + offline reading of articles you have opened. */
const VERSION = 'folio-v3';
const SHELL = `${VERSION}-shell`;
const API = `${VERSION}-api`;
const IMG = `${VERSION}-img`;
const FONTS = `${VERSION}-fonts`;

const SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './api.js',
  './parser.js',
  './i18n.js',
  './findbar.js',
  './motion.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './data/index.json',
  './data/feeds.json',
  './data/article_zh_01.json',
  './data/article_zh_02.json',
  './data/article_zh_03.json',
  './data/article_zh_04.json',
  './data/article_en_05.json',
  './data/article_en_06.json',
  './data/article_en_07.json',
  './data/article_en_08.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > max) await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

async function networkFirst(request, cacheName, { timeout = 6000, max = 0 } = {}) {
  const cache = await caches.open(cacheName);
  try {
    const res = await withTimeout(fetch(request), timeout);
    if (res && (res.ok || res.type === 'opaque')) {
      cache.put(request, res.clone());
      if (max) trim(cacheName, max);
    }
    return res;
  } catch (err) {
    const hit = await cache.match(request, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) {
    cache.put(request, res.clone());
    trim(cacheName, max);
  }
  return res;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  const net = fetch(request)
    .then((res) => {
      if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || net;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Same-origin app shell & data
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req, SHELL, { timeout: 4000 }));
    return;
  }

  // Wikipedia content APIs (article HTML / summaries / langlinks / search / feeds)
  if (/\.wikipedia\.org$/.test(url.hostname)) {
    if (/\/api\/rest_v1\/page\/(html|summary)\//.test(url.pathname) || /\/api\.php|\/rest\.php|\/feed\//.test(url.pathname)) {
      if (/\/page\/random\//.test(url.pathname)) return; // never cache random
      event.respondWith(networkFirst(req, API, { timeout: 9000, max: 80 }));
    }
    return;
  }

  // Wikimedia images
  if (/(^|\.)wikimedia\.org$/.test(url.hostname) && req.destination === 'image') {
    event.respondWith(cacheFirst(req, IMG, 160));
    return;
  }

  // Web fonts
  if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    event.respondWith(staleWhileRevalidate(req, FONTS));
  }
});
