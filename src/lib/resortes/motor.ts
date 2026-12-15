/**
 * Motor de cálculo del Asistente de resortes (paso a TypeScript del
 * prototipo motor.js, SIN cambiar fórmulas ni criterios de elección).
 *
 * Medidas en mm, fuerzas en N, momentos en Nm. Bisagra = (0,0), x hacia el
 * frente, y hacia arriba.
 *
 * Reglas que viven acá y no se tocan:
 * - La fuerza de catálogo se mide con el resorte comprimido 10 mm. El largo
 *   es entre centros de terminales.
 * - Con la tapa abierta el resorte está totalmente estirado.
 * - Tope de carga por vástago (Ø8 650 N, Ø10/Ø11 1.000 N, Ø12,45/Ø16
 *   2.000 N): los valores salen de Configuración (`q.topes`); si no vienen,
 *   se usan esos. Los códigos que lo pasan no se sugieren.
 * - Menos de −20 °C no se sugiere código (lo controla el formulario).
 *
 * Este archivo no importa nada: lo usan la pantalla, el PDF (servidor) y la
 * prueba automática (scripts/probar-motor.mjs).
 */

export const RAD = Math.PI / 180;
/** Progresión media (K) cuando no se pudo calcular con la fórmula. */
export const KMED = 1.48;

/**
 * Renglón del catálogo (ventas.catalogo_resortes): código, descripción,
 * largo, carrera, fuerza, terminal cárter, terminal vástago, K, Ø vástago,
 * 1 si K se calculó / 0 si es el valor medio.
 */
export type Fila = [string, string, number, number, number, string, string, number, number, number];

/** Topes de carga por diámetro de vástago (Configuración). */
export type Topes = { d8: number; d10: number; d12: number };
export const TOPES_DEFECTO: Topes = { d8: 650, d10: 1000, d12: 2000 };

export type Forma = "porton" | "cajon";
export type Tipo = "porton" | "cajon" | "capot" | "bajo";

/** Datos de la tapa que recibe el motor. */
export type Entrada = {
  forma: Forma;
  tipo?: Tipo;
  peso: number;
  largo: number;
  cg: number;
  ancho: number;
  e: number;
  tmin: number;
  terminal: "todos" | "rotula" | "ojal";
  cant: number;
  arranque: "ayuda" | "sola";
  sosten: number;
  a0: number;
  a1: number;
  prof: number;
  alto?: number;
  fondo?: number;
  acostado?: boolean;
  sinIdeal?: boolean;
  topes?: Topes;
};

/** Una solución (código existente, a desarrollar o de stock). */
export type Solucion = {
  a: number;
  x: number;
  y: number;
  n: number;
  l: number;
  s: number;
  f: number;
  k: number;
  cod: string | null;
  desc: string;
  tc: string;
  tv: string;
  vas: number;
  kest: boolean;
  acostado: boolean;
  costo: number;
  cierra: number;
  abre: number;
  /** De stock: código del resorte al que se le cambia la carga, o "stock". */
  base?: string;
  stock?: boolean;
};

export type Resultado = {
  opciones: Solucion[];
  ideal: Solucion | null;
  total: number;
  todos: Solucion[];
  diag: { entra: boolean; carrera: boolean };
};

export const n0 = (v: number, d = 0) => Number(v).toLocaleString("es-AR", { maximumFractionDigits: d });
export const cm = (v: number) => n0(v / 10, 1);

/** Punto de la tapa a distancia a de la bisagra y separado e hacia el interior. */
export const ptTapa = (a: number, e: number, t: number): [number, number] => [
  a * Math.cos(t) + e * Math.sin(t),
  a * Math.sin(t) - e * Math.cos(t),
];

/** La fuerza de catálogo se mide con el resorte comprimido 10 mm. Fuerza con x mm de compresión. */
export const fuerza = (f: number, k: number, s: number, x: number) => {
  const c = 1 - 1 / k;
  return (f * (1 - (c * 10) / s)) / (1 - (c * Math.min(s, Math.max(0, x))) / s);
};

