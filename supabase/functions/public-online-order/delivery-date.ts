// Online delivery scheduling uses the Lima calendar date, not the
// accounting-day cutoff (22:30). Older clients may omit the date.
export function limaDeliveryDate(now = new Date()): string {
  return new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function resolveOnlineDeliveryDate(value: unknown, now = new Date()): string | null {
  const today = limaDeliveryDate(now);
  if (value === undefined || value === null) return today;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + "T12:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value || value < today) return null;
  return value;
}
