/* ═══════════════════════════════════════════════════════════════
   SECCIÓN DE CABLES — calibre, breaker, tierra y caída de tensión
   Conexiones: línea y neutro (120 V), L1 y L2 (240 V, monofásico a 3 hilos) o trifásico.
   Los cálculos (cab*Calc) no tocan la pantalla: reciben datos y devuelven datos.
   Usa balNum, balModelo y BAL_BREAKERS de BalanceCargas.js.
   ═══════════════════════════════════════════════════════════════ */

// ─── TABLAS ─────────────────────────────────────────────────
// Capacidad en amperios, NEC tabla 310.16 (hasta 3 conductores en tubería, 30 °C): [60 °C, 75 °C, 90 °C].
// r: resistencia en Ω/km a 75 °C (NEC cap. 9 tabla 8). x: reactancia en tubería PVC, Ω/km (tabla 9).
const CAB_TABLA = [
  { awg: '14',  mm2: 2.08,  Cu: [15, 20, 25],    Al: null,            r: { Cu: 10.3 },                x: .190 },
  { awg: '12',  mm2: 3.31,  Cu: [20, 25, 30],    Al: [15, 20, 25],    r: { Cu: 6.50, Al: 10.7 },      x: .177 },
  { awg: '10',  mm2: 5.26,  Cu: [30, 35, 40],    Al: [25, 30, 35],    r: { Cu: 4.07, Al: 6.73 },      x: .164 },
  { awg: '8',   mm2: 8.37,  Cu: [40, 50, 55],    Al: [35, 40, 45],    r: { Cu: 2.551, Al: 4.204 },    x: .171 },
  { awg: '6',   mm2: 13.30, Cu: [55, 65, 75],    Al: [40, 50, 55],    r: { Cu: 1.608, Al: 2.652 },    x: .167 },
  { awg: '4',   mm2: 21.15, Cu: [70, 85, 95],    Al: [55, 65, 75],    r: { Cu: 1.010, Al: 1.666 },    x: .157 },
  { awg: '3',   mm2: 26.67, Cu: [85, 100, 115],  Al: [65, 75, 85],    r: { Cu: .802, Al: 1.320 },     x: .154 },
  { awg: '2',   mm2: 33.62, Cu: [95, 115, 130],  Al: [75, 90, 100],   r: { Cu: .634, Al: 1.045 },     x: .148 },
  { awg: '1',   mm2: 42.41, Cu: [110, 130, 145], Al: [85, 100, 115],  r: { Cu: .505, Al: .829 },      x: .151 },
  { awg: '1/0', mm2: 53.49, Cu: [125, 150, 170], Al: [100, 120, 135], r: { Cu: .399, Al: .660 },      x: .144 },
  { awg: '2/0', mm2: 67.43, Cu: [145, 175, 195], Al: [115, 135, 150], r: { Cu: .3170, Al: .523 },     x: .141 },
  { awg: '3/0', mm2: 85.01, Cu: [165, 200, 225], Al: [130, 155, 175], r: { Cu: .2512, Al: .413 },     x: .138 },
  { awg: '4/0', mm2: 107.2, Cu: [195, 230, 260], Al: [150, 180, 205], r: { Cu: .1996, Al: .328 },     x: .135 },
  { awg: '250', mm2: 127,   Cu: [215, 255, 290], Al: [170, 205, 230], r: { Cu: .1687, Al: .2778 },    x: .135 },
  { awg: '300', mm2: 152,   Cu: [240, 285, 320], Al: [195, 230, 260], r: { Cu: .1409, Al: .2318 },    x: .135 },
  { awg: '350', mm2: 177,   Cu: [260, 310, 350], Al: [210, 250, 280], r: { Cu: .1205, Al: .1984 },    x: .131 },
  { awg: '400', mm2: 203,   Cu: [280, 335, 380], Al: [225, 270, 305], r: { Cu: .1053, Al: .1737 },    x: .131 },
  { awg: '500', mm2: 253,   Cu: [320, 380, 430], Al: [260, 310, 350], r: { Cu: .0845, Al: .1391 },    x: .128 },
  { awg: '600', mm2: 304,   Cu: [350, 420, 475], Al: [285, 340, 385], r: { Cu: .0704, Al: .1159 },    x: .128 },
  { awg: '750', mm2: 380,   Cu: [400, 475, 535], Al: [320, 385, 435], r: { Cu: .0563, Al: .0927 },    x: .125 },
];
const cabIdx = awg => CAB_TABLA.findIndex(f => f.awg === awg);
const cabNombre = awg => /^\d{3}$/.test(awg) ? `${awg} kcmil` : `${awg} AWG`;
const CAB_AISLA = [60, 75, 90]; // el orden de las columnas
const CAB_CABLES = {
  Cu: [[90, 'THHN / THWN-2 (90 °C)'], [75, 'THW / THWN (75 °C)'], [60, 'TW (60 °C)']],
  Al: [[90, 'XHHW-2 (90 °C)'], [75, 'THW / XHHW (75 °C)']],
};
// Corrección por temperatura ambiente, NEC tabla 310.15(B)(1): depende del aislamiento [60, 75, 90 °C]
const CAB_TEMP = [
  [30, 'Hasta 30 °C (Sierra)', [1, 1, 1]], [35, '31 a 35 °C (Costa)', [.91, .94, .96]], [40, '36 a 40 °C', [.82, .88, .91]],
  [45, '41 a 45 °C', [.71, .82, .87]], [50, '46 a 50 °C', [.58, .75, .82]], [55, '51 a 55 °C (tumbado caliente)', [.41, .67, .76]],
];
// Conductores con corriente en la misma tubería, NEC tabla 310.15(C)(1)
const CAB_AGRUP = [[3, 'Hasta 3', 1], [6, '4 a 6', .8], [9, '7 a 9', .7], [20, '10 a 20', .5], [30, '21 a 30', .45], [40, '31 a 40', .4]];
// Corriente de motores a plena carga por HP, a 230 V: NEC tablas 430.248 (monofásicos) y 430.250 (trifásicos)
const CAB_MOTOR = {
  mono: [[1 / 6, 2.2], [.25, 2.9], [1 / 3, 3.6], [.5, 4.9], [.75, 6.9], [1, 8], [1.5, 10], [2, 12], [3, 17], [5, 28], [7.5, 40], [10, 50]],
  tri: [[.5, 2.2], [.75, 3.2], [1, 4.2], [1.5, 6], [2, 6.8], [3, 9.6], [5, 15.2], [7.5, 22], [10, 28], [15, 42], [20, 54], [25, 68], [30, 80], [40, 104], [50, 130], [60, 154], [75, 192], [100, 248], [125, 312], [150, 360], [200, 480]],
};
const CAB_GRANDES = [125, 150, 175, 200, 225, 250, 300, 350, 400, 500, 600];
const CAB_BREAKERS = {
  1: [...BAL_BREAKERS[1].filter(a => a >= 16), 70, 80, 100, ...CAB_GRANDES],
  2: [...BAL_BREAKERS.principal, ...CAB_GRANDES],
  3: [16, 20, 32, 40, 50, 63, 80, 100, ...CAB_GRANDES],
};
// Conductor de tierra según el breaker, NEC tabla 250.122: [hasta, cobre, aluminio]
const CAB_TIERRA = [[16, '14', '12'], [20, '12', '10'], [60, '10', '8'], [100, '8', '6'], [200, '6', '4'], [300, '4', '2'], [400, '3', '1'], [500, '2', '1/0'], [600, '1', '2/0']];
// Uso del circuito: conexión y factor de potencia habituales, y mínimos de la NEC-SB-IE en cobre
const CAB_USOS = {
  ilum:   { nombre: 'Iluminación', icono: 'lightbulb', con: 'ln', fp: .9, awg: '14', breaker: 16 },
  tomas:  { nombre: 'Tomacorrientes', icono: 'plug', con: 'ln', fp: .9, awg: '12', breaker: 20 },
  ducha:  { nombre: 'Ducha o calefón', icono: 'shower-head', con: 'll', fp: 1 },
  cocina: { nombre: 'Cocina', icono: 'cooking-pot', con: 'll', fp: 1, awg: '8', breaker: 40 },
  aire:   { nombre: 'Aire acondicionado', icono: 'air-vent', con: 'll', fp: .85 },
  motor:  { nombre: 'Motor o bomba', icono: 'fan', con: 'll', fp: .85 },
  alim:   { nombre: 'Alimentador de tablero', icono: 'layout-panel-top', con: 'll', fp: .9, awg: '6' },
  otro:   { nombre: 'Otro equipo', icono: 'zap', fp: .9 },
};
const CAB_CON = {
  ln:  { nombre: '120 V', sub: 'Línea y neutro', v: 120, min: 90, max: 280, polos: 1 },
  ll:  { nombre: '240 V', sub: 'L1 y L2', v: 240, min: 180, max: 500, polos: 2 },
  tri: { nombre: 'Trifásico', sub: 'L1, L2 y L3', v: 220, min: 180, max: 500, polos: 3 },
};
const CAB_UNIDADES = ['W', 'kW', 'A', 'HP', 'kVA'];

