/* ═══════════════════════════════════════════════════════════════
   TUBERÍAS — diámetro según los cables que van adentro (NEC capítulo 9)
   Los cálculos (tub*Calc) no tocan la pantalla. Usa las tablas de Cables.js.
   ═══════════════════════════════════════════════════════════════ */

// ─── TABLAS ─────────────────────────────────────────────────
const TUB_MEDIDAS = ['1/2"', '3/4"', '1"', '1 1/4"', '1 1/2"', '2"', '2 1/2"', '3"', '3 1/2"', '4"'];
const TUB_MM2 = 645.16; // de pulgadas cuadradas a mm²
// Área interna total en pulgadas cuadradas, NEC capítulo 9, tabla 4
const TUB_TIPOS = {
  EMT:   { nombre: 'EMT', sub: 'Metálica liviana', a: [.304, .533, .864, 1.496, 2.036, 3.356, 5.858, 8.846, 11.545, 14.753] },
  PVC40: { nombre: 'PVC cédula 40', sub: 'Plástica rígida', a: [.285, .508, .832, 1.453, 1.986, 3.291, 4.695, 7.268, 9.737, 12.554] },
  PVC80: { nombre: 'PVC cédula 80', sub: 'Plástica pesada', a: [.217, .409, .688, 1.237, 1.711, 2.874, 4.119, 6.442, 8.688, 11.258] },
  IMC:   { nombre: 'IMC', sub: 'Metálica intermedia', a: [.342, .586, .959, 1.647, 2.225, 3.630, 5.135, 7.922, 10.584, 13.631] },
  RMC:   { nombre: 'RMC', sub: 'Metálica pesada', a: [.314, .549, .887, 1.526, 2.071, 3.408, 4.866, 7.499, 10.010, 12.882] },
  FMC:   { nombre: 'Flexible BX', sub: 'Metálica flexible', a: [.317, .533, .817, 1.277, 1.858, 3.269, 4.909, 7.069, 9.621, 12.566] },
};
// Área de cada cable con su aislamiento en pulgadas cuadradas, NEC capítulo 9, tabla 5. Mismo orden que CAB_TABLA
const TUB_CABLES = {
  THHN: { nombre: 'THHN / THWN-2', temp: 90, a: [.0097, .0133, .0211, .0366, .0507, .0824, .0973, .1158, .1562, .1855, .2223, .2679, .3237, .3970, .4608, .5242, .5863, .7073, .8676, 1.0496] },
  THW:  { nombre: 'THW / TW', temp: 75, a: [.0139, .0181, .0243, .0437, .0726, .0973, .1134, .1333, .1901, .2223, .2624, .3117, .3718, .4596, .5281, .5958, .6619, .7901, .9729, 1.1652] },
  XHHW: { nombre: 'XHHW-2', temp: 90, a: [.0139, .0181, .0243, .0437, .0590, .0814, .0962, .1146, .1534, .1825, .2190, .2642, .3197, .3904, .4536, .5166, .5782, .6984, .8709, 1.0532] },
};
// Circuitos listos: cables con corriente (c) y tierra (t)
const TUB_CIRCUITOS = [
  ['Luces', { c: ['14', 2], t: '14' }], ['Tomacorrientes', { c: ['12', 2], t: '12' }], ['Ducha 240 V', { c: ['10', 2], t: '10' }],
  ['Cocina 240 V', { c: ['8', 3], t: '10' }], ['Acometida', { c: ['6', 3], t: '8' }],
];
const TUB_MAX = 100; // cables por renglón

