import type { NextRequest } from "next/server";
import { read as leerLibroExcel, utils as excelUtils } from "xlsx";

/**
 * Importaciones del Dragon que manda el .bat de la PC del Dragon
 * (ExportarTodoSZ.bat). Mismo esquema que los importadores de Gestión:
 * header "Authorization: Bearer <DRAGONFISH_IMPORT_SECRET>". Sin la
 * variable configurada, se rechaza todo.
 */
export function autenticarImportacionDragon(request: NextRequest): boolean {
  const secretoEsperado = process.env.DRAGONFISH_IMPORT_SECRET;
  if (!secretoEsperado) return false;
  return (request.headers.get("authorization") ?? "") === `Bearer ${secretoEsperado}`;
}

export type FilaPlanilla = Record<string, string | number>;

/**
 * Lee la primera hoja de un .XLS del Dragon (binario de Crystal Reports o
 * tabla HTML: SheetJS entiende los dos). Columnas por nombre de encabezado.
 * Los números vienen como número (sin pasar por el formato de la planilla).
 */
export function leerPlanilla(buffer: Buffer): FilaPlanilla[] {
  const libro = leerLibroExcel(buffer, { type: "buffer" });
  const hoja = libro.Sheets[libro.SheetNames[0]];
  if (!hoja) return [];
  const filas = excelUtils.sheet_to_json<Record<string, unknown>>(hoja, { defval: "", raw: true });
  return filas.map((fila) => {
    const limpia: FilaPlanilla = {};
    for (const [clave, valor] of Object.entries(fila)) {
      limpia[clave.trim()] = typeof valor === "number" ? valor : String(valor ?? "").trim();
    }
    return limpia;
  });
}

export const texto = (v: string | number | undefined) => String(v ?? "").trim();

/**
 * Número de una celda: ya número, o texto "1.234,56", "1234.56",
 * "17,850.00" (si vienen punto y coma, el de más a la derecha es el decimal).
 */
export function numeroDragon(v: string | number | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = texto(v).replace(/\s/g, "");
  if (!t) return null;
  const coma = t.lastIndexOf(",");
  const punto = t.lastIndexOf(".");
  let n = t;
  if (coma >= 0 && punto >= 0) n = coma > punto ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (coma >= 0) n = t.replace(",", ".");
  const r = Number(n);
  return Number.isFinite(r) ? r : null;
}

/**
 * "01/12/26", "01/12/2026", "2026-12-01" o número de serie de Excel (así
 * viene la Vigencia en el .XLS: 46357 = 01/12/2026) → "2026-12-01".
 * null si no se entiende.
 */
export function fechaDragon(v: string | number | undefined): string | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v < 1) return null;
    // Día 0 de Excel = 30/12/1899 (cuenta el 29/02/1900 que no existió).
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000).toISOString().slice(0, 10);
  }
  const t = texto(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if (!m) return null;
  const anio = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${anio}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}
