"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { generarPdfCotizacion, nombreArchivoPdf } from "@/lib/pdf/cotizacion-pdf";
import { enviarEmail, plantillaCotizacion } from "@/lib/email";
import { armarPedidoDragon, pedidoDragonCsv } from "@/lib/dragon/pedido";
import { normalizarDocumento, type DocumentoCotizacion } from "@/lib/cotizaciones";
import { formatFechaISO, formatPesos } from "@/lib/formato";
import { linkWhatsapp } from "@/lib/whatsapp";
import { leerDocumento } from "./datos";

export type Resultado<T = undefined> = { ok: true; datos?: T; mensaje?: string } | { ok: false; error: string };

/** Lo que manda el formulario. Los números ya vienen leídos. */
export type CotizacionPayload = {
  id_cotizacion?: string | null;
  id_cliente: string;
  atencion: string;
  contacto_email: string;
  contacto_telefono: string;
  fecha: string;
  validez_dias: number;
  plazo_entrega_dias: number;
  fecha_entrega: string;
  forma_pago: string;
  texto_precios: string;
  observaciones: string;
  descuento_pct: number;
  iva_pct: number;
  condicion_iva: string;
  es_prueba?: boolean;
  renglones: {
    id_renglon?: string | null;
    a_desarrollar: boolean;
    id_producto: string | null;
    descripcion: string;
    cantidad: number | null;
    /** Sin IVA para Responsable Inscripto; con IVA incluido para el resto. */
    precio: number | null;
    id_producto_base?: string | null;
    carrera?: number | null;
    largo?: number | null;
    fuerza_n?: number | null;
    id_terminal_carter?: string | null;
    id_terminal_vastago?: string | null;
    observaciones_tecnicas?: string | null;
  }[];
};

function refrescar(id?: string) {
  revalidatePath("/cotizaciones");
  if (id) revalidatePath(`/cotizaciones/${id}`);
}

export async function guardarCotizacion(payload: CotizacionPayload): Promise<Resultado<{ id: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("guardar_cotizacion", { p: payload });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(data as string);
  return { ok: true, datos: { id: data as string } };
}

/** Manda el PDF por mail (Resend) y, si era Borrador, la pasa a Enviada. */
export async function enviarPorMail(id: string, destino: string): Promise<Resultado> {
  const para = destino.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return { ok: false, error: "Revisá la dirección de mail." };

  const supabase = await createClient();
  const { doc, error } = await leerDocumento(supabase, id);
  if (!doc) return { ok: false, error: error ?? "La cotización no existe." };
  if (!doc.renglones.length) return { ok: false, error: "La cotización no tiene renglones." };
  if (!["borrador", "enviada", "vencida", "aprobada", "esperando_alta"].includes(doc.estado)) {
    return { ok: false, error: "Esta cotización ya no se envía." };
  }

  const pdf = await generarPdfCotizacion(doc);
  const { html, text } = plantillaCotizacion({
    codigo: doc.codigo,
    atencion: doc.atencion,
    total: formatPesos(doc.totales.total),
    validaHasta: formatFechaISO(doc.valida_hasta),
    preparo: doc.preparo,
    empresa: doc.empresa,
  });
  const envio = await enviarEmail({
    to: para,
    subject: `Cotización ${doc.codigo} · NV Resortes`,
    html,
    text,
    replyTo: doc.empresa.email,
    adjuntos: [{ nombre: nombreArchivoPdf(doc), contenido: pdf }],
  });
  if (!envio.enviado) return { ok: false, error: envio.detalle ?? "No se pudo mandar el mail." };

  const { error: errEnvio } = await supabase
    .schema("ventas")
    .rpc("registrar_envio", { p_id: id, p_canal: "mail", p_destino: para });
  refrescar(id);
  if (errEnvio) return { ok: false, error: `El mail salió, pero no se pudo marcar como enviada: ${mensajeError(errEnvio)}` };
  return { ok: true, mensaje: `Mail enviado a ${para}.` };
}

