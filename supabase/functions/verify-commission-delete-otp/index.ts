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
 if(!uuid(body.challengeId)||typeof body.otpCode!=="string"||!/^\d{6}$/.test(body.otpCode))return respond({error:"Solicita un código nuevo de seis dígitos"},422);
 const {data,error}=await db.rpc("commission_exclusion_confirm",{p_actor:user.id,p_challenge:body.challengeId,p_code:body.otpCode});
 if(error)return respond({error:error.message||"No se pudo anular la comisión"},409);
 if(!data?.success)return respond({error:data?.error||"Código no confirmado"},400);
 return respond(data);
 }catch{return respond({error:"No se completó la verificación"},500);}
});