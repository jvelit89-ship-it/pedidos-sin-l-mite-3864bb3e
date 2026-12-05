import { Resend } from "https://esm.sh/resend@2.0.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const uuid=(v:unknown)=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return respond({error:"Método no permitido"},405);
 try{
 const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!token)return respond({error:"Sesión requerida"},401);
 const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error:authError}=await db.auth.getUser(token);
 if(authError||!user||!user.email_confirmed_at)return respond({error:"Sesión o correo no verificado"},401);
 const raw=await req.text();if(raw.length>4000)return respond({error:"Solicitud demasiado grande"},413);
 const body=JSON.parse(raw);
 if(!uuid(body.targetId)||!["vendedor","operario","repartidor"].includes(body.commissionType)||!Array.isArray(body.recordIds)||body.recordIds.length!==1||typeof body.recordIds[0]!=="string"||!Number.isInteger(body.year)||!Number.isInteger(body.month))return respond({error:"Selecciona una comisión válida"},422);
 const apiKey=Deno.env.get("RESEND_API_KEY");if(!apiKey)return respond({error:"Servicio de correo no configurado"},503);
 const {data,error}=await db.rpc("commission_exclusion_issue",{p_actor:user.id,p_type:body.commissionType,p_target:body.targetId,p_key:body.recordIds[0],p_year:body.year,p_month:body.month});
 if(error)return respond({error:error.message},400);
 if(!data?.id||!data?.code||data.email!==user.email)return respond({error:"No se pudo preparar la autorización"},409);
 const result=await new Resend(apiKey).emails.send({from:data.sender,to:[user.email],subject:"INSANMA · Autorizar anulación de comisión",text:"Código de autorización: "+data.code+". Vence en diez minutos. Solo se excluirá la comisión seleccionada; no se eliminarán pedidos ni se modificará el stock. Si no solicitaste esta operación, no compartas el código."});
 if(result.error)return respond({error:"No se pudo enviar el correo. No se modificó ninguna comisión."},502);
 return respond({success:true,challengeId:data.id});
 }catch{return respond({error:"No se pudo solicitar el código"},500);}
});