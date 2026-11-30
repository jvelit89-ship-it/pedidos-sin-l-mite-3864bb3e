import { useState, useMemo, useEffect, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { OrderWithItems } from '@/hooks/useOrders';
import { useSettings } from '@/contexts/SettingsContext';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { 
  Calendar, 
  ChevronLeft, 
  ChevronRight, 
  CheckCircle2, 
  Clock, 
  Package, 
  TrendingUp,
  DollarSign,
  Award,
  BarChart3,
  History,
  Truck,
  Wallet,
  RefreshCw
} from 'lucide-react';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameMonth, subMonths, addMonths } from 'date-fns';
import { es } from 'date-fns/locale';
import { toast } from 'sonner';

interface DayStats {
  date: Date;
  totalOrders: number;
  deliveredOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  totalRevenue: number;
  distributorOrders: number;
  distributorAmount: number;
  distributorPrepayments: number;
  packagePayments: number;
  withdrawalUnits: number;
  topProducts: { name: string; quantity: number }[];
  topVendedor?: { name: string; orders: number };
  topRepartidor?: { name: string; deliveries: number };
}

interface DistributorCredit {
  amount_paid: number;
  purchase_date: string;
}

import { getBusinessDateKey, getBusinessDayUtcRange, getTodayBusinessDateKey, getBusinessDayCutoff } from '@/lib/limaTime';

// Helper to check if a date is today (business day)
const isTodayBusinessDay = (date: Date): boolean => {
  const todayStr = getTodayBusinessDateKey();
  const dateStr = format(date, 'yyyy-MM-dd');
  return dateStr === todayStr;
};

