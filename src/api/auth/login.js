import { getDb, ensureSchema, signToken, verifyPassword, safeEqual, DUMMY_HASH, clientIp,
         isRateLimited, recordAttempt, clearAttempts, text, json, cors204, fail, parseBody } from '../_lib/helpers.js';
import { usarClaveCorreo } from '../_lib/recuperar.js';

export async function onRequest({ request, env, waitUntil }) {
  if (request.method === 'OPTIONS') return cors204();
  if (request.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const body = await parseBody(request);
    const email = text(body.email, 150, 'Email').toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password || password.length > 200) return json({ error: 'Email y contraseña requeridos' }, 400);

    const sql = getDb(env);
    await ensureSchema(sql);

    const ipKey = `login:ip:${clientIp(request)}`;
    const mailKey = `login:email:${email}`;
    if ((await isRateLimited(sql, ipKey, 30, 15)) || (await isRateLimited(sql, mailKey, 5, 15))) {
      return json({ error: 'Demasiados intentos fallidos. Intenta de nuevo en 15 minutos.' }, 429);
    }

    const users = await sql`
      SELECT id, nombre, COALESCE(apellido,'') AS apellido, COALESCE(cedula,'') AS cedula, COALESCE(ruc,'') AS ruc, COALESCE(direccion,'') AS direccion, COALESCE(telefono,'') AS telefono, COALESCE(empresa_email,'') AS empresa_email,
             email, password_hash, rol, COALESCE(permisos,'vendedor') AS permisos,
             COALESCE(token_version,0) AS tv
      FROM usuarios WHERE email=${email} AND activo=true`;
    const user = users[0];

    // Siempre se hace el cálculo del hash (tiempo constante, evita enumerar usuarios)
    const valid = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !valid) {
      await recordAttempt(sql, ipKey, mailKey);
      if (user && user.password_hash?.startsWith('$2')) {
        console.error(`[login] usuario ${user.id} tiene hash bcrypt antiguo: resetear con /api/auth/reset-password`);
      }
      return json({ error: 'Credenciales incorrectas' }, 401);
    }

    await clearAttempts(sql, mailKey);
    if (user.rol === 'admin') waitUntil(usarClaveCorreo(env).catch((e) => console.error('[correo]', e.message)));
    const token = await signToken(
      { id: user.id, email: user.email, nombre: user.nombre, rol: user.rol, permisos: user.permisos, tv: user.tv }, env);
    return json({ token, usuario: { id: user.id, nombre: user.nombre, apellido: user.apellido,
      cedula: user.cedula, ruc: user.ruc, direccion: user.direccion, telefono: user.telefono, empresa_email: user.empresa_email, email: user.email, rol: user.rol, permisos: user.permisos } });
  } catch (err) {
    return fail('login', err);
  }
}
