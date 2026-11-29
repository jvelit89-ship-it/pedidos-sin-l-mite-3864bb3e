// Factory pickup detection for repartidor commissions.
// Source location: Industrias Nacionales Santa María SAC (user-provided Google Maps link).
export const FACTORY_LOCATION = {
  lat: -10.7317391,
  lng: -77.7786977,
  radiusMeters: 200,
} as const;

// Business rule effective date.
// Historical deliveries before this date keep the commission calculation
// they originally had, even if their saved GPS is inside the factory radius.
export const FACTORY_PICKUP_COMMISSION_RULE_START = '2026-11-29T00:00:00-05:00';

function normalizeLabel(value: string | null | undefined) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
) {
  const earthRadiusM = 6371000;
  const toRad = (value: number) => (value * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;

  return earthRadiusM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface FactoryPickupOrderLike {
  repartidor_name?: string | null;
  delivered_at?: string | null;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
}

export function isFactoryPickupForDeliveryCommission(order: FactoryPickupOrderLike) {
  // Do not rewrite history. The new no-delivery-commission rule only applies
  // to deliveries from 29/11/2026 onward (Lima time).
  const deliveredAt = order.delivered_at ? new Date(order.delivered_at).getTime() : NaN;
  const ruleStart = new Date(FACTORY_PICKUP_COMMISSION_RULE_START).getTime();

  if (!Number.isFinite(deliveredAt) || deliveredAt < ruleStart) {
    return false;
  }

  // Explicit pickup selection always wins from the effective date onward,
  // even if GPS was not captured or was later captured elsewhere.
  const normalizedRepartidor = normalizeLabel(order.repartidor_name);
  if (normalizedRepartidor.includes('recojoenplanta')) {
    return true;
  }

  const lat = Number(order.delivery_latitude);
  const lng = Number(order.delivery_longitude);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return false;
  }

  return (
    distanceMeters(
      lat,
      lng,
      FACTORY_LOCATION.lat,
      FACTORY_LOCATION.lng,
    ) <= FACTORY_LOCATION.radiusMeters
  );
}
