import type { SupabaseClient } from "@supabase/supabase-js";
import type { DatosFicha, PieFicha } from "@/lib/ficha/dibujo";
import { PIE_DEFECTO } from "@/lib/ficha/dibujo";
import { TOPES_FICHA_DEFECTO, type TopesFicha } from "@/lib/ficha/calculo";
import { motivoBloqueo, type MedidasFicha } from "@/lib/ficha/validar";

/**
 * Fichas de producto (FIC-0001…). Ver src/lib/ficha para el dibujo y el
 * cálculo; acá, lo que usan las pantallas, el PDF y los envíos.
 */

/** Lo que devuelve ventas.datos_ficha (un código del catálogo). */
export type FilaCatalogo = {
  id_producto: string;
  codigo_nv: string;
  descripcion: string;
  largo: number | null;
  carrera: number | null;
  carter: number | null;
  fuerza: number | null;
  terminal_carter: string | null;
  terminal_vastago: string | null;
  terminal_carter_desc: string | null;
  terminal_vastago_desc: string | null;
  d_cuerpo: number | null;
  d_vastago: number | null;
};

/** Datos guardados en ventas.fichas.datos (o en la ficha de un renglón). */
export type DatosGuardados = Partial<Omit<DatosFicha, "tc" | "tv">> & {
  tc?: string | null;
  tv?: string | null;
  tcDesc?: string | null;
  tvDesc?: string | null;
};

/** Una fila de ventas.fichas. */
export type Ficha = {
  id_ficha: string;
  numero: number;
  codigo: string;
  a_desarrollar: boolean;
  id_producto: string | null;
  codigo_nv: string | null;
  id_producto_base: string | null;
  codigo_base: string | null;
  mostrar_descripcion: boolean;
  datos: DatosGuardados;
  avisos: string[];
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  contacto: string | null;
  contacto_telefono: string | null;
  contacto_email: string | null;
  id_cotizacion: string | null;
  usuario_nombre: string;
  es_prueba: boolean;
  creado_en: string;
};

export type EnvioFicha = { id_envio: string; canal: "mail" | "whatsapp"; destino: string | null; fecha: string; id_usuario: string | null };

const n = (x: unknown) => (x === null || x === undefined || x === "" ? null : Number(x));

export function medidasDe(d: DatosGuardados | FilaCatalogo): MedidasFicha {
  if ("codigo_nv" in d) {
    return {
      largo: n(d.largo),
      carrera: n(d.carrera),
      carter: n(d.carter),
      fuerza: n(d.fuerza),
      dCuerpo: n(d.d_cuerpo),
      dVastago: n(d.d_vastago),
      tc: d.terminal_carter,
      tv: d.terminal_vastago,
    };
  }
  return {
    largo: n(d.largo),
    carrera: n(d.carrera),
    carter: n(d.carter),
    fuerza: n(d.fuerza),
    dCuerpo: n(d.dCuerpo),
    dVastago: n(d.dVastago),
    tc: d.tc ?? null,
    tv: d.tv ?? null,
  };
}

/**
 * Datos para dibujar, o el motivo por el que no se puede. `descripcion`:
 * solo si se pidió mostrarla (suele nombrar a otro cliente o máquina).
 */
export function datosParaDibujo(
  d: DatosGuardados | FilaCatalogo,
  opciones: { mostrarDescripcion?: boolean; aDesarrollar?: boolean; codigo?: string; descripcion?: string | null } = {}
): { datos: DatosFicha | null; motivo: string | null } {
  const m = medidasDe(d);
  const motivo = motivoBloqueo(m);
  if (motivo) return { datos: null, motivo };
  const aDesarrollar = opciones.aDesarrollar ?? ("aDesarrollar" in d ? !!d.aDesarrollar : false);
  const codigo = opciones.codigo ?? ("codigo_nv" in d ? d.codigo_nv : String(d.codigo ?? "")) ?? "";
  const descripcion = opciones.descripcion !== undefined ? opciones.descripcion : opciones.mostrarDescripcion ? (d.descripcion ?? "") : "";
  return {
    datos: {
      codigo: aDesarrollar ? "A DESARROLLAR" : codigo,
      descripcion,
      largo: m.largo!,
      carrera: m.carrera!,
      carter: m.carter!,
      fuerza: m.fuerza!,
      dCuerpo: m.dCuerpo!,
      dVastago: m.dVastago!,
      tc: m.tc!,
      tv: m.tv!,
      aDesarrollar,
    },
    motivo: null,
  };
}

/** Lo que se dibuja de una ficha guardada. */
export function dibujoDeFicha(f: Pick<Ficha, "a_desarrollar" | "datos" | "mostrar_descripcion" | "codigo" | "codigo_base">) {
  return datosParaDibujo(f.datos, {
    aDesarrollar: f.a_desarrollar,
    descripcion: f.a_desarrollar
      ? [f.codigo, f.codigo_base ? `Basado en ${f.codigo_base}` : ""].filter(Boolean).join(" · ")
      : f.mostrar_descripcion
        ? (f.datos.descripcion ?? "")
        : "",
  });
}

