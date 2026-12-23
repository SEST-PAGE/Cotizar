import { getDb, getUser, verifyPassword, isRateLimited, recordAttempt, clearAttempts, toInt,
         json, cors204, fail, parseBody } from '../_lib/helpers.js';

// El usuario elimina SU cuenta y todo lo suyo. Pide la contraseña: un token robado no basta.
// El código que se escribe en la pantalla es solo para evitar un borrado por error.
export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  if (request.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const body = await parseBody(request);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || password.length > 200) return json({ error: 'Escribe tu contraseña' }, 400);

    const sql = getDb(env);
    const clave = `eliminar:${user.id}`;
    if (await isRateLimited(sql, clave, 5, 15)) {
      return json({ error: 'Demasiados intentos. Intenta de nuevo en 15 minutos.' }, 429);
    }
    const [u] = await sql`SELECT password_hash FROM usuarios WHERE id=${user.id}`;
    if (!u || !(await verifyPassword(password, u.password_hash))) {
      await recordAttempt(sql, clave);
      return json({ error: 'La contraseña no es correcta' }, 403); // 401 cerraría la sesión
    }

    const yo = user.id;
    const sucesor = user.rol === 'admin' ? toInt(body.sucesor_id) : null;
    try {
      // Todo o nada: si algo falla no se borra nada
      await sql.transaction([
        // En fila: dos administradores que se eliminan a la vez no dejan el sistema sin ninguno
        sql`SELECT id FROM usuarios WHERE rol='admin' OR id=${sucesor}::int ORDER BY id FOR UPDATE`,
        sql`UPDATE usuarios SET rol='admin', permisos='admin' WHERE id=${sucesor}::int AND id<>${yo} AND activo=true`,
        // Si quedan usuarios, uno debe ser administrador principal; si no, la división por cero cancela todo
        sql`SELECT 1 / (CASE WHEN EXISTS(SELECT 1 FROM usuarios WHERE id<>${yo} AND activo=true)
                          AND NOT EXISTS(SELECT 1 FROM usuarios WHERE id<>${yo} AND activo=true AND rol='admin')
                        THEN 0 ELSE 1 END)`,
        // Un cliente compartido que otro usuario puso en su cotización pasa a ese usuario
        sql`UPDATE clientes c SET usuario_id=q.usuario_id
            FROM (SELECT cliente_id, MIN(usuario_id) AS usuario_id FROM cotizaciones WHERE usuario_id<>${yo} GROUP BY cliente_id) q
            WHERE c.id=q.cliente_id AND c.usuario_id=${yo}`,
        sql`DELETE FROM cotizacion_items WHERE cotizacion_id IN (SELECT id FROM cotizaciones WHERE usuario_id=${yo})`,
        sql`DELETE FROM cotizaciones WHERE usuario_id=${yo}`,
        sql`DELETE FROM clientes WHERE usuario_id=${yo}`,
        sql`DELETE FROM notes WHERE user_id=${yo}`,
        sql`DELETE FROM electrical_projects WHERE user_id=${yo}`,
        // password_resets y operaciones se borran con el usuario (ON DELETE CASCADE)
        sql`DELETE FROM usuarios WHERE id=${yo}`,
      ]);
    } catch (e) {
      if (e?.code === '22012') return json({ error: 'Elige quién queda como administrador' }, 409);
      throw e;
    }
    await clearAttempts(sql, clave).catch(() => {}); // la cuenta ya no existe: esto no debe dar error
    return json({ ok: true });
  } catch (err) {
    return fail('delete-account', err);
  }
}
