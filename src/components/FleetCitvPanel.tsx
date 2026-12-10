import { useCallback,useEffect,useMemo,useState } from 'react';
import { Card,CardHeader,CardTitle,CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogFooter } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { ShieldCheck,AlertTriangle,ExternalLink,RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { citvPlate,citvState,type CitvRecord } from '@/lib/fleetCitv';
const official='https://rec.mtc.gob.pe/Citv/ArConsultaCitv';
const tones:Record<string,string>={red:'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200',amber:'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200',green:'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200',muted:'bg-muted text-muted-foreground'};
const dateText=(s:string|null|undefined)=>s?s.split('-').reverse().join('/'):'—';
export function FleetCitvPanel({plates,token}:{plates:string[];token?:string}){
 const key=JSON.stringify([...new Set(plates.map(citvPlate).filter(p=>/^[A-Z0-9]{6,7}$/.test(p)))].sort());
 const normalized=useMemo<string[]>(()=>JSON.parse(key),[key]);
 const [records,setRecords]=useState<CitvRecord[]>([]);
 const [error,setError]=useState('');
 const [configured,setConfigured]=useState(false);
 const [scheduled,setScheduled]=useState(false);
 const [busy,setBusy]=useState<string|null>(null);
 const [edit,setEdit]=useState<string|null>(null);
 const [status,setStatus]=useState<'active'|'inactive'|'not_found'>('active');
 const [center,setCenter]=useState('');
 const [certificate,setCertificate]=useState('');
 const [result,setResult]=useState('');
 const [service,setService]=useState('');
 const [scope,setScope]=useState('');
 const [start,setStart]=useState('');
 const [end,setEnd]=useState('');
 const [,setTick]=useState(0);
 const load=useCallback(async()=>{
   if(!normalized.length){setRecords([]);return;}
   const {data,error}=await (supabase as any).from('fleet_citv_checks').select('*').in('plate',normalized);
   if(error){setError('No se pudo leer el registro CITV. Comprueba que la migración esté instalada.');return;}
   setRecords(data||[]);setError('');
 },[normalized]);
 useEffect(()=>{void load();const timer=window.setInterval(()=>{void load();setTick(t=>t+1);},60000);return()=>window.clearInterval(timer);},[load]);
 useEffect(()=>{if(!token)return;const ctrl=new AbortController();fetch('/api/fleet-citv',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'status'}),signal:ctrl.signal}).then(r=>r.ok?r.json():null).then(d=>{if(d){setConfigured(d.configured===true);setScheduled(d.scheduled===true);}}).catch(()=>{});return()=>ctrl.abort();},[token]);
 const rows=normalized.map(plate=>{const record=records.find(r=>r.plate===plate);return {plate,record,state:citvState(record)};});
 const alerts=rows.filter(r=>r.state.tone==='red'||r.state.tone==='amber');
 const overdue=rows.filter(r=>r.state.stale);
 const begin=(p:string)=>{const r=records.find(x=>x.plate===p);setEdit(p);setStatus(r?.reported_status||'active');setCenter(r?.center||'');setCertificate(r?.certificate||'');setResult(r?.result||'');setService(r?.service_type||'');setScope(r?.scope||'');setStart(r?.valid_from||'');setEnd(r?.valid_until||'');};
 const save=async()=>{
   if(!edit||busy)return;
   if(status==='active'&&(!end||!certificate.trim()||result!=='APROBADO')){toast.error('Ingresa el certificado aprobado y su vencimiento según el MTC');return;}
   if(start&&end&&start>end){toast.error('Revisa las fechas del certificado');return;}
   setBusy(edit);
   try{
     const now=new Date().toISOString();
     const {error}=await (supabase as any).from('fleet_citv_checks').upsert({plate:edit,center:status==='not_found'?null:center.trim()||null,valid_from:status==='not_found'?null:start||null,valid_until:status==='not_found'?null:end||null,certificate:status==='not_found'?null:certificate.trim()||null,result:status==='not_found'?null:result||null,service_type:status==='not_found'?null:service.trim()||null,scope:status==='not_found'?null:scope.trim()||null,revisions:[],reported_status:status,source:'mtc_manual',checked_at:now,last_attempt_at:now,last_error:null},{onConflict:'plate'});
     if(error)throw error;
     setEdit(null);await load();toast.success('Verificación manual guardada');
   }catch{toast.error('No se pudo guardar la verificación CITV');}finally{setBusy(null);}
 };
 const refresh=async(plate:string)=>{
   if(!token||busy)return;setBusy(plate);
   try{const r=await fetch('/api/fleet-citv',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'refresh',plate})});const d=await r.json();if(!r.ok)throw Error(d.error||'Consulta no disponible');toast.success('CITV consultado');}
   catch(e){toast.error(e instanceof Error?e.message:'Consulta no disponible');}finally{await load();setBusy(null);}
 };
 return <Card className="overflow-hidden border-primary/20"><CardHeader className="bg-primary/5 border-b border-primary/20 p-4"><CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-primary"/> Inspección técnica vehicular (CITV)</CardTitle><p className="text-xs text-muted-foreground">Revisión semanal por placa y aviso desde siete días antes del vencimiento.</p></CardHeader><CardContent className="p-4 space-y-3">
 {alerts.length>0&&<div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm"><p className="font-semibold flex items-center gap-2"><AlertTriangle className="w-4 h-4"/> {alerts.length} vehículo(s) requieren atención de CITV</p>{alerts.map(a=><p key={a.plate} className="mt-1">{a.plate}: {a.state.label}{a.state.days!==null&&a.state.days>=0&&' · '+a.state.days+' días restantes'}</p>)}</div>}
 <p className="text-xs text-muted-foreground">{scheduled?'Credenciales de consulta y cron configuradas; verifica la última ejecución.':configured?'API configurada; falta habilitar el proceso programado.':'Consulta automática pendiente de configuración. Puedes verificar en MTC y registrar el resultado manualmente.'} {overdue.length>0&&overdue.length+' placa(s) pendientes de revisión semanal.'}</p>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 <div className="grid gap-3 md:grid-cols-2">{rows.map(({plate,record,state})=><div key={plate} className="rounded-lg border p-3 space-y-2 min-w-0"><div className="flex flex-wrap justify-between items-center gap-2"><span className="font-bold">{plate}</span><span className={'rounded-full px-2 py-1 text-xs font-medium '+tones[state.tone]}>{state.label}</span></div><div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-xs text-muted-foreground">Centro de inspección</p>{record?.center||'—'}</div><div><p className="text-xs text-muted-foreground">Vencimiento</p>{dateText(record?.valid_until)}{state.days!==null&&state.days>=0&&<p className="text-xs text-muted-foreground">{state.days} días restantes</p>}</div></div><div className="grid grid-cols-2 gap-2 text-sm"><div className="break-words"><p className="text-xs text-muted-foreground">Certificado / informe</p>{record?.certificate||'—'}</div><div><p className="text-xs text-muted-foreground">Resultado</p>{record?.result||'—'}</div><div><p className="text-xs text-muted-foreground">Inicio de vigencia</p>{dateText(record?.valid_from)}</div><div><p className="text-xs text-muted-foreground">Tipo de servicio / ámbito</p>{[record?.service_type,record?.scope].filter(Boolean).join(' · ')||'—'}</div></div>{!!record?.revisions?.length&&<details className="text-xs border rounded-md p-2"><summary className="cursor-pointer font-medium">Últimas inspecciones ({record.revisions.length})</summary>{record.revisions.map((r,i)=><div key={i} className="border-t pt-2 mt-2 space-y-1 break-words"><p className="font-medium">{r.certificate||'—'} · {r.result||'—'} · {r.status||'—'}</p><p>{dateText(r.valid_from)} — {dateText(r.valid_until)}</p><p>{r.center}{r.address?' · '+r.address:''}</p>{r.observations.map((o,j)=><p key={j}>{o.code} {o.detail}</p>)}</div>)}</details>}<p className="text-xs text-muted-foreground">Última verificación: {record?.checked_at?new Date(record.checked_at).toLocaleString('es-PE',{timeZone:'America/Lima'}):'Sin verificar'}{record?.source==='mtc_manual'?' · Manual':record?.source==='mtc_api'?' · API':''}</p>{state.stale&&<p className="text-xs text-amber-700 dark:text-amber-300">Revisión semanal pendiente.</p>}{record?.last_error&&<p className="text-xs text-destructive">{record.last_error}</p>}<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" asChild><a href={official} target="_blank" rel="noreferrer"><ExternalLink className="w-3.5 h-3.5 mr-1"/> MTC</a></Button><Button size="sm" variant="outline" onClick={()=>begin(plate)} disabled={!!busy||!!error}>Registrar resultado</Button>{configured&&<Button size="sm" variant="outline" onClick={()=>void refresh(plate)} disabled={!!busy}><RefreshCw className="w-3.5 h-3.5 mr-1"/> Consultar ahora</Button>}</div></div>)}</div>
 <Dialog open={edit!==null} onOpenChange={o=>{if(!o&&!busy)setEdit(null);}}><DialogContent className="max-w-md w-[calc(100%_-_1rem)] max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Verificación CITV · {edit}</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">Consulta primero la placa en MTC y registra únicamente los datos confirmados.</p><div className="space-y-3"><label className="block text-sm">Estado<select className="w-full border rounded-md h-10 bg-background px-2" value={status} onChange={e=>setStatus(e.target.value as typeof status)}><option value="active">Vigente</option><option value="inactive">No vigente</option><option value="not_found">Sin certificado registrado</option></select></label>{status!=='not_found'&&<><label className="block text-sm">Centro de inspección<Input value={center} onChange={e=>setCenter(e.target.value)} maxLength={160}/></label><label className="block text-sm">N.º de certificado o informe<Input value={certificate} onChange={e=>setCertificate(e.target.value)} maxLength={120}/></label><label className="block text-sm">Resultado<select className="w-full border rounded-md h-10 bg-background px-2" value={result} onChange={e=>setResult(e.target.value)}><option value="">Seleccionar</option><option value="APROBADO">Aprobado</option><option value="DESAPROBADO">Desaprobado</option></select></label><label className="block text-sm">Tipo de servicio<Input value={service} onChange={e=>setService(e.target.value)} maxLength={120}/></label><label className="block text-sm">Ámbito<Input value={scope} onChange={e=>setScope(e.target.value)} maxLength={120}/></label><label className="block text-sm">Inicio de vigencia<Input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label><label className="block text-sm">Vencimiento<Input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label></>}</div><DialogFooter><Button variant="outline" disabled={!!busy} onClick={()=>setEdit(null)}>Cancelar</Button><Button disabled={!!busy} onClick={()=>void save()}>Guardar verificación</Button></DialogFooter></DialogContent></Dialog>
 </CardContent></Card>;
}
