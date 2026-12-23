import { getDb, ensureSchema, hashPassword, verifyPassword, DUMMY_HASH, clientIp, isRateLimited, recordAttempt,
         clearAttempts, text, json, cors204, fail, parseBody } from '../_lib/helpers.js';
import { MAX_INTENTOS } from '../_lib/recuperar.js';

// Cambia la contraseña con el código recibido por correo o entregado por el administrador
export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  if (request.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const body = await parseBody(request);
    const email = text(body.email, 150, 'Email').toLowerCase();
    const codigo = String(body.codigo ?? '').replace(/[\s-]/g, '');
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !/^\d{8}$/.test(codigo)) return json({ error: 'Escribe tu correo y el código de 8 números' }, 400);
    if (password.length < 8 || password.length > 200) return json({ error: 'La contraseña debe tener entre 8 y 200 caracteres' }, 400);

    const sql = getDb(env);
    await ensureSchema(sql);
    const ipKey = `recover:ip:${clientIp(request)}`;
    if (await isRateLimited(sql, ipKey, 20, 15)) {
      return json({ error: 'Demasiados intentos. Intenta de nuevo en 15 minutos.' }, 429);
    }

    // El intento se cuenta ANTES de comparar: varias peticiones a la vez no pasan del máximo
    const [r] = await sql`
      UPDATE password_resets p SET intentos=intentos+1 FROM usuarios u
      WHERE p.usuario_id=u.id AND u.email=${email} AND u.activo=true AND p.expira_en > NOW() AND p.intentos < ${MAX_INTENTOS}
      RETURNING p.usuario_id, p.codigo_hash`;
    const valido = await verifyPassword(codigo, r ? r.codigo_hash : DUMMY_HASH);
    const malo = async () => {
      await recordAttempt(sql, ipKey);
      return json({ error: 'El código no es correcto o ya venció. Revísalo o pide uno nuevo.' }, 400);
    };
    if (!r || !valido) return malo();

    const hash = await hashPassword(password);
    // Una sola sentencia: gasta el código y cambia la contraseña. token_version+1 cierra las sesiones abiertas
    const hecho = await sql`
      WITH usado AS (DELETE FROM password_resets WHERE usuario_id=${r.usuario_id} AND codigo_hash=${r.codigo_hash} RETURNING usuario_id)
      UPDATE usuarios SET password_hash=${hash}, token_version=COALESCE(token_version,0)+1
      WHERE id IN (SELECT usuario_id FROM usado) RETURNING id`;
    if (!hecho.length) return malo();
    await clearAttempts(sql, `login:email:${email}`);
    return json({ ok: true });
  } catch (err) {
    return fail('recover-password', err);
  }
}
