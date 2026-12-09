import { createAdminClient } from "@/lib/supabase/admin";
import { enviarEmail } from "@/lib/email";
import { enviarTelegram } from "@/lib/telegram";

/**
 * Avisos de seguimiento a quien preparó cada cotización (mail + Telegram,
 * mismo bot y mismo Resend que las otras apps):
 * - Enviada que vence mañana sin respuesta.
 * - Aprobada hace más de 2 días sin pedido para el Dragon.
 * - Renglón esperando alta de código hace más de 5 días.
 *
 * ventas.tomar_avisos() devuelve solo los que todavía no se mandaron y los
 * marca (ventas.avisos_enviados): cada aviso sale una sola vez.
 */

type Aviso = {
  tipo: "vence" | "aprobada_sin_pedido" | "alta_demorada";
  id_empresa: string;
  id_cotizacion: string;
  cotizacion: string;
  cliente: string;
  detalle: string;
  id_usuario: string | null;
  nombre: string | null;
  email: string | null;
  telegram_chat_id: string | null;
};

const TITULO: Record<Aviso["tipo"], string> = {
  vence: "Cotización por vencer",
  aprobada_sin_pedido: "Aprobada sin pedido",
  alta_demorada: "Código a desarrollar demorado",
};

const URL_VENTAS = (process.env.NEXT_PUBLIC_VENTAS_URL || "https://ventas.resortesnv.com.ar").replace(/\/$/, "");

const escapar = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function enviarAvisosSeguimiento(): Promise<{
  avisos: number;
  mails: number;
  telegrams: number;
  sin_destinatario: number;
  error?: string;
}> {
  const admin = createAdminClient();
  if (!admin) return { avisos: 0, mails: 0, telegrams: 0, sin_destinatario: 0, error: "Falta SUPABASE_SERVICE_ROLE_KEY." };

  const { data, error } = await admin.schema("ventas").rpc("tomar_avisos");
  if (error) return { avisos: 0, mails: 0, telegrams: 0, sin_destinatario: 0, error: error.message };
  const avisos = (data ?? []) as Aviso[];

  // Un mensaje por persona con todos sus avisos.
  const porPersona = new Map<string, Aviso[]>();
  let sinDestinatario = 0;
  for (const a of avisos) {
    if (!a.id_usuario) {
      sinDestinatario++;
      continue;
    }
    porPersona.set(a.id_usuario, [...(porPersona.get(a.id_usuario) ?? []), a]);
  }

  let mails = 0;
  let telegrams = 0;
  for (const lista of porPersona.values()) {
    const p = lista[0];
    const lineas = lista.map((a) => ({
      texto: `${TITULO[a.tipo]} · ${a.cotizacion} (${a.cliente}): ${a.detalle}.`,
      url: `${URL_VENTAS}/cotizaciones/${a.id_cotizacion}`,
      a,
    }));

    const tg = [
      `<b>Ventas · seguimiento de cotizaciones</b>`,
      ...lineas.map((l) => `• <a href="${l.url}">${escapar(l.a.cotizacion)}</a> ${escapar(l.texto.replace(`${l.a.cotizacion} `, ""))}`),
    ].join("\n");
    if ((await enviarTelegram(p.telegram_chat_id, tg)).enviado) telegrams++;

    if (p.email) {
      const html = `<p>Hola ${escapar(p.nombre ?? "")}:</p><p>Estas cotizaciones necesitan seguimiento:</p><ul>${lineas
        .map((l) => `<li><a href="${l.url}">${escapar(l.texto)}</a></li>`)
        .join("")}</ul><p style="color:#666">NV Resortes – Ventas</p>`;
      const text = `Hola ${p.nombre ?? ""}:\n\nEstas cotizaciones necesitan seguimiento:\n${lineas
        .map((l) => `- ${l.texto} ${l.url}`)
        .join("\n")}\n\nNV Resortes – Ventas`;
      const r = await enviarEmail({
        to: p.email,
        subject: lista.length === 1 ? `${TITULO[p.tipo]}: ${p.cotizacion}` : `Seguimiento: ${lista.length} cotizaciones`,
        html,
        text,
      });
      if (r.enviado) mails++;
    }
  }

  return { avisos: avisos.length, mails, telegrams, sin_destinatario: sinDestinatario };
}
