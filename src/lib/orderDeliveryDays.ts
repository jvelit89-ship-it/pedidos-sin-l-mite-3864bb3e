export type DeliveryDayOrder = { id: string; delivery_date: string | null };
export type DeliveryDayFilter = string; // YYYY-MM-DD, 'overdue', 'unscheduled', 'all'

export function requestedDeliveryDay(order: DeliveryDayOrder): string | null {
  const date = order.delivery_date;
  // The database stores a calendar date, not a UTC timestamp. Do not infer a
  // requested date from created_at, timezone offsets, or the accounting cutoff.
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

export function nextDeliveryDay(day: string): string {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function getDeliveryDayCounts(orders: readonly DeliveryDayOrder[], today: string) {
  const byDate = new Map<string, number>();
  let overdue = 0;
  let unscheduled = 0;
  for (const order of orders) {
    const day = requestedDeliveryDay(order);
    if (!day) {
      unscheduled++;
      continue;
    }
    byDate.set(day, (byDate.get(day) ?? 0) + 1);
    if (day < today) overdue++;
  }
  return { byDate, overdue, unscheduled, total: orders.length };
}

export function filterByDeliveryDay<T extends DeliveryDayOrder>(
  orders: readonly T[], filter: DeliveryDayFilter, today: string,
): T[] {
  return orders.filter(order => {
    const day = requestedDeliveryDay(order);
    if (filter === 'all') return true;
    if (filter === 'overdue') return day !== null && day < today;
    if (filter === 'unscheduled') return day === null;
    return day === filter;
  });
}

export function groupByDeliveryDay<T extends DeliveryDayOrder>(orders: readonly T[]): { day: string | null; orders: T[] }[] {
  const groups = new Map<string | null, T[]>();
  for (const order of orders) {
    const day = requestedDeliveryDay(order);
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
