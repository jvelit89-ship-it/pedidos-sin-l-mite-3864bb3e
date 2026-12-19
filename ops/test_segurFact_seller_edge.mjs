import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const src=readFileSync(new URL('../supabase/functions/segurfact-integration/index.ts',import.meta.url),'utf8').replace(/^import[^\n]+\n/,'');
const orderId='55555555-eeee-4eee-eeee-eeeeeeeeee31',otherId='55555555-eeee-4eee-eeee-eeeeeeeeee32',requestId='77777777-aaaa-4aaa-aaaa-aaaaaaaaaa31',uid='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaa31',company='00000000-0000-0000-0000-000000000001';
const external='99999999-aaaa-4aaa-aaaa-aaaaaaaaaa31',prefix='2099999999';
const ruc=prefix+((11-[5,4,3,2,7,6,5,4,3,2].reduce((n,w,i)=>n+w*Number(prefix[i]),0)%11)%10);
const doc={name:'CLIENTE DE PRUEBA',address:'CALLE DE PRUEBA'};
const order={id:orderId,company_id:company,status:'delivered',total:21};
const items=[{product_id:'e27d3036-9622-4f6a-a634-b457d3a4a46e',product_name:'Agua Santa Maria 8L',company_id:company,quantity:3,unit_price:7,total:21}];
let invoice=null,ledger=null,emits=0,lookup=0,receivedPayload,handler;
const config={api_token:'FAKE',emission_enabled:true,created_at:'2020-01-01T00:00:00Z'};
function builder(table){
 let op='select',value;
 const q={select(){return q},eq(){return q},is(){return q},order(){return q},limit(){return q},in(){return q},insert(x){op='insert';value=x;return q},update(x){op='update';value=x;return q},single(){return Promise.resolve(result(true))},maybeSingle(){return Promise.resolve(result(true))},then(resolve,reject){return Promise.resolve(result(false)).then(resolve,reject)}};
 function result(single){
  let data=null;
  if(table==='user_roles')data=[{role:'vendedor'}];
  if(table==='segurfact_connection')data=config;
  if(table==='orders')data=order;
  if(table==='profiles')data={company_id:company};
  if(table==='order_items')data=items;
  if(table==='invoice_requests'){
   if(op==='update')invoice={...invoice,...value};
   data=single?invoice:invoice?[invoice]:[];
  }
  if(table==='segurfact_emissions'){
   if(op==='insert'){if(ledger)return {error:{message:'duplicate'}};ledger={...value};}
   if(op==='update')ledger={...ledger,...value};
   data=ledger;
  }
  if(table==='segurfact_events')data=[];
  return {data,error:null};
 }
 return q;
}
const db={auth:{getUser:async()=>({data:{user:{id:uid,email:'seller@example.invalid'}}})},from:builder,rpc:async(name,args)=>{
 if(name==='segurfact_seller_order_allowed'||name==='segurfact_seller_lookup_allowed')return {data:args.p_order===orderId,error:null};
 if(name==='segurfact_request_order'){invoice={id:requestId,order_id:orderId,company_id:company,receipt_type:args.p_receipt,document_type:args.p_document_type,document_number:args.p_number,customer_name:args.p_name,customer_address:args.p_address,status:'pending',created_at:'2026-12-19T09:00:00Z'};return {data:requestId,error:null};}
 return {error:{message:'unexpected rpc'}};
}};
const sandbox={Deno:{env:{get:()=>''},serve:fn=>handler=fn},createClient:()=>db,console,Response,Request,URL,AbortSignal,Date,Intl,fetch:async(url,options)=>{
 if(url.includes('/api/service/ruc/')){lookup++;return new Response(JSON.stringify({success:true,data:doc}),{status:200});}
 if(url.endsWith('/api/documents')&&options.method==='POST'){emits++;receivedPayload=JSON.parse(options.body);return new Response(JSON.stringify({success:true,data:{id:1,external_id:external,number:'F001-00000001',state_type_id:'05'}}),{status:200});}
 throw Error('Unexpected outbound operation: '+url);
}};
vm.runInNewContext(src,sandbox,{filename:'segurfact-integration.js'});
async function send(body){const res=await handler(new Request('https://example.invalid',{method:'POST',headers:{Authorization:'Bearer fake'},body:JSON.stringify(body)}));return {status:res.status,body:await res.json()};}
const request={action:'request_order',order_id:orderId,receipt_type:'factura',document_number:ruc,customer_name:doc.name,customer_address:doc.address,confirmed_paid:true,confirmed_no_previous_receipt:true};
assert.equal((await send({action:'connection'})).status,403);
assert.equal((await send({action:'order_status',order_id:otherId})).status,403);
assert.equal((await send({...request,order_id:otherId})).status,403);
assert.equal((await send({action:'lookup_document',order_id:orderId,document_type:'dni',document_number:'12345678'})).status,403);
assert.equal(emits,0);assert.equal(lookup,0);
assert.equal((await send({...request,customer_address:'incorrecto'})).status,422);
assert.equal(emits,0);
assert.equal((await send({action:'lookup_document',order_id:orderId,document_type:'ruc',document_number:ruc})).status,200);
const success=await send(request);assert.equal(success.status,200);assert.equal(success.body.success,true);assert.equal(emits,1);
assert.equal(receivedPayload.datos_del_cliente_o_receptor.numero_documento,ruc);
assert.equal(receivedPayload.items[0].codigo_interno,'P001');assert.equal(receivedPayload.items[0].cantidad,3);assert.equal(receivedPayload.totales.total_venta,21);
assert.equal(receivedPayload.numero_orden_de_compra,'INN-'+orderId);
assert.equal((await send(request)).status,409);assert.equal(emits,1);
const status=await send({action:'order_status',order_id:orderId});assert.equal(status.body.document.document_number,'F001-00000001');assert.equal(status.body.document.status,'linked');
assert.equal((await send({action:'emit',request_id:requestId})).status,403);
console.log('PASS: Edge simulado, autorización, RUC verificado, producto/cantidad/importe exactos, una sola emisión, descarga de documento existente. SIN llamadas reales.');
