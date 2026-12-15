/**
 * Dibujos del Asistente (vista de costado de la tapa y el resorte, partes
 * del resorte). Mismo dibujo que el prototipo (motor.js → dibujo()), pero en
 * vez de un texto SVG arma una lista de formas: la pantalla la pinta con
 * <svg> (componentes/dibujo-svg.tsx) y el PDF con los componentes SVG de
 * react-pdf (lib/pdf/dibujo-pdf.tsx). Las "clases" son las del prototipo
 * (CSSDIB) y cada pintor les pone sus colores.
 */
import { RAD, cm, estado, n0, type Entrada, type Solucion } from "./motor";

export type Clase =
  | "cu" | "ta" | "fa" | "so" | "tu" | "va" | "pt" | "bi" | "pe" | "pg" | "re" | "co" | "tx" | "nu" | "le"
  | "tg" | "ch" | "let" | "gr2" | "en2" | "ct" | "fle" | "ma" | "hu" | "fr" | "mr" | "et" | "ar" | "li" | "en";

/** Ancho de trazo forzado (el prototipo lo pone con style=""). */
type Extra = { sw?: number };

export type Forma =
  | ({ t: "line"; x1: number; y1: number; x2: number; y2: number; c: Clase } & Extra)
  | ({ t: "circle"; cx: number; cy: number; r: number; c: Clase } & Extra)
  | ({ t: "rect"; x: number; y: number; w: number; h: number; rx?: number; c: Clase } & Extra)
  | ({ t: "path"; d: string; c: Clase } & Extra)
  | { t: "text"; x: number; y: number; texto: string; anchor: "start" | "middle" | "end"; c: Clase };

export type Dibujo = { w: number; h: number; aria: string; formas: Forma[] };

/** Colores por "variable" del prototipo. */
export type Paleta = {
  ink: string;
  bg: string;
  cu: string;
  cb: string;
  tu: string;
  va: string;
  nv: string;
  pe: string;
  ar: string;
};

/** Hoja impresa (instructivo, hoja de medidas): pensada para blanco y negro. */
export const PALETA_PAPEL: Paleta = {
  ink: "#121411",
  bg: "#ffffff",
  cu: "#eef0ec",
  cb: "#b9beb4",
  tu: "#1c1f1a",
  va: "#8b9187",
  nv: "#92C842",
  pe: "#d9480f",
  ar: "#1c6fc9",
};

/** Pantalla de la app (tema HUD oscuro). */
export const PALETA_PANTALLA: Paleta = {
  ink: "#dff6ff",
  bg: "#0b141f",
  cu: "#0e1b2b",
  cb: "#2f6f8c",
  tu: "#b9d6e6",
  va: "#6e93ad",
  nv: "#2fd9ff",
  pe: "#ff8a4c",
  ar: "#4c8dff",
};

export type Estilo = {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  dash?: string;
  opacity?: number;
  cap?: "round";
  join?: "round";
  fontSize?: number;
  fontWeight?: number;
};

/** CSSDIB del prototipo, traducido. */
export function estilos(p: Paleta): Record<Clase, Estilo> {
  return {
    cu: { fill: p.cu, stroke: p.cb, strokeWidth: 1.5 },
    ta: { stroke: p.ink, strokeWidth: 8, cap: "round" },
    fa: { stroke: p.ink, strokeWidth: 2, dash: "3 6", opacity: 0.4 },
    so: { stroke: p.ink, strokeWidth: 4 },
    tu: { stroke: p.tu, strokeWidth: 11, cap: "round" },
    va: { stroke: p.va, strokeWidth: 5, cap: "round" },
    pt: { fill: p.nv, stroke: p.tu, strokeWidth: 2 },
    bi: { fill: p.bg, stroke: p.ink, strokeWidth: 4 },
    pe: { fill: "none", stroke: p.pe, strokeWidth: 3 },
    pg: { fill: p.pe },
    re: { stroke: p.ink, strokeWidth: 1, opacity: 0.45, fill: "none" },
    co: { stroke: p.ink, strokeWidth: 2, fill: "none" },
    tx: { fontSize: 14, fill: p.ink },
    nu: { fontSize: 18, fontWeight: 700, fill: p.ink },
    le: { fontSize: 18, fontWeight: 700, fill: p.ink },
    tg: { fontSize: 21, fontWeight: 600, fill: p.ink },
    ch: { fontSize: 18, fontWeight: 600, fill: p.ink },
    let: { fontSize: 30, fontWeight: 700, fill: p.ink },
    gr2: { fontSize: 24, fontWeight: 700, fill: p.ar },
    en2: { fontSize: 22, fontWeight: 700, fill: "#0b0d0a" },
    ct: { stroke: p.pe, strokeWidth: 3 },
    fle: { fill: "none", stroke: p.ar, strokeWidth: 4, cap: "round", join: "round" },
    ma: { fill: p.tu },
    hu: { fill: p.bg },
    fr: { fill: p.ar },
    mr: { fill: "none", stroke: p.cb, strokeWidth: 2.5 },
    et: { fill: p.nv },
    ar: { fill: "none", stroke: p.ar, strokeWidth: 3, dash: "7 6" },
    li: { stroke: p.pe, strokeWidth: 3 },
    en: { fontSize: 15, fontWeight: 700, fill: "#0b0d0a" },
  };
}