/** "Marcar como enviada" (Borrador → Enviada, congela la copia). */
export async function registrarEnvio(id: string, canal: "whatsapp" | "manual", destino?: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("registrar_envio", { p_id: id, p_canal: canal, p_destino: destino ?? null });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

/**
 * Compartir por WhatsApp: registra el envío (Borrador → Enviada) y devuelve
 * el link wa.me con el texto corto. El PDF se adjunta a mano en WhatsApp.
 */
export async function prepararWhatsapp(id: string): Promise<Resultado<{ link: string }>> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("registrar_envio", { p_id: id, p_canal: "whatsapp", p_destino: null });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  const { doc, error: errDoc } = await leerDocumento(supabase, id);
  if (!doc) return { ok: false, error: errDoc ?? "La cotización no existe." };
  return { ok: true, datos: { link: linkWhatsapp(doc) } };
}

export async function cambiarEstado(
  id: string,
  estado: "aprobada" | "rechazada" | "enviada",
  motivo?: string
): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("cambiar_estado", { p_id: id, p_estado: estado, p_motivo: motivo ?? null });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

/**
 * "Generar pedido para Dragon": pasa a Pedido generado y devuelve el archivo
 * COT-xxxx.csv. El armado vive solo en src/lib/dragon/pedido.ts.
 */
export async function generarPedidoDragon(id: string): Promise<Resultado<{ nombre: string; contenido: string }>> {
  const supabase = await createClient();
  // Primero se valida que el pedido se pueda armar (ej. renglones sin código).
  const previo = await leerDocumento(supabase, id);
  if (!previo.doc) return { ok: false, error: previo.error ?? "La cotización no existe." };
  try {
    armarPedidoDragon(previo.doc);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  const { data, error } = await supabase.schema("ventas").rpc("marcar_pedido_generado", { p_id: id });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  const doc = normalizarDocumento(data as DocumentoCotizacion);
  return { ok: true, datos: { nombre: `${doc.codigo}.csv`, contenido: pedidoDragonCsv(armarPedidoDragon(doc)) } };
}

export async function marcarPrueba(id: string, valor: boolean): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("marcar_prueba", { p_id: id, p_valor: valor });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

export async function darDeBaja(id: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("dar_de_baja", { p_id: id });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

// ---------------------------------------------------------------------
// Alta de código de un renglón a desarrollar (muestra en Producción)
// ---------------------------------------------------------------------

/** Paso 1 de la firma: deja una autorización de un solo uso (2 minutos). */
export async function verificarFirmaVentas(idUsuario: string, pin: string): Promise<Resultado> {
  if (!/^\d{4}$/.test(pin)) return { ok: false, error: "El PIN son 4 números." };
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("verificar_firma", { p_id_usuario: idUsuario, p_pin: pin });
  if (error) return { ok: false, error: mensajeError(error) };
  const r = data as { ok?: boolean; error?: string } | null;
  if (!r?.ok) return { ok: false, error: r?.error ?? "PIN incorrecto" };
  return { ok: true };
}

/** "Solicitar alta de código": crea la muestra en Producción, firmada. */
export async function solicitarAltaCodigo(
  idCotizacion: string,
  idRenglon: string,
  aplicacion: string,
  idUsuario: string,
  pin: string
): Promise<Resultado<{ muestra: string }>> {
  const firma = await verificarFirmaVentas(idUsuario, pin);
  if (!firma.ok) return firma;
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("solicitar_alta_codigo", {
    p_id_renglon: idRenglon,
    p_aplicacion: aplicacion,
    p_firma_usuario: idUsuario,
    p_firma_pin: pin,
  });
  refrescar(idCotizacion);
  if (error) return { ok: false, error: mensajeError(error) };
  const r = data as { muestra?: string } | null;
  const codigo = r?.muestra ?? "la muestra";
  return { ok: true, datos: { muestra: codigo }, mensaje: `Se creó ${codigo} en Producción.` };
}

/** Código asignado a mano (desde el catálogo) a un renglón a desarrollar. */
export async function asignarCodigoRenglon(idCotizacion: string, idRenglon: string, idProducto: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("asignar_codigo_renglon", { p_id_renglon: idRenglon, p_id_producto: idProducto });
  refrescar(idCotizacion);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, mensaje: "Código asignado." };
}
