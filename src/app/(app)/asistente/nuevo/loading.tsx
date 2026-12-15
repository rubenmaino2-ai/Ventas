import { Loader2 } from "lucide-react";

/** Se ve apenas se toca "Nueva asistencia", mientras llega el catálogo. */
export default function Cargando() {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-muted-foreground" role="status">
      <Loader2 className="size-8 animate-spin text-hud-cyan" />
      <p className="text-lg">Cargando el catálogo…</p>
    </div>
  );
}
