import {useCallback,useEffect,useState} from 'react';
import {Database,ShieldCheck,RotateCcw,RefreshCw,LockKeyhole} from 'lucide-react';
import {supabase} from '@/integrations/supabase/client';
import {Card,CardHeader,CardTitle,CardContent} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Input} from '@/components/ui/input';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {toast} from 'sonner';

type Point={id:string;created_at:string;bytes:number|null;app_revision:string;reason:string;detail:string};
type Job={id:string;kind:string;state:string;created_at:string;detail:string|null};
type Status={points:Point[];jobs:Job[];online:boolean;storageReady:boolean;restoreReady:boolean};
const date=(s:string)=>new Date(s).toLocaleString('es-PE',{timeZone:'America/Lima'});
const labels:Record<string,string>={queued:'En cola',running:'En curso',verified:'Verificado',failed:'Fallido'};
async function call(body:Record<string,unknown>){
 const {data,error}=await supabase.functions.invoke('mirror-backup',{body});
 if(error||data?.error)throw Error(data?.error||'Servicio de espejos no disponible');
 return data;
}
export function MirrorBackupPanel(){
 const [status,setStatus]=useState<Status|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [selected,setSelected]=useState<Point|null>(null);
 const [challenge,setChallenge]=useState('');
 const [email,setEmail]=useState('');
 const [otp,setOtp]=useState('');
 const load=useCallback(async()=>{try{setStatus(await call({action:'status'}));setError('');}catch{setStatus(null);setError('El servicio de espejos no está disponible o no se ha autorizado esta cuenta.');}},[]);
 useEffect(()=>{void load();const timer=window.setInterval(()=>void load(),30000);return()=>window.clearInterval(timer);},[load]);
 const active=status?.jobs.some(j=>j.state==='queued'||j.state==='running');
 async function backup(){setBusy(true);try{await call({action:'backup'});toast.success('Respaldo solicitado');await load();}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}
 function close(){setSelected(null);setChallenge('');setOtp('');setEmail('');}
 async function requestOtp(){if(!selected)return;setBusy(true);try{const d=await call({action:'request_otp',pointId:selected.id});setChallenge(d.challenge);setEmail(d.email);toast.success('Código enviado');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}
 async function restore(){if(!challenge||!/^\d{6}$/.test(otp))return;setBusy(true);try{await call({action:'restore',challenge,otp});toast.success('Volcado aislado autorizado y solicitado');close();await load();}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}}
 return <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-5 w-5"/> Backup espejo</CardTitle><p className="text-xs text-muted-foreground">Tres puntos de recuperación cifrados de PostgreSQL. Los volcados se validan en un destino aislado; no reemplazan automáticamente producción.</p></CardHeader><CardContent className="space-y-4">
  <div className="flex flex-wrap gap-2 items-center"><Badge variant={status?.online&&status?.storageReady?'default':'secondary'}>{status?.online&&status?.storageReady?'Agente conectado':'No verificado'}</Badge><Badge variant="outline">{status?.restoreReady?'Destino de prueba listo':'Destino de prueba no disponible'}</Badge><Button size="sm" variant="outline" onClick={load}><RefreshCw className="w-4 h-4"/></Button></div>
  {error&&<p className="text-sm text-destructive">{error}</p>}
  {[0,1,2].map(i=>{const p=status?.points[i];return <div key={i} className="rounded-lg border p-3 space-y-2"><div className="flex items-center justify-between"><span className="font-semibold flex gap-2 items-center"><Database className="w-4 h-4"/> Espejo {i+1}</span><Badge variant="outline">{p?'Archivo verificado':'Sin copia confirmada'}</Badge></div>{p&&<><p className="text-xs">{date(p.created_at)} · {p.bytes? (p.bytes/1048576).toFixed(2)+' MB':'Tamaño no disponible'} · {p.reason}</p><p className="text-xs text-muted-foreground">Versión: {p.app_revision||'No registrada'} · {p.detail}</p><Button size="sm" variant="outline" disabled={!status?.restoreReady||!!active||busy} onClick={()=>{setSelected(p);setChallenge('');setOtp('');}}><RotateCcw className="w-4 h-4 mr-2"/> Volcar a entorno aislado</Button></>}</div>})}
  <Button className="w-full" disabled={!status?.storageReady||!!active||busy} onClick={backup}>Crear punto de recuperación</Button>
  {!!status?.jobs.length&&<div className="space-y-2"><p className="font-semibold text-sm">Historial de trabajos</p>{status.jobs.map(j=><div key={j.id} className="border rounded p-2 text-xs"><div className="flex justify-between gap-2"><strong>{j.kind==='backup'?'Respaldo':'Volcado aislado'}</strong><Badge variant="outline">{labels[j.state]||j.state}</Badge></div><p>{date(j.created_at)}</p><p className="text-muted-foreground">{j.detail}</p></div>)}</div>}
  <Dialog open={!!selected} onOpenChange={v=>{if(!v&&!busy)close();}}><DialogContent><DialogHeader><DialogTitle>Autorizar volcado con OTP</DialogTitle><DialogDescription>Se restaurará una copia en una base de datos separada. No se eliminarán pedidos ni se sustituirá producción.</DialogDescription></DialogHeader>{selected&&<p className="text-sm">Punto elegido: {date(selected.created_at)}</p>}{challenge?<div className="space-y-2"><p className="text-xs">Código enviado a {email}. Expira en 10 minutos.</p><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={e=>setOtp(e.target.value.replace(/\D/g,''))} placeholder="Código de 6 dígitos"/><Button disabled={busy||otp.length!==6} onClick={restore}><LockKeyhole className="w-4 h-4 mr-2"/> Autorizar volcado</Button></div>:<Button disabled={busy} onClick={requestOtp}>Enviar OTP al correo autorizado</Button>}</DialogContent></Dialog>
 </CardContent></Card>;
}
