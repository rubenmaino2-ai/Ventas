import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizarDocumento, type DocumentoCotizacion } from "@/lib/cotizaciones";
import { mensajeError } from "@/lib/sesion";

/** Documento de la cotización (congelado si ya salió de Borrador). */
export async function leerDocumento(
  supabase: SupabaseClient,
  id: string
): Promise<{ doc: DocumentoCotizacion | null; error: string | null }> {
  const { data, error } = await supabase.schema("ventas").rpc("documento", { p_id: id });
  if (error) return { doc: null, error: mensajeError(error) };
  return { doc: normalizarDocumento(data as DocumentoCotizacion), error: null };
}

export type Configuracion = {
  validez_dias: number;
  plazo_entrega_dias: number;
  forma_pago: string;
  iva_pct: number;
  texto_precios: string;
  /** "Precios" para Monotributista / Consumidor Final / Exento. */
  texto_precios_con_iva: string;
  /** Precio que recibe el Dragon en el CSV: con IVA incluido (true) o sin IVA. */
  dragon_precio_con_iva_ri: boolean;
  dragon_precio_con_iva_otros: boolean;
  /** Listas del Dragon que vienen con IVA incluido (ej. FINAL). */
  listas_precio_con_iva: string[];
  banco: string;
  titular: string;
  cuenta: string;
  cbu: string;
  alias: string;
  empresa_direccion: string;
  empresa_ciudad: string;
  empresa_telefono: string;
  empresa_whatsapp: string;
  empresa_email: string;
  empresa_web: string;
  /** Asistente de resortes: tope de fuerza por vástago (N) y espacio muerto del tubo (mm). */
  tope_vastago_8: number;
  tope_vastago_10: number;
  tope_vastago_12: number;
  espacio_muerto_mm: number;
  /** Códigos del Dragon a cuyo nombre no se cotiza (ej. 9 = NV Resortes): se usa un prospecto. */
  clientes_no_cotizables: string[];
  /** Pedidos recibidos: largo máximo de la OBS que acepta el Dragon (null = sin límite conocido). */
  dragon_obs_max: number | null;
  actualizado_en: string;
};

export async function leerConfiguracion(supabase: SupabaseClient) {
  const { data, error } = await supabase.schema("ventas").from("configuracion").select("*").maybeSingle();
  return { config: (data as Configuracion | null) ?? null, error: error ? mensajeError(error) : null };
}

/** Textos de "Precios" según la condición de IVA. */
export function textosPrecios(config: Configuracion | null) {
  return {
    sinIva: config?.texto_precios || "Precios en pesos, más IVA.",
    conIva: config?.texto_precios_con_iva || "Precios en pesos, IVA incluido.",
  };
}
