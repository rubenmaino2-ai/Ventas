import {
  Briefcase,
  Calculator,
  ChartColumn,
  Factory,
  Landmark,
  LayoutGrid,
  ListChecks,
  Package,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AppVisible, ContadoresApps, DatosSelector } from "@/lib/apps";

/**
 * Selector de apps de NV Resortes, arriba del menú lateral (y dentro del
 * menú en el celular). IGUAL en los tres repos (produccion,
 * tareas-gerenciales, finanzas): si cambiás uno, copiá los otros dos. Lo
 * único propio de cada app es cómo se lo llama: <SelectorApps actual="…">.
 *
 * La lista NO está escrita acá: sale de public.apps por apps_visibles()
 * (activas y con acceso, ya ordenadas), que el layout lee en cada página con
 * leerSelectorApps(). Sumar una app o cambiarle nombre, orden, url o ícono =
 * editar la tabla, sin desplegar.
 * Si la lectura falla (o la app actual no viene en la lista), igual se
 * muestra la app actual, marcada: el selector nunca rompe la app.
 * Los links son de página completa (<a>, no <Link>): llevan a otra app, que
 * comparte la sesión por la cookie del dominio común.
 */

/** public.apps.icono → ícono. Uno desconocido o vacío sale genérico. */
const ICONOS: Record<string, LucideIcon> = {
  factory: Factory,
  "list-checks": ListChecks,
  landmark: Landmark,
  "shopping-cart": ShoppingCart,
  briefcase: Briefcase,
  calculator: Calculator,
  "chart-column": ChartColumn,
  package: Package,
  truck: Truck,
  users: Users,
  wallet: Wallet,
};

/** Solo para el respaldo cuando no se pudo leer la tabla. */
const NOMBRE_RESPALDO: Record<string, string> = {
  produccion: "Producción",
  gestion: "Gestión",
  finanzas: "Finanzas",
  ventas: "Ventas",
};

type Insignia = { valor: number; titulo: string; alerta: boolean };

/** Números chicos al lado de cada app (contadores_apps), por código. */
function insigniasDe(codigo: string, c: ContadoresApps | null): Insignia[] {
  if (!c) return [];
  const lista: Insignia[] = [];
  if (codigo === "produccion" && c.muestras_atrasadas) {
    lista.push({
      valor: c.muestras_atrasadas,
      titulo: `Muestras a tu cargo atrasadas: ${c.muestras_atrasadas}`,
      alerta: true,
    });
  }
  if (codigo === "gestion") {
    if (c.tareas_pendientes) {
      lista.push({
        valor: c.tareas_pendientes,
        titulo: `Tus tareas pendientes: ${c.tareas_pendientes}`,
        alerta: false,
      });
    }
    if (c.tareas_vencidas) {
      lista.push({ valor: c.tareas_vencidas, titulo: `Vencidas: ${c.tareas_vencidas}`, alerta: true });
    }
  }
  return lista;
}

export function SelectorApps({
  actual,
  datos,
}: {
  /** Código de esta app en public.apps (produccion, gestion, finanzas…). */
  actual: string;
  datos: DatosSelector | null;
}) {
  const leidas = datos?.apps ?? [];
  const apps: AppVisible[] = leidas.some((a) => a.codigo === actual)
    ? leidas
    : [
        { codigo: actual, nombre: NOMBRE_RESPALDO[actual] ?? actual, url: "", icono: null, orden: 0 },
        ...leidas,
      ];

  return (
    <div
      role="tablist"
      aria-label="Aplicaciones de NV Resortes"
      className="flex flex-col gap-1 rounded-[4px] border border-hud-line bg-black/20 p-1"
    >
      {apps.map(({ codigo, nombre, url, icono }) => {
        const activa = codigo === actual;
        const Icon = (icono && ICONOS[icono]) || LayoutGrid;
        return (
          <a
            key={codigo}
            href={activa ? undefined : url}
            role="tab"
            aria-selected={activa}
            aria-current={activa ? "page" : undefined}
            className={cn(
              "flex min-w-0 items-center gap-2 rounded-[3px] px-2.5 py-2 text-[13px] font-bold transition-colors",
              activa
                ? "cursor-default bg-hud-cyan-soft text-hud-cyan shadow-[inset_0_0_0_1px_var(--hud-line-strong)]"
                : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
            )}
          >
            <Icon className="size-4 shrink-0" />
            <span className="flex-1">{nombre}</span>
            {insigniasDe(codigo, datos?.contadores ?? null).map((b) => (
              <span
                key={b.titulo}
                title={b.titulo}
                className={cn(
                  "rounded px-1.5 text-[11px] font-bold leading-5",
                  b.alerta ? "bg-destructive text-white" : "bg-white/10 text-foreground"
                )}
              >
                {b.valor}
              </span>
            ))}
          </a>
        );
      })}
    </div>
  );
}
