/* ═══════════════════════════════════════════════════════════════
   PROTECCIONES — breaker, fusible, cable mínimo y cortocircuito en el tablero
   Los cálculos (pro*Calc) no tocan la pantalla. Usa las tablas de Cables.js.
   ═══════════════════════════════════════════════════════════════ */

// ─── TABLAS ─────────────────────────────────────────────────
const PRO_TIPOS = {
  general:       { nombre: 'Equipo en general', icono: 'plug-zap', unidades: ['A', 'W', 'kW', 'kVA'] },
  motor:         { nombre: 'Motor o bomba', icono: 'fan', unidades: ['HP', 'kW', 'A'] },
  transformador: { nombre: 'Transformador', icono: 'box', unidades: ['kVA', 'A'] },
  condensador:   { nombre: 'Condensadores', icono: 'battery-charging', unidades: ['kVAR', 'A'] },
};
const PRO_FUSIBLES = [2, 4, 6, 10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250];
const PRO_KA = [6, 10, 18, 22, 25, 35, 42, 65, 100, 150, 200]; // poder de corte de los breakers del mercado

// ─── CÁLCULO ────────────────────────────────────────────────
function proVacio() {
  return {
    nombre: '', cliente: '', notas: '', tipo: 'general', valor: '', unidad: 'A', con: 'll', v: 240, fp: .9, cable: '',
    red: 'mono', kva: 37.5, z: 2, dist: 30, acom: 'Cu:6', // red: datos habituales, se cambian por los de la placa
  };
}
const proAcom = d => PRO_ACOM.find(a => a[0] === d.acom)[1].replace(/^./, l => l.toLowerCase());
const proRed = d => d.con === 'tri' ? 'tri' : d.red;
// Cortocircuito máximo en bornes del transformador y en el tablero, en amperios
function proCortoCalc(d) {
  const kva = calcNum(d.kva), z = calcNum(d.z) / 100, [mat, awg] = d.acom.split(':'), f = CAB_TABLA[cabIdx(awg)];
  if (!kva || !z) return null;
  const tri = proRed(d) === 'tri', vLL = d.con !== 'ln' ? d.v : tri ? d.v * Math.sqrt(3) : d.v * 2;
  const zTx = vLL * vLL * z / (kva * 1000);
  // Cable frío (20 °C) y transformador reactivo: es la combinación que da la corriente más alta
  const km = calcNum(d.dist) / 1000, r = f.r[mat] * .82 * km, x = f.x * km;
  const i = (v, zt, vueltas, k) => v / Math.hypot(r * vueltas * k, zt + x * vueltas * k);
  // Monofásico: entre L1 y L2, o entre línea y neutro, que en bornes llega a 1,5 veces (medio devanado)
  const calc = k => tri ? i(vLL / Math.sqrt(3), zTx, 1, k) : Math.max(i(vLL, zTx, 2, k), i(vLL / 2, zTx / 3, 2, k));
  return { tx: calc(0), tablero: calc(1) };
}
const proCableMin = a => CAB_TABLA.find(f => cabCapacidad(f, 'Cu', 90, 1).breakerMax >= a) || null;
function proCalc(d) {
  const polos = CAB_CON[d.con].polos;
  const { i, w, motor } = cabCorrienteCalc({ uso: d.tipo === 'motor' ? 'motor' : 'otro', valor: d.valor, unidad: d.unidad === 'kVAR' ? 'kVA' : d.unidad, con: d.con, v: d.v, fp: d.fp });
  if (!i) return null;
  const T = d.tipo, lista = CAB_BREAKERS[polos], sube = (l, a) => l.find(b => b >= a - 1e-6) || null;
  // Condensadores: 135 % (NEC 460.8). Lo demás: 125 %
  const factor = T === 'condensador' ? 1.35 : 1.25, iDis = i * factor;
  let breaker = sube(lista, iDis), limite = null;
  let fusible = sube(PRO_FUSIBLES, i * { general: 1.25, motor: 1.75, transformador: 1.25, condensador: 1.65 }[T]);
  if (T === 'transformador' && i < 9) {
    // NEC 450.3(B): de 2 a 9 A hasta 167 %, menos de 2 A hasta 300 %, sin pasar al tamaño siguiente
    limite = i * (i < 2 ? 3 : 1.67);
    fusible = PRO_FUSIBLES.findLast(f => f <= limite) || null;
  }
  const breakerMal = limite !== null && breaker > limite;
  const minimo = breaker ? proCableMin(breaker) : null;
  // Cable que ya está puesto
  let puesto = null;
  if (d.cable && breaker) {
    const c = cabCapacidad(CAB_TABLA[cabIdx(d.cable)], 'Cu', 90, 1);
    puesto = { awg: d.cable, max: lista.findLast(b => b <= c.breakerMax) || null, ok: breaker <= c.breakerMax };
  }
  const corto = proCortoCalc(d), ka = corto ? PRO_KA.find(k => k * 1000 >= corto.tablero) || null : null;
  const modelo = breaker && !breakerMal && polos < 3 && d.v <= 240 && (BAL_BREAKERS[polos].includes(breaker) || (polos === 2 && breaker <= 100)) ? balModelo(polos, breaker) : null;
  // Schneider: la línea QOvs (VSC6) corta hasta 6 kA (IEC 60898-1) y la QO hasta 10 kA
  const modeloKA = modelo ? (breaker <= 63 ? 6 : 10) : null;
  return {
    i, w, motor: !!motor, factor, iDis, polos, breaker, breakerMal, limite, fusible, minimo, puesto, corto, ka, modelo, modeloKA,
    kaMal: !!(corto && modeloKA && corto.tablero > modeloKA * 1000), uso: breaker ? i / breaker * 100 : null,
    arranque: T === 'motor' ? sube(lista, i * 2.5) : null, // NEC 430.52
    cercanos: breaker ? lista.slice(Math.max(0, lista.indexOf(breaker) - 2), lista.indexOf(breaker) + 3) : [],
  };
}
function proPorque(d, r) {
  if (!r.breaker) return `La carga necesita más de ${CAB_GRANDES.at(-1)} A de protección: requiere un diseño aparte.`;
  if (r.breakerMal) return `Con ${balNum(r.i, 1)} A la norma permite máximo ${balNum(r.limite, 1)} A, y el breaker más pequeño es de ${r.breaker} A.${r.fusible ? ` Usa fusible de ${r.fusible} A.` : ''}`;
  return `Es el primero que cubre el ${balNum(r.factor * 100)} % de la carga (${balNum(r.iDis, 1)} A). Trabajará al ${balNum(r.uso)} %.`;
}
function proFusibleNota(d, r) {
  if (d.tipo === 'motor') return 'De acción retardada';
  const c = r.fusible && proCableMin(r.fusible);
  return c && r.minimo && cabIdx(c.awg) > cabIdx(r.minimo.awg) ? `Con cable ${cabNombre(c.awg)}` : 'Uno por cada línea';
}
function proAvisos(d, r) {
  const a = [];
  if (r.motor) a.push(`Corriente tomada de la tabla de motores de la norma (${calcDec(r.w / 746)} HP). Si la placa dice otra, elige A y escríbela.`);
  if (d.tipo === 'motor' && r.breaker) a.push(r.arranque && r.arranque <= r.breaker ? 'Usa guardamotor o relé térmico: el breaker cuida el cable, no el motor.'
    : `Si el breaker salta al arrancar, puedes subir hasta ${r.arranque ? r.arranque + ' A' : 'el 250 %'}, siempre con guardamotor o relé térmico, que es el que cuida el motor y el cable.`);
  if (d.tipo === 'transformador') a.push('Protección en el lado de entrada. Al energizarse pide mucha corriente por un instante: si salta, protege también la salida y consulta el 250 % de la norma.');
  if (d.tipo === 'condensador') a.push('Descarga los condensadores antes de tocarlos.');
  if (r.breaker && r.breaker > 40 && !d.cable) a.push('El cable mínimo es de cobre THHN, con hasta 3 cables en la tubería y 30 °C. Para distancias largas revisa Sección de Cables.');
  return a;
}

