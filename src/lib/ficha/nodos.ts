/**
 * Convierte el texto SVG de fichaSVG en un árbol de nodos. Así el dibujo
 * tiene un solo origen: la pantalla (<FichaSvg>) y el PDF (ficha-pdf.tsx)
 * pintan el mismo árbol.
 *
 * Solo entiende lo que arma fichaSVG: etiquetas sin espacios de nombres,
 * atributos entre comillas dobles, texto escapado con &amp; y &lt;.
 */

export type Nodo = {
  tag: string;
  attrs: Record<string, string>;
  hijos: Nodo[];
  /** Texto de un <text>. */
  texto?: string;
};

const desescapar = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

export function nodosSvg(svg: string): Nodo[] {
  const raiz: Nodo = { tag: "#", attrs: {}, hijos: [] };
  const pila: Nodo[] = [raiz];
  const re = /<(\/?)([a-zA-Z]+)((?:\s+[a-zA-Z0-9:-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    const actual = pila[pila.length - 1];
    if (m[5] !== undefined) {
      if (actual.tag === "text") actual.texto = (actual.texto ?? "") + desescapar(m[5]);
      continue;
    }
    if (m[1]) {
      pila.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[3].matchAll(/([a-zA-Z0-9:-]+)="([^"]*)"/g)) attrs[a[1]] = desescapar(a[2]);
    const n: Nodo = { tag: m[2], attrs, hijos: [] };
    actual.hijos.push(n);
    if (!m[4]) pila.push(n);
  }
  return raiz.hijos;
}

/** "font-size" → "fontSize". */
export const camel = (k: string) => k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** style="fill:#123" → { fill: "#123" } */
export function estiloEnLinea(s: string | undefined): Record<string, string> {
  const o: Record<string, string> = {};
  for (const p of (s ?? "").split(";")) {
    const i = p.indexOf(":");
    if (i > 0) o[camel(p.slice(0, i).trim())] = p.slice(i + 1).trim();
  }
  return o;
}
