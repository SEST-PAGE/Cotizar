/* ═══════════════════════════════════════════════════════════════
   CUADRO DE CARGAS Y BALANCE DE FASES — NEC-SB-IE (Ecuador)
   Sistema monofásico a 3 hilos 120/240 V (L1, L2 y neutro).
   Los cálculos (bal*Calc) no tocan la pantalla: reciben datos y devuelven datos.
   ═══════════════════════════════════════════════════════════════ */

// ─── REGLAS ─────────────────────────────────────────────────
const BAL_REGLAS = {
  ilum:  { w: 100, max: 15, breaker: 15 },
  tomas: { w: 200, max: 10, breaker: 20 },
  area:  { w: 1500, breaker: 20 },
  wPorHP: 746,
  factorDiseno: 1.25,
  wEspecial: 1500, // sobre esta potencia es "carga especial": cable mínimo 10 AWG
  cocina: { breaker: 40 },
};
const BAL_AREAS = {
  cocina:   { nombre: 'Cocina / mesón',      icono: 'cooking-pot' },
  lavado:   { nombre: 'Lavado / planchado',  icono: 'washing-machine' },
  bano:     { nombre: 'Baño',                icono: 'bath',  gfci: true },
  exterior: { nombre: 'Exterior',            icono: 'trees', gfci: true },
};
const BAL_BREAKERS = [15, 20, 25, 30, 32, 40, 50, 60];
// Breaker principal (2 polos) y su alimentador de cobre THHN. Mínimo 6 AWG (NEC-SB-IE 5.5)
const BAL_PRINCIPAL = [[40,'6'],[50,'6'],[60,'6'],[70,'4'],[80,'4'],[100,'3'],[125,'1'],[150,'1/0'],[175,'2/0'],[200,'3/0'],[225,'4/0']];
const BAL_COMUNES = [
  ['Panel LED', 18, 'W', 120], ['Foco LED', 9, 'W', 120],
  ['Ducha eléctrica', 3500, 'W', 240], ['Cocina de inducción', 6000, 'W', 240], ['Calefón eléctrico', 8000, 'W', 240],
  ['Aire acondicionado', 2500, 'W', 240], ['Horno eléctrico', 3000, 'W', 240], ['Bomba de agua', 1, 'HP', 240],
];

