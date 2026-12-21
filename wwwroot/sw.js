/* BookLex Service Worker: офлайн-оболочка. API перекладу НЕ кэшируется (нужен интернет). */
const VERSION = 'booklex-v3';
const SHELL = [
    '/css/site.css', '/js/common.js', '/js/wordpicker.js', '/js/pdftext.js', '/js/library.js', '/js/reader.js', '/js/words.js',
    '/lib/jszip/jszip.min.js', '/lib/epubjs/epub.min.js', '/lib/pdfjs/pdf.min.js', '/lib/pdfjs/pdf.worker.min.js',
    '/manifest.webmanifest', '/icons/icon-192.png'
];

self.addEventListener('install', e => {
    e.waitUntil(caches.open(VERSION).then(c => Promise.allSettled(SHELL.map(u => c.add(u)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
    e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
    const req = e.request;
    const url = new URL(req.url);
    if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

    // Страницы: сначала сеть, при отсутствии интернета — из кэша (игнорируя ?id=…)
    if (req.mode === 'navigate') {
        e.respondWith(fetch(req).then(res => {
            // не кэшируем страницу входа, подставленную вместо запрошенной (редирект), и ошибки
            if (res.ok && !res.redirected) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
            return res;
        }).catch(() => caches.match(req, { ignoreSearch: true })));
        return;
    }

    // Статика: сначала сеть (чтобы обновления применялись сразу), при отсутствии интернета — кэш
    e.respondWith(fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
        return res;
    }).catch(() => caches.match(req, { ignoreSearch: true })));
});
