/**
 * Terminales con dibujo (copia de ficha.js, sin cambiar formas ni medidas).
 *
 * n: nombre para el cliente, d: detalle, t: forma, c: mm que suma al largo
 * (del centro a la base), p: largo del perno roscado si lleva, r: roscas en
 * que existe (RM8, 3/8).
 *
 * Un terminal que no está acá no tiene dibujo: su ficha no se puede armar.
 */

export type FormaTerminal = "s" | "f" | "p" | "q" | "o" | "k" | "g" | "i" | "e";
export type Terminal = { n: string; c: number; d: string; t: FormaTerminal; p?: number; r: string[] };

export const TERMINALES: Record<string, Terminal> = {
  "5R": { n: "Rótula fija", c: 20, d: "Perno M8x1,25 x 16, con tuerca", t: "f", p: 16, r: ["RM8"] },
  "19": { n: "Rótula esférica Ø 19", c: 25, d: "Perno M8x1,25 x 18, con tuerca", t: "e", p: 18, r: ["RM8"] },
  "4R": { n: "Rótula plástica", c: 18, d: "Sin perno", t: "q", r: ["RM8"] },
  "20": { n: "Rótula plástica", c: 18, d: "Perno M8x1,25 x 16, con tuerca", t: "q", p: 16, r: ["RM8"] },
  "01": { n: "Ojal", c: 30, d: "Agujero Ø 8, espesor 5", t: "o", r: ["RM8"] },
  "1R": { n: "Ojal", c: 30, d: "Agujero Ø 8, espesor 5", t: "o", r: ["3/8"] },
  "3R": { n: "Ojal corto", c: 20, d: "Agujero Ø 8, espesor 5", t: "k", r: ["RM8"] },
  "14": { n: "Ojal grueso", c: 18, d: "Agujero Ø 8, espesor 12", t: "g", r: ["3/8"] },
  "25": { n: "Ojal grueso", c: 18, d: "Agujero Ø 10, espesor 12", t: "g", r: ["3/8"] },
  "16": { n: "Rótula inclinada", c: 20, d: "Sin perno", t: "i", r: ["RM8"] },
  // El prototipo le ponía perno; en Producción el 41 es la misma rótula que el 16, sin perno.
  "41": { n: "Rótula inclinada", c: 20, d: "Sin perno", t: "i", r: ["RM8"] },
  ST: { n: "Sin terminal", c: 0, d: "Punta roscada", t: "s", r: ["RM8", "3/8"] },
};

export const tieneDibujo = (k: string | null | undefined): k is string => !!k && Object.hasOwn(TERMINALES, k);

/** Escala y desplazamiento de cada forma dentro de la lupa. */
export const VIS: Record<string, [number, number, number]> = {
  i: [4, 4, -1],
  s: [5, -6, 0],
  f: [3.4, 5.5, 8.5],
  p: [4.3, 3.5, -2],
  q: [4.3, 2.5, -1],
  o: [3.4, 10.6, 5],
  k: [3.4, 5.6, 5],
  g: [3.4, 4.5, 5.5],
  e: [2.9, 7.75, 11.5],
};

const hueco = `<circle r="4.5" fill="#f2f4f0" stroke="#6d746a" stroke-width=".25"/><circle r="4" fill="#fff" stroke="#4c524a" stroke-width=".35"/>`;
const pz = (d: string, f: string, c = "#6d746a") => `<path d="${d}" fill="url(#${f})" stroke="${c}" stroke-width=".3"/>`;
const cil = (a: number, n: number, f = "va") => pz(`M${a}-5.2H${a + 1.2}V-6H${n - 1}L${n}-5V5L${n - 1} 6H${a + 1.2}V5.2H${a}Z`, f);
const bola = (y: number) => `<circle cy="${y}" r="5" fill="none" stroke="#c3c9c0" stroke-width=".4" stroke-dasharray="1.3 .9"/>`;
const oculto = (h: number, c = "#4c524a") => `<path d="M-4 ${-h}V${h}M4 ${-h}V${h}" stroke="${c}" stroke-width=".35" stroke-dasharray="1 .7"/>`;
const perno = (n: number, y0 = 4) => {
  const a = y0 + 8.3,
    z = a + n;
  return `<rect x="-3.2" y="${y0}" width="6.4" height="4" fill="url(#ph)"/><rect x="-5.5" y="${y0 + 3.5}" width="11" height="4.8" rx=".8" fill="url(#ph)" stroke="#6d746a" stroke-width=".25"/><path d="M-4 ${a}H4V${z - 1.3}L2.8 ${z}H-2.8L-4 ${z - 1.3}Z" fill="url(#ph)"/><path d="${Array.from(
    { length: Math.floor((n - 2) / 1.25) },
    (_, i) => `M-4 ${(a + 1 + i * 1.25).toFixed(2)}L4 ${(a + 1.5 + i * 1.25).toFixed(2)}`
  ).join("")}" stroke="#5a6158" stroke-width=".4"/>`;
};

