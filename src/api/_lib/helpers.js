// ─────────────────────────────────────────────────────────────
//  Utilidades compartidas del backend (Cloudflare Pages Functions)
//  Este archivo se empaqueta con `npm run build` → functions/api/
// ─────────────────────────────────────────────────────────────
import { neon } from '@neondatabase/serverless';
import { SignJWT, jwtVerify } from 'jose';

// ── Errores controlados ──────────────────────────────────────
export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ── Base de datos ────────────────────────────────────────────
export function getDb(env) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL no configurada');
  return neon(env.DATABASE_URL);
}

// Migraciones idempotentes: se ejecutan UNA vez por isolate (no por petición)
let schemaPromise = null;
export function ensureSchema(sql) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const stmts = [
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS permisos VARCHAR(20) DEFAULT 'vendedor'`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS apellido VARCHAR(100) DEFAULT ''`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cedula VARCHAR(20) DEFAULT ''`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ruc VARCHAR(20) DEFAULT ''`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS direccion VARCHAR(250) DEFAULT ''`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS telefono VARCHAR(30) DEFAULT ''`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS empresa_email VARCHAR(150) DEFAULT ''`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS compartir_datos BOOLEAN DEFAULT false`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS compartir_cotizaciones BOOLEAN DEFAULT false`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS compartir_clientes BOOLEAN DEFAULT false`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS compartir_con JSONB DEFAULT '[]'`,
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS modulos_config JSONB DEFAULT '{"notas":true,"calculadora":true,"cotizaciones":true}'::jsonb`,
        // Se incrementa al cambiar la contraseña → invalida los tokens anteriores
        sql`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS token_version INTEGER DEFAULT 0`,
        // IVA de cada ítem. NULL = cotización anterior a este campo: vale la tasa general de la cotización
        sql`ALTER TABLE cotizacion_items ADD COLUMN IF NOT EXISTS iva_pct DECIMAL(5,2)`,
        sql`ALTER TABLE notes ADD COLUMN IF NOT EXISTS meta JSONB DEFAULT '{}'::jsonb`,
        sql`CREATE TABLE IF NOT EXISTS electrical_projects (
              id SERIAL PRIMARY KEY, user_id INTEGER, nombre TEXT NOT NULL, cliente TEXT, ubicacion TEXT,
              tipo TEXT DEFAULT 'residencial', temp_f TEXT DEFAULT '1.0', sistema TEXT DEFAULT '120',
              cargas JSONB NOT NULL DEFAULT '[]', created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`,
        // Límite de intentos (login / registro / reset)
        sql`CREATE TABLE IF NOT EXISTS login_attempts (
              id BIGSERIAL PRIMARY KEY, clave VARCHAR(255) NOT NULL, creado_en TIMESTAMPTZ DEFAULT NOW())`,
        sql`CREATE INDEX IF NOT EXISTS idx_login_attempts_clave ON login_attempts(clave, creado_en)`,
        // Código vigente para recuperar la contraseña (uno por usuario)
        sql`CREATE TABLE IF NOT EXISTS password_resets (
              usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE, codigo_hash TEXT NOT NULL,
              expira_en TIMESTAMPTZ NOT NULL, intentos INTEGER NOT NULL DEFAULT 0)`,
        // Altas ya atendidas: la app puede reenviar una si se cortó la señal antes de recibir la respuesta
        sql`CREATE TABLE IF NOT EXISTS operaciones (
              usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE, clave VARCHAR(40) NOT NULL,
              estado INTEGER, respuesta JSONB, creado_en TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (usuario_id, clave))`,
        // Numeración de cotizaciones sin colisiones
        sql`CREATE SEQUENCE IF NOT EXISTS cotizacion_seq`,
      ];
      for (const s of stmts) {
        try { await s; } catch (e) { console.error('[schema]', e.message); }
      }
    })().catch((e) => { schemaPromise = null; throw e; });
  }
  return schemaPromise;
}

// ── JWT ──────────────────────────────────────────────────────
function getSecret(env) {
  const s = env.JWT_SECRET;
  if (!s || s.length < 32) {
    throw new Error('JWT_SECRET no configurada o demasiado corta (mínimo 32 caracteres)');
  }
  return new TextEncoder().encode(s);
}

export async function signToken(payload, env) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(getSecret(env));
}

// Valida el token Y consulta la BD: cuenta activa, rol vigente y versión de token.
// Devuelve null si algo falla. Nunca confía en el rol que viene dentro del token.
export async function getUser(request, env) {
  try {
    const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
    if (!m) return null;
    const { payload } = await jwtVerify(m[1].trim(), getSecret(env), { algorithms: ['HS256'] });
    if (!Number.isSafeInteger(payload.id)) return null;
    const sql = getDb(env);
    await ensureSchema(sql);
    const rows = await sql`
      SELECT id, nombre, email, rol, COALESCE(permisos,'vendedor') AS permisos,
             COALESCE(token_version,0) AS tv
      FROM usuarios WHERE id=${payload.id} AND activo=true`;
    if (!rows.length) return null;
    const u = rows[0];
    if ((payload.tv ?? 0) !== u.tv) return null;
    return { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, permisos: u.permisos,
             isAdmin: u.rol === 'admin' || u.permisos === 'admin' };
  } catch (e) {
    if (/JWT_SECRET/.test(e.message)) console.error('[auth]', e.message);
    return null;
  }
}

