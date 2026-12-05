import { maquilaUnit } from '@/lib/maquilaUnits';
import {useEffect,useState,useRef} from 'react';
import {Link,useLocation} from 'react-router-dom';
import {supabase} from '@/integrations/supabase/client';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Badge} from '@/components/ui/badge';
import {toast} from 'sonner';
import {Calendar,Wallet,Copy,RefreshCw,LogOut,ArrowLeft,FileText,Download,Package,PackageCheck,Truck,Clock,ShieldCheck,Upload,CheckCircle2,Info,Loader2,Receipt,ShoppingCart} from 'lucide-react';
const db=supabase as any;
export async function maquilaRpc<T=any>(name:string,args:Record<string,unknown>={}):Promise<T>{const {data,error}=await db.rpc(name,args);if(error)throw Error(error.message);return data;}
const money=(n:number)=>Number(n).toLocaleString('es-PE',{style:'currency',currency:'PEN'});
const limaDay=()=>new Date(Date.now()-5*3600000).toISOString().slice(0,10);
const nextSlot=()=>new Date(Date.now()-5*3600000+3600000).toISOString();
const localStamp=(v:string)=>new Date(v).toLocaleString('es-PE',{timeZone:'America/Lima',dateStyle:'short',timeStyle:'short'});
const qrRows=["1fd1adfe47f","105a7ca1941","1757a37be5d","1750b649e5d","17472f2a75d","104af40fd41","1fd5555557f","0005f729400","1752926c28f","0fb8840b743","1df154cda3e","0f12e9435c9","1d559bdcf27","198297244c5","0356575bf1e","0021a60ae1a","10fb1231c77","1a35c71c758","0c43a81881a","1188d32d1bc","0cee26e0318","191cb5c71c7","12df46cc66e","1c1c1ae1ac9","117de801fab","07865830c35","1c6d3a808cd","0313ac1ac38","0259260d837","1bb5c758710","0767ae42c38","15bad3ac1e2","0b75817e1f3","0013b27ad16","1fc2c9ae350","104dc358312","175c35c15fa","17537835871","1755d758358","1041a810fdf","1fdac9af08c"];
// Exact 41x41 module matrix extracted from the supplied Interbank QR.
function BankQR(){return <svg viewBox="0 0 49 49" className="w-52 max-w-full mx-auto" shapeRendering="crispEdges" role="img" aria-label="QR Interbank de Industrias Nacionales Santa María"><rect width="49" height="49" fill="white"/>{qrRows.map((row,y)=>parseInt(row,16).toString(2).padStart(41,'0').split('').map((v,x)=>v==='1'?<rect key={x+':'+y} x={x+4} y={y+4} width="1" height="1" fill="black"/>:null))}</svg>;}
const labels:Record<string,string>={pending:'Pendiente',approved:'Aprobado',rejected:'Rechazado',delivered:'Entregado',cancelled:'Anulado',preparation:'Preparación',ready:'Listo',delivery:'En camino',backorder:'Prepedido'};
async function copy(s:string){try{await navigator.clipboard.writeText(s);toast.success('Copiado');}catch{toast.error('No se pudo copiar');}}
async function fileBase64(file:File){return await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(file);});}
export default function MaquilaPortalPage(){
 const location=useLocation(),[ruc,setRuc]=useState(typeof location.state?.ruc==='string'?location.state.ruc:''),[code,setCode]=useState(''),[token,setToken]=useState(''),[data,setData]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [purchaseQty,setPurchaseQty]=useState('');
 const [ref,setRef]=useState(''),[file,setFile]=useState<File|null>(null),[packageId,setPackageId]=useState(''),[units,setUnits]=useState(''),[day,setDay]=useState(()=>nextSlot().slice(0,10)),[hour,setHour]=useState(()=>nextSlot().slice(11,16)),[revision,setRevision]=useState(0);
 const [invoices,setInvoices]=useState<any[]>([]),[invoiceAvailable,setInvoiceAvailable]=useState(false);
 const lock=useRef(false),purchaseId=useRef(''),deliveryId=useRef('');
 useEffect(()=>{setInvoices([]);setInvoiceAvailable(false);if(!token)return;let live=true;const load=()=>maquilaRpc('maquila_portal_invoices',{p_token:token}).then(d=>{if(live){setInvoices(Array.isArray(d)?d:[]);setInvoiceAvailable(true);}}).catch(()=>{if(live)setInvoiceAvailable(false);});void load();const t=window.setInterval(()=>void load(),30000);return()=>{live=false;window.clearInterval(t);};},[token,revision]);
 function invoiceDetails(p:any){const i=invoices.find(x=>x.purchase_id===p.id);if(p.status!=='approved'||Number(p.amount)===0)return null;
 const label=i?.receipt_type==='boleta'?'Boleta':'Factura';
 const status=!invoiceAvailable?'No se pudo consultar la factura':i?.sunat_state==='09'?'Factura rechazada por SUNAT':i?.sunat_state==='11'?'Factura anulada':i?.status==='linked'?label+' '+i.document_number:i?.status==='reserved'||i?.status==='uncertain'?'Factura en verificación':'Factura pendiente de emisión';
 const safe=(v:unknown,kind:string)=>{if(typeof v!=='string')return null;try{const u=new URL(v);const parts=u.pathname.split('/');return u.origin==='https://innsanma.segurfact.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&parts.length===5&&parts[1]==='downloads'&&parts[2]==='document'&&parts[3]===kind&&/^[a-f0-9-]{36}$/i.test(parts[4])?u.href:null;}catch{return null;}};
 return <div className="mt-2 pt-2 border-t space-y-2"><p className="flex items-center gap-2 text-sm font-medium"><FileText className="w-4 h-4 text-primary"/>{status}</p><div className="flex flex-wrap gap-2">{i&&i.status==='linked'&&!['09','11'].includes(i.sunat_state)&&(['pdf','xml','cdr'] as const).map(k=>{const u=safe(i[k+'_url'],k);return u?<Button key={k} size="sm" variant="outline" asChild><a href={u} target="_blank" rel="noopener noreferrer"><Download className="w-4 h-4 mr-1"/>{k.toUpperCase()}</a></Button>:null;})}</div></div>;}

 useEffect(()=>{if(!token)return;let live=true;maquilaRpc('maquila_portal',{p_token:token}).then(v=>{if(live)setData(v);}).catch(e=>{if(live){setData(null);setError(e.message);setToken('');}});return()=>{live=false;};},[token,revision]);
 async function run(fn:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{lock.current=false;setBusy(false);}}
 async function login(){await run(async()=>{const r=await maquilaRpc('maquila_login',{p_ruc:ruc,p_code:code});if(!r.token)throw Error(r.error||'Acceso no disponible');setCode('');setToken(r.token);});}
 async function submit(){await run(async()=>{if(!quantityValid)throw Error('Ingresa una cantidad válida desde '+(free?1:minimumPurchase)+' unidades');if(free){if(!purchaseId.current)purchaseId.current=crypto.randomUUID();await maquilaRpc('maquila_request_free',{p_token:token,p_id:purchaseId.current,p_units:quantity});setPackageId(purchaseId.current);purchaseId.current='';setPurchaseQty('');setRevision(n=>n+1);toast.success('Unidades habilitadas sin costo. Programa tu entrega.');return;}if(!file||!['application/pdf','image/jpeg','image/png'].includes(file.type)||file.size>5242880)throw Error('Adjunta un PDF, JPG o PNG de hasta 5 MB');if(!purchaseId.current)purchaseId.current=crypto.randomUUID();await maquilaRpc('maquila_submit',{p_token:token,p_id:purchaseId.current,p_ref:ref,p_mime:file.type,p_data:await fileBase64(file),p_expected_units:quantity,p_expected_price:a.unit_price});const submitted=purchaseId.current;purchaseId.current='';setRef('');setFile(null);setPurchaseQty('');setPackageId(submitted);setRevision(n=>n+1);toast.success('Voucher recibido. Ya puedes solicitar tu entrega; pago pendiente de revisión.');});}
 async function schedule(){await run(async()=>{if(!deliveryId.current)deliveryId.current=crypto.randomUUID();await maquilaRpc('maquila_schedule_at',{p_token:token,p_id:deliveryId.current,p_purchase:packageId,p_units:Number(units),p_day:day,p_time:hour});deliveryId.current='';setUnits('');setRevision(n=>n+1);toast.success('Entrega solicitada');});}
 const a=data?.agreement,purchases=data?.purchases||[],packages=data?.packages||[],deliveries=data?.deliveries||[];
 const available=packages.filter((p:any)=>p.is_active&&p.available_units>0),selected=available.find((p:any)=>p.purchase_id===packageId);
 const weeklyPurchases=purchases.filter((p:any)=>p.week_start===a?.week_start&&(!a?.product_id||p.product_id===a.product_id)&&['pending','approved'].includes(p.status));
 const weeklyRequested=weeklyPurchases.reduce((n:number,p:any)=>n+Number(p.units),0);
 const weeklyConfirmed=weeklyPurchases.filter((p:any)=>p.status==='approved').reduce((n:number,p:any)=>n+Number(p.units),0);
 const weeklyMinimum=Number(a?.units||1),minimumPurchase=Math.max(1,weeklyMinimum-weeklyRequested);
 const quantity=purchaseQty===''?minimumPurchase:Number(purchaseQty);
 const free=Number(a?.unit_price)===0;const quantityValid=Number.isInteger(quantity)&&quantity>=(free?1:minimumPurchase)&&quantity<=100000;
 const totals=packages.reduce((s:any,p:any)=>({bought:s.bought+p.total_units,remaining:s.remaining+p.remaining_units,available:s.available+(p.is_active?Math.max(0,p.available_units):0)}),{bought:0,remaining:0,available:0});
 const status=a?.valid?'Vigente':!a?.active?'Suspendido':limaDay()<a?.starts_on?'Programado':'Vencido';
 const progress=Math.min(100,Math.round(weeklyRequested/Math.max(1,weeklyMinimum)*100));
 const kpis=[
  {label:'Unidades habilitadas',value:totals.bought,Icon:Package,detail:'Compras registradas'},
  {label:'Entregadas',value:totals.bought-totals.remaining,Icon:PackageCheck,detail:'Entregas confirmadas'},
  {label:'Por entregar',value:totals.remaining,Icon:Truck,detail:'Saldo pendiente de entrega'},
  {label:'Disponibles para programar',value:totals.available,Icon:Calendar,detail:'Sin reserva de entrega'},
 ];
 const dateLabel=(v:string)=>v?new Date(v+'T12:00:00-05:00').toLocaleDateString('es-PE',{timeZone:'America/Lima',day:'2-digit',month:'2-digit',year:'numeric'}):'—';
 const badgeStyle=(v:string)=>v==='approved'||v==='delivered'?'status-delivered border-transparent':v==='pending'?'status-pending border-transparent':v==='rejected'?'bg-destructive/10 text-destructive border-destructive/20':v==='cancelled'?'status-cancelled border-transparent':v==='ready'?'status-ready border-transparent':v==='delivery'?'status-delivery border-transparent':v==='preparation'?'status-preparation border-transparent':'bg-muted text-muted-foreground';
 return (
 <main className="min-h-screen bg-background text-foreground">
  <header className="border-b bg-card">
   <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-4">
    <div className="flex items-center gap-3 sm:gap-5 min-w-0">
     <div className="bg-white rounded-lg border px-2 py-1 shrink-0"><img src="/logo-empresa.jpg" alt="Industrias Nacionales Santa María" className="w-24 sm:w-36 h-12 sm:h-16 object-contain"/></div>
     <div className="min-w-0 border-l pl-3 sm:pl-5"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-primary">Portal de clientes</p><h1 className="text-lg sm:text-2xl font-bold tracking-tight leading-tight">Maquila y prepagos</h1><p className="text-xs sm:text-sm text-muted-foreground mt-1 hidden sm:block">Compras, saldos y programación de entregas</p></div>
    </div>
    {token?<Button variant="outline" size="sm" onClick={()=>{const old=token;setToken('');setData(null);setCode('');setPurchaseQty('');setRef('');setFile(null);setPackageId('');purchaseId.current='';deliveryId.current='';void maquilaRpc('maquila_logout',{p_token:old}).catch(()=>{});}}><LogOut/> Salir</Button>:<Button variant="outline" size="sm" asChild><Link to="/pedidos"><ArrowLeft/> Pedidos online</Link></Button>}
   </div>
  </header>
  <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:px-8 space-y-5 sm:space-y-6">
   {error&&<div role="alert" className="flex gap-2 items-start border border-destructive/20 bg-destructive/5 rounded-lg p-3 text-sm text-destructive"><Info className="w-4 h-4 mt-0.5 shrink-0"/><span>{error}</span></div>}
   {!token?(
    <Card className="max-w-md mx-auto my-8 overflow-hidden">
     <CardHeader className="bg-primary/5 border-b border-primary/20 p-5"><div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-2"><ShieldCheck className="w-6 h-6"/></div><CardTitle className="text-xl">Accede a tu convenio</CardTitle><p className="text-sm text-muted-foreground">Consulta tus compras y solicita entregas.</p></CardHeader>
     <CardContent className="p-5"><form className="space-y-4" onSubmit={e=>{e.preventDefault();void login();}}>
      <div className="space-y-2"><Label htmlFor="maquila-doc">DNI o RUC</Label><Input id="maquila-doc" inputMode="numeric" pattern="([0-9]{8}|[0-9]{11})" maxLength={11} required value={ruc} onChange={e=>setRuc(e.target.value.replace(/\D/g,''))} placeholder="Número de documento"/></div>
      <div className="space-y-2"><Label htmlFor="maquila-code">Código de acceso privado</Label><Input id="maquila-code" type="password" autoComplete="current-password" required value={code} onChange={e=>setCode(e.target.value)} placeholder="Ingresa tu código"/></div>
      <Button disabled={busy} className="w-full">{busy?<Loader2 className="animate-spin"/>:<ShieldCheck/>} Ingresar a mi convenio</Button>
      <p className="text-xs text-muted-foreground">Solicita tu código a administración. El documento no autoriza el acceso por sí solo.</p>
     </form></CardContent>
    </Card>
   ):!a?(
    <Card><CardContent className="p-10 flex items-center justify-center gap-3 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin text-primary"/> Cargando tu convenio...</CardContent></Card>
   ):<>
    <Card className="bg-primary/5 border-primary/20 overflow-hidden">
     <CardContent className="p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
       <div><p className="text-xs text-primary uppercase tracking-wider font-bold mb-1">Mi convenio comercial</p><h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Bienvenido, {a.name}</h2><p className="text-sm text-muted-foreground mt-2 flex items-center gap-2"><Package className="w-4 h-4 text-primary shrink-0"/>{a.product}</p></div>
       <div className="flex items-center gap-2 flex-wrap"><Badge variant="outline" className={a.valid?'status-delivered border-transparent gap-1.5':'bg-card gap-1.5'}>{a.valid?<CheckCircle2 className="w-3.5 h-3.5"/>:<Clock className="w-3.5 h-3.5"/>}{status}</Badge><Button variant="outline" size="sm" disabled={busy} onClick={()=>setRevision(n=>n+1)}><RefreshCw/> Actualizar saldo</Button></div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5 pt-4 border-t border-primary/15">
       <div><p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Compra mínima semanal</p><p className="font-bold text-lg mt-1">{a.units} <span className="text-sm font-medium">{maquilaUnit(a.product,a.units)}</span></p></div>
       <div><p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Precio de convenio</p><p className="font-bold text-lg text-primary mt-1">{money(a.unit_price)} <span className="text-sm text-muted-foreground font-medium">/ {maquilaUnit(a.product)}</span></p></div>
       <div><p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">Vigencia</p><p className="font-medium text-sm mt-2">{dateLabel(a.starts_on)} — {a.ends_on?dateLabel(a.ends_on):'Indefinida'}</p></div>
      </div>
     </CardContent>
    </Card>
    <section aria-label="Resumen de unidades" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
     {kpis.map(({label,value,Icon,detail},i)=><Card key={label} className={i===3?'bg-primary/5 border-primary/20':'bg-card'}><CardContent className="p-4 flex flex-col gap-3"><div className="flex items-start justify-between gap-2"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-muted-foreground leading-relaxed">{label}</p><div className="bg-primary/10 rounded-lg p-2 text-primary shrink-0"><Icon className="w-4 h-4 sm:w-5 sm:h-5"/></div></div><div><p className="text-2xl sm:text-3xl font-bold text-primary tabular-nums">{value}</p><p className="text-xs text-muted-foreground mt-1">{detail}</p></div></CardContent></Card>)}
    </section>
    <div className="grid lg:grid-cols-2 gap-4 sm:gap-5 items-start">
     <Card className="overflow-hidden">
      <CardHeader className="bg-muted/30 border-b p-4 sm:p-5"><div className="flex items-center gap-3"><div className="rounded-lg bg-primary/10 text-primary p-2.5"><ShoppingCart className="w-5 h-5"/></div><div><CardTitle className="text-base sm:text-lg">{free?'Solicitar unidades sin costo':'Registrar nueva compra'}</CardTitle><p className="text-xs sm:text-sm text-muted-foreground mt-1">{free?'Beneficio gratuito de tu convenio':'Compra al precio de tu convenio'}</p></div></div></CardHeader>
      <CardContent className="p-4 sm:p-5 space-y-5">
       <div className="rounded-lg bg-primary/5 border border-primary/20 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3"><div><p className="text-xs uppercase tracking-wider font-bold text-muted-foreground">Progreso semanal</p><p className="text-2xl font-bold text-primary tabular-nums mt-1">{weeklyRequested} <span className="text-base font-semibold">/ {weeklyMinimum}</span></p><p className="text-xs text-muted-foreground mt-1">Semana del {dateLabel(a.week_start)}</p></div><div className="h-12 w-12 rounded-full border-4 border-primary/20 border-t-primary flex items-center justify-center shrink-0"><span className="text-xs font-bold text-primary">{progress}%</span></div></div>
        <div className="h-2 bg-primary/15 rounded-full overflow-hidden" role="progressbar" aria-label="Compra mínima semanal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><div className="h-full bg-primary rounded-full transition-all" style={{width:progress+'%'}}/></div>
        <p className="text-xs text-muted-foreground">{weeklyConfirmed} aprobadas · {weeklyRequested-weeklyConfirmed} por verificar</p><p className="text-sm flex items-start gap-2">{weeklyRequested>=weeklyMinimum?<CheckCircle2 className="w-4 h-4 text-primary mt-0.5 shrink-0"/>:<Info className="w-4 h-4 text-primary mt-0.5 shrink-0"/>}{free?'Solicita las unidades que necesites sin costo.':weeklyRequested>=weeklyMinimum?'Puedes comprar más unidades al precio pactado.':'Completa tu mínimo semanal para comprar cantidades adicionales.'}</p>
       </div>
       {!a.valid?<div className="rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground flex items-start gap-2"><Info className="w-4 h-4 shrink-0 mt-0.5"/>No se admiten nuevas compras fuera de la vigencia.</div>:<>
        <div className="space-y-2"><Label htmlFor="purchase-qty">Cantidad a {free?"solicitar":"comprar"} ({maquilaUnit(a.product,2)})</Label><Input id="purchase-qty" type="number" min={free?1:minimumPurchase} max={100000} step={1} value={purchaseQty===''?String(minimumPurchase):purchaseQty} disabled={busy} onChange={e=>{setPurchaseQty(e.target.value);purchaseId.current='';}}/><p className="text-xs text-muted-foreground">{money(a.unit_price)} por {maquilaUnit(a.product)} · Mínimo de esta solicitud: {free?1:minimumPurchase}</p></div>
        <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 flex items-center justify-between gap-3"><div><p className="text-xs uppercase font-bold tracking-wider text-muted-foreground">Total a pagar</p><p className="text-xs text-muted-foreground mt-1">Según la cantidad seleccionada</p></div><p className="text-2xl sm:text-3xl font-bold text-primary tabular-nums">{quantityValid?money(quantity*a.unit_price):'—'}</p></div>
        {free?<div className="space-y-3"><div className="rounded-lg bg-primary/5 border border-primary/20 p-3 text-sm flex gap-2"><CheckCircle2 className="w-5 h-5 text-primary shrink-0"/> Convenio gratuito. No necesitas realizar un depósito ni adjuntar voucher.</div><Button className="w-full h-11" disabled={busy||!quantityValid} onClick={()=>void submit()}><Package/> Habilitar unidades sin costo</Button></div>:<>        <div className="rounded-lg border p-3 sm:p-4 space-y-3">
         <div className="flex items-center gap-2"><Wallet className="w-5 h-5 text-primary"/><div><p className="font-semibold text-sm">Interbank · Cuenta de ventas</p><p className="text-xs text-muted-foreground">Industrias Nacionales Santa María S.A.C. · RUC 20609349914</p></div></div>
         <div className="bg-white rounded-lg border p-2"><BankQR/></div>
         <div className="space-y-2"><div className="flex justify-between items-center gap-2 rounded-md bg-muted/40 px-3 py-1"><span className="text-sm min-w-0"><span className="block text-xs text-muted-foreground">Cuenta</span><strong className="break-all">523-3004107540</strong></span><Button size="icon" variant="ghost" aria-label="Copiar cuenta" onClick={()=>void copy('5233004107540')}><Copy/></Button></div><div className="flex justify-between items-center gap-2 rounded-md bg-muted/40 px-3 py-1"><span className="text-sm min-w-0"><span className="block text-xs text-muted-foreground">CCI</span><strong className="break-all">003-523-003004107540-86</strong></span><Button size="icon" variant="ghost" aria-label="Copiar CCI" onClick={()=>void copy('00352300300410754086')}><Copy/></Button></div></div>
        </div>
        <form className="space-y-4" onSubmit={e=>{e.preventDefault();void submit();}}>
         <div className="space-y-2"><Label htmlFor="payment-ref">Número de operación</Label><Input id="payment-ref" required maxLength={100} value={ref} onChange={e=>{setRef(e.target.value);purchaseId.current='';}} placeholder="Número indicado en tu voucher"/></div>
         <div className="space-y-2"><Label htmlFor="payment-file">Voucher de pago</Label><div className="border border-dashed rounded-lg p-3 bg-muted/20"><div className="flex items-center gap-2 mb-2 text-sm font-medium"><Upload className="w-4 h-4 text-primary"/> Adjunta tu comprobante</div><Input id="payment-file" key={revision} required type="file" accept="application/pdf,image/jpeg,image/png" onChange={e=>{setFile(e.target.files?.[0]||null);purchaseId.current='';}} className="h-auto py-2 text-xs"/><p className="text-xs text-muted-foreground mt-2">PDF, JPG o PNG · máximo 5 MB</p></div></div>
         <Button disabled={busy||!quantityValid||!file} className="w-full h-11">{busy?<Loader2 className="animate-spin"/>:<Upload/>} Subir voucher y habilitar pedido</Button>
        </form></>}
       </>}
       <div className="flex items-start gap-2 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground"><ShieldCheck className="w-4 h-4 text-primary shrink-0"/>{free?'Solicita las unidades y programa tu entrega sin pago.':'Al enviar tu voucher podrás solicitar entregas inmediatamente. El pago queda pendiente de verificación.'}</div>
      </CardContent>
     </Card>
     <div className="space-y-4 sm:space-y-5">
      <Card className="overflow-hidden">
       <CardHeader className="bg-muted/30 border-b p-4 sm:p-5"><div className="flex items-center gap-3"><div className="rounded-lg bg-primary/10 text-primary p-2.5"><Calendar className="w-5 h-5"/></div><div><CardTitle className="text-base sm:text-lg">Solicitar entrega de producto</CardTitle><p className="text-xs sm:text-sm text-muted-foreground mt-1">Elige cantidad, fecha y hora</p></div></div></CardHeader>
       <CardContent className="p-4 sm:p-5 space-y-4">
        <div className="rounded-lg bg-primary/5 border border-primary/20 p-4 flex justify-between items-center gap-3"><div><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Saldo para programar</p><p className="text-3xl font-bold text-primary mt-1 tabular-nums">{totals.available} <span className="text-sm font-medium">{packages.some((p:any)=>p.product&&p.product!==a.product)?maquilaUnit(null,totals.available):maquilaUnit(a.product,totals.available)}</span></p></div><div className="bg-primary/10 text-primary rounded-xl p-3"><Package className="w-6 h-6"/></div></div>
        {!available.length?<div className="py-9 px-3 flex flex-col items-center text-center gap-2 border rounded-lg bg-card"><Truck className="w-10 h-10 text-muted-foreground/50"/><p className="font-semibold text-sm">No hay unidades disponibles para programar</p><p className="text-xs text-muted-foreground max-w-xs">Puedes registrar una nueva compra o consultar tus entregas pendientes.</p></div>:<form className="space-y-4" onSubmit={e=>{e.preventDefault();void schedule();}}>
         <div className="space-y-2"><Label htmlFor="delivery-package">Paquete disponible</Label><select id="delivery-package" required className="w-full bg-background border rounded-md p-2.5 text-sm" value={packageId} onChange={e=>{setPackageId(e.target.value);deliveryId.current='';}}><option value="">Seleccionar paquete</option>{available.map((p:any)=><option key={p.purchase_id} value={p.purchase_id}>{p.product||a.product} · {localStamp(p.created_at)} · {p.available_units} {maquilaUnit(p.product||a.product,p.available_units)} disponibles{p.payment_status==='pending'?' · Voucher por verificar':''}</option>)}</select></div>
         <div className="space-y-2"><Label htmlFor="delivery-units">Cantidad a entregar ({maquilaUnit(selected?.product||a.product,2)})</Label><Input id="delivery-units" type="number" min={1} max={selected?.available_units||1} required value={units} onChange={e=>{setUnits(e.target.value);deliveryId.current='';}}/></div>
         <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div className="space-y-2"><Label htmlFor="delivery-day">Fecha solicitada</Label><Input id="delivery-day" type="date" min={limaDay()} value={day} required onChange={e=>{setDay(e.target.value);deliveryId.current='';}}/></div><div className="space-y-2"><Label htmlFor="delivery-hour">Hora solicitada (Perú)</Label><Input id="delivery-hour" type="time" required value={hour} onChange={e=>{setHour(e.target.value);deliveryId.current='';}}/></div></div>
         <Button disabled={busy||!selected} className="w-full h-11">{busy?<Loader2 className="animate-spin"/>:<Calendar/>} Programar entrega</Button>
        </form>}
        <div className="rounded-lg bg-muted/40 p-3 flex items-start gap-2 text-xs text-muted-foreground"><Info className="w-4 h-4 text-primary shrink-0"/>{free?'La fecha y hora se coordinan con administración. No se requiere aprobación de pago para este convenio.':'La fecha y hora se coordinan con administración. Puedes pedir antes de validar el voucher; el despacho requiere su aprobación.'}</div>
       </CardContent>
      </Card>
      <Card className="overflow-hidden">
       <CardHeader className="bg-muted/30 border-b p-4 sm:p-5"><div className="flex items-center gap-3"><div className="bg-primary/10 text-primary rounded-lg p-2.5"><Truck className="w-5 h-5"/></div><div><CardTitle className="text-base sm:text-lg">Historial de entregas</CardTitle><p className="text-xs text-muted-foreground mt-1">Seguimiento de tus solicitudes</p></div></div></CardHeader>
       <CardContent className="p-4 sm:p-5 space-y-3">
        {deliveries.length?deliveries.map((p:any)=><div className="rounded-lg border p-3 space-y-2" key={p.id}><div className="flex justify-between items-start flex-wrap gap-2"><div><strong className="text-sm">{p.units} {maquilaUnit(p.product||a.product,p.units)} · {p.product||a.product}</strong><p className="text-xs text-muted-foreground mt-1">{p.tracking_code||'Solicitud registrada'}</p></div><Badge variant="outline" className={badgeStyle(p.status)}>{labels[p.status]||p.status}</Badge></div><div className="bg-muted/30 p-2.5 rounded-md space-y-1.5 text-xs"><p className="flex gap-2 items-center"><Calendar className="w-3.5 h-3.5 text-primary shrink-0"/>Entrega: {dateLabel(p.delivery_date)} {p.requested_time?.slice(0,5)||''}</p><p className="flex gap-2 items-center text-muted-foreground"><Clock className="w-3.5 h-3.5 shrink-0"/>Pedido registrado: {localStamp(p.created_at)}</p>{p.payment_status==='pending'&&<p className="font-medium text-muted-foreground">Voucher pendiente de revisión</p>}{p.delivered_at&&<p>Entregado: {localStamp(p.delivered_at)}</p>}</div></div>):<div className="py-8 flex flex-col items-center gap-2 text-center"><Truck className="w-9 h-9 text-muted-foreground/40"/><p className="text-sm text-muted-foreground">Sin entregas registradas.</p></div>}
       </CardContent>
      </Card>
     </div>
    </div>
    <Card className="overflow-hidden">
     <CardHeader className="bg-muted/30 border-b p-4 sm:p-5"><div className="flex items-center gap-3"><div className="bg-primary/10 text-primary rounded-lg p-2.5"><Receipt className="w-5 h-5"/></div><div><CardTitle className="text-base sm:text-lg">Historial de pagos</CardTitle><p className="text-xs text-muted-foreground mt-1">Compras, estado de vouchers y comprobantes electrónicos</p></div></div></CardHeader>
     <CardContent className="p-4 sm:p-5"><div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {purchases.length?purchases.map((p:any)=><div className="border rounded-lg p-4 space-y-2" key={p.id}><div className="flex justify-between flex-wrap gap-2"><div><strong className="text-sm">{p.units} {maquilaUnit(p.product||a.product,p.units)} · {p.product||a.product}</strong><p className="text-xl font-bold text-primary mt-1">{money(p.amount)}</p><p className="text-xs text-muted-foreground mt-1">Semana {dateLabel(p.week_start)} · {localStamp(p.submitted_at)}</p></div><Badge variant="outline" className={'self-start '+badgeStyle(p.status)}>{Number(p.amount)===0?'Sin costo':p.status==='pending'?'Voucher por verificar':labels[p.status]||p.status}</Badge></div>{p.review_note&&<p className="text-xs text-muted-foreground rounded-md bg-muted/30 p-2">{p.review_note}</p>}{invoiceDetails(p)}</div>):<div className="py-8 lg:col-span-2 flex flex-col items-center gap-2 text-center"><Receipt className="w-9 h-9 text-muted-foreground/40"/><p className="text-sm text-muted-foreground">Sin compras registradas.</p></div>}
     </div></CardContent>
    </Card>
   </>}
   <footer className="pt-2 pb-3 border-t text-center text-xs text-muted-foreground">Industrias Nacionales Santa María S.A.C. · Portal de Maquila y Prepagos</footer>
  </div>
 </main>);
}