// ─── CÁLCULO ────────────────────────────────────────────────
function cabVacio() {
  return {
    nombre: '', cliente: '', notas: '', uso: 'tomas', valor: '', unidad: 'W', con: 'ln', v: 120, largo: '',
    material: 'Cu', aisla: 90, temp: 30, agrup: 3, fp: .9, caida: 3,
  };
}
const cabNum = x => Math.max(0, parseFloat(String(x).replace(',', '.')) || 0);
function cabMotorA(hp, tri, v) {
  const t = CAB_MOTOR[tri ? 'tri' : 'mono'], k = t.findIndex(([h]) => h >= hp - 1e-9);
  // Entre dos potencias de la tabla se interpola; fuera de ella, en proporción a la más cercana
  let i;
  if (k === 0) i = t[0][1] * hp / t[0][0];
  else if (k < 0) i = t.at(-1)[1] * hp / t.at(-1)[0];
  else { const [h0, a0] = t[k - 1], [h1, a1] = t[k]; i = a0 + (a1 - a0) * (hp - h0) / (h1 - h0); }
  // La columna de 230 V vale de 220 a 240 V, y la de 115 V (el doble) de 110 a 120 V
  if (v >= 220 && v <= 240) return i;
  if (v >= 110 && v <= 120) return i * 2;
  return i * 230 / v;
}
// Corriente de la carga y su potencia en W
function cabCorrienteCalc(d) {
  const x = cabNum(d.valor), k = d.con === 'tri' ? Math.sqrt(3) : 1, kv = k * d.v;
  if (d.unidad === 'A') return { i: x, w: x * kv * d.fp };
  if (d.unidad === 'kVA') return { i: x * 1000 / kv, w: x * 1000 * d.fp };
  const w = d.unidad === 'kW' ? x * 1000 : d.unidad === 'HP' ? x * 746 : x;
  if (x && (d.unidad === 'HP' || d.uso === 'motor')) return { i: cabMotorA(w / 746, d.con === 'tri', d.v), w, motor: true };
  return { i: w / (kv * d.fp), w };
}
// Caída de tensión en %: ida y vuelta (2) en monofásico, √3 en trifásico
function cabCaidaCalc(d, f, i) {
  const sen = Math.sqrt(1 - d.fp * d.fp), z = f.r[d.material] * d.fp + f.x * sen;
  return (d.con === 'tri' ? Math.sqrt(3) : 2) * i * cabNum(d.largo) / 1000 * z / d.v * 100;
}
function cabCalc(d) {
  const { i, w, motor } = cabCorrienteCalc(d), uso = CAB_USOS[d.uso], polos = CAB_CON[d.con].polos, largo = cabNum(d.largo);
  if (!i) return null;
  const col = CAB_AISLA.indexOf(d.aisla), fT = CAB_TEMP.find(t => t[0] === d.temp)[2][col], fA = CAB_AGRUP.find(a => a[0] === d.agrup)[2];
  const iDis = i * 1.25;
  const breaker = CAB_BREAKERS[polos].find(b => b >= (uso.breaker || 0) && b >= iDis - 1e-6) || null;

  // Mínimo por norma. En aluminio, un calibre más grueso que en cobre
  let minAwg = uso.awg || (w > 1500 ? '10' : '14');
  const iMin = cabIdx(minAwg) + (d.material === 'Al' ? 1 : 0);
  minAwg = CAB_TABLA[iMin].awg;

  const filas = CAB_TABLA.filter(f => f[d.material]).map(f => {
    const a = f[d.material], n = CAB_TABLA.indexOf(f);
    // Los terminales limitan al cable: columna de 60 °C hasta 8 AWG y de 75 °C desde 6 AWG (NEC 110.14(C) y 240.4(D))
    const borne = d.aisla === 60 || n <= cabIdx('8') ? a[0] : a[1];
    const cap = Math.min(borne, a[col] * fT * fA);
    return {
      awg: f.awg, mm2: f.mm2, n, cap, caida: largo ? cabCaidaCalc(d, f, i) : null,
      norma: n >= iMin,
      // El breaker no puede pasar de lo que aguanta el cable. El 7 % admite 16 A donde la norma dice 15, y 32 donde dice 30
      protege: breaker !== null && breaker <= cap * (n <= cabIdx('10') ? 1.07 : 1) + 1e-6,
    };
  });
  filas.forEach(f => { f.lejos = f.caida !== null && f.caida > d.caida + 1e-6; });
  const porCap = filas.find(f => f.protege), porNorma = filas.find(f => f.protege && f.norma), final = filas.find(f => f.protege && f.norma && !f.lejos);
  const motivo = !final ? null : final !== porNorma ? 'caida' : porNorma !== porCap ? 'norma' : 'capacidad';

  let tierra = null;
  if (final) {
    const base = CAB_TIERRA.find(([m]) => breaker <= m)[d.material === 'Al' ? 2 : 1], areaBase = CAB_TABLA[cabIdx(base)].mm2;
    // Si el cable se engrosó por la distancia, la tierra crece en la misma proporción (NEC 250.122(B)), sin pasar del calibre de línea
    const area = areaBase * final.mm2 / porNorma.mm2;
    tierra = CAB_TABLA[Math.min(final.n, CAB_TABLA.findIndex(f => f.mm2 >= area - .01))].awg;
  }
  const modelo = breaker && d.con !== 'tri' && d.v <= 240 && (BAL_BREAKERS[polos].includes(breaker) || (polos === 2 && breaker <= 100)) ? balModelo(polos, breaker) : null;
  return {
    i, w, motor: !!motor, iDis, breaker, polos, modelo, fT, fA, filas, final, porCap, porNorma, minAwg, motivo, tierra,
    volts: final?.caida != null ? d.v * final.caida / 100 : null,
    conductores: { ln: '1 línea + 1 neutro + 1 tierra', ll: `2 líneas${d.uso === 'cocina' || d.uso === 'alim' ? ' + 1 neutro' : ''} + 1 tierra`, tri: `3 líneas${d.uso === 'alim' ? ' + 1 neutro' : ''} + 1 tierra` }[d.con],
  };
}
function cabPorque(d, r) {
  if (!r.breaker) return `La carga necesita más de ${CAB_GRANDES.at(-1)} A de protección: requiere un diseño aparte.`;
  if (!r.final) return r.porNorma ? `Ni el cable más grueso baja la caída de tensión a ${balNum(d.caida, d.caida % 1 ? 1 : 0)} %. Acerca el tablero o sube el voltaje.` : 'Un solo cable por línea no alcanza: hay que poner conductores en paralelo.';
  const n = cabNombre(r.final.awg);
  return r.motivo === 'caida' ? `Por capacidad bastaba ${cabNombre(r.porNorma.awg)}, pero a ${balNum(cabNum(d.largo), 0)} m la caída sería ${balNum(r.porNorma.caida, 1)} %. Con ${n} baja a ${balNum(r.final.caida, 1)} %.`
    : r.motivo === 'norma' ? `Por capacidad bastaba ${cabNombre(r.porCap.awg)}, pero la norma pide mínimo ${cabNombre(r.minAwg)} para este uso.`
    : r.breaker > r.final.cap ? `Es el calibre que la norma asigna a un breaker de ${r.breaker} A.`
    : `Aguanta ${balNum(r.final.cap, r.final.cap % 1 ? 1 : 0)} A en esta instalación y el breaker de ${r.breaker} A lo protege.`;
}
function cabAvisos(d, r) {
  const a = [];
  if (r.motor) a.push(`Corriente tomada de la tabla de motores de la norma (${balNum(r.w / 746, 1)} HP). Si la placa dice otra, elige A y escríbela. Usa guardamotor o relé térmico; si el breaker salta al arrancar, la norma admite uno mayor.`);
  if (!cabNum(d.largo)) a.push('Escribe la distancia para revisar la caída de tensión.');
  if (d.material === 'Al') a.push('El aluminio necesita bornes marcados para aluminio (AL-CU). Dentro de viviendas usa cobre.');
  if (r.final && r.fT * r.fA < 1) a.push(`Capacidad reducida al ${balNum(r.fT * r.fA * 100)} % por la temperatura y los cables juntos.`);
  return a;
}

