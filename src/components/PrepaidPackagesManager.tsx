import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { usePrepaidPackages, PrepaidPackage } from '@/hooks/usePrepaidPackages';
import { useProducts } from '@/hooks/useProducts';
import { useVendedores } from '@/hooks/useTeam';
import { useSettings } from '@/contexts/SettingsContext';
import { useAuth } from '@/contexts/AuthContext';
import { Package, Plus, CreditCard, AlertCircle, CheckCircle2, XCircle, User } from 'lucide-react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';

interface PrepaidPackagesManagerProps {
  customerId: string;
  companyId: string;
  customerName: string;
}

export function PrepaidPackagesManager({ customerId, companyId, customerName }: PrepaidPackagesManagerProps) {
  const { formatCurrency } = useSettings();
  const { isAdmin } = useAuth();
  const { packages, loading, createPackage, deactivatePackage, refetch } = usePrepaidPackages(customerId);
  const [withdrawals,setWithdrawals]=useState<any[]>([]);
  const [historyError,setHistoryError]=useState(false);
  const [historyLoading,setHistoryLoading]=useState(true);
  useEffect(()=>{
    const timer=window.setInterval(()=>void refetch(),30000);
    return ()=>window.clearInterval(timer);
  },[refetch]);
  const packageIds=packages.map(p=>p.id).sort().join(',');
  useEffect(()=>{
    let cancelled=false;
    const fetchHistory=async()=>{
      if(!packageIds){setWithdrawals([]);setHistoryLoading(false);return;}
      try{
        const result:any[]=[];
        let cursor:string|undefined;
        while(true){
          let q=(supabase as any).from('prepaid_package_usages')
            .select('id,package_id,order_id,quantity_used,created_at,prepaid_value,legacy_reconciled,orders!inner(tracking_code,delivered_at,repartidor_name,status)')
            .eq('company_id',companyId).in('package_id',packageIds.split(',')).eq('orders.status','delivered').order('id').limit(500);
          if(cursor)q=q.gt('id',cursor);
          const {data,error}=await q;
          if(error)throw error;
          if(!data?.length)break;
          result.push(...data);cursor=data[data.length-1].id;
        }
        if(!cancelled){setWithdrawals(result.sort((a,b)=>b.created_at.localeCompare(a.created_at)));setHistoryError(false);}
      }catch{if(!cancelled){setHistoryError(true);setWithdrawals([]);}}
      finally{if(!cancelled)setHistoryLoading(false);}
    };
    setHistoryLoading(true);setWithdrawals([]);void fetchHistory();
    const timer=window.setInterval(()=>void fetchHistory(),30000);
    return()=>{cancelled=true;window.clearInterval(timer);};
  },[packageIds,companyId]);
  const { products } = useProducts();
  const { vendedores } = useVendedores();
  const activeVendedores = (vendedores || []).filter((v: any) => v.active !== false);

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [form, setForm] = useState({
    product_id: '',
    total_units: '',
    unit_price: '',
    amount_paid: '',
    notes: '',
    expires_at: '',
    vendedor_id: '',
  });

  const resetForm = () => {
    setForm({ product_id: '', total_units: '', unit_price: '', amount_paid: '', notes: '', expires_at: '', vendedor_id: '' });
  };

  const handleCreate = async () => {
    if (!form.product_id || !form.total_units || !form.unit_price) return;

    setIsSubmitting(true);
    const success = await createPackage({
      customer_id: customerId,
      product_id: form.product_id,
      company_id: companyId,
      total_units: parseInt(form.total_units),
      unit_price: parseFloat(form.unit_price),
      amount_paid: parseFloat(form.amount_paid) || parseFloat(form.unit_price) * parseInt(form.total_units),
      notes: form.notes || undefined,
      expires_at: form.expires_at || undefined,
      vendedor_id: form.vendedor_id || undefined,
    });

    setIsSubmitting(false);
    if (success) {
      resetForm();
      setIsDialogOpen(false);
    }
  };

  const activePackages = (packages || []).filter((p: PrepaidPackage) => p.is_active);
  const inactivePackages = (packages || []).filter((p: PrepaidPackage) => !p.is_active);

  const getUsedUnits = (pkg: PrepaidPackage) => pkg.total_units - pkg.remaining_units;
  const getProgressPercent = (pkg: PrepaidPackage) =>
    Math.round(((pkg.total_units - pkg.remaining_units) / pkg.total_units) * 100);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-primary" />
          <h3 className="font-semibold">Paquetes Prepagados</h3>
          {activePackages.length > 0 && (
            <Badge variant="default">{activePackages.length} activo{activePackages.length !== 1 ? 's' : ''}</Badge>
          )}
        </div>
        {isAdmin && (
          <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="gap-2">
                <Plus className="w-4 h-4" />
                Nuevo Paquete
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Nuevo Paquete Prepagado</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <p className="text-sm text-muted-foreground">Cliente: <strong>{customerName}</strong></p>

                <div className="space-y-2">
                  <Label>Producto *</Label>
                  <Select value={form.product_id} onValueChange={(v) => setForm(f => ({ ...f, product_id: v }))}>
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar producto" />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map((p: any) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name} — {formatCurrency(p.price)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label>Unidades Totales *</Label>
                    <Input
                      type="number"
                      min="1"
                      value={form.total_units}
                      onChange={(e) => setForm(f => ({ ...f, total_units: e.target.value }))}
                      placeholder="500"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Precio por Unidad *</Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.unit_price}
                      onChange={(e) => setForm(f => ({ ...f, unit_price: e.target.value }))}
                      placeholder="8.50"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>Monto Pagado</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.amount_paid}
                    onChange={(e) => setForm(f => ({ ...f, amount_paid: e.target.value }))}
                    placeholder={
                      form.total_units && form.unit_price
                        ? String(parseFloat(form.unit_price) * parseInt(form.total_units))
                        : '0.00'
                    }
                  />
                  {form.total_units && form.unit_price && (
                    <p className="text-xs text-muted-foreground">
                      Total calculado: {formatCurrency(parseFloat(form.unit_price) * parseInt(form.total_units))}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label>Vendedor (comisión) *</Label>
                  <Select value={form.vendedor_id} onValueChange={(v) => setForm(f => ({ ...f, vendedor_id: v }))}>
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar vendedor" />
                    </SelectTrigger>
                    <SelectContent>
                      {activeVendedores.map((v: any) => (
                        <SelectItem key={v.id} value={v.id}>
                          {v.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label>Fecha de Vencimiento (opcional)</Label>
                  <Input
                    type="date"
                    value={form.expires_at}
                    onChange={(e) => setForm(f => ({ ...f, expires_at: e.target.value }))}
                  />
                </div>

                <div className="space-y-2">
                  <Label>Notas (opcional)</Label>
                  <Textarea
                    value={form.notes}
                    onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))}
                    placeholder="Precio especial de campaña..."
                    rows={2}
                  />
                </div>

                <div className="flex gap-2 pt-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => { resetForm(); setIsDialogOpen(false); }}
                  >
                    Cancelar
                  </Button>
                  <Button
                    className="flex-1"
                    onClick={handleCreate}
                    disabled={isSubmitting || !form.product_id || !form.total_units || !form.unit_price || !form.vendedor_id}
                  >
                    {isSubmitting ? 'Creando...' : 'Crear Paquete'}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Cargando paquetes...</p>
      ) : (packages || []).length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <Package className="w-10 h-10 mx-auto mb-2 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">Sin paquetes prepagados</p>
            {isAdmin && (
              <p className="text-xs text-muted-foreground mt-1">
                Haz clic en "Nuevo Paquete" para registrar un pago en volumen
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {/* Active packages */}
          {activePackages.map((pkg: PrepaidPackage) => (
            <Card key={pkg.id} className="border-green-200 dark:border-green-800">
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CheckCircle2 className="w-4 h-4 text-green-600" />
                      <span className="font-medium text-sm">
                        {(pkg as any).products?.name || 'Producto'}
                      </span>
                      <Badge variant="outline" className="text-green-700 border-green-300">
                        Activo
                      </Badge>
                    </div>

                    {/* Progress bar */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>{getUsedUnits(pkg)} usadas</span>
                        <span>{pkg.remaining_units} restantes de {pkg.total_units}</span>
                      </div>
                      <div className="h-2 bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full bg-green-500 rounded-full transition-all"
                          style={{ width: `${getProgressPercent(pkg)}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      <span>💰 {formatCurrency(pkg.unit_price)} c/u</span>
                      <span>💳 Pagado: {formatCurrency(pkg.amount_paid)}</span>
                      {(pkg as any).vendedores?.name && (
                        <span>👤 Vendedor: {(pkg as any).vendedores.name}</span>
                      )}
                      {pkg.expires_at && (
                        <span>📅 Vence: {format(new Date(pkg.expires_at), 'dd MMM yyyy', { locale: es })}</span>
                      )}
                    </div>
                  </div>

                  {isAdmin && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-destructive shrink-0"
                      onClick={() => {
                        if (confirm('¿Desactivar este paquete?')) {
                          deactivatePackage(pkg.id);
                        }
                      }}
                    >
                      <XCircle className="w-4 h-4" />
                    </Button>
                  )}
                </div>
                {pkg.notes && (
                  <p className="text-xs text-muted-foreground mt-2 italic">{pkg.notes}</p>
                )}
              </CardContent>
            </Card>
          ))}

          {/* Inactive packages (collapsed) */}
          {inactivePackages.length > 0 && (
            <details className="group">
              <summary className="text-sm text-muted-foreground cursor-pointer hover:text-foreground flex items-center gap-1 select-none">
                <AlertCircle className="w-3 h-3" />
                {inactivePackages.length} paquete{inactivePackages.length !== 1 ? 's' : ''} completado{inactivePackages.length !== 1 ? 's' : ''}/inactivo{inactivePackages.length !== 1 ? 's' : ''}
              </summary>
              <div className="space-y-2 mt-2">
                {inactivePackages.map((pkg: PrepaidPackage) => (
                  <Card key={pkg.id} className="opacity-60">
                    <CardContent className="p-3">
                      <div className="flex items-center gap-2 text-sm">
                        <XCircle className="w-4 h-4 text-muted-foreground" />
                        <span className="font-medium">{(pkg as any).products?.name}</span>
                        <span className="text-muted-foreground">—</span>
                        <span className="text-muted-foreground">{getUsedUnits(pkg)}/{pkg.total_units} usadas</span>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
      {packages.length>0 && <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Historial de retiros</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">Cada retiro confirmado descuenta el saldo y el inventario. No representa un nuevo cobro.</p>
          {historyLoading ? <p className="text-xs">Cargando movimientos...</p> : historyError ? <p className="text-xs text-destructive">No se pudo consultar el historial. Se reintentará automáticamente.</p> : withdrawals.length===0 ? <p className="text-xs text-muted-foreground">No hay retiros vinculados a pedidos.</p> : <div className="max-h-64 overflow-auto space-y-2">{withdrawals.map(w=>{
            const p=packages.find(x=>x.id===w.package_id);
            return <div key={w.id} className="rounded-lg border p-2 text-sm"><div className="flex justify-between gap-2"><strong>{p?.products?.name||'Producto'}</strong><Badge variant="secondary">−{w.quantity_used} uds.</Badge></div><p className="text-xs text-muted-foreground">{new Date(w.orders?.delivered_at||w.created_at).toLocaleString('es-PE',{timeZone:'America/Lima'})} · {w.orders?.repartidor_name||'Sin repartidor'}</p><div className="flex justify-between gap-2 text-xs"><a href={'/orders/'+w.order_id} className="text-primary hover:underline">Pedido {w.orders?.tracking_code||w.order_id.slice(0,8)}</a><span>Sin nuevo ingreso</span></div>{w.legacy_reconciled&&<p className="text-xs text-muted-foreground">Movimiento histórico conciliado</p>}</div>;
          })}</div>}
          {!historyLoading&&!historyError&&packages.some(p=>p.total_units-p.remaining_units>withdrawals.filter(w=>w.package_id===p.id).reduce((n,w)=>n+Number(w.quantity_used),0))&&<p className="text-xs text-amber-700 dark:text-amber-400">Hay unidades descontadas históricamente sin pedido vinculado. El saldo se conserva; requieren conciliación antes de atribuirlas a una entrega.</p>}
        </CardContent>
      </Card>}
    </div>
  );
}
