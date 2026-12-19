import { unzipSync, strFromU8 } from "fflate";
import { read as leerLibroExcel, utils as excelUtils } from "xlsx";
import { chatParaIA, leerChatWhatsapp, pareceChatWhatsapp, type ChatLeido } from "./whatsapp-chat.ts";
import type { BloqueEntrada } from "./lectura-ia.ts";

/**
 * Arma lo que se manda a la IA a partir de los archivos subidos (ya bajados
 * de Storage) y del texto pegado:
 * - Chat (.zip de WhatsApp o .txt con formato de chat): se ordena por
 *   mensaje, NV marcado como contexto. Del .zip se usa chat.txt (no el .md)
 *   y también las fotos/PDF que traiga.
 * - PDF: como documento (lo lee aunque sea escaneado).
 * - Imágenes jpg/png/gif/webp: como imagen. HEIC: la copia JPG que hace el
 *   navegador al subir (si no hay, aviso).
 * - Excel/CSV: tabla de texto con SheetJS (todas las hojas).
 *
 * También devuelve los avisos de la carga (ej. documento omitido) y las
 * pistas del cliente que salen solas del chat (remitente, teléfono).
 */

export type ArchivoBajado = {
  nombre: string;
  tipo: string | null;
  clase: string;
  datos: Uint8Array;
  lectura?: Uint8Array | null; // copia JPG de un HEIC
};

export type Aviso = { nivel: "amarillo" | "rojo" | "info"; texto: string };

export type Material = {
  bloques: BloqueEntrada[];
  avisos: Aviso[];
  chat: ChatLeido | null;
  pistas: { telefonos: string[]; contacto_whatsapp: string | null };
};

const MAX_PLANILLA = 60_000; // caracteres por planilla
const MAX_TEXTO = 120_000;
const MAX_PDF = 25 * 1024 * 1024;
const MAX_IMAGEN = 5 * 1024 * 1024; // límite de la API por imagen

export const AVISO_DOCUMENTO_OMITIDO =
  "El chat menciona un documento que no vino. Si es la orden de compra, descargala y subila";

function extension(nombre: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(nombre);
  return m ? m[1].toLowerCase() : "";
}

function tipoImagen(nombre: string, tipo: string | null): "image/jpeg" | "image/png" | "image/gif" | "image/webp" | null {
  const e = extension(nombre);
  const t = (tipo ?? "").toLowerCase();
  if (t === "image/jpeg" || e === "jpg" || e === "jpeg") return "image/jpeg";
  if (t === "image/png" || e === "png") return "image/png";
  if (t === "image/gif" || e === "gif") return "image/gif";
  if (t === "image/webp" || e === "webp") return "image/webp";
  return null;
}

const base64 = (d: Uint8Array) => Buffer.from(d).toString("base64");

export function planillaATexto(datos: Uint8Array, nombre: string): string {
  const libro = leerLibroExcel(datos, { type: "array", raw: extension(nombre) === "csv" ? false : undefined });
  const partes: string[] = [];
  for (const hoja of libro.SheetNames) {
    const csv = excelUtils.sheet_to_csv(libro.Sheets[hoja], { FS: " | ", blankrows: false });
    if (csv.trim()) partes.push(`### Hoja "${hoja}"\n${csv}`);
  }
  const todo = partes.join("\n\n");
  return todo.length > MAX_PLANILLA ? todo.slice(0, MAX_PLANILLA) + "\n[… planilla cortada por largo]" : todo;
}

function textoDe(datos: Uint8Array): string {
  const t = strFromU8(datos);
  return t.length > MAX_TEXTO ? t.slice(-MAX_TEXTO) : t; // del chat interesa lo último
}

