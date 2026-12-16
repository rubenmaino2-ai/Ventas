/**
 * Cálculo de un producto a desarrollar (copia de calcularDesarrollo de
 * ficha.js, sin cambiar fórmulas). Único cambio: los topes de fuerza por
 * vástago salen de Configuración (`tope_vastago_8/10/12`); por defecto son
 * los mismos del prototipo (650 / 1000 / 2000 N).
 *
 * Cárter mínimo = carrera + 35 mm con vástago Ø 8 y Ø 10, carrera + 60 mm en
 * GG (Ø 12,45) y EG (Ø 16). Solo para productos a desarrollar: no se aplica a
 * los códigos que ya existen.
 */
import { TERMINALES as TER } from "./terminales.ts";
import { es } from "./svg.ts";

export type Linea = { dVastago: number; dCuerpo: number; tope: number; holgura: number; roscas: string[] };
export type TopesFicha = { d8: number; d10: number; d12: number };
export const TOPES_FICHA_DEFECTO: TopesFicha = { d8: 650, d10: 1000, d12: 2000 };

export function lineas(t: TopesFicha = TOPES_FICHA_DEFECTO): Linea[] {
  return [
    { dVastago: 8, dCuerpo: 18.5, tope: t.d8, holgura: 35, roscas: ["RM8"] },
    { dVastago: 10, dCuerpo: 22, tope: t.d10, holgura: 35, roscas: ["RM8", "3/8"] },
    { dVastago: 12.45, dCuerpo: 28.3, tope: t.d12, holgura: 60, roscas: ["3/8"] }, // GG
    { dVastago: 16, dCuerpo: 33, tope: t.d12, holgura: 60, roscas: ["3/8"] }, // EG
  ];
}
export const LINEAS = lineas();

/** Diámetros de vástago que se pueden elegir (Ø 8, 10, 12,45 GG, 16 EG). */
export const DIAMETROS_VASTAGO = LINEAS.map((l) => l.dVastago);

export type EntradaDesarrollo = {
  largo: number;
  carrera: number;
  fuerza: number;
  tc: string;
  tv: string;
  /** Vacío = según la fuerza. */
  dVastago?: number | null;
};

export type ResultadoDesarrollo = {
  errores: string[];
  avisos: string[];
  carter?: number;
  dCuerpo?: number;
  dVastago?: number;
};

/** Devuelve cárter, diámetros, errores (bloquean) y avisos (no bloquean). */
export function calcularDesarrollo(e: EntradaDesarrollo, topes: TopesFicha = TOPES_FICHA_DEFECTO): ResultadoDesarrollo {
  const LS = lineas(topes);
  const errores: string[] = [],
    avisos: string[] = [];
  if (![e.largo, e.carrera, e.fuerza].every((n) => n > 0)) return { errores: ["Faltan largo abierto, carrera o fuerza."], avisos };
  if (!e.tc || !e.tv) return { errores: ["Elegí los dos terminales."], avisos };
  const sinDibujo = [e.tc, e.tv].filter((k, i, a) => !Object.hasOwn(TER, k) && a.indexOf(k) === i);
  if (sinDibujo.length) return { errores: sinDibujo.map((k) => `Falta el dibujo del terminal ${k}.`), avisos };
  const minima = LS.find((l) => e.fuerza <= l.tope);
  if (!minima) return { errores: [`La fuerza pasa el máximo de ${LS[LS.length - 1].tope} N.`], avisos };
  const l = (e.dVastago ? LS.find((x) => x.dVastago == e.dVastago) : null) ?? minima;
  if (e.fuerza > l.tope) errores.push(`El vástago de Ø ${es(l.dVastago)} llega hasta ${l.tope} N.`);
  const carter = Math.round((e.largo - e.carrera - TER[e.tc].c - TER[e.tv].c) * 10) / 10;
  const minCarter = e.carrera + l.holgura;
  if (carter < minCarter)
    errores.push(
      `No entra: para esa carrera y esos terminales, el largo abierto tiene que ser de ${es(Math.ceil(minCarter + e.carrera + TER[e.tc].c + TER[e.tv].c))} mm o más.`
    );
  for (const [k, lado] of [
    [e.tc, "cárter"],
    [e.tv, "vástago"],
  ] as const)
    if (!TER[k].r.some((r) => l.roscas.includes(r)))
      avisos.push(
        `El terminal ${k} (${lado}) lleva rosca ${TER[k].r.join(" o ")} y el vástago de Ø ${es(l.dVastago)} usa ${l.roscas.join(" o ")}. Revisalo con el técnico.`
      );
  return { errores, avisos, carter, dCuerpo: l.dCuerpo, dVastago: l.dVastago };
}

/** Ø del vástago que corresponde a una fuerza (null si pasa el máximo). */
export function vastagoPorFuerza(fuerza: number, topes: TopesFicha = TOPES_FICHA_DEFECTO): number | null {
  if (!(fuerza > 0)) return null;
  return lineas(topes).find((l) => fuerza <= l.tope)?.dVastago ?? null;
}
