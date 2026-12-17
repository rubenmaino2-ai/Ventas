/**
 * Hoja ilustrada de preguntas para el cliente (preguntas.js del prototipo):
 * preguntas 1 a 5, la 6 ("solo si no pudiste pesarla") con 6.1 a 6.3, y al
 * final las 2 fotos. Es igual para todos los clientes: sale en
 * la pestaña "Preguntas al cliente" y como PDF en el link fijo
 * https://ventas.resortesnv.com.ar/c/medidas.
 *
 * leerRespuestas() lee lo que contestó el cliente con LOS MISMOS números, y
 * también las respuestas a la hoja vieja (6, 7 y 8 sueltas).
 */
import type { Dibujo, Forma, Clase } from "./dibujo";
import type { Contacto, Rico } from "./textos";
import type { Tipo } from "./motor";

export type Pregunta = {
  /** Número que se ve: 1…5, o "6.1"…"6.3" en las de la 6. */
  n: number | string;
  titulo: string;
  parrafos: Rico[];
  /** Aclaración en letra chica, debajo de los párrafos. */
  aclaracion?: Rico;
  respuesta: string;
  figura: Dibujo;
};

export type HojaPreguntas = {
  titulo: string;
  resumen: string;
  medir: { titulo: string; intro: Rico; preguntas: Pregunta[] };
  /** Pregunta 6, con sus subpreguntas 6.1 a 6.3 (con sangría). */
  sinPeso: { n: number; titulo: string; intro: Rico; preguntas: Pregunta[] };
  /** Va al final de todo, después de la 6.3. */
  fotos: { titulo: string; parrafos: Rico[]; figuras: Dibujo[] };
  pie: Rico[];
};

// Ayudas de dibujo (las del prototipo).
const T = (x: number, y: number, texto: string, anchor: "start" | "middle" | "end" = "middle", c: Clase = "tg"): Forma => ({
  t: "text",
  x,
  y,
  texto,
  anchor,
  c,
});
const L = (x1: number, y1: number, x2: number, y2: number, c: Clase): Forma => ({ t: "line", x1, y1, x2, y2, c });
const R = (x: number, y: number, w: number, h: number, c: Clase = "cu", rx = 0): Forma => ({ t: "rect", x, y, w, h, rx, c });
const B = (cx: number, cy: number): Forma => ({ t: "circle", cx, cy, r: 9, c: "bi" });
/** Cota con topes en los extremos. */
const D = (a: number, b: number, c: number, d: number): Forma[] => {
  const h = b === d;
  return [
    L(a, b, c, d, "ct"),
    ...(h ? [L(a, b - 9, a, b + 9, "ct"), L(c, b - 9, c, b + 9, "ct")] : [L(a - 9, b, a + 9, b, "ct"), L(a - 9, d, a + 9, d, "ct")]),
  ];
};
/** Flecha curva: de (a,b) a (e,f) con control (c,d). */
const F = (a: number, b: number, c: number, d: number, e: number, f: number): Forma => {
  const g = Math.atan2(f - d, e - c),
    p = (s: number) => `${(e - 14 * Math.cos(g + s)).toFixed(1)} ${(f - 14 * Math.sin(g + s)).toFixed(1)}`;
  return { t: "path", d: `M${a} ${b}Q${c} ${d} ${e} ${f}M${p(0.5)}L${e} ${f}L${p(-0.5)}`, c: "fle" };
};
const S = (h: number, aria: string, formas: (Forma | Forma[])[]): Dibujo => ({ w: 480, h, aria, formas: formas.flat() });
const Bi = (cx: number, cy: number): Forma => ({ t: "circle", cx, cy, r: 28, c: "fr" });

