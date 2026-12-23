import { getDb, unaVez, getUser, json, cors204, parseBody, fail, text, toInt, toNum, round2, needInt, HttpError } from '../_lib/helpers.js';

const ESTADOS = ['borrador', 'enviada', 'aprobada', 'rechazada', 'facturada'];
const MAX_ITEMS = 300;
const MAX_MONTO = 99999999.99; // DECIMAL(10,2)

// Valida y normaliza los ítems; los totales SIEMPRE se calculan aquí, nunca se confía en el cliente.
// ivaDef: tasa para los ítems que no traen la suya.
function limpiarItems(items, ivaDef) {
  if (!Array.isArray(items)) throw new HttpError(400, 'items debe ser una lista');
  if (items.length > MAX_ITEMS) throw new HttpError(400, `Máximo ${MAX_ITEMS} ítems por cotización`);
  return items.map((i) => {
    const it = i && typeof i === 'object' ? i : {};
    const cant = it.cantidad === undefined || it.cantidad === null || it.cantidad === '' ? 1 : Number(it.cantidad);
    const prec = it.precio_unitario === undefined || it.precio_unitario === null || it.precio_unitario === '' ? 0 : Number(it.precio_unitario);
    // Fuera de rango = error explícito (no se recorta en silencio un monto)
    if (!Number.isFinite(cant) || cant < 0 || cant > 1e6) throw new HttpError(400, 'Cantidad inválida (0 – 1 000 000)');
    if (!Number.isFinite(prec) || prec < 0 || prec > 1e7) throw new HttpError(400, 'Precio unitario inválido (0 – 10 000 000)');
    const cantidad = round2(cant);
    const precio = round2(prec);
    const desc = round2(toNum(it.descuento_pct, 0, 100, 0));
    const sinIva = it.iva_pct === undefined || it.iva_pct === null || it.iva_pct === '';
    const iva = sinIva ? ivaDef : Number(it.iva_pct);
    if (!Number.isFinite(iva) || iva < 0 || iva > 100) throw new HttpError(400, 'IVA del ítem inválido (0 – 100)');
    const subtotal = round2(cantidad * precio * (1 - desc / 100));
    if (subtotal > MAX_MONTO) throw new HttpError(400, 'El monto de un ítem excede el máximo permitido');
    return {
      material_id: toInt(it.material_id), descripcion: text(it.descripcion, 300, 'Descripción del ítem'),
      cantidad, unidad: text(it.unidad, 20, 'Unidad') || 'unidad', precio_unitario: precio,
      descuento_pct: desc, iva_pct: round2(iva), _sub: subtotal,
    };
  });
}

// Tasa de IVA de la cotización: la de los ítems si es la misma en todos; si no, el promedio
// ponderado por subtotal (el descuento general rebaja a todos por igual).
function tasaIva(items, sub, ivaDef) {
  const tasas = new Set(items.map((i) => i.iva_pct));
  if (!tasas.size) return ivaDef;
  if (tasas.size === 1) return [...tasas][0];
  return sub > 0 ? items.reduce((s, i) => s + i._sub * i.iva_pct, 0) / sub : 0;
}

function totales(items, descuentoPct, ivaDef) {
  const sub = round2(items.reduce((s, i) => s + i._sub, 0));
  const dv = round2(sub * (descuentoPct / 100));
  const base = sub - dv;
  const tasa = tasaIva(items, sub, ivaDef);
  const iv = round2(base * (tasa / 100));
  const total = round2(base + iv);
  if (total > MAX_MONTO || sub > MAX_MONTO) throw new HttpError(400, 'El total excede el máximo permitido');
  return { sub, dv, iv, ip: round2(tasa), total };
}

// ¿Puede este usuario usar ese cliente? (propio, o compartido con él)
async function clienteAccesible(sql, user, cid) {
  const r = await sql`
    SELECT c.id FROM clientes c LEFT JOIN usuarios u ON c.usuario_id=u.id
    WHERE c.id=${cid} AND (
      c.usuario_id=${user.id} OR (u.id IS NOT NULL AND u.activo=true
        AND (COALESCE(u.compartir_clientes,false) OR COALESCE(u.compartir_datos,false))
        AND (jsonb_array_length(COALESCE(u.compartir_con,'[]'::jsonb))=0
             OR u.compartir_con @> ${JSON.stringify([user.id])}::jsonb)))`;
  return r.length > 0;
}

