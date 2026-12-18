import { unzipSync } from "fflate";
import * as XLSX from "xlsx";

/**
 * Archivos de un pedido recibido: tipo, .zip del chat, planillas.
 * Corre solo en el servidor.
 */

export const BUCKET_PEDIDOS = "pedidos-recibidos";

export type TipoArchivo = "chat" | "texto" | "pdf" | "imagen" | "planilla" | "zip" | "otro";

const EXT_IMAGEN = ["jpg", "jpeg", "png", "heic", "heif", "webp", "gif"];
const EXT_PLANILLA = ["xlsx", "xls", "csv", "ods"];

export function extension(nombre: string) {
  const m = /\.([a-z0-9]{1,5})$/i.exec(nombre);
  return m ? m[1].toLowerCase() : "";
}

export function tipoDeArchivo(nombre: string, mime?: string | null): TipoArchivo {
  const ext = extension(nombre);
  const m = (mime ?? "").toLowerCase();
  if (ext === "zip" || m.includes("zip")) return "zip";
  if (ext === "pdf" || m === "application/pdf") return "pdf";
  if (EXT_IMAGEN.includes(ext) || m.startsWith("image/")) return "imagen";
  if (EXT_PLANILLA.includes(ext) || m.includes("spreadsheet") || m.includes("excel") || m === "text/csv") return "planilla";
  if (ext === "txt" || ext === "md" || m.startsWith("text/")) return "texto";
  return "otro";
}

export function mimeDe(nombre: string, mime?: string | null): string {
  if (mime) return mime;
  const ext = extension(nombre);
  const tabla: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    heic: "image/heic",
    heif: "image/heif",
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xls: "application/vnd.ms-excel",
    zip: "application/zip",
  };
  return tabla[ext] ?? "application/octet-stream";
}

/** Nombre seguro para la ruta del bucket (sin acentos ni símbolos raros). */
export function nombreSeguro(nombre: string) {
  const limpio = nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "");
  return (limpio || "archivo").slice(-80);
}

export type ArchivoDeZip = { nombre: string; datos: Uint8Array };

/**
 * Contenido de un .zip (chat exportado). Ignora carpetas y archivos ocultos
 * de macOS. Si trae chat.txt y chat.md iguales, se queda con el .txt.
 */
export function abrirZip(datos: Uint8Array): ArchivoDeZip[] {
  const todo = unzipSync(datos);
  let lista = Object.entries(todo)
    .filter(([n, d]) => !n.endsWith("/") && !n.startsWith("__MACOSX") && !/(^|\/)\./.test(n) && d.length > 0)
    .map(([n, d]) => ({ nombre: n.split("/").pop() || n, datos: d }));
  const txt = lista.filter((a) => extension(a.nombre) === "txt").map((a) => a.nombre.replace(/\.txt$/i, ""));
  lista = lista.filter((a) => !(extension(a.nombre) === "md" && txt.includes(a.nombre.replace(/\.md$/i, ""))));
  return lista;
}

/** Texto de un archivo de texto (UTF-8; si no, Latin-1). */
export function textoDe(datos: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(datos);
  if (!utf8.includes("\uFFFD")) return utf8.replace(/^\uFEFF/, "");
  return new TextDecoder("latin1").decode(datos);
}

export type Hoja = { nombre: string; filas: string[][] };

/** Planilla (xlsx, xls, csv) → hojas con filas de texto. */
export function leerPlanilla(datos: Uint8Array, maxFilas = 500): Hoja[] {
  const libro = XLSX.read(datos, { type: "array", cellDates: true });
  return libro.SheetNames.map((nombre) => {
    const hoja = libro.Sheets[nombre];
    const filas = XLSX.utils.sheet_to_json<unknown[]>(hoja, { header: 1, raw: false, defval: "", blankrows: false });
    return {
      nombre,
      filas: filas
        .slice(0, maxFilas)
        .map((f) => (f as unknown[]).map((c) => (c === null || c === undefined ? "" : String(c).trim())))
        .filter((f) => f.some((c) => c !== "")),
    };
  }).filter((h) => h.filas.length > 0);
}

/** Hojas → texto tabla para la IA (columnas separadas por " | "). */
export function planillaParaIA(hojas: Hoja[]): string {
  return hojas
    .map((h) => `Hoja "${h.nombre}":\n` + h.filas.map((f) => f.join(" | ")).join("\n"))
    .join("\n\n");
}