const ABRE = S(420, "Las cuatro formas de abrir", [
  T(22, 34, "A", "middle", "let"), R(50, 50, 50, 110), L(100, 50, 100, 155, "fa"), L(100, 50, 205, 50, "ta"), B(100, 50), F(112, 150, 185, 145, 196, 66), T(120, 192, "Cuelga, queda horizontal", "middle", "ch"),
  T(262, 34, "B", "middle", "let"), R(290, 110, 140, 50), L(290, 110, 430, 110, "fa"), L(290, 110, 290, 20, "ta"), B(290, 110), F(422, 98, 405, 30, 308, 26), T(360, 192, "Cajón, queda vertical", "middle", "ch"),
  T(22, 244, "C", "middle", "let"), R(50, 330, 140, 50), L(50, 330, 190, 330, "fa"), L(50, 330, 118, 235, "ta"), B(50, 330), F(184, 318, 180, 265, 134, 240), T(120, 412, "Capot, queda inclinada", "middle", "ch"),
  T(262, 244, "D", "middle", "let"), R(290, 340, 140, 22), L(290, 340, 430, 340, "fa"), L(290, 340, 290, 245, "ta"), B(290, 340), F(422, 328, 405, 258, 308, 252), T(360, 412, "Cajón de menos de 15 cm", "middle", "ch"),
]);
const LARGO = S(320, "Medida de la bisagra al borde que se levanta, en un cajón y en una puerta que cuelga", [
  L(20, 84, 20, 160, "re"), L(206, 84, 206, 160, "re"), R(20, 180, 186, 80), L(20, 175, 206, 175, "ta"), B(20, 175), D(20, 105, 206, 105), T(113, 90, "¿cuántos cm?"), T(113, 298, "Cajón o capot"),
  R(244, 46, 66, 212), L(310, 46, 310, 254, "ta"), B(310, 46), L(324, 46, 362, 46, "re"), L(316, 256, 362, 256, "re"), D(346, 46, 346, 256), T(360, 146, "¿cuántos", "start"), T(360, 172, "cm?", "start"), T(330, 298, "Puerta que cuelga"),
]);
const PESO = S(230, "La tapa sola sobre una balanza", [
  T(240, 62, "La tapa sola, desmontada"), R(80, 110, 320, 20, "ma", 3), R(150, 134, 180, 56, "cu", 8), R(195, 146, 90, 32, "et", 5), T(240, 169, "¿kg?", "middle", "en2"),
]);
const PROF = S(260, "Profundidad del cajón desde la bisagra hacia abajo", [
  R(100, 90, 290, 120), L(100, 90, 100, 24, "ta"), B(100, 90), D(200, 90, 200, 210), T(217, 157, "¿cuántos cm?", "start"), T(76, 97, "Bisagra", "end"), T(245, 244, "Fondo del cajón"),
]);
const FRIO = S(250, "Termómetro con la marca de diez grados bajo cero", [
  R(150, 24, 34, 170, "cu", 17), Bi(167, 205), R(160, 135, 14, 60, "fr"), L(190, 90, 214, 90, "ct"), T(224, 97, "0 °C", "start"), L(190, 135, 214, 135, "ct"), T(224, 142, "10 bajo cero", "start"), T(224, 196, "¿Baja de acá?", "start", "gr2"),
]);
const ANCHO = S(270, "Ancho de la tapa, del lado de la bisagra", [
  T(240, 32, "Lado de las bisagras"), R(90, 60, 300, 140), R(130, 48, 44, 16, "ma", 3), R(306, 48, 44, 16, "ma", 3), D(90, 230, 390, 230), T(240, 262, "¿cuántos cm?"),
]);
const PLANCHA = S(250, "Plancha de un lado o de los dos lados", [
  T(240, 30, "Espesor de la plancha, en mm"), L(118, 40, 118, 92, "re"), L(358, 40, 358, 92, "re"),
  R(30, 96, 180, 12, "ma"), R(32, 110, 38, 38), R(170, 110, 38, 38), T(120, 215, "De un solo lado"), R(270, 96, 180, 12, "ma"), R(272, 110, 38, 38), R(410, 110, 38, 38), R(270, 150, 180, 12, "ma"), T(360, 215, "De los dos lados"),
]);
const MARCO = S(290, "Medida del caño, espesor de pared y travesaños", [
  R(60, 70, 130, 130, "ma"), R(78, 88, 94, 94, "hu"), D(60, 50, 190, 50), T(125, 36, "¿mm?"), D(38, 70, 38, 200), T(125, 142, "Caño"), L(172, 135, 172, 228, "re"), L(190, 135, 190, 228, "re"), L(150, 222, 172, 222, "ct"), L(190, 222, 212, 222, "ct"), T(181, 256, "Pared, en mm"),
  R(310, 70, 130, 130, "ma"), R(324, 84, 102, 44, "hu"), R(324, 142, 102, 44, "hu"), L(375, 135, 375, 228, "re"), T(375, 256, "Travesaño"),
]);
const MARCOS = [30, 260].map((x) => R(x, 6, 190, 136, "mr", 8));
const FOTOS_CAJON = S(222, "Cajón, tipo B o D: fotos de costado con la tapa cerrada y abierta", [
  MARCOS,
  R(65, 78, 120, 40), L(65, 75, 185, 75, "ta"), B(65, 75), R(295, 88, 120, 34), L(295, 85, 295, 24, "ta"), B(295, 85), T(125, 172, "cerrado", "middle", "ch"), T(355, 172, "abierto", "middle", "ch"),
  T(240, 210, "Cajón (B o D)", "middle", "tg"),
]);
// Puerta que cuelga: el mueble a la izquierda y la tapa colgando de la bisagra
// de arriba (cerrada, vertical) o levantada (abierta, horizontal).
const FOTOS_PUERTA = S(222, "Puerta que cuelga, tipo A: fotos de costado con la tapa cerrada y abierta", [
  MARCOS,
  R(68, 30, 50, 100), L(121, 30, 121, 130, "ta"), B(121, 30), R(298, 30, 50, 100), L(351, 30, 441, 30, "ta"), B(351, 30), T(125, 172, "cerrada", "middle", "ch"), T(355, 172, "abierta", "middle", "ch"),
  T(240, 210, "Puerta que cuelga (A)", "middle", "tg"),
]);

