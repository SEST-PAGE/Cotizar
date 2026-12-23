/* ═══════════════════════════════════════════════════════════════
   CUADRO DE CARGAS Y BALANCE DE FASES — NEC-SB-IE (Ecuador)
   Sistema monofásico a 3 hilos, 120/240 V o el voltaje medido (L1, L2 y neutro).
   En los datos, 120 y 240 dicen cómo se conecta la carga; el voltaje real es bal.v120 y bal.v240.
   Los cálculos (bal*Calc) no tocan la pantalla: reciben datos y devuelven datos.
   ═══════════════════════════════════════════════════════════════ */

// ─── REGLAS ─────────────────────────────────────────────────
const BAL_REGLAS = {
  ilum:  { w: 100, max: 15, breaker: 16 },
  tomas: { w: 200, max: 10, breaker: 20 },
  area:  { w: 1500, breaker: 20 },
  wPorHP: 746,
  usoMax: 0.8,     // el breaker trabaja hasta el 80 % (equivale al factor de diseño del 125 %)
  wEspecial: 1500, // sobre esta potencia es "carga especial": circuito propio y cable mínimo 10 AWG
  cocina: { breaker: 40 },
};
const BAL_AREAS = {
  cocina:   { nombre: 'Cocina / mesón',      icono: 'cooking-pot' },
  lavado:   { nombre: 'Lavado / planchado',  icono: 'washing-machine' },
  bano:     { nombre: 'Baño',                icono: 'bath',  gfci: true },
  exterior: { nombre: 'Exterior',            icono: 'trees', gfci: true },
};
// Breakers enchufables Schneider Electric (no son de riel DIN), según su lista de precios de Ecuador:
// línea QOvs hasta 63 A y línea QO para principales de 70 a 100 A. En 2 polos no hay de 10 ni de 25 A
const BAL_BREAKERS = {
  1: [10, 16, 20, 25, 32, 40, 50, 63],
  2: [16, 20, 32, 40, 50, 63],
  principal: [16, 20, 32, 40, 50, 63, 70, 80, 90, 100],
};
const balModelo = (polos, a) => `QO${polos}${a}${a <= 63 ? 'VSC6' : ''}`;
// Factores de demanda por tamaño de vivienda (NEC-SB-IE, tabla 2). El de cargas especiales sale de la tabla 4
const BAL_VIVIENDAS = {
  mediana:  { nombre: 'Hasta 200 m²',       ilum: 70, tomas: 50 },
  grande:   { nombre: 'De 201 a 400 m²',    ilum: 55, tomas: 40 },
  especial: { nombre: 'Más de 400 m²',      ilum: 53, tomas: 30 },
};
const BAL_GRUPOS = { ilum: 'Iluminación', tomas: 'Tomacorrientes y equipos pequeños', esp: 'Cargas especiales' };
const BAL_CAJAS = [4, 6, 8, 10, 12, 16, 20, 24, 30, 42];
const BAL_COMUNES = [
  ['Panel LED', 18, 'W', 120], ['Foco LED', 9, 'W', 120],
  ['Ducha eléctrica', 3500, 'W', 240], ['Cocina de inducción', 6000, 'W', 240], ['Calefón eléctrico', 8000, 'W', 240],
  ['Aire acondicionado', 2500, 'W', 240], ['Horno eléctrico', 3000, 'W', 240], ['Bomba de agua', 1, 'HP', 240],
];

