/**
 * Formato argentino para pantalla y PDF: $ 1.234,56 · 2,5 · 07/12/2026.
 * Las fechas de calendario llegan como "AAAA-MM-DD" y se formatean sin pasar
 * por Date (así no se corren de día por el huso horario).
 */

const NUMERO_2 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NUMERO_LIBRE = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

/** $ 1.234,56 */
export function formatPesos(valor: number | string | null | undefined): string {
  const n = Number(valor ?? 0);
  const texto = NUMERO_2.format(Math.abs(n));
  return `${n < 0 ? "-" : ""}$ ${texto}`;
}

/** Cantidades y medidas: 2 · 2,5 · 1.250 */
export function formatNumero(valor: number | string | null | undefined): string {
  if (valor === null || valor === undefined || valor === "") return "";
  return NUMERO_LIBRE.format(Number(valor));
}

/** Porcentaje: 21 % · 7,5 % */
export function formatPorcentaje(valor: number | string | null | undefined): string {
  return `${formatNumero(valor ?? 0)} %`;
}

/** "2026-12-07" → "07/12/2026" */
export function formatFechaISO(fecha: string | null | undefined): string {
  if (!fecha) return "—";
  const [a, m, d] = fecha.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}

/** Suma días a una fecha "AAAA-MM-DD" (en UTC, fecha de calendario). */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (Number.isFinite(dias) ? dias : 0));
  return d.toISOString().slice(0, 10);
}

/**
 * Lee un número escrito a mano. Acepta "15,50", "1.234,56", "15.50" y
 * "1234". Con coma: la coma es el decimal y los puntos son de miles. Sin
 * coma: un único punto con 1 o 2 decimales es el decimal; si no, son miles.
 */
export function leerNumero(texto: string | number | null | undefined): number | null {
  if (texto === null || texto === undefined) return null;
  if (typeof texto === "number") return Number.isFinite(texto) ? texto : null;
  let t = texto.trim().replace(/\$|\s/g, "");
  if (!t) return null;
  if (t.includes(",")) {
    t = t.replace(/\./g, "").replace(",", ".");
  } else if (!/^-?\d+\.\d{1,2}$/.test(t)) {
    t = t.replace(/\./g, "");
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Redondeo a centavos, igual que la base (round(x, 2)). */
export function redondear2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
