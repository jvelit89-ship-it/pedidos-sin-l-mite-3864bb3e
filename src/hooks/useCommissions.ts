import { useCallback, useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useRealtimeQuery } from './useSupabaseData';
import { toast } from 'sonner';
import { getBusinessDateKey } from '@/lib/limaTime';
import { isFactoryPickupForDeliveryCommission } from '@/lib/factoryPickup';

type CommissionType = 'vendedor' | 'operario' | 'repartidor';

function buildCommissionKey(sourceType: 'order' | 'prepaid' | 'production', sourceId: string, productId: string) {
  return `${sourceType}:${sourceId}:${productId}`;
}

async function getCommissionExclusionSet(companyId: string, commissionType: CommissionType): Promise<Set<string>> {
  const { data, error } = await (supabase as any)
    .from('commission_exclusions')
    .select('target_id, source_key')
    .eq('company_id', companyId)
    .eq('commission_type', commissionType);

  if (error) {
    // Backwards-compatible while the migration is being rolled out.
    console.warn('Commission exclusions unavailable:', error.message);
    return new Set();
  }

  return new Set(
    (data || []).map((row: any) => `${row.target_id}::${row.source_key}`)
  );
}

function isCommissionExcluded(exclusions: Set<string>, targetId: string, sourceKey: string) {
  return exclusions.has(`${targetId}::${sourceKey}`);
}

interface ProductCommission {
  product_id: string;
  product_name: string;
  commission_amount: number;
}

interface CommissionDetail {
  order_id: string;
  commission_key?: string;
  order_date: string;
  customer_name: string;
  product_name: string;
  quantity: number;
  commission_per_unit: number;
  total_commission: number;
  unit_price?: number;
  sale_total?: number;
  commissionable_quantity?: number;
}

/**
 * Calculates the quantity that should receive commission.
 * Ice no longer has free-bag promotions, so every sold ice unit is commissionable.
 * Only Agua 20L Recarga keeps the legacy free-extra inference.
 */
function calculateCommissionableQuantity(quantity: number, total: number, unitPrice: number, basePrice: number, productName: string = ''): number {
  if (quantity <= 0) return 0;
  if (basePrice <= 0) return quantity;

  const name = productName.toLowerCase();
  const isWater20LRefill = name.includes('20l') && name.includes('recarga');
  const supportsFreeExtras = isWater20LRefill;

  // IMPORTANT:
  // A discounted selling price is NOT the same as a free promotional unit.
  // Free ice bags were discontinued: ALL ice units sold now earn commission,
  // even when their unit price is S/3.50, S/3.00, S/2.50, etc.
  // The only remaining free-extra inference is Agua 20L Recarga.
  if (!supportsFreeExtras) {
    return quantity;
  }

  // Agua 20L Recarga has a legitimate distributor base price of S/5.
  let effectiveBasePrice = basePrice;
  if (isWater20LRefill && unitPrice <= 7) {
    effectiveBasePrice = 5;
  }

  if (unitPrice >= effectiveBasePrice) return quantity;
  if (total <= 0) return 0;

  // For products that really have free extras, infer only the paid units.
  const calculatedPaidUnits = Math.round(total / effectiveBasePrice);
  return Math.min(quantity, calculatedPaidUnits);
}

interface VendedorCommissionSummary {
  vendedor_id: string;
  vendedor_name: string;
  period1_units: number;
  period1_commission: number;
  period2_units: number;
  period2_commission: number;
  total_units: number;
  total_commission: number;
  pending_units: number;
  pending_commission: number;
  details: CommissionDetail[];
  pending_details: CommissionDetail[];
}

interface DailyCommission {
  date: string;
  units: number;
  commission: number;
  details: CommissionDetail[];
}

async function getUserCompanyId(): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  
  const { data: profile } = await supabase
    .from('profiles')
    .select('company_id')
    .eq('user_id', user.id)
    .maybeSingle();
  
  return profile?.company_id || null;
}

export function useProductCommissions() {
  const { data: products, loading, refetch } = useRealtimeQuery<any>('products', {
    orderBy: { column: 'name', ascending: true },
  });

  const setProductCommission = useCallback(async (productId: string, amount: number, type: 'vendedor' | 'operario' | 'repartidor' = 'vendedor') => {
    const column = type === 'operario' ? 'operario_commission_amount' : type === 'repartidor' ? 'repartidor_commission_amount' : 'commission_amount';
    const { error } = await supabase
      .from('products')
      .update({ [column]: amount })
      .eq('id', productId);

    if (error) {
      toast.error('Error al actualizar comisión');
      console.error('Error updating commission:', error);
      return false;
    }

    toast.success('Comisión actualizada');
    refetch();
    return true;
  }, [refetch]);

  const getProductsWithCommissions = useCallback(() => {
    return (products || []).map((p: any) => ({
      product_id: p.id,
      product_name: p.name,
      commission_amount: p.commission_amount || 0,
      operario_commission_amount: p.operario_commission_amount || 0,
      repartidor_commission_amount: p.repartidor_commission_amount || 0,
    }));
  }, [products]);

  return {
    products: getProductsWithCommissions(),
    loading,
    refetch,
    setProductCommission,
  };
}

