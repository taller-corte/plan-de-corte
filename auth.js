/* Entrada con usuario y contraseña (Supabase), pedidos por usuario, compartir y notas */
(function(){
// Datos públicos del proyecto de Supabase (la clave "publishable/anon" está hecha para ir en la página;
// lo que protege los pedidos son las reglas de la base de datos).
const SUPABASE_URL='https://mjnzksbdebijqxcwqnxa.supabase.co';
const SUPABASE_KEY='sb_publishable_2ms95xo1tt5SO2y-iwHNlQ_0EIbJa1e';
const DOMINIO='plan-de-corte.local'; // "juan" se guarda como "juan@plan-de-corte.local"
const INACTIVO_MIN=30; // minutos sin usar la app antes de cerrar la sesión sola
const KEY_ACT='corte.ultimaActividad';

const $=q=>document.querySelector(q);
const sb=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);

/* ---------- Pedidos en Supabase: propios y compartidos ---------- */
function makeTeam(uid){
  const st={nombres:{},owner:{},base:{},shares:{},actual:null,notasDe:null,subs:[],lista:[]};
  const esc=t=>String(t==null?'':t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const nom=id=>id===uid?'tú':(st.nombres[id]||'un compañero');
  const toast=m=>{if(ctx.toast)ctx.toast(m)};
  const hora=t=>{const d=new Date(t);const hoy=new Date().toDateString()===d.toDateString();
    return (hoy?'hoy':d.toLocaleDateString('es-ES',{day:'numeric',month:'short'}))+' '+d.toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'})};

  async function cargarNombres(){const {data}=await sb.rpc('companeros');(data||[]).forEach(r=>{st.nombres[r.id]=r.nombre})}

  async function refresh(){
    const desde=new Date(Date.now()-90*864e5).toISOString();
    const [p,c,n,l]=await Promise.all([
      sb.from('pedidos').select('user_id,id,nombre,fecha,datos,resumen,actualizado_por').order('fecha',{ascending:false}).limit(500),
      sb.from('pedido_compartido').select('user_id,pedido_id,con'),
      sb.from('notas').select('user_id,pedido_id,autor,creada').gte('creada',desde).neq('autor',uid),
      sb.from('nota_leida').select('user_id,pedido_id,hasta').eq('lector',uid)]);
    const err=p.error||c.error||n.error||l.error;
    if(err){st.subs.forEach(s=>s.fail&&s.fail(err));throw err}
    const k=(o,i)=>o+'|'+i;
    st.shares={};(c.data||[]).forEach(r=>{(st.shares[k(r.user_id,r.pedido_id)]=st.shares[k(r.user_id,r.pedido_id)]||[]).push(r.con)});
    const leida={};(l.data||[]).forEach(r=>{leida[k(r.user_id,r.pedido_id)]=Date.parse(r.hasta)});
    const nuevas={};(n.data||[]).forEach(r=>{const kk=k(r.user_id,r.pedido_id);if(Date.parse(r.creada)>(leida[kk]||0))nuevas[kk]=(nuevas[kk]||0)+1});
    if(Object.keys(st.nombres).length<2||(c.data||[]).some(r=>!st.nombres[r.con]||!st.nombres[r.user_id]))await cargarNombres().catch(()=>{});
    st.lista=p.data;
    const docs=p.data.map(r=>{
      const kk=k(r.user_id,r.id),con=(st.shares[kk]||[]),propio=r.user_id===uid;
      st.owner[r.id]=r.user_id;if(st.base[r.id]==null)st.base[r.id]=Number(r.fecha);
      let info='';
      if(propio){if(con.length)info='Compartido con '+con.map(nom).join(', ')}
      else{const otros=con.filter(x=>x!==uid);info='De '+nom(r.user_id)+(otros.length?' · también '+otros.map(nom).join(', '):'')}
      return{id:r.id,data:()=>({nombre:r.nombre,fecha:Number(r.fecha),datos:r.datos,resumen:r.resumen,propio,info,nuevas:st.actual===r.id?0:(nuevas[kk]||0)})};
    });
    st.subs.forEach(s=>s.ok({metadata:{fromCache:false},docs}));
    if(st.actual&&st.notasDe!==st.actual)cargarNotas().catch(()=>{});
  }

  const col={
    doc:id=>({
      set:async rec=>{
        const owner=st.owner[id];
        if(owner){
          const {data:cur}=await sb.from('pedidos').select('fecha,actualizado_por').eq('user_id',owner).eq('id',id).maybeSingle();
          if(cur&&st.base[id]!=null&&Number(cur.fecha)!==Number(st.base[id])&&cur.actualizado_por&&cur.actualizado_por!==uid){
            if(!Object.keys(st.nombres).length)await cargarNombres().catch(()=>{});
            const ok=confirm(`${nom(cur.actualizado_por)} cambió este pedido (${hora(Number(cur.fecha))}) mientras lo tenías abierto.\n\n«Aceptar»: guardar tu versión encima de la suya.\n«Cancelar»: no guardar todavía.`);
            if(!ok)throw{code:'cancelado'};
          }
        }
        let error;
        if(!owner||owner===uid)({error}=await sb.from('pedidos').upsert({id,user_id:uid,...rec},{onConflict:'user_id,id'}));
        else({error}=await sb.from('pedidos').update(rec).eq('user_id',owner).eq('id',id));
        if(error)throw error;
        if(!owner)st.owner[id]=uid;
        st.base[id]=rec.fecha;
        refresh().catch(()=>{});
      },
      delete:async()=>{
        const owner=st.owner[id];let error;
        if(!owner||owner===uid)({error}=await sb.from('pedidos').delete().eq('user_id',uid).eq('id',id));
        else({error}=await sb.from('pedido_compartido').delete().eq('user_id',owner).eq('pedido_id',id).eq('con',uid));
        if(error)throw error;refresh().catch(()=>{});
      }
    }),
    orderBy(){return col},limit(){return col},
    onSnapshot(ok,fail){st.subs.push({ok,fail});refresh().catch(()=>{})}
  };

  /* ----- Notas del pedido abierto ----- */
  async function cargarNotas(){
    const id=st.actual,owner=id&&st.owner[id];
    const sec=$('#secNotas');sec.hidden=false;
    if(!id||!owner){
      st.notasDe=null;$('#nList').innerHTML='';$('#nInfo').textContent='';
      $('#nHint').textContent='Guarda el pedido para poder dejar notas.';$('#nText').disabled=true;$('#nAdd').disabled=true;return;
    }
    $('#nText').disabled=false;$('#nAdd').disabled=false;$('#nHint').textContent='Las verán los compañeros con los que compartas este pedido.';
    const {data,error}=await sb.from('notas').select('id,autor,texto,creada').eq('user_id',owner).eq('pedido_id',id).order('creada');
    if(error||st.actual!==id)return;
    if(!data.every(r=>st.nombres[r.autor]))await cargarNombres().catch(()=>{});
    st.notasDe=id;
    $('#nInfo').textContent=data.length?data.length+(data.length===1?' nota':' notas'):'';
    $('#nList').innerHTML=data.map(r=>`<div class="nota${r.autor===uid?' mia':''}"><small>${esc(nom(r.autor))} · ${esc(hora(Date.parse(r.creada)))}</small><p>${esc(r.texto)}</p></div>`).join('');
    await sb.from('nota_leida').upsert({lector:uid,user_id:owner,pedido_id:id,hasta:new Date().toISOString()},{onConflict:'lector,user_id,pedido_id'});
  }
  async function addNota(){
    const id=st.actual,owner=id&&st.owner[id],texto=$('#nText').value.trim();
    if(!owner||!texto)return;
    $('#nAdd').disabled=true;
    const {error}=await sb.from('notas').insert({user_id:owner,pedido_id:id,texto});
    $('#nAdd').disabled=false;
    if(error){toast('No se pudo guardar la nota. Inténtalo otra vez.');return}
    $('#nText').value='';st.notasDe=null;await cargarNotas().catch(()=>{});toast('Nota añadida');
  }
  $('#nAdd').onclick=addNota;
  $('#nText').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();addNota()}});

  /* ----- Ventana Compartir ----- */
  let compId=null;
  function cerrarShare(){$('#mShare').hidden=true;compId=null;if($('#drawer').hidden)$('#scrim').hidden=true}
  async function compartir(id){
    compId=id;await cargarNombres().catch(()=>{});
    const ya=new Set(st.shares[uid+'|'+id]||[]);
    const otros=Object.entries(st.nombres).filter(([i])=>i!==uid).sort((a,b)=>a[1].localeCompare(b[1],'es'));
    const p=st.lista.find(r=>r.id===id&&r.user_id===uid);
    $('#msT').textContent='Compartir «'+(p&&p.nombre||'pedido')+'»';
    $('#msList').innerHTML=otros.length?otros.map(([i,n])=>`<label class="chk"><input type="checkbox" value="${esc(i)}"${ya.has(i)?' checked':''}> ${esc(n)}</label>`).join('')
      :'<p class="hint">Todavía no hay más usuarios. Créalos en Supabase y aparecerán aquí.</p>';
    $('#mShare').hidden=false;$('#scrim').hidden=false;
    const f=$('#msList input');if(f)f.focus();
  }
  $('#msCancel').onclick=cerrarShare;
  $('#scrim').addEventListener('click',()=>{if(!$('#mShare').hidden)cerrarShare()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#mShare').hidden)cerrarShare()});
  $('#msOk').onclick=async()=>{
    const id=compId;if(!id)return;
    const antes=new Set(st.shares[uid+'|'+id]||[]);
    const ahora=new Set([...document.querySelectorAll('#msList input:checked')].map(x=>x.value));
    const poner=[...ahora].filter(x=>!antes.has(x)),quitar=[...antes].filter(x=>!ahora.has(x));
    $('#msOk').disabled=true;
    try{
      if(poner.length){const {error}=await sb.from('pedido_compartido').insert(poner.map(con=>({user_id:uid,pedido_id:id,con})));if(error)throw error}
      if(quitar.length){const {error}=await sb.from('pedido_compartido').delete().eq('user_id',uid).eq('pedido_id',id).in('con',quitar);if(error)throw error}
      cerrarShare();await refresh().catch(()=>{});
      toast(ahora.size?'Compartido con '+[...ahora].map(nom).join(', '):'Ya no está compartido');
    }catch(e){toast('No se pudo compartir. Inténtalo otra vez.')}
    finally{$('#msOk').disabled=false}
  };

  /* ----- Al abrir otro pedido y cada minuto ----- */
  function alAbrir(id){
    id=id||null;if(id===st.actual)return;
    st.actual=id;st.notasDe=null;
    const r=id&&st.lista.find(x=>x.id===id);if(r)st.base[id]=Number(r.fecha);
    cargarNotas().catch(()=>{});
  }
  setInterval(()=>{if(document.visibilityState==='visible'){refresh().catch(()=>{});if(st.actual){st.notasDe=null;cargarNotas().catch(()=>{})}}},60000);

  const ctx={uid,db:{collection:()=>col,refresh},alAbrir,compartir};
  return ctx;
}

function marcar(){try{localStorage.setItem(KEY_ACT,String(Date.now()))}catch(e){}}
function caducada(){try{const t=Number(localStorage.getItem(KEY_ACT));return t>0&&Date.now()-t>INACTIVO_MIN*60000}catch(e){return false}}
let ultimoMarcado=0;
['pointerdown','keydown','wheel','touchstart'].forEach(ev=>addEventListener(ev,()=>{const n=Date.now();if(n-ultimoMarcado>15000){ultimoMarcado=n;marcar()}},{passive:true,capture:true}));
async function salirPorInactividad(){try{sessionStorage.setItem('corte.aviso','1')}catch(e){}try{await sb.auth.signOut()}catch(e){}location.reload()}

let started=false;
function start(user){
  if(started)return;started=true;
  $('#login').hidden=true;document.body.classList.remove('locked');
  const e=user.email||'';
  $('#uName').textContent=e.endsWith('@'+DOMINIO)?e.slice(0,-DOMINIO.length-1):e;
  marcar();
  setInterval(()=>{if(caducada())salirPorInactividad()},30000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&caducada())salirPorInactividad()});
  window.startApp(makeTeam(user.id));
}
function showLogin(){
  $('#login').hidden=false;$('#lUser').focus();
  try{if(sessionStorage.getItem('corte.aviso')){sessionStorage.removeItem('corte.aviso');$('#lErr').textContent='Se cerró la sesión tras '+INACTIVO_MIN+' minutos sin uso.'}}catch(e){}
}

$('#bOut').onclick=async()=>{try{await sb.auth.signOut()}catch(e){}location.reload()};
sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'&&started)location.reload()});

$('#fLogin').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const u=$('#lUser').value.trim().toLowerCase(),pw=$('#lPass').value;
  if(!u||!pw)return;
  const email=u.includes('@')?u:u+'@'+DOMINIO;
  const b=$('#lGo');b.disabled=true;b.textContent='Entrando…';$('#lErr').textContent='';
  try{
    const {data,error}=await sb.auth.signInWithPassword({email,password:pw});
    if(error)throw error;
    $('#lPass').value='';start(data.user);
  }catch(err){
    const st=err&&err.status;
    $('#lErr').textContent=(st===400||(err&&err.code==='invalid_credentials'))?'Usuario o contraseña incorrectos.':'No se pudo conectar. Comprueba la conexión e inténtalo otra vez.';
  }finally{b.disabled=false;b.textContent='Entrar'}
});

sb.auth.getSession().then(async({data})=>{
  if(data&&data.session&&caducada()){try{sessionStorage.setItem('corte.aviso','1');await sb.auth.signOut()}catch(e){}showLogin();return}
  data&&data.session?start(data.session.user):showLogin();
}).catch(showLogin);
})();
