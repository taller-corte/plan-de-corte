/* Entrada con usuario y contraseña (Supabase) y pedidos guardados por usuario */
(function(){
// Datos públicos del proyecto de Supabase (la clave "publishable/anon" está hecha para ir en la página;
// lo que protege los pedidos son las reglas de la base de datos).
const SUPABASE_URL='https://mjnzksbdebijqxcwqnxa.supabase.co';
const SUPABASE_KEY='sb_publishable_2ms95xo1tt5SO2y-iwHNlQ_0EIbJa1e';
const DOMINIO='plan-de-corte.local'; // "juan" se guarda como "juan@plan-de-corte.local"

const $=q=>document.querySelector(q);
const sb=supabase.createClient(SUPABASE_URL,SUPABASE_KEY);

function makeDb(uid){
  const subs=[];
  async function refresh(){
    const {data,error}=await sb.from('pedidos').select('id,nombre,fecha,datos,resumen').order('fecha',{ascending:false}).limit(500);
    if(error){subs.forEach(s=>s.fail&&s.fail(error));throw error}
    const snap={metadata:{fromCache:false},docs:data.map(r=>({id:r.id,data:()=>({nombre:r.nombre,fecha:Number(r.fecha),datos:r.datos,resumen:r.resumen})}))};
    subs.forEach(s=>s.ok(snap));
  }
  const col={
    doc:id=>({
      set:async rec=>{const {error}=await sb.from('pedidos').upsert({id,user_id:uid,...rec},{onConflict:'user_id,id'});if(error)throw error;refresh().catch(()=>{})},
      delete:async()=>{const {error}=await sb.from('pedidos').delete().eq('id',id);if(error)throw error;refresh().catch(()=>{})}
    }),
    orderBy(){return col},limit(){return col},
    onSnapshot(ok,fail){subs.push({ok,fail});refresh().catch(()=>{})}
  };
  return {collection:()=>col,refresh};
}

let started=false;
function start(user){
  if(started)return;started=true;
  $('#login').hidden=true;document.body.classList.remove('locked');
  const e=user.email||'';
  $('#uName').textContent=e.endsWith('@'+DOMINIO)?e.slice(0,-DOMINIO.length-1):e;
  window.startApp({uid:user.id,db:makeDb(user.id)});
}
function showLogin(){$('#login').hidden=false;$('#lUser').focus()}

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

sb.auth.getSession().then(({data})=>{data&&data.session?start(data.session.user):showLogin()}).catch(showLogin);
})();
