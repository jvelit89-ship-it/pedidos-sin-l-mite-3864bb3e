import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { SettingsProvider } from '@/contexts/SettingsContext';
import { AppLayout } from '@/components/AppLayout';
import RestrictedSellerPage from '@/pages/RestrictedSellerPage';
import { isRestrictedSellerRoute, RESTRICTED_SELLER_NAV_ITEMS } from '@/types';

const { rpc, logout } = vi.hoisted(() => ({ rpc: vi.fn(), logout: vi.fn() }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'restricted-test', name: 'Vendedora de prueba', role: 'vendedor', restrictedSeller: true },
    logout, isLoading: false, isAuthenticated: true,
  }),
}));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/components/SyncIndicator', () => ({
  OfflineBanner: () => { throw new Error('Restricted seller must not mount general offline sync'); },
}));
vi.mock('@/components/InternalChatDock', () => ({
  default: () => { throw new Error('Restricted seller must not mount general chat'); },
}));
vi.mock('@/components/SellerDeliveryNotificationWatcher', () => ({
  SellerDeliveryNotificationWatcher: () => { throw new Error('Restricted seller must not mount general delivery watcher'); },
}));

function mount(path = '/seller-restricted') {
  return render(<SettingsProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route element={<AppLayout><Outlet /></AppLayout>}>
      <Route path="/seller-restricted/:section?" element={<RestrictedSellerPage />} />
      <Route path="/inventory" element={<div>INVENTARIO GENERAL NO AUTORIZADO</div>} />
      <Route path="/customers" element={<div>CARTERA GENERAL NO AUTORIZADA</div>} />
    </Route>
  </Routes></MemoryRouter></SettingsProvider>);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  rpc.mockReset();
  rpc.mockResolvedValue({ data: { customers: [{ id: 'own', name: 'Mi cliente de prueba', address: 'Dirección propia', customer_type: 'minorista' }], catalog: [{ id: 'water', name: 'Agua', price: 5 }], orders: [{ id: 'own-order', tracking_code: 'PED-PRUEBA', delivery_date: '2026-12-18', total: 10, status: 'recibido' }], payments: [], commission_month: 12, remaining_checks: 29 }, error: null });
});
afterEach(cleanup);

describe('Panel de vendedores restringidos', () => {
  it('usa el menú y logo del sistema, sin módulos generales, y navega entre áreas propias', async () => {
    mount();
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(await screen.findByText('Mis pedidos recientes')).toBeInTheDocument();
    expect(await screen.findByAltText('Santa María - Industrias Nacionales')).toBeInTheDocument();
    const sidebar = screen.getByRole('complementary');
    const paths = Array.from(sidebar.querySelectorAll('a')).map(a => a.getAttribute('href'));
    expect(paths).toEqual(RESTRICTED_SELLER_NAV_ITEMS.map(item => item.path));
    expect(within(sidebar).queryByText('Inventario')).not.toBeInTheDocument();
    expect(within(sidebar).queryByText('Mapa Clientes')).not.toBeInTheDocument();
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Mis clientes' }));
    expect(await screen.findByRole('heading', { name: 'Registrar nuevo cliente' })).toBeInTheDocument();
    expect(screen.getByText('Mi cliente de prueba')).toBeInTheDocument();
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Mis pedidos' }));
    expect(await screen.findByRole('heading', { name: 'Registrar pedido' })).toBeInTheDocument();
    expect(screen.getByText('PED-PRUEBA')).toBeInTheDocument();
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Mis comisiones' }));
    expect(await screen.findByRole('heading', { name: 'Comisiones del mes' })).toBeInTheDocument();
    expect(rpc.mock.calls.every(([name]) => name === 'restricted_seller_home')).toBe(true);
  });
  it.each(['/inventory', '/customers'])('bloquea entrada directa a %s', async path => {
    mount(path);
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.queryByText(/GENERAL NO AUTORIZAD/)).not.toBeInTheDocument();
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('restricted_seller_home', {}));
  });
  it('mantiene una lista exacta de rutas permitidas', () => {
    expect(RESTRICTED_SELLER_NAV_ITEMS.every(item => isRestrictedSellerRoute(item.path))).toBe(true);
    for (const path of ['/dashboard', '/orders', '/customers', '/inventory', '/seller-restricted/admin', '/seller-restricted/orders/export']) {
      expect(isRestrictedSellerRoute(path)).toBe(false);
    }
  });
});