type ConfigFicha = {
  empresa_telefono?: string | null;
  empresa_web?: string | null;
  tope_vastago_8?: number | null;
  tope_vastago_10?: number | null;
  tope_vastago_12?: number | null;
};

/** Teléfono y web del pie, de Configuración. */
export function pieDe(c: ConfigFicha | null): PieFicha {
  return {
    telefono: c?.empresa_telefono?.trim() || PIE_DEFECTO.telefono,
    web: (c?.empresa_web?.trim() || PIE_DEFECTO.web).replace(/^https?:\/\//, "").replace(/\/$/, ""),
  };
}

/** Topes de fuerza por vástago, de Configuración. */
export function topesFichaDe(c: ConfigFicha | null): TopesFicha {
  return {
    d8: Number(c?.tope_vastago_8) || TOPES_FICHA_DEFECTO.d8,
    d10: Number(c?.tope_vastago_10) || TOPES_FICHA_DEFECTO.d10,
    d12: Number(c?.tope_vastago_12) || TOPES_FICHA_DEFECTO.d12,
  };
}

export async function leerFicha(supabase: SupabaseClient, id: string): Promise<{ f: Ficha | null; error: string | null }> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { f: null, error: "La ficha no existe." };
  const { data, error } = await supabase.schema("ventas").from("fichas").select("*").eq("id_ficha", id).eq("activo", true).maybeSingle();
  if (error) return { f: null, error: error.message };
  return { f: (data as Ficha | null) ?? null, error: data ? null : "La ficha no existe." };
}

/** Datos del catálogo para la ficha de uno o varios productos. */
export async function leerDatosCatalogo(supabase: SupabaseClient, ids: string[]): Promise<Map<string, FilaCatalogo>> {
  const validos = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))];
  if (!validos.length) return new Map();
  const { data } = await supabase.schema("ventas").rpc("datos_ficha", { p_ids: validos });
  return new Map(((data ?? []) as FilaCatalogo[]).map((r) => [r.id_producto, r]));
}

/** A nombre de quién sale: el contacto o, si no hay, el cliente. */
export function paraQuienFicha(f: Pick<Ficha, "contacto" | "cliente_nombre">): string {
  return f.contacto?.trim() || f.cliente_nombre?.trim() || "";
}

/** Ficha-20017-NV-Resortes.pdf, o FIC-0001-Ficha-NV-Resortes.pdf si es a desarrollar. */
export function nombreArchivoFicha(f: Pick<Ficha, "a_desarrollar" | "codigo" | "codigo_nv">) {
  return f.a_desarrollar ? `${f.codigo}-Ficha-NV-Resortes.pdf` : `Ficha-${f.codigo_nv}-NV-Resortes.pdf`;
}

/** Texto de WhatsApp. Compartiendo el archivo, sin la línea del link. */
export function mensajeFicha(nombre: string, f: { aDesarrollar: boolean; codigo: string | null }, link?: string | null): string {
  const saludo = nombre.trim() ? `Hola ${nombre.trim()}` : "Hola";
  const que = f.aDesarrollar
    ? "la ficha del resorte a gas a desarrollar, con las medidas propuestas. Confirmanos si están bien antes de avanzar."
    : `la ficha del resorte a gas NV ${f.codigo}, con sus medidas y terminales.`;
  return [`${saludo}, ¿cómo estás? Te enviamos ${que}`, link ? `Podés verla y descargarla acá: ${link}` : null, "Cualquier duda, escribinos. ¡Muchas gracias!"]
    .filter(Boolean)
    .join("\n");
}

type RenglonConFicha = {
  a_desarrollar: boolean;
  codigo_nv: string | null;
  adjuntar_ficha?: boolean | null;
  ficha?: DatosGuardados | null;
};

/**
 * Fichas que van al final del PDF de una cotización: los renglones con
 * "Adjuntar ficha", en su orden. Un código del catálogo repetido va una sola
 * vez; cada renglón a desarrollar lleva la suya. Lo que no se puede dibujar
 * no sale (la pantalla no deja marcarlo).
 */
export function fichasDeCotizacion(doc: { renglones: RenglonConFicha[] }): DatosFicha[] {
  const vistos = new Set<string>();
  const fichas: DatosFicha[] = [];
  for (const r of doc.renglones ?? []) {
    if (!r.adjuntar_ficha || !r.ficha) continue;
    if (!r.a_desarrollar) {
      if (!r.codigo_nv || vistos.has(r.codigo_nv)) continue;
      vistos.add(r.codigo_nv);
    }
    const { datos } = datosParaDibujo(r.ficha, {
      aDesarrollar: r.a_desarrollar,
      codigo: r.a_desarrollar ? "A DESARROLLAR" : (r.codigo_nv ?? ""),
      descripcion: r.a_desarrollar ? (r.ficha.descripcion ?? "") : "",
    });
    if (datos) fichas.push(datos);
  }
  return fichas;
}
