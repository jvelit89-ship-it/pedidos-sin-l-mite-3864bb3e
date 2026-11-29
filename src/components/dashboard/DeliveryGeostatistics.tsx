import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MapPin, Truck, CheckCircle2, User, History, ExternalLink, ChevronLeft, ChevronRight, RefreshCw, AlertTriangle, Route, Timer } from 'lucide-react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { getTodayLimaDateKey } from '@/lib/limaTime';

import icon from 'leaflet/dist/images/marker-icon.png';
import iconShadow from 'leaflet/dist/images/marker-shadow.png';

const DefaultIcon = L.icon({
  iconUrl: icon,
  shadowUrl: iconShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

L.Marker.prototype.options.icon = DefaultIcon;

interface TodayDelivery {
  id: string;
  tracking_code: string | null;
  customer_name: string;
  repartidor_name: string | null;
  delivery_address: string | null;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
  delivery_distance_m: number | null;
  delivered_at: string;
  total: number;
  repartidor_id: string | null;
  created_at: string;
  is_factory_direct: boolean | null;
}

interface DeliveryAttempt {
  id: string;
  order_id: string;
  created_at: string;
  customer_name: string | null;
  repartidor_id: string | null;
  repartidor_name: string | null;
  distance_m: number | null;
  reason: string | null;
  blocked: boolean;
}

interface DeliveryPoint {
  order_id: string;
  customer_name: string;
  repartidor_name: string;
  lat: number;
  lng: number;
  delivered_at: string;
  total: number;
}

function getLimaUtcRange(limaDate: string) {
  const start = new Date(`${limaDate}T00:00:00-05:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  return {
    start: start.toISOString(),
    end: end.toISOString(),
    dateKey: limaDate,
  };
}

function hasValidDeliveryGps(delivery: Pick<TodayDelivery, 'delivery_latitude' | 'delivery_longitude'>) {
  if (delivery.delivery_latitude == null || delivery.delivery_longitude == null) return false;
  const lat = Number(delivery.delivery_latitude);
  const lng = Number(delivery.delivery_longitude);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 &&
    lng >= -180 && lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function shiftDate(date: string, days: number) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function limaTime(value: string | Date) {
  return new Date(value).toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false });
}

function dateLabel(date: string) {
  return new Date(date + 'T12:00:00-05:00').toLocaleDateString('es-PE', { timeZone: 'America/Lima', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function driverKey(row: { repartidor_id: string | null; repartidor_name: string | null }) {
  return row.repartidor_id || (row.repartidor_name ? 'name:' + row.repartidor_name : 'unknown');
}

function durationLabel(minutes: number | null) {
  if (minutes === null || !Number.isFinite(minutes)) return 'Sin datos';
  const m = Math.round(minutes);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function formatMoney(value: number) {
  return new Intl.NumberFormat('es-PE', {
    style: 'currency',
    currency: 'PEN',
    minimumFractionDigits: 2,
  }).format(Number(value) || 0);
}

function MapViewportSync({ points }: { points: DeliveryPoint[] }) {
  const map = useMap();
  const signature = useMemo(
    () => points.map((point) => `${point.order_id}:${point.lat}:${point.lng}`).join('|'),
    [points]
  );

  useEffect(() => {
    if (points.length === 0) return;

    const refreshViewport = () => {
      map.invalidateSize();

      if (points.length === 1) {
        map.setView([points[0].lat, points[0].lng], 15, { animate: false });
        return;
      }

      const bounds = L.latLngBounds(
        points.map((point) => [point.lat, point.lng] as [number, number])
      );

      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: [32, 32],
          maxZoom: 15,
          animate: false,
        });
      }
    };

    const frame = window.requestAnimationFrame(refreshViewport);
    const timeout = window.setTimeout(refreshViewport, 250);

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [map, signature]);

  return null;
}

function DeliveryHistoryList({ deliveries, selectedDate }: { deliveries: TodayDelivery[]; selectedDate: string }) {
  return (
    <div className="border-t bg-background">
      <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b">
        <div>
          <p className="font-semibold flex items-center gap-2">
            <History className="w-4 h-4 text-primary" />
            Historial de entregas · {dateLabel(selectedDate)}
          </p>
          <p className="text-xs text-muted-foreground">
            Pedidos completados en la fecha seleccionada (hora de Perú).
          </p>
        </div>
        <span className="text-sm font-bold text-primary">{deliveries.length} pedido(s)</span>
      </div>

      {deliveries.length === 0 ? (
        <div className="p-6 text-center text-sm text-muted-foreground">
          No hay pedidos entregados en esta fecha.
        </div>
      ) : (
        <div className="max-h-[360px] overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background border-b z-10">
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Hora</th>
                <th className="px-4 py-2 font-medium">Pedido</th>
                <th className="px-4 py-2 font-medium">Cliente</th>
                <th className="px-4 py-2 font-medium hidden md:table-cell">Repartidor</th>
                <th className="px-4 py-2 font-medium">Pedido a entrega</th>
                <th className="px-4 py-2 font-medium text-right">Total</th>
                <th className="px-4 py-2 font-medium text-center">GPS</th>
                <th className="px-4 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((delivery) => {
                const hasGps = hasValidDeliveryGps(delivery);
                const orderCode = delivery.tracking_code || delivery.id.slice(0, 8).toUpperCase();
                return (
                  <tr key={delivery.id} className="border-b last:border-0 hover:bg-muted/40">
                    <td className="px-4 py-3 whitespace-nowrap font-medium">
                      {limaTime(delivery.delivered_at)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs whitespace-nowrap">{orderCode}</td>
                    <td className="px-4 py-3 min-w-[160px]">
                      <p className="font-medium">{delivery.customer_name}</p>
                      {delivery.delivery_address && (
                        <p className="text-[11px] text-muted-foreground truncate max-w-[260px]">
                          {delivery.delivery_address}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 hidden md:table-cell">
                      {delivery.repartidor_name || 'Sin repartidor'}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-xs">
                      {new Date(delivery.delivered_at).getTime() >= new Date(delivery.created_at).getTime()
                        ? durationLabel((new Date(delivery.delivered_at).getTime() - new Date(delivery.created_at).getTime()) / 60000) : 'Sin datos'}
                      {delivery.is_factory_direct && <p className="text-muted-foreground">Recojo en planta</p>}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap font-medium">
                      {formatMoney(delivery.total)}
                    </td>
                    <td className="px-4 py-3 text-center whitespace-nowrap">
                      {hasGps ? (
                        <span className="inline-flex items-center rounded-full bg-green-50 text-green-700 px-2 py-1 text-[11px] font-medium">
                          ✓ GPS
                          {delivery.delivery_distance_m != null
                            ? ` · ${Math.round(Number(delivery.delivery_distance_m))} m`
                            : ''}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-red-50 text-red-700 px-2 py-1 text-[11px] font-medium">
                          Sin GPS
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => { window.location.href = `/orders/${delivery.id}`; }}
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline whitespace-nowrap"
                      >
                        Ver <ExternalLink className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DeliveryGeostatistics({ showOperationalSummary = false, fixedDate }: { showOperationalSummary?: boolean; fixedDate?: string } = {}) {
  const { user } = useAuth();
  const companyId = user?.companyId ?? null;
  const [selectedDate, setSelectedDate] = useState(() => fixedDate || getTodayLimaDateKey());
  const [todayKey, setTodayKey] = useState(getTodayLimaDateKey);
  const [driver, setDriver] = useState('all');
  const [allDeliveries, setAllDeliveries] = useState<TodayDelivery[]>([]);
  const [attempts, setAttempts] = useState<DeliveryAttempt[]>([]);
  const [attemptError, setAttemptError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const generation = useRef(0);
  const isToday = selectedDate === todayKey;

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getTodayLimaDateKey();
      if (next !== todayKey) {
        setTodayKey(next);
        if (!fixedDate) setSelectedDate(d => d === todayKey ? next : d);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [todayKey, fixedDate]);

  const fetchDeliveries = useCallback(async (silent = false) => {
    const request = ++generation.current;
    if (!silent) setLoading(true);
    const { start, end } = getLimaUtcRange(selectedDate);
    try {
      if (!companyId) throw new Error('Empresa no disponible');
      const delivered: TodayDelivery[] = [];
      let cursor: string | undefined;
      while (true) {
        let query = supabase.from('orders')
          .select('id, tracking_code, customer_name, repartidor_name, repartidor_id, delivery_address, delivery_latitude, delivery_longitude, delivery_distance_m, delivered_at, created_at, is_factory_direct, total')
          .eq('company_id', companyId).eq('status', 'delivered')
          .gte('delivered_at', start).lt('delivered_at', end).order('id').limit(500);
        if (cursor) query = query.gt('id', cursor);
        const { data, error } = await query;
        if (error) throw error;
        if (request !== generation.current) return;
        if (!data?.length) break;
        delivered.push(...data as TodayDelivery[]);
        cursor = data[data.length - 1].id;
      }
      delivered.sort((a, b) => b.delivered_at.localeCompare(a.delivered_at));
      const events: DeliveryAttempt[] = [];
      let failed = false;
      try {
        let cursor: string | undefined;
        while (true) {
          let query = supabase.from('delivery_location_attempts')
            .select('id, order_id, created_at, customer_name, repartidor_id, repartidor_name, distance_m, reason, blocked')
            .eq('company_id', companyId).eq('blocked', true)
            .gte('created_at', start).lt('created_at', end).order('id').limit(500);
          if (cursor) query = query.gt('id', cursor);
          const { data, error } = await query;
          if (error) throw error;
          if (request !== generation.current) return;
          if (!data?.length) break;
          events.push(...data);
          cursor = data[data.length - 1].id;
        }
      } catch (error) {
        console.error('Error loading delivery incidents', error);
        failed = true;
      }
      if (request !== generation.current) return;
      setAllDeliveries(delivered);
      setAttempts(failed ? [] : events.sort((a, b) => b.created_at.localeCompare(a.created_at)));
      setAttemptError(failed);
      setRefreshError(null);
      setLastUpdatedAt(new Date());
    } catch (error) {
      if (request !== generation.current) return;
      console.error('Error refreshing delivery history', error);
      setRefreshError('No se pudo cargar el historial de la fecha seleccionada.');
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [companyId, selectedDate]);

  useEffect(() => {
    setAllDeliveries([]);
    setAttempts([]);
    setAttemptError(false);
    setLastUpdatedAt(null);
    setRefreshError(null);
    setDriver('all');
    void fetchDeliveries();
    if (!companyId || !isToday) return () => { generation.current += 1; };
    const filter = `company_id=eq.${companyId}`;
    const channel = supabase.channel(`dashboard-delivery-history-${companyId}-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter }, () => { void fetchDeliveries(true); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_location_attempts', filter }, () => { void fetchDeliveries(true); })
      .subscribe();
    const polling = window.setInterval(() => { void fetchDeliveries(true); }, 20_000);
    const refresh = () => { if (document.visibilityState === 'visible') void fetchDeliveries(true); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      generation.current += 1;
      void supabase.removeChannel(channel);
      window.clearInterval(polling);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [companyId, isToday, fetchDeliveries]);

  const drivers = useMemo(() => {
    const names = new Map<string, string>();
    [...allDeliveries, ...attempts].forEach(row => names.set(driverKey(row), row.repartidor_name || 'Sin repartidor'));
    return [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [allDeliveries, attempts]);
  const todayDeliveries = useMemo(() => allDeliveries.filter(d => driver === 'all' || driverKey(d) === driver), [allDeliveries, driver]);
  const visibleAttempts = useMemo(() => attempts.filter(d => driver === 'all' || driverKey(d) === driver), [attempts, driver]);
  const routeSummaries = useMemo(() => {
    const groups = new Map<string, TodayDelivery[]>();
    todayDeliveries.filter(d => !d.is_factory_direct && driverKey(d) !== 'unknown').forEach(d => {
      const key = driverKey(d);
      groups.set(key, [...(groups.get(key) || []), d]);
    });
    return [...groups.entries()].map(([key, items]) => {
      const sorted = [...items].sort((a,b) => a.delivered_at.localeCompare(b.delivered_at));
      let km = 0;
      let fastest: { minutes: number; delivery: TodayDelivery; from: TodayDelivery } | null = null;
      let longest: { minutes: number; delivery: TodayDelivery; from: TodayDelivery } | null = null;
      const segments: [number, number][][] = [];
      for (let i = 1; i < sorted.length; i++) {
        const a = sorted[i - 1], b = sorted[i];
        const minutes = (Date.parse(b.delivered_at) - Date.parse(a.delivered_at)) / 60000;
        if (minutes > 0) {
          if (!fastest || minutes < fastest.minutes) fastest = { minutes, delivery: b, from: a };
          if (!longest || minutes > longest.minutes) longest = { minutes, delivery: b, from: a };
        }
        if (hasValidDeliveryGps(a) && hasValidDeliveryGps(b)) {
          const from: [number, number] = [Number(a.delivery_latitude), Number(a.delivery_longitude)];
          const to: [number, number] = [Number(b.delivery_latitude), Number(b.delivery_longitude)];
          km += L.latLng(from).distanceTo(L.latLng(to)) / 1000;
          segments.push([from, to]);
        }
      }
      return { key, name: sorted[0].repartidor_name || 'Sin repartidor', items: sorted, km, segments, fastest, longest };
    });
  }, [todayDeliveries]);
  const allSegments = routeSummaries.reduce((n, r) => n + r.segments.length, 0);
  const estimatedKm = routeSummaries.reduce((n, r) => n + r.km, 0);
  const fastest = routeSummaries.flatMap(r => r.fastest ? [r.fastest] : []).sort((a,b) => a.minutes-b.minutes)[0];
  const longest = routeSummaries.flatMap(r => r.longest ? [r.longest] : []).sort((a,b) => b.minutes-a.minutes)[0];
  const fastestOrder = todayDeliveries.filter(d => !d.is_factory_direct).map(d => ({ delivery:d, minutes:(Date.parse(d.delivered_at)-Date.parse(d.created_at))/60000 })).filter(d => Number.isFinite(d.minutes) && d.minutes >= 0).sort((a,b) => a.minutes-b.minutes)[0];
  const blockedOrders = new Set(visibleAttempts.map(a => a.order_id)).size;
  const missingGps = todayDeliveries.filter(d => !hasValidDeliveryGps(d)).length;
  const factoryPickups = todayDeliveries.filter(d => d.is_factory_direct).length;

  const deliveryPoints = useMemo(() => {
    return todayDeliveries
      .filter(hasValidDeliveryGps)
      .map((delivery) => ({
        order_id: delivery.id,
        customer_name: delivery.customer_name,
        repartidor_name: delivery.repartidor_name || 'Desconocido',
        lat: Number(delivery.delivery_latitude),
        lng: Number(delivery.delivery_longitude),
        delivered_at: delivery.delivered_at,
        total: delivery.total,
      })) as DeliveryPoint[];
  }, [todayDeliveries]);

  const center: [number, number] = deliveryPoints.length > 0
    ? [deliveryPoints[0].lat, deliveryPoints[0].lng]
    : [-10.7525, -77.7599];

  const totalDelivered = todayDeliveries.length;
  const totalGeolocated = deliveryPoints.length;
  const geolocationCoverage = totalDelivered > 0
    ? Math.round((totalGeolocated / totalDelivered) * 100)
    : 0;

  const uniqueRepartidores = new Set(
    todayDeliveries.filter(d => driverKey(d) !== 'unknown').map(driverKey)
  ).size;

  const repartidorPerformance = useMemo(() => {
    const counts = new Map<string, number>();
    todayDeliveries.forEach((delivery) => {
      const name = delivery.repartidor_name || 'Desconocido';
      counts.set(name, (counts.get(name) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [todayDeliveries]);

  const lastUpdatedText = lastUpdatedAt
    ? lastUpdatedAt.toLocaleTimeString('es-PE', {
        timeZone: 'America/Lima',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b bg-muted/30">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <MapPin className="w-5 h-5 text-primary" />
              Geolocalización e historial de entregas
            </CardTitle>
            <p className="text-[11px] text-muted-foreground mt-1">
              {isToday ? 'Actualización automática en tiempo real' : 'Consulta histórica'}{lastUpdatedText ? ` · ${lastUpdatedText}` : ''}
            </p>
          </div>
          <div className="flex gap-4">
            <div className="flex flex-col items-end">
              <span className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Entregas del día</span>
              <span className="text-xl font-bold text-primary">{totalDelivered}</span>
            </div>
            <div className="flex flex-col items-end border-l pl-4">
              <span className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Con GPS</span>
              <span className="text-xl font-bold text-primary">{totalGeolocated}</span>
            </div>
            <div className="flex flex-col items-end border-l pl-4">
              <span className="text-xs text-muted-foreground uppercase font-bold tracking-wider">Repartidores</span>
              <span className="text-xl font-bold text-primary">{uniqueRepartidores}</span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2 mt-3">
          {!fixedDate && <><div className="space-y-1">
            <label htmlFor="delivery-history-date" className="text-xs font-medium text-muted-foreground">Fecha de entrega · Perú</label>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" aria-label="Día anterior" onClick={() => setSelectedDate(d => shiftDate(d, -1))}><ChevronLeft className="w-4 h-4" /></Button>
              <Input id="delivery-history-date" className="w-40" type="date" max={todayKey} value={selectedDate} onChange={e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value <= todayKey) setSelectedDate(e.target.value); }} />
              <Button variant="outline" size="icon" aria-label="Día siguiente" disabled={isToday} onClick={() => setSelectedDate(d => shiftDate(d, 1))}><ChevronRight className="w-4 h-4" /></Button>
            </div>
          </div>
          <Button variant="outline" onClick={() => setSelectedDate(shiftDate(todayKey, -1))}>Ayer</Button>
          <Button variant={isToday ? 'default' : 'outline'} onClick={() => setSelectedDate(todayKey)}>Hoy</Button></>}
          <div className="space-y-1">
            <label htmlFor="delivery-history-driver" className="text-xs font-medium text-muted-foreground">Repartidor</label>
            <select id="delivery-history-driver" value={driver} onChange={e => setDriver(e.target.value)} className="flex h-10 max-w-full rounded-md border bg-background px-3 text-sm">
              <option value="all">Todos los repartidores</option>
              {drivers.map(([key,name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </div>
          <Button variant="outline" size="icon" aria-label="Actualizar historial" disabled={loading} onClick={() => void fetchDeliveries()}><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></Button>
        </div>
        <p className="text-sm font-medium capitalize">{dateLabel(selectedDate)}</p>
      </CardHeader>

      <CardContent className="p-0">
        {refreshError && (
          <div className="px-4 py-2 text-xs text-destructive bg-destructive/5 border-b">
            {refreshError} {lastUpdatedAt ? 'Se conserva la última información disponible.' : 'No se muestran datos sin verificar.'}
          </div>
        )}

        {loading ? (
          <div className="p-12 text-center text-sm text-muted-foreground">Cargando historial completo...</div>
        ) : refreshError && !lastUpdatedAt ? (
          <div className="p-8 text-center text-sm text-muted-foreground">Usa Actualizar para volver a consultar esta fecha.</div>
        ) : (<>
        {deliveryPoints.length > 0 ? (
          <div className="h-[400px] w-full z-0">
            <MapContainer
              center={center}
              zoom={13}
              style={{ height: '100%', width: '100%' }}
              scrollWheelZoom={false}
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <MapViewportSync points={deliveryPoints} />
              {routeSummaries.map((r, index) => r.segments.map((segment, i) => (
                <Polyline key={r.key + ':' + i} positions={segment} pathOptions={{ color: ['#2563eb','#059669','#9333ea','#ea580c'][index % 4], dashArray:'6 7', weight: 3, opacity: 0.75 }} />
              )))}
              {deliveryPoints.map((point) => (
                <Marker key={point.order_id} position={[point.lat, point.lng]}>
                  <Popup className="custom-popup">
                    <div className="p-2 space-y-1">
                      <p className="font-bold text-primary text-sm">{point.customer_name}</p>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Truck className="w-3 h-3" />
                        <span>Repartidor: {point.repartidor_name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <CheckCircle2 className="w-3 h-3 text-green-500" />
                        <span>{limaTime(point.delivered_at)} h</span>
                      </div>
                    </div>
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
          </div>
        ) : (
          <div className="h-[240px] flex flex-col items-center justify-center text-center text-muted-foreground px-6">
            <MapPin className="w-12 h-12 mb-3 opacity-20" />
            {totalDelivered === 0 ? (
              <p>No hay entregas completadas en la fecha seleccionada.</p>
            ) : (
              <>
                <p>Hay {totalDelivered} entrega(s) realizada(s) en esta fecha, pero ninguna tiene GPS guardado.</p>
                <p className="text-xs mt-2">Revisa el historial inferior para identificar los pedidos afectados.</p>
              </>
            )}
          </div>
        )}

        {totalDelivered > 0 && (
          <div className="p-4 bg-muted/10 grid grid-cols-1 md:grid-cols-2 gap-4 border-t">
            <div className="space-y-2">
              <p className="text-xs font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
                <User className="w-3 h-3" /> Rendimiento por repartidor
              </p>
              <div className="space-y-1.5">
                {repartidorPerformance.map(([name, count]) => {
                  const percentage = Math.round((count / totalDelivered) * 100);
                  return (
                    <div key={name} className="flex items-center justify-between text-sm">
                      <span className="truncate flex-1 pr-2">{name}</span>
                      <div className="flex items-center gap-3">
                        <div className="w-24 h-1.5 bg-muted rounded-full overflow-hidden">
                          <div className="h-full bg-primary" style={{ width: `${percentage}%` }} />
                        </div>
                        <span className="font-bold w-6 text-right">{count}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="flex items-center justify-center p-4 bg-primary/5 rounded-xl border border-primary/10">
              <div className="text-center">
                <p className="text-xs font-bold text-primary uppercase tracking-widest mb-1">Cobertura GPS del día</p>
                <p className="text-2xl font-black text-primary">{geolocationCoverage}%</p>
                <p className="text-[10px] text-muted-foreground">
                  {totalGeolocated} de {totalDelivered} entrega(s) con ubicación registrada
                </p>
              </div>
            </div>
          </div>
        )}

        <DeliveryHistoryList deliveries={todayDeliveries} selectedDate={selectedDate} />
        {showOperationalSummary && <section className="border-t p-4 space-y-4">
          <div>
            <h3 className="font-semibold flex items-center gap-2"><Route className="w-4 h-4 text-primary" /> Resumen operativo del día</h3>
            <p className="text-xs text-muted-foreground">Basado en las entregas e intentos registrados en la fecha seleccionada.</p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Distancia lineal estimada</p><p className="text-xl font-bold">{allSegments ? estimatedKm.toFixed(2) + ' km' : 'Sin datos'}</p><p className="text-xs text-muted-foreground">{allSegments} tramos con GPS consecutivo</p></div>
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Menor intervalo entre entregas</p><p className="text-xl font-bold">{durationLabel(fastest?.minutes ?? null)}</p><p className="text-xs text-muted-foreground">{fastest ? fastest.delivery.customer_name + ' · ' + limaTime(fastest.delivery.delivered_at) : 'Requiere dos entregas del mismo repartidor'}</p></div>
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Pedido a entrega más rápido</p><p className="text-xl font-bold">{durationLabel(fastestOrder?.minutes ?? null)}</p><p className="text-xs text-muted-foreground">{fastestOrder?.delivery.customer_name || 'Sin datos'} · desde creación</p></div>
            <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Intentos bloqueados</p><p className="text-xl font-bold">{attemptError ? 'No disponible' : visibleAttempts.length}</p><p className="text-xs text-muted-foreground">{attemptError ? 'No se pudo consultar' : blockedOrders + ' pedidos afectados'}</p></div>
          </div>
          <p className="text-xs text-muted-foreground">Las líneas del mapa y los kilómetros son distancias directas entre entregas consecutivas del mismo repartidor. No incluyen el trayecto desde/hasta planta ni desvíos; no equivalen al kilometraje real del vehículo. Se excluyen recojos en planta ({factoryPickups}).</p>
          {routeSummaries.length > 0 && <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm min-w-[620px]"><thead className="bg-muted/50 text-xs text-muted-foreground"><tr><th className="p-3 text-left">Repartidor</th><th className="p-3 text-right">Entregas</th><th className="p-3 text-right">Km estimados</th><th className="p-3 text-right">Primera / última</th><th className="p-3 text-right">Menor intervalo</th></tr></thead>
            <tbody>{routeSummaries.map(r => <tr key={r.key} className="border-t"><td className="p-3 font-medium">{r.name}</td><td className="p-3 text-right">{r.items.length}</td><td className="p-3 text-right">{r.segments.length ? r.km.toFixed(2) : '—'}</td><td className="p-3 text-right">{limaTime(r.items[0].delivered_at)} / {limaTime(r.items[r.items.length-1].delivered_at)}</td><td className="p-3 text-right">{durationLabel(r.fastest?.minutes ?? null)}</td></tr>)}</tbody></table>
          </div>}
          <div className="rounded-lg border p-3 space-y-2">
            <h4 className="font-semibold text-sm flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-600" /> Dificultades y puntos a revisar</h4>
            <p className="text-sm">{missingGps} entregas sin coordenadas registradas.</p>
            {longest && <p className="text-sm flex gap-2 items-start"><Timer className="w-4 h-4 shrink-0 mt-0.5" /><span>Mayor pausa entre entregas: <strong>{durationLabel(longest.minutes)}</strong>, de {longest.from.customer_name} a {longest.delivery.customer_name} ({limaTime(longest.from.delivered_at)}–{limaTime(longest.delivery.delivered_at)}). Revisar; no implica por sí sola una incidencia.</span></p>}
            {attemptError ? <p className="text-sm text-destructive">No fue posible consultar el historial de intentos bloqueados. Actualiza para reintentar.</p> : visibleAttempts.length ? <div className="overflow-auto max-h-72"><table className="w-full min-w-[620px] text-xs"><thead className="bg-muted/40"><tr><th className="p-2 text-left">Hora</th><th className="p-2 text-left">Cliente / repartidor</th><th className="p-2 text-left">Motivo registrado</th><th className="p-2 text-right">Distancia al cliente</th></tr></thead><tbody>{visibleAttempts.map(a => <tr key={a.id} className="border-t"><td className="p-2">{limaTime(a.created_at)}</td><td className="p-2"><a className="text-primary hover:underline" href={`/orders/${a.order_id}`}>{a.customer_name || a.order_id.slice(0,8)}</a><p className="text-muted-foreground">{a.repartidor_name || 'Sin repartidor'}</p></td><td className="p-2">{a.reason || 'Intento bloqueado sin motivo detallado'}</td><td className="p-2 text-right">{a.distance_m == null ? '—' : Math.round(a.distance_m) + ' m'}</td></tr>)}</tbody></table></div> : <p className="text-sm text-muted-foreground">No se encontraron intentos bloqueados registrados para esta fecha y filtro.</p>}
          </div>
        </section>}
        </>)}
      </CardContent>
    </Card>
  );
}