export function useVendorCommissions(year: number, month: number) {
  const [loading, setLoading] = useState(false);

  const calculateCommissions = useCallback(async (): Promise<VendedorCommissionSummary[]> => {
    setLoading(true);
    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return [];

      // Get all active vendedores
      const { data: vendedores } = await supabase
        .from('vendedores')
        .select('id, name')
        .eq('company_id', companyId)
        .eq('active', true);

      if (!vendedores) return [];

      // Calculate date ranges
      const period1Start = new Date(year, month - 1, 1);
      const period1End = new Date(year, month - 1, 15, 23, 59, 59);
      const period2Start = new Date(year, month - 1, 16);
      const period2End = new Date(year, month, 0, 23, 59, 59);

      // Closed commissions belong to the month in which the order was DELIVERED.
      // Open/projected commissions belong to the month in which the order was CREATED.
      // Keeping these windows separate avoids losing orders created at the end of the
      // previous month but delivered on the 1st of the selected month.
      const orderSelect = `
        id,
        vendedor_id,
        customer_name,
        status,
        created_at,
        delivered_at,
        order_items (
          product_id,
          product_name,
          quantity,
          unit_price,
          prepaid_package_id,
          total
        )
      `;

      const [{ data: deliveredOrders }, { data: openOrders }] = await Promise.all([
        supabase
          .from('orders')
          .select(orderSelect)
          .filter('commission_exempt','eq',false)
          .eq('company_id', companyId)
          .eq('status', 'delivered')
          .gte('delivered_at', period1Start.toISOString())
          .lte('delivered_at', period2End.toISOString()),
        supabase
          .from('orders')
          .select(orderSelect)
          .filter('commission_exempt','eq',false)
          .eq('company_id', companyId)
          .neq('status', 'cancelled')
          .neq('status', 'delivered')
          .gte('created_at', period1Start.toISOString())
          .lte('created_at', period2End.toISOString()),
      ]);

      const orders = [...(deliveredOrders || []), ...(openOrders || [])];

      // Get all products with commission amounts and base prices
      const { data: products } = await supabase
        .from('products')
        .select('id, commission_amount, price')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.commission_amount || 0])
      );
      
      const productPrices = new Map(
        (products || []).map(p => [p.id, p.price || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'vendedor');

      // Get prepaid packages created in this period (commission paid upfront on sale)
      const { data: prepaidPackages } = await (supabase as any)
        .from('customer_prepaid_packages')
        .select('id, vendedor_id, product_id, total_units, unit_price, created_at, customers(name), products(name)')
        .filter('commission_exempt','eq',false)
        .eq('company_id', companyId)
        .not('vendedor_id', 'is', null)
        .gte('created_at', period1Start.toISOString())
        .lte('created_at', period2End.toISOString());

      // Get prepaid usages for orders in this period to EXCLUDE from order-based commission
      // (avoid double-paying: commission was already granted when the package was sold)
      const { data: prepaidUsages } = await (supabase as any)
        .from('prepaid_package_usages')
        .select('order_id, quantity_used, customer_prepaid_packages!inner(product_id)')
        .eq('legacy_reconciled', true)
        .eq('company_id', companyId)
        .gte('created_at', period1Start.toISOString())
        .lte('created_at', period2End.toISOString());

      // Map: `${order_id}::${product_id}` -> total quantity covered by prepaid
      const prepaidCoverage = new Map<string, number>();
      (prepaidUsages || []).forEach((u: any) => {
        const pid = u.customer_prepaid_packages?.product_id;
        if (!pid) return;
        const key = `${u.order_id}::${pid}`;
        prepaidCoverage.set(key, (prepaidCoverage.get(key) || 0) + Number(u.quantity_used || 0));
      });


      const commissions: VendedorCommissionSummary[] = vendedores.map(vendedor => {
        const vendedorOrders = orders?.filter(o => o.vendedor_id === vendedor.id) || [];
        
        let period1Units = 0;
        let period1Commission = 0;
        let period2Units = 0;
        let period2Commission = 0;
        let pendingUnits = 0;
        let pendingCommission = 0;
        const details: CommissionDetail[] = [];
        const pendingDetails: CommissionDetail[] = [];

        vendedorOrders.forEach(order => {
          const isDelivered = order.status === 'delivered';
          const orderDate = new Date(isDelivered ? order.delivered_at! : order.created_at);
          const isPeriod1 = orderDate >= period1Start && orderDate <= period1End;

          (order.order_items || []).forEach((item: any) => {
            if (item.prepaid_package_id) return; // Commission was earned at package sale.
          const commissionKey = buildCommissionKey('order', order.id, item.product_id);
            if (isCommissionExcluded(commissionExclusions, vendedor.id, commissionKey)) return;

            const commissionPerUnit = productCommissions.get(item.product_id) || 0;
            const basePrice = productPrices.get(item.product_id) || 0;

            // Subtract quantity already commissioned via prepaid package sale
            const prepaidQty = prepaidCoverage.get(`${order.id}::${item.product_id}`) || 0;
            const effectiveQty = Math.max(0, (item.quantity || 0) - prepaidQty);
            const effectiveTotal = Math.max(0, (item.total || 0) - prepaidQty * (item.unit_price || 0));

            const commissionedQuantity = calculateCommissionableQuantity(
              effectiveQty,
              effectiveTotal,
              item.unit_price || 0,
              basePrice,
              item.product_name || ''
            );

            
            const totalCommission = commissionedQuantity * commissionPerUnit;

            if (isDelivered) {
              if (isPeriod1) {
                period1Units += commissionedQuantity;
                period1Commission += totalCommission;
              } else {
                period2Units += commissionedQuantity;
                period2Commission += totalCommission;
              }

              details.push({
                order_id: order.id,
                commission_key: commissionKey,
                order_date: order.delivered_at!,
                customer_name: order.customer_name,
                product_name: item.product_name,
                quantity: item.quantity,
                commissionable_quantity: commissionedQuantity,
                commission_per_unit: commissionPerUnit,
                total_commission: totalCommission,
                unit_price: item.unit_price || 0,
                sale_total: item.total || 0,
              });
            } else {
              pendingUnits += commissionedQuantity;
              pendingCommission += totalCommission;
              
              pendingDetails.push({
                order_id: order.id,
                commission_key: commissionKey,
                order_date: order.created_at,
                customer_name: order.customer_name,
                product_name: item.product_name,
                quantity: item.quantity,
                commissionable_quantity: commissionedQuantity,
                commission_per_unit: commissionPerUnit,
                total_commission: totalCommission,
                unit_price: item.unit_price || 0,
                sale_total: item.total || 0,
              });
            }
          });
        });

        // Prepaid packages sold by this vendedor: commission paid upfront on full total_units
        const vendedorPackages = (prepaidPackages || []).filter((p: any) => p.vendedor_id === vendedor.id);
        vendedorPackages.forEach((pkg: any) => {
          const commissionKey = buildCommissionKey('prepaid', pkg.id, pkg.product_id);
          if (isCommissionExcluded(commissionExclusions, vendedor.id, commissionKey)) return;

          const commissionPerUnit = productCommissions.get(pkg.product_id) || 0;
          const qty = Number(pkg.total_units || 0);
          const totalCommission = qty * commissionPerUnit;
          const pkgDate = new Date(pkg.created_at);
          const isPeriod1 = pkgDate >= period1Start && pkgDate <= period1End;

          if (isPeriod1) {
            period1Units += qty;
            period1Commission += totalCommission;
          } else {
            period2Units += qty;
            period2Commission += totalCommission;
          }

          details.push({
            order_id: pkg.id,
            commission_key: commissionKey,
            order_date: pkg.created_at,
            customer_name: `${pkg.customers?.name || 'Cliente'} (Prepago)`,
            product_name: pkg.products?.name || 'Producto',
            quantity: qty,
            commissionable_quantity: qty,
            commission_per_unit: commissionPerUnit,
            total_commission: totalCommission,
            unit_price: Number(pkg.unit_price || 0),
            sale_total: qty * Number(pkg.unit_price || 0),
          });
        });


        return {
          vendedor_id: vendedor.id,
          vendedor_name: vendedor.name,
          period1_units: period1Units,
          period1_commission: period1Commission,
          period2_units: period2Units,
          period2_commission: period2Commission,
          total_units: period1Units + period2Units,
          total_commission: period1Commission + period2Commission,
          pending_units: pendingUnits,
          pending_commission: pendingCommission,
          details: details
            .filter(d => (d.commissionable_quantity ?? d.quantity) > 0 && d.total_commission > 0)
            .sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime()),
          pending_details: pendingDetails
            .filter(d => (d.commissionable_quantity ?? d.quantity) > 0 && d.total_commission > 0)
            .sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime()),
        };
      });

      return commissions;
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  return { calculateCommissions, loading };
}

