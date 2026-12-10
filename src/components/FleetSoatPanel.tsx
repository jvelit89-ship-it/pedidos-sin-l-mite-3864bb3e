import { useCallback,useEffect,useMemo,useState } from 'react';
import { Card,CardHeader,CardTitle,CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { ShieldCheck,AlertTriangle,ExternalLink,RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { soatPlate,soatState,type SoatRecord } from '@/lib/fleetSoat';
const official='https://www.apeseg.org.pe/consultas-soat/';
const tones:Record<string,string>={red:'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',amber:'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',green:'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200',muted:'bg-muted text-muted-foreground'};
const dateText=(s:string|null|undefined)=>s?s.split('-').reverse().join('/'):'—';
export function FleetSoatPanel({plates,token}:{plates:string[];token?:string}){
 const key=JSON.stringify([...new Set(plates.map(soatPlate).filter(p=>/^[A-Z0-9]{6,7}$/.test(p)))].sort());
 const normalized=useMemo<string[]>(()=>JSON.parse(key),[key]);
 const [records,setRecords]=useState<SoatRecord[]>([]);
 const [error,setError]=useState('');
 const [configured,setConfigured]=useState(false);
 const [scheduled,setScheduled]=useState(false);
 const [busy,setBusy]=useState<string|null>(null);
 const [edit,setEdit]=useState<string|null>(null);
 const [status,setStatus]=useState<'active'|'inactive'|'not_found'>('active');
 const [insurer,setInsurer]=useState('');
 const [start,setStart]=useState('');
 const [end,setEnd]=useState('');
 const [tick,setTick]=useState(0);
 const load=useCallback(async()=>{
   if(!normalized.length){setRecords([]);return;}
   const {data,error}=await (supabase as any).from('fleet_soat_checks').select('*').in('plate',normalized);
   if(error){setError('No se pudo leer el registro SOAT. Comprueba que la migración esté instalada.');return;}
   setRecords(data||[]);setError('');
 },[normalized]);
 useEffect(()=>{void load();const timer=window.setInterval(()=>{void load();setTick(t=>t+1);},60000);return()=>window.clearInterval(timer);},[load]);
 useEffect(()=>{if(!token)return;const ctrl=new AbortController();fetch('/api/fleet-soat',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'status'}),signal:ctrl.signal}).then(r=>r.ok?r.json():null).then(d=>{if(d){setConfigured(d.configured===true);setScheduled(d.scheduled===true);}}).catch(()=>{});return()=>ctrl.abort();},[token]);
 const rows=normalized.map(plate=>{const record=records.find(r=>r.plate===plate);return {plate,record,state:soatState(record)};});
 const alerts=rows.filter(r=>r.state.tone==='red'||r.state.tone==='amber');
 const overdue=rows.filter(r=>r.state.stale);
 const begin=(p:string)=>{const r=records.find(x=>x.plate===p);setEdit(p);setStatus(r?.reported_status||'active');setInsurer(r?.insurer||'');setStart(r?.valid_from||'');setEnd(r?.valid_until||'');};
 const save=async()=>{
   if(!edit||busy)return;
   if(status==='active'&&!end){toast.error('Ingresa el vencimiento que muestra APESEG');return;}
   if(start&&end&&start>end){toast.error('Revisa las fechas del certificado');return;}
   setBusy(edit);
   try{
     const now=new Date().toISOString();
     const {error}=await (supabase as any).from('fleet_soat_checks').upsert({plate:edit,insurer:status==='not_found'?null:insurer.trim()||null,valid_from:status==='not_found'?null:start||null,valid_until:status==='not_found'?null:end||null,reported_status:status,source:'apeseg_manual',checked_at:now,last_attempt_at:now,last_error:null},{onConflict:'plate'});
     if(error)throw error;
     setEdit(null);await load();toast.success('Verificación manual guardada');
   }catch{toast.error('No se pudo guardar la verificación SOAT');}finally{setBusy(null);}
 };
 const refresh=async(plate:string)=>{
   if(!token||busy)return;setBusy(plate);
   try{const r=await fetch('/api/fleet-soat',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'refresh',plate})});const d=await r.json();if(!r.ok)throw Error(d.error||'Consulta no disponible');toast.success('SOAT consultado');}
   catch(e){toast.error(e instanceof Error?e.message:'Consulta no disponible');}finally{await load();setBusy(null);}
 };
 return <Card className="overflow-hidden border-primary/20"><CardHeader className="bg-primary/5 border-b border-primary/20 p-4"><CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-primary"/> Control de SOAT</CardTitle><p className="text-xs text-muted-foreground">Revisión semanal por placa y aviso desde siete días antes del vencimiento.</p></CardHeader><CardContent className="p-4 space-y-3">
 {alerts.length>0&&<div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm"><p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4"/> {alerts.length} vehículo(s) requieren atención de SOAT</p>{alerts.map(a=><p key={a.plate} className="mt-1">{a.plate}: {a.state.label}{a.state.days!==null&&a.state.days>=0&&' · '+a.state.days+' días restantes'}</p>)}</div>}
 <p className="text-xs text-muted-foreground">{scheduled?'Consulta automática semanal configurada.':configured?'API configurada; falta habilitar el proceso programado.':'Consulta automática pendiente de configuración. Puedes verificar en APESEG y registrar el resultado manualmente.'} {overdue.length>0&&overdue.length+' placa(s) pendientes de revisión semanal.'}</p>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 <div className="grid gap-3 md:grid-cols-2">{rows.map(({plate,record,state})=><div key={plate} className="rounded-lg border p-3 space-y-2 min-w-0"><div className="flex flex-wrap justify-between items-center gap-2"><span className="font-bold">{plate}</span><span className={'rounded-full px-2 py-1 text-xs font-medium '+tones[state.tone]}>{state.label}</span></div><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Aseguradora</p>{record?.insurer||'—'}</div><div><p className="text-xs text-muted-foreground">Vencimiento</p>{dateText(record?.valid_until)}{state.days!==null&&state.days>=0&&<p className="text-xs text-muted-foreground">{state.days} días restantes</p>}</div></div><p className="text-xs text-muted-foreground">Última verificación: {record?.checked_at?new Date(record.checked_at).toLocaleString('es-PE',{timeZone:'America/Lima'}):'Sin verificar'}{record?.source==='apeseg_manual'?' · Manual':record?.source==='apeseg_api'?' · API':''}</p>{state.stale&&<p className="text-xs text-amber-700 dark:text-amber-300">Revisión semanal pendiente.</p>}{record?.last_error&&<p className="text-xs text-destructive">{record.last_error}</p>}<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" asChild><a href={official} target="_blank" rel="noreferrer"><ExternalLink className="w-3.5 h-3.5 mr-1"/> APESEG</a></Button><Button size="sm" variant="outline" onClick={()=>begin(plate)} disabled={!!busy||!!error}>Registrar resultado</Button>{configured&&<Button size="sm" variant="outline" onClick={()=>void refresh(plate)} disabled={!!busy}><RefreshCw className="w-3.5 h-3.5 mr-1"/> Consultar ahora</Button>}</div></div>)}</div>
 <Dialog open={edit!==null} onOpenChange={o=>{if(!o&&!busy)setEdit(null);}}><DialogContent className="max-w-md w-[calc(100%_-_1rem)] max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Verificación SOAT · {edit}</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">Consulta primero la placa en APESEG y registra únicamente los datos confirmados.</p><div className="space-y-3"><label className="block text-sm">Estado<select className="w-full border rounded-md h-10 bg-background px-2" value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="active">Vigente</option><option value="inactive">No vigente</option><option value="not_found">Sin certificado registrado</option></select></label>{status!=='not_found'&&<><label className="block text-sm">Aseguradora<Input value={insurer} onChange={e=>setInsurer(e.target.value)} maxLength={160}/></label><label className="block text-sm">Inicio de vigencia<Input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label><label className="block text-sm">Vencimiento<Input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></>}</div><DialogFooter><Button variant="outline" disabled={!!busy} onClick={()=>setEdit(null)}>Cancelar</Button><Button disabled={!!busy} onClick={()=>void save()}>Guardar verificación</Button></DialogFooter></DialogContent></Dialog>
 </CardContent></Card>;
}
