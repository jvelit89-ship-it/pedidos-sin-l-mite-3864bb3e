import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Cache-Control':'no-store','Content-Type':'application/json'};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const options={auth:{autoRefreshToken:false,persistSession:false}};
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{headers:cors});
 if(req.method!=='POST')return reply({error:'Método no permitido'},405);
 try{
  const token=req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return reply({error:'Sesión requerida'},401);
  const url=Deno.env.get('SUPABASE_URL')!,anon=Deno.env.get('SUPABASE_ANON_KEY')!,key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin=createClient(url,key,options);
  const {data:{user},error:authError}=await admin.auth.getUser(token);
  if(authError||!user)return reply({error:'Sesión inválida'},401);
  if(user.app_metadata?.quality_agent||user.role==='quality_field')return reply({error:'Acceso exclusivo de administración'},403);
  const [roles,profile]=await Promise.all([admin.from('user_roles').select('role').eq('user_id',user.id),admin.from('profiles').select('company_id').eq('user_id',user.id).maybeSingle()]);
  const company=profile.data?.company_id;
  if(roles.error||profile.error||!company||!roles.data?.some(r=>['admin','superadmin'].includes(r.role)))return reply({error:'Acceso exclusivo de administración'},403);
  const b=await req.json();
  if(b.action!=='create'&&b.action!=='password')return reply({error:'Acción inválida'},400);
  const password=typeof b.password==='string'?b.password:'';
  if(password.length<12||new TextEncoder().encode(password).length>72)return reply({error:'La contraseña debe tener al menos 12 caracteres y no superar 72 bytes'},400);
  let id:string|undefined, email:string|undefined, checkAccess=true;
  const testPassword=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','')+'Aa1!';
  if(b.action==='create'){
   const name=typeof b.name==='string'?b.name.trim():'',phone=typeof b.phone==='string'?b.phone.trim():'';
   email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
   if(!name||name.length>200||phone.length>40||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return reply({error:'Completa nombre, correo y teléfono válidos'},400);
   // Auth trigger creates a single scoped, initially inactive quality profile.
   const created=await admin.auth.admin.createUser({email,password:testPassword,email_confirm:true,role:'quality_field',app_metadata:{quality_agent:true,quality_company_id:company},user_metadata:{name,phone}} as any);
   if(created.error||!created.data.user){
    const code=created.error?.code||'unknown';
    console.error('Quality account creation failed:',code,created.error?.status);
    if(['email_exists','user_already_exists'].includes(code))return reply({error:'El correo ya está registrado. Usa otro correo o revisa el directorio.'},409);
    return reply({error:'El servidor no pudo crear la cuenta ('+code+'). No se ha habilitado el acceso.'},502);
   }
   id=created.data.user.id;
  }else{
   if(!uuid(b.agentId))return reply({error:'Agente inválido'},400);
   const a=await admin.from('quality_agents').select('user_id,active,access_verified_at').eq('user_id',b.agentId).eq('company_id',company).maybeSingle();
   if(a.error||!a.data)return reply({error:'Agente no disponible'},404);
   id=a.data.user_id;
   const target=await admin.auth.admin.getUserById(id!);
   if(target.error||!target.data.user||target.data.user.role!=='quality_field'||target.data.user.app_metadata?.quality_agent!==true)return reply({error:'Identidad de calidad no verificada'},409);
   email=target.data.user.email;
   checkAccess=!a.data.access_verified_at;
   if(!checkAccess){
    const changed=await admin.auth.admin.updateUserById(id!,{password});
    if(changed.error)return reply({error:'No se pudo cambiar la contraseña'},409);
    return reply({success:true});
   }
   const changed=await admin.auth.admin.updateUserById(id!,{password:testPassword});
   if(changed.error)return reply({error:'No se pudo preparar la verificación'},409);
  }
  let testToken:string|undefined;
  const mark=async(verified:boolean|null)=>{const {error}=await admin.rpc('hr_quality_mark_verified',{p_actor:user.id,p_agent:id,p_verified:verified});if(error)throw Error('No se pudo actualizar la verificación');};
  try{
   const check=createClient(url,anon,options);
   const {data:session,error:signInError}=await check.auth.signInWithPassword({email:email!,password:testPassword});
   if(signInError||!session.session||session.user?.role!=='quality_field'||session.user?.app_metadata?.quality_agent!==true)throw Error('El servidor no emitió una sesión de Calidad aislada');
   testToken=session.session.access_token;
   // No worker knows this random test password. Enable only for the permission test,
   // and revoke access on failure before assigning the requested password.
   await mark(null);
   const [own,role,customers,orders,payroll,legacy,overview]=await Promise.all([
    check.from('profiles').select('name,email,company_id').eq('user_id',id!).maybeSingle(),
    check.from('user_roles').select('role').eq('user_id',id!).maybeSingle(),
    check.rpc('quality_customers',{p_after:null}),
    check.from('orders').select('id').limit(1),
    check.from('staff_people').select('id').limit(1),
    check.rpc('get_low_stock_products'),
    check.rpc('quality_admin_overview',{p_day:new Date().toISOString().slice(0,10)})
   ]);
   if(own.error||own.data?.company_id!==null||role.error||role.data?.role!=='calidad'||customers.error||!Array.isArray(customers.data)||!orders.error||!payroll.error||!legacy.error||!overview.error)throw Error('El aislamiento de permisos no superó la prueba');
   const edge=await fetch(url+'/functions/v1/hr-quality-agent',{method:'POST',headers:{apikey:anon,Authorization:'Bearer '+testToken,'Content-Type':'application/json'},body:'{}'});
   if(edge.status!==403||edge.headers.get('x-quality-isolation')!=='denied')throw Error('El aislamiento de funciones del servidor no está confirmado');
   const storage=await check.storage.from('customer-photos').list('',{limit:1});
   if(!storage.error)throw Error('El acceso a almacenamiento no está aislado');
   const signedOut=await check.auth.signOut({scope:'global'});
   if(signedOut.error)throw Error('No se pudo cerrar la sesión de verificación');
   testToken=undefined;
   await mark(true);
   const changed=await admin.auth.admin.updateUserById(id!,{password});
   if(changed.error)throw Error('No se pudo establecer la contraseña solicitada');
   return reply({success:true});
  }catch(e){
   if(testToken)await admin.auth.admin.signOut(testToken,'global').catch(()=>{});
   try{await mark(false);}catch{return reply({error:'No se pudo completar la verificación. Contacta a administración antes de usar esta cuenta.'},503);}
   return reply({error:'Cuenta creada pero no habilitada: '+(e instanceof Error?e.message:'verificación incompleta')+'. Puedes reintentar desde Cambiar contraseña.'},409);
  }
 }catch{return reply({error:'No se pudo completar la operación'},500);}
});
