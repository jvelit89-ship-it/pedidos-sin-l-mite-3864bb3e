import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OrderReceiptButton } from '@/components/OrderReceiptButton';
import { getInsanmaDispatch, ICE_DRIVER, WATER_DRIVER } from '@/lib/insanmaDispatch';
const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock('@/contexts/AuthContext',()=>({useAuth:()=>({user:{role:'vendedor',vendedorId:'seller'}})}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{functions:{invoke}}}));
const order={id:'own-order',total:21,status:'delivered',customer_name:'Cliente pedido',delivery_address:null};
const configuration={request:null,document:null,configured:true,emission_enabled:true,multiple_requests:false};
beforeEach(()=>{invoke.mockReset();invoke.mockResolvedValue({data:configuration,error:null});});afterEach(cleanup);
describe('Factura de vendedor',()=>{
 it('solicita RUC, busca los datos fiscales y muestra el PDF existente sin reemitir',async()=>{
  render(<OrderReceiptButton order={order}/>);
  fireEvent.click(screen.getByRole('button',{name:'Generar / descargar factura'}));
  const ruc=await screen.findByLabelText('RUC');
  await waitFor(()=>expect(ruc).not.toBeDisabled());
  expect(screen.queryByRole('button',{name:/Configurar conexión/})).not.toBeInTheDocument();
  fireEvent.change(ruc,{target:{value:'20999999991'}});
  invoke.mockResolvedValueOnce({data:{document:{name:'Cliente fiscal',address:'Calle fiscal'}},error:null});
  fireEvent.click(screen.getByRole('button',{name:'Buscar'}));
  await waitFor(()=>expect(screen.getByLabelText('Nombre o razón social')).toHaveValue('Cliente fiscal'));
  expect(screen.getByLabelText('Nombre o razón social')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Confirmo pago al contado'));
  fireEvent.click(screen.getByLabelText('Confirmo que no existe otro comprobante'));
  const doc={...configuration,document:{document_number:'F001-00000001',status:'linked',external_id:'99999999-aaaa-4aaa-aaaa-aaaaaaaaaa31',sunat_state:'05'}};
  invoke.mockResolvedValueOnce({data:{success:true},error:null}).mockResolvedValueOnce({data:doc,error:null});
  fireEvent.click(screen.getByRole('button',{name:'Generar factura'}));
  expect(await screen.findByRole('link',{name:'PDF A4'})).toHaveAttribute('href',expect.stringContaining('innsanma.segurfact.com/downloads/document/pdf/'));
  expect(screen.queryByRole('button',{name:'Generar factura'})).not.toBeInTheDocument();
  expect(invoke.mock.calls.filter(([,arg])=>arg.body.action==='request_order')).toHaveLength(1);
 });
 it('no emite pedido pendiente',async()=>{
  render(<OrderReceiptButton order={{...order,status:'ready'}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Generar / descargar factura'}));
  expect(await screen.findByText('La emisión está disponible cuando el pedido esté entregado.')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Generar factura'})).not.toBeInTheDocument();
 });
});
describe('Asignación automática',()=>{
 it('agua exclusiva a Jose, cualquier hielo a Henry, otros sin asignar',()=>{
  const water={id:'x',category:'Agua'},ice={id:'0dc66d2c-3650-458e-80d7-e9033920b5eb',category:null},other={id:'z'};
  expect(getInsanmaDispatch([water])).toEqual(WATER_DRIVER);
  expect(getInsanmaDispatch([ice])).toEqual(ICE_DRIVER);
  expect(getInsanmaDispatch([water,ice])).toEqual(ICE_DRIVER);
  expect(getInsanmaDispatch([other])).toBeNull();
 });
});