/** Tope de carga según el diámetro del vástago (definido por NV, editable en Configuración). */
export const tope = (d: number, t: Topes = TOPES_DEFECTO) => (!d ? t.d12 : d < 9 ? t.d8 : d < 12 ? t.d10 : t.d12);
export const vastagoPara = (f: number, t: Topes = TOPES_DEFECTO) => (f <= t.d8 ? 8 : f <= t.d10 ? 10 : 12.5);

export type Estado = {
  A: [number, number];
  B: [number, number];
  L: number;
  brazo: number;
  F: number;
  Mr: number;
  Mp: number;
  mano: number;
};

type Geo = Pick<Solucion, "a" | "x" | "y" | "n" | "l" | "s" | "f" | "k">;

export function estado(q: Entrada, s: Geo, grados: number): Estado {
  const t = grados * RAD,
    A = ptTapa(s.a, q.e, t),
    dx = A[0] - s.x,
    dy = A[1] - s.y,
    L = Math.hypot(dx, dy);
  const brazo = (A[0] * dy - A[1] * dx) / L,
    F = fuerza(s.f, s.k, s.s, s.l - L);
  const Mr = (s.n * F * brazo) / 1000,
    Mp = (q.peso * 9.81 * q.cg * Math.cos(t)) / 1000;
  return { A, B: [s.x, s.y], L, brazo, F, Mr, Mp, mano: (Mp - Mr) / (q.largo / 1000) };
}

/**
 * B sale de la geometría: con la tapa abierta el resorte está totalmente
 * estirado, así que A, la altura de B y el largo definen el punto.
 * q.sosten: grados de apertura desde los que se tiene que sostener sola.
 * q.acostado: cajón poco profundo, resorte casi horizontal.
 */
