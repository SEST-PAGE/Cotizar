/* ═══════════════════════════════════════════════════════════════
   Lo que comparten las calculadoras de Cables, Protecciones y Tuberías:
   guardar, listar, abrir y eliminar cálculos (tabla electrical_projects) y el PDF.
   ═══════════════════════════════════════════════════════════════ */

// ─── LECTURA DE DATOS GUARDADOS ─────────────────────────────
const calcNum = x => Math.max(0, parseFloat(String(x).replace(',', '.')) || 0);
const calcUno = (x, lista, base) => lista.includes(x) ? x : base;
const calcEntre = (x, min, max, base) => { const n = calcNum(x); return n >= min && n <= max ? n : base; };
const calcTexto = x => calcNum(x) ? String(x) : '';
const calcDec = (n, d = 1) => balNum(n, n % 1 ? d : 0); // decimales solo si hacen falta
// El campo puede venir como lista, como objeto o como texto (una o dos veces convertido)
function calcParse(raw) {
  for (let i = 0; i < 2 && typeof raw === 'string'; i++) try { raw = JSON.parse(raw); } catch { return {}; }
  const d = Array.isArray(raw) ? raw[0] : raw;
  return d && typeof d === 'object' ? d : {};
}
function calcOpciones(id, lista) {
  document.getElementById(id).innerHTML = lista.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
}
function calcMarcar(sel, dato, valor) {
  document.querySelectorAll(sel + ' button').forEach(b => { const on = b.dataset[dato] === valor; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}

// ─── CÁLCULOS GUARDADOS ─────────────────────────────────────
/* c.global   nombre de la constante que guarda el resultado, para los onclick
   c.pre      prefijo de los ids de la pantalla: #<pre>-nombre, #<pre>-estado
   c.tipo     campo `tipo` en la base de datos
   c.titulo   título de la lista
   c.vacio()  estado inicial · c.get() estado actual · c.set(estado) lo cambia y repinta
   c.leer(datos, estado)  completa el estado con lo guardado; si no tiene `version` es de la calculadora anterior
   c.resumen(estado)      línea para la lista
   c.falta()              mensaje si todavía no hay nada que guardar */
function calcGuardados(c) {
  const el = id => document.getElementById(id), foto = () => JSON.stringify(c.get());
  let actual = null, guardado = JSON.stringify(c.vacio()), lista = [], ocupado = false;
  const leer = p => {
    const e = { ...c.vacio(), nombre: p.nombre || '', cliente: p.cliente || '', notas: p.ubicacion || '' };
    c.leer(calcParse(p.cargas), e);
    return e;
  };
  const descartar = () => foto() === guardado || confirm('Tienes cambios sin guardar en este cálculo.\n¿Continuar sin guardarlos?');
  const g = {
    estado() { sTxt(c.pre + '-estado', foto() !== guardado ? 'Cambios sin guardar' : actual ? 'Guardado' : 'Cálculo nuevo'); },
    nuevo() {
      if (!descartar()) return;
      actual = null; guardado = JSON.stringify(c.vacio());
      c.set(c.vacio());
    },
    async guardar() {
      if (ocupado) return;
      const falta = c.falta();
      if (falta) { toast(falta, 'err'); return; }
      const f = foto(), { nombre, cliente, notas, ...datos } = JSON.parse(f);
      if (!nombre.trim()) { toast('Escribe el nombre del cálculo', 'err'); el(c.pre + '-nombre').focus(); return; }
      ocupado = true;
      const r = await api(actual ? `electrical-projects?id=${actual}` : 'electrical-projects', {
        method: actual ? 'PUT' : 'POST',
        body: JSON.stringify({ nombre: nombre.trim(), cliente, ubicacion: notas, tipo: c.tipo, sistema: String(datos.v || '').slice(0, 10), cargas: [{ version: 2, ...datos }] })
      });
      ocupado = false;
      if (isErr(r)) { toast(r?.msg || 'No se pudo guardar el cálculo', 'err'); return; }
      actual = r.id; guardado = f;
      g.estado();
      toast('Cálculo guardado', 'ok');
    },
    async lista() {
      const caja = el('calc-guardados');
      sTxt('calc-guardados-titulo', c.titulo);
      caja.innerHTML = '<div class="loading"><div class="spin"></div><p>Cargando…</p></div>';
      if (!el('m-calc').classList.contains('on')) openModal('m-calc');
      const r = await api('electrical-projects');
      if (isErr(r)) { caja.innerHTML = `<div class="empty"><p>${esc(r?.msg || 'No se pudo cargar la lista')}</p></div>`; return; }
      lista = r.filter(p => p.tipo === c.tipo);
      caja.innerHTML = lista.length ? lista.map(p => `<div class="bal-eq${p.id === actual ? ' on' : ''}">
        <div><b>${esc(p.nombre)}</b><small>${esc(c.resumen(leer(p)))}</small><small>${[p.cliente, new Date(p.updatedAt).toLocaleDateString('es-EC')].filter(Boolean).map(esc).join(' · ')}</small></div>
        <span class="bal-acc"><button type="button" class="btn btn-ghost btn-sm" onclick="${c.global}.abrir(${p.id})">Abrir</button><button type="button" class="btn btn-danger btn-sm" title="Eliminar" aria-label="Eliminar ${esc(p.nombre)}" onclick="${c.global}.borrar(${p.id})"><i data-lucide="trash-2"></i></button></span></div>`).join('')
        : '<div class="empty"><p>Todavía no tienes cálculos guardados.</p></div>';
      refreshIcons();
    },
    abrir(id) {
      const p = lista.find(x => x.id === id);
      if (!p || !descartar()) return;
      const e = leer(p);
      actual = p.id; guardado = JSON.stringify(e);
      closeModal('m-calc');
      c.set(e);
      if (calcParse(p.cargas).version !== 2) toast('Este cálculo se hizo con las fórmulas anteriores: el resultado ya está corregido y puede cambiar', 'info');
    },
    async borrar(id) {
      const p = lista.find(x => x.id === id);
      if (!p || !confirm(`¿Eliminar el cálculo "${p.nombre}"?\nEsta acción no se puede deshacer.`)) return;
      const r = await api(`electrical-projects?id=${id}`, { method: 'DELETE' });
      if (isErr(r)) { toast(r?.msg || 'No se pudo eliminar', 'err'); return; }
      if (actual === id) { actual = null; guardado = ''; g.estado(); }
      toast('Cálculo eliminado', 'ok');
      g.lista();
    },
  };
  return g;
}

// ─── PDF ────────────────────────────────────────────────────
// secciones: { titulo, filas: [[dato, valor]] } o { titulo, cabeza: [], filas: [[…]], marcada: índice }
async function calcPDF({ titulo, norma, secciones, archivo }) {
  _mostrarLoadingPdf('Preparando el PDF…');
  try {
    const logo = await cargarLogoBase64(), { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), m = 14;
    const gris = [100, 100, 100], negro = [20, 20, 20], x0 = m + (logo ? 23 : 0);
    const txt = (t, x, y, tam, peso, color, op) => { doc.setFontSize(tam); doc.setFont('helvetica', peso); doc.setTextColor(...color); doc.text(t, x, y, op); };
    if (logo) doc.addImage(logo, 'JPEG', m, 9, 18, 18);
    txt(titulo, x0, 17, 16, 'bold', negro);
    txt(`${new Date().toLocaleDateString('es-EC', { day: '2-digit', month: 'long', year: 'numeric' })}  |  ${norma}`, x0, 23, 9, 'normal', gris);
    doc.setDrawColor(245, 200, 0); doc.setLineWidth(.7); doc.line(m, 30, W - m, 30);
    let y = 40;
    secciones.forEach(s => {
      // Una sección no empieza al pie de la hoja
      if (y > H - 16 - Math.min(60, 14 + s.filas.length * 8)) { doc.addPage(); y = 20; }
      txt(s.titulo, m, y, 11, 'bold', negro);
      doc.autoTable({
        head: s.cabeza && [s.cabeza], body: s.filas, startY: y + 3, margin: { left: m, right: m, bottom: 16 }, theme: 'grid',
        headStyles: { fillColor: [18, 23, 41], textColor: 255 }, styles: { fontSize: 9.5, cellPadding: 2.2, textColor: negro, lineColor: [215, 215, 215], lineWidth: .1 },
        columnStyles: s.cabeza ? {} : { 0: { cellWidth: 62, textColor: gris }, 1: { fontStyle: 'bold' } },
        didParseCell: c => { if (c.section === 'body' && c.row.index === s.marcada) { c.cell.styles.fillColor = [255, 246, 204]; c.cell.styles.fontStyle = 'bold'; } },
      });
      y = doc.lastAutoTable.finalY + 9;
    });
    const autor = [usuario?.nombre, usuario?.apellido].filter(Boolean).join(' '), pags = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pags; i++) {
      doc.setPage(i);
      if (autor) txt('Elaborado por: ' + autor, m, H - 7, 8, 'normal', gris);
      txt(`Página ${i} de ${pags}`, W - m, H - 7, 8, 'normal', gris, { align: 'right' });
    }
    await guardarPDF(doc, archivo.replace(/[^\p{L}\p{N}]+/gu, '_') + '.pdf');
    toast('PDF generado', 'ok');
  } catch (e) {
    console.error('PDF del cálculo:', e);
    toast('No se pudo generar el PDF', 'err');
  } finally { _ocultarLoadingPdf(); }
}
const calcFilasProyecto = d => [['Nombre', d.nombre.trim() || 'Sin nombre'], ...(d.cliente.trim() ? [['Cliente', d.cliente.trim()]] : []), ...(d.notas.trim() ? [['Notas', d.notas.trim()]] : [])];