// ─── CÁLCULO ────────────────────────────────────────────────
function balVacio() {
  return { nombre: '', cliente: '', ubicacion: '', ilum: 0, tomas: 0, areas: { cocina: 0, lavado: 0, bano: 0, exterior: 0 }, equipos: [], demanda: 100 };
}
function balWatts(valor, unidad, voltaje) {
  const v = parseFloat(valor) || 0;
  return unidad === 'kW' ? v * 1000 : unidad === 'A' ? v * voltaje : unidad === 'HP' ? v * BAL_REGLAS.wPorHP : v;
}
function balCalibre(breaker) {
  return breaker <= 15 ? 14 : breaker <= 20 ? 12 : breaker <= 32 ? 10 : breaker <= 40 ? 8 : 6;
}
// Reparte los puntos en la menor cantidad de circuitos, lo más parejos posible
function balRepartir(total, max) {
  const n = Math.ceil(total / max);
  return Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));
}
function balEquipoCalc(e, cantidad = 1) {
  const w = balWatts(e.valor, e.unidad, e.voltaje) * cantidad, i = w / e.voltaje;
  const diseno = i * BAL_REGLAS.factorDiseno, notas = [];
  // 1e-9: que un redondeo de decimales no suba un breaker de más
  let breaker = BAL_BREAKERS.find(b => b >= diseno - 1e-9) || null;
  if (breaker && e.voltaje === 240 && /^cocina/i.test(e.nombre.trim()) && breaker < BAL_REGLAS.cocina.breaker) {
    breaker = BAL_REGLAS.cocina.breaker;
    notas.push('Cocina: mínimo 40 A');
  }
  let awg = breaker ? balCalibre(breaker) : null;
  if (awg > 10 && w > BAL_REGLAS.wEspecial) { awg = 10; notas.push('Carga especial: mínimo 10 AWG'); }
  if (!breaker) notas.push('Supera 60 A: necesita diseño aparte');
  return { w, i, breaker, awg, notas };
}
// Un equipo de 1.500 W o más lleva circuito propio. Los pequeños (paneles LED, focos…) comparten
// circuito hasta 1.500 W, y si son luces, hasta 15 por circuito.
const BAL_ES_LUZ = /\b(led|focos?|focus|luminarias?|l[aá]mparas?|reflector(es)?)\b/i;
function balEquipoCircuitos(e) {
  const w = balWatts(e.valor, e.unidad, e.voltaje);
  if (!(w > 0)) return [];
  const porPotencia = w >= BAL_REGLAS.wEspecial ? 1 : Math.floor(BAL_REGLAS.wEspecial / w + 1e-9);
  const max = BAL_ES_LUZ.test(e.nombre) ? Math.min(porPotencia, BAL_REGLAS.ilum.max) : porPotencia;
  return balRepartir(e.cantidad, max).map(cant => ({ cant, ...balEquipoCalc(e, cant) }));
}
const balUnidad = e => `${String(e.valor).replace('.', ',')} ${e.unidad}`;
function balCircuitosCalc(b) {
  const R = BAL_REGLAS, cs = [];
  const de120 = (tipo, desc, w, breaker, notas, puntos) =>
    cs.push({ tipo, desc, puntos, w, v: 120, i: w / 120, polos: 1, breaker, awg: balCalibre(breaker), notas });
  balRepartir(b.ilum, R.ilum.max).forEach((n, k) => de120('ilum', `Iluminación ${k + 1}`, n * R.ilum.w, R.ilum.breaker, [], n));
  balRepartir(b.tomas, R.tomas.max).forEach((n, k) => de120('tomas', `Tomacorrientes ${k + 1}`, n * R.tomas.w, R.tomas.breaker, [], n));
  Object.entries(BAL_AREAS).forEach(([k, a]) => {
    const n = b.areas[k] || 0;
    for (let j = 1; j <= n; j++) de120('area', `Tomacorriente ${a.nombre}${n > 1 ? ' ' + j : ''}`, R.area.w, R.area.breaker, a.gfci ? ['Protección GFCI'] : [], 1);
  });
  b.equipos.forEach(e => {
    balEquipoCircuitos(e).forEach((c, k, todos) => cs.push({
      tipo: 'equipo', id: e.id, nombre: e.nombre, puntos: c.cant, w: c.w, v: e.voltaje, i: c.i, polos: e.voltaje === 240 ? 2 : 1, breaker: c.breaker, awg: c.awg, notas: c.notas,
      desc: e.nombre + (todos.length > 1 ? ` ${k + 1}` : '') + (c.cant > 1 ? ` (${c.cant} × ${balUnidad(e)})` : ''),
    }));
  });
  cs.forEach((c, k) => { c.n = k + 1; });
  return cs;
}
function balCalc(b) {
  const cs = balCircuitosCalc(b);
  let L1 = 0, L2 = 0;
  cs.forEach(c => { c.l1 = c.l2 = 0; if (c.v === 240) { c.l1 = c.l2 = c.w / 2; L1 += c.l1; L2 += c.l2; } });
  // Greedy: de mayor a menor, cada carga de 120 V va a la línea con menos potencia acumulada
  cs.filter(c => c.v === 120).sort((x, y) => y.w - x.w).forEach(c => {
    if (L1 <= L2) { c.l1 = c.w; L1 += c.w; } else { c.l2 = c.w; L2 += c.w; }
  });
  const max = Math.max(L1, L2), min = Math.min(L1, L2);
  const desbalance = max > 0 ? (max - min) / max * 100 : 0;
  const polos = cs.reduce((s, c) => s + c.polos, 0);
  const iDiseno = max / 120 * (b.demanda / 100) * BAL_REGLAS.factorDiseno;
  const pr = BAL_PRINCIPAL.find(([a]) => a >= iDiseno - 1e-9);
  return {
    cs, L1, L2, total: L1 + L2, i1: L1 / 120, i2: L2 / 120, neutro: Math.abs(L1 - L2) / 120,
    desbalance, nivel: desbalance < 5 ? 'ok' : desbalance <= 10 ? 'warn' : 'err',
    iDiseno, principal: pr ? pr[0] : null, principalAwg: pr ? pr[1] : null,
    polos, reserva: Math.ceil(polos / 5), // NEC-SB-IE 6.d: una reserva por cada cinco salidas
  };
}

// ─── ESTADO Y FORMATO ───────────────────────────────────────
let bal = balVacio(), _balId = null, _balEditando = null, _balGuardado = JSON.stringify(bal), _balLista = [], _balGuardando = false;
const balNum = (n, d = 0) => (n || 0).toLocaleString('es-EC', { minimumFractionDigits: d, maximumFractionDigits: d });
const BAL_NIVEL = { ok: 'Óptimo', warn: 'Aceptable, conviene mejorar', err: 'Desbalance alto' };
function balSinGuardar() { return JSON.stringify(bal) !== _balGuardado; }
function balBreakerTxt(c) { return c.breaker ? `${c.polos}P - ${c.breaker} A` : 'Revisar'; }

