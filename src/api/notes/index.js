import { getDb, unaVez, getUser, json, cors204, parseBody, fail, text, needInt, HttpError } from '../_lib/helpers.js';


const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function limpiarFecha(f) {
  if (f === undefined || f === null || f === '') return new Date().toISOString().split('T')[0];
  if (typeof f !== 'string' || !FECHA_RE.test(f) || Number.isNaN(Date.parse(f))) throw new HttpError(400, 'Fecha inválida (AAAA-MM-DD)');
  return f;
}
function limpiarMeta(m) {
  if (m === undefined || m === null) return '{}';
  if (typeof m !== 'object' || Array.isArray(m)) throw new HttpError(400, 'meta debe ser un objeto');
  const s = JSON.stringify(m);
  if (s.length > 20000) throw new HttpError(400, 'meta demasiado grande');
  return s;
}

export async function onRequestGet({ env, request }) {
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const sql = getDb(env);
    return json(await sql`
      SELECT id, titulo, contenido, fecha, creado_en, updated_at, COALESCE(meta,'{}'::jsonb) AS meta
      FROM notes WHERE user_id=${user.id} ORDER BY fecha DESC, creado_en DESC LIMIT 2000`);
  } catch (e) { return fail('notes GET', e); }
}

export async function onRequestPost({ env, request }) {
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const b = await parseBody(request);
    const titulo = text(b.titulo, 300, 'Título');
    const contenido = text(b.contenido, 100000, 'Contenido');
    if (!titulo || !contenido) return json({ error: 'Título y contenido son obligatorios' }, 400);
    const fecha = limpiarFecha(b.fecha);
    const meta = limpiarMeta(b.meta);
    const sql = getDb(env);
    return await unaVez(request, sql, user, async () => {
      const [nota] = await sql`
        INSERT INTO notes (user_id, titulo, contenido, fecha, meta)
        VALUES (${user.id}, ${titulo}, ${contenido}, ${fecha}, ${meta}::jsonb)
        RETURNING id, titulo, contenido, fecha, creado_en, updated_at, COALESCE(meta,'{}'::jsonb) AS meta`;
      return json(nota, 201);
    });
  } catch (e) { return fail('notes POST', e); }
}

export async function onRequestPut({ env, request }) {
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const id = needInt(new URL(request.url).searchParams.get('id'), 'ID requerido');
    const b = await parseBody(request);
    const sql = getDb(env);

    let rows;
    if (b.titulo !== undefined && b.contenido !== undefined) {
      const titulo = text(b.titulo, 300, 'Título');
      const contenido = text(b.contenido, 100000, 'Contenido');
      if (!titulo || !contenido) return json({ error: 'Título y contenido son obligatorios' }, 400);
      const fecha = limpiarFecha(b.fecha);
      const meta = limpiarMeta(b.meta);
      rows = await sql`
        UPDATE notes SET titulo=${titulo}, contenido=${contenido}, fecha=${fecha},
          meta=${meta}::jsonb, updated_at=NOW()
        WHERE id=${id} AND user_id=${user.id}
        RETURNING id, titulo, contenido, fecha, creado_en, updated_at, COALESCE(meta,'{}'::jsonb) AS meta`;
    } else {
      const meta = limpiarMeta(b.meta);
      rows = await sql`
        UPDATE notes SET meta=${meta}::jsonb, updated_at=NOW()
        WHERE id=${id} AND user_id=${user.id}
        RETURNING id, titulo, contenido, fecha, creado_en, updated_at, COALESCE(meta,'{}'::jsonb) AS meta`;
    }
    if (!rows.length) return json({ error: 'Nota no encontrada o sin permisos' }, 404);
    return json(rows[0]);
  } catch (e) { return fail('notes PUT', e); }
}

export async function onRequestDelete({ env, request }) {
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const id = needInt(new URL(request.url).searchParams.get('id'), 'ID requerido');
    const sql = getDb(env);
    const r = await sql`DELETE FROM notes WHERE id=${id} AND user_id=${user.id} RETURNING id`;
    if (!r.length) return json({ error: 'Nota no encontrada o sin permisos' }, 404);
    return json({ success: true, message: 'Nota eliminada' });
  } catch (e) { return fail('notes DELETE', e); }
}

export async function onRequestOptions() { return cors204(); }
