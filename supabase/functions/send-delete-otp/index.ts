import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { Resend } from "https://esm.sh/resend@2.0.0";

const resend = new Resend(Deno.env.get("RESEND_API_KEY"));

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

interface SendOtpRequest {
  orderIds: string[];
  deleteAll?: boolean;
}

const handler = async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Verify user is authenticated and is admin
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(
        JSON.stringify({ error: "No authorization header" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Check if user is admin
    const { data: roleData, error: roleError } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .single();

    if (roleError || !roleData || (roleData.role !== "admin" && roleData.role !== "superadmin")) {
      return new Response(
        JSON.stringify({ error: "Only admins can delete orders" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { orderIds, deleteAll }: SendOtpRequest = await req.json();
    if(deleteAll || !Array.isArray(orderIds) || orderIds.length===0 || orderIds.some(id=>typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))){
      return new Response(JSON.stringify({error:"Selecciona pedidos individuales válidos. La eliminación masiva está deshabilitada."}),{status:400,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }
    const {data:profile}=await supabase.from("profiles").select("company_id").eq("user_id",user.id).single();
    const {data:matched,error:matchError}=await supabase.from("orders").select("id").eq("company_id",profile?.company_id||"00000000-0000-0000-0000-000000000000").in("id",orderIds);
    if(matchError||!profile?.company_id||matched?.length!==new Set(orderIds).size)return new Response(JSON.stringify({error:"Algún pedido no está disponible en tu empresa."}),{status:403,headers:{...corsHeaders,"Content-Type":"application/json"}});

    // Check the same protected records as the final atomic deletion RPC.
    const {data:review,error:reviewError}=await supabase.rpc("order_delete_preflight",{p_actor:user.id,p_ids:[...new Set(orderIds)]});
    if(reviewError || !Array.isArray(review?.eligibleIds) || !Array.isArray(review?.blocked)){
      return new Response(JSON.stringify({error:"No se pudo revisar la selección de forma segura. No se envió ningún código."}),{status:503,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }
    if(review.blocked.length){
      return new Response(JSON.stringify({success:false,reviewRequired:true,eligibleIds:review.eligibleIds,blocked:review.blocked}),{status:200,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }

    // Generate 6-digit OTP
    const otp = (100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes expiry

    // Store OTP in database
    const { error: otpError } = await supabase
      .from("delete_otp_codes")
      .insert({
        user_id: user.id,
        otp_code: otp,
        order_ids: orderIds,
        delete_all: deleteAll || false,
        expires_at: expiresAt.toISOString(),
      });

    if (otpError) {
      console.error("Error storing OTP:", otpError);
      return new Response(
        JSON.stringify({ error: "Failed to generate OTP" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Send email with OTP
    const orderCount = deleteAll ? "TODOS" : orderIds.length.toString();
    const emailResponse = await resend.emails.send({
      from: "Sistema de Pedidos <onboarding@resend.dev>",
      to: [user.email!],
      subject: "Código de verificación para eliminar pedidos",
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <h1 style="color: #dc2626;">⚠️ Confirmación de Eliminación</h1>
          <p>Has solicitado eliminar o anular <strong>${orderCount}</strong> pedido(s).</p>
          <p>Tu código de verificación es:</p>
          <div style="background-color: #f3f4f6; padding: 20px; border-radius: 8px; text-align: center; margin: 20px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #1f2937;">${otp}</span>
          </div>
          <p style="color: #6b7280; font-size: 14px;">Este código expira en 10 minutos.</p>
          <p style="color: #dc2626; font-size: 14px;"><strong>Advertencia:</strong> Los retiros prepagados pendientes serán anulados, sin eliminar su historial.</p>
        </div>
      `,
    });

    if(emailResponse.error){
      return new Response(JSON.stringify({error:"No se pudo enviar el código por correo."}),{status:502,headers:{...corsHeaders,"Content-Type":"application/json"}});
    }

    return new Response(
      JSON.stringify({ success: true, message: "OTP sent to email" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error: any) {
    console.error("Error in send-delete-otp function:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
};

serve(handler);
