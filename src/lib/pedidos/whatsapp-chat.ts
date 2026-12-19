/**
 * Lector del chat exportado de WhatsApp (sobre todo desde WhatsApp Web).
 *
 * Formato probado:
 *   [12/17/26, 6:35:24 PM] Remitente: texto
 * - Fecha mes/día/año y hora con AM/PM (12/17/26 = 17 de diciembre de 2026).
 * - Un mensaje puede seguir en varias líneas.
 * - "Tú" = NV (nuestros mensajes: contexto, nunca pedido).
 * - El remitente del cliente puede ser un número (+54 9 11 5883-4240) o un
 *   nombre agendado (Ojeda Luisana COMAT).
 * - Se ignoran las líneas de sistema (cifrado de extremo a extremo, "no es
 *   compatible con WhatsApp Web"…).
 * - WhatsApp Web exporta sin archivos: en el texto queda "<documento
 *   omitido>" / "<adjunto omitido>".
 *
 * Archivo puro (sin dependencias): lo usa el servidor para mandar el chat a
 * la IA y la pantalla de control para dibujar las burbujas. Lo prueba
 * scripts/probar-pedidos.mjs.
 */

export type MensajeChat = {
  fecha: string | null; // AAAA-MM-DD
  hora: string | null; // HH:MM (24 h)
  remitente: string;
  deNV: boolean;
  texto: string;
  omitido: boolean; // menciona un documento/adjunto que no vino
};

export type ChatLeido = {
  mensajes: MensajeChat[];
  remitentesCliente: string[];
  telefonos: string[];
  documentoOmitido: boolean;
};

// [12/17/26, 6:35:24 PM] o [12/17/26, 18:35:24]; WhatsApp a veces mete
// espacios raros (U+202F) antes de AM/PM y marcas de dirección (U+200E).
const CABECERA =
  /^\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?\s*[Mm]\.?)?\]\s*([^:]+?):\s?(.*)$/;

const SISTEMA = [
  /cifrad[oa]s? de extremo a extremo/i,
  /end-to-end encrypted/i,
  /no es compatible con whatsapp web/i,
  /not supported on whatsapp web/i,
  /mensaje temporal/i,
  /disappearing messages/i,
  /cambi[oó] (su|tu) n[uú]mero/i,
  /se elimin[oó] este mensaje/i,
  /eliminaste este mensaje/i,
  /this message was deleted/i,
  /creó el grupo|añadió a|salió del grupo/i,
];

const OMITIDO = /<\s*(documento|adjunto|archivo|imagen|video|audio|sticker)s?\s+omitid[oa]s?\s*>|<\s*(document|attachment|media|image)\s+omitted\s*>|\b(documento|archivo)\s+omitido\b/i;

export const NOMBRES_NV = ["tú", "tu", "you", "vos", "yo"];

function limpiar(linea: string): string {
  return linea.replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, "").replace(/[\u202f\u00a0]/g, " ");
}

function fechaIso(m: number, d: number, a: number): string | null {
  const anio = a < 100 ? 2000 + a : a;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${anio}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function hora24(h: number, min: string, ampm: string | undefined): string {
  let hh = h;
  const x = (ampm ?? "").replace(/[\s.]/g, "").toLowerCase();
  if (x === "pm" && hh < 12) hh += 12;
  if (x === "am" && hh === 12) hh = 0;
  return `${String(hh).padStart(2, "0")}:${min}`;
}

export function esLineaSistema(texto: string): boolean {
  return SISTEMA.some((r) => r.test(texto));
}

export function esNV(remitente: string): boolean {
  return NOMBRES_NV.includes(remitente.trim().toLowerCase());
}

/** Teléfonos que aparecen como remitente o dentro del texto (≥ 8 dígitos). */
export function telefonosEn(texto: string): string[] {
  const salida = new Set<string>();
  for (const m of texto.matchAll(/\+?\d[\d\s().-]{7,}\d/g)) {
    const digitos = m[0].replace(/\D/g, "");
    if (digitos.length >= 8 && digitos.length <= 15) salida.add(m[0].trim());
  }
  return [...salida];
}

export function leerChatWhatsapp(texto: string): ChatLeido {
  const mensajes: MensajeChat[] = [];
  const lineas = texto.replace(/\r\n?/g, "\n").split("\n");
  let actual: MensajeChat | null = null;

  const cerrar = () => {
    if (!actual) return;
    actual.texto = actual.texto.trim();
    actual.omitido = OMITIDO.test(actual.texto);
    if (!esLineaSistema(actual.texto) || actual.omitido) mensajes.push(actual);
    actual = null;
  };

  for (const cruda of lineas) {
    const linea = limpiar(cruda);
    const m = CABECERA.exec(linea);
    if (m) {
      cerrar();
      const remitente = m[8].trim();
      actual = {
        fecha: fechaIso(Number(m[1]), Number(m[2]), Number(m[3])),
        hora: hora24(Number(m[4]), m[5], m[7]),
        remitente,
        deNV: esNV(remitente),
        texto: m[9] ?? "",
        omitido: false,
      };
    } else if (actual) {
      actual.texto += "\n" + linea;
    } else if (linea.trim() && !esLineaSistema(linea)) {
      // Texto sin cabecera antes del primer mensaje (pegado a mano).
      actual = { fecha: null, hora: null, remitente: "", deNV: false, texto: linea, omitido: false };
    }
  }
  cerrar();

  const remitentes = [...new Set(mensajes.filter((x) => !x.deNV && x.remitente).map((x) => x.remitente))];
  const telefonos = new Set<string>();
  for (const r of remitentes) for (const t of telefonosEn(r)) telefonos.add(t);

  return {
    mensajes,
    remitentesCliente: remitentes,
    telefonos: [...telefonos],
    documentoOmitido: mensajes.some((x) => x.omitido),
  };
}

/** ¿Parece un chat exportado? (al menos 2 líneas con cabecera de WhatsApp). */
export function pareceChatWhatsapp(texto: string): boolean {
  let n = 0;
  for (const l of texto.split(/\r?\n/).slice(0, 200)) {
    if (CABECERA.test(limpiar(l)) && ++n >= 2) return true;
  }
  return false;
}

/**
 * El chat como texto para la IA: una línea por mensaje con fecha, quién
 * (NV o el cliente) y el texto. Los mensajes de NV quedan marcados para que
 * se lean como contexto.
 */
export function chatParaIA(chat: ChatLeido): string {
  return chat.mensajes
    .map((x) => {
      const cuando = [x.fecha, x.hora].filter(Boolean).join(" ");
      const quien = x.deNV ? "NV (nosotros)" : x.remitente ? `CLIENTE ${x.remitente}` : "CLIENTE";
      return `[${cuando}] ${quien}: ${x.texto}`;
    })
    .join("\n");
}
