// ═══════════════════════════════════════════════════════════════
//  SEST · Plantilla común de los PDF (cotización y cálculos)
//  Encabezado con logo, bloques de datos, tablas y pie de página
// ═══════════════════════════════════════════════════════════════
const PDF_AZUL = [10, 31, 92], PDF_ORO = [240, 190, 0], PDF_TEXTO = [31, 36, 48], PDF_GRIS = [104, 112, 128], PDF_LINEA = [218, 223, 232], PDF_FONDO = [246, 248, 252];

// titulo: nombre del documento; numero: código o fecha que va debajo; meta: [[dato, valor]] en la franja superior
async function pdfDocumento({ titulo, numero, meta = [], horizontal = false }) {
  const logo = await cargarLogoBase64(), { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: horizontal ? 'landscape' : 'portrait' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), m = horizontal ? 13 : 16;
  const arriba = 25, abajo = 23; // espacio del encabezado corto (hojas 2 en adelante) y del pie
  const p = { doc, W, H, m, ancho: W - 2 * m, arriba, abajo, y: 0 };

  p.txt = (t, x, y, tam = 9, peso = 'normal', color = PDF_TEXTO, op) => {
    doc.setFontSize(tam); doc.setFont('helvetica', peso); doc.setTextColor(...color); doc.text(t, x, y, op);
  };
  // Parte un texto según el tamaño y peso con que se va a escribir
  p.partir = (t, ancho, tam = 9, peso = 'normal') => { doc.setFontSize(tam); doc.setFont('helvetica', peso); return doc.splitTextToSize(String(t), ancho); };
  p.linea = (x1, y1, x2, color = PDF_LINEA, grosor = .2) => { doc.setDrawColor(...color); doc.setLineWidth(grosor); doc.line(x1, y1, x2, y1); };
  p.caja = (x, y, w, h, color) => { doc.setFillColor(...color); doc.rect(x, y, w, h, 'F'); };
  // Pasa a otra hoja si no entra un bloque de ese alto
  p.reservar = alto => { if (p.y + alto > H - abajo) { doc.addPage(); p.y = arriba + 4; } };
  p.seccion = t => { p.txt(t.toUpperCase(), m, p.y, 9, 'bold', PDF_AZUL); p.linea(m, p.y + 2.4, W - m, PDF_AZUL, .35); p.y += 2.4; };
  // Datos en columnas: etiqueta pequeña y valor debajo. Devuelve el alto usado (con ver = false solo lo mide)
  p.datos = (filas, x, y, ancho, columnas, tam = 9.5, ver = true) => {
    const c = ancho / columnas; let yy = y;
    for (let i = 0; i < filas.length; i += columnas) {
      let alto = 0;
      filas.slice(i, i + columnas).forEach(([k, v], j) => {
        const lineas = p.partir(v, c - 4, tam, 'bold');
        if (ver) { p.txt(k, x + j * c, yy, 7.5, 'normal', PDF_GRIS); p.txt(lineas, x + j * c, yy + 4.6, tam, 'bold'); }
        alto = Math.max(alto, 4.6 + lineas.length * tam * .41);
      });
      yy += alto + 3;
    }
    return yy - y - 3;
  };
  // Sección con sus datos en un recuadro. Los textos largos van al final, a todo lo ancho
  p.panel = (titulo, filas, columnas = 3) => {
    const largo = f => String(f[1]).length > 60, grupos = [[filas.filter(f => !largo(f)), columnas], [filas.filter(largo), 1]].filter(g => g[0].length);
    const dibujar = (y, ver) => grupos.reduce((yy, [g, n]) => yy + p.datos(g, m + 5, yy, p.ancho - 5, n, 9, ver) + 3, y) - y;
    const alto = dibujar(0, false) + 5;
    p.reservar(alto + 4);
    p.seccion(titulo);
    p.caja(m, p.y + .2, p.ancho, alto, PDF_FONDO);
    dibujar(p.y + 6.2, true);
    p.y += alto;
  };
  // Solo filetes horizontales: esta versión de autotable no permite elegir los lados del borde
  p.tabla = ({ columnStyles = {}, headStyles = {}, styles = {}, margin, ...op }) => {
    doc.autoTable({
      theme: 'plain', margin: { left: m, right: m, top: arriba + 2, bottom: abajo, ...margin }, rowPageBreak: 'avoid', showFoot: 'lastPage',
      styles: { font: 'helvetica', fontSize: 9, cellPadding: { top: 2.4, bottom: 2.4, left: 2.4, right: 2.4 }, textColor: PDF_TEXTO, valign: 'middle', overflow: 'linebreak', ...styles },
      headStyles: { fillColor: PDF_AZUL, textColor: 255, fontStyle: 'bold', fontSize: 8, ...headStyles },
      columnStyles, didDrawCell: ({ section, cell: c }) => { if (section !== 'head') p.linea(c.x, c.y + c.height, c.x + c.width); }, ...op,
    });
    p.y = doc.lastAutoTable.finalY;
  };
  // Encabezado corto de las hojas siguientes y pie de todas. Se llama al final, cuando ya se sabe cuántas hojas hay
  p.cerrar = () => {
    const e = datosEmpresaPdf(), total = doc.internal.getNumberOfPages();
    // Una sola línea de contacto: si no entra completa, se quita la dirección
    const partes = [e.ruc && 'RUC ' + e.ruc, e.tel && 'Tel. ' + e.tel, e.email, e.dir].filter(Boolean), unir = () => partes.join('   |   ');
    if (partes.length > 1 && p.partir(unir(), p.ancho, 7.5).length > 1) partes.pop();
    const contacto = unir();
    for (let i = 1; i <= total; i++) {
      doc.setPage(i);
      if (i > 1) {
        if (logo) doc.addImage(logo, 'JPEG', m, 8, 27, 10.2, 'logo');
        p.txt(titulo, W - m, 12.5, 9, 'bold', PDF_AZUL, { align: 'right' });
        if (numero) p.txt(numero, W - m, 16.8, 8, 'normal', PDF_GRIS, { align: 'right' });
        p.linea(m, 21, W - m);
      }
      p.linea(m, H - 16, W - m);
      p.linea(m, H - 16, m + 22, PDF_ORO, .8);
      p.txt('SEST  Servicios Eléctricos y Seguridad Tapia', m, H - 11.5, 8, 'bold', PDF_AZUL);
      if (contacto) p.txt(p.partir(contacto, p.ancho, 7.5).slice(0, 1), m, H - 7.6, 7.5, 'normal', PDF_GRIS);
      p.txt(`Página ${i} de ${total}`, W - m, H - 11.5, 8, 'normal', PDF_GRIS, { align: 'right' });
    }
  };

  if (logo) doc.addImage(logo, 'JPEG', m, 12, 53, 20, 'logo');
  else p.txt('SEST', m, 25, 24, 'bold', PDF_AZUL);
  p.txt(titulo, W - m, 21, titulo.length > 12 ? 17 : 22, 'bold', PDF_AZUL, { align: 'right' });
  if (numero) p.txt(numero, W - m, 28, 10.5, 'normal', PDF_GRIS, { align: 'right' });
  p.linea(m, 37, W - m, PDF_AZUL, .5);
  p.linea(m, 37, m + 53, PDF_ORO, 1.2);
  p.y = 45;
  if (meta.length) p.y += p.datos(meta, m, p.y, p.ancho, meta.length, horizontal ? 8.8 : 9.5) + 7;
  return p;
}