export function useMyCommissions(vendedorId: string | null, year: number, month: number) {
  const [loading, setLoading] = useState(false);

  const calculateMyCommissions = useCallback(async () => {
    if (!vendedorId) return null;
    setLoading(true);

    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return null;

      // Calculate date ranges
      const period1Start = new Date(year, month - 1, 1);
      const period1End = new Date(year, month - 1, 15, 23, 59, 59);
      const period2Start = new Date(year, month - 1, 16);
      const period2End = new Date(year, month, 0, 23, 59, 59);

      const orderSelect = `
        id,
        customer_name,
        status,
        created_at,
        delivered_at,
        order_items (
          product_id,
          product_name,
          quantity,
          unit_price,
          prepaid_package_id,
          total
        )
      `;

      const [{ data: deliveredOrders }, { data: openOrders }] = await Promise.all([
        supabase
          .from('orders')
          .select(orderSelect)
          .filter('commission_exempt','eq',false)
          .eq('vendedor_id', vendedorId)
          .eq('status', 'delivered')
          .gte('delivered_at', period1Start.toISOString())
          .lte('delivered_at', period2End.toISOString()),
        supabase
          .from('orders')
          .select(orderSelect)
          .filter('commission_exempt','eq',false)
          .eq('vendedor_id', vendedorId)
          .neq('status', 'cancelled')
          .neq('status', 'delivered')
          .gte('created_at', period1Start.toISOString())
          .lte('created_at', period2End.toISOString()),
      ]);

      const orders = [...(deliveredOrders || []), ...(openOrders || [])];

      // Get all products with commission amounts and base prices
      const { data: products } = await supabase
        .from('products')
        .select('id, commission_amount, price')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.commission_amount || 0])
      );

      const productPrices = new Map(
        (products || []).map(p => [p.id, p.price || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'vendedor');

      // Prepaid packages sold by this vendedor in the period (commission upfront)
      const { data: prepaidPackages } = await (supabase as any)
        .from('customer_prepaid_packages')
        .select('id, product_id, total_units, unit_price, created_at, customers(name), products(name)')
        .filter('commission_exempt','eq',false)
        .eq('company_id', companyId)
        .eq('vendedor_id', vendedorId)
        .gte('created_at', period1Start.toISOString())
        .lte('created_at', period2End.toISOString());

      // Prepaid usages to exclude from order-based commission (avoid double-paying)
      const { data: prepaidUsages } = await (supabase as any)
        .from('prepaid_package_usages')
        .select('order_id, quantity_used, customer_prepaid_packages!inner(product_id)')
        .eq('legacy_reconciled', true)
        .eq('company_id', companyId)
        .gte('created_at', period1Start.toISOString())
        .lte('created_at', period2End.toISOString());

      const prepaidCoverage = new Map<string, number>();
      (prepaidUsages || []).forEach((u: any) => {
        const pid = u.customer_prepaid_packages?.product_id;
        if (!pid) return;
        const key = `${u.order_id}::${pid}`;
        prepaidCoverage.set(key, (prepaidCoverage.get(key) || 0) + Number(u.quantity_used || 0));
      });

      let period1Units = 0;
      let period1Commission = 0;
      let period2Units = 0;
      let period2Commission = 0;
      let pendingUnits = 0;
      let pendingCommission = 0;
      const details: CommissionDetail[] = [];
      const pendingDetails: CommissionDetail[] = [];

      (orders || []).forEach(order => {
        const isDelivered = order.status === 'delivered';
        const orderDate = new Date(isDelivered ? order.delivered_at! : order.created_at);
        const isPeriod1 = orderDate >= period1Start && orderDate <= period1End;

        (order.order_items || []).forEach((item: any) => {
          if (item.prepaid_package_id) return; // Commission was earned at package sale.
          const commissionKey = buildCommissionKey('order', order.id, item.product_id);
          if (isCommissionExcluded(commissionExclusions, vendedorId, commissionKey)) return;

          const commissionPerUnit = productCommissions.get(item.product_id) || 0;
          const basePrice = productPrices.get(item.product_id) || 0;

          const prepaidQty = prepaidCoverage.get(`${order.id}::${item.product_id}`) || 0;
          const effectiveQty = Math.max(0, (item.quantity || 0) - prepaidQty);
          const effectiveTotal = Math.max(0, (item.total || 0) - prepaidQty * (item.unit_price || 0));

          const commissionedQuantity = calculateCommissionableQuantity(
            effectiveQty,
            effectiveTotal,
            item.unit_price || 0,
            basePrice,
            item.product_name || ''
          );

          
          const totalCommission = commissionedQuantity * commissionPerUnit;

          if (isDelivered) {
            if (isPeriod1) {
              period1Units += commissionedQuantity;
              period1Commission += totalCommission;
            } else {
              period2Units += commissionedQuantity;
              period2Commission += totalCommission;
            }

            details.push({
              order_id: order.id,
              commission_key: commissionKey,
              order_date: order.delivered_at!,
              customer_name: order.customer_name,
              product_name: item.product_name,
              quantity: item.quantity,
              commissionable_quantity: commissionedQuantity,
              commission_per_unit: commissionPerUnit,
              total_commission: totalCommission,
              unit_price: item.unit_price || 0,
              sale_total: item.total || 0,
            });
          } else {
            pendingUnits += commissionedQuantity;
            pendingCommission += totalCommission;
            
            pendingDetails.push({
              order_id: order.id,
              commission_key: commissionKey,
              order_date: order.created_at,
              customer_name: order.customer_name,
              product_name: item.product_name,
              quantity: item.quantity,
              commissionable_quantity: commissionedQuantity,
              commission_per_unit: commissionPerUnit,
              total_commission: totalCommission,
              unit_price: item.unit_price || 0,
              sale_total: item.total || 0,
            });
          }
        });
      });

      // Add commissions for prepaid packages sold in the period
      (prepaidPackages || []).forEach((pkg: any) => {
        const commissionKey = buildCommissionKey('prepaid', pkg.id, pkg.product_id);
        if (isCommissionExcluded(commissionExclusions, vendedorId, commissionKey)) return;

        const commissionPerUnit = productCommissions.get(pkg.product_id) || 0;
        const qty = Number(pkg.total_units || 0);
        const totalCommission = qty * commissionPerUnit;
        const pkgDate = new Date(pkg.created_at);
        const isPeriod1 = pkgDate >= period1Start && pkgDate <= period1End;

        if (isPeriod1) {
          period1Units += qty;
          period1Commission += totalCommission;
        } else {
          period2Units += qty;
          period2Commission += totalCommission;
        }

        details.push({
          order_id: pkg.id,
          commission_key: commissionKey,
          order_date: pkg.created_at,
          customer_name: `${pkg.customers?.name || 'Cliente'} (Prepago)`,
          product_name: pkg.products?.name || 'Producto',
          quantity: qty,
          commissionable_quantity: qty,
          commission_per_unit: commissionPerUnit,
          total_commission: totalCommission,
          unit_price: Number(pkg.unit_price || 0),
          sale_total: qty * Number(pkg.unit_price || 0),
        });
      });


      return {
        vendedor_id: vendedorId,
        period1_units: period1Units,
        period1_commission: period1Commission,
        period2_units: period2Units,
        period2_commission: period2Commission,
        total_units: period1Units + period2Units,
        total_commission: period1Commission + period2Commission,
        pending_units: pendingUnits,
        pending_commission: pendingCommission,
        details: details
          .filter(d => (d.commissionable_quantity ?? d.quantity) > 0 && d.total_commission > 0)
          .sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime()),
        pending_details: pendingDetails
          .filter(d => (d.commissionable_quantity ?? d.quantity) > 0 && d.total_commission > 0)
          .sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime()),
      };
    } finally {
      setLoading(false);
    }
  }, [vendedorId, year, month]);

  const getDailyCommissions = useCallback(async (): Promise<DailyCommission[]> => {
    if (!vendedorId) return [];
    setLoading(true);

    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return [];

      // Get last 30 days
      const endDate = new Date();
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - 30);

      const { data: orders } = await supabase
        .from('orders')
        .select(`
          id,
          customer_name,
          delivered_at,
          order_items (
            product_id,
            product_name,
            quantity,
            unit_price,
            prepaid_package_id,
            total
          )
        `)
        .filter('commission_exempt','eq',false)
        .eq('vendedor_id', vendedorId)
        .eq('status', 'delivered')
        .gte('delivered_at', startDate.toISOString())
        .lte('delivered_at', endDate.toISOString())
        .order('delivered_at', { ascending: false });

      const { data: products } = await supabase
        .from('products')
        .select('id, commission_amount, price')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.commission_amount || 0])
      );

      const productPrices = new Map(
        (products || []).map(p => [p.id, p.price || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'vendedor');

      // Daily view must apply the same prepaid exclusion as the monthly view,
      // otherwise a prepaid package can appear commissioned twice.
      const dailyPrepaidCoverage = new Map<string, number>();
      const dailyOrderIds = (orders || []).map((order: any) => order.id);
      if (dailyOrderIds.length > 0) {
        const { data: prepaidUsages } = await (supabase as any)
          .from('prepaid_package_usages')
          .select('order_id, quantity_used, customer_prepaid_packages!inner(product_id)')
        .eq('legacy_reconciled', true)
          .in('order_id', dailyOrderIds);

        (prepaidUsages || []).forEach((usage: any) => {
          const productId = usage.customer_prepaid_packages?.product_id;
          if (!productId) return;
          const key = `${usage.order_id}::${productId}`;
          dailyPrepaidCoverage.set(
            key,
            (dailyPrepaidCoverage.get(key) || 0) + Number(usage.quantity_used || 0),
          );
        });
      }

      // Group by date
      const dailyMap = new Map<string, DailyCommission>();

      (orders || []).forEach(order => {
        const dateKey = getBusinessDateKey(order.delivered_at!);

        if (!dailyMap.has(dateKey)) {
          dailyMap.set(dateKey, { date: dateKey, units: 0, commission: 0, details: [] });
        }

        const daily = dailyMap.get(dateKey)!;

        (order.order_items || []).forEach((item: any) => {
          if (item.prepaid_package_id) return;
          const commissionKey = buildCommissionKey('order', order.id, item.product_id);
          if (isCommissionExcluded(commissionExclusions, vendedorId, commissionKey)) return;
          const commissionPerUnit = productCommissions.get(item.product_id) || 0;
          const basePrice = productPrices.get(item.product_id) || 0;
          const prepaidQty = dailyPrepaidCoverage.get(`${order.id}::${item.product_id}`) || 0;
          const effectiveQty = Math.max(0, Number(item.quantity || 0) - prepaidQty);
          const effectiveTotal = Math.max(
            0,
            Number((item as any).total || 0) - prepaidQty * Number((item as any).unit_price || 0),
          );
          const commissionedQuantity = calculateCommissionableQuantity(
            effectiveQty,
            effectiveTotal,
            (item as any).unit_price || 0,
            basePrice,
            item.product_name || ''
          );
          
          const totalCommission = commissionedQuantity * commissionPerUnit;

          if (commissionedQuantity <= 0 || totalCommission <= 0) return;
          daily.units += commissionedQuantity;
          daily.commission += totalCommission;
          daily.details.push({
            order_id: order.id,
            commission_key: commissionKey,
            order_date: order.delivered_at!,
            customer_name: order.customer_name,
            product_name: item.product_name,
            quantity: item.quantity,
            commissionable_quantity: commissionedQuantity,
            commission_per_unit: commissionPerUnit,
            total_commission: totalCommission,
          });
        });
      });

      const { data: packages, error: packageError } = await (supabase as any)
        .from('customer_prepaid_packages').select('id,product_id,total_units,unit_price,created_at,customers(name),products(name)')
        .filter('commission_exempt','eq',false)
        .eq('company_id', companyId).eq('vendedor_id', vendedorId)
        .gte('created_at', startDate.toISOString()).lte('created_at', endDate.toISOString());
      if (packageError) throw packageError;
      for (const pkg of packages || []) {
        const commissionKey = buildCommissionKey('prepaid', pkg.id, pkg.product_id);
        if (isCommissionExcluded(commissionExclusions, vendedorId, commissionKey)) continue;
        const qty = Number(pkg.total_units || 0), rate = productCommissions.get(pkg.product_id) || 0;
        if (qty <= 0 || rate <= 0) continue;
        const date = getBusinessDateKey(pkg.created_at);
        if (!dailyMap.has(date)) dailyMap.set(date,{date,units:0,commission:0,details:[]});
        const day = dailyMap.get(date)!;
        day.units += qty; day.commission += qty * rate;
        day.details.push({order_id:pkg.id,commission_key:commissionKey,order_date:pkg.created_at,customer_name:(pkg.customers?.name||'Cliente')+' (Prepago)',product_name:pkg.products?.name||'Producto',quantity:qty,commissionable_quantity:qty,commission_per_unit:rate,total_commission:qty*rate,unit_price:Number(pkg.unit_price||0),sale_total:qty*Number(pkg.unit_price||0)});
      }
      return Array.from(dailyMap.values()).filter(d=>d.details.length>0).sort((a, b) => b.date.localeCompare(a.date));
    } finally {
      setLoading(false);
    }
  }, [vendedorId]);

  return { calculateMyCommissions, getDailyCommissions, loading };
}

