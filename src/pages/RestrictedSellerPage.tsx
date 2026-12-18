import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ShieldCheck, UserPlus, ShoppingCart, RefreshCw, MapPin, Coins, Users, Search } from 'lucide-react';
import { toast } from 'sonner';
type Client = {id: string; name: string; address: string|null; customer_type: string};
type LookupResult = { status: 'matched'|'new'|'blocked'|'limited'|'invalid'; message?: string; phone_verified?: boolean; customer?: Client };
type Product = {id: string; name: string; price: number};
type Order = {id: string; tracking_code: string; created_at: string; delivery_date: string; total: number; status: string};
type Payment = {period_start: string; period_end: string; total_amount: number; status: string};
type Home = {customers: Client[]; catalog: Product[]; orders: Order[]; payments: Payment[]; remaining_checks: number; commission_month: number};
const fmt = (n:number) => Number(n || 0).toLocaleString('es-PE',{style:'currency',currency:'PEN'});
const today = () => new Date(Date.now()-5*3600000).toISOString().slice(0,10);
const statuses: Record<string,string>={recibido:'Recibido',preparation:'En preparación',ready:'Listo',delivery:'En reparto',delivered:'Entregado',cancelled:'Cancelado'};
const empty = {name:'',document:'',phone:'',address:'',type:'minorista',lat:'',lng:''};
export default function RestrictedSellerPage() {
 const {user}=useAuth();
 const {pathname}=useLocation();
 const navigate=useNavigate();
 const [home,setHome]=useState<Home|null>(null);
 const [loading,setLoading]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const tab = pathname.endsWith('/customers') ? 'clients' : pathname.endsWith('/orders') ? 'orders' : pathname.endsWith('/commissions') ? 'payments' : 'dashboard';
 const setTab = (next: 'clients'|'orders'|'payments'|'dashboard') => navigate(next==='dashboard'?'/seller-restricted':next==='clients'?'/seller-restricted/customers':next==='orders'?'/seller-restricted/orders':'/seller-restricted/commissions');
 const [form,setForm]=useState(empty);
 const [lookupDocument,setLookupDocument]=useState('');
 const [lookupPhone,setLookupPhone]=useState('');
 const [lookupResult,setLookupResult]=useState<LookupResult|null>(null);
 const [verifiedClient,setVerifiedClient]=useState<Client|null>(null);
 const [looking,setLooking]=useState(false);
 const [client,setClient]=useState('');
 const [date,setDate]=useState(today());
 const [notes,setNotes]=useState('');
 const [quantities,setQuantities]=useState<Record<string,number>>({});
 const rpc=useCallback(async(name:string,args:Record<string,unknown>={})=>{
  const {data,error:err}=await (supabase as any).rpc(name,args);
  if(err) throw new Error(err.message); return data;
 },[]);
 const reload=useCallback(async()=>{
  setLoading(true);setError('');
  try {setHome(await rpc('restricted_seller_home') as Home);}
  catch {setHome(null);setError('No se pudo cargar tu acceso. Consulta con administración.');}
  finally{setLoading(false);}
 },[rpc]);
 useEffect(()=>{if(user?.restrictedSeller) void reload();},[user?.restrictedSeller,reload]);
 const clearLookup=()=>{
  setLookupResult(null);
  if(verifiedClient?.id===client) setClient('');
  setVerifiedClient(null);
 };
 const lookupCustomer=async(e:FormEvent)=>{
  e.preventDefault();
  if(looking||busy)return;
  clearLookup();
  setLooking(true);
  try{
   const result=await rpc('restricted_lookup_customer',{p_document:lookupDocument,p_phone:lookupPhone}) as LookupResult;
   setLookupResult(result);
   if(result.status==='matched'&&result.customer){
    setVerifiedClient(result.customer);
    setClient(result.customer.id);
   }else if(result.status==='new'){
    setForm({...empty,document:lookupDocument,phone:lookupPhone});
   }
  }catch{setLookupResult({status:'blocked',message:'No se pudo realizar la búsqueda. Inténtalo nuevamente o consulta con administración.'});}
  finally{setLooking(false);void reload();}
 };
 useEffect(()=>{
  if(!verifiedClient)return;
  const id=verifiedClient.id;
  const timer=window.setTimeout(()=>{
   setVerifiedClient(null);
   setClient(current=>current===id?'':current);
   setLookupResult({status:'blocked',message:'La verificación venció. Busca nuevamente al cliente para registrar su pedido.'});
  },15*60*1000);
  return ()=>window.clearTimeout(timer);
 },[verifiedClient]);
 const capture=()=> {
  if(!navigator.geolocation){toast.error('Ubicación no disponible');return;}
  navigator.geolocation.getCurrentPosition(p=>{setForm(f=>({...f,lat:String(p.coords.latitude),lng:String(p.coords.longitude)}));toast.success('Ubicación registrada');},()=>toast.error('No se pudo obtener la ubicación'),{enableHighAccuracy:true,timeout:15000});
 };
 const saveClient=async(e:FormEvent)=>{
  e.preventDefault();setBusy(true);
  try{
   const r=await rpc('restricted_register_customer',{p_name:form.name,p_document:form.document,p_phone:form.phone,p_address:form.address,p_type:form.type,p_lat:form.lat?Number(form.lat):null,p_lng:form.lng?Number(form.lng):null});
   if(!r?.ok){toast.error(r?.message||'No se pudo registrar el cliente.');return;}
   toast.success('Cliente registrado');setForm(empty);setLookupResult(null);setLookupDocument('');setLookupPhone('');setVerifiedClient(null);setClient(r.id);setTab('orders');
  }catch{toast.error('No se pudo registrar el cliente. Consulta con administración.');}
  finally{setBusy(false);void reload();}
 };
 const saveOrder=async(e:FormEvent)=>{
  e.preventDefault();const items=Object.entries(quantities).filter(([,q])=>q>0).map(([product_id,quantity])=>({product_id,quantity}));
  if(!client||!items.length){toast.error('Selecciona un cliente y al menos un producto');return;}
  setBusy(true);
  try{const r=await rpc('restricted_create_order',{p_customer:client,p_items:items,p_delivery_date:date,p_notes:notes});
   if(!r?.ok)throw new Error('Pedido no registrado');
   toast.success('Pedido registrado · '+fmt(r.total));setNotes('');setQuantities({});if(verifiedClient?.id===client){clearLookup();setClient('');setLookupDocument('');setLookupPhone('');}
  }catch{toast.error('No se pudo registrar el pedido. Verifica nuevamente al cliente si la autorización venció, o consulta con administración.');}
  finally{setBusy(false);void reload();}
 };
 if(!user?.restrictedSeller)return <div className="p-6 text-center">Acceso no autorizado.</div>;
 const ownClients=home?.customers||[];
 const orderClients=verifiedClient&&!ownClients.some(c=>c.id===verifiedClient.id)?[verifiedClient,...ownClients]:ownClients;
 const lookupCard=<Card><CardContent className="p-4 md:p-6 space-y-4">
   <div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold text-lg">Buscar cliente por DNI o RUC</h2><p className="text-sm text-muted-foreground">Busca por el documento completo. El celular es opcional y permite consultar la dirección registrada.</p></div><span className="text-sm text-muted-foreground">{home?.remaining_checks ?? 0} verificaciones disponibles hoy</span></div>
   <form className="flex flex-col gap-3 md:flex-row md:items-end" onSubmit={lookupCustomer}>
     <div className="space-y-1 flex-1"><Label htmlFor="lookup-document">DNI o RUC</Label><Input id="lookup-document" required inputMode="numeric" maxLength={11} pattern="[0-9]{8}|[0-9]{11}" placeholder="8 u 11 dígitos" value={lookupDocument} disabled={looking||busy} onChange={e=>{clearLookup();setLookupDocument(e.target.value.replace(/\D/g,''));}}/></div>
     <div className="space-y-1 flex-1"><Label htmlFor="lookup-phone">Celular registrado (opcional)</Label><Input id="lookup-phone" inputMode="tel" maxLength={9} pattern="9[0-9]{8}" placeholder="9 dígitos" value={lookupPhone} disabled={looking||busy} onChange={e=>{clearLookup();setLookupPhone(e.target.value.replace(/\D/g,''));}}/></div>
     <Button type="submit" disabled={looking||busy||home?.remaining_checks===0}><Search className="h-4 w-4 mr-2"/>{looking?'Verificando...':'Buscar cliente'}</Button>
   </form>
   {lookupResult?.status==='matched'&&verifiedClient&&<div className="border rounded-lg p-4 bg-green-50/70 dark:bg-green-950/20 space-y-2"><p className="text-sm font-medium text-green-700 dark:text-green-300"><ShieldCheck className="w-4 h-4 inline mr-1"/>{lookupResult.phone_verified?'Cliente verificado':'Cliente encontrado'}</p><p className="font-semibold">{verifiedClient.name}</p><p className="text-sm text-muted-foreground">{lookupResult.phone_verified?(verifiedClient.address||'Dirección por coordinar'):'Se utilizará la dirección registrada, sin mostrarla'} · {verifiedClient.customer_type}</p><p className="text-xs text-muted-foreground">Validación para un pedido durante 15 minutos. No cambia el vendedor asignado.</p>{tab==='clients'&&<Button type="button" onClick={()=>{setClient(verifiedClient.id);setTab('orders');}}><ShoppingCart className="w-4 h-4 mr-2"/>Registrar pedido</Button>}</div>}
   {lookupResult?.status==='new'&&<div className="rounded-lg border bg-muted/40 p-4 space-y-2"><p className="font-medium">No hay coincidencias con los datos ingresados</p><p className="text-sm text-muted-foreground">Puedes registrar un cliente nuevo con estos datos.</p>{tab==='orders'&&<Button type="button" onClick={()=>setTab('clients')}><UserPlus className="w-4 h-4 mr-2"/>Registrar nuevo cliente</Button>}</div>}
   {lookupResult&&!['matched','new'].includes(lookupResult.status)&&<p role="alert" className="rounded-lg bg-destructive/5 text-destructive p-3 text-sm">{lookupResult.message||'No se pudo verificar al cliente. Consulta con administración.'}</p>}
 </CardContent></Card>;
 const title=tab==='clients'?'Mis clientes':tab==='orders'?'Mis pedidos':tab==='payments'?'Mis comisiones':'Dashboard';
 return <div className="p-4 md:p-6 space-y-5">
   <header className="flex items-center justify-between gap-3"><h1 className="text-2xl font-bold">{title}</h1><Button variant="outline" disabled={loading} onClick={()=>void reload()}><RefreshCw className={loading?'w-4 h-4 animate-spin mr-2':'w-4 h-4 mr-2'}/>Actualizar</Button></header>
   {home&&tab==='dashboard'&&<>
     <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
       {[
         {label:'Mis pedidos recientes',value:home.orders.length,Icon:ShoppingCart,style:'bg-primary/10 text-primary',action:'orders'},
         {label:'Mis clientes recientes',value:home.customers.length,Icon:Users,style:'bg-sky-100 text-sky-700',action:'clients'},
         {label:'Comisiones del mes',value:fmt(home.commission_month),Icon:Coins,style:'bg-green-100 text-green-700',action:'payments'},
         {label:'Verificaciones disponibles hoy',value:home.remaining_checks,Icon:ShieldCheck,style:'bg-amber-100 text-amber-700',action:'clients'}
       ].map(({label,value,Icon,style,action})=><button type="button" key={label} onClick={()=>setTab(action as 'clients'|'orders'|'payments')} className="text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
         <Card className="h-full hover:border-primary/50 transition-colors"><CardContent className="p-4 flex items-start justify-between gap-3"><div className="min-w-0"><p className="text-sm text-muted-foreground">{label}</p><p className="text-2xl font-bold mt-1 break-words">{value}</p></div><div className={'p-3 rounded-xl shrink-0 '+style}><Icon className="w-5 h-5"/></div></CardContent></Card>
       </button>)}
     </div>
     <Card><CardContent className="p-4 md:p-6 flex flex-wrap gap-3 items-center"><h2 className="font-semibold mr-auto">Acciones rápidas</h2><Button onClick={()=>setTab('clients')}><UserPlus className="w-4 h-4 mr-2"/>Nuevo cliente</Button><Button variant="outline" onClick={()=>setTab('orders')}><ShoppingCart className="w-4 h-4 mr-2"/>Nuevo pedido</Button></CardContent></Card>
     <Card><CardContent className="p-4 md:p-6 space-y-3"><div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Mis últimos pedidos</h2><Button variant="ghost" size="sm" onClick={()=>setTab('orders')}>Ver mis pedidos</Button></div>{home.orders.length?home.orders.slice(0,5).map(o=><div key={o.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center border-b py-2 gap-3 text-sm"><div className="min-w-0"><p className="font-medium break-all">{o.tracking_code||o.id.slice(0,8)}</p><p className="text-muted-foreground">{o.delivery_date||'Fecha por coordinar'}</p></div><span>{statuses[o.status]||o.status}</span><span className="font-medium">{fmt(o.total)}</span></div>):<p className="text-sm text-muted-foreground">Aún no tienes pedidos.</p>}</CardContent></Card>
   </>}
   {error&&<p role="alert" className="text-destructive">{error}</p>}
   {loading&&!home&&<p className="text-muted-foreground">Cargando...</p>}
   {home&&(tab==='clients'||tab==='orders')&&lookupCard}
   {home&&tab==='clients'&&<>{lookupResult?.status==='new'&&<Card><CardContent className="p-4 md:p-6 space-y-4"><h2 className="font-semibold text-lg">Registrar nuevo cliente</h2>
    <form className="space-y-4" onSubmit={saveClient}>
     <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="new-customer-name">Nombre o razón social</Label><Input id="new-customer-name" required maxLength={200} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></div>
      <div className="space-y-1"><Label>DNI o RUC</Label><Input readOnly value={form.document}/></div>
      <div className="space-y-1"><Label htmlFor="new-customer-phone">Celular para nuevo cliente</Label><Input id="new-customer-phone" required inputMode="tel" maxLength={9} pattern="9[0-9]{8}" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value.replace(/\D/g,'')})}/></div>
      <div className="space-y-1"><Label>Tipo de cliente</Label><select className="w-full h-10 border rounded-md bg-background px-3 text-sm" value={form.type} onChange={e=>setForm({...form,type:e.target.value})}><option value="minorista">Minorista</option><option value="mayorista">Mayorista</option></select></div>
     </div>
     <div className="space-y-1"><Label htmlFor="new-customer-address">Dirección</Label><Input id="new-customer-address" required minLength={3} maxLength={500} value={form.address} onChange={e=>setForm({...form,address:e.target.value})}/></div>
     <div className="space-y-2"><Button type="button" variant="outline" onClick={capture}><MapPin className="w-4 h-4 mr-2"/>Capturar ubicación del cliente</Button><p className="text-xs text-muted-foreground">Solo si estás físicamente en el lugar de entrega. Si tienes coordenadas, puedes ingresarlas aquí.</p>
      <div className="grid grid-cols-2 gap-2"><Input aria-label="Latitud" type="number" step="any" placeholder="Latitud" value={form.lat} onChange={e=>setForm({...form,lat:e.target.value})}/><Input aria-label="Longitud" type="number" step="any" placeholder="Longitud" value={form.lng} onChange={e=>setForm({...form,lng:e.target.value})}/></div>
     </div>
     <Button type="submit" disabled={busy||looking||home.remaining_checks===0} className="w-full">Registrar cliente</Button>
    </form>
   </CardContent></Card>}
   <Card><CardContent className="p-4 md:p-6 space-y-3"><h2 className="font-semibold text-lg">Mis clientes registrados</h2>
    {home.customers.length?home.customers.map(c=><div key={c.id} className="flex items-center justify-between gap-2 border-b py-2"><span>{c.name}</span><Button size="sm" variant="outline" onClick={()=>{setClient(c.id);setTab('orders');}}>Nuevo pedido</Button></div>):<p className="text-sm text-muted-foreground">Aún no tienes clientes nuevos registrados.</p>}
   </CardContent></Card></>}
   {home&&tab==='orders'&&<><Card><CardContent className="p-4 md:p-6 space-y-4">
     <h2 className="font-semibold text-lg">Registrar pedido</h2>
     <form className="space-y-4" onSubmit={saveOrder}>
      <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="order-customer">Cliente registrado o verificado</Label><select id="order-customer" required className="w-full h-10 border rounded-md bg-background px-3 text-sm" value={client} onChange={e=>setClient(e.target.value)}><option value="">Selecciona o busca un cliente</option>{orderClients.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div><div className="space-y-1"><Label>Entrega programada</Label><Input type="date" required min={today()} value={date} onChange={e=>setDate(e.target.value)}/></div></div>
      <div className="space-y-2">{home.catalog.map(p=><div key={p.id} className="flex items-center justify-between gap-3 border-b pb-2"><div><p className="font-medium">{p.name}</p><p className="text-xs text-muted-foreground">Precio base: {fmt(p.price)}</p></div><Input aria-label={'Cantidad de '+p.name} className="w-24" type="number" min={0} max={9999} step={1} value={quantities[p.id]||''} placeholder="0" onChange={e=>setQuantities({...quantities,[p.id]:Math.max(0,Math.min(9999,Math.floor(Number(e.target.value)||0)))})}/></div>)}</div>
      <p className="text-sm text-muted-foreground">Se aplicará la tarifa vigente en el servidor. Administración asignará el repartidor y coordinará la entrega.</p>
      <div className="space-y-1"><Label>Observaciones</Label><Input maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)}/></div>
      <Button type="submit" disabled={busy||looking||!client} className="w-full">Registrar pedido</Button>
     </form>
    </CardContent></Card><Card><CardContent className="p-4 md:p-6 space-y-2"><h2 className="font-semibold">Mis pedidos recientes</h2>{home.orders.length?home.orders.map(o=><div key={o.id} className="flex justify-between items-center border-b py-2 gap-2 text-sm"><div><p className="font-medium">{o.tracking_code||o.id.slice(0,8)}</p><p className="text-muted-foreground">{o.delivery_date||'Fecha por coordinar'}</p></div><span>{statuses[o.status]||o.status}</span><span>{fmt(o.total)}</span></div>):<p className="text-sm text-muted-foreground">Aún no tienes pedidos.</p>}</CardContent></Card></>}
   {home&&tab==='payments'&&<Card><CardContent className="p-4 md:p-6 space-y-3"><h2 className="font-semibold">Comisiones del mes</h2><p className="text-3xl font-bold">{fmt(home.commission_month)}</p><p className="text-xs text-muted-foreground">Comisiones generadas por ventas entregadas y prepagos; sujetas a liquidación por administración.</p><h3 className="font-medium">Mis liquidaciones registradas</h3>{home.payments.length?home.payments.map((p,i)=><div key={i} className="flex justify-between border-b py-2 gap-2 text-sm"><span>{p.period_start} — {p.period_end}</span><span>{fmt(p.total_amount)}</span><span>{p.status==='paid'?'Pagado':p.status==='pending'?'Pendiente':p.status}</span></div>):<p className="text-sm text-muted-foreground">Sin pagos registrados.</p>}</CardContent></Card>}
 </div>;
}
