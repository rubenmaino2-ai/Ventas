import type { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { hoyAAAAMMDD } from "@/lib/dragon/pedido";
import { armarArchivosPedido, type PedidoCsv } from "@/lib/pedidos/csv";

type ResultadoArmado<T> = { ok: true; datos: T } | { ok: false; error: string };

type ClienteSupabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Lee un pedido recibido y arma sus líneas para el Dragon (sin marcar nada).
 * Lo usan el CSV suelto de un pedido y el archivo único de "Para el Dragon".
 */
export async function armarPedidoRecibido(
  supabase: ClienteSupabase,
  id: string
): Promise<ResultadoArmado<ReturnType<typeof armarArchivosPedido> & { codigo: string }>> {
  const { data, error } = await supabase.schema("ventas").rpc("pedido_recibido", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  const p = data as {
    codigo: string;
    estado: string;
    cliente_codigo: string | null;
    cliente_razon_social: string | null;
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
    return { ok: false, error: `${p.codigo}: el CSV se genera recién con el pedido Controlado.` };
  }
  const pedido: PedidoCsv = {
    codigo: p.codigo,
    cliente_codigo: p.cliente_codigo,
    cliente_razon_social: p.cliente_razon_social,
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
  try {
    return { ok: true, datos: { ...armarArchivosPedido(pedido, hoyAAAAMMDD(), p.obs_max), codigo: p.codigo } };
  } catch (e) {
    return { ok: false, error: `${p.codigo}: ${e instanceof Error ? e.message : "no se pudo armar el CSV."}` };
  }
}