// ─── ESTADO Y PANTALLA ──────────────────────────────────────
let cab = cabVacio(), _cabId = null, _cabGuardado = JSON.stringify(cab), _cabLista = [], _cabGuardando = false;
const cabSinGuardar = () => JSON.stringify(cab) !== _cabGuardado;
const cabV = v => balNum(v, v % 1 ? 1 : 0) + ' V';

function initCables() {
  const op = (id, l) => { document.getElementById(id).innerHTML = l.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join(''); };
  document.getElementById('cab-usos').innerHTML = Object.entries(CAB_USOS).map(([k, u]) => `<button type="button" class="cab-uso" data-uso="${k}" onclick="cabUso('${k}')"><i data-lucide="${u.icono}"></i>${u.nombre}</button>`).join('');
  document.getElementById('cab-con').innerHTML = Object.entries(CAB_CON).map(([k, c]) => `<button type="button" data-con="${k}" onclick="cabCon('${k}')"><b>${c.nombre}</b><small>${c.sub}</small></button>`).join('');
  op('cab-unidad', CAB_UNIDADES.map(u => [u, u]));
  op('cab-temp', CAB_TEMP); op('cab-agrup', CAB_AGRUP);
  document.getElementById('cab-mas').open = window.innerWidth > 768;
  cabPintarDatos();
}
function cabPintarDatos() {
  ['nombre', 'cliente', 'notas', 'valor', 'unidad', 'v', 'largo', 'material', 'temp', 'agrup', 'fp', 'caida'].forEach(k => sSet('cab-' + k, cab[k]));
  cabPintarCables();
  cabPintar();
}
function cabPintarCables() {
  document.getElementById('cab-aisla').innerHTML = CAB_CABLES[cab.material].map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
  sSet('cab-aisla', cab.aisla);
}
function cabTexto(k, el) { cab[k] = el.value; ['valor', 'largo'].includes(k) ? cabPintar() : cabPintarEstado(); }
function cabUso(k) {
  const u = CAB_USOS[k];
  cab.uso = k; cab.fp = u.fp; sSet('cab-fp', u.fp);
  if (u.con && !(cab.con === 'tri' && u.con === 'll')) return cabCon(u.con, true);
  cabPintar();
}
function cabCon(k, conservar) {
  if (cab.con !== k || !conservar) { cab.con = k; cab.v = CAB_CON[k].v; }
  sSet('cab-v', cab.v);
  cabPintar();
}
function cabElegir(k, el) {
  cab[k] = k === 'material' || k === 'unidad' ? el.value : +el.value;
  if (k === 'material') { if (cab.material === 'Al' && cab.aisla === 60) cab.aisla = 75; cabPintarCables(); }
  cabPintar();
}
function cabRango(k, el) {
  const c = CAB_CON[cab.con], [min, max, base, nom] = { v: [c.min, c.max, c.v, 'El voltaje'], fp: [.5, 1, CAB_USOS[cab.uso].fp, 'El factor de potencia'], caida: [.5, 10, 3, 'La caída máxima'] }[k];
  const x = cabNum(el.value);
  cab[k] = x ? Math.min(max, Math.max(min, x)) : base;
  if (x && x !== cab[k]) toast(`${nom} debe estar entre ${balNum(min, min % 1 ? 1 : 0)} y ${max}`, 'err');
  el.value = cab[k];
  cabPintar();
}
function cabPintarEstado() { sTxt('cab-estado', cabSinGuardar() ? 'Cambios sin guardar' : _cabId ? 'Guardado' : 'Cálculo nuevo'); }
function cabPintar() {
  const d = cab, r = cabCalc(d), f = r?.final, limite = balNum(d.caida, d.caida % 1 ? 1 : 0);
  document.querySelectorAll('#cab-usos button').forEach(b => { b.classList.toggle('on', b.dataset.uso === d.uso); b.setAttribute('aria-pressed', b.dataset.uso === d.uso); });
  document.querySelectorAll('#cab-con button').forEach(b => { b.classList.toggle('on', b.dataset.con === d.con); b.setAttribute('aria-pressed', b.dataset.con === d.con); });
  sTxt('cab-mas-txt', `${d.material === 'Cu' ? 'Cobre' : 'Aluminio'} ${CAB_CABLES[d.material].find(c => c[0] === d.aisla)[1]} · ${CAB_TEMP.find(t => t[0] === d.temp)[1]} · caída máxima ${limite} %`);

  const el = document.getElementById('cab-resultado');
  if (!r) el.innerHTML = '<p class="bal-ayuda">Escribe la potencia o la corriente y aquí aparecerán el cable, el breaker y la tierra.</p>';
  else {
    const nivel = !f || f.caida === null ? '' : f.caida > d.caida * .85 ? 'warn' : 'ok';
    el.innerHTML = `
      <div class="cab-cable${f ? '' : ' cab-no'}" role="status"><span>Cable recomendado</span><strong>${f ? cabNombre(f.awg) : 'Diseño aparte'}</strong>
        ${f ? `<b>${d.material === 'Cu' ? 'Cobre' : 'Aluminio'} ${esc(CAB_CABLES[d.material].find(c => c[0] === d.aisla)[1])} · ${balNum(f.mm2, 2)} mm²</b>` : ''}
        <p>${esc(cabPorque(d, r))}</p></div>
      ${f ? `<div class="cab-par">
        <div><span>Breaker</span><strong>${r.polos}P - ${r.breaker} A</strong>${r.modelo ? `<small>Schneider ${r.modelo}</small>` : ''}</div>
        <div><span>Tierra</span><strong>${cabNombre(r.tierra)}</strong><small>${d.material === 'Cu' ? 'Cobre' : 'Aluminio'}, verde o desnudo</small></div>
      </div>` : ''}
      ${f && f.caida !== null ? `<div class="bal-alerta bal-${nivel}"><span>Caída de tensión</span><strong>${balNum(f.caida, 2)} %</strong><small>Pierde ${balNum(r.volts, 1)} V: al equipo llegan ${balNum(d.v - r.volts, 1)} V. Máximo permitido ${limite} %</small></div>` : ''}
      <dl class="bal-datos">
        <div class="bal-fuerte"><dt>Corriente de la carga</dt><dd>${balNum(r.i, 1)} A</dd></div>
        <div><dt>Corriente de diseño (125 %)</dt><dd>${balNum(r.iDis, 1)} A</dd></div>
        ${f ? `<div><dt>Capacidad del cable</dt><dd>${balNum(f.cap, f.cap % 1 ? 1 : 0)} A</dd></div>
        <div><dt>Conductores</dt><dd>${r.conductores}</dd></div>` : ''}
      </dl>
      ${cabAvisos(d, r).map(a => `<p class="cab-nota">${esc(a)}</p>`).join('')}
      <button type="button" class="btn btn-info cab-pdf" id="cab-btn-pdf" onclick="cabPDF()" ${f ? '' : 'disabled'}><i data-lucide="file-down"></i> Exportar PDF</button>`;
  }
  document.getElementById('cab-mini').innerHTML = f
    ? `<span>Cable <b>${cabNombre(f.awg)}</b></span><span>Breaker <b>${r.breaker} A</b></span><span>Caída <b>${f.caida === null ? '—' : balNum(f.caida, 1) + ' %'}</b></span>`
    : `<span>${r ? 'Necesita diseño aparte' : 'Escribe la carga para calcular'}</span>`;

  document.getElementById('cab-comparar').innerHTML = r ? cabCompararHTML(r) : '<p class="bal-ayuda">Con la carga lista, aquí verás qué pasa con un calibre más delgado o más grueso.</p>';
  document.getElementById('cab-ref').innerHTML = CAB_TABLA.map(t => { const a = t[d.material]; return `<tr${f && t.awg === f.awg ? ' class="on"' : ''}><td>${cabNombre(t.awg)}</td><td>${balNum(t.mm2, 2)}</td>${a ? a.map(x => `<td>${x}</td>`).join('') : '<td>—</td><td>—</td><td>—</td>'}<td>${a ? balNum(t.r[d.material], 3) : '—'}</td></tr>`; }).join('');
  sTxt('cab-ref-mat', d.material === 'Cu' ? 'cobre' : 'aluminio');
  cabPintarEstado();
  refreshIcons();
}
// Dos calibres antes y dos después del recomendado
function cabCercanas(r) {
  const k = r.final ? r.filas.indexOf(r.final) : r.filas.length - 3;
  return r.filas.slice(Math.max(0, k - 2), k + 3);
}
function cabVeredicto(r, f) {
  if (f === r.final) return ['ok', 'Recomendado'];
  if (!f.protege) return ['err', r.breaker ? `No aguanta el breaker de ${r.breaker} A` : 'No alcanza'];
  if (!f.norma) return ['err', `Mínimo ${cabNombre(r.minAwg)}`];
  if (f.lejos) return ['err', 'Mucha caída de tensión'];
  return ['', 'Sirve, más grueso de lo necesario'];
}
function cabCompararHTML(r) {
  return `<div class="cab-comp">${cabCercanas(r).map(f => { const [n, t] = cabVeredicto(r, f); return `<div class="cab-fila${f === r.final ? ' on' : ''}">
    <b>${cabNombre(f.awg)}</b><span>${balNum(f.cap, f.cap % 1 ? 1 : 0)} A</span><span>${f.caida === null ? '—' : balNum(f.caida, 2) + ' %'}</span><small class="${n ? 'cab-' + n : ''}">${t}</small></div>`; }).join('')}</div>`;
}

