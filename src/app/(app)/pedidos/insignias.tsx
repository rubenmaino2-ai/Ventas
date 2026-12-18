import { cn } from "@/lib/utils";
import { ESTADOS_PEDIDO, type EstadoPedido, type Motivo, type Semaforo } from "@/lib/pedidos/tipos";

const CLASE_ESTADO: Record<EstadoPedido, string> = {
  leyendo: "bg-hud-cyan-soft text-hud-cyan",
  error_lectura: "bg-hud-bad/15 text-hud-bad",
  para_controlar: "bg-hud-warn/15 text-hud-warn",
  controlado: "bg-hud-blue/15 text-hud-blue",
  csv_generado: "bg-hud-ok/15 text-hud-ok",
  ingresado: "bg-hud-ok/25 text-hud-ok",
  descartado: "bg-white/5 text-muted-foreground",
};

export function EstadoPedidoBadge({ estado, className }: { estado: EstadoPedido; className?: string }) {
  return (
    <span
      className={cn("inline-block rounded px-2 py-0.5 text-[11px] font-bold whitespace-nowrap", CLASE_ESTADO[estado], className)}
    >
      {ESTADOS_PEDIDO[estado] ?? estado}
    </span>
  );
}

const COLOR: Record<Semaforo, string> = {
  verde: "bg-hud-ok",
  amarillo: "bg-hud-warn",
  rojo: "bg-hud-bad",
};

/** Punto del semáforo (🟢 / 🟡 / 🔴). */
export function PuntoSemaforo({ semaforo, className }: { semaforo: Semaforo | null; className?: string }) {
  if (!semaforo) return <span className={cn("inline-block size-2.5 rounded-full bg-white/15", className)} />;
  return (
    <span
      title={semaforo === "verde" ? "Todo bien" : semaforo === "amarillo" ? "Para revisar" : "Hay que corregir"}
      className={cn("inline-block size-2.5 shrink-0 rounded-full", COLOR[semaforo], className)}
    />
  );
}

const CLASE_MOTIVO: Record<Motivo["nivel"], string> = {
  rojo: "text-hud-bad",
  amarillo: "text-hud-warn",
  info: "text-muted-foreground",
  aceptado: "text-muted-foreground line-through decoration-hud-ok/60",
};

/** Lista de motivos del semáforo. `onAceptar` muestra "Está bien" en los amarillos. */
export function ListaMotivos({
  motivos,
  onAceptar,
  onDesaceptar,
  className,
}: {
  motivos: Motivo[];
  onAceptar?: (codigo: string) => void;
  onDesaceptar?: (codigo: string) => void;
  className?: string;
}) {
  if (!motivos.length) return null;
  return (
    <ul className={cn("space-y-0.5 text-xs", className)}>
      {motivos.map((m, i) => (
        <li key={`${m.codigo}-${i}`} className="flex items-start gap-1.5">
          <span className={cn("mt-1 inline-block size-1.5 shrink-0 rounded-full", {
            "bg-hud-bad": m.nivel === "rojo",
            "bg-hud-warn": m.nivel === "amarillo",
            "bg-white/30": m.nivel === "info",
            "bg-hud-ok": m.nivel === "aceptado",
          })} />
          <span className={CLASE_MOTIVO[m.nivel]}>{m.texto}</span>
          {m.nivel === "amarillo" && onAceptar && (
            <button
              type="button"
              onClick={() => onAceptar(m.codigo)}
              className="ml-1 shrink-0 rounded border border-hud-ok/40 px-1.5 text-[11px] font-semibold text-hud-ok hover:bg-hud-ok/10"
            >
              Está bien
            </button>
          )}
          {m.nivel === "aceptado" && onDesaceptar && (
            <button
              type="button"
              onClick={() => onDesaceptar(m.codigo)}
              className="ml-1 shrink-0 text-[11px] text-muted-foreground underline hover:text-foreground"
            >
              deshacer
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
