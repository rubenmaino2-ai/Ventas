import { unzipSync, strFromU8 } from "fflate";
import { read as leerLibroExcel, utils as excelUtils } from "xlsx";
import { chatParaIA, leerChatWhatsapp, pareceChatWhatsapp, type ChatLeido } from "./whatsapp-chat.ts";
import type { BloqueEntrada } from "./lectura-ia.ts";
import { wordATexto, wordViejoATexto } from "./word.ts";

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
 * - Word (.docx, .odt y el .doc viejo): texto con las tablas fila por fila
 *   (word.ts). El .doc se convierte antes con prepararWordViejo.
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
  textoWord?: string | null; // texto de un Word viejo (.doc), ver prepararWordViejo
};

/**
 * El .doc viejo se lee con una función asíncrona: se convierte antes de
 * armarMaterial y el texto queda en textoWord.
 */
export async function prepararWordViejo(archivos: ArchivoBajado[]): Promise<ArchivoBajado[]> {
  return Promise.all(
    archivos.map(async (a) =>
      detectarTipo(a.nombre, a.tipo, a.datos).clase === "doc" ? { ...a, textoWord: await wordViejoATexto(a.datos) } : a
    )
  );
}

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

type TipoImagen = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

export type TipoDetectado =
  | { clase: "zip" }
  | { clase: "texto" }
  | { clase: "pdf" }
  | { clase: "planilla" }
  | { clase: "word" }
  | { clase: "doc" }
  | { clase: "heic" }
  | { clase: "imagen"; media: TipoImagen }
  | { clase: "otro" };

const MIME_ZIP = ["application/zip", "application/x-zip-compressed", "application/x-zip", "multipart/x-zip", "application/zip-compressed"];
const MIME_PLANILLA = [
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.spreadsheet",
  "text/csv",
  "application/csv",
];
const EXT_PLANILLA = ["xlsx", "xlsm", "xls", "csv", "ods"];
const EXT_OFFICE_ZIP = ["xlsx", "xlsm", "ods", "docx", "pptx", "odt"]; // son zip por dentro, pero no son "un .zip"
const EXT_WORD = ["docx", "docm", "dotx", "odt"];
const MIME_WORD = [
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-word.document.macroenabled.12",
  "application/vnd.oasis.opendocument.text",
];

const empieza = (d: Uint8Array, bytes: number[], desde = 0) =>
  d.byteLength >= desde + bytes.length && bytes.every((b, i) => d[desde + i] === b);
const ascii = (d: Uint8Array, desde: number, largo: number) =>
  String.fromCharCode(...d.subarray(desde, Math.min(d.byteLength, desde + largo)));

/**
 * Qué es un archivo, mirando primero el CONTENIDO (los primeros bytes),
 * después el tipo que mandó el navegador y por último la extensión. Así un
 * .zip de WhatsApp entra igual con application/zip (Android),
 * application/x-zip-compressed (Chrome/Edge en Windows) o sin tipo.
 */
