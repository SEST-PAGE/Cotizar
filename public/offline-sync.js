// ══════════════════════════════════════════════════════════════
//  SEST · Trabajo sin internet (solo dentro de la app de Android)
//  - Sin señal, lo que se crea, edita o elimina se guarda en el
//    celular y se envía en orden al volver la conexión.
//  - Lo creado sin internet recibe un id provisional (negativo); al
//    enviarse se cambia por el del servidor en todo lo que lo use.
//  - Avisa cuando la web publicada cambió mientras la app seguía abierta.
// ══════════════════════════════════════════════════════════════
(function () {
  if (!window.Capacitor?.isNativePlatform?.()) return; // en la web normal no se toca nada

  const RECURSOS = /\/api\/(quotes|clients|materials|notes|categories|electrical-projects)(\?|$)/;
  const red = window.fetch.bind(window);

  // ── Base de datos local ─────────────────────────────────────
  let abierta;
  const db = () => abierta ??= new Promise((ok, mal) => {
    const r = indexedDB.open('sest_offline_db', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('cola', { keyPath: 'id', autoIncrement: true });
      r.result.createObjectStore('ids'); // id provisional → id real
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { abierta = null; mal(r.error); };
  });
  async function en(almacen, modo, accion) {
    const tx = (await db()).transaction(almacen, modo);
    const r = accion(tx.objectStore(almacen));
    return new Promise((ok, mal) => {
      tx.oncomplete = () => ok(r.result);
      tx.onerror = tx.onabort = () => mal(tx.error);
    });
  }

  const usuarioId = () => { try { return JSON.parse(localStorage.getItem('usuario')).id; } catch { return null; } };
  const pendientes = async () => {
    const u = usuarioId();
    return (await en('cola', 'readonly', s => s.getAll())).filter(p => p.usuario === u && !p.error);
  };

  // ── Avisos ──────────────────────────────────────────────────
  // fijo: se queda hasta tocarlo
  function avisar(texto, color, fijo, alTocar) {
    let el = document.getElementById('sest-sync-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sest-sync-toast';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;bottom:84px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;background:#1c1c24;color:#fff;padding:10px 18px;border-radius:20px;font-size:13px;font-weight:600;text-align:center;z-index:99999;box-shadow:0 4px 20px rgba(0,0,0,.4);border:1px solid';
      document.body.appendChild(el);
    }
    clearTimeout(el._t);
    el.style.borderColor = color;
    el.textContent = texto;
    el.onclick = () => { el.remove(); alTocar?.(); };
    if (!fijo) el._t = setTimeout(() => el.remove(), 4000);
  }

  // ── Ids provisionales ───────────────────────────────────────
  // Devuelve el id real, o el mismo si no es provisional o aún no se envió
  const idReal = async id => Number(id) < 0 ? (await en('ids', 'readonly', s => s.get(Number(id)))) ?? id : id;
  async function urlReal(url) {
    const m = url.match(/([?&]id=)(-\d+)/);
    return m ? url.replace(m[0], m[1] + await idReal(m[2])) : url;
  }
  async function cuerpoReal(texto) {
    if (!texto || !/_id":\s*"?-\d/.test(texto)) return texto;
    const b = JSON.parse(texto);
    for (const o of [b, ...(Array.isArray(b.items) ? b.items : [])]) {
      for (const k of ['cliente_id', 'material_id', 'categoria_id']) if (Number(o?.[k]) < 0) o[k] = await idReal(o[k]);
    }
    return JSON.stringify(b);
  }

  // ── Envío de lo pendiente ───────────────────────────────────
  let enviando = null;
  const enviar = () => enviando ??= enviarCola().catch(e => console.error('[sin internet]', e)).finally(() => { enviando = null; });
  async function enviarCola() {
    const token = localStorage.getItem('token');
    if (!token || !navigator.onLine) return;
    let listos = 0, rechazo = '';
    for (const p of await pendientes()) {
      let r, datos;
      try {
        r = await red(await urlReal(p.url), {
          method: p.metodo, body: await cuerpoReal(p.cuerpo) ?? undefined,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        });
        datos = await r.json().catch(() => null);
      } catch { break; }                                          // otra vez sin señal
      if (r.status === 401 || r.status === 408 || r.status === 429 || r.status >= 500) break; // se reintenta después
      if (!r.ok) {
        // El servidor no lo acepta: se conserva marcado y se avisa, sin frenar al resto
        rechazo = datos?.error || 'el servidor no lo aceptó';
        await en('cola', 'readwrite', s => s.put({ ...p, error: rechazo }));
        continue;
      }
      if (p.provisional && datos?.id) await en('ids', 'readwrite', s => s.put(datos.id, p.provisional));
      await en('cola', 'readwrite', s => s.delete(p.id));
      listos++;
    }
    if (rechazo) avisar(`Un cambio hecho sin internet no se pudo guardar: ${rechazo}. Revísalo.`, '#e74c3c', true);
    else if (listos) avisar(listos === 1 ? '✓ Se envió 1 cambio hecho sin internet' : `✓ Se enviaron ${listos} cambios hechos sin internet`, '#27ae60');
    if (listos || rechazo) window.dispatchEvent(new CustomEvent('sest-sincronizado', { detail: { idReal } }));
  }
  window.addEventListener('online', enviar);
  window.addEventListener('load', () => setTimeout(enviar, 1500));
  setInterval(enviar, 30000);

  // ── Guardar en el celular ───────────────────────────────────
  async function encolar(url, metodo, cuerpo) {
    const provisional = metodo === 'POST' ? -Date.now() : null;
    await en('cola', 'readwrite', s => s.add({ url, metodo, cuerpo: cuerpo ?? null, provisional, usuario: usuarioId() }));
    avisar('Sin internet: guardado en el celular, se enviará solo', '#f5c800');
    if (metodo === 'DELETE') return { success: true, offline: true };
    const { _fullEdit, ...datos } = cuerpo ? JSON.parse(cuerpo) : {};
    const ahora = new Date().toISOString();
    if (!provisional) return { ...datos, id: Number(url.match(/[?&]id=(-?\d+)/)?.[1]), offline: true };
    return {
      ...(/\/api\/quotes/.test(url) ? { numero: 'Pendiente', estado: 'borrador' } : {}),
      creado_en: ahora, updatedAt: ahora, ...datos, id: provisional, offline: true,
    };
  }

  window.fetch = async function (entrada, opciones) {
    if (typeof entrada !== 'string' || !RECURSOS.test(entrada)) return red(entrada, opciones);
    const metodo = (opciones?.method || 'GET').toUpperCase();
    if (metodo === 'GET') return red(await urlReal(entrada), opciones);
    const guardar = async () => new Response(JSON.stringify(await encolar(entrada, metodo, opciones.body)),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (!navigator.onLine) return guardar();
    // Lo pendiente va primero: así se respeta el orden de los cambios
    if ((await pendientes()).length) {
      await enviar();
      if ((await pendientes()).length) return guardar();
    }
    try {
      return await red(await urlReal(entrada), { ...opciones, body: await cuerpoReal(opciones.body) });
    } catch (e) {
      if (navigator.onLine) throw e; // hay conexión: que se vea el error real
      return guardar();
    }
  };

  // ── Versión nueva con la app abierta ────────────────────────
  // Al abrir la app siempre se carga lo último; esto cubre cuando quedó en segundo plano.
  const versiones = html => [...html.matchAll(/(?:src|href)="([^"]+\?v=[^"]+)"/g)].map(m => m[1]).join();
  let actual = '', revisada = Date.now();
  window.addEventListener('load', () => { actual = versiones(document.documentElement.outerHTML); });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !actual || !navigator.onLine || Date.now() - revisada < 10 * 60000) return;
    revisada = Date.now();
    try {
      const r = await red('/dashboard', { cache: 'no-store' });
      const nueva = r.ok ? versiones(await r.text()) : '';
      if (nueva && nueva !== actual) avisar('Hay una versión nueva. Guarda tu trabajo y toca aquí para actualizar', '#f5c800', true, () => location.reload());
    } catch { /* sin señal: se revisa la próxima vez */ }
  });
})();
