import type { SupabaseClient } from "@supabase/supabase-js";
import { mensajeError } from "@/lib/sesion";
import { TOPES_DEFECTO, type Entrada, type Fila, type Solucion, type Topes } from "@/lib/resortes/motor";
import type { EmpresaPdf } from "@/lib/pdf/hoja-cliente";
import type { Contacto } from "@/lib/resortes/textos";
import type { Valores } from "@/lib/resortes/calculo";

/** Lo que se cargó en el formulario del Asistente (tal cual, para editar o duplicar). */
export type EntradaForm = { valores: Valores; stock: Fila | null };

/** Una fila de ventas.asistencias. */
export type Asistencia = {
  id_asistencia: string;
  numero: number;
  codigo: string;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  contacto: string | null;
  contacto_telefono: string | null;
  contacto_email: string | null;
  entrada: EntradaForm;
  datos: Entrada;
  opcion: Solucion;
  resultado: { lista?: Solucion[]; avisos?: string[] } & Record<string, unknown>;
  codigo_resorte: string | null;
  cantidad: number;
  id_cotizacion: string | null;
  id_usuario: string;
  usuario_nombre: string;
  es_prueba: boolean;
  activo: boolean;
  creado_en: string;
  actualizado_en: string;
};

export type EnvioAsistencia = { id_envio: string; canal: "mail" | "whatsapp"; destino: string | null; fecha: string; id_usuario: string | null };

export async function leerAsistencia(
  supabase: SupabaseClient,
  id: string
): Promise<{ a: Asistencia | null; error: string | null }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { a: null, error: "La asistencia no existe." };
  const { data, error } = await supabase
    .schema("ventas")
    .from("asistencias")
    .select("*")
    .eq("id_asistencia", id)
    .eq("activo", true)
    .maybeSingle();
  if (error) return { a: null, error: mensajeError(error) };
  return { a: (data as Asistencia | null) ?? null, error: data ? null : "La asistencia no existe." };
}

/** A nombre de quién sale el instructivo: el contacto o, si no hay, el cliente. */
export function paraQuien(a: Pick<Asistencia, "contacto" | "cliente_nombre">): string {
  return a.contacto?.trim() || a.cliente_nombre?.trim() || "";
}

type ConfigEmpresa = {
  empresa_direccion?: string | null;
  empresa_ciudad?: string | null;
  empresa_telefono?: string | null;
  empresa_whatsapp?: string | null;
  empresa_email?: string | null;
  empresa_web?: string | null;
  tope_vastago_8?: number | null;
  tope_vastago_10?: number | null;
  tope_vastago_12?: number | null;
};

/** Datos de la empresa para el pie de las hojas (de Configuración). */
export function empresaPdf(c: ConfigEmpresa | null): EmpresaPdf {
  return {
    direccion: c?.empresa_direccion ?? "",
    ciudad: c?.empresa_ciudad ?? "",
    telefono: c?.empresa_telefono ?? "",
    whatsapp: c?.empresa_whatsapp ?? "",
    email: c?.empresa_email ?? "",
    web: c?.empresa_web ?? "",
  };
}

export function contactoDe(c: ConfigEmpresa | null): Contacto {
  return { whatsapp: c?.empresa_whatsapp ?? "", email: c?.empresa_email ?? "", web: c?.empresa_web ?? "" };
}

export function topesDe(c: ConfigEmpresa | null): Topes {
  return {
    d8: Number(c?.tope_vastago_8) || TOPES_DEFECTO.d8,
    d10: Number(c?.tope_vastago_10) || TOPES_DEFECTO.d10,
    d12: Number(c?.tope_vastago_12) || TOPES_DEFECTO.d12,
  };
}

/**
 * Catálogo de resortes a gas (ventas.catalogo_resortes) en el formato del
 * motor. PostgREST devuelve de a 1000 filas: se pide por partes.
 */
export async function leerCatalogo(supabase: SupabaseClient): Promise<{ cat: Fila[]; error: string | null }> {
  const cat: Fila[] = [];
  for (let desde = 0; desde < 20000; desde += 1000) {
    const { data, error } = await supabase
      .schema("ventas")
      .rpc("catalogo_resortes")
      .range(desde, desde + 999);
    if (error) return { cat, error: mensajeError(error) };
    const filas = (data ?? []) as {
      codigo: string;
      descripcion: string;
      largo: number;
      carrera: number;
      fuerza: number;
      terminal_carter: string;
      terminal_vastago: string;
      k: number;
      vastago: number;
      k_calculada: number;
    }[];
    for (const r of filas) {
      cat.push([
        r.codigo,
        r.descripcion ?? "",
        Number(r.largo),
        Number(r.carrera),
        Number(r.fuerza),
        r.terminal_carter ?? "",
        r.terminal_vastago ?? "",
        Number(r.k),
        Number(r.vastago),
        Number(r.k_calculada),
      ]);
    }
    if (filas.length < 1000) break;
  }
  // Mismo orden que el catálogo de la prueba (orden de JavaScript, no el de
  // la base): con empates, el motor se queda con el primero.
  cat.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  return { cat, error: null };
}
