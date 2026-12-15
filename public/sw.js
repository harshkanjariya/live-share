// Network first, so a new deploy shows up immediately; the cache is for poor or no connection.
const CACHE = 'shared-edit-v3';
const SHARE_CACHE = 'shared-edit-incoming'; // a shared file waiting for a slot; also named in files.js
const SLOW_MS = 2500; // after this, open from the cache rather than wait

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Keeps what was shared and returns the address to open next.
async function saveShare(form) {
    const file = form.getAll('file').find((item) => item instanceof File && item.size > 0); // an empty field is not a file
    if (file) {
        const cache = await caches.open(SHARE_CACHE);
        await cache.put('/__share-file', new Response(file, {
            headers: {'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name)},
        }));
        return '/#files';
    }
    const query = new URLSearchParams({'share-target': ''});
    for (const name of ['title', 'text', 'url']) {
        if (form.get(name)) query.set(name, form.get(name));
    }
    return '/?' + query;
}

const WAITING_PAGE = `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Shared Edit</title>
<style>body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;font-family:system-ui,sans-serif}
i{width:32px;height:32px;border:3px solid #8884;border-top-color:#15803d;border-radius:50%;animation:s .8s linear infinite}@keyframes s{to{transform:rotate(360deg)}}</style>
<body><i></i><p id="message">Receiving…</p>`;

// The share menu POSTs here. Nothing is sent to the server.
// A large video takes a while to copy, so show a waiting page at once and move on when it's done.
function receiveShare(event) {
    const form = event.request.formData();
    const encoder = new TextEncoder();
    let finished;
    event.waitUntil(new Promise((resolve) => finished = resolve));
    const body = new ReadableStream({
        async start(controller) {
            controller.enqueue(encoder.encode(WAITING_PAGE));
            try {
                const next = JSON.stringify(await saveShare(await form)).replaceAll('<', '\\u003c');
                controller.enqueue(encoder.encode(`<script>location.replace(${next})</script>`));
            } catch (error) {
                console.error(error);
                controller.enqueue(encoder.encode('<script>message.textContent = "Couldn\'t receive that. Check free space on your phone and try again."; document.querySelector("i").remove()</script><p><a href="/">Open Shared Edit</a></p>'));
            }
            controller.close();
            finished();
        },
    });
    return new Response(body, {headers: {'Content-Type': 'text/html; charset=utf-8'}});
}

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const ours = url.origin === location.origin && !url.pathname.startsWith('/__/');
    const sdk = url.href.startsWith('https://www.gstatic.com/firebasejs/');
    if (event.request.method === 'POST' && ours && url.searchParams.has('share-target')) {
        return event.respondWith(receiveShare(event));
    }
    if (event.request.method !== 'GET' || !(ours || sdk)) return;

    // never store shared text in the cache key
    const key = event.request.mode === 'navigate' ? '/' : event.request;
    const cached = caches.open(CACHE).then((cache) => cache.match(key));
    const fresh = fetch(event.request).then(async (response) => {
        if (response.ok) await (await caches.open(CACHE)).put(key, response.clone());
        return response;
    });
    event.waitUntil(fresh.catch(() => {}));

    event.respondWith((async () => {
        // SDK addresses include the version, so a saved copy never goes stale
        if (sdk) return (await cached) || fresh;
        const slow = new Promise((resolve) => setTimeout(resolve, SLOW_MS)).then(() => cached);
        try {
            return (await Promise.race([fresh, slow])) || await fresh;
        } catch (error) {
            const saved = await cached;
            if (saved) return saved;
            throw error;
        }
    })());
});
