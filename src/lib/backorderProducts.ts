export type PendingProductKind = 'ice' | 'water' | 'other';
export type PendingProductItem = {
  product_id?: string | null;
  product_name: string | null;
  quantity: number | string | null;
};
export type PendingProductOrder = {
  status: string;
  order_items?: PendingProductItem[] | null;
};
export type PendingProductRow = {
  key: string;
  name: string;
  label: string;
  kind: PendingProductKind;
  quantity: number;
  unit: 'bags' | 'bottles' | 'jugs' | 'packs' | 'units';
};

const normalize = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim().replace(/\s+/g, ' ');

function productKind(name: string): PendingProductKind {
  const normalized = normalize(name);
  if (/\b(?:hielo|ecohielo)\b/.test(normalized)) return 'ice';
  if (/\bagua\b/.test(normalized)) return 'water';
  return 'other';
}

function productUnit(name: string, kind: PendingProductKind): PendingProductRow['unit'] {
  const normalized = normalize(name);
  if (kind === 'ice') return 'bags';
  if (kind === 'water') {
    if (/\b(?:pqte|pqt|pack|paquete)\b/.test(normalized)) return 'packs';
    if (/\bbidon\b|\b20\s*l\b/.test(normalized)) return 'jugs';
    if (/\d\s*(?:ml|l)\b/.test(normalized)) return 'bottles';
  }
  return 'units';
}

function productLabel(name: string, kind: PendingProductKind) {
  const short = kind === 'water'
    ? name.replace(/^agua\s+santa\s+mar[ií]a\s*/i, '')
    : kind === 'ice'
      ? name.replace(/^hielo\s+(?:en\s+cubos\s+)?(?:ecohielo\s+)?/i, '')
      : name;
  return (short.trim() || name).replace(/\bBidon\b/gi, 'Bidón').replace(/\bPqte\b/gi, 'Paquete');
}

/** Sum actual order-item quantities, never the number of order lines or the price.
 * Quantities are selling units: a pack is one pack, and a bag is one bag.
 */
export function summarizeOrderProducts(orders: readonly PendingProductOrder[]) {
  const byProduct = new Map<string, PendingProductRow>();
  let orderCount = 0;
  for (const order of orders) {
    orderCount++;
    for (const item of order.order_items || []) {
      const quantity = Number(item.quantity);
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      const name = item.product_name?.trim() || 'Producto sin nombre';
      const key = item.product_id ? `id:${item.product_id}` : `name:${normalize(name)}`;
      const existing = byProduct.get(key);
      if (existing) {
        existing.quantity += quantity;
        continue;
      }
      const kind = productKind(name);
      byProduct.set(key, { key, name, label: productLabel(name, kind), kind, quantity, unit: productUnit(name, kind) });
    }
  }
  const rows = Array.from(byProduct.values()).sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, 'es'));
  const groups = {
    ice: { total: 0, rows: [] as PendingProductRow[] },
    water: { total: 0, rows: [] as PendingProductRow[] },
    other: { total: 0, rows: [] as PendingProductRow[] },
  };
  for (const row of rows) {
    groups[row.kind].rows.push(row);
    groups[row.kind].total += row.quantity;
  }
  return { orderCount, rows, groups };
}

// Keep the pre-order dashboard restricted to orders waiting for stock.
export function summarizeBackorderProducts(orders: readonly PendingProductOrder[]) {
  return summarizeOrderProducts(orders.filter(order => order.status === 'backorder'));
}

export function formatPendingQuantity(quantity: number, language: string) {
  return new Intl.NumberFormat(language === 'es' ? 'es-PE' : 'en-US', { maximumFractionDigits: 3 }).format(quantity);
}

export function pendingUnitLabel(unit: PendingProductRow['unit'], quantity: number, language: string) {
  const es = language === 'es';
  const labels = es
    ? { bags: ['bolsa', 'bolsas'], bottles: ['botella','botellas'], jugs: ['bidón','bidones'], packs: ['paquete','paquetes'], units: ['unidad','unidades'] }
    : { bags: ['bag', 'bags'], bottles: ['bottle','bottles'], jugs: ['jug','jugs'], packs: ['pack','packs'], units: ['unit','units'] };
  return labels[unit][quantity === 1 ? 0 : 1];
}
