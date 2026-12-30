/**
 * Tipos y textos del Cotizador. El documento es lo que devuelve
 * ventas.documento(id): la copia congelada si la cotización ya salió de
 * Borrador, o los datos actuales si todavía es Borrador. Con eso se arman el
 * PDF, el mail, el WhatsApp y el pedido para el Dragon.
 */

export type EstadoCotizacion =
  | "borrador"
  | "enviada"
  | "aprobada"
  | "esperando_alta"
  | "rechazada"
  | "vencida"
  | "pedido_generado"
  | "convertida"
  | "anulada"
  | "reemplazada";

export const ESTADOS: { valor: EstadoCotizacion; etiqueta: string; clase: string }[] = [
  { valor: "borrador", etiqueta: "Borrador", clase: "bg-white/10 text-foreground" },
  { valor: "enviada", etiqueta: "Enviada", clase: "bg-hud-cyan-soft text-hud-cyan" },
  { valor: "aprobada", etiqueta: "Aprobada", clase: "bg-hud-ok/15 text-hud-ok" },
  {
    valor: "esperando_alta",
    etiqueta: "Aprobada – esperando alta de código",
    clase: "bg-hud-warn/15 text-hud-warn",
  },
  { valor: "rechazada", etiqueta: "Rechazada", clase: "bg-hud-bad/15 text-hud-bad" },
  { valor: "vencida", etiqueta: "Vencida", clase: "bg-hud-warn/15 text-hud-warn" },
  { valor: "pedido_generado", etiqueta: "Pedido generado", clase: "bg-hud-blue/20 text-hud-blue" },
  { valor: "convertida", etiqueta: "Convertida", clase: "bg-hud-ok text-hud-bg" },
  { valor: "anulada", etiqueta: "Anulada", clase: "bg-white/5 text-muted-foreground line-through" },
  { valor: "reemplazada", etiqueta: "Reemplazada", clase: "bg-white/5 text-muted-foreground" },
];

export function estadoInfo(estado: string) {
  return ESTADOS.find((e) => e.valor === estado) ?? { valor: estado, etiqueta: estado, clase: "bg-white/10" };
}

export type RenglonDocumento = {
  id_renglon?: string;
  orden: number;
  codigo_nv: string | null;
  a_desarrollar: boolean;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n?: number | null;
  terminal_carter?: string | null;
  terminal_vastago?: string | null;
  /** Descripción de cada terminal (produccion.terminales, sin "SUBC. RESORTE SUP./INF."). */
  terminal_carter_desc?: string | null;
  terminal_vastago_desc?: string | null;
  codigo_base?: string | null;
  cambios?: string[];
  observaciones_tecnicas?: string | null;
  id_muestra?: string | null;
  muestra_codigo?: string | null;
  cantidad: number;
  /** Sin IVA. */
  precio_unitario: number;
  subtotal: number;
  /** Con IVA incluido (las cotizaciones viejas no lo traen: se calcula). */
  precio_final?: number;
  subtotal_final?: number;
  id_producto?: string | null;
  /** A desarrollar: Ø del vástago y cárter calculado. */
  d_vastago?: number | null;
  carter_calculado?: number | null;
  /** La ficha va al final del PDF (las cotizaciones viejas no lo traen: no va). */
  adjuntar_ficha?: boolean;
  /** Datos de la ficha congelados al enviar (formato de src/lib/ficha). */
  ficha?: import("@/lib/fichas").DatosGuardados | null;
};

// ---------------------------------------------------------------------
// Condición de IVA del cliente
// ---------------------------------------------------------------------
export type CondicionIva = "responsable_inscripto" | "monotributista" | "consumidor_final" | "exento";

export const CONDICIONES_IVA: { valor: CondicionIva; etiqueta: string }[] = [
  { valor: "responsable_inscripto", etiqueta: "Responsable Inscripto" },
  { valor: "monotributista", etiqueta: "Monotributista" },
  { valor: "consumidor_final", etiqueta: "Consumidor Final" },
  { valor: "exento", etiqueta: "Exento" },
];

export function etiquetaCondicion(c: string | null | undefined) {
  return CONDICIONES_IVA.find((x) => x.valor === c)?.etiqueta ?? "Responsable Inscripto";
}

