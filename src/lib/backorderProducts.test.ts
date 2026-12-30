import { describe, expect, it } from 'vitest';
import { summarizeBackorderProducts, summarizeOrderProducts, pendingUnitLabel } from './backorderProducts';

const item = (product_id: string, product_name: string, quantity: number | string | null) => ({ product_id, product_name, quantity });

describe('backorder product totals', () => {
  it('sums ordered selling units per presentation, including packs, rather than line counts', () => {
    const orders = [
      { status: 'backorder', order_items: [item('ice3','Hielo en Cubos Ecohielo 3Kg', 35), item('ice15','Hielo en Cubos Ecohielo 1.5Kg', 10), item('water8','Agua Santa Maria 8L', 12)] },
      { status: 'backorder', order_items: [item('ice3','Hielo en Cubos Ecohielo 3Kg', '900'), item('ice15','Hielo en Cubos Ecohielo 1.5Kg', 271), item('water8','Agua Santa Maria 8L', 63), item('water20','Agua Santa María Recarga Bidon 20L', 13), item('pack','Agua Santa María Pqte 625ml x15',1)] },
      { status: 'delivered', order_items: [item('ice3','Hielo en Cubos Ecohielo 3Kg', 1000)] },
    ];
    const result = summarizeBackorderProducts(orders);
    expect(result.orderCount).toBe(2);
    expect(result.groups.ice.total).toBe(1216);
    expect(result.groups.water.total).toBe(89);
    expect(result.groups.ice.rows.map(row => row.quantity)).toEqual([935,281]);
    expect(result.rows.find(row=>row.key==='id:water8')?.unit).toBe('bottles');
    expect(result.rows.find(row=>row.key==='id:water20')?.unit).toBe('jugs');
    expect(result.rows.find(row=>row.key==='id:pack')?.unit).toBe('packs');
    expect(result.groups.other.total).toBe(0);
    expect(summarizeBackorderProducts(orders.slice(0,1)).groups.ice.total).toBe(45);
  });
  it('keeps other products separate, handles missing items and ignores invalid quantities', () => {
    const result = summarizeBackorderProducts([
      { status:'backorder', order_items:[item('empty','Botellas PET 8L Vacias',3), item('x','Agua Santa María 8L',-2), item('x','Agua Santa María 8L',null), item('x','Agua Santa María 8L','invalid')] },
      { status:'backorder', order_items:null },
    ]);
    expect(result.orderCount).toBe(2);
    expect(result.groups.other.total).toBe(3);
    expect(result.groups.water.total).toBe(0);
    expect(result.groups.ice.total).toBe(0);
    expect(summarizeBackorderProducts([]).rows).toEqual([]);
    expect(pendingUnitLabel('jugs',1,'es')).toBe('bidón');
    expect(pendingUnitLabel('packs',2,'es')).toBe('paquetes');
  });
});

describe('product previews for every order status', () => {
  it.each(['pending', 'preparation', 'ready', 'delivery', 'delivered', 'cancelled', 'backorder'])(
    'shows the actual requested quantities for %s without changing the backorder-only totals',
    status => {
      const order = {
        status,
        order_items: [
          item('ice15', 'Hielo en Cubos Ecohielo 1.5Kg', 100),
          item('water8', 'Agua Santa Maria 8L', 5),
          item('water20', 'Agua Santa María Recarga Bidon 20L', 2),
        ],
      };
      const preview = summarizeOrderProducts([order]);
      expect(preview.rows.map(row => [row.quantity, row.unit])).toEqual([[100, 'bags'], [5, 'bottles'], [2, 'jugs']]);
      expect(preview.rows[0].label).toBe('1.5Kg');
      expect(summarizeBackorderProducts([order]).rows.length).toBe(status === 'backorder' ? 3 : 0);
    },
  );
});
