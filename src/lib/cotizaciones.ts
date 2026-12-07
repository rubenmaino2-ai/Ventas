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
  | "rechazada"
  | "vencida"
  | "pedido_generado"
  | "convertida";

export const ESTADOS: { valor: EstadoCotizacion; etiqueta: string; clase: string }[] = [
  { valor: "borrador", etiqueta: "Borrador", clase: "bg-white/10 text-foreground" },
  { valor: "enviada", etiqueta: "Enviada", clase: "bg-hud-cyan-soft text-hud-cyan" },
  { valor: "aprobada", etiqueta: "Aprobada", clase: "bg-hud-ok/15 text-hud-ok" },
  { valor: "rechazada", etiqueta: "Rechazada", clase: "bg-hud-bad/15 text-hud-bad" },
  { valor: "vencida", etiqueta: "Vencida", clase: "bg-hud-warn/15 text-hud-warn" },
  { valor: "pedido_generado", etiqueta: "Pedido generado", clase: "bg-hud-blue/20 text-hud-blue" },
  { valor: "convertida", etiqueta: "Convertida", clase: "bg-hud-ok text-hud-bg" },
];

export function estadoInfo(estado: string) {
  return ESTADOS.find((e) => e.valor === estado) ?? { valor: estado, etiqueta: estado, clase: "bg-white/10" };
}

export type RenglonDocumento = {
  orden: number;
  codigo_nv: string | null;
  a_desarrollar: boolean;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
};

export type DocumentoCotizacion = {
  id_cotizacion: string;
  codigo: string;
  numero: number;
  estado: EstadoCotizacion;
  congelada: boolean;
  congelado_en?: string;
  /** Fechas de calendario, "AAAA-MM-DD". */
  fecha: string;
  validez_dias: number;
  valida_hasta: string;
  plazo_entrega_dias: number;
  fecha_entrega: string;
  forma_pago: string;
  texto_precios: string;
  observaciones: string | null;
  descuento_pct: number;
  iva_pct: number;
  cliente: { id: string; codigo: string; razon_social: string };
  atencion: string | null;
  contacto_email: string | null;
  contacto_telefono: string | null;
  preparo: string;
  renglones: RenglonDocumento[];
  totales: { subtotal: number; descuento: number; neto: number; iva: number; total: number };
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
    renglones: (d.renglones ?? []).map((r) => ({
      ...r,
      carrera: r.carrera === null ? null : Number(r.carrera),
      largo: r.largo === null ? null : Number(r.largo),
      cantidad: n(r.cantidad),
      precio_unitario: n(r.precio_unitario),
      subtotal: n(r.subtotal),
    })),
    totales: {
      subtotal: n(d.totales?.subtotal),
      descuento: n(d.totales?.descuento),
      neto: n(d.totales?.neto),
      iva: n(d.totales?.iva),
      total: n(d.totales?.total),
    },
  };
}
