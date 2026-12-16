/**
 * Cuándo una ficha de un código del catálogo no se puede enviar, y el aviso
 * (que no bloquea) cuando el largo difiere un poco de la suma de las piezas.
 *
 * - Falta alguna medida, la fuerza o un diámetro → bloquea.
 * - El cárter es igual o más corto que la carrera → bloquea.
 * - Un terminal sin dibujo (no está en TERMINALES) → bloquea.
 * - Las medidas no cierran por más de 5 mm → bloquea.
 * - Más de 1 mm y hasta 5 mm → sale igual (fichaSVG no acota el centro de los
 *   terminales); en pantalla, aviso solo para el usuario.
 */
import { TERMINALES, tieneDibujo } from "./terminales.ts";
import { es } from "./svg.ts";

export type MedidasFicha = {
  largo: number | null;
  carrera: number | null;
  carter: number | null;
  fuerza: number | null;
  dCuerpo: number | null;
  dVastago: number | null;
  tc: string | null;
  tv: string | null;
};

/** Tolerancia: hasta 1 mm se considera que cierra; más de 5 mm bloquea. */
export const CIERRA_MM = 1;
export const BLOQUEA_MM = 5;

export function faltanDibujos(m: Pick<MedidasFicha, "tc" | "tv">): string[] {
  const f: string[] = [];
  for (const k of [m.tc, m.tv]) if (k && !tieneDibujo(k) && !f.includes(k)) f.push(k);
  return f;
}

const num = (n: number | null | undefined) => typeof n === "number" && Number.isFinite(n) && n > 0;

/** Motivo por el que la ficha no se puede armar, o null si se puede. */
export function motivoBloqueo(m: MedidasFicha): string | null {
  const falta: string[] = [];
  if (!num(m.largo)) falta.push("el largo abierto");
  if (!num(m.carrera)) falta.push("la carrera");
  if (!num(m.carter)) falta.push("el cárter");
  if (!num(m.fuerza)) falta.push("la fuerza");
  if (!num(m.dCuerpo)) falta.push("el Ø del cuerpo");
  if (!num(m.dVastago)) falta.push("el Ø del vástago");
  if (!m.tc) falta.push("el terminal cárter");
  if (!m.tv) falta.push("el terminal vástago");
  if (falta.length) return `Falta ${falta.join(", ").replace(/, ([^,]*)$/, " y $1")}. Completalo en Producción.`;
  if (m.carter! <= m.carrera!)
    return `El cárter (${es(m.carter)}) no puede ser más corto que la carrera (${es(m.carrera)}). Corregilo en Producción.`;
  const sin = faltanDibujos(m);
  if (sin.length) return `Falta el dibujo del terminal ${sin.join(" y ")}.`;
  const suma = m.carrera! + m.carter! + TERMINALES[m.tc!].c + TERMINALES[m.tv!].c;
  if (Math.abs(m.largo! - suma) > BLOQUEA_MM)
    return `Las medidas del catálogo no cierran: suman ${es(Math.round(suma * 10) / 10)} y el largo dice ${es(m.largo)}. Corregilo en Producción.`;
  return null;
}

/** Aviso para el usuario (no bloquea) si el largo difiere más de 1 mm. */
export function avisoDiferencia(m: MedidasFicha): string | null {
  if (motivoBloqueo(m)) return null;
  const dif = Math.abs(m.largo! - m.carrera! - m.carter! - TERMINALES[m.tc!].c - TERMINALES[m.tv!].c);
  if (dif <= CIERRA_MM) return null;
  return `El largo del catálogo difiere ${es(Math.round(dif * 10) / 10)} mm de la suma de las piezas.`;
}
