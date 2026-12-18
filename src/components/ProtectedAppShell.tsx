import { Outlet } from 'react-router-dom';
import { SyncProvider } from '@/contexts/SyncContext';
import { useAuth } from '@/contexts/AuthContext';
import { AppLayout } from '@/components/AppLayout';

export default function ProtectedAppShell() {
  const { user } = useAuth();
  if (user?.restrictedSeller) return <AppLayout><Outlet /></AppLayout>;
  return (
    <SyncProvider>
      <AppLayout>
        <Outlet />
      </AppLayout>
    </SyncProvider>
  );
}
