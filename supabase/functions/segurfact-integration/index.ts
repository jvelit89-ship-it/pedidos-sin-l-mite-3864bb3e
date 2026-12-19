import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const BASE = "https://innsanma.segurfact.com";
const cors = {
  "Access-Control-Allow-Origin": "https://pedidos.innsanma.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const catalog = new Map([
  ["e27d3036-9622-4f6a-a634-b457d3a4a46e","P001"],
  ["e76d995c-66eb-4eba-a5a9-43006e071563","P00006"],
  ["d8afe25d-77e6-4efb-92dd-0c059c35704c","P00002"],
  ["7050cb92-b77f-47b8-806f-705d6d6cb461","P0004"],
  ["c5bf3e3b-949b-4ad3-8d24-3e4423ded0e0","P00005"],
  ["f747a0ce-f88a-4d41-aca9-0ae5c6a3fbf7","S0001"],
  ["0dc66d2c-3650-458e-80d7-e9033920b5eb","P00013"],
  ["769b5adc-e29b-4f42-9edb-405b7fcec1d8","P0011"],
  ["1cf75c93-a263-46c1-82c2-2e7f5c213ecb","P0010"],
]);
const eventStates = {"document.accepted":"05","document.observed":"07","document.rejected":"09","document.voided":"11"};
const uuid = (v) => typeof v==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const response = (data,status=200) => new Response(JSON.stringify(data),{status,headers:cors});
const cents = v => Math.round(Number(v)*100);
const amount = v => v/100;
const round6 = v => Math.round(v*1e6)/1e6;
function safeLink(v,kind,external) {
  if(typeof v!=="string") return null;
  try {
    const u=new URL(v);
    if(u.hostname!=="innsanma.segurfact.com" || !["http:","https:"].includes(u.protocol) || u.port || u.username || u.password || u.search || u.hash) return null;
    if(u.pathname!=="/downloads/document/"+kind+"/"+external) return null;
    return BASE+u.pathname;
  } catch { return null; }
}
function linksFor(external,state) {
  if(!uuid(external)) return {};
  return {pdf_url:BASE+"/downloads/document/pdf/"+external,xml_url:BASE+"/downloads/document/xml/"+external,cdr_url:["05","07"].includes(state)?BASE+"/downloads/document/cdr/"+external:null};
}
function peruDate() {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Lima",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date());
  const a=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return {date:a.year+"-"+a.month+"-"+a.day,time:a.hour+":"+a.minute+":"+a.second};
}
function validRuc(s) {
  if(!/^\d{11}$/.test(s)) return false;
  const w=[5,4,3,2,7,6,5,4,3,2];
  return (11-(w.reduce((n,x,i)=>n+x*Number(s[i]),0)%11))%10===Number(s[10]);
}
function buildPayload(request,order,items) {
  if(order.status!=="delivered") throw Error("Solo pedidos entregados.");
  if(request.status!=="pending" || request.invoice_file_url) throw Error("La solicitud ya tiene un comprobante.");
  if(order.company_id!==request.company_id || order.id!==request.order_id) throw Error("Solicitud no corresponde al pedido.");
  if(Number(order.loyalty_discount_amount||0)!==0 || Number(order.loyalty_points_redeemed||0)!==0) throw Error("Pedido con descuento de fidelidad: revisión contable requerida.");
  const isInvoice=request.receipt_type==="factura";
  const number=String(request.document_number||"").trim();
  const name=String(request.customer_name||"").trim();
  const address=String(request.customer_address||"").trim();
  if(!["boleta","factura"].includes(request.receipt_type)) throw Error("Tipo de comprobante inválido.");
  if(isInvoice ? (request.document_type!=="ruc" || !validRuc(number) || !address) : (request.document_type!=="dni" || !/^\d{8}$/.test(number))) throw Error("Documento o dirección fiscal inválidos.");
  if(!name || name.length>250) throw Error("Nombre fiscal inválido.");
  if(!items.length) throw Error("Pedido sin productos.");
  let gross=0,base=0,igv=0;
  const payloadItems=items.map(i=>{
    const code=catalog.get(i.product_id);
    const q=Number(i.quantity), unit=Number(i.unit_price), total=cents(i.total);
    if(!code || i.company_id!==order.company_id || i.prepaid_package_id) throw Error("Producto sin homologar o prepago: revisión contable requerida.");
    if(!Number.isInteger(q)||q<=0||!Number.isFinite(unit)||unit<=0||!Number.isSafeInteger(total)||total<=0||Math.abs(cents(q*unit)-total)>0) throw Error("Importes del producto no coinciden.");
    const net=Math.round(total*100/118), tax=total-net;
    gross+=total;base+=net;igv+=tax;
    return {codigo_interno:code,descripcion:String(i.product_name).slice(0,600),unidad_de_medida:"NIU",cantidad:q,valor_unitario:round6(amount(total)/1.18/q),codigo_tipo_precio:"01",precio_unitario:round6(unit),codigo_tipo_afectacion_igv:"10",total_base_igv:amount(net),porcentaje_igv:18,total_igv:amount(tax),total_impuestos:amount(tax),total_valor_item:amount(net),total_item:amount(total),actualizar_descripcion:false};
  });
  if(gross!==cents(order.total)||gross<=0) throw Error("El total de líneas no coincide con el pedido.");
  const now=peruDate();
  return {serie_documento:isInvoice?"F001":"B001",numero_documento:"#",fecha_de_emision:now.date,hora_de_emision:now.time,fecha_de_vencimiento:now.date,codigo_tipo_documento:isInvoice?"01":"03",codigo_tipo_operacion:"0101",codigo_tipo_moneda:"PEN",codigo_condicion_de_pago:"01",numero_orden_de_compra:"INN-"+order.id,datos_del_cliente_o_receptor:{codigo_tipo_documento_identidad:isInvoice?"6":"1",numero_documento:number,apellidos_y_nombres_o_razon_social:name,codigo_pais:"PE",direccion:address},totales:{total_exportacion:0,total_operaciones_gravadas:amount(base),total_operaciones_exoneradas:0,total_operaciones_inafectas:0,total_operaciones_gratuitas:0,total_igv:amount(igv),total_impuestos:amount(igv),total_valor:amount(base),total_venta:amount(gross)},items:payloadItems,acciones:{enviar_email:false,enviar_xml_firmado:true,formato_pdf:"a4",auto_print:false}};
}
// Prepaid fiscal purchases are not delivery orders. The approved package is
// the sole source of the amount, product, quantity and fiscal reference.
function buildMaquilaPayload(row,name,address) {
  const isInvoice=row.fiscal_document_type==='ruc'||(row.fiscal_document_type==null&&row.fiscal_ruc.length===11);
  if((isInvoice?(!validRuc(row.fiscal_ruc)||!address):!/^\d{8}$/.test(row.fiscal_ruc))||!name||name.length>250||address.length>500)throw Error("Verifique documento, nombre y domicilio fiscal cuando corresponda.");
  const code=catalog.get(row.product_id),q=Number(row.units),unit=Number(row.unit_price),gross=cents(row.amount);
  if(!code||!Number.isInteger(q)||q<=0||!Number.isFinite(unit)||unit<=0||!Number.isSafeInteger(gross)||gross<=0||cents(q*unit)!==gross)throw Error("Producto o importes del prepago inválidos.");
  const net=Math.round(gross*100/118),tax=gross-net,now=peruDate();
  return {serie_documento:isInvoice?"F001":"B001",numero_documento:"#",fecha_de_emision:now.date,hora_de_emision:now.time,fecha_de_vencimiento:now.date,codigo_tipo_documento:isInvoice?"01":"03",codigo_tipo_operacion:"0101",codigo_tipo_moneda:"PEN",codigo_condicion_de_pago:"01",numero_orden_de_compra:row.reference,datos_del_cliente_o_receptor:{codigo_tipo_documento_identidad:isInvoice?"6":"1",numero_documento:row.fiscal_ruc,apellidos_y_nombres_o_razon_social:name,codigo_pais:"PE",direccion:address},totales:{total_exportacion:0,total_operaciones_gravadas:amount(net),total_operaciones_exoneradas:0,total_operaciones_inafectas:0,total_operaciones_gratuitas:0,total_igv:amount(tax),total_impuestos:amount(tax),total_valor:amount(net),total_venta:amount(gross)},items:[{codigo_interno:code,descripcion:row.product_name.slice(0,600),unidad_de_medida:"NIU",cantidad:q,valor_unitario:round6(amount(gross)/1.18/q),codigo_tipo_precio:"01",precio_unitario:round6(unit),codigo_tipo_afectacion_igv:"10",total_base_igv:amount(net),porcentaje_igv:18,total_igv:amount(tax),total_impuestos:amount(tax),total_valor_item:amount(net),total_item:amount(gross),actualizar_descripcion:false}],acciones:{enviar_email:false,enviar_xml_firmado:true,formato_pdf:"a4",auto_print:false}};
}
async function saveMaquilaInvoice(db,row,doc) {
  const state=String(doc.state_type_id||"01"),number=doc.number;
  if(!uuid(doc.external_id)||!Number.isSafeInteger(Number(doc.id))||Number(doc.id)<=0||typeof number!=="string"||!number||!["01","03","05","07","09","11"].includes(state))throw Error("Respuesta fiscal incompleta.");
  const {data,error}=await db.from("maquila_invoices").update({status:"linked",document_id:Number(doc.id),external_id:doc.external_id,document_number:number,sunat_state:state,...linksFor(doc.external_id,state),updated_at:new Date().toISOString()}).eq("purchase_id",row.purchase_id).in("status",["reserved","uncertain"]).select("purchase_id").maybeSingle();
  if(error||!data)throw Error("No se pudo vincular la factura; conciliar.");
  return {number,state};
}

