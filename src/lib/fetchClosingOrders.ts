import { supabase } from '@/integrations/supabase/client';
import type { OrderWithItems } from '@/hooks/useOrders';

// Read the full business-period cohort, independently of dashboard filters
// and default API row limits. Stable ordering makes the pages deterministic.
export async function fetchClosingOrders(
  start: string,
  end: string,
  companyId: string,
  scope: { vendorId?: string | null; driverId?: string | null } = {},
): Promise<OrderWithItems[]> {
  const PAGE_SIZE = 500;
  const orders: OrderWithItems[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = supabase.from('orders')
      .select('*, order_items(*), customers(customer_type, phone)')
      .eq('company_id', companyId)
      .or(
        `and(status.eq.delivered,delivered_at.gte.${start},delivered_at.lt.${end}),` +
        `and(status.neq.delivered,created_at.gte.${start},created_at.lt.${end})`
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (scope.vendorId) query = query.eq('vendedor_id', scope.vendorId);
    if (scope.driverId) query = query.eq('repartidor_id', scope.driverId);

    const { data, error } = await query;
    if (error) throw error;
    if (!data) throw new Error('No se recibieron los pedidos del cierre');
    orders.push(...data as unknown as OrderWithItems[]);
    if (data.length < PAGE_SIZE) return orders;
  }
}