// Operario commission interfaces
interface OperarioProductionDetail {
  production_id: string;
  commission_key?: string;
  produced_at: string;
  product_name: string;
  quantity: number;
  commission_per_unit: number;
  total_commission: number;
}

interface OperarioCommissionSummary {
  operario_id: string;
  operario_name: string;
  period1_units: number;
  period1_commission: number;
  period2_units: number;
  period2_commission: number;
  total_units: number;
  total_commission: number;
  details: OperarioProductionDetail[];
}

export function useOperarioCommissions(year: number, month: number) {
  const [loading, setLoading] = useState(false);

  const calculateCommissions = useCallback(async (): Promise<OperarioCommissionSummary[]> => {
    setLoading(true);
    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return [];

      // Get all active operarios
      const { data: operarios } = await supabase
        .from('operarios')
        .select('id, name, user_id')
        .eq('company_id', companyId)
        .eq('active', true);

      if (!operarios) return [];

      // Calculate date ranges
      const period1Start = new Date(year, month - 1, 1);
      const period1End = new Date(year, month - 1, 15, 23, 59, 59);
      const period2Start = new Date(year, month - 1, 16);
      const period2End = new Date(year, month, 0, 23, 59, 59);

      // Get production history for this month
      const { data: productions } = await supabase
        .from('production_history')
        .select(`
          id,
          product_id,
          quantity,
          produced_at,
          produced_by,
          products (name)
        `)
        .eq('company_id', companyId)
        .gte('produced_at', period1Start.toISOString())
        .lte('produced_at', period2End.toISOString());

      // Get all products with operario commission amounts
      const { data: products } = await supabase
        .from('products')
        .select('id, operario_commission_amount')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.operario_commission_amount || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'operario');

      const commissions: OperarioCommissionSummary[] = operarios.map(operario => {
        // Match productions by produced_by (which stores the auth user_id UUID)
        const operarioProductions = productions?.filter(p => 
          p.produced_by === operario.user_id
        ) || [];
        
        let period1Units = 0;
        let period1Commission = 0;
        let period2Units = 0;
        let period2Commission = 0;
        const details: OperarioProductionDetail[] = [];

        operarioProductions.forEach(prod => {
          const commissionKey = buildCommissionKey('production', prod.id, prod.product_id);
          if (isCommissionExcluded(commissionExclusions, operario.id, commissionKey)) return;

          const producedAt = new Date(prod.produced_at);
          const isPeriod1 = producedAt >= period1Start && producedAt <= period1End;
          const commissionPerUnit = productCommissions.get(prod.product_id) || 0;
          const totalCommission = prod.quantity * commissionPerUnit;

          if (isPeriod1) {
            period1Units += prod.quantity;
            period1Commission += totalCommission;
          } else {
            period2Units += prod.quantity;
            period2Commission += totalCommission;
          }

          details.push({
            production_id: prod.id,
            commission_key: commissionKey,
            produced_at: prod.produced_at,
            product_name: (prod.products as any)?.name || 'Producto',
            quantity: prod.quantity,
            commission_per_unit: commissionPerUnit,
            total_commission: totalCommission,
          });
        });

        return {
          operario_id: operario.id,
          operario_name: operario.name,
          period1_units: period1Units,
          period1_commission: period1Commission,
          period2_units: period2Units,
          period2_commission: period2Commission,
          total_units: period1Units + period2Units,
          total_commission: period1Commission + period2Commission,
          details: details.sort((a, b) => new Date(b.produced_at).getTime() - new Date(a.produced_at).getTime()),
        };
      });

      return commissions;
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  return { calculateCommissions, loading };
}

export function useMyOperarioCommissions(operarioId: string | null, year: number, month: number) {
  const [loading, setLoading] = useState(false);

  const calculateMyCommissions = useCallback(async () => {
    if (!operarioId) return null;
    setLoading(true);

    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return null;

      // Get operario name for matching productions
      const { data: operario } = await supabase
        .from('operarios')
        .select('name, user_id')
        .eq('id', operarioId)
        .single();

      if (!operario) return null;

      // Calculate date ranges
      const period1Start = new Date(year, month - 1, 1);
      const period1End = new Date(year, month - 1, 15, 23, 59, 59);
      const period2Start = new Date(year, month - 1, 16);
      const period2End = new Date(year, month, 0, 23, 59, 59);

      // Get production history for this month (match by user_id only - produced_by stores the auth user UUID)
      const { data: productions } = await supabase
        .from('production_history')
        .select(`
          id,
          product_id,
          quantity,
          produced_at,
          products (name)
        `)
        .eq('company_id', companyId)
        .eq('produced_by', operario.user_id)
        .gte('produced_at', period1Start.toISOString())
        .lte('produced_at', period2End.toISOString());

      // Get all products with operario commission amounts
      const { data: products } = await supabase
        .from('products')
        .select('id, operario_commission_amount')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.operario_commission_amount || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'operario');

      let period1Units = 0;
      let period1Commission = 0;
      let period2Units = 0;
      let period2Commission = 0;
      const details: OperarioProductionDetail[] = [];

      (productions || []).forEach(prod => {
        const commissionKey = buildCommissionKey('production', prod.id, prod.product_id);
        if (isCommissionExcluded(commissionExclusions, operarioId, commissionKey)) return;

        const producedAt = new Date(prod.produced_at);
        const isPeriod1 = producedAt >= period1Start && producedAt <= period1End;
        const commissionPerUnit = productCommissions.get(prod.product_id) || 0;
        const totalCommission = prod.quantity * commissionPerUnit;

        if (isPeriod1) {
          period1Units += prod.quantity;
          period1Commission += totalCommission;
        } else {
          period2Units += prod.quantity;
          period2Commission += totalCommission;
        }

        details.push({
          production_id: prod.id,
          commission_key: commissionKey,
          produced_at: prod.produced_at,
          product_name: (prod.products as any)?.name || 'Producto',
          quantity: prod.quantity,
          commission_per_unit: commissionPerUnit,
          total_commission: totalCommission,
        });
      });

      return {
        operario_id: operarioId,
        period1_units: period1Units,
        period1_commission: period1Commission,
        period2_units: period2Units,
        period2_commission: period2Commission,
        total_units: period1Units + period2Units,
        total_commission: period1Commission + period2Commission,
        details: details.sort((a, b) => new Date(b.produced_at).getTime() - new Date(a.produced_at).getTime()),
      };
    } finally {
      setLoading(false);
    }
  }, [operarioId, year, month]);

  return { calculateMyCommissions, loading };
}

