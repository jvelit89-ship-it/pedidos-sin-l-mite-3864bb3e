import { lazy, ReactNode, Suspense, useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { isRestrictedSellerRoute } from '@/types';
import { OfflineBanner } from '@/components/SyncIndicator';
import { AppFooter } from '@/components/AppFooter';
import { Loader2 } from 'lucide-react';

const DesktopSidebar = lazy(() =>
  import('@/components/Navigation').then((module) => ({ default: module.DesktopSidebar }))
);
const BottomNavigation = lazy(() =>
  import('@/components/Navigation').then((module) => ({ default: module.BottomNavigation }))
);
const ImpersonationBanner = lazy(() =>
  import('@/components/ImpersonationBanner').then((module) => ({ default: module.ImpersonationBanner }))
);
const RepartidorBlockOverlay = lazy(() =>
  import('@/components/RepartidorBlockOverlay').then((module) => ({ default: module.RepartidorBlockOverlay }))
);
const SellerDeliveryNotificationWatcher = lazy(() =>
  import('@/components/SellerDeliveryNotificationWatcher').then((module) => ({ default: module.SellerDeliveryNotificationWatcher }))
);
const InternalChatDock = lazy(() => import('@/components/InternalChatDock'));

interface AppLayoutProps {
  children: ReactNode;
}

function SellerRestrictedRedirect(){const navigate=useNavigate();useEffect(()=>{navigate('/seller-restricted',{replace:true});},[navigate]);return null;}
function QualityRedirect(){const navigate=useNavigate();useEffect(()=>{navigate('/quality',{replace:true});},[navigate]);return null;}

export function AppLayout({ children }: AppLayoutProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isLoading, isAuthenticated } = useAuth();
  const [collapsed,setCollapsed]=useState(false);
  const sidebarKey='insanma:sidebar-collapsed:'+user?.id;
  useEffect(()=>{try{setCollapsed(localStorage.getItem(sidebarKey)==='true');}catch{setCollapsed(false);}},[sidebarKey]);
  function toggleSidebar(){const next=!collapsed;setCollapsed(next);try{localStorage.setItem(sidebarKey,String(next));}catch{}}

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      navigate('/login');
    }
  }, [isLoading, isAuthenticated, navigate]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return null;
  if (user.restrictedSeller && !isRestrictedSellerRoute(location.pathname)) return <SellerRestrictedRedirect />;
  if (user.role === 'calidad') return location.pathname === '/quality' ? <main className="min-h-screen bg-background pb-8">{children}</main> : <QualityRedirect />;

  if ((user.role==='admin'||user.role==='superadmin')&&location.pathname==='/quality'&&new URLSearchParams(location.search).has('previewAgent')) return <main className="min-h-screen bg-background pb-8">{children}</main>;

  // Check if impersonating to add top padding
  const isImpersonating = sessionStorage.getItem('is_impersonating') === 'true';

  return (
    <div className={`min-h-screen bg-background ${isImpersonating ? 'pt-10' : ''}`}>
      {isImpersonating && (
        <Suspense fallback={null}>
          <ImpersonationBanner />
        </Suspense>
      )}
      {!user.restrictedSeller && <OfflineBanner />}
      {user.role === 'repartidor' && (
        <Suspense fallback={null}>
          <RepartidorBlockOverlay />
        </Suspense>
      )}
      {user.role === 'vendedor' && !user.restrictedSeller && (
        <Suspense fallback={null}>
          <SellerDeliveryNotificationWatcher />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <DesktopSidebar collapsed={collapsed} onToggle={toggleSidebar} />
      </Suspense>
      <main className={`pb-safe md:pb-0 transition-[margin] duration-200 ${collapsed?'md:ml-16':'md:ml-64'} ${user.restrictedSeller?'pb-20 md:pb-0':''}`}>
        <div className="min-h-screen pb-8">
          {children}
        </div>
      </main>
      <Suspense fallback={null}>
        <BottomNavigation />
      </Suspense>
      {!user.restrictedSeller && <Suspense fallback={null}>
        <InternalChatDock />
      </Suspense>}
      <AppFooter restricted={user.restrictedSeller} collapsed={collapsed} />
    </div>
  );
}
