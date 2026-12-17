"use server";

import { revalidatePath } from "next/cache";
import { origenApp } from "@/lib/origen";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { generarPdfCotizacion, nombreArchivoPdf } from "@/lib/pdf/cotizacion-pdf";
import { enviarEmail, plantillaCotizacion } from "@/lib/email";
import { armarPedidoDragon, pedidoDragonCsv } from "@/lib/dragon/pedido";
import { normalizarDocumento, type DocumentoCotizacion } from "@/lib/cotizaciones";
import { formatFechaISO, formatPesos } from "@/lib/formato";
import { linkWhatsapp, textoWhatsapp } from "@/lib/whatsapp";
import { createAdminClient } from "@/lib/supabase/admin";
import { leerDocumento } from "./datos";

export type Resultado<T = undefined> = { ok: true; datos?: T; mensaje?: string } | { ok: false; error: string };

/** Lo que manda el formulario. Los números ya vienen leídos. */
export type CotizacionPayload = {
  id_cotizacion?: string | null;
  /** Cotización nueva creada desde el Asistente (AST-): se vinculan las dos. */
  id_asistencia?: string | null;
  /** Cotización nueva creada desde una ficha (FIC-): se vinculan las dos. */
  id_ficha?: string | null;
  /** Cotización nueva duplicada de otra: queda la nota en el historial (sin vínculo). */
  duplicada_de?: string | null;
  /** Uno de los dos: cliente del Dragon o prospecto. */
  id_cliente: string | null;
  id_prospecto: string | null;
  atencion: string;
  contacto_email: string;
  contacto_telefono: string;
  fecha: string;
  validez_dias: number;
  plazo_entrega_dias: number;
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
    /** A desarrollar: Ø del vástago y cárter calculado (src/lib/ficha/calculo.ts). */
    d_vastago?: number | null;
    carter_calculado?: number | null;
    /** La ficha del renglón va al final del PDF. */
    adjuntar_ficha?: boolean;
  }[];
};

const ESTADOS_ENVIABLES = ["borrador", "enviada", "vencida", "aprobada", "esperando_alta"];
const BUCKET_PDF = "cotizaciones-pdf";

function refrescar(id?: string) {
  revalidatePath("/cotizaciones");
  if (id) revalidatePath(`/cotizaciones/${id}`);
}