// ─── PANTALLA ───────────────────────────────────────────────
function initBalance() {
  document.getElementById('bal-areas').innerHTML = Object.entries(BAL_AREAS).map(([k, a]) => balPasoHTML(k, a)).join('');
  document.getElementById('bal-comunes').innerHTML = BAL_COMUNES.map((c, i) => `<button type="button" class="bal-chip" onclick="balComun(${i})">${esc(c[0])}</button>`).join('');
  balPintarDatos();
}
function balPasoHTML(k, a) {
  return `<div class="bal-paso-fila">
    <i data-lucide="${a.icono}"></i>
    <div class="bal-paso-txt"><b>${esc(a.nombre)}</b><small>1.500 W · 20 A${a.gfci ? ' · GFCI' : ''}</small></div>
    <div class="bal-paso"><button type="button" aria-label="Quitar ${esc(a.nombre)}" onclick="balArea('${k}',-1)">−</button><b id="bal-area-${k}">0</b><button type="button" aria-label="Agregar ${esc(a.nombre)}" onclick="balArea('${k}',1)">+</button></div>
  </div>`;
}
function balPintarDatos() {
  ['nombre', 'cliente', 'ubicacion'].forEach(k => sSet('bal-' + k, bal[k]));
  sSet('bal-ilum', bal.ilum || ''); sSet('bal-tomas', bal.tomas || ''); sSet('bal-demanda', bal.demanda);
  balCancelarEquipo();
  balPintar();
}
function balTexto(campo, el) { bal[campo] = el.value; balPintarEstado(); }
function balPuntos(campo, el) {
  bal[campo] = Math.min(500, Math.max(0, parseInt(el.value, 10) || 0));
  if (el.value !== '' && String(bal[campo]) !== el.value) el.value = bal[campo];
  balPintar();
}
function balSumar(campo, paso) {
  bal[campo] = Math.min(500, Math.max(0, bal[campo] + paso));
  sSet('bal-' + campo, bal[campo] || '');
  balPintar();
}
function balArea(k, paso) { bal.areas[k] = Math.min(20, Math.max(0, bal.areas[k] + paso)); balPintar(); }
function balDemanda(el) { bal.demanda = Math.min(100, Math.max(1, parseFloat(el.value) || 100)); balPintar(); }