/** Formas de frente y, con "c", en corte (vista de canto, para la lupa). */
export const forma: Record<string, string> = {
  s: `<rect x="-12" y="-4" width="12.5" height="8" rx=".8" fill="url(#va)"/><path d="${Array.from(
    { length: 8 },
    (_, i) => `M${-11 + i * 1.4}-4L${-10.4 + i * 1.4} 4`
  ).join("")}" stroke="#5a6158" stroke-width=".4"/>`,
  f:
    cil(7.6, 20) +
    pz("M-7-7H7L8-6.2V4.8H-8V-6.2Z", "va") +
    `<path d="M-1.7 4.6V-2.2A1.7 1.7 0 0 1 1.7-2.2V4.6Z" fill="#5c635a"/><path d="M-1.6-1.6A1.6 1.6 0 0 1 1.6-1.6Z" fill="#eef1ec"/>`,
  p:
    pz("M-3.5-9.5H14.5Q18-9.5 18-6V6Q18 9.5 14.5 9.5H-4Q-11 9.5-11 2.5V-2.5Q-11-9.5-3.5-9.5Z", "pl", "#111") +
    bola(4.5) +
    `<rect x="-4.8" y="-10.2" width="9.6" height="12" rx=".5" fill="url(#cl)" stroke="#000" stroke-width=".25"/>`,
  q:
    `<path d="M-11.5 6V10.2A1.2 1.2 0 0 0-8.8 10.6L-8.2 8.6L-9 6Z" fill="#1c1f1b"/>` +
    pz("M-11.8-5.5H-5L-2-6.7H17Q18-6.7 18-5.7V5.7Q18 6.7 17 6.7H-2L-11 6.3Q-13 6.2-13 5V-4.3Q-13-5.5-11.8-5.5Z", "pl", "#111") +
    `<path d="M-13 .6H18" stroke="#6a7067" stroke-width=".3"/>` +
    bola(2.6),
  i:
    pz("M19.3 7.6C18.8 8.4 17.4 9.0 16.4 9.3C15.4 9.6 13.7 9.6 12.5 9.4C11.3 9.2 9.4 8.1 8.0 7.9C6.6 7.7 4.2 8.3 2.5 8.1C0.8 7.9 -1.9 7.3 -3.6 6.7C-5.3 6.1 -8.5 5.0 -9.7 4.2C-10.9 3.4 -11.8 2.2 -12.0 1.1C-12.2 0.0 -11.6 -1.9 -11.1 -3.3C-10.6 -4.7 -9.4 -7.8 -8.6 -8.9C-7.8 -10.0 -6.4 -10.8 -5.3 -11.1C-4.2 -11.4 -2.5 -11.0 -0.8 -10.7C0.9 -10.4 4.2 -9.2 6.7 -8.9C9.2 -8.6 14.6 -9.2 16.4 -8.9C18.2 -8.6 18.9 -7.9 19.4 -6.9C19.9 -5.9 19.9 -3.5 20.0 -2.0C20.1 -0.5 20.1 2.5 20.0 3.9C19.9 5.3 19.8 6.8 19.3 7.6Z", "pl", "#111") +
    `<path d="M-4-1.6L3.6.4L6.5-8.9L-1.4-10.8Z" fill="url(#cl)" stroke="#000" stroke-width=".25"/><circle cx="-.6" cy="2.2" r="5" fill="none" stroke="#c3c9c0" stroke-width=".4" stroke-dasharray="1.3 .9"/>`,
  o: cil(11.4, 30) + pz("M-7.3-7.5H10.4L11.8-6.2V6.2L10.4 7.5H-7.3L-8.8 6V-6Z", "ne") + hueco,
  oc: cil(11.4, 30) + pz("M-8.3-2.5H11.8V2.5H-8.3L-8.8 2V-2Z", "ac") + oculto(2.5),
  k: cil(8.2, 20) + pz("M-6-6.7H7.8L9-5.9V5.9L7.8 6.7H-6L-7.7 5V-5Z", "ne") + hueco,
  kc: cil(8.2, 20) + pz("M-7.2-2.5H8.6V2.5H-7.2L-7.7 2V-2Z", "ac") + oculto(2.5),
  g: pz("M8-7L10-6H17.2L18-5.2V5.2L17.2 6H10L8 7Z", "va") + pz("M-5.8-8H6L9-5.8V5.8L6 8H-5.8L-9 4.8V-4.8Z", "ne") + hueco,
  e:
    cil(8.6, 25, "ac") +
    `<rect x="9.9" y="-6.6" width="1.5" height="13.2" rx=".5" fill="#1c1f1b"/>` +
    pz("M-7.1 6.3A9.5 9.5 0 1 1 7.1 6.3Z", "ac") +
    `<circle r="6.5" fill="none" stroke="#c3c9c0" stroke-width=".4" stroke-dasharray="1.3 .9"/>`,
  gc: cil(8.2, 18) + pz("M-6.5-6.2H9V6.2H-6.5L-9 5V-5Z", "va") + oculto(6.2),
};