const RAYA = "______________";

export function hojaPreguntas(contacto: Contacto): HojaPreguntas {
  return {
    titulo: "Qué necesitamos para tu resorte",
    resumen: "Con estos datos calculamos qué resorte a gas va en tu tapa y dónde se coloca.",
    medir: {
      titulo: "Medí y anotá",
      intro:
        "Necesitás una cinta métrica. Contestanos por WhatsApp con el número de cada pregunta y tu respuesta, o completá esta hoja y mandanos una foto.",
      preguntas: [
        {
          n: 1,
          titulo: "¿Cómo abre?",
          parrafos: ["Elegí el dibujo que más se parece. La línea llena es la tapa **abierta** y la de puntos, **cerrada**."],
          respuesta: "Respuesta (A, B, C o D): ______",
          figura: ABRE,
        },
        {
          n: 2,
          titulo: "¿Cuánto mide la tapa?",
          parrafos: ["Medí desde el **centro de la bisagra** hasta el **borde que se levanta**, con la tapa cerrada."],
          respuesta: `Respuesta: ${RAYA} cm`,
          figura: LARGO,
        },
        {
          n: 3,
          titulo: "¿Cuánto pesa?",
          parrafos: [
            "Es el peso de la **tapa completa**, con todo lo que lleva puesto: vidrio, cerradura, manijas.",
            "Si no la podés pesar, completá la pregunta 6.",
          ],
          respuesta: `Respuesta: ${RAYA} kg`,
          figura: PESO,
        },
        {
          n: 4,
          titulo: "Solo si es un cajón (tipo de apertura B o D): ¿cuánto lugar hay adentro?",
          parrafos: [],
          aclaracion: "Profundidad desde la bisagra hasta el fondo.",
          respuesta: `Respuesta: ${RAYA} cm`,
          figura: PROF,
        },
        {
          n: 5,
          titulo: "¿Trabaja con mucho frío?",
          parrafos: ["Con temperaturas muy bajas el resorte empuja menos. Solo nos importa si baja de **10 grados bajo cero**."],
          respuesta: "Respuesta: No ____   Sí ____ , llega a ______ °C",
          figura: FRIO,
        },
      ],
    },
    sinPeso: {
      n: 6,
      titulo: "Solo si no pudiste pesarla",
      intro: "Con estos datos calculamos el peso. Si contestaste la 3, no hace falta.",
      preguntas: [
        {
          n: "6.1",
          titulo: "¿Qué ancho tiene?",
          parrafos: ["Medilo en el mismo sentido en que van las bisagras."],
          respuesta: `Respuesta: ${RAYA} cm`,
          figura: ANCHO,
        },
        {
          n: "6.2",
          titulo: "¿Cómo es la plancha?",
          parrafos: ["Decinos el **material** (chapa, aluminio, madera), el **espesor** y si va de un lado o de los dos."],
          respuesta: `Respuesta: ${RAYA}${RAYA}`,
          figura: PLANCHA,
        },
        {
          n: "6.3",
          titulo: "¿Tiene marco de caño?",
          parrafos: [
            "Decinos la **medida** del caño (por ejemplo 30 x 30), el **espesor de la pared** y cuántos **travesaños** tiene en el medio.",
            "Si no sabés el espesor de la pared, mandanos una foto de una punta del caño.",
          ],
          respuesta: `Respuesta: ${RAYA}${RAYA}`,
          figura: MARCO,
        },
      ],
    },
    fotos: {
      titulo: "Y mandanos dos fotos",
      parrafos: [
        "**De costado, cerrada.** Que se vean toda la tapa y la bisagra.",
        "**De costado, abierta** hasta donde querés que quede.",
        "Si ya tenía un resorte, sacale una foto al código.",
      ],
      figuras: [FOTOS_CAJON, FOTOS_PUERTA],
    },
    pie: [
      "**¿Dudas para medir? Mandanos una foto y te ayudamos.**",
      `WhatsApp ${contacto.whatsapp} · ${contacto.email} · ${contacto.web}`,
    ],
  };
}

