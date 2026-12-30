import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { SyncIndicator } from '@/components/SyncIndicator';
import { DeleteOrdersDialog } from '@/components/DeleteOrdersDialog';
import { MarkDeliveredOTPDialog } from '@/components/MarkDeliveredOTPDialog';
import { DailyClosing } from '@/components/dashboard/DailyClosing';
import { BusinessDaySelector } from '@/components/BusinessDaySelector';
import { DeliveryDaySelector } from '@/components/DeliveryDaySelector';
import { requestedDeliveryDay, operationalDeliveryDay, normalizeDeliveryDayFilter, filterByDeliveryDay, getDeliveryDayCounts, groupByDeliveryDay, formatDeliveryDay } from '@/lib/orderDeliveryDays';
import { DeletedOrdersArchivePanel } from '@/components/DeletedOrdersArchivePanel';
import { useOrders } from '@/hooks/useOrders';
import { BackorderProductsSummary } from '@/components/BackorderProductsSummary';
import { summarizeBackorderProducts, summarizeOrderProducts, formatPendingQuantity, pendingUnitLabel } from '@/lib/backorderProducts';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { useVendedores, useRepartidores } from '@/hooks/useTeam';
import { supabase } from '@/integrations/supabase/client';
import { ORDER_STATUS_CONFIG, OrderStatus } from '@/types';
import { getTodayBusinessDateKey, getBusinessDateKey, getTodayLimaDateKey } from '@/lib/limaTime';
import { exportToPDF, exportToXLS, ExportOrder } from '@/lib/orderExport';
import { toast } from 'sonner';
import { 
  Plus, 
  Search, 
  Filter,
  Package,
  ShoppingCart,
  Factory,
  ChevronRight,
  Loader2,
  Trash2,
  X,
  RefreshCw,
  User,
  Truck,
  FileSpreadsheet,
  Download,
  Flame,
  History,
  CheckCircle2,
  XCircle,
  FileText,
  MoreVertical,
  Share2,
  CalendarDays
} from 'lucide-react';
import { format } from 'date-fns';
import { es, enUS } from 'date-fns/locale';

interface Order {
  id: string;
  customer_id: string;
  customer_name: string;
  delivery_address: string | null;
  customer_latitude: number | null;
  customer_longitude: number | null;
  total: number;
  status: OrderStatus;
  vendedor_id: string | null;
  vendedor_name: string | null;
  repartidor_id: string | null;
  repartidor_name: string | null;
  delivery_date: string | null;
  notes: string | null;
  company_id: string;
  created_at: string;
  updated_at: string;
  delivered_at: string | null;
  delivery_confirmation_source?: string | null;
  delivery_confirmed_by_email?: string | null;
  delivery_confirmation_note?: string | null;
  order_source?: string | null;
  is_factory_direct?: boolean | null;
  customers?: {
    customer_type: string | null;
    phone: string | null;
  };
  order_items?: Array<{
    id: string;
    product_id?: string;
    product_name: string;
    quantity: number;
    unit_price: number;
    total: number;
  }>;
}

// Active statuses (orders that need attention)
const ACTIVE_STATUSES: OrderStatus[] = ['pending', 'preparation', 'ready', 'delivery'];
// Completed statuses (history)
const COMPLETED_STATUSES: OrderStatus[] = ['delivered', 'cancelled'];

