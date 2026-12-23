import { getDb, unaVez, getUser, json, cors204, parseBody, fail, text, needInt, HttpError } from '../_lib/helpers.js';

function campos(b) {
  const nombre = text(b.nombre, 200, 'Nombre');
  if (!nombre) throw new HttpError(400, 'El nombre es requerido');
  const cargas = b.cargas ?? [];
  if (!Array.isArray(cargas) || cargas.length > 500) throw new HttpError(400, 'cargas inválidas (máx. 500 elementos)');
  const cargasJson = JSON.stringify(cargas);
  if (cargasJson.length > 200000) throw new HttpError(400, 'El proyecto es demasiado grande');
  return {
    nombre,
    cliente: text(b.cliente, 200, 'Cliente') || null,
    ubicacion: text(b.ubicacion, 300, 'Ubicación') || null,
    tipo: text(b.tipo, 30, 'Tipo') || 'residencial',
    temp_f: text(b.temp_f, 10, 'Factor de temperatura') || '1.0',
    sistema: text(b.sistema, 10, 'Sistema') || '120',
    cargasJson,
  };
}

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const sql = getDb(env);
    const id = new URL(request.url).searchParams.get('id');

    if (request.method === 'GET') {
      return json(await sql`
        SELECT id, user_id, nombre, cliente, ubicacion, tipo, temp_f, sistema, cargas,
               created_at AS "createdAt", updated_at AS "updatedAt"
        FROM electrical_projects WHERE user_id=${user.id} ORDER BY updated_at DESC LIMIT 500`);
    }
    if (request.method === 'POST') return await unaVez(request, sql, user, async () => {
      const c = campos(await parseBody(request));
      const r = await sql`
        INSERT INTO electrical_projects(user_id,nombre,cliente,ubicacion,tipo,temp_f,sistema,cargas)
        VALUES(${user.id},${c.nombre},${c.cliente},${c.ubicacion},${c.tipo},${c.temp_f},${c.sistema},${c.cargasJson}::jsonb)
        RETURNING id, user_id, nombre, cliente, ubicacion, tipo, temp_f, sistema, cargas,
                  created_at AS "createdAt", updated_at AS "updatedAt"`;
      return json(r[0]);
    });
    if (request.method === 'PUT') {
      const pid = needInt(id, 'ID requerido');
      const c = campos(await parseBody(request));
      const r = await sql`
        UPDATE electrical_projects SET nombre=${c.nombre}, cliente=${c.cliente}, ubicacion=${c.ubicacion},
          tipo=${c.tipo}, temp_f=${c.temp_f}, sistema=${c.sistema}, cargas=${c.cargasJson}::jsonb, updated_at=NOW()
        WHERE id=${pid} AND user_id=${user.id}
        RETURNING id, user_id, nombre, cliente, ubicacion, tipo, temp_f, sistema, cargas,
                  created_at AS "createdAt", updated_at AS "updatedAt"`;
      if (!r.length) return json({ error: 'Proyecto no encontrado' }, 404);
      return json(r[0]);
    }
    if (request.method === 'DELETE') {
      const pid = needInt(id, 'ID requerido');
      const r = await sql`DELETE FROM electrical_projects WHERE id=${pid} AND user_id=${user.id} RETURNING id`;
      if (!r.length) return json({ error: 'Proyecto no encontrado' }, 404);
      return json({ deleted: true, id: pid });
    }
    return json({ error: 'Método no permitido' }, 405);
  } catch (err) {
    return fail('electrical-projects', err);
  }
}
