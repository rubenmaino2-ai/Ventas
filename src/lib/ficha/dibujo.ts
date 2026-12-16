/**
 * Dibujo de la ficha de un resorte a gas NV (copia de fichaSVG de ficha.js,
 * sin cambiar formas, textos ni fórmulas). Arma el contenido de un
 * <svg viewBox="0 0 1000 650">. Un solo origen: la pantalla lo pinta con
 * <FichaSvg> y el PDF lo convierte a los componentes SVG de react-pdf
 * (nodos.ts → lib/pdf/ficha-pdf.tsx).
 *
 * Único cambio respecto del prototipo: el teléfono y la web del pie salen de
 * Configuración (`pie`).
 */
import { LOGO } from "./logo.ts";
import { TERMINALES as TER, VIS, bajaDe, forma, silu, ter } from "./terminales.ts";
import { S, T, V, cota, es, esc, ln, tx } from "./svg.ts";

export type DatosFicha = {
  codigo: string;
  descripcion?: string | null;
  largo: number;
  carrera: number;
  carter: number;
  fuerza: number;
  dCuerpo: number;
  dVastago: number;
  /** Código del terminal cárter / vástago (5R, 01…). Tienen que estar en TERMINALES. */
  tc: string;
  tv: string;
  aDesarrollar?: boolean;
};

/** Pie de la ficha: teléfono y web de Configuración. */
export type PieFicha = { telefono: string; web: string };
export const PIE_DEFECTO: PieFicha = { telefono: "341-366-3927", web: "resortesnv.com.ar" };

/** Largo abierto − (carrera + cárter + terminales). 0 = las medidas cierran. */
export function diferenciaMedidas(d: Pick<DatosFicha, "largo" | "carrera" | "carter" | "tc" | "tv">): number {
  return d.largo - d.carrera - d.carter - TER[d.tc].c - TER[d.tv].c;
}

function lupa(k: string, cx: number, d: number, yDesde: number, xDesde: number, acotar: boolean) {
  const q = TER[k],
    cy = 445,
    r = 96,
    o = forma[q.t + "c"],
    lc = q.c,
    [s, mx, my] = q.t == "q" && q.p ? [3.1, 3, 9.5] : q.t == "i" && q.p ? [2.9, 4, 9] : VIS[q.t];
  const x = cx - d * mx * s,
    y = cy - my * s,
    e = x + d * lc * s,
    yc = y - ("pi".includes(q.t) ? 13.5 : 11) * s;
  const lejos = Math.abs(xDesde - cx) > r * 0.8,
    u = d * r * 0.75,
    yq = 318;
  return (
    (lejos
      ? ln(xDesde, yDesde, xDesde, yq, S, 1, "3 4") + ln(xDesde, yq, cx + u, cy - Math.sqrt(r * r - u * u), S, 1, "3 4")
      : ln(xDesde, yDesde, xDesde, cy - Math.sqrt(r * r - (xDesde - cx) ** 2), S, 1, "3 4")) +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" stroke="${V}" stroke-width="3"/>` +
    ter(k, x, y, s, d) +
    (o ? `<g transform="translate(${x} ${y + (q.t == "g" ? 18 : 16.5) * s}) scale(${s * d} ${s})">${forma[q.t + "c"]}</g>` : "") +
    (lc && acotar ? ln(x, yc, x, y, S, 0.8) + ln(e, yc, e, y - 6 * s, S, 0.8) + cota(Math.min(x, e), Math.max(x, e), yc, es(lc), 16) : "") +
    tx(cx, 566, q.n, 17, "middle", 700) +
    tx(cx, 587, q.d, 14, "middle", 400, S)
  );
}

