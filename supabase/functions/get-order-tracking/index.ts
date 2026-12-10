import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface TrackingResponse {
  id: string;
  tracking_code: string;
  status: string;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  repartidor_first_name: string | null;
  customer_first_name: string;
  has_delivery_address: boolean;
  delivery_date: string | null;
  repartidor_name: string | null;
  vehicle_plate: string | null;
  pickup: boolean;
}

Deno.serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { tracking_code, action, subscription } = await req.json();

    // Validate tracking code format (8 alphanumeric characters)
    if (!tracking_code || typeof tracking_code !== 'string') {
      return new Response(
        JSON.stringify({ error: 'Código de seguimiento requerido' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const cleanCode = tracking_code.trim().toUpperCase();
    if (!/^[A-Z0-9]{8}$/.test(cleanCode)) {
      return new Response(
        JSON.stringify({ error: 'Formato de código inválido' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create Supabase client with service role to bypass RLS
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // Query order with minimal data exposure
    const { data: order, error } = await supabase
      .from('orders')
      .select(`
        id,
        tracking_code,
        status,
        created_at,
        updated_at,
        delivered_at,
        customer_name,
        delivery_address,
        repartidor_id,
        repartidor_name,
        company_id,
        delivery_date,
        is_factory_direct,
        order_source,
        maquila_driver_mode,
        maquila_driver_id
      `)
      .eq('tracking_code', cleanCode)
      .single();

    if (error || !order) {
      console.log('Order not found');
      return new Response(
        JSON.stringify({ error: 'Pedido no encontrado' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...corsHeaders,'Content-Type':'application/json','Cache-Control':'no-store'}});
    if(action==='subscribe'||action==='unsubscribe'){
      const endpoint=subscription?.endpoint;
      if(typeof endpoint!=='string'||endpoint.length>2048)return json({error:'Suscripción inválida'},400);
      let u:URL;try{u=new URL(endpoint);}catch{return json({error:'Suscripción inválida'},400);}
      const allowed=['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(u.hostname)||u.hostname.endsWith('.push.apple.com')||u.hostname.endsWith('.notify.windows.com');
      if(u.protocol!=='https:'||u.username||u.password||u.port||!allowed)return json({error:'Proveedor de notificaciones no compatible'},400);
      if(action==='unsubscribe'){
        const {error}=await supabase.from('tracking_push_subscriptions').delete().eq('order_id',order.id).eq('endpoint',endpoint);
        return error?json({error:'No se pudo desactivar'},500):json({success:true});
      }
      const key=subscription?.keys?.p256dh,auth=subscription?.keys?.auth;
      if(typeof key!=='string'||! /^[A-Za-z0-9_-]{87}$/.test(key)||typeof auth!=='string'||! /^[A-Za-z0-9_-]{22}$/.test(auth))return json({error:'Claves de suscripción inválidas'},400);
      const {data,error}=await supabase.rpc('tracking_push_subscribe',{p_order:order.id,p_endpoint:endpoint,p_p256dh:key,p_auth:auth});
      return error||!data?json({error:'No se pudo activar la alerta para este pedido'},400):json({success:true});
    }
    if(action==='subscription_status'){
      const endpoint=subscription?.endpoint;
      if(typeof endpoint!=='string'||endpoint.length>2048)return json({subscribed:false});
      const {data}=await supabase.from('tracking_push_subscriptions').select('id').eq('order_id',order.id).eq('endpoint',endpoint).maybeSingle();
      return json({subscribed:!!data});
    }
    const driverId=order.order_source==='maquila'&&order.maquila_driver_mode==='none'?null:order.order_source==='maquila'&&order.maquila_driver_mode==='named'?order.maquila_driver_id:order.repartidor_id;
    let driverName:string|null=null;
    if(driverId){
      const {data:r}=await supabase.from('repartidores').select('name').eq('id',driverId).eq('company_id',order.company_id).maybeSingle();
      driverName=r?.name||null;
    }
    const pickup=order.is_factory_direct===true||driverId==='248b2bb1-f7e1-47e1-97a6-6e52bf98d65c'||driverName?.toLowerCase()==='recojo en planta';
    if(pickup||order.status==='cancelled')driverName=null;
    const assignments:Record<string,string>={'3b50bf22-4033-4066-9819-40bc740c9795':'CNL-773','d5e5f622-ad57-4143-8fa0-e6e885028d07':'AVT-856'};
    const day=new Date(Date.parse(order.delivered_at||order.created_at)-5*3600000).toISOString().slice(0,10);
    const vehiclePlate=driverName&&driverId&&order.company_id==='00000000-0000-0000-0000-000000000001'&&day>='2026-12-07'?assignments[driverId]||null:null;
    const repartidorFirstName=driverName?.split(' ')[0]||null;
    // Return minimal tracking info - no full customer name, address, phone, or total
    const response: TrackingResponse = {
      id: order.id,
      tracking_code: order.tracking_code,
      status: order.status,
      created_at: order.created_at,
      updated_at: order.updated_at,
      delivered_at: order.delivered_at,
      repartidor_first_name: repartidorFirstName,
      customer_first_name: order.customer_name ? order.customer_name.split(' ')[0] : 'Cliente',
      has_delivery_address: !!order.delivery_address,
      delivery_date: order.delivery_date,
      repartidor_name: driverName,
      vehicle_plate: vehiclePlate,
      pickup: !!pickup,
    };

    

    return new Response(
      JSON.stringify(response),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error in get-order-tracking:', error);
    return new Response(
      JSON.stringify({ error: 'Error interno del servidor' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
