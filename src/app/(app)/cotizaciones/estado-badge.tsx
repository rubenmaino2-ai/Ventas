import { cn } from "@/lib/utils";
import { estadoInfo } from "@/lib/cotizaciones";

export function EstadoBadge({ estado, className }: { estado: string; className?: string }) {
  const e = estadoInfo(estado);
  return (
    <span className={cn("inline-block rounded px-2 py-0.5 text-[11px] font-bold whitespace-nowrap", e.clase, className)}>
      {e.etiqueta}
    </span>
  );
}