/** Responsable Inscripto: precios sin IVA + línea de IVA. El resto: IVA incluido. */
export function preciosConIva(c: string | null | undefined) {
  return !!c && c !== "responsable_inscripto";
}

/** Mismo cálculo que la base (guardar_cotizacion). */
export function netoDesdeFinal(final: number, ivaPct: number) {
  return Math.round(((final * 100) / (100 + ivaPct)) * 100) / 100;
}
export function finalDesdeNeto(neto: number, ivaPct: number) {
  return Math.round(neto * (1 + ivaPct / 100) * 100) / 100;
}

/** Precio y subtotal de un renglón en la base que corresponde a la condición. */
export function precioMostrado(r: RenglonDocumento, conIva: boolean, ivaPct: number) {
  if (!conIva) return { unitario: r.precio_unitario, subtotal: r.subtotal };
  const unitario = r.precio_final ?? finalDesdeNeto(r.precio_unitario, ivaPct);
  return { unitario, subtotal: r.subtotal_final ?? Math.round(r.cantidad * unitario * 100) / 100 };
}

/** Precio de un código en una lista del Dragon (ventas.precios_de_listas). */
export type PrecioDeLista = { lista: string; precio_neto: number; precio_final: number };

/**
 * Aviso de precio en la base equivocada: al que no es Responsable Inscripto
 * se le cargó el precio SIN IVA de una lista, o a un Responsable Inscripto el
 * que ya lleva el IVA. Compara con ±1 peso contra todas las listas. Si el
 * número también es un precio correcto de alguna lista, no avisa.
 */
export function avisoPrecioLista(
  valor: number | null,
  condicion: CondicionIva,
  precios: PrecioDeLista[],
  listaCliente?: string | null
): { lista: string; sugerido: number; conIva: boolean; quien: string } | null {
  if (!valor) return null;
  const conIva = preciosConIva(condicion);
  const mal = (p: PrecioDeLista) => Math.abs(valor - Number(conIva ? p.precio_neto : p.precio_final));
  const bien = (p: PrecioDeLista) => Math.abs(valor - Number(conIva ? p.precio_final : p.precio_neto));
  // El margen evita que 1 peso justo quede afuera por el redondeo de los decimales.
  const cerca = (d: number) => d <= 1.000001;
  if (precios.some((p) => cerca(bien(p)))) return null;
  const lista = precios
    .filter((p) => cerca(mal(p)))
    .sort((a, b) => Number(b.lista === listaCliente) - Number(a.lista === listaCliente) || mal(a) - mal(b))[0];
  if (!lista) return null;
  const quien = {
    responsable_inscripto: "un Responsable Inscripto",
    monotributista: "un monotributista",
    consumidor_final: "un consumidor final",
    exento: "un exento",
  }[condicion];
  return { lista: lista.lista, sugerido: Number(conIva ? lista.precio_final : lista.precio_neto), conIva, quien };
}

export const PRECIOS_FINALES = "Precios finales con IVA incluido";

/**
 * "Precios" en las Condiciones del PDF. Al que no es Responsable Inscripto
 * siempre le dice que son finales con IVA incluido, aunque el texto esté
 * vacío o hable de otra cosa; lo demás que se haya escrito ("Precios en
 * dólares") va a continuación. Lo enviado antes de esta regla no cambia.
 */
export function textoPreciosPdf(
  doc: Pick<DocumentoCotizacion, "condicion_iva" | "texto_precios" | "congelada" | "precios_finales_en_pdf">
): string {
  const texto = doc.texto_precios ?? "";
  if (!preciosConIva(doc.condicion_iva)) return texto;
  if (doc.congelada && !doc.precios_finales_en_pdf) return texto;
  const resto = texto
    .replace(
      /(?:\+|\b(?:m[aá]s|con|sin|no incluyen?|incluyen?|no incluidos?)\b)?\s*(?:\bel\s+)?\bI\.?V\.?A\b\.?(?:\s*\(?\d+(?:[.,]\d+)?\s*%\)?)?(?:\s+(?:no\s+)?incluidos?\b)?/gi,
      ""
    )
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .replace(/([.,;:])[.,;:]+/g, "$1")
    .replace(/^[\s.,;:·-]+|[\s.,;:·-]+$/g, "");
  if (!resto || /^(?:los\s+)?precios(?:\s+finales)?(?:\s+(?:en|son en|expresados en)\s+pesos(?:\s+argentinos)?)?$/i.test(resto)) {
    return `${PRECIOS_FINALES}.`;
  }
  return `${PRECIOS_FINALES}. ${resto}.`;
}

