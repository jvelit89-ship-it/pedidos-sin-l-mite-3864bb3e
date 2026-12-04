import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Users, Wrench, Bike, UserCheck, ClipboardCheck, Wallet, ArrowRight, ShieldCheck, ArrowLeft, RefreshCw, Plus, Pencil, KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
const modules=[
 {path:'/operarios',title:'Operarios',description:'Personal de producción y sus cuentas de acceso.',icon:Wrench,roles:['admin']},
 {path:'/repartidores',title:'Repartidores',description:'Personal de distribución y entregas.',icon:Bike,roles:['admin']},
 {path:'/vendedores',title:'Vendedores',description:'Equipo comercial y sus cuentas de acceso.',icon:UserCheck,roles:['admin']},
 {path:'/agents',title:'Agentes de calidad',description:'Personal encargado de visitas y atención al cliente.',icon:ClipboardCheck,roles:['admin','superadmin']},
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
 const [modal,setModal]=useState<'create'|'edit'|'password'|null>(null),[target,setTarget]=useState<Agent|null>(null),[name,setName]=useState(''),[email,setEmail]=useState(''),[phone,setPhone]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[formError,setFormError]=useState('');
 function open(mode:'create'|'edit'|'password',a?:Agent){setTarget(a||null);setName(a?.name||'');setEmail(a?.email||'');setPhone(a?.phone||'');setPassword('');setFormError('');setModal(mode);}
 async function submit(){
  if(busy)return;if(modal!=='edit'&&(password.length<12||new TextEncoder().encode(password).length>72)){setFormError('La contraseña debe tener al menos 12 caracteres y no superar 72 bytes.');return;}setBusy(true);setFormError('');
  try{
   if(modal==='edit'&&target){const {error}=await (supabase as any).rpc('hr_quality_agent_update',{p_agent:target.user_id,p_name:name,p_phone:phone,p_active:target.active});if(error)throw Error(error.message);}
   else{
    const {data,error}=await supabase.functions.invoke('hr-quality-agent',{body:modal==='create'?{action:'create',name,email,phone,password}:{action:'password',agentId:target?.user_id,password}});
    if(error){let message=error.message;try{const body=await error.context?.json();if(body?.error)message=body.error;}catch{}throw Error(message);}
    if(!data?.success)throw Error(data?.error||'No se pudo confirmar la cuenta');
   }
   setPassword('');setModal(null);toast.success(modal==='create'?'Agente creado y acceso verificado':modal==='password'?'Contraseña actualizada':'Datos actualizados');
  }catch(e){setFormError((e as Error).message);}
  finally{setBusy(false);setRevision(v=>v+1);}
 }
 async function toggle(a:Agent){
  if(busy||(!a.active&&!a.access_verified_at))return;
  if(!window.confirm(a.active?'¿Desactivar el acceso de este agente? Su historial se conservará.':'¿Reactivar el acceso de este agente?'))return;
  setBusy(true);try{const {error}=await (supabase as any).rpc('hr_quality_agent_update',{p_agent:a.user_id,p_name:a.name||'Agente',p_phone:a.phone||'',p_active:!a.active});if(error)throw Error(error.message);toast.success(a.active?'Acceso desactivado':'Acceso reactivado');setRevision(v=>v+1);}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 if(!allowed)return <Navigate to={user?.role==='calidad'?'/quality':'/dashboard'} replace/>;
 return <div className="p-4 md:p-6 space-y-5">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">INSANMA · Administración</p><h1 className="flex items-center gap-2 text-2xl md:text-3xl font-bold">{agentsPage?<ClipboardCheck className="w-7 h-7"/>:<Users className="w-7 h-7"/>}{agentsPage?'Agentes de calidad':'Recursos Humanos'}</h1><p className="text-sm text-muted-foreground mt-1">{agentsPage?'Directorio del equipo de Calidad.':'Centraliza los equipos operativos y las remuneraciones del personal.'}</p></div>{agentsPage&&<Button variant="outline" asChild><Link to="/hr"><ArrowLeft className="w-4 h-4 mr-2"/> Recursos Humanos</Link></Button>}</header>
  {agentsPage?<><Card><CardHeader><CardTitle className="text-base flex justify-between items-center">Directorio de agentes<div className="flex gap-2 flex-wrap"><Button variant="outline" size="sm" disabled={loading||busy} onClick={()=>setRevision(v=>v+1)}><RefreshCw className="h-4 w-4 mr-2"/> Actualizar</Button><Button size="sm" disabled={busy} onClick={()=>open('create')}><Plus className="h-4 w-4 mr-2"/> Nuevo agente</Button></div></CardTitle></CardHeader><CardContent className="space-y-3">
  {loading?<p className="text-sm text-muted-foreground">Consultando agentes...</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:!agents.length?<p className="text-sm text-muted-foreground">No hay agentes registrados.</p>:<div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Nombre</th><th className="p-2">Correo</th><th className="p-2">Teléfono</th><th className="p-2">Estado</th><th className="p-2">Acciones</th></tr></thead><tbody>{agents.map(a=><tr key={a.user_id} className="border-t"><td className="p-2 font-medium">{a.name||'Sin nombre'}</td><td className="p-2">{a.email||'—'}</td><td className="p-2">{a.phone||'—'}</td><td className="p-2">{!a.access_verified_at?'Pendiente de verificación':a.active?'Habilitado':'Deshabilitado'}</td><td className="p-2"><div className="flex gap-2 flex-wrap"><Button variant="outline" size="sm" disabled={busy} onClick={()=>open('edit',a)}><Pencil className="h-3.5 w-3.5 mr-1"/>Editar</Button><Button variant="outline" size="sm" disabled={busy} onClick={()=>open('password',a)}><KeyRound className="h-3.5 w-3.5 mr-1"/>Cambiar contraseña</Button><Button variant="outline" size="sm" disabled={busy||(!a.active&&!a.access_verified_at)} onClick={()=>void toggle(a)}>{a.active?'Desactivar':'Activar'}</Button></div></td></tr>)}</tbody></table></div>}
  <div className="rounded-lg border p-3 text-sm flex gap-2 items-start"><ShieldCheck className="h-5 w-5 shrink-0 text-primary"/><p>El rol Calidad se asigna automáticamente. La cuenta se habilita solo si supera las comprobaciones de acceso. Si queda pendiente, utiliza Cambiar contraseña para reintentar la verificación. El agente solo podrá utilizar Calidad y visitas.</p></div>
  <Button variant="outline" asChild><Link to="/quality">Ir a Calidad y visitas <ArrowRight className="ml-2 h-4 w-4"/></Link></Button>
  </CardContent></Card></>:<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{modules.filter(m=>m.roles.includes(user!.role)).map(m=><Card key={m.path} className="hover:shadow-sm transition-shadow"><CardHeader className="pb-3"><div className="w-11 h-11 rounded-xl bg-primary/10 text-primary grid place-items-center mb-2"><m.icon className="w-6 h-6"/></div><CardTitle className="text-lg">{m.title}</CardTitle><p className="text-sm text-muted-foreground">{m.description}</p></CardHeader><CardContent><Button className="w-full justify-between" variant="outline" asChild><Link to={m.path}>Abrir módulo<ArrowRight className="w-4 h-4"/></Link></Button></CardContent></Card>)}</div>}
  <Dialog open={!!modal} onOpenChange={v=>{if(!v&&!busy){setModal(null);setPassword('');}}}><DialogContent><DialogHeader><DialogTitle>{modal==='create'?'Nuevo agente de calidad':modal==='edit'?'Editar agente':'Cambiar contraseña'}</DialogTitle><DialogDescription>{modal==='create'?'Se creará un usuario exclusivo del módulo Calidad y visitas. El acceso se comprueba antes de habilitarlo.':modal==='password'?'Establece una nueva contraseña de acceso. Si la cuenta está pendiente, se verificará nuevamente.':'Actualiza los datos del agente.'}</DialogDescription></DialogHeader>
  <form className="space-y-3" onSubmit={e=>{e.preventDefault();void submit();}}>
   {modal!=='password'&&<><Label>Nombre completo</Label><Input required maxLength={200} value={name} onChange={e=>setName(e.target.value)} disabled={busy}/><Label>Correo electrónico</Label><Input type="email" required maxLength={254} disabled={busy||modal==='edit'} value={email} onChange={e=>setEmail(e.target.value)}/><Label>Teléfono</Label><Input maxLength={40} value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy}/></>}
   {modal!=='edit'&&<><Label>Contraseña de acceso (12 a 72 caracteres ASCII)</Label><Input type="password" autoComplete="new-password" required minLength={12} maxLength={72} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></>}
   <div className="rounded-md border p-2 text-sm flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-primary"/> Privilegio exclusivo: Calidad</div>
   {formError&&<p role="alert" className="text-sm text-destructive">{formError}</p>}
   <Button type="submit" disabled={busy} className="w-full">{busy?'Procesando y verificando…':modal==='create'?'Crear agente':modal==='password'?'Guardar contraseña':'Guardar cambios'}</Button>
  </form></DialogContent></Dialog>
 </div>;
}
