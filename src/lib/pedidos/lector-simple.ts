import type { ChatLeido, MensajeChat } from "./whatsapp-chat.ts";
import type { ResultadoLectura } from "./lectura-ia.ts";

/**
 * Lector simple, SIN IA (gratis): busca en el texto del pedido los códigos
 * NV (5 cifras + letras opcionales: 22029, 20155G) y la cantidad que los
 * acompaña en la misma línea. Igual que la IA, solo PROPONE: la base valida
 * con el semáforo y una persona controla.
 *
 * Es a propósito desconfiado: ante cualquier duda (foto o PDF escaneado,
 * dos cantidades en una línea, una cantidad sin código, algo que parece una
 * consulta, un código que no está en el catálogo…) dice que no entendió y
 * la lectura pasa a la IA. Así la IA se paga solo en los casos difíciles.
 */

export type FuenteTexto = {
  titulo: string;
  texto: string;
  /** chat = se usa material.chat; mail = solo lo nuevo (el hilo citado aparte). */
  tipo: "texto" | "planilla" | "pdf" | "mail";
  citado?: string;
};

export type EntradaSimple = {
  chat: ChatLeido | null;
  textos: FuenteTexto[];
  /** Fotos y PDF sin texto (escaneados): el lector simple no los ve. */
  sinTexto: string[];
};

export type LecturaSimple = {
  resultado: ResultadoLectura;
  /** Códigos encontrados (para confirmar contra el catálogo). */
  codigos: string[];
  /** Por qué no alcanza (vacío = entendió todo). */
  dudas: string[];
};

export const MODELO_LECTOR_SIMPLE = "lector-simple";