export function resolver(q: Entrada, cat: Fila[], sinTope?: boolean): Resultado {
  const tp = q.topes ?? TOPES_DEFECTO;
  const N = 15,
    T = [...Array(N + 1)].map((_, i) => (q.a0 + ((q.a1 - q.a0) * i) / N) * RAD);
  const C = T.map(Math.cos),
    S = T.map(Math.sin),
    Mp = C.map((c) => (q.peso * 9.81 * q.cg * c) / 1000);
  const desde = q.acostado
    ? Math.max(3, Math.ceil((q.sosten / (q.a1 - q.a0)) * N - 0.01))
    : q.arranque === "sola"
      ? 0
      : 3;
  const tf = (273 + q.tmin) / 293,
    Lm = q.largo / 1000,
    porL = new Map<number, { r: Fila[]; m: number }>(),
    diag = { entra: false, carrera: false };
  for (const r of cat) {
    if (q.terminal !== "todos" && !(tipoTerm(r[5]) === q.terminal && tipoTerm(r[6]) === q.terminal)) continue;
    if (!sinTope && r[4] > tope(r[8], tp)) continue;
    let g = porL.get(r[2]);
    if (!g) porL.set(r[2], (g = { r: [], m: 0 }));
    g.r.push(r);
    if (r[3] > g.m) g.m = r[3];
  }
  const Ls = [...porL.entries()].filter(([l]) => l >= 120 && l <= 1250),
    P = q.forma === "porton";
  const x0 = P ? -(q.fondo ?? q.prof) + 20 : 20,
    x1 = P ? -20 : q.largo - 20,
    y0 = P ? -(q.alto ?? 0) + 20 : Math.min(-20, -q.prof + 20),
    py = -y0 > 500 ? 20 : 10;
  const mejor = new Map<string, Solucion>();
  let des: Solucion | null = null;
  const L = new Float64Array(N + 1),
    br = new Float64Array(N + 1),
    nn = q.cant ? [q.cant] : [1, 2];
  const evaluar = (a: number, l: number, s: number, f: number, k: number, n: number) => {
    let cierra = 0,
      abre = 0,
      neto0 = 0;
    for (let i = 0; i <= N; i++) {
      const M = (n * fuerza(f, k, s, l - L[i]) * br[i]) / 1000;
      if (i >= desde && M * tf < 1.05 * Mp[i]) return null;
      const d = (M - Mp[i]) / Lm;
      if (i === 0) neto0 = d;
      if (d > cierra) cierra = d;
      if (-d > abre) abre = -d;
    }
    return {
      cierra,
      abre,
      c:
        cierra +
        0.7 * abre +
        0.03 * f * n +
        0.05 * l +
        (q.arranque !== "sola" && neto0 > 0 ? 80 : 0) +
        (a < 120 ? (120 - a) * 0.5 : 0) +
        (n === 1 ? (q.ancho && q.ancho <= 600 ? 8 : 60) : 0),
    };
  };
  for (let a = 40; a <= q.largo * 0.8; a += a < 300 ? 10 : 20) {
    const Ax = a * C[N] + q.e * S[N],
      Ay = a * S[N] - q.e * C[N];
    for (let y = -20; y >= y0; y -= py)
      for (const [l, g] of Ls) {
        const h2 = l * l - (Ay - y) * (Ay - y);
        if (h2 < 0) continue;
        const h = Math.sqrt(h2);
        for (const x of [Ax - h, Ax + h]) {
          if (x < x0 || x > x1) continue;
          if (q.acostado && (x < q.largo * 0.3 || x < a + 60 || h < Math.abs(Ay - y))) continue;
          diag.entra = true;
          const l0 = Math.hypot(a * C[0] + q.e * S[0] - x, a * S[0] - q.e * C[0] - y);
          if (l - l0 > g.m - 5 || l - l0 < 25) continue;
          let min = 1e9,
            ok = true;
          for (let i = 0; i <= N; i++) {
            const px = a * C[i] + q.e * S[i],
              pY = a * S[i] - q.e * C[i],
              dx = px - x,
              dy = pY - y,
              d = Math.hypot(dx, dy);
            L[i] = d;
            br[i] = (px * dy - pY * dx) / d;
            if (d < min) min = d;
            if ((i >= desde && i > 0 && br[i] <= 5) || d > l + 1) {
              ok = false;
              break;
            }
          }
          if (!ok || l - min > g.m - 5) continue;
          diag.carrera = true;
          for (const r of g.r) {
            if (r[3] < l - min + 5) continue;
            for (const n of nn) {
              const v = evaluar(a, l, r[3], r[4], r[7], n);
              if (!v) continue;
              const p = mejor.get(r[0]);
              let cc = v.c + (r[9] ? 0 : 10) + (r[8] > 11 ? 30 : 0);
              if (p && cc >= p.costo) continue;
              const z = { a, x, y, n, l, s: r[3], f: r[4], k: r[7], acostado: !!q.acostado };
              cc += 20 * (Number(!sirveEn(q, z, y + 10, 10)) + Number(!sirveEn(q, z, y - 10, 10)));
              if (!p || cc < p.costo)
                mejor.set(r[0], {
                  a,
                  x,
                  y,
                  n,
                  l,
                  s: r[3],
                  f: r[4],
                  k: r[7],
                  cod: r[0],
                  desc: r[1],
                  tc: r[5],
                  tv: r[6],
                  vas: r[8],
                  kest: !!r[9],
                  acostado: !!q.acostado,
                  costo: cc,
                  cierra: v.cierra,
                  abre: v.abre,
                });
            }
          }
          const s = Math.ceil((l - min + 5) / 5) * 5;
          if (q.sinIdeal || l % 5 || l - 2 * s < 95) continue;
          for (const n of nn) {
            let f = 0;
            for (let i = desde; i <= N; i++) {
              const m = (Mp[i] * 1.05) / tf / ((n * fuerza(1, KMED, s, l - L[i]) * br[i]) / 1000);
              if (m > f) f = m;
            }
            f = Math.max(50, Math.ceil(f / 10) * 10);
            if (f > 2000 || (f > 650 && l - 2 * s < 110)) continue;
            const v = evaluar(a, l, s, f, KMED, n);
            if (!v) continue;
            let cc = v.c;
            if (des && cc >= des.costo) continue;
            const z = { a, x, y, n, l, s, f, k: KMED, acostado: !!q.acostado };
            cc += 20 * (Number(!sirveEn(q, z, y + 10, 10)) + Number(!sirveEn(q, z, y - 10, 10)));
            if (!des || cc < des.costo)
              des = {
                a,
                x,
                y,
                n,
                l,
                s,
                f,
                k: KMED,
                cod: null,
                desc: "A desarrollar",
                tc: "",
                tv: "",
                vas: vastagoPara(f, tp),
                kest: false,
                acostado: !!q.acostado,
                costo: cc,
                cierra: v.cierra,
                abre: v.abre,
              };
          }
        }
      }
  }
  const todos = [...mejor.values()].sort((p, r) => p.costo - r.costo),
    sal: Solucion[] = [];
  for (const m of todos) {
    if (sal.some((z) => z.l === m.l && z.s === m.s && z.f === m.f)) continue;
    sal.push(m);
    if (sal.length === 3) break;
  }
  return { opciones: sal, ideal: des, total: todos.length, todos, diag };
}