// ---------------------------------------------------------------------
// Renglones "A desarrollar"
// ---------------------------------------------------------------------
export const NOMBRE_CAMBIO: Record<string, string> = {
  carrera: "carrera",
  largo: "largo",
  fuerza: "fuerza",
  terminal_carter: "terminal cárter",
  terminal_vastago: "terminal vástago",
};

/**
 * Observaciones del renglón para el PDF. Vacío si la descripción ya las dice
 * (sin mirar mayúsculas ni espacios) o si la cotización se envió antes de que
 * salieran en el PDF: esa tiene que verse igual que cuando se mandó.
 */
export function observacionesPdf(
  doc: Pick<DocumentoCotizacion, "congelada" | "observaciones_en_pdf">,
  r: Pick<RenglonDocumento, "descripcion" | "observaciones_tecnicas">
) {
  if (doc.congelada && !doc.observaciones_en_pdf) return "";
  const obs = r.observaciones_tecnicas?.trim() ?? "";
  const plano = (t: string) => t.toLocaleLowerCase("es").replace(/\s+/g, " ").trim();
  return plano(r.descripcion).includes(plano(obs)) ? "" : obs;
}

/** Columna Código del PDF / pantalla. */
export function codigoMostrado(r: Pick<RenglonDocumento, "codigo_nv" | "a_desarrollar" | "codigo_base">, enCopia = false) {
  if (r.codigo_nv && !(enCopia && r.a_desarrollar)) return r.codigo_nv;
  if (!r.a_desarrollar) return r.codigo_nv ?? "";
  return r.codigo_base ? `Desarrollo s/ ${r.codigo_base}` : "A DESARROLLAR";
}

/** Saca el prefijo "SUBC. RESORTE SUP./INF." de la descripción de un terminal (por si viene así). */
export function limpiarDescTerminal(d: string | null | undefined) {
  const t = (d ?? "").replace(/^\s*SUB?C?\.?\s*RES(ORTE)?\.?\s*(SUP|INF)\.?\s*/i, "").trim();
  return t || null;
}

/** Código de terminal con su descripción al lado: "5R – ROT. FIJA 20xM8x1,25x13 R 5/16". */
export function terminalTexto(codigo: string | null | undefined, descripcion?: string | null) {
  if (!codigo) return "—";
  const d = limpiarDescTerminal(descripcion);
  return d ? `${codigo} – ${d}` : codigo;
}

type ConTerminales = {
  terminal_carter?: string | null;
  terminal_vastago?: string | null;
  terminal_carter_desc?: string | null;
  terminal_vastago_desc?: string | null;
};

/** "Cárter 5R – Rótula… · Vástago 4R – Rótula plástica" (vacío si no hay terminales). */
export function terminalesTexto(r: ConTerminales) {
  if (!r.terminal_carter && !r.terminal_vastago) return "";
  return `Cárter ${terminalTexto(r.terminal_carter, r.terminal_carter_desc)} · Vástago ${terminalTexto(
    r.terminal_vastago,
    r.terminal_vastago_desc
  )}`;
}

/** Características en una línea: "Carrera 200 mm · Largo 500 mm · 600 N · Cárter 5R – … · Vástago 5R – …". */
export function caracteristicasTexto(r: {
  carrera?: number | null;
  largo?: number | null;
  fuerza_n?: number | null;
} & ConTerminales, formatNumero: (n: number) => string) {
  const partes: string[] = [];
  if (r.carrera) partes.push(`Carrera ${formatNumero(r.carrera)} mm`);
  if (r.largo) partes.push(`Largo ${formatNumero(r.largo)} mm`);
  if (r.fuerza_n) partes.push(`${formatNumero(r.fuerza_n)} N`);
  const t = terminalesTexto(r);
  if (t) partes.push(t);
  return partes.join(" · ");
}

/** Descripción para el cliente de un renglón a desarrollar (editable después). */
export function descripcionDesarrollo(r: {
  codigo_base?: string | null;
  carrera?: number | null;
  largo?: number | null;
  fuerza_n?: number | null;
} & ConTerminales, formatNumero: (n: number) => string) {
  const cab = `Resorte a gas a desarrollar${r.codigo_base ? ` (base ${r.codigo_base})` : ""}`;
  const car = caracteristicasTexto(r, formatNumero);
  return car ? `${cab} · ${car}` : cab;
}

