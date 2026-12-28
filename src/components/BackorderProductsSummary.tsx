import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Droplets, Package, Snowflake } from 'lucide-react';
import { formatPendingQuantity, pendingUnitLabel, type PendingProductKind, type summarizeBackorderProducts } from '@/lib/backorderProducts';

type Props = {
  summary: ReturnType<typeof summarizeBackorderProducts>;
  selected: boolean;
  language: string;
};

export function BackorderProductsSummary({ summary, selected, language }: Props) {
  const es = language === 'es';
  const config = {
    ice: { label: es ? 'Hielo' : 'Ice', Icon: Snowflake, unit: es ? 'bolsas' : 'bags' },
    water: { label: es ? 'Agua' : 'Water', Icon: Droplets, unit: es ? 'unid. de venta' : 'selling units' },
    other: { label: es ? 'Otros productos' : 'Other products', Icon: Package, unit: es ? 'unidades' : 'units' },
  };
  const kinds: PendingProductKind[] = summary.groups.other.rows.length ? ['ice','water','other'] : ['ice','water'];

  return (
    <Card className="mt-4 border-primary/20">
      <CardContent className="p-3 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="flex items-center gap-2 font-semibold text-sm sm:text-base">
            <Package className="h-4 w-4 text-primary shrink-0" />
            {selected ? (es ? 'Productos en espera · selección' : 'Pending products · selection') : (es ? 'Productos en espera' : 'Pending products')}
          </h2>
          <Badge variant="secondary" className="tabular-nums shrink-0">
            {summary.orderCount} {es ? (summary.orderCount === 1 ? 'pre-pedido' : 'pre-pedidos') : (summary.orderCount === 1 ? 'backorder' : 'backorders')}
          </Badge>
        </div>
        <div role="status" aria-live="polite" className="grid grid-cols-2 gap-2">
          {kinds.map(kind => {
            const group = summary.groups[kind];
            const { label, Icon, unit } = config[kind];
            return (
              <div key={kind} className={`min-w-0 rounded-lg border border-primary/15 bg-primary/5 p-2.5 sm:p-3 ${kind === 'other' ? 'col-span-2' : ''}`}>
                <div className="flex items-center gap-1.5 text-sm font-medium text-primary">
                  <Icon className="h-4 w-4 shrink-0" /> {label}
                </div>
                <div className="flex flex-wrap items-baseline gap-x-1.5 mt-1">
                  <span className="text-2xl leading-none font-bold tabular-nums text-foreground">{formatPendingQuantity(group.total, language)}</span>
                  <span className="text-xs text-muted-foreground">{unit}</span>
                </div>
                {group.rows.length > 0 && (
                  <ul className="mt-2 pt-2 border-t border-primary/15 space-y-1.5">
                    {group.rows.map(row => (
                      <li key={row.key} title={row.name} className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs leading-tight">
                        <span className="min-w-0 break-words text-muted-foreground">{row.label}</span>
                        <span className="font-semibold tabular-nums text-foreground whitespace-nowrap">{formatPendingQuantity(row.quantity, language)} {pendingUnitLabel(row.unit, row.quantity, language)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
