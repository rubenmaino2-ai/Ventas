import { Circle, Defs, Document, G, Line, LinearGradient, Page, Path, Rect, Stop, Svg, Text, renderToBuffer } from "@react-pdf/renderer";
import { createElement, type ComponentType, type ReactNode } from "react";
import { fichaSVG, type DatosFicha, type PieFicha } from "@/lib/ficha/dibujo";
import { camel, estiloEnLinea, nodosSvg, type Nodo } from "@/lib/ficha/nodos";

/**
 * Ficha de producto en PDF: A4 apaisado, una hoja por ficha. El dibujo es el
 * MISMO de la pantalla (fichaSVG → árbol de nodos), pintado con los
 * componentes SVG de react-pdf para que salga nítido (vectorial).
 *
 * Letra: Helvetica (la de la muestra aprobada cae en Arial).
 */

/** Ancho del dibujo en la hoja (pt). A4 apaisado = 841,9 × 595,3. */
const ANCHO = 800;
const ALTO = (ANCHO * 650) / 1000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const COMPONENTES: Record<string, ComponentType<any>> = {
  g: G,
  path: Path,
  rect: Rect,
  circle: Circle,
  line: Line,
  text: Text,
  defs: Defs,
  linearGradient: LinearGradient,
  stop: Stop,
};

const NUMERICOS = new Set(["x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "rx", "width", "height", "fontSize", "strokeWidth", "offset", "fontWeight"]);

/** Props de react-pdf para un nodo. */
function props(n: Nodo): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n.attrs)) {
    if (k === "style") continue;
    const c = camel(k);
    if (c === "strokeDasharray" && !v.trim()) continue;
    p[c] = NUMERICOS.has(c) ? Number(v) : v;
  }
  Object.assign(p, estiloEnLinea(n.attrs.style));
  if (n.tag === "linearGradient") {
    // Valores por defecto de SVG. react-pdf toma 0 como "sin valor" (x2 || 1):
    // se pasa un número casi 0 para que el degradado vertical no salga en diagonal.
    const casi0 = (v: unknown, def: number) => (v === undefined ? def : Number(v) === 0 ? 1e-6 : Number(v));
    p.x1 = casi0(p.x1, 0);
    p.y1 = casi0(p.y1, 0);
    p.x2 = casi0(p.x2, 1);
    p.y2 = casi0(p.y2, 0);
  }
  if (n.tag === "stop") p.offset = p.offset ?? 0;
  if (n.tag === "text") p.fontFamily = "Helvetica";
  return p;
}

function pintar(nodos: Nodo[], clave = ""): ReactNode[] {
  return nodos.map((n, i) => {
    const C = COMPONENTES[n.tag];
    if (!C) return null;
    const p = { ...props(n), key: clave + i };
    if (n.tag === "text") return createElement(C, p, n.texto ?? "");
    return createElement(C, p, ...(n.hijos.length ? pintar(n.hijos, `${clave}${i}.`) : []));
  });
}

/** Dibujo de la ficha como <Svg> de react-pdf (para meter en cualquier hoja). */
export function FichaSvgPdf({ datos, pie, ancho = ANCHO }: { datos: DatosFicha; pie: PieFicha; ancho?: number }) {
  return (
    <Svg viewBox="0 0 1000 650" style={{ width: ancho, height: (ancho * 650) / 1000 }}>
      {pintar(nodosSvg(fichaSVG(datos, pie)))}
    </Svg>
  );
}

/** Una hoja A4 apaisada con la ficha centrada. */
export function PaginaFicha({ datos, pie }: { datos: DatosFicha; pie: PieFicha }) {
  return (
    <Page
      size="A4"
      orientation="landscape"
      style={{ backgroundColor: "#ffffff", alignItems: "center", justifyContent: "center", paddingTop: (595.28 - ALTO) / 2 - 8 }}
    >
      <FichaSvgPdf datos={datos} pie={pie} />
    </Page>
  );
}

export function FichaPDF({ fichas, pie, titulo }: { fichas: DatosFicha[]; pie: PieFicha; titulo: string }) {
  return (
    <Document title={titulo} author="NV Resortes" subject="Ficha de producto">
      {fichas.map((f, i) => (
        <PaginaFicha key={i} datos={f} pie={pie} />
      ))}
    </Document>
  );
}

/** PDF listo (Buffer) con una o varias fichas, una por hoja. */
export async function generarPdfFichas(fichas: DatosFicha[], pie: PieFicha, titulo = "Ficha · NV Resortes"): Promise<Buffer> {
  return renderToBuffer(<FichaPDF fichas={fichas} pie={pie} titulo={titulo} />);
}
