import { getDb, unaVez, getUser, json, cors204, parseBody, fail, text } from '../_lib/helpers.js';

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const sql = getDb(env);

    if (request.method === 'GET') return json(await sql`SELECT * FROM categorias ORDER BY nombre ASC`);

    if (request.method === 'POST') return await unaVez(request, sql, user, async () => {
      if (!user.isAdmin) return json({ error: 'Solo administradores pueden crear categorías' }, 403);
      const b = await parseBody(request);
      const nombre = text(b.nombre, 100, 'Nombre');
      if (!nombre) return json({ error: 'El nombre es requerido' }, 400);
      const descripcion = text(b.descripcion, 1000, 'Descripción');
      const r = await sql`INSERT INTO categorias(nombre,descripcion) VALUES(${nombre},${descripcion})
                          ON CONFLICT (nombre) DO NOTHING RETURNING *`;
      if (!r.length) return json({ error: 'Ya existe una categoría con ese nombre' }, 400);
      return json(r[0], 201);
    });
    return json({ error: 'Método no permitido' }, 405);
  } catch (err) {
    return fail('categories', err);
  }
}
