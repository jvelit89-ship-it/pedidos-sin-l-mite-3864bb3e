import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse({ error: 'No autorizado' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const serviceClient = createClient(supabaseUrl, supabaseServiceKey);

    const token = authHeader.replace('Bearer ', '');
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) {
      return jsonResponse({ error: 'Token inválido' }, 401);
    }

    const userId = claimsData.claims.sub as string;
    const { otpCode } = await req.json();

    if (!otpCode) {
      return jsonResponse({ error: 'Código OTP requerido' }, 400);
    }

    const { data: userRole } = await serviceClient
      .from('user_roles')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle();

    if (!userRole || !['admin', 'superadmin'].includes(userRole.role)) {
      return jsonResponse({ error: 'Solo administradores pueden anular comisiones' }, 403);
    }

    const { data: profile } = await serviceClient
      .from('profiles')
      .select('company_id, email')
      .eq('user_id', userId)
      .maybeSingle();

    if (!profile?.company_id) {
      return jsonResponse({ error: 'No se encontró la empresa del usuario' }, 400);
    }

    const { data: otpRecord, error: otpError } = await serviceClient
      .from('commission_delete_otp_codes')
      .select('*')
      .eq('user_id', userId)
      .eq('otp_code', otpCode)
      .eq('used', false)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (otpError || !otpRecord) {
      return jsonResponse({ error: 'Código OTP inválido o expirado' }, 400);
    }

    const {
      commission_type,
      target_id,
      target_name,
      record_ids,
      year,
      month,
    } = otpRecord;

    if (!Array.isArray(record_ids) || record_ids.length === 0) {
      return jsonResponse({ error: 'La solicitud no contiene comisiones para anular' }, 400);
    }

    // IMPORTANT:
    // We never delete orders, order_items, production_history, prepaid packages,
    // stock movements or inventory here. We only register exclusion keys that the
    // commission calculators honor on every reload.
    const exclusionRows = record_ids.map((sourceKey: string) => ({
      company_id: profile.company_id,
      commission_type,
      target_id,
      source_key: sourceKey,
      year,
      month,
      reason: 'Anulada por administrador mediante OTP',
      created_by_user_id: userId,
      otp_id: otpRecord.id,
    }));

    const { error: exclusionError } = await serviceClient
      .from('commission_exclusions')
      .upsert(exclusionRows, {
        onConflict: 'company_id,commission_type,target_id,source_key',
        ignoreDuplicates: true,
      });

    if (exclusionError) {
      console.error('Error creating commission exclusions:', exclusionError);
      return jsonResponse({ error: 'No se pudo anular la comisión. No se modificó ningún pedido ni stock.' }, 500);
    }

    // Consume OTP only after the exclusion has been safely persisted.
    const { error: otpUpdateError } = await serviceClient
      .from('commission_delete_otp_codes')
      .update({ used: true })
      .eq('id', otpRecord.id);

    if (otpUpdateError) {
      console.error('Error marking OTP as used:', otpUpdateError);
    }

    console.log(
      `Commission exclusion created: type=${commission_type}, target=${target_name}, count=${record_ids.length}`
    );

    return jsonResponse({
      success: true,
      message: record_ids.length === 1
        ? `Comisión de ${target_name} anulada correctamente. El pedido y el stock no fueron modificados.`
        : `${record_ids.length} comisiones de ${target_name} anuladas correctamente. Los pedidos y el stock no fueron modificados.`,
      excludedCount: record_ids.length,
    });
  } catch (error) {
    console.error('Error in verify-commission-delete-otp:', error);
    return jsonResponse({ error: 'Error interno del servidor' }, 500);
  }
});
