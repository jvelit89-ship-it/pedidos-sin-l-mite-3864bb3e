import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { NAV_ITEMS, RESTRICTED_SELLER_NAV_ITEMS } from '@/types';
import { useSettings } from '@/contexts/SettingsContext';
import { 
  LayoutDashboard, 
  ShoppingCart, 
  Truck, 
  Package, 
  Box, 
  Users, 
  UserCheck, 
  Bike, 
  Settings,
  Building2,
  Map,
  Route,
  FileText,
  Wrench,
  DollarSign,
  BookOpen,
  ShoppingBag, ClipboardCheck, ChevronDown, ChevronRight, Factory, Wallet, Menu, PanelLeftClose, PanelLeftOpen, LogOut
} from 'lucide-react';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard, ShoppingCart, Truck, Package, Box, Users, UserCheck, Bike, Settings, Building2, Map, Route, FileText, Wrench, DollarSign, BookOpen, ShoppingBag, ClipboardCheck,
};

const routePreloaders: Record<string, () => Promise<unknown>> = {
  ...Object.fromEntries(RESTRICTED_SELLER_NAV_ITEMS.map(item => [item.path, () => import('@/pages/RestrictedSellerPage')])),
  '/fleet': () => import('@/pages/FleetLogisticsPage'),
  '/companies': () => import('@/pages/CompaniesPage'),
  '/dashboard': () => import('@/pages/DashboardPage'),
  '/orders': () => import('@/pages/OrdersPage'),
  '/deliveries': () => import('@/pages/DeliveriesPage'),
  '/route': () => import('@/pages/RoutePage'),
  '/inventory': () => import('@/pages/InventoryPage'),
  '/purchases': () => import('@/pages/PurchasesPage'),
  '/suppliers': () => import('@/pages/SuppliersPage'),
  '/maquila-admin': () => import('@/pages/MaquilaAdminPage'),
  '/customers': () => import('@/pages/CustomersPage'),
  '/customers-map': () => import('@/pages/CustomersMapPage'),
  '/hr': () => import('@/pages/HumanResourcesPage'),
  '/agents': () => import('@/pages/HumanResourcesPage'),
  '/quality': () => import('@/pages/QualityPage'),
  '/staff-payroll': () => import('@/pages/StaffPayrollPage'),
  '/commissions': () => import('@/pages/CommissionsPage'),
  '/vendedores': () => import('@/pages/VendedoresPage'),
  '/repartidores': () => import('@/pages/RepartidoresPage'),
  '/operarios': () => import('@/pages/OperariosPage'),
  '/logs': () => import('@/pages/AuditLogsPage'),
  '/settings': () => import('@/pages/SettingsPage'),
  '/manual': () => import('@/pages/ManualPage'),
};

