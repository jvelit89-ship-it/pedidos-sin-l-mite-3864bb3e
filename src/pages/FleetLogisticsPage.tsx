import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { MapContainer, TileLayer, Polyline, CircleMarker, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Truck, Route, Gauge, Clock, AlertTriangle, Download, RefreshCw, MapPin } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FleetDocumentsPanel } from '@/components/FleetDocumentsPanel';
import { FleetCitvPanel } from '@/components/FleetCitvPanel';
import { FleetSoatPanel } from '@/components/FleetSoatPanel';
import { DeliveryGeostatistics } from '@/components/dashboard/DeliveryGeostatistics';
import { toast } from 'sonner';

type Point = {lat:number;lng:number;time:string|null;speed:number|null};
type Stop = {start:string|null;end:string|null;seconds:number;lat:number|null;lng:number|null};
type Vehicle = {id:number;plate:string;available?:boolean;error?:string;groups?:number;distance?:string|null;topSpeed?:string|null;moving?:string|null;stopped?:string|null;engine?:string|null;firstMove?:string|null;lastMove?:string|null;stops?:Stop[];tracks?:Point[][];points?:Point[]};
type Device = {id:number;plate:string;state:string|null;lastReport:string|null;speed:number|null};
type Delivery = {id:string;customer_name:string;repartidor_id:string|null;repartidor_name:string|null;delivered_at:string|null;delivery_latitude:number|null;delivery_longitude:number|null;total:number;is_factory_direct:boolean|null};
const today=()=>new Date(Date.now()-5*3600000).toISOString().slice(0,10);
const shift=(d:string,n:number)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
const time=(d:string|null|undefined)=>d?.slice(11,16)||'—';
const localTime=(d:string|null)=>d?new Date(d).toLocaleTimeString('es-PE',{timeZone:'America/Lima',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
const gpsTime=(s:string|null)=>s?Date.parse(s.replace(' ','T')+'-05:00'):NaN;
const distance=(s:string|null|undefined)=>s?Number.parseFloat(s.replace(',','.')):NaN;
const money=(n:number)=>n.toLocaleString('es-PE',{style:'currency',currency:'PEN'});
const driverAssignments=[
  {id:'3b50bf22-4033-4066-9819-40bc740c9795',name:'Henry Palomino',plate:'CNL-773',from:'2026-12-07'},
  {id:'d5e5f622-ad57-4143-8fa0-e6e885028d07',name:'Jose Vidal',plate:'AVT-856',from:'2026-12-07'},
];
const normalize=(s:string|null|undefined)=>(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const plateKey=(s:string)=>normalize(s).replace(/[^a-z0-9]/g,'');
const deliveryDay=(d:Delivery)=>d.delivered_at?new Date(Date.parse(d.delivered_at)-5*3600000).toISOString().slice(0,10):'';
const isPickup=(d:Delivery)=>d.is_factory_direct===true||d.repartidor_id==='248b2bb1-f7e1-47e1-97a6-6e52bf98d65c'||normalize(d.repartidor_name)==='recojo en planta';
const driverAssignment=(d:Delivery)=>driverAssignments.find(a=>deliveryDay(d)>=a.from&&(d.repartidor_id===a.id||(!d.repartidor_id&&normalize(d.repartidor_name)===normalize(a.name))));
const salesCents=(rows:Delivery[])=>rows.reduce((n,o)=>n+Math.round(Number(o.total||0)*100),0);
const color=(id:number)=>`hsl(${Math.round((id*137.508)%360)}, 70%, 43%)`;
const coords=(d:Delivery)=>d.delivery_latitude!=null&&d.delivery_longitude!=null&&Number.isFinite(Number(d.delivery_latitude))&&Number.isFinite(Number(d.delivery_longitude))&&Math.abs(Number(d.delivery_latitude))<=90&&Math.abs(Number(d.delivery_longitude))<=180&&!(Number(d.delivery_latitude)===0&&Number(d.delivery_longitude)===0);
function Fit({positions}:{positions:[number,number][]}) {
  const map=useMap();
  useEffect(()=>{if(positions.length){map.invalidateSize();map.fitBounds(L.latLngBounds(positions),{padding:[24,24],maxZoom:16});}},[map,positions]);
  return null;
}
function Metric({label,value,note}:{label:string;value:string|number;note?:string}) {
  const Icon=/[Kk]ilometraje|[Dd]istancia|[Vv]entas \/ km/.test(label)?Route:/[Vv]elocidad/.test(label)?Gauge:/[Pp]arada|[Dd]etenido|[Hh]oras|[Mm]ovimiento/.test(label)?Clock:/[Pp]edido/.test(label)?Truck:Gauge;
  return <div className="min-w-0 rounded-lg border bg-card shadow-sm p-3 sm:p-4 space-y-2"><div className="flex justify-between gap-2 items-start"><p className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-muted-foreground leading-relaxed">{label}</p><div className="bg-primary/10 text-primary rounded-lg p-2 shrink-0"><Icon className="w-4 h-4"/></div></div><p className="text-xl sm:text-2xl font-bold text-primary tabular-nums break-words">{value}</p>{note&&<p className="text-xs text-muted-foreground">{note}</p>}</div>;
}
export default function FleetLogisticsPage(){
  const {user,session}=useAuth();
  const allowed=user?.role==='superadmin'||user?.email?.toLowerCase()==='jvelit89@gmail.com';
  const [from,setFrom]=useState(today),[to,setTo]=useState(today);
  const [plate,setPlate]=useState('all');
  const [version,setVersion]=useState(0);
  const [vehicles,setVehicles]=useState<Vehicle[]>([]);
  const [devices,setDevices]=useState<Device[]>([]);
  const [fleetSignature,setFleetSignature]=useState<string|null>(null);
  const [orders,setOrders]=useState<Delivery[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [ordersError,setOrdersError]=useState('');
  const [loadedRange,setLoadedRange]=useState('');
  const [statusError,setStatusError]=useState(false);
  const [exporting,setExporting]=useState(false);
  const day=from===to;
  const valid=!!from&&!!to&&from<=to&&to<=today()&&Date.parse(to)-Date.parse(from)<=30*86400000;
  const range=from+'/'+to;
  const token=session?.access_token;
  useEffect(()=>{
    if(!allowed||!token)return;
    const ctrl=new AbortController();
    let inFlight=false;
    const refresh=async()=>{
      if(inFlight||ctrl.signal.aborted)return;
      inFlight=true;
      try{
        const r=await fetch('/api/fleet-history?mode=status',{headers:{Authorization:'Bearer '+token},signal:ctrl.signal,cache:'no-store'});
        if(!r.ok)throw Error();
        const d=await r.json();
        if(!Array.isArray(d.devices))throw Error();
        if(ctrl.signal.aborted)return;
        const fleet=d.devices as Device[];
        setDevices(fleet);
        setFleetSignature(JSON.stringify(fleet.map(v=>[v.id,v.plate]).sort((a,b)=>Number(a[0])-Number(b[0]))));
        setPlate(previous=>previous==='all'||fleet.some(v=>String(v.id)===previous)?previous:'all');
        setStatusError(false);
      }catch{
        if(!ctrl.signal.aborted){setStatusError(true);setDevices([]);setFleetSignature(null);}
      }finally{inFlight=false;}
    };
    void refresh();
    const timer=window.setInterval(()=>{void refresh();},30000);
    const focus=()=>{void refresh();};
    window.addEventListener('focus',focus);
    return ()=>{ctrl.abort();window.clearInterval(timer);window.removeEventListener('focus',focus);};
  },[allowed,token,version]);
  useEffect(()=>{
    if(!allowed||!token||!valid||fleetSignature===null)return;
    const ctrl=new AbortController();
    setLoading(true);setError('');setOrdersError('');setVehicles([]);setOrders([]);setLoadedRange('');
    const query=new URLSearchParams({from,to,plate:'all'});
    const gps=fetch('/api/fleet-history?'+query,{headers:{Authorization:'Bearer '+token},signal:ctrl.signal,cache:'no-store'})
      .then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||'Error GPS');return d.vehicles as Vehicle[]});
    const deliveries=(async()=>{
      if(!user?.companyId)throw Error('No hay empresa activa. Selecciona INSANMA para consultar sus pedidos.');
      const start=new Date(from+'T00:00:00-05:00').toISOString(),end=new Date(shift(to,1)+'T00:00:00-05:00').toISOString();
      const result:Delivery[]=[];let cursor:string|undefined;
      while(true){
        let q=supabase.from('orders').select('id, customer_name, repartidor_id, repartidor_name, delivered_at, delivery_latitude, delivery_longitude, total, is_factory_direct').eq('company_id',user.companyId).eq('status','delivered').gte('delivered_at',start).lt('delivered_at',end).order('id').limit(500);
        if(cursor)q=q.gt('id',cursor);
        const {data,error}=await q.abortSignal(ctrl.signal);
        if(error)throw error;if(!data?.length)break;
        result.push(...data);cursor=data[data.length-1].id;
      }
      return result.sort((a,b)=>(a.delivered_at||'').localeCompare(b.delivered_at||''));
    })();
    Promise.allSettled([gps,deliveries]).then(([g,o])=>{
      if(ctrl.signal.aborted)return;
      if(g.status==='fulfilled')setVehicles(g.value);else setError(g.reason?.message||'No se pudo consultar GPS');
      if(o.status==='fulfilled')setOrders(o.value);else setOrdersError(o.reason?.message||'No se pudieron consultar los pedidos');
      setLoadedRange(range);setLoading(false);
    });
    return ()=>ctrl.abort();
  },[allowed,token,valid,range,from,to,user?.companyId,version,fleetSignature]);
  const activeVehicles=useMemo<Vehicle[]>(()=>devices.map(d=>({...vehicles.find(v=>v.id===d.id),id:d.id,plate:d.plate})),[vehicles,devices]);
  const selected=activeVehicles.filter(v=>plate==='all'||String(v.id)===plate);
  const available=selected.filter(v=>v.available&&!v.error);
  const km=available.reduce((sum,v)=>sum+(Number.isFinite(distance(v.distance))?distance(v.distance):0),0);
  const incomplete=selected.length===0||selected.some(v=>!v.available||!!v.error||!Number.isFinite(distance(v.distance)));
  const matches=useMemo(()=>{
    return orders.filter(o=>!isPickup(o)).map(o=>{
      const assignment=driverAssignment(o);
      if(assignment){
        const assigned=activeVehicles.filter(v=>plateKey(v.plate)===plateKey(assignment.plate));
        return {order:o,plate:assigned.length===1?assigned[0].plate:null,vehicleId:assigned.length===1?assigned[0].id:null,ambiguous:assigned.length>1,source:assigned.length===1?'Repartidor asignado':'Placa no disponible'};
      }
      const t=Date.parse(o.delivered_at||'');
      const candidates=day&&coords(o)?activeVehicles.filter(v=>v.available&&v.points?.some(p=>Math.abs(gpsTime(p.time)-t)<=300000&&L.latLng(p.lat,p.lng).distanceTo(L.latLng(Number(o.delivery_latitude),Number(o.delivery_longitude)))<=200)):[];
      return {order:o,plate:candidates.length===1?candidates[0].plate:null,vehicleId:candidates.length===1?candidates[0].id:null,ambiguous:candidates.length>1,source:candidates.length===1?'Coincidencia GPS':candidates.length>1?'GPS ambiguo':'Sin asignación'};
    });
  },[day,orders,activeVehicles]);
  const visibleMatches=matches.filter(m=>plate==='all'||String(m.vehicleId)===plate);
  const salesByVehicle=new Map<number,{count:number;cents:number}>();
  for(const m of matches){
    if(m.vehicleId===null)continue;
    const item=salesByVehicle.get(m.vehicleId)||{count:0,cents:0};
    salesByVehicle.set(m.vehicleId,{count:item.count+1,cents:item.cents+Math.round(Number(m.order.total||0)*100)});
  }
  const companySales=salesCents(orders);
  const fleetSales=Array.from(salesByVehicle.values()).reduce((n,v)=>n+v.cents,0);
  const selectedSales=selected.reduce((n,v)=>n+(salesByVehicle.get(v.id)?.cents||0),0);
  const pickupSales=salesCents(orders.filter(isPickup));
  const unattributedSales=salesCents(matches.filter(m=>m.vehicleId===null).map(m=>m.order));
  const canAttribute=!ordersError;
  const saleValue=(cents:number)=>money(cents/100);
  const positions=useMemo(()=>activeVehicles.filter(v=>plate==='all'||String(v.id)===plate).flatMap(v=>(v.tracks||[]).flatMap(track=>track.map(p=>[p.lat,p.lng] as [number,number]))),[activeVehicles,plate]);
  const stops=selected.flatMap(v=>(v.stops||[]).map(s=>({...s,plate:v.plate,id:v.id}))).filter(s=>s.seconds>=20*60).sort((a,b)=>b.seconds-a.seconds);
  const canShow=valid&&fleetSignature!==null&&loadedRange===range&&!loading;
  async function exportReport(){
    if(!canShow||error||!selected.length)return;
    setExporting(true);
    try{
      const ExcelJS=await import('exceljs');const wb=new ExcelJS.Workbook();
      const sh=wb.addWorksheet('Flota GPS');sh.addRow(['Desde',from,'Hasta',to]);sh.addRow(['Placa','Estado historial','Distancia GPS','Máxima','Movimiento','Detenido','Motor','Primer movimiento','Último movimiento']);
      selected.forEach(v=>sh.addRow([v.plate,v.error|| (v.available?'Disponible':'Sin registros'),v.distance,v.topSpeed,v.moving,v.stopped,v.engine,v.firstMove,v.lastMove]));
      const sales=wb.addWorksheet('Ventas por vehículo');sales.addRow(['Concepto','Pedidos atribuidos','Venta (PEN)']);
      selected.forEach(v=>{const m=salesByVehicle.get(v.id);sales.addRow([v.plate,canAttribute?m?.count||0:null,canAttribute?(m?.cents||0)/100:null]);});
      sales.addRow(['Total atribuido a vehículos seleccionados (asignación / GPS)',null,canAttribute?selectedSales/100:null]);
      sales.addRow(['Total atribuido a toda la flota (asignación / GPS)',null,canAttribute?fleetSales/100:null]);
      sales.addRow(['Ventas sin atribuir',null,ordersError?null:unattributedSales/100]);
      sales.addRow(['Recojos en planta',null,ordersError?null:pickupSales/100]);
      sales.addRow(['Total ventas empresa',orders.length,ordersError?null:companySales/100]);
      sales.addRow(['Asignación de repartidores vigente desde 07/12/2026; coincidencia GPS como alternativa en consultas de un día.']);
      const st=wb.addWorksheet('Paradas');st.addRow(['Placa','Inicio (Lima)','Fin (Lima)','Minutos','Latitud','Longitud']);stops.forEach(s=>st.addRow([s.plate,s.start,s.end,Math.round(s.seconds/60),s.lat,s.lng]));
      const os=wb.addWorksheet('Pedidos empresa');os.addRow(['Pedido','Cliente','Repartidor','Fecha UTC','Venta','Recojo planta','Vehículo','Origen de atribución']);orders.forEach(o=>{const m=matches.find(m=>m.order.id===o.id);os.addRow([o.id,o.customer_name,o.repartidor_name,o.delivered_at,Number(o.total),isPickup(o)?'Sí':'No',isPickup(o)?'Recojo en planta':m?.plate||'Sin atribuir',isPickup(o)?'Recojo en planta':m?.source||'Sin asignación']);});
      wb.eachSheet(sheet=>{sheet.getRow(1).font={bold:true};sheet.columns.forEach(c=>c.width=23);});
      const buf=await wb.xlsx.writeBuffer();const u=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=u;a.download='flota-'+from+'-'+to+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
    }catch{toast.error('No se pudo exportar el informe');}finally{setExporting(false);}
  }
  if(!allowed)return <Navigate to="/dashboard" replace/>;
  return <div className="p-4 md:p-6 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-bold text-foreground">Control de flota</h1></div><Button variant="outline" onClick={exportReport} disabled={!canShow||!!error||!selected.length||exporting}><Download className="w-4 h-4 mr-2"/> Excel</Button></div>
    <Card className="overflow-hidden"><CardHeader className="bg-primary/5 border-b border-primary/20 p-4"><CardTitle className="flex items-center gap-2 text-base"><Clock className="w-5 h-5 text-primary"/> Período y vehículo</CardTitle><p className="text-xs text-muted-foreground">Consulta el historial de tu flota autorizada.</p></CardHeader><CardContent className="p-4 flex flex-wrap gap-3 items-end">
      <div><label className="text-xs font-medium" htmlFor="fleet-from">Desde</label><Input id="fleet-from" type="date" max={today()} value={from} onChange={e=>setFrom(e.target.value)}/></div>
      <div><label className="text-xs font-medium" htmlFor="fleet-to">Hasta</label><Input id="fleet-to" type="date" max={today()} value={to} onChange={e=>setTo(e.target.value)}/></div>
      <div><label htmlFor="fleet-plate" className="text-xs font-medium">Vehículo</label><select id="fleet-plate" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={plate} onChange={e=>setPlate(e.target.value)}><option value="all">Toda la flota ({devices.length})</option>{devices.map(d=><option key={d.id} value={String(d.id)}>{d.plate}{devices.filter(x=>x.plate===d.plate).length>1?' · ID '+d.id:''}</option>)}</select></div>
      <Button variant="outline" onClick={()=>{setFrom(today());setTo(today());}}>Hoy</Button><Button variant="outline" onClick={()=>{setFrom(shift(today(),-1));setTo(shift(today(),-1));}}>Ayer</Button><Button variant="outline" onClick={()=>{setFrom(shift(today(),-6));setTo(today());}}>7 días</Button><Button variant="outline" onClick={()=>{setFrom(today().slice(0,7)+'-01');setTo(today());}}>Este mes</Button><Button variant="outline" onClick={()=>setVersion(v=>v+1)}><RefreshCw className={'w-4 h-4 mr-2 '+(loading?'animate-spin':'')}/>Actualizar</Button>
      <p className="text-xs text-muted-foreground w-full">Hora de Perú · Hasta 31 días por consulta. Selecciona un solo día para visualizar recorridos GPS. Las asignaciones de repartidores permiten sumar ventas por período.</p>
      {!valid&&<p className="text-sm text-destructive w-full">Intervalo inválido: selecciona hasta 31 días sin fechas futuras.</p>}
    </CardContent></Card>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><p className="font-semibold flex items-center gap-2"><Truck className="w-5 h-5 text-primary"/> Flota autorizada por SEGURIPER {fleetSignature!==null?'· '+devices.length+' unidades':''}</p><span className="text-xs text-muted-foreground flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 text-primary"/> Sincronización automática cada 30 s</span></div>
    <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">{devices.map(d=><Card key={d.id} className="bg-primary/5 border-primary/20"><CardContent className="p-4 flex flex-wrap justify-between gap-3 items-start"><div><p className="font-bold text-lg flex items-center gap-2"><Truck className="w-5 h-5 text-primary"/><span className="inline-block h-3 w-3 rounded-full shrink-0" style={{background:color(d.id)}}/>{d.plate}</p><p className="text-xs text-muted-foreground">Último reporte actual: {d.lastReport||'No disponible'}</p></div><span className={'text-xs font-semibold rounded-full px-3 py-1 h-fit '+(d.state==='offline'?'bg-red-100 text-red-700':d.state==='online'||d.state==='ack'?'bg-green-100 text-green-700':'bg-muted')}>{d.state==='offline'?'Sin conexión':d.state==='online'||d.state==='ack'?'Reportando':d.state||'Sin datos'}</span></CardContent></Card>)}</div>
    {fleetSignature!==null&&devices.length>0&&<FleetSoatPanel plates={devices.map(d=>d.plate)} token={token}/>}
    {fleetSignature!==null&&devices.length>0&&<FleetCitvPanel plates={devices.map(d=>d.plate)} token={token}/>}
    {fleetSignature!==null&&devices.length>0&&<FleetDocumentsPanel plates={devices.map(d=>d.plate)}/>}
    {fleetSignature!==null&&!devices.length&&<p className="text-sm text-muted-foreground">El usuario GPS no tiene vehículos asignados actualmente.</p>}
    {statusError&&<p className="text-sm text-destructive">No se pudo verificar la flota autorizada. Se reintentará automáticamente; no se muestran unidades sin verificar.</p>}
    {valid&&loading&&!statusError&&<Card><CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-muted-foreground"><RefreshCw className="w-5 h-5 text-primary animate-spin"/> Consultando recorridos GPS y pedidos...</CardContent></Card>}
    {canShow&&<>
      {error&&<p className="text-sm text-destructive">{error}</p>}{ordersError&&<p className="text-sm text-destructive">{ordersError}</p>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Metric label="Kilometraje GPS" value={available.length?km.toFixed(2)+' km':'Sin datos'} note={incomplete?'Cobertura parcial o sin historial':'Distancia registrada por SEGURIPER'}/>
        <Metric label="Pedidos de la empresa" value={ordersError?'—':orders.length} note="No filtrados por vehículo"/>
        <Metric label="Ventas de la empresa" value={ordersError?'—':saleValue(companySales)} note="Todos los pedidos entregados"/>
        <Metric label="Paradas de 20 min o más" value={available.length?stops.length:'—'} note="Incluye horarios fuera de reparto"/>
      </div>
      <div className="grid lg:grid-cols-2 gap-4">{selected.map(v=><Card key={v.id} className="overflow-hidden"><CardHeader className="bg-primary/5 border-b border-primary/20 p-4"><CardTitle className="text-base flex items-center gap-2"><Truck style={{color:color(v.id)}} className="w-5 h-5"/>{v.plate}</CardTitle><p className="text-xs text-muted-foreground">{driverAssignments.find(a=>plateKey(a.plate)===plateKey(v.plate)&&to>=a.from)?.name||"Rendimiento individual del vehículo"}</p></CardHeader><CardContent className="p-4 space-y-3"><div className="rounded-lg border border-primary/20 bg-primary/5 p-4 flex flex-wrap justify-between items-center gap-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ventas del vehículo</p><p className="text-xs text-muted-foreground mt-1">{!canAttribute?'Sin información suficiente':(salesByVehicle.get(v.id)?.count||0)+' pedidos atribuidos · repartidor / GPS'}</p></div><p className="text-2xl font-bold text-primary tabular-nums">{canAttribute?saleValue(salesByVehicle.get(v.id)?.cents||0):'—'}</p></div>{v.error||!v.available?<p className="text-sm text-muted-foreground">{v.error||'Sin registros GPS para el período; no implica que no se haya movido.'}</p>:<div className="grid grid-cols-2 gap-3"><Metric label="Distancia GPS" value={v.distance||'—'}/><Metric label="Velocidad máxima" value={v.topSpeed||'—'}/><Metric label="En movimiento" value={v.moving||'—'}/><Metric label="Detenido" value={v.stopped||'—'}/><Metric label="Horas de motor" value={v.engine||'—'}/><Metric label="Primer / último movimiento" value={day?time(v.firstMove)+' / '+time(v.lastMove):'Ver fechas'} note={!day?[v.firstMove,v.lastMove].filter(Boolean).join(' / '):'No equivale a salida / retorno a planta'}/>{!ordersError&&(()=>{const m=matches.filter(m=>m.vehicleId===v.id);const sales=m.reduce((n,x)=>n+Number(x.order.total||0),0);return <><Metric label="Pedidos atribuidos" value={m.length} note="Asignación de repartidor o coincidencia GPS"/><Metric label="Ventas / km estimadas" value={distance(v.distance)>0&&m.length?money(sales/distance(v.distance)):'—'} note="Pedidos atribuidos al vehículo"/></>})()}</div>}</CardContent></Card>)}</div>
      <Card className="overflow-hidden border-primary/20"><CardHeader className="bg-primary/5 border-b border-primary/20 p-4"><CardTitle className="text-base">Resumen de ventas</CardTitle><p className="text-xs text-muted-foreground">Importes de pedidos entregados en el período seleccionado. Primero se usa el repartidor asignado al vehículo desde el 07/12/2026; para los demás se usa coincidencia GPS de un día. Sin duplicar pedidos.</p></CardHeader><CardContent className="p-4 space-y-3">
        <div className="divide-y rounded-lg border">
          {selected.map(v=><div key={v.id} className="flex items-center justify-between gap-3 p-3 text-sm"><span className="font-medium flex items-center gap-2"><Truck className="w-4 h-4 shrink-0" style={{color:color(v.id)}}/>{v.plate}</span><span className="font-semibold tabular-nums">{canAttribute?saleValue(salesByVehicle.get(v.id)?.cents||0):'—'}</span></div>)}
          <div className="flex items-center justify-between gap-3 p-3 bg-primary/5 text-primary font-bold"><span>Total ventas de vehículos {plate==='all'?'(asignación / GPS)':'seleccionados (asignación / GPS)'}</span><span className="tabular-nums">{canAttribute&&selected.length>0?saleValue(selectedSales):'—'}</span></div>
          {plate!=='all'&&<div className="flex items-center justify-between gap-3 p-3 text-sm"><span>Otros vehículos de la flota (asignación / GPS)</span><span className="font-medium tabular-nums">{canAttribute?saleValue(fleetSales-selectedSales):'—'}</span></div>}
          <div className="flex items-center justify-between gap-3 p-3 text-sm"><span>Ventas sin vehículo atribuido</span><span className="font-medium tabular-nums">{ordersError?'—':saleValue(unattributedSales)}</span></div>
          <div className="flex items-center justify-between gap-3 p-3 text-sm"><span>Recojos en planta</span><span className="font-medium tabular-nums">{ordersError?'—':saleValue(pickupSales)}</span></div>
        </div>
        <div className="rounded-lg bg-primary text-primary-foreground p-4 flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">Total general de ventas realizadas</span><span className="text-2xl font-bold tabular-nums">{ordersError?'—':saleValue(companySales)}</span></div>
        {!day&&<p className="text-xs text-muted-foreground">La asignación por repartidor se aplica desde el 07/12/2026. Las coincidencias GPS anteriores requieren consultar un día específico.</p>}
        {day&&(error||incomplete)&&<p className="text-xs text-muted-foreground">Cobertura GPS parcial: se mantienen las asignaciones por repartidor; otras ventas pueden quedar sin atribuir.</p>}
      </CardContent></Card>
      {day&&positions.length>0&&<Card className="overflow-hidden"><CardHeader className="bg-muted/30 border-b p-4"><CardTitle className="text-base flex items-center gap-2"><Route className="w-5 h-5 text-primary"/> Recorrido registrado y entregas</CardTitle><p className="text-xs text-muted-foreground">Cada vehículo tiene su propio color. Los números corresponden a los detalles de entregas. Las líneas unen posiciones GPS, no una ruta calculada.</p></CardHeader><CardContent className="p-4"><div className="flex flex-wrap gap-3 pb-3 text-xs">{selected.map(v=><span key={v.id} className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full" style={{background:color(v.id)}}/>{v.plate}</span>)}</div><div className="h-[340px] sm:h-[460px] rounded-lg border overflow-hidden relative z-0"><MapContainer center={positions[0]} zoom={13} style={{height:'100%',width:'100%'}} scrollWheelZoom={false}><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/><Fit positions={positions}/>{selected.flatMap(v=>(v.tracks||[]).map((track,i)=><Polyline key={v.id+':'+i} positions={track.map(p=>[p.lat,p.lng] as [number,number])} pathOptions={{color:color(v.id),weight:4}}/>))}{visibleMatches.filter(m=>coords(m.order)).map((m,i)=><CircleMarker key={m.order.id} center={[Number(m.order.delivery_latitude),Number(m.order.delivery_longitude)]} radius={6} pathOptions={{color:m.vehicleId!==null?color(m.vehicleId):'#64748b',fillOpacity:0.8}}><Popup>{i+1}. {m.order.customer_name}<br/>{localTime(m.order.delivered_at)} · {m.plate||'Sin atribuir'}</Popup></CircleMarker>)}</MapContainer></div></CardContent></Card>}
      <Card className="overflow-hidden"><CardHeader className="bg-muted/30 border-b p-4"><CardTitle className="text-base flex gap-2 items-center"><AlertTriangle className="w-5 h-5 text-amber-600"/> Paradas prolongadas</CardTitle><p className="text-xs text-muted-foreground">Umbral de revisión: 20 minutos. Una parada no implica una incidencia; incluye descanso y estacionamiento nocturno.</p></CardHeader><CardContent className="p-0 overflow-x-auto">{stops.length?<table className="w-full min-w-[560px] text-sm"><thead className="bg-muted/40 text-xs text-left text-muted-foreground"><tr><th className="p-2">Placa</th><th className="p-2">Inicio</th><th className="p-2">Fin (Lima)</th><th className="p-2">Duración</th><th className="p-2">Ubicación</th></tr></thead><tbody>{stops.map((s,i)=><tr className="border-t hover:bg-muted/20" key={s.id+':'+i}><td className="p-2">{s.plate}</td><td className="p-2 whitespace-nowrap">{s.start||'—'}</td><td className="p-2 whitespace-nowrap">{s.end||'—'}</td><td className="p-2">{Math.round(s.seconds/60)} min</td><td className="p-2">{s.lat!=null&&s.lng!=null?<a target="_blank" rel="noreferrer" className="text-primary hover:underline" href={'https://www.google.com/maps?q='+s.lat+','+s.lng}>Ver mapa</a>:'—'}</td></tr>)}</tbody></table>:<p className="text-sm text-muted-foreground">{available.length?'No se registraron paradas de ese umbral.':'Sin historial GPS disponible.'}</p>}</CardContent></Card>
      {!ordersError&&<Card className="overflow-hidden"><CardHeader className="bg-muted/30 border-b p-4"><CardTitle className="text-base flex items-center gap-2"><MapPin className="w-5 h-5 text-primary"/>Entregas por vehículo</CardTitle><p className="text-xs text-muted-foreground">Prioridad: repartidor asignado desde el 07/12/2026. Para los demás, coincidencia GPS única de hasta 200 m y 5 min en consultas de un día. Los recojos en planta se excluyen.</p></CardHeader><CardContent className="p-4"><p className="text-sm mb-3">{matches.filter(m=>m.plate).length} atribuidos · {matches.filter(m=>!m.plate).length} sin atribuir · {orders.filter(isPickup).length} recojos en planta</p><div className="max-h-80 overflow-auto"><table className="w-full text-sm"><thead className="sticky top-0 bg-card text-left"><tr><th className="p-2">#</th><th className="p-2">Hora</th><th className="p-2">Cliente</th><th className="p-2">Repartidor</th><th className="p-2">Vehículo</th><th className="p-2">Atribución</th><th className="p-2">Venta</th></tr></thead><tbody>{visibleMatches.map((m,i)=><tr key={m.order.id} className="border-t hover:bg-muted/20"><td className="p-2">{i+1}</td><td className="p-2">{localTime(m.order.delivered_at)}</td><td className="p-2"><a href={'/orders/'+m.order.id} className="text-primary hover:underline">{m.order.customer_name}</a></td><td className="p-2">{m.order.repartidor_name||'—'}</td><td className="p-2">{m.plate||(m.ambiguous?'Ambiguo':'Sin atribuir')}</td><td className="p-2 text-xs text-muted-foreground">{m.source}</td><td className="p-2">{money(Number(m.order.total||0))}</td></tr>)}</tbody></table></div></CardContent></Card>}
    </>}
    {valid&&day&&user?.companyId&&<DeliveryGeostatistics key={from} fixedDate={from} showOperationalSummary/>}
  </div>;
}
