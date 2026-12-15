/**
 * Lo que hace la pantalla Calcular del prototipo (index.html) con el
 * formulario, sin tocar el DOM: leer los campos, armar la lista de opciones,
 * los avisos, las medidas y el resumen. Mismos textos y mismas reglas.
 */
import {
  cm,
  conStock,
  estado,
  n0,
  pesoPartes,
  rangoB,
  resolver,
  seSostiene,
  TERM,
  type Entrada,
  type Fila,
  type ResultadoStock,
  type Solucion,
  type Tipo,
  type Topes,
} from "./motor";
import { ANGULOS } from "./preguntas";

/** Valores del formulario, tal cual se escriben (texto). */
export type Valores = Record<CampoId, string>;

export type CampoId =
  | "tipo"
  | "largo"
  | "modo"
  | "peso"
  | "bal"
  | "ancho"
  | "mat"
  | "esp"
  | "placas"
  | "marco"
  | "matm"
  | "pared"
  | "ca"
  | "cb"
  | "trav"
  | "extra"
  | "prof"
  | "alto"
  | "arranque"
  | "sosten"
  | "cant"
  | "frio"
  | "tfrio"
  | "a0"
  | "a1"
  | "cg"
  | "e"
  | "terminal";

/** Mínimo y máximo de cada campo numérico (los del prototipo). */
export const LIMITES: Partial<Record<CampoId, [number, number]>> = {
  largo: [15, 300],
  peso: [0.5, 500],
  bal: [0.2, 300],
  ancho: [10, 400],
  esp: [0, 80],
  pared: [0.5, 12],
  ca: [8, 200],
  cb: [8, 200],
  trav: [0, 20],
  extra: [0, 200],
  prof: [4, 200],
  tfrio: [-60, -10],
  sosten: [15, 60],
  alto: [10, 300],
  a0: [-90, 60],
  a1: [-45, 110],
  cg: [1, 300],
  e: [0, 20],
};

/** El ejemplo con el que arranca el prototipo ("Volver al ejemplo"). */
export const EJEMPLO: Valores = {
  tipo: "cajon",
  largo: "100",
  modo: "peso",
  peso: "30",
  bal: "15",
  ancho: "80",
  mat: "7850",
  esp: "1.25",
  placas: "1",
  marco: "cuadrado",
  matm: "7850",
  pared: "1.5",
  ca: "30",
  cb: "30",
  trav: "1",
  extra: "0",
  prof: "40",
  alto: "",
  arranque: "ayuda",
  sosten: "30",
  cant: "2",
  frio: "no",
  tfrio: "-15",
  a0: "0",
  a1: "90",
  cg: "",
  e: "2",
  terminal: "todos",
};

export const ANGULOS_TIPO = ANGULOS;

/** Número válido dentro de los límites del campo, o null. */
export function num(v: Valores, id: CampoId): number | null {
  const t = (v[id] ?? "").trim().replace(",", ".");
  if (t === "") return null;
  const x = parseFloat(t);
  const [mn, mx] = LIMITES[id] ?? [-1e9, 1e9];
  return Number.isFinite(x) && x >= mn && x <= mx ? x : null;
}

export type LecturaForm = { q: Entrada; partes: [string, number][] | null } | { err: string; partes?: [string, number][] | null };

