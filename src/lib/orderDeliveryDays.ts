export type DeliveryDayOrder = { id: string; delivery_date: string | null };
export type DeliveryDayFilter = string; // YYYY-MM-DD, 'unscheduled', 'all'

export function requestedDeliveryDay(order: DeliveryDayOrder): string | null {
  const date = order.delivery_date;
  // The database stores a calendar date, not a UTC timestamp. Do not infer a
  // requested date from created_at, timezone offsets, or the accounting cutoff.
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

// Operational queue only: unfinished orders carry forward to today's
// calendar date without mutating their original requested delivery date.
export function operationalDeliveryDay(order: DeliveryDayOrder, today: string): string | null {
  const day = requestedDeliveryDay(order);
  return day && day < today ? today : day;
}

export function normalizeDeliveryDayFilter(filter: DeliveryDayFilter | null, today: string): DeliveryDayFilter {
  if (filter === 'all' || filter === 'unscheduled') return filter;
  return filter && /^\d{4}-\d{2}-\d{2}$/.test(filter) && filter >= today ? filter : today;
}

export function nextDeliveryDay(day: string): string {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function getDeliveryDayCounts(orders: readonly DeliveryDayOrder[], today: string) {
  const byDate = new Map<string, number>();
  let unscheduled = 0;
  for (const order of orders) {
    const day = operationalDeliveryDay(order, today);
    if (!day) {
      unscheduled++;
      continue;
    }
    byDate.set(day, (byDate.get(day) ?? 0) + 1);
  }
  return { byDate, unscheduled, total: orders.length };
}

export function filterByDeliveryDay<T extends DeliveryDayOrder>(
  orders: readonly T[], filter: DeliveryDayFilter, today: string,
): T[] {
  const selected = normalizeDeliveryDayFilter(filter, today);
  return orders.filter(order => {
    const day = operationalDeliveryDay(order, today);
    if (selected === 'all') return true;
    if (selected === 'unscheduled') return day === null;
    return day === selected;
  });
}

export function groupByDeliveryDay<T extends DeliveryDayOrder>(orders: readonly T[], today: string): { day: string | null; orders: T[] }[] {
  const groups = new Map<string | null, T[]>();
  for (const order of orders) {
    const day = operationalDeliveryDay(order, today);
    const group = groups.get(day) ?? [];
    group.push(order);
    groups.set(day, group);
  }
  // Earliest scheduled dates first; orders without a requested date stay visible
  // in a separate group and are never silently assigned to today.
  return [...groups.entries()]
    .sort(([a], [b]) => a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b))
    .map(([day, orders]) => ({ day, orders }));
}

export function formatDeliveryDay(day: string, language: string, long = false): string {
  return new Intl.DateTimeFormat(language === 'es' ? 'es-PE' : 'en-US', {
    timeZone: 'America/Lima',
    ...(long ? { weekday: 'long' as const, year: 'numeric' as const } : {}),
    day: 'numeric', month: long ? 'long' : 'short',
  }).format(new Date(day + 'T12:00:00-05:00'));
}