/** ¿Sigue funcionando si B se marca a otra altura, sobre el mismo arco? */
export function sirveEn(
  q: Entrada,
  s: Geo & { acostado?: boolean },
  y: number,
  pasos = 30
): boolean {
  const Ao = ptTapa(s.a, q.e, q.a1 * RAD),
    lado = s.x < Ao[0] ? -1 : 1,
    g0 = s.acostado ? q.sosten : q.arranque === "sola" ? 0 : 0.2 * (q.a1 - q.a0),
    tf = (273 + q.tmin) / 293;
  const h2 = s.l * s.l - (Ao[1] - y) ** 2,
    P = q.forma === "porton";
  if (h2 < 0 || y > -10 || y < (P ? -(q.alto ?? 0) : -q.prof) + 10) return false;
  const z = { ...s, y, x: Ao[0] + lado * Math.sqrt(h2) };
  if (P ? z.x > -10 : z.x < 10 || z.x > q.largo - 10) return false;
  for (let i = 0; i <= pasos; i++) {
    const g = q.a0 + ((q.a1 - q.a0) * i) / pasos,
      e = estado(q, z, g);
    if (s.l - e.L > s.s - 3) return false;
    if (g >= q.a0 + g0 && e.Mr * tf < e.Mp) return false;
  }
  return true;
}

/** Cuánto se puede correr la altura de B sin que deje de funcionar. */
export function rangoB(q: Entrada, s: Geo & { acostado?: boolean }): [number, number] {
  let ar = s.y,
    ab = s.y;
  while (ar + 5 <= s.y + 50 && sirveEn(q, s, ar + 5)) ar += 5;
  while (ab - 5 >= s.y - 50 && sirveEn(q, s, ab - 5)) ab -= 5;
  return [-ar, -ab];
}

/** Primer ángulo (desde cerrada) en que la tapa se sostiene sola. */
export function seSostiene(q: Entrada, s: Geo): number | null {
  for (let g = 0; g <= q.a1 - q.a0; g++) {
    const e = estado(q, s, q.a0 + g);
    if (e.Mr >= e.Mp) return g;
  }
  return null;
}

export type ResultadoStock =
  | {
      ok: true;
      mejor: Solucion;
      actual: Solucion | null;
      min: number;
      max: number;
      tope: number;
      ya: string[];
    }
  | { ok: false; motivo: string };

/** Resorte en stock al que se le cambia la carga. r: renglón de catálogo. */
export function conStock(q: Entrada, r: Fila, cat: Fila[]): ResultadoStock {
  const tps = q.topes ?? TOPES_DEFECTO;
  const tp = tope(r[8], tps),
    Q: Entrada = { ...q, terminal: "todos", sinIdeal: true },
    hacer = (max: number, paso: number, libre?: boolean) => {
      const v: Fila[] = [];
      for (let f = 50; f <= max; f += paso) v.push([String(f), r[1], r[2], r[3], f, r[5], r[6], r[7], r[8], r[9]]);
      if (r[4] <= max && r[4] % paso) v.push([String(r[4]), r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9]]);
      return resolver(Q, v, libre);
    };
  const R = hacer(tp, 10);
  if (R.total) {
    const m = R.opciones[0],
      fs = R.todos.map((z) => z.f),
      act = R.todos.find((z) => z.f === r[4]);
    const ya = cat.filter((z) => z[2] === r[2] && z[3] === r[3] && z[4] === m.f && z[8] === r[8]).map((z) => z[0]);
    const arma = (z: Solucion): Solucion => ({
      ...z,
      cod: z.f === r[4] && r[0] ? r[0] : null,
      base: r[0] || "stock",
      desc: r[1],
    });
    return {
      ok: true,
      mejor: arma(m),
      actual: act && act.f !== m.f ? arma(act) : null,
      min: Math.min(...fs),
      max: Math.max(...fs),
      tope: tp,
      ya,
    };
  }
  if (!R.diag.entra)
    return { ok: false, motivo: `Con ${n0(r[2])} mm de largo no entra: no hay dónde fijarlo dentro del espacio disponible.` };
  if (!R.diag.carrera)
    return { ok: false, motivo: `La carrera de ${n0(r[3])} mm no alcanza: la tapa no llegaría a cerrar o a abrir del todo.` };
  const G = hacer(5000, 50, true);
  return {
    ok: false,
    motivo: G.total
      ? `Harían falta unos ${n0(Math.min(...G.todos.map((z) => z.f)))} N y con vástago de ${n0(r[8], 2)} mm el tope es ${n0(tp)} N.`
      : "Entra, pero no llega a sostener la tapa en todo el recorrido.",
  };
}