async function resolverCliente(sql, user, raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const cid = toInt(raw);
  if (!cid) throw new HttpError(400, 'cliente_id inválido');
  if (!(await clienteAccesible(sql, user, cid))) throw new HttpError(403, 'No tienes acceso a ese cliente');
  return cid;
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
      // Todo lo que el usuario puede ver, con sus ítems, para trabajar sin internet en la app
      if (url.searchParams.get('completo') === '1') {
        return json((await sql`
          SELECT c.*, cl.nombre AS cliente_nombre, cl.empresa AS cliente_empresa, cl.email AS cliente_email,
            cl.telefono AS cliente_telefono, cl.ruc_cedula AS cliente_ruc, cl.direccion AS cliente_direccion,
            u.nombre AS usuario_nombre, COALESCE(i.items,'[]'::jsonb) AS items
          FROM cotizaciones c LEFT JOIN clientes cl ON c.cliente_id=cl.id JOIN usuarios u ON c.usuario_id=u.id
          LEFT JOIN LATERAL (
            SELECT jsonb_agg(to_jsonb(ci) || jsonb_build_object('codigo',m.codigo,'material_nombre',m.nombre,'material_unidad',m.unidad) ORDER BY ci.id) AS items
            FROM cotizacion_items ci LEFT JOIN materiales m ON ci.material_id=m.id WHERE ci.cotizacion_id=c.id) i ON true
          WHERE c.usuario_id=${user.id} OR (u.activo=true
            AND (COALESCE(u.compartir_cotizaciones,false)=true OR COALESCE(u.compartir_datos,false)=true)
            AND (jsonb_array_length(COALESCE(u.compartir_con,'[]'::jsonb))=0
                 OR u.compartir_con @> ${JSON.stringify([user.id])}::jsonb))
          ORDER BY (c.usuario_id=${user.id}) DESC, c.creado_en DESC LIMIT 1000`)
          .map((c) => (c.usuario_id === user.id ? c : { ...c, _compartida: true })));
      }
      if (url.searchParams.get('equipo') === '1' && !id) {
        const rows = await sql`
          SELECT c.id,c.numero,c.titulo,c.estado,c.total,c.subtotal,c.iva_valor,c.descuento_valor,c.creado_en,
            cl.nombre AS cliente_nombre, cl.empresa AS cliente_empresa, u.nombre AS usuario_nombre
          FROM cotizaciones c
          LEFT JOIN clientes cl ON c.cliente_id=cl.id
          JOIN usuarios u ON c.usuario_id=u.id
          WHERE u.id != ${user.id} AND u.activo=true
            AND (COALESCE(u.compartir_cotizaciones,false)=true OR COALESCE(u.compartir_datos,false)=true)
            AND (jsonb_array_length(COALESCE(u.compartir_con,'[]'::jsonb))=0
                 OR u.compartir_con @> ${JSON.stringify([user.id])}::jsonb)
          ORDER BY c.creado_en DESC LIMIT 500`;
        return json(rows);
      }
      if (id) {
        const qid = needInt(id, 'ID inválido');
        const own = await sql`
          SELECT c.*, cl.nombre AS cliente_nombre, cl.empresa AS cliente_empresa, cl.email AS cliente_email,
            cl.telefono AS cliente_telefono, cl.ruc_cedula AS cliente_ruc, cl.direccion AS cliente_direccion,
            u.nombre AS usuario_nombre
          FROM cotizaciones c LEFT JOIN clientes cl ON c.cliente_id=cl.id LEFT JOIN usuarios u ON c.usuario_id=u.id
          WHERE c.id=${qid} AND c.usuario_id=${user.id}`;
        let cot = own[0], compartida = false;
        if (!cot) {
          const sh = await sql`
            SELECT c.*, cl.nombre AS cliente_nombre, cl.empresa AS cliente_empresa, cl.email AS cliente_email,
              cl.telefono AS cliente_telefono, cl.ruc_cedula AS cliente_ruc, cl.direccion AS cliente_direccion,
              u.nombre AS usuario_nombre
            FROM cotizaciones c LEFT JOIN clientes cl ON c.cliente_id=cl.id JOIN usuarios u ON c.usuario_id=u.id
            WHERE c.id=${qid} AND u.activo=true
              AND (COALESCE(u.compartir_cotizaciones,false)=true OR COALESCE(u.compartir_datos,false)=true)
              AND (jsonb_array_length(COALESCE(u.compartir_con,'[]'::jsonb))=0
                   OR u.compartir_con @> ${JSON.stringify([user.id])}::jsonb)`;
          if (!sh.length) return json({ error: 'No encontrada' }, 404);
          cot = sh[0]; compartida = true;
        }
        const items = await sql`
          SELECT ci.*, m.codigo, m.nombre AS material_nombre, m.unidad AS material_unidad
          FROM cotizacion_items ci LEFT JOIN materiales m ON ci.material_id=m.id
          WHERE ci.cotizacion_id=${qid} ORDER BY ci.id`;
        return json(compartida ? { ...cot, items, _compartida: true } : { ...cot, items });
      }
      return json(await sql`
        SELECT c.id,c.numero,c.titulo,c.estado,c.total,c.subtotal,c.iva_valor,c.descuento_valor,c.creado_en,
          cl.nombre AS cliente_nombre, cl.empresa AS cliente_empresa
        FROM cotizaciones c LEFT JOIN clientes cl ON c.cliente_id=cl.id
        WHERE c.usuario_id=${user.id} ORDER BY c.creado_en DESC LIMIT 500`);
    }

    if (request.method === 'POST') return await unaVez(request, sql, user, async () => {
      const b = await parseBody(request);
      const titulo = text(b.titulo, 200, 'Título');
      if (!titulo) return json({ error: 'El título es requerido' }, 400);
      const descripcion = text(b.descripcion, 5000, 'Descripción');
      const notas = text(b.notas, 5000, 'Notas');
      const dp = round2(toNum(b.descuento_pct, 0, 100, 0));
      const ivaDef = round2(toNum(b.iva_pct, 0, 100, 15));
      const items = limpiarItems(b.items ?? [], ivaDef);
      const validez = Math.trunc(toNum(b.validez_dias, 1, 3650, 30));
      const cliId = await resolverCliente(sql, user, b.cliente_id);
      const t = totales(items, dp, ivaDef);
      // Hecha sin internet en la app: conserva el número que ya salió en el PDF y su fecha
      const numero = /^COT-\d{6}-M[A-Z0-9]{5}$/.test(b.numero) ? b.numero : null;
      const hecha = numero ? Date.parse(b.creado_en) : NaN;
      const creado = hecha <= Date.now() && hecha > Date.now() - 180 * 864e5 ? new Date(hecha).toISOString() : null;

      // Una sola sentencia atómica: cotización + ítems (todo o nada)
      const r = await sql`
        WITH c AS (
          INSERT INTO cotizaciones(numero,cliente_id,usuario_id,titulo,descripcion,estado,subtotal,descuento_pct,
                                   descuento_valor,iva_pct,iva_valor,total,notas,validez_dias,creado_en)
          VALUES(COALESCE(${numero}::text,'COT-'||to_char(NOW(),'YYYYMM')||'-'||lpad(nextval('cotizacion_seq')::text,6,'0')),
                 ${cliId},${user.id},${titulo},${descripcion},'borrador',${t.sub},${dp},${t.dv},${t.ip},${t.iv},
                 ${t.total},${notas},${validez},COALESCE(${creado}::timestamptz,NOW()))
          RETURNING *),
        i AS (
          INSERT INTO cotizacion_items(cotizacion_id,material_id,descripcion,cantidad,unidad,precio_unitario,descuento_pct,iva_pct)
          SELECT c.id, x.material_id, x.descripcion, x.cantidad, x.unidad, x.precio_unitario, x.descuento_pct, x.iva_pct
          FROM c, jsonb_to_recordset(${JSON.stringify(items)}::jsonb)
            AS x(material_id int, descripcion text, cantidad numeric, unidad text, precio_unitario numeric, descuento_pct numeric, iva_pct numeric)
          RETURNING 1)
        SELECT * FROM c`;
      return json(r[0], 201);
    });

    // Editar / eliminar: SOLO el dueño (compartir una cotización es de solo lectura)
    if (request.method === 'PUT') {
      const qid = needInt(id, 'ID requerido');
      const own = await sql`SELECT id FROM cotizaciones WHERE id=${qid} AND usuario_id=${user.id}`;
      if (!own.length) return json({ error: 'No tienes permiso' }, 403);
      const b = await parseBody(request);

      const titulo = b.titulo !== undefined ? text(b.titulo, 200, 'Título') : null;
      const notas = b.notas !== undefined ? text(b.notas, 5000, 'Notas') : null;
      if (b._fullEdit && b.items) {
        const dp = round2(toNum(b.descuento_pct, 0, 100, 0));
        const ivaDef = round2(toNum(b.iva_pct, 0, 100, 0));
        const items = limpiarItems(b.items, ivaDef);
        const descripcion = b.descripcion !== undefined ? text(b.descripcion, 5000, 'Descripción') : null;
        const validez = b.validez_dias ? Math.trunc(toNum(b.validez_dias, 1, 3650, 30)) : null;
        const cliId = await resolverCliente(sql, user, b.cliente_id);
        const t = totales(items, dp, ivaDef);
        const r = await sql`
          WITH u AS (
            UPDATE cotizaciones SET
              titulo=COALESCE(${titulo || null},titulo), descripcion=COALESCE(${descripcion},descripcion),
              notas=COALESCE(${notas},notas), cliente_id=CASE WHEN ${b.cliente_id !== undefined}::boolean THEN ${cliId}::int ELSE cliente_id END,
              subtotal=${t.sub}, descuento_pct=${dp}, descuento_valor=${t.dv},
              iva_pct=${t.ip}, iva_valor=${t.iv}, total=${t.total},
              validez_dias=COALESCE(${validez},validez_dias), actualizado_en=NOW()
            WHERE id=${qid} AND usuario_id=${user.id} RETURNING *),
          d AS (DELETE FROM cotizacion_items WHERE cotizacion_id=${qid} AND EXISTS (SELECT 1 FROM u)),
          i AS (
            INSERT INTO cotizacion_items(cotizacion_id,material_id,descripcion,cantidad,unidad,precio_unitario,descuento_pct,iva_pct)
            SELECT u.id, x.material_id, x.descripcion, x.cantidad, x.unidad, x.precio_unitario, x.descuento_pct, x.iva_pct
            FROM u, jsonb_to_recordset(${JSON.stringify(items)}::jsonb)
              AS x(material_id int, descripcion text, cantidad numeric, unidad text, precio_unitario numeric, descuento_pct numeric, iva_pct numeric)
            RETURNING 1)
          SELECT * FROM u`;
        return json(r[0]);
      }

      let estado = null;
      if (b.estado !== undefined) {
        if (!ESTADOS.includes(b.estado)) return json({ error: 'Estado inválido' }, 400);
        estado = b.estado;
      }
      const r = await sql`
        UPDATE cotizaciones SET estado=COALESCE(${estado},estado), titulo=COALESCE(${titulo || null},titulo),
          notas=COALESCE(${notas},notas), actualizado_en=NOW()
        WHERE id=${qid} AND usuario_id=${user.id} RETURNING *`;
      if (!r.length) return json({ error: 'No encontrada' }, 404);
      return json(r[0]);
    }

    if (request.method === 'DELETE') {
      const qid = needInt(id, 'ID requerido');
      const r = await sql`
        WITH d AS (DELETE FROM cotizacion_items WHERE cotizacion_id IN
                   (SELECT id FROM cotizaciones WHERE id=${qid} AND usuario_id=${user.id}))
        DELETE FROM cotizaciones WHERE id=${qid} AND usuario_id=${user.id} RETURNING id`;
      if (!r.length) return json({ error: 'No tienes permiso' }, 403);
      return json({ success: true });
    }
    return json({ error: 'Método no permitido' }, 405);
  } catch (err) {
    return fail('quotes', err);
  }
}
