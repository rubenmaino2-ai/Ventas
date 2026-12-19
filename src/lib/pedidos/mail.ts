/**
 * Mails de la casilla de pedidos (pedidos.resortesnv@gmail.com).
 * Funciones puras: se prueban con `npm run test:pedidos`.
 *
 * - Qué adjuntos se guardan (las imágenes chiquitas de las firmas no).
 * - Quién es el cliente: el remitente, o si lo reenvió alguien de NV, el
 *   remitente ORIGINAL que aparece dentro del cuerpo.
 * - El texto que va a la IA (encabezado + cuerpo) y el cuerpo partido en
 *   "lo nuevo" y "el hilo citado" para la pantalla.
 */

/** Las imágenes de menos de 5 KB son logos de firma (image001.jpg…): no se suben. */
export const FIRMA_MAX_BYTES = 5 * 1024;

export type Clase = "chat" | "pdf" | "imagen" | "planilla" | "texto" | "otro";

export function claseAdjunto(nombre: string, tipo: string | null | undefined): Clase {
  const n = nombre.toLowerCase();
  const t = (tipo ?? "").toLowerCase();
  if (n.endsWith(".zip")) return "chat";
  if (n.endsWith(".pdf") || t === "application/pdf") return "pdf";
  if (/\.(xlsx|xls|csv|ods)$/.test(n)) return "planilla";
  if (n.endsWith(".txt")) return "texto";
  if (t.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp|gif)$/.test(n)) return "imagen";
  return "otro";
}

/** true = no se sube (logo de firma, o archivos de firma digital/calendario). */
export function adjuntoIgnorado(a: { nombre: string; tipo?: string | null; tamano?: number | null }): boolean {
  const n = a.nombre.toLowerCase();
  if (/\.(p7s|ics|vcf)$/.test(n) || n === "winmail.dat") return true;
  return claseAdjunto(a.nombre, a.tipo) === "imagen" && (a.tamano ?? 0) < FIRMA_MAX_BYTES;
}

const DOMINIOS_GENERICOS = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.com.ar", "outlook.com", "outlook.com.ar", "live.com",
  "live.com.ar", "msn.com", "yahoo.com", "yahoo.com.ar", "icloud.com", "me.com", "mac.com", "aol.com",
  "protonmail.com", "proton.me", "fibertel.com.ar", "speedy.com.ar", "arnet.com.ar", "ciudad.com.ar",
]);

export const esDeNV = (email: string, casilla?: string | null) => {
  const e = email.toLowerCase();
  return e.endsWith("@resortesnv.com.ar") || (!!casilla && e === casilla.toLowerCase());
};

export function dominioDe(email: string | null | undefined): string | null {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})$/i.exec((email ?? "").trim());
  return m ? m[1].toLowerCase() : null;
}

/** Dominio que sirve como pista del cliente (no gmail, hotmail… ni NV). */
export function dominioPista(email: string | null | undefined): string | null {
  const d = dominioDe(email);
  if (!d || DOMINIOS_GENERICOS.has(d) || d.endsWith("resortesnv.com.ar")) return null;
  return d;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/**
 * Remitente original de un mail reenviado: el primer "De:" / "From:" /
 * "El … escribió:" / "On … wrote:" del cuerpo cuyo mail no sea de NV.
 * Acepta `De: Nombre <mail>`, `De: Nombre [mailto:mail]`, `De: mail`.
 */
export function remitenteOriginal(cuerpo: string, casilla?: string | null): string | null {
  const lineas = cuerpo.split(/\r?\n/);
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i].replace(/^[>\s*]+/, "");
    let candidata: string | null = null;
    if (/^(de|from|remitente)\s*:/i.test(l)) candidata = l;
    else if (/^(el|on)\s.+/i.test(l)) {
      // "El jue, 18 dic 2026 a las 10:15, Juan <juan@x.com> escribió:" (puede cortarse en 2 líneas)
      const junto = (l + " " + (lineas[i + 1] ?? "").replace(/^[>\s*]+/, "")).trim();
      if (/(escribió|wrote)\s*:?\s*$/i.test(l) || /(escribió|wrote)\s*:?\s*$/i.test(junto)) candidata = junto;
    }
    if (!candidata) continue;
    const m = EMAIL.exec(candidata);
    if (m && !esDeNV(m[0], casilla)) return m[0].toLowerCase();
  }
  return null;
}