/** Datos para calcular el peso por partes (medidas en mm, densidades en kg/m³). */
export type Partes = {
  largo: number;
  ancho: number;
  esp: number;
  placas: number;
  dens: number;
  marco: boolean;
  perfil: string;
  ca: number;
  cb: number;
  pared: number;
  densM: number;
  trav: number;
  extra: number;
};

/** Peso por partes, en kg. Medidas en mm. */
export function pesoPartes(m: Partes): [string, number][] {
  const { largo: L, ancho: W } = m,
    p: [string, number][] = [];
  if (m.esp > 0) p.push([m.placas > 1 ? "Planchas (2)" : "Plancha", (L * W * m.esp * m.placas * m.dens) / 1e9]);
  if (m.marco) {
    const e = m.pared,
      A =
        m.perfil === "redondo"
          ? Math.PI * (m.ca - e) * e
          : m.perfil === "angulo"
            ? (m.ca + m.cb - e) * e
            : 2 * (m.ca + m.cb - 2 * e) * e;
    p.push(["Marco", (A * 2 * (L + W) * m.densM) / 1e9]);
    if (m.trav > 0) p.push([m.trav > 1 ? `Travesaños (${m.trav})` : "Travesaño", (A * W * m.trav * m.densM) / 1e9]);
  }
  if (m.extra > 0) p.push(["Otros", m.extra]);
  return p;
}

export const TERM: Record<string, string> = {
  "5R": "Rótula fija M8",
  "4R": "Rótula plástica",
  "01": "Ojal estampado Ø8",
  "1R": "Ojal estampado Ø8",
  "3R": "Ojal corto Ø8",
  "20": "Rótula plástica M8",
  "14": "Ojal Ø8, ancho 12",
  "19": "Rótula esférica grande M8",
  "18": "Rótula esférica chica",
  "2S": "Ojal Ø8",
  "25": "Ojal Ø10, ancho 12",
  "30": "Ojal de hierro Ø10",
  "16": "Rótula esférica inclinada",
  "15": "Rótula esférica grande",
  "13": "Ojal Ø6,5",
  "21": "Rótula esférica chica M8",
  "8R": "Rótula fija M8 larga",
  "7R": "Rótula fija M8",
  "36": "Horquilla Ø8",
  "6R": "Rótula fija M8",
  "10": "Ojal cuadrado Ø8",
  "40": "Rótula fija perno largo",
  "38": "Ojal estampado Ø10",
  "39": "Rótula fija M8",
  "12": "Rótula esférica grande 3/8",
  "31": "Ojal de hierro Ø9,5",
  "9R": "Rótula fija M6",
  "11": "Ojal cuadrado Ø13",
  "35": "Ojal de hierro Ø10,25",
  "42": "Horquilla Ø8 con perno",
  "41": "Rótula esférica inclinada",
  "23": "Rótula plástica M6",
  "2R": "Ojal Ø8",
  "34": "Tuerca 3/8",
  "33": "Tuerca M10",
};

export function tipoTerm(c: string): "rotula" | "ojal" | "otro" {
  const d = TERM[c] || "";
  return d.startsWith("Rótula") ? "rotula" : d.startsWith("Ojal") ? "ojal" : "otro";
}