async function signed(secret,raw,sig) {
  if(!secret || !/^[a-f0-9]{64}$/i.test(sig||""))return false;
  const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
  return crypto.subtle.verify("HMAC",key,Uint8Array.from(sig.match(/../g).map(x=>parseInt(x,16))),new TextEncoder().encode(raw));
}
async function getConfig(db) {
  const {data,error}=await db.from("segurfact_connection").select("*").eq("singleton",true).single();
  if(error||!data)throw Error("Integración sin configurar.");
  return data;
}
async function api(config,path,body) {
  if(!config.api_token) throw Error("Token de Segurfact pendiente.");
  const r=await fetch(BASE+path,{method:body?"POST":"GET",redirect:"error",headers:{Authorization:"Bearer "+config.api_token,Accept:"application/json","Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(body?45000:15000)});
  if(!r.ok)throw Error("Segurfact HTTP "+r.status);
  return r.json();
}
async function saveLink(db,row,doc,state,number) {
  if(!uuid(doc.external_id)||!Number.isSafeInteger(Number(doc.id))||Number(doc.id)<=0||typeof number!=="string"||!number)throw Error("Respuesta fiscal incompleta.");
  const {error}=await db.from("segurfact_emissions").update({status:"linked",document_id:Number(doc.id),external_id:doc.external_id,document_number:number,sunat_state:state,...linksFor(doc.external_id,state),updated_at:new Date().toISOString()}).eq("order_id",row.order_id);
  if(error)throw Error("Comprobante emitido; conciliación requerida.");
  const {data:events}=await db.from("segurfact_events").select("*").eq("external_id",doc.external_id).order("event_at",{ascending:false}).limit(10);
  const latest=events?.find(e=>e.event_type!=="document.created")||events?.[0];
  if(latest && (latest.event_type!=="document.created" || !["05","07","09","11"].includes(state))) {
    await db.from("segurfact_emissions").update({sunat_state:latest.state,sunat_event_at:latest.event_at,cdr_url:latest.cdr_url||linksFor(doc.external_id,latest.state).cdr_url}).eq("order_id",row.order_id);
  }
  const {data:linked}=await db.from("segurfact_emissions").select("sunat_state,pdf_url,xml_url,cdr_url").eq("order_id",row.order_id).single();
  const currentState=linked?.sunat_state||state;
  if(!["09","11"].includes(currentState)) {
    await db.from("invoice_requests").update({status:"generated",invoice_file_url:BASE+"/downloads/document/pdf/"+doc.external_id,updated_at:new Date().toISOString()}).eq("id",row.request_id).eq("status","pending").is("invoice_file_url",null);
  }
  return {number,external_id:doc.external_id,state:currentState,...linksFor(doc.external_id,currentState)};
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="POST")return response({error:"Método no permitido"},405);
  const db=createClient(Deno.env.get("SUPABASE_URL"),Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
  try {
    const raw=await req.text();
    if(raw.length>150000)return response({error:"Solicitud demasiado grande"},413);
    const sig=req.headers.get("X-Webhook-Signature");
    if(sig!==null || req.headers.get("X-Webhook-Event")!==null) {
      const config=await getConfig(db);
      if(!await signed(config.webhook_secret,raw,sig))return response({error:"Firma inválida"},401);
      let e;try{e=JSON.parse(raw)}catch{return response({error:"JSON inválido"},400)}
      const d=e.data||{}, external=d.external_id;
      if(!uuid(e.id)||!uuid(external)||e.id!==req.headers.get("X-Webhook-Id")||e.event!==req.headers.get("X-Webhook-Event")||!["01","03"].includes(d.document_type_id))return response({ignored:true});
      const state=e.event==="document.created"?String(d.state_type_id||"01"):eventStates[e.event];
      if(!state||!["01","03","05","07","09","11"].includes(state)||!Number.isFinite(Date.parse(e.created_at)))return response({error:"Evento no soportado"},400);
      const {data,error}=await db.rpc("segurfact_record_event",{p_id:e.id,p_external:external,p_type:e.event,p_state:state,p_at:e.created_at,p_pdf:safeLink(d.links?.pdf,"pdf",external),p_xml:safeLink(d.links?.xml,"xml",external),p_cdr:safeLink(d.links?.cdr,"cdr",external)});
      if(error)return response({error:"No se pudo guardar evento"},503);
      return response({success:true,duplicate:!data});
    }
    const auth=req.headers.get("Authorization")||"";
    if(!auth.startsWith("Bearer "))return response({error:"No autorizado"},401);
    const {data:authData,error:authError}=await db.auth.getUser(auth.slice(7));
    if(authError||!authData.user)return response({error:"No autorizado"},401);
    const uid=authData.user.id;
    const {data:roles,error:roleError}=await db.from("user_roles").select("role").eq("user_id",uid);
    if(roleError||!roles?.length)return response({error:"Sin permisos"},403);
    const isAdmin=roles.some(r=>["admin","superadmin"].includes(r.role));
    const seller=!isAdmin&&roles.some(r=>r.role==="vendedor");
    if(!isAdmin&&!seller)return response({error:"Sin permisos"},403);
    const superadmin=roles.some(r=>r.role==="superadmin");
    // Existing owner account has the admin role; authenticate its verified identity without elevating its tenant role.
    const canConfigure=superadmin||(roles.some(r=>r.role==="admin")&&authData.user.email_confirmed_at&&authData.user.email?.toLowerCase()==="jvelit89@gmail.com");
    const input=JSON.parse(raw), config=await getConfig(db);
    if(seller&&!["order_status","lookup_document","request_order","reconcile"].includes(input.action))return response({error:"Sin permisos"},403);
    const ownSellerOrder=async(orderId)=>{
      if(!seller)return true;
      const {data,error}=await db.rpc("segurfact_seller_order_allowed",{p_user:uid,p_order:orderId});
      return !error&&data===true;
    };
    const fiscalLookupAllowance=async(orderId)=>{
      if(!seller)return true;
      const {data,error}=await db.rpc("segurfact_seller_lookup_allowed",{p_user:uid,p_order:orderId});
      return !error&&data===true;
    };
    if(input.action==="connection") {
      const flags={configured:!!config.api_token,webhook_configured:!!config.webhook_secret,emission_enabled:config.emission_enabled,automatic_enabled:config.automatic_enabled};
      if(!config.api_token)return response({connected:false,...flags});
      try {
        const series=await api(config,"/api/document/series");
        const serialized=JSON.stringify(series);
        return response({connected:serialized.includes("F001")&&serialized.includes("B001"),...flags});
      } catch {return response({connected:false,...flags});}
    }
    if(input.action==="configure") {
      if(!canConfigure)return response({error:"Solo el administrador principal puede configurar la conexión"},403);
      const token=String(input.api_token||"").trim();
      const secret=String(input.webhook_secret||"").trim();
      if(!/^[A-Za-z0-9._-]{20,255}$/.test(token)||(secret&&!/^whsec_[A-Za-z0-9]{40}$/.test(secret)))return response({error:"Ingrese un token válido. El secreto de webhook es opcional."},422);
      try {
        const series=await api({api_token:token},"/api/document/series");
        const serialized=JSON.stringify(series);
        if(!serialized.includes("F001")||!serialized.includes("B001"))return response({error:"El usuario no tiene acceso a F001 y B001."},422);
      } catch {return response({error:"Segurfact no validó el token o no respondió."},422);}
      const manual=input.enable_manual===true;
      const {error}=await db.from("segurfact_connection").update({api_token:token,webhook_secret:secret||null,emission_enabled:manual,automatic_enabled:false}).eq("singleton",true);
      if(error)return response({error:"No se pudo guardar la configuración."},500);
      return response({success:true,connected:true,configured:true,webhook_configured:!!secret,emission_enabled:manual,automatic_enabled:false});
    }
    if(input.action==="disable_manual") {
      if(!canConfigure)return response({error:"Solo el administrador principal puede cambiar el modo de emisión"},403);
      const {error}=await db.from("segurfact_connection").update({emission_enabled:false,automatic_enabled:false}).eq("singleton",true);
      if(error)return response({error:"No se pudo desactivar."},500);
      return response({success:true,emission_enabled:false});
    }
    if(input.action==="lookup_document") {
      if(!uuid(input.order_id))return response({error:"Pedido inválido"},400);
      const kind=input.document_type, number=String(input.document_number||"").trim();
      if(seller&&kind!=="ruc")return response({error:"Los vendedores solo pueden consultar RUC para facturas."},403);
      if(!await ownSellerOrder(input.order_id))return response({error:"Pedido no disponible"},403);
      if(!((kind==="dni"&&/^\d{8}$/.test(number))||(kind==="ruc"&&validRuc(number))))return response({error:"Ingrese un DNI o RUC válido."},422);
      const {data:o,error:oe}=await db.from("orders").select("id,company_id").eq("id",input.order_id).single();
      if(oe||!o)return response({error:"Pedido inexistente"},404);
      if(!superadmin) {
        const {data:p}=await db.from("profiles").select("company_id").eq("user_id",uid).maybeSingle();
        if(!p||p.company_id!==o.company_id)return response({error:"Sin permisos"},403);
      }
      if(!config.api_token)return response({error:"Configure la conexión con Segurfact antes de buscar documentos."},409);
      if(!await fiscalLookupAllowance(input.order_id))return response({error:"Consulta fiscal no disponible. Verifica que el pedido esté entregado y no hayas excedido el límite."},429);
      try {
        const result=await api(config,"/api/service/"+kind+"/"+number);
        const d=result?.data;
        if(result?.success!==true||!d||typeof d.name!=="string"||!d.name.trim())return response({error:"No se encontraron datos del documento o el proveedor no está disponible."},422);
        return response({success:true,document:{name:d.name.trim(),address:typeof d.address==="string"?d.address.trim():"",state:d.state||null,condition:d.condition||null}});
      } catch {
        return response({error:"No se pudo consultar el documento en Segurfact. Puede completar los datos manualmente."},503);
      }
    }
    if(["maquila_fiscal_lookup","maquila_emit","maquila_reconcile"].includes(input.action)){
      if(!uuid(input.purchase_id))return response({error:"Compra inválida"},400);
      const {data:profile,error:pe}=await db.from("profiles").select("company_id").eq("user_id",uid).maybeSingle();
      if(pe||!profile?.company_id)return response({error:"Empresa no disponible"},403);
      const {data:row,error:qe}=await db.from("maquila_invoices").select("*").eq("purchase_id",input.purchase_id).eq("company_id",profile.company_id).maybeSingle();
      if(qe)return response({error:"No se pudo consultar la compra"},503);
      if(input.action==="maquila_fiscal_lookup"){
        let number=row?.fiscal_ruc;
        if(!number){
          const {data:m}=await db.from("maquila_purchases").select("agreement_id").eq("id",input.purchase_id).eq("status","pending").maybeSingle();
          if(!m)return response({error:"Compra no disponible"},404);
          const {data:a}=await db.from("maquila_agreements").select("customer_id").eq("id",m.agreement_id).eq("company_id",profile.company_id).maybeSingle();
          if(!a)return response({error:"Compra no disponible"},404);
          const {data:c}=await db.from("customers").select("document_id").eq("id",a.customer_id).eq("company_id",profile.company_id).maybeSingle();
          number=c?.document_id;
        }
        const kind=typeof number==='string'&&/^\d{8}$/.test(number)?'dni':'ruc';
        if(!number||(kind==='ruc'&&!validRuc(number)))return response({error:"Documento inválido"},422);
        try{const d=(await api(config,"/api/service/"+kind+"/"+number))?.data;if(!d?.name||(kind==='ruc'&&!d?.address))return response({error:"Datos fiscales no disponibles. Confirma manualmente."},422);return response({success:true,document:{name:String(d.name).trim(),address:String(d.address||'').trim()}});}catch{return response({error:"Consulta fiscal no disponible. Confirma manualmente."},503);}
      }
      if(!row)return response({error:"No existe una compra aprobada para facturar"},404);
      if(row.status==="linked")return response({success:true,document:{number:row.document_number,state:row.sunat_state}});
      if(input.action==="maquila_reconcile"){
        if(!["reserved","uncertain"].includes(row.status)||!row.reserved_at)return response({error:"No hay una emisión por conciliar."},409);
        const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Lima",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(row.reserved_at));
        const list=await api(config,"/api/documents/lists/"+day+"/"+day);
        const matches=(list.data||[]).filter(d=>d.purchase_order===row.reference);
        if(matches.length!==1)return response({error:"No se encontró una coincidencia única. No vuelva a emitir; revise Segurfact."},409);
        return response({success:true,document:await saveMaquilaInvoice(db,row,matches[0])});
      }
      if(!config.emission_enabled||!config.api_token)return response({error:"Emisión de Segurfact deshabilitada."},409);
      if(row.status!=="pending")return response({error:"Factura reservada o incierta. Utilice Conciliar, no vuelva a emitir."},409);
      if(input.confirmed_no_previous_receipt!==true||input.confirmed_fiscal_data!==true)return response({error:"Confirme datos fiscales y ausencia de otro comprobante."},422);
      const name=String(input.fiscal_name||"").trim(),address=String(input.fiscal_address||"").trim();
      let payload;try{payload=buildMaquilaPayload(row,name,address);}catch(e){return response({error:e.message},422);}
      const {data:reserved,error:reserveError}=await db.from("maquila_invoices").update({status:"reserved",fiscal_name:name,fiscal_address:address,reserved_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq("purchase_id",row.purchase_id).eq("company_id",row.company_id).eq("status","pending").select("purchase_id").maybeSingle();
      if(reserveError||!reserved)return response({error:"No se pudo reservar la emisión. Revise el estado antes de reintentar."},409);
      try{
        const result=await api(config,"/api/documents",payload);
        if(result.success!==true||!result.data)throw Error("Emisión no confirmada");
        return response({success:true,document:await saveMaquilaInvoice(db,row,result.data)});
      }catch{
        await db.from("maquila_invoices").update({status:"uncertain",updated_at:new Date().toISOString()}).eq("purchase_id",row.purchase_id).eq("status","reserved");
        return response({error:"Emisión no confirmada. No vuelva a emitir; utilice Conciliar."},409);
      }
    }
    if(["order_status","request_order"].includes(input.action)) {
      if(!uuid(input.order_id))return response({error:"Pedido inválido"},400);
      if(!await ownSellerOrder(input.order_id))return response({error:"Pedido no disponible"},403);
      const {data:o,error:oe}=await db.from("orders").select("*").eq("id",input.order_id).single();
      if(oe||!o)return response({error:"Pedido inexistente"},404);
      if(!superadmin) {
        const {data:p}=await db.from("profiles").select("company_id").eq("user_id",uid).maybeSingle();
        if(!p||p.company_id!==o.company_id)return response({error:"Sin permisos"},403);
      }
      const {data:requests,error:re}=await db.from("invoice_requests").select("id,receipt_type,document_type,document_number,customer_name,customer_address,status,invoice_file_url").eq("order_id",o.id).eq("company_id",o.company_id).limit(2);
      const {data:ledger,error:le}=await db.from("segurfact_emissions").select("order_id,request_id,reference,status,document_id,external_id,document_number,document_type_id,sunat_state,pdf_url,xml_url,cdr_url,created_at").eq("order_id",o.id).maybeSingle();
      if(re||le)return response({error:"No se pudo consultar el comprobante"},503);
      if(input.action==="order_status")return response({request:requests?.[0]||null,document:ledger||null,multiple_requests:(requests?.length||0)>1,configured:!!config.api_token,emission_enabled:config.emission_enabled,can_configure:!!canConfigure});
      if(ledger)return response({error:"El pedido ya tiene una reserva o comprobante. No vuelva a emitir."},409);
      if((requests?.length||0)>1)return response({error:"Hay más de una solicitud. Revise antes de emitir."},409);
      if(input.confirmed_paid!==true||input.confirmed_no_previous_receipt!==true)return response({error:"Confirme el pago al contado y que no exista otro comprobante."},422);
      const candidate={order_id:o.id,company_id:o.company_id,receipt_type:input.receipt_type,document_type:input.receipt_type==="factura"?"ruc":"dni",document_number:String(input.document_number||"").trim(),customer_name:String(input.customer_name||"").trim(),customer_address:String(input.customer_address||"").trim(),status:"pending",invoice_file_url:null};
      if(candidate.customer_address.length>500)return response({error:"Dirección demasiado larga"},422);
      if(seller){
        if(candidate.receipt_type!=="factura"||!validRuc(candidate.document_number)||o.status!=="delivered")return response({error:"Solo puedes facturar pedidos entregados con un RUC válido."},422);
        if(!config.api_token||!await fiscalLookupAllowance(o.id))return response({error:"No se puede verificar el RUC en este momento. Consulta con administración."},409);
        try{
          const result=await api(config,"/api/service/ruc/"+candidate.document_number);
          const d=result?.data;
          if(result?.success!==true||typeof d?.name!=="string"||typeof d?.address!=="string"||!d.name.trim()||!d.address.trim())return response({error:"No se pudo confirmar razón social y domicilio fiscal. Consulta con administración."},422);
          const normal=(v)=>String(v||"").trim().replace(/\s+/g," ").toUpperCase();
          if(normal(candidate.customer_name)!==normal(d.name)||normal(candidate.customer_address)!==normal(d.address))return response({error:"Los datos fiscales cambiaron. Busca el RUC nuevamente o solicita la revisión de administración."},422);
        }catch{return response({error:"No se pudo verificar el RUC. No se emitió factura."},503);}
      }
      const {data:items,error:ie}=await db.from("order_items").select("*").eq("order_id",o.id);
      if(ie||!items)return response({error:"No se pudo consultar los productos"},503);
      try{buildPayload(candidate,o,items)}catch(e){return response({error:e.message},422)}
      const {data:requestId,error:requestError}=await db.rpc("segurfact_request_order",{p_order:o.id,p_company:o.company_id,p_receipt:candidate.receipt_type,p_document_type:candidate.document_type,p_number:candidate.document_number,p_name:candidate.customer_name,p_address:candidate.customer_address});
      if(requestError||!uuid(requestId))return response({error:"Solicitud existente con datos distintos o ya emitida. Revise antes de continuar."},409);
      if(!config.emission_enabled||!config.api_token)return response({success:true,pending:true,request_id:requestId,message:"Solicitud guardada. Configure la conexión para emitir manualmente."});
      input.request_id=requestId;
      input.action="emit";
    }
    if(!uuid(input.request_id))return response({error:"Solicitud inválida"},400);
    const {data:r,error:re}=await db.from("invoice_requests").select("*").eq("id",input.request_id).single();
    if(re||!r)return response({error:"Solicitud inexistente"},404);
    if(!await ownSellerOrder(r.order_id))return response({error:"Pedido no disponible"},403);
    if(seller&&input.action==="emit"&&r.receipt_type!=="factura")return response({error:"Solo facturas para vendedores"},403);
    if(!superadmin) {
      const {data:p}=await db.from("profiles").select("company_id").eq("user_id",uid).maybeSingle();
      if(!p||p.company_id!==r.company_id)return response({error:"Sin permisos"},403);
    }
    const {data:existing,error:ledgerError}=await db.from("segurfact_emissions").select("order_id,request_id,reference,status,document_id,external_id,document_number,sunat_state,pdf_url,xml_url,cdr_url,created_at").eq("order_id",r.order_id).maybeSingle();
    if(ledgerError)throw Error("No se pudo consultar la reserva fiscal.");
    if(input.action==="status")return response({document:existing||null});
    if(input.action==="reconcile") {
      if(!existing || existing.request_id!==r.id)return response({error:"No hay emisión reservada para esta solicitud"},409);
      const day=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Lima",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(existing.created_at));
      const list=await api(config,"/api/documents/lists/"+day+"/"+day);
      const matches=(list.data||[]).filter(d=>d.purchase_order===existing.reference);
      if(matches.length!==1)return response({error:"No se encontró una coincidencia única. No vuelva a emitir; revise Segurfact."},409);
      const d=matches[0];
      return response({success:true,document:await saveLink(db,existing,d,String(d.state_type_id),d.number)});
    }
    if(existing)return response({error:"Pedido ya reservado o facturado. No se puede volver a emitir.",document:existing},409);
    const {data:o,error:oe}=await db.from("orders").select("*").eq("id",r.order_id).single();
    const {data:items,error:ie}=await db.from("order_items").select("*").eq("order_id",r.order_id);
    if(oe||ie||!o||!items)return response({error:"No se pudo obtener pedido"},409);
    if(new Date(r.created_at)<new Date(config.created_at))return response({error:"Solicitud histórica: revisar manualmente"},409);
    let payload;try{payload=buildPayload(r,o,items)}catch(e){return response({error:e.message},422)}
    if(input.action==="preview")return response({ready:true,emission_enabled:config.emission_enabled,series:payload.serie_documento,totals:payload.totales,items:payload.items.map(i=>({name:i.descripcion,qty:i.cantidad,total:i.total_item})),reference:payload.numero_orden_de_compra});
    if(input.action!=="emit")return response({error:"Acción desconocida"},400);
    if(!config.emission_enabled||!config.api_token)return response({error:"Emisión desactivada durante la puesta en marcha."},409);
    if(input.confirmed_paid!==true||input.confirmed_no_previous_receipt!==true)return response({error:"Confirme pago al contado y ausencia de otro comprobante."},422);
    const row={order_id:o.id,request_id:r.id,company_id:r.company_id,reference:payload.numero_orden_de_compra,status:"reserved",document_type_id:payload.codigo_tipo_documento,created_by:uid};
    const {error:reserveError}=await db.from("segurfact_emissions").insert(row);
    if(reserveError)return response({error:"El pedido ya tiene una reserva fiscal o no se pudo reservar. No se emitió."},409);
    try {
      const result=await api(config,"/api/documents",payload);
      if(result.success!==true||!result.data)throw Error("Respuesta fiscal no confirmada");
      const doc=await saveLink(db,row,result.data,String(result.data.state_type_id||"01"),result.data.number);
      return response({success:true,document:doc});
    } catch {
      await db.from("segurfact_emissions").update({status:"uncertain",updated_at:new Date().toISOString()}).eq("order_id",o.id).eq("status","reserved");
      return response({error:"Emisión no confirmada. No reintente: utilice Conciliar."},409);
    }
  } catch(e) { console.error("Segurfact integration request failed",e?.name||"Error"); return response({error:"Error de integración; no se puede confirmar la operación."},500); }
});
