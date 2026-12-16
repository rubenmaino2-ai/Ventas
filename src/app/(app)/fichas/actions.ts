"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { origenApp } from "@/lib/origen";
import { enviarEmail, plantillaFicha } from "@/lib/email";
import { linkWhatsappTexto } from "@/lib/whatsapp";
import { empresaPdf } from "@/lib/asistencias";
import { calcularDesarrollo, type EntradaDesarrollo } from "@/lib/ficha/calculo";
import { motivoBloqueo } from "@/lib/ficha/validar";
import { generarPdfFichas } from "@/lib/pdf/ficha-pdf";
import {
  dibujoDeFicha,
  leerDatosCatalogo,
  leerFicha,
  medidasDe,
  mensajeFicha,
  nombreArchivoFicha,
  paraQuienFicha,
  pieDe,
  topesFichaDe,
  type Ficha,
} from "@/lib/fichas";
import { leerConfiguracion } from "../cotizaciones/datos";

export type Resultado<T = undefined> = { ok: true; datos?: T; mensaje?: string } | { ok: false; error: string };

export type Destinatario = {
  id_cliente: string | null;
  cliente_nombre: string;
  contacto: string;
  contacto_telefono: string;
  contacto_email: string;
};

/** Lo que manda la pantalla al guardar. */
export type FichaPayload = Destinatario & {
  id_ficha?: string | null;
  a_desarrollar: boolean;
  /** Código del catálogo. */
  id_producto?: string | null;
  mostrar_descripcion?: boolean;
  /** A desarrollar: lo cargado (el cálculo se repite acá). */
  entrada?: EntradaDesarrollo | null;
  id_producto_base?: string | null;
  es_prueba?: boolean;
};

const BUCKET_PDF = "cotizaciones-pdf";

function refrescar(id?: string) {
  revalidatePath("/fichas");
  if (id) revalidatePath(`/fichas/${id}`);
}

export async function guardarFicha(p: FichaPayload): Promise<Resultado<{ id: string }>> {
  const supabase = await createClient();
  const cuerpo: Record<string, unknown> = {
    id_ficha: p.id_ficha ?? null,
    a_desarrollar: p.a_desarrollar,
    mostrar_descripcion: !!p.mostrar_descripcion,
    id_cliente: p.id_cliente,
    cliente_nombre: p.cliente_nombre,
    contacto: p.contacto,
    contacto_telefono: p.contacto_telefono,
    contacto_email: p.contacto_email,
    es_prueba: !!p.es_prueba,
  };

  if (!p.a_desarrollar) {
    if (!p.id_producto) return { ok: false, error: "Elegí un código del catálogo." };
    const fila = (await leerDatosCatalogo(supabase, [p.id_producto])).get(p.id_producto);
    if (!fila) return { ok: false, error: "El código no tiene ficha: tiene que ser un resorte RG o GG activo y que no esté en desarrollo." };
    const motivo = motivoBloqueo(medidasDe(fila));
    if (motivo) return { ok: false, error: motivo };
    cuerpo.id_producto = p.id_producto;
  } else {
    if (!p.entrada) return { ok: false, error: "Faltan las medidas." };
    const { config } = await leerConfiguracion(supabase);
    const r = calcularDesarrollo(p.entrada, topesFichaDe(config));
    if (r.errores.length) return { ok: false, error: r.errores.join(" ") };
    cuerpo.datos = {
      largo: p.entrada.largo,
      carrera: p.entrada.carrera,
      fuerza: p.entrada.fuerza,
      tc: p.entrada.tc,
      tv: p.entrada.tv,
      carter: r.carter,
      dCuerpo: r.dCuerpo,
      dVastago: r.dVastago,
    };
    cuerpo.avisos = r.avisos;
    cuerpo.id_producto_base = p.id_producto_base ?? null;
  }

  const { data, error } = await supabase.schema("ventas").rpc("guardar_ficha", { p: cuerpo });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(data as string);
  return { ok: true, datos: { id: data as string }, mensaje: "Ficha guardada." };
}

export async function cambiarDestinatario(id: string, p: Destinatario): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("cliente_ficha", { p_id: id, p });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, mensaje: "Destinatario guardado." };
}

export async function marcarPruebaFicha(id: string, valor: boolean): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("marcar_prueba_ficha", { p_id: id, p_valor: valor });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, mensaje: valor ? "Marcada como prueba." : "Ya no es de prueba." };
}

export async function bajaFicha(id: string): Promise<Resultado<{ codigo: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("baja_ficha", { p_id: id });
  refrescar();
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true, datos: { codigo: data as string }, mensaje: `${data as string} dada de baja.` };
}

async function pdfDe(f: Ficha) {
  const supabase = await createClient();
  const { config } = await leerConfiguracion(supabase);
  const { datos, motivo } = dibujoDeFicha(f);
  if (!datos) throw new Error(motivo ?? "La ficha no se puede armar.");
  const pdf = await generarPdfFichas([datos], pieDe(config), `${f.a_desarrollar ? f.codigo : `Ficha ${f.codigo_nv}`} · NV Resortes`);
  return { pdf, config };
}

