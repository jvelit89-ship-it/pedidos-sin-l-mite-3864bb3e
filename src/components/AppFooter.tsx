export function AppFooter({ restricted = false, collapsed = false }: { restricted?: boolean; collapsed?: boolean } = {}) {
  return (
    <footer className={`fixed left-0 right-0 z-40 bg-background/80 backdrop-blur-sm border-t border-border py-1 px-4 text-center pointer-events-none ${restricted ? `hidden md:block bottom-0 ${collapsed ? "md:left-16" : "md:left-64"}` : "bottom-0 md:left-64"}`}>
      <p className="text-[10px] text-muted-foreground">
        Version 1.31190126 - Creado por Juan Manuel Velit
      </p>
    </footer>
  );
}