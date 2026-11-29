import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend,
} from 'recharts';
import {
  BarChart3,
  TrendingUp,
  Loader2,
  Download,
  FileSpreadsheet,
  ShoppingCart,
  ReceiptText,
  Trophy,
  CalendarDays,
  PackageCheck,
  Sparkles,
} from 'lucide-react';
import { format, startOfWeek, endOfWeek, startOfMonth, endOfMonth, addDays } from 'date-fns';
import { es } from 'date-fns/locale';
import { getBusinessDateKey } from '@/lib/limaTime';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

type RangeMode = 'week' | 'lastweek' | 'month' | 'custom';

interface Row {
  order_id: string;
  customer_name: string;
  delivered_at: string | null;
  created_at: string;
  vendedor_name: string | null;
  quantity: number;
  unit_price: number;
  total: number;
  product_id: string;
  product_name: string;
}

const DAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DAY_LABELS_FULL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const MONTH_LABELS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const MONTH_LABELS_FULL = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function flattenDeliveredOrders(data: any[]): Row[] {
  const flat: Row[] = [];
  (data || []).forEach((o: any) => {
    (o.order_items || []).forEach((it: any) => {
      flat.push({
        order_id: o.id,
        customer_name: o.customer_name || '',
        delivered_at: o.delivered_at,
        created_at: o.created_at,
        vendedor_name: o.vendedor_name,
        quantity: Number(it.quantity) || 0,
        unit_price: Number(it.unit_price) || 0,
        total: Number(it.total) || 0,
        product_id: it.product_id,
        product_name: it.product_name,
      });
    });
  });
  return flat;
}

// Delivery reports use the calendar date in Peru, independent of browser timezone.
const LIMA_OFFSET_MS = 5 * 60 * 60 * 1000;
function limaCalendarKey(value: string | Date): string {
  return new Date(new Date(value).getTime() - LIMA_OFFSET_MS).toISOString().slice(0, 10);
}

const ORDER_PAGE_SIZE = 500;
async function fetchAllDeliveredOrders(companyId: string, start: string, endExclusive: string): Promise<Row[]> {
  const rows: Row[] = [];
  let lastId: string | undefined;
  let expectedCount: number | null = null;
  let fetchedCount = 0;
  while (true) {
    let query = supabase
      .from('orders')
      .select('id, customer_name, delivered_at, created_at, vendedor_name, status, company_id, order_items(product_id, product_name, quantity, unit_price, total)', lastId ? {} : { count: 'exact' })
      .eq('company_id', companyId)
      .eq('status', 'delivered')
      .gte('delivered_at', start)
      .lt('delivered_at', endExclusive)
      .order('id', { ascending: true })
      .limit(ORDER_PAGE_SIZE);
    if (lastId) query = query.gt('id', lastId);
    const { data, error, count } = await query;
    if (error) throw error;
    if (!lastId) expectedCount = count;
    if (!data?.length) break;
    const nextId = data[data.length - 1].id;
    if (nextId === lastId) throw new Error('La paginación no avanzó');
    fetchedCount += data.length;
    rows.push(...flattenDeliveredOrders(data));
    lastId = nextId;
  }
  if (expectedCount !== null && fetchedCount !== expectedCount) {
    throw new Error('El historial cambió durante la consulta; vuelve a cargarlo');
  }
  return rows;
}

function downloadBlob(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}

async function chartElementToPng(container: HTMLDivElement | null): Promise<string | null> {
  const svg = container?.querySelector('svg');
  if (!svg) return null;

  const cloned = svg.cloneNode(true) as SVGElement;
  cloned.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

  const rect = svg.getBoundingClientRect();
  const width = Math.max(900, Math.round(rect.width || 900));
  const height = Math.max(340, Math.round(rect.height || 340));
  cloned.setAttribute('width', String(width));
  cloned.setAttribute('height', String(height));

  const source = new XMLSerializer().serializeToString(cloned);
  const svgBlob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('No se pudo convertir el gráfico'));
      image.src = url;
    });

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function styleHeader(row: any) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
  row.alignment = { vertical: 'middle', horizontal: 'center' };
}

