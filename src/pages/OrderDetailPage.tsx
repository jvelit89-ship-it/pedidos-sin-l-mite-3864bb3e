import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { OrderStatus, ORDER_STATUS_CONFIG, STATUS_TRANSITION_PERMISSIONS } from '@/types';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { useSalesNote } from '@/hooks/useSalesNote';
import { SalesNotePrint } from '@/components/SalesNotePrint';
import { OrderReceiptButton } from '@/components/OrderReceiptButton';
import { toast } from 'sonner';
import { 
  ArrowLeft, 
  MapPin, 
  User, 
  Calendar,
  Package,
  Truck,
  RefreshCw,
  FileText,
  Loader2,
  Share2,
  Copy,
  ExternalLink,
  MessageCircle,
  Pencil
} from 'lucide-react';
import { OrderEditDialog } from '@/components/OrderEditDialog';
import { MarkDeliveredOTPDialog } from '@/components/MarkDeliveredOTPDialog';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Tables } from '@/integrations/supabase/types';

type OrderItem = Tables<'order_items'>;

interface OrderWithItems {
  id: string;
  customer_id: string;
  customer_name: string;
  document_number?: string | null;
  document_type?: string | null;
  customer_type?: 'minorista' | 'mayorista' | 'distribuidor' | null;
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
  seller_delivery_review_requested_at?: string | null;
  seller_delivery_review_status?: 'conforme' | 'observado' | null;
  seller_delivery_observation?: string | null;
  seller_delivery_reviewed_at?: string | null;
  seller_delivery_reviewed_by_name?: string | null;
  tracking_code: string | null;
  items: OrderItem[];
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { formatCurrency, formatDateLocal } = useSettings();
  const { generateSalesNote, isGenerating, salesNoteHtml, noteNumber, isDialogOpen, closeDialog } = useSalesNote();
  const [order, setOrder] = useState<OrderWithItems | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isMarkDeliveredOpen, setIsMarkDeliveredOpen] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<OrderStatus | null>(null);

  useEffect(() => {
    if (id) {
      loadOrder();
    }
  }, [id]);

  const loadOrder = async () => {
    setIsLoading(true);
    try {
      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .select('*, customers(customer_type)')
        .eq('id', id)
        .maybeSingle();

      if (orderError) throw orderError;

      if (orderData) {
        const { data: itemsData, error: itemsError } = await supabase
          .from('order_items')
          .select('*')
          .eq('order_id', id);

        if (itemsError) throw itemsError;

        setOrder({
          ...orderData,
          customer_type: (orderData as any).customers?.customer_type || null,
          items: itemsData || [],
        });
      }
    } catch (error) {
      console.error('Error loading order:', error);
      toast.error('Error al cargar el pedido');
    } finally {
      setIsLoading(false);
    }
  };

  const handleStatusChange = async (newStatus: OrderStatus) => {
    if (!order || !user) return;

    const isSuperadmin = user.role === 'superadmin' || user.email?.toLowerCase() === 'jvelit89@gmail.com';
    const isProduction = user.role === 'operario';

    if (!isSuperadmin && !isProduction) {
      toast.error('Solo Producción o Superadmin pueden cambiar manualmente el estado');
      return;
    }

    const noOtpStatuses: OrderStatus[] = ['pending', 'preparation', 'ready'];

    if (noOtpStatuses.includes(newStatus)) {
      setIsUpdating(true);
      try {
        const updateData = {
          status: newStatus,
          delivered_at: null,
          updated_at: new Date().toISOString(),
        };

        const { error } = await supabase
          .from('orders')
          .update(updateData)
          .eq('id', order.id);

        if (error) throw error;

        setOrder(prev => prev ? { ...prev, ...updateData } : null);
        toast.success(`Estado cambiado a "${ORDER_STATUS_CONFIG[newStatus].label}" sin OTP`);
      } catch (error) {
        console.error('Direct status update error:', error);
        toast.error('Error al cambiar el estado');
      } finally {
        setIsUpdating(false);
      }
      return;
    }

    if (!isSuperadmin) {
      toast.error('Este estado requiere autorización del Superadmin mediante OTP');
      return;
    }

    setPendingStatus(newStatus);
    setIsMarkDeliveredOpen(true);
  };

  const handleCancel = async () => {
    if (!order) return;
    await handleStatusChange('cancelled');
  };

  const handleRegenerateSalesNote = async () => {
    if (!order) return;

    // Extraer DNI/RUC de las notas si existe
    let documentNumber = '';
    let documentType: 'dni' | 'ruc' = 'dni';
    if (order.notes) {
      const dniMatch = order.notes.match(/DNI:\s*(\d{8})/);
      const rucMatch = order.notes.match(/RUC:\s*(\d{11})/);
      if (rucMatch) {
        documentNumber = rucMatch[1];
        documentType = 'ruc';
      } else if (dniMatch) {
        documentNumber = dniMatch[1];
        documentType = 'dni';
      }
    }

    await generateSalesNote({
      order_id: order.id,
      customer_name: order.customer_name,
      customer_ruc: documentNumber || undefined,
      customer_address: order.delivery_address || '',
      order_items: order.items.map(item => ({
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        total: item.total,
      })),
      total: order.total,
      delivery_date: order.delivery_date || undefined,
      notes: order.notes?.replace(/^(DNI|RUC):\s*\d+\s*\|\s*/, '') || undefined,
      vendedor_name: order.vendedor_name || undefined,
      payment_method: 'Contado',
      document_type: documentType,
    });
  };

  if (isLoading) {
    return (
      <div className="p-4 md:p-6 flex items-center justify-center min-h-[50vh]">
        <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full"></div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="p-4 md:p-6 text-center">
        <Package className="w-16 h-16 mx-auto mb-4 text-muted-foreground/50" />
        <p className="text-lg font-medium text-muted-foreground">Pedido no encontrado</p>
        <Button variant="outline" onClick={() => navigate(-1)} className="mt-4">
          Volver
        </Button>
      </div>
    );
  }

  const noOtpStatuses: OrderStatus[] = ['pending', 'preparation', 'ready'];
  const isSuperadminUser =
    user?.role === 'superadmin' ||
    user?.email?.toLowerCase() === 'jvelit89@gmail.com';
  const allowedStatuses: OrderStatus[] = isSuperadminUser
    ? (Object.keys(ORDER_STATUS_CONFIG) as OrderStatus[])
    : user?.role === 'operario'
      ? noOtpStatuses
      : [];
  const canChangeStatus = allowedStatuses.length > 0;
  
  // Hide tracking code for repartidores and operarios
  const canViewTrackingCode = user?.role === 'admin' || user?.role === 'superadmin' || user?.role === 'vendedor';

  // Can edit order: admins can edit any order, vendedores only before 'delivery' status
  const isAdmin = user?.role === 'admin' || user?.role === 'superadmin';
  const isAssignedVendedor = user?.role === 'vendedor' && user?.vendedorId === order.vendedor_id;
  const isBeforeDelivery = !['delivery', 'delivered', 'cancelled'].includes(order.status);
  // Admins can edit any order regardless of status, vendedores only before delivery
  const canEditOrder = isAdmin || (isBeforeDelivery && isAssignedVendedor);

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground">Pedido #{order.id.slice(0, 8)}</h1>
          </div>
        </div>
        {canEditOrder && (
          <Button variant="outline" size="icon" onClick={() => setIsEditDialogOpen(true)}>
            <Pencil className="w-4 h-4" />
          </Button>
        )}
      </div>

      {/* Status Card */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-muted-foreground mb-3">
            {format(new Date(order.created_at), "d 'de' MMMM, yyyy 'a las' HH:mm", { locale: es })}
          </p>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className={`px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-2 ${ORDER_STATUS_CONFIG[order.status].className}`}>
                  <span className="text-lg">{ORDER_STATUS_CONFIG[order.status].icon}</span>
                  {ORDER_STATUS_CONFIG[order.status].label}
                </div>
              </div>
              {canChangeStatus && (
                <Select
                  value={order.status}
                  onValueChange={(value) => handleStatusChange(value as OrderStatus)}
                  disabled={isUpdating}
                >
                  <SelectTrigger className="w-48">
                    {isUpdating ? (
                      <RefreshCw className="w-4 h-4 animate-spin mr-2" />
                    ) : null}
                    <SelectValue placeholder="Cambiar estado" />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(ORDER_STATUS_CONFIG)
                      .filter(([key]) => allowedStatuses.includes(key as OrderStatus))
                      .map(([key, config]) => (
                        <SelectItem key={key} value={key}>
                          {config.icon} {config.label}
                          {isSuperadminUser && !noOtpStatuses.includes(key as OrderStatus) ? ' 🔐' : ''}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            {order.status === 'delivered' && order.delivery_confirmation_source === 'superadmin_otp' && (
              <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm">
                <p className="font-semibold text-violet-800">🛡️ Entregado por Superadmin mediante OTP</p>
                <p className="mt-1 text-violet-700">
                  Este pedido fue marcado como entregado administrativamente para apoyar al repartidor.
                </p>
                {order.delivery_confirmed_by_email && (
                  <p className="mt-1 text-xs text-violet-600">
                    Autorizado por: {order.delivery_confirmed_by_email}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {/* Customer Info */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
      >
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <User className="w-4 h-4" />
              Cliente
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <p className="font-semibold">{order.customer_name}</p>
            </div>
            <div className="flex items-start gap-2 text-sm text-muted-foreground">
              <MapPin className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{order.delivery_address}</span>
            </div>
            {order.delivery_date && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Calendar className="w-4 h-4" />
                <span>Entrega: {formatDateLocal(order.delivery_date)}</span>
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {/* Products */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
      >
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Package className="w-4 h-4" />
              Productos ({order.items.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {order.items.map((item, index) => (
                <div key={index} className="flex items-center justify-between py-2 border-b last:border-0">
                  <div>
                    <p className="font-medium">{item.product_name}</p>
                    <p className="text-sm text-muted-foreground">
                      {item.quantity} × {formatCurrency(item.unit_price)}
                    </p>
                  </div>
                  <p className="font-semibold">{formatCurrency(item.total)}</p>
                </div>
              ))}
            </div>
            <div className="mt-4 pt-4 border-t flex justify-between items-center">
              <span className="text-lg font-semibold">Total</span>
              <span className="text-2xl font-bold text-primary">{formatCurrency(order.total)}</span>
            </div>
          </CardContent>
        </Card>
      </motion.div>

      {/* Assignment Info */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3 }}
      >
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Truck className="w-4 h-4" />
              Asignación
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Vendedor</span>
              <span className="font-medium">{order.vendedor_name || 'No asignado'}</span>
            </div>
            {order.repartidor_name && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Repartidor</span>
                <span className="font-medium">{order.repartidor_name}</span>
              </div>
            )}
            {order.delivered_at && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Entregado</span>
                <span className="font-medium">
                  {format(new Date(order.delivered_at), "d MMM, HH:mm", { locale: es })}
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      </motion.div>

      {order.status === 'delivered' && order.seller_delivery_reviewed_at && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
        >
          <Card className={
            order.seller_delivery_review_status === 'observado'
              ? 'border-amber-300 bg-amber-50/40'
              : 'border-emerald-200 bg-emerald-50/30'
          }>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="w-4 h-4" />
                Validación del vendedor
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={
                  order.seller_delivery_review_status === 'observado'
                    ? 'font-semibold text-amber-800'
                    : 'font-semibold text-emerald-800'
                }>
                  {order.seller_delivery_review_status === 'observado'
                    ? '⚠️ Entrega con observación'
                    : '✅ Entrega conforme'}
                </span>
                {order.seller_delivery_reviewed_by_name && (
                  <span className="text-muted-foreground">
                    · {order.seller_delivery_reviewed_by_name}
                  </span>
                )}
              </div>
              {order.seller_delivery_observation && (
                <p className="rounded-lg border bg-white/70 p-3 whitespace-pre-wrap">
                  {order.seller_delivery_observation}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Revisado {format(new Date(order.seller_delivery_reviewed_at), "d MMM yyyy, HH:mm", { locale: es })}
              </p>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {/* Notes */}
      {order.notes && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
        >
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Notas</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground">{order.notes}</p>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {/* Share Tracking Link */}
      {order.tracking_code && canViewTrackingCode && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
        >
          <Card className="border-primary/20 bg-primary/5">
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <p className="text-sm text-muted-foreground">Código de seguimiento</p>
                  <p className="font-mono font-bold text-lg">{order.tracking_code}</p>
                </div>
                <ExternalLink className="w-5 h-5 text-primary" />
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex gap-2">
                  <Button 
                    variant="outline"
                    className="w-full gap-2"
                    onClick={() => {
                      const url = `${window.location.origin}/track/${order.tracking_code}`;
                      window.open(url, '_blank');
                    }}
                  >
                    <ExternalLink className="w-4 h-4" />
                    Ver Seguimiento
                  </Button>
                </div>
                <Button 
                  className="w-full gap-2 bg-[#25D366] hover:bg-[#22c35e] text-white"
                  onClick={() => {
                    const url = `${window.location.origin}/track/${order.tracking_code}`;
                    const message = `¡Hola ${order.customer_name}! 👋\n\n📦 Tu pedido está en camino.\n\n🔗 Puedes seguir el estado de tu pedido en tiempo real aquí:\n${url}\n\nCódigo de seguimiento: *${order.tracking_code}*\n\n¡Gracias por tu compra!`;
                    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
                    window.open(whatsappUrl, '_blank');
                  }}
                >
                  <MessageCircle className="w-4 h-4" />
                  Enviar por WhatsApp
                </Button>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      )}

      {/* Sales Note Button */}
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.6 }}
      >
        <Button 
          onClick={handleRegenerateSalesNote} 
          variant="outline" 
          className="w-full gap-2"
          disabled={isGenerating}
        >
          {isGenerating ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <FileText className="w-4 h-4" />
          )}
          Descargar Nota de Venta
        </Button>
      </motion.div>

      <OrderReceiptButton key={order.id} order={order} />

      {/* Actions */}
      {canChangeStatus && order.status !== 'cancelled' && order.status !== 'delivered' && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.7 }}
        >
          <Button variant="destructive" className="w-full" onClick={handleCancel}>
            Cancelar Pedido
          </Button>
        </motion.div>
      )}

      {/* Sales Note Print Dialog */}
      <SalesNotePrint 
        html={salesNoteHtml}
        noteNumber={noteNumber}
        open={isDialogOpen}
        onClose={closeDialog}
      />

      {/* Edit Order Dialog */}
      {order && (
        <OrderEditDialog
          open={isEditDialogOpen}
          onOpenChange={setIsEditDialogOpen}
          order={{
            id: order.id,
            company_id: order.company_id,
            customer_id: order.customer_id,
            customer_type: order.customer_type,
            delivery_address: order.delivery_address,
            delivery_date: order.delivery_date,
            notes: order.notes,
            repartidor_id: order.repartidor_id,
            repartidor_name: order.repartidor_name,
            vendedor_id: order.vendedor_id,
            vendedor_name: order.vendedor_name,
            created_at: order.created_at,
            items: order.items.map(item => ({
              id: item.id,
              product_id: item.product_id,
              product_name: item.product_name,
              quantity: item.quantity,
              unit_price: item.unit_price,
              total: item.total,
            })),
          }}
          onSuccess={loadOrder}
        />
      )}

      <MarkDeliveredOTPDialog
        open={isMarkDeliveredOpen}
        onOpenChange={setIsMarkDeliveredOpen}
        orderIds={order ? [order.id] : []}
        targetStatus={pendingStatus || order.status}
        targetStatusLabel={ORDER_STATUS_CONFIG[pendingStatus || order.status].label}
        onSuccess={() => {
          setPendingStatus(null);
          loadOrder();
        }}
      />
    </div>
  );
}