/** Ángulos cerrada / abierta de cada forma de abrir. */
export const ANGULOS: Record<Tipo, [number, number]> = { porton: [-90, 0], cajon: [0, 90], capot: [0, 60], bajo: [0, 90] };

/** Lo que se sacó de las respuestas. null = no contestó o no se entiende. */
export type Respuestas = {
  tipo: Tipo | null;
  largo: string | null;
  peso: string | null;
  ancho: string | null;
  prof: string | null;
  frio: "si" | "no" | null;
  tfrio: string | null;
  /** Texto de plancha y marco (6.2 y 6.3; 7 y 8 en la hoja vieja), para cargarlos a mano. */
  plancha: string | null;
  marco: string | null;
  /** Números de ancho, plancha y marco según la hoja que contestó: nueva (6.1, 6.2, 6.3) o vieja (6, 7, 8). */
  nros: { ancho: string; plancha: string; marco: string };
  ok: string[];
  no: string[];
  /** Hubo al menos una respuesta numerada. */
  algo: boolean;
};

/**
 * Lee las respuestas pegadas ("1) B", "2: 100", "3 - 30 kg", "6.1) 80"…).
 * Mismos números que la hoja. Lo que no contestó queda en null (vacío y
 * marcado).
 *
 * Hoja nueva: 6.1 ancho, 6.2 plancha, 6.3 marco ("6.1", "6,1", "6-1", "6.1)"…).
 * Hoja vieja: 6 ancho, 7 plancha, 8 marco. Si aparece alguna 6.x se toma la
 * numeración nueva; si no, la vieja.
 */
