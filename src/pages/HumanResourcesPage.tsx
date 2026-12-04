import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Users, Wrench, Bike, UserCheck, ClipboardCheck, Wallet, ArrowRight, ShieldCheck, ArrowLeft, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
const modules=[
 {path:'/operarios',title:'Operarios',description:'Personal de producción y sus cuentas de acceso.',icon:Wrench,roles:['admin']},
 {path:'/repartidores',title:'Repartidores',description:'Personal de distribución y entregas.',icon:Bike,roles:['admin']},
 {path:'/vendedores',title:'Vendedores',description:'Equipo comercial y sus cuentas de acceso.',icon:UserCheck,roles:['admin']},
 {path:'/hr/agents',title:'Agentes de calidad',description:'Personal encargado de visitas y atención al cliente.',icon:ClipboardCheck,roles:['admin','superadmin']},
 {path:'/staff-payroll',title:'Personal y pagos',description:'Fichas laborales, remuneraciones y liquidaciones quincenales.',icon:Wallet,roles:['admin','superadmin']},
];
type Agent={user_id:string;name:string|null;email:string|null;phone:string|null;active:boolean};
export default function HumanResourcesPage(){
 const {user}=useAuth();const location=useLocation();
 const allowed=user?.role==='admin'||user?.role==='superadmin';
 const agentsPage=location.pathname==='/hr/agents';
 const [agents,setAgents]=useState<Agent[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[revision,setRevision]=useState(0);
 useEffect(()=>{if(!allowed||!agentsPage)return;let alive=true;setLoading(true);setError('');setAgents([]);
  (async()=>{try{const {data,error}=await (supabase as any).rpc('hr_quality_agents');if(error)throw Error(error.message);if(alive)setAgents(data||[]);}catch(e){if(alive)setError((e as Error).message);}finally{if(alive)setLoading(false);}})();
  return()=>{alive=false;};},[allowed,agentsPage,user?.id,user?.companyId,revision]);
 if(!allowed)return <Navigate to={user?.role==='calidad'?'/quality':'/dashboard'} replace/>;
 return <div className="p-4 md:p-6 space-y-5">
  <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-primary">INSANMA · Administración</p><h1 className="flex items-center gap-2 text-2xl md:text-3xl font-bold">{agentsPage?<ClipboardCheck className="w-7 h-7"/>:<Users className="w-7 h-7"/>}{agentsPage?'Agentes de calidad':'Recursos Humanos'}</h1><p className="text-sm text-muted-foreground mt-1">{agentsPage?'Directorio del equipo de Calidad.':'Centraliza los equipos operativos y las remuneraciones del personal.'}</p></div>{agentsPage&&<Button variant="outline" asChild><Link to="/hr"><ArrowLeft className="w-4 h-4 mr-2"/> Recursos Humanos</Link></Button>}</header>
  {agentsPage?<><Card><CardHeader><CardTitle className="text-base flex justify-between items-center">Directorio de agentes<Button variant="outline" size="sm" disabled={loading} onClick={()=>setRevision(v=>v+1)}><RefreshCw className="h-4 w-4 mr-2"/> Actualizar</Button></CardTitle></CardHeader><CardContent className="space-y-3">
  {loading?<p className="text-sm text-muted-foreground">Consultando agentes...</p>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:!agents.length?<p className="text-sm text-muted-foreground">No hay agentes registrados.</p>:<div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-muted-foreground"><tr><th className="p-2">Nombre</th><th className="p-2">Correo</th><th className="p-2">Teléfono</th><th className="p-2">Estado</th></tr></thead><tbody>{agents.map(a=><tr key={a.user_id} className="border-t"><td className="p-2 font-medium">{a.name||'Sin nombre'}</td><td className="p-2">{a.email||'—'}</td><td className="p-2">{a.phone||'—'}</td><td className="p-2">{a.active?'Habilitado':'Deshabilitado'}</td></tr>)}</tbody></table></div>}
  <div className="rounded-lg border p-3 text-sm flex gap-2 items-start"><ShieldCheck className="h-5 w-5 shrink-0 text-primary"/><p>El alta de nuevas cuentas permanece bloqueada hasta completar la verificación de permisos del servidor. No se deben crear agentes con el rol de vendedor.</p></div>
  <Button variant="outline" asChild><Link to="/quality">Ir a Calidad y visitas <ArrowRight className="ml-2 h-4 w-4"/></Link></Button>
  </CardContent></Card></>:<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{modules.filter(m=>m.roles.includes(user!.role)).map(m=><Card key={m.path} className="hover:shadow-sm transition-shadow"><CardHeader className="pb-3"><div className="w-11 h-11 rounded-xl bg-primary/10 text-primary grid place-items-center mb-2"><m.icon className="w-6 h-6"/></div><CardTitle className="text-lg">{m.title}</CardTitle><p className="text-sm text-muted-foreground">{m.description}</p></CardHeader><CardContent><Button className="w-full justify-between" variant="outline" asChild><Link to={m.path}>Abrir módulo<ArrowRight className="w-4 h-4"/></Link></Button></CardContent></Card>)}</div>}
 </div>;
}