export function armarMaterial(
  archivos: ArchivoBajado[],
  textoPegado: string | null,
  opciones: { titulo?: string; primero?: boolean } = {}
): Material {
  const bloques: BloqueEntrada[] = [];
  const avisos: Aviso[] = [];
  let chat: ChatLeido | null = null;
  let documentos = 0; // PDF o imágenes que llegaron a la IA

  const agregarTexto = (titulo: string, contenido: string) => {
    if (pareceChatWhatsapp(contenido)) {
      const leido = leerChatWhatsapp(contenido);
      chat = chat ? { ...leido, mensajes: [...chat.mensajes, ...leido.mensajes] } : leido;
      bloques.push({ type: "text", text: `--- ${titulo} (chat de WhatsApp) ---\n${chatParaIA(leido)}` });
    } else {
      bloques.push({ type: "text", text: `--- ${titulo} ---\n${contenido}` });
    }
  };

  const agregarPdf = (titulo: string, datos: Uint8Array) => {
    if (datos.byteLength > MAX_PDF) {
      avisos.push({ nivel: "amarillo", texto: `${titulo}: el PDF es demasiado grande para leerlo (más de 25 MB).` });
      return;
    }
    bloques.push({ type: "text", text: `--- ${titulo} (PDF) ---` });
    bloques.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: base64(datos) } });
    documentos++;
  };

  const agregarImagen = (titulo: string, datos: Uint8Array, tipo: ReturnType<typeof tipoImagen>) => {
    if (!tipo) return;
    if (datos.byteLength > MAX_IMAGEN) {
      avisos.push({ nivel: "amarillo", texto: `${titulo}: la imagen pesa más de 5 MB y no se pudo leer. Subila más chica.` });
      return;
    }
    bloques.push({ type: "text", text: `--- ${titulo} (imagen) ---` });
    bloques.push({ type: "image", source: { type: "base64", media_type: tipo, data: base64(datos) } });
    documentos++;
  };

  const procesar = (nombre: string, tipo: string | null, datos: Uint8Array, lectura?: Uint8Array | null, dentroDeZip = false) => {
    const e = extension(nombre);
    if (e === "zip" && !dentroDeZip) {
      let entradas: Record<string, Uint8Array>;
      try {
        entradas = unzipSync(datos);
      } catch {
        avisos.push({ nivel: "amarillo", texto: `${nombre}: no se pudo abrir el .zip.` });
        return;
      }
      const nombres = Object.keys(entradas).filter((n) => !n.endsWith("/") && !n.split("/").pop()!.startsWith("."));
      // Del chat: el .txt (el .md es igual). Si no hay .txt, el .md.
      const txt = nombres.filter((n) => extension(n) === "txt");
      const chats = txt.length > 0 ? txt : nombres.filter((n) => extension(n) === "md").slice(0, 1);
      for (const n of nombres) {
        const ext = extension(n);
        if (ext === "md" || (ext === "txt" && !chats.includes(n))) continue;
        procesar(n.split("/").pop()!, null, entradas[n], null, true);
      }
      return;
    }
    if (e === "txt" || e === "md" || (tipo ?? "").startsWith("text/plain")) {
      agregarTexto(nombre, textoDe(datos));
    } else if (e === "pdf" || tipo === "application/pdf") {
      agregarPdf(nombre, datos);
    } else if (["xlsx", "xls", "csv", "ods"].includes(e)) {
      try {
        bloques.push({ type: "text", text: `--- ${nombre} (planilla) ---\n${planillaATexto(datos, nombre)}` });
      } catch {
        avisos.push({ nivel: "amarillo", texto: `${nombre}: no se pudo leer la planilla.` });
      }
    } else if (e === "heic" || e === "heif" || /heic|heif/i.test(tipo ?? "")) {
      if (lectura) agregarImagen(nombre, lectura, "image/jpeg");
      else avisos.push({ nivel: "amarillo", texto: `${nombre}: la foto HEIC no se pudo convertir para leerla. Sacala de nuevo en JPG o mandala como captura.` });
    } else if (tipoImagen(nombre, tipo)) {
      agregarImagen(nombre, datos, tipoImagen(nombre, tipo));
    } else if (!dentroDeZip || !/\.(opus|mp3|m4a|mp4|vcf|webm)$/i.test(nombre)) {
      avisos.push({ nivel: "info", texto: `${nombre}: tipo de archivo que no se lee (queda guardado como respaldo).` });
    }
  };

  // El cuerpo de un mail va primero (los adjuntos se entienden con él); el texto pegado, al final.
  const titulo = opciones.titulo ?? "Texto pegado";
  if (opciones.primero && textoPegado?.trim()) agregarTexto(titulo, textoPegado.trim().slice(0, MAX_TEXTO));
  for (const a of archivos) procesar(a.nombre, a.tipo, a.datos, a.lectura);
  if (!opciones.primero && textoPegado?.trim()) agregarTexto(titulo, textoPegado.trim().slice(-MAX_TEXTO));

  const c = chat as ChatLeido | null;
  if (c?.documentoOmitido && documentos === 0) {
    avisos.push({ nivel: "amarillo", texto: AVISO_DOCUMENTO_OMITIDO });
  }

  // Pistas que salen solas del chat: el remitente del cliente.
  const contacto = c?.remitentesCliente.find((r) => !/^\+?[\d\s().-]+$/.test(r)) ?? null;
  return {
    bloques,
    avisos,
    chat: c,
    pistas: { telefonos: c?.telefonos ?? [], contacto_whatsapp: contacto },
  };
}
