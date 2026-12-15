// Formateo y cálculo de fechas, unificado para todo el sistema.
//
// Hay dos tipos de fechas muy distintos en la app y hay que tratarlos
// distinto:
//
// 1. Fechas "de calendario" (fecha_compromiso): el gerente elige un día
//    en un <input type="date"> y eso se guarda como medianoche UTC de
//    ESE día. No representan un instante real en ningún huso horario —
//    son una fecha nominal — así que siempre hay que leerlas/mostrarlas
//    en UTC. Si se convirtieran al huso de Argentina (UTC-3), la
//    medianoche se corre al día anterior y la fecha queda mal.
// 2. Fechas "con hora real" (cuándo se creó algo, cuándo se registró un
//    evento): estas sí son un instante real y hay que mostrarlas siempre
//    en el huso horario de Argentina, sin importar en qué huso horario
//    esté corriendo el servidor (Vercel corre en UTC) o el navegador del
//    usuario.

const LOCALE = "es-AR";
const ZONA_HORARIA = "America/Argentina/Buenos_Aires";

function pad(n: number) {
  return n.toString().padStart(2, "0");
}

/** Fecha + hora real (notificaciones, historial), siempre en horario de Argentina. */
export function formatFechaHora(
  fecha: string | Date | null | undefined
): string {
  if (!fecha) return "—";
  // hour12: false → "23:29". Sin esto, según el servidor sale "11:29" sin a. m./p. m.
  return new Date(fecha).toLocaleString(LOCALE, { timeZone: ZONA_HORARIA, hour12: false });
}

/** Instante real en horario de Argentina como "dd/mm" y "hh:mm" (ej. "impreso el 24/11 a las 15:20"). */
export function diaYHora(fecha: string | Date): { dia: string; hora: string } {
  const d = new Date(fecha);
  const parte = (o: Intl.DateTimeFormatOptions) => d.toLocaleString(LOCALE, { timeZone: ZONA_HORARIA, hour12: false, ...o });
  return { dia: parte({ day: "2-digit", month: "2-digit" }), hora: parte({ hour: "2-digit", minute: "2-digit" }) };
}

/** Fecha de calendario como "dd/mm" (leída en UTC, como formatFecha). */
export function formatDiaMes(fecha: string | Date | null | undefined): string {
  if (!fecha) return "—";
  return new Date(fecha).toLocaleDateString(LOCALE, { timeZone: "UTC", day: "2-digit", month: "2-digit" });
}

/** Fecha de calendario (fecha_compromiso), leída en UTC — ver nota arriba. */
export function formatFecha(fecha: string | Date | null | undefined): string {
  if (!fecha) return "—";
  return new Date(fecha).toLocaleDateString(LOCALE, { timeZone: "UTC" });
}

/**
 * Clave de día (YYYY-MM-DD) de una fecha_compromiso: lee los componentes
 * UTC directamente (ver nota de arriba), así que da el mismo resultado
 * sin importar si corre en el servidor o en el navegador. Se usa para
 * agrupar/filtrar tareas por día en el Panel y en la lista de Tareas.
 */
export function claveDia(fecha: string | Date): string {
  const d = typeof fecha === "string" ? new Date(fecha) : fecha;
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * Clave de día (YYYY-MM-DD) del momento actual, en el calendario de
 * Argentina. A diferencia de claveDia, acá sí conviene convertir de huso
 * horario, porque "ahora" es un instante real, no una fecha nominal.
 */
export function claveDiaActual(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA_HORARIA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Día (AAAA-MM-DD) en Argentina de un instante (timestamptz). */
export function claveDiaAR(fecha: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA_HORARIA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(typeof fecha === "string" ? new Date(fecha) : fecha);
}