// ─── CÁLCULO ────────────────────────────────────────────────
function balVacio() {
  return {
    nombre: '', cliente: '', ubicacion: '', ilum: 0, tomas: 0, areas: { cocina: 0, lavado: 0, bano: 0, exterior: 0 }, equipos: [],
    caja: 0,                 // espacios de la caja existente; 0 = tablero nuevo
    v120: 120, v240: 240,    // voltaje medido
    elegidos: {},            // breakers elegidos a mano: { clave del circuito: amperios }
    vivienda: 'propia', fd: { ilum: 100, tomas: 100, esp: 100 }, // con otra vivienda, los factores son los de la norma
  };
}
function balWatts(valor, unidad, voltaje) {
  const v = parseFloat(valor) || 0;
  return unidad === 'kW' ? v * 1000 : unidad === 'A' ? v * voltaje : unidad === 'HP' ? v * BAL_REGLAS.wPorHP : v;
}
function balCalibre(breaker) {
  return breaker <= 16 ? 14 : breaker <= 20 ? 12 : breaker <= 32 ? 10 : breaker <= 40 ? 8 : 6;
}
// Alimentador de cobre THHN. Mínimo 6 AWG (NEC-SB-IE 5.5)
function balAcometida(a) {
  return [[63, '6'], [80, '4'], [100, '3'], [125, '1'], [150, '1/0'], [175, '2/0'], [200, '3/0'], [225, '4/0']].find(([m]) => a <= m)?.[1] || null;
}
// Primer breaker de la lista que queda al 80 % o menos. 1e-9: que un redondeo no suba uno de más
const balElegirBreaker = (lista, i, minimo = 0) => lista.find(b => b >= minimo && b * BAL_REGLAS.usoMax >= i - 1e-9) || null;
// Reparte los puntos en la menor cantidad de circuitos, lo más parejos posible
function balRepartir(total, max) {
  const n = Math.ceil(total / max);
  return Array.from({ length: n }, (_, i) => Math.floor(total / n) + (i < total % n ? 1 : 0));
}
const balVolt = (b, v) => v === 240 ? b.v240 : b.v120;
// Potencia que admite un breaker de 1 polo al 80 %. Con 120 V: 16 A → 1.536 W, 20 A → 1.920 W
function balCapacidad(b, amperios) {
  return amperios * BAL_REGLAS.usoMax * b.v120;
}
function balMaxPuntos(b, tipo) {
  const r = BAL_REGLAS[tipo];
  return Math.min(r.max, Math.floor(balCapacidad(b, r.breaker) / r.w + 1e-9));
}
// Un equipo de 1.500 W o más lleva circuito propio. Los pequeños (paneles LED, focos…) comparten
// circuito hasta llenar un breaker de 16 A, y si son luces, hasta 15 por circuito.
const BAL_ES_LUZ = /\b(led|focos?|focus|luminarias?|l[aá]mparas?|reflector(es)?)\b/i;
function balEquipoCircuitos(b, e) {
  const w = balWatts(e.valor, e.unidad, balVolt(b, e.voltaje)), luz = BAL_ES_LUZ.test(e.nombre);
  if (!(w > 0)) return [];
  const unico = w >= BAL_REGLAS.wEspecial;
  let max = unico ? 1 : Math.max(1, Math.floor(balCapacidad(b, 16) / w + 1e-9));
  if (luz) max = Math.min(max, BAL_REGLAS.ilum.max);
  const cocina = e.voltaje === 240 && /^cocina/i.test(e.nombre.trim());
  const cants = balRepartir(e.cantidad, max);
  return cants.map((cant, k) => ({
    tipo: 'equipo', id: e.id, clave: `equipo-${e.id}-${k + 1}`, nombre: e.nombre, puntos: cant, v: e.voltaje, w: w * cant, unico,
    grupo: luz ? 'ilum' : w > BAL_REGLAS.wEspecial ? 'esp' : 'tomas',
    minimo: cocina ? BAL_REGLAS.cocina.breaker : 0, cocina, especial: w > BAL_REGLAS.wEspecial, notas: [],
    desc: e.nombre + (cants.length > 1 ? ` ${k + 1}` : '') + (cant > 1 ? ` (${cant} × ${balUnidad(e)})` : ''),
  }));
}
const balUnidad = e => `${String(e.valor).replace('.', ',')} ${e.unidad}`;
function balCircuitosCalc(b) {
  const R = BAL_REGLAS, cs = [];
  const de120 = (tipo, clave, grupo, desc, puntos, w, notas = []) =>
    cs.push({ tipo, clave, grupo, desc, puntos, w, v: 120, minimo: R[tipo].breaker, notas });
  balRepartir(b.ilum, balMaxPuntos(b, 'ilum')).forEach((n, k) => de120('ilum', `ilum-${k + 1}`, 'ilum', `Iluminación ${k + 1}`, n, n * R.ilum.w));
  balRepartir(b.tomas, balMaxPuntos(b, 'tomas')).forEach((n, k) => de120('tomas', `tomas-${k + 1}`, 'tomas', `Tomacorrientes ${k + 1}`, n, n * R.tomas.w));
  Object.entries(BAL_AREAS).forEach(([k, a]) => {
    const n = b.areas[k] || 0;
    for (let j = 1; j <= n; j++) de120('area', `${k}-${j}`, 'tomas', `Tomacorriente ${a.nombre}${n > 1 ? ' ' + j : ''}`, 1, R.area.w, a.gfci ? ['Protección GFCI'] : []);
  });
  b.equipos.forEach(e => cs.push(...balEquipoCircuitos(b, e)));
  return cs;
}
// Potencia instalada, factor y demanda de cada grupo
function balDemandaCalc(b, cs) {
  const inst = { ilum: 0, tomas: 0, esp: 0 };
  cs.forEach(c => { inst[c.grupo] += c.w; });
  const nEsp = cs.filter(c => c.grupo === 'esp').length;
  const fd = b.vivienda === 'propia' ? { ...b.fd } : {
    ilum: BAL_VIVIENDAS[b.vivienda].ilum, tomas: BAL_VIVIENDAS[b.vivienda].tomas,
    esp: nEsp < 2 ? 100 : inst.esp < 10000 ? 80 : inst.esp <= 20000 ? 75 : 65, // tabla 4
  };
  const total = inst.ilum + inst.tomas + inst.esp;
  const demanda = Object.keys(inst).reduce((s, g) => s + inst[g] * fd[g] / 100, 0);
  return { inst, fd, total, demanda, factor: total ? demanda / total * 100 : 0 };
}
// Breaker, cable y uso de un circuito
function balProteger(b, c) {
  const unido = c.tipo === 'unido';
  c.polos = c.v === 240 ? 2 : 1;
  const lista = BAL_BREAKERS[c.polos];
  c.volt = balVolt(b, c.v);
  c.i = c.w / c.volt; c.iDem = c.dem / c.volt;
  // Un breaker compartido se calcula con la demanda y no pasa de 20 A
  const tope = unido ? 20 : Infinity;
  c.auto = balElegirBreaker(lista.filter(a => a <= tope), unido ? c.iDem : c.i, c.minimo) || (unido ? tope : null);
  c.breaker = lista.includes(b.elegidos[c.clave]) ? b.elegidos[c.clave] : c.auto;
  if (!c.breaker) { c.awg = null; c.uso = null; c.nivel = 'err'; c.notas = [`Supera ${lista.at(-1)} A: necesita diseño aparte`]; return c; }
  c.awg = balCalibre(c.breaker);
  c.modelo = balModelo(c.polos, c.breaker);
  if (c.awg > 10 && c.especial) { c.awg = 10; c.notas.push('Carga especial: mínimo 10 AWG'); }
  if (c.cocina) c.notas.push(c.breaker < c.minimo ? `La norma pide mínimo ${c.minimo} A para cocina` : `Cocina: mínimo ${c.minimo} A`);
  c.usoTotal = c.i / c.breaker * 100;
  c.uso = unido ? c.iDem / c.breaker * 100 : c.usoTotal;
  c.nivel = c.uso > 80.0001 ? 'err' : c.usoTotal > 80.0001 ? 'warn' : 'ok';
  if (unido) {
    if (c.nivel === 'err') c.notas.push('Sobrecargado: usa más espacios');
    else if (c.usoTotal > 100) c.notas.push('Puede saltar si se enciende todo a la vez');
    if (c.conLuz && c.awg < 14) c.notas.push(`Si las luces tienen cable 14 AWG, usa breaker de 16 A`);
  } else if (c.nivel === 'err') c.notas.push('Breaker pequeño para esta carga');
  return c;
}
// Mejor reparto de los circuitos de 120 V entre L1 y L2: de todas las combinaciones posibles, elige
// la que deja las dos líneas más parejas. `cupo` es cuántos circuitos de 1 polo caben en cada línea.
// Devuelve los circuitos que van a L1; el resto va a L2.
function balMejorReparto(circuitos, cupo = Infinity) {
  const cs = circuitos.filter(c => c.v === 120), n = cs.length;
  const total = cs.reduce((s, c) => s + c.w, 0);
  if (!total) return new Set();
  const paso = Math.max(1, total / 40000); // precisión de 1 W hasta 40 kW
  const pesos = cs.map(c => Math.round(c.w / paso)), mitad = Math.floor(pesos.reduce((s, x) => s + x, 0) / 2);
  // Con cupo hay que llevar la cuenta de circuitos (una capa por cantidad); sin cupo basta una capa
  const conCupo = cupo < n, capas = conCupo ? cupo : 0, ancho = mitad + 1;
  // llego[capa][suma] = circuito con el que se alcanzó esa suma por primera vez (0 = no se alcanza)
  const llego = Array.from({ length: capas + 1 }, () => new Int16Array(ancho));
  llego[0][0] = -1;
  pesos.forEach((peso, k) => {
    for (let q = capas; q >= (conCupo ? 1 : 0); q--) {
      const de = llego[conCupo ? q - 1 : 0], a = llego[q];
      for (let x = mitad; x >= peso; x--) if (!a[x] && de[x - peso]) a[x] = k + 1;
    }
  });
  // La suma más cercana a la mitad que respeta el cupo de las dos líneas
  const minCapa = conCupo ? n - cupo : 0;
  for (let x = mitad; x >= 0; x--) for (let q = minCapa; q <= capas; q++) {
    if (!llego[q][x]) continue;
    const L1 = new Set();
    for (let capa = q, suma = x, k; (k = llego[capa][suma]) > 0; suma -= pesos[k - 1], capa -= conCupo ? 1 : 0) L1.add(cs[k - 1]);
    return L1;
  }
  return new Set();
}
// Une circuitos de 120 V para que quepan en los espacios de una caja existente.
// Los de 240 V y los equipos de 1.500 W o más no se comparten.
function balUnir(cs, espacios, tope) {
  const fijos = cs.filter(c => c.v === 240 || c.unico), libres = cs.filter(c => c.v === 120 && !c.unico);
  const cupos = espacios - fijos.reduce((s, c) => s + (c.v === 240 ? 2 : 1), 0);
  if (libres.length <= cupos) return cs;
  if (cupos < 1) return null;
  const dem = g => g.reduce((s, c) => s + c.dem, 0), luces = g => g.every(c => c.grupo === 'ilum'), conLuz = g => g.some(c => c.grupo === 'ilum');
  // 1) Uniendo de a dos los más livianos, sin mezclar luces con tomacorrientes si se puede
  let a = libres.map(c => [c]);
  while (a.length > cupos) {
    let mejor = null;
    for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) {
      const g = [...a[i], ...a[j]], costo = dem(g) + (conLuz(g) && !luces(g) ? 1000 : 0) + (dem(g) > tope ? 1e6 : 0);
      if (!mejor || costo < mejor.costo) mejor = { i, j, g, costo };
    }
    a = a.filter((_, k) => k !== mejor.i && k !== mejor.j).concat([mejor.g]);
  }
  // 2) De mayor a menor, cada uno en el espacio menos cargado
  const p = Array.from({ length: cupos }, () => []);
  [...libres].sort((x, y) => y.dem - x.dem).forEach(c => p.reduce((m, g) => dem(g) < dem(m) ? g : m).push(c));
  const orden = c => cs.indexOf(c);
  const armar = grupos => [...grupos.map(g => g.sort((x, y) => orden(x) - orden(y))).sort((x, y) => orden(x[0]) - orden(y[0])).map(g => g.length === 1 ? g[0] : {
    tipo: 'unido', clave: g.map(c => c.clave).join('+'), desc: g.map(c => c.desc).join(' + '), partes: g.length,
    puntos: g.reduce((s, c) => s + c.puntos, 0), w: g.reduce((s, c) => s + c.w, 0), dem: dem(g), v: 120,
    minimo: Math.max(...g.map(c => c.minimo)), conLuz: conLuz(g), notas: [...new Set(g.flatMap(c => c.notas))],
  }), ...fijos];
  const max = grupos => Math.max(...grupos.map(dem));
  if (max(a) > tope && max(p) > tope) return armar(max(a) <= max(p) ? a : p);
  // Entre las que no sobrecargan ningún breaker gana la de mejor balance. La opción 1 mezcla menos,
  // así que se queda con ella si ya es óptima (menos del 5 %)
  const cupo = espacios / 2 - cs.filter(c => c.v === 240).length;
  const afinar = grupos => max(grupos) > tope ? Infinity : balAfinar(grupos, fijos, cupo, tope), d1 = afinar(a);
  return armar(d1 < 5 || d1 <= afinar(p) ? a : p);
}
// Mientras el desbalance llegue al 5 %, pasa o intercambia circuitos entre los breakers compartidos
// de una línea y otra, sin sobrecargar ninguno. Cambia `grupos` y devuelve el desbalance final.
function balAfinar(grupos, fijos, cupo, tope) {
  const suma = (l, k) => l.reduce((s, c) => s + c[k], 0), w240 = suma(fijos.filter(c => c.v === 240), 'w') / 2;
  const desb = (a, b) => Math.max(a, b) ? Math.abs(a - b) / Math.max(a, b) * 100 : 0;
  for (let vuelta = 0; ; vuelta++) {
    const items = [...grupos.map(g => ({ v: 120, w: suma(g, 'w'), g })), ...fijos.filter(c => c.v === 120)];
    const enL1 = balMejorReparto(items, cupo), L1 = items.filter(x => enL1.has(x)), L2 = items.filter(x => !enL1.has(x));
    const a = suma(L1, 'w'), b = suma(L2, 'w'), actual = desb(a + w240, b + w240);
    if (actual < 5 || vuelta === 20) return actual;
    const [alta, baja] = a > b ? [L1, L2] : [L2, L1], dif = Math.abs(a - b);
    let mejor = { queda: dif - 1 };
    for (const { g: ga } of alta) for (const { g: gb } of baja) {
      if (!ga || !gb) continue; // equipo con circuito propio
      const da = suma(ga, 'dem'), db = suma(gb, 'dem');
      for (const x of ga) for (const y of ga.length > 1 ? [null, ...gb] : gb) {
        const queda = Math.abs(dif - 2 * (x.w - (y ? y.w : 0))), mueve = x.dem - (y ? y.dem : 0);
        if (queda < mejor.queda && da - mueve <= tope && db + mueve <= tope) mejor = { queda, ga, gb, x, y };
      }
    }
    if (!mejor.x) return actual;
    mejor.ga.splice(mejor.ga.indexOf(mejor.x), 1, ...(mejor.y ? [mejor.y] : []));
    if (mejor.y) mejor.gb.splice(mejor.gb.indexOf(mejor.y), 1, mejor.x); else mejor.gb.push(mejor.x);
  }
}
const balCabe = (cs, tope) => cs && cs.every(c => c.tipo !== 'unido' || c.dem <= tope + 1e-6);