export function detectarTipo(nombre: string, tipo: string | null, datos: Uint8Array): TipoDetectado {
  const e = extension(nombre);
  const t = (tipo ?? "").toLowerCase().split(";")[0].trim();

  // 1. Contenido
  if (empieza(datos, [0x50, 0x4b, 0x03, 0x04]) || empieza(datos, [0x50, 0x4b, 0x05, 0x06])) {
    if (["xlsx", "xlsm", "ods"].includes(e) || MIME_PLANILLA.includes(t)) return { clase: "planilla" };
    if (EXT_WORD.includes(e) || MIME_WORD.includes(t)) return { clase: "word" };
    if (EXT_OFFICE_ZIP.includes(e)) return { clase: "otro" };
    return { clase: "zip" };
  }
  if (ascii(datos, 0, 5) === "%PDF-") return { clase: "pdf" };
  if (empieza(datos, [0xff, 0xd8, 0xff])) return { clase: "imagen", media: "image/jpeg" };
  if (empieza(datos, [0x89, 0x50, 0x4e, 0x47])) return { clase: "imagen", media: "image/png" };
  if (ascii(datos, 0, 4) === "GIF8") return { clase: "imagen", media: "image/gif" };
  if (ascii(datos, 0, 4) === "RIFF" && ascii(datos, 8, 4) === "WEBP") return { clase: "imagen", media: "image/webp" };
  if (ascii(datos, 4, 4) === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(ascii(datos, 8, 4))) return { clase: "heic" };
  if (empieza(datos, [0xd0, 0xcf, 0x11, 0xe0])) {
    // Formato viejo de Office (.xls; también .doc): solo la planilla se lee.
    if (e === "xls" || t === "application/vnd.ms-excel") return { clase: "planilla" };
    if (e === "doc" || t === "application/msword") return { clase: "doc" };
    return { clase: "otro" };
  }

  // 2. Tipo del navegador y extensión
  if (MIME_ZIP.includes(t) || e === "zip") return { clase: "zip" };
  if (t === "application/pdf" || e === "pdf") return { clase: "pdf" };
  if (EXT_PLANILLA.includes(e) || MIME_PLANILLA.includes(t)) return { clase: "planilla" };
  if (EXT_WORD.includes(e) || MIME_WORD.includes(t)) return { clase: "word" };
  if (e === "doc" || t === "application/msword") return { clase: "doc" };
  if (e === "heic" || e === "heif" || /heic|heif/.test(t)) return { clase: "heic" };
  if (t === "image/jpeg" || e === "jpg" || e === "jpeg") return { clase: "imagen", media: "image/jpeg" };
  if (t === "image/png" || e === "png") return { clase: "imagen", media: "image/png" };
  if (t === "image/gif" || e === "gif") return { clase: "imagen", media: "image/gif" };
  if (t === "image/webp" || e === "webp") return { clase: "imagen", media: "image/webp" };
  if (t.startsWith("text/plain") || e === "txt" || e === "md") return { clase: "texto" };

  // 3. Sin tipo ni extensión conocida: si es texto legible (sin bytes nulos), se lee como texto.
  if (!t || t === "application/octet-stream") {
    const muestra = datos.subarray(0, 4096);
    if (muestra.byteLength > 0 && !muestra.includes(0)) {
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(muestra.byteLength < 4096 ? muestra : muestra.subarray(0, 4000));
        return { clase: "texto" };
      } catch {
        /* no es texto */
      }
    }
  }
  return { clase: "otro" };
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
  const t = strFromU8(datos).replace(/^\uFEFF/, "");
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

  const agregarImagen = (titulo: string, datos: Uint8Array, tipo: TipoImagen) => {
    if (datos.byteLength > MAX_IMAGEN) {
      avisos.push({ nivel: "amarillo", texto: `${titulo}: la imagen pesa más de 5 MB y no se pudo leer. Subila más chica.` });
      return;
    }
    bloques.push({ type: "text", text: `--- ${titulo} (imagen) ---` });
    bloques.push({ type: "image", source: { type: "base64", media_type: tipo, data: base64(datos) } });
    documentos++;
  };

  const procesar = (
    nombre: string,
    tipo: string | null,
    datos: Uint8Array,
    lectura?: Uint8Array | null,
    dentroDeZip = false,
    textoWord?: string | null
  ) => {
    const d = detectarTipo(nombre, tipo, datos);
    if (d.clase === "zip") {
      if (dentroDeZip) return; // un zip dentro de otro no se abre
      let entradas: Record<string, Uint8Array>;
      try {
        entradas = unzipSync(datos);
      } catch {
        avisos.push({ nivel: "amarillo", texto: `No se pudo descomprimir el .zip "${nombre}" (¿está dañado o incompleto?). Exportá el chat de nuevo.` });
        return;
      }
      // Un Word que vino sin extensión ni tipo (por dentro es un zip).
      if (entradas["word/document.xml"] || (entradas["content.xml"] && entradas["mimetype"])) {
        procesar(`${nombre}.docx`, null, datos, null, dentroDeZip);
        return;
      }
      const nombres = Object.keys(entradas).filter(
        (n) => !n.endsWith("/") && !n.startsWith("__MACOSX/") && !n.split("/").pop()!.startsWith(".")
      );
      // Del chat: el .txt (el .md es igual). Si no hay .txt, el .md.
      const txt = nombres.filter((n) => extension(n) === "txt");
      const chats = txt.length > 0 ? txt : nombres.filter((n) => extension(n) === "md").slice(0, 1);
      const antes = bloques.length;
      for (const n of nombres) {
        const ext = extension(n);
        if (ext === "md" && !chats.includes(n)) continue;
        if (ext === "txt" && !chats.includes(n)) continue;
        // El chat va como texto aunque se llame .md.
        procesar(n.split("/").pop()!, chats.includes(n) ? "text/plain" : null, entradas[n], null, true);
      }
      if (bloques.length === antes && !avisos.some((a) => a.texto.includes("está vacío"))) {
        avisos.push({ nivel: "amarillo", texto: `El .zip "${nombre}" no trae ningún chat ni archivo que se pueda leer.` });
      }
      return;
    }
    if (d.clase === "texto") {
      const contenido = textoDe(datos);
      if (!contenido.trim()) {
        avisos.push({ nivel: "amarillo", texto: `El chat exportado está vacío ("${nombre}"). Exportalo de nuevo desde WhatsApp.` });
        return;
      }
      agregarTexto(nombre, contenido);
    } else if (d.clase === "pdf") {
      agregarPdf(nombre, datos);
    } else if (d.clase === "planilla") {
      try {
        const tabla = planillaATexto(datos, nombre);
        if (tabla.trim()) bloques.push({ type: "text", text: `--- ${nombre} (planilla) ---\n${tabla}` });
        else avisos.push({ nivel: "amarillo", texto: `${nombre}: la planilla está vacía.` });
      } catch {
        avisos.push({ nivel: "amarillo", texto: `${nombre}: no se pudo leer la planilla.` });
      }
    } else if (d.clase === "word") {
      const word = wordATexto(datos);
      if (word === null) avisos.push({ nivel: "amarillo", texto: `${nombre}: no se pudo abrir el Word (¿está dañado?). Pedile al cliente que lo mande en PDF.` });
      else if (!word.texto.trim()) avisos.push({ nivel: "amarillo", texto: `${nombre}: el Word no tiene texto (puede ser una imagen pegada). Guardalo como PDF y subilo.` });
      else bloques.push({ type: "text", text: `--- ${nombre} (documento de Word; las tablas van fila por fila, celdas separadas con " | ") ---\n${word.texto}` });
    } else if (d.clase === "doc") {
      if (textoWord?.trim())
        bloques.push({ type: "text", text: `--- ${nombre} (documento de Word; las tablas van fila por fila, celdas separadas con " | ") ---\n${textoWord}` });
      else
        avisos.push({ nivel: "amarillo", texto: `${nombre}: es un Word viejo (.doc) que no se pudo leer. Abrilo y guardalo como .docx o PDF, y subilo de nuevo.` });
    } else if (d.clase === "heic") {
      if (lectura) agregarImagen(nombre, lectura, "image/jpeg");
      else avisos.push({ nivel: "amarillo", texto: `${nombre}: la foto HEIC no se pudo convertir para leerla. Sacala de nuevo en JPG o mandala como captura.` });
    } else if (d.clase === "imagen") {
      agregarImagen(nombre, datos, d.media);
    } else if (!dentroDeZip || !/\.(opus|mp3|m4a|mp4|vcf|webm)$/i.test(nombre)) {
      avisos.push({ nivel: "info", texto: `${nombre}: tipo de archivo que no se lee (queda guardado como respaldo).` });
    }
  };

  // El cuerpo de un mail va primero (los adjuntos se entienden con él); el texto pegado, al final.
  const titulo = opciones.titulo ?? "Texto pegado";
  if (opciones.primero && textoPegado?.trim()) agregarTexto(titulo, textoPegado.trim().slice(0, MAX_TEXTO));
  for (const a of archivos) procesar(a.nombre, a.tipo, a.datos, a.lectura, false, a.textoWord);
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
