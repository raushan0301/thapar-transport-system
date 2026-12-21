// TTMS service worker: makes the website installable as an app.
// It deliberately caches nothing, so users always get the latest version
// and live data is never stale.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