// ── Contraseñas (PBKDF2-SHA256) ──────────────────────────────
// Cloudflare Workers limita PBKDF2 a 100 000 iteraciones como máximo.
const PBKDF2_ITERATIONS = 100000;
const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');

async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2:${hex(salt)}:${await derive(password, salt)}`;
}

// Comparación en tiempo constante
export function safeEqual(a, b) {
  const x = new TextEncoder().encode(String(a ?? ''));
  const y = new TextEncoder().encode(String(b ?? ''));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Hash ficticio: permite gastar el mismo tiempo cuando el usuario no existe
export const DUMMY_HASH = `pbkdf2:${'00'.repeat(16)}:${'00'.repeat(32)}`;

export async function verifyPassword(password, stored) {
  try {
    if (typeof stored !== 'string' || !stored.startsWith('pbkdf2:')) return false;
    const [, saltHex, hashHex] = stored.split(':');
    const salt = new Uint8Array((saltHex.match(/.{2}/g) || []).map((b) => parseInt(b, 16)));
    return safeEqual(await derive(password, salt), hashHex);
  } catch { return false; }
}

// ── Límite de intentos ───────────────────────────────────────
export function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || 'desconocida';
}
export async function isRateLimited(sql, clave, max, minutos) {
  const r = await sql`SELECT COUNT(*)::int AS n FROM login_attempts
                      WHERE clave=${clave} AND creado_en > NOW() - make_interval(mins => ${minutos}::int)`;
  return r[0].n >= max;
}
export async function recordAttempt(sql, ...claves) {
  for (const c of claves) await sql`INSERT INTO login_attempts(clave) VALUES(${c})`;
  if (Math.random() < 0.05) await sql`DELETE FROM login_attempts WHERE creado_en < NOW() - INTERVAL '1 day'`;
}
export async function clearAttempts(sql, clave) {
  await sql`DELETE FROM login_attempts WHERE clave=${clave}`;
}

// ── Altas sin repetir ────────────────────────────────────────
// Con la cabecera X-Operacion, la misma alta enviada dos veces se guarda una sola vez.
export async function unaVez(request, sql, user, crear) {
  const clave = request.headers.get('x-operacion');
  if (!clave || !/^[\w-]{8,40}$/.test(clave)) return crear();
  // Se reserva antes de guardar; una reserva sin terminar se puede retomar a los 2 minutos
  const mia = await sql`
    INSERT INTO operaciones(usuario_id,clave) VALUES(${user.id},${clave})
    ON CONFLICT (usuario_id,clave) DO UPDATE SET creado_en=NOW()
      WHERE operaciones.estado IS NULL AND operaciones.creado_en < NOW() - INTERVAL '2 minutes'
    RETURNING clave`;
  if (!mia.length) {
    const [o] = await sql`SELECT estado, respuesta FROM operaciones WHERE usuario_id=${user.id} AND clave=${clave}`;
    return o?.estado ? json(o.respuesta, o.estado) : json({ error: 'La operación sigue en proceso' }, 429);
  }
  let res;
  try { res = await crear(); } finally {
    if (!res?.ok) await sql`DELETE FROM operaciones WHERE usuario_id=${user.id} AND clave=${clave}`;
  }
  if (res.ok) {
    await sql`UPDATE operaciones SET estado=${res.status}, respuesta=${await res.clone().text()}::jsonb WHERE usuario_id=${user.id} AND clave=${clave}`;
    if (Math.random() < 0.02) await sql`DELETE FROM operaciones WHERE creado_en < NOW() - INTERVAL '60 days'`;
  }
  return res;
}

// ── Validación de entradas ───────────────────────────────────
// Texto: lanza 400 si excede el máximo (evita truncados silenciosos y errores 500 de la BD)
export function text(v, max, label = 'Campo') {
  if (v == null) return '';
  const s = String(v).trim();
  if (s.length > max) throw new HttpError(400, `${label} demasiado largo (máx. ${max} caracteres)`);
  return s;
}
// Entero positivo ESTRICTO: acepta 12 o "12", rechaza "12abc", "1; DROP…", 1.5, -3
export function toInt(v) {
  let n = null;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\d{1,15}$/.test(v.trim())) n = Number(v.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
export function toNum(v, min, max, def = 0) {
  const n = Number.parseFloat(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}
export const round2 = (n) => Math.round(n * 100) / 100;
export function isEmail(e) {
  return typeof e === 'string' && e.length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}
export function needInt(v, msg = 'ID inválido') {
  const n = toInt(v);
  if (!n) throw new HttpError(400, msg);
  return n;
}

// ── Respuestas ───────────────────────────────────────────────
// Las cabeceras CORS las añade functions/api/_middleware.js
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
export function cors204() { return new Response(null, { status: 204 }); }

// Respuesta de error segura: nunca expone err.message de la BD/librerías
export function fail(tag, err) {
  if (err instanceof HttpError) return json({ error: err.message }, err.status);
  if (err && err.code === '23505') return json({ error: 'El registro ya existe (valor duplicado)' }, 409);
  if (err && err.code === '23503') return json({ error: 'Referencia inválida (registro relacionado no existe)' }, 400);
  if (err && err.code === '22003') return json({ error: 'Un valor numérico está fuera de rango' }, 400);
  console.error(`[${tag}]`, err);
  return json({ error: 'Error interno del servidor' }, 500);
}

export async function parseBody(request) {
  try {
    const raw = await request.text();
    if (raw.length > 1_000_000) throw new HttpError(413, 'Petición demasiado grande');
    const b = JSON.parse(raw);
    return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return {};
  }
}