// ─── PANTALLA ───────────────────────────────────────────────
let pro = proVacio();
const proG = calcGuardados({
  global: 'proG', pre: 'pro', tipo: 'proteccion_calc', titulo: 'Mis cálculos de protecciones', vacio: proVacio,
  get: () => pro, set: e => { pro = e; proPintarDatos(); },
  falta: () => proCalc(pro) ? '' : 'Escribe la corriente o la potencia antes de guardar',
  leer(d, e) {
    if (d.version === 2) {
      e.tipo = calcUno(d.tipo, Object.keys(PRO_TIPOS), 'general'); e.unidad = calcUno(d.unidad, PRO_TIPOS[e.tipo].unidades, PRO_TIPOS[e.tipo].unidades[0]);
      e.con = calcUno(d.con, Object.keys(CAB_CON), 'll'); e.valor = calcTexto(d.valor); e.fp = calcEntre(d.fp, .5, 1, .9);
      e.cable = cabIdx(d.cable) >= 0 ? d.cable : ''; e.red = d.red === 'tri' ? 'tri' : 'mono'; e.dist = calcTexto(d.dist);
      e.acom = calcUno(d.acom, PRO_ACOM.map(a => a[0]), 'Cu:6'); e.kva = calcTexto(d.kva); e.z = calcEntre(d.z, .5, 15, 2);
    } else {
      e.tipo = calcUno(d.tipo, Object.keys(PRO_TIPOS), 'general'); e.valor = calcTexto(d.Ic); e.unidad = 'A';
      e.con = d.fases === '3' ? 'tri' : calcNum(d.v) <= 140 ? 'ln' : 'll';
      e.kva = calcTexto(d.kvaCC); e.z = calcEntre(d.z, .5, 15, 5); e.dist = '';
      if (e.con === 'tri') e.red = 'tri';
    }
    e.v = calcEntre(d.v, CAB_CON[e.con].min, CAB_CON[e.con].max, CAB_CON[e.con].v);
  },
  resumen(e) {
    const r = proCalc(e);
    return [PRO_TIPOS[e.tipo].nombre, `${String(e.valor || '—').replace('.', ',')} ${e.unidad} a ${cabV(e.v)}`, r?.breaker ? r.breakerMal ? `fusible ${r.fusible} A` : `${r.polos}P - ${r.breaker} A` : ''].filter(Boolean).join(' · ');
  },
});
const PRO_ACOM = ['Cu', 'Al'].flatMap(m => CAB_TABLA.filter(f => f[m] && cabIdx(f.awg) >= cabIdx('10')).map(f => [`${m}:${f.awg}`, `${m === 'Cu' ? 'Cobre' : 'Aluminio'} ${cabNombre(f.awg)}`]));

