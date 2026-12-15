// Network first, so a new deploy shows up immediately; the cache is only for poor or no connection.
const CACHE = 'shared-edit-v2';
const SHARE_CACHE = 'shared-edit-incoming'; // a shared file waiting for a slot; also named in files.js

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// The share menu POSTs here. Nothing is sent to the server.
async function receiveShare(request) {
    const form = await request.formData();
    const file = form.getAll('file').find((item) => item instanceof File && item.size > 0); // an empty field is not a file
    if (file) {
        const cache = await caches.open(SHARE_CACHE);
        await cache.put('/__share-file', new Response(file, {
            headers: {'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name)},
        }));
        return Response.redirect('/#files', 303);
    }
    const query = new URLSearchParams({'share-target': ''});
    for (const name of ['title', 'text', 'url']) {
        if (form.get(name)) query.set(name, form.get(name));
    }
    return Response.redirect('/?' + query, 303);
}

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const ours = url.origin === location.origin && !url.pathname.startsWith('/__/');
    const sdk = url.href.startsWith('https://www.gstatic.com/firebasejs/');
    if (event.request.method === 'POST' && ours && url.searchParams.has('share-target')) {
        return event.respondWith(receiveShare(event.request));
    }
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