function balCalc(b) {
  const base = balCircuitosCalc(b), d = balDemandaCalc(b, base);
  base.forEach(c => { c.dem = c.w * d.fd[c.grupo] / 100; });
  const polosDe = l => l.reduce((s, c) => s + (c.v === 240 ? 2 : 1), 0), polosBase = polosDe(base);
  let cs = base, caja = null;
  if (b.caja) {
    const tope = balCapacidad(b, 20), unidos = balUnir(base, b.caja, tope);
    let minimo = b.caja;
    if (!balCabe(unidos, tope)) while ((minimo += 2) < polosBase && !balCabe(balUnir(base, minimo, tope), tope));
    caja = { espacios: b.caja, cabe: balCabe(unidos, tope), imposible: !unidos, minimo, antes: base.length };
    if (unidos) cs = unidos;
  }
  cs.forEach((c, k) => { c.n = k + 1; balProteger(b, c); });
  let L1 = 0, L2 = 0, d1 = 0, d2 = 0;
  const n240 = cs.filter(c => c.v === 240).length;
  // En una caja existente, cada línea tiene la mitad de los espacios
  const cupo = caja && !caja.imposible ? b.caja / 2 - n240 : Infinity, enL1 = balMejorReparto(cs, cupo);
  cs.forEach(c => {
    c.l1 = c.v === 240 ? c.w / 2 : enL1.has(c) ? c.w : 0;
    c.l2 = c.w - c.l1;
    L1 += c.l1; L2 += c.l2;
    d1 += c.dem * c.l1 / c.w; d2 += c.dem * c.l2 / c.w;
  });
  const max = Math.max(L1, L2), min = Math.min(L1, L2);
  const desbalance = max > 0 ? (max - min) / max * 100 : 0;
  // Corriente de cada línea: lo conectado a 120 V más lo conectado entre L1 y L2
  const w240 = cs.reduce((s, c) => s + (c.v === 240 ? c.w : 0), 0), dem240 = cs.reduce((s, c) => s + (c.v === 240 ? c.dem : 0), 0);
  const amperios = (linea, entreLineas) => (linea - entreLineas / 2) / b.v120 + entreLineas / b.v240;
  const iDem1 = amperios(d1, dem240), iDem2 = amperios(d2, dem240), iDemanda = Math.max(iDem1, iDem2), lista = BAL_BREAKERS.principal;
  // El principal no puede ser menor que el breaker más grande del tablero
  const principalAuto = balElegirBreaker(lista, iDemanda, Math.max(0, ...cs.map(c => c.breaker || 0)));
  const principalMin = Math.ceil(iDemanda / BAL_REGLAS.usoMax - 1e-9);
  const principal = principalAuto && lista.includes(b.elegidos.principal) ? b.elegidos.principal : principalAuto;
  const polos = polosDe(cs);
  return {
    cs, caja, L1, L2, total: L1 + L2, i1: amperios(L1, w240), i2: amperios(L2, w240), neutro: Math.abs(L1 - L2) / b.v120,
    desbalance, nivel: desbalance < 5 ? 'ok' : desbalance <= 10 ? 'warn' : 'err',
    d, iDem1, iDem2, iDemanda, iTotal: d.demanda / b.v240, principalMin, principalAuto, principal, principalUso: principal ? iDemanda / principal * 100 : 0, principalAwg: balAcometida(principal || principalMin),
    polos, polosBase, reserva: Math.ceil(polos / 5), // NEC-SB-IE 6.d: una reserva por cada cinco salidas
  };
}