type Item = (typeof NAV_ITEMS)[number];
const groups = [
  {id:'commercial',label:'Comercial',en:'Commercial',icon:ShoppingCart,paths:['/orders','/customers','/customers-map','/maquila-admin','/seller-restricted/orders','/seller-restricted/customers']},
  {id:'logistics',label:'Logística y distribución',en:'Logistics & distribution',icon:Truck,paths:['/deliveries','/fleet','/route']},
  {id:'production',label:'Producción y abastecimiento',en:'Production & supplies',icon:Factory,paths:['/inventory','/purchases','/suppliers']},
  {id:'quality',label:'Calidad y servicio',en:'Quality & service',icon:ClipboardCheck,paths:['/quality']},
  {id:'hr',label:'Recursos Humanos',en:'Human Resources',icon:Users,paths:['/hr','/operarios','/repartidores','/vendedores','/agents','/commissions','/staff-payroll']},
] as const;
const matches=(current:string,path:string)=>current===path||(path!=='/seller-restricted'&&current.startsWith(path+'/'));
const groupFor=(path:string)=>groups.find(g=>g.paths.some(p=>matches(path,p))||(g.id==='hr'&&matches(path,'/hr/agents')))?.id??null;
const groupPaths=new Set<string>(groups.flatMap(g=>[...g.paths]));
const preloadRoute=(path:string)=>{void routePreloaders[path]?.().catch(()=>{});};
const itemIcon=(item:Item)=>item.path==='/staff-payroll'?Wallet:iconMap[item.icon]||Box;
function permitted(user:NonNullable<ReturnType<typeof useAuth>['user']>){
  if(user.restrictedSeller)return RESTRICTED_SELLER_NAV_ITEMS;
  return NAV_ITEMS.filter(item=>item.roles.includes(user.role)||(item.path==='/fleet'&&user.email?.toLowerCase()==='jvelit89@gmail.com'));
}
function MenuTree({items,language,userId,compact=false,onNavigate,onExpand}:{items:Item[];language:string;userId:string;compact?:boolean;onNavigate?:()=>void;onExpand?:()=>void}){
  const {pathname}=useLocation();
  const key='insanma:nav-group:'+userId;
  // Keep each group independent. A deliberately collapsed group stays closed
  // even when navigating to one of its routes or refreshing the page.
  function readOpened():string[]{
    try{
      const raw=localStorage.getItem(key);
      if(raw!==null){
        try{const parsed=JSON.parse(raw);if(Array.isArray(parsed))return parsed.filter((id):id is string=>typeof id==='string'&&groups.some(g=>g.id===id));}catch{}
        // Migrate the earlier single-group preference, including an empty one.
        return groups.some(g=>g.id===raw)?[raw]:[];
      }
    }catch{}
    const active=groupFor(pathname);return active?[active]:pathname==='/seller-restricted'?['commercial']:[];
  }
  const [opened,setOpened]=useState<string[]>(readOpened);
  useEffect(()=>{
    setOpened(readOpened());
    const sync=(event:Event)=>{
      const detail=(event as CustomEvent<{key:string;opened:string[]}>).detail;
      if(detail?.key===key)setOpened(detail.opened);
    };
    const storage=(event:StorageEvent)=>{if(event.key===key)setOpened(readOpened());};
    window.addEventListener('insanma:nav-groups-change',sync);
    window.addEventListener('storage',storage);
    return()=>{window.removeEventListener('insanma:nav-groups-change',sync);window.removeEventListener('storage',storage);};
  },[key]);
  function changeGroup(id:string,forceOpen=false){
    const next=opened.includes(id)?(forceOpen?opened:opened.filter(g=>g!==id)):[...opened,id];
    setOpened(next);
    try{localStorage.setItem(key,JSON.stringify(next));}catch{}
    window.dispatchEvent(new CustomEvent('insanma:nav-groups-change',{detail:{key,opened:next}}));
  }
  const label=(item:Item)=>language==='en'?item.labelEn:item.label;
  const active=(p:string)=>matches(pathname,p);
  function link(item:Item,child=false){
    const Icon=itemIcon(item);
    const name=item.path==='/hr'?(language==='en'?'Overview':'Vista general'):label(item);
    return <NavLink key={item.path} to={item.path} end={item.path==='/seller-restricted'} title={name} aria-label={name} onClick={onNavigate} onPointerEnter={()=>preloadRoute(item.path)} onFocus={()=>preloadRoute(item.path)} className={cn('flex items-center rounded-lg transition-colors',compact?'justify-center p-3':child?'gap-2 px-3 py-2 text-sm':'gap-3 px-3 py-2.5 font-medium',active(item.path)?'bg-sidebar-primary text-sidebar-primary-foreground':'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}><Icon className={cn('shrink-0',child?'w-4 h-4':'w-5 h-5')}/>{!compact&&<span>{name}</span>}</NavLink>;
  }
  const top=items.filter(i=>i.path==='/companies'||i.path==='/dashboard'||i.path==='/seller-restricted');
  const bottom=items.filter(i=>!groupPaths.has(i.path)&&!top.some(t=>t.path===i.path));
  return <>
    {top.map(i=>link(i))}
    {groups.map(g=>{
      const children=g.paths.map(p=>items.find(i=>i.path===p)).filter((i):i is Item=>!!i);
      if(!children.length)return null;
      const selected=groupFor(pathname)===g.id,open=opened.includes(g.id);
      const name=language==='en'?g.en:g.label;
      return <div key={g.id} className="space-y-1">
        <button type="button" title={name} aria-label={name} aria-expanded={!compact&&open} onClick={()=>{if(compact){onExpand?.();changeGroup(g.id,true);}else changeGroup(g.id);}} className={cn('w-full flex items-center rounded-lg text-left transition-colors',compact?'justify-center p-3':'gap-3 px-3 py-2.5',selected?'bg-sidebar-accent text-sidebar-accent-foreground':'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}><g.icon className="w-5 h-5 shrink-0 text-[#1784AD]"/>{!compact&&<><span className="flex-1 min-w-0 font-medium leading-tight">{name}</span>{open?<ChevronDown className="w-4 h-4 shrink-0 text-[#1784AD]"/>:<ChevronRight className="w-4 h-4 shrink-0 text-[#1784AD]"/>}</>}</button>
        {!compact&&open&&<div className="ml-5 pl-2 border-l border-sidebar-border space-y-1">{children.map(i=>link(i,true))}</div>}
      </div>;
    })}
    {!!bottom.length&&<div className="border-t border-sidebar-border my-2 pt-2 space-y-1">{bottom.map(i=>link(i))}</div>}
  </>;
}

export function BottomNavigation(){
  const location=useLocation();
  const {user,logout}=useAuth();
  const {settings}=useSettings();
  const [open,setOpen]=useState(false);
  if(!user)return null;
  const items=permitted(user);
  const quick=items.filter(i=>i.path!=='/hr').slice(0,4);
  const en=settings.language==='en';
  return <nav className="fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border md:hidden safe-area-bottom">
    <div className="flex items-center justify-around h-16 px-2">
      {quick.map(item=>{const Icon=itemIcon(item),active=matches(location.pathname,item.path);return <NavLink key={item.path} to={item.path} end={item.path==='/seller-restricted'} onTouchStart={()=>preloadRoute(item.path)} onFocus={()=>preloadRoute(item.path)} className={cn('flex flex-col items-center justify-center flex-1 min-w-0 h-full transition-colors',active?'text-primary':'text-muted-foreground hover:text-foreground')}><Icon className="w-5 h-5 mb-1"/><span className="text-[10px] font-medium truncate max-w-full">{en?item.labelEn:item.label}</span></NavLink>;})}
      <button type="button" aria-label={en?'All modules':'Todos los módulos'} aria-expanded={open} onClick={()=>setOpen(true)} className={cn('flex flex-col items-center justify-center flex-1 h-full',open||!quick.some(i=>matches(location.pathname,i.path))?'text-primary':'text-muted-foreground')}><Menu className="w-5 h-5 mb-1"/><span className="text-[10px] font-medium">{en?'Menu':'Menú'}</span></button>
    </div>
    <Sheet open={open} onOpenChange={setOpen}><SheetContent side="left" className="p-0 w-[85%] max-w-sm flex flex-col bg-sidebar text-sidebar-foreground"><div className="px-4 py-5 border-b border-sidebar-border"><SheetTitle className="text-sidebar-foreground">{en?'All modules':'Módulos INSANMA'}</SheetTitle><SheetDescription className="text-sidebar-foreground/70">{en?'Choose your work area':'Selecciona tu área de trabajo'}</SheetDescription></div><div className="flex-1 overflow-y-auto px-3 py-3 space-y-1"><MenuTree items={items} language={settings.language} userId={user.id} onNavigate={()=>setOpen(false)}/></div><div className="p-3 border-t border-sidebar-border"><button type="button" className="flex items-center gap-2 rounded-lg px-3 py-2 w-full hover:bg-sidebar-accent" onClick={()=>{setOpen(false);logout();}}><LogOut className="w-4 h-4"/>{en?'Logout':'Cerrar sesión'}</button></div></SheetContent></Sheet>
  </nav>;
}

export function DesktopSidebar({collapsed=false,onToggle}:{collapsed?:boolean;onToggle?:()=>void}){
  const {user,logout}=useAuth();
  const {settings}=useSettings();
  if(!user)return null;
  const visibleItems=permitted(user);
  const isImpersonating=sessionStorage.getItem('is_impersonating')==='true';
  const en=settings.language==='en';
  return <aside className={cn('hidden md:flex flex-col h-screen bg-sidebar text-sidebar-foreground fixed left-0 top-0 transition-[width] duration-200',collapsed?'w-16':'w-64',isImpersonating?'pt-10':'')}>
    <div className={cn('border-b border-sidebar-border',collapsed?'p-2':'px-4 py-4')}>
      {!collapsed&&<div className="bg-white rounded-xl px-3 py-2 flex items-center justify-center shadow-sm"><img src="/logo-empresa.jpg" alt="Santa María - Industrias Nacionales" className="w-full max-w-[200px] h-auto object-contain"/></div>}
      <button type="button" onClick={onToggle} title={collapsed?(en?'Expand menu':'Expandir menú'):(en?'Collapse menu':'Contraer menú')} aria-label={collapsed?'Expandir menú':'Contraer menú'} className={cn('flex items-center justify-center rounded-md hover:bg-sidebar-accent p-2',collapsed?'w-full':'ml-auto mt-2')}>{collapsed?<PanelLeftOpen className="w-5 h-5"/>:<PanelLeftClose className="w-5 h-5"/>}</button>
    </div>
    <nav className={cn('flex-1 py-3 space-y-1 overflow-y-auto',collapsed?'px-2':'px-3')}><MenuTree items={visibleItems} language={settings.language} userId={user.id} compact={collapsed} onExpand={onToggle}/></nav>
    <div className={cn('border-t border-sidebar-border',collapsed?'p-2':'p-4')}>
      {!collapsed&&<div className="flex items-center gap-3 mb-3"><div className="w-9 h-9 rounded-full bg-sidebar-accent flex items-center justify-center shrink-0"><span className="text-sm font-semibold text-sidebar-accent-foreground">{user.name.charAt(0)}</span></div><div className="flex-1 min-w-0"><p className="text-sm font-medium truncate">{user.name}</p><p className="text-xs text-sidebar-foreground/60 capitalize">{(user.restrictedSeller ? (en?'Restricted seller':'Vendedor restringido') : user.role)}</p></div></div>}
      <button type="button" onClick={logout} title={en?'Logout':'Cerrar sesión'} aria-label={en?'Logout':'Cerrar sesión'} className={cn('w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-sidebar-accent rounded-lg',collapsed?'justify-center':'')}><LogOut className="w-4 h-4 shrink-0"/>{!collapsed&&(en?'Logout':'Cerrar Sesión')}</button>
    </div>
  </aside>;
}