/** Manda la ficha por mail (Resend, PDF adjunto) y registra el envío. */
export async function enviarFichaPorMail(id: string, destino: string): Promise<Resultado> {
  const para = destino.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) return { ok: false, error: "Revisá la dirección de mail." };
  const supabase = await createClient();
  const { f, error } = await leerFicha(supabase, id);
  if (!f) return { ok: false, error: error ?? "La ficha no existe." };

  let pdf: Buffer, config;
  try {
    ({ pdf, config } = await pdfDe(f));
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const { data: u } = await supabase.auth.getUser();
  const { data: perfil } = await supabase.from("usuarios").select("nombre").eq("id_usuario", u.user?.id ?? "").maybeSingle();
  const { html, text } = plantillaFicha({
    codigo: f.codigo,
    para: paraQuienFicha(f) || null,
    aDesarrollar: f.a_desarrollar,
    codigoResorte: f.codigo_nv,
    preparo: (perfil?.nombre as string | undefined) ?? f.usuario_nombre,
    empresa: empresaPdf(config),
  });
  const envio = await enviarEmail({
    to: para,
    subject: f.a_desarrollar ? `Ficha del resorte a gas a desarrollar · ${f.codigo} · NV Resortes` : `Ficha del resorte a gas NV ${f.codigo_nv} · NV Resortes`,
    html,
    text,
    replyTo: config?.empresa_email || undefined,
    adjuntos: [{ nombre: nombreArchivoFicha(f), contenido: pdf }],
  });
  if (!envio.enviado) return { ok: false, error: envio.detalle ?? "No se pudo mandar el mail." };

  const { error: errEnvio } = await supabase.schema("ventas").rpc("registrar_envio_ficha", { p_id: id, p_canal: "mail", p_destino: para });
  refrescar(id);
  if (errEnvio) return { ok: false, error: `El mail salió, pero no se pudo registrar el envío: ${mensajeError(errEnvio)}` };
  return { ok: true, mensaje: `Mail enviado a ${para}.` };
}

/** Registra un envío por WhatsApp hecho con el menú de compartir del celular. */
export async function registrarEnvioWhatsappFicha(id: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("registrar_envio_ficha", { p_id: id, p_canal: "whatsapp", p_destino: null });
  refrescar(id);
  if (error) return { ok: false, error: mensajeError(error) };
  return { ok: true };
}

/**
 * WhatsApp de la ficha, igual que el de la cotización y el instructivo:
 * - "archivo" (celular/tablet): devuelve el PDF en base64 y el texto sin
 *   link; el envío se registra al compartir.
 * - "link" (PC): registra el envío, sube el PDF y devuelve wa.me con el
 *   link corto /c/FIC-0001-xxxxxxxxxx (vence a los 30 días).
 */
export async function prepararWhatsappFicha(
  id: string,
  modo: "archivo" | "link"
): Promise<Resultado<{ texto: string; link?: string; nombre: string; pdf?: string }>> {
  const supabase = await createClient();
  const { f, error } = await leerFicha(supabase, id);
  if (!f) return { ok: false, error: error ?? "La ficha no existe." };
  const nombre = nombreArchivoFicha(f);
  let pdf: Buffer;
  try {
    ({ pdf } = await pdfDe(f));
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const datosMensaje = { aDesarrollar: f.a_desarrollar, codigo: f.codigo_nv };

  if (modo === "archivo") {
    return { ok: true, datos: { texto: mensajeFicha(paraQuienFicha(f), datosMensaje), nombre, pdf: pdf.toString("base64") } };
  }

  const admin = createAdminClient();
  if (!admin) return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor para guardar el PDF." };
  const ruta = `fichas/${id}/${f.codigo}-${Date.now()}.pdf`;
  const subida = await admin.storage.from(BUCKET_PDF).upload(ruta, pdf, { contentType: "application/pdf" });
  if (subida.error) return { ok: false, error: `No se pudo guardar el PDF: ${subida.error.message}` };
  const { data: token, error: errLink } = await supabase.schema("ventas").rpc("crear_link_pdf_ficha", { p_id: id, p_ruta: ruta });
  if (errLink || !token) return { ok: false, error: `El PDF se guardó pero no se pudo armar el link: ${mensajeError(errLink)}` };

  const { error: errEnvio } = await supabase
    .schema("ventas")
    .rpc("registrar_envio_ficha", { p_id: id, p_canal: "whatsapp", p_destino: f.contacto_telefono });
  refrescar(id);
  if (errEnvio) return { ok: false, error: mensajeError(errEnvio) };

  const url = `${await origenApp()}/c/${token as string}`;
  const texto = mensajeFicha(paraQuienFicha(f), datosMensaje, url);
  return { ok: true, datos: { texto, link: linkWhatsappTexto(f.contacto_telefono, texto), nombre } };
}