export type DatosMail = {
  de: string | null;
  de_nombre: string | null;
  para: string | null;
  asunto: string | null;
  fecha: string | null;
  cuerpo: string | null;
  reenviado: boolean;
  remitente_original: string | null;
};

/** Pistas del cliente que salen solas del mail (se suman a las de la IA). */
export function pistasMail(m: DatosMail, casilla?: string | null): { emails: string[]; dominios: string[] } {
  const cliente = m.reenviado ? m.remitente_original : m.de;
  if (!cliente || esDeNV(cliente, casilla)) return { emails: [], dominios: [] };
  const d = dominioPista(cliente);
  return { emails: [cliente.toLowerCase()], dominios: d ? [d] : [] };
}

/** Mails de NV o de la casilla fuera de las pistas (no son del cliente). */
export function limpiarEmails(emails: string[], casilla?: string | null, deNV: string[] = []): string[] {
  const fuera = new Set(deNV.map((e) => e.toLowerCase()));
  return [...new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e && !esDeNV(e, casilla) && !fuera.has(e)))];
}

const MAX_CUERPO_IA = 60_000;

/** Lo que lee la IA del mail: encabezado y cuerpo (con el hilo citado, que es contexto). */
export function mailParaIA(m: DatosMail): string {
  const enc = [
    `De: ${m.de_nombre ? `${m.de_nombre} <${m.de ?? ""}>` : (m.de ?? "")}`,
    m.para && `Para: ${m.para}`,
    m.fecha && `Fecha: ${m.fecha}`,
    m.asunto && `Asunto: ${m.asunto}`,
    m.reenviado &&
      `(Lo reenvió alguien de NV: el cliente es el remitente original${m.remitente_original ? ` ${m.remitente_original}` : ""}, no quien reenvió.)`,
  ].filter(Boolean);
  const cuerpo = (m.cuerpo ?? "").trim();
  const corto = cuerpo.length > MAX_CUERPO_IA ? cuerpo.slice(0, MAX_CUERPO_IA) + "\n[… mail cortado por largo]" : cuerpo;
  return `${enc.join("\n")}\n\n${corto}`;
}

const INICIO_CITADO = [
  /^-{2,}\s*(mensaje reenviado|forwarded message|mensaje original|original message)\s*-{2,}/i,
  /^_{5,}\s*$/,
  /^(el|on)\s.+(escribió|wrote)\s*:?\s*$/i,
  /^(de|from)\s*:\s*.+@/i,
  /^>/,
];

/**
 * Parte el cuerpo en lo nuevo (lo que escribió quien mandó este mail) y el
 * hilo citado o reenviado (que en pantalla va plegado).
 */
export function partirCitado(cuerpo: string): { nuevo: string; citado: string } {
  const lineas = cuerpo.replace(/\r\n/g, "\n").split("\n");
  const i = lineas.findIndex((l, n) => {
    const t = l.trim();
    if (INICIO_CITADO.some((re) => re.test(t))) return true;
    // "El jue, 18 dic 2026, Juan <juan@x.com>" + "escribió:" en la línea siguiente
    return /^(el|on)\s/i.test(t) && /^(escribió|wrote)\s*:?\s*$/i.test((lineas[n + 1] ?? "").trim());
  });
  if (i < 0) return { nuevo: cuerpo.trim(), citado: "" };
  return { nuevo: lineas.slice(0, i).join("\n").trim(), citado: lineas.slice(i).join("\n").trim() };
}
