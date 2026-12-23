// ══════════════════════════════════════════════════════════════
//  SEST · Trabajo sin internet (solo dentro de la app de Android)
//  - Descarga en el celular los datos del usuario: cotizaciones con
//    sus ítems, clientes, materiales, notas y cálculos.
//  - Sin señal, las consultas se responden con esa copia y lo que se
//    crea, edita o elimina se aplica en ella y queda en una cola.
//  - Con señal, la cola se envía en orden y la copia se vuelve a
//    descargar, así llegan también los cambios hechos en la web.
//  - Lo creado sin internet usa un id provisional (negativo) que se
//    cambia por el del servidor al enviarse.
//  - Si dos equipos cambian lo mismo, queda el último en enviarse.
// ══════════════════════════════════════════════════════════════
(function () {
  if (!window.Capacitor?.isNativePlatform?.()) return; // en la web normal no se toca nada

  const EDITABLES = ['quotes', 'clients', 'materials', 'notes', 'categories', 'electrical-projects'];
  const COTS = 'quotes?completo=1';
  const DESCARGA = [COTS, 'clients', 'clients?equipo=1', 'materials', 'notes', 'electrical-projects', 'users?todos=1'];
  const ESPERA_COPIA = 400, // con copia en el celular no se espera más que esto a la red
    ESPERA_LEER = 8000, ESPERA_GUARDAR = 15000;
  const red = window.fetch.bind(window);

  // ── Base de datos del celular ───────────────────────────────
  let abierta;
  const db = () => abierta ??= new Promise((ok, mal) => {
    const r = indexedDB.open('sest_offline_db', 2);
    r.onupgradeneeded = () => {
      const hay = r.result.objectStoreNames;
      if (!hay.contains('cola')) r.result.createObjectStore('cola', { keyPath: 'id', autoIncrement: true });
      if (!hay.contains('ids')) r.result.createObjectStore('ids');     // id provisional → id real
      if (!hay.contains('datos')) r.result.createObjectStore('datos'); // "usuario|consulta" → respuesta
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); abierta = null; }; ok(r.result); };
    r.onerror = () => { abierta = null; mal(r.error); };
  });
  async function en(almacen, modo, accion) {
    const tx = (await db()).transaction(almacen, modo);
    const r = accion(tx.objectStore(almacen));
    return new Promise((ok, mal) => {
      tx.oncomplete = () => ok(r?.result);
      tx.onerror = tx.onabort = () => mal(tx.error);
    });
  }
  // Los cambios a la copia van de uno en uno para que no se pisen
  let turno = Promise.resolve();
  const enTurno = f => { const p = turno.then(f); turno = p.catch(() => {}); return p; };

  const usuarioActual = () => { try { return JSON.parse(localStorage.getItem('usuario')) || {}; } catch { return {}; } };
  const clave = consulta => `${usuarioActual().id}|${consulta}`;
  const leer = consulta => en('datos', 'readonly', s => s.get(clave(consulta)));
  const escribir = (consulta, v) => en('datos', 'readwrite', s => s.put(v, clave(consulta)));
  const pendientes = async () => {
    const u = usuarioActual().id;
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

  // Etiqueta de arriba: sin internet y cuántos cambios faltan por enviar
  let sinRedHasta = 0; // hay antena o Wi-Fi, pero el servidor no responde
  const sinRed = () => !navigator.onLine || Date.now() < sinRedHasta;
  async function pintarEstado() {
    const n = (await pendientes()).length, off = sinRed();
    let el = document.getElementById('sest-estado');
    if (!off && !n) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'sest-estado';
      el.style.cssText = 'position:fixed;top:calc(14px + env(safe-area-inset-top));right:14px;white-space:nowrap;color:#fff;padding:6px 12px;border-radius:20px;font-size:12px;font-weight:600;z-index:9000;pointer-events:none';
      document.body.appendChild(el);
    }
    el.style.background = off ? '#b9770e' : '#2471a3';
    el.textContent = off ? (n ? `Sin internet · ${n}` : 'Sin internet') : `Enviando ${n}…`;
    el.setAttribute('aria-label', n ? `${el.textContent} por enviar` : el.textContent);
  }

  // ── Red con límite de espera ────────────────────────────────
  async function pedir(url, opciones, espera) {
    const corte = new AbortController(), t = setTimeout(() => corte.abort(), espera);
    try {
      const r = await red(url, { ...opciones, signal: corte.signal });
      // El service worker responde 503 cuando no hay red
      if (r.status === 503) throw new TypeError('sin respuesta del servidor');
      const cuerpo = await r.text(); // el límite cubre también la descarga
      sinRedHasta = 0;
      return new Response(cuerpo, { status: r.status, headers: { 'Content-Type': 'application/json' } });
    } catch (e) {
      sinRedHasta = Date.now() + 20000;
      pintarEstado();
      throw e;
    } finally { clearTimeout(t); }
  }
  const respuesta = datos => new Response(JSON.stringify(datos), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const autorizacion = () => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') });

  // ── Ids provisionales ───────────────────────────────────────
  // Devuelve el id real, o el mismo si no es provisional o aún no se envió
  const idReal = async id => Number(id) < 0 ? (await en('ids', 'readonly', s => s.get(Number(id)))) ?? id : id;
  async function consultaReal(consulta) {
    const m = consulta.match(/([?&]id=)(-\d+)/);
    return m ? consulta.replace(m[0], m[1] + await idReal(m[2])) : consulta;
  }
  async function cuerpoReal(texto) {
    if (!texto || !/_id":\s*"?-\d/.test(texto)) return texto;
    const b = JSON.parse(texto);
    for (const o of [b, ...(Array.isArray(b.items) ? b.items : [])]) {
      for (const k of ['cliente_id', 'material_id', 'categoria_id']) if (Number(o?.[k]) < 0) o[k] = await idReal(o[k]);
    }
    return JSON.stringify(b);
  }

  // ── Consultas a la copia ────────────────────────────────────
  const reciente = campo => (a, b) => String(b[campo] || '').localeCompare(String(a[campo] || ''));
  async function consultarCopia(consulta) {
    const [recurso, filtro = ''] = consulta.split('?'), q = new URLSearchParams(filtro);
    if (recurso === 'quotes') {
      const todas = await leer(COTS);
      if (!todas) return undefined;
      if (q.get('id')) {
        const id = Number(await idReal(q.get('id')));
        return todas.find(c => c.id === id) || todas.find(c => c.id === Number(q.get('id')));
      }
      const equipo = q.get('equipo') === '1';
      return todas.filter(c => !!c._compartida === equipo).sort(reciente('creado_en')).map(({ items, ...c }) => c);
    }
    const datos = await leer(consulta);
    return recurso === 'electrical-projects' && datos ? datos.sort(reciente('updatedAt')) : datos;
  }

  // ── Cambios sobre la copia ──────────────────────────────────
  // Número definitivo desde el inicio: el PDF que se envía al cliente sin internet ya lo lleva
  function numeroNuevo() {
    const d = new Date(), L = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const azar = [...crypto.getRandomValues(new Uint8Array(5))].map(x => L[x % 32]).join('');
    return `COT-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}-M${azar}`;
  }
  // Misma forma que devuelve el servidor en quotes?id=
  async function armarCotizacion(base, b) {
    const { _fullEdit, ...datos } = b;
    const mats = (await leer('materials'))?.materiales || [];
    const items = (b.items || []).map((i, n) => {
      const m = mats.find(x => x.id === Number(i.material_id));
      return { ...i, id: n + 1, codigo: m?.codigo ?? i.codigo ?? null, material_nombre: m?.nombre ?? i.material_nombre ?? null, material_unidad: m?.unidad ?? null,
        subtotal: round2(round2(i.cantidad) * round2(i.precio_unitario) * (1 - (parseFloat(i.descuento_pct) || 0) / 100)) };
    });
    const clientes = [...(await leer('clients') || []), ...(await leer('clients?equipo=1') || [])];
    const c = b.cliente_id ? clientes.find(x => x.id === Number(b.cliente_id)) : null;
    const t = totalesCot(items, b.descuento_pct); // IVAConfig.js, mismo cálculo que el servidor
    return {
      ...base, ...datos, items, subtotal: t.sub, descuento_valor: t.dv, iva_pct: t.ivaPct, iva_valor: t.ivaVal, total: t.total,
      cliente_nombre: c?.nombre ?? null, cliente_empresa: c?.empresa ?? null, cliente_email: c?.email ?? null,
      cliente_telefono: c?.telefono ?? null, cliente_ruc: c?.ruc_cedula ?? null, cliente_direccion: c?.direccion ?? null,
    };
  }
  async function aplicar(recurso, metodo, id, b) {
    const ahora = new Date().toISOString();
    const consulta = recurso === 'quotes' ? COTS : recurso === 'categories' ? 'materials' : recurso;
    let datos = await leer(consulta);
    if (consulta === 'materials') datos ??= { materiales: [], categorias: [] };
    const lista = consulta === 'materials' ? (recurso === 'categories' ? datos.categorias : datos.materiales) : datos ??= [];
    const i = lista.findIndex(x => x.id === id);
    let fila;
    if (metodo === 'DELETE') {
      if (i >= 0) lista.splice(i, 1);
      fila = { success: true };
    } else {
      const base = i >= 0 ? lista[i] : { id, ...(metodo === 'POST' ? { creado_en: ahora, createdAt: ahora } : {}) };
      if (recurso === 'quotes' && b.items) fila = await armarCotizacion(metodo === 'POST' ? { ...base, estado: 'borrador', usuario_nombre: usuarioActual().nombre } : base, b);
      else fila = { ...base, ...b };
      fila.updatedAt = ahora;
      if (recurso === 'materials') fila.categoria_nombre = datos.categorias.find(c => c.id === Number(fila.categoria_id))?.nombre ?? null;
      if (i >= 0) lista[i] = fila; else lista.push(fila);
    }
    await escribir(consulta, datos);
    return fila;
  }
  // Al enviarse algo nuevo, su id provisional se cambia en toda la copia (son 13 dígitos: no se confunde con otro dato)
  async function cambiarId(provisional, real) {
    await en('ids', 'readwrite', s => s.put(real, provisional));
    for (const consulta of DESCARGA) {
      const t = JSON.stringify(await leer(consulta) ?? null);
      if (t.includes(String(provisional))) await escribir(consulta, JSON.parse(t.replaceAll(`"${provisional}"`, real).replaceAll(String(provisional), real)));
    }
  }

  let ultimoId = 0;
  const encolar = (consulta, metodo, cuerpo, operacion) => enTurno(async () => {
    const recurso = consulta.split('?')[0], b = cuerpo ? JSON.parse(cuerpo) : {};
    let id = Number(new URLSearchParams(consulta.split('?')[1]).get('id')), provisional = null;
    if (metodo === 'POST') {
      ultimoId = Math.max(Date.now(), ultimoId + 1);
      id = provisional = -ultimoId;
      if (recurso === 'quotes') { b.numero = numeroNuevo(); b.creado_en = new Date().toISOString(); }
    } else id = Number(await idReal(id));
    await en('cola', 'readwrite', s => s.add({ consulta, metodo, cuerpo: cuerpo ? JSON.stringify(b) : null, provisional, operacion, usuario: usuarioActual().id }));
    const fila = await aplicar(recurso, metodo, id, b);
    avisar('Guardado en el celular. Se enviará al volver el internet', '#f5c800');
    pintarEstado();
    return { ...fila, offline: true };
  });

  // ── Descargar ───────────────────────────────────────────────
  const fresco = {}; // consulta → cuándo se guardó por última vez
  // Con algo por enviar no se toca la copia: tiene cambios que el servidor aún no conoce
  const guardarCopia = (consulta, datos) => enTurno(async () => {
    if ((await pendientes()).length) return false;
    const antes = JSON.stringify(await leer(consulta));
    await escribir(consulta, datos);
    fresco[consulta] = Date.now();
    return consulta !== 'users?todos=1' && antes !== JSON.stringify(datos); // esa cambia sola con el "conectado"
  });
  let bajando = Promise.resolve();
  const descargar = (consultas = DESCARGA) => bajando = bajando.catch(() => {}).then(async () => {
    const primera = !(await leer(COTS));
    const r = await Promise.all(consultas.filter(c => !(Date.now() - fresco[c] < 60000)).map(async c => {
      try {
        const x = await pedir(`${location.origin}/api/${c}`, { headers: autorizacion() }, 60000);
        return x.ok ? await guardarCopia(c, await x.json()) : false;
      } catch { return null; } // sin señal: queda la copia anterior
    }));
    if (primera && await leer(COTS)) {
      navigator.storage?.persist?.().catch(() => {}); // que Android no borre la copia por falta de espacio
      avisar('✓ Datos descargados: ya puedes trabajar sin internet', '#27ae60');
    }
    return r.some(Boolean);
  });

  // ── Enviar lo pendiente ─────────────────────────────────────
  let enviando = null;
  const enviar = () => enviando ??= enviarCola().catch(e => { console.error('[sin internet]', e); return false; }).finally(() => { enviando = null; pintarEstado(); });
  async function enviarCola() {
    if (!localStorage.getItem('token') || !navigator.onLine) return false;
    let listos = 0, rechazo = '';
    for (let p; (p = (await pendientes())[0]);) {
      let r, datos;
      try {
        const cuerpo = await cuerpoReal(p.cuerpo);
        r = await pedir(`${location.origin}/api/${await consultaReal(p.consulta)}`,
          { method: p.metodo, ...(cuerpo ? { body: cuerpo } : {}), headers: { ...autorizacion(), 'X-Operacion': p.operacion } }, 30000);
        datos = await r.json().catch(() => null);
      } catch { break; }                                                       // otra vez sin señal
      if (r.status === 401 || r.status === 408 || r.status === 429 || r.status >= 500) break; // se reintenta después
      const yaBorrado = p.metodo === 'DELETE' && (r.status === 403 || r.status === 404);
      if (!r.ok && !yaBorrado) {
        // El servidor no lo acepta: se conserva marcado y se avisa, sin frenar al resto
        rechazo = datos?.error || 'el servidor no lo aceptó';
        await en('cola', 'readwrite', s => s.put({ ...p, error: rechazo }));
        continue;
      }
      await enTurno(async () => {
        if (p.provisional && datos?.id) await cambiarId(p.provisional, datos.id);
        await en('cola', 'readwrite', s => s.delete(p.id));
      });
      listos++;
    }
    if (rechazo) avisar(`Un cambio hecho sin internet no se pudo guardar: ${rechazo}. Revísalo.`, '#e74c3c', true);
    else if (listos) avisar(listos === 1 ? '✓ Se envió 1 cambio hecho sin internet' : `✓ Se enviaron ${listos} cambios hechos sin internet`, '#27ae60');
    if (listos || rechazo) for (const c in fresco) delete fresco[c]; // la copia ya no está al día
    return !!(listos || rechazo);
  }

  const avisarCambios = () => window.dispatchEvent(new CustomEvent('sest-sincronizado', { detail: { idReal } }));
  // Los dos sentidos: primero sube lo del celular y luego baja lo de Neon
  let ultima = 0;
  async function sincronizar() {
    if (!localStorage.getItem('token') || !navigator.onLine) return pintarEstado();
    ultima = Date.now();
    const subio = await enviar();
    const bajo = !(await pendientes()).length && await descargar();
    pintarEstado();
    if (subio || bajo) avisarCambios();
  }
  window.addEventListener('online', () => { sinRedHasta = 0; for (const c in fresco) delete fresco[c]; sincronizar(); });
  window.addEventListener('offline', pintarEstado);
  window.addEventListener('load', () => { pintarEstado(); setTimeout(sincronizar, 1500); });
  setInterval(async () => { if ((await pendientes()).length || Date.now() - ultima > 5 * 60000) sincronizar(); else pintarEstado(); }, 30000);

  // ── Reemplazo de fetch para /api/* ──────────────────────────
  window.fetch = async function (entrada, opciones) {
    const consulta = typeof entrada === 'string' ? entrada.match(/\/api\/(.+)$/)?.[1] : null;
    if (!consulta || /^(auth|diagnostico)/.test(consulta)) return red(entrada, opciones);
    const metodo = (opciones?.method || 'GET').toUpperCase(), recurso = consulta.split('?')[0];

    if (metodo === 'GET') {
      const copia = await consultarCopia(consulta);
      if (copia !== undefined && (sinRed() || (await pendientes()).length)) return respuesta(copia);
      let conCopia = false;
      const deRed = pedir(`${location.origin}/api/${await consultaReal(consulta)}`, opciones, copia === undefined ? 60000 : ESPERA_LEER)
        .then(r => {
          if (r.ok && recurso !== 'quotes') {
            // Si la pantalla ya se llenó con la copia y había algo más nuevo, se vuelve a pintar
            r.clone().json().then(d => guardarCopia(consulta, d)).then(cambio => { if (cambio && conCopia) avisarCambios(); }).catch(() => {});
          }
          return r;
        });
      if (copia === undefined) return deRed;
      // Abrir una cotización con una copia vieja podría pisar cambios hechos en la web: ahí sí se espera a la red
      const vieja = recurso === 'quotes' && /[?&]id=/.test(consulta) && !(Date.now() - fresco[COTS] < 6 * 60000);
      return Promise.race([
        deRed.catch(() => respuesta(copia)),
        new Promise(ok => setTimeout(() => { conCopia = true; ok(respuesta(copia)); }, vieja ? ESPERA_LEER : ESPERA_COPIA)),
      ]);
    }

    if (!EDITABLES.includes(recurso)) return red(entrada, opciones); // usuarios y permisos: solo con internet
    const operacion = crypto.randomUUID();
    const guardar = () => encolar(consulta, metodo, opciones.body, operacion).then(respuesta);
    if (sinRed()) return guardar();
    // Lo pendiente va primero: así se respeta el orden de los cambios
    if ((await pendientes()).length) {
      await enviar();
      if ((await pendientes()).length) return guardar();
    }
    let r;
    try {
      r = await pedir(`${location.origin}/api/${await consultaReal(consulta)}`,
        { ...opciones, body: await cuerpoReal(opciones.body), headers: { ...opciones.headers, 'X-Operacion': operacion } }, ESPERA_GUARDAR);
    } catch { return guardar(); } // si sí llegó, el servidor reconoce la operación y no la repite
    if (r.ok) {
      const c = recurso === 'quotes' ? COTS : recurso === 'categories' ? 'materials' : recurso;
      delete fresco[c];
      setTimeout(() => descargar([c]), 500);
    }
    return r;
  };

  // ── Cerrar sesión ───────────────────────────────────────────
  // Borra la copia de este usuario; lo que falta por enviar se conserva hasta que vuelva a entrar
  window.sestCerrarSesion = async function () {
    const n = (await pendientes()).length;
    const partes = [
      sinRed() && 'Estás sin internet: no podrás volver a entrar hasta tener conexión.',
      n && `Tienes ${n === 1 ? '1 cambio' : n + ' cambios'} sin enviar. Se conservan en este celular y se envían cuando vuelvas a entrar con tu cuenta.`,
    ].filter(Boolean);
    if (partes.length && !confirm(partes.join('\n\n') + '\n\n¿Cerrar sesión?')) return false;
    const pre = `${usuarioActual().id}|`;
    await enTurno(() => en('datos', 'readwrite', s => s.delete(IDBKeyRange.bound(pre, pre + '\uffff'))));
    return true;
  };

  // Cuenta eliminada: se borra su copia y también lo que faltaba por enviar
  window.sestBorrarCopia = async function () {
    const { id } = usuarioActual(), pre = `${id}|`;
    await enTurno(async () => {
      await en('datos', 'readwrite', s => s.delete(IDBKeyRange.bound(pre, pre + '\uffff')));
      for (const p of await en('cola', 'readonly', s => s.getAll())) {
        if (p.usuario === id) await en('cola', 'readwrite', s => s.delete(p.id));
      }
    });
  };

  // ── Versión nueva con la app abierta ────────────────────────
  // Al abrir la app siempre se carga lo último; esto cubre cuando quedó en segundo plano.
  const versiones = html => [...html.matchAll(/(?:src|href)="([^"]+\?v=[^"]+)"/g)].map(m => m[1]).join();
  let actual = '', revisada = Date.now();
  window.addEventListener('load', () => { actual = versiones(document.documentElement.outerHTML); });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    if (Date.now() - ultima > 60000) sincronizar();
    if (!actual || !navigator.onLine || Date.now() - revisada < 10 * 60000) return;
    revisada = Date.now();
    try {
      const r = await red('/dashboard', { cache: 'no-store' });
      const nueva = r.ok ? versiones(await r.text()) : '';
      if (nueva && nueva !== actual) avisar('Hay una versión nueva. Guarda tu trabajo y toca aquí para actualizar', '#f5c800', true, () => location.reload());
    } catch { /* sin señal: se revisa la próxima vez */ }
  });
})();
