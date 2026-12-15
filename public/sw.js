// Network first, so a new deploy shows up immediately; the cache is only for poor or no connection.
const CACHE = 'hkapp-v1';

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const ours = url.origin === location.origin && !url.pathname.startsWith('/__/');
    const sdk = url.href.startsWith('https://www.gstatic.com/firebasejs/');
    if (event.request.method !== 'GET' || !(ours || sdk)) return;

    // never store shared text in the cache key
    const key = event.request.mode === 'navigate' ? '/' : event.request;
    event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        try {
            const response = await fetch(event.request);
            if (response.ok) await cache.put(key, response.clone());
            return response;
        } catch (error) {
            const cached = await cache.match(key);
            if (cached) return cached;
            throw error;
        }
    })());
});