// ─── CÁLCULO ────────────────────────────────────────────────
function tubVacio() { return { nombre: '', cliente: '', notas: '', tubo: 'EMT', aisla: 'THHN', cables: [] }; } // cables: { awg, n, tierra }
const tubLlenado = n => n === 1 ? .53 : n === 2 ? .31 : .4; // NEC capítulo 9, tabla 1
const tubArea = (d, awg) => TUB_CABLES[d.aisla].a[cabIdx(awg)] * TUB_MM2;
function tubCalc(d) {
  const cables = d.cables.filter(c => c.n > 0), n = cables.reduce((s, c) => s + c.n, 0);
  if (!n) return null;
  const area = cables.reduce((s, c) => s + c.n * tubArea(d, c.awg), 0), max = tubLlenado(n);
  const medir = k => TUB_TIPOS[k].a.map((a, i) => ({ i, medida: TUB_MEDIDAS[i], area: a * TUB_MM2, uso: area / (a * TUB_MM2) * 100, cabe: area <= a * TUB_MM2 * max + 1e-9 }));
  const filas = medir(d.tubo), final = filas.find(f => f.cabe) || null;
  // Más de 3 cables con corriente se calientan entre ellos: baja la capacidad (NEC 310.15(C)(1))
  const activos = cables.reduce((s, c) => s + (c.tierra ? 0 : c.n), 0);
  const factor = activos <= 3 ? 1 : (CAB_AGRUP.find(a => activos <= a[0]) || [0, 0, .35])[2];
  const breakers = [...new Set(cables.filter(c => !c.tierra).map(c => c.awg))].sort((a, b) => cabIdx(a) - cabIdx(b)).map(awg => {
    const f = CAB_TABLA[cabIdx(awg)], max = x => CAB_BREAKERS[2].findLast(b => b <= cabCapacidad(f, 'Cu', TUB_CABLES[d.aisla].temp, x).breakerMax) || null;
    return { awg, cap: cabCapacidad(f, 'Cu', TUB_CABLES[d.aisla].temp, factor).cap, max: max(factor), normal: max(1) };
  });
  return {
    n, area, max: max * 100, filas, final, activos, factor, breakers,
    otros: Object.keys(TUB_TIPOS).map(k => ({ k, medida: medir(k).find(f => f.cabe)?.medida || null })),
  };
}
// Cuántos cables más de un calibre entran en la tubería elegida
function tubLibre(d, r, awg) {
  if (!r.final) return 0;
  let k = 0;
  while (r.area + (k + 1) * tubArea(d, awg) <= r.final.area * tubLlenado(r.n + k + 1) + 1e-9) k++;
  return k;
}
function tubPorque(d, r) {
  if (!r.final) return 'No caben ni en 4": reparte los cables en varias tuberías.';
  const antes = r.filas[r.final.i - 1];
  return `${r.n === 1 ? 'Con 1 cable' : `Con ${r.n} cables`} la norma permite ocupar hasta el ${r.max} %. ${antes ? `En ${antes.medida} quedaría al ${balNum(antes.uso)} %.` : 'Es la medida más pequeña.'}`;
}
const tubTexto = d => d.cables.filter(c => c.n).map(c => `${c.n} × ${cabNombre(c.awg)}${c.tierra ? ' (tierra)' : ''}`);