export function leerRespuestas(texto: string): Respuestas {
  const r: Record<number, string> = {};
  const sub: Record<number, string> = {};
  const limpiar = (t: string) => {
    const i = t.lastIndexOf(":");
    return (i >= 0 ? t.slice(i + 1) : t).trim();
  };
  for (const l of texto.split("\n")) {
    // 6.1 / 6,1 / 6-1 / 6 . 1: el dígito de la subpregunta tiene que terminar
    // ahí (así "6. 1,20" o "6-100" de la hoja vieja no se toman como 6.1).
    const s6 = l.match(/^\s*6\s*[.,\-]\s*([123])(?!\d|[.,]\d)\s*[).:\-]?\s*(.*)$/);
    if (s6) {
      const t = limpiar(s6[2]);
      if (t) sub[+s6[1]] = t;
      continue;
    }
    const m = l.match(/^\s*(\d{1,2})\s*[).:\-]\s*(.*)$/);
    if (!m) continue;
    const t = limpiar(m[2]);
    if (t) r[+m[1]] = t;
  }
  const nueva = Object.keys(sub).length > 0;
  if (nueva) {
    // Hoja nueva: la 6 es solo el título; 6.1 a 6.3 van donde iban 6, 7 y 8.
    delete r[6];
    delete r[7];
    delete r[8];
    if (sub[1] !== undefined) r[6] = sub[1];
    if (sub[2] !== undefined) r[7] = sub[2];
    if (sub[3] !== undefined) r[8] = sub[3];
  }
  const nros = nueva ? { ancho: "6.1", plancha: "6.2", marco: "6.3" } : { ancho: "6", plancha: "7", marco: "8" };
  const algo = Object.keys(r).length > 0;
  const nu = (k: number) => {
    const m = (r[k] || "").replace(",", ".").match(/\d+(\.\d+)?/);
    return m ? m[0] : null;
  };
  const ok: string[] = [],
    no: string[] = [];
  const a = (r[1] || "").toLowerCase();
  const tipo: Tipo | null = /^d\b|poco prof/.test(a)
    ? "bajo"
    : /^a\b|cuelga|horizontal/.test(a)
      ? "porton"
      : /^b\b|caj[oó]n|vertical|ba[uú]l/.test(a)
        ? "cajon"
        : /^c\b|inclin|cap/.test(a)
          ? "capot"
          : null;
  (tipo ? ok : no).push("cómo abre (1)");
  const largo = nu(2);
  (largo ? ok : no).push("largo (2)");
  const peso = nu(3);
  const ancho = peso === null ? nu(6) : null;
  if (peso !== null) ok.push("peso (3)");
  else if (ancho !== null) {
    ok.push(`ancho (${nros.ancho})`);
    no.push(`peso: cargá plancha y marco con las respuestas ${nros.plancha} y ${nros.marco}`);
  } else no.push("peso (3)");
  let prof: string | null = null;
  if (tipo !== "porton") {
    prof = nu(4);
    (prof ? ok : no).push("espacio adentro (4)");
  }
  const f = (r[5] || "").toLowerCase();
  let frio: "si" | "no" | null = null,
    tfrio: string | null = null;
  if (/^no/.test(f)) {
    frio = "no";
    ok.push("frío (5)");
  } else if (/^s[ií]|\d/.test(f)) {
    frio = "si";
    const v = nu(5);
    if (v !== null) {
      tfrio = String(-Number(v));
      ok.push("frío (5)");
    } else no.push("a cuántos grados (5)");
  } else no.push("frío (5)");
  return { tipo, largo, peso, ancho, prof, frio, tfrio, plancha: r[7] ?? null, marco: r[8] ?? null, nros, ok, no, algo };
}