/** leerForm() del prototipo. */
export function leerForm(v: Valores, topes: Topes): LecturaForm {
  const t = v.tipo as Tipo | "";
  if (!t) return { err: "Elegí cómo queda la tapa cuando la abrís del todo." };
  const nom: [CampoId, string][] = [
    ["largo", "el largo de la tapa"],
    ["prof", "la profundidad disponible"],
    ["a0", "el ángulo cerrada"],
    ["a1", "el ángulo abierta"],
    ["e", "la separación del soporte"],
    ["sosten", "el ángulo desde el que se sostiene"],
  ];
  const n: Partial<Record<CampoId, number>> = {};
  for (const [k, texto] of nom) {
    if (k === "prof" && t === "porton") continue;
    const x = num(v, k);
    if (x === null) return { err: "Revisá " + texto + "." };
    n[k] = x;
  }
  const largo = n.largo!;
  const m = v.modo;
  let peso: number,
    ancho = 0,
    partes: [string, number][] | null = null;
  const cg = (v.cg ?? "").trim() === "" ? largo / 2 : num(v, "cg");
  if (cg === null || cg > largo) return { err: "El centro de gravedad tiene que estar dentro de la tapa." };

  if (m === "peso") {
    const p = num(v, "peso");
    if (p === null) return { err: "Revisá el peso." };
    peso = p;
  } else if (m === "balanza") {
    const b = num(v, "bal");
    if (b === null) return { err: "Revisá la lectura de la balanza." };
    peso = (b * largo) / cg;
  } else {
    const mc = v.marco;
    const d: Partial<Record<CampoId, number>> = {};
    const ks: CampoId[] = ["ancho", "esp", "extra", ...(mc === "no" ? [] : (["pared", "ca", "trav", ...(mc === "redondo" ? [] : ["cb"])] as CampoId[]))];
    for (const k of ks) {
      const x = num(v, k);
      if (x === null) return { err: "Revisá los datos para calcular el peso." };
      d[k] = x;
    }
    if (mc !== "no" && d.pared! * 2 >= Math.min(d.ca!, d.cb ?? d.ca!)) {
      return { err: "El espesor de pared no puede ser tan grande para ese caño." };
    }
    partes = pesoPartes({
      largo: largo * 10,
      ancho: d.ancho! * 10,
      esp: d.esp!,
      placas: +v.placas,
      dens: +v.mat,
      marco: mc !== "no",
      perfil: mc,
      ca: d.ca ?? 0,
      cb: d.cb ?? d.ca ?? 0,
      pared: d.pared ?? 0,
      densM: +v.matm,
      trav: Math.round(d.trav || 0),
      extra: d.extra!,
    });
    peso = partes.reduce((x, y) => x + y[1], 0);
    ancho = d.ancho! * 10;
    if (peso < 0.3) return { err: "Cargá la plancha o el marco para calcular el peso.", partes: null };
  }
  let tmin = 0;
  if (v.frio === "") return { err: "Contestá si puede hacer más frío que 10 grados bajo cero.", partes };
  if (v.frio === "si") {
    const x = num(v, "tfrio");
    if (x === null) return { err: "Revisá la temperatura: tiene que ser entre −10 y −60 °C.", partes };
    tmin = x;
    if (tmin < -20) {
      return {
        err: "A menos de −20 °C hay que consultarlo con NV: el sello y el aceite estándar no son para ese frío. No sugiero un código.",
        partes,
      };
    }
  }
  const alto = t !== "porton" ? 100 : (v.alto ?? "").trim() === "" ? largo : num(v, "alto");
  if (alto === null) return { err: "Revisá el alto del lateral.", partes };
  if (n.a1! - n.a0! < 15) return { err: "La tapa tiene que abrir al menos 15°.", partes };

  return {
    partes,
    q: {
      forma: t === "porton" ? "porton" : "cajon",
      tipo: t,
      largo: largo * 10,
      ancho,
      peso,
      cg: cg * 10,
      prof: t === "porton" ? 400 : n.prof! * 10,
      fondo: t === "porton" ? 150 : undefined,
      alto: alto * 10,
      a0: n.a0!,
      a1: n.a1!,
      e: n.e! * 10,
      tmin,
      sosten: n.sosten!,
      arranque: v.arranque === "sola" ? "sola" : "ayuda",
      cant: +v.cant,
      terminal: v.terminal === "rotula" ? "rotula" : v.terminal === "ojal" ? "ojal" : "todos",
      topes,
    },
  };
}

export type Calculo =
  | { err: string; partes?: [string, number][] | null }
  | {
      q: Entrada;
      partes: [string, number][] | null;
      lista: Solucion[];
      stock: { fila: Fila; z: ResultadoStock; mejor: Solucion | null; actual: Solucion | null } | null;
    };

/** calcular() + probarStock() del prototipo. `stock`: renglón del resorte de stock a probar. */
export function calcular(v: Valores, cat: Fila[], topes: Topes, stock: Fila | null): Calculo {
  const r = leerForm(v, topes);
  if ("err" in r) return r;
  const q = r.q;
  const R = resolver(q, cat);
  let l: (Solucion | null | undefined)[] = [...R.opciones, R.ideal];
  if (q.tipo === "bajo") {
    const A = resolver({ ...q, acostado: true }, cat),
      n = R.opciones.slice(0, 2),
      a = A.opciones.slice(0, 2),
      b = n[0];
    const buena =
      b &&
      b.cierra < 120 &&
      b.abre < 40 &&
      ((x) => x[1] - x[0] >= 10)(rangoB(q, b));
    l = buena ? [...n, a[0], R.ideal] : [...a, n[0], A.ideal];
  }
  const lista = l.filter(Boolean) as Solucion[];
  if (!lista.length) {
    return {
      err: 'Con estas medidas no encuentro un resorte que entre y levante la tapa. Probá con más profundidad, o con "Cajón poco profundo" si es un cajón.',
      partes: r.partes,
    };
  }
  let st: Extract<Calculo, { q: Entrada }>["stock"] = null;
  if (stock) {
    let z = conStock(q, stock, cat);
    if (!z.ok && q.tipo === "bajo") {
      const y = conStock({ ...q, acostado: true }, stock, cat);
      if (y.ok) z = y;
    }
    let mejor: Solucion | null = null,
      actual: Solucion | null = null;
    if (z.ok) {
      mejor = { ...z.mejor, stock: true };
      actual = z.actual ? { ...z.actual, stock: true } : null;
      lista.push(mejor);
      if (actual) lista.push(actual);
    }
    st = { fila: stock, z, mejor, actual };
  }
  return { q, partes: r.partes, lista, stock: st };
}

