import { getDb, getUser, json, cors204, parseBody, fail, text, isEmail, toInt, HttpError } from '../_lib/helpers.js';
import { crearCodigo } from '../_lib/recuperar.js';

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    const sql = getDb(env);
    const isPrincipalAdmin = user.rol === 'admin';

    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    const todos = url.searchParams.get('todos');

    if (request.method === 'GET') {
      if (todos === '1') {
        const rows = await sql`
          SELECT id, nombre, COALESCE(apellido,'') AS apellido, COALESCE(cedula,'') AS cedula, COALESCE(ruc,'') AS ruc, COALESCE(direccion,'') AS direccion, COALESCE(telefono,'') AS telefono, COALESCE(empresa_email,'') AS empresa_email, email, rol,
                 COALESCE(permisos,'vendedor') AS permisos,
                 COALESCE(compartir_datos,false) AS compartir_datos,
                 COALESCE(compartir_cotizaciones,false) AS compartir_cotizaciones,
                 COALESCE(compartir_clientes,false) AS compartir_clientes,
                 COALESCE(compartir_con,'[]'::jsonb) AS compartir_con, activo,
                 COALESCE(modulos_config,'{"notas":true,"calculadora":true,"cotizaciones":true}'::jsonb) AS modulos_config
          FROM usuarios WHERE activo=true ORDER BY nombre ASC`;
        if (isPrincipalAdmin) return json(rows);
        // Usuarios no admin: datos completos solo del propio usuario; de los demás, solo lo
        // necesario para elegir con quién compartir (sin cédula, email ni preferencias).
        return json(rows.map((u) => u.id === user.id ? u
          : { id: u.id, nombre: u.nombre, apellido: u.apellido, activo: u.activo }));
      }
      if (!isPrincipalAdmin) return json({ error: 'Solo el administrador puede gestionar usuarios' }, 403);
      const rows = await sql`
        SELECT id, nombre, COALESCE(apellido,'') AS apellido, COALESCE(cedula,'') AS cedula, COALESCE(ruc,'') AS ruc, COALESCE(direccion,'') AS direccion, COALESCE(telefono,'') AS telefono, COALESCE(empresa_email,'') AS empresa_email, email, rol,
               COALESCE(permisos,'vendedor') AS permisos,
               COALESCE(compartir_datos,false) AS compartir_datos,
               COALESCE(compartir_cotizaciones,false) AS compartir_cotizaciones,
               COALESCE(compartir_clientes,false) AS compartir_clientes,
               COALESCE(compartir_con,'[]'::jsonb) AS compartir_con, activo, creado_en,
               COALESCE(modulos_config,'{"notas":true,"calculadora":true,"cotizaciones":true}'::jsonb) AS modulos_config
        FROM usuarios ORDER BY creado_en ASC`;
      return json(rows);
    }

    // ── Código para que otro usuario recupere su contraseña (solo admin principal) ──
    if (request.method === 'POST') {
      if (!isPrincipalAdmin) return json({ error: 'Solo el administrador puede generar códigos' }, 403);
      const targetId = toInt(id);
      if (!targetId) return json({ error: 'ID requerido' }, 400);
      if (targetId === user.id) return json({ error: 'El código es para otros usuarios. Para tu cuenta usa "¿Olvidaste tu contraseña?"' }, 400);
      const [u] = await sql`SELECT id, nombre, email FROM usuarios WHERE id=${targetId} AND activo=true`;
      if (!u) return json({ error: 'Usuario no encontrado' }, 404);
      const horas = 24;
      return json({ nombre: u.nombre, email: u.email, horas, codigo: await crearCodigo(sql, u.id, horas * 60) }, 201);
    }

    if (request.method === 'PUT') {
      const targetId = toInt(id);
      if (!targetId) return json({ error: 'ID requerido' }, 400);
      const body = await parseBody(request);
      const { nombre, apellido, cedula, ruc, direccion, telefono, email, empresa_email, rol, permisos, compartir_datos, compartir_cotizaciones, compartir_clientes, compartir_con } = body;

      // ── Perfil propio ──
      if (targetId === user.id && (nombre !== undefined || apellido !== undefined || cedula !== undefined || ruc !== undefined || direccion !== undefined || telefono !== undefined || email !== undefined || empresa_email !== undefined)) {
        const n = nombre !== undefined ? text(nombre, 100, 'Nombre') : null;
        if (nombre !== undefined && !n) return json({ error: 'El nombre no puede estar vacío' }, 400);
        const a = apellido !== undefined ? text(apellido, 100, 'Apellido') : null;
        const c = cedula !== undefined ? text(cedula, 20, 'Cédula') : null;
        const rc = ruc !== undefined ? text(ruc, 20, 'RUC') : null;
        const di = direccion !== undefined ? text(direccion, 250, 'Dirección') : null;
        const te = telefono !== undefined ? text(telefono, 30, 'Teléfono') : null;
        let e = null;
        if (email !== undefined) {
          e = text(email, 150, 'Email').toLowerCase();
          if (!isEmail(e)) return json({ error: 'Email inválido' }, 400);
        }
        // Correo de la empresa (sale en el PDF); no tiene relación con el de inicio de sesión
        const ee = empresa_email !== undefined ? text(empresa_email, 150, 'Correo de la empresa') : null;
        if (ee && !isEmail(ee)) return json({ error: 'Correo de la empresa inválido' }, 400);
        const r = await sql`
          UPDATE usuarios SET
            nombre   = COALESCE(${n}, nombre),
            apellido = COALESCE(${a}, COALESCE(apellido,'')),
            cedula   = COALESCE(${c}, COALESCE(cedula,'')),
            ruc      = COALESCE(${rc}, COALESCE(ruc,'')),
            direccion = COALESCE(${di}, COALESCE(direccion,'')),
            telefono = COALESCE(${te}, COALESCE(telefono,'')),
            empresa_email = COALESCE(${ee}, COALESCE(empresa_email,'')),
            email    = COALESCE(${e}, email)
          WHERE id = ${targetId}
          RETURNING id, nombre, COALESCE(apellido,'') AS apellido, COALESCE(cedula,'') AS cedula, COALESCE(ruc,'') AS ruc, COALESCE(direccion,'') AS direccion, COALESCE(telefono,'') AS telefono, COALESCE(empresa_email,'') AS empresa_email, email, rol,
                    COALESCE(permisos,'vendedor') AS permisos,
                    COALESCE(compartir_datos,false) AS compartir_datos,
                    COALESCE(compartir_cotizaciones,false) AS compartir_cotizaciones,
                    COALESCE(compartir_clientes,false) AS compartir_clientes,
                    COALESCE(compartir_con,'[]'::jsonb) AS compartir_con, activo`;
        if (!r.length) return json({ error: 'Usuario no encontrado' }, 404);
        return json(r[0]);
      }

      // ── Preferencias de compartir (propias) ──
      if (targetId === user.id && (compartir_datos !== undefined || compartir_cotizaciones !== undefined || compartir_clientes !== undefined || compartir_con !== undefined)) {
        const nd = compartir_datos !== undefined ? !!compartir_datos : null;
        const nc = compartir_cotizaciones !== undefined ? !!compartir_cotizaciones : null;
        const nl = compartir_clientes !== undefined ? !!compartir_clientes : null;
        let ncon = null;
        if (compartir_con !== undefined) {
          const ids = Array.isArray(compartir_con) ? [...new Set(compartir_con.map(toInt).filter(Boolean))].slice(0, 500) : [];
          ncon = JSON.stringify(ids);
        }
        const r = await sql`
          UPDATE usuarios SET
            compartir_datos=COALESCE(${nd}, compartir_datos),
            compartir_cotizaciones=COALESCE(${nc}, compartir_cotizaciones),
            compartir_clientes=COALESCE(${nl}, compartir_clientes),
            compartir_con=COALESCE(${ncon}::jsonb, compartir_con)
          WHERE id=${targetId}
          RETURNING id, nombre, email, rol, COALESCE(permisos,'vendedor') AS permisos,
                    COALESCE(compartir_datos,false) AS compartir_datos,
                    COALESCE(compartir_cotizaciones,false) AS compartir_cotizaciones,
                    COALESCE(compartir_clientes,false) AS compartir_clientes,
                    COALESCE(compartir_con,'[]'::jsonb) AS compartir_con, activo`;
        if (!r.length) return json({ error: 'Usuario no encontrado' }, 404);
        return json(r[0]);
      }

      // ── Módulos (propios) ──
      if (targetId === user.id && body.modulos_config !== undefined) {
        const cfg = body.modulos_config;
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return json({ error: 'modulos_config debe ser un objeto' }, 400);
        const safe = {};
        for (const k of ['notas', 'calculadora', 'cotizaciones']) if (cfg[k] !== undefined) safe[k] = !!cfg[k];
        const r = await sql`
          UPDATE usuarios SET modulos_config = COALESCE(modulos_config, '{}'::jsonb) || ${JSON.stringify(safe)}::jsonb
          WHERE id = ${targetId} RETURNING id, modulos_config`;
        if (!r.length) return json({ error: 'Usuario no encontrado' }, 404);
        return json(r[0]);
      }

      // ── Gestión de roles (solo admin principal) ──
      if (!isPrincipalAdmin) return json({ error: 'Solo el administrador puede cambiar roles' }, 403);
      if (targetId === user.id) return json({ error: 'No puedes modificar tu propio rol' }, 400);

      if (permisos !== undefined) {
        if (!['admin', 'vendedor'].includes(permisos)) return json({ error: 'Permiso inválido' }, 400);
        const r = await sql`UPDATE usuarios SET permisos=${permisos} WHERE id=${targetId}
          RETURNING id, nombre, email, rol, COALESCE(permisos,'vendedor') AS permisos, activo`;
        if (!r.length) return json({ error: 'Usuario no encontrado' }, 404);
        return json(r[0]);
      }
      if (rol !== undefined) {
        if (!['admin', 'vendedor'].includes(rol)) return json({ error: 'Rol inválido' }, 400);
        const r = await sql`UPDATE usuarios SET rol=${rol} WHERE id=${targetId}
          RETURNING id, nombre, email, rol, COALESCE(permisos,'vendedor') AS permisos, activo`;
        if (!r.length) return json({ error: 'Usuario no encontrado' }, 404);
        return json(r[0]);
      }
      return json({ error: 'Nada que actualizar' }, 400);
    }

    return json({ error: 'Método no permitido' }, 405);
  } catch (err) {
    return fail('users', err);
  }
}
