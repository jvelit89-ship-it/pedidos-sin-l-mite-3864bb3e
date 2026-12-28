import { describe, it, expect } from 'vitest';
import { summarizeClosingOrders } from './closingOrderSummary';

describe('summarizeClosingOrders', () => {
  it('reconciles the example closing without treating pending products as delivered', () => {
    const summary = summarizeClosingOrders([
      { status: 'delivered', total: 619.50, order_items: [{ product_name: 'Hielo 3 kg', quantity: 177 }] },
      { status: 'pending', total: 1248, order_items: [{ product_name: 'Agua 8 L', quantity: 350 }] },
      { status: 'backorder', total: 4089.50, order_items: [
        { product_name: 'Hielo 3 kg', quantity: 875 },
        { product_name: 'Hielo 1.5 kg', quantity: 281 },
        { product_name: 'Agua 20 L', quantity: 82 },
      ] },
    ]);
    expect(summary.totalValue).toBe(5957);
    expect(summary.deliveredValue).toBe(619.50);
    expect(summary.pendingValue).toBe(5337.50);
    expect(summary.backorderValue).toBe(4089.50);
    expect(summary.pendingCount).toBe(2);
    expect(summary.backorderCount).toBe(1);
    expect(summary.products.find(p => p.name === 'Hielo 3 kg')).toEqual({
      name: 'Hielo 3 kg', requested: 1052, delivered: 177, pending: 875,
    });
    expect(summary.products.find(p => p.name === 'Hielo 1.5 kg')).toEqual({
      name: 'Hielo 1.5 kg', requested: 281, delivered: 0, pending: 281,
    });
  });

  it('excludes cancelled orders and retains all products, including quantities paid in advance', () => {
    const order_items = Array.from({ length: 7 }, (_, i) => ({ product_name: 'Product ' + i, quantity: '2' }));
    const result = summarizeClosingOrders([
      { status: 'delivered', total: '0', order_items },
      { status: 'processing', total: '0.10', order_items: [{ product_name: 'Product 0', quantity: 1 }] },
      { status: 'pending', total: '0.20' },
      { status: 'cancelled', total: 500, order_items },
    ]);
    expect(result.totalValue).toBe(0.3);
    expect(result.pendingValue).toBe(0.3);
    expect(result.products).toHaveLength(7);
    expect(result.products[0]).toEqual({ name: 'Product 0', requested: 3, delivered: 2, pending: 1 });
  });

  it('handles an empty period', () => {
    expect(summarizeClosingOrders([])).toEqual({
      totalValue: 0, deliveredValue: 0, pendingValue: 0, backorderValue: 0,
      pendingCount: 0, backorderCount: 0, products: [],
    });
  });
});
