import { getDb, ensureSchema, clientIp, isRateLimited, recordAttempt, text, isEmail,
         json, cors204, fail, parseBody } from '../_lib/helpers.js';
import { crearCodigo, enviarCodigo, correoConfigurado } from '../_lib/recuperar.js';

const MINUTOS = 15;

// Envía un código al correo. La respuesta es la misma exista o no la cuenta.
export async function onRequest({ request, env, waitUntil }) {
  if (request.method === 'OPTIONS') return cors204();
  if (request.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  try {
    const body = await parseBody(request);
    const email = text(body.email, 150, 'Email').toLowerCase();
    if (!isEmail(email)) return json({ error: 'Escribe un correo válido' }, 400);
    // Sin servicio de correo, el código lo entrega el administrador
    if (!correoConfigurado(env)) return json({ ok: true, correo: false });

    const sql = getDb(env);
    await ensureSchema(sql);
    const ipKey = `forgot:ip:${clientIp(request)}`, mailKey = `forgot:email:${email}`;
    if ((await isRateLimited(sql, ipKey, 10, 60)) || (await isRateLimited(sql, mailKey, 3, 60))) {
      return json({ error: 'Pediste varios códigos seguidos. Intenta de nuevo en una hora.' }, 429);
    }
    await recordAttempt(sql, ipKey, mailKey);

    // Va en segundo plano: el tiempo de respuesta no delata si la cuenta existe
    waitUntil((async () => {
      const [u] = await sql`SELECT id, nombre, email FROM usuarios WHERE email=${email} AND activo=true`;
      if (!u) return;
      const codigo = await crearCodigo(sql, u.id, MINUTOS);
      await enviarCodigo(env, { email: u.email, nombre: u.nombre, codigo, minutos: MINUTOS });
    })().catch((e) => console.error('[forgot-password]', e.message)));
    return json({ ok: true, correo: true });
  } catch (err) {
    return fail('forgot-password', err);
  }
}