// ─── CÁLCULOS GUARDADOS ─────────────────────────────────────
const CAB_TIPO = 'cable_calc';
const cabDescartar = () => !cabSinGuardar() || confirm('Tienes cambios sin guardar en este cálculo de cable.\n¿Continuar sin guardarlos?');
function cabNuevo() {
  if (!cabDescartar()) return;
  cab = cabVacio(); _cabId = null; _cabGuardado = JSON.stringify(cab);
  cabPintarDatos();
}
async function cabGuardar() {
  if (_cabGuardando) return;
  if (!cabCalc(cab)) { toast('Escribe la potencia o la corriente antes de guardar', 'err'); document.getElementById('cab-valor').focus(); return; }
  if (!cab.nombre.trim()) { toast('Escribe el nombre del cálculo', 'err'); document.getElementById('cab-nombre').focus(); return; }
  _cabGuardando = true;
  const foto = JSON.stringify(cab), { nombre, cliente, notas, ...datos } = JSON.parse(foto);
  const r = await api(_cabId ? `electrical-projects?id=${_cabId}` : 'electrical-projects', {
    method: _cabId ? 'PUT' : 'POST',
    body: JSON.stringify({ nombre: nombre.trim(), cliente, ubicacion: notas, tipo: CAB_TIPO, sistema: String(cab.v).slice(0, 10), cargas: [{ version: 2, ...datos }] })
  });
  _cabGuardando = false;
  if (isErr(r)) { toast(r?.msg || 'No se pudo guardar el cálculo', 'err'); return; }
  _cabId = r.id; _cabGuardado = foto;
  cabPintarEstado();
  toast('Cálculo de cable guardado', 'ok');
}
// Datos guardados → estado válido. Los de la calculadora anterior no tienen `version`
function cabLeer(p) {
  const d = _parseCargasField(p.cargas)[0] || {}, b = { ...cabVacio(), nombre: p.nombre || '', cliente: p.cliente || '', notas: p.ubicacion || '' };
  const uno = (x, lista, base) => lista.includes(x) ? x : base, num = (x, min, max, base) => { const n = cabNum(x); return n >= min && n <= max ? n : base; };
  const texto = x => cabNum(x) ? String(x) : '';
  if (d.version === 2) {
    b.uso = uno(d.uso, Object.keys(CAB_USOS), 'otro'); b.con = uno(d.con, Object.keys(CAB_CON), 'ln');
    b.v = num(d.v, CAB_CON[b.con].min, CAB_CON[b.con].max, CAB_CON[b.con].v);
    b.valor = texto(d.valor); b.unidad = uno(d.unidad, CAB_UNIDADES, 'W');
    b.temp = uno(d.temp, CAB_TEMP.map(t => t[0]), 30); b.agrup = uno(d.agrup, CAB_AGRUP.map(a => a[0]), 3);
    b.aisla = uno(d.aisla, CAB_AISLA, 90); b.caida = num(d.caida, .5, 10, 3);
  } else {
    b.uso = { 1: 'motor', 2: 'aire', 3: 'tomas' }[d.motor] || 'otro';
    [b.con, b.v] = d.sistema === '120' ? ['ln', 120] : d.sistema === '220' ? ['ll', 220]
      : d.sistema === '380' ? (d.circuito === 'tri-fn' ? ['ln', 220] : ['tri', 380]) : d.circuito === 'mono-ln' ? ['ln', 120] : ['ll', 240];
    [b.valor, b.unidad] = d.modo === 'corriente' ? [texto(d.amperes), 'A'] : [texto(d.potencia), uno(d.unidad, CAB_UNIDADES, 'W')];
    b.temp = { '0.91': 35, '0.82': 40, '0.71': 45, '0.58': 50, '0.41': 55 }[d.temp] || 30;
    b.agrup = { '0.8': 6, '0.7': 9, '0.5': 20, '0.45': 30 }[d.agrup] || 3;
    b.aisla = +String(d.tempCol || '').slice(2) || 90; b.caida = num(d.caidaMax, .5, 10, 3);
  }
  b.largo = texto(d.version === 2 ? d.largo : d.longitud);
  b.material = d.material === 'Al' ? 'Al' : 'Cu';
  if (b.material === 'Al' && b.aisla === 60) b.aisla = 75;
  b.fp = num(d.fp, .5, 1, CAB_USOS[b.uso].fp);
  return b;
}
function cabResumen(d) {
  const r = cabCalc(d);
  return [`${String(d.valor || '—').replace('.', ',')} ${d.unidad} a ${cabV(d.v)}`, cabNum(d.largo) ? `${balNum(cabNum(d.largo))} m` : '', r?.final ? `${cabNombre(r.final.awg)}, breaker ${r.breaker} A` : ''].filter(Boolean).join(' · ');
}
async function cabAbrirLista() {
  const el = document.getElementById('cab-guardados');
  el.innerHTML = '<div class="loading"><div class="spin"></div><p>Cargando…</p></div>';
  if (!document.getElementById('m-cab').classList.contains('on')) openModal('m-cab');
  const r = await api('electrical-projects');
  if (isErr(r)) { el.innerHTML = `<div class="empty"><p>${esc(r?.msg || 'No se pudo cargar la lista')}</p></div>`; return; }
  _cabLista = r.filter(p => p.tipo === CAB_TIPO);
  el.innerHTML = _cabLista.length ? _cabLista.map(p => `<div class="bal-eq${p.id === _cabId ? ' on' : ''}">
    <div><b>${esc(p.nombre)}</b><small>${esc(cabResumen(cabLeer(p)))}</small><small>${[p.cliente, new Date(p.updatedAt).toLocaleDateString('es-EC')].filter(Boolean).map(esc).join(' · ')}</small></div>
    <span class="bal-acc"><button type="button" class="btn btn-ghost btn-sm" onclick="cabAbrir(${p.id})">Abrir</button><button type="button" class="btn btn-danger btn-sm" title="Eliminar" aria-label="Eliminar ${esc(p.nombre)}" onclick="cabBorrar(${p.id})"><i data-lucide="trash-2"></i></button></span></div>`).join('')
    : '<div class="empty"><p>Todavía no tienes cálculos guardados.</p></div>';
  refreshIcons();
}
function cabAbrir(id) {
  const p = _cabLista.find(x => x.id === id);
  if (!p || !cabDescartar()) return;
  cab = cabLeer(p); _cabId = p.id; _cabGuardado = JSON.stringify(cab);
  closeModal('m-cab');
  cabPintarDatos();
  if (_parseCargasField(p.cargas)[0]?.version !== 2) toast('Este cálculo se hizo con las fórmulas anteriores: el resultado ya está corregido y puede cambiar', 'info');
}
async function cabBorrar(id) {
  const p = _cabLista.find(x => x.id === id);
  if (!p || !confirm(`¿Eliminar el cálculo "${p.nombre}"?\nEsta acción no se puede deshacer.`)) return;
  const r = await api(`electrical-projects?id=${id}`, { method: 'DELETE' });
  if (isErr(r)) { toast(r?.msg || 'No se pudo eliminar', 'err'); return; }
  if (_cabId === id) { _cabId = null; _cabGuardado = ''; cabPintarEstado(); }
  toast('Cálculo eliminado', 'ok');
  cabAbrirLista();
}

