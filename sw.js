// sw.js — minimal offline cache for the app shell
const CACHE = 'sotos-v41';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './css/themes.css',
  './css/kiosk.css',
  './js/app.js',
  './js/store.js',
  './js/config.js',
  './js/i18n.js',
  './js/utils.js',
  './js/themes.js',
  './js/dogs.js',
  './js/clients.js',
  './js/employees.js',
  './js/appointments.js',
  './js/agenda.js',
  './js/booking-engine.js',
  './js/booking-settings.js',
  './js/vaccines.js',
  './js/settings.js',
  './js/print.js',
  './js/kiosk.js',
  './js/finance.js',
  './js/register-wizard.js',
  './js/registro.js',
  './registro.html',
  './vendor/qrcode-generator.js',
  './vendor/heic2any.min.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/logosotos.jpg',
  './icons/logo-192.png',
  './icons/logo-512.png',
  './icons/logo-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-48.png',
  './img/welcome-dogs.webp',
  './video/paso-nombre.webp',
  './img/paso-dueno.webp',
  './img/paso-detalles.webp',
  './img/paso-raza.webp',
  './img/toy-bone.svg',
  './img/toy-ball-teal.svg',
  './img/toy-ball-pink.svg',
  './img/toy-ball-tennis.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  // Only handle our own app shell. Supabase (auth/REST/storage) and CDN requests
  // are cross-origin — let them go straight to the network (online-only data).
  if (new URL(req.url).origin !== self.location.origin) return;
  // Videos are streamed in pieces (Range requests). Leave them to the browser:
  // a service worker answering those can stall playback, and partial answers
  // can't be cached anyway.
  if (req.headers.has('range') || req.destination === 'video') return;
  // Network-first: always load the latest code when online; fall back to the
  // cached shell only when offline. (App data is online-only anyway.)
  e.respondWith(
    fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(req))
  );
});