function initProtecciones() {
  document.getElementById('pro-tipos').innerHTML = Object.entries(PRO_TIPOS).map(([k, t]) => `<button type="button" class="cab-uso" data-tipo="${k}" onclick="proTipo('${k}')"><i data-lucide="${t.icono}"></i>${t.nombre}</button>`).join('');
  document.getElementById('pro-con').innerHTML = cabBotonesCon('proCon');
  calcOpciones('pro-cable', [['', 'Que lo calcule'], ...CAB_TABLA.map(f => [f.awg, cabNombre(f.awg) + ' cobre'])]);
  calcOpciones('pro-acom', PRO_ACOM);
  document.getElementById('pro-mas').open = window.innerWidth > 768;
  proPintarDatos();
}
function proPintarDatos() {
  calcOpciones('pro-unidad', PRO_TIPOS[pro.tipo].unidades.map(u => [u, u]));
  ['nombre', 'cliente', 'notas', 'valor', 'unidad', 'v', 'cable', 'fp', 'kva', 'z', 'dist', 'acom'].forEach(k => sSet('pro-' + k, pro[k]));
  proPintar();
}
function proTexto(k, el) { pro[k] = el.value; ['nombre', 'cliente', 'notas'].includes(k) ? proG.estado() : proPintar(); }
function proTipo(k) {
  const u = PRO_TIPOS[k].unidades;
  pro.tipo = k;
  if (!u.includes(pro.unidad) || !calcNum(pro.valor)) pro.unidad = u[0];
  proPintarDatos();
}
function proCon(k) {
  if (pro.con !== k) { pro.con = k; pro.v = CAB_CON[k].v; }
  proPintarDatos();
}
function proRango(k, el) {
  const c = CAB_CON[pro.con], [min, max, base, nom] = { v: [c.min, c.max, c.v, 'El voltaje'], fp: [.5, 1, .9, 'El factor de potencia'], z: [.5, 15, 2, 'La impedancia'] }[k], x = calcNum(el.value);
  pro[k] = x ? Math.min(max, Math.max(min, x)) : base;
  if (x && x !== pro[k]) toast(`${nom} debe estar entre ${calcDec(min)} y ${max}`, 'err');
  el.value = pro[k];
  proPintar();
}
const proKA = a => balNum(a / 1000, a < 10000 ? 1 : 0) + ' kA';
function proPintar() {
  const d = pro, r = proCalc(d), red = proRed(d), corto = r ? r.corto : proCortoCalc(d);
  calcMarcar('#pro-tipos', 'tipo', d.tipo); calcMarcar('#pro-con', 'con', d.con);
  sSet('pro-red', red); document.getElementById('pro-red').disabled = d.con === 'tri';
  sTxt('pro-mas-txt', calcNum(d.kva) ? `${red === 'tri' ? 'Trifásico' : 'Monofásico'} de ${calcDec(calcNum(d.kva))} kVA · ${calcNum(d.dist) ? `${calcDec(calcNum(d.dist))} m de ${proAcom(d)}` : 'tablero junto al transformador'}` : 'Sin datos: no se calcula el cortocircuito');

  const el = document.getElementById('pro-resultado');
  if (!r) el.innerHTML = '<p class="bal-ayuda">Escribe la corriente o la potencia y aquí aparecerán el breaker, el fusible y el cable mínimo.</p>';
  else {
    const p = r.puesto, bien = r.breaker && !r.breakerMal;
    el.innerHTML = `
      <div class="cab-cable${r.breaker ? '' : ' cab-no'}" role="status"><span>${r.breakerMal ? 'Protección recomendada' : 'Breaker recomendado'}</span>
        <strong>${bien ? `${r.polos}P - ${r.breaker} A` : r.breakerMal && r.fusible ? `Fusible ${r.fusible} A` : 'Diseño aparte'}</strong>
        ${r.modelo ? `<b>Schneider ${r.modelo}</b>` : ''}<p>${esc(proPorque(d, r))}</p></div>
      ${bien ? `<div class="cab-par">
        <div><span>Cable mínimo</span><strong>${r.minimo ? cabNombre(r.minimo.awg) : 'En paralelo'}</strong>${r.minimo ? '<small>Cobre THHN</small>' : ''}</div>
        <div><span>O con fusible</span><strong>${r.fusible ? r.fusible + ' A' : '—'}</strong><small>${esc(proFusibleNota(d, r))}</small></div>
      </div>` : ''}
      ${p ? `<div class="bal-aviso cab-aviso bal-${p.ok ? 'ok' : 'err'}" role="status"><strong>${p.ok ? `Tu cable ${cabNombre(p.awg)} sirve` : `Tu cable ${cabNombre(p.awg)} no aguanta ese breaker`}</strong>
        <p>${p.ok ? `Admite breaker de hasta ${p.max} A.` : `${p.max ? `Admite máximo ${p.max} A, y` : 'Es muy delgado:'} esta carga necesita ${r.breaker} A. Cambia el cable a ${r.minimo ? cabNombre(r.minimo.awg) : 'conductores en paralelo'}.`}</p></div>` : ''}
      ${r.corto ? `<div class="bal-alerta bal-${r.kaMal || !r.ka ? 'err' : 'ok'}"><span>Cortocircuito en el tablero</span><strong>${proKA(r.corto.tablero)}</strong>
        <small>${!r.ka ? 'Supera los breakers comerciales: necesita estudio' : r.kaMal ? `El ${r.modelo} corta hasta ${r.modeloKA} kA y no alcanza. Pide uno de ${r.ka} kA o más` : `El breaker debe cortar mínimo ${r.ka} kA${r.modeloKA ? `. El ${r.modelo} corta ${r.modeloKA} kA` : ''}`}</small></div>` : ''}
      <dl class="bal-datos">
        <div class="bal-fuerte"><dt>Corriente de la carga</dt><dd>${balNum(r.i, 1)} A</dd></div>
        <div><dt>Corriente de diseño (${balNum(r.factor * 100)} %)</dt><dd>${balNum(r.iDis, 1)} A</dd></div>
        ${d.tipo === 'motor' && r.breaker ? `<div><dt>Relé térmico</dt><dd>${balNum(r.i, 1)} a ${balNum(r.i * 1.15, 1)} A</dd></div><div><dt>Breaker máximo por arranque</dt><dd>${r.arranque ? r.arranque + ' A' : '—'}</dd></div>` : ''}
        ${r.corto ? `<div><dt>Cortocircuito en el transformador</dt><dd>${proKA(r.corto.tx)}</dd></div>` : ''}
      </dl>
      ${proAvisos(d, r).map(a => `<p class="cab-nota">${esc(a)}</p>`).join('')}
      <button type="button" class="btn btn-info cab-pdf" id="pro-btn-pdf" onclick="proPDF()" ${r.breaker ? '' : 'disabled'}><i data-lucide="file-down"></i> Exportar PDF</button>`;
  }
  const principal = r?.breaker && !r.breakerMal ? r.breaker + ' A' : r?.breakerMal && r.fusible ? `F ${r.fusible} A` : '—';
  document.getElementById('pro-mini').innerHTML = r
    ? `<span>${r.breakerMal ? 'Fusible' : 'Breaker'} <b>${r.breakerMal ? (r.fusible || '—') + ' A' : principal}</b></span><span>Cable <b>${r.minimo && !r.breakerMal ? cabNombre(r.minimo.awg) : '—'}</b></span><span>Corto <b>${corto ? proKA(corto.tablero) : '—'}</b></span>`
    : '<span>Escribe la carga para calcular</span>';
  document.getElementById('pro-comparar').innerHTML = r?.breaker && !r.breakerMal
    ? `<div class="cab-comp">${r.cercanos.map(b => { const [n, t] = proVeredicto(d, r, b), c = proCableMin(b); return `<div class="cab-fila${b === r.breaker ? ' on' : ''}"><b>${b} A</b><span>${balNum(r.i / b * 100)} %</span><span>${c ? cabNombre(c.awg) : '—'}</span><small class="${n ? 'cab-' + n : ''}">${t}</small></div>`; }).join('')}</div>`
    : '<p class="bal-ayuda">Con la carga lista, aquí verás qué pasa con un breaker más pequeño o más grande.</p>';
  proG.estado();
  refreshIcons();
}
function proVeredicto(d, r, b) {
  if (b === r.breaker) return ['ok', 'Recomendado'];
  if (b < r.i) return ['err', 'Salta: es menor que la carga'];
  if (b < r.breaker) return ['err', 'Trabaja muy forzado'];
  if (d.tipo === 'motor' && r.arranque && b <= r.arranque) return ['', 'Solo si salta al arrancar, con relé térmico'];
  if (d.tipo === 'motor') return ['err', 'Pasa del máximo para este motor'];
  return ['', 'Protege menos y pide cable más grueso'];
}
function proPDF() {
  const d = pro, r = proCalc(d);
  if (!r?.breaker) { toast('Completa el cálculo antes de exportar', 'err'); return; }
  const lista = r.breakerMal ? [] : r.cercanos;
  return calcPDF({
    titulo: 'Cálculo de protecciones', norma: 'NEC-SB-IE y NEC 240, 430 y 450', archivo: `Protecciones ${d.nombre.trim() || 'circuito'}`,
    secciones: [
      { titulo: 'Resultado', filas: [
        ...(r.breakerMal ? [['Protección recomendada', r.fusible ? `Fusible de ${r.fusible} A` : 'Diseño aparte']] : [['Breaker recomendado', `${r.polos}P - ${r.breaker} A${r.modelo ? `, Schneider ${r.modelo}` : ''}`],
          ['Fusible equivalente', r.fusible ? `${r.fusible} A, ${proFusibleNota(d, r).toLowerCase().replace('awg', 'AWG')}` : '-'], ['Cable mínimo', r.minimo ? `${cabNombre(r.minimo.awg)}, cobre THHN` : 'Conductores en paralelo']]),
        ...(r.puesto ? [['Cable instalado', `${cabNombre(r.puesto.awg)}: ${r.puesto.ok ? 'sirve' : 'NO aguanta este breaker, hay que cambiarlo'}`]] : []),
        ...(r.corto ? [['Cortocircuito en el tablero', proKA(r.corto.tablero)], ['Poder de corte mínimo', r.ka ? `${r.ka} kA${r.kaMal ? ` (el ${r.modelo} corta ${r.modeloKA} kA y no alcanza)` : ''}` : 'Necesita estudio']] : []),
        ...(d.tipo === 'motor' ? [['Relé térmico', `${balNum(r.i, 1)} a ${balNum(r.i * 1.15, 1)} A`], ['Breaker máximo por arranque', r.arranque ? `${r.arranque} A, con relé térmico` : '-']] : []),
        ['Motivo', proPorque(d, r)]] },
      { titulo: 'Datos', filas: [...calcFilasProyecto(d), ['Tipo de carga', PRO_TIPOS[d.tipo].nombre], ['Carga', `${String(d.valor).replace('.', ',')} ${d.unidad}`],
        ['Conexión', `${d.con === 'tri' ? 'Trifásico' : 'Monofásico'}, ${cabV(d.v)} (${CAB_CON[d.con].sub})`], ['Corriente de la carga', `${balNum(r.i, 1)} A${r.motor ? ' (tabla de motores NEC)' : ''}`],
        [`Corriente de diseño (${balNum(r.factor * 100)} %)`, `${balNum(r.iDis, 1)} A`],
        ...(r.corto ? [['Transformador', `${proRed(d) === 'tri' ? 'Trifásico' : 'Monofásico'}, ${calcDec(calcNum(d.kva))} kVA, impedancia ${calcDec(d.z)} %`], ['Acometida', calcNum(d.dist) ? `${calcDec(calcNum(d.dist))} m, ${proAcom(d)}` : 'Tablero junto al transformador']] : [])] },
      ...(lista.length ? [{ titulo: 'Comparación de breakers', cabeza: ['Breaker', 'Uso', 'Cable mínimo', 'Resultado'], marcada: lista.indexOf(r.breaker),
        filas: lista.map(b => { const c = proCableMin(b); return [b + ' A', balNum(r.i / b * 100) + ' %', c ? cabNombre(c.awg) : '-', proVeredicto(d, r, b)[1]]; }) }] : []),
    ],
  });
}