export default function OrdersPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { settings, formatCurrency, t } = useSettings();

  // Tab state
  const [activeTab, setActiveTab] = useState<'active' | 'history' | 'backorders'>('active');

  // History date filter (business day)
  const [historyDate, setHistoryDate] = useState(getTodayBusinessDateKey());
  // Open orders carry forward to today's Lima calendar date without
  // changing the customer's original requested date or the accounting cutoff.
  const [todayDeliveryDay, setTodayDeliveryDay] = useState(getTodayLimaDateKey);
  useEffect(() => {
    const refreshDate = () => setTodayDeliveryDay(getTodayLimaDateKey());
    refreshDate();
    const timer = window.setInterval(refreshDate, 30000);
    window.addEventListener('focus', refreshDate);
    document.addEventListener('visibilitychange', refreshDate);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshDate);
      document.removeEventListener('visibilitychange', refreshDate);
    };
  }, []);
  const [selectedDeliveryDay, setSelectedDeliveryDay] = useState<string | null>(null);
  const deliveryDay = normalizeDeliveryDayFilter(selectedDeliveryDay, todayDeliveryDay);

  const { orders, loading, refetch } = useOrders({
    mode: 'orders-page',
    historyDate,
  });
  const { vendedores } = useVendedores();
  const { repartidores } = useRepartidores();
  
  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [vendedorFilter, setVendedorFilter] = useState<string>('all');
  const [repartidorFilter, setRepartidorFilter] = useState<string>('all');
  
  // Selection
  const [selectedOrderIds, setSelectedOrders] = useState<string[]>([]);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [deleteAll, setDeleteAll] = useState(false);
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const [isStatusOtpOpen, setIsStatusOtpOpen] = useState(false);
  const [pendingBulkStatus, setPendingBulkStatus] = useState<OrderStatus | null>(null);
  const locale = settings.language === 'es' ? es : enUS;
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const isSuperadmin = user?.role === 'superadmin' || user?.email?.toLowerCase() === 'jvelit89@gmail.com';
  const isProduction = user?.role === 'operario';
  const canManualStatusChange = isSuperadmin || isProduction;
  const canSelectOrders = isAdmin || isProduction;
  const canCreateOrders = isAdmin || user?.role === 'vendedor';
  const isRepartidor = user?.role === 'repartidor';
  const noOtpStatusOptions: OrderStatus[] = ['pending', 'preparation', 'ready'];
  const manualStatusOptions: OrderStatus[] = isSuperadmin
    ? (Object.keys(ORDER_STATUS_CONFIG) as OrderStatus[])
    : noOtpStatusOptions;

  // Filter orders based on role
  const roleFilteredOrders = orders.filter((order: Order) => {
    if (user?.role === 'vendedor') {
      // For now, show all orders for vendedor until we link users to vendedores
      return true;
    }
    return true;
  });

  // Active orders across all dates for tab counts, then filter by requested day.
  const activeOrders = useMemo(() => {
    return roleFilteredOrders.filter((order: Order) => 
      ACTIVE_STATUSES.includes(order.status)
    );
  }, [roleFilteredOrders]);

  // History orders: delivered, cancelled (filtered by actual delivery/completion date)
  const historyOrders = useMemo(() => {
    return roleFilteredOrders.filter((order: Order) => {
      if (!COMPLETED_STATUSES.includes(order.status)) return false;
      
      // Delivered orders: use delivered_at date; cancelled/others: use created_at
      const orderDay = (order.status === 'delivered' && order.delivered_at)
        ? getBusinessDateKey(order.delivered_at)
        : getBusinessDateKey(order.created_at);
      return orderDay === historyDate;
    });
  }, [roleFilteredOrders, historyDate]);

  const backorderOrders = useMemo(() => {
    return roleFilteredOrders.filter((order: Order) => order.status === 'backorder');
  }, [roleFilteredOrders]);

  const tabOrders = activeTab === 'active' ? activeOrders : activeTab === 'backorders' ? backorderOrders : historyOrders;
  const deliveryDayCounts = useMemo(
    () => getDeliveryDayCounts(tabOrders, todayDeliveryDay),
    [tabOrders, todayDeliveryDay],
  );

  // All operational date, search, export and bulk-action scopes use this list.
  // History retains its original delivered/completed business-day semantics.
  const currentOrders = useMemo(
    () => activeTab === 'history' ? tabOrders : filterByDeliveryDay(tabOrders, deliveryDay, todayDeliveryDay),
    [tabOrders, activeTab, deliveryDay, todayDeliveryDay],
  );
  const selectedOrders = useMemo(() => {
    const ids = new Set(currentOrders.map(order => order.id));
    return selectedOrderIds.filter(id => ids.has(id));
  }, [currentOrders, selectedOrderIds]);

  const handleDeliveryDayChange = (day: string) => {
    setSelectedDeliveryDay(day === todayDeliveryDay ? null : day);
    setSelectedOrders([]);
  };

  // Include active drivers and historical assignments present in this tab.
  const driverFilterKey = (order: Order) => {
    if (order.repartidor_id) return order.repartidor_id;
    const name = order.repartidor_name?.trim();
    if (!name) return 'unassigned';
    const matched = repartidores.filter(r => r.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase());
    return matched.length === 1 ? matched[0].id : `name:${name}`;
  };
  const driverOptions = new Map<string, string>();
  repartidores.filter(r => r.active).forEach(r => driverOptions.set(r.id, r.name));
  tabOrders.forEach(order => {
    const key = driverFilterKey(order);
    if (key !== 'unassigned' && !driverOptions.has(key)) {
      driverOptions.set(key, order.repartidor_name || repartidores.find(r => r.id === order.repartidor_id)?.name || (settings.language === 'es' ? `Repartidor ${key.slice(0,8)}` : `Driver ${key.slice(0,8)}`));
    }
  });
  const sortedDriverOptions = Array.from(driverOptions.entries()).sort((a,b) => a[1].localeCompare(b[1], settings.language));

  // Apply search and filters to current orders
  const filteredOrders = useMemo(() => {
    return currentOrders.filter((order: Order) => {
      const matchesSearch = 
        order.customer_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        order.id.toLowerCase().includes(searchTerm.toLowerCase());
      
      // Status filter only applies within the tab's available statuses
      const availableStatuses = activeTab === 'active' ? ACTIVE_STATUSES 
        : activeTab === 'backorders' ? ['backorder' as OrderStatus]
        : COMPLETED_STATUSES;
      const matchesStatus = statusFilter === 'all' || 
        (availableStatuses.includes(statusFilter as OrderStatus) && order.status === statusFilter);
      
      const matchesVendedor = vendedorFilter === 'all' || order.vendedor_id === vendedorFilter;
      
      const matchesRepartidor = repartidorFilter === 'all' || driverFilterKey(order) === repartidorFilter;
      return matchesSearch && matchesStatus && matchesVendedor && matchesRepartidor;
    });
  }, [currentOrders, searchTerm, statusFilter, vendedorFilter, repartidorFilter, repartidores, activeTab]);

  const visibleOrderGroups = useMemo(() => activeTab === 'history'
    ? [{ day: null, orders: filteredOrders }]
    : groupByDeliveryDay(filteredOrders, todayDeliveryDay),
    [activeTab, filteredOrders, todayDeliveryDay]);

  // Use the same visible/selected order set as the list and selected-price total.
  const pendingProducts = useMemo(() => {
    const selectedIds = new Set(selectedOrders);
    const source = activeTab === 'backorders'
      ? (selectedIds.size > 0 ? currentOrders.filter(order => selectedIds.has(order.id)) : filteredOrders)
      : [];
    return summarizeBackorderProducts(source);
  }, [activeTab, currentOrders, filteredOrders, selectedOrders]);

  // Sum the actual selected orders, including selections hidden by search/filter.
  // Work in cents to avoid floating-point rounding differences.
  const selectedTotal = useMemo(() => {
    const ids = new Set(selectedOrders);
    return currentOrders.reduce((sum, order) => {
      if (!ids.has(order.id)) return sum;
      const total = Number(order.total);
      return sum + (Number.isFinite(total) ? Math.round(total * 100) : 0);
    }, 0) / 100;
  }, [currentOrders, selectedOrders]);

  // Reset status filter when changing tabs
  const handleTabChange = (tab: string) => {
    setActiveTab(tab as 'active' | 'history' | 'backorders');
    setStatusFilter('all');
    setSelectedOrders([]);
  };

  const handleSelectOrder = (orderId: string, checked: boolean) => {
    if (checked) {
      setSelectedOrders(prev => prev.includes(orderId) ? prev : [...prev, orderId]);
    } else {
      setSelectedOrders(prev => prev.filter(id => id !== orderId));
    }
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedOrders(filteredOrders.map((o: Order) => o.id));
    } else {
      setSelectedOrders([]);
    }
  };

  const handleDeleteSelected = () => {
    setDeleteAll(false);
    setIsDeleteDialogOpen(true);
  };

  const handleDeleteAll = () => {
    setDeleteAll(true);
    setIsDeleteDialogOpen(true);
  };

  const handleDeleteSuccess = () => {
    setSelectedOrders([]);
    refetch();
  };

  const clearSelection = () => {
    setSelectedOrders([]);
  };

  // Bulk update handlers for admin
  const handleBulkStatusChange = async (newStatus: OrderStatus) => {
    if (selectedOrders.length === 0) return;

    if (!canManualStatusChange) {
      toast.error('Solo Producción o Superadmin pueden cambiar manualmente el estado');
      return;
    }

    const noOtpStatuses: OrderStatus[] = ['pending', 'preparation', 'ready'];

    if (noOtpStatuses.includes(newStatus)) {
      setIsBulkUpdating(true);
      try {
        const { error } = await supabase
          .from('orders')
          .update({
            status: newStatus,
            delivered_at: null,
            updated_at: new Date().toISOString(),
          })
          .in('id', selectedOrders);

        if (error) throw error;

        toast.success(
          `${selectedOrders.length} pedido(s) actualizado(s) a "${ORDER_STATUS_CONFIG[newStatus].label}" sin OTP`
        );
        setSelectedOrders([]);
        await refetch();
      } catch (error) {
        console.error('Direct status update error:', error);
        toast.error('Error al cambiar el estado');
      } finally {
        setIsBulkUpdating(false);
      }
      return;
    }

    if (!isSuperadmin) {
      toast.error('Este estado requiere autorización del Superadmin mediante OTP');
      return;
    }

    setPendingBulkStatus(newStatus);
    setIsStatusOtpOpen(true);
  };

  const handleBulkVendedorChange = async (vendedorId: string) => {
    if (selectedOrders.length === 0) return;
    
    const vendedor = vendedores.find(v => v.id === vendedorId);
    if (!vendedor) return;

    setIsBulkUpdating(true);
    try {
      const { error } = await supabase
        .from('orders')
        .update({
          vendedor_id: vendedorId,
          vendedor_name: vendedor.name,
          updated_at: new Date().toISOString(),
        })
        .in('id', selectedOrders);

      if (error) throw error;

      toast.success(`${selectedOrders.length} pedido(s) asignado(s) a ${vendedor.name}`);
      setSelectedOrders([]);
      refetch();
    } catch (error) {
      console.error('Error bulk updating vendedor:', error);
      toast.error('Error al asignar vendedor');
    } finally {
      setIsBulkUpdating(false);
    }
  };

  const handleBulkRepartidorChange = async (repartidorId: string) => {
    if (selectedOrders.length === 0) return;
    
    const repartidor = repartidores.find(r => r.id === repartidorId);
    if (!repartidor) return;

    // Check if this repartidor has overdue deliveries (1+ hour in transit)
    const overdueOrders = orders.filter(o => 
      o.status === 'delivery' && 
      o.repartidor_id === repartidorId &&
      (Date.now() - new Date(o.updated_at).getTime()) > 60 * 60 * 1000
    );

    if (overdueOrders.length > 0) {
      const proceed = window.confirm(
        `⚠️ ADVERTENCIA: ${repartidor.name} tiene ${overdueOrders.length} entrega(s) sin marcar como entregadas (más de 1 hora en tránsito).\n\n` +
        `¿Deseas asignar los pedidos de todas formas?`
      );
      if (!proceed) return;
    }

    setIsBulkUpdating(true);
    try {
      const { error } = await supabase
        .from('orders')
        .update({
          repartidor_id: repartidorId,
          repartidor_name: repartidor.name,
          updated_at: new Date().toISOString(),
        })
        .in('id', selectedOrders);

      if (error) throw error;

      toast.success(`${selectedOrders.length} pedido(s) asignado(s) a ${repartidor.name}`);
      setSelectedOrders([]);
      refetch();
    } catch (error) {
      console.error('Error bulk updating repartidor:', error);
      toast.error('Error al asignar repartidor');
    } finally {
      setIsBulkUpdating(false);
    }
  };

  const activeVendedores = vendedores.filter(v => v.active);
  const activeRepartidores = repartidores.filter(r => r.active);

  // Status labels for export
  const statusLabels = Object.fromEntries(
    Object.entries(ORDER_STATUS_CONFIG).map(([key, config]) => [key, config.label])
  );

  // Export handlers
  const handleExport = (ordersToExport: Order[], fileName: string, type: 'pdf' | 'xls') => {
    if (ordersToExport.length === 0) {
      toast.error(settings.language === 'es' ? 'No hay pedidos para exportar' : 'No orders to export');
      return;
    }

    const exportOrders: ExportOrder[] = ordersToExport.map(o => ({
      id: o.id,
      customer_name: o.customer_name,
      status: o.status,
      total: o.total,
      vendedor_name: o.vendedor_name,
      repartidor_name: o.repartidor_name,
      delivery_address: o.delivery_address,
      created_at: o.created_at,
      delivered_at: o.delivered_at,
      order_items: o.order_items,
    }));

    const options = {
      orders: exportOrders,
      fileName,
      formatCurrency,
      statusLabels,
    };

    if (type === 'pdf') {
      exportToPDF(options);
      toast.success('Abriendo PDF para imprimir...');
    } else {
      exportToXLS(options);
      toast.success('Excel descargado');
    }
  };

  const handleExportFiltered = (type: 'pdf' | 'xls') => {
    handleExport(filteredOrders, 'pedidos_filtrados', type);
  };

  const handleExportByStatus = (status: OrderStatus, type: 'pdf' | 'xls') => {
    const statusOrders = currentOrders.filter((o: Order) => o.status === status);
    const statusName = ORDER_STATUS_CONFIG[status].label.toLowerCase().replace(/\s+/g, '_');
    handleExport(statusOrders, `pedidos_${statusName}`, type);
  };

  const backorderCount = backorderOrders.length;

  // Count stats for tabs
  const activeCount = activeOrders.length;
  const historyCount = historyOrders.length;
  const deliveredCount = historyOrders.filter(o => o.status === 'delivered').length;
  const cancelledCount = historyOrders.filter(o => o.status === 'cancelled').length;

  // Status options based on current tab
  const statusOptions = activeTab === 'active' 
    ? ACTIVE_STATUSES 
    : activeTab === 'backorders'
      ? ['backorder' as OrderStatus]
      : COMPLETED_STATUSES;

  return (
    <div className="p-4 md:p-6 space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t.orders}</h1>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <DailyClosing orders={orders} refetchOrders={refetch} />
          <SyncIndicator />
          {/* Mass deletion disabled after the 28/11/2026 incident.
              Individual selected-order deletion remains available with OTP. */}
          {isAdmin && (
            <Button
              variant="outline"
              disabled
              className="gap-2 text-muted-foreground"
              title="Eliminación masiva deshabilitada por seguridad"
            >
              <Trash2 className="w-4 h-4" />
              <span className="hidden sm:inline">Eliminar Todo deshabilitado</span>
            </Button>
          )}
          {isAdmin && user?.companyId && (
            <Button 
              variant="outline" 
              onClick={() => {
                const url = window.location.origin + '/pedidos';
                window.open(url, '_blank');
              }}
              className="gap-2"
            >
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">Portal Online</span>
            </Button>
          )}
          {canCreateOrders && (
            <Button onClick={() => navigate('/orders/new')} className="gap-2">
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">{t.newOrder}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="active" className="gap-1.5 text-xs sm:text-sm">
            <Flame className="w-3.5 h-3.5" />
            Activos ({activeCount})
          </TabsTrigger>
          <TabsTrigger value="backorders" className="gap-1.5 relative text-xs sm:text-sm">
            <span>⏳</span>
            Pre-pedidos
            {backorderCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 text-xs rounded-full bg-amber-500 text-white font-bold leading-none">
                {backorderCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5 text-xs sm:text-sm">
            <History className="w-3.5 h-3.5" />
            Historial
          </TabsTrigger>
        </TabsList>

        {activeTab !== 'history' && (
          <DeliveryDaySelector
            value={deliveryDay}
            today={todayDeliveryDay}
            counts={deliveryDayCounts}
            visibleCount={filteredOrders.length}
            language={settings.language}
            onChange={handleDeliveryDayChange}
          />
        )}

        {activeTab === 'backorders' && !loading && (
          <BackorderProductsSummary summary={pendingProducts} selected={selectedOrders.length > 0} language={settings.language} />
        )}

        {/* History date selector */}
        {activeTab === 'history' && (
          <Card className="mt-4">
            <CardContent className="p-4">
              <BusinessDaySelector 
                selectedDate={historyDate} 
                onDateChange={(date) => { setHistoryDate(date); setSelectedOrders([]); }} 
              />
              <div className="flex items-center gap-4 mt-3 text-sm">
                <div className="flex items-center gap-1 text-green-600">
                  <CheckCircle2 className="w-4 h-4" />
                  {deliveredCount} entregados
                </div>
                <div className="flex items-center gap-1 text-red-600">
                  <XCircle className="w-4 h-4" />
                  {cancelledCount} cancelados
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Selection toolbar - shown when orders are selected */}
        {canSelectOrders && selectedOrders.length > 0 && (
          <Card className="border-primary bg-primary/5 mt-4">
            <CardContent className="p-3 space-y-3">
              {/* Header row */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Button variant="ghost" size="icon" onClick={clearSelection} disabled={isBulkUpdating}>
                    <X className="w-4 h-4" />
                  </Button>
                  <span className="text-sm font-medium">
                    {selectedOrders.length} {settings.language === 'es' ? 'seleccionado(s)' : 'selected'}
                  </span>
                  {isBulkUpdating && <RefreshCw className="w-4 h-4 animate-spin" />}
                </div>
                {isAdmin && (
                  <Button variant="destructive" size="sm" onClick={handleDeleteSelected} className="gap-2" disabled={isBulkUpdating}>
                    <Trash2 className="w-4 h-4" />
                    <span className="hidden sm:inline">
                      {settings.language === 'es' ? 'Eliminar' : 'Delete'}
                    </span>
                  </Button>
                )}
              </div>
              
              {/* Bulk actions row */}
              <div className="flex flex-wrap gap-2">
                {/* Production + Superadmin: pending/preparation/ready without OTP; sensitive statuses require OTP */}
                {canManualStatusChange && (
                <Select onValueChange={(value) => handleBulkStatusChange(value as OrderStatus)} disabled={isBulkUpdating}>
                  <SelectTrigger className="w-auto min-w-[160px]">
                    <Filter className="w-4 h-4 mr-2" />
                    <span className="text-sm">Cambiar estado</span>
                  </SelectTrigger>
                  <SelectContent>
                    {manualStatusOptions.map((status) => {
                      const config = ORDER_STATUS_CONFIG[status];
                      return (
                        <SelectItem key={status} value={status}>
                          {config.icon} {config.label}
                          {isSuperadmin && !noOtpStatusOptions.includes(status) ? ' 🔐' : ''}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
                )}

                {isAdmin && (
                  <>
                {/* Bulk Vendedor Change */}
                <Select onValueChange={handleBulkVendedorChange} disabled={isBulkUpdating}>
                  <SelectTrigger className="w-auto min-w-[160px]">
                    <User className="w-4 h-4 mr-2" />
                    <span className="text-sm">Asignar vendedor</span>
                  </SelectTrigger>
                  <SelectContent>
                    {activeVendedores.map(v => (
                      <SelectItem key={v.id} value={v.id}>
                        🧑‍💼 {v.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* Bulk Repartidor Change */}
                <Select onValueChange={handleBulkRepartidorChange} disabled={isBulkUpdating}>
                  <SelectTrigger className="w-auto min-w-[160px]">
                    <Truck className="w-4 h-4 mr-2" />
                    <span className="text-sm">Asignar repartidor</span>
                  </SelectTrigger>
                  <SelectContent>
                    {activeRepartidores.map(r => (
                      <SelectItem key={r.id} value={r.id}>
                        🚚 {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Search and Filters */}
        <Card className="mt-4">
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              {canSelectOrders && filteredOrders.length > 0 && (
                <div className="flex items-center">
                  <Checkbox
                    checked={filteredOrders.every(order => selectedOrders.includes(order.id)) ? true : filteredOrders.some(order => selectedOrders.includes(order.id)) ? 'indeterminate' : false}
                    onCheckedChange={handleSelectAll}
                  />
                </div>
              )}
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input
                  placeholder={settings.language === 'es' ? 'Buscar por cliente o ID...' : 'Search by customer or ID...'}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9"
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-40">
                  <Filter className="w-4 h-4 mr-2" />
                  <SelectValue placeholder={t.status} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {settings.language === 'es' ? 'Todos los estados' : 'All statuses'}
                  </SelectItem>
                  {statusOptions.map(status => (
                    <SelectItem key={status} value={status}>
                      {ORDER_STATUS_CONFIG[status].icon} {settings.language === 'es' ? ORDER_STATUS_CONFIG[status].label : ORDER_STATUS_CONFIG[status].labelEn}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={vendedorFilter} onValueChange={setVendedorFilter}>
                <SelectTrigger className="w-full sm:w-44">
                  <SelectValue placeholder={settings.language === 'es' ? 'Vendedor' : 'Vendor'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    {settings.language === 'es' ? 'Todos los vendedores' : 'All vendors'}
                  </SelectItem>
                  {vendedores.filter(v => v.active).map(v => (
                    <SelectItem key={v.id} value={v.id}>
                      🧑‍💼 {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={repartidorFilter} onValueChange={value => { setRepartidorFilter(value); setSelectedOrders([]); }}>
                <SelectTrigger className="w-full sm:w-52" aria-label={settings.language === 'es' ? 'Filtrar por repartidor' : 'Filter by driver'}>
                  <Truck className="w-4 h-4 mr-2 shrink-0" />
                  <SelectValue placeholder={settings.language === 'es' ? 'Repartidor' : 'Driver'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{settings.language === 'es' ? 'Todos los repartidores' : 'All drivers'}</SelectItem>
                  <SelectItem value="unassigned">{settings.language === 'es' ? 'Sin asignar' : 'Unassigned'}</SelectItem>
                  {sortedDriverOptions.map(([id,name]) => (
                    <SelectItem key={id} value={id}>{name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            {/* Quick total of selected orders and existing export menu */}
            {((isAdmin && filteredOrders.length > 0) || (canSelectOrders && selectedOrders.length > 0)) && (
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t">
                {canSelectOrders && selectedOrders.length > 0 && (
                  <div role="status" aria-live="polite" aria-atomic="true" className="flex flex-wrap items-baseline justify-end gap-x-2 gap-y-1 rounded-lg border border-primary/20 bg-primary/5 px-3 py-1.5 text-sm">
                    <span className="font-medium text-muted-foreground">{settings.language === 'es' ? 'Total seleccionado' : 'Selected total'}</span>
                    <span className="text-lg font-bold tabular-nums text-primary">{formatCurrency(selectedTotal)}</span>
                  </div>
                )}
                {isAdmin && filteredOrders.length > 0 && <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="gap-2">
                      <Download className="w-4 h-4" />
                      Exportar ({filteredOrders.length})
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuItem onClick={() => handleExportFiltered('pdf')}>
                      <FileText className="w-4 h-4 mr-2" />
                      📄 Vista actual (PDF)
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleExportFiltered('xls')}>
                      <FileSpreadsheet className="w-4 h-4 mr-2" />
                      📊 Vista actual (Excel)
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {activeTab === 'active' && (
                      <>
                        <DropdownMenuItem onClick={() => handleExportByStatus('pending', 'pdf')}>
                          🕐 Pendientes (PDF)
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleExportByStatus('pending', 'xls')}>
                          🕐 Pendientes (Excel)
                        </DropdownMenuItem>
                      </>
                    )}
                    {activeTab === 'history' && (
                      <>
                        <DropdownMenuItem onClick={() => handleExportByStatus('delivered', 'pdf')}>
                          ✅ Entregados (PDF)
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleExportByStatus('delivered', 'xls')}>
                          ✅ Entregados (Excel)
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleExportByStatus('cancelled', 'pdf')}>
                          ❌ Cancelados (PDF)
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleExportByStatus('cancelled', 'xls')}>
                          ❌ Cancelados (Excel)
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Orders List */}
        {loading ? (
          <div className="text-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-primary mx-auto" />
          </div>
        ) : filteredOrders.length === 0 ? (
          <Card className="mt-4">
            <CardContent className="py-12 text-center">
          <Package className="w-16 h-16 mx-auto mb-4 text-muted-foreground/50" />
              <p className="text-lg font-medium text-muted-foreground">
                {activeTab === 'history' ? (settings.language === 'es' ? 'Sin pedidos en esta fecha' : 'No orders on this date')
                  : settings.language === 'es' ? 'Sin pedidos en esta vista' : 'No orders in this view'}
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {settings.language === 'es'
                  ? 'Selecciona otra fecha o cambia los filtros de búsqueda.'
                  : 'Choose another date or change the search filters.'}
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3 mt-4">
            {visibleOrderGroups.map(group => (
              <section key={activeTab === 'history' ? 'history' : group.day ?? 'unscheduled'} className="space-y-3">
                {activeTab !== 'history' && deliveryDay === 'all' && (
                  <div className="flex flex-wrap items-center gap-2 px-1 pt-2">
                    <CalendarDays className="w-4 h-4 text-muted-foreground" />
                    <h3 className="text-sm font-semibold capitalize">
                      {group.day ? formatDeliveryDay(group.day, settings.language, true) : settings.language === 'es' ? 'Sin fecha de entrega' : 'No delivery date'}
                    </h3>
                    <Badge variant="secondary">{group.orders.length}</Badge>
                  </div>
                )}
            {group.orders.map((order: Order, index: number) => (
              <motion.div
                key={order.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(index, 10) * 0.03 }}
              >
                <Card 
                  className={`card-interactive cursor-pointer ${selectedOrders.includes(order.id) ? 'ring-2 ring-primary' : ''}`}
                >
                  <CardContent className="p-4">
                    <div className="flex items-center gap-4">
                      {canSelectOrders && (
                        <Checkbox
                          checked={selectedOrders.includes(order.id)}
                          onCheckedChange={(checked) => handleSelectOrder(order.id, checked as boolean)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      )}
                      <div 
                        className="flex-1 min-w-0 flex items-center gap-4"
                        onClick={() => navigate(`/orders/${order.id}`)}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="font-semibold truncate">{order.customer_name}</p>
                            <span className={`px-2.5 py-1 text-xs rounded-full font-medium inline-flex items-center gap-1 ${ORDER_STATUS_CONFIG[order.status].className}`}>
                              {ORDER_STATUS_CONFIG[order.status].icon} {settings.language === 'es' ? ORDER_STATUS_CONFIG[order.status].label : ORDER_STATUS_CONFIG[order.status].labelEn}
                            </span>
                            {order.status === 'delivered' && order.delivery_confirmation_source === 'superadmin_otp' && (
                              <Badge variant="secondary" className="bg-violet-100 text-violet-800 hover:bg-violet-100 border border-violet-200 font-semibold">
                                🛡️ Entregado por Superadmin · OTP
                              </Badge>
                            )}
                            {order.order_source === 'online' && (
                              <Badge variant="secondary" className="bg-blue-100 text-blue-700 hover:bg-blue-100 border-none">
                                <ShoppingCart className="w-3 h-3 mr-1" /> Online
                              </Badge>
                            )}
                            {order.is_factory_direct && (
                              <Badge variant="secondary" className="bg-amber-100 text-amber-700 hover:bg-amber-100 border-none">
                                <Factory className="w-3 h-3 mr-1" /> Fábrica
                              </Badge>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-sm text-muted-foreground flex-wrap">
                            <span>#{order.id.slice(0, 8)}</span>
                            <span>•</span>
                            <span>{order.order_items?.length || 0} {settings.language === 'es' ? 'producto' : 'product'}{(order.order_items?.length || 0) !== 1 ? 's' : ''}</span>
                            <span>•</span>
                            <span className="font-medium text-foreground">{formatCurrency(order.total)}</span>
                          </div>
                          {!!order.order_items?.length && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {summarizeOrderProducts([order]).rows.map(row => (
                                <span key={row.key} title={row.name} className="inline-flex flex-wrap items-baseline gap-x-1.5 rounded-md border border-primary/20 bg-primary/5 px-2 py-1 text-xs">
                                  <span className="font-semibold tabular-nums text-primary">{formatPendingQuantity(row.quantity, settings.language)} {pendingUnitLabel(row.unit, row.quantity, settings.language)}</span>
                                  <span className="min-w-0 break-words text-foreground">{row.kind === 'ice' ? (settings.language === 'es' ? 'Hielo ' : 'Ice ') : row.kind === 'water' ? (settings.language === 'es' ? 'Agua ' : 'Water ') : ''}{row.label}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs sm:text-sm">
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <User className="h-3.5 w-3.5 shrink-0 text-primary" />
                              <span className="text-muted-foreground">{settings.language === 'es' ? 'Vendedor:' : 'Vendor:'}</span>
                              <span className="font-medium text-primary break-words">{order.vendedor_name || vendedores.find(v => v.id === order.vendedor_id)?.name || (order.is_factory_direct ? (settings.language === 'es' ? 'Directo de Fábrica' : 'Factory direct') : (settings.language === 'es' ? 'Sin asignar' : 'Unassigned'))}</span>
                            </span>
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <Truck className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <span className="text-muted-foreground">{settings.language === 'es' ? 'Repartidor:' : 'Driver:'}</span>
                              <span className="font-medium text-foreground break-words">{order.repartidor_name || repartidores.find(r => r.id === order.repartidor_id)?.name || (settings.language === 'es' ? 'Sin asignar' : 'Unassigned')}</span>
                            </span>
                          </div>
                          {activeTab !== 'history' && (
                            <div className="sm:hidden flex items-center gap-1.5 mt-2 text-xs font-medium">
                              <CalendarDays className="w-3.5 h-3.5 shrink-0 text-primary" />
                              {settings.language === 'es' ? 'Entrega:' : 'Delivery:'} {operationalDeliveryDay(order, todayDeliveryDay)
                                ? formatDeliveryDay(operationalDeliveryDay(order, todayDeliveryDay)!, settings.language)
                                : settings.language === 'es' ? 'Sin fecha' : 'No date'}
                            </div>
                          )}
                          {activeTab !== 'history' && requestedDeliveryDay(order) && requestedDeliveryDay(order) !== operationalDeliveryDay(order, todayDeliveryDay) && (
                            <p className="mt-1 text-xs text-muted-foreground">
                              {settings.language === 'es' ? 'Fecha solicitada originalmente:' : 'Originally requested:'} {formatDeliveryDay(requestedDeliveryDay(order)!, settings.language)}
                            </p>
                          )}
                          {order.delivery_address && (
                            <div className="flex items-center gap-2 mt-2 text-xs text-muted-foreground">
                              <span>📍 {order.delivery_address}</span>
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>

                          <div className="text-right hidden sm:block shrink-0">
                            {activeTab !== 'history' ? (
                              <>
                                <p className="text-xs text-muted-foreground">{settings.language === 'es' ? 'Entrega del día' : 'Delivery day'}</p>
                                <p className="text-sm font-semibold">
                                  {operationalDeliveryDay(order, todayDeliveryDay)
                                    ? formatDeliveryDay(operationalDeliveryDay(order, todayDeliveryDay)!, settings.language)
                                    : settings.language === 'es' ? 'Sin fecha' : 'No date'}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {settings.language === 'es' ? 'Registro:' : 'Created:'} {format(new Date(order.created_at), 'dd MMM · HH:mm', { locale })}
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="text-sm font-medium">
                                  {format(new Date(order.created_at), 'dd MMM', { locale })}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {format(new Date(order.created_at), 'HH:mm')}
                                </p>
                              </>
                            )}
                          </div>
                          <ChevronRight className="w-5 h-5 text-muted-foreground" />
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
              </section>
            ))}
          </div>
        )}

        {/* Historical audit stays out of the operational flow. It appears only after delivered/cancelled orders. */}
        {activeTab === 'history' && isAdmin && (
          <DeletedOrdersArchivePanel />
        )}
      </Tabs>

      <MarkDeliveredOTPDialog
        open={isStatusOtpOpen}
        onOpenChange={setIsStatusOtpOpen}
        orderIds={selectedOrders}
        targetStatus={pendingBulkStatus || 'pending'}
        targetStatusLabel={ORDER_STATUS_CONFIG[pendingBulkStatus || 'pending'].label}
        onSuccess={() => {
          setPendingBulkStatus(null);
          setSelectedOrders([]);
          refetch();
        }}
      />

      {/* Delete Dialog */}
        <DeleteOrdersDialog
          open={isDeleteDialogOpen}
          onOpenChange={setIsDeleteDialogOpen}
          orderIds={selectedOrders}
          deleteAll={deleteAll}
          onSuccess={handleDeleteSuccess}
          language={settings.language}
        />

      </div>
    );
  }
