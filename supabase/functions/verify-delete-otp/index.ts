import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Content-Type":"application/json","Cache-Control":"no-store"};
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return response({error:"Método no permitido"},405);
 try{
  const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return response({error:"Sesión requerida"},401);
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await db.auth.getUser(token);
  if(authError||!user)return response({error:"Sesión inválida"},401);
  const {data:roles,error:roleError}=await db.from("user_roles").select("role").eq("user_id",user.id);
  if(roleError||!roles?.some(r=>["admin","superadmin"].includes(r.role)))return response({error:"Acceso administrativo requerido"},403);
  const {otpCode}=await req.json();
  if(typeof otpCode!=="string"||!/^\d{6}$/.test(otpCode))return response({error:"Ingresa los seis dígitos del código"},400);
  const {data,error}=await db.rpc("apply_order_delete_otp",{p_actor:user.id,p_code:otpCode});
  if(error){console.error("Atomic order operation failed",error.code);return response({error:"No se pudo completar la operación. No se consumió el código ni se aplicaron cambios."},409);}
  if(!data?.success)return response({error:data?.error||"No se pudo confirmar la operación"},400);
  return response(data);
 }catch{return response({error:"No se pudo completar la verificación"},500);}
});