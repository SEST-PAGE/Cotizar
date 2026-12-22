const API = (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())
  ? "https://cotizador-sest.pages.dev"
  : window.location.origin;
let token=localStorage.getItem('token'),usuario=null,isAdmin=false;
let mats=[],cats=[],clis=[],cots=[];
let cotItems=[],cotAdic=[],cotActual=null;
let notas=[];
const UNIDADES=['unidad','metro','rollo','tramo 2m','tramo 3m','caja','paquete','bolsa','par','juego','punto','servicio','hora','kg','gl','ml'];
// Si la unidad guardada no está en la lista se agrega: sin eso el <select> mostraría otra
function opcionesUnidadHTML(actual){
  const ops=!actual||UNIDADES.includes(actual)?UNIDADES:[actual,...UNIDADES];
  return ops.map(u=>`<option${u===actual?' selected':''}>${esc(u)}</option>`).join('');
}
const IVA_OPCIONES=[0,5,12,15];

// Guarda un PDF (objeto jsPDF) en el dispositivo. Dentro de la app nativa
// lo guarda en Documentos/Cotizador SEST usando el plugin nativo; en la
// web normal usa la descarga habitual del navegador (sin cambios).
async function guardarPDF(doc, fileName){
  const esNativo = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (esNativo && window.Capacitor.Plugins && window.Capacitor.Plugins.PdfSaver) {
    try {
      const datauri = doc.output('datauristring');
      const base64Data = datauri.split(',')[1];
      await window.Capacitor.Plugins.PdfSaver.save({ base64Data, fileName });
      if (typeof toast === 'function') toast('PDF guardado en Documentos/Cotizador SEST ✓', 'ok');
      // Abre el panel nativo de "Compartir" de Android (WhatsApp, Email, etc.)
      try {
        await window.Capacitor.Plugins.PdfSaver.share({ base64Data, fileName });
      } catch (shareErr) {
        console.error('No se pudo abrir el panel de compartir:', shareErr);
      }
      return;
    } catch (e) {
      console.error('No se pudo guardar el PDF en Cotizador SEST, se intenta la descarga normal:', e);
    }
  }
  doc.save(fileName);
}
function normalizarIvaPct(i){
  if(!i)return 15;
  let p=i.iva_pct;
  if(p!==undefined&&p!==null&&p!==''){
    p=parseFloat(p);
    if(p>=0&&p<=100)return p;
  }
  if(i.tiene_iva===false)return 0;
  return 15;
}
// <option> de IVA; incluye la tasa actual aunque no sea estándar (p. ej. la efectiva de una cotización con IVA mixto)
function opcionesIvaHTML(it){
  const p=normalizarIvaPct(it);
  const ops=IVA_OPCIONES.includes(p)?IVA_OPCIONES:[...IVA_OPCIONES,p].sort((a,b)=>a-b);
  return ops.map(o=>`<option value="${o}"${p===o?' selected':''}>${o===0?'No':o+'%'}</option>`).join('');
}
// Tasa de IVA de un ítem guardado. Las cotizaciones anteriores a este campo no la tienen (null):
// se usa la general de la cotización, que si mezclaba tasas es un promedio.
function ivaPctItem(it,c){
  const p=parseFloat(it.iva_pct);
  return p>=0?p:(parseFloat(c.iva_pct)||0);
}
// — : cotización antigua con IVA mixto, de la que solo se guardó el promedio
function textoIvaItem(p){return p<=0?'No':IVA_OPCIONES.includes(p)?p+'%':'—';}
// IVA y valor con IVA de una fila (sin el descuento general): lo usan el editor, "Ver" y el PDF
function filaConIva(base,pct){
  const iva=round2(base*pct/100);
  return{iva,total:round2(base+iva)};
}
function valorConIvaHTML({iva,total}){
  return`$${total.toFixed(2)}<div style="font-size:9.5px;font-weight:500;color:var(--t3);margin-top:1px;white-space:nowrap">${iva>0?`IVA $${iva.toFixed(2)}`:'Sin IVA'}</div>`;
}
function totalFilaHTML(it){
  const base=round2(round2(it.cantidad)*round2(it.precio_unitario));
  return`<div class="item-total" title="Sin IVA: $${base.toFixed(2)}"><div>${valorConIvaHTML(filaConIva(base,normalizarIvaPct(it)))}</div></div>`;
}
function ivaValorDesdeLineas(todos,descPct){
  const d=Math.max(0,Math.min(100,parseFloat(descPct)||0))/100;
  return todos.reduce((sum,it)=>{
    const pct=normalizarIvaPct(it);
    if(pct<=0)return sum;
    const line=(parseFloat(it.cantidad)||0)*(parseFloat(it.precio_unitario)||0);
    return sum+line*(1-d)*(pct/100);
  },0);
}
const round2=n=>Math.round(n*100)/100;
// Totales con las mismas reglas de redondeo que el servidor (src/api/quotes),
// para que pantalla, PDF y cotización guardada coincidan al centavo.
function totalesCot(todos,descPct){
  const d=Math.min(100,Math.max(0,parseFloat(descPct)||0));
  const sub=round2(todos.reduce((s,i)=>s+round2(round2(i.cantidad)*round2(i.precio_unitario)),0));
  const dv=round2(sub*(d/100));
  const net=sub-dv;
  // Misma tasa en todos los ítems, o promedio ponderado por subtotal
  const tasas=[...new Set(todos.map(normalizarIvaPct))];
  const tasa=tasas.length===1?tasas[0]:sub>0?todos.reduce((s,i)=>s+round2(round2(i.cantidad)*round2(i.precio_unitario))*normalizarIvaPct(i),0)/sub:0;
  const ivaPct=round2(tasa);
  const ivaVal=round2(net*(tasa/100));
  return{sub,dv,net,ivaPct,ivaVal,total:round2(net+ivaVal)};
}
// Fecha local AAAA-MM-DD (toISOString da la fecha UTC: en Ecuador, de noche, es el día siguiente)
function fechaLocalISO(d){
  const x=d?new Date(d):new Date();
  return`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
}
function textoResumenIva(todos,descPct,ivaVal,net){
  const rates=[...new Set(todos.map(normalizarIvaPct).filter(p=>p>0))];
  if(!rates.length)return 'IVA';
  if(rates.length===1)return `IVA (${rates[0]}% aplicado)`;
  if(net>0.009){
    const eff=Math.round((ivaVal/net)*1000)/10;
    return `IVA (${eff}% efectivo)`;
  }
  return 'IVA aplicado';
}

function textoIvaGuardada(c){
  const items=(c.items||[]).map(it=>({iva_pct:ivaPctItem(it,c)}));
  return textoResumenIva(items,0,parseFloat(c.iva_valor)||0,(parseFloat(c.subtotal)||0)-(parseFloat(c.descuento_valor)||0));
}

(function init(){
  if(!token){localStorage.clear();location.href='/';return;}
  try{usuario=JSON.parse(localStorage.getItem('usuario'));}catch{usuario=null;}
  if(!usuario){localStorage.clear();location.href='/';return;}
  isAdmin=usuario.rol==='admin'||usuario.permisos==='admin';
  if(!isAdmin){document.querySelectorAll('[onclick*="abrirModalMat"]').forEach(el=>el.style.display='none');}
  const isPrincipalAdmin=usuario.rol==='admin';
  _actualizarUiUsuario();
  const rb=document.getElementById('role-badge');
  if(usuario.rol==='admin'){
    rb.innerHTML=`<span class="role-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 4l3 12h14l3-12-6 7.5L12 4l-4 7.5z"/></svg> Admin Principal</span>`;
    rb.className='role-badge r-admin';
  } else if(usuario.permisos==='admin'){
    rb.innerHTML=`<span class="role-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg> Acceso Admin</span>`;
    rb.className='role-badge r-admin-delegado';
  } else {
    rb.innerHTML=`<span class="role-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> Vendedor</span>`;
    rb.className='role-badge r-vendedor';
  }
  if(isAdmin){document.querySelectorAll('.admin-only[data-nav="categorias"]').forEach(el=>el.style.display='flex');}
  if(isPrincipalAdmin){document.querySelectorAll('.admin-only[data-nav="usuarios"]').forEach(el=>el.style.display='flex');}
  cargarTodo();
  refreshIcons();
  // Recargar datos frescos del usuario desde la BD (para obtener apellido, cedula, etc.)
  _recargarUsuarioDesdeDB();
})();

async function _recargarUsuarioDesdeDB(){
  try{
    const rows=await api('users?todos=1');
    if(!isErr(rows)&&Array.isArray(rows)){
      const yo=rows.find(u=>u.id===usuario?.id);
      if(yo){
        usuario={...usuario,...yo};
        _actualizarUiUsuario();
        // Aplicar módulos desde la BD
        cargarModulosDesdeUsuario(yo);
      }
    }
  }catch(e){}
}

function toggleSidebar(){
  const sb=document.getElementById('sidebar');
  const hb=document.getElementById('hamburger');
  sb.classList.toggle('open');
  const isOpen=sb.classList.contains('open');
  if(hb)hb.classList.toggle('open',isOpen);
  document.getElementById('overlay').style.display=isOpen?'block':'none';
}
function closeSidebar(){
  document.getElementById('sidebar').classList.remove('open');
  const hb=document.getElementById('hamburger');
  if(hb)hb.classList.remove('open');
  document.getElementById('overlay').style.display='none';
}
function toggleCollapse(){
  // No colapsar en dispositivos móviles
  if(window.innerWidth<=768){return;}
  const sb=document.getElementById('sidebar');
  const main=document.getElementById('main-content');
  const collapsed=sb.classList.toggle('collapsed');
  if(main)main.classList.toggle('sb-collapsed',collapsed);
  try{localStorage.setItem('sb_collapsed',collapsed?'1':'0');}catch(e){}
}
// restore collapse state
(function(){try{if(localStorage.getItem('sb_collapsed')==='1'){document.getElementById('sidebar').classList.add('collapsed');const m=document.getElementById('main-content');if(m)m.classList.add('sb-collapsed');}}catch(e){}})();

function refreshIcons(){
  // Agrupa varias llamadas seguidas en un solo escaneo de íconos por
  // fotograma, en vez de re-escanear toda la página cada vez que se
  // invoca (antes se llamaba así hasta 51 veces en distintos puntos).
  if(_iconsScheduled)return;
  _iconsScheduled=true;
  requestAnimationFrame(()=>{
    _iconsScheduled=false;
    if(typeof lucide!=='undefined'&&lucide.createIcons)lucide.createIcons();
  });
}
var _iconsScheduled=false;
//=====================================================================================================================
// Mejoras táctiles para móvil en cotización
if (window.matchMedia('(pointer: coarse)').matches) {
  // Aumentar área de toque en selects de IVA
  document.querySelectorAll('select.iva-sel').forEach(sel => {
    sel.style.minHeight = '44px';
    sel.style.fontSize = '16px'; // Prevenir zoom en iOS
  });
  
  // Focus visible más claro en móvil
  document.querySelectorAll('.item-row input, .adic-row input').forEach(inp => {
    inp.addEventListener('focus', function() {
      this.closest('.item-row, .adic-row').style.borderColor = 'var(--acc)';
      this.closest('.item-row, .adic-row').style.boxShadow = '0 0 0 2px rgba(245,200,0,.2)';
    });
    inp.addEventListener('blur', function() {
      this.closest('.item-row, .adic-row').style.borderColor = '';
      this.closest('.item-row, .adic-row').style.boxShadow = '';
    });
  });
}
//==================================================================================================================================
function ir(sec){
  document.querySelectorAll('.sec').forEach(s=>s.classList.remove('on'));
  document.querySelectorAll('[data-nav]').forEach(n=>n.classList.toggle('on',n.dataset.nav===sec));
  const secEl=document.getElementById('sec-'+sec);
  if(secEl)secEl.classList.add('on');
  const contentEl=document.querySelector('.content');
  if(contentEl)contentEl.classList.toggle('content-notas',sec==='notas');
  // Mostrar/ocultar acciones de notas en topbar
  const notasActions=document.getElementById('notas-topbar-actions');
  if(notasActions)notasActions.style.display=sec==='notas'?'flex':'none';
  // Ocultar solo el page-title cuando notas está activo (el buscador reemplaza al título)
  const pageTitle=document.getElementById('page-title');
  if(pageTitle)pageTitle.style.display=sec==='notas'?'none':'';
  const tit={inicio:'Inicio',notas:'Notas',cotizaciones:'Mis Cotizaciones','nueva-cot':'Nueva Cotizaci\u00f3n',materiales:'Cat\u00e1logo de Materiales',calculadora:'Calculadora El\u00e9ctrica NEC',clientes:'Mis Clientes',categorias:'Categor\u00edas',usuarios:'Gesti\u00f3n de Usuarios',equipo:'Datos del Equipo'};
  document.getElementById('page-title').textContent=tit[sec]||sec;
  closeSidebar();
  // El cambio de pesta\u00f1a (arriba) ya se ve al instante. El contenido
  // pesado de cada secci\u00f3n (listas largas, tablas) se difiere un
  // fotograma para que el clic se sienta inmediato en vez de "tieso".
  requestAnimationFrame(()=>{
    if(sec==='materiales')filtrarMats();
    if(sec==='calculadora')initCalculadora();
    if(sec==='clientes')renderClis(clis);
    if(sec==='cotizaciones')renderCots(cots);
    if(sec==='categorias')renderCatsAdmin();
    if(sec==='usuarios')cargarUsuarios();
    if(sec==='equipo')cargarEquipo();
    if(sec==='notas')renderNotas(notas);
    if(sec==='nueva-cot'){
      renderNcMats();
    }
    refreshIcons();
  });
}

function irSubTab(tab){
  document.querySelectorAll('[data-subpanel]').forEach(p=>{
    p.style.display=p.dataset.subpanel===tab?'block':'none';
  });
  document.querySelectorAll('.cot-tab[data-subtab]').forEach(btn=>{
    const on=btn.dataset.subtab===tab;
    btn.classList.toggle('on',on);
    btn.setAttribute('aria-selected',on?'true':'false');
  });
  if(tab==='base-mat')requestAnimationFrame(()=>{renderNcMats();refreshIcons();});
  else refreshIcons();
}

