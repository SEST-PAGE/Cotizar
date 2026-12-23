// ─────────────────────────────────────────────────────────────
//  Códigos para recuperar la contraseña. Llegan por correo o los
//  genera el administrador principal. Un código por usuario: 8 dígitos,
//  un solo uso, con vencimiento y máximo 5 intentos. Se guarda su hash.
// ─────────────────────────────────────────────────────────────
import { hashPassword } from './helpers.js';

export const MAX_INTENTOS = 5;
export const correoConfigurado = (env) => !!(env.BREVO_API_KEY && env.CORREO_REMITENTE);

export async function crearCodigo(sql, usuarioId, minutos) {
  // Uint32 supera 10^8 unas 42 veces: el sesgo del módulo es despreciable
  const codigo = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000000).padStart(8, '0');
  const hash = await hashPassword(codigo);
  await sql`
    INSERT INTO password_resets(usuario_id, codigo_hash, expira_en, intentos)
    VALUES(${usuarioId}, ${hash}, NOW() + make_interval(mins => ${minutos}::int), 0)
    ON CONFLICT (usuario_id) DO UPDATE
      SET codigo_hash=EXCLUDED.codigo_hash, expira_en=EXCLUDED.expira_en, intentos=0`;
  return codigo;
}

// Brevo da de baja las claves con 90 días sin uso, y los códigos se piden poco.
// Una consulta de solo lectura la mantiene activa y avisa en el registro si dejó de servir.
export async function usarClaveCorreo(env) {
  if (!correoConfigurado(env)) return;
  const res = await fetch('https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1', {
    headers: { 'api-key': env.BREVO_API_KEY, accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Brevo respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function enviarCodigo(env, { email, nombre, codigo, minutos }) {
  const c = `${codigo.slice(0, 4)} ${codigo.slice(4)}`;
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'SEST Cotizador', email: env.CORREO_REMITENTE },
      to: [{ email, name: nombre }],
      subject: 'Código para recuperar tu contraseña',
      textContent: `Hola ${nombre}:\n\nTu código para crear una contraseña nueva es ${c}\n\nVence en ${minutos} minutos y sirve una sola vez. No lo compartas con nadie.\nSi no lo pediste, ignora este correo: tu contraseña no cambia.\n\nSEST Cotizador`,
      htmlContent: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1f2430">
<h1 style="font-size:20px;color:#0a1f5c;margin:0 0 16px">Recupera tu contraseña</h1>
<p>Hola ${escHtml(nombre)}:</p><p>Escribe este código en el Cotizador para crear una contraseña nueva:</p>
<p style="font-size:30px;font-weight:bold;letter-spacing:4px;text-align:center;background:#f6f8fc;border-left:4px solid #f0be00;padding:18px;color:#0a1f5c">${c}</p>
<p>Vence en ${minutos} minutos y sirve una sola vez. No lo compartas con nadie.</p>
<p style="color:#687080;font-size:13px">Si no lo pediste, ignora este correo: tu contraseña no cambia.</p></div>`,
    }),
  });
  if (!res.ok) throw new Error(`Brevo respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
