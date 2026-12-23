// La app de Android abre esta misma web publicada, así que el origen sirve para las dos
const API = window.location.origin;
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
// Con el menú contraído, el nombre de cada opción sale al lado
document.getElementById('sidebar').addEventListener('mouseover',e=>{
  const op=e.target.closest('[data-tip]'),tip=document.getElementById('nav-tip'),sb=document.getElementById('sidebar');
  tip.classList.toggle('ver',!!op&&sb.classList.contains('collapsed'));
  if(!op)return;
  const r=op.getBoundingClientRect();
  tip.textContent=op.dataset.tip;tip.style.left=(sb.getBoundingClientRect().right+8)+'px';tip.style.top=(r.top+r.height/2)+'px';
});
document.getElementById('sidebar').addEventListener('mouseleave',()=>document.getElementById('nav-tip').classList.remove('ver'));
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
    if(typeof lucide==='undefined'||!lucide.createIcons)return;
    // Solo los íconos nuevos: createIcons() a secas vuelve a crear también los ya dibujados
    const nuevos=document.querySelectorAll('i[data-lucide]');
    if(!nuevos.length)return;
    nuevos.forEach(i=>i.setAttribute('data-ico',i.getAttribute('data-lucide')));
    lucide.createIcons({icons:lucide.icons,nameAttr:'data-ico'});
    document.querySelectorAll('[data-ico]').forEach(s=>s.removeAttribute('data-ico'));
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
// Listas largas: en el celular se dibujan por partes al ir bajando, y no se rehacen si nada cambió.
// antes: HTML hasta <tbody>; extra: lo demás que cambia el dibujo aparte de la lista
const LOTE_FILAS=30;
function pintarTabla(el,antes,lista,fila,extra=''){
  const firma=antes+extra+JSON.stringify(lista);
  if(el._firma===firma&&el.querySelector('tbody'))return;
  // Misma lista con otros datos: conserva lo ya desplegado para no mover la pantalla
  const ids=lista.map(x=>x.id).join();
  let n=window.innerWidth>768?lista.length:el._ids===ids?Math.max(LOTE_FILAS,el._n||0):LOTE_FILAS;
  el._firma=firma;el._ids=ids;el._n=n;el._obs?.disconnect();
  el.innerHTML=antes+lista.slice(0,n).map(fila).join('')+'</tbody></table>';
  refreshIcons();
  if(n>=lista.length)return;
  const tb=el.querySelector('tbody');
  const obs=el._obs=new IntersectionObserver(es=>{
    if(!es.some(e=>e.isIntersecting))return;
    obs.disconnect();
    tb.insertAdjacentHTML('beforeend',lista.slice(n,n+LOTE_FILAS).map(fila).join(''));
    el._n=n+=LOTE_FILAS;
    refreshIcons();
    if(n<lista.length)obs.observe(tb.lastElementChild);
  },{rootMargin:'1500px'});
  obs.observe(tb.lastElementChild);
}
// Ejecuta algo después de que la pantalla ya mostró el cambio
function trasPintar(f){requestAnimationFrame(()=>setTimeout(f));}
// ── Botón atrás del celular (app de Android) ────────────────
// Recuerda las pestañas visitadas, cada una una sola vez. Inicio es la primera: desde ahí se sale.
let _visitas=[{sec:'inicio'}],_visitaPend=false;
function _pestanaActual(){
  const sec=document.querySelector('.sec.on')?.id.replace('sec-','')||'inicio';
  const sub=sec==='nueva-cot'?document.querySelector('.cot-tab.on[data-subtab]')?.dataset.subtab
    :sec==='calculadora'?document.querySelector('.cot-tab.on[data-calctab]')?.dataset.calctab:undefined;
  return{sec,sub};
}
function anotarVisita(){
  if(_visitaPend)return;
  _visitaPend=true;
  // Al terminar el toque: abrir una cotización pasa por varias pestañas y solo cuenta la última
  queueMicrotask(()=>{
    _visitaPend=false;
    const v=_pestanaActual();
    _visitas=v.sec==='inicio'?[v]:[..._visitas.filter(x=>x.sec!==v.sec||x.sub!==v.sub),v];
  });
}
let _salirHasta=0;
// La llama la app (MainActivity). true: ya se hizo algo; false: salir de la app
window.sestAtras=function(){
  if(document.getElementById('pdf-loading-overlay'))return true; // se está creando un PDF
  const modal=[...document.querySelectorAll('.modal-bg.on')].pop();
  if(modal){
    if(modal.id==='m-nota')setTimeout(cerrarNota);else closeModal(modal.id); // la nota pregunta si hay cambios sin guardar
    return true;
  }
  if(document.getElementById('user-dropdown')?.classList.contains('open')){cerrarMenuUsuario();return true;}
  if(document.getElementById('notas-sidebar')?.classList.contains('notas-sb-open')){cerrarNotasSidebar();return true;}
  if(document.getElementById('sidebar').classList.contains('open')){closeSidebar();return true;}
  if(_visitas.length>1||_visitas[0].sec!=='inicio'){
    _visitas.pop();
    const v=_visitas[_visitas.length-1]||{sec:'inicio'};
    ir(v.sec);
    if(v.sub)(v.sec==='nueva-cot'?irSubTab:irCalcTab)(v.sub);
    return true;
  }
  if(Date.now()<_salirHasta){_salirHasta=0;return false;}
  _salirHasta=Date.now()+2500;
  toast('Presiona atrás otra vez para salir','info');
  return true;
};
function ir(sec){
  anotarVisita();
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
  if(sec==='cotizaciones'&&window.innerWidth>768){sSet('bq','');cotEstado='';} // la lista se abre completa
  closeSidebar();
  // Primero se ve el cambio de sección y después se actualiza su contenido
  trasPintar(()=>{
    if(sec==='materiales')filtrarMats();
    if(sec==='calculadora')initCalculadora();
    if(sec==='clientes')renderClis(clis);
    if(sec==='inicio')pintarSaludo();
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
  anotarVisita();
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
    if(r.status===401){salir();return null;}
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
// App: llegó al servidor lo que se hizo sin internet (offline-sync.js)
window.addEventListener('sest-sincronizado',async e=>{
  const antes=cotEditandoId;
  const real=antes<0?Number(await e.detail.idReal(antes)):antes;
  await cargarTodo();
  filtrarCots();filtrarClis();filtrarMats();notaUpdateSidebar();renderNotas(notas);
  if(!(antes<0)||real<0||cotEditandoId!==antes)return;
  // La cotización abierta ya tiene su número definitivo
  cotEditandoId=real;
  const c=cots.find(x=>x.id===real);if(!c)return;
  sSet('nc-numero',c.numero);_marcarCotGuardada(c.numero);
  const t=document.querySelector('.nc-title');
  if(t){t.innerHTML=`<i data-lucide="pencil" style="width:26px;height:26px;stroke-width:2;color:var(--acc)"></i> ${esc(c.numero)}`;refreshIcons();}
});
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
  const barra=document.getElementById('ini-barra');
  if(barra)barra.innerHTML=['borrador','enviada','aprobada','rechazada','facturada'].map(e=>{
    const n=cots.filter(c=>c.estado===e).length;
    return n?`<i class="ini-seg-${e}" style="flex-grow:${n}"></i>`:'';
  }).join('');
}
// Saludo de Inicio (solo se ve en web)
function pintarSaludo(){
  const h=new Date().getHours(),nombre=String(usuario?.nombre||'').trim().split(' ')[0];
  sTxt('ini-saludo',`${h<12?'Buenos días':h<19?'Buenas tardes':'Buenas noches'}${nombre?', '+nombre:''}`);
  const f=new Date().toLocaleDateString('es-EC',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  sTxt('ini-fecha',f.charAt(0).toUpperCase()+f.slice(1));
}
// En web, tocar un estado en Inicio abre Cotizaciones ya filtrada por ese estado
function verPorEstado(estado){
  if(window.innerWidth<=768)return;
  ir('cotizaciones');
  requestAnimationFrame(()=>filtrarEstado(estado));
}
// Filtro por estado de Mis Cotizaciones (solo se ve en web)
let cotEstado='';
function filtrarEstado(estado){cotEstado=estado;filtrarCots();}
function renderChipsCots(){
  const el=document.getElementById('cot-chips');if(!el)return;
  const nombres={'':'Todas',borrador:'Borradores',enviada:'Enviadas',aprobada:'Aprobadas',rechazada:'Rechazadas',facturada:'Facturadas'};
  el.innerHTML=Object.entries(nombres).map(([e,n])=>`<button type="button" class="${e===cotEstado?'on':''}" aria-pressed="${e===cotEstado}" onclick="filtrarEstado('${e}')">${e?`<i class="ini-seg-${e}"></i>`:''}${n}<b>${e?cots.filter(c=>c.estado===e).length:cots.length}</b></button>`).join('');
}
function renderRecientes(){
  const el=document.getElementById('tbl-recientes'),top=cots.slice(0,8);
  if(!top.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="file-text" style="width:36px;height:36px"></i></div><p>Sin cotizaciones a\u00fan</p><div class="ini-vacio solo-web"><span>Cuando guardes una, la ver\u00e1s aqu\u00ed con su estado y su total.</span><button type="button" class="btn btn-primary" onclick="abrirNuevaCot()"><i data-lucide="plus"></i> Crear la primera</button></div></div>';refreshIcons();return;}
  pintarCots(el,top,false);
}
function filtrarCots(){
  const q=sGet('bq');
  renderCots(cots.filter(c=>(!cotEstado||c.estado===cotEstado)&&(!q||match(`${c.numero} ${c.titulo||''} ${c.cliente_nombre||''} ${c.estado}`,q))));
}
function renderCots(lista){
  const el=document.getElementById('tbl-cots');renderChipsCots();
  if(!lista.length){el.innerHTML='<div class="empty"><div class="empty-ico" style="display:flex;justify-content:center;color:var(--t3)"><i data-lucide="file-text" style="width:36px;height:36px"></i></div><p>Sin cotizaciones</p></div>';refreshIcons();return;}
  pintarCots(el,lista,true);
}
// Total de la lista, visible solo en el celular
function contadorHTML(n,uno,varios){return`<div class="mt-n">${n} ${n===1?uno:varios}</div>`;}
// Tocar una de las últimas cotizaciones la abre
function verReciente(e,id){if(!e.target.closest('select'))verCot(id);}
function pintarCots(el,lista,acc){
  pintarTabla(el,`${acc?contadorHTML(lista.length,'cotización','cotizaciones'):''}<table class="tc tc-cot"><thead><tr><th>N\u00famero</th><th>Cliente</th><th>T\u00edtulo</th><th>Estado</th><th>Total</th><th>Fecha</th>${acc?'<th></th>':''}</tr></thead><tbody>`,lista,c=>`
  <tr${acc?'':` onclick="verReciente(event,${c.id})"`}>
    <td class="tc-cod"><span style="font-family:'DM Mono',monospace;font-size:12px;color:var(--acc)">${esc(c.numero)}</span></td>
    <td class="tc-tit"><div style="font-weight:500">${esc(c.cliente_nombre||'\u2014')}</div>${c.cliente_empresa?`<div style="font-size:11px;color:var(--t3)">${esc(c.cliente_empresa)}</div>`:''}</td>
    <td class="tc-sub"><span>${esc(c.titulo||'\u2014')}</span></td>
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
  </tr>`);
}
async function cambiarEstado(id,estado){
  const r=await api(`quotes?id=${id}`,{method:'PUT',body:JSON.stringify({estado})});
  if(!isErr(r)){const i=cots.findIndex(c=>c.id===id);if(i>=0)cots[i].estado=estado;actualizarContadores();renderChipsCots();toast('Estado actualizado','ok');}else{toast(r.msg,'err');[...document.querySelectorAll('#tbl-cots,#tbl-recientes')].forEach(t=>t._firma=null);filtrarCots();renderRecientes();}
}
async function eliminarCot(id,numero){
  if(!confirm(`¿Eliminar la cotización ${numero}?\nEsta acción no se puede deshacer.`))return;
  const r=await api(`quotes?id=${id}`,{method:'DELETE'});
  if(isErr(r)){toast(r.msg||'Error al eliminar','err');return;}
  cots=cots.filter(c=>c.id!==id);
  sTxt('s-cots',cots.length);
  actualizarContadores();
  filtrarCots();renderRecientes();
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
  pintarTabla(el,`<div class="mt-n">${lista.length} ${lista.length===1?'material':'materiales'}</div><table class="mat-tbl"><thead><tr><th>C\u00f3digo</th><th>Nombre</th><th>Categor\u00eda</th><th>Unidad</th>${adminCols}<th></th></tr></thead>
  <tbody>`,lista,m=>{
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
      <button type="button" class="btn btn-ok btn-sm mt-web" onclick="addItem(${m.id});ir('nueva-cot');irSubTab('cotizacion');toast('Agregado \u2713','ok')"><i data-lucide="plus" style="width:14px;height:14px"></i> Cotizar</button>
      ${isAdmin?`<button type="button" class="btn btn-ghost btn-sm" onclick="editarMat(${m.id})" title="Editar" aria-label="Editar"><i data-lucide="pencil" style="width:14px;height:14px"></i></button>`:''}
      ${isAdmin?`<button type="button" class="btn btn-danger btn-sm" onclick="eliminarMat(${m.id})" title="Eliminar" aria-label="Eliminar"><i data-lucide="trash-2" style="width:14px;height:14px"></i></button>`:''}
    </div></td>
  </tr>`;},JSON.stringify(cotItems.map(i=>[i.material_id,i.cantidad])));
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
  pintarTabla(el,`${contadorHTML(lista.length,'cliente','clientes')}<table class="tc tc-cli"><thead><tr><th>Nombre</th><th>Empresa</th><th>RUC/C\u00e9dula</th><th>Tel\u00e9fono</th><th>Email</th><th></th></tr></thead>
  <tbody>`,lista,c=>`<tr>
    <td class="tc-tit" style="font-weight:500"><span class="tc-av">${inicial(c.nombre)}</span>${esc(c.nombre)}</td><td class="tc-sub" style="color:var(--t2)">${esc(c.empresa||'\u2014')}</td>
    <td class="tc-dato" data-l="RUC / Cédula" style="font-family:'DM Mono',monospace;font-size:12px;color:var(--t3)">${esc(c.ruc_cedula||'\u2014')}</td>
    <td class="tc-dato" data-l="Teléfono" style="color:var(--t3);font-size:13px">${enlaceHTML('tel',c.telefono)}</td>
    <td class="tc-dato" data-l="Correo" style="color:var(--t3);font-size:13px">${enlaceHTML('mailto',c.email)}</td>
    <td class="tc-acc"><div style="display:flex;gap:5px;align-items:center"><button type="button" class="btn btn-ghost btn-sm" onclick="editarCli(${c.id})" title="Editar"><i data-lucide="pencil" style="width:14px;height:14px"></i></button><button type="button" class="btn btn-danger btn-sm" onclick="eliminarCli(${c.id})" title="Eliminar"><i data-lucide="trash-2" style="width:14px;height:14px"></i></button></div></td>
  </tr>`);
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
  if(title)title.innerHTML=`<i data-lucide="banknote" style="width:26px;height:26px;stroke-width:2;color:var(--acc)"></i> Nueva cotizaci\u00f3n`;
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
  pintarTabla(el,`<div class="mt-n">${lista.length} ${lista.length===1?'material':'materiales'}</div><table class="mat-tbl"><thead><tr><th>C\u00f3digo</th><th>Nombre</th><th>Categor\u00eda</th><th>Unidad</th>${adminCols}<th>P. Venta</th><th></th></tr></thead>
  <tbody>`,lista,m=>{
    const added=addedIds.has(m.id);
    const margen=parseFloat(m.margen_ganancia||0).toFixed(1);
    const margenColor=parseFloat(margen)>=20?'var(--ok)':parseFloat(margen)>=10?'var(--acc)':'var(--err)';
    const adminTds=isAdmin?`
      <td class="mt-dato" data-l="Costo" style="font-family:'DM Mono',monospace;font-size:12px;color:var(--t2)">$${parseFloat(m.precio_costo||0).toFixed(2)}</td>
      <td class="mt-dato" data-l="Margen"><span style="font-size:12px;font-weight:700;color:${margenColor}">${margen}%</span></td>`:'';
    return`<tr style="${added?'background:rgba(34,197,94,.06);':''}">
    <td class="mt-cod"><span style="font-family:'DM Mono',monospace;font-size:12px;color:var(--acc)">${esc(m.codigo)}</span></td>
    <td class="mt-nom" style="font-weight:500">${q?resaltar(m.nombre,q):esc(m.nombre)}</td>
    <td class="mt-cat"><span style="font-size:12px;color:var(--t3)">${esc(m.categoria_nombre||'\u2014')}</span></td>
    <td class="mt-uni" style="color:var(--t3);font-size:12px">${esc(m.unidad)}</td>
    ${adminTds}
    <td class="mt-venta" style="font-family:'DM Mono',monospace;font-weight:700;color:var(--acc)">$${parseFloat(m.precio_venta).toFixed(2)}</td>
    <td class="mt-acc"><span class="mt-cot">${pasoCotHTML(m.id)}</span>${added
      ?`<span class="paso-web mt-web"><button type="button" aria-label="Quitar uno" onclick="pasoCot(${m.id},-1)">−</button><b>${cotItems.find(i=>i.material_id===m.id).cantidad}</b><button type="button" aria-label="Agregar uno" onclick="pasoCot(${m.id},1)">+</button></span>`
      :`<button type="button" class="btn btn-ok btn-sm mt-web" onclick="addItem(${m.id});toast('Agregado \u2713','ok')"><i data-lucide="plus" style="width:14px;height:14px"></i> Agregar</button>`
    }</td>
  </tr>`;},q+JSON.stringify(cotItems.map(i=>[i.material_id,i.cantidad])));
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
  const tabN=document.getElementById('nc-tab-n');
  if(tabN){tabN.hidden=!cotItems.length;tabN.textContent=cotItems.length;}
  if(!cotItems.length){
    cont.innerHTML=`<div class="nc-vacio" style="text-align:center;padding:20px;color:var(--t3);font-size:13px;background:var(--s2);border-radius:8px;border:1px dashed var(--bd2)">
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
      <input class="item-inp item-desc" value="${esc(it.descripcion)}" placeholder="${adic?'Material o servicio adicional':'Descripción'}" aria-label="Descripción" title="${esc(it.descripcion)}" onchange="${lista}[${i}].descripcion=this.value;this.title=this.value"/>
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
  // Barra bajo la Base de Materiales (solo se ve en web)
  const barra=document.getElementById('nc-barra'),n=cotItems.length;
  if(barra){
    barra.hidden=!n;
    barra.innerHTML=`<span><b>${n} ${n===1?'material':'materiales'}</b> en la cotización</span><strong>$${total.toFixed(2)}</strong><button type="button" class="btn btn-primary" onclick="irSubTab('cotizacion');window.scrollTo(0,0)">Ver cotización</button>`;
  }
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
  let cliente=sGet('nc-cliente').trim(),empresa='';
  // Al elegir un cliente registrado el campo muestra "nombre / empresa"; la guardada los tiene por separado
  const reg=clis.find(c=>String(c.id)===sGet('nc-cliente-id'));
  if(reg&&reg.empresa&&cliente===`${reg.nombre} / ${reg.empresa}`){cliente=reg.nombre;empresa=reg.empresa;}
  return{
    numero:sGet('nc-numero')||genNum(),
    creado_en:(sGet('nc-fecha')||fechaLocalISO())+'T00:00:00',
    validez_dias:sGet('nc-validez'),
    titulo:tituloCot(),descripcion:sGet('nc-descripcion'),notas:notasCot(),
    cliente_nombre:cliente,cliente_empresa:empresa,cliente_ruc:sGet('nc-ruc'),cliente_telefono:sGet('nc-telefono'),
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
  const validez=parseInt(c.validez_dias,10)||30,vence=new Date(c.creado_en);vence.setDate(vence.getDate()+validez);
  // La forma de pago se guarda como primera línea de las notas: en el PDF va aparte
  const lineas=(c.notas||'').split('\n'),pago=lineas.find(l=>l.startsWith('Forma de pago:'))||'';
  return{
    numero:c.numero||'',fechaFmt,
    venceFmt:vence.toLocaleDateString('es-EC',{day:'2-digit',month:'long',year:'numeric'}),
    validez,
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
    // El título suele ser el mismo nombre del cliente: solo se usa si dice otra cosa
    descripcionTrabajo:(c.descripcion||((c.titulo||'').startsWith(c.cliente_nombre||c.cliente_empresa||'Nueva cotización')?'':c.titulo)||'').trim(),
    items,
    subtotal:parseFloat(c.subtotal)||0,
    descuentoPct:parseFloat(c.descuento_pct)||0,
    descuentoValor:parseFloat(c.descuento_valor)||0,
    ivaValor:parseFloat(c.iva_valor)||0,
    ivaSumarioText:textoIvaGuardada(c),
    total:parseFloat(c.total)||0,
    formaPago:pago.replace('Forma de pago:','').trim(),
    notas:lineas.filter(l=>l!==pago).join('\n').trim()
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

function formatMoney(valor) {
  return '$' + valor.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Cargar logo como base64
let logoBase64 = null;
async function cargarLogoBase64() {
  if (logoBase64) return logoBase64;
  try {
    const response = await fetch('logo_doc.jpg');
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

// Único diseño de PDF de cotización: lo usan Mis Cotizaciones, Ver y el editor (plantilla en PdfComun.js)
async function generarPdfCotizacion(cot) {
  _mostrarLoadingPdf('Preparando la cotización…');
  try {
    const c = construirModeloPdfGuardada(cot);
    const p = await pdfDocumento({ titulo: 'COTIZACIÓN', numero: 'N.º ' + c.numero, meta: [
      ['Fecha de emisión', c.fechaFmt], ['Válida hasta', `${c.venceFmt} (${c.validez} días)`], ['Elaborado por', c.elaborador || '-'],
    ] });
    const { m, ancho, W } = p, medio = (ancho - 6) / 2;
    _actualizarLoadingPdf('Escribiendo los datos…', 40);

    // Cliente y empresa, en dos recuadros de igual alto
    const bloque = (titulo, nombre, filas) => ({ titulo, nombre: p.partir(nombre, medio - 10, 11, 'bold'), filas: filas.filter(f => f[1]).map(([k, v]) => [k, p.partir(v, medio - 28, 8.5)]) });
    const bloques = [
      bloque('CLIENTE', c.cliente.nombre, [['Empresa', c.cliente.empresa], ['RUC / C.I.', c.cliente.ruc], ['Teléfono', c.cliente.tel], ['Correo', c.cliente.email], ['Dirección', c.cliente.dir]]),
      bloque('EMPRESA', 'SEST', [['RUC', c.empresa.ruc], ['Teléfono', c.empresa.tel], ['Correo', c.empresa.email], ['Dirección', c.empresa.dir]]),
    ];
    if (!bloques[1].filas.length) bloques[1].filas.push(['', p.partir('Servicios Eléctricos y Seguridad Tapia', medio - 10, 8.5)]);
    const alto = Math.max(...bloques.map(b => 12 + b.nombre.length * 4.8 + b.filas.reduce((s, f) => s + f[1].length * 3.7 + 1.3, 0)));
    bloques.forEach((b, i) => {
      const x = m + i * (medio + 6);
      p.caja(x, p.y, medio, alto, PDF_FONDO);
      p.caja(x, p.y, .9, alto, i ? PDF_ORO : PDF_AZUL);
      p.txt(b.titulo, x + 5, p.y + 6, 7.5, 'bold', PDF_GRIS);
      p.txt(b.nombre, x + 5, p.y + 11.6, 11, 'bold', PDF_AZUL);
      let y = p.y + 12 + b.nombre.length * 4.8;
      b.filas.forEach(([k, v]) => {
        if (k) p.txt(k, x + 5, y, 8.5, 'normal', PDF_GRIS);
        p.txt(v, x + (k ? 23 : 5), y, 8.5);
        y += v.length * 3.7 + 1.3;
      });
    });
    p.y += alto + 10;

    if (c.descripcionTrabajo) {
      const l = p.partir(c.descripcionTrabajo, ancho, 9.5);
      p.seccion('Descripción del trabajo');
      p.y += 5.5;
      // Una descripción muy larga sigue en la hoja siguiente
      l.forEach(t => { p.reservar(4.4); p.txt(t, m, p.y, 9.5); p.y += 4.4; });
      p.y += 6;
    }

    _actualizarLoadingPdf('Armando la tabla de materiales…', 65);
    p.reservar(30);
    p.seccion('Detalle de materiales y servicios');
    const der = { halign: 'right' }, cen = { halign: 'center' };
    p.tabla({
      startY: p.y + 3,
      head: [['N.º', 'Descripción', 'Cant.', 'Unidad', 'P. unitario', 'IVA', 'Total con IVA']],
      body: c.items.map((it, i) => [String(i + 1), it.desc || '-', String(it.cant), it.unidad, formatMoney(it.pUnit), textoIvaItem(it.ivaPct), formatMoney(filaConIva(it.sub, it.ivaPct).total)]),
      columnStyles: { 0: { ...cen, cellWidth: 10, textColor: PDF_GRIS }, 2: { ...cen, cellWidth: 15 }, 3: { ...cen, cellWidth: 21 }, 4: { ...der, cellWidth: 24 }, 5: { ...cen, cellWidth: 13 }, 6: { ...der, cellWidth: 27, fontStyle: 'bold' } },
      didParseCell: d => { if (d.section === 'head') d.cell.styles.halign = ['center', 'left', 'center', 'center', 'right', 'center', 'right'][d.column.index]; },
    });

    // Totales a la derecha y condiciones a la izquierda
    const filas = [['Subtotal sin IVA', formatMoney(c.subtotal)], ...(c.descuentoValor > 0 ? [[`Descuento (${c.descuentoPct}%)`, '-' + formatMoney(c.descuentoValor)]] : []), [c.ivaSumarioText || 'IVA', formatMoney(c.ivaValor)]];
    p.y += 7;
    p.reservar(filas.length * 6 + 60); // con espacio para las firmas, para que no queden solas en otra hoja
    const xt = W - m - 76, y0 = p.y, hoja = p.doc.internal.getNumberOfPages();
    let y = y0 + 3;
    filas.forEach(([k, v]) => { p.txt(k, xt + 4, y, 9, 'normal', PDF_GRIS); p.txt(v, W - m - 4, y, 9, 'bold', PDF_TEXTO, { align: 'right' }); y += 6; });
    p.caja(xt, y - 1.5, 76, 11.5, PDF_AZUL);
    p.txt('TOTAL', xt + 4, y + 6, 11, 'bold', [255, 255, 255]);
    p.txt(formatMoney(c.total), W - m - 4, y + 6.2, 14, 'bold', [255, 255, 255], { align: 'right' });
    const finTotales = y + 10;

    const parrafos = [['Forma de pago', c.formaPago], ['Notas y condiciones', c.notas]].filter(x => x[1]);
    let ancho2 = ancho - 76 - 10;
    p.y = y0 + 3;
    parrafos.forEach(([k, v]) => {
      // Junto a los totales mientras quepa; debajo, a todo lo ancho
      if (p.y > finTotales - 4 && p.doc.internal.getNumberOfPages() === hoja) { p.y = Math.max(p.y, finTotales + 7); ancho2 = ancho; }
      let l = p.partir(v, ancho2, 9);
      if (ancho2 < ancho && p.y + 5 + l.length * 4.1 > finTotales + 12) { p.y = finTotales + 8; ancho2 = ancho; l = p.partir(v, ancho2, 9); }
      p.reservar(10);
      p.txt(k, m, p.y, 9, 'bold', PDF_AZUL);
      p.y += 5;
      l.forEach(t => { p.reservar(4.1); p.txt(t, m, p.y, 9); p.y += 4.1; });
      p.y += 3;
    });
    if (p.doc.internal.getNumberOfPages() === hoja) p.y = Math.max(p.y, finTotales);

    // Firmas
    p.reservar(44);
    p.y += 27;
    [['Aceptado por el cliente', c.cliente.nombre === 'Sin cliente' ? '' : c.cliente.nombre, c.cliente.ruc], ['Elaborado por', c.elaborador, c.ingenieroRuc]].forEach(([rol, nombre, id], i) => {
      const x = m + 6 + i * (medio + 6), w = medio - 12, op = { align: 'center' };
      p.linea(x, p.y, x + w, PDF_TEXTO, .25);
      const n = p.partir(nombre || ' ', w, 9.5, 'bold').slice(0, 2);
      p.txt(n, x + w / 2, p.y + 4.8, 9.5, 'bold', PDF_TEXTO, op);
      const yy = p.y + 4.8 + n.length * 4.1;
      p.txt(id ? 'C.I. / RUC: ' + id : 'C.I. / RUC: ____________________', x + w / 2, yy, 8.5, 'normal', PDF_GRIS, op);
      p.txt(rol, x + w / 2, yy + 4.2, 8.5, 'normal', PDF_GRIS, op);
    });

    p.cerrar();
    await guardarPDF(p.doc, `${c.numero}.pdf`);
    toast('PDF descargado ✓', 'ok');
  } catch (e) {
    console.error('PDF de la cotización:', e);
    toast('No se pudo generar el PDF', 'err');
  } finally { _ocultarLoadingPdf(); }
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
function nombreSinTitulo(){return `${usuario?.nombre||''} ${usuario?.apellido||''}`.trim().split(/\s+/).filter(x=>!/^\p{L}+\.$/u.test(x)).join(' ');}
// Iniciales del nombre y del apellido, sin contar el título: "Ing. Ana Mora" es AM
function inicialesUsuario(){
  const partes=nombreSinTitulo().split(' ').filter(Boolean);
  const ini=x=>x?x[0].toUpperCase():'';
  // Con cuatro palabras son dos nombres y dos apellidos
  return partes.length?ini(partes[0])+ini(partes.length>3?partes[2]:partes[1]):'?';
}
function _actualizarUiUsuario(){
  pintarSaludo();
  const nombre=usuario?.nombre||'';
  const apellido=usuario?.apellido||'';
  const nombreCompleto=apellido?`${nombre} ${apellido}`:nombre;
  const inicial=inicialesUsuario();
  // sidebar
  const nmEl=document.getElementById('user-nm');
  const avEl=document.getElementById('user-av');
  if(nmEl)nmEl.textContent=nombreSinTitulo()||nombreCompleto; // el espacio es corto: el título se lee en el menú
  if(avEl)avEl.textContent=inicial;
  // dropdown
  const ddAv=document.getElementById('dd-av');
  const ddNm=document.getElementById('dd-nombre');
  const ddEm=document.getElementById('dd-email');
  const ddCed=document.getElementById('dd-cedula');
  if(ddAv)ddAv.textContent=inicial;
  if(ddNm)ddNm.textContent=nombreCompleto;
  if(ddEm)ddEm.textContent=usuario?.email||'';
  if(ddCed){ddCed.textContent=usuario?.cedula?`C.I. / RUC ${usuario.cedula}`:'';ddCed.parentElement.hidden=!usuario?.cedula;}
  const ddRol=document.getElementById('dd-rol');if(ddRol)ddRol.innerHTML=rolIconHTML(usuario||{});
}
function cerrarMenuUsuario(){
  document.getElementById('user-dropdown')?.classList.remove('open');
  const card=document.getElementById('user-card-btn');
  card?.classList.remove('dd-open');card?.setAttribute('aria-expanded','false');
}
function toggleUserDropdown(e){
  e.stopPropagation();
  const card=document.getElementById('user-card-btn'),dd=document.getElementById('user-dropdown');
  if(!dd||!card)return;
  if(dd.classList.contains('open')){cerrarMenuUsuario();return;}
  // En web se abre encima de la tarjeta; en celular sale desde abajo (lo ubica el CSS)
  const rect=card.getBoundingClientRect();
  dd.style.setProperty('--dd-x',rect.left+'px');
  dd.style.setProperty('--dd-y',(window.innerHeight-rect.top+10)+'px');
  dd.classList.add('open');
  card.classList.add('dd-open');card.setAttribute('aria-expanded','true');
}
document.addEventListener('click',e=>{if(!document.getElementById('user-dropdown')?.contains(e.target))cerrarMenuUsuario();});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.getElementById('user-dropdown')?.classList.contains('open')){cerrarMenuUsuario();document.getElementById('user-card-btn').focus();}
  if((e.key==='Enter'||e.key===' ')&&e.target.id==='user-card-btn'){e.preventDefault();toggleUserDropdown(e);if(document.getElementById('user-dropdown').classList.contains('open'))document.querySelector('#user-dropdown .dd-item').focus();}
});
function abrirEditarPerfil(){
  cerrarMenuUsuario();
  // rellenar modal
  const inicial=inicialesUsuario();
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
  sTxt('perfil-cab-nombre',`${usuario?.nombre||''} ${usuario?.apellido||''}`.trim());
  const rolEl=document.getElementById('perfil-cab-rol');if(rolEl)rolEl.innerHTML=rolIconHTML(usuario||{});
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
function salir(){localStorage.clear();location.href='/';}
async function logout(){
  if(window.sestCerrarSesion&&!(await sestCerrarSesion()))return; // app: avisa si hay cambios sin enviar
  salir();
}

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
  <tbody>${cats.map(c=>`<tr onclick="verCategoria(${c.id})">
    <td class="tc-tit" style="font-weight:600">${esc(c.nombre)}</td>
    <td class="tc-sub" style="color:var(--t3)">${esc(c.descripcion||'\u2014')}</td>
    <td class="tc-num" style="color:var(--t3);font-size:12px">${mats.filter(m=>m.categoria_id===c.id).length} materiales</td>
  </tr>`).join('')}</tbody></table>`;
}
// En web, tocar una categoría muestra sus materiales
function verCategoria(id){
  if(window.innerWidth<=768)return;
  sSet('bm','');sSet('bm-cat',id);ir('materiales');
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
  el.innerHTML=`${contadorHTML(usuarios.length,'usuario','usuarios')}<table class="tc tc-usu"><thead><tr><th>Nombre</th><th>Email</th><th>Rol / Nivel</th><th>Acceso Admin</th><th>Compartir datos</th><th>Estado</th>${isPrincipalAdmin?'<th>Contraseña</th>':''}</tr></thead>
  <tbody>${usuarios.map(u=>`<tr>
    <td class="tc-tit" style="font-weight:600"><span class="tc-av">${inicial(u.nombre)}</span>${esc(u.nombre)}</td>
    <td class="tc-sub" style="color:var(--t3);font-size:13px" title="${esc(u.email)}">${esc(u.email)}</td>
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
    ${isPrincipalAdmin?`<td class="tc-dato" data-l="Contraseña">${u.id===usuario.id?'<span>Es tu cuenta</span>':`<button type="button" class="btn btn-ghost btn-sm usu-cod" title="Dar código" aria-label="Dar código" onclick="abrirCodigoClave(${u.id})"><i data-lucide="key-round"></i> Dar código</button>`}</td>`:''}
  </tr>`).join('')}</tbody></table>`;
  refreshIcons();
}
// Código para que un usuario que olvidó su contraseña cree otra
let _codigoClave=null;
function abrirCodigoClave(id){
  const u=usuarios.find(x=>x.id===id);if(!u)return;
  _codigoClave={id};
  sTxt('cod-nombre',u.nombre);sTxt('cod-email',u.email);sTxt('cod-numero','');
  document.getElementById('cod-antes').hidden=false;document.getElementById('cod-listo').hidden=true;
  const b=document.getElementById('btn-cod');b.innerHTML='Generar código';b.disabled=false;
  openModal('m-codigo');
}
async function accionCodigoClave(){
  const b=document.getElementById('btn-cod');
  if(_codigoClave.codigo){
    const c=_codigoClave.codigo;
    const msg=`Hola, para crear tu contraseña nueva del Cotizador SEST:\n1. Entra a https://cotizador-sest.pages.dev\n2. Toca "¿Olvidaste tu contraseña?" y luego "Ya tengo un código"\n3. Escribe tu correo ${_codigoClave.email} y este código: ${c}\n\nVence en ${_codigoClave.horas} horas y sirve una sola vez.`;
    try{await navigator.clipboard.writeText(msg);toast('Mensaje copiado');}catch{toast('No se pudo copiar. Anota el código','err');}
    return;
  }
  b.disabled=true;b.textContent='Generando…';
  const abierto=_codigoClave,r=await api('users?id='+abierto.id,{method:'POST'});
  if(abierto!==_codigoClave)return;
  b.disabled=false;
  if(isErr(r)){b.textContent='Generar código';toast(r?.msg||'No se pudo generar','err');return;}
  Object.assign(_codigoClave,r,{codigo:r.codigo.slice(0,4)+' '+r.codigo.slice(4)});
  sTxt('cod-numero',_codigoClave.codigo);sTxt('cod-horas',r.horas);
  document.getElementById('cod-antes').hidden=true;document.getElementById('cod-listo').hidden=false;
  b.textContent='Copiar mensaje para enviar';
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

let calcInited = false;

function initCalculadora() {
  if (!calcInited) {
    calcInited = true;
    initCables();
    initProtecciones();
    initTuberias();
    initBalance();
  }
  refreshIcons();
}

function irCalcTab(tab) {
  anotarVisita();
  document.querySelectorAll('[data-calctab]').forEach(el => {
    if (el.id.startsWith('calctab-')) el.style.display = el.id === 'calctab-' + tab ? '' : 'none';
  });
  document.querySelectorAll('.cot-tab[data-calctab]').forEach(btn => {
    const on = btn.dataset.calctab === tab;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', on);
  });
  refreshIcons();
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

// ── Instalar la web en la computadora ───────────────────────
// El navegador avisa cuando se puede; el mismo ícono sale también en su barra de direcciones
let _instalador=null;
function _pintarInstalador(){const b=document.getElementById('btn-instalar-pc');if(b)b.hidden=!_instalador;}
window.addEventListener('beforeinstallprompt',e=>{
  e.preventDefault(); // en el celular evita el aviso automático: ahí se usa la app
  _instalador=e;_pintarInstalador();
});
window.addEventListener('appinstalled',()=>{_instalador=null;_pintarInstalador();});
async function instalarEnPC(){
  const e=_instalador;if(!e)return;
  _instalador=null; // solo se puede usar una vez; si se cancela, el navegador vuelve a avisar
  _pintarInstalador();
  await e.prompt();
}

// Abrir modal y sincronizar checkboxes con estado actual
function abrirConfigModulos() {
  cerrarMenuUsuario();
  Object.keys(MODULOS_CONFIG).forEach(mod => {
    const cb = document.getElementById('mod-' + mod);
    if (cb) cb.checked = _modulosState[mod] !== false;
  });
  openModal('m-config-modulos');
}

// ── Eliminar la cuenta ──────────────────────────────────────
let _codigoEliminar='';
async function abrirEliminarCuenta(){
  closeModal('m-config-modulos');
  _codigoEliminar='ELIMINAR-'+String(crypto.getRandomValues(new Uint32Array(1))[0]%10000).padStart(4,'0');
  sTxt('eli-email',usuario.email);sTxt('eli-muestra',_codigoEliminar);sTxt('eli-err','');
  sSet('eli-codigo','');sSet('eli-pass','');
  document.getElementById('eli-err').classList.remove('show');
  document.getElementById('eli-suc-caja').hidden=true;
  document.getElementById('eli-sucesor').innerHTML='';
  _revisarEliminar();
  openModal('m-eliminar');
  // El único administrador principal debe dejar a otro en su lugar
  if(usuario.rol!=='admin')return;
  const us=await api('users?todos=1');
  if(isErr(us))return; // el servidor igual lo pide
  const otros=us.filter(u=>u.id!==usuario.id&&u.activo);
  if(!otros.length||otros.some(u=>u.rol==='admin'))return;
  document.getElementById('eli-sucesor').innerHTML='<option value="">Elige un usuario</option>'+
    otros.map(u=>`<option value="${u.id}">${esc(`${u.nombre} ${u.apellido||''}`.trim())} (${esc(u.email)})</option>`).join('');
  document.getElementById('eli-suc-caja').hidden=false;
  _revisarEliminar();
}
function _eliminarListo(){
  return sGet('eli-codigo').trim().toUpperCase()===_codigoEliminar&&!!sGet('eli-pass')
    &&(document.getElementById('eli-suc-caja').hidden||!!sGet('eli-sucesor'));
}
function _revisarEliminar(){document.getElementById('btn-eliminar').disabled=!_eliminarListo();}
async function eliminarCuenta(){
  if(!_eliminarListo())return;
  const err=document.getElementById('eli-err');
  err.classList.remove('show');
  setBL('btn-eliminar',true);
  const r=await api('auth/delete-account',{method:'POST',body:JSON.stringify({password:sGet('eli-pass'),sucesor_id:sGet('eli-sucesor')||null})});
  if(!r)return; // la sesión ya no era válida
  if(isErr(r)){
    err.textContent=r.msg;err.classList.add('show');
    _revisarEliminar();
    return;
  }
  try{await window.sestBorrarCopia?.();}catch(e){console.error('[eliminar cuenta]',e);}
  closeModal('m-eliminar');
  toast('Tu cuenta fue eliminada');
  setTimeout(salir,1800);
}
