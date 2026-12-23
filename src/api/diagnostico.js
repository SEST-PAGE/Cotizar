import { getDb, getUser, json, cors204, fail } from './_lib/helpers.js';
import { correoConfigurado } from './_lib/recuperar.js';

// Solo administradores autenticados. No expone secretos ni hashes.
export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return cors204();
  try {
    const user = await getUser(request, env);
    if (!user) return json({ error: 'No autorizado' }, 401);
    if (!user.isAdmin) return json({ error: 'Solo administradores' }, 403);

    const r = {
      DATABASE_URL: !!env.DATABASE_URL,
      JWT_SECRET: !!env.JWT_SECRET && env.JWT_SECRET.length >= 32,
      ADMIN_SECRET: !!env.ADMIN_SECRET && env.ADMIN_SECRET.length >= 16,
      CORREO: correoConfigurado(env),
      db_conexion: false,
      usuarios_en_db: null,
    };
    try {
      const sql = getDb(env);
      const c = await sql`SELECT COUNT(*)::int AS total FROM usuarios`;
      r.db_conexion = true;
      r.usuarios_en_db = c[0].total;
    } catch (e) { console.error('[diagnostico]', e.message); }
    return json(r);
  } catch (err) {
    return fail('diagnostico', err);
  }
}