export function WeeklySalesChart() {
  const { user } = useAuth();
  const { formatCurrency } = useSettings();
  const chartRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [monthlyRows, setMonthlyRows] = useState<Row[]>([]);
  const [monthlyLoading, setMonthlyLoading] = useState(true);
  const [monthlyError, setMonthlyError] = useState(false);
  const [periodError, setPeriodError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const currentLimaYear = Number(limaCalendarKey(new Date()).slice(0, 4));
  const [comparisonYear, setComparisonYear] = useState(currentLimaYear);
  const [firstHistoryYear, setFirstHistoryYear] = useState<number | null>(null);
  const [undatedCount, setUndatedCount] = useState<number | null>(null);
  const [mode, setMode] = useState<RangeMode>('week');
  const [monthValue, setMonthValue] = useState(format(new Date(), 'yyyy-MM'));
  const [customStart, setCustomStart] = useState(format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd'));
  const [customEnd, setCustomEnd] = useState(format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd'));
  const [vendedor, setVendedor] = useState<string>('all');
  const [product, setProduct] = useState<string>('all');

  const { startDate, endDate } = useMemo(() => {
    const now = new Date();
    if (mode === 'week') return { startDate: startOfWeek(now, { weekStartsOn: 1 }), endDate: endOfWeek(now, { weekStartsOn: 1 }) };
    if (mode === 'lastweek') {
      const s = addDays(startOfWeek(now, { weekStartsOn: 1 }), -7);
      return { startDate: s, endDate: addDays(s, 6) };
    }
    if (mode === 'month') {
      const monthDate = new Date(`${monthValue}-01T00:00:00`);
      return { startDate: startOfMonth(monthDate), endDate: endOfMonth(monthDate) };
    }
    return { startDate: new Date(customStart + 'T00:00:00'), endDate: new Date(customEnd + 'T23:59:59') };
  }, [mode, monthValue, customStart, customEnd]);

  useEffect(() => {
    let cancelled = false;
    if (!user?.companyId) { setRows([]); return; }
    const fetchData = async () => {
      setLoading(true);
      setPeriodError(false);
      setRows([]);
      try {
        const from = new Date(format(startDate, 'yyyy-MM-dd') + 'T00:00:00-05:00').toISOString();
        const to = new Date(format(addDays(endDate, 1), 'yyyy-MM-dd') + 'T00:00:00-05:00').toISOString();
        const result = await fetchAllDeliveredOrders(user.companyId, from, to);
        if (!cancelled) setRows(result);
      } catch (e) {
        if (!cancelled) {
          setPeriodError(true);
          console.error('WeeklySalesChart error', e);
          toast.error('No se pudieron cargar las ventas por día');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void fetchData();
    return () => { cancelled = true; };
  }, [user?.companyId, startDate, endDate, reloadVersion]);

  useEffect(() => {
    let cancelled = false;
    if (!user?.companyId) { setMonthlyRows([]); return; }
    const fetchMonthlyComparison = async () => {
      setMonthlyLoading(true);
      setMonthlyError(false);
      setMonthlyRows([]);
      try {
        const from = new Date(`${comparisonYear}-01-01T00:00:00-05:00`).toISOString();
        const to = new Date(`${comparisonYear + 1}-01-01T00:00:00-05:00`).toISOString();
        const result = await fetchAllDeliveredOrders(user.companyId, from, to);
        if (!cancelled) setMonthlyRows(result);
      } catch (e) {
        if (!cancelled) {
          setMonthlyError(true);
          console.error('MonthlySalesComparison error', e);
          toast.error('No se pudo cargar el historial mensual completo');
        }
      } finally {
        if (!cancelled) setMonthlyLoading(false);
      }
    };
    void fetchMonthlyComparison();
    return () => { cancelled = true; };
  }, [user?.companyId, comparisonYear, reloadVersion]);

  useEffect(() => {
    let cancelled = false;
    setFirstHistoryYear(null);
    setUndatedCount(null);
    if (!user?.companyId) return;
    const companyId = user.companyId;
    void (async () => {
      const [earliest, undated] = await Promise.all([
        supabase.from('orders').select('delivered_at')
          .eq('company_id', companyId).eq('status', 'delivered')
          .not('delivered_at', 'is', null).order('delivered_at', { ascending: true }).limit(1),
        supabase.from('orders').select('id', { count: 'exact', head: true })
          .eq('company_id', companyId).eq('status', 'delivered').is('delivered_at', null),
      ]);
      if (cancelled) return;
      if (!earliest.error && earliest.data?.[0]?.delivered_at) {
        setFirstHistoryYear(Number(limaCalendarKey(earliest.data[0].delivered_at).slice(0, 4)));
      }
      if (!undated.error) setUndatedCount(undated.count);
    })().catch(e => console.error('Sales history metadata error', e));
    return () => { cancelled = true; };
  }, [user?.companyId, reloadVersion]);

  const vendedores = useMemo(
    () => Array.from(new Set([...rows, ...monthlyRows].map(r => r.vendedor_name).filter(Boolean))) as string[],
    [rows, monthlyRows]
  );
  const products = useMemo(
    () => Array.from(new Set([...rows, ...monthlyRows].map(r => r.product_name).filter(Boolean))) as string[],
    [rows, monthlyRows]
  );

  const filtered = useMemo(
    () => rows.filter(r =>
      (vendedor === 'all' || r.vendedor_name === vendedor) &&
      (product === 'all' || r.product_name === product)
    ),
    [rows, vendedor, product]
  );

  // Visible chart: distribution by weekday, matching the dashboard view.
  const dayData = useMemo(() => {
    const buckets = DAY_LABELS.map((label, idx) => ({
      dayIdx: idx,
      day: label,
      dayFull: DAY_LABELS_FULL[idx],
      cantidad: 0,
      monto: 0,
      products: new Map<string, { name: string; qty: number; total: number }>(),
    }));

    filtered.forEach(r => {
      const d = new Date(limaCalendarKey(r.delivered_at || r.created_at) + 'T12:00:00Z');
      const idx = (d.getUTCDay() + 6) % 7;
      const b = buckets[idx];
      b.cantidad += r.quantity;
      b.monto += r.total;
      const p = b.products.get(r.product_id) || { name: r.product_name, qty: 0, total: 0 };
      p.qty += r.quantity;
      p.total += r.total;
      b.products.set(r.product_id, p);
    });

    return buckets.map(b => ({
      ...b,
      topProducts: Array.from(b.products.values()).sort((a, b) => b.qty - a.qty).slice(0, 3),
    }));
  }, [filtered]);

  // Exact delivery dates for Excel and operational review.
  const deliveryDays = useMemo(() => {
    const map = new Map<string, {
      dateKey: string;
      date: Date;
      units: number;
      amount: number;
      orders: Set<string>;
    }>();

    filtered.forEach(r => {
      const source = r.delivered_at || r.created_at;
      const dateKey = getBusinessDateKey(source);
      const date = new Date(source);
      const current = map.get(dateKey) || {
        dateKey,
        date,
        units: 0,
        amount: 0,
        orders: new Set<string>(),
      };
      current.units += r.quantity;
      current.amount += r.total;
      current.orders.add(r.order_id);
      map.set(dateKey, current);
    });

    return Array.from(map.values())
      .sort((a, b) => a.dateKey.localeCompare(b.dateKey))
      .map(item => ({
        ...item,
        orderCount: item.orders.size,
        dayName: format(item.date, 'EEEE', { locale: es }),
      }));
  }, [filtered]);

  const weeklyRanking = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; total: number }>();
    filtered.forEach(r => {
      const p = map.get(r.product_id) || { name: r.product_name, qty: 0, total: 0 };
      p.qty += r.quantity;
      p.total += r.total;
      map.set(r.product_id, p);
    });
    return Array.from(map.values()).sort((a, b) => b.qty - a.qty).slice(0, 50);
  }, [filtered]);

  const totalUnits = dayData.reduce((s, d) => s + d.cantidad, 0);
  const totalRevenue = dayData.reduce((s, d) => s + d.monto, 0);
  const totalOrders = useMemo(() => new Set(filtered.map(r => r.order_id)).size, [filtered]);
  const averageTicket = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const activeDays = deliveryDays.length;

  const topProduct = weeklyRanking[0] || null;
  const topThreeUnits = weeklyRanking.slice(0, 3).reduce((sum, item) => sum + item.qty, 0);
  const topThreeShare = totalUnits > 0 ? (topThreeUnits / totalUnits) * 100 : 0;

  const bestDay = useMemo(() => {
    return [...dayData]
      .filter(day => day.monto > 0 || day.cantidad > 0)
      .sort((a, b) => b.monto - a.monto || b.cantidad - a.cantidad)[0] || null;
  }, [dayData]);

  const sellerRanking = useMemo(() => {
    const map = new Map<string, { name: string; units: number; amount: number; orders: Set<string> }>();
    filtered.forEach(row => {
      const name = row.vendedor_name || 'Sin vendedor';
      const current = map.get(name) || { name, units: 0, amount: 0, orders: new Set<string>() };
      current.units += row.quantity;
      current.amount += row.total;
      current.orders.add(row.order_id);
      map.set(name, current);
    });
    return Array.from(map.values())
      .map(item => ({ ...item, orderCount: item.orders.size }))
      .sort((a, b) => b.amount - a.amount || b.units - a.units);
  }, [filtered]);

  const topSeller = sellerRanking[0] || null;

  const monthlyFiltered = useMemo(
    () => monthlyRows.filter(r =>
      (vendedor === 'all' || r.vendedor_name === vendedor) &&
      (product === 'all' || r.product_name === product)
    ),
    [monthlyRows, vendedor, product]
  );

  const monthlyData = useMemo(() => {
    const buckets = MONTH_LABELS.map((month, index) => ({
      month,
      monthFull: MONTH_LABELS_FULL[index],
      monthIndex: index,
      units: 0,
      amount: 0,
      orders: new Set<string>(),
    }));

    monthlyFiltered.forEach(row => {
      if (!row.delivered_at) return;
      const dateKey = limaCalendarKey(row.delivered_at);
      if (Number(dateKey.slice(0, 4)) !== comparisonYear) return;
      const monthIndex = Number(dateKey.slice(5, 7)) - 1;
      const bucket = buckets[monthIndex];
      bucket.units += row.quantity;
      bucket.amount += row.total;
      bucket.orders.add(row.order_id);
    });

    return buckets.map((bucket, index) => {
      const orderCount = bucket.orders.size;
      const previousAmount = index > 0 ? buckets[index - 1].amount : 0;
      let variation: number | null = null;

      if (index > 0) {
        if (previousAmount > 0) {
          variation = ((bucket.amount - previousAmount) / previousAmount) * 100;
        } else if (bucket.amount === 0) {
          variation = 0;
        }
      }

      return {
        month: bucket.month,
        monthFull: bucket.monthFull,
        monthIndex: bucket.monthIndex,
        units: bucket.units,
        amount: bucket.amount,
        orderCount,
        averageTicket: orderCount > 0 ? bucket.amount / orderCount : 0,
        variation,
      };
    });
  }, [monthlyFiltered, comparisonYear]);

  const yearTotals = useMemo(() => ({
    units: monthlyData.reduce((sum, month) => sum + month.units, 0),
    amount: monthlyData.reduce((sum, month) => sum + month.amount, 0),
    orders: monthlyData.reduce((sum, month) => sum + month.orderCount, 0),
  }), [monthlyData]);

  const bestMonth = useMemo(() => {
    return [...monthlyData]
      .filter(month => month.amount > 0 || month.units > 0)
      .sort((a, b) => b.amount - a.amount || b.units - a.units)[0] || null;
  }, [monthlyData]);

  const latestMonthWithSales = useMemo(() => {
    for (let i = monthlyData.length - 1; i >= 0; i -= 1) {
      if (monthlyData[i].amount > 0 || monthlyData[i].units > 0) return monthlyData[i];
    }
    return null;
  }, [monthlyData]);

  const automaticAnalysis = useMemo(() => {
    const insights: string[] = [];

    if (bestDay) {
      insights.push(
        `${bestDay.dayFull} fue el día con mayor facturación del rango: ${formatCurrency(bestDay.monto)} y ${bestDay.cantidad} unidades.`
      );
    }

    if (topProduct) {
      const share = totalUnits > 0 ? (topProduct.qty / totalUnits) * 100 : 0;
      insights.push(
        `${topProduct.name} fue el producto más vendido con ${topProduct.qty} unidades (${share.toFixed(1)}% del total de unidades).`
      );
    }

    if (topSeller && vendedor === 'all') {
      insights.push(
        `${topSeller.name} lideró la facturación del rango con ${formatCurrency(topSeller.amount)} en ${topSeller.orderCount} pedidos.`
      );
    }

    if (topThreeShare > 0) {
      insights.push(
        `Los 3 productos principales concentraron ${topThreeShare.toFixed(1)}% de las unidades vendidas en el período.`
      );
    }

    if (bestMonth) {
      insights.push(
        `${bestMonth.monthFull} es el mejor mes de ${comparisonYear} por facturación: ${formatCurrency(bestMonth.amount)} y ${bestMonth.units} unidades.`
      );
    }

    if (latestMonthWithSales?.variation !== null && latestMonthWithSales?.variation !== undefined) {
      const direction = latestMonthWithSales.variation >= 0 ? 'creció' : 'disminuyó';
      insights.push(
        `En ${latestMonthWithSales.monthFull}, la facturación ${direction} ${Math.abs(latestMonthWithSales.variation).toFixed(1)}% frente al mes anterior.`
      );
    }

    return insights;
  }, [
    bestDay,
    topProduct,
    topSeller,
    topThreeShare,
    bestMonth,
    comparisonYear,
    latestMonthWithSales,
    totalUnits,
    vendedor,
    formatCurrency,
  ]);

  const exportExcel = async () => {
    if (loading || monthlyLoading || periodError || monthlyError) {
      toast.error('Espera a que se cargue el historial completo antes de exportar');
      return;
    }
    if (filtered.length === 0 && monthlyFiltered.length === 0) {
      toast.info('No hay ventas para exportar con los filtros actuales');
      return;
    }

    setExporting(true);
    try {
      const ExcelJS = await import('exceljs');
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'Sistema de Pedidos INNSANMA';
      workbook.created = new Date();
      workbook.modified = new Date();
      workbook.subject = 'Ventas por días de entrega, unidades y montos';
      workbook.title = 'Reporte de ventas';

      const summary = workbook.addWorksheet('Resumen', {
        views: [{ state: 'frozen', ySplit: 9 }],
      });

      summary.columns = [
        { width: 16 }, { width: 18 }, { width: 18 }, { width: 18 },
        { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 },
      ];

      summary.mergeCells('A1:H1');
      summary.getCell('A1').value = 'VENTAS POR DÍAS DE ENTREGA';
      summary.getCell('A1').font = { size: 20, bold: true, color: { argb: 'FF0F172A' } };
      summary.getCell('A1').alignment = { horizontal: 'center' };
      summary.getRow(1).height = 30;

      summary.mergeCells('A2:H2');
      summary.getCell('A2').value = `Rango: ${format(startDate, 'dd/MM/yyyy')} al ${format(endDate, 'dd/MM/yyyy')}`;
      summary.getCell('A2').alignment = { horizontal: 'center' };
      summary.getCell('A2').font = { italic: true, color: { argb: 'FF64748B' } };

      summary.getCell('A4').value = 'Filtro vendedor';
      summary.getCell('B4').value = vendedor === 'all' ? 'Todos' : vendedor;
      summary.getCell('D4').value = 'Filtro producto';
      summary.getCell('E4').value = product === 'all' ? 'Todos' : product;

      summary.getCell('A5').value = 'Total unidades';
      summary.getCell('B5').value = totalUnits;
      summary.getCell('D5').value = 'Monto total (S/)';
      summary.getCell('E5').value = totalRevenue;
      summary.getCell('E5').numFmt = '"S/"#,##0.00';
      summary.getCell('G5').value = 'Pedidos entregados';
      summary.getCell('H5').value = totalOrders;

      summary.getCell('A6').value = 'Ticket promedio';
      summary.getCell('B6').value = averageTicket;
      summary.getCell('B6').numFmt = '"S/"#,##0.00';
      summary.getCell('D6').value = 'Producto líder';
      summary.getCell('E6').value = topProduct?.name || 'Sin ventas';
      summary.getCell('G6').value = 'Mejor día';
      summary.getCell('H6').value = bestDay
        ? `${bestDay.dayFull} · ${formatCurrency(bestDay.monto)}`
        : 'Sin ventas';

      summary.getCell('A7').value = 'Vendedor líder';
      summary.getCell('B7').value = vendedor === 'all' ? (topSeller?.name || 'Sin ventas') : vendedor;
      summary.getCell('D7').value = 'Top 3 productos';
      summary.getCell('E7').value = `${topThreeShare.toFixed(1)}% de las unidades`;
      summary.getCell('G7').value = 'Días con ventas';
      summary.getCell('H7').value = activeDays;

      ['A4','D4','A5','D5','G5','A6','D6','G6','A7','D7','G7'].forEach(cell => {
        summary.getCell(cell).font = { bold: true, color: { argb: 'FF1E3A8A' } };
      });

      const dailyHeaderRow = 9;
      const header = summary.getRow(dailyHeaderRow);
      header.values = ['Fecha entrega', 'Día', 'Pedidos', 'Unidades', 'Monto (S/)'];
      styleHeader(header);
      header.height = 22;

      deliveryDays.forEach((d, index) => {
        const row = summary.getRow(dailyHeaderRow + 1 + index);
        row.values = [
          d.dateKey,
          d.dayName.charAt(0).toUpperCase() + d.dayName.slice(1),
          d.orderCount,
          d.units,
          d.amount,
        ];
        row.getCell(5).numFmt = '"S/"#,##0.00';
      });

      const tableEnd = dailyHeaderRow + deliveryDays.length;
      summary.addTable({
        name: 'ResumenDiasEntrega',
        ref: `A${dailyHeaderRow}`,
        headerRow: true,
        totalsRow: true,
        style: { theme: 'TableStyleMedium2', showRowStripes: true },
        columns: [
          { name: 'Fecha entrega', totalsRowLabel: 'TOTAL' },
          { name: 'Día' },
          { name: 'Pedidos', totalsRowFunction: 'sum' },
          { name: 'Unidades', totalsRowFunction: 'sum' },
          { name: 'Monto (S/)', totalsRowFunction: 'sum' },
        ],
        rows: deliveryDays.map(d => [
          d.dateKey,
          d.dayName.charAt(0).toUpperCase() + d.dayName.slice(1),
          d.orderCount,
          d.units,
          d.amount,
        ]),
      });
      summary.getCell(`E${tableEnd + 1}`).numFmt = '"S/"#,##0.00';

      const chartPng = await chartElementToPng(chartRef.current);
      if (chartPng) {
        const imageId = workbook.addImage({
          base64: chartPng,
          extension: 'png',
        });
        const chartStartRow = tableEnd + 4;
        summary.mergeCells(`A${chartStartRow}:H${chartStartRow}`);
        summary.getCell(`A${chartStartRow}`).value = 'Gráfico del reporte';
        summary.getCell(`A${chartStartRow}`).font = { bold: true, size: 14 };
        summary.addImage(imageId, {
          tl: { col: 0, row: chartStartRow },
          ext: { width: 1040, height: 390 },
        });
      }

      const detail = workbook.addWorksheet('Detalle');
      detail.columns = [
        { header: 'Fecha entrega', key: 'date', width: 16 },
        { header: 'Hora entrega', key: 'time', width: 14 },
        { header: 'Día', key: 'day', width: 14 },
        { header: 'Pedido ID', key: 'order', width: 38 },
        { header: 'Cliente', key: 'customer', width: 32 },
        { header: 'Vendedor', key: 'seller', width: 26 },
        { header: 'Producto', key: 'product', width: 38 },
        { header: 'Unidades', key: 'units', width: 12 },
        { header: 'P. Unitario', key: 'unitPrice', width: 15 },
        { header: 'Monto', key: 'amount', width: 15 },
      ];
      styleHeader(detail.getRow(1));
      detail.views = [{ state: 'frozen', ySplit: 1 }];
      detail.autoFilter = 'A1:J1';

      [...filtered]
        .sort((a, b) => String(a.delivered_at || a.created_at).localeCompare(String(b.delivered_at || b.created_at)))
        .forEach(r => {
          const source = r.delivered_at || r.created_at;
          const date = new Date(source);
          const row = detail.addRow({
            date: format(date, 'dd/MM/yyyy'),
            time: format(date, 'HH:mm'),
            day: format(date, 'EEEE', { locale: es }),
            order: r.order_id,
            customer: r.customer_name,
            seller: r.vendedor_name || 'Sin asignar',
            product: r.product_name,
            units: r.quantity,
            unitPrice: r.unit_price,
            amount: r.total,
          });
          row.getCell('I').numFmt = '"S/"#,##0.00';
          row.getCell('J').numFmt = '"S/"#,##0.00';
        });

      const ranking = workbook.addWorksheet('Ranking productos');
      ranking.columns = [
        { header: '#', key: 'rank', width: 8 },
        { header: 'Producto', key: 'product', width: 42 },
        { header: 'Unidades', key: 'units', width: 14 },
        { header: 'Monto', key: 'amount', width: 18 },
        { header: 'Participación', key: 'share', width: 16 },
        { header: 'Prom. unidades/día', key: 'dailyAvg', width: 20 },
      ];
      styleHeader(ranking.getRow(1));
      weeklyRanking.forEach((p, index) => {
        const row = ranking.addRow({
          rank: index + 1,
          product: p.name,
          units: p.qty,
          amount: p.total,
          share: totalUnits > 0 ? p.qty / totalUnits : 0,
          dailyAvg: activeDays > 0 ? p.qty / activeDays : 0,
        });
        row.getCell('D').numFmt = '"S/"#,##0.00';
        row.getCell('E').numFmt = '0.0%';
        row.getCell('F').numFmt = '0.0';
      });

      const monthly = workbook.addWorksheet('Ventas mensuales');
      monthly.columns = [
        { header: 'Mes', key: 'month', width: 16 },
        { header: 'Pedidos', key: 'orders', width: 14 },
        { header: 'Unidades', key: 'units', width: 14 },
        { header: 'Monto', key: 'amount', width: 18 },
        { header: 'Ticket promedio', key: 'ticket', width: 18 },
        { header: 'Var. vs mes anterior', key: 'variation', width: 22 },
      ];
      styleHeader(monthly.getRow(1));
      monthly.views = [{ state: 'frozen', ySplit: 1 }];

      monthlyData.forEach(month => {
        const row = monthly.addRow({
          month: `${month.monthFull} ${comparisonYear}`,
          orders: month.orderCount,
          units: month.units,
          amount: month.amount,
          ticket: month.averageTicket,
          variation: month.variation === null ? null : month.variation / 100,
        });
        row.getCell('D').numFmt = '"S/"#,##0.00';
        row.getCell('E').numFmt = '"S/"#,##0.00';
        row.getCell('F').numFmt = '0.0%';
      });

      monthly.addRow({});
      const monthlyTotalRow = monthly.addRow({
        month: `TOTAL ${comparisonYear}`,
        orders: yearTotals.orders,
        units: yearTotals.units,
        amount: yearTotals.amount,
        ticket: yearTotals.orders > 0 ? yearTotals.amount / yearTotals.orders : 0,
      });
      monthlyTotalRow.font = { bold: true };
      monthlyTotalRow.getCell('D').numFmt = '"S/"#,##0.00';
      monthlyTotalRow.getCell('E').numFmt = '"S/"#,##0.00';

      const analysis = workbook.addWorksheet('Análisis');
      analysis.columns = [
        { width: 8 },
        { width: 100 },
      ];
      analysis.mergeCells('A1:B1');
      analysis.getCell('A1').value = 'ANÁLISIS AUTOMÁTICO DE VENTAS';
      analysis.getCell('A1').font = { size: 18, bold: true, color: { argb: 'FF0F172A' } };
      analysis.getCell('A1').alignment = { horizontal: 'center' };
      analysis.mergeCells('A2:B2');
      analysis.getCell('A2').value = `Rango visible: ${format(startDate, 'dd/MM/yyyy')} al ${format(endDate, 'dd/MM/yyyy')} · Comparativo mensual: ${comparisonYear}`;
      analysis.getCell('A2').font = { italic: true, color: { argb: 'FF64748B' } };
      analysis.getCell('A2').alignment = { horizontal: 'center' };

      automaticAnalysis.forEach((insight, index) => {
        analysis.getCell(`A${index + 4}`).value = index + 1;
        analysis.getCell(`A${index + 4}`).font = { bold: true, color: { argb: 'FF2563EB' } };
        analysis.getCell(`B${index + 4}`).value = insight;
        analysis.getCell(`B${index + 4}`).alignment = { wrapText: true, vertical: 'top' };
      });

      [summary, detail, ranking, monthly, analysis].forEach(sheet => {
        sheet.eachRow(row => {
          row.alignment = { ...row.alignment, vertical: 'middle' };
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const rangeName = `${format(startDate, 'yyyyMMdd')}-${format(endDate, 'yyyyMMdd')}`;
      const fileName = `Ventas_por_dias_de_entrega_${rangeName}.xlsx`;
      downloadBlob(
        new Blob([buffer], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        fileName,
      );
      toast.success('Excel generado correctamente', {
        description: 'Incluye resumen ejecutivo, detalle, ranking, ventas mensuales, análisis y gráfico.',
      });
    } catch (error) {
      console.error('Excel export error:', error);
      toast.error('No se pudo generar el Excel');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-primary" />
            Ventas por Día de la Semana
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{totalUnits} unidades</Badge>
            <Badge variant="secondary">{formatCurrency(totalRevenue)}</Badge>
            <Button
              variant="outline"
              size="sm"
              className="gap-2"
              onClick={exportExcel}
              disabled={loading || monthlyLoading || periodError || monthlyError || exporting || (filtered.length === 0 && monthlyFiltered.length === 0)}
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
              <span>{exporting ? 'Generando...' : 'Excel (.xlsx)'}</span>
              {!exporting && <Download className="w-3.5 h-3.5" />}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div>
            <Label className="text-xs">Rango</Label>
            <Select value={mode} onValueChange={(v) => setMode(v as RangeMode)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="week">Semana actual</SelectItem>
                <SelectItem value="lastweek">Semana pasada</SelectItem>
                <SelectItem value="month">Mensual</SelectItem>
                <SelectItem value="custom">Personalizado</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {mode === 'month' && (
            <div>
              <Label className="text-xs">Mes</Label>
              <Input type="month" value={monthValue} onChange={e => setMonthValue(e.target.value)} />
            </div>
          )}
          {mode === 'custom' && (
            <>
              <div>
                <Label className="text-xs">Desde</Label>
                <Input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} />
              </div>
              <div>
                <Label className="text-xs">Hasta</Label>
                <Input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} />
              </div>
            </>
          )}
          <div>
            <Label className="text-xs">Vendedor</Label>
            <Select value={vendedor} onValueChange={setVendedor}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {vendedores.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs">Producto</Label>
            <Select value={product} onValueChange={setProduct}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                {products.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <p className="text-xs text-muted-foreground">
            {format(startDate, "d 'de' MMM", { locale: es })} — {format(endDate, "d 'de' MMM yyyy", { locale: es })}
          </p>
          <p className="text-xs text-muted-foreground">
            Excel compatible con Microsoft Excel 2026 · usa la fecha real de entrega
          </p>
        </div>

        {periodError && (
          <div className="flex items-center gap-3 text-sm text-destructive">
            No se pudo verificar el período seleccionado.
            <Button variant="outline" size="sm" onClick={() => setReloadVersion(v => v + 1)}>Reintentar</Button>
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
          </div>
        ) : (
          <>
            {/* 1. Executive summary for the selected range */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold flex items-center gap-2">
                  <PackageCheck className="w-4 h-4 text-primary" />
                  Resumen general del período
                </h4>
                <span className="text-xs text-muted-foreground">
                  {activeDays} día{activeDays === 1 ? '' : 's'} con ventas
                </span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <PackageCheck className="w-4 h-4" />
                    <span className="text-xs">Unidades</span>
                  </div>
                  <p className="mt-1 text-xl font-bold">{totalUnits.toLocaleString('es-PE')}</p>
                </div>
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <ReceiptText className="w-4 h-4" />
                    <span className="text-xs">Venta total</span>
                  </div>
                  <p className="mt-1 text-xl font-bold">{formatCurrency(totalRevenue)}</p>
                </div>
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <ShoppingCart className="w-4 h-4" />
                    <span className="text-xs">Pedidos</span>
                  </div>
                  <p className="mt-1 text-xl font-bold">{totalOrders.toLocaleString('es-PE')}</p>
                </div>
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <ReceiptText className="w-4 h-4" />
                    <span className="text-xs">Ticket promedio</span>
                  </div>
                  <p className="mt-1 text-xl font-bold">{formatCurrency(averageTicket)}</p>
                </div>
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Trophy className="w-4 h-4" />
                    <span className="text-xs">Producto líder</span>
                  </div>
                  <p className="mt-1 text-sm font-bold leading-tight line-clamp-2">
                    {topProduct?.name || 'Sin ventas'}
                  </p>
                  {topProduct && (
                    <p className="mt-1 text-xs text-muted-foreground">{topProduct.qty} unidades</p>
                  )}
                </div>
                <div className="rounded-xl border bg-card p-3">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <CalendarDays className="w-4 h-4" />
                    <span className="text-xs">Mejor día</span>
                  </div>
                  <p className="mt-1 text-sm font-bold">{bestDay?.dayFull || 'Sin ventas'}</p>
                  {bestDay && (
                    <p className="mt-1 text-xs text-muted-foreground">{formatCurrency(bestDay.monto)}</p>
                  )}
                </div>
              </div>
              {vendedor === 'all' && topSeller && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Vendedor líder del rango: <span className="font-semibold text-foreground">{topSeller.name}</span>
                  {' · '}{formatCurrency(topSeller.amount)} · {topSeller.orderCount} pedidos
                </p>
              )}
            </div>

            <div ref={chartRef} className="w-full h-72 bg-white">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dayData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis dataKey="day" />
                  <YAxis yAxisId="left" />
                  <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => `S/${v}`} />
                  <Tooltip
                    formatter={(value: any, name: string) =>
                      name === 'monto' ? formatCurrency(Number(value)) : `${value} u.`
                    }
                    labelFormatter={(label, payload) => payload?.[0]?.payload?.dayFull || label}
                  />
                  <Legend />
                  <Bar yAxisId="left" dataKey="cantidad" name="Unidades" fill="#2563EB" radius={[6, 6, 0, 0]} />
                  <Bar yAxisId="right" dataKey="monto" name="Monto (S/)" fill="#22C55E" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div>
              <h4 className="text-sm font-semibold mb-2 flex items-center gap-2">
                <TrendingUp className="w-4 h-4" /> Productos más vendidos por día
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {dayData.map(d => (
                  <div key={d.day} className="rounded-lg border p-3 bg-muted/30">
                    <p className="font-semibold text-sm mb-1">{d.dayFull}</p>
                    <p className="text-xs text-muted-foreground mb-2">{d.cantidad} u · {formatCurrency(d.monto)}</p>
                    {d.topProducts.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic">Sin ventas</p>
                    ) : (
                      <ul className="space-y-1">
                        {d.topProducts.map(p => (
                          <li key={p.name} className="text-xs flex justify-between gap-2">
                            <span className="truncate">{p.name}</span>
                            <span className="font-medium text-primary shrink-0">{p.qty}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* 2. Consolidated product summary */}
            <div>
              <div className="mb-2 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <h4 className="text-sm font-semibold flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-primary" />
                  Top productos del período
                </h4>
                <span className="text-xs text-muted-foreground">
                  Top 3 = {topThreeShare.toFixed(1)}% de las unidades
                </span>
              </div>
              {weeklyRanking.length === 0 ? (
                <p className="text-sm text-muted-foreground italic">Sin datos en el rango.</p>
              ) : (
                <div className="overflow-hidden rounded-xl border">
                  <div className="hidden md:grid grid-cols-[48px_minmax(0,1fr)_110px_120px_120px_120px] gap-3 bg-muted/60 px-3 py-2 text-xs font-semibold text-muted-foreground">
                    <span>#</span>
                    <span>Producto</span>
                    <span className="text-right">Unidades</span>
                    <span className="text-right">Monto</span>
                    <span className="text-right">Participación</span>
                    <span className="text-right">Prom./día</span>
                  </div>
                  <div className="divide-y">
                    {weeklyRanking.slice(0, 10).map((p, i) => {
                      const share = totalUnits > 0 ? (p.qty / totalUnits) * 100 : 0;
                      const dailyAverage = activeDays > 0 ? p.qty / activeDays : 0;
                      return (
                        <div
                          key={p.name}
                          className="grid grid-cols-[36px_minmax(0,1fr)_auto] md:grid-cols-[48px_minmax(0,1fr)_110px_120px_120px_120px] gap-3 items-center px-3 py-2.5 text-sm"
                        >
                          <span className="w-6 h-6 rounded-full bg-primary/10 text-primary text-xs flex items-center justify-center font-bold">
                            {i + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{p.name}</p>
                            <p className="md:hidden text-xs text-muted-foreground">
                              {formatCurrency(p.total)} · {share.toFixed(1)}% · Prom. {dailyAverage.toFixed(1)}/día
                            </p>
                          </div>
                          <span className="font-semibold text-right">{p.qty.toLocaleString('es-PE')} u</span>
                          <span className="hidden md:block text-right text-muted-foreground">{formatCurrency(p.total)}</span>
                          <span className="hidden md:block text-right font-medium">{share.toFixed(1)}%</span>
                          <span className="hidden md:block text-right text-muted-foreground">{dailyAverage.toFixed(1)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* 3. Month-to-month comparison */}
            <div className="rounded-xl border p-4">
              <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h4 className="text-sm font-semibold flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-primary" />
                    Ventas por Mes
                  </h4>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Comparativo mensual por fecha real de entrega (hora de Perú) · respeta los filtros de vendedor y producto
                  </p>
                </div>
                <div className="w-full md:w-40">
                  <Label className="text-xs">Año</Label>
                  <Select value={String(comparisonYear)} onValueChange={(value) => setComparisonYear(Number(value))}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Array.from({ length: currentLimaYear - Math.min(currentLimaYear - 4, firstHistoryYear ?? currentLimaYear, comparisonYear) + 1 }, (_, index) => currentLimaYear - index).map(year => (
                        <SelectItem key={year} value={String(year)}>{year}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {undatedCount !== null && undatedCount > 0 && (
                <p className="mb-3 text-xs text-amber-700 dark:text-amber-400">
                  Hay {undatedCount.toLocaleString('es-PE')} pedidos entregados sin fecha real de entrega en el historial de la empresa. No se asignan a un mes hasta verificar su fecha.
                </p>
              )}
              {monthlyLoading ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-7 h-7 animate-spin text-primary" />
                </div>
              ) : monthlyError ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-destructive">No se pudo verificar el historial completo. No se mostrarán totales parciales.</p>
                  <Button variant="outline" size="sm" onClick={() => setReloadVersion(v => v + 1)}>Reintentar</Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
                    <div className="rounded-lg bg-muted/40 p-3">
                      <p className="text-xs text-muted-foreground">Unidades {comparisonYear}</p>
                      <p className="text-lg font-bold">{yearTotals.units.toLocaleString('es-PE')}</p>
                    </div>
                    <div className="rounded-lg bg-muted/40 p-3">
                      <p className="text-xs text-muted-foreground">Ventas {comparisonYear}</p>
                      <p className="text-lg font-bold">{formatCurrency(yearTotals.amount)}</p>
                    </div>
                    <div className="rounded-lg bg-muted/40 p-3">
                      <p className="text-xs text-muted-foreground">Pedidos {comparisonYear}</p>
                      <p className="text-lg font-bold">{yearTotals.orders.toLocaleString('es-PE')}</p>
                    </div>
                    <div className="rounded-lg bg-muted/40 p-3">
                      <p className="text-xs text-muted-foreground">Mejor mes</p>
                      <p className="text-lg font-bold">{bestMonth?.monthFull || 'Sin ventas'}</p>
                      {bestMonth && (
                        <p className="text-xs text-muted-foreground">{formatCurrency(bestMonth.amount)}</p>
                      )}
                    </div>
                  </div>

                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={monthlyData}>
                        <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                        <XAxis dataKey="month" />
                        <YAxis yAxisId="left" />
                        <YAxis yAxisId="right" orientation="right" tickFormatter={(value) => `S/${value}`} />
                        <Tooltip
                          formatter={(value: any, name: string) =>
                            name === 'Monto (S/)'
                              ? formatCurrency(Number(value))
                              : `${Number(value).toLocaleString('es-PE')} u.`
                          }
                          labelFormatter={(label, payload) => payload?.[0]?.payload?.monthFull || label}
                        />
                        <Legend />
                        <Bar yAxisId="left" dataKey="units" name="Unidades" fill="#2563EB" radius={[5, 5, 0, 0]} />
                        <Bar yAxisId="right" dataKey="amount" name="Monto (S/)" fill="#22C55E" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="mt-3 overflow-x-auto rounded-lg border">
                    <table className="w-full min-w-[720px] text-sm">
                      <thead className="bg-muted/60 text-xs text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 text-left">Mes</th>
                          <th className="px-3 py-2 text-right">Pedidos</th>
                          <th className="px-3 py-2 text-right">Unidades</th>
                          <th className="px-3 py-2 text-right">Venta</th>
                          <th className="px-3 py-2 text-right">Ticket prom.</th>
                          <th className="px-3 py-2 text-right">Vs. mes anterior</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {monthlyData.map(month => (
                          <tr key={month.month} className={cn(bestMonth?.monthIndex === month.monthIndex && month.amount > 0 ? 'bg-primary/5' : '')}>
                            <td className="px-3 py-2 font-medium">
                              {month.monthFull}
                              {bestMonth?.monthIndex === month.monthIndex && month.amount > 0 && (
                                <span className="ml-2 text-[10px] font-bold text-primary">MEJOR MES</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">{month.orderCount}</td>
                            <td className="px-3 py-2 text-right">{month.units.toLocaleString('es-PE')}</td>
                            <td className="px-3 py-2 text-right font-medium">{formatCurrency(month.amount)}</td>
                            <td className="px-3 py-2 text-right">{formatCurrency(month.averageTicket)}</td>
                            <td className={cn(
                              'px-3 py-2 text-right font-medium',
                              month.variation !== null && month.variation > 0 && 'text-emerald-600',
                              month.variation !== null && month.variation < 0 && 'text-red-600',
                            )}>
                              {month.variation === null ? '—' : `${month.variation >= 0 ? '+' : ''}${month.variation.toFixed(1)}%`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* 4. Small automatic analysis */}
            <div className="rounded-xl border bg-primary/5 p-4">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                Análisis rápido
              </h4>
              {automaticAnalysis.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Aún no hay suficientes ventas para generar conclusiones.</p>
              ) : (
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {automaticAnalysis.map((insight, index) => (
                    <div key={index} className="flex gap-2 rounded-lg bg-background/80 p-3 text-sm">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                        {index + 1}
                      </span>
                      <p className="leading-relaxed">{insight}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
