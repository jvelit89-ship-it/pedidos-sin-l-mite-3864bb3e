import { useEffect, useState } from 'react';
import { OrderReceiptButton } from '@/components/OrderReceiptButton';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ArrowLeft, Calendar, ChevronLeft, ChevronRight, Clock, Package, RefreshCw, TrendingUp, Truck, User, MapPin } from 'lucide-react';

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<any>;
export type RestrictedOrder = {id: string; tracking_code: string|null; created_at: string; delivery_date: string|null; total: number; status: string};
type Detail = RestrictedOrder & {delivered_at: string|null; customer_name: string; delivery_address: string|null; vendedor_name: string|null; repartidor_name: string|null; notes: string|null; items: {product_name: string; quantity: number; unit_price: number; total: number}[]};
type CommissionLine = {order_id: string; source_type: 'order'|'prepaid'; order_date: string; customer_name: string; product_name: string; quantity: number; commissionable_quantity: number; total_commission: number};
type Summary = {total_units: number; period1_units: number; period1_commission: number; period2_units: number; period2_commission: number; total_commission: number; pending_units: number; pending_commission: number; details: CommissionLine[]; pending_details: CommissionLine[]; daily: {date: string; units: number; commission: number}[]};
export type RestrictedPayment = {period_start: string; period_end: string; total_amount: number; status: string};
const fmt = (n:number) => Number(n || 0).toLocaleString('es-PE',{style:'currency',currency:'PEN'});
const number = (n:number) => Number(n || 0).toLocaleString('es-PE');
const localDate = (date:string) => new Date(date.length===10?date+'T12:00:00-05:00':date);
const longDate = (date:string) => localDate(date).toLocaleDateString('es-PE',{day:'numeric',month:'long',year:'numeric',timeZone:'America/Lima'});
const dateTime = (date:string) => localDate(date).toLocaleString('es-PE',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Lima'});
const dayKey = (date:string) => {const parts=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Lima'}).formatToParts(localDate(date));return ['year','month','day'].map(key=>parts.find(p=>p.type===key)?.value).join('-');};
const statuses: Record<string,{label:string;color:string}> = {
  recibido:{label:'Recibido',color:'bg-amber-100 text-amber-800'},
  pending:{label:'Pendiente',color:'bg-amber-100 text-amber-800'},
  preparation:{label:'En preparación',color:'bg-sky-100 text-sky-800'},
  ready:{label:'Listo',color:'bg-blue-100 text-blue-800'},
  delivery:{label:'En reparto',color:'bg-indigo-100 text-indigo-800'},
  delivered:{label:'Entregado',color:'bg-green-100 text-green-800'},
  cancelled:{label:'Cancelado',color:'bg-red-100 text-red-800'}
};
function Status({status}:{status:string}) {
  const s=statuses[status]||{label:status,color:'bg-muted text-muted-foreground'};
  return <span className={'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium '+s.color}><Clock className="h-3.5 w-3.5"/>{s.label}</span>;
}
export function RestrictedOrderRow({order,onOpen}:{order:RestrictedOrder;onOpen:(id:string)=>void}) {
  const code=order.tracking_code||order.id.slice(0,8);
  return <button type="button" onClick={()=>onOpen(order.id)} aria-label={'Ver pedido '+code} className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-2 sm:gap-4 rounded-md border-b px-2 py-3 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
    <div className="min-w-0"><p className="font-medium break-all">{code}</p><p className="text-xs text-muted-foreground">{order.delivery_date||'Fecha por coordinar'}</p></div>
    <Status status={order.status}/><span className="font-medium whitespace-nowrap">{fmt(order.total)}</span><ChevronRight className="h-4 w-4 text-muted-foreground"/>
  </button>;
}
export function RestrictedOrderDetail({id,rpc,onBack}:{id:string;rpc:Rpc;onBack:()=>void}) {
  const [detail,setDetail]=useState<Detail|null>(null);
  const [loading,setLoading]=useState(true);
  const [failed,setFailed]=useState(false);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;
    setLoading(true);setFailed(false);setDetail(null);
    rpc('restricted_seller_order_detail',{p_order:id}).then(data=>{
      if(!active)return;
      if(data?.id!==id||!Array.isArray(data.items)){setFailed(true);return;}
      setDetail(data);
    }).catch(()=>{if(active)setFailed(true);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[id,rpc,refresh]);
  return <div className="p-4 md:p-6 max-w-3xl mx-auto space-y-4">
    <header className="flex items-center gap-2"><Button aria-label="Volver al listado" variant="ghost" size="icon" onClick={onBack}><ArrowLeft className="h-5 w-5"/></Button><h1 className="text-2xl font-bold flex-1">Pedido #{id.slice(0,8)}</h1><Button variant="outline" size="icon" aria-label="Actualizar estado del pedido" disabled={loading} onClick={()=>setRefresh(v=>v+1)}><RefreshCw className={'h-4 w-4 '+(loading?'animate-spin':'')}/></Button></header>
    {loading&&<p role="status" className="text-muted-foreground">Cargando pedido...</p>}
    {failed&&<p role="alert" className="text-destructive">Pedido no disponible. Verifica tu acceso o intenta actualizar.</p>}
    {detail&&<>
      <Card><CardContent className="p-5 space-y-3"><p className="text-sm text-muted-foreground">{dateTime(detail.created_at)}</p><div className="flex flex-wrap items-center gap-3 justify-between"><Status status={detail.status}/>{detail.tracking_code&&<span className="text-sm text-muted-foreground">Código: {detail.tracking_code}</span>}</div></CardContent></Card>
      <Card><CardContent className="p-5 space-y-3"><h2 className="font-semibold flex items-center gap-2"><User className="h-4 w-4"/>Cliente</h2><p className="font-medium">{detail.customer_name}</p>{detail.delivery_address?<p className="text-sm text-muted-foreground flex items-start gap-2"><MapPin className="h-4 w-4 shrink-0"/>{detail.delivery_address}</p>:<p className="text-sm text-muted-foreground">Dirección reservada por privacidad.</p>}{detail.delivery_date&&<p className="text-sm text-muted-foreground flex items-center gap-2"><Calendar className="h-4 w-4"/>Entrega: {longDate(detail.delivery_date)}</p>}</CardContent></Card>
      <Card><CardContent className="p-5 space-y-3"><h2 className="font-semibold flex items-center gap-2"><Package className="h-4 w-4"/>Productos ({detail.items.length})</h2>{detail.items.map((item,i)=><div key={i} className="flex justify-between gap-3 border-b py-3"><div><p className="font-medium">{item.product_name}</p><p className="text-sm text-muted-foreground">{number(item.quantity)} × {fmt(item.unit_price)}</p></div><span className="font-medium whitespace-nowrap">{fmt(item.total)}</span></div>)}<div className="flex items-center justify-between pt-2"><span className="font-semibold">Total</span><span className="text-2xl font-bold text-primary">{fmt(detail.total)}</span></div></CardContent></Card>
      <Card><CardContent className="p-5 space-y-3"><h2 className="font-semibold flex items-center gap-2"><Truck className="h-4 w-4"/>Asignación</h2><div className="flex justify-between gap-3"><span className="text-sm text-muted-foreground">Vendedor</span><span className="font-medium text-right">{detail.vendedor_name||'No asignado'}</span></div><div className="flex justify-between gap-3"><span className="text-sm text-muted-foreground">Repartidor</span><span className="font-medium text-right">{detail.repartidor_name||'No asignado'}</span></div>{detail.delivered_at&&<div className="flex justify-between gap-3"><span className="text-sm text-muted-foreground">Entregado</span><span className="text-right">{dateTime(detail.delivered_at)}</span></div>}</CardContent></Card>
      {detail.notes&&<Card><CardContent className="p-5 space-y-2"><h2 className="font-semibold">Notas</h2><p className="whitespace-pre-wrap break-words text-muted-foreground">{detail.notes}</p></CardContent></Card>}
      <OrderReceiptButton key={detail.id} order={detail}/>
    </>}
  </div>;
}
const todayMonth = () => {const [year,month]=dayKey(new Date().toISOString()).split('-').map(Number);return {year,month};};
function monthRange(year:number,month:number) {
  const prefix=year+'-'+String(month).padStart(2,'0');
  const last=new Date(Date.UTC(year,month,0)).getUTCDate();
  return {start:prefix+'-01',end:prefix+'-'+last,last};
}
function CommissionTable({lines,onOpen,pending=false}:{lines:CommissionLine[];onOpen:(id:string)=>void;pending?:boolean}) {
  return <div className="overflow-x-auto rounded-lg border"><table className="w-full text-sm text-left"><thead className="text-muted-foreground"><tr>{['Fecha','Cliente','Producto','Cant.','Uds. con comisión','Comisión'].map((h,i)=><th key={h} scope="col" className={'p-3 font-medium whitespace-nowrap '+(i>=3?'text-right':'')}>{h}</th>)}</tr></thead><tbody>{lines.length?lines.map((d,i)=><tr key={d.source_type+d.order_id+i} className={'border-t '+(d.source_type==='order'?'cursor-pointer hover:bg-muted/50':'')} onClick={d.source_type==='order'?()=>onOpen(d.order_id):undefined}><td className="p-3 whitespace-nowrap">{dateTime(d.order_date)}</td><td className="p-3 font-medium min-w-32">{d.source_type==='order'?<button type="button" className="text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label={'Ver pedido de '+d.customer_name} onClick={e=>{e.stopPropagation();onOpen(d.order_id);}}>{d.customer_name}</button>:<span>{d.customer_name}</span>}</td><td className="p-3 min-w-40">{d.product_name}</td><td className="p-3 text-right">{number(d.quantity)}</td><td className="p-3 text-right">{number(d.commissionable_quantity)}</td><td className={'p-3 text-right font-semibold whitespace-nowrap '+(pending?'text-amber-600':'text-green-600')}>{fmt(d.total_commission)}</td></tr>):<tr><td colSpan={6} className="p-6 text-center text-muted-foreground">No hay comisiones en este periodo.</td></tr>}</tbody></table></div>;
}
export function RestrictedCommissions({rpc,onOpen,payments,refreshKey=0,period,onPeriodChange,mode,onModeChange,detailTab,onDetailTabChange}:{rpc:Rpc;onOpen:(id:string)=>void;payments:RestrictedPayment[];refreshKey?:number;period:{year:number;month:number};onPeriodChange:(period:{year:number;month:number})=>void;mode:'monthly'|'daily';onModeChange:(mode:'monthly'|'daily')=>void;detailTab:'delivered'|'pending';onDetailTabChange:(tab:'delivered'|'pending')=>void}) {
  const {year,month}=period;
  const {start,end,last}=monthRange(year,month);
  const dateLabel=new Date(Date.UTC(year,month-1,15)).toLocaleDateString('es-PE',{month:'long',year:'numeric',timeZone:'America/Lima'});
  const [summary,setSummary]=useState<Summary|null>(null);
  const [loading,setLoading]=useState(true);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;setLoading(true);setSummary(null);setFailed(false);
    rpc('restricted_seller_commissions',{p_start:start,p_end:end}).then(data=>{
      if(!active)return;
      if(!Array.isArray(data?.details)||!Array.isArray(data?.pending_details)||!Array.isArray(data?.daily)){setFailed(true);return;}
      setSummary(data);
    }).catch(()=>{if(active)setFailed(true);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[rpc,start,end,refreshKey]);
  const shift=(delta:number)=>{const d=new Date(Date.UTC(year,month-1+delta,1));onPeriodChange({year:d.getUTCFullYear(),month:d.getUTCMonth()+1});};
  const cur=todayMonth();
  const cards=summary?[{label:'Unidades vendidas',value:number(summary.total_units),Icon:Package,color:''},{label:'Periodo 1 (1-15)',value:fmt(summary.period1_commission),extra:number(summary.period1_units)+' unidades',color:'text-green-600',Icon:Calendar},{label:'Periodo 2 (16-'+last+')',value:fmt(summary.period2_commission),extra:number(summary.period2_units)+' unidades',color:'text-green-600',Icon:Calendar},{label:'Total ganado',value:fmt(summary.total_commission),color:'text-primary',Icon:TrendingUp,card:'bg-primary/5 border-primary/20'},{label:'Comisiones pendientes',value:fmt(summary.pending_commission),extra:number(summary.pending_units)+' unidades en camino',color:'text-amber-700',Icon:Truck,card:'bg-amber-50 border-amber-200 dark:bg-amber-950/20'}]:[];
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-end gap-2"><Button size="sm" variant={mode==='monthly'?'default':'outline'} onClick={()=>onModeChange('monthly')}>Mensual</Button><Button size="sm" variant={mode==='daily'?'default':'outline'} onClick={()=>onModeChange('daily')}>Diario</Button></div>
    <Card><CardContent className="p-4 flex items-center justify-center gap-3"><Button aria-label="Mes anterior" variant="outline" size="icon" onClick={()=>shift(-1)}><ChevronLeft className="h-4 w-4"/></Button><h2 className="text-lg font-semibold capitalize text-center">{dateLabel}</h2><Button aria-label="Mes siguiente" variant="outline" size="icon" disabled={year>cur.year||(year===cur.year&&month>=cur.month)} onClick={()=>shift(1)}><ChevronRight className="h-4 w-4"/></Button></CardContent></Card>
    {loading&&<p role="status" className="text-muted-foreground">Cargando comisiones...</p>}
    {failed&&<p role="alert" className="text-destructive">No se pudieron cargar tus comisiones. Pulsa Actualizar para volver a intentar.</p>}
    {summary&&<>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{cards.map(({label,value,extra,color,Icon,card})=><Card key={label} className={card}><CardContent className="p-5 space-y-2"><p className="flex justify-between items-center gap-2 text-sm font-medium">{label}<Icon className="w-4 h-4 text-muted-foreground"/></p><p className={'text-2xl font-bold '+color}>{value}</p>{extra&&<p className="text-xs text-muted-foreground">{extra}</p>}</CardContent></Card>)}</div>
      <Card><CardContent className="p-4 md:p-6 space-y-4"><h2 className="text-lg font-semibold">Detalle de Comisiones</h2>
        {mode==='monthly'?<><div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"><Button variant={detailTab==='delivered'?'secondary':'ghost'} onClick={()=>onDetailTabChange('delivered')}>Entregadas</Button><Button variant={detailTab==='pending'?'secondary':'ghost'} onClick={()=>onDetailTabChange('pending')}>Pendientes ({summary.pending_details.length})</Button></div><CommissionTable lines={detailTab==='delivered'?summary.details:summary.pending_details} onOpen={onOpen} pending={detailTab==='pending'}/></>:summary.daily.length?summary.daily.map(d=><section key={d.date} className="space-y-2"><div className="flex flex-wrap justify-between items-center gap-2"><h3 className="font-medium">{longDate(d.date)}</h3><p className="text-sm font-semibold">{number(d.units)} unidades · {fmt(d.commission)}</p></div><CommissionTable lines={summary.details.filter(line=>dayKey(line.order_date)===d.date)} onOpen={onOpen}/></section>):<p className="text-sm text-muted-foreground">No hay ventas entregadas en este mes.</p>}
      </CardContent></Card>
    </>}
    <Card><CardContent className="p-4 md:p-6 space-y-3"><h2 className="font-semibold">Mis liquidaciones registradas</h2>{payments.length?payments.map((p,i)=><div key={i} className="flex flex-wrap justify-between border-b py-2 gap-2 text-sm"><span>{p.period_start} — {p.period_end}</span><span>{fmt(p.total_amount)}</span><span>{p.status==='paid'?'Pagado':p.status==='pending'?'Pendiente':p.status}</span></div>):<p className="text-sm text-muted-foreground">Sin pagos registrados.</p>}</CardContent></Card>
  </div>;
}
export { todayMonth };
