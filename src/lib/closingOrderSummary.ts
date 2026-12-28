type ClosingOrder = {
  status: string;
  total: number | string | null;
  order_items?: readonly { product_name: string; quantity: number | string }[] | null;
};

export type ClosingProduct = {
  name: string;
  requested: number;
  delivered: number;
  pending: number;
};

export type ClosingOrderSummary = {
  totalValue: number;
  deliveredValue: number;
  pendingValue: number;
  backorderValue: number;
  pendingCount: number;
  backorderCount: number;
  products: ClosingProduct[];
};

// Values describe orders, not cash receipts. The existing closing RPC remains
// the source of recognized revenue (including the separate prepaid logic).
export function summarizeClosingOrders(orders: readonly ClosingOrder[]): ClosingOrderSummary {
  let deliveredCents = 0;
  let pendingCents = 0;
  let backorderCents = 0;
  let pendingCount = 0;
  let backorderCount = 0;
  const products = new Map<string, ClosingProduct>();

  for (const order of orders) {
    if (order.status === 'cancelled') continue;
    const delivered = order.status === 'delivered';
    const cents = Math.round(Number(order.total ?? 0) * 100);
    if (delivered) {
      deliveredCents += cents;
    } else {
      pendingCents += cents;
      pendingCount++;
      if (order.status === 'backorder') {
        backorderCents += cents;
        backorderCount++;
      }
    }

    for (const item of order.order_items ?? []) {
      const name = item.product_name;
      const quantity = Number(item.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      const row = products.get(name) ?? { name, requested: 0, delivered: 0, pending: 0 };
      row.requested += quantity;
      if (delivered) row.delivered += quantity;
      else row.pending += quantity;
      products.set(name, row);
    }
  }

  return {
    totalValue: (deliveredCents + pendingCents) / 100,
    deliveredValue: deliveredCents / 100,
    pendingValue: pendingCents / 100,
    backorderValue: backorderCents / 100,
    pendingCount,
    backorderCount,
    products: [...products.values()].sort((a, b) => b.requested - a.requested || a.name.localeCompare(b.name)),
  };
}
