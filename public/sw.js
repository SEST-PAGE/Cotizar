// ══════════════════════════════════════════════════════════════
//  SEST · Service Worker  v1.13
//  Estrategia:
//    • Assets estáticos  → Cache First  (rápido, offline OK)
//    • Llamadas /api/*   → SOLO red (nunca se cachean: contienen datos privados de cada usuario)
//    • Resto             → Network First con fallback a cache
// ══════════════════════════════════════════════════════════════

const CACHE_NAME   = 'sest-v1.13';
// Sin .html: Cloudflare redirige /dashboard.html y una respuesta redirigida no sirve para abrir una página
const OFFLINE_PAGE = '/dashboard';

// Archivos que se precargan al instalar el SW
const PRECACHE_ASSETS = [
  '/',
  '/dashboard',
  '/style.css',
  '/offline-sync.js',
  '/IVAConfig.js',
  '/PdfComun.js',
  '/BalanceCargas.js',
  '/CalcComun.js',
  '/Cables.js',
  '/Protecciones.js',
  '/Tuberias.js',
  '/logo.jpg',
  '/logo_doc.jpg',
  '/logo_Pantalla.jpg',
  '/vendor/lucide-0.460.0.min.js',
  '/vendor/html2pdf-0.10.1.bundle.min.js',
  '/vendor/jspdf-2.5.1.umd.min.js',
  '/vendor/jspdf-autotable-3.5.31.min.js',
];

// La app de Android, sin internet, responde con la copia de la web que lleva dentro
// (cabecera X-Copia). Sirve si aquí no hay nada, pero no reemplaza lo ya guardado.
const esCopia = r => r.headers.has('X-Copia');

// ── INSTALL: precarga assets clave ───────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      // Uno por uno: si alguno falla no se pierden los demás
      return Promise.allSettled(
        PRECACHE_ASSETS.map(url => cache.add(new Request(url, { cache: 'reload' })))
      );
    }).then(() => self.skipWaiting())
  );
});

// ── ACTIVATE: elimina caches viejos ──────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// ── FETCH: estrategia por tipo de recurso ─────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Ignorar peticiones que no son GET (POST, PUT, DELETE, etc.)
  if (request.method !== 'GET') return;

  // Ignorar extensiones de Chrome y peticiones no-http
  if (!url.protocol.startsWith('http')) return;
  if (url.pathname.startsWith('/chrome-extension')) return;

  // Descarga de la app: redirige a GitHub
  if (url.pathname === '/app') return;

  // Otros sitios (fuentes de Google): los maneja el navegador
  if (url.origin !== self.location.origin) return;

  // ── /api/* → solo red. NUNCA cachear: la caché no distingue usuarios y
  //    en un equipo compartido filtraría clientes/cotizaciones de otra sesión.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkOnly(request));
    return;
  }

  // ── Assets estáticos → Cache First ────────────────────────
  const isStaticAsset = /\.(js|css|woff2?|ttf|otf|eot|jpg|jpeg|png|gif|svg|ico|webp)$/i.test(url.pathname);
  if (isStaticAsset) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // ── HTML y resto → Network First con fallback ─────────────
  event.respondWith(networkFirstWithFallback(request, event));
});

// ─────────────────────────────────────────────────────────────
//  Helpers de estrategia
// ─────────────────────────────────────────────────────────────

/** Cache First: devuelve caché si existe, si no va a red y guarda */
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.status === 200) {
      if (esCopia(response)) return await caches.match(request, { ignoreSearch: true }) || response;
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
      // Las versiones anteriores del mismo archivo (?v=) ya no se usan
      const { pathname } = new URL(request.url);
      for (const vieja of await cache.keys()) {
        if (vieja.url !== request.url && new URL(vieja.url).pathname === pathname) cache.delete(vieja);
      }
    }
    return response;
  } catch {
    // Sin red y sin esa versión exacta: sirve la que haya
    const otra = await caches.match(request, { ignoreSearch: true });
    if (otra) return otra;
    return new Response('Recurso no disponible offline', { status: 503 });
  }
}

/** Solo red: sin caché. Si no hay conexión devuelve un JSON de error */
async function networkOnly(request) {
  try {
    return await fetch(request);
  } catch {
    return new Response(
      JSON.stringify({ error: 'Sin conexión con el servidor' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

/** Network First con fallback a página offline para navegación */
async function networkFirstWithFallback(request, event) {
  const deRed = fetch(request).then(async response => {
    if (response && response.status === 200) {
      if (esCopia(response)) return await caches.match(request) || response;
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  });
  event.waitUntil(deRed.catch(() => {}));
  try {
    // Con señal muy débil no se espera más de 5 s si ya hay copia
    const cached = await caches.match(request);
    if (!cached) return await deRed;
    return await Promise.race([deRed, new Promise(ok => setTimeout(() => ok(cached.clone()), 5000))]);
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    // Fallback: mostrar dashboard cacheado (solo al abrir una página)
    const fallback = request.mode === 'navigate' && await caches.match(OFFLINE_PAGE);
    if (fallback) return fallback;
    return new Response(
      '<h1 style="font-family:sans-serif;padding:2rem">Sin conexión</h1>',
      { status: 503, headers: { 'Content-Type': 'text/html' } }
    );
  }
}

// ── Mensaje desde la página para forzar actualización ─────────
self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});