async function api(ep,opts={}){
  try{
    const r=await fetch(`${API}/api/${ep}`,{...opts,headers:{'Content-Type':'application/json','Authorization':'Bearer '+token,...(opts.headers||{})}});
    if(r.status===401){logout();return null;}
    const d=await r.json();
    if(!r.ok)return{_err:true,msg:d.error||'Error del servidor'};
    return d;
  }catch(e){return{_err:true,msg:'Sin conexi\u00f3n con el servidor'};}
}
const isErr=d=>!d||d._err===true;
function match(h,q){if(!q.trim())return true;const hl=h.toLowerCase();return q.trim().toLowerCase().split(/\s+/).every(t=>hl.includes(t));}
function resaltar(text,q){let r=esc(text);q.trim().toLowerCase().split(/\s+/).filter(Boolean).forEach(t=>{const te=esc(t).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');r=r.replace(new RegExp('('+te+')(?![^<]*>)(?![a-z0-9#]*;)','gi'),'<mark>$1</mark>')});return r;}
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
// Literal JS seguro para usar DENTRO de un atributo onclick="...": jsq(x) -> "texto" (con comillas)
function jsq(s){return esc(JSON.stringify(String(s==null?'':s)));}
function escPdf(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function escPdfBr(s){return escPdf(s).replace(/\r\n/g,'\n').replace(/\n/g,'<br/>');}
function sGet(id){const el=document.getElementById(id);return el?el.value:'';}
function sSet(id,v){const el=document.getElementById(id);if(el)el.value=v;}
function sTxt(id,v){const el=document.getElementById(id);if(el)el.textContent=v;}

async function cargarTodo(){
  const[dc,dm,dq,dn]=await Promise.all([api('clients'),api('materials'),api('quotes'),api('notes')]);
  if(!isErr(dn))notas=Array.isArray(dn)?dn:[];
  if(!isErr(dc))clis=Array.isArray(dc)?dc:[];
  if(!isErr(dm)){mats=dm.materiales||[];cats=dm.categorias||[];poblarCats();}
  if(!isErr(dq))cots=Array.isArray(dq)?dq:[];
  sTxt('s-cots',cots.length);sTxt('s-clis',clis.length);sTxt('s-mats',mats.length);
  actualizarContadores();
  renderRecientes();
  // Cargar también los clientes compartidos para que aparezcan en el buscador
  const dc2=await api('clients?equipo=1');
  if(!isErr(dc2)&&Array.isArray(dc2)&&dc2.length) _mergeClientesCompartidos(dc2);
}
function poblarCats(){
  ['bm-cat','mat-cat','nc-bm-cat'].forEach(id=>{
    const sel=document.getElementById(id);if(!sel)return;
    const v=sel.value;
    const def=(id==='bm-cat'||id==='nc-bm-cat')?'<option value="">Todas las categor\u00edas</option>':'<option value="">Sin categor\u00eda</option>';
    sel.innerHTML=def+cats.map(c=>`<option value="${c.id}"${c.id==v?' selected':''}>${esc(c.nombre)}</option>`).join('');
  });
}

function actualizarContadores(){
  const apro=cots.filter(c=>c.estado==='aprobada').length;
  sTxt('s-apro',apro);
  sTxt('s-borrador',cots.filter(c=>c.estado==='borrador').length);
  sTxt('s-enviada',cots.filter(c=>c.estado==='enviada').length);
  sTxt('s-aprobada2',apro);
  sTxt('s-rechazada',cots.filter(c=>c.estado==='rechazada').length);
  sTxt('s-facturada',cots.filter(c=>c.estado==='facturada').length);
}
function renderRecientes(){
  const el=document.getElementById('tbl-recientes'),top=cots.slice(0,8);
  if(!top.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="file-text" style="width:36px;height:36px"></i></div><p>Sin cotizaciones a\u00fan</p></div>';refreshIcons();return;}
  el.innerHTML=tablaCotsHTML(top,false);refreshIcons();
}
function filtrarCots(){const q=sGet('bq');renderCots(q?cots.filter(c=>match(`${c.numero} ${c.titulo||''} ${c.cliente_nombre||''} ${c.estado}`,q)):cots);}
function renderCots(lista){
  const el=document.getElementById('tbl-cots');
  if(!lista.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="file-text" style="width:36px;height:36px"></i></div><p>Sin cotizaciones</p></div>';refreshIcons();return;}
  el.innerHTML=tablaCotsHTML(lista,true);refreshIcons();
}
// Total de la lista, visible solo en el celular
function contadorHTML(n,uno,varios){return`<div class="mt-n">${n} ${n===1?uno:varios}</div>`;}
// En el celular, tocar una de las últimas cotizaciones la abre
function verReciente(e,id){if(window.innerWidth<=768&&!e.target.closest('select'))verCot(id);}
function tablaCotsHTML(lista,acc){
  return`${acc?contadorHTML(lista.length,'cotización','cotizaciones'):''}<table class="tc tc-cot"><thead><tr><th>N\u00famero</th><th>Cliente</th><th>T\u00edtulo</th><th>Estado</th><th>Total</th><th>Fecha</th>${acc?'<th></th>':''}</tr></thead><tbody>${lista.map(c=>`
  <tr${acc?'':` onclick="verReciente(event,${c.id})"`}>
    <td class="tc-cod"><span style="font-family:'DM Mono',monospace;font-size:12px;color:var(--acc)">${esc(c.numero)}</span></td>
    <td class="tc-tit"><div style="font-weight:500">${esc(c.cliente_nombre||'\u2014')}</div>${c.cliente_empresa?`<div style="font-size:11px;color:var(--t3)">${esc(c.cliente_empresa)}</div>`:''}</td>
    <td class="tc-sub">${esc(c.titulo||'\u2014')}</td>
    <td class="tc-est"><select class="est est-${esc(c.estado)}" aria-label="Estado" style="background:transparent;border:none;cursor:pointer;font-size:11px;font-weight:600;text-transform:uppercase;color:var(--t2)" onchange="this.className='est est-'+this.value;cambiarEstado(${c.id},this.value)">
      ${['borrador','enviada','aprobada','rechazada','facturada'].map(e=>`<option value="${e}"${e===c.estado?' selected':''}>${e}</option>`).join('')}
    </select></td>
    <td class="tc-val" style="font-family:'DM Mono',monospace;font-weight:700">$${parseFloat(c.total||0).toFixed(2)}</td>
    <td class="tc-fec" style="font-size:12px;color:var(--t3)">${new Date(c.creado_en).toLocaleDateString('es-EC')}</td>
    ${acc?`<td class="tc-acc"><div style="display:flex;gap:5px;align-items:center">
      <button type="button" class="btn btn-ghost btn-sm" onclick="verCot(${c.id})"><i data-lucide="eye" style="width:14px;height:14px"></i> Ver</button>
      <button type="button" class="btn btn-info btn-sm" onclick="exportarPDFDirecto(${c.id})" title="Exportar PDF"><i data-lucide="file-down" style="width:14px;height:14px"></i></button>
      <button type="button" class="btn btn-ok btn-sm" onclick="prepEditarCot(${c.id})" title="Editar"><i data-lucide="pencil" style="width:14px;height:14px"></i></button>
      <button type="button" class="btn btn-danger btn-sm" onclick="eliminarCot(${c.id},'${esc(c.numero)}')" title="Eliminar cotización"><i data-lucide="trash-2" style="width:14px;height:14px"></i></button>
    </div></td>`:''}
  </tr>`).join('')}</tbody></table>`;
}
async function cambiarEstado(id,estado){
  const r=await api(`quotes?id=${id}`,{method:'PUT',body:JSON.stringify({estado})});
  if(!isErr(r)){const i=cots.findIndex(c=>c.id===id);if(i>=0)cots[i].estado=estado;actualizarContadores();toast('Estado actualizado','ok');}else toast(r.msg,'err');
}
async function eliminarCot(id,numero){
  if(!confirm(`¿Eliminar la cotización ${numero}?\nEsta acción no se puede deshacer.`))return;
  const r=await api(`quotes?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r.msg||'Error al eliminar','err');return;}
  cots=cots.filter(c=>c.id!==id);
  sTxt('s-cots',cots.length);
  actualizarContadores();
  renderCots(cots);renderRecientes();
  toast(`Cotización ${numero} eliminada`,'ok');
}
async function exportarPDFDirecto(id){
  const r=await api(`quotes?id=${id}`);
  if(isErr(r)){toast(r.msg||'Error al cargar cotización','err');return;}
  cotActual=r;
  await exportarPDF();
}
async function eliminarCotDesdeModal(){
  if(!cotActual)return;
  const {id,numero}=cotActual;
  closeModal('m-ver');
  await eliminarCot(id,numero);
}
async function verCot(id){
  openModal('m-ver');
  document.getElementById('ver-body').innerHTML='<div class="loading"><div class="spin"></div><p>Cargando\u2026</p></div>';
  const r=await api(`quotes?id=${id}`);
  if(isErr(r)){document.getElementById('ver-body').innerHTML=`<div class="empty"><p>${r.msg}</p></div>`;return;}
  cotActual=r;document.getElementById('ver-title').textContent=r.numero;
  document.getElementById('ver-body').innerHTML=cotDetailHTML(r);
  refreshIcons();
}
function cotDetailHTML(c){
  const items=c.items||[],fecha=new Date(c.creado_en).toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'});
  return`<div class="ver-datos" style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:20px">
    <div><div style="font-size:10px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:var(--t3);margin-bottom:8px">Datos del cliente</div>
      <div style="font-size:14px;font-weight:600;margin-bottom:4px">${esc(c.cliente_nombre||'Sin cliente')}</div>
      ${c.cliente_ruc?`<div style="color:var(--t3);font-size:12px">RUC/C.I.: ${esc(c.cliente_ruc)}</div>`:''}
      ${c.cliente_telefono?`<div style="color:var(--t3);font-size:12px">Tel: ${esc(c.cliente_telefono)}</div>`:''}
      ${c.cliente_email?`<div style="color:var(--t3);font-size:12px">${esc(c.cliente_email)}</div>`:''}
    </div>
    <div><div style="font-size:10px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;color:var(--t3);margin-bottom:8px">Cotizaci\u00f3n</div>
      <div style="font-size:14px;font-weight:600;font-family:'DM Mono',monospace;color:var(--acc)">${esc(c.numero)}</div>
      <div style="color:var(--t2);font-size:13px;margin-top:4px">${esc(c.titulo)}</div>
      <div style="color:var(--t3);font-size:12px;margin-top:4px">Fecha: ${fecha}</div>
      <div style="margin-top:8px"><span class="badge b-${esc(c.estado)}">${esc(c.estado)}</span></div>
    </div>
  </div>
  <div style="overflow-x:auto;margin-bottom:16px"><table class="tc-items"><thead><tr><th>#</th><th>Descripci\u00f3n</th><th>Cant.</th><th>Unidad</th><th>P. Unit.</th><th>IVA</th><th>Con IVA</th></tr></thead>
  <tbody>${items.map((it,i)=>`<tr><td class="ti-n" style="color:var(--t3);font-size:12px">${i+1}</td><td class="ti-des">${esc(it.descripcion||it.material_nombre||'\u2014')}</td>
    <td style="text-align:center;font-family:'DM Mono',monospace">${parseFloat(it.cantidad).toFixed(2)}</td>
    <td style="color:var(--t3)">${esc(it.unidad||it.material_unidad||'\u2014')}</td>
    <td class="ti-pre" style="font-family:'DM Mono',monospace">$${parseFloat(it.precio_unitario).toFixed(2)}</td>
    <td class="ti-iva" style="text-align:center;color:var(--t2)">${textoIvaItem(ivaPctItem(it,c))}</td>
    <td class="ti-tot" style="font-family:'DM Mono',monospace;font-weight:700">${valorConIvaHTML(filaConIva(parseFloat(it.subtotal)||0,ivaPctItem(it,c)))}</td></tr>`).join('')}</tbody></table></div>
  <div class="ver-tot" style="display:flex;justify-content:flex-end"><div style="min-width:240px">
    <div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--t2)"><span>Subtotal sin IVA</span><span style="font-family:'DM Mono',monospace">$${parseFloat(c.subtotal||0).toFixed(2)}</span></div>
    ${parseFloat(c.descuento_valor||0)>0?`<div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--ok)"><span>Descuento (${c.descuento_pct}%)</span><span>-$${parseFloat(c.descuento_valor).toFixed(2)}</span></div>`:''}
    <div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--t2)"><span>${textoIvaGuardada(c)}</span><span style="font-family:'DM Mono',monospace">$${parseFloat(c.iva_valor||0).toFixed(2)}</span></div>
    <div style="display:flex;justify-content:space-between;padding:10px 0 4px;border-top:1px solid var(--bd);margin-top:6px;font-size:17px;font-weight:700;color:var(--acc)"><span>TOTAL</span><span style="font-family:'DM Mono',monospace">$${parseFloat(c.total||0).toFixed(2)}</span></div>
  </div></div>
  ${c.notas?`<div style="margin-top:14px;padding:12px;background:var(--s2);border-radius:8px;font-size:12px;color:var(--t2)"><strong>Notas:</strong> ${esc(c.notas)}</div>`:''}`;
}

/* MATERIALES GESTIÓN */
function filtrarMats(){const q=sGet('bm'),cat=sGet('bm-cat');let l=mats;if(cat)l=l.filter(m=>String(m.categoria_id)===cat);if(q)l=l.filter(m=>match(`${m.nombre} ${m.codigo} ${m.categoria_nombre||''}`,q));renderMats(l);}
function renderMats(lista){
  const el=document.getElementById('tbl-mats');renderBarraCot();
  if(!lista.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="package" style="width:36px;height:36px"></i></div><p>Sin materiales que coincidan</p></div>';refreshIcons();return;}
  const adminCols=isAdmin?`<th>P. Costo</th><th>P. Venta</th><th>Margen</th><th>Stock</th>`:'';
  el.innerHTML=`<div class="mt-n">${lista.length} ${lista.length===1?'material':'materiales'}</div><table class="mat-tbl"><thead><tr><th>C\u00f3digo</th><th>Nombre</th><th>Categor\u00eda</th><th>Unidad</th>${adminCols}<th></th></tr></thead>
  <tbody>${lista.map(m=>{
    const margen=parseFloat(m.margen_ganancia||0).toFixed(1);
    const margenColor=parseFloat(margen)>=20?'var(--ok)':parseFloat(margen)>=10?'var(--acc)':'var(--err)';
    const adminTds=isAdmin?`
      <td class="mt-dato" data-l="Costo" style="font-family:'DM Mono',monospace;font-size:12px;color:var(--t2)">$${parseFloat(m.precio_costo||0).toFixed(2)}</td>
      <td class="mt-venta" style="font-family:'DM Mono',monospace;font-size:12px;font-weight:700;color:var(--acc)">$${parseFloat(m.precio_venta||0).toFixed(2)}</td>
      <td class="mt-dato" data-l="Margen"><span style="font-size:12px;font-weight:700;color:${margenColor}">${margen}%</span></td>
      <td class="mt-dato" data-l="Stock" style="font-family:'DM Mono',monospace;font-size:12px;color:var(--t3)">${m.stock||0}</td>`:'';
    return`<tr>
    <td class="mt-cod"><span style="font-family:'DM Mono',monospace;font-size:12px;color:var(--acc)">${esc(m.codigo)}</span></td>
    <td class="mt-nom" style="font-weight:500">${esc(m.nombre)}</td>
    <td class="mt-cat"><span style="font-size:12px;color:var(--t3)">${esc(m.categoria_nombre||'\u2014')}</span></td>
    <td class="mt-uni" style="color:var(--t3);font-size:12px">${esc(m.unidad)}</td>
    ${adminTds}
    <td class="mt-acc"><div style="display:flex;gap:5px;align-items:center;flex-wrap:nowrap">
      <span class="mt-cot" data-mat="${m.id}">${pasoCotHTML(m.id)}</span>
      <button type="button" class="btn btn-ok btn-sm mt-web" onclick="addItem(${m.id});ir('nueva-cot');irSubTab('cotizacion');toast('Agregado \u2713','ok')"><i data-lucide="plus" style="width:14px;height:14px"></i> Cot.</button>
      ${isAdmin?`<button type="button" class="btn btn-ghost btn-sm" onclick="editarMat(${m.id})" title="Editar" aria-label="Editar"><i data-lucide="pencil" style="width:14px;height:14px"></i></button>`:''}
      ${isAdmin?`<button type="button" class="btn btn-danger btn-sm" onclick="eliminarMat(${m.id})" title="Eliminar" aria-label="Eliminar"><i data-lucide="trash-2" style="width:14px;height:14px"></i></button>`:''}
    </div></td>
  </tr>`;}).join('')}</tbody></table>`;
  refreshIcons();
}
function abrirModalMat(mat=null){
  if(!isAdmin){toast('Solo administradores pueden crear o editar materiales','err');return;}
  poblarCats();sSet('mat-id',mat?.id||'');sSet('mat-codigo',mat?.codigo||'');sSet('mat-nombre',mat?.nombre||'');
  sSet('mat-desc',mat?.descripcion||'');sSet('mat-stock',mat?.stock||0);sSet('mat-costo',mat?.precio_costo||'');sSet('mat-venta',mat?.precio_venta||'');
  document.getElementById('mat-err').className='alert err';
  document.getElementById('m-mat-title').textContent=mat?'Editar material':'Nuevo material';
  if(mat)sSet('mat-cat',mat.categoria_id||'');
  document.getElementById('mat-unidad').innerHTML=opcionesUnidadHTML(mat?mat.unidad||'unidad':sGet('mat-unidad')||'metro');
  openModal('m-mat');
}
function editarMat(id){const m=mats.find(x=>x.id===id);if(m)abrirModalMat(m);}
async function guardarMat(){
  const id=sGet('mat-id');
  const body={codigo:sGet('mat-codigo').trim(),nombre:sGet('mat-nombre').trim(),descripcion:sGet('mat-desc').trim(),categoria_id:sGet('mat-cat')||null,unidad:sGet('mat-unidad'),precio_costo:parseFloat(sGet('mat-costo'))||0,precio_venta:parseFloat(sGet('mat-venta'))||0,stock:parseInt(sGet('mat-stock'))||0};
  const errEl=document.getElementById('mat-err');
  if(!body.codigo||!body.nombre||!body.precio_venta){errEl.textContent='C\u00f3digo, nombre y precio de venta son requeridos';errEl.classList.add('show');return;}
  errEl.classList.remove('show');setBL('btn-save-mat',true);
  const r=await api(id?`materials?id=${id}`:'materials',{method:id?'PUT':'POST',body:JSON.stringify(body)});
  setBL('btn-save-mat',false,'Guardar');
  if(isErr(r)){errEl.textContent=r.msg;errEl.classList.add('show');return;}
  if(id){const i=mats.findIndex(m=>m.id===parseInt(id));if(i>=0)mats[i]={...mats[i],...r,categoria_nombre:cats.find(c=>c.id==r.categoria_id)?.nombre};}
  else mats.push({...r,categoria_nombre:cats.find(c=>c.id==r.categoria_id)?.nombre});
  sTxt('s-mats',mats.length);closeModal('m-mat');filtrarMats();toast(id?'Material actualizado \u2713':'Material creado \u2713','ok');
}
async function eliminarMat(id){
  if(!isAdmin){toast('Solo administradores pueden eliminar','err');return;}
  if(!confirm('\u00bfEliminar este material?'))return;
  const r=await api(`materials?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r.msg,'err');return;}
  mats=mats.filter(m=>m.id!==id);sTxt('s-mats',mats.length);filtrarMats();toast('Material eliminado','ok');
}

/* CLIENTES */
function filtrarClis(){const q=sGet('bc');renderClis(q?clis.filter(c=>match(`${c.nombre} ${c.empresa||''} ${c.ruc_cedula||''} ${c.email||''}`,q)):clis);}
function inicial(nombre){return esc((nombre||'?').trim().charAt(0).toUpperCase());}
// Teléfono o correo: en el celular se toca para llamar o escribir
function enlaceHTML(tipo,valor){return valor?`<a class="tc-link" href="${tipo}:${esc(tipo==='tel'?valor.replace(/[^\d+]/g,''):valor.trim())}">${esc(valor)}</a>`:'\u2014';}
function renderClis(lista){
  const el=document.getElementById('tbl-clis');
  if(!lista.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="users" style="width:36px;height:36px"></i></div><p>Sin clientes</p></div>';refreshIcons();return;}
  el.innerHTML=`${contadorHTML(lista.length,'cliente','clientes')}<table class="tc tc-cli"><thead><tr><th>Nombre</th><th>Empresa</th><th>RUC/C\u00e9dula</th><th>Tel\u00e9fono</th><th>Email</th><th></th></tr></thead>
  <tbody>${lista.map(c=>`<tr>
    <td class="tc-tit" style="font-weight:500"><span class="tc-av">${inicial(c.nombre)}</span>${esc(c.nombre)}</td><td class="tc-sub" style="color:var(--t2)">${esc(c.empresa||'\u2014')}</td>
    <td class="tc-dato" data-l="RUC / Cédula" style="font-family:'DM Mono',monospace;font-size:12px;color:var(--t3)">${esc(c.ruc_cedula||'\u2014')}</td>
    <td class="tc-dato" data-l="Teléfono" style="color:var(--t3);font-size:13px">${enlaceHTML('tel',c.telefono)}</td>
    <td class="tc-dato" data-l="Correo" style="color:var(--t3);font-size:13px">${enlaceHTML('mailto',c.email)}</td>
    <td class="tc-acc"><div style="display:flex;gap:5px;align-items:center"><button type="button" class="btn btn-ghost btn-sm" onclick="editarCli(${c.id})" title="Editar"><i data-lucide="pencil" style="width:14px;height:14px"></i></button><button type="button" class="btn btn-danger btn-sm" onclick="eliminarCli(${c.id})" title="Eliminar"><i data-lucide="trash-2" style="width:14px;height:14px"></i></button></div></td>
  </tr>`).join('')}</tbody></table>`;
  refreshIcons();
}
function abrirModalCli(cli=null){
  sSet('cli-id',cli?.id||'');sSet('cli-nombre',cli?.nombre||'');sSet('cli-empresa',cli?.empresa||'');
  sSet('cli-ruc',cli?.ruc_cedula||'');sSet('cli-tel',cli?.telefono||'');sSet('cli-email',cli?.email||'');
  sSet('cli-dir',cli?.direccion||'');sSet('cli-notas',cli?.notas||'');
  document.getElementById('cli-err').className='alert err';
  document.getElementById('m-cli-title').textContent=cli?'Editar cliente':'Nuevo cliente';
  openModal('m-cli');
}
function editarCli(id){const c=clis.find(x=>x.id===id);if(c)abrirModalCli(c);}
async function guardarCli(){
  const id=sGet('cli-id');
  const body={nombre:sGet('cli-nombre').trim(),empresa:sGet('cli-empresa').trim(),ruc_cedula:sGet('cli-ruc').trim(),telefono:sGet('cli-tel').trim(),email:sGet('cli-email').trim(),direccion:sGet('cli-dir').trim(),notas:sGet('cli-notas').trim()};
  const errEl=document.getElementById('cli-err');
  if(!body.nombre){errEl.textContent='El nombre es requerido';errEl.classList.add('show');return;}
  errEl.classList.remove('show');setBL('btn-save-cli',true);
  const r=await api(id?`clients?id=${id}`:'clients',{method:id?'PUT':'POST',body:JSON.stringify(body)});
  setBL('btn-save-cli',false,'Guardar');
  if(isErr(r)){errEl.textContent=r.msg;errEl.classList.add('show');return;}
  if(id){const i=clis.findIndex(c=>c.id===parseInt(id));if(i>=0)clis[i]=r;}else clis.push(r);
  sTxt('s-clis',clis.length);closeModal('m-cli');filtrarClis();toast(id?'Cliente actualizado \u2713':'Cliente creado \u2713','ok');
}
async function eliminarCli(id){
  if(!confirm('\u00bfEliminar este cliente?'))return;
  const r=await api(`clients?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r.msg,'err');return;}
  clis=clis.filter(c=>c.id!==id);sTxt('s-clis',clis.length);filtrarClis();toast('Cliente eliminado','ok');
}

/* ═══════════ COTIZACION BUILDER ═══════════ */
function genNum(){const d=new Date();return`SEST-${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}-${Math.floor(Math.random()*9000)+1000}`;}

function abrirNuevaCot(matId=null){
  ir('nueva-cot');
  irSubTab('base-mat');
  if(cotEditandoId){
    // Hay una cotización guardada abierta: soltarla para no sobrescribirla
    if(_firmaCot()!==cotFirmaGuardada&&!confirm(`Tienes cambios sin guardar en ${sGet('nc-numero')}.\n¿Descartarlos y empezar una cotización nueva?`)){
      irSubTab('cotizacion');return;
    }
    limpiarCot(false);
  } else if(cotItems.length===0&&cotAdic.length===0)limpiarCot(false);
  if(matId){addItem(matId);irSubTab('cotizacion');}
}

// Contenido actual del formulario, para detectar cambios sin guardar
let cotFirmaGuardada='';
function _firmaCot(){
  return JSON.stringify([cotItems,cotAdic,...['nc-validez','nc-cliente','nc-ruc','nc-telefono','nc-email','nc-direccion','nc-descripcion','nc-descuento','nc-notas','nc-forma-pago','nc-cliente-id'].map(sGet)]);
}

function limpiarCot(mostrarAviso){
  cotItems=[];cotAdic=[];cotEditandoId=null;
  setIvaGlobal(true);
  sSet('nc-numero',genNum());sSet('nc-fecha',fechaLocalISO());
  sSet('nc-validez','30');sSet('nc-cliente','');sSet('nc-ruc','');sSet('nc-telefono','');
  sSet('nc-email','');sSet('nc-direccion','');sSet('nc-descripcion','');
  sSet('nc-descuento','0');sSet('nc-notas','');sSet('nc-bi','');
  sSet('nc-cliente-id','');
  const d=document.getElementById('nc-results-drop');if(d)d.style.display='none';
  // Reset button state
  ['btn-guardar-top','btn-guardar-cot'].forEach(id=>{
    const b=document.getElementById(id);if(!b)return;
    b.disabled=false;b.style.background='';
    const lbl=b.querySelector('.btn-lbl');
    if(lbl)lbl.textContent=id==='btn-guardar-cot'?'Guardar Cotizaci\u00f3n':'Guardar';
  });
  const eyebrow=document.querySelector('.nc-eyebrow');
  const title=document.querySelector('.nc-title');
  if(eyebrow)eyebrow.textContent='Crear cotizaci\u00f3n';
  if(title)title.innerHTML=`<i data-lucide="banknote" style="width:26px;height:26px;stroke-width:2;color:var(--acc)"></i> NUEVA COTIZACI\u00d3N`;
  renderItems();renderAdic();calcTotals();
  if(mostrarAviso)toast('Cotizaci\u00f3n limpiada: se quitaron \u00edtems, datos del cliente y totales.','info');
  refreshIcons();
}

/* Base de materiales */
function filtrarNcMats(){
  const q=sGet('nc-bm'),cat=sGet('nc-bm-cat');
  let l=mats;if(cat)l=l.filter(m=>String(m.categoria_id)===cat);if(q)l=l.filter(m=>match(`${m.nombre} ${m.codigo} ${m.categoria_nombre||''}`,q));
  renderNcMats(l);
}
function renderNcMats(lista){
  if(!lista){filtrarNcMats();return;}
  const el=document.getElementById('nc-tbl-mats');if(!el)return;
  if(!lista.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="package" style="width:36px;height:36px"></i></div><p>Sin resultados</p></div>';refreshIcons();return;}
  const q=sGet('nc-bm');
  const addedIds=new Set(cotItems.map(i=>i.material_id));
  const adminCols=isAdmin?`<th>P. Costo</th><th>Margen</th>`:'';
  el.innerHTML=`<div class="mt-n">${lista.length} ${lista.length===1?'material':'materiales'}</div><table class="mat-tbl"><thead><tr><th>C\u00f3digo</th><th>Nombre</th><th>Categor\u00eda</th><th>Unidad</th>${adminCols}<th>P. Venta</th><th></th></tr></thead>
  <tbody>${lista.map(m=>{
    const added=addedIds.has(m.id);
    const margen=parseFloat(m.margen_ganancia||0).toFixed(1);
    const margenColor=parseFloat(margen)>=20?'var(--ok)':parseFloat(margen)>=10?'var(--acc)':'var(--err)';
    const adminTds=isAdmin?`
      <td class="mt-dato" data-l="Costo" style="font-family:'DM Mono',monospace;font-size:12px;color:var(--t2)">$${parseFloat(m.precio_costo||0).toFixed(2)}</td>
      <td class="mt-dato" data-l="Margen"><span style="font-size:12px;font-weight:700;color:${margenColor}">${margen}%</span></td>`:'';
    return`<tr style="${added?'background:rgba(34,197,94,.06);':''}">
    <td class="mt-cod"><span style="font-family:'DM Mono',monospace;font-size:12px;color:var(--acc)">${esc(m.codigo)}</span></td>
    <td class="mt-nom" style="font-weight:500">${q?resaltar(m.nombre,q):esc(m.nombre)}${added?` <span class="mt-web" style="display:inline-flex;align-items:center;gap:3px;background:rgba(34,197,94,.15);border:1px solid rgba(34,197,94,.3);color:var(--ok);font-size:10px;font-weight:700;padding:1px 6px;border-radius:99px;vertical-align:middle;margin-left:4px"><i data-lucide="check" style="width:10px;height:10px;stroke-width:3"></i> EN COT.</span>`:''}</td>
    <td class="mt-cat"><span style="font-size:12px;color:var(--t3)">${esc(m.categoria_nombre||'\u2014')}</span></td>
    <td class="mt-uni" style="color:var(--t3);font-size:12px">${esc(m.unidad)}</td>
    ${adminTds}
    <td class="mt-venta" style="font-family:'DM Mono',monospace;font-weight:700;color:var(--acc)">$${parseFloat(m.precio_venta).toFixed(2)}</td>
    <td class="mt-acc"><span class="mt-cot">${pasoCotHTML(m.id)}</span>${added
      ?`<div class="mt-web" style="display:flex;gap:5px"><button type="button" class="btn btn-ok btn-sm" onclick="addItem(${m.id});toast('+1 unidad \u2713','ok')"><i data-lucide="plus" style="width:14px;height:14px"></i> +1</button><button type="button" class="btn btn-danger btn-sm" onclick="quitarItemPorMatId(${m.id});toast('Quitado','ok')" title="Quitar"><i data-lucide="x" style="width:13px;height:13px"></i></button></div>`
      :`<button type="button" class="btn btn-ok btn-sm mt-web" onclick="addItem(${m.id});toast('Agregado \u2713','ok')"><i data-lucide="plus" style="width:14px;height:14px"></i> Agregar</button>`
    }</td>
  </tr>`;}).join('')}</tbody></table>`;
  refreshIcons();
}

/* Items del catálogo */
function addItem(matId){
  const mat=mats.find(m=>m.id===matId);if(!mat)return;
  if(!sGet('nc-numero'))limpiarCot(false); // primera vez desde el catálogo: pone número y fecha
  const ex=cotItems.find(i=>i.material_id===mat.id);
  if(ex){ex.cantidad=Math.max(1,(parseInt(ex.cantidad,10)||1)+1);renderItems();calcTotals();renderNcMats();return;}
  cotItems.push({material_id:mat.id,descripcion:mat.nombre,cantidad:1,unidad:mat.unidad||'unidad',precio_unitario:parseFloat(mat.precio_venta)||0,iva_pct:ivaGlobalOn?15:0,tiene_iva:ivaGlobalOn});
  renderItems();calcTotals();renderNcMats();
}
function quitarItemPorMatId(matId){
  cotItems=cotItems.filter(i=>i.material_id!==matId);
  renderItems();calcTotals();renderNcMats();
}
// Celular: agregar desde el catálogo sin salir de él. Con el material ya en la cotización se vuelve − cantidad +
function pasoCotHTML(matId){
  const it=cotItems.find(i=>i.material_id===matId);
  if(!it)return`<button type="button" class="btn btn-ok" onclick="pasoCot(${matId},1)">+ Agregar a cotización</button>`;
  return`<span class="mt-paso"><button type="button" class="if-paso" aria-label="Quitar uno" onclick="pasoCot(${matId},-1)">−</button><b>${it.cantidad} en cotización</b><button type="button" class="if-paso" aria-label="Agregar uno" onclick="pasoCot(${matId},1)">+</button></span>`;
}
function pasoCot(matId,paso){
  const it=cotItems.find(i=>i.material_id===matId);
  if(paso>0)addItem(matId);
  else if(it&&it.cantidad>1){it.cantidad--;renderItems();calcTotals();renderNcMats();}
  else quitarItemPorMatId(matId);
  const celda=document.querySelector(`#tbl-mats [data-mat="${matId}"]`);
  if(celda)celda.innerHTML=pasoCotHTML(matId);
  renderBarraCot();
}
function renderBarraCot(){
  const el=document.getElementById('mat-barra');if(!el)return;
  const n=cotItems.length;
  el.hidden=!n;
  if(n)el.innerHTML=`<span><b>${n} ${n===1?'material':'materiales'}</b><small>${cotEditandoId?'Editando '+esc(sGet('nc-numero')):'Cotización nueva'}</small></span><button type="button" class="btn btn-primary" onclick="ir('nueva-cot');irSubTab('cotizacion')">Ver cotización</button>`;
}
function renderItems(){
  const cont=document.getElementById('nc-items-list');if(!cont)return;
  if(!cotItems.length){
    cont.innerHTML=`<div style="text-align:center;padding:20px;color:var(--t3);font-size:13px;background:var(--s2);border-radius:8px;border:1px dashed var(--bd2)">
      <div style="display:flex;justify-content:center;margin-bottom:8px;color:var(--t3)"><i data-lucide="shopping-cart" style="width:28px;height:28px"></i></div>
      Sin materiales \u2014 ve a <strong style="color:var(--acc);cursor:pointer" onclick="irSubTab('base-mat')">Base de Materiales</strong> y presiona <strong>+ Agregar</strong>
    </div>`;refreshIcons();return;
  }
  cont.innerHTML=cotItems.map((it,i)=>filaItemHTML('cotItems',it,i)).join('');
  refreshIcons();
}
// Fila de la cotización. En pantallas anchas es una tabla; en el celular, una tarjeta con etiquetas (ver .if en style.css)
function filaItemHTML(lista,it,i){
  const adic=lista==='cotAdic',fila=`'${lista}',${i}`;
  return`
    <div class="${adic?'adic-row':'item-row'}">
      <input class="item-inp item-desc" value="${esc(it.descripcion)}" placeholder="${adic?'Material o servicio adicional':'Descripción'}" aria-label="Descripción" onchange="${lista}[${i}].descripcion=this.value"/>
      <div class="if"><span class="if-l">Cantidad</span><div class="if-c">
        <button type="button" class="if-paso" aria-label="Quitar uno" onclick="pasoCantidad(${fila},-1,this)">−</button>
        <input class="item-inp num-plain item-cant" type="number" inputmode="numeric" value="${it.cantidad}" min="1" step="1" placeholder="Cant." aria-label="Cantidad" onchange="cambiarItem(${fila},'cantidad',this)"/>
        <button type="button" class="if-paso" aria-label="Agregar uno" onclick="pasoCantidad(${fila},1,this)">+</button>
      </div></div>
      <div class="if"><span class="if-l">Unidad</span><select class="item-inp item-uni" aria-label="Unidad" onchange="${lista}[${i}].unidad=this.value">
        ${opcionesUnidadHTML(it.unidad)}
      </select></div>
      <div class="if"><span class="if-l">Precio unitario ($)</span><input class="item-inp num-plain item-prec" type="number" inputmode="decimal" value="${it.precio_unitario}" min="0" step="0.01" placeholder="${adic?'0':'Precio'}" aria-label="Precio unitario" onchange="cambiarItem(${fila},'precio_unitario',this)"/></div>
      <div class="if"><span class="if-l">IVA</span><select class="item-inp iva-sel" title="IVA" aria-label="IVA" onchange="cambiarItem(${fila},'iva_pct',this)">
        ${opcionesIvaHTML(it)}
      </select></div>
      ${totalFilaHTML(it)}
      <button type="button" class="del-item" title="Quitar" aria-label="Quitar material" onclick="${lista}.splice(${i},1);${adic?'renderAdic':'renderItems'}();calcTotals()"><i data-lucide="x" style="width:15px;height:15px"></i></button>
    </div>`;
}
// Actualiza solo la fila tocada: volver a dibujar la lista haría perder el toque en el campo siguiente
function cambiarItem(lista,i,campo,el){
  const it=(lista==='cotAdic'?cotAdic:cotItems)[i];if(!it)return;
  if(campo==='cantidad')it.cantidad=Math.max(1,parseInt(el.value,10)||1);
  else if(campo==='precio_unitario')it.precio_unitario=Math.max(0,parseFloat(el.value)||0);
  else{it.iva_pct=parseFloat(el.value);it.tiene_iva=it.iva_pct>0;}
  el.value=it[campo];
  el.closest('.item-row,.adic-row').querySelector('.item-total').outerHTML=totalFilaHTML(it);
  calcTotals();
}
function pasoCantidad(lista,i,paso,btn){
  const inp=btn.parentElement.querySelector('.item-cant');
  inp.value=(parseInt(inp.value,10)||1)+paso;
  cambiarItem(lista,i,'cantidad',inp);
}

/* Items adicionales */
function agregarAdicional(){
  cotAdic.push({descripcion:'',cantidad:1,unidad:'unidad',precio_unitario:0,iva_pct:ivaGlobalOn?15:0,tiene_iva:ivaGlobalOn});
  renderAdic();calcTotals();
}
function renderAdic(){
  const cont=document.getElementById('nc-adic-list');if(!cont)return;
  cont.innerHTML=cotAdic.map((it,i)=>filaItemHTML('cotAdic',it,i)).join('');
  refreshIcons();
}

/* Buscador rápido dentro del tab cotización */
let biT;
function buscarNcItems(){
  clearTimeout(biT);
  const q=sGet('nc-bi'),drop=document.getElementById('nc-results-drop');
  if(!q){drop.style.display='none';return;}
  biT=setTimeout(()=>{
    const res=mats.filter(m=>match(`${m.nombre} ${m.codigo} ${m.categoria_nombre||''}`,q)).slice(0,10);
    if(!res.length){drop.innerHTML=`<div style="padding:12px 14px;color:var(--t3);font-size:13px">Sin resultados para "${q}"</div>`;drop.style.display='block';return;}
    drop.innerHTML=res.map(m=>`<div class="ri" onclick="addItem(${m.id});sSet('nc-bi','');document.getElementById('nc-results-drop').style.display='none';toast('Agregado \u2713','ok')">
      <div><div class="ri-name">${resaltar(m.nombre,q)}</div><div class="ri-meta">${esc(m.codigo)} \u00b7 ${esc(m.unidad)} \u00b7 ${esc(m.categoria_nombre||'Sin cat.')}</div></div>
      <div class="ri-price">$${parseFloat(m.precio_venta).toFixed(2)}</div>
    </div>`).join('');
    drop.style.display='block';
  },120);
}

/* IVA Global Toggle */
let ivaGlobalOn=true;
function setIvaGlobal(on){
  ivaGlobalOn=on;
  const dot=document.getElementById('iva-toggle-dot');
  const knob=document.getElementById('iva-toggle-knob');
  const lbl=document.getElementById('iva-toggle-lbl');
  if(dot)dot.style.background=ivaGlobalOn?'var(--acc)':'var(--s4)';
  if(knob)knob.style.left=ivaGlobalOn?'14px':'2px';
  if(lbl){lbl.textContent=ivaGlobalOn?'IVA 15%':'Sin IVA';lbl.style.color=ivaGlobalOn?'var(--acc)':'var(--t3)';}
}
function toggleIvaGlobal(){
  setIvaGlobal(!ivaGlobalOn);
  const pct=ivaGlobalOn?15:0;
  cotItems.forEach(i=>{i.iva_pct=pct;i.tiene_iva=ivaGlobalOn;});
  cotAdic.forEach(i=>{i.iva_pct=pct;i.tiene_iva=ivaGlobalOn;});
  renderItems();renderAdic();calcTotals();
  toast(ivaGlobalOn?'IVA 15% aplicado a todos los \u00edtems':'IVA quitado de todos los \u00edtems','info');
}

/* Búsqueda de cliente registrado en cotización */
let cliDropT;
function buscarClienteNc(){
  clearTimeout(cliDropT);
  const q=sGet('nc-cli-buscar').trim();
  const drop=document.getElementById('nc-cli-drop');
  if(!q){drop.style.display='none';return;}
  cliDropT=setTimeout(()=>{
    const res=clis.filter(c=>match(`${c.nombre} ${c.empresa||''} ${c.ruc_cedula||''} ${c.email||''}`,q)).slice(0,8);
    if(!res.length){drop.innerHTML=`<div style="padding:12px 14px;color:var(--t3);font-size:13px">Sin resultados</div>`;drop.style.display='block';return;}
    drop.innerHTML=res.map(c=>`<div style="padding:10px 14px;cursor:pointer;border-bottom:1px solid var(--bd);transition:background .1s" onmouseover="this.style.background='var(--s3)'" onmouseout="this.style.background=''" onclick="seleccionarClienteNc(${c.id})">
      <div style="font-size:13px;font-weight:600;color:var(--t1)">${esc(c.nombre)}${c.empresa?` <span style="font-weight:400;color:var(--t3);font-size:12px">/ ${esc(c.empresa)}</span>`:''}${c._compartido?` <span style="font-size:10px;background:rgba(200,160,0,.18);color:var(--acc);border-radius:4px;padding:1px 5px;vertical-align:middle">compartido</span>`:''}</div>
      ${c.ruc_cedula?`<div style="font-size:11px;color:var(--t3)">RUC: ${esc(c.ruc_cedula)}${c.telefono?` · ${esc(c.telefono)}`:''}</div>`:''}
      ${c._compartidoPor?`<div style="font-size:10px;color:var(--t3)">Por: ${esc(c._compartidoPor)}</div>`:''}
    </div>`).join('');
    drop.style.display='block';
  },120);
}
function seleccionarClienteNc(id){
  const c=clis.find(x=>x.id===id);if(!c)return;
  sSet('nc-cliente-id',c.id);
  sSet('nc-cliente',c.nombre+(c.empresa?` / ${c.empresa}`:''));
  sSet('nc-ruc',c.ruc_cedula||'');
  sSet('nc-telefono',c.telefono||'');
  sSet('nc-email',c.email||'');
  sSet('nc-direccion',c.direccion||'');
  sSet('nc-cli-buscar','');
  document.getElementById('nc-cli-drop').style.display='none';
  toast(`Cliente "${c.nombre}" seleccionado \u2713`,'ok');
}
function limpiarClienteNc(){
  sSet('nc-cliente','');sSet('nc-ruc','');sSet('nc-telefono','');sSet('nc-email','');sSet('nc-direccion','');sSet('nc-cli-buscar','');sSet('nc-cliente-id','');
  document.getElementById('nc-cli-drop').style.display='none';
}
document.addEventListener('click',e=>{
  const drop=document.getElementById('nc-cli-drop');
  if(drop&&!drop.contains(e.target)&&e.target.id!=='nc-cli-buscar')drop.style.display='none';
});

/* Editar cotización guardada — carga todos los datos al builder */
let cotEditandoId=null;
async function prepEditarCot(id){
  const r=await api(`quotes?id=${id}`);
  if(isErr(r)){toast(r.msg,'err');return;}
  limpiarCot(false);
  cotEditandoId=id; // después de limpiarCot, que lo pone en null
  sSet('nc-numero',r.numero);
  sSet('nc-fecha',fechaLocalISO(r.creado_en));
  sSet('nc-validez',r.validez_dias||30);
  sSet('nc-cliente-id',r.cliente_id||'');
  sSet('nc-cliente',r.cliente_nombre?r.cliente_nombre+(r.cliente_empresa?` / ${r.cliente_empresa}`:''):r.titulo||'');
  sSet('nc-ruc',r.cliente_ruc||'');
  sSet('nc-telefono',r.cliente_telefono||'');
  sSet('nc-email',r.cliente_email||'');
  sSet('nc-direccion',r.cliente_direccion||'');
  // Extraer forma de pago y notas de notas guardadas
  const notasRaw=r.notas||'';
  const fpl=notasRaw.split('\n').find(l=>l.startsWith('Forma de pago:'));
  if(fpl){const fpv=fpl.replace('Forma de pago:','').trim();const sel=document.getElementById('nc-forma-pago');if(sel){[...sel.options].forEach(o=>{if(o.value===fpv)o.selected=true;});}}
  sSet('nc-notas',notasRaw.split('\n').filter(l=>!l.startsWith('Forma de pago:')).join('\n').trim());
  sSet('nc-descripcion',r.descripcion||'');
  sSet('nc-descuento',r.descuento_pct||0);
  setIvaGlobal(!(r.items||[]).length||r.items.some(it=>ivaPctItem(it,r)>0));
  cotItems=(r.items||[]).map(it=>({material_id:it.material_id||null,descripcion:it.descripcion||it.material_nombre||'',cantidad:parseFloat(it.cantidad)||1,unidad:it.unidad||it.material_unidad||'unidad',precio_unitario:parseFloat(it.precio_unitario)||0,iva_pct:ivaPctItem(it,r),tiene_iva:ivaPctItem(it,r)>0}));
  cotAdic=[];
  renderItems();renderAdic();calcTotals();
  cotFirmaGuardada=_firmaCot();
  ir('nueva-cot');irSubTab('cotizacion');
  // Update header title to indicate editing
  const eyebrow=document.querySelector('.nc-eyebrow');
  const title=document.querySelector('.nc-title');
  if(eyebrow)eyebrow.textContent=`Editando cotizaci\u00f3n`;
  if(title)title.innerHTML=`<i data-lucide="pencil" style="width:26px;height:26px;stroke-width:2;color:var(--acc)"></i> ${esc(r.numero)}`;
  refreshIcons();
  toast(`Editando ${r.numero} \u2014 guarda para actualizar`,'info');
}
function prepEditarCotDesdeModal(){
  if(!cotActual)return;
  closeModal('m-ver');
  prepEditarCot(cotActual.id);
}

/* Totales */
function calcTotals(){
  const desc=parseFloat(sGet('nc-descuento'))||0;
  const todos=[...cotItems,...cotAdic];
  const{sub,dv,net,ivaVal,total}=totalesCot(todos,desc);
  sTxt('nc-t-sub',`$${sub.toFixed(2)}`);sTxt('nc-t-desc',`-$${dv.toFixed(2)}`);
  sTxt('nc-t-iva',`$${ivaVal.toFixed(2)}`);sTxt('nc-t-total',`$${total.toFixed(2)}`);
  const dl=document.getElementById('nc-t-desc-lbl');if(dl)dl.textContent=`Descuento (${desc}%)`;
  const il=document.getElementById('nc-t-iva-lbl');if(il)il.textContent=textoResumenIva(todos,desc,ivaVal,net);
}

/* Vista previa */
function generarVP(){
  const cont=document.getElementById('nc-preview-content');if(!cont)return;
  const todos=[...cotItems,...cotAdic];
  if(!todos.length){cont.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="eye" style="width:36px;height:36px"></i></div><p>Agrega materiales para ver la vista previa</p></div>';refreshIcons();return;}
  const num=sGet('nc-numero')||genNum();
  const fecha=sGet('nc-fecha')||new Date().toISOString().split('T')[0];
  const validez=sGet('nc-validez')||'30';
  const cliente=sGet('nc-cliente')||'Sin cliente';
  const ruc=sGet('nc-ruc'),tel=sGet('nc-telefono'),eml=sGet('nc-email'),dir=sGet('nc-direccion');
  const desc_txt=sGet('nc-descripcion');
  const descPct=parseFloat(sGet('nc-descuento'))||0;
  const notas=sGet('nc-notas'),forma=sGet('nc-forma-pago');
  const sub=todos.reduce((s,i)=>s+i.cantidad*i.precio_unitario,0);
  const dv=sub*(descPct/100);
  const net=sub-dv;
  const ivaVal=ivaValorDesdeLineas(todos,descPct);
  const total=sub-dv+ivaVal;
  const ivaLbl=textoResumenIva(todos,descPct,ivaVal,net);
  const fechaFmt=new Date(fecha+'T00:00:00').toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'});
  cont.innerHTML=`
    <div style="background:var(--s1);border:1px solid var(--bd);border-radius:var(--rl);padding:24px;margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:22px;flex-wrap:wrap;gap:14px">
        <div style="display:flex;align-items:center;gap:14px">
          <img src="logo.jpg" alt="SEST" style="width:60px;height:60px;border-radius:10px;object-fit:cover;box-shadow:var(--acc-g)"/>
          <div>
            <div style="font-size:12px;color:var(--t3);text-transform:uppercase;letter-spacing:2px">Servicios El\u00e9ctricos y Seguridad Tapia</div>
            <div style="font-size:11px;color:var(--t3);margin-top:2px">${escPdf((()=>{const n=usuario?.nombre||'';const a=usuario?.apellido||'';return a?`${n} ${a}`:n;})())}</div>
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:22px;font-weight:800;color:var(--t1)">COTIZACI\u00d3N</div>
          <div style="font-family:'DM Mono',monospace;color:var(--acc);font-size:14px;font-weight:700">${esc(num)}</div>
          <div style="color:var(--t3);font-size:12px;margin-top:3px">${fechaFmt} &middot; V\u00e1lida ${esc(validez)} d\u00edas</div>
        </div>
      </div>
      <div style="border-top:2px solid var(--acc);margin-bottom:18px"></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:18px">
        <div>
          <div style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:var(--t3);margin-bottom:8px">ELABORADO POR</div>
          <div style="font-weight:600;font-size:14px">SEST</div>
          <div style="color:var(--t2);font-size:12.5px">Servicios El\u00e9ctricos y Seguridad Tapia</div>
        </div>
        <div>
          <div style="font-size:10px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:var(--t3);margin-bottom:8px">CLIENTE</div>
          <div style="font-weight:600;font-size:14px">${esc(cliente)}</div>
          ${ruc?`<div style="color:var(--t2);font-size:12px">RUC/C.I.: ${esc(ruc)}</div>`:''}
          ${tel?`<div style="color:var(--t2);font-size:12px">Tel: ${esc(tel)}</div>`:''}
          ${eml?`<div style="color:var(--t2);font-size:12px">${esc(eml)}</div>`:''}
          ${dir?`<div style="color:var(--t2);font-size:12px">${esc(dir)}</div>`:''}
        </div>
      </div>
      ${desc_txt?`<div style="margin-bottom:16px;padding:10px 14px;background:var(--s2);border-radius:8px;border-left:3px solid var(--acc);font-size:13px;color:var(--t2)">${esc(desc_txt)}</div>`:''}
      <div style="overflow-x:auto;margin-bottom:18px">
        <table><thead><tr><th>#</th><th>Descripci\u00f3n</th><th>Cant.</th><th>Unidad</th><th>P. Unit.</th><th style="text-align:center">IVA</th><th style="text-align:right">Subtotal</th></tr></thead>
        <tbody>${todos.map((it,i)=>{const ivp=normalizarIvaPct(it);return`<tr>
          <td style="color:var(--t3);font-size:12px">${i+1}</td>
          <td style="font-weight:500">${esc(it.descripcion||'\u2014')}</td>
          <td style="text-align:center;font-family:'DM Mono',monospace">${it.cantidad}</td>
          <td style="color:var(--t3)">${esc(it.unidad)}</td>
          <td style="font-family:'DM Mono',monospace">$${it.precio_unitario.toFixed(2)}</td>
          <td style="text-align:center;font-size:11px;font-weight:600;color:var(--t2)">${ivp<=0?'No':ivp+'%'}</td>
          <td style="font-family:'DM Mono',monospace;font-weight:700;text-align:right">$${(it.cantidad*it.precio_unitario).toFixed(2)}</td>
        </tr>`;}).join('')}</tbody></table>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-bottom:18px">
        <div style="min-width:260px">
          <div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--t2);font-size:13.5px"><span>Subtotal sin IVA</span><span style="font-family:'DM Mono',monospace">$${sub.toFixed(2)}</span></div>
          ${dv>0?`<div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--ok);font-size:13.5px"><span>Descuento (${descPct}%)</span><span>-$${dv.toFixed(2)}</span></div>`:''}
          <div style="display:flex;justify-content:space-between;padding:4px 0;color:var(--t2);font-size:13.5px"><span>${ivaLbl}</span><span style="font-family:'DM Mono',monospace">$${ivaVal.toFixed(2)}</span></div>
          <div style="display:flex;justify-content:space-between;padding:12px 0 4px;border-top:2px solid rgba(245,200,0,.3);margin-top:6px;font-size:18px;font-weight:800;color:var(--acc)">
            <span>TOTAL</span><span style="font-family:'DM Mono',monospace">$${total.toFixed(2)}</span>
          </div>
        </div>
      </div>
      ${forma?`<div style="font-size:13px;color:var(--t2);margin-bottom:10px"><strong style="color:var(--t1)">Forma de pago:</strong> ${esc(forma)}</div>`:''}
      ${notas?`<div style="padding:12px 14px;background:var(--s2);border-radius:8px;font-size:13px;color:var(--t2)"><strong style="color:var(--t1)">Notas y condiciones:</strong><br/>${esc(notas)}</div>`:''}
    </div>`;
  refreshIcons();
}

/* Guardar cotización */
function tituloCot(){return sGet('nc-cliente').trim()||sGet('nc-descripcion').trim().slice(0,80)||'Nueva cotizaci\u00f3n';}
function notasCot(){return[sGet('nc-forma-pago')?`Forma de pago: ${sGet('nc-forma-pago')}`:'',sGet('nc-notas').trim()].filter(Boolean).join('\n');}
async function guardarCot(){
  const todos=[...cotItems.map(i=>({...i})),...cotAdic.map(i=>({...i,material_id:null}))];
  if(!todos.length){toast('Agrega al menos un material','err');return;}
  const titulo=tituloCot(),notas=notasCot();
  const descPct=parseFloat(sGet('nc-descuento'))||0;
  const ivaPct=totalesCot(todos,descPct).ivaPct;
  const clienteIdRaw=sGet('nc-cliente-id');
  const clienteId=clienteIdRaw?parseInt(clienteIdRaw):null;
  const body={titulo,descripcion:sGet('nc-descripcion').trim(),notas,descuento_pct:descPct,iva_pct:ivaPct,validez_dias:parseInt(sGet('nc-validez'))||30,items:todos,cliente_id:clienteId};
  const firmaEnviada=_firmaCot();
  ['btn-guardar-top','btn-guardar-cot'].forEach(id=>setBL(id,true));
  let r;
  if(cotEditandoId){
    r=await api(`quotes?id=${cotEditandoId}`,{method:'PUT',body:JSON.stringify({...body,_fullEdit:true})});
  } else {
    r=await api('quotes',{method:'POST',body:JSON.stringify(body)});
  }
  setBL('btn-guardar-top',false,'Guardar');
  setBL('btn-guardar-cot',false,'Guardar Cotizaci\u00f3n');
  if(isErr(r)){toast(r.msg,'err');return;}
  cotFirmaGuardada=firmaEnviada;
  if(cotEditandoId){
    const i=cots.findIndex(c=>c.id===cotEditandoId);
    if(i>=0)cots[i]={...cots[i],...r,cliente_nombre:titulo};
    toast(`Cotizaci\u00f3n ${r.numero||sGet('nc-numero')} actualizada \u2713`,'ok');
    // Keep editing same quote — show updated state
    _marcarCotGuardada(r.numero||sGet('nc-numero'));
  } else {
    // NEW save: lock in as editing this quote to prevent re-creation
    cotEditandoId=r.id;
    cots.unshift({...r,cliente_nombre:titulo});
    sTxt('s-cots',cots.length);
    toast(`Cotizaci\u00f3n ${r.numero} guardada \u2713 — puedes seguir editando y actualizar`,'ok');
    _marcarCotGuardada(r.numero);
    const eyebrow=document.querySelector('.nc-eyebrow');
    const title=document.querySelector('.nc-title');
    if(eyebrow)eyebrow.textContent='Editando cotizaci\u00f3n';
    if(title)title.innerHTML=`<i data-lucide="pencil" style="width:26px;height:26px;stroke-width:2;color:var(--acc)"></i> ${esc(r.numero)}`;
    refreshIcons();
  }
  actualizarContadores();
  renderRecientes();
}
function _marcarCotGuardada(numero){
  ['btn-guardar-top','btn-guardar-cot'].forEach(id=>{
    const b=document.getElementById(id);if(!b)return;
    const lbl=b.querySelector('.btn-lbl');
    const txt=`\u2713 Actualizar ${numero}`;
    if(lbl)lbl.textContent=txt;else b.textContent=txt;
  });
}

function esperarImagenesEn(root){
  if(!root)return Promise.resolve();
  const imgs=[...root.querySelectorAll('img')];
  return Promise.all(imgs.map(img=>{
    if(img.complete&&img.naturalHeight>0)return Promise.resolve();
    return new Promise(res=>{
      img.addEventListener('load',res,{once:true});
      img.addEventListener('error',res,{once:true});
    });
  }));
}
function delayPdf(ms){return new Promise(r=>setTimeout(r,ms));}

/** El formulario con la misma forma que una cotización guardada, para que ambas usen el mismo PDF. */
function cotDesdeFormulario(){
  const todos=[...cotItems,...cotAdic];
  const descPct=parseFloat(sGet('nc-descuento'))||0;
  const t=totalesCot(todos,descPct);
  let cliente=sGet('nc-cliente').trim();
  // Al elegir un cliente registrado el campo muestra "nombre / empresa"; la guardada usa solo el nombre
  const reg=clis.find(c=>String(c.id)===sGet('nc-cliente-id'));
  if(reg&&reg.empresa&&cliente===`${reg.nombre} / ${reg.empresa}`)cliente=reg.nombre;
  return{
    numero:sGet('nc-numero')||genNum(),
    creado_en:(sGet('nc-fecha')||fechaLocalISO())+'T00:00:00',
    validez_dias:sGet('nc-validez'),
    titulo:tituloCot(),descripcion:sGet('nc-descripcion'),notas:notasCot(),
    cliente_nombre:cliente,cliente_ruc:sGet('nc-ruc'),cliente_telefono:sGet('nc-telefono'),
    cliente_email:sGet('nc-email'),cliente_direccion:sGet('nc-direccion'),
    items:todos.map(i=>({...i,subtotal:round2(round2(i.cantidad)*round2(i.precio_unitario))})),
    subtotal:t.sub,descuento_pct:descPct,descuento_valor:t.dv,iva_pct:t.ivaPct,iva_valor:t.ivaVal,total:t.total
  };
}
function construirModeloPdfGuardada(c){
  const items=(c.items||[]).map(it=>({
    desc:it.descripcion||it.material_nombre||'',
    cant:parseFloat(it.cantidad)||0,
    unidad:it.unidad||it.material_unidad||'\u2014',
    pUnit:parseFloat(it.precio_unitario)||0,
    ivaPct:ivaPctItem(it,c),
    sub:parseFloat(it.subtotal)||0
  }));
  const fechaFmt=new Date(c.creado_en).toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'});
  return{
    numero:c.numero||'',fechaFmt,
    validez:parseInt(c.validez_dias,10)||30,
    elaborador:(()=>{const n=usuario?.nombre||'';const a=usuario?.apellido||'';return a?`${n} ${a}`:(n||c.usuario_nombre||'');})(),
    ingenieroRuc: usuario?.cedula || '',
    empresa: datosEmpresaPdf(),
    cliente:{
      nombre:c.cliente_nombre||'Sin cliente',
      empresa:(c.cliente_empresa||'').trim(),
      ruc:(c.cliente_ruc||'').trim(),
      tel:(c.cliente_telefono||'').trim(),
      email:(c.cliente_email||'').trim(),
      dir:(c.cliente_direccion||'').trim()
    },
    descripcionTrabajo:(c.descripcion||c.titulo||'').trim(),
    items,
    subtotal:parseFloat(c.subtotal)||0,
    descuentoPct:parseFloat(c.descuento_pct)||0,
    descuentoValor:parseFloat(c.descuento_valor)||0,
    ivaValor:parseFloat(c.iva_valor)||0,
    ivaSumarioText:textoIvaGuardada(c),
    total:parseFloat(c.total)||0,
    formaPago:'',
    notas:(c.notas||'').trim()
  };
}

/**
 * HTML solo para PDF: fondo blanco, tipografía clara, tabla tipo factura.
 * No depende del tema oscuro del dashboard (.pdf-doc-prof aísla estilos).
 */
function htmlDocumentoCotizacionPdfProfesional(m){
  const ivaTxt=it=>{
    if(it.ivaPct!=null&&it.ivaPct!==''){
      const p=Number(it.ivaPct);
      if(!isFinite(p))return '\u2014';
      return p<=0?'No':p+'%';
    }
    if(it.ivaSi===true)return '15%';
    if(it.ivaSi===false)return 'No';
    return '\u2014';
  };
  const filas=m.items.map((it,i)=>`
    <tr class="pdf-prof-tr">
      <td class="pdf-prof-td pdf-prof-td-c">${i+1}</td>
      <td class="pdf-prof-td pdf-prof-td-desc">${escPdf(it.desc||'\u2014')}</td>
      <td class="pdf-prof-td pdf-prof-td-c pdf-prof-mono">${escPdf(String(it.cant))}</td>
      <td class="pdf-prof-td">${escPdf(it.unidad)}</td>
      <td class="pdf-prof-td pdf-prof-td-r pdf-prof-mono">$${Number(it.pUnit).toFixed(2)}</td>
      <td class="pdf-prof-td pdf-prof-td-c pdf-prof-td-iva">${ivaTxt(it)}</td>
      <td class="pdf-prof-td pdf-prof-td-r pdf-prof-mono pdf-prof-td-strong">$${Number(it.sub).toFixed(2)}</td>
    </tr>`).join('');
  const filaDesc=m.descuentoValor>0.009?`
    <div class="pdf-prof-sum-row"><span>Descuento (${Number(m.descuentoPct).toFixed(0)}%)</span><span class="pdf-prof-mono pdf-prof-sum-ok">-$${Number(m.descuentoValor).toFixed(2)}</span></div>`:'';
  const bloqueDesc=m.descripcionTrabajo?`
    <div class="pdf-prof-desc-box">
      <div class="pdf-prof-desc-lbl">Descripci\u00f3n del trabajo</div>
      <div class="pdf-prof-desc-txt">${escPdfBr(m.descripcionTrabajo)}</div>
    </div>`:'';
  const bloqueForma=m.formaPago?`
    <div class="pdf-prof-foot-block"><strong>Forma de pago:</strong> ${escPdf(m.formaPago)}</div>`:'';
  const bloqueNotas=m.notas?`
    <div class="pdf-prof-foot-block pdf-prof-notas"><strong>Notas y condiciones</strong><div class="pdf-prof-notas-body">${escPdfBr(m.notas)}</div></div>`:'';
  const cliEmp=m.cliente.empresa?`<div class="pdf-prof-cli-line">${escPdf(m.cliente.empresa)}</div>`:'';
  const cliRuc=m.cliente.ruc?`<div class="pdf-prof-cli-line">RUC / C.I.: ${escPdf(m.cliente.ruc)}</div>`:'';
  const cliTel=m.cliente.tel?`<div class="pdf-prof-cli-line">Tel: ${escPdf(m.cliente.tel)}</div>`:'';
  const cliEm=m.cliente.email?`<div class="pdf-prof-cli-line">${escPdf(m.cliente.email)}</div>`:'';
  const cliDir=m.cliente.dir?`<div class="pdf-prof-cli-line">${escPdf(m.cliente.dir)}</div>`:'';
  return`<div class="pdf-doc-prof">
<style type="text/css">
.pdf-doc-prof{font-family:'DM Sans','Segoe UI',system-ui,-apple-system,sans-serif;font-size:13px;line-height:1.5;color:#0a0a0a;background:#fff;width:100%;max-width:720px;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:geometricPrecision;}
.pdf-doc-prof *{box-sizing:border-box;}
.pdf-prof-top{display:grid;grid-template-columns:88px 1fr minmax(200px,240px);gap:20px 24px;align-items:start;padding-bottom:22px;border-bottom:3px solid #d4a017;margin-bottom:22px;}
.pdf-prof-logo{width:88px;height:88px;border-radius:10px;object-fit:cover;object-position:center;display:block;border:1px solid #d1d5db;image-rendering:auto;-ms-interpolation-mode:bicubic;}
.pdf-prof-co-name{font-size:11px;font-weight:700;letter-spacing:.12em;color:#1e293b;text-transform:uppercase;margin-bottom:6px;}
.pdf-prof-co-brand{font-size:20px;font-weight:800;color:#000000;letter-spacing:-.02em;line-height:1.15;}
.pdf-prof-co-sub{font-size:12px;color:#1e293b;margin-top:6px;line-height:1.45;font-weight:500;}
.pdf-prof-co-elab{font-size:12px;color:#1e293b;margin-top:10px;font-weight:500;}
.pdf-prof-co-elab strong{font-weight:700;color:#000000;font-size:12.5px;}
.pdf-prof-meta{text-align:right;}
.pdf-prof-meta-tit{font-size:11px;font-weight:700;letter-spacing:.2em;color:#475569;text-transform:uppercase;margin-bottom:6px;}
.pdf-prof-meta-num{font-size:22px;font-weight:800;color:#b8860b;letter-spacing:-.02em;font-family:'DM Mono',ui-monospace,monospace;}
.pdf-prof-meta-fch{font-size:12px;color:#1e293b;margin-top:6px;font-weight:500;}
.pdf-prof-two{display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-bottom:20px;}
.pdf-prof-lbl{font-size:10px;font-weight:700;letter-spacing:.14em;color:#475569;text-transform:uppercase;margin-bottom:8px;}
.pdf-prof-cli-name{font-size:15px;font-weight:700;color:#000000;}
.pdf-prof-cli-line{font-size:12px;color:#0f172a;margin-top:4px;font-weight:500;}
.pdf-prof-desc-box{margin:0 0 20px;padding:14px 16px;background:#f1f5f9;border-left:4px solid #d4a017;border-radius:0 8px 8px 0;}
.pdf-prof-desc-lbl{font-size:10px;font-weight:700;letter-spacing:.1em;color:#334155;text-transform:uppercase;margin-bottom:6px;}
.pdf-prof-desc-txt{font-size:13px;color:#0a0a0a;font-weight:500;line-height:1.5;}
.pdf-prof-table-wrap{width:100%;overflow:visible;margin-bottom:22px;}
.pdf-prof-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12.5px;border:1px solid #94a3b8;}
.pdf-prof-th{font-size:9px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;text-align:left;color:#0a0a0a;background:#e2e8f0;padding:10px 8px;border:1px solid #94a3b8;vertical-align:bottom;}
.pdf-prof-th-c{text-align:center;}
.pdf-prof-th-r{text-align:right;}
.pdf-prof-td{padding:9px 8px;border:1px solid #cbd5e1;vertical-align:top;word-wrap:break-word;overflow-wrap:break-word;color:#0f172a;font-weight:500;}
.pdf-prof-td-c{text-align:center;}
.pdf-prof-td-r{text-align:right;}
.pdf-prof-td-desc{font-weight:600;color:#000000; }
.pdf-prof-td-iva{font-size:11.5px;color:#0f172a;font-weight:600;}
.pdf-prof-td-strong{font-weight:700;color:#000000;}
.pdf-prof-mono{font-family:'DM Mono',ui-monospace,monospace;font-variant-numeric:tabular-nums;}
.pdf-prof-tr:nth-child(even) .pdf-prof-td{background:#f8fafc;}
.pdf-prof-sums{max-width:320px;margin-left:auto;margin-bottom:20px;}
.pdf-prof-sum-row{display:flex;justify-content:space-between;align-items:baseline;padding:5px 0;font-size:13px;color:#0f172a;gap:24px;font-weight:600;}
.pdf-prof-sum-ok{color:#0f6f2e;}
.pdf-prof-total-row{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;padding-top:14px;border-top:3px solid #d4a017;font-size:20px;font-weight:800;color:#b8860b;letter-spacing:-.02em;}
.pdf-prof-total-row span:last-child{font-family:'DM Mono',ui-monospace,monospace;font-size:22px;}
.pdf-prof-foot-block{font-size:12.5px;color:#1e293b;margin-bottom:14px;line-height:1.55;font-weight:500;}
.pdf-prof-foot-block strong{color:#000000;font-weight:700;}
.pdf-prof-notas{padding:12px 14px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;}
.pdf-prof-notas-body{margin-top:8px;color:#0f172a;font-size:12px;font-weight:500;line-height:1.5;}
.pdf-prof-footer{margin-top:28px;padding-top:16px;border-top:1px solid #cbd5e1;text-align:center;font-size:10px;color:#475569;font-weight:500;}
</style>
  <div class="pdf-prof-top">
    <img class="pdf-prof-logo" src="logo.jpg" alt="SEST" width="88" height="88" decoding="sync"/>
    <div>
      <div class="pdf-prof-co-name">Servicios El\u00e9ctricos y Seguridad Tapia</div>
      <div class="pdf-prof-co-brand">SEST</div>
      <div class="pdf-prof-co-sub">Cotizaci\u00f3n formal para su proyecto. Valide plazos y especificaciones t\u00e9cnicas con nuestro equipo.</div>
      <div class="pdf-prof-co-elab">Documento elaborado por: <strong>${escPdf(m.elaborador)||'\u2014'}</strong></div>
    </div>
    <div class="pdf-prof-meta">
      <div class="pdf-prof-meta-tit">Cotizaci\u00f3n</div>
      <div class="pdf-prof-meta-num">${escPdf(m.numero)}</div>
      <div class="pdf-prof-meta-fch">${escPdf(m.fechaFmt)} \u00b7 V\u00e1lida ${m.validez} d\u00edas</div>
    </div>
  </div>
  <div class="pdf-prof-two">
    <div>
      <div class="pdf-prof-lbl">Empresa</div>
      <div class="pdf-prof-cli-name">${escPdf((m.empresa&&m.empresa.nombre)||'SEST')}</div>
      ${m.empresa&&m.empresa.ruc?`<div class="pdf-prof-cli-line">RUC: ${escPdf(m.empresa.ruc)}</div>`:''}
      ${m.empresa&&m.empresa.dir?`<div class="pdf-prof-cli-line">Direcci\u00f3n: ${escPdf(m.empresa.dir)}</div>`:''}
      ${m.empresa&&m.empresa.tel?`<div class="pdf-prof-cli-line">Tel\u00e9fono: ${escPdf(m.empresa.tel)}</div>`:''}
      ${m.empresa&&m.empresa.email?`<div class="pdf-prof-cli-line">Correo: ${escPdf(m.empresa.email)}</div>`:''}
    </div>
    <div>
      <div class="pdf-prof-lbl">Cliente</div>
      <div class="pdf-prof-cli-name">${escPdf(m.cliente.nombre)}</div>
      ${cliEmp}${cliRuc}${cliTel}${cliEm}${cliDir}
    </div>
  </div>
  ${bloqueDesc}
  <div class="pdf-prof-table-wrap">
    <table class="pdf-prof-table">
      <colgroup>
        <col style="width:4%"/><col style="width:34%"/><col style="width:8%"/><col style="width:12%"/><col style="width:12%"/><col style="width:8%"/><col style="width:22%"/>
      </colgroup>
      <thead>
        <tr>
          <th class="pdf-prof-th pdf-prof-th-c">#</th>
          <th class="pdf-prof-th">Descripci\u00f3n</th>
          <th class="pdf-prof-th pdf-prof-th-c">Cant.</th>
          <th class="pdf-prof-th">Unidad</th>
          <th class="pdf-prof-th pdf-prof-th-r">P. unit.</th>
          <th class="pdf-prof-th pdf-prof-th-c">IVA %</th>
          <th class="pdf-prof-th pdf-prof-th-r">Subtotal</th>
        </tr>
      </thead>
      <tbody>${filas}</tbody>
    </table>
  </div>
  <div class="pdf-prof-sums">
    <div class="pdf-prof-sum-row"><span>Subtotal sin IVA</span><span class="pdf-prof-mono">$${Number(m.subtotal).toFixed(2)}</span></div>
    ${filaDesc}
    <div class="pdf-prof-sum-row"><span>${escPdf(m.ivaSumarioText||'IVA')}</span><span class="pdf-prof-mono">$${Number(m.ivaValor).toFixed(2)}</span></div>
    <div class="pdf-prof-total-row"><span>TOTAL</span><span>$${Number(m.total).toFixed(2)}</span></div>
  </div>
  ${bloqueForma}${bloqueNotas}
  <div class="pdf-prof-footer">SEST \u00b7 Servicios El\u00e9ctricos y Seguridad Tapia</div>
</div>`;
}

// ── Escala fija para html2canvas — siempre alta resolución ──────
function escalaCanvasPdf(){ return 3; }

// ── Opciones base de html2pdf (A4, retina, sin compresión) ───────
const PDF_WIDTH_PX = 794; // ancho A4 a 96 dpi — tamaño constante en móvil y desktop
const html2pdfOptsPdf={
  margin:[8,8,8,8],
  image:{type:'png',quality:1},
  html2canvas:{
    scale:3,
    useCORS:true,
    allowTaint:true,
    logging:false,
    backgroundColor:'#ffffff',
    scrollX:0,
    scrollY:0,
    letterRendering:true,
    imageTimeout:15000,
    windowWidth:PDF_WIDTH_PX,   // 🔑 fuerza ancho A4 aunque la pantalla sea pequeña
    windowHeight:1123            // A4 altura
  },
  jsPDF:{unit:'mm',format:'a4',orientation:'portrait',compress:false},
  pagebreak:{mode:['avoid-all','css','legacy']}
};

// ── Overlay moderno de carga PDF ─────────────────────────────────
function _mostrarLoadingPdf(msg){
  const existing = document.getElementById('pdf-loading-overlay');
  if(existing) existing.remove();
  const ov = document.createElement('div');
  ov.id = 'pdf-loading-overlay';
  ov.setAttribute('aria-live','polite');
  ov.style.cssText = 'position:fixed;inset:0;z-index:9999999;background:rgba(10,10,18,.82);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;';
  ov.innerHTML = `
    <div style="background:#13131c;border:1px solid rgba(245,200,0,.22);border-radius:22px;padding:38px 44px 32px;text-align:center;max-width:300px;width:88%;box-shadow:0 32px 80px rgba(0,0,0,.8),0 0 0 1px rgba(245,200,0,.06);">
      <!-- Icono animado -->
      <div style="position:relative;width:64px;height:64px;margin:0 auto 22px;">
        <svg viewBox="0 0 64 64" style="width:64px;height:64px;position:absolute;inset:0;animation:pdf-dotspin 1.4s linear infinite">
          <circle cx="32" cy="32" r="27" fill="none" stroke="rgba(245,200,0,.10)" stroke-width="4"/>
          <circle cx="32" cy="32" r="27" fill="none" stroke="#f5c800" stroke-width="4"
            stroke-linecap="round" stroke-dasharray="170" stroke-dashoffset="125"/>
        </svg>
        <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;">
          <svg viewBox="0 0 24 24" fill="none" stroke="#f5c800" stroke-width="1.7" width="24" height="24">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="16" y1="13" x2="8" y2="13"/>
            <line x1="16" y1="17" x2="8" y2="17"/>
            <line x1="9" y1="9" x2="10" y2="9"/>
          </svg>
        </div>
      </div>
      <!-- Título -->
      <div style="font-size:16px;font-weight:800;color:#e2e2ec;letter-spacing:-.3px;margin-bottom:7px">Generando PDF</div>
      <!-- Mensaje de paso actual -->
      <div id="pdf-loading-msg" style="font-size:12px;color:#9090aa;line-height:1.5;min-height:18px">${msg||'Preparando documento…'}</div>
      <!-- Barra de progreso -->
      <div style="margin-top:20px;height:3px;background:rgba(255,255,255,.07);border-radius:99px;overflow:hidden">
        <div id="pdf-progress-bar" style="height:100%;width:0%;background:linear-gradient(90deg,#f5c800,#ffd93d);border-radius:99px;transition:width .55s cubic-bezier(.4,0,.2,1)"></div>
      </div>
      <!-- Steps discretos -->
      <div style="display:flex;justify-content:center;gap:5px;margin-top:14px">
        <span id="pdf-dot-1" style="width:6px;height:6px;border-radius:50%;background:rgba(245,200,0,.25);transition:background .3s"></span>
        <span id="pdf-dot-2" style="width:6px;height:6px;border-radius:50%;background:rgba(245,200,0,.25);transition:background .3s"></span>
        <span id="pdf-dot-3" style="width:6px;height:6px;border-radius:50%;background:rgba(245,200,0,.25);transition:background .3s"></span>
        <span id="pdf-dot-4" style="width:6px;height:6px;border-radius:50%;background:rgba(245,200,0,.25);transition:background .3s"></span>
      </div>
    </div>`;
  document.body.appendChild(ov);
  // Animar barra de progreso y arco
  requestAnimationFrame(()=>{
    const bar = document.getElementById('pdf-progress-bar');
    const arc = document.getElementById('pdf-arc');
    if(bar) bar.style.width='15%';
    if(arc) arc.style.strokeDashoffset='122';
  });
  return ov;
}

function _actualizarLoadingPdf(msg, pct){
  const msgEl = document.getElementById('pdf-loading-msg');
  const bar   = document.getElementById('pdf-progress-bar');
  if(msgEl) msgEl.textContent = msg;
  if(bar && pct!=null) bar.style.width = pct + '%';
  // Animar dots según progreso
  if(pct!=null){
    const dotActivo = pct <= 25 ? 1 : pct <= 55 ? 2 : pct <= 78 ? 3 : 4;
    for(let i=1;i<=4;i++){
      const d = document.getElementById('pdf-dot-'+i);
      if(d) d.style.background = i<=dotActivo ? '#f5c800' : 'rgba(245,200,0,.25)';
    }
  }
}

function _ocultarLoadingPdf(){
  const ov = document.getElementById('pdf-loading-overlay');
  if(!ov) return;
  const bar = document.getElementById('pdf-progress-bar');
  if(bar) bar.style.width='100%';
  // Completar todos los dots
  for(let i=1;i<=4;i++){
    const d = document.getElementById('pdf-dot-'+i);
    if(d) d.style.background='#f5c800';
  }
  const msgEl = document.getElementById('pdf-loading-msg');
  if(msgEl){ msgEl.textContent='¡Listo! Descargando…'; msgEl.style.color='#22c55e'; }
  setTimeout(()=>{
    ov.style.opacity='0';
    ov.style.transition='opacity .38s ease';
    setTimeout(()=>ov.remove(), 400);
  }, 320);
}

/**
 * Genera PDF a tamaño A4 real tanto en móvil como en desktop.
 * El truco clave: el clon siempre tiene width=794px fijo y el canvas
 * usa windowWidth=794 para simular pantalla A4 independientemente del viewport.
 */
async function htmlAPdfDesdeNodoFuente(sourceEl,filename){
  if(!sourceEl){toast('No hay contenido para el PDF.','err');return;}
  if(!sourceEl.textContent||!sourceEl.textContent.trim()){toast('Contenido vacío para exportar.','err');return;}

  _mostrarLoadingPdf('Preparando documento…');

  // Contenedor oculto fuera del viewport — 794px fijo siempre
  const host = document.createElement('div');
  host.id = 'pdf-capture-host';
  host.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;overflow:visible;z-index:-1;';
  const clone = sourceEl.cloneNode(true);
  clone.removeAttribute('id');
  clone.style.cssText = 'display:block;width:794px;box-sizing:border-box;background:#ffffff;color:#111827;overflow:visible;';
  host.appendChild(clone);
  document.body.appendChild(host);

  try{
    _actualizarLoadingPdf('Cargando fuentes e imágenes…', 25);
    if(document.fonts&&document.fonts.ready) await document.fonts.ready.catch(()=>{});
    await esperarImagenesEn(clone);
    await delayPdf(80);
    for(let i=0;i<6;i++) await new Promise(r=>requestAnimationFrame(r));

    _actualizarLoadingPdf('Renderizando páginas…', 55);
    await delayPdf(60);

    _actualizarLoadingPdf('Construyendo el PDF…', 78);
    await html2pdf().set({
      ...html2pdfOptsPdf,
      filename,
      html2canvas:{
        ...html2pdfOptsPdf.html2canvas,
        scale:3,
        windowWidth:PDF_WIDTH_PX,
        windowHeight:1123
      }
    }).from(clone).save();

    _actualizarLoadingPdf('¡Listo! Descargando…', 100);
    await delayPdf(500);
    _ocultarLoadingPdf();
    toast('PDF descargado ✓','ok');
  }catch(err){
    console.error(err);
    _ocultarLoadingPdf();
    toast('Error al generar PDF','err');
  }finally{
    host.remove();
  }
}

//==============================================================================================================================
// Función auxiliar para formatear moneda
/** Datos de la empresa que emite la cotización (tomados del perfil del usuario). */
function datosEmpresaPdf(){
  const n=(usuario?.nombre||'').trim();
  const a=(usuario?.apellido||'').trim();
  return{
    nombre:'SEST',
    ruc:(usuario?.ruc||'').trim(),
    dir:(usuario?.direccion||'').trim(),
    tel:(usuario?.telefono||'').trim(),
    email:(usuario?.empresa_email||'').trim()
  };
}

/**
 * Dibuja en el PDF dos columnas lado a lado: CLIENTE (izquierda) y EMPRESA (derecha).
 * Devuelve la coordenada Y de la última línea escrita.
 */
function dibujarClienteEmpresaPdf(doc, modelo, margin, contentWidth, y){
  const gap = 8;
  const colW = (contentWidth - gap) / 2;
  const xCli = margin;
  const xEmp = margin + colW + gap;
  const emp = modelo.empresa || {};
  const cli = modelo.cliente || {};

  const columna = (x, titulo, nombre, filas) => {
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text(titulo, x, y);
    doc.setFontSize(9);
    doc.setTextColor(60, 60, 60);
    let yy = y + 6;
    doc.setFont('helvetica', 'bold');
    const nl = doc.splitTextToSize(nombre, colW);
    doc.text(nl, x, yy);
    yy += (nl.length - 1) * 4.5;
    doc.setFont('helvetica', 'normal');
    for (const [etq, val] of filas) {
      if (!val) continue;
      const lineas = doc.splitTextToSize(etq ? `${etq}: ${val}` : val, colW);
      yy += 5;
      doc.text(lineas, x, yy);
      yy += (lineas.length - 1) * 4.5;
    }
    return yy;
  };

  const yCli = columna(xCli, 'CLIENTE', cli.nombre || 'Sin cliente', [
    ['RUC/C.I.', cli.ruc], ['Tel', cli.tel], ['Correo', cli.email], ['Dirección', cli.dir]
  ]);
  const yEmp = columna(xEmp, 'EMPRESA', emp.nombre || 'SEST', [
    ['RUC', emp.ruc], ['Dirección', emp.dir], ['Teléfono', emp.tel], ['Correo', emp.email]
  ]);

  // Línea vertical sutil entre las dos columnas
  const yFin = Math.max(yCli, yEmp);
  doc.setDrawColor(220, 220, 220);
  doc.setLineWidth(0.2);
  doc.line(margin + colW + gap / 2, y - 4, margin + colW + gap / 2, yFin + 1);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(60, 60, 60);
  return yFin;
}

function formatMoney(valor) {
  return '$' + valor.toFixed(2);
}

// Cargar logo como base64
let logoBase64 = null;
async function cargarLogoBase64() {
  if (logoBase64) return logoBase64;
  try {
    const response = await fetch('logo_pdf.jpg');
    const blob = await response.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        logoBase64 = reader.result;
        resolve(logoBase64);
      };
      reader.readAsDataURL(blob);
    });
  } catch (e) {
    console.warn('No se pudo cargar el logo:', e);
    return null;
  }
}

// PDF desde el editor: mismo diseño que el de una cotización guardada
async function exportarPDFNc() {
  if (!cotItems.length && !cotAdic.length) {
    toast('Sin materiales para generar PDF', 'err');
    return;
  }
  await generarPdfCotizacion(cotDesdeFormulario());
}
async function exportarPDF() {
  if (!cotActual) {
    toast('No hay cotización seleccionada', 'err');
    return;
  }
  await generarPdfCotizacion(cotActual);
}

// Único diseño de PDF de cotización: lo usan Mis Cotizaciones, Ver y el editor
async function generarPdfCotizacion(cot) {

  _mostrarLoadingPdf('Preparando documento…');
  _actualizarLoadingPdf('Cargando cotización guardada…', 15);

  const modelo = construirModeloPdfGuardada(cot);
  // Elaborador e ingenieroRuc se toman siempre del perfil del usuario
  modelo.elaborador = (()=>{const n=usuario?.nombre||'';const a=usuario?.apellido||'';return a?`${n} ${a}`:n;})();
  modelo.ingenieroRuc = usuario?.cedula || '';

  _actualizarLoadingPdf('Generando PDF...', 35);

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation: 'portrait'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  _actualizarLoadingPdf('Cargando logo...', 45);
  const logoImg = await cargarLogoBase64();

  const addFirstHeader = (doc, modelo, logoImg) => {
    let y = 15;
    if (logoImg) {
      doc.addImage(logoImg, 'JPEG', margin, y, 25, 25);
      y += 5;
    }
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text('SEST', margin + (logoImg ? 30 : 0), y + 8);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(80, 80, 80);
    doc.text('Servicios Eléctricos y Seguridad Tapia', margin + (logoImg ? 30 : 0), y + 14);
    doc.text(`Elaborado por: ${modelo.elaborador || usuario?.nombre || ''}`, margin + (logoImg ? 30 : 0), y + 26);
    
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(0, 0, 0);
    doc.text('COTIZACIÓN', pageWidth - margin, y + 8, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.text(modelo.numero, pageWidth - margin, y + 16, { align: 'right' });
    doc.setFontSize(8);
    doc.setTextColor(80, 80, 80);
    doc.text(`${modelo.fechaFmt} · Válida ${modelo.validez} días`, pageWidth - margin, y + 24, { align: 'right' });
    
    doc.setDrawColor(200, 160, 0);
    doc.setLineWidth(0.3);
    doc.line(margin, y + 34, pageWidth - margin, y + 34);
    
    y += 44;
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    let yLine = dibujarClienteEmpresaPdf(doc, modelo, margin, contentWidth, y);
    
    yLine += 8;
    if (modelo.descripcionTrabajo) {
      doc.setFont('helvetica', 'bold');
      doc.text('Descripción del trabajo', margin, yLine);
      doc.setFont('helvetica', 'normal');
      const lines = doc.splitTextToSize(modelo.descripcionTrabajo, contentWidth);
      doc.text(lines, margin, yLine + 6);
      yLine += 12 + (lines.length * 5);
    }
    return yLine + 8;
  };

  const addCompactHeader = (doc, modelo, pageNum) => {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text(`SEST - Cotización ${modelo.numero}`, margin, 12);
    doc.setFontSize(8);
    doc.setTextColor(80, 80, 80);
    doc.text(`Página ${pageNum}`, pageWidth - margin, 12, { align: 'right' });
    return 18;
  };

  const tableData = modelo.items.map((it, idx) => [
    (idx + 1).toString(),
    it.desc || '—',
    it.cant.toString(),
    it.unidad,
    formatMoney(it.pUnit),
    textoIvaItem(it.ivaPct),
    formatMoney(filaConIva(it.sub, it.ivaPct).total)
  ]);
  const tableHeaders = [['#', 'Descripción', 'Cant.', 'Unidad', 'P. unit.', 'IVA %', 'Con IVA']];
  const subtotal = modelo.subtotal;
  const descuento = modelo.descuentoValor;
  const iva = modelo.ivaValor;
  const total = modelo.total;
  const descuentoPorcentaje = modelo.descuentoPct;

  _actualizarLoadingPdf('Diseñando tabla de materiales...', 60);

  let firstHeaderY = await addFirstHeader(doc, modelo, logoImg);
    // Título encima de la tabla
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(30, 30, 60);
  doc.text('DESGLOSE DE MATERIAL Y MANO DE OBRA', margin, firstHeaderY + 1);
  firstHeaderY += 5;
  doc.autoTable({
    head: tableHeaders,
    body: tableData,
    startY: firstHeaderY,
    margin: { top: margin, right: margin, left: margin, bottom: margin },
    styles: { fontSize: 8, cellPadding: 2.5, valign: 'middle', overflow: 'linebreak', textColor: [40, 40, 40] },
    headStyles: { fillColor: [30, 30, 60], textColor: 255, fontSize: 8, halign: 'center', valign: 'middle' },
    alternateRowStyles: { fillColor: [245, 245, 245] },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 'auto', halign: 'left' },
      2: { cellWidth: 12, halign: 'center' },
      3: { cellWidth: 18, halign: 'center' },
      4: { cellWidth: 20, halign: 'right' },
      5: { cellWidth: 12, halign: 'center' },
      6: { cellWidth: 22, halign: 'right' }
    },
    didDrawPage: function(data) {
      if (data.pageNumber === 1) {
        if (data.startY !== firstHeaderY + 2) {
          data.startY = firstHeaderY + 2;
        }
      } else {
        const compactY = addCompactHeader(doc, modelo, data.pageNumber);
        if (data.startY !== compactY + 2) {
          data.startY = compactY + 2;
        }
      }
    }
  });

  _actualizarLoadingPdf('Agregando forma de pago y totales...', 75);

  // SECCIÓN: FORMA DE PAGO + TARJETA DE TOTALES
  let yAfterTable = doc.lastAutoTable.finalY + 4;
  const leftColWidth = 80;
  const rightColWidth = 70;
  
  let formaPagoLines = [];
  let leftHeight = 0;
  if (modelo.formaPago) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    formaPagoLines = doc.splitTextToSize(modelo.formaPago, leftColWidth - 10);
    leftHeight = 20 + (formaPagoLines.length * 5);
  }
  
  const rightHeight = 42;
  const maxHeight = Math.max(leftHeight, rightHeight);
  let columnY = yAfterTable;
  
  const pageHeight = doc.internal.pageSize.getHeight();
  if (columnY + maxHeight + 55 > pageHeight - 15) {
    doc.addPage();
    columnY = margin + 10;
    const compactY = addCompactHeader(doc, modelo, doc.internal.getNumberOfPages());
    columnY = compactY + 6;
  }
  
  if (modelo.formaPago) {
    const leftX = margin;
    const leftWidth = leftColWidth;
    
    doc.setFillColor(248, 248, 248);
    doc.setDrawColor(200, 160, 0);
    doc.setLineWidth(0.3);
    doc.roundedRect(leftX, columnY, leftWidth, maxHeight, 3, 3, 'FD');
    
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 100, 100);
    doc.text('FORMA DE PAGO', leftX + leftWidth/2, columnY + 5, { align: 'center' });
    
    doc.setDrawColor(200, 160, 0);
    doc.setLineWidth(0.2);
    doc.line(leftX + 5, columnY + 8, leftX + leftWidth - 5, columnY + 8);
    
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);
    let textY = columnY + 14;
    for (let i = 0; i < formaPagoLines.length; i++) {
      doc.text(formaPagoLines[i], leftX + 5, textY);
      textY += 5;
    }
  }
  
  const cardWidth = rightColWidth;
  const cardX = pageWidth - margin - cardWidth;
  
  doc.setFillColor(248, 248, 248);
  doc.setDrawColor(200, 160, 0);
  doc.setLineWidth(0.3);
  doc.roundedRect(cardX, columnY, cardWidth, maxHeight, 3, 3, 'FD');
  
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(100, 100, 100);
  doc.text('RESUMEN DE LA COTIZACIÓN', cardX + cardWidth/2, columnY + 5, { align: 'center' });
  
  doc.setDrawColor(200, 160, 0);
  doc.setLineWidth(0.2);
  doc.line(cardX + 5, columnY + 8, cardX + cardWidth - 5, columnY + 8);
  
  let y = columnY + 12;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(60, 60, 60);
  
  doc.text('Subtotal sin IVA:', cardX + 5, y);
  doc.text(formatMoney(subtotal), cardX + cardWidth - 5, y, { align: 'right' });
  y += 5;
  
  if (descuento > 0) {
    doc.setTextColor(200, 100, 100);
    doc.text(`Descuento (${descuentoPorcentaje}%):`, cardX + 5, y);
    doc.text(`-${formatMoney(descuento)}`, cardX + cardWidth - 5, y, { align: 'right' });
    y += 5;
    doc.setTextColor(60, 60, 60);
  }
  
  doc.text(`${modelo.ivaSumarioText || 'IVA'}:`, cardX + 5, y);
  doc.text(formatMoney(iva), cardX + cardWidth - 5, y, { align: 'right' });
  y += 6;
  
  doc.setDrawColor(0, 0, 0);
  doc.line(cardX + 5, y - 2, cardX + cardWidth - 5, y - 2);
  
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(0, 0, 0);
  doc.text('TOTAL:', cardX + 5, y + 2);
  doc.text(formatMoney(total), cardX + cardWidth - 5, y + 2, { align: 'right' });
  
  let notasY = columnY + maxHeight + 8;
  if (modelo.notas) {
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(0, 0, 0);
    doc.text('NOTAS Y CONDICIONES', margin, notasY);
    
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(60, 60, 60);
    const notasLines = doc.splitTextToSize(modelo.notas, contentWidth);
    doc.text(notasLines, margin, notasY + 6);
    notasY += 12 + (notasLines.length * 4);
  } else {
    notasY += 5;
  }
  
  // SECCIÓN DE FIRMAS
  let firmaY = notasY + 15;
  
  if (firmaY + 35 > pageHeight - 20) {
    doc.addPage();
    firmaY = 30;
    const compactY = addCompactHeader(doc, modelo, doc.internal.getNumberOfPages());
    firmaY = compactY + 10;
  }
  
  //doc.setDrawColor(200, 160, 0);
  //doc.setLineWidth(0.3);
  //doc.line(margin, firmaY - 5, pageWidth - margin, firmaY - 5);
  
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(100, 100, 100);
 // doc.text('ACEPTACIÓN DE LA COTIZACIÓN', pageWidth / 2, firmaY, { align: 'center' });
  
  const firmaClienteX = margin;
  const firmaClienteWidth = (pageWidth - margin * 3) / 2;
  const firmaIngenieroX = pageWidth - margin - firmaClienteWidth;
  
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.2);
  
  doc.line(firmaClienteX + 10, firmaY + 15, firmaClienteX + firmaClienteWidth - 10, firmaY + 15);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(0, 0, 0);
  doc.text('Firma del Cliente', firmaClienteX + firmaClienteWidth / 2, firmaY + 20, { align: 'center' });
  doc.text('Nombre completo:', firmaClienteX + 10, firmaY + 28);
  doc.text('Cédula / RUC:', firmaClienteX + 10, firmaY + 35);
  
  doc.setDrawColor(0, 0, 0);

  const nombreCliente = modelo.cliente.nombre || '';
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(0, 0, 0);
  doc.text(nombreCliente, firmaClienteX + 58, firmaY + 28);
  doc.text(modelo.cliente.ruc || '', firmaClienteX + 58, firmaY + 35);
  
  doc.line(firmaIngenieroX + 10, firmaY + 15, firmaIngenieroX + firmaClienteWidth - 10, firmaY + 15);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(0, 0, 0);
  doc.text('Firma del Ingeniero', firmaIngenieroX + firmaClienteWidth / 2, firmaY + 20, { align: 'center' });
  doc.text('Nombre completo:', firmaIngenieroX + 10, firmaY + 28);
  doc.text('Cédula / RUC:', firmaIngenieroX + 10, firmaY + 35);
  
  const nombreIngeniero = modelo.elaborador || usuario?.nombre || '';
  const rucIngeniero = modelo.ingenieroRuc || '';
  doc.text(nombreIngeniero, firmaIngenieroX + 58, firmaY + 28);
  doc.text(rucIngeniero, firmaIngenieroX + 58, firmaY + 35);

  _actualizarLoadingPdf('Finalizando documento...', 90);
  await new Promise(r => setTimeout(r, 200));
  
  const pageCount = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(120, 120, 120);
    doc.text(
      `SEST · Servicios Eléctricos y Seguridad Tapia`,
      pageWidth / 2,
      doc.internal.pageSize.getHeight() - 8,
      { align: 'center' }
    );
  }

  await guardarPDF(doc, `${modelo.numero}.pdf`);
  
  _actualizarLoadingPdf('¡Listo! Descargando…', 100);
  await new Promise(r => setTimeout(r, 400));
  _ocultarLoadingPdf();
  toast('PDF descargado ✓', 'ok');
}
//-------==============================================================================

/* Utilidades jhonatan */
function openModal(id){document.getElementById(id).classList.add('on');refreshIcons();}
function closeModal(id){document.getElementById(id).classList.remove('on');}
function setBL(id,load,txt){
  const b=document.getElementById(id);if(!b)return;
  b.disabled=!!load;
  if(load||txt===undefined)return;
  const lbl=b.querySelector('.btn-lbl');
  if(lbl)lbl.textContent=txt;
}
let toastT;
function toast(msg,tipo='ok'){
  const el=document.getElementById('toast');
  const pref=tipo==='ok'?'\u2705 ':tipo==='err'?'\u274C ':tipo==='info'?'\u2728 ':'';
  el.textContent=pref+msg;
  el.className='show '+(tipo==='err'?'err':tipo==='info'?'info':'ok');
  clearTimeout(toastT);toastT=setTimeout(()=>{el.className='';el.textContent='';},tipo==='info'?5000:4000);
}
// ─── PERFIL / USER DROPDOWN ────────────────────────────────────
function _actualizarUiUsuario(){
  const nombre=usuario?.nombre||'';
  const apellido=usuario?.apellido||'';
  const nombreCompleto=apellido?`${nombre} ${apellido}`:nombre;
  const inicial=nombre[0]?.toUpperCase()||'?';
  // sidebar
  const nmEl=document.getElementById('user-nm');
  const avEl=document.getElementById('user-av');
  if(nmEl)nmEl.textContent=nombreCompleto;
  if(avEl)avEl.textContent=inicial;
  // dropdown
  const ddAv=document.getElementById('dd-av');
  const ddNm=document.getElementById('dd-nombre');
  const ddEm=document.getElementById('dd-email');
  const ddCed=document.getElementById('dd-cedula');
  if(ddAv)ddAv.textContent=inicial;
  if(ddNm)ddNm.textContent=nombreCompleto;
  if(ddEm)ddEm.textContent=usuario?.email||'';
  if(ddCed)ddCed.textContent=usuario?.cedula?`CI/RUC: ${usuario.cedula}`:'';
}
function toggleUserDropdown(e){
  e.stopPropagation();
  const card=document.getElementById('user-card-btn');
  const dd=document.getElementById('user-dropdown');
  if(!dd||!card)return;
  const isOpen=dd.classList.contains('open');
  if(isOpen){
    dd.style.display='none';dd.classList.remove('open');
    card.classList.remove('dd-open');card.setAttribute('aria-expanded','false');
  } else {
    // Calcular posición fija basada en la tarjeta del usuario
    const rect=card.getBoundingClientRect();
    dd.style.display='block';
    dd.style.left=rect.left+'px';
    dd.style.width=rect.width+'px';
    // Intentar arriba primero, si no cabe abajo
    const ddH=dd.offsetHeight||200;
    if(rect.top-ddH-8>0){
      dd.style.top=(rect.top-ddH-8)+'px';
    } else {
      dd.style.top=(rect.bottom+8)+'px';
    }
    dd.classList.add('open');
    card.classList.add('dd-open');card.setAttribute('aria-expanded','true');
  }
}
document.addEventListener('click',function(e){
  const card=document.getElementById('user-card-btn');
  const dd=document.getElementById('user-dropdown');
  if(dd&&card&&!card.contains(e.target)&&!dd.contains(e.target)){
    dd.style.display='none';dd.classList.remove('open');
    card.classList.remove('dd-open');card.setAttribute('aria-expanded','false');
  }
});
function abrirEditarPerfil(){
  // cerrar dropdown
  const dd=document.getElementById('user-dropdown');
  const card=document.getElementById('user-card-btn');
  if(dd){dd.style.display='none';dd.classList.remove('open');}
  if(card){card.classList.remove('dd-open');card.setAttribute('aria-expanded','false');}
  // rellenar modal
  const inicial=(usuario?.nombre||'?')[0].toUpperCase();
  const avBig=document.getElementById('perfil-av-big');
  if(avBig)avBig.textContent=inicial;
  const s=v=>document.getElementById(v);
  if(s('perfil-nombre'))s('perfil-nombre').value=usuario?.nombre||'';
  if(s('perfil-apellido'))s('perfil-apellido').value=usuario?.apellido||'';
  if(s('perfil-cedula'))s('perfil-cedula').value=usuario?.cedula||'';
  if(s('perfil-email'))s('perfil-email').value=usuario?.email||'';
  if(s('perfil-empresa-email'))s('perfil-empresa-email').value=usuario?.empresa_email||'';
  if(s('perfil-ruc'))s('perfil-ruc').value=usuario?.ruc||'';
  if(s('perfil-direccion'))s('perfil-direccion').value=usuario?.direccion||'';
  if(s('perfil-telefono'))s('perfil-telefono').value=usuario?.telefono||'';
  const errEl=document.getElementById('perfil-err');
  if(errEl){errEl.textContent='';errEl.classList.remove('show');}
  openModal('m-perfil');
  refreshIcons();
}
async function guardarPerfil(){
  if(!usuario?.id){toast('Error: sesión no válida, recarga la página','err');return;}
  const nombre=(document.getElementById('perfil-nombre')?.value||'').trim();
  const apellido=(document.getElementById('perfil-apellido')?.value||'').trim();
  const cedula=(document.getElementById('perfil-cedula')?.value||'').trim();
  const emailInput=(document.getElementById('perfil-email')?.value||'').trim();
  const empresa_email=(document.getElementById('perfil-empresa-email')?.value||'').trim();
  const ruc=(document.getElementById('perfil-ruc')?.value||'').trim();
  const direccion=(document.getElementById('perfil-direccion')?.value||'').trim();
  const telefono=(document.getElementById('perfil-telefono')?.value||'').trim();
  const email=emailInput||usuario?.email||'';
  const errEl=document.getElementById('perfil-err');
  if(!nombre){
    if(errEl){errEl.textContent='El nombre es requerido';errEl.classList.add('show');}
    return;
  }
  if(!email){
    if(errEl){errEl.textContent='El email es requerido';errEl.classList.add('show');}
    return;
  }
  if(errEl){errEl.textContent='';errEl.classList.remove('show');}
  const btn=document.getElementById('btn-save-perfil');
  if(btn){btn.disabled=true;btn.innerHTML='<i data-lucide="loader-2" style="width:14px;height:14px"></i> Guardando…';refreshIcons();}

  const body={nombre,apellido:apellido||'',cedula:cedula||'',email,empresa_email,ruc,direccion,telefono};
  const r=await api(`users?id=${usuario.id}`,{method:'PUT',body:JSON.stringify(body)});

  if(btn){btn.disabled=false;btn.innerHTML='<i data-lucide="save" style="width:14px;height:14px"></i> Guardar';refreshIcons();}

  if(isErr(r)){
    const msg=r.msg||'Error al guardar en el servidor';
    if(errEl){errEl.textContent=msg;errEl.classList.add('show');}
    return;
  }
  // Actualizar objeto local SOLO con la respuesta del servidor
  usuario={...usuario,...r};
  _actualizarUiUsuario();
  closeModal('m-perfil');
  toast('✨ Perfil guardado correctamente','ok');
}
function logout(){localStorage.clear();location.href='/';}

document.querySelectorAll('.modal-bg').forEach(bg=>bg.addEventListener('click',e=>{if(e.target===bg)bg.classList.remove('on');}));
document.addEventListener('click',e=>{
  const d=document.getElementById('nc-results-drop');
  if(d&&!d.contains(e.target)&&e.target.id!=='nc-bi')d.style.display='none';
});

/* ═══════════ CATEGORÍAS (admin) ═══════════ */
function renderCatsAdmin(){
  const el=document.getElementById('tbl-cats-admin');if(!el)return;
  if(!cats.length){el.innerHTML='<div class="empty"><p>Sin categor\u00edas</p></div>';return;}
  el.innerHTML=`${contadorHTML(cats.length,'categoría','categorías')}<table class="tc tc-cat"><thead><tr><th>Nombre</th><th>Descripci\u00f3n</th><th>Materiales</th></tr></thead>
  <tbody>${cats.map(c=>`<tr>
    <td class="tc-tit" style="font-weight:600">${esc(c.nombre)}</td>
    <td class="tc-sub" style="color:var(--t3)">${esc(c.descripcion||'\u2014')}</td>
    <td class="tc-num" style="color:var(--t3);font-size:12px">${mats.filter(m=>m.categoria_id===c.id).length} materiales</td>
  </tr>`).join('')}</tbody></table>`;
}
function abrirModalCat(){
  sSet('cat-nombre','');sSet('cat-desc','');
  document.getElementById('cat-err').className='alert err';
  document.getElementById('m-cat-title').textContent='Nueva Categor\u00eda';
  openModal('m-cat');
}
async function guardarCat(){
  const nombre=sGet('cat-nombre').trim();
  const desc=sGet('cat-desc').trim();
  const errEl=document.getElementById('cat-err');
  if(!nombre){errEl.textContent='El nombre es requerido';errEl.classList.add('show');return;}
  errEl.classList.remove('show');setBL('btn-save-cat',true);
  const r=await api('categories',{method:'POST',body:JSON.stringify({nombre,descripcion:desc})});
  setBL('btn-save-cat',false,'Guardar');
  if(isErr(r)){errEl.textContent=r.msg;errEl.classList.add('show');return;}
  cats.push(r);poblarCats();renderCatsAdmin();
  closeModal('m-cat');toast('Categor\u00eda creada \u2713','ok');
}

/* ═══════════ USUARIOS (admin) ═══════════ */
let usuarios=[];
function rolIconHTML(u){
  if(u.rol==='admin'){
    return`<span class="role-badge r-admin role-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px"><path d="M2 4l3 12h14l3-12-6 7.5L12 4l-4 7.5z"/></svg>Admin Principal</span>`;
  } else if(u.permisos==='admin'){
    return`<span class="role-badge r-admin-delegado role-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>Acceso Admin</span>`;
  }
  return`<span class="role-badge r-vendedor role-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:3px"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>Vendedor</span>`;
}
async function cargarUsuarios(){
  const el=document.getElementById('tbl-usuarios');if(!el)return;
  el.innerHTML='<div class="loading"><div class="spin"></div><p>Cargando\u2026</p></div>';
  const r=await api('users');
  if(isErr(r)){el.innerHTML=`<div class="empty"><p>${r.msg}</p></div>`;return;}
  usuarios=r;
  const isPrincipalAdmin=usuario?.rol==='admin';
  el.innerHTML=`${contadorHTML(usuarios.length,'usuario','usuarios')}<table class="tc tc-usu"><thead><tr><th>Nombre</th><th>Email</th><th>Rol / Nivel</th><th>Acceso Admin</th><th>Compartir datos</th><th>Estado</th></tr></thead>
  <tbody>${usuarios.map(u=>`<tr>
    <td class="tc-tit" style="font-weight:600"><span class="tc-av">${inicial(u.nombre)}</span>${esc(u.nombre)}</td>
    <td class="tc-sub" style="color:var(--t3);font-size:13px">${esc(u.email)}</td>
    <td class="tc-dato" data-l="Rol">${rolIconHTML(u)}</td>
    <td class="tc-dato${u.rol==='admin'?' tc-no':''}" data-l="Acceso admin">${u.rol!=='admin'?`<div style="display:flex;align-items:center;gap:8px">
      ${isPrincipalAdmin?`<div class="tg" onclick="togglePermisoAdmin(${u.id},${u.permisos==='admin'?'false':'true'})"
        style="width:36px;height:20px;border-radius:99px;background:${u.permisos==='admin'?'rgba(192,132,252,.4)':'var(--s4)'};position:relative;cursor:pointer;transition:background .2s;flex-shrink:0;border:1px solid var(--bd2)">
        <div style="position:absolute;top:3px;left:${u.permisos==='admin'?'18':'3'}px;width:12px;height:12px;border-radius:50%;background:${u.permisos==='admin'?'#c084fc':'var(--t3)'};transition:left .2s"></div>
      </div>
      <span style="color:${u.permisos==='admin'?'#c084fc':'var(--t3)'};font-size:12px;font-weight:600">${u.permisos==='admin'?'Con acceso':'Sin acceso'}</span>`
      :`<span style="font-size:12px;color:var(--t3)">Solo el admin principal puede cambiar</span>`}
    </div>`:`<span style="font-size:12px;color:var(--t3)">Es administrador principal</span>`}</td>
    <td class="tc-dato" data-l="Comparte datos"><div style="display:flex;align-items:center;gap:6px">
      <div style="width:10px;height:10px;border-radius:50%;background:${u.compartir_datos?'var(--ok)':'var(--s4)'}"></div>
      <span style="font-size:12px;color:${u.compartir_datos?'var(--ok)':'var(--t3)'};">${u.compartir_datos?'Activo':'Inactivo'}</span>
    </div></td>
    <td class="tc-dato" data-l="Estado">
      ${(()=>{
        const fiveMin = 5*60*1000;
        const online = u.last_seen && (Date.now() - new Date(u.last_seen).getTime()) < fiveMin;
        const color = online ? 'var(--ok)' : 'rgba(144,144,170,.4)';
        const pulse = online ? '<span style="position:absolute;inset:0;border-radius:50%;background:var(--ok);animation:pulse-dot .8s ease-out infinite;opacity:.6"></span>' : '';
        const label = online ? 'Conectado' : 'Inactivo';
        const labelColor = online ? 'var(--ok)' : 'var(--t3)';
        return '<div style="display:flex;align-items:center;gap:7px"><span style="position:relative;display:inline-flex;width:10px;height:10px">'+pulse+'<span style="position:relative;display:inline-block;width:10px;height:10px;border-radius:50%;background:'+color+'"></span></span><span style="font-size:12px;font-weight:600;color:'+labelColor+'">'+label+'</span></div>';
      })()}
    </td>
  </tr>`).join('')}</tbody></table>`;
}
async function togglePermisoAdmin(userId,darPermiso){
  if(usuario?.rol!=='admin'){toast('Solo el administrador principal puede cambiar permisos','err');return;}
  const permisos=darPermiso?'admin':'vendedor';
  const r=await api(`users?id=${userId}`,{method:'PUT',body:JSON.stringify({permisos})});
  if(isErr(r)){toast(r.msg,'err');return;}
  toast(darPermiso?'\u2728 Acceso admin otorgado. El usuario debe re-iniciar sesi\u00f3n.':'Acceso revertido a vendedor','ok');
  cargarUsuarios();
}

/* ═══════════════════════════════════════════════════════
// CALCULADORA ELÉCTRICA NEC
// ═══════════════════════════════════════════════════════ */

// ── Tabla AWG NEC 310.15(B)(16) ─────────────────────────
const AWG_TABLE = [
  // [awgLabel, mm2, Cu60, Cu75, Cu90, Al75, Al90, RohmKm_Cu]
  ['#14',   2.08,  15,  20,  25,  null, null, 8.45],
  ['#12',   3.31,  20,  25,  30,  20,   25,   5.31],
  ['#10',   5.26,  30,  35,  40,  30,   35,   3.33],
  ['#8',    8.37,  40,  50,  55,  40,   45,   2.09],
  ['#6',   13.30,  55,  65,  75,  50,   60,   1.32],
  ['#4',   21.15,  70,  85,  95,  65,   75,   0.829],
  ['#3',   26.67,  85, 100, 110,  75,   85,   0.657],
  ['#2',   33.62, 95,  115, 130,  90,  100,   0.521],
  ['#1',   42.41, 110, 130, 150, 100,  115,   0.413],
  ['1/0',  53.49, 125, 150, 170, 120,  135,   0.327],
  ['2/0',  67.43, 145, 175, 195, 135,  150,   0.259],
  ['3/0',  85.01, 165, 200, 225, 155,  175,   0.206],
  ['4/0', 107.2,  195, 230, 260, 180,  205,   0.163],
  ['250', 126.7,  215, 255, 290, 205,  230,   0.138],
  ['300', 152.0,  240, 285, 320, 230,  260,   0.115],
  ['350', 177.3,  260, 310, 350, 250,  280,   0.0987],
  ['400', 202.7,  280, 335, 380, 270,  305,   0.0865],
  ['500', 253.3,  320, 380, 430, 310,  350,   0.0693],
  ['600', 304.0,  350, 420, 475, 340,  385,   0.0579],
  ['700', 354.7,  385, 460, 520, 375,  420,   0.0496],
  ['750', 380.0,  400, 475, 535, 385,  435,   0.0463],
];

// mm² por AWG para cálculo de caída de tensión (usado en conduit)
const AWG_AREA_MM2 = {
  '14':2.08,'12':3.31,'10':5.26,'8':8.37,'6':13.30,'4':21.15,'2':33.62,
  '1':42.41,'1/0':53.49,'2/0':67.43,'3/0':85.01,'4/0':107.2,
  '250':126.7,'350':177.3,'500':253.3
};

// Área exterior del conductor THHN por AWG (mm²) para fill conduit
const THHN_AREA = {
  '14':8.97,'12':11.68,'10':16.77,'8':24.26,'6':32.71,'4':41.61,'2':53.87,
  '1':61.29,'1/0':72.77,'2/0':87.1,'3/0':104.0,'4/0':125.1,
  '250':154.8,'350':203.2,'500':271.6
};

// Área interna conduits (mm²) — NEC Chapter 9 Table 4
const CONDUIT_AREA = {
  EMT: [
    ['1/2"',78.5],['3/4"',131.7],['1"',211.0],['1-1/4"',355.7],['1-1/2"',492.5],
    ['2"',807.7],['2-1/2"',1307],['3"',1924],['3-1/2"',2601],['4"',3308]
  ],
  PVC40: [
    ['1/2"',86.0],['3/4"',137.1],['1"',218.1],['1-1/4"',366.4],['1-1/2"',493.8],
    ['2"',818.0],['2-1/2"',1321],['3"',1936],['3-1/2"',2594],['4"',3327]
  ],
  IMC: [
    ['1/2"',84.9],['3/4"',140.5],['1"',221.9],['1-1/4"',372.8],['1-1/2"',508.0],
    ['2"',828.3],['2-1/2"',1337],['3"',1944],['3-1/2"',2611],['4"',3325]
  ],
  RMC: [
    ['1/2"',78.9],['3/4"',134.8],['1"',211.7],['1-1/4"',358.2],['1-1/2"',486.7],
    ['2"',799.0],['2-1/2"',1295],['3"',1922],['3-1/2"',2593],['4"',3308]
  ]
};

// Breakers estándar Ecuador (IEC/NTE INEN)
const BREAKERS_STD = [1,2,3,4,6,10,16,20,25,32,40,50,63,80,100,125,160,200,
  250,315,400,500,630,800,1000,1250,1600,2000];

let calcInited = false;

function initCalculadora() {
  if (!calcInited) {
    calcInited = true;
    window._ccSistema = '120/240';
    window._ccMaterial = 'Cu';
    window._ccTempCol = 'cu90';
    // Hide Al temp buttons initially (Cu selected by default)
    ['al75','al90'].forEach(k => {
      const b = document.getElementById('tempcol-' + k);
      if (b) b.style.display = 'none';
    });
    _initCcDbBadge();
    renderAWGTable();
    renderConduitTable();
    setSistema('120/240');
    calcCable();
    calcProtecciones();
    calcTuberia();
    initBalance();
  }
  refreshIcons();
}

function irCalcTab(tab) {
  document.querySelectorAll('[data-calctab]').forEach(el => {
    if (el.id.startsWith('calctab-')) el.style.display = el.id === 'calctab-' + tab ? '' : 'none';
  });
  document.querySelectorAll('.cot-tab[data-calctab]').forEach(btn => {
    const on = btn.dataset.calctab === tab;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', on);
  });
  if (tab === 'cortocircuito') calcProtecciones();
  if (tab === 'tuberia') calcTuberia();
  refreshIcons();
}

// ─── RENDER TABLA AWG REFERENCIA ────────────────────────
function renderAWGTable() {
  const tb = document.getElementById('tbl-awg-ref');
  if (!tb) return;
  tb.innerHTML = AWG_TABLE.map(r => `<tr>
    <td style="font-weight:700;font-family:'DM Mono',monospace">${r[0]}</td>
    <td>${r[1].toFixed(2)}</td>
    <td>${r[2]??'—'}</td>
    <td>${r[3]??'—'}</td>
    <td style="color:var(--acc);font-weight:600">${r[4]??'—'}</td>
    <td>${r[5]??'—'}</td>
    <td>${r[6]??'—'}</td>
    <td style="font-family:'DM Mono',monospace;font-size:12px">${r[7].toFixed(4)}</td>
  </tr>`).join('');
}

// ─── RENDER TABLA CONDUITS REFERENCIA ───────────────────
function renderConduitTable() {
  const tb = document.getElementById('tbl-conduit-ref');
  if (!tb) return;
  tb.innerHTML = CONDUIT_AREA.EMT.map(([nom, area]) => `<tr>
    <td style="font-weight:700">${nom}</td>
    <td style="font-family:'DM Mono',monospace">${area.toFixed(1)}</td>
    <td>${(area*0.53).toFixed(1)}</td>
    <td>${(area*0.31).toFixed(1)}</td>
    <td style="color:var(--acc)">${(area*0.40).toFixed(1)}</td>
  </tr>`).join('');
}

// ─── TOGGLE MODO CABLE (potencia vs corriente) ────────────
function toggleModoCable() {
  const modo = document.getElementById('cc-modo')?.value || 'potencia';
  document.getElementById('cc-blk-potencia').style.display = modo === 'potencia' ? '' : 'none';
  document.getElementById('cc-blk-corriente').style.display = modo === 'corriente' ? '' : 'none';
}
function setModoCable(modo) {
  document.getElementById('cc-blk-potencia').style.display = modo === 'potencia' ? '' : 'none';
  document.getElementById('cc-blk-corriente').style.display = modo === 'corriente' ? '' : 'none';
  document.getElementById('modo-btn-pot')?.classList.toggle('on', modo === 'potencia');
  document.getElementById('modo-btn-cor')?.classList.toggle('on', modo === 'corriente');
  calcCable();
}
function setMaterial(mat) {
  document.getElementById('mat-btn-cu')?.classList.toggle('on', mat === 'Cu');
  document.getElementById('mat-btn-al')?.classList.toggle('on', mat === 'Al');
  // Store in hidden state
  window._ccMaterial = mat;
  // Sync temp col buttons visibility based on material
  const isCu = mat === 'Cu';
  ['cu60','cu75','cu90'].forEach(k => {
    const b = document.getElementById('tempcol-' + k);
    if (b) b.style.display = isCu ? '' : 'none';
  });
  ['al75','al90'].forEach(k => {
    const b = document.getElementById('tempcol-' + k);
    if (b) b.style.display = !isCu ? '' : 'none';
  });
  // Reset to sensible default
  if (isCu && !['cu60','cu75','cu90'].includes(window._ccTempCol)) setTempCol('cu90');
  else if (!isCu && !['al75','al90'].includes(window._ccTempCol)) setTempCol('al90');
  else calcCable();
}

// Columna de ampacidad según aislamiento
// AWG_TABLE cols: 0=AWG, 1=mm², 2=Cu60, 3=Cu75, 4=Cu90, 5=Al75, 6=Al90, 7=rho
const TEMPCOL_MAP = {
  cu60: { idx: 2, label: 'Cu 60°C', desc: 'THW, TW — Columna 60°C NEC 310.15(B)(16)' },
  cu75: { idx: 3, label: 'Cu 75°C', desc: 'THWN, RHW — Columna 75°C NEC 310.15(B)(16)' },
  cu90: { idx: 4, label: 'Cu 90°C', desc: 'THHN/THWN-2, XHHW-2 — Columna 90°C NEC 310.15(B)(16)' },
  al75: { idx: 5, label: 'Al 75°C', desc: 'XHHW (Al) 75°C — Columna Al 75°C NEC 310.15(B)(16)' },
  al90: { idx: 6, label: 'Al 90°C', desc: 'XHHW-2 (Al) 90°C — Columna Al 90°C NEC 310.15(B)(16)' },
};

function setTempCol(key) {
  window._ccTempCol = key;
  Object.keys(TEMPCOL_MAP).forEach(k => {
    document.getElementById('tempcol-' + k)?.classList.toggle('on', k === key);
  });
  const info = TEMPCOL_MAP[key];
  const descEl = document.getElementById('cc-tempcol-desc');
  if (descEl && info) descEl.textContent = info.desc;
  calcCable();
}
function setCaida(val) {
  document.getElementById('cc-caida-max').value = val;
  document.getElementById('caida-btn-3')?.classList.toggle('on', val === 3);
  document.getElementById('caida-btn-5')?.classList.toggle('on', val === 5);
  document.getElementById('caida-btn-custom')?.classList.remove('on');
  calcCable();
}
function onCaidaInput() {
  const v = parseFloat(document.getElementById('cc-caida-max').value);
  document.getElementById('caida-btn-3')?.classList.toggle('on', v === 3);
  document.getElementById('caida-btn-5')?.classList.toggle('on', v === 5);
  calcCable();
}
function focusCaidaCustom() {
  document.getElementById('caida-btn-3')?.classList.remove('on');
  document.getElementById('caida-btn-5')?.classList.remove('on');
  document.getElementById('caida-btn-custom')?.classList.add('on');
  document.getElementById('cc-caida-max').focus();
  document.getElementById('cc-caida-max').select();
}
function toggleEff() {
  const tipo = document.getElementById('cc-motor')?.value || '0';
  const show = tipo === '1' || tipo === '2';
  const blk = document.getElementById('cc-blk-eff');
  if (blk) blk.style.display = show ? '' : 'none';
  calcCable();
}

// Sistema Ecuador: 120/240 V bifásico 3 hilos
const SISTEMAS_EC = {
  '120/240': {
    label: '120/240 V — Bifásico 3 hilos (domiciliario Ecuador)',
    desc: 'Dos líneas de 120 V + neutro. Tomacorrientes y luz: L–N (120 V). Ducha, cocina, A/C: L1–L2 (240 V).',
    circuitos: [
      {value:'mono-ln', label:'Monofásico L–N (120 V) — tomacorrientes, iluminación'},
      {value:'mono-ll', label:'Monofasico L1–L2 (240 V) — ducha, cocina, A/C'},
    ],
    defaultCircuito: 'mono-ll',
    fases: 1, tension: 240
  },
  '120': {
    label: '120 V — Monofásico 2 hilos',
    desc: 'Circuitos de tomacorrientes e iluminación. Un hilo de línea + neutro.',
    circuitos: [
      {value:'mono', label:'Monofásico (120 V)'},
    ],
    defaultCircuito: 'mono',
    fases: 1, tension: 120
  },
  '220': {
    label: '220 V — Monofásico (industrial / equipos)',
    desc: 'Tensión de equipos industriales monofásicos. Dos líneas sin neutro.',
    circuitos: [
      {value:'mono', label:'Monofásico (220 V)'},
    ],
    defaultCircuito: 'mono',
    fases: 1, tension: 220
  },
  '380': {
    label: '380 V — Trifásico 3F (industrial)',
    desc: 'Sistema trifásico industrial. Tres líneas de 220 V entre fase-neutro.',
    circuitos: [
      {value:'tri-fn', label:'Fase–Neutro (220 V)'},
      {value:'tri-ff', label:'Fase–Fase (380 V)'},
    ],
    defaultCircuito: 'tri-ff',
    fases: 3, tension: 380
  }
};

function setSistema(sys) {
  // Update radio buttons
  document.querySelectorAll('#cc-sistema-grp .calc-radio-btn').forEach(b => {
    b.classList.toggle('on', b.dataset.sys === sys);
  });
  window._ccSistema = sys;
  const cfg = SISTEMAS_EC[sys];
  // Update desc
  const descEl = document.getElementById('cc-sys-desc');
  if (descEl) descEl.textContent = cfg.desc;
  // Update circuito select
  const sel = document.getElementById('cc-circuito');
  if (sel) {
    sel.innerHTML = cfg.circuitos.map(c => `<option value="${c.value}">${esc(c.label)}</option>`).join('');
    sel.value = cfg.defaultCircuito;
  }
  calcCable();
}

// ─── CÁLCULO PRINCIPAL DE CABLES ────────────────────────
function calcCable() {
  const el = document.getElementById('cc-resultado');
  if (!el) return;

  const sys       = window._ccSistema || '120/240';
  const cfg       = SISTEMAS_EC[sys] || SISTEMAS_EC['120/240'];
  const circuito  = document.getElementById('cc-circuito')?.value || 'mono-ll';
  const material  = window._ccMaterial || 'Cu';
  const fp        = parseFloat(document.getElementById('cc-fp')?.value) || 0.9;
  const eff       = parseFloat(document.getElementById('cc-eff')?.value) || 0.85;
  const tempF     = parseFloat(document.getElementById('cc-temp')?.value) || 1.0;
  const agrupF    = parseFloat(document.getElementById('cc-agrup')?.value) || 1.0;
  const tipoMotor = parseInt(document.getElementById('cc-motor')?.value) || 0;
  const longitud  = parseFloat(document.getElementById('cc-long')?.value) || 1;
  const caidaMax  = parseFloat(document.getElementById('cc-caida-max')?.value) || 3;

  // Determinar tensión de cálculo según sistema y circuito
  let tension = cfg.tension;
  let nFases  = cfg.fases;
  if (sys === '120/240') {
    tension = circuito === 'mono-ln' ? 120 : 240;
    nFases  = 1;
  } else if (sys === '380') {
    tension = circuito === 'tri-fn' ? 220 : 380;
    nFases  = circuito === 'tri-fn' ? 1 : 3;
  }

  // Corriente de carga
  let Ic = 0;
  const modoEl = document.getElementById('modo-btn-cor');
  const esCorriente = modoEl && !document.getElementById('modo-btn-pot')?.classList.contains('on');
  if (esCorriente || document.getElementById('cc-blk-corriente')?.style.display !== 'none') {
    Ic = parseFloat(document.getElementById('cc-amperes')?.value) || 0;
  } else {
    let W = parseFloat(document.getElementById('cc-potencia')?.value) || 0;
    const pu = document.getElementById('cc-pot-unit')?.value || 'W';
    if (pu === 'kW') W *= 1000;
    if (pu === 'HP') W *= 746;
    if (pu === 'kVA') W *= 1000;
    const sqrt3 = nFases === 3 ? Math.sqrt(3) : 1;
    Ic = W / (tension * sqrt3 * fp * (pu === 'HP' ? eff : 1));
  }

  if (Ic <= 0) {
    el.innerHTML = '<p style="color:var(--t3);text-align:center;padding:12px">Ingresa los valores de la carga para calcular.</p>';
    return;
  }

  // Factor de motor NEC 430.22
  const factorMotor = (tipoMotor === 1 || tipoMotor === 2) ? 1.25 : 1.0;
  const IdDiseño    = Ic * factorMotor;
  const factorTotal = tempF * agrupF;
  const IdCorr      = IdDiseño / factorTotal;

  // ══════════════════════════════════════════════════════════════
  // CÁLCULO A — Límite por Ampacidad (NEC 310.15 / NTE INEN 2345)
  // Mínimo absoluto de seguridad: el cable DEBE soportar IdCorr A
  // ══════════════════════════════════════════════════════════════
  const tempColKey = window._ccTempCol || 'cu90';
  const colIdx = (TEMPCOL_MAP[tempColKey] || TEMPCOL_MAP['cu90']).idx;
  const awgPorAmpacidad = AWG_TABLE.find(r => r[colIdx] != null && r[colIdx] >= IdCorr) || AWG_TABLE[AWG_TABLE.length - 1];

  // ══════════════════════════════════════════════════════════════
  // CÁLCULO B — Límite por Caída de Tensión
  // Se calcula de forma independiente. Puede pedir un cable más
  // grueso que A (distancia larga), pero NUNCA más delgado.
  // ══════════════════════════════════════════════════════════════
  const rho = material === 'Cu' ? 0.0172 : 0.0282;
  let awgPorCaida = awgPorAmpacidad; // parte del mínimo de ampacidad
  let caidaReal   = 0;

  if (awgPorAmpacidad) {
    // Caída con el cable mínimo de ampacidad
    const R0  = rho * longitud / awgPorAmpacidad[1];
    const Vd0 = Ic * R0 * 2;
    caidaReal  = (Vd0 / tension) * 100;

    if (caidaReal > caidaMax) {
      // Necesita cable más grueso por distancia
      const areaMinVD = (rho * longitud * Ic * 2) / (tension * caidaMax / 100);
      const candidato = AWG_TABLE.find(r => r[1] >= areaMinVD && r[colIdx] != null);
      if (candidato) {
        awgPorCaida = candidato;
        const R2  = rho * longitud / candidato[1];
        caidaReal  = (Ic * R2 * 2 / tension) * 100;
      }
    } else {
      // La caída ya cumple con el cable de ampacidad — no cambiar
      awgPorCaida = awgPorAmpacidad;
    }
  }

  // ══════════════════════════════════════════════════════════════
  // SELECCIÓN FINAL — MAX(Ampacidad, CaídaTensión)
  // Se elige el cable de mayor sección transversal (más grueso).
  // Regla crítica: la ampacidad del cable final NUNCA puede ser
  // menor a IdCorr, sin importar el % de caída permitido.
  // ══════════════════════════════════════════════════════════════
  let awgFinal;
  if (!awgPorAmpacidad) {
    awgFinal = null;
  } else if (!awgPorCaida || awgPorAmpacidad[1] >= awgPorCaida[1]) {
    // El cable de ampacidad es igual o más grueso → usar ese
    awgFinal = awgPorAmpacidad;
  } else {
    // El cable por caída de tensión es más grueso → usar ese
    // (y verificar que siga cumpliendo ampacidad — siempre cumple
    //  porque AWG_TABLE está ordenada de menor a mayor sección)
    awgFinal = awgPorCaida;
  }

  // Indicadores de qué criterio fue limitante
  const limitadoPorAmp = awgFinal && awgPorAmpacidad && awgFinal[0] === awgPorAmpacidad[0] && caidaReal <= caidaMax;
  const limitadoPorVD  = awgFinal && awgPorCaida    && awgFinal[0] === awgPorCaida[0]     && awgFinal[0] !== awgPorAmpacidad[0];
  const ambosIguales   = awgPorAmpacidad && awgPorCaida && awgPorAmpacidad[0] === awgPorCaida[0];

  // Recomendación de breaker
  const pctBreaker  = (tipoMotor === 1 || tipoMotor === 2) ? 2.50 : 1.25;
  const IbreakerMin = Ic * pctBreaker;
  const IbreakerRec = BREAKERS_STD.find(b => b >= IbreakerMin) || BREAKERS_STD[BREAKERS_STD.length-1];
  const colorCaida  = caidaReal > caidaMax ? 'var(--err)' : 'var(--ok)';
  const polarity    = nFases === 3 ? '3 polos' : tension <= 120 ? '2 polos (120 V)' : '2 polos (240 V)';

  // Nota conductor neutro (bifásico Ecuador)
  let notaNeutro = '';
  if (sys === '120/240' && circuito === 'mono-ll') {
    notaNeutro = '<div style="background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.2);border-radius:8px;padding:10px 12px;font-size:12px;color:var(--t2);margin-top:10px"><strong style="color:var(--info)">🔌 Sistema 120/240 V Ecuador:</strong> En circuitos monofasico L1–L2 (240 V), el conductor de tierra (EGC) debe ser del mismo calibre. Si hay neutro en el circuito (cargas mixtas 120+240 V), el neutro también debe ser del mismo calibre que los conductores de fase.</div>';
  }
  if (sys === '380' && nFases === 3) {
    notaNeutro = '<div style="background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.2);border-radius:8px;padding:10px 12px;font-size:12px;color:var(--t2);margin-top:10px"><strong style="color:var(--info)">⚡ Sistema trifásico 380 V:</strong> El conductor neutro puede ser reducido al 70% del calibre de fase si la carga es balanceada y no hay armónicos de tercer orden. De lo contrario, usar mismo calibre.</div>';
  }

  el.innerHTML = `
    <div class="calc-result-grid">
      <div class="calc-card">
        <div class="calc-card-lbl"><i data-lucide="activity" style="width:12px;height:12px"></i> Corriente de carga</div>
        <div class="calc-card-val" style="color:var(--t1)">${Ic.toFixed(2)} <span style="font-size:14px">A</span></div>
        <div class="calc-card-sub">${tension} V · ${nFases===3?'Trifásico':'Monofásico'}</div>
      </div>
      <div class="calc-card">
        <div class="calc-card-lbl"><i data-lucide="shield" style="width:12px;height:12px"></i> Corriente de diseño</div>
        <div class="calc-card-val" style="color:var(--t2)">${IdCorr.toFixed(2)} <span style="font-size:14px">A</span></div>
        <div class="calc-card-sub">×${factorMotor} motor · ÷${factorTotal.toFixed(2)} correc.</div>
      </div>
      <div class="calc-card highlight">
        <div class="calc-card-lbl"><i data-lucide="cable" style="width:12px;height:12px"></i> Calibre final — MAX(Amp., C.T.)</div>
        <div class="calc-card-val" style="color:var(--acc)">${awgFinal ? 'AWG ' + awgFinal[0] : '> 750 kcmil'}</div>
        <div class="calc-card-sub">${awgFinal ? awgFinal[1].toFixed(2) + ' mm² · Cap. ' + awgFinal[colIdx] + ' A (' + (TEMPCOL_MAP[window._ccTempCol||'cu90']||TEMPCOL_MAP['cu90']).label + ')' : 'Usar conductores en paralelo'}
          <span style="margin-left:4px;padding:1px 5px;border-radius:4px;font-size:10px;font-weight:700;
            background:${limitadoPorVD?'rgba(239,68,68,.15)':'rgba(34,197,94,.12)'};
            color:${limitadoPorVD?'#f87171':'var(--ok)'}">
            ${limitadoPorVD ? '📏 Distancia limitó' : '⚡ Ampacidad limitó'}
          </span>
        </div>
      </div>
      <div class="calc-card" style="border-color:${caidaReal>caidaMax?'rgba(239,68,68,.4)':'var(--bd)'}">
        <div class="calc-card-lbl"><i data-lucide="trending-down" style="width:12px;height:12px"></i> Caída de tensión</div>
        <div class="calc-card-val" style="color:${colorCaida}">${caidaReal.toFixed(2)}<span style="font-size:14px">%</span></div>
        <div class="calc-card-sub">${caidaReal>caidaMax?'⚠️ Excede '+caidaMax+'%':'✅ Dentro del límite'} · ${(tension*caidaReal/100).toFixed(1)} V</div>
      </div>
      <div class="calc-card">
        <div class="calc-card-lbl"><i data-lucide="toggle-left" style="width:12px;height:12px"></i> Breaker recomendado</div>
        <div class="calc-card-val" style="color:var(--info)">${IbreakerRec} <span style="font-size:14px">A</span></div>
        <div class="calc-card-sub">Mín. ${IbreakerMin.toFixed(1)} A · ${polarity}</div>
      </div>
      <div class="calc-card">
        <div class="calc-card-lbl"><i data-lucide="git-branch" style="width:12px;height:12px"></i> Resistencia del tramo</div>
        <div class="calc-card-val" style="color:var(--t1);font-size:20px">${awgFinal ? (rho*longitud/awgFinal[1]).toFixed(4) : '—'} <span style="font-size:13px">Ω</span></div>
        <div class="calc-card-sub">${longitud} m · Material: ${material}</div>
      </div>
    </div>
    <!-- Detalle de los dos criterios independientes -->
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px">
      <div style="background:rgba(34,197,94,.06);border:1px solid rgba(34,197,94,.2);border-radius:10px;padding:10px 14px">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--ok);margin-bottom:4px">⚡ Criterio A — Ampacidad NEC 310.15 · ${esc((TEMPCOL_MAP[window._ccTempCol||'cu90']||TEMPCOL_MAP['cu90']).label)}</div>
        <div style="font-family:'DM Mono',monospace;font-weight:700;color:var(--t1)">AWG ${awgPorAmpacidad ? awgPorAmpacidad[0] : '—'}</div>
        <div style="font-size:11px;color:var(--t3);margin-top:2px">Cap. ${awgPorAmpacidad ? awgPorAmpacidad[colIdx] : '—'} A ≥ ${IdCorr.toFixed(1)} A requeridos — <strong style="color:var(--ok)">Seguridad térmica garantizada</strong></div>
      </div>
      <div style="background:rgba(59,130,246,.06);border:1px solid rgba(59,130,246,.2);border-radius:10px;padding:10px 14px">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:var(--info);margin-bottom:4px">📏 Criterio B — Caída de Tensión ${caidaMax}%</div>
        <div style="font-family:'DM Mono',monospace;font-weight:700;color:var(--t1)">AWG ${awgPorCaida ? awgPorCaida[0] : '—'}</div>
        <div style="font-size:11px;color:var(--t3);margin-top:2px">${longitud} m · ρ ${rho} Ω·mm²/m · VD real: ${caidaReal.toFixed(2)}% — ${caidaReal>caidaMax?'<strong style="color:var(--err)">Excede límite</strong>':'<strong style="color:var(--ok)">OK</strong>'}</div>
      </div>
    </div>
    <div style="background:rgba(245,200,0,.06);border:1px solid rgba(245,200,0,.18);border-radius:10px;padding:12px;font-size:12px;color:var(--t2);margin-top:10px">
      <strong style="color:var(--acc)">Norma aplicada:</strong> NEC 310.15(B)(16) · NTE INEN 2345 · Aislamiento: <strong style="color:var(--t1)">${esc((TEMPCOL_MAP[window._ccTempCol||'cu90']||TEMPCOL_MAP['cu90']).label)}</strong> · Factor temp: ${(tempF*100).toFixed(0)}% · Agrupamiento: ${(agrupF*100).toFixed(0)}%
      · ${(tipoMotor===1||tipoMotor===2)?'NEC 430.22 motor (×1.25)':'Carga general'} · Sistema: <strong style="color:var(--t1)">${SISTEMAS_EC[sys]?.label || sys}</strong>
      · <strong style="color:var(--acc)">Calibre = MAX(Criterio A, Criterio B)</strong>
    </div>
    ${notaNeutro}
  `;
  refreshIcons();
}

// ─── CÁLCULO DE PROTECCIONES ────────────────────────────
function calcProtecciones() {
  const el = document.getElementById('pr-resultado');
  if (!el) return;
  const Ic     = parseFloat(document.getElementById('pr-Ic').value) || 0;
  const tipo   = document.getElementById('pr-tipo').value;
  const V      = parseFloat(document.getElementById('pr-v').value);
  const fases  = parseInt(document.getElementById('pr-fases').value);
  const kvaCC  = parseFloat(document.getElementById('pr-kva-cc').value) || 150;
  const Zpct   = parseFloat(document.getElementById('pr-z').value) || 5;

  if (Ic <= 0) { el.innerHTML = '<p style="color:var(--t3)">Ingresa la corriente de carga.</p>'; return; }

  // Factor de breaker según tipo de carga — NEC Art. 430 / 240
  const factores = {
    gral: { cb: 1.25, fusible: 1.50, label: 'Carga general — NEC 240.4', nota: 'El breaker no debe superar el 125% de la corriente del conductor.' },
    motor: { cb: 2.50, fusible: 4.00, label: 'Motor AC — NEC 430.52 Tabla', nota: 'Breaker térmico magnético 250% Ic. Fusible de retardo (dual element) 400% Ic.' },
    transformador: { cb: 1.25, fusible: 1.25, label: 'Transformador — NEC 450.3(B)', nota: 'Protección al 125% de la corriente nominal primaria.' },
    condensador: { cb: 1.35, fusible: 1.65, label: 'Condensadores — NEC 460.8', nota: 'Breaker al 135%, fusible al 165% de Ic.' },
  };
  const f = factores[tipo];
  const IbCB  = Ic * f.cb;
  const IbFus = Ic * f.fusible;
  const cbRec  = BREAKERS_STD.find(b => b >= IbCB)  || 2000;
  const fusRec = BREAKERS_STD.find(b => b >= IbFus) || 2000;

  // Corriente de cortocircuito (Icc) — método simplificado
  const sqrt3 = fases === 3 ? Math.sqrt(3) : 1;
  const Sb = kvaCC * 1000; // VA del transformador
  const InomTx = Sb / (V * sqrt3);
  const Icc = InomTx / (Zpct / 100);
  const IccKA = Icc / 1000;

  // Poder de ruptura mínimo recomendado
  let prKA = 6; // estándar residencial
  if (IccKA > 6) prKA = 10;
  if (IccKA > 10) prKA = 25;
  if (IccKA > 25) prKA = 50;

  el.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin-bottom:16px">
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Corriente de carga</div>
        <div style="font-size:24px;font-weight:700;font-family:'DM Mono',monospace;color:var(--t1)">${Ic.toFixed(2)} A</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px;border:1px solid rgba(245,200,0,.3)">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Breaker recomendado</div>
        <div style="font-size:28px;font-weight:700;font-family:'DM Mono',monospace;color:var(--acc)">${cbRec} A</div>
        <div style="font-size:11px;color:var(--t3)">Mín. ${IbCB.toFixed(1)} A — ${fases===3?'3 polos':'2 polos'}</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Fusible recomendado</div>
        <div style="font-size:28px;font-weight:700;font-family:'DM Mono',monospace;color:var(--info)">${fusRec} A</div>
        <div style="font-size:11px;color:var(--t3)">Mín. ${IbFus.toFixed(1)} A</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Corriente de cc. estimada</div>
        <div style="font-size:22px;font-weight:700;font-family:'DM Mono',monospace;color:var(--err)">${IccKA.toFixed(2)} kA</div>
        <div style="font-size:11px;color:var(--t3)">Tx: ${kvaCC} kVA · Z: ${Zpct}%</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Poder de ruptura mínimo</div>
        <div style="font-size:22px;font-weight:700;font-family:'DM Mono',monospace;color:var(--ok)">${prKA} kA</div>
        <div style="font-size:11px;color:var(--t3)">Según Icc calculada</div>
      </div>
    </div>
    <div style="background:rgba(245,200,0,.06);border:1px solid rgba(245,200,0,.2);border-radius:8px;padding:12px;font-size:12px;color:var(--t2);margin-bottom:12px">
      <strong style="color:var(--acc)">${esc(f.label)}:</strong> ${esc(f.nota)}
    </div>
  `;

  // Render tags de breakers
  const tagEl = document.getElementById('breaker-tag');
  if (tagEl) {
    tagEl.innerHTML = BREAKERS_STD.map(b => {
      const esRec = b === cbRec;
      const cercano = Math.abs(b - IbCB) < 10;
      return `<span style="display:inline-block;padding:5px 12px;border-radius:6px;font-family:'DM Mono',monospace;font-size:13px;font-weight:${esRec?'700':'500'};
        background:${esRec?'var(--acc)':cercano?'rgba(245,200,0,.15)':'var(--s2)'};
        color:${esRec?'#000':cercano?'var(--acc)':'var(--t2)'};
        border:1px solid ${esRec?'var(--acc)':cercano?'rgba(245,200,0,.3)':'var(--bd)'};
        margin:3px">${b}A</span>`;
    }).join('');
  }
}

// ─── CÁLCULO DE TUBERÍAS ─────────────────────────────────
function calcTuberia() {
  const el = document.getElementById('tb-resultado');
  // Update fill factor label
  const nCond_lbl = parseInt(document.getElementById('tb-ncond')?.value)||1;
  const factorLbl = nCond_lbl===1?0.53:nCond_lbl===2?0.31:0.40;
  const ruleEl = document.getElementById('tb-fill-rule-lbl');
  const factEl = document.getElementById('tb-fill-factor-lbl');
  if(ruleEl) ruleEl.textContent = nCond_lbl===1?'1 conductor':nCond_lbl===2?'2 conductores':'3+ conductores';
  if(factEl) factEl.textContent = (factorLbl*100).toFixed(0)+'%';
  if (!el) return;
  const tipo   = document.getElementById('tb-tipo').value;
  const nCond  = parseInt(document.getElementById('tb-ncond').value) || 1;
  const awg    = document.getElementById('tb-awg').value;
  const aisl   = document.getElementById('tb-aislamiento').value;

  const areaCond = THHN_AREA[awg];
  if (!areaCond) { el.innerHTML = '<p style="color:var(--t3)">Selecciona un calibre válido.</p>'; return; }

  const totalArea = areaCond * nCond;
  // Factor de llenado NEC: 1 cond=53%, 2=31%, 3+=40%
  const factor = nCond === 1 ? 0.53 : nCond === 2 ? 0.31 : 0.40;
  const areaConduitMin = totalArea / factor;

  // Buscar conduit adecuado
  const tabla = CONDUIT_AREA[tipo] || CONDUIT_AREA.EMT;
  let conduitSel = tabla.find(([nom, area]) => area * factor >= totalArea);
  if (!conduitSel) conduitSel = tabla[tabla.length - 1];

  const [nomSel, areaSel] = conduitSel;
  const pctLlenado = (totalArea / areaSel * 100);
  const colorFill = pctLlenado > factor*100 ? 'var(--err)' : 'var(--ok)';

  el.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin-bottom:16px">
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Conductores</div>
        <div style="font-size:24px;font-weight:700;font-family:'DM Mono',monospace;color:var(--t1)">${nCond} × AWG ${awg}</div>
        <div style="font-size:11px;color:var(--t3)">${aisl} — ${areaCond} mm² c/u</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Área total conductores</div>
        <div style="font-size:24px;font-weight:700;font-family:'DM Mono',monospace;color:var(--acc)">${totalArea.toFixed(1)} mm²</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px;border:1px solid rgba(245,200,0,.3)">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">Conduit recomendado (${tipo})</div>
        <div style="font-size:28px;font-weight:700;font-family:'DM Mono',monospace;color:var(--acc)">${nomSel}</div>
        <div style="font-size:11px;color:var(--t3)">Área interna: ${areaSel.toFixed(1)} mm² — Llenado máx: ${(factor*100).toFixed(0)}%</div>
      </div>
      <div style="background:var(--s2);border-radius:10px;padding:14px">
        <div style="font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px">% de llenado real</div>
        <div style="font-size:24px;font-weight:700;font-family:'DM Mono',monospace;color:${colorFill}">${pctLlenado.toFixed(1)}%</div>
        <div style="height:8px;background:var(--s3);border-radius:4px;margin-top:6px;overflow:hidden">
          <div style="width:${Math.min(pctLlenado,100)}%;height:100%;background:${colorFill};border-radius:4px;transition:width .4s"></div>
        </div>
      </div>
    </div>
    <div style="background:rgba(59,130,246,.08);border:1px solid rgba(59,130,246,.2);border-radius:8px;padding:12px;font-size:12px;color:var(--t2)">
      <strong style="color:var(--info)">NEC Chapter 9 Table 1:</strong> Con ${nCond} conductor${nCond>1?'es':''}, el llenado máximo permitido es <strong>${(factor*100).toFixed(0)}%</strong> del área interna del conduit.
      Área mínima requerida: <strong style="color:var(--acc)">${areaConduitMin.toFixed(1)} mm²</strong>
    </div>
  `;
}

// ── Estado compartir granular ──────────────────────────────
let miCompartir=false; // legacy - keep for compatibility
let miCompartirCots=false;
let miCompartirClis=false;
let miCompartirCon=[];   // [] = todos, [id,id,...] = solo esos
let equipoUsuarios=[];   // lista de usuarios del equipo

function _actualizarToggleCompartir(){
  // legacy toggle (ya no se usa en UI pero se mantiene por compatibilidad)
  const tog=document.getElementById('eq-share-toggle');
  const knob=document.getElementById('eq-share-knob');
  const lbl=document.getElementById('eq-share-lbl');
  if(tog)tog.style.background=miCompartir?'var(--ok)':'var(--s4)';
  if(knob){knob.style.left=miCompartir?'18px':'3px';knob.style.background=miCompartir?'#fff':'var(--t3)';}
  if(lbl){lbl.textContent=miCompartir?'Activado':'Desactivado';lbl.style.color=miCompartir?'var(--ok)':'var(--t3)';}
}

function _actualizarTogglesGranulares(){
  const setToggle=(togId,knobId,lblId,val)=>{
    const tog=document.getElementById(togId);
    const knob=document.getElementById(knobId);
    const lbl=document.getElementById(lblId);
    if(tog)tog.style.background=val?'var(--ok)':'var(--s4)';
    if(knob){knob.style.left=val?'18px':'3px';knob.style.background=val?'#fff':'var(--t3)';}
    if(lbl){lbl.textContent=val?'Activado':'Desactivado';lbl.style.color=val?'var(--ok)':'var(--t3)';}
  };
  setToggle('eq-toggle-cots','eq-knob-cots','eq-lbl-cots',miCompartirCots);
  setToggle('eq-toggle-clis','eq-knob-clis','eq-lbl-clis',miCompartirClis);
  const wrap=document.getElementById('eq-usuarios-wrap');
  if(wrap)wrap.style.display=(miCompartirCots||miCompartirClis)?'block':'none';
}

async function toggleCompartirTipo(tipo){
  if(tipo==='cotizaciones') miCompartirCots=!miCompartirCots;
  else if(tipo==='clientes') miCompartirClis=!miCompartirClis;
  _actualizarTogglesGranulares();
  // Cargar lista de usuarios si hace falta
  if((miCompartirCots||miCompartirClis)&&!equipoUsuarios.length) await _cargarEquipoUsuarios();
  _renderUsuariosLista();
  // Auto-guardar el toggle inmediatamente
  await _guardarCompartir();
}

async function _cargarEquipoUsuarios(){
  try{
    const r=await api('users?todos=1');
    if(!isErr(r)&&Array.isArray(r)) equipoUsuarios=r.filter(u=>u.id!==usuario?.id&&u.activo!==false);
  }catch(e){}
}

function _renderUsuariosLista(){
  const el=document.getElementById('eq-usuarios-lista');
  if(!el)return;
  if(!equipoUsuarios.length){el.innerHTML=`<span style="font-size:12px;color:var(--t3)">No hay otros usuarios en el equipo</span>`;return;}
  el.innerHTML=equipoUsuarios.map(u=>{
    const sel=miCompartirCon.includes(u.id);
    return `<div onclick="_toggleUsuarioCon(${u.id})" style="cursor:pointer;display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:8px;border:1px solid ${sel?'var(--acc)':'var(--bd2)'};background:${sel?'var(--acc-dim,rgba(200,160,0,.12))':'var(--s2)'}; transition:.15s">
      <div style="width:18px;height:18px;border-radius:50%;background:var(--s3);border:1px solid var(--bd2);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:var(--t2)">${(u.nombre||'?')[0].toUpperCase()}</div>
      <span style="font-size:12px;font-weight:${sel?'600':'400'};color:${sel?'var(--acc)':'var(--t2)'}">${esc(u.nombre)}</span>
      ${sel?'<i data-lucide="check" style="width:12px;height:12px;color:var(--acc)"></i>':''}
    </div>`;
  }).join('');
  refreshIcons();
}

function _toggleUsuarioCon(id){
  if(miCompartirCon.includes(id)) miCompartirCon=miCompartirCon.filter(x=>x!==id);
  else miCompartirCon.push(id);
  _renderUsuariosLista();
}

let _guardarCompartirTimer=null;
async function _guardarCompartir(){
  // Debounce: esperar 400ms antes de enviar, para evitar múltiples PUTs seguidos
  return new Promise((resolve)=>{
    clearTimeout(_guardarCompartirTimer);
    _guardarCompartirTimer=setTimeout(async()=>{
      if(!usuario?.id){resolve(false);return;}
      const body={
        compartir_cotizaciones:miCompartirCots,
        compartir_clientes:miCompartirClis,
        // El servidor espera compartir_con como JSON string, no como array
        compartir_con:JSON.stringify(miCompartirCon||[]),
        // Campo legacy para compatibilidad con versiones anteriores del API
        compartir_datos:!!(miCompartirCots||miCompartirClis)
      };
      const r=await api(`users?id=${usuario.id}`,{method:'PUT',body:JSON.stringify(body)});
      if(isErr(r)){toast(r.msg||'Error al guardar preferencias','err');resolve(false);return;}
      miCompartir=miCompartirCots||miCompartirClis;
      resolve(true);
    },400);
  });
}

async function guardarPrefsCompartir(){
  const ok=await _guardarCompartir();
  if(ok){toast('✨ Preferencias guardadas','ok');cargarEquipo();}
}

// legacy - mantenido por compatibilidad
async function toggleCompartirDatos(){
  miCompartirCots=!miCompartir;
  miCompartirClis=!miCompartir;
  const ok=await _guardarCompartir();
  if(ok){
    miCompartir=miCompartirCots;
    _actualizarToggleCompartir();
    _actualizarTogglesGranulares();
    toast(miCompartir?'✨ Tus datos ahora son visibles para el equipo':'Datos privados. Ya no se comparten.','info');
    cargarEquipo();
  }
}

async function cargarEquipo(){
  // Cargar estado del usuario actual
  const ru=await api('users?todos=1');
  if(!isErr(ru)&&Array.isArray(ru)){
    const yo=ru.find(u=>u.id===usuario?.id);
    if(yo){
      miCompartirCots=!!(yo.compartir_cotizaciones??yo.compartir_datos);
      miCompartirClis=!!(yo.compartir_clientes??yo.compartir_datos);
      miCompartirCon=Array.isArray(yo.compartir_con)?yo.compartir_con:[];
      miCompartir=miCompartirCots||miCompartirClis;
      _actualizarToggleCompartir();
      _actualizarTogglesGranulares();
    }
    equipoUsuarios=ru.filter(u=>u.id!==usuario?.id&&u.activo!==false);
    if(miCompartirCots||miCompartirClis) _renderUsuariosLista();
  }

  const [rq,rc]=await Promise.all([api('quotes?equipo=1'),api('clients?equipo=1')]);

  // Tabla cotizaciones compartidas (con botón editar)
  const tblCots=document.getElementById('tbl-eq-cots');
  if(tblCots){
    if(isErr(rq)||!Array.isArray(rq)||!rq.length){
      tblCots.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="file-text" style="width:36px;height:36px"></i></div><p>Ningún usuario ha compartido cotizaciones todavía</p></div>';
    } else {
      tblCots.innerHTML=`<table class="tc tc-eqc"><thead><tr><th>N°</th><th>Título / Cliente</th><th>Estado</th><th>Total</th><th>Usuario</th><th>Acciones</th></tr></thead>
        <tbody>${rq.map(c=>`<tr>
          <td class="tc-cod" style="font-size:11px;color:var(--t3)">${esc(c.numero||'—')}</td>
          <td class="tc-tit"><div style="font-weight:500;color:var(--t1)">${esc(c.titulo||'—')}</div><div style="font-size:11px;color:var(--t3)">${esc(c.cliente_nombre||'Sin cliente')}</div></td>
          <td class="tc-est"><span class="badge est-${esc(c.estado)} ${c.estado==='aprobada'?'ok':c.estado==='rechazada'?'err':'warn'}">${esc(c.estado||'—')}</span></td>
          <td class="tc-val" style="font-weight:600">$${(+c.total||0).toFixed(2)}</td>
          <td class="tc-dato" data-l="Usuario" style="font-size:12px;color:var(--t3)">${esc(c.usuario_nombre||'—')}</td>
          <td class="tc-acc"><button class="btn btn-ghost" style="height:28px;font-size:11px;padding:0 8px" onclick="editarCotCompartida(${c.id})"><i data-lucide="pencil" style="width:13px;height:13px"></i> Editar</button></td>
        </tr>`).join('')}</tbody></table>`;
    }
    refreshIcons();
  }

  // Tabla clientes compartidos
  const tblClis=document.getElementById('tbl-eq-clis');
  if(tblClis){
    if(isErr(rc)||!Array.isArray(rc)||!rc.length){
      tblClis.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="users" style="width:36px;height:36px"></i></div><p>Ningún usuario ha compartido clientes todavía</p></div>';
    } else {
      tblClis.innerHTML=`<table class="tc tc-cli"><thead><tr><th>Nombre</th><th>Empresa</th><th>Teléfono</th><th>Email</th><th>Compartido por</th></tr></thead>
        <tbody>${rc.map(c=>`<tr>
          <td class="tc-tit" style="font-weight:500"><span class="tc-av">${inicial(c.nombre)}</span>${esc(c.nombre)}</td>
          <td class="tc-sub" style="color:var(--t2)">${esc(c.empresa||'—')}</td>
          <td class="tc-dato" data-l="Teléfono" style="color:var(--t3)">${enlaceHTML('tel',c.telefono)}</td>
          <td class="tc-dato" data-l="Correo" style="color:var(--t3)">${enlaceHTML('mailto',c.email)}</td>
          <td class="tc-dato" data-l="Compartido por" style="font-size:12px;color:var(--t3)">${esc(c.usuario_nombre||'—')}</td>
        </tr>`).join('')}</tbody></table>`;
    }
    // Merge shared clients into clis for search
    _mergeClientesCompartidos(rc);
    refreshIcons();
  }
}

// Merge clientes compartidos en el array global clis para que el buscador los encuentre
let _clisCompartidasIds=new Set();
function _mergeClientesCompartidos(compartidos){
  if(!Array.isArray(compartidos)||!compartidos.length)return;
  const nuevos=compartidos.filter(c=>!clis.some(x=>x.id===c.id));
  if(nuevos.length){
    clis=[...clis,...nuevos.map(c=>({...c,_compartido:true,_compartidoPor:c.usuario_nombre}))];
    nuevos.forEach(c=>_clisCompartidasIds.add(c.id));
  }
}

// Editar cotización compartida de otro usuario (abre en el editor)
async function editarCotCompartida(id){
  // Carga la cotización usando el endpoint equipo para permitir acceso
  const r=await api(`quotes?id=${id}&equipo=1`);
  if(isErr(r)){toast(r.msg||'No se pudo cargar la cotización','err');return;}
  // Reutilizamos la lógica de prepEditarCot pero con datos ya cargados
  cotEditandoId=id;
  limpiarCot(false);
  sSet('nc-numero',r.numero||'');
  sSet('nc-fecha',fechaLocalISO(r.creado_en));
  sSet('nc-validez',r.validez_dias||30);
  sSet('nc-cliente-id',r.cliente_id||'');
  sSet('nc-cliente',r.cliente_nombre?r.cliente_nombre+(r.cliente_empresa?` / ${r.cliente_empresa}`:''):r.titulo||'');
  sSet('nc-ruc',r.cliente_ruc||'');
  sSet('nc-telefono',r.cliente_telefono||'');
  sSet('nc-email',r.cliente_email||'');
  sSet('nc-direccion',r.cliente_direccion||'');
  const notasRaw=r.notas||'';
  sSet('nc-notas',notasRaw.split('\n').filter(l=>!l.startsWith('Forma de pago:')).join('\n').trim());
  sSet('nc-descripcion',r.descripcion||'');
  sSet('nc-descuento',r.descuento_pct||0);
  setIvaGlobal(!(r.items||[]).length||r.items.some(it=>ivaPctItem(it,r)>0));
  cotItems=(r.items||[]).map(it=>({material_id:it.material_id||null,descripcion:it.descripcion||it.material_nombre||'',cantidad:parseFloat(it.cantidad)||1,unidad:it.unidad||it.material_unidad||'unidad',precio_unitario:parseFloat(it.precio_unitario)||0,iva_pct:ivaPctItem(it,r),tiene_iva:ivaPctItem(it,r)>0}));
  cotAdic=[];
  renderItems();renderAdic();calcTotals();
  ir('nueva-cot');irSubTab('cotizacion');
  const eyebrow=document.querySelector('.nc-eyebrow');
  const title=document.querySelector('.nc-title');
  if(eyebrow)eyebrow.textContent='Editando cotización compartida';
  if(title)title.innerHTML=`<i data-lucide="pencil" style="width:26px;height:26px;stroke-width:2;color:var(--acc)"></i> ${esc(r.numero||'Cotización')}`;
  refreshIcons();
  toast(`Editando "${r.numero}" de ${r.usuario_nombre||'otro usuario'}. Guarda para actualizar.`,'info');
}

// ═══════════════════════════════════════════════════════════════
// CALIBRADOR DE CABLES — GUARDAR / HISTORIAL / PDF
// Reutiliza el endpoint electrical-projects/index (Neon PostgreSQL)
// tipo='cable_calc' diferencia estas filas del balance de cargas
// ═══════════════════════════════════════════════════════════════

// ── Badge de conexión propio del calibrador ────────────────────
function _updateCcDbBadge(status){
  const b=document.getElementById('cc-db-badge');
  if(!b)return;
  if(status==='ok'){b.className='db-status-badge db-ok';b.innerHTML='<span class="db-pulse"></span> BD conectada';}
  else if(status==='err'){b.className='db-status-badge db-err';b.innerHTML='<span class="db-pulse"></span> Sin BD';}
  else{b.className='db-status-badge db-loading';b.innerHTML='<span class="db-pulse"></span> Conectando…';}
}

// ── Recolecta todos los inputs del cálculo actual ──────────────
function _ccSnapshot(){
  return {
    sistema:    window._ccSistema||'120/240',
    circuito:   document.getElementById('cc-circuito')?.value||'mono-ll',
    instalacion:document.getElementById('cc-instalacion')?.value||'ducto',
    modo:       document.getElementById('modo-btn-pot')?.classList.contains('on')?'potencia':'corriente',
    potencia:   document.getElementById('cc-potencia')?.value||'',
    unidad:     document.getElementById('cc-pot-unit')?.value||'W',
    amperes:    document.getElementById('cc-amperes')?.value||'',
    fp:         document.getElementById('cc-fp')?.value||'',
    motor:      document.getElementById('cc-motor')?.value||'0',
    eff:        document.getElementById('cc-eff')?.value||'',
    temp:       document.getElementById('cc-temp')?.value||'1.0',
    agrup:      document.getElementById('cc-agrup')?.value||'1.0',
    longitud:   document.getElementById('cc-long')?.value||'',
    material:   window._ccMaterial||'Cu',
    tempCol:    window._ccTempCol||'cu90',
    caidaMax:   document.getElementById('cc-caida-max')?.value||'3',
  };
}

// ── Restaura todos los inputs desde un snapshot ────────────────
function _ccRestore(snap){
  if(!snap)return;
  setSistema(snap.sistema||'120/240');
  const circ=document.getElementById('cc-circuito');
  if(circ){circ.value=snap.circuito||'mono-ll';}
  const inst=document.getElementById('cc-instalacion');
  if(inst)inst.value=snap.instalacion||'ducto';
  setModoCable(snap.modo||'potencia');
  if(snap.modo==='potencia'){
    document.getElementById('cc-potencia').value=snap.potencia||'';
    const pu=document.getElementById('cc-pot-unit');if(pu)pu.value=snap.unidad||'W';
  }else{
    document.getElementById('cc-amperes').value=snap.amperes||'';
  }
  document.getElementById('cc-fp').value=snap.fp||'';
  const mot=document.getElementById('cc-motor');if(mot){mot.value=snap.motor||'0';toggleEff();}
  document.getElementById('cc-eff').value=snap.eff||'';
  const tmp=document.getElementById('cc-temp');if(tmp)tmp.value=snap.temp||'1.0';
  const agr=document.getElementById('cc-agrup');if(agr)agr.value=snap.agrup||'1.0';
  document.getElementById('cc-long').value=snap.longitud||'';
  setMaterial(snap.material||'Cu');
  setTempCol(snap.tempCol||'cu90');
  document.getElementById('cc-caida-max').value=snap.caidaMax||'3';
  onCaidaInput();
  calcCable();
}

// ── Genera texto resumen corto del snapshot ────────────────────
function _ccResumenSnap(snap){
  if(!snap)return '—';
  const modo=snap.modo==='corriente'?`${snap.amperes||'—'} A`:`${snap.potencia||'—'} ${snap.unidad||'W'}`;
  return `${SISTEMAS_EC[snap.sistema]?.label||snap.sistema} · ${modo} · ${snap.longitud||'—'} m · ${(TEMPCOL_MAP[snap.tempCol]||TEMPCOL_MAP['cu90']).label}`;
}

// ── Abre modal de guardar ──────────────────────────────────────
function abrirGuardarCalcCable(){
  const snap=_ccSnapshot();
  const res=document.getElementById('cc-resultado');
  const tieneRes=res&&res.textContent.trim().length>10;
  if(!tieneRes){toast('Completa el cálculo antes de guardar','err');return;}
  document.getElementById('cc-guardar-nombre').value='';
  document.getElementById('cc-guardar-cliente').value='';
  document.getElementById('cc-guardar-notas').value='';
  document.getElementById('cc-guardar-err').className='alert err';
  document.getElementById('cc-guardar-preview-body').textContent=_ccResumenSnap(snap);
  openModal('m-cc-guardar');
}

// ── Confirma y guarda en Neon/Vercel ──────────────────────────
async function confirmarGuardarCalcCable(){
  const nombre=(document.getElementById('cc-guardar-nombre')?.value||'').trim();
  const cliente=(document.getElementById('cc-guardar-cliente')?.value||'').trim();
  const notas=(document.getElementById('cc-guardar-notas')?.value||'').trim();
  const errEl=document.getElementById('cc-guardar-err');
  if(!nombre){errEl.textContent='El nombre es obligatorio';errEl.classList.add('show');document.getElementById('cc-guardar-nombre').focus();return;}
  errEl.classList.remove('show');
  setBL('btn-cc-guardar-ok',true);
  _updateCcDbBadge('loading');
  const snap=_ccSnapshot();
  const payload={
    nombre,
    cliente,
    ubicacion: notas,
    tipo: 'cable_calc',
    temp_f: snap.temp||'1.0',
    sistema: snap.sistema||'120/240',
    cargas: [snap],   // reutilizamos el campo JSONB para el snapshot
  };
  try{
    const r=await api('electrical-projects',{method:'POST',body:JSON.stringify(payload)});
    if(isErr(r)){
      errEl.textContent=r?.msg||'Error al guardar en la base de datos';
      errEl.classList.add('show');
      _updateCcDbBadge('err');
    }else{
      closeModal('m-cc-guardar');
      _updateCcDbBadge('ok');
      toast('✅ Cálculo guardado en PostgreSQL','ok');
    }
  }catch(e){
    errEl.textContent='Error de conexión con el servidor';
    errEl.classList.add('show');
    _updateCcDbBadge('err');
  }
  setBL('btn-cc-guardar-ok',false,'Guardar en BD');
}

// ── Cache de cálculos cargados (evita re-fetch al cargar) ──────
let _ccCalcsCache = [];

// ── Helper: extrae y parsea el campo cargas de forma robusta ───
// Maneja: null, string simple, string doble-serializado, array, objeto directo
function _parseCargasField(raw){
  if(raw === null || raw === undefined) return [];
  if(Array.isArray(raw)) return raw;
  if(typeof raw === 'object') return [raw];
  if(typeof raw === 'string'){
    let parsed;
    try{ parsed = JSON.parse(raw); }catch(e){ return []; }
    if(typeof parsed === 'string'){
      try{ parsed = JSON.parse(parsed); }catch(e){ return []; }
    }
    if(Array.isArray(parsed)) return parsed;
    if(parsed && typeof parsed === 'object') return [parsed];
  }
  return [];
}

// ── Abre modal con historial desde BD ─────────────────────────
async function abrirHistorialCalcCable(){
  openModal('m-cc-historial');
  const listEl=document.getElementById('cc-historial-list');
  listEl.innerHTML='<div class="loading"><div class="spin"></div><p>Cargando desde PostgreSQL…</p></div>';
  _updateCcDbBadge('loading');
  try{
    const r=await api('electrical-projects');
    if(isErr(r)){
      listEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--err)">${r?.msg||'Error al cargar historial'}</div>`;
      _updateCcDbBadge('err');
      return;
    }
    _updateCcDbBadge('ok');
    const todos = Array.isArray(r) ? r : (r?.data ? r.data : (r ? [r] : []));
    const calcs = todos.filter(p=>p.tipo==='cable_calc');
    // Guardar en caché para usarlo al cargar sin re-fetch
    _ccCalcsCache = calcs;
    // DEBUG: ver estructura real del primer registro
    if(calcs.length){
      const sample = calcs[0];
      console.log('[CC-DEBUG] Primer registro:', JSON.stringify({
        id: sample.id,
        nombre: sample.nombre,
        tipo: sample.tipo,
        cargasType: typeof sample.cargas,
        cargasIsArray: Array.isArray(sample.cargas),
        cargasPreview: JSON.stringify(sample.cargas)?.slice(0,120)
      }));
    }
    if(!calcs.length){
      listEl.innerHTML=`<div style="text-align:center;padding:32px;color:var(--t3)">
        <i data-lucide="inbox" style="width:36px;height:36px;display:block;margin:0 auto 10px"></i>
        <p style="font-size:13px">No hay cálculos guardados aún.</p>
        <p style="font-size:12px;margin-top:4px">Usa el botón <strong style="color:var(--acc)">Guardar</strong> después de calcular.</p>
      </div>`;
      refreshIcons();return;
    }
    calcs.sort((a,b)=>new Date(b.created_at||b.creado_en||0)-new Date(a.created_at||a.creado_en||0));
    listEl.innerHTML=`<div style="display:flex;flex-direction:column;gap:10px">
      ${calcs.map(c=>{
        const cargasArr = _parseCargasField(c.cargas);
        const snap = cargasArr[0] || {};
        const fecha=c.created_at||c.creado_en?new Date(c.created_at||c.creado_en).toLocaleDateString('es-EC',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
        return`<div style="background:var(--s2);border:1px solid var(--bd);border-radius:12px;padding:14px 16px;display:flex;align-items:flex-start;gap:12px">
          <div style="width:36px;height:36px;border-radius:9px;background:rgba(245,200,0,.1);display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--acc)">
            <i data-lucide="cable" style="width:18px;height:18px"></i>
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:13px;color:var(--t1);margin-bottom:2px">${esc(c.nombre)}</div>
            ${c.cliente?`<div style="font-size:12px;color:var(--t3);margin-bottom:2px">📁 ${esc(c.cliente)}</div>`:''}
            ${c.ubicacion?`<div style="font-size:11px;color:var(--t3);margin-bottom:4px">📝 ${esc(c.ubicacion)}</div>`:''}
            <div style="font-size:11px;color:var(--t3);font-family:'DM Mono',monospace">${esc(_ccResumenSnap(snap))}</div>
            <div style="font-size:10px;color:var(--t3);margin-top:4px">🕒 ${fecha}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0">
            <button type="button" class="btn btn-acc btn-sm" onclick="cargarCalcCable(${c.id})" title="Cargar este cálculo">
              <i data-lucide="upload" style="width:13px;height:13px"></i> Cargar
            </button>
            <button type="button" class="btn btn-danger btn-sm" onclick="eliminarCalcCable(${c.id},this)" title="Eliminar">
              <i data-lucide="trash-2" style="width:13px;height:13px"></i>
            </button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
    refreshIcons();
  }catch(e){
    listEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--err)">Error de conexión</div>`;
    _updateCcDbBadge('err');
  }
}

// ── Carga un cálculo desde caché (sin re-fetch) ────────────────
async function cargarCalcCable(id){
  closeModal('m-cc-historial');

  // 1. Buscar en caché local primero (ya fue cargado al abrir el historial)
  let record = _ccCalcsCache.find(c => String(c.id) === String(id));

  // 2. Si no está en caché, re-fetch de toda la lista y buscar por id
  if(!record){
    toast('Cargando cálculo…','info');
    const r = await api('electrical-projects');
    if(isErr(r)){ toast(r?.msg||'Error al cargar cálculo','err'); return; }
    const todos = Array.isArray(r) ? r : (r?.data ? r.data : []);
    _ccCalcsCache = todos.filter(p => p.tipo === 'cable_calc');
    record = _ccCalcsCache.find(c => String(c.id) === String(id));
  }

  if(!record){ toast('No se encontró el registro en la base de datos','err'); return; }

  // 3. Parsear el campo cargas de forma ultra-robusta
  const cargasArr = _parseCargasField(record.cargas);

  // 4. Intentar obtener el snapshot — el primero del array o el campo directamente
  let snap = cargasArr[0] || null;

  // 5. Si sigue siendo null, intentar parsear record.cargas como snapshot directo
  if(!snap && record.cargas){
    snap = _parseCargasField(record.cargas)[0] || null;
  }

  if(!snap || typeof snap !== 'object'){
    // Último recurso: intentar re-parsear todo el registro como snapshot
    // por si el backend devuelve los datos con estructura diferente
    const keys = ['sistema','circuito','longitud','material','tempCol','potencia','amperes'];
    const esSnap = keys.some(k => k in record);
    if(esSnap){ snap = record; }
  }

  if(!snap){
    toast('No se encontraron datos de cálculo en este registro','err');
    return;
  }

  _ccRestore(snap);
  irCalcTab('cables');
  toast(`✅ Cálculo "${record.nombre}" cargado`,'ok');
}

// ── Elimina un cálculo de la BD ────────────────────────────────
async function eliminarCalcCable(id, btnEl){
  if(!confirm('¿Eliminar este cálculo? La acción no se puede deshacer.'))return;
  if(btnEl){btnEl.disabled=true;btnEl.textContent='…';}
  const r=await api(`electrical-projects?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r?.msg||'Error al eliminar','err');if(btnEl){btnEl.disabled=false;btnEl.innerHTML='<i data-lucide="trash-2" style="width:13px;height:13px"></i>';refreshIcons();}return;}
  toast('Cálculo eliminado','ok');
  abrirHistorialCalcCable();
}

// ═══════════════════════════════════════════════════════════════
// EXPORTAR PDF — CALIBRADOR DE CABLES
// ═══════════════════════════════════════════════════════════════
async function exportarPDFCable(){
  const resEl=document.getElementById('cc-resultado');
  if(!resEl||!resEl.textContent.trim().length||resEl.textContent.includes('Ingresa los valores')){
    toast('Completa el cálculo antes de exportar','err');return;
  }
  const snap=_ccSnapshot();
  const fecha=new Date().toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'});
  const tempColInfo=TEMPCOL_MAP[snap.tempCol||'cu90']||TEMPCOL_MAP['cu90'];
  const sisInfo=SISTEMAS_EC[snap.sistema]||SISTEMAS_EC['120/240'];

  _mostrarLoadingPdf('Preparando documento…');
  _actualizarLoadingPdf('Cargando logo…',20);
  const logoImg=await cargarLogoBase64();
  _actualizarLoadingPdf('Calculando resultados…',40);

  const sys=snap.sistema||'120/240';
  const cfg=SISTEMAS_EC[sys]||SISTEMAS_EC['120/240'];
  const circuito=snap.circuito||'mono-ll';
  const material=snap.material||'Cu';
  const fp=parseFloat(snap.fp)||0.9;
  const eff=parseFloat(snap.eff)||0.85;
  const tempF=parseFloat(snap.temp)||1.0;
  const agrupF=parseFloat(snap.agrup)||1.0;
  const tipoMotor=parseInt(snap.motor)||0;
  const longitud=parseFloat(snap.longitud)||1;
  const caidaMax=parseFloat(snap.caidaMax)||3;
  let tension=cfg.tension,nFases=cfg.fases;
  if(sys==='120/240'){tension=circuito==='mono-ln'?120:240;nFases=1;}
  else if(sys==='380'){tension=circuito==='tri-fn'?220:380;nFases=circuito==='tri-fn'?1:3;}
  let Ic=0;
  if(snap.modo==='corriente'){Ic=parseFloat(snap.amperes)||0;}
  else{let Wp=parseFloat(snap.potencia)||0;const pu=snap.unidad||'W';
    if(pu==='kW')Wp*=1000;if(pu==='HP')Wp*=746;if(pu==='kVA')Wp*=1000;
    const sq=nFases===3?Math.sqrt(3):1;Ic=Wp/(tension*sq*fp*(pu==='HP'?eff:1));}
  const factorMotor=(tipoMotor===1||tipoMotor===2)?1.25:1.0;
  const IdCorr=Ic*factorMotor/(tempF*agrupF);
  const tempColKey=snap.tempCol||'cu90';
  const colIdx=(TEMPCOL_MAP[tempColKey]||TEMPCOL_MAP['cu90']).idx;
  const awgPorAmp=AWG_TABLE.find(r=>r[colIdx]!=null&&r[colIdx]>=IdCorr)||AWG_TABLE[AWG_TABLE.length-1];
  const rho=material==='Cu'?0.0172:0.0282;
  let awgFinal=awgPorAmp,caidaReal=0;
  if(awgPorAmp){
    const R0=rho*longitud/awgPorAmp[1],Vd0=Ic*R0*2;caidaReal=(Vd0/tension)*100;
    if(caidaReal>caidaMax){
      const aMin=(rho*longitud*Ic*2)/(tension*caidaMax/100);
      const cand=AWG_TABLE.find(r=>r[1]>=aMin&&r[colIdx]!=null);
      if(cand){awgFinal=cand;const R2=rho*longitud/cand[1];caidaReal=(Ic*R2*2/tension)*100;}
    }
  }
  const IbMin=Ic*((tipoMotor===1||tipoMotor===2)?2.5:1.25);
  const brkRec=BREAKERS_STD.find(b=>b>=IbMin)||BREAKERS_STD[BREAKERS_STD.length-1];
  const polos=nFases===3?'3 polos':'2 polos';
  const caidaOk=caidaReal<=caidaMax;

  _actualizarLoadingPdf('Generando PDF…',60);
  const {jsPDF}=window.jspdf;
  const doc=new jsPDF({unit:'mm',format:'a4',orientation:'portrait'});
  const PW=doc.internal.pageSize.getWidth(),PH=doc.internal.pageSize.getHeight();
  const mg=14,cw=PW-mg*2;

  const _secT=(t,y,color)=>{
    doc.setFillColor(...(color||[245,200,0]));doc.rect(mg,y,3,5.5,'F');
    doc.setFontSize(9);doc.setFont('helvetica','bold');doc.setTextColor(55,65,81);
    doc.text(t,mg+5,y+4.5);return y+10;
  };

  let y=14;
  if(logoImg)doc.addImage(logoImg,'JPEG',mg,y,22,22);
  const tx=logoImg?mg+26:mg;
  doc.setFontSize(18);doc.setFont('helvetica','bold');doc.setTextColor(0,0,0);doc.text('SEST',tx,y+8);
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(100,100,100);
  doc.text('Servicios Eléctricos y Seguridad Tapia',tx,y+14);
  if(usuario?.nombre)doc.text('Elaborado por: '+usuario.nombre,tx,y+19);
  doc.setFont('helvetica','bold');doc.setFontSize(12);doc.setTextColor(0,0,0);
  doc.text('CÁLCULO DE CONDUCTOR AWG',PW-mg,y+8,{align:'right'});
  doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(100,100,100);
  doc.text('NEC 310.15(B)(16) · NTE INEN 2345',PW-mg,y+14,{align:'right'});
  doc.text(fecha,PW-mg,y+20,{align:'right'});
  doc.setDrawColor(245,200,0);doc.setLineWidth(0.8);doc.line(mg,y+25,PW-mg,y+25);
  y+=30;

  y=_secT('1. PARÁMETROS DE ENTRADA',y);
  const params=[
    ['Sistema',sisInfo.label||snap.sistema],
    [snap.modo==='corriente'?'Corriente entrada':'Potencia carga',snap.modo==='corriente'?(snap.amperes||'—')+' A':(snap.potencia||'—')+' '+(snap.unidad||'W')],
    ['Aislamiento',tempColInfo.label],
    ['Longitud',(snap.longitud||'—')+' m'],
    ['Factor potencia',(snap.fp||'—')+' cosφ'],
    ['Caída tensión máx.',(snap.caidaMax||'—')+'%'],
    ['Factor temperatura',snap.temp||'1.0'],
    ['Factor agrupamiento',snap.agrup||'1.0'],
    ['Tipo instalación',snap.instalacion||'—']
  ];
  const pC=3,pW=(cw-(pC-1)*3)/pC,pH=15;
  params.forEach((p,i)=>{
    const col=i%pC,row=Math.floor(i/pC),bx=mg+col*(pW+3),by=y+row*(pH+3);
    doc.setFillColor(249,250,251);doc.roundedRect(bx,by,pW,pH,2,2,'F');
    doc.setDrawColor(220,220,220);doc.setLineWidth(0.15);doc.roundedRect(bx,by,pW,pH,2,2,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(String(p[0]).toUpperCase(),bx+pW/2,by+4.5,{align:'center'});
    doc.setFontSize(9);doc.setFont('helvetica','bold');doc.setTextColor(17,24,39);
    const vls=doc.splitTextToSize(String(p[1]),pW-4);
    doc.text(vls,bx+pW/2,by+10,{align:'center'});
  });
  y+=Math.ceil(params.length/pC)*(pH+3)+6;

  y=_secT('2. RESULTADO DEL CÁLCULO',y);
  const rDefs=[
    {l:'Calibre Final AWG',v:awgFinal?'AWG '+awgFinal[0]:'—',s:awgFinal?awgFinal[1].toFixed(2)+' mm²':'',f:[255,251,235],c:[180,130,0]},
    {l:'Corriente de diseño',v:IdCorr.toFixed(2)+' A',s:'Con factores aplicados',f:[239,246,255],c:[37,99,235]},
    {l:'Caída de tensión',v:caidaReal.toFixed(2)+'%',s:caidaOk?'OK – dentro del límite':'Excede '+caidaMax+'%',f:caidaOk?[240,253,244]:[255,242,242],c:caidaOk?[22,163,74]:[220,38,38]},
    {l:'Corriente de carga',v:Ic.toFixed(2)+' A',s:tension+'V · '+(nFases===3?'Trifásico':'Monofásico'),f:[249,250,251],c:[17,24,39]},
    {l:'Breaker recomendado',v:brkRec+' A',s:polos+' · NTE INEN',f:[249,250,251],c:[17,24,39]},
    {l:'Ampacidad del cable',v:awgFinal?awgFinal[colIdx]+' A':'—',s:tempColInfo.label,f:[249,250,251],c:[17,24,39]}
  ];
  const rC=3,rW=(cw-(rC-1)*3)/rC,rH=22;
  rDefs.forEach((r,i)=>{
    const col=i%rC,row=Math.floor(i/rC),bx=mg+col*(rW+3),by=y+row*(rH+3);
    doc.setFillColor(...r.f);doc.roundedRect(bx,by,rW,rH,3,3,'F');
    doc.setDrawColor(200,200,200);doc.setLineWidth(0.2);doc.roundedRect(bx,by,rW,rH,3,3,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(String(r.l).toUpperCase(),bx+rW/2,by+5,{align:'center'});
    doc.setFontSize(14);doc.setFont('helvetica','bold');doc.setTextColor(...r.c);
    doc.text(String(r.v),bx+rW/2,by+14,{align:'center'});
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(90,90,90);
    doc.text(String(r.s),bx+rW/2,by+19.5,{align:'center'});
  });
  y+=Math.ceil(rDefs.length/rC)*(rH+3)+6;

  y=_secT('3. NORMATIVA APLICADA',y);
  const normas=[
    'Ampacidad: NEC 310.15(B)(16) / NTE INEN 2345 · Columna: '+tempColInfo.label,
    'Caída de tensión: ρ = '+(material==='Al'?'0.0282':'0.0172')+' Ω·mm²/m ('+(material==='Al'?'Aluminio':'Cobre')+')',
    'Método de selección: MAX(Criterio Ampacidad, Criterio Caída de Tensión)',
    'Motores: Factor de servicio 1.25 — NEC 430.22',
    'Protecciones: Serie IEC/NTE INEN (Ecuador): 1,2,3,4,6,10,16,20,25,32,40,50,63,80,100,125 A…',
    'Sistema eléctrico: '+(sisInfo.label||snap.sistema)
  ];
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(55,65,81);
  normas.forEach(n=>{const ls=doc.splitTextToSize('• '+n,cw);doc.text(ls,mg,y);y+=ls.length*4.5+1;});

  y+=4;doc.setDrawColor(220,220,220);doc.setLineWidth(0.3);doc.line(mg,y,PW-mg,y);y+=5;
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(160,160,160);

  doc.text('Cálculo conforme a NEC y NTE INEN aplicables en Ecuador',PW/2,y+4.5,{align:'center'});

  _actualizarLoadingPdf('Descargando…',90);
  await guardarPDF(doc, 'Calculo_Cable_AWG_'+new Date().toISOString().slice(0,10)+'.pdf');
  await delayPdf(400);_ocultarLoadingPdf();toast('PDF descargado ✓','ok');
}

// ═══ ALIASES — conectan los botones del calibrador con sus funciones ═══
function guardarCalcCable()      { abrirGuardarCalcCable(); }
function abrirModalCableCalcs()  { abrirHistorialCalcCable(); }
function exportarPDFCableCalc()  { exportarPDFCable(); }

// ═══════════════════════════════════════════════════════════════
// PROTECCIONES — GUARDAR / CARGAR / ELIMINAR / PDF
// tipo = 'proteccion_calc' en la tabla electrical_projects
// ═══════════════════════════════════════════════════════════════
let _prCalcsCache = [];

function _prSnapshot(){
  return {
    Ic:    document.getElementById('pr-Ic')?.value||'',
    tipo:  document.getElementById('pr-tipo')?.value||'gral',
    fases: document.getElementById('pr-fases')?.value||'1',
    v:     document.getElementById('pr-v')?.value||'220',
    kvaCC: document.getElementById('pr-kva-cc')?.value||'150',
    z:     document.getElementById('pr-z')?.value||'5',
  };
}
function _prRestore(snap){
  if(!snap)return;
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  set('pr-Ic',snap.Ic);set('pr-tipo',snap.tipo);set('pr-v',snap.v);set('pr-kva-cc',snap.kvaCC);set('pr-z',snap.z);
  const fasesVal=snap.fases||'1';set('pr-fases',fasesVal);
  const faseBtns=document.querySelectorAll('#calctab-cortocircuito .pf-radio-group .pf-radio-btn');
  faseBtns.forEach(b=>b.classList.remove('on'));
  if(fasesVal==='1'&&faseBtns[0])faseBtns[0].classList.add('on');
  if(fasesVal==='3'&&faseBtns[1])faseBtns[1].classList.add('on');
  calcProtecciones();
}
function _prResumen(snap){
  if(!snap)return '—';
  const TIPO_PR={gral:'Carga General',motor:'Motor AC',transformador:'Transformador',condensador:'Condensadores'};
  return `Ic: ${snap.Ic||'—'} A · ${TIPO_PR[snap.tipo]||snap.tipo} · ${snap.fases==='3'?'Trifásico':'Monofásico'} · ${snap.v||'—'} V`;
}

// ── Modal guardar protección ──────────────────────────────────
function abrirGuardarProteccion(){
  const snap=_prSnapshot();
  if(!snap.Ic||parseFloat(snap.Ic)<=0){toast('Ingresa una corriente de carga válida antes de guardar','err');return;}
  document.getElementById('pr-guardar-nombre').value='';
  document.getElementById('pr-guardar-cliente').value='';
  document.getElementById('pr-guardar-notas').value='';
  document.getElementById('pr-guardar-err').className='alert err';
  document.getElementById('pr-guardar-preview-body').textContent=_prResumen(snap);
  openModal('m-pr-guardar');
}
async function confirmarGuardarProteccion(){
  const nombre=(document.getElementById('pr-guardar-nombre')?.value||'').trim();
  const cliente=(document.getElementById('pr-guardar-cliente')?.value||'').trim();
  const notas=(document.getElementById('pr-guardar-notas')?.value||'').trim();
  const errEl=document.getElementById('pr-guardar-err');
  if(!nombre){errEl.textContent='El nombre es obligatorio';errEl.classList.add('show');document.getElementById('pr-guardar-nombre').focus();return;}
  errEl.classList.remove('show');setBL('btn-pr-guardar-ok',true);
  const snap=_prSnapshot();
  const payload={nombre,cliente,ubicacion:notas,tipo:'proteccion_calc',temp_f:'1.0',sistema:snap.v||'220',cargas:[snap]};
  try{
    const r=await api('electrical-projects',{method:'POST',body:JSON.stringify(payload)});
    if(isErr(r)){errEl.textContent=r?.msg||'Error al guardar';errEl.classList.add('show');}
    else{closeModal('m-pr-guardar');toast('✅ Protección guardada en PostgreSQL','ok');}
  }catch(e){errEl.textContent='Error de conexión';errEl.classList.add('show');}
  setBL('btn-pr-guardar-ok',false,'Guardar en BD');
}

// ── Historial protecciones ────────────────────────────────────
async function abrirHistorialProtecciones(){
  openModal('m-protecciones');
  const listEl=document.getElementById('pr-historial-list');
  listEl.innerHTML='<div class="loading"><div class="spin"></div><p>Cargando desde PostgreSQL…</p></div>';
  try{
    const r=await api('electrical-projects');
    if(isErr(r)){listEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--err)">${r?.msg||'Error al cargar'}</div>`;return;}
    const todos=Array.isArray(r)?r:(r?.data?r.data:[]);
    const calcs=todos.filter(p=>p.tipo==='proteccion_calc');
    _prCalcsCache=calcs;
    if(!calcs.length){
      listEl.innerHTML=`<div style="text-align:center;padding:32px;color:var(--t3)">
        <i data-lucide="inbox" style="width:36px;height:36px;display:block;margin:0 auto 10px"></i>
        <p style="font-size:13px">No hay cálculos guardados.</p>
        <p style="font-size:12px;margin-top:4px">Usa el botón <strong style="color:var(--acc)">Guardar</strong> después de calcular.</p>
      </div>`;refreshIcons();return;
    }
    calcs.sort((a,b)=>new Date(b.created_at||b.creado_en||0)-new Date(a.created_at||a.creado_en||0));
    listEl.innerHTML=`<div style="display:flex;flex-direction:column;gap:10px">
      ${calcs.map(c=>{
        const cargasArr=_parseCargasField(c.cargas);const snap=cargasArr[0]||{};
        const fecha=c.created_at||c.creado_en?new Date(c.created_at||c.creado_en).toLocaleDateString('es-EC',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
        return`<div style="background:var(--s2);border:1px solid var(--bd);border-radius:12px;padding:14px 16px;display:flex;align-items:flex-start;gap:12px">
          <div style="width:36px;height:36px;border-radius:9px;background:rgba(239,68,68,.1);display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--err)">
            <i data-lucide="shield-alert" style="width:18px;height:18px"></i>
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:13px;color:var(--t1);margin-bottom:2px">${esc(c.nombre)}</div>
            ${c.cliente?`<div style="font-size:12px;color:var(--t3);margin-bottom:2px">📁 ${esc(c.cliente)}</div>`:''}
            ${c.ubicacion?`<div style="font-size:11px;color:var(--t3);margin-bottom:4px">📝 ${esc(c.ubicacion)}</div>`:''}
            <div style="font-size:11px;color:var(--t3);font-family:'DM Mono',monospace">${esc(_prResumen(snap))}</div>
            <div style="font-size:10px;color:var(--t3);margin-top:4px">🕒 ${fecha}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0">
            <button type="button" class="btn btn-acc btn-sm" onclick="cargarProteccion(${c.id})" title="Cargar este cálculo">
              <i data-lucide="upload" style="width:13px;height:13px"></i> Cargar
            </button>
            <button type="button" class="btn btn-info btn-sm" onclick="exportarPDFProteccionFromRecord(${c.id})" title="Exportar PDF">
              <i data-lucide="file-down" style="width:13px;height:13px"></i> PDF
            </button>
            <button type="button" class="btn btn-danger btn-sm" onclick="eliminarProteccion(${c.id},this)" title="Eliminar">
              <i data-lucide="trash-2" style="width:13px;height:13px"></i>
            </button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
    refreshIcons();
  }catch(e){listEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--err)">Error de conexión</div>`;}
}
async function cargarProteccion(id){
  closeModal('m-protecciones');
  let record=_prCalcsCache.find(c=>String(c.id)===String(id));
  if(!record){const r=await api('electrical-projects');if(isErr(r)){toast('Error al cargar','err');return;}const todos=Array.isArray(r)?r:(r?.data?r.data:[]);_prCalcsCache=todos.filter(p=>p.tipo==='proteccion_calc');record=_prCalcsCache.find(c=>String(c.id)===String(id));}
  if(!record){toast('No se encontró el registro','err');return;}
  const snap=_parseCargasField(record.cargas)[0]||null;
  if(!snap){toast('Sin datos de cálculo en este registro','err');return;}
  _prRestore(snap);irCalcTab('cortocircuito');toast(`✅ Protección "${record.nombre}" cargada`,'ok');
}
async function eliminarProteccion(id,btnEl){
  if(!confirm('¿Eliminar este cálculo? La acción no se puede deshacer.'))return;
  if(btnEl){btnEl.disabled=true;btnEl.textContent='…';}
  const r=await api(`electrical-projects?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r?.msg||'Error al eliminar','err');if(btnEl){btnEl.disabled=false;btnEl.innerHTML='<i data-lucide="trash-2" style="width:13px;height:13px"></i>';refreshIcons();}return;}
  toast('Cálculo eliminado','ok');abrirHistorialProtecciones();
}

// ── PDF Protección ────────────────────────────────────────────
async function exportarPDFProteccionFromRecord(id){
  let record=_prCalcsCache.find(c=>String(c.id)===String(id));
  if(!record){const r=await api('electrical-projects');if(!isErr(r)){const todos=Array.isArray(r)?r:(r?.data?r.data:[]);_prCalcsCache=todos.filter(p=>p.tipo==='proteccion_calc');record=_prCalcsCache.find(c=>String(c.id)===String(id));}}
  if(!record){toast('No se encontró el registro','err');return;}
  const snap=_parseCargasField(record.cargas)[0]||{};
  await _exportarPDFProteccion(snap, record.nombre||'Protección', record.cliente||'—', record.ubicacion||'');
}
async function exportarPDFProteccion(){
  const snap=_prSnapshot();
  if(!snap.Ic||parseFloat(snap.Ic)<=0){toast('Completa el cálculo antes de exportar','err');return;}
  await _exportarPDFProteccion(snap,'Cálculo de Protección','—','');
}
async function _exportarPDFProteccion(snap, nombre, cliente, notas){
  _mostrarLoadingPdf('Preparando documento…');
  _actualizarLoadingPdf('Cargando logo…',20);
  const logoImg=await cargarLogoBase64();
  _actualizarLoadingPdf('Generando PDF…',50);

  const fecha=new Date().toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'});
  const Ic=parseFloat(snap.Ic)||0;
  const tipo=snap.tipo||'gral';
  const V=parseFloat(snap.v)||220;
  const fases=parseInt(snap.fases)||1;
  const kvaCC=parseFloat(snap.kvaCC)||150;
  const Zpct=parseFloat(snap.z)||5;
  const factores={
    gral:{cb:1.25,fusible:1.50,label:'Carga general — NEC 240.4',nota:'El breaker no debe superar el 125% de la corriente del conductor.'},
    motor:{cb:2.50,fusible:4.00,label:'Motor AC — NEC 430.52',nota:'Breaker 250% Ic. Fusible dual element 400% Ic.'},
    transformador:{cb:1.25,fusible:1.25,label:'Transformador — NEC 450.3(B)',nota:'Protección al 125% de la corriente nominal primaria.'},
    condensador:{cb:1.35,fusible:1.65,label:'Condensadores — NEC 460.8',nota:'Breaker 135%, fusible 165% de Ic.'}
  };
  const f=factores[tipo]||factores.gral;
  const IbCB=Ic*f.cb,IbFus=Ic*f.fusible;
  const cbRec=BREAKERS_STD.find(b=>b>=IbCB)||2000;
  const fusRec=BREAKERS_STD.find(b=>b>=IbFus)||2000;
  const sqrt3=fases===3?Math.sqrt(3):1;
  const Sb=kvaCC*1000,InomTx=Sb/(V*sqrt3),Icc=InomTx/(Zpct/100),IccKA=Icc/1000;
  let prKA=6;if(IccKA>6)prKA=10;if(IccKA>10)prKA=25;if(IccKA>25)prKA=50;

  const {jsPDF}=window.jspdf;
  const doc=new jsPDF({unit:'mm',format:'a4',orientation:'portrait'});
  const PW=doc.internal.pageSize.getWidth();
  const mg=14,cw=PW-mg*2;

  const _secT=(t,y,col)=>{
    doc.setFillColor(...(col||[239,68,68]));doc.rect(mg,y,3,5.5,'F');
    doc.setFontSize(9);doc.setFont('helvetica','bold');doc.setTextColor(55,65,81);
    doc.text(t,mg+5,y+4.5);return y+10;
  };

  let y=14;
  if(logoImg)doc.addImage(logoImg,'JPEG',mg,y,22,22);
  const tx=logoImg?mg+26:mg;
  doc.setFontSize(18);doc.setFont('helvetica','bold');doc.setTextColor(0,0,0);doc.text('SEST',tx,y+8);
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(100,100,100);
  doc.text('Servicios Eléctricos y Seguridad Tapia',tx,y+14);
  if(usuario?.nombre)doc.text('Elaborado por: '+usuario.nombre,tx,y+19);
  doc.setFont('helvetica','bold');doc.setFontSize(12);doc.setTextColor(0,0,0);
  doc.text('DIMENSIONAMIENTO DE PROTECCIONES',PW-mg,y+8,{align:'right'});
  doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(100,100,100);
  doc.text('NEC Art. 240 / 430 · NTE INEN',PW-mg,y+14,{align:'right'});
  doc.text(fecha,PW-mg,y+20,{align:'right'});
  doc.setDrawColor(239,68,68);doc.setLineWidth(0.8);doc.line(mg,y+25,PW-mg,y+25);
  y+=30;

  // NOMBRE / CLIENTE
  const nc2W=(cw-3)/2;
  [[nombre,'Nombre del cálculo'],[cliente,'Cliente / Proyecto']].forEach((d,i)=>{
    const bx=mg+i*(nc2W+3);
    doc.setFillColor(249,250,251);doc.roundedRect(bx,y,nc2W,13,2,2,'F');
    doc.setDrawColor(220,220,220);doc.setLineWidth(0.15);doc.roundedRect(bx,y,nc2W,13,2,2,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(d[1].toUpperCase(),bx+5,y+4.5);
    doc.setFontSize(10);doc.setFont('helvetica','bold');doc.setTextColor(17,24,39);
    doc.text(String(d[0]),bx+5,y+10);
  });
  y+=17;

  y=_secT('1. PARÁMETROS DE ENTRADA',y);
  const params2=[
    ['Corriente de carga (Ic)',Ic.toFixed(2)+' A'],
    ['Tipo de carga',f.label.split('—')[0].trim()],
    ['Sistema',V+' V · '+(fases===3?'Trifásico':'Monofásico')],
    ['Transformador',kvaCC+' kVA'],
    ['Impedancia Z%',Zpct+'%']
  ];
  const pC2=3,pW2=(cw-(pC2-1)*3)/pC2,pH2=15;
  params2.forEach((p,i)=>{
    const col=i%pC2,row=Math.floor(i/pC2),bx=mg+col*(pW2+3),by=y+row*(pH2+3);
    doc.setFillColor(249,250,251);doc.roundedRect(bx,by,pW2,pH2,2,2,'F');
    doc.setDrawColor(220,220,220);doc.setLineWidth(0.15);doc.roundedRect(bx,by,pW2,pH2,2,2,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(String(p[0]).toUpperCase(),bx+pW2/2,by+4.5,{align:'center'});
    doc.setFontSize(10);doc.setFont('helvetica','bold');doc.setTextColor(17,24,39);
    doc.text(String(p[1]),bx+pW2/2,by+10.5,{align:'center'});
  });
  y+=Math.ceil(params2.length/pC2)*(pH2+3)+6;

  y=_secT('2. RESULTADOS',y);
  const resDefs=[
    {l:'Breaker recomendado',v:cbRec+' A',s:'Mín. '+IbCB.toFixed(1)+' A · '+(fases===3?'3 polos':'2 polos'),f:[255,242,242],c:[220,38,38]},
    {l:'Fusible recomendado',v:fusRec+' A',s:'Mín. '+IbFus.toFixed(1)+' A',f:[239,246,255],c:[37,99,235]},
    {l:'Icc estimada',v:IccKA.toFixed(2)+' kA',s:'Poder ruptura mín: '+prKA+' kA',f:[255,249,236],c:[217,119,6]}
  ];
  const rR=3,rW_r=(cw-(rR-1)*3)/rR,rH_r=24;
  resDefs.forEach((r,i)=>{
    const bx=mg+i*(rW_r+3);
    doc.setFillColor(...r.f);doc.roundedRect(bx,y,rW_r,rH_r,3,3,'F');
    doc.setDrawColor(200,200,200);doc.setLineWidth(0.2);doc.roundedRect(bx,y,rW_r,rH_r,3,3,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(r.l.toUpperCase(),bx+rW_r/2,y+5,{align:'center'});
    doc.setFontSize(18);doc.setFont('helvetica','bold');doc.setTextColor(...r.c);
    doc.text(r.v,bx+rW_r/2,y+16,{align:'center'});
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(90,90,90);
    doc.text(r.s,bx+rW_r/2,y+21,{align:'center'});
  });
  y+=rH_r+6;

  // NOTA NORMATIVA
  doc.setFillColor(255,242,242);doc.roundedRect(mg,y,cw,14,2,2,'F');
  doc.setDrawColor(254,202,202);doc.setLineWidth(0.3);doc.roundedRect(mg,y,cw,14,2,2,'S');
  doc.setFontSize(8);doc.setFont('helvetica','bold');doc.setTextColor(220,38,38);
  doc.text(f.label+':',mg+4,y+5.5);
  doc.setFont('helvetica','normal');doc.setTextColor(55,65,81);
  const notaLines=doc.splitTextToSize(f.nota,cw-8);
  doc.text(notaLines,mg+4,y+10.5);
  y+=18+notaLines.length*1.5;

  y=_secT('3. NORMATIVA APLICADA',y);
  const normas2=[
    'NEC Art. 240: Overcurrent Protection — dimensionamiento de breakers',
    'NEC Art. 430.52: Protección de motores — factores 250% (CB) / 400% (fusible)',
    'NEC Art. 450.3(B): Transformadores — protección al 125% Ic',
    'IEC/NTE INEN: Serie normalizada de interruptores en Ecuador'
  ];
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(55,65,81);
  normas2.forEach(n=>{const ls=doc.splitTextToSize('• '+n,cw);doc.text(ls,mg,y);y+=ls.length*4.5+1;});

  y+=4;doc.setDrawColor(220,220,220);doc.setLineWidth(0.3);doc.line(mg,y,PW-mg,y);y+=5;
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(160,160,160);

  doc.text('Cálculo conforme a NEC y NTE INEN aplicables en Ecuador',PW/2,y+4.5,{align:'center'});

  _actualizarLoadingPdf('Descargando…',90);
  await guardarPDF(doc, 'Proteccion_'+nombre.replace(/[^a-zA-Z0-9]/g,'_')+'.pdf');
  await delayPdf(400);_ocultarLoadingPdf();toast('PDF descargado ✓','ok');
}

// ═══════════════════════════════════════════════════════════════
// TUBERÍAS / CONDUIT — GUARDAR / CARGAR / ELIMINAR / PDF
// tipo = 'tuberia_calc' en la tabla electrical_projects
// ═══════════════════════════════════════════════════════════════
let _tbCalcsCache = [];

function _tbSnapshot(){
  return {
    tipo:       document.getElementById('tb-tipo')?.value||'EMT',
    ncond:      document.getElementById('tb-ncond')?.value||'3',
    awg:        document.getElementById('tb-awg')?.value||'12',
    aislamiento:document.getElementById('tb-aislamiento')?.value||'THHN',
  };
}
function _tbRestore(snap){
  if(!snap)return;
  const set=(id,v)=>{const el=document.getElementById(id);if(el)el.value=v||'';};
  set('tb-tipo',snap.tipo);set('tb-ncond',snap.ncond);set('tb-awg',snap.awg);set('tb-aislamiento',snap.aislamiento);
  const tipoBtns=document.querySelectorAll('#calctab-tuberia .pf-radio-group .pf-radio-btn');
  const tipoMap={'EMT':0,'PVC40':1,'IMC':2,'RMC':3};
  tipoBtns.forEach(b=>b.classList.remove('on'));
  const idx=tipoMap[snap.tipo]??0;
  if(tipoBtns[idx])tipoBtns[idx].classList.add('on');
  calcTuberia();
}
function _tbResumen(snap){
  if(!snap)return '—';
  return `${snap.tipo||'EMT'} · ${snap.ncond||'3'} cond. × AWG ${snap.awg||'12'} · ${snap.aislamiento||'THHN'}`;
}

// ── Modal guardar tubería ─────────────────────────────────────
function abrirGuardarTuberia(){
  const snap=_tbSnapshot();
  document.getElementById('tb-guardar-nombre').value='';
  document.getElementById('tb-guardar-cliente').value='';
  document.getElementById('tb-guardar-notas').value='';
  document.getElementById('tb-guardar-err').className='alert err';
  document.getElementById('tb-guardar-preview-body').textContent=_tbResumen(snap);
  openModal('m-tb-guardar');
}
async function confirmarGuardarTuberia(){
  const nombre=(document.getElementById('tb-guardar-nombre')?.value||'').trim();
  const cliente=(document.getElementById('tb-guardar-cliente')?.value||'').trim();
  const notas=(document.getElementById('tb-guardar-notas')?.value||'').trim();
  const errEl=document.getElementById('tb-guardar-err');
  if(!nombre){errEl.textContent='El nombre es obligatorio';errEl.classList.add('show');document.getElementById('tb-guardar-nombre').focus();return;}
  errEl.classList.remove('show');setBL('btn-tb-guardar-ok',true);
  const snap=_tbSnapshot();
  const payload={nombre,cliente,ubicacion:notas,tipo:'tuberia_calc',temp_f:'1.0',sistema:snap.tipo||'EMT',cargas:[snap]};
  try{
    const r=await api('electrical-projects',{method:'POST',body:JSON.stringify(payload)});
    if(isErr(r)){errEl.textContent=r?.msg||'Error al guardar';errEl.classList.add('show');}
    else{closeModal('m-tb-guardar');toast('✅ Tubería guardada en PostgreSQL','ok');}
  }catch(e){errEl.textContent='Error de conexión';errEl.classList.add('show');}
  setBL('btn-tb-guardar-ok',false,'Guardar en BD');
}

// ── Historial tuberías ────────────────────────────────────────
async function abrirHistorialTuberias(){
  openModal('m-tuberias');
  const listEl=document.getElementById('tb-historial-list');
  listEl.innerHTML='<div class="loading"><div class="spin"></div><p>Cargando desde PostgreSQL…</p></div>';
  try{
    const r=await api('electrical-projects');
    if(isErr(r)){listEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--err)">${r?.msg||'Error al cargar'}</div>`;return;}
    const todos=Array.isArray(r)?r:(r?.data?r.data:[]);
    const calcs=todos.filter(p=>p.tipo==='tuberia_calc');
    _tbCalcsCache=calcs;
    if(!calcs.length){
      listEl.innerHTML=`<div style="text-align:center;padding:32px;color:var(--t3)">
        <i data-lucide="inbox" style="width:36px;height:36px;display:block;margin:0 auto 10px"></i>
        <p style="font-size:13px">No hay cálculos guardados.</p>
        <p style="font-size:12px;margin-top:4px">Usa el botón <strong style="color:var(--acc)">Guardar</strong> después de calcular.</p>
      </div>`;refreshIcons();return;
    }
    calcs.sort((a,b)=>new Date(b.created_at||b.creado_en||0)-new Date(a.created_at||a.creado_en||0));
    listEl.innerHTML=`<div style="display:flex;flex-direction:column;gap:10px">
      ${calcs.map(c=>{
        const cargasArr=_parseCargasField(c.cargas);const snap=cargasArr[0]||{};
        const fecha=c.created_at||c.creado_en?new Date(c.created_at||c.creado_en).toLocaleDateString('es-EC',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
        return`<div style="background:var(--s2);border:1px solid var(--bd);border-radius:12px;padding:14px 16px;display:flex;align-items:flex-start;gap:12px">
          <div style="width:36px;height:36px;border-radius:9px;background:rgba(34,197,94,.1);display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--ok)">
            <i data-lucide="circle-dashed" style="width:18px;height:18px"></i>
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:13px;color:var(--t1);margin-bottom:2px">${esc(c.nombre)}</div>
            ${c.cliente?`<div style="font-size:12px;color:var(--t3);margin-bottom:2px">📁 ${esc(c.cliente)}</div>`:''}
            ${c.ubicacion?`<div style="font-size:11px;color:var(--t3);margin-bottom:4px">📝 ${esc(c.ubicacion)}</div>`:''}
            <div style="font-size:11px;color:var(--t3);font-family:'DM Mono',monospace">${esc(_tbResumen(snap))}</div>
            <div style="font-size:10px;color:var(--t3);margin-top:4px">🕒 ${fecha}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0">
            <button type="button" class="btn btn-acc btn-sm" onclick="cargarTuberia(${c.id})" title="Cargar">
              <i data-lucide="upload" style="width:13px;height:13px"></i> Cargar
            </button>
            <button type="button" class="btn btn-info btn-sm" onclick="exportarPDFTuberiaFromRecord(${c.id})" title="PDF">
              <i data-lucide="file-down" style="width:13px;height:13px"></i> PDF
            </button>
            <button type="button" class="btn btn-danger btn-sm" onclick="eliminarTuberia(${c.id},this)" title="Eliminar">
              <i data-lucide="trash-2" style="width:13px;height:13px"></i>
            </button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
    refreshIcons();
  }catch(e){listEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--err)">Error de conexión</div>`;}
}
async function cargarTuberia(id){
  closeModal('m-tuberias');
  let record=_tbCalcsCache.find(c=>String(c.id)===String(id));
  if(!record){const r=await api('electrical-projects');if(isErr(r)){toast('Error al cargar','err');return;}const todos=Array.isArray(r)?r:(r?.data?r.data:[]);_tbCalcsCache=todos.filter(p=>p.tipo==='tuberia_calc');record=_tbCalcsCache.find(c=>String(c.id)===String(id));}
  if(!record){toast('No se encontró el registro','err');return;}
  const snap=_parseCargasField(record.cargas)[0]||null;
  if(!snap){toast('Sin datos de cálculo en este registro','err');return;}
  _tbRestore(snap);irCalcTab('tuberia');toast(`✅ Tubería "${record.nombre}" cargada`,'ok');
}
async function eliminarTuberia(id,btnEl){
  if(!confirm('¿Eliminar este cálculo? La acción no se puede deshacer.'))return;
  if(btnEl){btnEl.disabled=true;btnEl.textContent='…';}
  const r=await api(`electrical-projects?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r?.msg||'Error al eliminar','err');if(btnEl){btnEl.disabled=false;btnEl.innerHTML='<i data-lucide="trash-2" style="width:13px;height:13px"></i>';refreshIcons();}return;}
  toast('Cálculo eliminado','ok');abrirHistorialTuberias();
}

// ── PDF Tubería ───────────────────────────────────────────────
async function exportarPDFTuberiaFromRecord(id){
  let record=_tbCalcsCache.find(c=>String(c.id)===String(id));
  if(!record){const r=await api('electrical-projects');if(!isErr(r)){const todos=Array.isArray(r)?r:(r?.data?r.data:[]);_tbCalcsCache=todos.filter(p=>p.tipo==='tuberia_calc');record=_tbCalcsCache.find(c=>String(c.id)===String(id));}}
  if(!record){toast('No se encontró el registro','err');return;}
  const snap=_parseCargasField(record.cargas)[0]||{};
  await _exportarPDFTuberia(snap, record.nombre||'Tubería', record.cliente||'—', record.ubicacion||'');
}
async function exportarPDFTuberia(){
  const snap=_tbSnapshot();
  await _exportarPDFTuberia(snap,'Cálculo de Tubería','—','');
}
async function _exportarPDFTuberia(snap, nombre, cliente, notas){
  _mostrarLoadingPdf('Preparando documento…');
  _actualizarLoadingPdf('Cargando logo…',20);
  const logoImg=await cargarLogoBase64();
  _actualizarLoadingPdf('Generando PDF…',50);

  const fecha=new Date().toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'});
  const tipo=snap.tipo||'EMT';
  const nCond=parseInt(snap.ncond)||3;
  const awg=snap.awg||'12';
  const aisl=snap.aislamiento||'THHN';
  const areaCond=THHN_AREA[awg]||0;
  const totalArea=areaCond*nCond;
  const factor=nCond===1?0.53:nCond===2?0.31:0.40;
  const areaConduitMin=totalArea/factor;
  const tabla=CONDUIT_AREA[tipo]||CONDUIT_AREA.EMT;
  let conduitSel=tabla.find(([n,a])=>a*factor>=totalArea);
  if(!conduitSel)conduitSel=tabla[tabla.length-1];
  const [nomSel,areaSel]=conduitSel;
  const pctLlenado=(totalArea/areaSel*100);
  const ok=pctLlenado<=(factor*100);

  const {jsPDF}=window.jspdf;
  const doc=new jsPDF({unit:'mm',format:'a4',orientation:'portrait'});
  const PW=doc.internal.pageSize.getWidth();
  const mg=14,cw=PW-mg*2;

  const _secT=(t,y,col)=>{
    doc.setFillColor(...(col||[34,197,94]));doc.rect(mg,y,3,5.5,'F');
    doc.setFontSize(9);doc.setFont('helvetica','bold');doc.setTextColor(55,65,81);
    doc.text(t,mg+5,y+4.5);return y+10;
  };

  let y=14;
  if(logoImg)doc.addImage(logoImg,'JPEG',mg,y,22,22);
  const tx=logoImg?mg+26:mg;
  doc.setFontSize(18);doc.setFont('helvetica','bold');doc.setTextColor(0,0,0);doc.text('SEST',tx,y+8);
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(100,100,100);
  doc.text('Servicios Eléctricos y Seguridad Tapia',tx,y+14);
  if(usuario?.nombre)doc.text('Elaborado por: '+usuario.nombre,tx,y+19);
  doc.setFont('helvetica','bold');doc.setFontSize(12);doc.setTextColor(0,0,0);
  doc.text('CÁLCULO DE TUBERÍAS / CONDUIT',PW-mg,y+8,{align:'right'});
  doc.setFont('helvetica','normal');doc.setFontSize(8);doc.setTextColor(100,100,100);
  doc.text('NEC Chapter 9 Table 1 & 4 · NTE INEN',PW-mg,y+14,{align:'right'});
  doc.text(fecha,PW-mg,y+20,{align:'right'});
  doc.setDrawColor(34,197,94);doc.setLineWidth(0.8);doc.line(mg,y+25,PW-mg,y+25);
  y+=30;

  const nc2W=(cw-3)/2;
  [[nombre,'Nombre del cálculo'],[cliente,'Cliente / Proyecto']].forEach((d,i)=>{
    const bx=mg+i*(nc2W+3);
    doc.setFillColor(249,250,251);doc.roundedRect(bx,y,nc2W,13,2,2,'F');
    doc.setDrawColor(220,220,220);doc.setLineWidth(0.15);doc.roundedRect(bx,y,nc2W,13,2,2,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(d[1].toUpperCase(),bx+5,y+4.5);
    doc.setFontSize(10);doc.setFont('helvetica','bold');doc.setTextColor(17,24,39);
    doc.text(String(d[0]),bx+5,y+10);
  });
  y+=17;

  y=_secT('1. PARÁMETROS DE ENTRADA',y);
  const params3=[
    ['Tipo conduit',tipo],['N° conductores',String(nCond)],
    ['Calibre AWG','AWG #'+awg],['Aislamiento',aisl]
  ];
  const pC3=4,pW3=(cw-(pC3-1)*3)/pC3,pH3=15;
  params3.forEach((p,i)=>{
    const bx=mg+i*(pW3+3);
    doc.setFillColor(249,250,251);doc.roundedRect(bx,y,pW3,pH3,2,2,'F');
    doc.setDrawColor(220,220,220);doc.setLineWidth(0.15);doc.roundedRect(bx,y,pW3,pH3,2,2,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(String(p[0]).toUpperCase(),bx+pW3/2,y+4.5,{align:'center'});
    doc.setFontSize(11);doc.setFont('helvetica','bold');doc.setTextColor(17,24,39);
    doc.text(String(p[1]),bx+pW3/2,y+11,{align:'center'});
  });
  y+=pH3+10;

  y=_secT('2. RESULTADOS',y);
  const resDefs2=[
    {l:'Conduit recomendado',v:tipo+' '+nomSel,s:'Área interna: '+areaSel.toFixed(1)+' mm²',f:[240,253,244],c:[22,163,74]},
    {l:'Área conductores',v:totalArea.toFixed(1)+' mm²',s:areaCond+' mm² c/u × '+nCond,f:[240,253,244],c:[21,128,61]},
    {l:'% de llenado',v:pctLlenado.toFixed(1)+'%',s:ok?'OK – dentro del límite ('+(factor*100).toFixed(0)+'%)':'Excede límite ('+(factor*100).toFixed(0)+'%)',f:ok?[240,253,244]:[255,242,242],c:ok?[22,163,74]:[220,38,38]}
  ];
  const rR2=3,rW_r2=(cw-(rR2-1)*3)/rR2,rH_r2=24;
  resDefs2.forEach((r,i)=>{
    const bx=mg+i*(rW_r2+3);
    doc.setFillColor(...r.f);doc.roundedRect(bx,y,rW_r2,rH_r2,3,3,'F');
    doc.setDrawColor(200,200,200);doc.setLineWidth(0.2);doc.roundedRect(bx,y,rW_r2,rH_r2,3,3,'S');
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(120,120,120);
    doc.text(r.l.toUpperCase(),bx+rW_r2/2,y+5,{align:'center'});
    doc.setFontSize(16);doc.setFont('helvetica','bold');doc.setTextColor(...r.c);
    doc.text(r.v,bx+rW_r2/2,y+15,{align:'center'});
    doc.setFontSize(7);doc.setFont('helvetica','normal');doc.setTextColor(90,90,90);
    const sl=doc.splitTextToSize(r.s,rW_r2-4);doc.text(sl,bx+rW_r2/2,y+21,{align:'center'});
  });
  y+=rH_r2+6;

  // NOTA NEC
  doc.setFillColor(240,253,244);doc.roundedRect(mg,y,cw,13,2,2,'F');
  doc.setDrawColor(187,247,208);doc.setLineWidth(0.3);doc.roundedRect(mg,y,cw,13,2,2,'S');
  doc.setFontSize(8);doc.setFont('helvetica','bold');doc.setTextColor(21,128,61);
  doc.text('NEC Chapter 9 Table 1:',mg+4,y+5.5);
  doc.setFont('helvetica','normal');doc.setTextColor(55,65,81);
  doc.text('Con '+nCond+' conductor'+(nCond>1?'es':'')+', llenado máximo: '+(factor*100).toFixed(0)+'%. Área mín. requerida: '+areaConduitMin.toFixed(1)+' mm²',mg+4,y+10);
  y+=17;

  y=_secT('3. NORMATIVA APLICADA',y);
  const normas3=[
    'NEC Chapter 9 Table 1: 1 cond=53%, 2 cond=31%, 3+ cond=40% de llenado',
    'NEC Chapter 9 Table 4: Áreas internas de conduits EMT, PVC, IMC, RMC',
    'Conductor THHN/THWN-2: Áreas exteriores según NEC Chapter 9 Table 5',
    'NTE INEN 2345 / ARCONEL: Requisitos de instalación Ecuador'
  ];
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(55,65,81);
  normas3.forEach(n=>{const ls=doc.splitTextToSize('• '+n,cw);doc.text(ls,mg,y);y+=ls.length*4.5+1;});

  y+=4;doc.setDrawColor(220,220,220);doc.setLineWidth(0.3);doc.line(mg,y,PW-mg,y);y+=5;
  doc.setFontSize(8);doc.setFont('helvetica','normal');doc.setTextColor(160,160,160);

  doc.text('Cálculo conforme a NEC y NTE INEN aplicables en Ecuador',PW/2,y+4.5,{align:'center'});

  _actualizarLoadingPdf('Descargando…',90);
  await guardarPDF(doc, 'Tuberia_'+nombre.replace(/[^a-zA-Z0-9]/g,'_')+'.pdf');
  await delayPdf(400);_ocultarLoadingPdf();toast('PDF descargado ✓','ok');
}

// ───────────────────────────────────────────────────────────────
// Verificar conexión Neon al abrir la tab Cables
// ───────────────────────────────────────────────────────────────
function _initCcDbBadge(){
  api('electrical-projects').then(r=>{
    _updateCcDbBadge(isErr(r)?'err':'ok');
  }).catch(()=>_updateCcDbBadge('err'));
}

/* ═══════════ NOTAS ═══════════ */
// ════════════════════════════════════════════════════════════
// NOTAS — Sistema Avanzado con Carpetas, Colores y Metadata
// ════════════════════════════════════════════════════════════

// ── Estado de la sección notas ──────────────────────────────
let _notaFolder = 'all';
let _notaSort   = 'fecha';
let _notaView   = 'grid';   // 'grid' | 'list'
let _notaTag    = null;

// Paleta de colores
const NOTA_COLORES = [
  { key:'none',   bg:'var(--bg2)',               border:'var(--border)',          top:'var(--border)',  label:'#4b4a48' },
  { key:'black',  bg:'rgba(0, 0, 0, 0.49)',      border:'rgb(48 48 46)',   top:'#e8a200',        label:'Dorada'   },
  { key:'teal',   bg:'rgba(29,158,117,0.10)',     border:'rgba(29,158,117,0.40)', top:'#1d9e75',        label:'Verde'    },
  { key:'blue',   bg:'rgba(55,138,221,0.10)',     border:'rgba(55,138,221,0.40)', top:'#378add',        label:'Azul'     },
  { key:'pink',   bg:'rgba(212,83,126,0.10)',     border:'rgba(212,83,126,0.40)', top:'#d4537e',        label:'Rosa'     },
  { key:'purple', bg:'rgba(127,119,221,0.10)',    border:'rgba(127,119,221,0.40)',top:'#7f77dd',        label:'Morada'   },
];

// ── Helpers meta: lee/escribe desde el objeto en memoria (la DB es la fuente de verdad) ──
function getNotaMeta(id) {
  const n = notas.find(x => x.id === id);
  const m = (n && typeof n.meta === 'object' && n.meta) ? n.meta : {};
  return {
    folder : m.folder  || 'Personal',
    tags   : Array.isArray(m.tags) ? m.tags : [],
    color  : m.color   || 'none',
    pinned : !!m.pinned,
    fav    : !!m.fav
  };
}

// Actualiza meta en el array en memoria (sin llamada a API — usar _patchNotaMeta para persistir)
function _setNotaMetaLocal(id, patch) {
  const n = notas.find(x => x.id === id);
  if (!n) return;
  n.meta = { ...getNotaMeta(id), ...patch };
}

// Actualiza meta en la DB (solo envía meta, no requiere título/contenido)
async function _patchNotaMeta(id, patch) {
  _setNotaMetaLocal(id, patch);
  const meta = getNotaMeta(id);
  // Llamada silenciosa — no bloquea la UI
  api(`notes?id=${id}`, {
    method: 'PUT',
    body: JSON.stringify({ meta })
  }).catch(() => {});
}

// Combina datos de API + metadata (meta ya viene en el objeto)
function notasConMeta() {
  return notas.map(n => ({
    ...n,
    ...getNotaMeta(n.id)
  }));
}

// ── Color ───────────────────────────────────────────────────
function notaGetColor(key) {
  return NOTA_COLORES.find(c => c.key === key) || NOTA_COLORES[0];
}

let _notaColorSel = 'none';
function notaInitColorPicker() {
  const cp = document.getElementById('nota-color-picker');
  if (!cp) return;
  cp.innerHTML = NOTA_COLORES.map(c =>
    `<div class="ncolor-dot${_notaColorSel === c.key ? ' sel' : ''}"
      title="${esc(c.label)}"
      onclick="notaSelColor('${c.key}')"
      style="--punto:${c.key === 'none' ? 'var(--s4)' : c.top};width:22px;height:22px;border-radius:50%;
             background:${c.key === 'none' ? 'var(--bg)' : c.bg};
             border:2px solid ${c.top};
             cursor:pointer;transition:transform .15s"
      id="ncdot-${c.key}"></div>`
  ).join('');
  notaPintarEditor();
}
// En el celular el editor toma el color de la nota
function notaPintarEditor() {
  document.querySelector('#m-nota .modal').style.setProperty('--nota-c', notaGetColor(_notaColorSel).bg);
}
function notaSelColor(key) {
  _notaColorSel = key;
  notaPintarEditor();
  document.querySelectorAll('.ncolor-dot').forEach(d => d.classList.remove('sel'));
  const dot = document.getElementById('ncdot-' + key);
  if (dot) dot.classList.add('sel');
}

// ── Sidebar móvil ─────────────────────────────────────────────
function toggleNotasSidebar() {
  const sidebar  = document.getElementById('notas-sidebar');
  const overlay  = document.getElementById('notas-sidebar-overlay');
  if (!sidebar) return;
  const isOpen = sidebar.classList.toggle('notas-sb-open');
  if (overlay) overlay.classList.toggle('notas-sb-open', isOpen);
  document.body.style.overflow = isOpen ? 'hidden' : '';
}
function cerrarNotasSidebar() {
  const sidebar = document.getElementById('notas-sidebar');
  const overlay = document.getElementById('notas-sidebar-overlay');
  if (sidebar) sidebar.classList.remove('notas-sb-open');
  if (overlay) overlay.classList.remove('notas-sb-open');
  document.body.style.overflow = '';
}

// ── Sidebar: carpetas ────────────────────────────────────────
function notaSetFolder(el, folder) {
  document.querySelectorAll('.nf-item').forEach(f => f.classList.remove('active'));
  el.classList.add('active');
  _notaFolder = folder;
  _notaTag = null;
  notaRenderTagsSidebar();
  renderNotas(notas);
  if (window.innerWidth <= 768) cerrarNotasSidebar();
}

// ── Ordenamiento ─────────────────────────────────────────────
function notaSetSort(el, sort) {
  document.querySelectorAll('.nsort-chip').forEach(s => s.classList.remove('active'));
  el.classList.add('active');
  _notaSort = sort;
  renderNotas(notas);
}

// ── Vista grid / lista ───────────────────────────────────────
function notaToggleView() {
  _notaView = _notaView === 'grid' ? 'list' : 'grid';
  const btn = document.getElementById('notas-view-btn');
  if (btn) btn.innerHTML = _notaView === 'grid'
    ? '<i data-lucide="layout-grid" style="width:15px;height:15px"></i>'
    : '<i data-lucide="list" style="width:15px;height:15px"></i>';
  renderNotas(notas);
  refreshIcons();
}

// ── Pin / Fav (se persisten inmediatamente en la DB) ─────────
async function notaTogglePin(id) {
  const meta = getNotaMeta(id);
  await _patchNotaMeta(id, { pinned: !meta.pinned });
  notaUpdateSidebar();
  renderNotas(notas);
}
async function notaToggleFav(id) {
  const meta = getNotaMeta(id);
  await _patchNotaMeta(id, { fav: !meta.fav });
  notaUpdateSidebar();
  renderNotas(notas);
}

// ── Sidebar: contadores y etiquetas ─────────────────────────
function notaUpdateSidebar() {
  const todas = notasConMeta();
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('notas-total-lbl', todas.length + ' nota' + (todas.length !== 1 ? 's' : ''));
  set('nfc-all',     todas.length);
  set('nfc-fav',     todas.filter(n => n.fav).length);
  set('nfc-pinned',  todas.filter(n => n.pinned).length);
  ['Personal','Trabajo','Ideas','Proyectos'].forEach(f =>
    set('nfc-' + f, todas.filter(n => n.folder === f).length)
  );
  notaRenderTagsSidebar();
}

function notaRenderTagsSidebar() {
  const sb = document.getElementById('notas-tags-sb');
  if (!sb) return;
  const allTags = [...new Set(notasConMeta().flatMap(n => n.tags || []))];
  sb.innerHTML = allTags.map(t =>
    `<span class="ntag-pill${_notaTag === t ? ' active' : ''}"
      onclick="notaFilterTag(${jsq(t)})">#${esc(t)}</span>`
  ).join('');
  if (allTags.length === 0) {
    sb.innerHTML = '<span style="font-size:11px;color:var(--t3);padding:0 6px">Sin etiquetas</span>';
  }
  refreshIcons();
}

function notaFilterTag(tag) {
  _notaTag = _notaTag === tag ? null : tag;
  notaRenderTagsSidebar();
  renderNotas(notas);
  if (window.innerWidth <= 768) cerrarNotasSidebar();
}

// ── RENDER PRINCIPAL ─────────────────────────────────────────
// La fecha de una nota es solo un día: leerla como hora UTC la mostraba un día antes en Ecuador
function fechaNota(n) {
  return n.fecha ? new Date(String(n.fecha).slice(0, 10) + 'T12:00:00') : new Date(n.creado_en);
}
function renderNotas(lista) {
  const el = document.getElementById('tbl-notas');
  if (!el) return;

  let result = notasConMeta();

  // Filtro carpeta
  if (_notaFolder === 'fav')         result = result.filter(n => n.fav);
  else if (_notaFolder === 'pinned') result = result.filter(n => n.pinned);
  else if (_notaFolder !== 'all')    result = result.filter(n => n.folder === _notaFolder);

  // Filtro búsqueda
  const q = (document.getElementById('notas-search')?.value || '').toLowerCase();
  if (q) result = result.filter(n =>
    (n.titulo || '').toLowerCase().includes(q) ||
    (n.contenido || '').toLowerCase().includes(q)
  );

  // Filtro etiqueta
  if (_notaTag) result = result.filter(n => (n.tags || []).includes(_notaTag));

  // Ordenar
  if (_notaSort === 'titulo') result.sort((a, b) => (a.titulo||'').localeCompare(b.titulo||''));
  else if (_notaSort === 'fav') result.sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0));
  else result.sort((a, b) => new Date(b.fecha||b.creado_en) - new Date(a.fecha||a.creado_en));
  // Fijadas siempre arriba
  result.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));

  const vc = document.getElementById('notas-vis-count');
  if (vc) vc.textContent = result.length + ' nota' + (result.length !== 1 ? 's' : '');

  if (!result.length) {
    el.innerHTML = `<div class="empty">
      <div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)">
        <i data-lucide="sticky-note" style="width:44px;height:44px"></i>
      </div>
      <p>${q ? 'Sin resultados para "' + esc(q) + '"' : 'No hay notas aquí'}</p>
      <p style="font-size:12px;color:var(--t3);margin-top:6px">
        ${q ? 'Prueba con otras palabras' : 'Crea tu primera nota con el botón Nueva nota'}
      </p>
      ${!q ? '<button type="button" class="btn btn-acc" style="margin-top:14px" onclick="abrirModalNota()"><i data-lucide="plus" style="width:14px;height:14px"></i> Nueva nota</button>' : ''}
    </div>`;
    refreshIcons();
    return;
  }

  const cols = _notaView === 'grid'
    ? 'repeat(auto-fill,minmax(230px,1fr))'
    : '1fr';

  el.innerHTML = `<div style="display:grid;grid-template-columns:${cols};gap:13px">
    ${result.map(n => {
      const c = notaGetColor(n.color);
      const fecha = fechaNota(n).toLocaleDateString('es-EC', { day:'numeric', month:'short', year:'numeric' });
      const maxChars = _notaView === 'grid' ? 110 : 80;
      const preview = (n.contenido || '').substring(0, maxChars) + ((n.contenido||'').length > maxChars ? '…' : '');
      const tagPills = (n.tags || []).map(t =>
        `<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:${c.bg};color:${c.top};border:1px solid ${c.border};font-weight:500">#${esc(t)}</span>`
      ).join('');
      const folderColors = { Personal:'#1d9e75', Trabajo:'#378add', Ideas:'#d4537e', Proyectos:'#7f77dd' };
      const folderBadge = n.folder && n.folder !== 'Personal'
        ? `<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:${folderColors[n.folder]||'#888'}22;color:${folderColors[n.folder]||'#888'};font-weight:600">${n.folder}</span>`
        : '';
      return `
        <div class="nota-card"
          style="background:${c.bg};border:1px solid ${c.border};box-shadow:0 0 0 2px '+c.top+'44' : ''}"
          onclick="editarNota(${n.id})">

          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px">
            <div class="nota-tit" style="font-weight:600;font-size:14px;color:var(--t1);line-height:1.3;flex:1">${esc(n.titulo) || 'Sin título'}</div>
            <div class="nota-card-actions" onclick="event.stopPropagation()">
              <button type="button" class="btn btn-ghost btn-sm" style="padding:4px 6px"
                onclick="notaTogglePin(${n.id})" title="${n.pinned ? 'Desfijar' : 'Fijar'}" aria-label="${n.pinned ? 'Desfijar' : 'Fijar'}">
                <i data-lucide="${n.pinned ? 'pin-off' : 'pin'}" style="width:13px;height:13px;color:${n.pinned ? '#378add' : 'var(--t3)'}"></i>
              </button>
              <button type="button" class="btn btn-ghost btn-sm" style="padding:4px 6px"
                onclick="notaToggleFav(${n.id})" title="${n.fav ? 'Quitar favorito' : 'Favorito'}" aria-label="${n.fav ? 'Quitar favorito' : 'Favorito'}">
                <i data-lucide="star" style="width:13px;height:13px;color:${n.fav ? '#e8a200' : 'var(--t3)'}${n.fav ? ';fill:#e8a200' : ''}"></i>
              </button>
              <button type="button" class="btn btn-danger btn-sm" style="padding:4px 6px"
                onclick="eliminarNota(${n.id})" title="Eliminar" aria-label="Eliminar">
                <i data-lucide="trash-2" style="width:13px;height:13px"></i>
              </button>
            </div>
          </div>

          ${n.pinned ? `<div class="nota-fij" style="font-size:10px;color:${c.top};font-weight:600;margin-top:-4px;display:flex;align-items:center;gap:4px"><i data-lucide="pin" style="width:10px;height:10px"></i> Fijada</div>` : ''}

          <div class="nota-txt" style="font-size:12.5px;color:var(--t2);line-height:1.55">${esc(preview) || '—'}</div>

          <div class="nota-pie" style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:2px;flex-wrap:wrap">
            <span style="font-size:11px;color:var(--t3)">${fecha}</span>
            <div style="display:flex;align-items:center;gap:4px">
              ${folderBadge}
              ${n.fav ? `<i data-lucide="star" style="width:12px;height:12px;color:#e8a200;fill:#e8a200"></i>` : ''}
            </div>
          </div>

          ${tagPills ? `<div class="nota-tags" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:2px">${tagPills}</div>` : ''}
        </div>`;
    }).join('')}
  </div>`;

  refreshIcons();
  notaUpdateSidebar();
}

// ── Abrir modal ──────────────────────────────────────────────
function abrirModalNota(nota = null) {
  _notaColorSel = nota ? (getNotaMeta(nota.id).color || 'none') : 'none';
  const meta = nota ? getNotaMeta(nota.id) : null;

  const errEl = document.getElementById('nota-err');
  if (errEl) { errEl.textContent = ''; errEl.classList.remove('show'); }

  document.getElementById('m-nota-title').textContent = nota ? 'Editar nota' : 'Nueva nota';
  document.getElementById('nota-id').value     = nota?.id || '';
  document.getElementById('nota-titulo').value  = nota?.titulo || '';
  document.getElementById('nota-contenido').value = nota?.contenido || '';

  const fechaDefault = nota?.fecha
    ? nota.fecha.split('T')[0]
    : fechaLocalISO();
  document.getElementById('nota-fecha').value = fechaDefault;

  const folderEl = document.getElementById('nota-folder');
  if (folderEl) folderEl.value = meta?.folder || 'Personal';

  const tagsEl = document.getElementById('nota-tags');
  if (tagsEl) tagsEl.value = (meta?.tags || []).join(', ');

  notaInitColorPicker();
  _notaFirma = _firmaNota();
  openModal('m-nota');
  if (!nota) setTimeout(() => document.getElementById('nota-titulo')?.focus(), 100);
}

// Contenido actual del editor, para detectar cambios sin guardar
let _notaFirma = '';
function _firmaNota() {
  return JSON.stringify([...['nota-titulo','nota-contenido','nota-fecha','nota-folder','nota-tags'].map(sGet), _notaColorSel]);
}
// En el celular ocupa toda la pantalla: volver sin querer no debe perder lo escrito
function cerrarNota() {
  if (window.innerWidth <= 768 && _firmaNota() !== _notaFirma
      && !confirm('Tienes cambios sin guardar en esta nota.\n¿Salir sin guardarlos?')) return;
  closeModal('m-nota');
}
function editarNota(id) {
  const n = notas.find(x => x.id === id);
  if (n) abrirModalNota(n);
  else toast('Nota no encontrada', 'err');
}

// ── Guardar (persiste título, contenido, fecha Y meta en la DB) ──
async function guardarNota() {
  const id        = document.getElementById('nota-id').value;
  const titulo    = document.getElementById('nota-titulo').value.trim();
  const contenido = document.getElementById('nota-contenido').value.trim();
  const fecha     = document.getElementById('nota-fecha').value || fechaLocalISO();
  const folder    = document.getElementById('nota-folder')?.value || 'Personal';
  const tagsRaw   = document.getElementById('nota-tags')?.value || '';
  const tags      = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);

  // Conservar pin/fav actuales si es edición
  const prevMeta  = id ? getNotaMeta(parseInt(id)) : {};
  const meta = {
    folder,
    tags,
    color  : _notaColorSel,
    pinned : prevMeta.pinned || false,
    fav    : prevMeta.fav    || false,
  };

  const errEl = document.getElementById('nota-err');
  if (!titulo || !contenido) {
    errEl.textContent = 'El título y el contenido son obligatorios';
    errEl.classList.add('show');
    return;
  }
  errEl.classList.remove('show');
  setBL('btn-save-nota', true);

  const r = await api(id ? `notes?id=${id}` : 'notes', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify({ titulo, contenido, fecha, meta })
  });

  setBL('btn-save-nota', false, 'Guardar');

  if (isErr(r)) {
    errEl.textContent = r.msg || 'Error al guardar en la base de datos';
    errEl.classList.add('show');
    return;
  }

  // Actualizar array en memoria con datos frescos de la DB
  if (id) {
    const i = notas.findIndex(n => n.id === parseInt(id));
    if (i >= 0) notas[i] = { ...notas[i], ...r };
    toast('Nota actualizada ✓', 'ok');
  } else {
    notas.unshift(r);
    toast('Nota guardada ✓', 'ok');
  }

  closeModal('m-nota');
  notaUpdateSidebar();
  renderNotas(notas);
}

// ── Eliminar ─────────────────────────────────────────────────
async function eliminarNota(id) {
  const n = notas.find(x => x.id === id);
  if (!confirm(`¿Eliminar la nota "${n?.titulo || 'esta nota'}"?\n\nEsta acción no se puede deshacer.`)) return;

  const r = await api(`notes?id=${id}`, { method: 'DELETE' });
  if (isErr(r)) { toast(r.msg || 'Error al eliminar', 'err'); return; }

  notas = notas.filter(x => x.id !== id);
  notaUpdateSidebar();
  renderNotas(notas);
  toast('Nota eliminada', 'ok');
}
/* ── CONFIGURACIÓN DE MÓDULOS ── */

const MODULOS_CONFIG = {
  notas:        { navs: ['notas'],                    label: 'Notas' },
  calculadora:  { navs: ['calculadora'],              label: 'Calculadora NEC' },
  cotizaciones: { navs: ['cotizaciones','nueva-cot'], label: 'Cotizaciones' }
};

// Estado en memoria (se sincroniza con BD al cargar y al cambiar)
let _modulosState = { notas: true, calculadora: true, cotizaciones: true };

// Aplicar visibilidad de un módulo en el DOM
function applyModulo(mod, enabled) {
  const cfg = MODULOS_CONFIG[mod];
  if (!cfg) return;
  cfg.navs.forEach(nav => {
    document.querySelectorAll(`[data-nav="${nav}"]`).forEach(el => {
      el.style.display = enabled ? 'flex' : 'none';
    });
  });
  // Si estábamos en esa sección y se deshabilitó, ir a inicio
  if (!enabled) {
    cfg.navs.forEach(nav => {
      const secEl = document.getElementById('sec-' + nav);
      if (secEl && secEl.classList.contains('on')) ir('inicio');
    });
  }
}

// Aplicar todo el estado al DOM
function applyAllModulos() {
  Object.keys(MODULOS_CONFIG).forEach(mod => applyModulo(mod, _modulosState[mod] !== false));
}

// Cargar config desde el usuario (viene en la respuesta de la BD)
function cargarModulosDesdeUsuario(u) {
  if (u && u.modulos_config && typeof u.modulos_config === 'object') {
    _modulosState = { notas: true, calculadora: true, cotizaciones: true, ...u.modulos_config };
  }
  applyAllModulos();
}

// Guardar un cambio en la BD
async function toggleModulo(mod, enabled) {
  _modulosState[mod] = enabled;
  applyModulo(mod, enabled);
  const label = MODULOS_CONFIG[mod]?.label || mod;

  // Guardar en BD
  const r = await api(`users?id=${usuario.id}`, {
    method: 'PUT',
    body: JSON.stringify({ modulos_config: _modulosState })
  });

  if (isErr(r)) {
    toast(`Error al guardar configuración`, 'err');
  } else {
    // Actualizar el objeto usuario local
    if (r.modulos_config) _modulosState = { ...r.modulos_config };
    toast(`${label} ${enabled ? 'habilitado' : 'deshabilitado'}`, enabled ? 'ok' : 'warn');
  }
}

// Abrir modal y sincronizar checkboxes con estado actual
function abrirConfigModulos() {
  const _dd = document.getElementById('user-dropdown');
  if (_dd) { _dd.style.display = 'none'; _dd.classList.remove('open'); }
  document.getElementById('user-card-btn')?.classList.remove('dd-open');
  Object.keys(MODULOS_CONFIG).forEach(mod => {
    const cb = document.getElementById('mod-' + mod);
    if (cb) cb.checked = _modulosState[mod] !== false;
  });
  openModal('m-config-modulos');
}
