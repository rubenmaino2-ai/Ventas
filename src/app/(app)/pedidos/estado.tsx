import { cn } from "@/lib/utils";

export const ESTADOS_PEDIDO: Record<string, string> = {
  recibiendo: "Recibiendo mail…",
  leyendo: "Leyendo…",
  error_lectura: "Error de lectura",
  para_controlar: "Para controlar",
  controlado: "Controlado",
  csv_generado: "CSV generado",
  ingresado: "Ingresado",
  descartado: "Descartado",
};

const COLOR_ESTADO: Record<string, string> = {
  recibiendo: "bg-hud-cyan/15 text-hud-cyan",
  leyendo: "bg-hud-cyan/15 text-hud-cyan",
  error_lectura: "bg-destructive/15 text-destructive",
  para_controlar: "bg-hud-warn/15 text-hud-warn",
  controlado: "bg-emerald-500/15 text-emerald-400",
  csv_generado: "bg-sky-500/15 text-sky-300",
  ingresado: "bg-emerald-500/25 text-emerald-300",
  descartado: "bg-white/10 text-muted-foreground",
};

export function EstadoPedido({ estado }: { estado: string }) {
  return (
    <span className={cn("whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-bold", COLOR_ESTADO[estado])}>
      {ESTADOS_PEDIDO[estado] ?? estado}
    </span>
  );
}

const COLOR_SEMAFORO: Record<string, string> = {
  verde: "bg-emerald-500",
  amarillo: "bg-amber-400",
  rojo: "bg-red-500",
};
const NOMBRE_SEMAFORO: Record<string, string> = { verde: "Verde", amarillo: "Amarillo (dudoso)", rojo: "Rojo (bloquea)" };

/** Punto de color del semáforo (verde / amarillo / rojo). */
export function Semaforo({ valor, className }: { valor: string | null; className?: string }) {
  if (!valor) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={cn("inline-block size-3 shrink-0 rounded-full shadow-[0_0_6px_currentColor]", COLOR_SEMAFORO[valor], className)}
      title={NOMBRE_SEMAFORO[valor]}
      aria-label={NOMBRE_SEMAFORO[valor]}
    />
  );
}
