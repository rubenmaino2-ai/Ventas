import { Resend } from "resend";

/**
 * Envío de mails con Resend, igual que Gestión (tareas-gerenciales,
 * src/lib/email.ts). Variables de entorno en Vercel:
 * - RESEND_API_KEY
 * - RESEND_FROM_EMAIL, ej. "NV Resortes <ventas@resortesnv.com.ar>": tiene que
 *   ser de un dominio verificado en Resend (resortesnv.com.ar). Con
 *   onboarding@resend.dev Resend solo entrega al dueño de la cuenta.
 */

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FROM = process.env.RESEND_FROM_EMAIL ?? "NV Resortes <onboarding@resend.dev>";

export type ResultadoEmail = { enviado: boolean; detalle?: string };

/** Traduce los errores habituales de Resend. */
function traducirErrorResend(nombre: string | undefined, mensaje: string): string {
  const m = mensaje.toLowerCase();
  if (m.includes("only send testing emails") || m.includes("verify a domain")) {
    return `El remitente (${FROM}) es la dirección de prueba de Resend: solo deja mandar al dueño de la cuenta. Hay que usar un remitente @resortesnv.com.ar en RESEND_FROM_EMAIL.`;
  }
  if (m.includes("not verified")) return `El dominio del remitente (${FROM}) no está verificado en Resend.`;
  if (nombre === "missing_api_key" || nombre === "invalid_api_key" || m.includes("api key is invalid")) {
    return "La clave de Resend (RESEND_API_KEY) es inválida.";
  }
  if (nombre === "daily_quota_exceeded" || nombre === "monthly_quota_exceeded") {
    return "Se llegó al límite de mails del plan de Resend.";
  }
  if (nombre === "rate_limit_exceeded") return "Resend frenó los envíos por exceso de mails. Probá en un minuto.";
  if (m.includes("invalid `to`") || m.includes("invalid email")) return "La dirección de mail no es válida.";
  return `Resend respondió con un error: ${mensaje || nombre || "sin detalle"}.`;
}

export async function enviarEmail({
  to,
  subject,
  html,
  text,
  replyTo,
  adjuntos,
}: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  adjuntos?: { nombre: string; contenido: Buffer }[];
}): Promise<ResultadoEmail> {
  if (!resend) {
    return { enviado: false, detalle: "Falta configurar RESEND_API_KEY en Vercel: el mail no salió." };
  }
  try {
    const { error } = await resend.emails.send({
      from: FROM,
      to,
      subject,
      html,
      text,
      replyTo,
      attachments: adjuntos?.map((a) => ({ filename: a.nombre, content: a.contenido })),
    });
    if (error) {
      console.error("[email] Resend devolvió un error:", error);
      return { enviado: false, detalle: traducirErrorResend(error.name, error.message ?? "") };
    }
    return { enviado: true };
  } catch (err) {
    console.error("[email] Error inesperado enviando mail:", err);
    return { enviado: false, detalle: "No se pudo conectar con Resend. Probá de nuevo en un rato." };
  }
}

