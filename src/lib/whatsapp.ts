import type { DocumentoCotizacion } from "@/lib/cotizaciones";
import { formatFechaISO, formatPesos } from "@/lib/formato";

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

export function textoWhatsapp(doc: DocumentoCotizacion): string {
  const saludo = doc.atencion ? `Hola ${doc.atencion}` : "Hola";
  return (
    `${saludo}, te enviamos la cotización ${doc.codigo} de NV Resortes. ` +
    `Total ${formatPesos(doc.totales.total)} (IVA incluido), válida hasta el ${formatFechaISO(doc.valida_hasta)}. ` +
    `Para aprobarla respondé este mensaje indicando el número ${doc.codigo}.`
  );
}

export function linkWhatsapp(doc: DocumentoCotizacion): string {
  const tel = telefonoWhatsapp(doc.contacto_telefono);
  return `https://wa.me/${tel ?? ""}?text=${encodeURIComponent(textoWhatsapp(doc))}`;
}