const CODIGO = /(?<![\w.,$/-])(\d{5}[A-Z]{0,3})(?![\w/-]|[.,]\d)/g;
const FUERZA_N = /(?<![\w.,])(\d{2,5})\s*(?:N|NW|NEWTONS?)(?![A-Z])/g;
const FUERZA_KG = /(?<![\w.,])(\d{1,4}(?:[.,]\d+)?)\s*KGS?(?![A-Z])/g;
const MEDIDA = /(?<![\w.,])\d+(?:[.,]\d+)?\s*(?:MM|CM|MTS?|M|%|"|PULG)(?![A-Z])/g;
const PLATA = /\$\s*[\d.,]+|(?<![\d.,])\d{1,3}(?:\.\d{3})+(?:,\d+)?(?![\d.,])|(?<![\d.,])\d+,(?!00(?![\d]))\d{1,2}(?![\d.,])|(?<![\d.,])\d+\.\d{1,2}(?![\d.,])/g;
const CANTIDAD = /(?<![\w.,$/-])(\d{1,5})(?:,00)?(?![\w.,/%-])/g;
const UNIDAD_DESPUES = /^\s*(?:U\b|UN\b|UNID|UNIDADES|PZ|PZAS|PIEZAS|AMORT|RESORT|PISTON|PISTONES|ART)/;
const POR_ANTES = /(?:\bX|\bCANT(?:IDAD)?\.?:?)\s*$/;

// Líneas de encabezado de una OC o un mail: sus números no son renglones.
const ENCABEZADO = /\b(cuit|c\.?u\.?i\.?t|tel[eé]?f?\.?|tel[eé]fono|cel(?:ular)?|whats?app|c\.?\s?p\.?|c[oó]digo postal|fecha|vencimiento|o\.?\s?c\.?|orden de compra|factura|remito|cbu|alias|direcci[oó]n|domicilio|p[aá]gina|hoja)\b/i;
const CONSULTA = /\?|¿|cu[aá]nto (?:sale|cuesta|vale|est[aá])|precio|cotiz|presupuest|vengo de la web|me sirve|garant|reclam|devol|se rompi|no funciona|no anda|fall[oó]|defect/i;
const URGENTE = /\burgente\b|para hoy|lo antes posible|cuanto antes|lo m[aá]s r[aá]pido/i;
const OC = /\b(?:O\.?\s?C\.?|orden de compra)\s*(?:N[°ºRO]?\.?\s*)?[:#]?\s*(\d[\d-]{2,})/i;

type Linea = { codigos: string[]; cantidades: number[]; fuerza: number | null };

/** Lo que dice una línea: códigos, cantidades posibles y fuerza. */
export function leerLinea(original: string): Linea {
  let t = ` ${original.toUpperCase().replace(/[\u200e\u200f\u202f\u00a0]/g, " ")} `;
  const codigos = [...t.matchAll(CODIGO)].map((m) => m[1]);
  t = t.replace(CODIGO, " ");

  let fuerza: number | null = null;
  const fn = [...t.matchAll(FUERZA_N)].map((m) => Number(m[1]));
  const fk = [...t.matchAll(FUERZA_KG)].map((m) => Math.round(Number(m[1].replace(",", ".")) * 9.80665));
  const fuerzas = [...fn, ...fk];
  if (fuerzas.length === 1) fuerza = fuerzas[0];
  t = t.replace(FUERZA_N, " ").replace(FUERZA_KG, " ").replace(MEDIDA, " ").replace(PLATA, " ");

  // Si una cantidad dice "x 10" o "10 unidades", esa manda.
  const todas: { n: number; marcada: boolean }[] = [];
  for (const m of t.matchAll(CANTIDAD)) {
    const antes = t.slice(0, m.index);
    const despues = t.slice(m.index! + m[0].length);
    todas.push({ n: Number(m[1]), marcada: POR_ANTES.test(antes) || UNIDAD_DESPUES.test(despues) });
  }
  const marcadas = todas.filter((c) => c.marcada);
  const cantidades = (marcadas.length > 0 ? marcadas : todas).map((c) => c.n).filter((n) => n > 0);
  return { codigos, cantidades, fuerza: fuerzas.length > 1 ? null : fuerza };
}

type Renglon = ResultadoLectura["renglones"][number];

function renglonDe(texto: string, l: Linea): Renglon {
  return {
    texto_original: texto.trim(),
    codigo_nv: l.codigos[0],
    codigo_cliente: null,
    oem: null,
    descripcion: null,
    cantidad: l.cantidades.length === 1 ? l.cantidades[0] : null,
    precio_unitario: null,
    fuerza_n: l.fuerza,
    largo_mm: null,
    carrera_mm: null,
    tubo_mm: null,
    terminales_texto: null,
    cambio_pedido: null,
    confianza: "alta",
  };
}

/** Renglones de un texto suelto (OC en PDF, planilla, mail, texto pegado). */
function renglonesDeTexto(fuente: FuenteTexto, dudas: string[]): Renglon[] {
  const renglones: Renglon[] = [];
  for (const linea of fuente.texto.split(/\r?\n/)) {
    if (!linea.trim() || ENCABEZADO.test(linea)) continue;
    const l = leerLinea(linea);
    if (l.codigos.length === 0) continue;
    if (l.codigos.length > 1) {
      dudas.push(`${fuente.titulo}: una línea trae más de un código ("${linea.trim().slice(0, 60)}").`);
      continue;
    }
    if (l.cantidades.length !== 1) {
      dudas.push(
        l.cantidades.length === 0
          ? `${fuente.titulo}: el ${l.codigos[0]} no tiene una cantidad clara.`
          : `${fuente.titulo}: el ${l.codigos[0]} tiene varias cantidades posibles.`
      );
    }
    renglones.push(renglonDe(linea, l));
  }
  return renglones;
}

/** El chat: solo los mensajes del cliente del último día en que pidió algo. */
function leerChat(chat: ChatLeido, dudas: string[]): { renglones: Renglon[]; notas: string[]; fecha: string | null; textos: string[] } {
  const delCliente = chat.mensajes.filter((m) => !m.deNV);
  const conCodigo = (m: MensajeChat) => m.texto.split(/\n/).some((x) => leerLinea(x).codigos.length > 0);
  const ultimo = [...delCliente].reverse().find(conCodigo);
  if (!ultimo) return { renglones: [], notas: [], fecha: null, textos: [] };
  const delDia = delCliente.filter((m) => m.fecha === ultimo.fecha);

  const renglones: Renglon[] = [];
  const notas: string[] = [];
  for (const m of delDia) {
    if (m.omitido) dudas.push("El chat menciona un documento que no vino (puede ser la OC).");
    if (CONSULTA.test(m.texto)) dudas.push(`Parece una consulta o un reclamo: "${m.texto.trim().slice(0, 60)}".`);
    let algo = false;
    for (const linea of m.texto.split(/\n/)) {
      if (!linea.trim()) continue;
      const l = leerLinea(linea);
      if (l.codigos.length === 0) {
        if (l.cantidades.length > 0) dudas.push(`Hay una cantidad sin código: "${linea.trim().slice(0, 60)}".`);
        continue;
      }
      algo = true;
      if (l.codigos.length > 1) {
        dudas.push(`Un mensaje trae más de un código en la misma línea ("${linea.trim().slice(0, 60)}").`);
        continue;
      }
      if (l.cantidades.length !== 1) {
        dudas.push(
          l.cantidades.length === 0
            ? `El ${l.codigos[0]} no tiene una cantidad clara.`
            : `El ${l.codigos[0]} tiene varias cantidades posibles.`
        );
      }
      renglones.push(renglonDe(linea, l));
    }
    if (!algo && !m.omitido && m.texto.trim()) notas.push(m.texto.trim().slice(0, 200));
  }
  return { renglones, notas, fecha: ultimo.fecha, textos: delDia.map((m) => m.texto) };
}

export function lectorSimple(e: EntradaSimple): LecturaSimple {
  const dudas: string[] = [];
  for (const n of e.sinTexto) dudas.push(`${n}: es una foto o un PDF escaneado (sin texto para leer).`);

  const porFuente: { titulo: string; renglones: Renglon[] }[] = [];
  let notas: string[] = [];
  let fechaPedido: string | null = null;
  const textosCliente: string[] = [];

  if (e.chat) {
    const c = leerChat(e.chat, dudas);
    if (c.renglones.length > 0) porFuente.push({ titulo: "chat", renglones: c.renglones });
    notas = c.notas;
    fechaPedido = c.fecha;
    textosCliente.push(...c.textos);
  }
  for (const f of e.textos) {
    const r = renglonesDeTexto(f, dudas);
    if (r.length > 0) porFuente.push({ titulo: f.titulo, renglones: r });
    textosCliente.push(f.texto);
    if (f.tipo === "mail" && r.length === 0 && f.citado && f.citado.split(/\n/).some((x) => leerLinea(x).codigos.length > 0)) {
      dudas.push("El pedido parece estar en el hilo citado o reenviado del mail.");
    }
    if (f.tipo !== "planilla" && f.tipo !== "pdf" && CONSULTA.test(f.texto)) {
      dudas.push(`${f.titulo}: parece una consulta o un reclamo, no un pedido.`);
    }
  }

  if (porFuente.length > 1) {
    dudas.push(`Hay renglones en varios lugares (${porFuente.map((p) => p.titulo).join(", ")}): pueden ser el mismo pedido repetido.`);
  }
  const renglones = porFuente.flatMap((p) => p.renglones);
  if (renglones.length === 0) dudas.push("No encontró ningún código NV con su cantidad.");

  const todo = textosCliente.join("\n");
  const oc = OC.exec(todo)?.[1] ?? null;
  return {
    resultado: {
      tipo: "pedido",
      cliente_pistas: { razon_social: null, emails: [], telefonos: [], contacto: null, contacto_whatsapp: null, cuit: null },
      oc_numero: oc,
      fecha_pedido: fechaPedido,
      fecha_entrega: null,
      urgente: URGENTE.test(todo),
      transporte: null,
      renglones,
      notas,
    },
    codigos: [...new Set(renglones.map((r) => r.codigo_nv!).filter(Boolean))],
    dudas: [...new Set(dudas)],
  };
}