function escapar(t: string) {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Mail que acompaña al PDF de la cotización. Texto plano + HTML simple. */
export function plantillaCotizacion({
  codigo,
  atencion,
  total,
  validaHasta,
  preparo,
  empresa,
}: {
  codigo: string;
  atencion: string | null;
  total: string;
  validaHasta: string;
  preparo: string;
  empresa: { telefono: string; whatsapp: string; email: string; web: string; direccion: string; ciudad: string };
}): { html: string; text: string } {
  const saludo = atencion ? `Hola ${atencion},` : "Hola,";
  const parrafos = [
    saludo,
    `Te enviamos adjunta la cotización ${codigo} de NV Resortes, por un total de ${total} (IVA incluido), válida hasta el ${validaHasta}.`,
    "Cualquier consulta, estamos a disposición.",
    "Quedamos a la espera de su confirmación. ¡Muchas gracias!",
  ];
  const firma = [`${preparo}`, "NV Resortes · Resortes a gas", `${empresa.direccion} · ${empresa.ciudad}`, `Tel. ${empresa.telefono} · WA ${empresa.whatsapp}`, `${empresa.email} · ${empresa.web}`];

  const html = `
  <div style="font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 0 0 24px; color: #1a1a1a;">
    <div style="height: 4px; background: #92C842;"></div>
    <p style="font-family: Menlo, Consolas, monospace; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; margin: 18px 0 16px;">
      Cotización ${escapar(codigo)} &middot; NV Resortes
    </p>
    ${parrafos.map((p) => `<p style="font-size: 14px; line-height: 1.6; margin: 0 0 12px;">${escapar(p)}</p>`).join("\n")}
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
    <p style="font-size: 12px; line-height: 1.6; color: #4b5563; margin: 0;">${firma.map(escapar).join("<br />")}</p>
  </div>`;

  const text = [...parrafos, "", "--", ...firma].join("\n");
  return { html, text };
}

/** Mail que acompaña al instructivo del Asistente (AST-xxxx). */
export function plantillaInstructivo({
  codigo,
  para,
  cantidad,
  codigoResorte,
  preparo,
  empresa,
}: {
  codigo: string;
  para: string | null;
  cantidad: number;
  codigoResorte: string | null;
  preparo: string;
  empresa: { telefono: string; whatsapp: string; email: string; web: string; direccion: string; ciudad: string };
}): { html: string; text: string } {
  const saludo = para ? `Hola ${para},` : "Hola,";
  const resortes = `${cantidad === 1 ? "el resorte" : "los resortes"} a gas${codigoResorte ? ` NV ${codigoResorte}` : ""}`;
  const parrafos = [
    saludo,
    `Te enviamos adjunto el instructivo para colocar ${resortes} en tu tapa, con todas las medidas.`,
    "Ante cualquier duda, mandanos una foto antes de agujerear. ¡Muchas gracias!",
  ];
  const firma = [`${preparo}`, "NV Resortes · Resortes a gas", `${empresa.direccion} · ${empresa.ciudad}`, `Tel. ${empresa.telefono} · WA ${empresa.whatsapp}`, `${empresa.email} · ${empresa.web}`];

  const html = `
  <div style="font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 0 0 24px; color: #1a1a1a;">
    <div style="height: 4px; background: #92C842;"></div>
    <p style="font-family: Menlo, Consolas, monospace; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; margin: 18px 0 16px;">
      Instructivo ${escapar(codigo)} &middot; NV Resortes
    </p>
    ${parrafos.map((p) => `<p style="font-size: 14px; line-height: 1.6; margin: 0 0 12px;">${escapar(p)}</p>`).join("\n")}
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
    <p style="font-size: 12px; line-height: 1.6; color: #4b5563; margin: 0;">${firma.map(escapar).join("<br />")}</p>
  </div>`;

  const text = [...parrafos, "", "--", ...firma].join("\n");
  return { html, text };
}

/** Mail de una ficha de producto (con el PDF adjunto). */
export function plantillaFicha({
  codigo,
  para,
  aDesarrollar,
  codigoResorte,
  preparo,
  empresa,
}: {
  codigo: string;
  para: string | null;
  aDesarrollar: boolean;
  codigoResorte: string | null;
  preparo: string;
  empresa: { telefono: string; whatsapp: string; email: string; web: string; direccion: string; ciudad: string };
}): { html: string; text: string } {
  const saludo = para ? `Hola ${para},` : "Hola,";
  const parrafos = aDesarrollar
    ? [
        saludo,
        "Te enviamos adjunta la ficha del resorte a gas a desarrollar, con las medidas propuestas.",
        "Confirmanos si están bien antes de avanzar. Cualquier duda, escribinos. ¡Muchas gracias!",
      ]
    : [
        saludo,
        `Te enviamos adjunta la ficha del resorte a gas NV ${codigoResorte ?? ""}, con sus medidas y terminales.`,
        "Cualquier duda, escribinos. ¡Muchas gracias!",
      ];
  const firma = [`${preparo}`, "NV Resortes · Resortes a gas", `${empresa.direccion} · ${empresa.ciudad}`, `Tel. ${empresa.telefono} · WA ${empresa.whatsapp}`, `${empresa.email} · ${empresa.web}`];

  const html = `
  <div style="font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 0 0 24px; color: #1a1a1a;">
    <div style="height: 4px; background: #92C842;"></div>
    <p style="font-family: Menlo, Consolas, monospace; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #6b7280; margin: 18px 0 16px;">
      Ficha ${escapar(aDesarrollar ? codigo : (codigoResorte ?? codigo))} &middot; NV Resortes
    </p>
    ${parrafos.map((p) => `<p style="font-size: 14px; line-height: 1.6; margin: 0 0 12px;">${escapar(p)}</p>`).join("\n")}
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 20px 0;" />
    <p style="font-size: 12px; line-height: 1.6; color: #4b5563; margin: 0;">${firma.map(escapar).join("<br />")}</p>
  </div>`;

  const text = [...parrafos, "", "--", ...firma].join("\n");
  return { html, text };
}
