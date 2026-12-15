"use server";

import { claveDiaAR } from "@/lib/fechas";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { origenApp } from "@/lib/origen";
import { enviarEmail, plantillaInstructivo } from "@/lib/email";
import { linkWhatsappTexto } from "@/lib/whatsapp";
import { mensajeInstructivo } from "@/lib/resortes/textos";
import { generarPdfInstructivo, nombreArchivoInstructivo } from "@/lib/pdf/instructivo-pdf";
import { empresaPdf, leerAsistencia, paraQuien, type Asistencia, type EntradaForm } from "@/lib/asistencias";
import { leerConfiguracion } from "../cotizaciones/datos";

export type Resultado<T = undefined> = { ok: true; datos?: T; mensaje?: string } | { ok: false; error: string };

/** Lo que manda la pantalla al guardar. */
export type AsistenciaPayload = {
  id_asistencia?: string | null;
  id_cliente: string | null;
  cliente_nombre: string;
  contacto: string;
  contacto_telefono: string;
  contacto_email: string;
  entrada: EntradaForm;
  datos: unknown;
  opcion: unknown;
  resultado: unknown;
  codigo_resorte: string | null;
  es_prueba?: boolean;
};

const BUCKET_PDF = "cotizaciones-pdf";

function refrescar(id?: string) {
  revalidatePath("/asistente");
  if (id) revalidatePath(`/asistente/${id}`);
}

export async function guardarAsistencia(p: AsistenciaPayload): Promise<Resultado<{ id: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("guardar_asistencia", { p });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(data as string);
  return { ok: true, datos: { id: data as string } };
}

export async function cambiarCliente(
  id: string,
  p: { id_cliente: string | null; cliente_nombre: string; contacto: string; contacto_telefono: string; contacto_email: string }
): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("cliente_asistencia", { p_id: id, p });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, mensaje: "Datos del cliente guardados." };
}

export async function marcarPruebaAsistencia(id: string, valor: boolean): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("marcar_prueba_asistencia", { p_id: id, p_valor: valor });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, mensaje: valor ? "Marcada como prueba." : "Ya no es de prueba." };
}

export async function bajaAsistencia(id: string): Promise<Resultado<{ codigo: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("baja_asistencia", { p_id: id });
  refrescar();
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, datos: { codigo: data as string }, mensaje: `${data as string} dada de baja.` };
}

async function pdfDe(a: Asistencia) {
  const supabase = await createClient();
  const { config } = await leerConfiguracion(supabase);
  const empresa = empresaPdf(config);
  const pdf = await generarPdfInstructivo(
    { codigo: a.codigo, fecha: claveDiaAR(a.creado_en), para: paraQuien(a), datos: a.datos, opcion: a.opcion },
    empresa
  );
  return { pdf, empresa, config };
}

/** Manda el instructivo por mail (Resend, PDF adjunto) y registra el envío. */
export async function enviarInstructivoPorMail(id: string, destino: string): Promise<Resultado> {
  const para = destino.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return { ok: false, error: "Revisá la dirección de mail." };
  const supabase = await createClient();
  const { a, error } = await leerAsistencia(supabase, id);
  if (!a) return { ok: false, error: error ?? "La asistencia no existe." };

  const { pdf, empresa, config } = await pdfDe(a);
  const { data: u } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("usuarios").select("nombre").eq("id_usuario", u.user?.id ?? "").maybeSingle();
  const { html, text } = plantillaInstructivo({
    codigo: a.codigo,
    para: paraQuien(a) || null,
    cantidad: a.cantidad,
    codigoResorte: a.opcion.cod,
    preparo: (perfil?.nombre as string | undefined) ?? a.usuario_nombre,
    empresa,
  });
  const envio = await enviarEmail({
    to: para,
    subject: `Instructivo para colocar tu resorte a gas · ${a.codigo} · NV Resortes`,
    html,
    text,
    replyTo: config?.empresa_email || undefined,
    adjuntos: [{ nombre: nombreArchivoInstructivo(a.codigo), contenido: pdf }],
  });
  if (!envio.enviado) return { ok: false, error: envio.detalle ?? "No se pudo mandar el mail." };

  const { error: errEnvio } = await supabase
    .schema("ventas")
    .rpc("registrar_envio_asistencia", { p_id: id, p_canal: "mail", p_destino: para });
  refrescar(id);
  if (errEnvio) return { ok: false, error: `El mail salió, pero no se pudo registrar el envío: ${mensajeError(errEnvio)}` };
  return { ok: true, mensaje: `Mail enviado a ${para}.` };
}

/** Registra un envío por WhatsApp hecho con el menú de compartir del celular. */
export async function registrarEnvioWhatsapp(id: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("registrar_envio_asistencia", { p_id: id, p_canal: "whatsapp", p_destino: null });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

/**
 * WhatsApp del instructivo, igual que el de la cotización:
 * - "archivo" (celular/tablet que comparte archivos): devuelve el PDF en
 *   base64 y el texto sin link; el envío se registra al compartir.
 * - "link" (PC): registra el envío, sube el PDF al bucket privado y devuelve
 *   wa.me con el link corto /c/AST-0001-xxxxxxxxxx (vence a los 30 días).
 */
export async function prepararWhatsappInstructivo(
  id: string,
  modo: "archivo" | "link"
): Promise<Resultado<{ texto: string; link?: string; nombre: string; pdf?: string }>> {
  const supabase = await createClient();
  const { a, error } = await leerAsistencia(supabase, id);
  if (!a) return { ok: false, error: error ?? "La asistencia no existe." };
  const nombre = nombreArchivoInstructivo(a.codigo);
  const { pdf } = await pdfDe(a);

  if (modo === "archivo") {
    return { ok: true, datos: { texto: mensajeInstructivo(paraQuien(a), a.opcion), nombre, pdf: pdf.toString("base64") } };
  }

  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor para guardar el PDF." };
  const ruta = `asistencias/${id}/${a.codigo}-${Date.now()}.pdf`;
  const subida = await admin.storage.from(BUCKET_PDF).upload(ruta, pdf, { contentType: "application/pdf" });
  if (subida.error) return { ok: false, error: `No se pudo guardar el PDF: ${subida.error.message}` };
  const { data: token, error: errLink } = await supabase
    .schema("ventas")
    .rpc("crear_link_pdf_asistencia", { p_id: id, p_ruta: ruta });
  if (errLink || !token) return { ok: false, error: `El PDF se guardó pero no se pudo armar el link: ${mensajeError(errLink)}` };

  const { error: errEnvio } = await supabase
    .schema("ventas")
    .rpc("registrar_envio_asistencia", { p_id: id, p_canal: "whatsapp", p_destino: a.contacto_telefono });
  refrescar(id);
  if (errEnvio) return { ok: false, error: mensajeError(errEnvio) };

  const url = `${await origenApp()}/c/${token as string}`;
  const texto = mensajeInstructivo(paraQuien(a), a.opcion, url);
  return { ok: true, datos: { texto, link: linkWhatsappTexto(a.contacto_telefono, texto), nombre } };
}
