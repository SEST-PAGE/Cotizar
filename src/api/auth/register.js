import { getDb, ensureSchema, hashPassword, signToken, safeEqual, clientIp, isRateLimited, recordAttempt,
         text, isEmail, json, cors204, fail, parseBody } from '../_lib/helpers.js';

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  if (request.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    if (env.REGISTRO_ABIERTO === 'false') return json({ error: 'El registro está deshabilitado' }, 403);

    const body = await parseBody(request);
    // IMPORTANTE: el rol NUNCA se toma de la petición.
    const nombre = text(body.nombre, 100, 'Nombre');
    const email = text(body.email, 150, 'Email').toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!nombre || !email || !password) return json({ error: 'Todos los campos son requeridos' }, 400);
    if (!isEmail(email)) return json({ error: 'Email inválido' }, 400);
    if (password.length < 8) return json({ error: 'Contraseña mínimo 8 caracteres' }, 400);
    if (password.length > 200) return json({ error: 'Contraseña demasiado larga' }, 400);

    // Código de invitación opcional (variable CODIGO_INVITACION)
    if (env.CODIGO_INVITACION && !safeEqual(String(body.codigo ?? '').trim(), env.CODIGO_INVITACION)) {
      return json({ error: 'Código de invitación incorrecto' }, 403);
    }

    const sql = getDb(env);
    await ensureSchema(sql);
    const ipKey = `register:ip:${clientIp(request)}`;
    if (await isRateLimited(sql, ipKey, 10, 60)) {
      return json({ error: 'Demasiados registros desde esta red. Intenta más tarde.' }, 429);
    }
    await recordAttempt(sql, ipKey);

    const hash = await hashPassword(password);
    // El primer usuario del sistema es administrador; todos los demás, vendedores.
    const rows = await sql`
      INSERT INTO usuarios(nombre,email,password_hash,rol,permisos)
      SELECT ${nombre}, ${email}, ${hash},
             CASE WHEN EXISTS(SELECT 1 FROM usuarios) THEN 'vendedor' ELSE 'admin' END,
             CASE WHEN EXISTS(SELECT 1 FROM usuarios) THEN 'vendedor' ELSE 'admin' END
      ON CONFLICT (email) DO NOTHING
      RETURNING id, nombre, email, rol, COALESCE(permisos,'vendedor') AS permisos, COALESCE(token_version,0) AS tv`;
    if (!rows.length) return json({ error: 'No se pudo completar el registro con esos datos' }, 400);

    const u = rows[0];
    const token = await signToken({ id: u.id, email: u.email, nombre: u.nombre, rol: u.rol, permisos: u.permisos, tv: u.tv }, env);
    return json({ token, usuario: { id: u.id, nombre: u.nombre, apellido: '', cedula: '', ruc: '', direccion: '', telefono: '', empresa_email: '', email: u.email, rol: u.rol, permisos: u.permisos } }, 201);
  } catch (err) {
    return fail('register', err);
  }
}