/** Terminal k dibujado en (x, y), escala s, d = 1 (cárter) o −1 (vástago, espejado). */
export const ter = (k: string, x: number, y: number, s: number, d: number) => {
  const q = TERMINALES[k];
  return `<g transform="translate(${x} ${y}) scale(${s * d} ${s})">${!q.p ? "" : q.t == "i" ? `<g transform="rotate(14)">${perno(q.p, 6.6)}</g>` : perno(q.p, q.t == "q" ? 6.2 : q.t == "e" ? 6.3 : 4)}${forma[q.t]}</g>`;
};

export const ag = "M4 0A4 4 0 1 0-4 0A4 4 0 1 0 4 0";

/** Silueta (para la posición cerrado, punteada). */
export const silu: Record<FormaTerminal, string> = {
  i: "M19.3 7.6C18.8 8.4 17.4 9.0 16.4 9.3C15.4 9.6 13.7 9.6 12.5 9.4C11.3 9.2 9.4 8.1 8.0 7.9C6.6 7.7 4.2 8.3 2.5 8.1C0.8 7.9 -1.9 7.3 -3.6 6.7C-5.3 6.1 -8.5 5.0 -9.7 4.2C-10.9 3.4 -11.8 2.2 -12.0 1.1C-12.2 0.0 -11.6 -1.9 -11.1 -3.3C-10.6 -4.7 -9.4 -7.8 -8.6 -8.9C-7.8 -10.0 -6.4 -10.8 -5.3 -11.1C-4.2 -11.4 -2.5 -11.0 -0.8 -10.7C0.9 -10.4 4.2 -9.2 6.7 -8.9C9.2 -8.6 14.6 -9.2 16.4 -8.9C18.2 -8.6 18.9 -7.9 19.4 -6.9C19.9 -5.9 19.9 -3.5 20.0 -2.0C20.1 -0.5 20.1 2.5 20.0 3.9C19.9 5.3 19.8 6.8 19.3 7.6Z",
  s: "M-12-4H0V4H-12Z",
  o: "M-8.8-7.5H11.8V-6H30V6H11.8V7.5H-8.8Z" + ag,
  k: "M-7.7-6.7H9V-6H20V6H9V6.7H-7.7Z" + ag,
  g: "M-9-8H9V-6H18V6H9V8H-9Z" + ag,
  f: "M-8-7H8V-6H20V6H8V4.8H5.5V12.3H4V28.3H-4V12.3H-5.5V4.8H-8Z",
  p: "M-3.5-9.5H18V9.5H-4Q-11 9.5-11 2.5V-2.5Q-11-9.5-3.5-9.5Z",
  q: "M-13-6H18V6.7H-13Z",
  e: "M-6-9.5H6Q9.5-9.5 9.5-6H25V6H7.1V6.3H5.5V32.6H-5.5V6.3H-7.1Q-9.5 4-9.5 0V-6Q-9.5-9.5-6-9.5Z",
};

/** Cuánto baja el terminal por debajo del eje (para las líneas de referencia). */
export const bajaDe = (k: string) => {
  const q = TERMINALES[k];
  return q.p ? (q.t == "q" ? 16.5 : q.t == "e" ? 16.3 : 14) + q.p : { i: 11, s: 6, p: 11, q: 12, o: 9, k: 8, g: 10, f: 0, e: 10 }[q.t];
};