export type OpcionesDibujo = {
  ang: number;
  cotas?: boolean;
  dist?: boolean;
  w?: number;
  h?: number;
  sola?: boolean;
  zoom?: boolean;
  arco?: boolean;
  peso?: boolean;
};

/** Dibujo lateral (dibujo() del prototipo). */
export function dibujo(q: Entrada, s: Solucion, o: OpcionesDibujo): Dibujo {
  const W = o.w || 560,
    H = o.h || 400,
    m = o.cotas ? 62 : 34,
    p: Forma[] = [];
  const cuerpo = q.forma === "porton" ? [-q.prof, -(q.alto ?? 0), 0, 0] : [0, -q.prof, q.largo, 0];
  let X0 = Math.min(cuerpo[0], 0),
    X1 = Math.max(cuerpo[2], q.largo * Math.max(0, Math.cos(q.a1 * RAD), Math.cos(q.a0 * RAD))),
    Y0 = Math.min(cuerpo[1], -40),
    Y1 = Math.max(30, q.largo * Math.sin(Math.max(0, q.a1) * RAD));
  if (q.forma === "porton") Y0 = Math.min(Y0, -q.largo);
  if (q.a1 > 90) X0 = Math.min(X0, q.largo * Math.cos(q.a1 * RAD));
  if (o.zoom) {
    const a = estado(q, s, o.ang),
      xs = [0, a.A[0], a.B[0]],
      ys = [0, a.A[1], a.B[1]],
      g = 0.14 * a.L;
    X0 = Math.min(...xs) - g;
    X1 = Math.max(...xs) + g;
    Y0 = Math.min(...ys) - g;
    Y1 = Math.max(...ys) + g;
  }
  const E = Math.min((W - 2 * m) / (X1 - X0), (H - 2 * m) / (Y1 - Y0)),
    ox = (W - E * (X1 - X0)) / 2 - X0 * E,
    oy = (H + E * (Y1 - Y0)) / 2 + Y0 * E;
  const X = (v: number) => +(ox + v * E).toFixed(1),
    Y = (v: number) => +(oy - v * E).toFixed(1);
  const ln = (a: number[], b: number[], c: Clase): Forma => ({ t: "line", x1: X(a[0]), y1: Y(a[1]), x2: X(b[0]), y2: Y(b[1]), c });
  const tx = (x: number, y: number, texto: string, anchor: "start" | "middle" | "end" = "middle", c: Clase = "tx"): Forma => ({
    t: "text",
    x,
    y,
    texto,
    anchor,
    c,
  });
  const t = o.ang * RAD,
    pt = (d: number) => [d * Math.cos(t), d * Math.sin(t)],
    O = [0, 0];
  p.push({ t: "rect", x: X(cuerpo[0]), y: Y(cuerpo[3]), w: (cuerpo[2] - cuerpo[0]) * E, h: (cuerpo[3] - cuerpo[1]) * E, c: "cu" });
  if (!o.sola)
    p.push(
      ln(O, [q.largo * Math.cos(q.a0 * RAD), q.largo * Math.sin(q.a0 * RAD)], "fa"),
      ln(O, [q.largo * Math.cos(q.a1 * RAD), q.largo * Math.sin(q.a1 * RAD)], "fa")
    );
  p.push(ln(O, pt(q.largo), "ta"));
  const z = estado(q, s, o.ang),
    A = z.A,
    B = z.B;
  p.push(ln(pt(s.a), A, "so"));
  // el vástago va del lado más bajo en reposo
  const c0 = estado(q, s, q.a0),
    vAbajoCuerpo = c0.B[1] <= c0.A[1],
    V = vAbajoCuerpo ? B : A,
    D = vAbajoCuerpo ? A : B;
  const tubo = Math.max(0.2, (s.l - s.s - 35) / z.L),
    M = [D[0] + (V[0] - D[0]) * Math.min(0.96, tubo), D[1] + (V[1] - D[1]) * Math.min(0.96, tubo)];
  p.push(ln(M, V, "va"), ln(D, M, "tu"));
  p.push(
    { t: "circle", cx: X(A[0]), cy: Y(A[1]), r: 6, c: "pt" },
    { t: "circle", cx: X(B[0]), cy: Y(B[1]), r: 6, c: "pt" },
    { t: "circle", cx: X(0), cy: Y(0), r: 7, c: "bi" }
  );
  if (o.peso) {
    const g = pt(q.cg),
      gx = X(g[0]),
      gy = Y(g[1]);
    p.push({ t: "path", d: `M${gx} ${gy}v34m-6 -8l6 9 6-9`, c: "pe" }, { t: "circle", cx: gx, cy: gy, r: 4, c: "pg" });
  }
  if (o.cotas) {
    const iz = q.forma === "porton",
      bx = X(B[0]),
      by = Y(B[1]),
      hx = X(0),
      hy = Y(0);
    const xc = Math.max(56, (iz ? X(-q.prof) : X(0)) - 16);
    p.push(
      { t: "path", d: `M${hx} ${hy}H${xc - 5}M${bx} ${by}H${xc - 5}`, c: "re" },
      { t: "path", d: `M${xc} ${hy}V${by}`, c: "co" },
      tx(xc - 6, (hy + by) / 2 + 5, cm(-s.y), "end", "nu")
    );
    const yc = o.zoom ? by + 44 : Math.max(Y(cuerpo[1]), by) + 20;
    p.push(
      { t: "path", d: `M${bx} ${by}V${yc + 5}M${hx} ${hy}V${yc + 5}`, c: "re" },
      { t: "path", d: `M${hx} ${yc}H${bx}`, c: "co" },
      tx((hx + bx) / 2, yc + 18, "≈ " + n0(Math.abs(s.x) / 10), "middle", "nu")
    );
    const nX = -Math.sin(t),
      nY = Math.cos(t),
      of = 22 / E,
      a1 = [nX * of, nY * of],
      pa = pt(s.a),
      a2 = [pa[0] + nX * of, pa[1] + nY * of],
      tm = [(a1[0] + a2[0]) / 2 + (nX * 16) / E, (a1[1] + a2[1]) / 2 + (nY * 16) / E];
    p.push(
      ln(O, a1, "re"),
      ln(pa, a2, "re"),
      ln(a1, a2, "co"),
      tx(X(tm[0]), Y(tm[1]) + 5, cm(s.a), Math.abs(nX) > 0.7 ? "end" : "middle", "nu")
    );
    p.push(
      tx(X(A[0]) + 14, Y(A[1]) + (Math.abs(Math.cos(t)) > 0.5 ? 22 : -10), "A", "start", "le"),
      tx(bx + 12, by - 12, "B", "start", "le")
    );
  }
  if (o.arco) {
    const g0 = Math.atan2(B[1] - A[1], B[0] - A[0]),
      pp = [...Array(17)].map((_, i) => {
        const g = g0 + (i - 8) * 0.022;
        return X(A[0] + s.l * Math.cos(g)) + " " + Y(A[1] + s.l * Math.sin(g));
      });
    p.push({ t: "path", d: `M${pp.join("L")}`, c: "ar" }, ln([Math.min(0, B[0]), B[1]], [B[0] + Math.sign(B[0]) * s.l * 0.22, B[1]], "li"));
  }
  if (o.dist) {
    const mx = X((A[0] + B[0]) / 2),
      my = Y((A[1] + B[1]) / 2);
    p.push({ t: "rect", x: mx + 10, y: my - 13, w: 78, h: 26, rx: 4, c: "et" }, tx(mx + 49, my + 5, cm(z.L) + " cm", "middle", "en"));
  }
  return { w: W, h: H, aria: "Vista de costado de la tapa, la bisagra y el resorte", formas: p };
}

