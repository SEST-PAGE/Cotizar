import { getDb, unaVez, getUser, json, cors204, parseBody, fail, text, toInt, toNum, needInt, HttpError } from '../_lib/helpers.js';

const sinCosto = (m) => { const { precio_costo, margen_ganancia, ...resto } = m; return resto; };

function campos(b) {
  const nombre = text(b.nombre, 200, 'Nombre');
  if (!nombre) throw new HttpError(400, 'El nombre es requerido');
  return {
    nombre,
    descripcion: text(b.descripcion, 2000, 'Descripción'),
    categoria_id: toInt(b.categoria_id),
    unidad: text(b.unidad, 20, 'Unidad') || 'unidad',
    precio_costo: toNum(b.precio_costo, 0, 9999999.99, 0),
    precio_venta: toNum(b.precio_venta, 0, 9999999.99, 0),
    stock: Math.trunc(toNum(b.stock, -2000000000, 2000000000, 0)),
  };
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
      const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
      const pat = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;   // escapa comodines LIKE
      const cat = toInt(url.searchParams.get('categoria'));
      const limit = Math.min(2000, Math.max(1, toInt(url.searchParams.get('limit')) || 2000));
      const page = Math.min(100000, toInt(url.searchParams.get('page')) || 1);
      const off = (page - 1) * limit;
      const mats = await sql`
        SELECT m.*, c.nombre AS categoria_nombre
        FROM materiales m LEFT JOIN categorias c ON m.categoria_id=c.id
        WHERE m.activo=true
          AND (${pat}::text IS NULL OR m.nombre ILIKE ${pat} OR m.codigo ILIKE ${pat})
          AND (${cat}::int IS NULL OR m.categoria_id=${cat})
        ORDER BY m.nombre LIMIT ${limit} OFFSET ${off}`;
      const cats = await sql`SELECT * FROM categorias ORDER BY nombre`;
      // El precio de costo y el margen solo los ve un administrador
      return json({ materiales: user.isAdmin ? mats : mats.map(sinCosto), categorias: cats });
    }

    // Crear / editar / eliminar: solo administradores
    if (!user.isAdmin) return json({ error: 'Solo los administradores pueden modificar materiales' }, 403);

    if (request.method === 'POST') return await unaVez(request, sql, user, async () => {
      const b = await parseBody(request);
      const codigo = text(b.codigo, 50, 'Código');
      if (!codigo || b.precio_venta === undefined) return json({ error: 'Código, nombre y precio son requeridos' }, 400);
      const c = campos(b);
      const r = await sql`
        INSERT INTO materiales(codigo,nombre,descripcion,categoria_id,unidad,precio_costo,precio_venta,stock)
        VALUES(${codigo},${c.nombre},${c.descripcion},${c.categoria_id},${c.unidad},${c.precio_costo},${c.precio_venta},${c.stock})
        RETURNING *`;
      return json(r[0], 201);
    });
    if (request.method === 'PUT') {
      const mid = needInt(id, 'ID requerido');
      const c = campos(await parseBody(request));
      const r = await sql`
        UPDATE materiales SET nombre=${c.nombre},descripcion=${c.descripcion},categoria_id=${c.categoria_id},
          unidad=${c.unidad},precio_costo=${c.precio_costo},precio_venta=${c.precio_venta},
          stock=${c.stock},actualizado_en=NOW()
        WHERE id=${mid} RETURNING *`;
      if (!r.length) return json({ error: 'Material no encontrado' }, 404);
      return json(r[0]);
    }
    if (request.method === 'DELETE') {
      const mid = needInt(id, 'ID requerido');
      await sql`UPDATE materiales SET activo=false WHERE id=${mid}`;
      return json({ success: true });
    }
    return json({ error: 'Método no permitido' }, 405);
  } catch (err) {
    return fail('materials', err);
  }
}