function balPintarEstado() {
  sTxt('bal-estado', balSinGuardar() ? 'Cambios sin guardar' : _balId ? 'Guardado' : 'Proyecto nuevo');
}
function balPintar() {
  const r = balCalc(bal), nIlum = Math.ceil(bal.ilum / BAL_REGLAS.ilum.max), nTomas = Math.ceil(bal.tomas / BAL_REGLAS.tomas.max);
  const circ = (n, a) => n ? `${n} ${n === 1 ? 'circuito' : 'circuitos'} de ${a} A` : `Máximo ${a === 15 ? 15 : 10} por circuito`;
  sTxt('bal-ilum-nota', circ(nIlum, 15)); sTxt('bal-tomas-nota', circ(nTomas, 20));
  Object.keys(BAL_AREAS).forEach(k => sTxt('bal-area-' + k, bal.areas[k]));

  // Balance
  const max = Math.max(r.L1, r.L2) || 1, hay = r.total > 0;
  const linea = (n, w, i) => `<div class="bal-linea"><div><b>${n}</b><span><strong>${balNum(w)} W</strong> · ${balNum(i, 1)} A</span></div><div class="bal-barra"><i class="bal-${n.toLowerCase()}" style="width:${w / max * 100}%"></i></div></div>`;
  document.getElementById('bal-resultado').innerHTML = `
    ${linea('L1', r.L1, r.i1)}${linea('L2', r.L2, r.i2)}
    <div class="bal-alerta ${hay ? 'bal-' + r.nivel : ''}" role="status">
      <span>Desbalance</span><strong>${balNum(r.desbalance, 1)} %</strong><small>${hay ? BAL_NIVEL[r.nivel] : 'Agrega cargas para calcular'}</small>
    </div>
    <dl class="bal-datos">
      <div><dt>Potencia total instalada</dt><dd>${balNum(r.total)} W</dd></div>
      <div><dt>Corriente en el neutro</dt><dd>${balNum(r.neutro, 1)} A</dd></div>
      <div><dt>Espacios en el tablero</dt><dd>${r.polos} + ${r.reserva} de reserva</dd></div>
    </dl>
    <div class="bal-principal"><span>Breaker principal sugerido</span>
      <strong>${!hay ? '—' : r.principal ? `2P - ${r.principal} A` : 'Diseño especial'}</strong>
      <small>${!hay ? '' : r.principal ? `Acometida: cobre THHN ${r.principalAwg} AWG` : 'La carga supera 225 A por línea'}</small></div>`;

  // En el celular, el resultado queda siempre a la vista mientras se agregan cargas
  document.getElementById('bal-mini').innerHTML = `<span><i class="bal-l1"></i>L1 <b>${balNum(r.L1)} W</b></span><span><i class="bal-l2"></i>L2 <b>${balNum(r.L2)} W</b></span><span class="${hay ? 'bal-t-' + r.nivel : ''}">Desb. <b>${balNum(r.desbalance, 1)} %</b></span>`;

  // Equipos agregados
  document.getElementById('bal-equipos').innerHTML = bal.equipos.map(e => {
    return `<div class="bal-eq${_balEditando === e.id ? ' on' : ''}"><div><b>${esc(e.nombre)}</b><small>${esc(balResumenEquipo(e))}</small></div>${balBotones(e.id, e.nombre)}</div>`;
  }).join('');

  document.getElementById('bal-cuadro').innerHTML = hay ? balTablaHTML(r) : `<div class="empty"><div class="empty-ico"><i data-lucide="table-properties" style="width:36px;height:36px"></i></div><p>Agrega puntos, áreas o equipos y aquí aparecerá el cuadro de cargas.</p></div>`;
  ['bal-btn-imprimir', 'bal-btn-pdf'].forEach(id => { document.getElementById(id).disabled = !hay; });
  balPintarEstado();
  refreshIcons();
}
// Ej: "7 × 18 W = 126 W · 120 V · 1P - 15 A · 14 AWG"
function balResumenEquipo(e) {
  const cs = balEquipoCircuitos(e), w = cs.reduce((s, c) => s + c.w, 0), polos = e.voltaje === 240 ? 2 : 1;
  const total = e.cantidad > 1 ? `${e.cantidad} × ${balUnidad(e)} = ${balNum(w)} W` : e.unidad === 'W' ? balUnidad(e) : `${balUnidad(e)} = ${balNum(w)} W`;
  const c = cs[0]; // el más cargado
  if (!c) return 'Sin potencia: edita el valor';
  return `${total} · ${e.voltaje} V · ${cs.length > 1 ? cs.length + ' circuitos de ' : ''}${c.breaker ? `${polos}P - ${c.breaker} A · ${c.awg} AWG` : 'supera 60 A, necesita diseño aparte'}`;
}
function balBotones(id, nombre) {
  return `<span class="bal-acc"><button type="button" class="btn btn-ghost btn-sm" aria-label="Editar ${esc(nombre)}" title="Editar" onclick="balEditarEquipo(${id})"><i data-lucide="pencil"></i></button><button type="button" class="btn btn-danger btn-sm" aria-label="Eliminar ${esc(nombre)}" title="Eliminar" onclick="balEliminarEquipo(${id})"><i data-lucide="trash-2"></i></button></span>`;
}
function balTablaHTML(r) {
  const w = n => n ? balNum(n) : '—';
  return `<table class="bal-tabla"><thead><tr><th>N°</th><th>Circuito</th><th>Cantidad</th><th>Voltaje</th><th>Potencia (W)</th><th>Corriente (A)</th><th>Breaker</th><th>Cable THHN</th><th>L1 (W)</th><th>L2 (W)</th><th></th></tr></thead>
  <tbody>${r.cs.map(c => `<tr>
    <td class="bt-n">${c.n}</td>
    <td class="bt-desc">${esc(c.desc)}${c.notas.map(n => `<small class="${c.breaker ? '' : 'bal-mal'}">${esc(n)}</small>`).join('')}</td>
    <td class="num" data-l="Cantidad">${c.puntos}</td><td class="num" data-l="Voltaje">${c.v} V</td>
    <td class="num" data-l="Potencia">${balNum(c.w)}<i> W</i></td><td class="num" data-l="Corriente">${balNum(c.i, 1)}<i> A</i></td>
    <td class="${c.breaker ? '' : 'bal-mal'}" data-l="Breaker">${balBreakerTxt(c)}</td><td data-l="Cable">${c.awg ? c.awg + ' AWG' : '—'}</td>
    <td class="num bal-c1" data-l="L1">${w(c.l1)}<i>${c.l1 ? ' W' : ''}</i></td><td class="num bal-c2" data-l="L2">${w(c.l2)}<i>${c.l2 ? ' W' : ''}</i></td>
    <td class="bt-acc">${c.tipo === 'equipo' ? balBotones(c.id, c.nombre) : ''}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td></td><td class="bt-desc">Total instalado</td><td></td><td></td><td class="num" data-l="Potencia">${balNum(r.total)}<i> W</i></td><td></td><td></td><td></td><td class="num bal-c1" data-l="L1">${balNum(r.L1)}<i> W</i></td><td class="num bal-c2" data-l="L2">${balNum(r.L2)}<i> W</i></td><td></td></tr></tfoot></table>`;
}

// ─── EQUIPOS ────────────────────────────────────────────────
function balLlenarEquipo(nombre, valor, unidad, voltaje, cantidad = 1) {
  sSet('bal-eq-nombre', nombre); sSet('bal-eq-valor', valor); sSet('bal-eq-unidad', unidad); sSet('bal-eq-voltaje', String(voltaje)); sSet('bal-eq-cantidad', cantidad);
  balVistaEquipo();
}
function balComun(i) {
  balLlenarEquipo(...BAL_COMUNES[i]);
  const c = document.getElementById('bal-eq-cantidad'); c.focus(); c.select();
}
function balLeerEquipo() {
  return { nombre: sGet('bal-eq-nombre').trim().slice(0, 80), valor: parseFloat(sGet('bal-eq-valor')) || 0, unidad: sGet('bal-eq-unidad'), voltaje: parseInt(sGet('bal-eq-voltaje'), 10), cantidad: Math.max(0, parseInt(sGet('bal-eq-cantidad'), 10) || 0) };
}
// Resultado del equipo mientras se escribe, antes de agregarlo
function balVistaEquipo() {
  const e = balLeerEquipo(), el = document.getElementById('bal-eq-vista');
  el.classList.remove('bal-mal');
  el.textContent = e.valor > 0 && e.cantidad > 0 && e.cantidad <= 500 ? balResumenEquipo(e) : '';
}
function balGuardarEquipo(ev) {
  ev.preventDefault();
  const e = balLeerEquipo(), el = document.getElementById('bal-eq-vista');
  const falla = (m, id) => { el.textContent = m; el.classList.add('bal-mal'); document.getElementById(id).focus(); };
  if (!e.nombre) return falla('Escribe el nombre del equipo', 'bal-eq-nombre');
  if (!(e.valor > 0)) return falla('Escribe un valor mayor a cero', 'bal-eq-valor');
  if (e.cantidad < 1 || e.cantidad > 500) return falla('La cantidad debe estar entre 1 y 500', 'bal-eq-cantidad');
  if (balWatts(e.valor, e.unidad, e.voltaje) * e.cantidad > 200000) return falla('La potencia es demasiado alta, revisa el valor, la unidad y la cantidad', 'bal-eq-valor');
  if (_balEditando !== null) Object.assign(bal.equipos.find(x => x.id === _balEditando), e);
  else {
    if (bal.equipos.length >= 200) return falla('Máximo 200 equipos por proyecto', 'bal-eq-nombre');
    bal.equipos.push({ id: Math.max(0, ...bal.equipos.map(x => x.id)) + 1, ...e });
  }
  balCancelarEquipo();
  balPintar();
}
function balEditarEquipo(id) {
  const e = bal.equipos.find(x => x.id === id); if (!e) return;
  _balEditando = id;
  balLlenarEquipo(e.nombre, e.valor, e.unidad, e.voltaje, e.cantidad);
  sTxt('bal-eq-btn', 'Guardar cambios');
  document.getElementById('bal-eq-cancelar').hidden = false;
  balPintar();
  document.getElementById('bal-eq-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('bal-eq-nombre').focus({ preventScroll: true });
}
function balCancelarEquipo() {
  const editaba = _balEditando !== null;
  _balEditando = null;
  balLlenarEquipo('', '', 'W', 120);
  sTxt('bal-eq-btn', 'Agregar equipo');
  document.getElementById('bal-eq-cancelar').hidden = true;
  if (editaba) document.querySelectorAll('.bal-eq.on').forEach(x => x.classList.remove('on'));
}
function balEliminarEquipo(id) {
  const e = bal.equipos.find(x => x.id === id);
  if (!e || !confirm(`¿Eliminar "${e.nombre}" del cuadro de cargas?`)) return;
  bal.equipos = bal.equipos.filter(x => x.id !== id);
  if (_balEditando === id) balCancelarEquipo();
  balPintar();
}

// ─── PROYECTOS (base de datos) ──────────────────────────────
const BAL_TIPO = 'balance_nec';
function balDescartar() { return !balSinGuardar() || confirm('Tienes cambios sin guardar en este cuadro de cargas.\n¿Continuar sin guardarlos?'); }
function balNuevo() {
  if (!balDescartar()) return;
  bal = balVacio(); _balId = null; _balGuardado = JSON.stringify(bal);
  balPintarDatos();
}
async function balGuardar() {
  if (_balGuardando) return;
  if (!bal.nombre.trim()) { toast('Escribe el nombre del proyecto', 'err'); document.getElementById('bal-nombre').focus(); return; }
  if (!balCalc(bal).total) { toast('Agrega al menos una carga antes de guardar', 'err'); return; }
  _balGuardando = true;
  const foto = JSON.stringify(bal), { nombre, cliente, ubicacion, ...datos } = JSON.parse(foto);
  const r = await api(_balId ? `electrical-projects?id=${_balId}` : 'electrical-projects', {
    method: _balId ? 'PUT' : 'POST',
    body: JSON.stringify({ nombre: nombre.trim(), cliente, ubicacion, tipo: BAL_TIPO, sistema: '120/240', cargas: [datos] })
  });
  _balGuardando = false;
  if (isErr(r)) { toast(r?.msg || 'No se pudo guardar el proyecto', 'err'); return; }
  _balId = r.id; _balGuardado = foto;
  balPintarEstado();
  toast('Cuadro de cargas guardado', 'ok');
}
async function balAbrirProyectos() {
  const el = document.getElementById('bal-proyectos');
  el.innerHTML = '<div class="loading"><div class="spin"></div><p>Cargando…</p></div>';
  if (!document.getElementById('m-bal').classList.contains('on')) openModal('m-bal');
  const r = await api('electrical-projects');
  if (isErr(r)) { el.innerHTML = `<div class="empty"><p>${esc(r?.msg || 'No se pudo cargar la lista')}</p></div>`; return; }
  // Los proyectos de la calculadora anterior siguen en la base de datos y se pueden convertir
  _balLista = r.filter(p => !['cable_calc', 'proteccion_calc', 'tuberia_calc'].includes(p.tipo));
  el.innerHTML = _balLista.length ? _balLista.map(p => `<div class="bal-eq${p.id === _balId ? ' on' : ''}">
    <div><b>${esc(p.nombre)}</b><small>${[p.cliente, new Date(p.updatedAt).toLocaleDateString('es-EC'), p.tipo === BAL_TIPO ? '' : 'calculadora anterior'].filter(Boolean).map(esc).join(' · ')}</small></div>
    <span class="bal-acc"><button type="button" class="btn btn-ghost btn-sm" onclick="balAbrir(${p.id})">Abrir</button><button type="button" class="btn btn-danger btn-sm" title="Eliminar" aria-label="Eliminar ${esc(p.nombre)}" onclick="balBorrar(${p.id})"><i data-lucide="trash-2"></i></button></span></div>`).join('')
    : '<div class="empty"><p>Todavía no tienes proyectos guardados.</p></div>';
  refreshIcons();
}
// Datos guardados → estado válido, aunque falten campos
function balLeerProyecto(p) {
  const b = { ...balVacio(), nombre: p.nombre || '', cliente: p.cliente || '', ubicacion: p.ubicacion || '' };
  const cargas = Array.isArray(p.cargas) ? p.cargas : [];
  if (p.tipo === BAL_TIPO) {
    const d = cargas[0] || {};
    b.ilum = parseInt(d.ilum, 10) || 0; b.tomas = parseInt(d.tomas, 10) || 0; b.demanda = parseFloat(d.demanda) || 100;
    Object.keys(b.areas).forEach(k => { b.areas[k] = parseInt(d.areas?.[k], 10) || 0; });
    b.equipos = (d.equipos || []).map((e, i) => ({ id: i + 1, nombre: String(e.nombre || 'Equipo'), valor: parseFloat(e.valor) || 0, unidad: ['W', 'kW', 'A', 'HP'].includes(e.unidad) ? e.unidad : 'W', voltaje: e.voltaje === 240 ? 240 : 120, cantidad: parseInt(e.cantidad, 10) || 1 }));
  } else {
    cargas.forEach(c => {
      const w = parseFloat(c.potencia) || 0, cantidad = Math.min(500, Math.max(1, Math.round(parseFloat(c.cantidad) || 1)));
      if (w > 0) b.equipos.push({ id: b.equipos.length + 1, nombre: c.desc || 'Carga', valor: w, unidad: 'W', voltaje: c.sistema === 'mono2f' || c.sistema === 'tri' || c.voltaje > 130 ? 240 : 120, cantidad });
    });
  }
  return b;
}
function balAbrir(id) {
  const p = _balLista.find(x => x.id === id);
  if (!p || !balDescartar()) return;
  const nuevo = p.tipo === BAL_TIPO;
  bal = balLeerProyecto(p);
  // Uno anterior se guarda como proyecto aparte: el original no se toca
  _balId = nuevo ? p.id : null;
  _balGuardado = nuevo ? JSON.stringify(bal) : '';
  closeModal('m-bal');
  balPintarDatos();
  if (!nuevo) toast('Proyecto anterior convertido: cada carga pasó a "Equipos". Revísalo antes de guardarlo.', 'info');
}
async function balBorrar(id) {
  const p = _balLista.find(x => x.id === id);
  if (!p || !confirm(`¿Eliminar el proyecto "${p.nombre}"?\nEsta acción no se puede deshacer.`)) return;
  const r = await api(`electrical-projects?id=${id}`, { method: 'DELETE' });
  if (isErr(r)) { toast(r?.msg || 'No se pudo eliminar', 'err'); return; }
  if (_balId === id) { _balId = null; _balGuardado = ''; balPintarEstado(); }
  toast('Proyecto eliminado', 'ok');
  balAbrirProyectos();
}

// ─── IMPRIMIR Y PDF: mismos datos para ambos ────────────────
function balInforme() {
  const r = balCalc(bal), n = v => v ? balNum(v) : '-';
  return {
    r, fecha: new Date().toLocaleDateString('es-EC', { day: '2-digit', month: 'long', year: 'numeric' }),
    datos: [['Proyecto', bal.nombre.trim() || 'Sin nombre'], ['Cliente', bal.cliente.trim() || '-'], ['Ubicación', bal.ubicacion.trim() || '-'], ['Sistema', 'Monofásico 3 hilos, 120/240 V (L1, L2, N)']],
    cabeza: ['N°', 'Circuito', 'Cantidad', 'Voltaje', 'Potencia (W)', 'Corriente (A)', 'Breaker', 'Cable THHN', 'L1 (W)', 'L2 (W)', 'Observación'],
    filas: r.cs.map(c => [c.n, c.desc, c.puntos, c.v + ' V', balNum(c.w), balNum(c.i, 1), balBreakerTxt(c), c.awg ? c.awg + ' AWG' : '-', n(c.l1), n(c.l2), c.notas.join('. ')].map(String)),
    pie: ['', 'TOTAL INSTALADO', '', '', balNum(r.total), '', '', '', balNum(r.L1), balNum(r.L2), ''],
    resumen: [
      ['Potencia L1', `${balNum(r.L1)} W (${balNum(r.i1, 1)} A)`], ['Potencia L2', `${balNum(r.L2)} W (${balNum(r.i2, 1)} A)`],
      ['Desbalance', `${balNum(r.desbalance, 1)} % - ${BAL_NIVEL[r.nivel]}`], ['Corriente en el neutro', `${balNum(r.neutro, 1)} A`],
      ['Potencia total instalada', `${balNum(r.total)} W`], ['Demanda aplicada', `${balNum(bal.demanda)} %`],
      ['Breaker principal', r.principal ? `2P - ${r.principal} A` : 'Diseño especial'], ['Acometida', r.principal ? `Cobre THHN ${r.principalAwg} AWG` : 'Diseño especial'],
      ['Espacios en el tablero', `${r.polos} ocupados + ${r.reserva} de reserva`],
    ],
    autor: [usuario?.nombre, usuario?.apellido].filter(Boolean).join(' '),
  };
}
function balImprimir() {
  // En la app de Android no hay impresión directa: el PDF abre el menú de compartir, que incluye imprimir
  if (window.Capacitor?.isNativePlatform?.()) return balPDF();
  const f = balInforme(), fila = (t, a) => `<tr>${a.map(x => `<${t}>${esc(x)}</${t}>`).join('')}</tr>`;
  document.getElementById('bal-impresion').innerHTML = `
    <header><img src="logo_pdf.jpg" alt=""><div><h1>Cuadro de cargas y balance de fases</h1><p>${esc(f.fecha)} · NEC-SB-IE</p></div></header>
    <dl>${f.datos.map(d => `<div><dt>${d[0]}</dt><dd>${esc(d[1])}</dd></div>`).join('')}</dl>
    <table><thead>${fila('th', f.cabeza)}</thead><tbody>${f.filas.map(x => fila('td', x)).join('')}${fila('th', f.pie)}</tbody></table>
    <dl class="res">${f.resumen.map(d => `<div><dt>${d[0]}</dt><dd>${esc(d[1])}</dd></div>`).join('')}</dl>
    ${f.autor ? `<p class="firma">Elaborado por: ${esc(f.autor)}</p>` : ''}`;
  const img = document.querySelector('#bal-impresion img');
  const listo = () => { document.body.classList.add('bal-imprime'); window.print(); };
  window.addEventListener('afterprint', () => document.body.classList.remove('bal-imprime'), { once: true });
  img.decode().then(listo, listo);
}
async function balPDF() {
  const f = balInforme();
  _mostrarLoadingPdf('Preparando el cuadro de cargas…');
  try {
    const logo = await cargarLogoBase64(), { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), m = 12;
    const txt = (t, x, y, tam, peso, color, op) => { doc.setFontSize(tam); doc.setFont('helvetica', peso); doc.setTextColor(...color); doc.text(t, x, y, op); };
    const gris = [100, 100, 100], negro = [20, 20, 20];
    if (logo) doc.addImage(logo, 'JPEG', m, 9, 18, 18);
    txt('Cuadro de cargas y balance de fases', m + (logo ? 23 : 0), 17, 16, 'bold', negro);
    txt(`${f.fecha}  |  NEC-SB-IE`, m + (logo ? 23 : 0), 23, 9, 'normal', gris);
    doc.setDrawColor(245, 200, 0); doc.setLineWidth(.7); doc.line(m, 30, W - m, 30);
    const ancho = (W - 2 * m) / 4;
    f.datos.forEach(([k, v], i) => {
      txt(k, m + i * ancho, 36, 8, 'normal', gris);
      doc.setFontSize(9.5); doc.setFont('helvetica', 'bold');
      txt(doc.splitTextToSize(v, ancho - 4).slice(0, 2), m + i * ancho, 41, 9.5, 'bold', negro);
    });
    const der = { halign: 'right' }, cen = { halign: 'center' };
    doc.autoTable({
      head: [f.cabeza], body: f.filas, foot: [f.pie], showFoot: 'lastPage', startY: 50, margin: { left: m, right: m, bottom: 16, top: 14 }, theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 1.9, textColor: negro, lineColor: [210, 210, 210], lineWidth: .1, valign: 'middle' },
      headStyles: { fillColor: [18, 23, 41], textColor: 255, halign: 'center' }, footStyles: { fillColor: [255, 246, 204], textColor: negro, fontStyle: 'bold' },
      columnStyles: { 0: { ...cen, cellWidth: 9 }, 2: { ...cen, cellWidth: 17 }, 3: { ...cen, cellWidth: 16 }, 4: der, 5: der, 6: cen, 7: cen, 8: der, 9: der, 10: { cellWidth: 48 } },
      didParseCell: d => { if (d.section === 'foot' && [4, 8, 9].includes(d.column.index)) d.cell.styles.halign = 'right'; },
    });
    let y = doc.lastAutoTable.finalY + 8;
    if (y > H - 48) { doc.addPage(); y = 16; }
    const c3 = (W - 2 * m) / 3;
    f.resumen.forEach(([k, v], i) => {
      const x = m + (i % 3) * c3, yy = y + Math.floor(i / 3) * 11;
      txt(k, x, yy, 8, 'normal', gris); txt(v, x, yy + 4.8, 10.5, 'bold', negro);
    });
    const pags = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pags; i++) {
      doc.setPage(i);
      if (f.autor) txt('Elaborado por: ' + f.autor, m, H - 7, 8, 'normal', gris);
      txt(`Página ${i} de ${pags}`, W - m, H - 7, 8, 'normal', gris, { align: 'right' });
    }
    await guardarPDF(doc, `Cuadro_de_cargas_${(bal.nombre.trim() || 'proyecto').replace(/[^\p{L}\p{N}]+/gu, '_')}.pdf`);
    toast('PDF generado', 'ok');
  } catch (e) {
    console.error('PDF cuadro de cargas:', e);
    toast('No se pudo generar el PDF', 'err');
  } finally { _ocultarLoadingPdf(); }
}