export async function guardarCotizacion(payload: CotizacionPayload): Promise<Resultado<{ id: string }>> {
  const supabase = await createClient();
  const { id_asistencia, id_ficha, duplicada_de, ...p } = payload;
  const { data, error } = await supabase.schema("ventas").rpc("guardar_cotizacion", { p });
  if (error) return { ok: false, error: mensajeError(error) };
  if (duplicada_de && !payload.id_cotizacion) {
    // Solo una nota en el historial: no se vincula con la original.
    await supabase.schema("ventas").rpc("nota_duplicada", { p_id: data as string, p_origen: duplicada_de });
  }
  if (id_asistencia && !payload.id_cotizacion) {
    const { error: errVinculo } = await supabase
      .schema("ventas")
      .rpc("vincular_asistencia_cotizacion", { p_id_asistencia: id_asistencia, p_id_cotizacion: data as string });
    revalidatePath("/asistente");
    revalidatePath(`/asistente/${id_asistencia}`);
    if (errVinculo) {
      refrescar(data as string);
      return { ok: true, datos: { id: data as string }, mensaje: `Cotización creada, pero no se pudo vincular con la asistencia: ${mensajeError(errVinculo)}` };
    }
  }
  if (id_ficha && !payload.id_cotizacion) {
    const { error: errVinculo } = await supabase
      .schema("ventas")
      .rpc("vincular_ficha_cotizacion", { p_id_ficha: id_ficha, p_id_cotizacion: data as string });
    revalidatePath("/fichas");
    revalidatePath(`/fichas/${id_ficha}`);
    if (errVinculo) {
      refrescar(data as string);
      return { ok: true, datos: { id: data as string }, mensaje: `Cotización creada, pero no se pudo vincular con la ficha: ${mensajeError(errVinculo)}` };
    }
  }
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
  if (!ESTADOS_ENVIABLES.includes(doc.estado)) {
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
 * Compartir por WhatsApp con el PDF.
 *
 * - modo "archivo" (el navegador comparte archivos: celular, Windows): arma el
 *   PDF y lo devuelve en base64 con el texto. Recién cuando se comparte, el
 *   navegador llama a registrarEnvio (Borrador → Enviada).
 * - modo "link" (si no): registra el envío, sube el PDF a Storage (bucket
 *   privado) y devuelve el link wa.me con un link firmado al PDF que vence a
 *   los 30 días y no pide login.
 */
export async function prepararWhatsapp(
  id: string,
  modo: "archivo" | "link"
): Promise<Resultado<{ texto: string; link?: string; nombre: string; pdf?: string }>> {
  const supabase = await createClient();
  const previo = await leerDocumento(supabase, id);
  if (!previo.doc) return { ok: false, error: previo.error ?? "La cotización no existe." };
  if (!ESTADOS_ENVIABLES.includes(previo.doc.estado)) return { ok: false, error: "Esta cotización ya no se envía." };
  if (!previo.doc.renglones.length) return { ok: false, error: "La cotización no tiene renglones." };

  if (modo === "archivo") {
    const pdf = await generarPdfCotizacion(previo.doc);
    return {
      ok: true,
      datos: { texto: textoWhatsapp(previo.doc), nombre: nombreArchivoPdf(previo.doc), pdf: pdf.toString("base64") },
    };
  }

  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor para guardar el PDF." };

  const { error } = await supabase.schema("ventas").rpc("registrar_envio", { p_id: id, p_canal: "whatsapp", p_destino: null });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  const { doc, error: errDoc } = await leerDocumento(supabase, id);
  if (!doc) return { ok: false, error: errDoc ?? "La cotización no existe." };

  const pdf = await generarPdfCotizacion(doc);
  const ruta = `${id}/${doc.codigo}-${Date.now()}.pdf`;
  const subida = await admin.storage.from(BUCKET_PDF).upload(ruta, pdf, { contentType: "application/pdf" });
  if (subida.error) return { ok: false, error: `No se pudo guardar el PDF: ${subida.error.message}` };
  // Link corto en nuestro dominio (/c/COT-0001-xxxxxxxxxx): abre el PDF sin login.
  const { data: token, error: errLink } = await supabase
    .schema("ventas")
    .rpc("crear_link_pdf", { p_id: id, p_ruta: ruta });
  if (errLink || !token) return { ok: false, error: `El PDF se guardó pero no se pudo armar el link: ${mensajeError(errLink)}` };
  const url = `${await origenApp()}/c/${token as string}`;
  return { ok: true, datos: { texto: textoWhatsapp(doc, url), link: linkWhatsapp(doc, url), nombre: nombreArchivoPdf(doc) } };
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
 * COT-xxxx.csv. La fecha de entrega ("AAAA-MM-DD") se confirma en pantalla
 * (hoy + plazo, editable) y va en la columna 5. El armado vive solo en
 * src/lib/dragon/pedido.ts.
 */
export async function generarPedidoDragon(
  id: string,
  fechaEntrega: string
): Promise<Resultado<{ nombre: string; contenido: string }>> {
  const supabase = await createClient();
  // Primero se valida que el pedido se pueda armar (cliente, renglones sin código, fecha).
  const previo = await leerDocumento(supabase, id);
  if (!previo.doc) return { ok: false, error: previo.error ?? "La cotización no existe." };
  try {
    armarPedidoDragon(previo.doc, fechaEntrega);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  const { data, error } = await supabase
    .schema("ventas")
    .rpc("marcar_pedido_generado", { p_id: id, p_fecha_entrega: fechaEntrega });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  const doc = normalizarDocumento(data as DocumentoCotizacion);
  return {
    ok: true,
    datos: { nombre: `${doc.codigo}.csv`, contenido: pedidoDragonCsv(armarPedidoDragon(doc, fechaEntrega)) },
  };
}

// ---------------------------------------------------------------------
// Prospectos (personas que todavía no son clientes del Dragon)
// ---------------------------------------------------------------------

export type ProspectoPayload = {
  id_prospecto?: string | null;
  nombre: string;
  contacto: string;
  telefono: string;
  email: string;
  cuit: string;
  condicion_iva: string;
  observaciones: string;
};

/** Alta o edición de un prospecto (ventas.prospectos). */
export async function guardarProspecto(p: ProspectoPayload): Promise<Resultado<{ id: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("guardar_prospecto", { p });
  if (error) return { ok: false, error: mensajeError(error) };
  revalidatePath("/prospectos");
  return { ok: true, datos: { id: data as string } };
}

/**
 * Cotización a un prospecto que ya se dio de alta en el Dragon: pasa (con
 * las otras del mismo prospecto) al cliente importado y se habilita el pedido.
 */
export async function vincularProspecto(id: string, idCliente: string): Promise<Resultado> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .schema("ventas")
    .rpc("vincular_prospecto_cliente", { p_id: id, p_id_cliente: idCliente });
  refrescar(id);
  revalidatePath("/prospectos");
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, mensaje: `Vinculada con el cliente ${data as string}. Ya se puede generar el pedido.` };
}

export async function marcarPrueba(id: string, valor: boolean): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("marcar_prueba", { p_id: id, p_valor: valor });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

/**
 * Eliminar de verdad (con renglones): Borrador, o de prueba en cualquier
 * estado. Queda en el historial quién y cuándo. El número no se reutiliza.
 */
export async function eliminarCotizacion(id: string): Promise<Resultado<{ codigo: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("eliminar_cotizacion", { p_id: id });
  refrescar();
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, datos: { codigo: data as string } };
}

/**
 * Corregir (revisión): crea COT-0012-R1 en Borrador copiando todo y la
 * original pasa a Reemplazada. Siempre se corrige la última: si ya hay una
 * revisión en Borrador, devuelve esa.
 */
export async function corregirCotizacion(id: string): Promise<Resultado<{ id: string; codigo: string; nueva: boolean }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("corregir_cotizacion", { p_id: id });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, datos: data as { id: string; codigo: string; nueva: boolean } };
}

/** Anular (Enviada, Aprobada, Rechazada o Vencida) con motivo obligatorio. */
export async function anularCotizacion(id: string, motivo: string): Promise<Resultado> {
  if (!motivo.trim()) return { ok: false, error: "Escribí el motivo de la anulación." };
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("anular_cotizacion", { p_id: id, p_motivo: motivo.trim() });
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