// ─── PANTALLA ───────────────────────────────────────────────
let tub = tubVacio();
const tubG = calcGuardados({
  global: 'tubG', pre: 'tub', tipo: 'tuberia_calc', titulo: 'Mis cálculos de tuberías', vacio: tubVacio,
  get: () => tub, set: e => { tub = e; tubPintarDatos(); },
  falta: () => tubCalc(tub) ? '' : 'Agrega al menos un cable antes de guardar',
  leer(d, e) {
    // Los anteriores guardaban un solo calibre, sin distinguir la tierra
    const nuevo = d.version === 2;
    e.tubo = calcUno(nuevo ? d.tubo : d.tipo, Object.keys(TUB_TIPOS), 'EMT'); e.aisla = calcUno(nuevo ? d.aisla : d.aislamiento, Object.keys(TUB_CABLES), 'THHN');
    e.cables = (nuevo ? (Array.isArray(d.cables) ? d.cables : []) : [{ awg: d.awg, n: d.ncond }])
      .map(c => ({ awg: c.awg, n: Math.min(TUB_MAX, parseInt(c.n, 10) || 0), tierra: !!c.tierra })).filter(c => cabIdx(c.awg) >= 0 && c.n > 0);
  },
  resumen(e) {
    const r = tubCalc(e);
    return [`${TUB_TIPOS[e.tubo].nombre}${r?.final ? ' de ' + r.final.medida : ''}`, tubTexto(e).join(' + ')].filter(Boolean).join(' · ');
  },
});
function initTuberias() {
  document.getElementById('tub-tubos').innerHTML = Object.entries(TUB_TIPOS).map(([k, t]) => `<button type="button" data-tubo="${k}" onclick="tubElegir('tubo','${k}')"><b>${t.nombre}</b><small>${t.sub}</small></button>`).join('');
  document.getElementById('tub-circuitos').innerHTML = TUB_CIRCUITOS.map((c, i) => `<button type="button" class="bal-chip" onclick="tubCircuito(${i})">+ ${c[0]}</button>`).join('');
  calcOpciones('tub-awg', CAB_TABLA.map(f => [f.awg, cabNombre(f.awg)]));
  calcOpciones('tub-aisla', Object.entries(TUB_CABLES).map(([k, c]) => [k, c.nombre]));
  sSet('tub-awg', '12');
  tubPintarDatos();
}
function tubPintarDatos() {
  ['nombre', 'cliente', 'notas', 'aisla'].forEach(k => sSet('tub-' + k, tub[k]));
  tubPintar();
}
function tubEscribir(k, el) { tub[k] = el.value; tubG.estado(); }
function tubElegir(k, v) { tub[k] = v; tubPintar(); }
function tubSumarCable(awg, n, tierra) {
  const c = tub.cables.find(x => x.awg === awg && x.tierra === tierra);
  if (c) c.n = Math.min(TUB_MAX, c.n + n);
  else tub.cables.push({ awg, n, tierra });
  tub.cables.sort((a, b) => a.tierra - b.tierra || cabIdx(a.awg) - cabIdx(b.awg));
}
function tubCircuito(i) { const { c, t } = TUB_CIRCUITOS[i][1]; tubSumarCable(c[0], c[1], false); tubSumarCable(t, 1, true); tubPintar(); }
function tubAgregar(ev) {
  ev.preventDefault();
  const n = Math.min(TUB_MAX, Math.max(1, parseInt(document.getElementById('tub-n').value, 10) || 1));
  tubSumarCable(document.getElementById('tub-awg').value, n, document.getElementById('tub-uso').value === 't');
  sSet('tub-n', 1);
  tubPintar();
}
function tubPaso(i, paso) {
  const c = tub.cables[i];
  c.n = Math.min(TUB_MAX, c.n + paso);
  if (c.n < 1) tub.cables.splice(i, 1);
  tubPintar();
}
function tubQuitar(i) { tub.cables.splice(i, 1); tubPintar(); }
function tubLimpiar() { tub.cables = []; tubPintar(); }
function tubPintar() {
  const d = tub, r = tubCalc(d), f = r?.final, tubo = TUB_TIPOS[d.tubo];
  calcMarcar('#tub-tubos', 'tubo', d.tubo);
  document.getElementById('tub-lista').innerHTML = d.cables.length ? d.cables.map((c, i) => `<div class="bal-paso-fila tub-fila">
    <div class="bal-paso-txt"><b>${cabNombre(c.awg)}</b><small>${c.tierra ? 'Tierra' : 'Línea o neutro'}</small></div>
    <div class="bal-paso"><button type="button" aria-label="Quitar un cable ${cabNombre(c.awg)}" onclick="tubPaso(${i},-1)">−</button><output>${c.n}</output><button type="button" aria-label="Agregar un cable ${cabNombre(c.awg)}" onclick="tubPaso(${i},1)">+</button></div>
    <button type="button" class="btn btn-danger btn-sm" title="Quitar" aria-label="Quitar todos los ${cabNombre(c.awg)}" onclick="tubQuitar(${i})"><i data-lucide="trash-2"></i></button></div>`).join('')
    : '<p class="bal-ayuda">Todavía no hay cables. Toca un circuito de arriba o agrega los tuyos.</p>';
  document.getElementById('tub-limpiar').hidden = !d.cables.length;

  const el = document.getElementById('tub-resultado');
  if (!r) el.innerHTML = '<p class="bal-ayuda">Agrega los cables que van en la tubería y aquí aparecerá la medida.</p>';
  else {
    const baja = r.breakers.filter(b => b.max !== b.normal), libre = f ? tubLibre(d, r, '12') : 0;
    el.innerHTML = `
      <div class="cab-cable${f ? '' : ' cab-no'}" role="status"><span>Tubería recomendada</span><strong>${f ? f.medida : 'No caben'}</strong>
        ${f ? `<b>${tubo.nombre}, ${tubo.sub.toLowerCase()}</b>` : ''}<p>${esc(tubPorque(d, r))}</p></div>
      ${f ? `<div class="tub-uso"><div><span>Ocupada</span><strong>${balNum(f.uso, 1)} %</strong></div>
        <div class="bal-barra" role="img" aria-label="Ocupada al ${balNum(f.uso)} %, máximo ${r.max} %"><i style="width:${f.uso}%"></i><em style="left:${r.max}%"></em></div><small>Máximo ${r.max} %${libre ? ` · entran ${libre} más de 12 AWG` : ' · no entra ni un 12 AWG más'}</small></div>` : ''}
      ${r.factor < 1 ? `<div class="bal-aviso cab-aviso bal-${baja.length ? 'warn' : 'ok'}" role="status"><strong>${r.activos} cables con corriente juntos</strong>
        <p>Se calientan entre ellos y su capacidad baja al ${balNum(r.factor * 100)} %. ${baja.length ? 'Breaker máximo: ' + baja.map(b => `${cabNombre(b.awg)} ${b.max ? b.max + ' A' : 'menos de 16 A'} (antes ${b.normal} A)`).join(', ') + '. Si necesitas más, usa otra tubería.' : 'Los breakers normales siguen sirviendo.'}</p></div>` : ''}
      <dl class="bal-datos">
        <div class="bal-fuerte"><dt>Cables en total</dt><dd>${r.n}</dd></div>
        <div><dt>Área de los cables</dt><dd>${balNum(r.area, 1)} mm²</dd></div>
        ${f ? `<div><dt>Área interna del tubo</dt><dd>${balNum(f.area)} mm²</dd></div>` : ''}
        ${r.breakers.map(b => `<div><dt>Breaker máximo, ${cabNombre(b.awg)}</dt><dd>${b.max ? b.max + ' A' : 'Menos de 16 A'}</dd></div>`).join('')}
      </dl>
      <button type="button" class="btn btn-info cab-pdf" id="tub-btn-pdf" onclick="tubPDF()" ${f ? '' : 'disabled'}><i data-lucide="file-down"></i> Exportar PDF</button>`;
  }
  document.getElementById('tub-mini').innerHTML = r ? `<span>Tubo <b>${f ? f.medida : 'no cabe'}</b></span><span>Ocupado <b>${f ? balNum(f.uso) + ' %' : '—'}</b></span><span>Cables <b>${r.n}</b></span>` : '<span>Agrega cables para calcular</span>';
  document.getElementById('tub-comparar').innerHTML = r
    ? `<div class="cab-comp">${tubCercanas(r).map(x => { const [n, t] = tubVeredicto(r, x); return `<div class="cab-fila${x === f ? ' on' : ''}"><b>${x.medida}</b><span>${balNum(x.area)} mm²</span><span>${balNum(x.uso, x.uso < 100 ? 1 : 0)} %</span><small class="${n ? 'cab-' + n : ''}">${t}</small></div>`; }).join('')}</div>
      <div class="cab-con-tit">Los mismos cables en otras tuberías</div><div class="tub-otros">${r.otros.map(o => `<div class="${o.k === d.tubo ? 'on' : ''}"><span>${TUB_TIPOS[o.k].nombre}</span><b>${o.medida || 'No caben'}</b></div>`).join('')}</div>`
    : '<p class="bal-ayuda">Con los cables listos, aquí verás las otras medidas y los otros tipos de tubería.</p>';
  // Cuántos cables iguales entran en cada medida
  const cal = ['14', '12', '10', '8', '6', '4'];
  document.getElementById('tub-ref-cab').innerHTML = '<th>Tubo</th>' + cal.map(a => `<th>${a}</th>`).join('');
  document.getElementById('tub-ref').innerHTML = TUB_MEDIDAS.map((m, i) => `<tr${f && f.i === i ? ' class="on"' : ''}><td>${m}</td>${cal.map(a => `<td>${tubCaben(d, i, a)}</td>`).join('')}</tr>`).join('');
  sTxt('tub-ref-txt', `${tubo.nombre} con cables ${TUB_CABLES[d.aisla].nombre} iguales`);
  tubG.estado();
  refreshIcons();
}
function tubCaben(d, i, awg) {
  const total = TUB_TIPOS[d.tubo].a[i] * TUB_MM2, a = tubArea(d, awg), n = Math.floor(total * .4 / a + 1e-9);
  return n >= 3 ? n : total * .31 >= 2 * a ? 2 : total * .53 >= a ? 1 : 0;
}
function tubCercanas(r) {
  const k = r.final ? r.final.i : r.filas.length - 1;
  return r.filas.slice(Math.max(0, k - 1), k + 3);
}
function tubVeredicto(r, x) {
  return x === r.final ? ['ok', 'Recomendada'] : x.cabe ? ['', 'Sobra espacio, más fácil de cablear'] : ['err', x.uso > 100 ? 'No caben' : `Pasa del ${r.max} %`];
}
function tubPDF() {
  const d = tub, r = tubCalc(d), f = r?.final, tubo = TUB_TIPOS[d.tubo];
  if (!f) { toast('Completa el cálculo antes de exportar', 'err'); return; }
  const cer = tubCercanas(r);
  return calcPDF({
    titulo: 'Cálculo de tubería', norma: 'NEC-SB-IE 10.2 y NEC capítulo 9', archivo: `Tuberia ${d.nombre.trim() || 'circuito'}`,
    secciones: [
      { titulo: 'Resultado', filas: [['Tubería recomendada', `${f.medida} ${tubo.nombre} (${tubo.sub.toLowerCase()})`], ['Ocupación', `${balNum(f.uso, 1)} %, máximo ${r.max} %`],
        ...(r.factor < 1 ? [['Cables con corriente', `${r.activos}: su capacidad baja al ${balNum(r.factor * 100)} %`]] : []),
        ...r.breakers.map(b => [`Breaker máximo para ${cabNombre(b.awg)}`, b.max ? b.max + ' A' : 'Menos de 16 A']), ['Motivo', tubPorque(d, r)]] },
      { titulo: 'Cables en la tubería', cabeza: ['Calibre', 'Uso', 'Cantidad', 'Área c/u', 'Área total'], filas: [...d.cables.map(c => [cabNombre(c.awg), c.tierra ? 'Tierra' : 'Línea o neutro', String(c.n), balNum(tubArea(d, c.awg), 2) + ' mm²', balNum(tubArea(d, c.awg) * c.n, 1) + ' mm²']), ['Total', '', String(r.n), '', balNum(r.area, 1) + ' mm²']], marcada: d.cables.length },
      { titulo: 'Datos', filas: [...calcFilasProyecto(d), ['Aislamiento', TUB_CABLES[d.aisla].nombre]] },
      { titulo: 'Comparación de medidas', cabeza: ['Medida', 'Área interna', 'Ocupada', 'Resultado'], marcada: cer.indexOf(f), filas: cer.map(x => [x.medida, balNum(x.area) + ' mm²', balNum(x.uso, 1) + ' %', tubVeredicto(r, x)[1]]) },
    ],
  });
}