/** Contenido SVG de la ficha (1000 × 650). */
export function fichaSVG(d: DatosFicha, pie: PieFicha = PIE_DEFECTO): string {
  const { largo: L, carrera: C, carter: K, fuerza: F, dCuerpo: dt, dVastago: dv, tc, tv } = d,
    cod = esc(d.codigo),
    des = esc(d.descripcion || ""),
    Y = 212,
    s = Math.min(2, 800 / L),
    w = L * s;
  // Si el catálogo no cierra exacto, no se acota el centro de los terminales.
  const cierra = Math.abs(L - C - K - TER[tc].c - TER[tv].c) <= 1;
  const x0 = 500 - w / 2,
    x1 = x0 + w,
    a = x0 + TER[tc].c * s,
    b = a + K * s,
    g = x1 - C * s,
    h = dt * s,
    v = dv * s,
    m = b - a;
  let o = `<defs><linearGradient id="tu" x2="0" y2="1"><stop stop-color="#050605"/><stop offset=".13" stop-color="#1d201c"/><stop offset=".2" stop-color="#9aa196"/><stop offset=".27" stop-color="#1b1e1a"/><stop offset=".85" stop-color="#080908"/><stop offset="1" stop-color="#3b4038"/></linearGradient>
 <linearGradient id="va" x2="0" y2="1"><stop stop-color="#7b8278"/><stop offset=".3" stop-color="#fff"/><stop offset=".62" stop-color="#b3bab0"/><stop offset="1" stop-color="#596056"/></linearGradient>
 <linearGradient id="ac" x2="0" y2="1"><stop stop-color="#9aa197"/><stop offset=".3" stop-color="#eef1ec"/><stop offset="1" stop-color="#80877d"/></linearGradient>
 <linearGradient id="ne" x2="0" y2="1"><stop stop-color="#a9b0a6"/><stop offset=".35" stop-color="#dfe3dc"/><stop offset="1" stop-color="#8a9187"/></linearGradient>
 <linearGradient id="pn" x2="0" y2="1"><stop stop-color="#2a2e29"/><stop offset=".3" stop-color="#7b8278"/><stop offset=".55" stop-color="#31352f"/><stop offset="1" stop-color="#101210"/></linearGradient><linearGradient id="cl"><stop stop-color="#0b0c0b"/><stop offset=".3" stop-color="#9aa196"/><stop offset=".45" stop-color="#1a1d19"/><stop offset="1" stop-color="#0b0c0b"/></linearGradient><linearGradient id="ph"><stop stop-color="#8a9187"/><stop offset=".35" stop-color="#f4f6f2"/><stop offset="1" stop-color="#70776d"/></linearGradient>
 <linearGradient id="pl" x2="0" y2="1"><stop stop-color="#555b53"/><stop offset="1" stop-color="#1e211d"/></linearGradient></defs><rect width="1000" height="650" fill="#fff"/>`;
  o += `<g transform="translate(32 14) scale(.55)"><path d="${LOGO.n}" fill="#000"/><path d="${LOGO.v}" fill="${V}" fill-rule="evenodd"/></g>`;
  o += tx(960, des ? 50 : 62, cod, cod.length > 10 ? 26 : 32, "end", 800) + tx(960, 76, des, 15, "end", 400, S) + `<rect x="40" y="100" width="920" height="4" fill="${V}"/>`;
  o += ln(x0, 142, x0, Y - 11 * s, S, 0.8) + ln(x1, 142, x1, Y - 11 * s, S, 0.8) + cota(x0, x1, 142, "Largo abierto " + es(L));
  o += `<path transform="translate(${g} ${Y}) scale(${-s} ${s})" d="${silu[TER[tv].t]}" fill="none" stroke="#7d857a" stroke-width="${1.1 / s}" stroke-dasharray="${4 / s} ${3 / s}"/>`;
  o += `<rect x="${b - 3}" y="${Y - v / 2}" width="${x1 - TER[tv].c * s - b + 4}" height="${v}" fill="url(#va)"/>`;
  o += ter(tc, x0, Y, s, 1) + ter(tv, x1, Y, s, -1);
  o +=
    `<rect x="${a}" y="${Y - h / 2}" width="${m}" height="${h}" rx="${2.5 * s}" fill="url(#tu)"/>` +
    [8, 10].map((q) => ln(b - q * s, Y - h / 2, b - q * s, Y + h / 2, q == 8 ? "#4c5249" : "#000", 1.2)).join("");
  const ls = Math.min((h * 0.6) / 57, (m * 0.8) / 402);
  o += `<g transform="translate(${a + m * 0.48 - 242 * ls} ${Y + h * 0.08 - 75 * ls}) scale(${ls})"><path d="${LOGO.v}" fill="${V}" fill-rule="evenodd"/></g>`;
  const dia = (x: number, H: number, t: number) => tx(x, Y - H / 2 - 12, "Ø " + es(t), 15, "middle", 700) + ln(x, Y - H / 2 - 8, x, Y - H / 2, T, 1.2);
  o += dia(a + m * 0.5, h, dt) + dia((g + x1) / 2 + 8, v, dv);
  const yt = (k: string) => Y + bajaDe(k) * s;
  const yb = 292,
    bar = (p: number, q: number, c: string, t: string) =>
      `<rect x="${p}" y="${yb}" width="${q - p}" height="7" fill="${c}"/>` + tx((p + q) / 2, yb - 9, t, 17, "middle", 700);
  o += ln(a, Y + h / 2 + 4, a, yb, S, 0.8) + ln(b, Y + h / 2 + 4, b, yb, S, 0.8) + ln(g, yt(tv) + 3, g, yb, S, 0.8);
  o += bar(a, b - 1, T, "Cárter " + es(K)) + bar(g, x1, V, "Carrera " + es(C));
  o += lupa(tc, 150, 1, yt(tc), x0, cierra) + lupa(tv, 850, -1, yt(tv), x1, cierra);
  o += tx(500, 398, es(F) + " N", 58, "middle", 800) + tx(500, 424, "Fuerza, medida con el resorte comprimido 10 mm", 14, "middle", 400, S);
  (
    [
      ["Largo abierto", es(L)],
      ["Largo cerrado", es(L - C)],
      ["Carrera", es(C)],
      ["Cárter", es(K)],
      ["Ø cuerpo", es(dt)],
      ["Ø vástago", es(dv)],
    ] as const
  ).forEach((r, j) => {
    const x = 285 + (j % 2) * 225,
      y = 470 + (j >> 1) * 38;
    o += tx(x, y, r[0], 15, "start", 400, S) + tx(x + 205, y, r[1] + " mm", 17, "end", 700) + ln(x, y + 11, x + 205, y + 11, "#cdd2ca");
  });
  o +=
    tx(
      40,
      631,
      d.aDesarrollar
        ? "Producto a desarrollar: medidas sujetas a confirmación técnica. En mm, entre centros."
        : "Medidas en mm, entre centros de terminales. Línea punteada: posición cerrado.",
      13,
      "start",
      400,
      S
    ) + tx(960, 631, esc([pie.telefono, pie.web].filter((x) => x?.trim()).join("   ")), 13, "end", 700);
  return o;
}
