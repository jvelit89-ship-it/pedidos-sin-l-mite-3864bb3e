import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Package, ShoppingCart } from 'lucide-react';
import type { ClosingOrderSummary } from '@/lib/closingOrderSummary';

type ValueProps = {
  summary: ClosingOrderSummary;
  formatCurrency: (amount: number) => string;
};

export function ClosingOrderValues({ summary, formatCurrency }: ValueProps) {
  return (
    <Card>
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-sm font-medium">
            <ShoppingCart className="w-5 h-5 text-primary shrink-0" />
            Valor total de pedidos
          </span>
          <span className="text-xl font-bold tabular-nums text-primary">{formatCurrency(summary.totalValue)}</span>
        </div>
        <div className="space-y-2 text-sm border-t pt-3">
          <div className="flex justify-between items-center gap-2">
            <span>Valor de entregados</span>
            <span className="font-medium tabular-nums shrink-0">{formatCurrency(summary.deliveredValue)}</span>
          </div>
          <div className="flex justify-between items-center gap-2 text-amber-700 dark:text-amber-300">
            <div><p className="font-medium">Pendientes de entrega</p><p className="text-xs">{summary.pendingCount} pedidos</p></div>
            <span className="font-bold tabular-nums shrink-0">{formatCurrency(summary.pendingValue)}</span>
          </div>
          {summary.backorderCount > 0 && (
            <div className="flex justify-between items-center gap-2 text-xs text-muted-foreground pl-2">
              <span>Incluye {summary.backorderCount} pre-pedidos</span>
              <span className="tabular-nums shrink-0">{formatCurrency(summary.backorderValue)}</span>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Valor de pedidos, no de cobros. Excluye cancelados; los prepagos pueden estar ya pagados.
          Entregados por fecha de entrega; pendientes por fecha de registro (corte 22:30).
        </p>
      </CardContent>
    </Card>
  );
}

export function ClosingProductBreakdown({ summary }: { summary: ClosingOrderSummary }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Package className="w-4 h-4 shrink-0" />
          Productos del cierre
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {summary.products.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay productos registrados.</p>
        ) : summary.products.map(product => (
          <div key={product.name} className="rounded-lg border p-3 space-y-2">
            <p className="text-sm font-medium break-words">{product.name}</p>
            <div className="grid grid-cols-3 gap-1 text-center">
              <div className="rounded-md bg-muted/50 px-1 py-2">
                <p className="text-xs text-muted-foreground">Solicitados</p>
                <p className="font-semibold tabular-nums">{product.requested}</p>
              </div>
              <div className="rounded-md bg-green-50 dark:bg-green-900/20 px-1 py-2">
                <p className="text-xs text-green-700 dark:text-green-300">Entregados</p>
                <p className="font-semibold tabular-nums text-green-700 dark:text-green-300">{product.delivered}</p>
              </div>
              <div className="rounded-md bg-amber-50 dark:bg-amber-900/20 px-1 py-2">
                <p className="text-xs text-amber-700 dark:text-amber-300">Pendientes</p>
                <p className="font-semibold tabular-nums text-amber-700 dark:text-amber-300">{product.pending}</p>
              </div>
            </div>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Cantidades por producto en su unidad de venta (bolsas, botellas, bidones o paquetes). Incluye pre-pedidos, excluye cancelados.</p>
      </CardContent>
    </Card>
  );
}
