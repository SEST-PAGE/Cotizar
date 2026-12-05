import { getDb, ensureSchema, hashPassword, safeEqual, clientIp, isRateLimited, recordAttempt,
         text, json, cors204, fail, parseBody } from '../_lib/helpers.js';

// Solo para el administrador del sistema: requiere la variable ADMIN_SECRET
// (mínimo 16 caracteres). Si no está configurada, el endpoint queda deshabilitado.
export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  if (request.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const secret = env.ADMIN_SECRET;
    if (!secret || secret.length < 16) {
      console.error('[reset-password] ADMIN_SECRET no configurada (≥16 caracteres): endpoint deshabilitado');
      return json({ error: 'Función no disponible' }, 503);
    }
    const sql = getDb(env);
    await ensureSchema(sql);

    const ipKey = `reset:ip:${clientIp(request)}`;
    if (await isRateLimited(sql, ipKey, 5, 15)) return json({ error: 'Demasiados intentos' }, 429);

    const body = await parseBody(request);
    if (!safeEqual(body.admin_secret, secret)) {
      await recordAttempt(sql, ipKey);
      return json({ error: 'No autorizado' }, 401);
    }

    const email = text(body.email, 150, 'Email').toLowerCase();
    const nueva = typeof body.nueva_password === 'string' ? body.nueva_password : '';
    if (!email || !nueva) return json({ error: 'email y nueva_password requeridos' }, 400);
    if (nueva.length < 8 || nueva.length > 200) return json({ error: 'La contraseña debe tener entre 8 y 200 caracteres' }, 400);

    const hash = await hashPassword(nueva);
    // token_version+1 invalida todas las sesiones anteriores de ese usuario
    const r = await sql`UPDATE usuarios SET password_hash=${hash}, token_version=COALESCE(token_version,0)+1
                        WHERE email=${email} RETURNING id, nombre, email`;
    if (!r.length) return json({ error: 'Usuario no encontrado' }, 404);
    return json({ ok: true, usuario: r[0] });
  } catch (err) {
    return fail('reset-password', err);
  }
}
