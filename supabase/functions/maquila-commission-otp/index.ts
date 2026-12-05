import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Resend } from "https://esm.sh/resend@2.0.0";

const headers = {
  "Access-Control-Allow-Origin": "https://pedidos.innsanma.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return respond({ error: "Método no permitido" }, 405);
  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return respond({ error: "Inicia sesión nuevamente" }, 401);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error: authError } = await db.auth.getUser(authorization.slice(7));
    if (authError || !user || !user.email_confirmed_at) return respond({ error: "Se requiere una cuenta con correo verificado" }, 401);
    const { data: roles, error: roleError } = await db.from("user_roles").select("role").eq("user_id", user.id);
    if (roleError || !roles?.some(r => r.role === "admin" || r.role === "superadmin")) return respond({ error: "Acceso administrativo requerido" }, 403);
    const raw = await req.text();
    if (raw.length > 4000) return respond({ error: "Solicitud demasiado grande" }, 413);
    const body = JSON.parse(raw);
    if (body.action === "edit_request") {
      const p=body.payload;
      if(!isUuid(body.agreementId)||!p||typeof p.document!=="string"||!/^(?:\d{8}|\d{11})$/.test(p.document)||!isUuid(p.product_id)||!Number.isInteger(p.units)||!Number.isFinite(p.price)||typeof p.start!=="string"||typeof p.active!=="boolean"||!(p.seller_id===null||isUuid(p.seller_id))||!(p.driver_id===null||isUuid(p.driver_id))||!["actual","none","named"].includes(p.driver_mode)||!(p.private_code===null||typeof p.private_code==="string"))return respond({error:"Datos de convenio inválidos"},422);
      const resend=new Resend(Deno.env.get("RESEND_API_KEY"));
      const {data:challenge,error}=await db.rpc("maquila_edit_issue",{p_actor:user.id,p_agreement:body.agreementId,p_data:p});
      if(error)return respond({error:error.message},400);
      if(!challenge?.id||!challenge?.code||challenge.email!==user.email)return respond({error:"No se pudo preparar la autorización"},503);
      const message=await resend.emails.send({from:challenge.sender,to:[user.email],subject:"INSANMA · Autorizar edición de convenio",text:"Solicitaste actualizar un convenio de maquila. Código de confirmación: "+challenge.code+". Vigencia: 10 minutos. Si no solicitaste esta operación, no compartas el código."});
      if(message.error)return respond({error:"No se pudo enviar el correo. No se guardaron cambios."},502);
      return respond({success:true,challengeId:challenge.id});
    }
    if (body.action === "edit_confirm") {
      if(!isUuid(body.challengeId)||typeof body.code!=="string"||!/^\d{6}$/.test(body.code))return respond({error:"Ingresa seis dígitos"},422);
      const {data,error}=await db.rpc("maquila_edit_confirm",{p_actor:user.id,p_challenge:body.challengeId,p_code:body.code});
      if(error)return respond({error:error.message||"No se guardaron los cambios"},409);
      if(!data?.success)return respond({error:data?.error||"Verificación no confirmada"},400);
      return respond(data);
    }
    if (body.action === "delete_request") {
      if (!isUuid(body.agreementId) || typeof body.testOnly !== "boolean" || typeof body.reason !== "string" || body.reason.trim().length < 8 || body.reason.length > 500) return respond({error:"Indica el motivo de eliminación"},422);
      const resend = new Resend(Deno.env.get("RESEND_API_KEY"));
      const {data: challenge,error} = await db.rpc("maquila_delete_issue",{p_actor:user.id,p_agreement:body.agreementId,p_test:body.testOnly,p_reason:body.reason});
      if(error)return respond({error:error.message},400);
      if(!challenge?.id||!challenge?.code||challenge.email!==user.email)return respond({error:"No se pudo preparar la autorización"},503);
      const message=await resend.emails.send({from:challenge.sender,to:[user.email],subject:"INSANMA · Autorizar eliminación de convenio",text:"Solicitaste eliminar un convenio comercial de maquila ("+challenge.purchases+" compras y "+challenge.orders+" pedidos). Código de confirmación: "+challenge.code+". Vence en 10 minutos. Si no solicitaste esta operación, no compartas el código."});
      if(message.error)return respond({error:"No se pudo enviar el correo. No se eliminó ningún registro."},502);
      return respond({success:true,challengeId:challenge.id,purchases:challenge.purchases,orders:challenge.orders});
    }
    if (body.action === "delete_confirm") {
      if(!isUuid(body.challengeId)||typeof body.code!=="string"||!/^\d{6}$/.test(body.code))return respond({error:"Ingresa seis dígitos"},422);
      const {data,error}=await db.rpc("maquila_delete_confirm",{p_actor:user.id,p_challenge:body.challengeId,p_code:body.code});
      if(error)return respond({error:error.message||"No se completó la eliminación; no se aplicaron cambios"},409);
      if(!data?.success)return respond({error:data?.error||"Verificación no confirmada"},400);
      return respond(data);
    }
    if (body.action === "request") {
      if (!isUuid(body.agreementId) || !(body.sellerId === null || isUuid(body.sellerId)) || !["actual", "none", "named"].includes(body.driverMode) || !(body.driverId === null || isUuid(body.driverId)) || (body.driverMode === "named") !== (body.driverId !== null)) return respond({ error: "Selecciona una asignación válida" }, 422);
      const resend = new Resend(Deno.env.get("RESEND_API_KEY"));
      const { data: challenge, error } = await db.rpc("maquila_otp_issue", { p_actor: user.id, p_agreement: body.agreementId, p_seller: body.sellerId, p_mode: body.driverMode, p_driver: body.driverId });
      if (error) return respond({ error: error.message }, 400);
      if (!challenge?.id || !challenge?.code || challenge.email !== user.email) return respond({ error: "No se pudo preparar la verificación" }, 503);
      const message = await resend.emails.send({
        from: challenge.sender,
        to: [user.email],
        subject: "INSANMA · Autorizar asignación de comisiones",
        text: "Se solicitó modificar las comisiones de un convenio de maquila. Código de confirmación: " + challenge.code + ". Vigencia: 10 minutos. Si no solicitaste este cambio, no compartas el código.",
      });
      if (message.error) return respond({ error: "No se pudo enviar el correo. No se modificaron comisiones." }, 502);
      return respond({ success: true, challengeId: challenge.id });
    }
    if (body.action === "confirm") {
      if (!isUuid(body.challengeId) || typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) return respond({ error: "Ingresa el código de seis dígitos" }, 422);
      const { data, error } = await db.rpc("maquila_otp_confirm", { p_actor: user.id, p_challenge: body.challengeId, p_code: body.code });
      if (error) return respond({ error: "No se pudo confirmar el cambio" }, 409);
      if (!data?.success) return respond({ error: data?.error || "Verificación no confirmada" }, 400);
      return respond({ success: true });
    }
    return respond({ error: "Operación no reconocida" }, 400);
  } catch {
    return respond({ error: "No se pudo completar la autorización" }, 500);
  }
});
