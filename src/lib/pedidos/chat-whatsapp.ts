/**
 * Chat exportado de WhatsApp (WhatsApp Web / celular) → mensajes.
 *
 * Formato probado (WhatsApp Web, idioma inglés del sistema):
 *   [12/17/26, 6:35:24 PM] Remitente: texto
 * Fecha mes/día/año y hora con AM/PM (12/17/26 = 17 de diciembre de 2026).
 * Un mensaje puede seguir en varias líneas. "Tú" (o "You") = NV.
 *
 * También acepta el formato del celular en castellano:
 *   17/12/26, 18:35 - Remitente: texto
 *
 * Las líneas de sistema ("cifrados de extremo a extremo", "no es compatible
 * con WhatsApp Web"…) se descartan.
 */

export type MensajeChat = {
  /** "AAAA-MM-DD HH:MM" (hora de Argentina, tal cual el chat) */
  fecha: string;
  remitente: string;
  texto: string;
  /** true = lo mandó NV ("Tú") */
  esNV: boolean;
};

export type ChatLeido = {
  mensajes: MensajeChat[];
  /** Remitentes que no son NV (número o nombre agendado). */
  remitentes: string[];
  /** El chat menciona un documento, foto o adjunto que no vino. */
  omitidos: number;
};

const NV = new Set(["tú", "tu", "you", "yo"]);

const SISTEMA = [
  /cifrado(s)? de extremo a extremo/i,
  /end-to-end encrypted/i,
  /no es compatible con whatsapp web/i,
  /not supported on whatsapp web/i,
  /mensaje (fue )?eliminado/i,
  /this message was deleted/i,
  /cambió (su|tu) código de seguridad/i,
  /security code (changed|with)/i,
  /creó el grupo|te añadió|te agregó|added you|created group/i,
  /mensajes temporales|disappearing messages/i,
];

/** Marcas invisibles que mete WhatsApp (LRM, espacios finos…). */
function limpiar(t: string) {
  return t.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/[\u202f\u00a0]/g, " ");
}

// [12/17/26, 6:35:24 PM] Remitente: texto
const WEB = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp]\.?\s?[Mm]\.?)?\]\s*([^:]+?):\s?([\s\S]*)$/;
// 17/12/26, 18:35 - Remitente: texto   (o "17/12/2026 18:35 - ")
const CELU = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp]\.?\s?[Mm]\.?)?\s*-\s*([^:]+?):\s?([\s\S]*)$/;

function anio(a: string) {
  const n = Number(a);
  return n < 100 ? 2000 + n : n;
}

function hora24(h: string, ampm: string | undefined) {
  let n = Number(h);
  if (ampm) {
    const pm = /p/i.test(ampm);
    if (pm && n < 12) n += 12;
    if (!pm && n === 12) n = 0;
  }
  return String(n).padStart(2, "0");
}

const p2 = (n: number | string) => String(n).padStart(2, "0");

export function esChatWhatsapp(texto: string): boolean {
  const lineas = limpiar(texto).split(/\r?\n/).slice(0, 40);
  return lineas.filter((l) => WEB.test(l) || CELU.test(l)).length >= 2;
}

export function leerChatWhatsapp(texto: string): ChatLeido {
  const mensajes: MensajeChat[] = [];
  let omitidos = 0;
  for (const cruda of limpiar(texto).split(/\r?\n/)) {
    const web = WEB.exec(cruda);
    const celu = web ? null : CELU.exec(cruda);
    if (web) {
      // Web: mes/día/año
      const [, mes, dia, a, h, mi, ampm, rem, txt] = web;
      mensajes.push({
        fecha: `${anio(a)}-${p2(mes)}-${p2(dia)} ${hora24(h, ampm)}:${mi}`,
        remitente: rem.trim(),
        texto: txt,
        esNV: NV.has(rem.trim().toLowerCase()),
      });
    } else if (celu) {
      // Celular en castellano: día/mes/año
      const [, dia, mes, a, h, mi, ampm, rem, txt] = celu;
      mensajes.push({
        fecha: `${anio(a)}-${p2(mes)}-${p2(dia)} ${hora24(h, ampm)}:${mi}`,
        remitente: rem.trim(),
        texto: txt,
        esNV: NV.has(rem.trim().toLowerCase()),
      });
    } else if (mensajes.length) {
      mensajes[mensajes.length - 1].texto += "\n" + cruda;
    }
  }

  const utiles = mensajes
    .map((m) => ({ ...m, texto: m.texto.trim() }))
    .filter((m) => m.texto && !SISTEMA.some((re) => re.test(m.texto)));

  for (const m of utiles) {
    if (/<\s*(documento|adjunto|archivo|imagen|foto|video|audio|sticker)?\s*omitid[oa]\s*>|<\s*(media|attached|document|image)\s*omitted\s*>|(documento|imagen|archivo) omitid[oa]/i.test(m.texto)) {
      omitidos++;
    }
  }

  const remitentes = [...new Set(utiles.filter((m) => !m.esNV).map((m) => m.remitente))];
  return { mensajes: utiles, remitentes, omitidos };
}

/** Texto compacto para la IA: "[17/12/2026 18:35] NV (Tú): …". */
export function chatParaIA(chat: ChatLeido): string {
  return chat.mensajes
    .map((m) => {
      const [f, h] = m.fecha.split(" ");
      const [a, mes, d] = f.split("-");
      return `[${d}/${mes}/${a} ${h}] ${m.esNV ? "NV (nosotros)" : m.remitente}: ${m.texto}`;
    })
    .join("\n");
}

/** Un remitente que es un número de teléfono. */
export function pareceTelefono(t: string) {
  return /^\+?[\d\s()-]{8,}$/.test(t.trim());
}
