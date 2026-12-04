import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Users, Wrench, Bike, UserCheck, ClipboardCheck, Wallet, DollarSign, ArrowRight, ArrowLeft, RefreshCw, Plus, Pencil, LogIn, Mail, Phone, Search, Eye, EyeOff, Copy, Trash2, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { motion } from 'framer-motion';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
const modules=[
 {path:'/operarios',title:'Operarios',description:'Personal de producción y sus cuentas de acceso.',icon:Wrench,roles:['admin']},
 {path:'/repartidores',title:'Repartidores',description:'Personal de distribución y entregas.',icon:Bike,roles:['admin']},
 {path:'/vendedores',title:'Vendedores',description:'Equipo comercial y sus cuentas de acceso.',icon:UserCheck,roles:['admin']},
 {path:'/agents',title:'Agentes de calidad',description:'Personal encargado de visitas y atención al cliente.',icon:ClipboardCheck,roles:['admin','superadmin']},
 {path:'/commissions',title:'Comisiones',description:'Comisiones generadas por ventas, reparto y producción.',icon:DollarSign,roles:['admin']},
 {path:'/staff-payroll',title:'Personal y pagos',description:'Fichas laborales, remuneraciones y liquidaciones quincenales.',icon:Wallet,roles:['admin','superadmin']},
];
type Agent={user_id:string;name:string|null;email:string|null;phone:string|null;active:boolean;access_verified_at:string|null};
export default function HumanResourcesPage(){
 const {user}=useAuth();const location=useLocation();
 const allowed=user?.role==='admin'||user?.role==='superadmin';
 const agentsPage=location.pathname==='/agents';
 const [agents,setAgents]=useState<Agent[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{if(!allowed||!agentsPage)return;let alive=true;setLoading(true);setError('');setAgents([]);
  (async()=>{try{const {data,error}=await (supabase as any).rpc('hr_quality_agents');if(error)throw Error(error.message);if(alive)setAgents(data||[]);}catch(e){if(alive)setError((e as Error).message);}finally{if(alive)setLoading(false);}})();
  return()=>{alive=false;};},[allowed,agentsPage,user?.id,user?.companyId,revision]);
 const [modal,setModal]=useState<'create'|'edit'|null>(null),[target,setTarget]=useState<Agent|null>(null),[name,setName]=useState(''),[email,setEmail]=useState(''),[phone,setPhone]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[formError,setFormError]=useState('');
 const [search,setSearch]=useState(''),[showPassword,setShowPassword]=useState(false),[active,setActive]=useState(true);
 const filteredAgents=agents.filter(a=>[a.name,a.email,a.phone].some(v=>(v||'').toLowerCase().includes(search.trim().toLowerCase())));
 function makePassword(){setPassword(crypto.randomUUID().replaceAll('-','').slice(0,20)+'Aa1!');setShowPassword(true);}
 async function copyPassword(){try{await navigator.clipboard.writeText(password);toast.success('Contraseña copiada');}catch{toast.error('No se pudo copiar la contraseña');}}
 function open(mode:'create'|'edit',a?:Agent){setTarget(a||null);setName(a?.name||'');setEmail(a?.email||'');setPhone(a?.phone||'');setPassword('');setShowPassword(false);setActive(a? a.access_verified_at? a.active:true:true);setFormError('');setModal(mode);}
 async function invokeAgent(body:Record<string,unknown>){
  const {data,error}=await supabase.functions.invoke('hr-quality-agent',{body});
  if(error){let message=error.message;try{const result=await error.context?.json();if(result?.error)message=result.error;}catch{}throw Error(message);}
  if(!data?.success)throw Error(data?.error||'No se pudo confirmar la cuenta');
 }
 async function submit(){
  if(busy||!modal)return;
  if((modal==='create'||password)&&(password.length<12||new TextEncoder().encode(password).length>72)){setFormError('La contraseña debe tener al menos 12 caracteres y no superar 72 bytes.');return;}
  if(modal==='edit'&&target&&!target.access_verified_at&&active&&!password){setFormError('Para habilitar esta cuenta pendiente, introduce una nueva contraseña y guarda.');return;}
  setBusy(true);setFormError('');
  let passwordChanged=false;
  try{
   if(modal==='edit'&&target){
    if(password){await invokeAgent({action:'password',agentId:target.user_id,password});passwordChanged=true;setPassword('');}
    const {error}=await (supabase as any).rpc('hr_quality_agent_update',{p_agent:target.user_id,p_name:name,p_phone:phone,p_active:active});
    if(error)throw Error(error.message);
   }else{
    await invokeAgent({action:'create',name,email,phone,password});
   }
   setPassword('');setModal(null);toast.success(modal==='create'?'Agente creado y acceso verificado':'Datos actualizados');
  }catch(e){setFormError((passwordChanged?'Contraseña actualizada; falta guardar los datos o el estado. ':'')+(e as Error).message);}
  finally{setBusy(false);setRevision(v=>v+1);}
 }
 async function toggle(a:Agent){
  if(busy||(!a.active&&!a.access_verified_at))return;
  setBusy(true);try{const {error}=await (supabase as any).rpc('hr_quality_agent_update',{p_agent:a.user_id,p_name:a.name||'Agente',p_phone:a.phone||'',p_active:!a.active});if(error)throw Error(error.message);toast.success(a.active?'Acceso desactivado':'Acceso reactivado');setRevision(v=>v+1);}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 if(!allowed)return <Navigate to={user?.role==='calidad'?'/quality':'/dashboard'} replace/>;
 return <div className="p-4 md:p-6 space-y-5">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">INSANMA · Administración</p><h1 className="flex items-center gap-2 text-2xl md:text-3xl font-bold">{agentsPage?<ClipboardCheck className="w-7 h-7"/>:<Users className="w-7 h-7"/>}{agentsPage?'Agentes de calidad':'Recursos Humanos'}</h1><p className="text-sm text-muted-foreground mt-1">{agentsPage?'Directorio del equipo de Calidad.':'Centraliza los equipos operativos y las remuneraciones del personal.'}</p></div>{agentsPage&&<Button variant="outline" asChild><Link to="/hr"><ArrowLeft className="w-4 h-4 mr-2"/> Recursos Humanos</Link></Button>}</header>
  {agentsPage?<>
   <Card><CardContent className="p-4"><div className="flex flex-wrap items-center gap-3"><div className="relative flex-1 min-w-[180px]"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"/><Input placeholder="Buscar agente..." value={search} onChange={e=>setSearch(e.target.value)} className="pl-9"/></div><Button variant="outline" disabled={loading||busy} onClick={()=>setRevision(v=>v+1)}><RefreshCw className={'h-4 w-4 mr-2 '+(loading?'animate-spin':'')}/> Actualizar</Button><Button disabled={busy} onClick={()=>open('create')}><Plus className="h-4 w-4 mr-2"/> Nuevo agente</Button></div></CardContent></Card>
   {loading?<div className="text-center py-12"><div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto"/></div>:error?<Card><CardContent className="p-4 text-sm text-destructive" role="alert">{error}</CardContent></Card>:filteredAgents.length===0?<Card><CardContent className="py-12 text-center"><UserCheck className="w-16 h-16 mx-auto mb-4 text-muted-foreground/50"/><p className="text-muted-foreground">{agents.length?'No se encontraron agentes.':'No hay agentes registrados.'}</p></CardContent></Card>:<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
    {filteredAgents.map((a,i)=><motion.div key={a.user_id} initial={{opacity:0}} animate={{opacity:1}} transition={{delay:i*.03}}><Card className="card-interactive"><CardContent className="p-4"><div className="flex items-start justify-between gap-1"><div className="flex-1 min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="font-semibold truncate">{a.name||'Sin nombre'}</p><span className={'px-2 py-0.5 text-xs rounded-full '+(!a.access_verified_at?'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200':a.active?'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200':'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200')}>{!a.access_verified_at?'Pendiente':a.active?'Activo':'Inactivo'}</span></div><div className="mt-2 space-y-1 text-sm text-muted-foreground"><div className="flex items-center gap-2"><Mail className="w-3.5 h-3.5 shrink-0"/><span className="truncate">{a.email||'—'}</span></div><div className="flex items-center gap-2"><Phone className="w-3.5 h-3.5 shrink-0"/><span>{a.phone||'—'}</span></div></div></div><div className="flex gap-1 shrink-0">
     <Button variant="ghost" size="icon" asChild><Link to={'/quality?previewAgent='+encodeURIComponent(a.user_id)} title="Ingresar en vista de agente (supervisión)" aria-label="Ingresar en vista de agente"><LogIn className="w-4 h-4 text-blue-600"/></Link></Button>
     <Button variant="ghost" size="icon" disabled={busy} onClick={()=>open('edit',a)} title="Editar agente" aria-label="Editar agente"><Pencil className="w-4 h-4"/></Button>
     <AlertDialog><AlertDialogTrigger asChild><Button variant="ghost" size="icon" disabled={busy||(!a.active&&!a.access_verified_at)} title={a.active?'Desactivar agente':'Reactivar agente'} aria-label={a.active?'Desactivar agente':'Reactivar agente'}>{a.active?<Trash2 className="w-4 h-4 text-destructive"/>:<RotateCcw className="w-4 h-4 text-primary"/>}</Button></AlertDialogTrigger><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{a.active?'¿Desactivar agente?':'¿Reactivar agente?'}</AlertDialogTitle><AlertDialogDescription>{a.active?'Se bloqueará el acceso de '+a.name+' y se cerrará su jornada activa. Su historial se conservará.':'Se restablecerá el acceso de '+a.name+' al módulo Calidad y visitas.'}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel><AlertDialogAction onClick={()=>void toggle(a)}>{a.active?'Desactivar':'Reactivar'}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div></div>{!a.access_verified_at&&<p className="mt-2 text-xs text-amber-700 dark:text-amber-400">Edita el agente y establece una contraseña para verificar su acceso.</p>}</CardContent></Card></motion.div>)}
   </div>}
   <Button variant="outline" asChild><Link to="/quality">Ir a Calidad y visitas <ArrowRight className="ml-2 h-4 w-4"/></Link></Button>
  </>:<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{modules.filter(m=>m.roles.includes(user!.role)).map(m=><Card key={m.path} className="hover:shadow-sm transition-shadow"><CardHeader className="pb-3"><div className="w-11 h-11 rounded-xl bg-primary/10 text-primary grid place-items-center mb-2"><m.icon className="w-6 h-6"/></div><CardTitle className="text-lg">{m.title}</CardTitle><p className="text-sm text-muted-foreground">{m.description}</p></CardHeader><CardContent><Button className="w-full justify-between" variant="outline" asChild><Link to={m.path}>Abrir módulo<ArrowRight className="w-4 h-4"/></Link></Button></CardContent></Card>)}</div>}
  <Dialog open={!!modal} onOpenChange={v=>{if(!v&&!busy){setModal(null);setPassword('');setShowPassword(false);}}}><DialogContent><DialogHeader><DialogTitle>{modal==='create'?'Nuevo agente de calidad':'Editar agente de calidad'}</DialogTitle></DialogHeader>
  <form className="space-y-4" onSubmit={e=>{e.preventDefault();void submit();}}>
   <div className="space-y-2"><Label>Nombre *</Label><Input required maxLength={200} value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></div>
   <div className="space-y-2"><Label>Email *</Label><Input type="email" required maxLength={254} readOnly={modal==='edit'} disabled={busy} value={email} onChange={e=>setEmail(e.target.value)}/></div>
   <div className="space-y-2"><Label>Teléfono *</Label><Input required maxLength={40} value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy}/></div>
   <div className="space-y-2"><Label>{modal==='edit'?'Nueva Contraseña (opcional)':'Contraseña *'}</Label><div className="flex gap-2"><div className="relative flex-1"><Input type={showPassword?'text':'password'} className="pr-10" autoComplete="new-password" required={modal==='create'} minLength={12} maxLength={72} placeholder={modal==='edit'?'Dejar vacío para no cambiar':'Mínimo 12 caracteres'} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/><Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full" aria-label={showPassword?'Ocultar contraseña':'Mostrar contraseña'} onClick={()=>setShowPassword(v=>!v)}>{showPassword?<EyeOff className="w-4 h-4"/>:<Eye className="w-4 h-4"/>}</Button></div><Button type="button" variant="outline" size="icon" disabled={busy} onClick={makePassword} title="Generar contraseña segura" aria-label="Generar contraseña segura"><RefreshCw className="w-4 h-4"/></Button>{password&&<Button type="button" variant="outline" size="icon" onClick={()=>void copyPassword()} title="Copiar contraseña" aria-label="Copiar contraseña"><Copy className="w-4 h-4"/></Button>}</div><p className="text-xs text-muted-foreground">{modal==='edit'?'Ingresa una nueva contraseña solo si deseas cambiarla':'Usa el botón de refrescar para generar una contraseña segura'}</p></div>
   {modal==='edit'?<><div className="flex items-center justify-between"><Label htmlFor="agent-active">Activo</Label><Switch id="agent-active" checked={active} onCheckedChange={setActive} disabled={busy}/></div>{target&&!target.access_verified_at&&<p className="text-xs text-amber-700 dark:text-amber-400">Cuenta pendiente: asigna una contraseña para verificar y habilitar el acceso.</p>}</>:<p className="text-xs text-muted-foreground">Privilegio exclusivo de Calidad. La cuenta se activa después de verificar sus permisos.</p>}
   {formError&&<p role="alert" className="text-sm text-destructive">{formError}</p>}
   <Button type="submit" disabled={busy} className="w-full">{busy?'Guardando...':modal==='create'?'Crear':'Guardar'}</Button>
  </form></DialogContent></Dialog>
 </div>;
}
