// Middleware de /api/*: CORS restringido + cabeceras de seguridad.
// Orígenes permitidos: el propio sitio, la app nativa (Capacitor) y los listados
// en la variable de entorno ALLOWED_ORIGINS (separados por coma).
const DEFAULT_ORIGINS = [
  'https://cotizador-sest.pages.dev',
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
];

export async function onRequest(context) {
  const { request, env } = context;
  const origin = request.headers.get('Origin');
  const extra = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const allowed = new Set([...DEFAULT_ORIGINS, ...extra, new URL(request.url).origin]);
  const originOk = !!origin && allowed.has(origin);

  const cors = {};
  if (originOk) {
    cors['Access-Control-Allow-Origin'] = origin;
    cors['Access-Control-Allow-Methods'] = 'GET,POST,PUT,DELETE,OPTIONS';
    cors['Access-Control-Allow-Headers'] = 'Content-Type,Authorization';
    cors['Access-Control-Max-Age'] = '86400';
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors, Vary: 'Origin' } });
  }

  const res = await context.next();
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  out.headers.append('Vary', 'Origin');
  out.headers.set('X-Content-Type-Options', 'nosniff');
  out.headers.set('Referrer-Policy', 'no-referrer');
  if (!out.headers.has('Cache-Control')) out.headers.set('Cache-Control', 'no-store');
  return out;
}
