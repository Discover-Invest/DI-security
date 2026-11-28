// Новая версия кэша: при обновлении телефоны сбрасывают старые файлы и берут новый дизайн.
const CACHE_NAME = 'index-security-v2';
const ASSETS = [
    '/',
    '/index.html',
    '/css/employee.css',
    '/css/index-employee.css?v=1',
    '/js/theme.js?v=1',
    '/js/employee-app.js?v=2.7',
    '/images/index-logo-light.svg',
    '/images/index-logo-dark.svg',
    '/images/index-mark.svg',
    'https://unpkg.com/html5-qrcode'
];

// Установка: кешируем ресурсы (ошибка одного файла не ломает установку)
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) =>
            Promise.all(ASSETS.map((url) => cache.add(url).catch(() => null)))
        )
    );
    self.skipWaiting();
});

// Активация: очистка старых кешей и переход открытых вкладок на новую версию
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

// Сначала сеть (всегда свежий интерфейс), без сети — из кеша.
self.addEventListener('fetch', (event) => {
    const req = event.request;
    // API не кешируем: оффлайн-логика сканов — в самом приложении
    if (req.method !== 'GET' || req.url.includes('/api/')) {
        return;
    }

    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res && res.ok && (req.url.startsWith(self.location.origin) || req.url.includes('unpkg.com'))) {
                    const copy = res.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
                }
                return res;
            })
            .catch(() => caches.match(req).then((cached) => cached || caches.match('/')))
    );
});
