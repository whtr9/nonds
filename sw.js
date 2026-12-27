const CACHE_NAME = 'nds-pwa-v5.3';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './style.css',
    './app.js',
    './storage.js',
    './manifest.webmanifest',
    './fonts/didact-gothic-latin.woff2',
    './fonts/didact-gothic-latin-ext.woff2',
    './fonts/didact-gothic-cyrillic.woff2',
    './core/desmond.js',   // Was desmume.js
    './core/desmond.wasm'  // Was desmume.wasm
];

// install event: Open cache and precache all static assets
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            console.log('Caching assets...');
            return cache.addAll(ASSETS_TO_CACHE);
        }).then(() => {
            // Call self.skipWaiting() to activate the new version immediately
            return self.skipWaiting();
        })
    );
});

// activate event: Clean up old cache versions
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName !== CACHE_NAME) {
                        console.log('Deleting old cache:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        }).then(() => {
            // Call self.clients.claim() to take control of clients immediately
            return self.clients.claim();
        })
    );
});

// fetch event: Cache First, falling back to Network strategy
self.addEventListener('fetch', (event) => {
    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            // Look up requests in local cache first for instant startup
            if (cachedResponse) {
                return cachedResponse;
            }
            return fetch(event.request);
        })
    );
});
