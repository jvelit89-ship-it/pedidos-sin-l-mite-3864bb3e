import { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { NAV_ITEMS } from '@/types';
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
  ShoppingBag, ClipboardCheck, ChevronDown, ChevronRight
} from 'lucide-react';
import { cn } from '@/lib/utils';

const iconMap: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard, ShoppingCart, Truck, Package, Box, Users, UserCheck, Bike, Settings, Building2, Map, Route, FileText, Wrench, DollarSign, BookOpen, ShoppingBag, ClipboardCheck,
};

const routePreloaders: Record<string, () => Promise<unknown>> = {
  '/fleet': () => import('@/pages/FleetLogisticsPage'),
  '/companies': () => import('@/pages/CompaniesPage'),
  '/dashboard': () => import('@/pages/DashboardPage'),
  '/orders': () => import('@/pages/OrdersPage'),
  '/deliveries': () => import('@/pages/DeliveriesPage'),
  '/route': () => import('@/pages/RoutePage'),
  '/inventory': () => import('@/pages/InventoryPage'),
  '/purchases': () => import('@/pages/PurchasesPage'),
  '/suppliers': () => import('@/pages/SuppliersPage'),
  '/customers': () => import('@/pages/CustomersPage'),
  '/customers-map': () => import('@/pages/CustomersMapPage'),
  '/hr': () => import('@/pages/HumanResourcesPage'),
  '/hr/agents': () => import('@/pages/HumanResourcesPage'),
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

const hrPaths=['/operarios','/repartidores','/vendedores','/hr/agents','/staff-payroll'];
const isHrPath=(path:string)=>path==='/hr'||path.startsWith('/hr/')||hrPaths.some(p=>path===p||path.startsWith(p+'/'));
const preloadRoute = (path: string) => {
  void routePreloaders[path]?.();
};

export function BottomNavigation() {
  const location = useLocation();
  const { user } = useAuth();
  const { settings } = useSettings();
  if (!user) return null;
  const allowedItems = NAV_ITEMS.filter((item) => item.roles.includes(user.role) || (item.path === '/fleet' && user.email?.toLowerCase() === 'jvelit89@gmail.com'));
  const visibleItems=allowedItems.filter(item=>!hrPaths.includes(item.path)).slice(0,5);
  const hr=allowedItems.find(item=>item.path==='/hr');if(hr&&!visibleItems.some(item=>item.path==='/hr'))visibleItems.push(hr);

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border md:hidden safe-area-bottom">
      <div className="flex items-center justify-around h-16 px-2">
        {visibleItems.map((item) => {
          const Icon = iconMap[item.icon];
          const isActive = item.path==='/hr'?isHrPath(location.pathname):location.pathname === item.path || location.pathname.startsWith(item.path + '/');
          return (
            <NavLink
              key={item.path}
              to={item.path}
              onPointerEnter={() => preloadRoute(item.path)}
              onFocus={() => preloadRoute(item.path)}
              onTouchStart={() => preloadRoute(item.path)}
              className={cn('flex flex-col items-center justify-center flex-1 h-full transition-colors', isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
            >
              <Icon className={cn('w-5 h-5 mb-1', isActive && 'scale-110')} />
              <span className="text-[10px] font-medium">{item.path==='/hr'?(settings.language==='en'?'HR':'RR. HH.'):(settings.language === 'en' ? item.labelEn : item.label)}</span>
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}

export function DesktopSidebar() {
  const location = useLocation();
  const { user, logout } = useAuth();
  const [hrExpanded,setHrExpanded]=useState<boolean|null>(null);
  const { settings } = useSettings();
  if (!user) return null;
  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(user.role) || (item.path === '/fleet' && user.email?.toLowerCase() === 'jvelit89@gmail.com'));

  // Check if impersonating to add top padding
  const isImpersonating = sessionStorage.getItem('is_impersonating') === 'true';

  return (
    <aside className={`hidden md:flex flex-col w-64 h-screen bg-sidebar text-sidebar-foreground fixed left-0 top-0 ${isImpersonating ? 'pt-10' : ''}`}>
      <div className="px-4 py-4 border-b border-sidebar-border">
        <div className="bg-white rounded-xl px-3 py-2 flex items-center justify-center shadow-sm">
          <img
            src="/logo-empresa.jpg"
            alt="Santa María - Industrias Nacionales"
            className="w-full max-w-[200px] h-auto object-contain"
          />
        </div>
      </div>
      <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
        {visibleItems.filter(item=>!hrPaths.includes(item.path)).map((item) => {
          if(item.path==='/hr'){
            const open=hrExpanded??isHrPath(location.pathname);
            return <div key='/hr' className='space-y-1'><div className={cn('flex items-center rounded-lg',isHrPath(location.pathname)?'bg-sidebar-accent':'hover:bg-sidebar-accent')}><NavLink to='/hr' onFocus={()=>preloadRoute('/hr')} className='flex flex-1 items-center gap-3 px-3 py-2.5 min-w-0'><Users className='w-5 h-5 shrink-0'/><span className='font-medium'>{settings.language==='en'?'Human Resources':'Recursos Humanos'}</span></NavLink><button type='button' aria-label={open?'Ocultar submódulos':'Mostrar submódulos'} aria-expanded={open} onClick={()=>setHrExpanded(!open)} className='p-2'>{open?<ChevronDown className='w-4 h-4'/>:<ChevronRight className='w-4 h-4'/>}</button></div>{open&&<div className='ml-4 pl-2 border-l border-sidebar-border space-y-1'>{hrPaths.map(path=>visibleItems.find(i=>i.path===path)).filter((i):i is (typeof visibleItems)[number]=>!!i).map(child=>{const Icon=iconMap[child.icon],active=location.pathname===child.path||location.pathname.startsWith(child.path+'/');return <NavLink key={child.path} to={child.path} onFocus={()=>preloadRoute(child.path)} onPointerEnter={()=>preloadRoute(child.path)} className={cn('flex items-center gap-2 rounded-lg px-2 py-2 text-sm',active?'bg-sidebar-primary text-sidebar-primary-foreground':'hover:bg-sidebar-accent')}><Icon className='w-4 h-4 shrink-0'/>{settings.language==='en'?child.labelEn:child.label}</NavLink>;})}</div>}</div>;
          }
          const Icon = iconMap[item.icon];
          const isActive = item.path==='/hr'?isHrPath(location.pathname):location.pathname === item.path || location.pathname.startsWith(item.path + '/');
          return (
            <NavLink
              key={item.path}
              to={item.path}
              onPointerEnter={() => preloadRoute(item.path)}
              onFocus={() => preloadRoute(item.path)}
              className={cn('flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all', isActive ? 'bg-sidebar-primary text-sidebar-primary-foreground' : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground')}
            >
              <Icon className="w-5 h-5" />
              <span className="font-medium">{settings.language === 'en' ? item.labelEn : item.label}</span>
            </NavLink>
          );
        })}
      </nav>
      <div className="p-4 border-t border-sidebar-border">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-9 h-9 rounded-full bg-sidebar-accent flex items-center justify-center">
            <span className="text-sm font-semibold text-sidebar-accent-foreground">{user.name.charAt(0)}</span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-sidebar-primary-foreground truncate">{user.name}</p>
            <p className="text-xs text-sidebar-foreground/60 capitalize">{user.role}</p>
          </div>
        </div>
        <button onClick={logout} className="w-full px-3 py-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground rounded-lg transition-colors text-left">
          {settings.language === 'en' ? 'Logout' : 'Cerrar Sesión'}
        </button>
      </div>
    </aside>
  );
}