/** Partes del resorte (la figura de "Qué es y qué hace" del instructivo). */
export const PARTES_RESORTE: Dibujo = {
  w: 520,
  h: 170,
  aria: "Partes del resorte a gas",
  formas: [
    { t: "line", x1: 60, y1: 70, x2: 290, y2: 70, c: "tu", sw: 26 },
    { t: "line", x1: 304, y1: 70, x2: 452, y2: 70, c: "va", sw: 10 },
    { t: "circle", cx: 36, cy: 70, r: 11, c: "bi" },
    { t: "circle", cx: 472, cy: 70, r: 11, c: "bi" },
    { t: "path", d: "M36 88v24M175 90v22M378 80v32M472 88v24", c: "re" },
    { t: "text", x: 14, y: 130, texto: "Terminal", anchor: "start", c: "tx" },
    { t: "text", x: 175, y: 130, texto: "Cuerpo (tubo)", anchor: "middle", c: "tx" },
    { t: "text", x: 378, y: 130, texto: "Vástago", anchor: "middle", c: "tx" },
    { t: "text", x: 506, y: 130, texto: "Terminal", anchor: "end", c: "tx" },
    { t: "text", x: 175, y: 152, texto: "parte gruesa, pintada", anchor: "middle", c: "tx" },
    { t: "text", x: 378, y: 152, texto: "varilla lisa y brillante", anchor: "middle", c: "tx" },
  ],
};