export const nombre = (o: Solucion) => (o.cod ? "NV " + o.cod : "A desarrollar");
export const basado = (o: Solucion) =>
  o.base && !o.cod ? (o.base === "stock" ? "con el resorte de stock" : "basado en " + o.base) : "";

/** Encabezado del resultado (r-sub, r-cod, r-desc). */
export function encabezado(S: Solucion) {
  const b = basado(S);
  return {
    sub: (S.n === 1 ? "1 resorte" : S.n + " resortes") + " de " + n0(S.f) + " N" + (S.stock ? ", de stock" : ""),
    cod: nombre(S),
    desc: b
      ? `${b[0].toUpperCase() + b.slice(1)}, cargado a ${n0(S.f)} N`
      : S.cod
        ? `Hoy se usa en: ${S.desc}`
        : `Largo ${n0(S.l)} mm, carrera ${n0(S.s)} mm, vástago Ø${n0(S.vas, 1)}`,
  };
}

/** Las seis medidas a la vista ([título, valor, detalle]). */
export function medidas(q: Entrada, S: Solucion): [string, string, string][] {
  const ce = estado(q, S, q.a0),
    Q = { ...q, acostado: S.acostado },
    rb = rangoB(Q, S),
    so = seSostiene(q, S) ?? 0;
  return [
    ["Punto A, sobre la tapa", cm(S.a) + " cm", "desde la bisagra"],
    [
      "Punto B, altura",
      cm(-S.y) + " cm",
      "debajo de la bisagra" + (rb[1] - rb[0] >= 10 ? `, sirve de ${cm(rb[0])} a ${cm(rb[1])}` : ", sin margen"),
    ],
    ["Punto B, " + (q.forma === "porton" ? "hacia adentro" : "hacia el frente"), "≈ " + n0(Math.abs(S.x) / 10) + " cm", "se marca con el resorte puesto"],
    ["Para cerrar", n0(S.cierra / 9.81, 1) + " kg", "empujando en el borde"],
    [
      "Para abrir",
      S.abre > 1 ? n0(S.abre / 9.81, 1) + " kg" : ce.Mr > ce.Mp * 1.02 ? "sube sola" : "casi nada",
      so > 0 ? `se sostiene sola desde ${so}°` : "desde cerrada",
    ],
    ["Largo / carrera", n0(S.l) + " / " + n0(S.s), "mm"],
  ];
}

/** Avisos (con **negrita**), en el orden del prototipo. */
export function avisos(q: Entrada, S: Solucion): string[] {
  const ab = estado(q, S, q.a1),
    ce = estado(q, S, q.a0),
    Q = { ...q, acostado: S.acostado },
    rb = rangoB(Q, S),
    so = seSostiene(q, S);
  const a: string[] = [];
  if (S.abre > 60)
    a.push(
      `**Riesgo al cerrar:** por debajo de ${so}° el resorte casi no frena y la tapa cae con casi todo su peso. Avisale al cliente por los dedos.`
    );
  if (S.cierra > 120) a.push(`Va a ser dura de cerrar (unos ${n0(S.cierra / 9.81)} kg). Conviene revisar con el cliente si es aceptable.`);
  if (ce.Mr > ce.Mp * 1.02 && q.a0 > -80) a.push("Cerrada, el resorte puede más que el peso: necesita traba para que no se abra sola.");
  if (rb[1] - rb[0] < 10) a.push("La altura de B no tiene margen: medio centímetro de error se nota.");
  if (q.a1 >= 80)
    a.push(`Vertical, los resortes siguen empujando (${n0(ab.Mr)} Nm). Poné un tope o cadena que frene la tapa en ${n0(q.a1)}°.`);
  if (S.n === 1 && (!q.ancho || q.ancho > 600)) a.push("Con un solo resorte, una tapa ancha se puede torcer.");
  if (!S.cod)
    a.push(
      S.base && S.base !== "stock"
        ? `Al cambiar la carga es otro código: se cotiza como "A desarrollar", basado en ${S.base}.`
        : 'No es un código existente: se cotiza como "A desarrollar".'
    );
  if (S.cod && !S.kest) a.push("De este código no pude calcular la progresión con la fórmula; usé un valor medio.");
  a.push(
    "Con calor empuja más: a 60 °C, cerca de un 14%. La tapa cuesta más de cerrar.",
    "Confirmá con una prueba antes de vender en cantidad: la progresión es calculada, no medida."
  );
  return a;
}

