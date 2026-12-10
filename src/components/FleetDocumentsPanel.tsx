import {useEffect,useState,useCallback} from 'react';
import {Card,CardHeader,CardTitle,CardContent} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {supabase} from '@/integrations/supabase/client';
import {toast} from 'sonner';
import {soatPlate,limaDay} from '@/lib/fleetSoat';
type Vehicle={plate:string;tive_code:string|null;vehicle:Record<string,string>|null;ficha_png?:string;tive_pdf?:string;vehicle_checked_at:string|null;tive_checked_at:string|null;vehicle_error:string|null;tive_error:string|null};
type Driver={id:string;name:string};
type License={numero:string;categoria:string;estado:string;fecha_revalidacion:string;restricciones?:string[]};
type DriverDoc={driver_id:string;dni:string|null;license:{encontrado:boolean;inhabilitacion:boolean;licencias:License[]}|null;checked_at:string|null;last_error:string|null};
const db=supabase as any;
const displayDate=(s:string|null|undefined)=>s?new Date(s).toLocaleString('es-PE',{timeZone:'America/Lima'}):'Sin verificar';
function licenseWarning(l:License,blocked:boolean){
 const m=l.fecha_revalidacion?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
 const days=m?Math.round((Date.parse(m[3]+'-'+m[2]+'-'+m[1])-Date.parse(limaDay()))/86400000):null;
 if(blocked||l.estado?.toLowerCase()!=='vigente'||(days!==null&&days<0))return 'Requiere atención';
 if(days!==null&&days<=7)return 'Renovar brevete';
 return days===null?'Verificar vigencia':days+' días restantes';
}
export function FleetDocumentsPanel({plates}:{plates:string[]}){
 const key=JSON.stringify([...new Set(plates.map(soatPlate).filter(p=>/^[A-Z0-9]{6,7}$/.test(p)))].sort());
 const [vehicles,setVehicles]=useState<Vehicle[]>([]),[drivers,setDrivers]=useState<Driver[]>([]),[docs,setDocs]=useState<DriverDoc[]>([]);
 const [values,setValues]=useState<Record<string,string>>({}),[busy,setBusy]=useState(''),[error,setError]=useState(''),[worker,setWorker]=useState<string|null>(null);
 const load=useCallback(async()=>{
  const ids=JSON.parse(key);
  const registered=await db.rpc('fleet_docs_register',{p_plates:ids});
  if(registered.error){setError('No se pudo registrar la flota.');return;}
  const [a,b,c,w]=await Promise.all([db.from('fleet_vehicle_documents').select('plate,tive_code,vehicle,vehicle_checked_at,tive_checked_at,vehicle_error,tive_error').in('plate',ids),db.from('repartidores').select('id,name').eq('active',true).eq('company_id','00000000-0000-0000-0000-000000000001').order('name'),db.from('fleet_driver_documents').select('*'),db.from('fleet_document_worker').select('last_run').eq('id',true).maybeSingle()]);
  if(a.error||b.error||c.error||w.error){setError('No se pudo cargar la documentación.');return;}
  setVehicles(a.data||[]);setDrivers((b.data||[]).filter((r:Driver)=>r.name.toLowerCase()!=='recojo en planta'));setDocs(c.data||[]);setWorker(w.data?.last_run||null);setError('');
 },[key]);
 useEffect(()=>{void load();const t=setInterval(()=>void load(),60000);return()=>clearInterval(t);},[load]);
 const save=async(id:string,kind:'dni'|'tive')=>{
  const raw=(values[id]||'').trim();const val=kind==='tive'?(raw.match(/(?:^|\/)([0-9A-Fa-f]{32})\/?$/)?.[1]||''):raw;
  if(!(kind==='dni'?/^\d{8}$/:/^[0-9A-Fa-f]{32}$/).test(val)){toast.error(kind==='dni'?'DNI de ocho dígitos requerido':'Ingresa el código QR de 32 caracteres o su enlace');return;}
  setBusy(id);try{const r=kind==='dni'?await db.rpc('fleet_docs_set_dni',{p_driver:id,p_dni:val}):await db.rpc('fleet_docs_set_tive',{p_plate:id,p_code:val});if(r.error)throw r.error;setValues(v=>({...v,[id]:''}));await load();toast.success('Dato guardado para la próxima consulta mensual');}catch{toast.error('No se pudo guardar el dato');}finally{setBusy('');}
 };
 const download=async(p:string,kind:'ficha_png'|'tive_pdf')=>{
  const r=await db.from('fleet_vehicle_documents').select(kind).eq('plate',p).single();const data=r.data?.[kind];if(r.error||!data){toast.error('Documento aún no disponible');return;}
  try{const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:kind==='tive_pdf'?'application/pdf':'image/png'}));const a=document.createElement('a');a.href=url;a.download=(kind==='tive_pdf'?'TIVe-':'Ficha-SUNARP-')+p+(kind==='tive_pdf'?'.pdf':'.png');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch{toast.error('Archivo no válido');}
 };
 return <Card className="overflow-hidden border-primary/20"><CardHeader className="bg-primary/5 border-b p-4"><CardTitle className="text-base">Brevetes y tarjetas de propiedad</CardTitle><p className="text-xs text-muted-foreground">Una consulta por documento y vehículo o conductor al mes. Última ejecución: {displayDate(worker)}.</p></CardHeader><CardContent className="p-4 space-y-4">
 {error&&<p className="text-sm text-destructive">{error}</p>}
 <h3 className="font-semibold text-sm">Licencias de conductores</h3>
 <div className="grid md:grid-cols-2 gap-3">{drivers.map(d=>{const doc=docs.find(x=>x.driver_id===d.id);return <div className="border rounded-lg p-3 space-y-2" key={d.id}><p className="font-semibold">{d.name}</p><p className="text-xs text-muted-foreground">{doc?.dni?'DNI registrado · ****'+doc.dni.slice(-4):'DNI pendiente de registro'}</p><div className="flex gap-2"><Input type="password" inputMode="numeric" autoComplete="off" maxLength={8} placeholder="DNI del conductor" value={values[d.id]||''} onChange={e=>setValues(v=>({...v,[d.id]:e.target.value}))}/><Button variant="outline" size="sm" disabled={!!busy} onClick={()=>void save(d.id,'dni')}>Guardar</Button></div>{doc?.license?.licencias?.map((l,i)=><div key={i} className="border rounded-md p-2 text-sm"><p className="font-medium">{l.categoria} · {l.estado}</p><p>Vencimiento: {l.fecha_revalidacion||'—'}</p><p className="font-semibold">{licenseWarning(l,doc.license!.inhabilitacion)}</p>{!!l.restricciones?.length&&<p>Restricciones: {l.restricciones.join(', ')}</p>}</div>)}{doc?.license?.encontrado===false&&<p className="text-destructive text-sm">Sin registro MTC</p>}{doc?.last_error&&<p className="text-destructive text-xs">{doc.last_error}</p>}<p className="text-xs text-muted-foreground">Última consulta: {displayDate(doc?.checked_at)}</p></div>})}</div>
 <h3 className="font-semibold text-sm">SUNARP · Tarjeta de identificación vehicular</h3>
 <div className="grid md:grid-cols-2 gap-3">{vehicles.map(v=><div key={v.plate} className="border rounded-lg p-3 space-y-2"><p className="font-bold">{v.plate}</p><p className="text-sm">{[v.vehicle?.marca,v.vehicle?.modelo,v.vehicle?.anio_modelo].filter(Boolean).join(' · ')||'Sin ficha registrada'}</p><p className="text-xs text-muted-foreground">Ficha consultada: {displayDate(v.vehicle_checked_at)}</p><Button size="sm" variant="outline" disabled={!v.vehicle_checked_at} onClick={()=>void download(v.plate,'ficha_png')}>Descargar ficha SUNARP (PNG)</Button><div className="border-t pt-2"><p className="text-sm font-medium">Tarjeta oficial TIVe (PDF)</p><p className="text-xs text-muted-foreground">{v.tive_code?'QR registrado':'Ingresa el código QR de la TIVe original (no el código de 8 dígitos).'}</p><div className="flex gap-2 mt-2"><Input type="password" autoComplete="off" placeholder="Código o enlace del QR" value={values[v.plate]||''} onChange={e=>setValues(x=>({...x,[v.plate]:e.target.value}))}/><Button size="sm" variant="outline" disabled={!!busy} onClick={()=>void save(v.plate,'tive')}>Guardar</Button></div><div className="flex flex-wrap gap-2 mt-2"><Button size="sm" disabled={!v.tive_checked_at} onClick={()=>void download(v.plate,'tive_pdf')}>Descargar TIVe</Button><Button size="sm" variant="outline" asChild><a href="https://www.gob.pe/50684-cambiar-la-tarjeta-de-identificacion-vehicular-tiv-a-la-version-electronica-tive" target="_blank" rel="noreferrer">Obtener tarjeta oficial</a></Button></div>{(v.tive_error||v.vehicle_error)&&<p className="text-xs text-destructive">{v.tive_error||v.vehicle_error}</p>}</div></div>)}</div>
 </CardContent></Card>;
}
