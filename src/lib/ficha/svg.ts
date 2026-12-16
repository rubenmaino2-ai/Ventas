/**
 * Piezas básicas del dibujo de la ficha (texto, línea, cota). Copia de
 * ficha.js: arman texto SVG. El mismo texto lo pinta la pantalla y el PDF
 * (ver nodos.ts).
 */

/** Verde NV, verde oscuro, tinta y gris de la ficha. */
export const V = "#7dba27";
export const O = "#3f6b08";
export const T = "#171a16";
export const S = "#5c645a";

export const esc = (t: unknown) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** Número con coma decimal ("18,5"). */
export const es = (n: unknown) => String(n).replace(".", ",");

export const tx = (x: number, y: number, t: string, z = 15, a = "start", w = 400, c = T) =>
  `<text x="${x}" y="${y}" font-size="${z}" text-anchor="${a}" font-weight="${w}" style="fill:${c}">${t}</text>`;
export const ln = (x: number, y: number, X: number, Y: number, c = S, w = 1, d = "") =>
  `<line x1="${x}" y1="${y}" x2="${X}" y2="${Y}" stroke="${c}" stroke-width="${w}" stroke-dasharray="${d}"/>`;
export const dot = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="3.5" fill="${T}"/>`;
export const cota = (a: number, b: number, y: number, t: string, z = 17) =>
  ln(a, y, b, y, T, 1.2) + dot(a, y) + dot(b, y) + tx((a + b) / 2, y - 9, t, z, "middle", 700);
