import { unzipSync, strFromU8 } from "fflate";

/**
 * Word (.docx) y LibreOffice (.odt) a texto, para la IA y para ver el
 * original. Por dentro son un zip con XML: se sacan los párrafos en orden y
 * las tablas fila por fila ("celda | celda | celda"), que es donde suele
 * estar el detalle de una orden de compra. El encabezado y el pie de página
 * van también (ahí suelen estar el número de OC, el CUIT y la razón social).
 * El .doc viejo (binario) no se lee: hay que guardarlo como .docx o PDF.
 */

const MAX_WORD = 80_000;

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodificar(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTIDADES[e.toLowerCase()] ?? m;
  });
}

type Marcas = {
  parrafo: string[]; // etiquetas de párrafo (w:p / text:p, text:h)
  texto: RegExp; // contenido de texto
  tab: RegExp;
  salto: RegExp;
  tabla: string;
  fila: string;
  celda: string;
};

const DOCX: Marcas = {
  parrafo: ["w:p"],
  texto: /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g,
  tab: /<w:tab\/>/g,
  salto: /<w:(?:br|cr)(?:\s[^>]*)?\/>/g,
  tabla: "w:tbl",
  fila: "w:tr",
  celda: "w:tc",
};

/** Recorre el XML y arma líneas: un párrafo por línea, una fila de tabla por línea. */
function xmlATexto(xml: string, m: Marcas): string {
  const lineas: string[] = [];
  // Tokens de apertura/cierre de tabla, fila, celda y párrafo, más el texto.
  const re = new RegExp(
    `<(/?)(${[m.tabla, m.fila, m.celda, ...m.parrafo].join("|")})(?=[\\s>/])[^>]*?(/?)>|${m.texto.source}|${m.tab.source}|${m.salto.source}`,
    "g"
  );
  let parrafo = "";
  let fila: string[] | null = null;
  let celda: string[] | null = null;
  let nivelTabla = 0;
  const cerrarParrafo = () => {
    const p = parrafo.replace(/[ \t]+/g, " ").trim();
    parrafo = "";
    if (celda) {
      if (p) celda.push(p);
    } else if (p) lineas.push(p);
  };
  for (const t of xml.matchAll(re)) {
    const [todo, cierre, etiqueta, autocierre, contenido] = t;
    if (etiqueta) {
      if (m.parrafo.includes(etiqueta)) {
        if (cierre || autocierre) cerrarParrafo();
        else parrafo = "";
      } else if (etiqueta === m.tabla) {
        nivelTabla += cierre ? -1 : 1;
        if (!cierre && nivelTabla === 1) lineas.push("");
        if (cierre && nivelTabla === 0) lineas.push("");
      } else if (nivelTabla > 1) {
        // Tabla dentro de una celda: su texto queda en la celda de afuera.
      } else if (etiqueta === m.fila) {
        if (cierre) {
          if (fila && fila.some((c) => c)) lineas.push(fila.join(" | "));
          fila = null;
        } else fila = [];
      } else if (etiqueta === m.celda) {
        if (cierre || autocierre) {
          if (fila) fila.push((celda ?? []).join(" / "));
          celda = null;
        } else celda = [];
      }
    } else if (contenido !== undefined) {
      parrafo += decodificar(contenido);
    } else if (/tab/.test(todo)) {
      parrafo += "\t";
    } else {
      parrafo += " ";
    }
  }
  cerrarParrafo();
  return lineas
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** ODT: las etiquetas de formato se borran y el texto suelto queda envuelto en <t>. */
function odtATexto(xml: string): string {
  const cuerpo = /<office:body>([\s\S]*)<\/office:body>/.exec(xml)?.[1] ?? xml;
  const limpio = cuerpo
    .replace(/<\/?(?:text:span|text:a|text:soft-page-break|text:bookmark[^\s>]*)(?:\s[^>]*)?\/?>/g, "")
    .replace(/>([^<]+)</g, (_m, t: string) => `><t>${t}</t><`)
    .replace(/<text:tab\/>/g, "<t>\t</t>")
    .replace(/<text:(?:line-break|s)(?:\s[^>]*)?\/>/g, "<t> </t>");
  return xmlATexto(limpio, {
    parrafo: ["text:p", "text:h"],
    texto: /<t>([\s\S]*?)<\/t>/g,
    tab: /<tab\/>/g,
    salto: /<salto\/>/g,
    tabla: "table:table",
    fila: "table:table-row",
    celda: "table:table-cell",
  });
}

export type WordLeido = { texto: string; tipo: "docx" | "odt" };

/** Devuelve el texto del Word, o null si no es un .docx/.odt legible. */
export function wordATexto(datos: Uint8Array): WordLeido | null {
  let entradas: Record<string, Uint8Array>;
  try {
    entradas = unzipSync(datos, {
      filter: (f) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(f.name) || f.name === "content.xml" || f.name === "styles.xml",
    });
  } catch {
    return null;
  }
  if (entradas["word/document.xml"]) {
    const partes: string[] = [];
    const encabezados = Object.keys(entradas).filter((n) => /^word\/header\d*\.xml$/.test(n)).sort();
    const pies = Object.keys(entradas).filter((n) => /^word\/footer\d*\.xml$/.test(n)).sort();
    const vistos = new Set<string>();
    const sumar = (titulo: string | null, xml: string) => {
      const t = xmlATexto(xml, DOCX);
      if (!t || vistos.has(t)) return; // la primera hoja y las demás suelen repetir el encabezado
      vistos.add(t);
      partes.push(titulo ? `[${titulo}]\n${t}` : t);
    };
    for (const n of encabezados) sumar("Encabezado", strFromU8(entradas[n]));
    sumar(null, strFromU8(entradas["word/document.xml"]));
    for (const n of pies) sumar("Pie de página", strFromU8(entradas[n]));
    return { texto: recortar(partes.join("\n\n")), tipo: "docx" };
  }
  if (entradas["content.xml"]) {
    return { texto: recortar(odtATexto(strFromU8(entradas["content.xml"]))), tipo: "odt" };
  }
  return null;
}

function recortar(t: string): string {
  return t.length > MAX_WORD ? t.slice(0, MAX_WORD) + "\n[… documento cortado por largo]" : t;
}