/** Texto bajo "¿Alcanza en todo el recorrido?". */
export function textoCurva(q: Entrada, S: Solucion): string {
  const so = seSostiene(q, S);
  return S.acostado
    ? `Hasta los ${so}° la levantás vos. Desde ahí el resorte puede más que el peso.`
    : "La línea del resorte tiene que ir por encima de la del peso.";
}

/** Una opción de la lista (texto de cada botón). */
export function textoOpcion(o: Solucion) {
  const b = basado(o);
  return {
    titulo: o.cod || "A desarrollar",
    sub: `${o.n} × ${n0(o.f)} N${o.stock ? " · stock" : ""}${o.acostado ? " · acostado" : ""}`,
    medidas: `${n0(o.l)} mm, carrera ${n0(o.s)} mm`,
    terminales: b ? b : o.cod ? (TERM[o.tc] || o.tc) + " / " + (TERM[o.tv] || o.tv) : "Terminales a definir",
    cerrar: `Cerrar: ${n0(o.cierra / 9.81, 1)} kg`,
    abrir: o.abre > 1 ? "Al abrir: " + n0(o.abre / 9.81, 1) + " kg" : "Al abrir: casi nada",
  };
}

/** Resultado de "Ver si sirve" (con **negrita**). */
export function textoStock(st: NonNullable<Extract<Calculo, { q: Entrada }>["stock"]>): string[] {
  const r = st.fila,
    z = st.z;
  const nom = r[0] ? "NV " + r[0] : "Ese resorte";
  if (!z.ok) return [`**No sirve.** ${nom}: ${z.motivo}`];
  const m = st.mejor!,
    a = st.actual;
  const t = [
    `**Sirve.** ${nom} (${n0(r[2])} mm, carrera ${n0(r[3])} mm): cargalo a **${n0(m.f)} N**. Funciona desde ${n0(z.min)} N${
      z.max < z.tope ? " hasta " + n0(z.max) + " N" : ""
    }; tope del vástago, ${n0(z.tope)} N.`,
  ];
  if (r[0])
    t.push(
      m.cod
        ? "Es la carga que ya tiene: no hay que cambiarla."
        : a
          ? `Con los ${n0(r[4])} N que ya tiene también funciona, aunque no es lo ideal.`
          : `Con los ${n0(r[4])} N que tiene hoy no alcanza o sobra.`
    );
  if (z.ya.length && !m.cod) t.push(`Ya existe con esas medidas y esa carga: **${z.ya.join(", ")}**.`);
  t.push("Quedó agregado en Opciones, con su posición y tutorial.");
  return t;
}

/** "Copiar resumen". */
export function resumen(q: Entrada, S: Solucion): string {
  const b = basado(S);
  return `${S.cod ? "NV " + S.cod : "A DESARROLLAR" + (b ? ", " + b : "")} · ${S.n} u. · ${n0(S.f)} N · largo ${n0(S.l)} mm · carrera ${n0(
    S.s
  )} mm\nTapa: ${n0(q.largo / 10)} x ${n0(q.ancho / 10)} cm, ${n0(q.peso, 1)} kg, abre de ${n0(q.a0)}° a ${n0(q.a1)}°\nA (tapa): ${cm(
    S.a
  )} cm de la bisagra\nB (fijo): ${cm(-S.y)} cm abajo y unos ${n0(Math.abs(S.x) / 10)} cm ${
    q.forma === "porton" ? "hacia adentro" : "hacia el frente"
  }\nFuerza para cerrar: ${n0(S.cierra / 9.81, 1)} kg en el borde`;
}

/** Puntos de la curva de momentos (40 tramos, de cerrada a abierta). */
export function curva(q: Entrada, S: Solucion) {
  const N = 40;
  return [...Array(N + 1)].map((_, i) => estado(q, S, q.a0 + ((q.a1 - q.a0) * i) / N));
}
