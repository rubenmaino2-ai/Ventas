import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Integración Producción + Gestión + Finanzas. Este archivo es IGUAL en los
 * tres repos (produccion, tareas-gerenciales y finanzas). Si cambiás uno,
 * copiá los otros dos. La lista del selector sale de public.apps
 * (leerSelectorApps); una app nueva es una fila, no código.
 */
export type AppNV = "produccion" | "gestion" | "finanzas";

export const URL_PRODUCCION =
  process.env.NEXT_PUBLIC_PRODUCCION_URL?.replace(/\/$/, "") || "https://produccion.resortesnv.com.ar";

export const URL_GESTION =
  (process.env.NEXT_PUBLIC_GESTION_URL || process.env.NEXT_PUBLIC_TAREAS_URL)?.replace(/\/$/, "") ||
  "https://gestion.resortesnv.com.ar";

export const URL_FINANZAS =
  process.env.NEXT_PUBLIC_FINANZAS_URL?.replace(/\/$/, "") || "https://finanzas.resortesnv.com.ar";

/**
 * Inicio de cada app. El selector ya NO usa esto (lee la url de public.apps);
 * queda para links fijos, como "Volver a Gestión" de /sin-acceso.
 */
export const INICIO_APP: Record<AppNV, string> = {
  produccion: `${URL_PRODUCCION}/`,
  gestion: `${URL_GESTION}/app/panel`,
  finanzas: `${URL_FINANZAS}/`,
};

/** Lo que devuelve public.contadores_apps() (solo lo propio de quien mira). */
export type ContadoresApps = {
  tareas_pendientes: number;
  tareas_vencidas: number;
  acceso_produccion: boolean;
  muestras_atrasadas: number | null;
  /** Fila activa en finanzas.accesos. (Quién ve cada app ya lo decide apps_visibles().) */
  acceso_finanzas?: boolean;
};

/** Contadores del selector de app. Si falla, el selector sale sin números. */
export async function leerContadoresApps(supabase: SupabaseClient): Promise<ContadoresApps | null> {
  const { data, error } = await supabase.rpc("contadores_apps");
  if (error) {
    console.error("[apps] contadores_apps:", error.message);
    return null;
  }
  return ((data ?? []) as ContadoresApps[])[0] ?? null;
}

/**
 * Una app del selector, tal como la devuelve public.apps_visibles(): solo las
 * activas que puede ver quien mira, ya ordenadas. La lista vive en la tabla
 * public.apps (se edita por SQL); el código no la tiene escrita.
 */
export type AppVisible = {
  codigo: string;
  nombre: string;
  url: string;
  icono: string | null;
  orden: number;
};

/** Apps que puede ver quien mira. Si falla, null: el selector muestra solo la app actual. */
export async function leerAppsVisibles(supabase: SupabaseClient): Promise<AppVisible[] | null> {
  const { data, error } = await supabase.rpc("apps_visibles");
  if (error) {
    console.error("[apps] apps_visibles:", error.message);
    return null;
  }
  return (data ?? []) as AppVisible[];
}

/** Todo lo que necesita el selector: la lista de apps y los contadores. */
export type DatosSelector = {
  apps: AppVisible[] | null;
  contadores: ContadoresApps | null;
};

/** Lee lista y contadores en paralelo. Nunca corta con error. */
export async function leerSelectorApps(supabase: SupabaseClient): Promise<DatosSelector> {
  const [apps, contadores] = await Promise.all([leerAppsVisibles(supabase), leerContadoresApps(supabase)]);
  return { apps, contadores };
}

/** Ficha del cliente en Gestión, por id (public.clientes.id_cliente). */
export function urlClienteGestion(idCliente: string) {
  return `${URL_GESTION}/app/clientes/${idCliente}`;
}

/** Ficha del cliente en Gestión, por código del Dragonfish (codigo_gestion). */
export function urlClienteGestionPorCodigo(codigo: string) {
  return `${URL_GESTION}/app/clientes/codigo/${encodeURIComponent(codigo.trim())}`;
}
