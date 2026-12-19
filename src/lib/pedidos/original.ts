import { unzipSync, strFromU8 } from "fflate";
import { read as leerLibroExcel, utils as excelUtils } from "xlsx";
import type { SupabaseClient } from "@supabase/supabase-js";
import { leerChatWhatsapp, pareceChatWhatsapp, type MensajeChat } from "./whatsapp-chat.ts";
import { partirCitado } from "./mail.ts";
import { wordATexto, wordViejoATexto } from "./word.ts";

/**
 * Lo que se muestra a la izquierda de la pantalla de control: el ORIGINAL
 * que mandó el cliente. Chat como burbujas, PDF e imágenes con un link
 * firmado (vence en 1 hora), planillas como tabla.
 */

export type VistaOriginal =
  | {
      tipo: "mail";
      titulo: string;
      de: string;
      para: string | null;
      asunto: string | null;
      fecha: string | null;
      reenviado: string | null; // "Reenviado por … · cliente: …"
      nuevo: string;
      citado: string;
      adjuntos: string[];
      url: null;
    }
  | { tipo: "chat"; titulo: string; mensajes: MensajeChat[]; url: string | null }
  | { tipo: "texto"; titulo: string; texto: string; url: string | null }
  | { tipo: "pdf"; titulo: string; url: string | null }
  | { tipo: "imagen"; titulo: string; url: string | null }
  | { tipo: "planilla"; titulo: string; hojas: { nombre: string; filas: string[][] }[]; url: string | null }
  | { tipo: "otro"; titulo: string; url: string | null };

type Archivo = { nombre: string; tipo: string | null; clase: string; storage_path: string; storage_path_lectura: string | null };

const BUCKET = "pedidos-recibidos";
const MAX_FILAS = 400;

const ext = (n: string) => /\.([a-z0-9]+)$/i.exec(n)?.[1].toLowerCase() ?? "";

function vistaTexto(titulo: string, contenido: string, url: string | null): VistaOriginal {
  return pareceChatWhatsapp(contenido)
    ? { tipo: "chat", titulo, mensajes: leerChatWhatsapp(contenido).mensajes, url }
    : { tipo: "texto", titulo, texto: contenido, url };
}

function vistaPlanilla(titulo: string, datos: Uint8Array, url: string | null): VistaOriginal {
  const libro = leerLibroExcel(datos, { type: "array" });
  const hojas = libro.SheetNames.map((nombre) => ({
    nombre,
    filas: excelUtils
      .sheet_to_json<unknown[]>(libro.Sheets[nombre], { header: 1, defval: "", blankrows: false, raw: false })
      .slice(0, MAX_FILAS)
      .map((f) => f.map((c) => String(c ?? ""))),
  }));
  return { tipo: "planilla", titulo, hojas, url };
}

export type MailOriginal = {
  mail_de: string | null;
  mail_de_nombre: string | null;
  mail_para: string | null;
  mail_asunto: string | null;
  mail_fecha: string | null;
  mail_cuerpo: string | null;
  mail_reenviado: boolean | null;
  mail_remitente_original: string | null;
};

export async function armarOriginal(
  admin: SupabaseClient | null,
  archivos: Archivo[],
  textoPegado: string | null,
  mail: MailOriginal | null = null
): Promise<VistaOriginal[]> {
  const vistas: VistaOriginal[] = [];
  // Mail: primero el cuerpo (hilo citado plegado) con la lista de adjuntos.
  if (mail) {
    const { nuevo, citado } = partirCitado(mail.mail_cuerpo ?? "");
    vistas.push({
      tipo: "mail",
      titulo: "Mail",
      de: mail.mail_de_nombre ? `${mail.mail_de_nombre} <${mail.mail_de ?? ""}>` : (mail.mail_de ?? ""),
      para: mail.mail_para,
      asunto: mail.mail_asunto,
      fecha: mail.mail_fecha,
      reenviado: mail.mail_reenviado
        ? `Lo reenvió alguien de NV · cliente: ${mail.mail_remitente_original ?? "no se encontró el remitente original"}`
        : null,
      nuevo,
      citado,
      adjuntos: archivos.map((a) => a.nombre),
      url: null,
    });
  }
  for (const a of archivos) {
    let url: string | null = null;
    if (admin) {
      const firmada = await admin.storage.from(BUCKET).createSignedUrl(a.storage_path, 3600);
      url = firmada.data?.signedUrl ?? null;
    }
    const e = ext(a.nombre);
    const baja = async (path = a.storage_path) => {
      if (!admin) return null;
      const r = await admin.storage.from(BUCKET).download(path);
      return r.data ? new Uint8Array(await r.data.arrayBuffer()) : null;
    };
    try {
      if (e === "zip") {
        const datos = await baja();
        if (!datos) {
          vistas.push({ tipo: "otro", titulo: a.nombre, url });
          continue;
        }
        const entradas = unzipSync(datos);
        const nombres = Object.keys(entradas).filter((n) => !n.endsWith("/"));
        const chat = nombres.find((n) => ext(n) === "txt") ?? nombres.find((n) => ext(n) === "md");
        if (chat) vistas.push(vistaTexto(a.nombre, strFromU8(entradas[chat]), url));
        else vistas.push({ tipo: "otro", titulo: a.nombre, url });
      } else if (e === "txt" || e === "md") {
        const datos = await baja();
        vistas.push(datos ? vistaTexto(a.nombre, strFromU8(datos), url) : { tipo: "otro", titulo: a.nombre, url });
      } else if (e === "pdf" || a.tipo === "application/pdf") {
        vistas.push({ tipo: "pdf", titulo: a.nombre, url });
      } else if (["xlsx", "xls", "csv", "ods"].includes(e)) {
        const datos = await baja();
        vistas.push(datos ? vistaPlanilla(a.nombre, datos, url) : { tipo: "otro", titulo: a.nombre, url });
      } else if (["docx", "docm", "dotx", "odt"].includes(e)) {
        // Word: se muestra el texto (con las tablas fila por fila); el original se baja con el link.
        const datos = await baja();
        const word = datos ? wordATexto(datos) : null;
        vistas.push(word?.texto ? { tipo: "texto", titulo: a.nombre, texto: word.texto, url } : { tipo: "otro", titulo: a.nombre, url });
      } else if (e === "doc") {
        const datos = await baja();
        const texto = datos ? await wordViejoATexto(datos) : null;
        vistas.push(texto ? { tipo: "texto", titulo: a.nombre, texto, url } : { tipo: "otro", titulo: a.nombre, url });
      } else if (a.clase === "imagen") {
        // HEIC no se ve en la mayoría de los navegadores: se muestra la copia JPG si hay.
        let ver = url;
        if (a.storage_path_lectura && admin && /heic|heif/i.test(e + (a.tipo ?? ""))) {
          const copia = await admin.storage.from(BUCKET).createSignedUrl(a.storage_path_lectura, 3600);
          ver = copia.data?.signedUrl ?? url;
        }
        vistas.push({ tipo: "imagen", titulo: a.nombre, url: ver });
      } else {
        vistas.push({ tipo: "otro", titulo: a.nombre, url });
      }
    } catch {
      vistas.push({ tipo: "otro", titulo: a.nombre, url });
    }
  }
  if (textoPegado?.trim()) vistas.push(vistaTexto("Texto pegado", textoPegado, null));
  return vistas;
}
