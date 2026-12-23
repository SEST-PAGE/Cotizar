import { getDb, unaVez, getUser, json, cors204, parseBody, fail, text, needInt, isEmail, HttpError } from '../_lib/helpers.js';

function campos(b) {
  const nombre = text(b.nombre, 150, 'Nombre');
  if (!nombre) throw new HttpError(400, 'El nombre es requerido');
  const email = text(b.email, 150, 'Email');
  if (email && !isEmail(email)) throw new HttpError(400, 'Email inválido');
  return { nombre, empresa: text(b.empresa, 150, 'Empresa'), email,
           telefono: text(b.telefono, 20, 'Teléfono'), direccion: text(b.direccion, 1000, 'Dirección'),
           ruc_cedula: text(b.ruc_cedula, 20, 'RUC/Cédula'), notas: text(b.notas, 5000, 'Notas') };
}

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const sql = getDb(env);
    const url = new URL(request.url);
    const id = url.searchParams.get('id');

    if (request.method === 'GET') {
      if (url.searchParams.get('equipo') === '1') {
        const rows = await sql`
          SELECT c.*, u.nombre AS usuario_nombre
          FROM clientes c JOIN usuarios u ON c.usuario_id=u.id
          WHERE u.id != ${user.id} AND u.activo=true
            AND (COALESCE(u.compartir_clientes,false)=true OR COALESCE(u.compartir_datos,false)=true)
            AND (jsonb_array_length(COALESCE(u.compartir_con,'[]'::jsonb))=0
                 OR u.compartir_con @> ${JSON.stringify([user.id])}::jsonb)
          ORDER BY c.nombre ASC LIMIT 500`;
        return json(rows);
      }
      return json(await sql`SELECT * FROM clientes WHERE usuario_id=${user.id} ORDER BY nombre ASC LIMIT 500`);
    }
    if (request.method === 'POST') return await unaVez(request, sql, user, async () => {
      const c = campos(await parseBody(request));
      const r = await sql`
        INSERT INTO clientes(nombre,empresa,email,telefono,direccion,ruc_cedula,notas,usuario_id)
        VALUES(${c.nombre},${c.empresa},${c.email},${c.telefono},${c.direccion},${c.ruc_cedula},${c.notas},${user.id})
        RETURNING *`;
      return json(r[0], 201);
    });
    if (request.method === 'PUT') {
      const cid = needInt(id, 'ID requerido');
      const c = campos(await parseBody(request));
      const r = await sql`
        UPDATE clientes SET nombre=${c.nombre},empresa=${c.empresa},email=${c.email},telefono=${c.telefono},
          direccion=${c.direccion},ruc_cedula=${c.ruc_cedula},notas=${c.notas}
        WHERE id=${cid} AND usuario_id=${user.id} RETURNING *`;
      if (!r.length) return json({ error: 'No tienes permiso' }, 403);
      return json(r[0]);
    }
    if (request.method === 'DELETE') {
      const cid = needInt(id, 'ID requerido');
      const r = await sql`DELETE FROM clientes WHERE id=${cid} AND usuario_id=${user.id} RETURNING id`;
      if (!r.length) return json({ error: 'No tienes permiso' }, 403);
      return json({ success: true });
    }
    return json({ error: 'Método no permitido' }, 405);
  } catch (err) {
    return fail('clients', err);
  }
}