// Repartidor commission interfaces
interface RepartidorCommissionSummary {
  repartidor_id: string;
  repartidor_name: string;
  period1_units: number;
  period1_commission: number;
  period2_units: number;
  period2_commission: number;
  total_units: number;
  total_commission: number;
  details: CommissionDetail[];
}

// Commission attribution does not change the actual delivery assignment.
function commissionDriver(o:{order_source?:string|null;maquila_driver_mode?:string|null;maquila_driver_id?:string|null;repartidor_id?:string|null}) {
  if(o.order_source==='maquila'){
    if(o.maquila_driver_mode==='none')return null;
    if(o.maquila_driver_mode==='named')return o.maquila_driver_id;
  }
  return o.repartidor_id;
}

export function useRepartidorCommissions(year: number, month: number) {
  const [loading, setLoading] = useState(false);

  const calculateCommissions = useCallback(async (): Promise<RepartidorCommissionSummary[]> => {
    setLoading(true);
    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return [];

      const { data: repartidores } = await supabase
        .from('repartidores')
        .select('id, name')
        .eq('company_id', companyId)
        .eq('active', true);

      if (!repartidores) return [];

      const period1Start = new Date(year, month - 1, 1);
      const period1End = new Date(year, month - 1, 15, 23, 59, 59);
      const period2End = new Date(year, month, 0, 23, 59, 59);

      const { data: orders } = await (supabase as any)
        .from('orders')
        .select(`
          id,
          repartidor_id,
          repartidor_name,
          order_source,
          maquila_driver_mode,
          maquila_driver_id,
          customer_name,
          delivered_at,
          delivery_latitude,
          delivery_longitude,
          order_items (
            product_id,
            product_name,
            quantity,
            unit_price,
            prepaid_package_id,
            total
          )
        `)
        .filter('commission_exempt','eq',false)
        .eq('company_id', companyId)
        .eq('status', 'delivered')
        .gte('delivered_at', period1Start.toISOString())
        .lte('delivered_at', period2End.toISOString());

      const { data: products } = await supabase
        .from('products')
        .select('id, repartidor_commission_amount, price')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.repartidor_commission_amount || 0])
      );

      const productPrices = new Map(
        (products || []).map(p => [p.id, p.price || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'repartidor');

      const commissions: RepartidorCommissionSummary[] = repartidores.map(repartidor => {
        const repartidorOrders = orders?.filter((o: any) => commissionDriver(o) === repartidor.id) || [];
        
        let period1Units = 0;
        let period1Commission = 0;
        let period2Units = 0;
        let period2Commission = 0;
        const details: CommissionDetail[] = [];

        repartidorOrders.forEach((order:any) => {
          // Delivery commission is never paid for factory pickups:
          // - explicit "Recojo en Planta"
          // - GPS delivery within 200 m of Industrias Nacionales Santa María SAC.
          if (isFactoryPickupForDeliveryCommission(order)) return;

          const deliveredAt = new Date(order.delivered_at!);
          const isPeriod1 = deliveredAt >= period1Start && deliveredAt <= period1End;

          (order.order_items || []).forEach((item: any) => {
            const commissionKey = buildCommissionKey('order', order.id, item.product_id);
            if (isCommissionExcluded(commissionExclusions, repartidor.id, commissionKey)) return;

            const commissionPerUnit = productCommissions.get(item.product_id) || 0;
            const basePrice = productPrices.get(item.product_id) || 0;
            const commissionedQuantity = item.prepaid_package_id ? Number(item.quantity) : calculateCommissionableQuantity(
              item.quantity,
              item.total || 0,
              item.unit_price || 0,
              basePrice,
              item.product_name || ''
            );
            
            const totalCommission = commissionedQuantity * commissionPerUnit;

            if (isPeriod1) {
              period1Units += commissionedQuantity;
              period1Commission += totalCommission;
            } else {
              period2Units += commissionedQuantity;
              period2Commission += totalCommission;
            }

            details.push({
              order_id: order.id,
              commission_key: commissionKey,
              order_date: order.delivered_at!,
              customer_name: order.customer_name,
              product_name: item.product_name,
              quantity: item.quantity,
              commissionable_quantity: commissionedQuantity,
              commission_per_unit: commissionPerUnit,
              total_commission: totalCommission,
              unit_price: item.unit_price || 0,
              sale_total: item.total || 0,
            });
          });
        });

        return {
          repartidor_id: repartidor.id,
          repartidor_name: repartidor.name,
          period1_units: period1Units,
          period1_commission: period1Commission,
          period2_units: period2Units,
          period2_commission: period2Commission,
          total_units: period1Units + period2Units,
          total_commission: period1Commission + period2Commission,
          details: details.sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime()),
        };
      });

      return commissions;
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  return { calculateCommissions, loading };
}

