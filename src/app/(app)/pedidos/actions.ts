"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { hoyAAAAMMDD, pedidoDragonCsv } from "@/lib/dragon/pedido";
import { armarArchivosPedido, type PedidoCsv } from "@/lib/pedidos/csv";

/**
 * Pedidos recibidos. Toda escritura va por funciones de la base
 * (ventas.*_pedido_recibido): acá solo se llaman y se traducen los errores.
 */

export type Resultado<T = undefined> = { ok: true; datos?: T } | { ok: false; error: string };

const BUCKET = "pedidos-recibidos";

export type ArchivoACargar = {
  nombre: string;
  tipo: string;
  clase: "chat" | "pdf" | "imagen" | "planilla" | "texto" | "otro";
  tamano: number;
  lectura: boolean; // el navegador sube además una copia JPG para leer (HEIC o foto pesada)
};

export type Subida = { orden: number; path: string; token: string; pathLectura: string | null; tokenLectura: string | null };

/**
 * Alta del pedido (queda "Leyendo…") y permisos de subida firmados: el
 * navegador sube los archivos directo a Storage (Vercel no acepta pedidos
 * de más de 4,5 MB).
 */
export async function crearPedido(datos: {
  archivos: ArchivoACargar[];
  texto: string;
}): Promise<Resultado<{ id: string; codigo: string; subidas: Subida[] }>> {
  const supabase = await createClient();
  const admin = createAdminClient();
  if (datos.archivos.length > 0 && !admin) {
    return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor para subir archivos." };
  }
  const { data, error } = await supabase.schema("ventas").rpc("crear_pedido_recibido", {
    p: { archivos: datos.archivos, texto_pegado: datos.texto, origen: "pagina" },
  });
  if (error) return { ok: false, error: mensajeError(error) };
  const r = data as { id: string; codigo: string; archivos: { orden: number; storage_path: string; storage_path_lectura: string | null }[] };

  const subidas: Subida[] = [];
  for (const a of r.archivos) {
    const firmada = await admin!.storage.from(BUCKET).createSignedUploadUrl(a.storage_path);
    if (firmada.error) return { ok: false, error: `No se pudo preparar la subida: ${firmada.error.message}` };
    let pathLectura: string | null = null;
    let tokenLectura: string | null = null;
    if (a.storage_path_lectura) {
      const copia = await admin!.storage.from(BUCKET).createSignedUploadUrl(a.storage_path_lectura);
      if (!copia.error) {
        pathLectura = a.storage_path_lectura;
        tokenLectura = copia.data.token;
      }
    }
    subidas.push({ orden: a.orden, path: a.storage_path, token: firmada.data.token, pathLectura, tokenLectura });
  }
  revalidatePath("/pedidos");
  return { ok: true, datos: { id: r.id, codigo: r.codigo, subidas } };
}

async function llamar(funcion: string, args: Record<string, unknown>, id?: string): Promise<Resultado<unknown>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc(funcion, args);
  if (error) return { ok: false, error: mensajeError(error) };
  revalidatePath("/pedidos");
  if (id) revalidatePath(`/pedidos/${id}`);
  return { ok: true, datos: data };
}

/** Encabezado: cliente (confirmarlo), reparto, entrega, descuento, OC, observación… */
export async function guardarPedido(id: string, cambios: Record<string, unknown>) {
  return llamar("guardar_pedido_recibido", { p_id: id, p: cambios }, id);
}

/** Renglón nuevo (sin id_renglon) o cambio de uno existente. */
export async function guardarRenglon(id: string, cambios: Record<string, unknown>) {
  return llamar("guardar_renglon_recibido", { p_id: id, p: cambios }, id);
}

export async function quitarRenglon(id: string, idRenglon: string) {
  return llamar("baja_renglon_recibido", { p_id_renglon: idRenglon }, id);
}

export async function aceptarRenglon(id: string, idRenglon: string, aceptar: boolean) {
  return llamar("aceptar_renglon_recibido", { p_id_renglon: idRenglon, p_aceptar: aceptar }, id);
}

