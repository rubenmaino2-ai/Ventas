import type { DocumentoCotizacion } from "@/lib/cotizaciones";
import { formatFechaISO } from "@/lib/formato";

/**
 * Teléfono argentino → formato de wa.me (549 + área + número, sin 0 ni 15).
 * Si no hay teléfono, null: wa.me abre WhatsApp para elegir el contacto.
 */
export function telefonoWhatsapp(telefono: string | null | undefined): string | null {
  let d = (telefono ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("54")) {
    d = d.slice(2);
    if (d.startsWith("9")) d = d.slice(1);
  }
  if (d.startsWith("0")) d = d.slice(1);
  // "341 15 5551234" → "341 5551234"
  d = d.replace(/^(\d{2,4})15(\d{6,8})$/, "$1$2");
  return d.length >= 10 ? `549${d}` : null;
}

/**
 * Texto para WhatsApp (sin el total). `link` = link firmado al PDF (vence a
 * los 30 días); si no hay link (se comparte el archivo), va sin esa línea.
 */
export function textoWhatsapp(doc: DocumentoCotizacion, link?: string | null): string {
  const saludo = doc.atencion?.trim() ? `Hola ${doc.atencion.trim()}` : "Hola";
  const lineas = [
    `${saludo}, ¿cómo estás? Te enviamos la cotización ${doc.codigo} de NV Resortes, válida hasta el ${formatFechaISO(doc.valida_hasta)}.`,
  ];
  if (doc.corrige) lineas.push("Te reenviamos la cotización con los cambios que charlamos.");
  if (link) lineas.push(`Podés verla y descargarla acá: ${link}`);
  lineas.push("Quedamos a la espera de tu confirmación. ¡Muchas gracias!");
  return lineas.join("\n");
}

export function linkWhatsapp(doc: DocumentoCotizacion, link?: string | null): string {
  const tel = telefonoWhatsapp(doc.contacto_telefono);
  return `https://wa.me/${tel ?? ""}?text=${encodeURIComponent(textoWhatsapp(doc, link))}`;
}

/** wa.me con un texto cualquiera (al teléfono, si hay uno válido). */
export function linkWhatsappTexto(telefono: string | null | undefined, texto: string): string {
  return `https://wa.me/${telefonoWhatsapp(telefono) ?? ""}?text=${encodeURIComponent(texto)}`;
}