export function useMyRepartidorCommissions(repartidorId: string | null, year: number, month: number) {
  const [loading, setLoading] = useState(false);

  const calculateMyCommissions = useCallback(async () => {
    if (!repartidorId) return null;
    setLoading(true);

    try {
      const companyId = await getUserCompanyId();
      if (!companyId) return null;

      const period1Start = new Date(year, month - 1, 1);
      const period1End = new Date(year, month - 1, 15, 23, 59, 59);
      const period2End = new Date(year, month, 0, 23, 59, 59);

      // Get repartidor to find their orders
      const { data: repartidor } = await supabase
        .from('repartidores')
        .select('id')
        .eq('id', repartidorId)
        .single();

      if (!repartidor) return null;

      const { data: orders } = await (supabase as any)
        .from('orders')
        .select(`
          id,
          repartidor_id,
          repartidor_name,
          order_source,
          maquila_driver_mode,
          maquila_driver_id,
          customer_name,
          delivered_at,
          delivery_latitude,
          delivery_longitude,
          order_items (
            product_id,
            product_name,
            quantity,
            unit_price,
            prepaid_package_id,
            total
          )
        `)
        .filter('commission_exempt','eq',false)
        .eq('company_id', companyId)
        .or('repartidor_id.eq.' + repartidorId + ',maquila_driver_id.eq.' + repartidorId)
        .eq('status', 'delivered')
        .gte('delivered_at', period1Start.toISOString())
        .lte('delivered_at', period2End.toISOString());

      const { data: products } = await supabase
        .from('products')
        .select('id, repartidor_commission_amount, price')
        .eq('company_id', companyId);

      const productCommissions = new Map(
        (products || []).map(p => [p.id, p.repartidor_commission_amount || 0])
      );

      const productPrices = new Map(
        (products || []).map(p => [p.id, p.price || 0])
      );

      const commissionExclusions = await getCommissionExclusionSet(companyId, 'repartidor');

      let period1Units = 0;
      let period1Commission = 0;
      let period2Units = 0;
      let period2Commission = 0;
      const details: CommissionDetail[] = [];

      (orders || []).filter((o:any)=>commissionDriver(o)===repartidorId).forEach((order:any) => {
        // Same rule as the admin report: factory pickups do not earn
        // repartidor commission, whether explicitly selected or GPS-detected.
        if (isFactoryPickupForDeliveryCommission(order)) return;

        const deliveredAt = new Date(order.delivered_at!);
        const isPeriod1 = deliveredAt >= period1Start && deliveredAt <= period1End;

        (order.order_items || []).forEach((item: any) => {
          const commissionKey = buildCommissionKey('order', order.id, item.product_id);
          if (isCommissionExcluded(commissionExclusions, repartidorId, commissionKey)) return;

          const commissionPerUnit = productCommissions.get(item.product_id) || 0;
          const basePrice = productPrices.get(item.product_id) || 0;
          const commissionedQuantity = item.prepaid_package_id ? Number(item.quantity) : calculateCommissionableQuantity(
            item.quantity,
            item.total || 0,
            item.unit_price || 0,
            basePrice,
            item.product_name || ''
          );
          
          const totalCommission = commissionedQuantity * commissionPerUnit;

          if (isPeriod1) {
            period1Units += commissionedQuantity;
            period1Commission += totalCommission;
          } else {
            period2Units += commissionedQuantity;
            period2Commission += totalCommission;
          }

          details.push({
            order_id: order.id,
            commission_key: commissionKey,
            order_date: order.delivered_at!,
            customer_name: order.customer_name,
            product_name: item.product_name,
            quantity: item.quantity,
            commissionable_quantity: commissionedQuantity,
            commission_per_unit: commissionPerUnit,
            total_commission: totalCommission,
            unit_price: item.unit_price || 0,
            sale_total: item.total || 0,
          });
        });
      });

      return {
        repartidor_id: repartidorId,
        period1_units: period1Units,
        period1_commission: period1Commission,
        period2_units: period2Units,
        period2_commission: period2Commission,
        total_units: period1Units + period2Units,
        total_commission: period1Commission + period2Commission,
        details: details.sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime()),
      };
    } finally {
      setLoading(false);
    }
  }, [repartidorId, year, month]);

  return { calculateMyCommissions, loading };
}