/** "Guardar código del cliente": tabla (su código → NV) o regla de prefijo (TA + código NV). */
export async function guardarEquivalencia(id: string, idRenglon: string, tipo: "codigo" | "prefijo", prefijo?: string) {
  return llamar("guardar_equivalencia_renglon", { p_id_renglon: idRenglon, p_tipo: tipo, p_prefijo: prefijo ?? null }, id);
}

export async function guardarRepartoCliente(id: string, idCliente: string, reparto: string) {
  return llamar("guardar_reparto_cliente", { p_id_cliente: idCliente, p_reparto: reparto }, id);
}

export async function controlarPedido(id: string) {
  return llamar("controlar_pedido_recibido", { p_id: id }, id);
}

export async function descartarPedido(id: string, motivo: string) {
  return llamar("descartar_pedido_recibido", { p_id: id, p_motivo: motivo }, id);
}

export async function recuperarPedido(id: string) {
  return llamar("recuperar_pedido_recibido", { p_id: id }, id);
}

export async function volverALeer(id: string) {
  return llamar("volver_a_leer_pedido", { p_id: id }, id);
}

export async function cargarAMano(id: string) {
  return llamar("cargar_pedido_a_mano", { p_id: id }, id);
}

/**
 * CSV para el Dragon (solo con el pedido Controlado). Un archivo por base
 * (PED-0012-NV.csv / PED-0012-PRUEBA.csv). Lo escribe `pedidoDragonCsv`, el
 * mismo del cotizador. Pasa el pedido a "CSV generado" (se puede volver a bajar).
 */
export async function generarCsv(
  id: string
): Promise<Resultado<{ archivos: { nombre: string; contenido: string }[]; observacion: string; cortada: boolean }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("pedido_recibido", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  const p = data as {
    codigo: string;
    estado: string;
    cliente_codigo: string | null;
    oc_numero: string | null;
    fecha_entrega: string | null;
    urgente: boolean;
    transporte: string | null;
    observacion: string | null;
    descuento_pct: number | null;
    obs_max: number | null;
    renglones: {
      orden: number;
      codigo_nv: string | null;
      articulo_dragon: string | null;
      cantidad_nv: number | null;
      cantidad_prueba: number | null;
      precio: number | null;
      observacion: string | null;
      observacion_auto: string | null;
    }[];
  };
  if (!["controlado", "csv_generado", "ingresado"].includes(p.estado)) {
    return { ok: false, error: "El CSV se genera recién con el pedido Controlado." };
  }
  const pedido: PedidoCsv = {
    codigo: p.codigo,
    cliente_codigo: p.cliente_codigo,
    oc_numero: p.oc_numero,
    fecha_entrega: p.fecha_entrega,
    urgente: p.urgente,
    transporte: p.transporte,
    observacion: p.observacion,
    descuento_pct: Number(p.descuento_pct ?? 0),
    renglones: p.renglones.map((r) => ({
      orden: r.orden,
      codigo: r.articulo_dragon ?? r.codigo_nv,
      cantidad_nv: r.cantidad_nv == null ? null : Number(r.cantidad_nv),
      cantidad_prueba: r.cantidad_prueba == null ? null : Number(r.cantidad_prueba),
      precio: r.precio == null ? null : Number(r.precio),
      observacion: r.observacion,
      observacion_auto: r.observacion_auto,
    })),
  };
  let armado;
  try {
    armado = armarArchivosPedido(pedido, hoyAAAAMMDD(), p.obs_max);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo armar el CSV." };
  }
  const marcado = await llamar("marcar_csv_pedido_recibido", { p_id: id }, id);
  if (!marcado.ok) return marcado;
  return {
    ok: true,
    datos: {
      archivos: armado.archivos.map((a) => ({ nombre: a.nombre, contenido: pedidoDragonCsv(a.lineas) })),
      observacion: armado.observacion,
      cortada: armado.cortada,
    },
  };
}
