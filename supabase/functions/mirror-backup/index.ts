import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Cache-Control':'no-store','Content-Type':'application/json'};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const uuid=(s:unknown)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const encoder=new TextEncoder();
async function digest(secret:string,user:string,challenge:string,code:string){
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(user+':'+challenge+':'+code)))).map(n=>n.toString(16).padStart(2,'0')).join('');
}
function randomCode(){let n:number;do{n=crypto.getRandomValues(new Uint32Array(1))[0];}while(n>=4294000000);return String(n%1000000).padStart(6,'0');}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return reply({error:'Método no permitido'},405);
 try{
  const auth=req.headers.get('Authorization');
  if(!auth?.startsWith('Bearer '))return reply({error:'No autorizado'},401);
  const url=Deno.env.get('SUPABASE_URL')||'', anon=Deno.env.get('SUPABASE_ANON_KEY')||'', service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
  const client=createClient(url,anon,{global:{headers:{Authorization:auth}}});
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user||!user.email||!user.email_confirmed_at)return reply({error:'Sesión no válida'},401);
  const db=createClient(url,service);
  const {data:roles,error:roleError}=await db.from('user_roles').select('role').eq('user_id',user.id);
  const {data:config,error:configError}=await db.from('mirror_backup_config').select('owner_user_id,otp_secret,otp_from').eq('id',true).maybeSingle();
  const owner=config?.owner_user_id;
  // Global database backups require explicit infrastructure-owner authorization AND superadmin role.
  if(roleError||configError||!owner||user.id!==owner||!roles?.some(r=>['admin','superadmin'].includes(r.role)))return reply({error:'Acceso exclusivo al Superadmin autorizado'},403);
  const b=await req.json();
  if(b.action==='status'){
   const [p,j,w]=await Promise.all([
    db.from('mirror_backup_points').select('id,created_at,finished_at,state,reason,bytes,app_revision,detail').eq('state','verified').order('created_at',{ascending:false}).limit(3),
    db.from('mirror_backup_jobs').select('id,kind,point_id,state,created_at,finished_at,detail').order('created_at',{ascending:false}).limit(8),
    db.from('mirror_backup_worker').select('heartbeat,storage_verified,restore_target_ready').eq('id',true).maybeSingle()
   ]);
   if(p.error||j.error||w.error)return reply({error:'Servicio de respaldos no disponible'},503);
   const online=!!w.data&&Date.now()-Date.parse(w.data.heartbeat)<180000;
   return reply({points:p.data,jobs:j.data,online,storageReady:online&&w.data?.storage_verified,restoreReady:online&&w.data?.storage_verified&&w.data?.restore_target_ready});
  }
  if(b.action==='backup'){
   const {data:w}=await db.from('mirror_backup_worker').select('heartbeat,storage_verified').eq('id',true).maybeSingle();
   if(!w?.storage_verified||Date.now()-Date.parse(w.heartbeat)>180000)return reply({error:'Agente de respaldo desconectado'},503);
   const {error:e}=await db.from('mirror_backup_jobs').insert({kind:'backup',requested_by:user.id});
   if(e)return reply({error:'Hay otro trabajo activo o el servicio no está disponible'},409);
   return reply({success:true});
  }
  const secret=config?.otp_secret;
  if(!secret||secret.length<32)return reply({error:'OTP no configurado'},503);
  if(b.action==='request_otp'&&uuid(b.pointId)){
   const resend=Deno.env.get('RESEND_API_KEY'),from=config?.otp_from;
   if(!resend||!from)return reply({error:'Correo OTP no configurado'},503);
   const challenge=crypto.randomUUID(),code=randomCode();
   const {data:status,error:e}=await db.rpc('mirror_issue_challenge',{p_user:user.id,p_point:b.pointId,p_digest:await digest(secret,user.id,challenge,code),p_challenge:challenge});
   if(e||status!=='ok')return reply({error:'No se pudo emitir el código: '+(status||'servicio no disponible')},409);
   const mail=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+resend,'Content-Type':'application/json'},body:JSON.stringify({from,to:[user.email],subject:'INSANMA — autorización de volcado de espejo',text:'Código: '+code+'\nEspejo: '+b.pointId+'\nVálido por 10 minutos. Autoriza únicamente el volcado a un destino aislado, no reemplaza producción. Si no lo solicitaste, ignora este mensaje.'})});
   if(!mail.ok){await db.from('mirror_restore_challenges').update({used_at:new Date().toISOString()}).eq('id',challenge);return reply({error:'No se pudo enviar el correo'},502);}
   return reply({challenge,email:user.email.replace(/^(.{1,2}).*(@.*)$/,'$1***$2')});
  }
  if(b.action==='restore'&&uuid(b.challenge)&&typeof b.otp==='string'&&/^\d{6}$/.test(b.otp)){
   const {data:status,error:e}=await db.rpc('mirror_verify_challenge',{p_user:user.id,p_challenge:b.challenge,p_digest:await digest(secret,user.id,b.challenge,b.otp)});
   if(e||status!=='ok')return reply({error:'Código inválido, vencido o servicio ocupado'},400);
   return reply({success:true});
  }
  return reply({error:'Acción no válida'},400);
 }catch{return reply({error:'No se pudo completar la solicitud de respaldo'},500);}
});