// ─── PDF ────────────────────────────────────────────────────
async function cabPDF() {
  const d = cab, r = cabCalc(d), f = r?.final;
  if (!f) { toast('Completa el cálculo antes de exportar', 'err'); return; }
  _mostrarLoadingPdf('Preparando el cálculo de cable…');
  try {
    const logo = await cargarLogoBase64(), { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), m = 14;
    const gris = [100, 100, 100], negro = [20, 20, 20], x0 = m + (logo ? 23 : 0);
    const txt = (t, x, y, tam, peso, color, op) => { doc.setFontSize(tam); doc.setFont('helvetica', peso); doc.setTextColor(...color); doc.text(t, x, y, op); };
    if (logo) doc.addImage(logo, 'JPEG', m, 9, 18, 18);
    txt('Cálculo de sección de cable', x0, 17, 16, 'bold', negro);
    txt(`${new Date().toLocaleDateString('es-EC', { day: '2-digit', month: 'long', year: 'numeric' })}  |  NEC-SB-IE y NEC 310.16`, x0, 23, 9, 'normal', gris);
    doc.setDrawColor(245, 200, 0); doc.setLineWidth(.7); doc.line(m, 30, W - m, 30);
    const cable = CAB_CABLES[d.material].find(c => c[0] === d.aisla)[1], mat = d.material === 'Cu' ? 'Cobre' : 'Aluminio', limite = `${balNum(d.caida, d.caida % 1 ? 1 : 0)} %`;
    const tabla = (titulo, filas, y) => {
      txt(titulo, m, y, 11, 'bold', negro);
      doc.autoTable({ body: filas, startY: y + 3, margin: { left: m, right: m, bottom: 16 }, theme: 'grid', styles: { fontSize: 9.5, cellPadding: 2.2, textColor: negro, lineColor: [215, 215, 215], lineWidth: .1 }, columnStyles: { 0: { cellWidth: 62, textColor: gris }, 1: { fontStyle: 'bold' } } });
      return doc.lastAutoTable.finalY + 9;
    };
    let y = tabla('Resultado', [
      ['Cable recomendado', `${cabNombre(f.awg)} (${balNum(f.mm2, 2)} mm²), ${mat} ${cable}`],
      ['Breaker', `${r.polos}P - ${r.breaker} A${r.modelo ? `, Schneider ${r.modelo}` : ''}`],
      ['Conductor de tierra', `${cabNombre(r.tierra)}, ${mat.toLowerCase()}`],
      ['Conductores', r.conductores],
      ['Caída de tensión', f.caida === null ? 'No calculada (falta la distancia)' : `${balNum(f.caida, 2)} % (${balNum(r.volts, 1)} V), máximo ${limite}`],
      ['Motivo', cabPorque(d, r)],
    ], 40);
    y = tabla('Datos del circuito', [
      ['Nombre', d.nombre.trim() || 'Sin nombre'], ...(d.cliente.trim() ? [['Cliente', d.cliente.trim()]] : []), ...(d.notas.trim() ? [['Notas', d.notas.trim()]] : []),
      ['Uso', CAB_USOS[d.uso].nombre], ['Carga', `${String(d.valor).replace('.', ',')} ${d.unidad}`],
      ['Conexión', `${d.con === 'tri' ? 'Trifásico' : 'Monofásico'}, ${cabV(d.v)} (${CAB_CON[d.con].sub})`],
      ...(cabNum(d.largo) ? [['Distancia', `${balNum(cabNum(d.largo), cabNum(d.largo) % 1 ? 1 : 0)} m (solo ida)`]] : []), ['Factor de potencia', balNum(d.fp, 2)],
      ['Corriente de la carga', `${balNum(r.i, 1)} A${r.motor ? ' (tabla de motores NEC)' : ''}`], ['Corriente de diseño (125 %)', `${balNum(r.iDis, 1)} A`],
      ['Capacidad del cable instalado', `${balNum(f.cap, f.cap % 1 ? 1 : 0)} A (${CAB_TEMP.find(t => t[0] === d.temp)[1]}, ${CAB_AGRUP.find(a => a[0] === d.agrup)[1].toLowerCase()} conductores en la tubería)`],
    ], y);
    if (y > H - 62) { doc.addPage(); y = 20; }
    txt('Comparación de calibres', m, y, 11, 'bold', negro);
    const cer = cabCercanas(r);
    doc.autoTable({
      head: [['Calibre', 'Capacidad', 'Caída', 'Resultado']], body: cer.map(c => [cabNombre(c.awg), `${balNum(c.cap, c.cap % 1 ? 1 : 0)} A`, c.caida === null ? '-' : `${balNum(c.caida, 2)} %`, cabVeredicto(r, c)[1]]),
      startY: y + 3, margin: { left: m, right: m, bottom: 16 }, theme: 'grid', headStyles: { fillColor: [18, 23, 41], textColor: 255 }, styles: { fontSize: 9.5, cellPadding: 2.2, textColor: negro, lineColor: [215, 215, 215], lineWidth: .1 },
      didParseCell: c => { if (c.section === 'body' && cer[c.row.index] === f) { c.cell.styles.fillColor = [255, 246, 204]; c.cell.styles.fontStyle = 'bold'; } },
    });
    const autor = [usuario?.nombre, usuario?.apellido].filter(Boolean).join(' '), pags = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pags; i++) {
      doc.setPage(i);
      if (autor) txt('Elaborado por: ' + autor, m, H - 7, 8, 'normal', gris);
      txt(`Página ${i} de ${pags}`, W - m, H - 7, 8, 'normal', gris, { align: 'right' });
    }
    await guardarPDF(doc, `Calculo_de_cable_${(d.nombre.trim() || 'circuito').replace(/[^\p{L}\p{N}]+/gu, '_')}.pdf`);
    toast('PDF generado', 'ok');
  } catch (e) {
    console.error('PDF cable:', e);
    toast('No se pudo generar el PDF', 'err');
  } finally { _ocultarLoadingPdf(); }
}