// ─── ESTADO Y FORMATO ───────────────────────────────────────
let bal = balVacio(), _balId = null, _balEditando = null, _balGuardado = JSON.stringify(bal), _balLista = [], _balGuardando = false;
const balNum = (n, d = 0) => (n || 0).toLocaleString('es-EC', { minimumFractionDigits: d, maximumFractionDigits: d });
const BAL_NIVEL = { ok: 'Óptimo', warn: 'Aceptable', err: 'Desbalance alto' };
function balSinGuardar() { return JSON.stringify(bal) !== _balGuardado; }
function balBreakerTxt(c) { return c.breaker ? `${c.polos}P - ${c.breaker} A` : 'Revisar'; }

// ─── PANTALLA ───────────────────────────────────────────────
function initBalance() {
  const opciones = (id, lista) => { document.getElementById(id).innerHTML = lista.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join(''); };
  opciones('bal-caja', [[0, 'Tablero nuevo'], ...BAL_CAJAS.map(n => [n, `Caja de ${n} espacios`])]);
  opciones('bal-vivienda', [['propia', 'No, pongo el mío'], ...Object.entries(BAL_VIVIENDAS).map(([k, x]) => [k, `Sí, vivienda ${x.nombre.toLowerCase()}`])]);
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
  sSet('bal-ilum', bal.ilum || ''); sSet('bal-tomas', bal.tomas || ''); sSet('bal-caja', bal.caja); sSet('bal-v120', bal.v120); sSet('bal-v240', bal.v240); sSet('bal-vivienda', bal.vivienda);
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
function balCaja(el) { bal.caja = parseInt(el.value, 10); balPintar(); }
const BAL_RANGO_V = { v120: [90, 140], v240: [180, 280] };
function balVoltaje(campo, el) {
  const [min, max] = BAL_RANGO_V[campo], normal = campo === 'v120' ? 120 : 240, v = parseFloat(el.value);
  bal[campo] = v ? Math.min(max, Math.max(min, v)) : normal;
  if (v && v !== bal[campo]) toast(`El voltaje debe estar entre ${min} y ${max} V`, 'err');
  el.value = bal[campo];
  balPintar(); balVistaEquipo();
}
function balVivienda(el) {
  if (el.value === 'propia') bal.fd = balCalc(bal).d.fd; // parte de los que ya tenía
  bal.vivienda = el.value;
  balPintar();
}
function balFactor(grupo, el) {
  bal.fd = { ...balCalc(bal).d.fd, [grupo]: Math.min(100, Math.max(1, parseFloat(el.value) || 100)) };
  bal.vivienda = 'propia'; sSet('bal-vivienda', 'propia');
  balPintar();
}
function balFactorTodo(v) {
  const x = Math.min(100, Math.max(1, parseFloat(v) || 100));
  bal.fd = { ilum: x, tomas: x, esp: x };
  bal.vivienda = 'propia'; sSet('bal-vivienda', 'propia');
  balPintar();
}
function balElegir(clave, el) {
  const a = parseInt(el.value, 10);
  if (a) bal.elegidos[clave] = a; else delete bal.elegidos[clave];
  balPintar();
}
function balSelectBreaker(clave, lista, auto, polos, etiqueta) {
  const op = bal.elegidos[clave];
  return `<select class="bal-sel" aria-label="Breaker de ${esc(etiqueta)}" onchange="balElegir('${esc(clave)}',this)"><option value="0">${polos}P - ${auto} A</option>${lista.filter(a => a !== auto).map(a => `<option value="${a}"${a === op ? ' selected' : ''}>${polos}P - ${a} A</option>`).join('')}</select>`;
}

function balPintarEstado() {
  sTxt('bal-estado', balSinGuardar() ? 'Cambios sin guardar' : _balId ? 'Guardado' : 'Proyecto nuevo');
}
function balPintar() {
  const r = balCalc(bal), mIlum = balMaxPuntos(bal, 'ilum'), mTomas = balMaxPuntos(bal, 'tomas');
  const circ = (puntos, max, a) => { const n = Math.ceil(puntos / max); return n ? `${n} ${n === 1 ? 'circuito' : 'circuitos'} de ${a} A` : `Máximo ${max} por circuito`; };
  sTxt('bal-ilum-nota', circ(bal.ilum, mIlum, 16)); sTxt('bal-tomas-nota', circ(bal.tomas, mTomas, 20));
  Object.keys(BAL_AREAS).forEach(k => sTxt('bal-area-' + k, bal.areas[k]));

  const v = { 120: balNum(bal.v120, bal.v120 % 1 ? 1 : 0), 240: balNum(bal.v240, bal.v240 % 1 ? 1 : 0) };
  sTxt('bal-sistema', `${v[120]}/${v[240]} V`);
  document.querySelectorAll('#bal-eq-voltaje option').forEach(o => { o.textContent = v[o.value] + ' V'; });

  // Balance
  const max = Math.max(r.L1, r.L2) || 1, hay = r.total > 0;
  const linea = (n, w, i) => `<div class="bal-linea"><div><b>${n}</b><span><strong>${balNum(w)} W</strong> · ${balNum(i, 1)} A</span></div><div class="bal-barra"><i class="bal-${n.toLowerCase()}" style="width:${w / max * 100}%"></i></div></div>`;
  document.getElementById('bal-resultado').innerHTML = `
    ${linea('L1', r.L1, r.i1)}${linea('L2', r.L2, r.i2)}
    <div class="bal-alerta ${hay ? 'bal-' + r.nivel : ''}" role="status">
      <span>Desbalance</span><strong>${balNum(r.desbalance, 1)} %</strong><small>${!hay ? 'Agrega cargas para calcular' : BAL_NIVEL[r.nivel] + (r.nivel === 'ok' ? '' : r.caja ? '. Es el mejor reparto encontrado para esta caja' : '. Es el mejor reparto posible con estas cargas')}</small>
    </div>
    <dl class="bal-datos">
      <div><dt>Potencia total instalada</dt><dd>${balNum(r.total)} W</dd></div>
      <div><dt>Factor de demanda total</dt><dd>${balNum(r.d.factor, 1)} %</dd></div>
      <div class="bal-fuerte"><dt>Potencia demandada</dt><dd>${balNum(r.d.demanda)} W</dd></div>
      <div class="bal-fuerte"><dt>Corriente de consumo</dt><dd>${balNum(r.iTotal, 1)} A</dd></div>
      <div><dt>Consumo por línea</dt><dd>L1 ${balNum(r.iDem1, 1)} A · L2 ${balNum(r.iDem2, 1)} A</dd></div>
      <div><dt>Corriente en el neutro</dt><dd>${balNum(r.neutro, 1)} A</dd></div>
      <div><dt>Espacios en el tablero</dt><dd>${r.caja ? `${r.polos} de ${r.caja.espacios}` : `${r.polos} + ${r.reserva} de reserva`}</dd></div>
    </dl>
    <div class="bal-principal"><span>Breaker principal sugerido</span>
      <strong>${!hay ? '—' : r.principal ? `2P - ${r.principal} A` : `Más de ${BAL_BREAKERS.principal.at(-1)} A`}</strong>
      ${hay && r.principal ? `<b class="bal-cod">Schneider ${balModelo(2, r.principal)}</b>` : ''}
      <small>${!hay ? '' : r.principal ? `Uso ${balNum(r.principalUso)} % con la demanda · Acometida: cobre THHN ${r.principalAwg} AWG` : `Se necesita uno de ${r.principalMin} A o más, y los enchufables Schneider llegan a 100 A${r.principalAwg ? ` · Acometida: cobre THHN ${r.principalAwg} AWG` : ''}`}</small>
      ${hay && r.principalAuto ? `<div class="fld"><label>Elegir otro</label>${balSelectBreaker('principal', BAL_BREAKERS.principal, r.principalAuto, 2, 'principal')}</div>` : ''}
      ${r.principalUso > 80.0001 ? '<small class="bal-mal">Pasa del 80 % de uso: elige uno más grande</small>' : ''}</div>`;

  const fds = Object.values(r.d.fd), igual = fds.every(x => x === fds[0]);
  sSet('bal-fd-todo', igual ? fds[0] : '');
  document.querySelectorAll('#bal-fd-rapido button').forEach(x => x.classList.toggle('on', igual && +x.dataset.fd === fds[0]));
  document.getElementById('bal-demanda').innerHTML = Object.entries(BAL_GRUPOS).map(([g, t]) => `<div class="bal-fd">
    <b>${t}</b><span>${balNum(r.d.inst[g])} W</span>
    <label><input class="num-plain" type="number" inputmode="decimal" min="1" max="100" value="${r.d.fd[g]}" aria-label="Factor de demanda de ${t}" onchange="balFactor('${g}',this)"> %</label>
    <strong>${balNum(r.d.inst[g] * r.d.fd[g] / 100)} W</strong></div>`).join('');

  // En el celular, el resultado queda siempre a la vista mientras se agregan cargas
  document.getElementById('bal-mini').innerHTML = `<span><i class="bal-l1"></i>L1 <b>${balNum(r.L1)} W</b></span><span><i class="bal-l2"></i>L2 <b>${balNum(r.L2)} W</b></span><span class="${hay ? 'bal-t-' + r.nivel : ''}">Desb. <b>${balNum(r.desbalance, 1)} %</b></span>`;

  // Equipos agregados
  document.getElementById('bal-equipos').innerHTML = bal.equipos.map(e => {
    return `<div class="bal-eq${_balEditando === e.id ? ' on' : ''}"><div><b>${esc(e.nombre)}</b><small>${esc(balResumenEquipo(e))}</small></div>${balBotones(e.id, e.nombre)}</div>`;
  }).join('');

  document.getElementById('bal-cuadro').innerHTML = hay ? balCajaHTML(r) + balTablaHTML(r) : `<div class="empty"><div class="empty-ico"><i data-lucide="table-properties" style="width:36px;height:36px"></i></div><p>Agrega puntos, áreas o equipos y aquí aparecerá el cuadro de cargas.</p></div>`;
  ['bal-btn-imprimir', 'bal-btn-pdf'].forEach(id => { document.getElementById(id).disabled = !hay; });
  balPintarEstado();
  refreshIcons();
}
// Ej: "7 × 18 W = 126 W · 120 V · 1P - 15 A · 14 AWG"
function balResumenEquipo(e) {
  const cs = balEquipoCircuitos(bal, e).map(c => balProteger({ ...bal, elegidos: {} }, { ...c, dem: c.w })), w = cs.reduce((s, c) => s + c.w, 0), polos = e.voltaje === 240 ? 2 : 1;
  const total = e.cantidad > 1 ? `${e.cantidad} × ${balUnidad(e)} = ${balNum(w)} W` : e.unidad === 'W' ? balUnidad(e) : `${balUnidad(e)} = ${balNum(w)} W`;
  const c = cs[0]; // el más cargado
  if (!c) return 'Sin potencia: edita el valor';
  return `${total} · ${balNum(c.volt, c.volt % 1 ? 1 : 0)} V · ${cs.length > 1 ? cs.length + ' circuitos de ' : ''}${c.breaker ? `${polos}P - ${c.breaker} A (${c.modelo}) · ${c.awg} AWG` : 'necesita diseño aparte, supera el breaker más grande'}`;
}
function balBotones(id, nombre) {
  return `<span class="bal-acc"><button type="button" class="btn btn-ghost btn-sm" aria-label="Editar ${esc(nombre)}" title="Editar" onclick="balEditarEquipo(${id})"><i data-lucide="pencil"></i></button><button type="button" class="btn btn-danger btn-sm" aria-label="Eliminar ${esc(nombre)}" title="Eliminar" onclick="balEliminarEquipo(${id})"><i data-lucide="trash-2"></i></button></span>`;
}
// Cómo quedan los circuitos en los espacios de una caja existente
function balCajaHTML(r) {
  const k = r.caja; if (!k) return '';
  const u = k.antes - r.cs.length;
  const msg = k.imposible ? ['err', `No caben en ${k.espacios} espacios`, `Los equipos de 240 V y los de 1.500 W o más no se pueden compartir. Necesitas una caja de al menos ${k.minimo} espacios.`]
    : !k.cabe ? ['err', `En ${k.espacios} espacios quedan breakers sobrecargados`, `Necesitas al menos ${k.minimo} espacios para que ninguno pase del 80 %.`]
    : u ? ['ok', `Caben: ${k.antes} circuitos en ${k.espacios} espacios`, 'Se unieron los circuitos más livianos. El uso de los compartidos se calcula con el factor de demanda.']
    : ['ok', `Caben sin unir circuitos: ${r.polos} de ${k.espacios} espacios`, ''];
  const col = (n, l) => `<div><h4>${n} <span>${balNum(l === 'l1' ? r.L1 : r.L2)} W</span></h4>${r.cs.filter(c => c[l]).map(c => `<div class="bal-mod bal-m-${c.nivel}"><b>${c.n}. ${esc(c.desc)}</b><small>${balBreakerTxt(c)}${c.uso === null ? '' : ` · uso ${balNum(c.uso)} %`}${c.v === 240 ? ' · ocupa L1 y L2' : ''}</small></div>`).join('')}${Array.from({ length: Math.max(0, k.espacios / 2 - r.cs.filter(c => c[l]).length) }, () => '<div class="bal-mod bal-libre">Libre</div>').join('')}</div>`;
  return `<div class="bal-aviso bal-${msg[0]}" role="status"><strong>${msg[1]}</strong>${msg[2] ? `<p>${msg[2]}</p>` : ''}</div>${k.imposible ? '' : `<div class="bal-caja-dib">${col('L1', 'l1')}${col('L2', 'l2')}</div>`}`;
}
function balTablaHTML(r) {
  const w = n => n ? balNum(n) : '—';
  return `<table class="bal-tabla"><thead><tr><th>N°</th><th>Circuito</th><th>Cantidad</th><th>Voltaje</th><th>Potencia (W)</th><th>Corriente (A)</th><th>Breaker</th><th>Uso</th><th>Cable THHN</th><th>L1 (W)</th><th>L2 (W)</th><th></th></tr></thead>
  <tbody>${r.cs.map(c => `<tr>
    <td class="bt-n">${c.n}</td>
    <td class="bt-desc">${esc(c.desc)}${c.notas.map(n => `<small class="${c.breaker ? '' : 'bal-mal'}">${esc(n)}</small>`).join('')}</td>
    <td class="num" data-l="Cantidad">${c.puntos}</td><td class="num" data-l="Voltaje">${balNum(c.volt, c.volt % 1 ? 1 : 0)} V</td>
    <td class="num" data-l="Potencia">${balNum(c.w)}<i> W</i></td><td class="num" data-l="Corriente">${balNum(c.i, 1)}<i> A</i></td>
    <td class="${c.breaker ? '' : 'bal-mal'}" data-l="Breaker">${c.auto ? balSelectBreaker(c.clave, BAL_BREAKERS[c.polos], c.auto, c.polos, c.desc) + `<small class="bal-cod">${c.modelo}</small>` : balBreakerTxt(c)}</td><td class="num bal-t-${c.nivel}" data-l="Uso"><b>${c.uso === null ? '—' : balNum(c.uso) + ' %'}</b></td><td data-l="Cable">${c.awg ? c.awg + ' AWG' : '—'}</td>
    <td class="num bal-c1" data-l="L1">${w(c.l1)}<i>${c.l1 ? ' W' : ''}</i></td><td class="num bal-c2" data-l="L2">${w(c.l2)}<i>${c.l2 ? ' W' : ''}</i></td>
    <td class="bt-acc">${c.tipo === 'equipo' ? balBotones(c.id, c.nombre) : ''}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td></td><td class="bt-desc">Total instalado</td><td></td><td></td><td class="num" data-l="Potencia">${balNum(r.total)}<i> W</i></td><td></td><td></td><td></td><td></td><td class="num bal-c1" data-l="L1">${balNum(r.L1)}<i> W</i></td><td class="num bal-c2" data-l="L2">${balNum(r.L2)}<i> W</i></td><td></td></tr></tfoot></table>`;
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
    body: JSON.stringify({ nombre: nombre.trim(), cliente, ubicacion, tipo: BAL_TIPO, sistema: `${bal.v120}/${bal.v240}`.slice(0, 10), cargas: [datos] })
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
    b.ilum = parseInt(d.ilum, 10) || 0; b.tomas = parseInt(d.tomas, 10) || 0;
    if (BAL_CAJAS.includes(d.caja)) b.caja = d.caja;
    Object.entries(BAL_RANGO_V).forEach(([k, [min, max]]) => { if (d[k] >= min && d[k] <= max) b[k] = d[k]; });
    if (d.elegidos && typeof d.elegidos === 'object') b.elegidos = { ...d.elegidos };
    const pct = x => Math.min(100, Math.max(1, parseFloat(x) || 100));
    if (d.fd) { b.fd = { ilum: pct(d.fd.ilum), tomas: pct(d.fd.tomas), esp: pct(d.fd.esp) }; b.vivienda = BAL_VIVIENDAS[d.vivienda] ? d.vivienda : 'propia'; }
    else { const x = pct(d.demanda); b.fd = { ilum: x, tomas: x, esp: x }; b.vivienda = 'propia'; } // guardado con un solo porcentaje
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
    datos: [['Proyecto', bal.nombre.trim() || 'Sin nombre'], ['Cliente', bal.cliente.trim() || '-'], ['Ubicación', bal.ubicacion.trim() || '-'], ['Sistema', `Monofásico 3 hilos, ${String(bal.v120).replace('.', ',')}/${String(bal.v240).replace('.', ',')} V (L1, L2, N)`]],
    cabeza: ['N°', 'Circuito', 'Cantidad', 'Voltaje', 'Potencia (W)', 'Corriente (A)', 'Breaker', 'Modelo Schneider', 'Uso', 'Cable THHN', 'L1 (W)', 'L2 (W)', 'Observación'],
    filas: r.cs.map(c => [c.n, c.desc, c.puntos, balNum(c.volt, c.volt % 1 ? 1 : 0) + ' V', balNum(c.w), balNum(c.i, 1), balBreakerTxt(c), c.modelo || '-', c.uso === null ? '-' : balNum(c.uso) + ' %', c.awg ? c.awg + ' AWG' : '-', n(c.l1), n(c.l2), c.notas.join('. ')].map(String)),
    pie: ['', 'TOTAL INSTALADO', '', '', balNum(r.total), '', '', '', '', '', balNum(r.L1), balNum(r.L2), ''],
    resumen: [
      ['Potencia L1', `${balNum(r.L1)} W (${balNum(r.i1, 1)} A)`], ['Potencia L2', `${balNum(r.L2)} W (${balNum(r.i2, 1)} A)`],
      ['Desbalance', `${balNum(r.desbalance, 1)} % - ${BAL_NIVEL[r.nivel]}`], ['Corriente en el neutro', `${balNum(r.neutro, 1)} A`],
      ['Potencia total instalada', `${balNum(r.total)} W`], ['Potencia demandada', `${balNum(r.d.demanda)} W (factor total ${balNum(r.d.factor, 1)} %)`],
      ['Corriente de consumo con demanda', `${balNum(r.iTotal, 1)} A (L1 ${balNum(r.iDem1, 1)} A, L2 ${balNum(r.iDem2, 1)} A)`],
      ['Factores de demanda', `Luces ${balNum(r.d.fd.ilum)} %, tomas ${balNum(r.d.fd.tomas)} %, especiales ${balNum(r.d.fd.esp)} %`],
      ['Breaker principal', r.principal ? `2P - ${r.principal} A, ${balModelo(2, r.principal)} (uso ${balNum(r.principalUso)} %)` : `${r.principalMin} A o más (los enchufables Schneider llegan a 100 A)`], ['Acometida', r.principalAwg ? `Cobre THHN ${r.principalAwg} AWG` : 'Diseño especial'],
      ['Espacios en el tablero', r.caja ? `${r.polos} de ${r.caja.espacios}${r.caja.cabe ? '' : ` - Insuficiente, mínimo ${r.caja.minimo}`}` : `${r.polos} ocupados + ${r.reserva} de reserva`],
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
      styles: { fontSize: 8.5, cellPadding: 1.7, textColor: negro, lineColor: [210, 210, 210], lineWidth: .1, valign: 'middle' },
      headStyles: { fillColor: [18, 23, 41], textColor: 255, halign: 'center' }, footStyles: { fillColor: [255, 246, 204], textColor: negro, fontStyle: 'bold' },
      columnStyles: { 0: { ...cen, cellWidth: 9 }, 2: { ...cen, cellWidth: 17 }, 3: { ...cen, cellWidth: 16 }, 4: { ...der, cellWidth: 18 }, 5: { ...der, cellWidth: 19 }, 6: { ...cen, cellWidth: 19 }, 7: { ...cen, cellWidth: 23 }, 8: { ...der, cellWidth: 13 }, 9: { ...cen, cellWidth: 18 }, 10: { ...der, cellWidth: 14 }, 11: { ...der, cellWidth: 14 }, 12: { cellWidth: 42 } },
      didParseCell: d => { if (d.section === 'foot' && [4, 10, 11].includes(d.column.index)) d.cell.styles.halign = 'right'; },
    });
    let y = doc.lastAutoTable.finalY + 8;
    if (y > H - 52) { doc.addPage(); y = 16; }
    const c3 = (W - 2 * m) / 3;
    f.resumen.forEach(([k, v], i) => {
      const x = m + (i % 3) * c3, yy = y + Math.floor(i / 3) * 11;
      txt(k, x, yy, 8, 'normal', gris); txt(v, x, yy + 4.8, 10, 'bold', negro);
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
