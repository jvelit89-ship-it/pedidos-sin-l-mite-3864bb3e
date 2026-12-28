import { CalendarDays, AlertCircle, CalendarClock } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDeliveryDay, nextDeliveryDay, type DeliveryDayFilter, type getDeliveryDayCounts } from '@/lib/orderDeliveryDays';

interface Props {
  value: DeliveryDayFilter;
  today: string;
  counts: ReturnType<typeof getDeliveryDayCounts>;
  visibleCount: number;
  language: string;
  onChange: (value: DeliveryDayFilter) => void;
}

export function DeliveryDaySelector({ value, today, counts, visibleCount, language, onChange }: Props) {
  const spanish = language === 'es';
  const tomorrow = nextDeliveryDay(today);
  const days = Array.from(new Set([
    today, tomorrow, ...counts.byDate.keys(),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(value) ? [value] : []),
  ])).sort();
  const dayLabel = (day: string) => {
    const label = formatDeliveryDay(day, language, true);
    return day === today ? (spanish ? 'Hoy · ' : 'Today · ') + label
      : day === tomorrow ? (spanish ? 'Mañana · ' : 'Tomorrow · ') + label
      : label;
  };
  const quickButtons = [
    { key: today, label: spanish ? 'Hoy' : 'Today', count: counts.byDate.get(today) ?? 0 },
    { key: tomorrow, label: spanish ? 'Mañana' : 'Tomorrow', count: counts.byDate.get(tomorrow) ?? 0 },
    { key: 'overdue', label: spanish ? 'Atrasados' : 'Overdue', count: counts.overdue },
    { key: 'unscheduled', label: spanish ? 'Sin fecha' : 'No date', count: counts.unscheduled },
  ];
  return (
    <Card className="mt-4">
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <CalendarDays className="w-4 h-4 text-primary shrink-0" />
            {spanish ? 'Fecha solicitada de entrega' : 'Requested delivery date'}
          </h2>
          <span className="text-xs font-medium text-muted-foreground tabular-nums" aria-live="polite">
            {visibleCount} / {counts.total} {spanish ? 'pedidos' : 'orders'}
          </span>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:flex-wrap">
          <div className="flex flex-wrap gap-2">
            {quickButtons.map(button => (
              <Button key={button.key} size="sm" type="button" variant={value === button.key ? 'default' : 'outline'}
                aria-pressed={value === button.key}
                onClick={() => onChange(button.key)}
                className={`gap-1.5 ${value !== button.key && button.key === 'overdue' && button.count > 0 ? 'border-amber-300 text-amber-700 dark:text-amber-300' : ''}`}>
                {button.key === 'overdue' && <AlertCircle className="w-3.5 h-3.5" />}
                {button.label} <span className="tabular-nums">({button.count})</span>
              </Button>
            ))}
          </div>
          <Select value={value} onValueChange={onChange}>
            <SelectTrigger className="w-full sm:w-auto sm:min-w-[225px] sm:max-w-[340px] text-left" aria-label={spanish ? 'Elegir fecha de entrega' : 'Choose delivery date'}>
              <CalendarClock className="w-4 h-4 mr-2 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{spanish ? 'Todas las fechas' : 'All dates'} ({counts.total})</SelectItem>
              <SelectItem value="overdue">{spanish ? 'Atrasados' : 'Overdue'} ({counts.overdue})</SelectItem>
              <SelectItem value="unscheduled">{spanish ? 'Sin fecha' : 'No date'} ({counts.unscheduled})</SelectItem>
              {days.map(day => (
                <SelectItem key={day} value={day} className="capitalize">
                  {dayLabel(day)} ({counts.byDate.get(day) ?? 0})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>
  );
}