export type DocumentoCotizacion = {
  id_cotizacion: string;
  codigo: string;
  numero: number;
  /** 0 = original; 1, 2… = revisión (COT-0012-R1). Las viejas no lo traen. */
  revision?: number;
  /** Código de la cotización que esta revisión corrige ("COT-0012"). */
  corrige?: string | null;
  estado: EstadoCotizacion;
  congelada: boolean;
  congelado_en?: string;
  /** La copia se congeló con las observaciones de los renglones a la vista (las viejas no lo traen). */
  observaciones_en_pdf?: boolean;
  /** Se envió con la regla "Precios finales con IVA incluido" (las viejas no lo traen). */
  precios_finales_en_pdf?: boolean;
  /** Fechas de calendario, "AAAA-MM-DD". */
  fecha: string;
  validez_dias: number;
  valida_hasta: string;
  plazo_entrega_dias: number;
  /** Solo las cotizaciones viejas (antes la cotización llevaba fecha de entrega). */
  fecha_entrega?: string | null;
  /** Fecha de entrega que se mandó al Dragon en el último pedido generado. */
  fecha_entrega_pedido?: string | null;
  forma_pago: string;
  texto_precios: string;
  observaciones: string | null;
  descuento_pct: number;
  iva_pct: number;
  /** Las cotizaciones viejas no lo traen: Responsable Inscripto. */
  condicion_iva: CondicionIva;
  precios_con_iva: boolean;
  /** Sin código: cotización a un prospecto todavía no vinculado con el Dragon. */
  cliente: { id: string | null; codigo: string | null; razon_social: string };
  /** Datos del prospecto (cotización a alguien que todavía no es cliente del Dragon). */
  prospecto?: {
    id: string;
    nombre: string;
    contacto: string | null;
    telefono: string | null;
    email: string | null;
    cuit: string | null;
  } | null;
  id_prospecto?: string | null;
  /** true = todavía no hay cliente del Dragon: no se genera el pedido. */
  falta_cliente?: boolean;
  atencion: string | null;
  contacto_email: string | null;
  contacto_telefono: string | null;
  preparo: string;
  renglones: RenglonDocumento[];
  totales: { subtotal: number; descuento: number; neto: number; iva: number; total: number };
  /** Configuración del CSV (en vivo, no congelada). */
  dragon?: { precio_con_iva_ri: boolean; precio_con_iva_otros: boolean };
  empresa: {
    banco: string;
    titular: string;
    cuenta: string;
    cbu: string;
    alias: string;
    direccion: string;
    ciudad: string;
    telefono: string;
    whatsapp: string;
    email: string;
    web: string;
  };
};

/** Postgres devuelve numeric como número en JSON; por las dudas se normaliza. */
export function normalizarDocumento(d: DocumentoCotizacion): DocumentoCotizacion {
  const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
  return {
    ...d,
    descuento_pct: n(d.descuento_pct),
    iva_pct: n(d.iva_pct),
    condicion_iva: (d.condicion_iva ?? "responsable_inscripto") as CondicionIva,
    precios_con_iva: preciosConIva(d.condicion_iva),
    renglones: (d.renglones ?? []).map((r) => {
      const opc = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      const precio = n(r.precio_unitario);
      const final = r.precio_final === null || r.precio_final === undefined ? finalDesdeNeto(precio, n(d.iva_pct)) : n(r.precio_final);
      return {
        ...r,
        carrera: opc(r.carrera),
        largo: opc(r.largo),
        fuerza_n: opc(r.fuerza_n),
        cambios: r.cambios ?? [],
        cantidad: n(r.cantidad),
        precio_unitario: precio,
        subtotal: n(r.subtotal),
        precio_final: final,
        subtotal_final:
          r.subtotal_final === null || r.subtotal_final === undefined
            ? Math.round(n(r.cantidad) * final * 100) / 100
            : n(r.subtotal_final),
      };
    }),
    totales: {
      subtotal: n(d.totales?.subtotal),
      descuento: n(d.totales?.descuento),
      neto: n(d.totales?.neto),
      iva: n(d.totales?.iva),
      total: n(d.totales?.total),
    },
  };
}
