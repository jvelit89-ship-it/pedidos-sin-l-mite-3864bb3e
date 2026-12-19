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

const commissionLine = {order_id:'own-order',source_type:'order',order_date:'2026-12-18T15:00:00-05:00',customer_name:'Cliente comisión',product_name:'Agua',quantity:2,commissionable_quantity:2,total_commission:0.6};
const commissionSummary = {period1_units:0,period1_commission:0,period2_units:2,period2_commission:0.6,total_units:2,total_commission:0.6,pending_units:1,pending_commission:0.3,details:[commissionLine],pending_details:[{...commissionLine,order_id:'pending-order',customer_name:'Cliente pendiente',quantity:1,commissionable_quantity:1,total_commission:0.3}],daily:[{date:'2026-12-18',units:2,commission:0.6}]};
const orderDetail = {id:'own-order',tracking_code:'PED-PRUEBA',created_at:'2026-12-18T15:00:00-05:00',delivery_date:'2026-12-18',status:'ready',total:10,customer_name:'Cliente detalle',delivery_address:'Dirección propia',vendedor_name:'Vendedora de prueba',repartidor_name:'Repartidor prueba',notes:'Nota propia',items:[{product_name:'Agua detalle',quantity:2,unit_price:5,total:10}]};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  rpc.mockReset();
  rpc.mockImplementation(async (name:string,args?:Record<string,unknown>)=>name==='restricted_seller_commissions'?{data:commissionSummary,error:null}:name==='restricted_seller_order_detail'?{data:{...orderDetail,id:args?.p_order},error:null}:{ data: { customers: [{ id: 'own', name: 'Mi cliente de prueba', address: 'Dirección propia', customer_type: 'minorista' }], catalog: [{ id: 'water', name: 'Agua', price: 5 }], orders: [{ id: 'own-order', tracking_code: 'PED-PRUEBA', delivery_date: '2026-12-18', total: 10, status: 'recibido' }], payments: [], commission_month: 12, remaining_checks: 29 }, error: null });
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
    expect(await screen.findByRole('heading', { name: 'Buscar cliente por DNI o RUC' })).toBeInTheDocument();
    expect(screen.getByText('Mi cliente de prueba')).toBeInTheDocument();
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Mis pedidos' }));
    expect(await screen.findByRole('heading', { name: 'Registrar pedido' })).toBeInTheDocument();
    expect(screen.getByText('PED-PRUEBA')).toBeInTheDocument();
    fireEvent.click(within(sidebar).getByRole('link', { name: 'Mis comisiones' }));
    expect(await screen.findByRole('heading', { name: 'Detalle de Comisiones' })).toBeInTheDocument();
    expect(rpc.mock.calls.every(([name]) => ['restricted_seller_home','restricted_seller_commissions'].includes(name))).toBe(true);
  });
  it('abre el detalle desde pedidos recientes y dashboard, consulta el estado actual y vuelve al listado', async () => {
    mount('/seller-restricted/orders');
    fireEvent.click(await screen.findByRole('button',{name:'Ver pedido PED-PRUEBA'}));
    expect(await screen.findByText('Cliente detalle')).toBeInTheDocument();
    expect(screen.getByText('Agua detalle')).toBeInTheDocument();
    expect(screen.getByText('Repartidor prueba')).toBeInTheDocument();
    expect(screen.getByText('Listo')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('restricted_seller_order_detail',{p_order:'own-order'});
    expect(screen.queryByRole('button',{name:/editar|cambiar estado/i})).not.toBeInTheDocument();
    rpc.mockResolvedValueOnce({data:{...orderDetail,status:'delivered'},error:null});
    fireEvent.click(screen.getByRole('button',{name:'Actualizar estado del pedido'}));
    expect(await screen.findByText('Entregado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Volver al listado'}));
    expect(await screen.findByRole('button',{name:'Ver pedido PED-PRUEBA'})).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('complementary')).getByRole('link',{name:'Dashboard'}));
    fireEvent.click(await screen.findByRole('button',{name:'Ver pedido PED-PRUEBA'}));
    expect(await screen.findByText('Cliente detalle')).toBeInTheDocument();
  });
  it('muestra comisiones mensuales, diarias y pendientes y abre sus pedidos sin perder el periodo', async () => {
    mount('/seller-restricted/commissions');
    expect(await screen.findByRole('heading',{name:'Detalle de Comisiones'})).toBeInTheDocument();
    expect(screen.getByText('Unidades vendidas')).toBeInTheDocument();
    expect(screen.getByText('Total ganado')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Mes anterior'}));
    await screen.findByRole('heading',{name:'Detalle de Comisiones'});
    const lastCommissionCall=rpc.mock.calls.filter(([name])=>name==='restricted_seller_commissions').at(-1);
    fireEvent.click(screen.getByRole('button',{name:'Pendientes (1)'}));
    fireEvent.click(screen.getByRole('button',{name:'Ver pedido de Cliente pendiente'}));
    expect(await screen.findByText('Cliente detalle')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('restricted_seller_order_detail',{p_order:'pending-order'});
    fireEvent.click(screen.getByRole('button',{name:'Volver al listado'}));
    expect(await screen.findByRole('button',{name:'Ver pedido de Cliente pendiente'})).toBeInTheDocument();
    expect(rpc.mock.calls.filter(([name])=>name==='restricted_seller_commissions').at(-1)).toEqual(lastCommissionCall);
    fireEvent.click(screen.getByRole('button',{name:'Diario'}));
    expect(await screen.findByRole('button',{name:'Ver pedido de Cliente comisión'})).toBeInTheDocument();
  });
  it('muestra error sin exponer datos cuando no hay autorización para un pedido', async () => {
    mount('/seller-restricted/orders');
    await screen.findByRole('button',{name:'Ver pedido PED-PRUEBA'});
    rpc.mockResolvedValueOnce({data:null,error:{message:'denegado'}});
    fireEvent.click(screen.getByRole('button',{name:'Ver pedido PED-PRUEBA'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Pedido no disponible');
    expect(screen.queryByText('Cliente detalle')).not.toBeInTheDocument();
  });
  it('verifica cliente existente y permite un pedido sin incorporarlo a la cartera', async () => {
    rpc.mockResolvedValueOnce({ data: { customers: [], catalog: [{id:'water',name:'Agua',price:5}], orders:[],payments:[],commission_month:0,remaining_checks:30 }, error:null });
    mount('/seller-restricted/customers');
    await screen.findByRole('heading',{name:'Buscar cliente por DNI o RUC'});
    rpc.mockResolvedValueOnce({ data:{status:'matched',phone_verified:true,customer:{id:'existing',name:'Cliente verificado externo',address:'Calle de prueba',customer_type:'minorista'}},error:null });
    fireEvent.change(screen.getByLabelText('DNI o RUC'),{target:{value:'12345678'}});
    fireEvent.change(screen.getByLabelText('Celular registrado (opcional)'),{target:{value:'999123456'}});
    fireEvent.click(screen.getByRole('button',{name:'Buscar cliente'}));
    expect(await screen.findByText('Cliente verificado externo')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('restricted_lookup_customer',{p_document:'12345678',p_phone:'999123456'});
    fireEvent.click(screen.getByRole('button',{name:'Registrar pedido'}));
    expect(await screen.findByLabelText('Cliente registrado o verificado')).toHaveValue('existing');
    fireEvent.change(screen.getByLabelText('Cantidad de Agua'),{target:{value:'2'}});
    rpc.mockResolvedValueOnce({data:{ok:true,total:10},error:null});
    fireEvent.click(screen.getByRole('button',{name:'Registrar pedido'}));
    await waitFor(()=>expect(rpc).toHaveBeenCalledWith('restricted_create_order',expect.objectContaining({p_customer:'existing',p_items:[{product_id:'water',quantity:2}]})));
    await waitFor(()=>expect(screen.queryByText('Cliente verificado externo')).not.toBeInTheDocument());
  });
  it('permite buscar solo por DNI/RUC, sin revelar la dirección, y permite preparar el pedido', async () => {
    mount('/seller-restricted/customers');
    await screen.findByRole('heading',{name:'Buscar cliente por DNI o RUC'});
    rpc.mockResolvedValueOnce({data:{status:'matched',phone_verified:false,customer:{id:'existing',name:'Cliente encontrado sin celular',address:null,customer_type:'minorista'}},error:null});
    fireEvent.change(screen.getByLabelText('DNI o RUC'),{target:{value:'12345678'}});
    expect(screen.getByLabelText('Celular registrado (opcional)')).not.toBeRequired();
    fireEvent.click(screen.getByRole('button',{name:'Buscar cliente'}));
    expect(await screen.findByText('Cliente encontrado sin celular')).toBeInTheDocument();
    expect(screen.getByText(/Se utilizará la dirección registrada/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('restricted_lookup_customer',{p_document:'12345678',p_phone:''});
    fireEvent.click(screen.getByRole('button',{name:'Registrar pedido'}));
    expect(await screen.findByLabelText('Cliente registrado o verificado')).toHaveValue('existing');
  });
  it('permite completar el celular al registrar un cliente nuevo tras buscar solo por DNI', async () => {
    mount('/seller-restricted/customers');
    await screen.findByRole('heading',{name:'Buscar cliente por DNI o RUC'});
    rpc.mockResolvedValueOnce({data:{status:'new'},error:null});
    fireEvent.change(screen.getByLabelText('DNI o RUC'),{target:{value:'12345678'}});
    fireEvent.click(screen.getByRole('button',{name:'Buscar cliente'}));
    expect(await screen.findByRole('heading',{name:'Registrar nuevo cliente'})).toBeInTheDocument();
    const phone=screen.getByLabelText('Celular para nuevo cliente');
    expect(phone).toHaveValue('');
    fireEvent.change(phone,{target:{value:'999123456'}});
    expect(phone).toHaveValue('999123456');
  });
  it('prellena el registro cuando el cliente es nuevo', async () => {
    mount('/seller-restricted/orders');
    await screen.findByRole('heading',{name:'Buscar cliente por DNI o RUC'});
    rpc.mockResolvedValueOnce({data:{status:'new'},error:null});
    fireEvent.change(screen.getByLabelText('DNI o RUC'),{target:{value:'12345678'}});
    fireEvent.change(screen.getByLabelText('Celular registrado (opcional)'),{target:{value:'999123456'}});
    fireEvent.click(screen.getByRole('button',{name:'Buscar cliente'}));
    fireEvent.click(await screen.findByRole('button',{name:'Registrar nuevo cliente'}));
    expect(await screen.findByRole('heading',{name:'Registrar nuevo cliente'})).toBeInTheDocument();
    expect(screen.getAllByDisplayValue('12345678').length).toBe(2);
    expect(screen.getAllByDisplayValue('999123456').length).toBe(2);
    fireEvent.change(screen.getByLabelText('Nombre o razón social'),{target:{value:'Nuevo cliente'}});
    fireEvent.change(screen.getByLabelText('Dirección'),{target:{value:'Calle de prueba'}});
    rpc.mockResolvedValueOnce({data:{ok:true,id:'new-client'},error:null});
    fireEvent.click(screen.getByRole('button',{name:'Registrar cliente'}));
    await waitFor(()=>expect(rpc).toHaveBeenCalledWith('restricted_register_customer',expect.objectContaining({p_document:'12345678',p_phone:'999123456',p_name:'Nuevo cliente'})));
  });
  it('no muestra datos ni abre registro si la verificación falla', async () => {
    mount('/seller-restricted/customers');
    await screen.findByRole('heading',{name:'Buscar cliente por DNI o RUC'});
    rpc.mockResolvedValueOnce({data:{status:'blocked',message:'Datos no verificados'},error:null});
    fireEvent.change(screen.getByLabelText('DNI o RUC'),{target:{value:'12345678'}});
    fireEvent.change(screen.getByLabelText('Celular registrado (opcional)'),{target:{value:'999123456'}});
    fireEvent.click(screen.getByRole('button',{name:'Buscar cliente'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('Datos no verificados');
    expect(screen.queryByRole('heading',{name:'Registrar nuevo cliente'})).not.toBeInTheDocument();
    expect(screen.queryByText('Cliente verificado')).not.toBeInTheDocument();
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