export function DailyClosingHistory() {
  const { formatCurrency } = useSettings();
  const { user } = useAuth();
  const [selectedMonth, setSelectedMonth] = useState(new Date());
  const [firstHistoryMonth, setFirstHistoryMonth] = useState<Date | null>(null);
  const [monthOrders, setMonthOrders] = useState<OrderWithItems[]>([]);
  const [selectedDay, setSelectedDay] = useState<DayStats | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [distributorCredits, setDistributorCredits] = useState<DistributorCredit[]>([]);
  const [cashRows, setCashRows] = useState<Record<string,{regular_revenue:number;package_payments:number;withdrawal_units:number}>|null>(null);
  const [cashError,setCashError]=useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);

  const fetchFirstHistoryMonth = useCallback(async () => {
    let query = supabase
      .from('orders')
      .select('created_at')
      .order('created_at', { ascending: true })
      .limit(1);

    if (user?.companyId) {
      query = query.eq('company_id', user.companyId);
    }

    const { data, error } = await query;
    if (!error && data?.[0]?.created_at) {
      const firstBusinessDate = getBusinessDateKey(data[0].created_at);
      setFirstHistoryMonth(startOfMonth(new Date(`${firstBusinessDate}T12:00:00-05:00`)));
    }
  }, [user?.companyId]);

  const availableMonths = useMemo(() => {
    const currentMonth = startOfMonth(new Date());
    const firstMonth = firstHistoryMonth ?? currentMonth;
    const months: Date[] = [];

    let cursor = currentMonth;
    while (cursor >= firstMonth && months.length < 240) {
      months.push(cursor);
      cursor = subMonths(cursor, 1);
    }

    return months;
  }, [firstHistoryMonth]);

  const getSelectedMonthRange = useCallback(() => {
    const firstDayKey = format(startOfMonth(selectedMonth), 'yyyy-MM-dd');
    const lastDayKey = format(endOfMonth(selectedMonth), 'yyyy-MM-dd');
    return {
      start: getBusinessDayUtcRange(firstDayKey).start,
      end: getBusinessDayUtcRange(lastDayKey).end,
    };
  }, [selectedMonth]);

  const fetchMonthOrders = useCallback(async () => {
    const { start, end } = getSelectedMonthRange();
    let query = supabase
      .from('orders')
      .select('*, order_items(*), customers(customer_type, phone)')
      .or(
        `and(status.eq.delivered,delivered_at.gte.${start},delivered_at.lt.${end}),` +
        `and(status.neq.delivered,created_at.gte.${start},created_at.lt.${end})`
      )
      .order('created_at', { ascending: false });

    if (user?.companyId) {
      query = query.eq('company_id', user.companyId);
    }

    const { data, error } = await query;
    if (!error && data) {
      setMonthOrders(data as unknown as OrderWithItems[]);
    }
  }, [getSelectedMonthRange, user?.companyId]);

  const fetchCashClosing=useCallback(async()=>{
    if(!user?.companyId)return;
    const {start,end}=getSelectedMonthRange();
    const {data,error}=await (supabase as any).rpc('get_prepaid_closing',{p_company:user.companyId,p_start:start,p_end:end,p_vendor:user.role==='vendedor'?user.vendedorId:null,p_driver:user.role==='repartidor'?user.repartidorId:null});
    if(error||!data?.length){setCashRows(null);setCashError(true);return;}
    setCashRows(Object.fromEntries(data.map((r:any)=>[r.day_key,r])));setCashError(false);
  },[getSelectedMonthRange,user?.companyId,user?.role,user?.vendedorId,user?.repartidorId]);
  useEffect(()=>{setCashRows(null);void fetchCashClosing();},[fetchCashClosing]);

  // Fetch distributor credits (prepayments) for the selected month/company.
  const fetchDistributorCredits = useCallback(async () => {
    const { start, end } = getSelectedMonthRange();
    let query = supabase
      .from('distributor_credits')
      .select('amount_paid, purchase_date')
      .gte('purchase_date', start)
      .lt('purchase_date', end);

    if (user?.companyId) {
      query = query.eq('company_id', user.companyId);
    }

    const { data, error } = await query;
    
    if (!error && data) {
      setDistributorCredits(data);
    }
  }, [getSelectedMonthRange, user?.companyId]);

  useEffect(() => {
    fetchFirstHistoryMonth();
  }, [fetchFirstHistoryMonth]);

  useEffect(() => {
    fetchMonthOrders();
    fetchDistributorCredits();
  }, [fetchMonthOrders, fetchDistributorCredits]);

  // Manual recalculate function
  const handleRecalculate = async () => {
    setIsRecalculating(true);
    try {
      await Promise.all([
        fetchMonthOrders(),
        fetchDistributorCredits(),
        fetchCashClosing()
      ]);
      toast.success('Historial recalculado');
    } catch (error) {
      console.error('Error recalculating:', error);
      toast.error('Error al recalcular');
    } finally {
      setIsRecalculating(false);
    }
  };

  // Calculate stats for each day of the month
  const monthStats = useMemo(() => {
    const start = startOfMonth(selectedMonth);
    const end = endOfMonth(selectedMonth);
    const days = eachDayOfInterval({ start, end });

    return days.map(day => {
      const dayStr = format(day, 'yyyy-MM-dd');
      // Delivered orders: group by delivered_at; others: by created_at
      const dayOrders = monthOrders.filter(o => {
        if (o.status === 'delivered' && o.delivered_at) {
          return getBusinessDateKey(o.delivered_at) === dayStr;
        }
        return getBusinessDateKey(o.created_at) === dayStr;
      });
      
      const deliveredOrders = dayOrders.filter(o => o.status === 'delivered');
      const pendingOrders = dayOrders.filter(o => 
        o.status !== 'delivered' && o.status !== 'cancelled'
      );
      const cancelledOrders = dayOrders.filter(o => o.status === 'cancelled');
      
      // Distributor orders (prepaid credits - not counted in revenue)
      const distributorDelivered = deliveredOrders.filter(o => o.customers?.customer_type === 'distribuidor');
      const distributorOrders = distributorDelivered.length;
      const distributorAmount = distributorDelivered.reduce((sum, o) => sum + o.total, 0);
      
      // Distributor prepayments for this day
      const dayPrepayments = distributorCredits
        .filter(c => getBusinessDateKey(c.purchase_date) === dayStr)
        .reduce((sum, c) => sum + Number(c.amount_paid), 0);
      
      // Revenue excludes distributors (they use prepaid credits)
      const totalRevenue = Number(cashRows?.[dayStr]?.regular_revenue || 0);

      // Top products
      const productCounts = new Map<string, number>();
      dayOrders.forEach(order => {
        order.order_items?.forEach(item => {
          const current = productCounts.get(item.product_name) || 0;
          productCounts.set(item.product_name, current + item.quantity);
        });
      });
      const topProducts = Array.from(productCounts.entries())
        .map(([name, quantity]) => ({ name, quantity }))
        .sort((a, b) => b.quantity - a.quantity)
        .slice(0, 5);

      // Top vendedor
      const vendedorCounts = new Map<string, number>();
      dayOrders.forEach(order => {
        if (order.vendedor_name) {
          const current = vendedorCounts.get(order.vendedor_name) || 0;
          vendedorCounts.set(order.vendedor_name, current + 1);
        }
      });
      const topV = Array.from(vendedorCounts.entries())
        .sort((a, b) => b[1] - a[1])[0];
      const topVendedor = topV ? { name: topV[0], orders: topV[1] } : undefined;

      // Top repartidor
      const repartidorCounts = new Map<string, number>();
      deliveredOrders.forEach(order => {
        if (order.repartidor_name) {
          const current = repartidorCounts.get(order.repartidor_name) || 0;
          repartidorCounts.set(order.repartidor_name, current + 1);
        }
      });
      const topR = Array.from(repartidorCounts.entries())
        .sort((a, b) => b[1] - a[1])[0];
      const topRepartidor = topR ? { name: topR[0], deliveries: topR[1] } : undefined;

      return {
        date: day,
        totalOrders: dayOrders.length,
        deliveredOrders: deliveredOrders.length,
        pendingOrders: pendingOrders.length,
        cancelledOrders: cancelledOrders.length,
        totalRevenue,
        distributorOrders,
        distributorAmount,
        distributorPrepayments: dayPrepayments,
        packagePayments: Number(cashRows?.[dayStr]?.package_payments || 0),
        withdrawalUnits: Number(cashRows?.[dayStr]?.withdrawal_units || 0),
        topProducts,
        topVendedor,
        topRepartidor,
      };
    });
  }, [monthOrders, selectedMonth, distributorCredits, cashRows]);

  useEffect(()=>{setSelectedDay(prev=>prev ? monthStats.find(d=>format(d.date,'yyyy-MM-dd')===format(prev.date,'yyyy-MM-dd')) || null : null);},[monthStats]);

  // Summary for the month
  const monthSummary = useMemo(() => {
    const totalOrders = monthStats.reduce((sum, d) => sum + d.totalOrders, 0);
    const totalDelivered = monthStats.reduce((sum, d) => sum + d.deliveredOrders, 0);
    const totalRevenue = monthStats.reduce((sum, d) => sum + d.totalRevenue, 0);
    const totalCancelled = monthStats.reduce((sum, d) => sum + d.cancelledOrders, 0);
    const totalDistributorOrders = monthStats.reduce((sum, d) => sum + d.distributorOrders, 0);
    const totalDistributorAmount = monthStats.reduce((sum, d) => sum + d.distributorAmount, 0);
    const totalDistributorPrepayments = monthStats.reduce((sum, d) => sum + d.distributorPrepayments, 0);
    
    // Best selling product of the month
    const productCounts = new Map<string, number>();
    monthStats.forEach(day => {
      day.topProducts.forEach(p => {
        const current = productCounts.get(p.name) || 0;
        productCounts.set(p.name, current + p.quantity);
      });
    });
    const bestProduct = Array.from(productCounts.entries())
      .sort((a, b) => b[1] - a[1])[0];

    // Best vendedor of the month
    const vendedorCounts = new Map<string, number>();
    monthStats.forEach(day => {
      if (day.topVendedor) {
        const current = vendedorCounts.get(day.topVendedor.name) || 0;
        vendedorCounts.set(day.topVendedor.name, current + day.topVendedor.orders);
      }
    });
    const bestVendedor = Array.from(vendedorCounts.entries())
      .sort((a, b) => b[1] - a[1])[0];

    // Best repartidor of the month
    const repartidorCounts = new Map<string, number>();
    monthStats.forEach(day => {
      if (day.topRepartidor) {
        const current = repartidorCounts.get(day.topRepartidor.name) || 0;
        repartidorCounts.set(day.topRepartidor.name, current + day.topRepartidor.deliveries);
      }
    });
    const bestRepartidor = Array.from(repartidorCounts.entries())
      .sort((a, b) => b[1] - a[1])[0];

    return {
      totalOrders,
      totalDelivered,
      totalRevenue,
      totalCancelled,
      totalDistributorOrders,
      totalDistributorAmount,
      totalDistributorPrepayments,
      packagePayments: monthStats.reduce((sum,d)=>sum+d.packagePayments,0),
      withdrawalUnits: monthStats.reduce((sum,d)=>sum+d.withdrawalUnits,0),
      deliveryRate: totalOrders > 0 ? Math.round((totalDelivered / totalOrders) * 100) : 0,
      bestProduct: bestProduct ? { name: bestProduct[0], quantity: bestProduct[1] } : null,
      bestVendedor: bestVendedor ? { name: bestVendedor[0], orders: bestVendedor[1] } : null,
      bestRepartidor: bestRepartidor ? { name: bestRepartidor[0], deliveries: bestRepartidor[1] } : null,
    };
  }, [monthStats]);

  const handleDayClick = (dayStats: DayStats) => {
    if (dayStats.totalOrders > 0) {
      setSelectedDay(dayStats);
      setIsDialogOpen(true);
    }
  };

  const navigateMonth = (direction: 'prev' | 'next') => {
    setSelectedMonth(prev => 
      direction === 'prev' ? subMonths(prev, 1) : addMonths(prev, 1)
    );
  };

  const getDayColor = (dayStats: DayStats) => {
    if (dayStats.totalOrders === 0) return 'bg-muted/30';
    if (dayStats.deliveredOrders === dayStats.totalOrders && dayStats.totalOrders > 0) return 'bg-green-100 dark:bg-green-900/30';
    if (dayStats.pendingOrders > 0) return 'bg-yellow-100 dark:bg-yellow-900/30';
    return 'bg-blue-100 dark:bg-blue-900/30';
  };

  return (
    <div className="space-y-4">
      {/* Month Navigation */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-primary" />
          <h3 className="text-lg font-semibold">Historial de Cierres</h3>
        </div>
        <div className="flex items-center gap-2">
          <Button 
            variant="outline" 
            size="sm" 
            onClick={handleRecalculate}
            disabled={isRecalculating}
            className="gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${isRecalculating ? 'animate-spin' : ''}`} />
            {isRecalculating ? 'Recalculando...' : 'Recalcular'}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => navigateMonth('prev')}
            disabled={firstHistoryMonth ? isSameMonth(selectedMonth, firstHistoryMonth) : false}
          >
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Select
            value={format(selectedMonth, 'yyyy-MM')}
            onValueChange={(value) => setSelectedMonth(new Date(`${value}-01T12:00:00-05:00`))}
          >
            <SelectTrigger className="w-[170px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {availableMonths.map((month) => (
                <SelectItem key={format(month, 'yyyy-MM')} value={format(month, 'yyyy-MM')}>
                  <span className="capitalize">{format(month, 'MMMM yyyy', { locale: es })}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button 
            variant="outline" 
            size="icon" 
            onClick={() => navigateMonth('next')}
            disabled={isSameMonth(selectedMonth, new Date())}
          >
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>
      {firstHistoryMonth && (
        <p className="text-xs text-muted-foreground">
          Historial disponible desde <span className="font-medium capitalize">{format(firstHistoryMonth, 'MMMM yyyy', { locale: es })}</span>.
        </p>
      )}

      {/* Month Summary */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <BarChart3 className="w-4 h-4" />
            Resumen del Mes
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <div className="text-center p-3 bg-muted/50 rounded-lg">
              <p className="text-2xl font-bold">{monthSummary.totalOrders}</p>
              <p className="text-xs text-muted-foreground">Total Pedidos</p>
            </div>
            <div className="text-center p-3 bg-green-50 dark:bg-green-900/20 rounded-lg">
              <p className="text-2xl font-bold text-green-600">{monthSummary.totalDelivered}</p>
              <p className="text-xs text-muted-foreground">Entregados</p>
            </div>
            <div className="text-center p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
              <p className="text-2xl font-bold text-blue-600">{cashRows ? formatCurrency(monthSummary.totalRevenue + monthSummary.totalDistributorPrepayments + monthSummary.packagePayments) : '—'}</p>
              <p className="text-xs text-muted-foreground">Ingresos Totales</p>
            </div>
            <div className="text-center p-3 bg-primary/10 rounded-lg">
              <p className="text-2xl font-bold text-primary">{monthSummary.deliveryRate}%</p>
              <p className="text-xs text-muted-foreground">Tasa Entrega</p>
            </div>
          </div>

          {!cashRows && <p className="text-sm text-muted-foreground mb-2">{cashError?'No se pudo verificar el cierre completo. Recalcula.':'Consultando ingresos completos...'}</p>}
          {/* Revenue breakdown */}
          {(cashRows || monthSummary.totalDistributorPrepayments > 0 || monthSummary.totalDistributorOrders > 0) && (
            <div className="space-y-2 mb-4">
              <div className="flex items-center justify-between text-sm p-2 bg-muted/30 rounded">
                <span className="text-muted-foreground">Ventas regulares</span>
                <span>{cashRows ? formatCurrency(monthSummary.totalRevenue) : '—'}</span>
              </div>
              {cashRows && <><div className="flex items-center justify-between text-sm p-2 bg-muted/30 rounded"><span>Paquetes prepagados cobrados</span><span>{formatCurrency(monthSummary.packagePayments)}</span></div><p className="text-xs text-muted-foreground">{monthSummary.withdrawalUnits} unidades retiradas de paquetes · sin nuevo ingreso</p></>}
              {monthSummary.totalDistributorPrepayments > 0 && (
                <div className="flex items-center justify-between text-sm p-2 bg-purple-50 dark:bg-purple-900/20 rounded">
                  <span className="flex items-center gap-1 text-purple-700 dark:text-purple-300">
                    <Wallet className="w-3 h-3" />
                    Prepagos distribuidores
                  </span>
                  <span className="font-medium text-purple-700 dark:text-purple-300">{formatCurrency(monthSummary.totalDistributorPrepayments)}</span>
                </div>
              )}
              {monthSummary.totalDistributorOrders > 0 && (
                <div className="flex items-center gap-2 p-2 bg-muted/30 rounded border border-muted">
                  <Truck className="w-4 h-4 text-muted-foreground shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-muted-foreground">
                      {monthSummary.totalDistributorOrders} entregas a distribuidores (consumo de créditos)
                    </p>
                  </div>
                  <Badge variant="secondary" className="text-[10px]">
                    No suma
                  </Badge>
                </div>
              )}
            </div>
          )}

          {(monthSummary.bestProduct || monthSummary.bestVendedor || monthSummary.bestRepartidor) && (
            <>
              <Separator className="my-3" />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {monthSummary.bestProduct && (
                  <div className="flex items-center gap-2 p-2 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
                    <Award className="w-4 h-4 text-amber-600" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-muted-foreground">Más vendido</p>
                      <p className="text-sm font-medium truncate">{monthSummary.bestProduct.name}</p>
                      <p className="text-xs text-amber-600">x{monthSummary.bestProduct.quantity}</p>
                    </div>
                  </div>
                )}
                {monthSummary.bestVendedor && (
                  <div className="flex items-center gap-2 p-2 bg-purple-50 dark:bg-purple-900/20 rounded-lg">
                    <Award className="w-4 h-4 text-purple-600" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-muted-foreground">Mejor Vendedor</p>
                      <p className="text-sm font-medium truncate">{monthSummary.bestVendedor.name}</p>
                      <p className="text-xs text-purple-600">{monthSummary.bestVendedor.orders} pedidos</p>
                    </div>
                  </div>
                )}
                {monthSummary.bestRepartidor && (
                  <div className="flex items-center gap-2 p-2 bg-teal-50 dark:bg-teal-900/20 rounded-lg">
                    <Award className="w-4 h-4 text-teal-600" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-muted-foreground">Mejor Repartidor</p>
                      <p className="text-sm font-medium truncate">{monthSummary.bestRepartidor.name}</p>
                      <p className="text-xs text-teal-600">{monthSummary.bestRepartidor.deliveries} entregas</p>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Calendar Grid */}
      <Card>
        <CardContent className="pt-4">
          <div className="grid grid-cols-7 gap-1 mb-2">
            {['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map(day => (
              <div key={day} className="text-center text-xs font-medium text-muted-foreground py-1">
                {day}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {/* Empty cells for days before the start of the month */}
            {Array.from({ length: startOfMonth(selectedMonth).getDay() }).map((_, i) => (
              <div key={`empty-${i}`} className="aspect-square" />
            ))}
            
            {/* Day cells */}
            {monthStats.map((dayStats, index) => (
              <button
                key={index}
                onClick={() => handleDayClick(dayStats)}
                disabled={dayStats.totalOrders === 0}
                className={`aspect-square p-1 rounded-lg transition-all ${getDayColor(dayStats)} ${
                  dayStats.totalOrders > 0 ? 'hover:ring-2 hover:ring-primary cursor-pointer' : 'cursor-default'
                } ${isTodayBusinessDay(dayStats.date) ? 'ring-2 ring-primary' : ''}`}
              >
                <div className="h-full flex flex-col items-center justify-center">
                  <span className={`text-xs ${isTodayBusinessDay(dayStats.date) ? 'font-bold' : ''}`}>
                    {format(dayStats.date, 'd')}
                  </span>
                  {dayStats.totalOrders > 0 && (
                    <span className="text-[10px] text-muted-foreground">
                      {dayStats.totalOrders}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Day Detail Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          {selectedDay && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Calendar className="w-5 h-5" />
                  {format(selectedDay.date, "EEEE, d 'de' MMMM", { locale: es })}
                </DialogTitle>
              </DialogHeader>

              <div className="space-y-4">
                {/* KPIs */}
                <div className="grid grid-cols-2 gap-3">
                  <Card className="bg-green-50 dark:bg-green-900/20">
                    <CardContent className="p-3 text-center">
                      <CheckCircle2 className="w-6 h-6 mx-auto mb-1 text-green-600" />
                      <p className="text-2xl font-bold">{selectedDay.deliveredOrders}</p>
                      <p className="text-xs text-muted-foreground">Entregados</p>
                    </CardContent>
                  </Card>
                  <Card className="bg-yellow-50 dark:bg-yellow-900/20">
                    <CardContent className="p-3 text-center">
                      <Clock className="w-6 h-6 mx-auto mb-1 text-yellow-600" />
                      <p className="text-2xl font-bold">{selectedDay.pendingOrders}</p>
                      <p className="text-xs text-muted-foreground">Pendientes</p>
                    </CardContent>
                  </Card>
                </div>

                {/* Revenue */}
                <Card>
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <DollarSign className="w-5 h-5 text-green-600" />
                        <span className="text-sm font-medium">Ingresos del día</span>
                      </div>
                      <span className="text-2xl font-bold text-green-600">
                        {cashRows ? formatCurrency(selectedDay.totalRevenue + selectedDay.distributorPrepayments + selectedDay.packagePayments) : '—'}
                      </span>
                    </div>
                    
                    {/* Breakdown */}
                    {(cashRows || selectedDay.distributorPrepayments > 0 || selectedDay.distributorOrders > 0) && (
                      <div className="text-sm space-y-1 pt-2 border-t">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span>Ventas regulares</span>
                          <span>{cashRows ? formatCurrency(selectedDay.totalRevenue) : '—'}</span>
                        </div>
                        {cashRows && <><div className="flex items-center justify-between text-purple-600"><span>Paquetes prepagados cobrados</span><span>{formatCurrency(selectedDay.packagePayments)}</span></div><p className="text-xs text-muted-foreground">{selectedDay.withdrawalUnits} unidades retiradas · sin nuevo ingreso</p></>}
                        {selectedDay.distributorPrepayments > 0 && (
                          <div className="flex items-center justify-between text-purple-600">
                            <span className="flex items-center gap-1">
                              <Wallet className="w-3 h-3" />
                              Prepagos distribuidores
                            </span>
                            <span className="font-medium">{formatCurrency(selectedDay.distributorPrepayments)}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Distributor deliveries (informational - not income) */}
                {selectedDay.distributorOrders > 0 && (
                  <div className="flex items-center gap-2 p-3 bg-muted/50 rounded-lg border border-muted">
                    <Truck className="w-5 h-5 text-muted-foreground shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-muted-foreground">
                        Entregas a distribuidores
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {selectedDay.distributorOrders} {selectedDay.distributorOrders === 1 ? 'entrega' : 'entregas'} (consumo de créditos prepagados)
                      </p>
                    </div>
                    <Badge variant="secondary" className="text-[10px] shrink-0">
                      No suma
                    </Badge>
                  </div>
                )}

                {/* Metrics */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <TrendingUp className="w-4 h-4" />
                      Métricas
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Total pedidos</span>
                      <Badge variant="outline">
                        <Package className="w-3 h-3 mr-1" />
                        {selectedDay.totalOrders}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Tasa de entrega</span>
                      <Badge variant={selectedDay.totalOrders > 0 && selectedDay.deliveredOrders / selectedDay.totalOrders >= 0.8 ? 'default' : 'secondary'}>
                        {selectedDay.totalOrders > 0 
                          ? Math.round((selectedDay.deliveredOrders / selectedDay.totalOrders) * 100) 
                          : 0}%
                      </Badge>
                    </div>
                    {selectedDay.cancelledOrders > 0 && (
                      <div className="flex items-center justify-between text-destructive">
                        <span className="text-sm">Cancelados</span>
                        <Badge variant="destructive">{selectedDay.cancelledOrders}</Badge>
                      </div>
                    )}
                  </CardContent>
                </Card>

                {/* Top Products */}
                {selectedDay.topProducts.length > 0 && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <Package className="w-4 h-4" />
                        Productos más vendidos
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2">
                        {selectedDay.topProducts.map((product, index) => (
                          <div key={product.name} className="flex items-center justify-between">
                            <span className="text-sm truncate flex-1">
                              {index + 1}. {product.name}
                            </span>
                            <Badge variant="secondary" className="ml-2">
                              x{product.quantity}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Top Performers */}
                {(selectedDay.topVendedor || selectedDay.topRepartidor) && (
                  <Card className="border-primary/20 bg-primary/5">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <Award className="w-4 h-4 text-primary" />
                        Destacados del día
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {selectedDay.topVendedor && (
                        <div className="flex items-center justify-between">
                          <span className="text-sm">🏆 Mejor vendedor</span>
                          <span className="font-medium">
                            {selectedDay.topVendedor.name} ({selectedDay.topVendedor.orders})
                          </span>
                        </div>
                      )}
                      {selectedDay.topRepartidor && (
                        <div className="flex items-center justify-between">
                          <span className="text-sm">🚀 Mejor repartidor</span>
                          <span className="font-medium">
                            {selectedDay.topRepartidor.name} ({selectedDay.topRepartidor.deliveries})
                          </span>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}