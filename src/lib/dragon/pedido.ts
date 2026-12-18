// Rutas relativas con .ts: así también lo carga la prueba automática (npm run test:pedidos).
import { codigoMostrado, finalDesdeNeto, type DocumentoCotizacion } from "../cotizaciones.ts";
import { codigoRenglon, type DetallePedido, type RenglonPedido } from "../pedidos/tipos.ts";

/**
 * PEDIDO PARA EL DRAGONFISH — único lugar donde se arma.
 *
 * Hoy sale como archivo CSV para el diseño de importación "00PEDIDO" del
 * Dragon. Más adelante se va a mandar por la API REST del Dragon: en ese
 * momento se reemplaza solo `pedidoDragonCsv` por la llamada a la API;
 * `armarPedidoDragon` (qué datos lleva cada línea) queda igual.
 *
 * Formato probado en el Dragon:
 * - Separador ";", sin encabezado, una línea por renglón. Todas las líneas
 *   del archivo entran como un solo pedido. Fin de línea CRLF.
 * - Columnas, en este orden exacto:
 *   1. Fecha del pedido, AAAAMMDD (hoy)
 *   2. Código de cliente del Dragon
 *   3. Código NV del artículo
 *   4. Cantidad
 *   5. Fecha de entrega, AAAAMMDD. La cotización ya no la lleva (solo el
 *      plazo en días): se elige al generar el pedido (hoy + plazo, editable)
 *      y con ella se arman los montajes.
 *   6. Precio unitario, decimal con PUNTO (15.50). Con coma el Dragon da error.
 *      Sin IVA o con IVA incluido según Configuración ("Precio que recibe el
 *      Dragon"), por separado para Responsable Inscripto y para el resto.
 *      Por defecto, sin IVA para todos. Sale de la cotización (los dos
 *      precios se guardan siempre), no de cómo se cargó.
 *   7. Observaciones: el número COT-xxxx (así la cotización pasa sola a
 *      Convertida cuando el pedido vuelve a Producción)
 *   8. % descuento general, decimal con punto. SIEMPRE se manda, aunque sea
 *      0: vacío, el Dragon aplica el descuento de la ficha del cliente.
 * - Ejemplo real:
 *     20261207;382020;16005;1;20261218;10;COT-PRUEBA2;0
 *     20261207;382020;23014GG;2;20261218;15.50;COT-PRUEBA2;0
 */

export type LineaPedidoDragon = {
  fechaPedido: string; // AAAAMMDD
  cliente: string;
  codigo: string;
  cantidad: number;
  fechaEntrega: string; // AAAAMMDD
  /** null = sin precio (va vacío; solo desde Pedidos recibidos, aceptado por una persona). */
  precioUnitario: number | null;
  observaciones: string;
  descuentoPct: number;
};

/** Hoy en Argentina como AAAAMMDD. */
export function hoyAAAAMMDD(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(ahora)
    .replace(/-/g, "");
}

/** "2026-12-18" → "20261218" */
function aAAAAMMDD(fecha: string): string {
  return fecha.slice(0, 10).replace(/-/g, "");
}

/** Número con punto decimal: 10 → "10", 15.5 → "15.50", 0 → "0". */
export function numeroDragon(n: number): string {
  const v = Math.round(Number(n) * 100) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

/** ¿El Dragon recibe el precio con IVA incluido para esta cotización? */
export function dragonConIva(doc: DocumentoCotizacion) {
  const ri = doc.condicion_iva === "responsable_inscripto" || !doc.condicion_iva;
  return ri ? !!doc.dragon?.precio_con_iva_ri : !!doc.dragon?.precio_con_iva_otros;
}

/** Mensaje cuando la cotización es de un prospecto todavía no vinculado. */
export const FALTA_CLIENTE_DRAGON = "Dar de alta el cliente en el Dragon y vincularlo.";

/**
 * Qué lleva el pedido: una línea por renglón de la cotización.
 * `fechaEntrega` = "AAAA-MM-DD" elegida al generarlo.
 */
export function armarPedidoDragon(
  doc: DocumentoCotizacion,
  fechaEntrega: string,
  hoy: string = hoyAAAAMMDD()
): LineaPedidoDragon[] {
  if (doc.falta_cliente || !doc.cliente?.codigo) throw new Error(FALTA_CLIENTE_DRAGON);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaEntrega ?? "")) throw new Error("Falta la fecha de entrega del pedido.");
  if (!doc.renglones.length) throw new Error("La cotización no tiene renglones.");

  const faltan = doc.renglones.filter((r) => !r.codigo_nv);
  if (faltan.length) {
    throw new Error(
      `Faltan códigos: ${faltan
        .map((r) => `renglón ${r.orden} (${codigoMostrado(r, true)})`)
        .join(", ")}. Pedí el alta o asigná el código antes de generar el pedido.`
    );
  }
  const conIva = dragonConIva(doc);
  const cliente = doc.cliente.codigo;

  return doc.renglones.map((r) => {
    if (!r.codigo_nv) throw new Error(`El renglón ${r.orden} no tiene código NV.`);
    return {
      fechaPedido: hoy,
      cliente: cliente.trim(),
      codigo: r.codigo_nv.trim(),
      cantidad: r.cantidad,
      fechaEntrega: aAAAAMMDD(fechaEntrega),
      precioUnitario: conIva ? (r.precio_final ?? finalDesdeNeto(r.precio_unitario, doc.iva_pct)) : r.precio_unitario,
      observaciones: doc.codigo,
      descuentoPct: doc.descuento_pct ?? 0,
    };
  });
}

/** Archivo para importar en el Dragon (diseño 00PEDIDO). */
export function pedidoDragonCsv(lineas: LineaPedidoDragon[]): string {
  const limpiar = (t: string) => t.replace(/[;\r\n]/g, " ").trim();
  return lineas
    .map((l) =>
      [
        l.fechaPedido,
        limpiar(l.cliente),
        limpiar(l.codigo),
        numeroDragon(l.cantidad),
        l.fechaEntrega,
        l.precioUnitario == null ? "" : numeroDragon(l.precioUnitario),
        limpiar(l.observaciones),
        numeroDragon(l.descuentoPct),
      ].join(";") + "\r\n"
    )
    .join("");
}

// ---------------------------------------------------------------------
// PEDIDOS RECIBIDOS (PED-0001…): mismo formato 00PEDIDO, uno o dos
// archivos según el reparto (base NV y/o base PRUEBA).
// ---------------------------------------------------------------------

export type ArchivoPedidoDragon = {
  base: "NV" | "PRUEBA";
  nombre: string; // PED-0012-NV.csv
  lineas: LineaPedidoDragon[];
};

export type PedidoRecibidoDragon = {
  archivos: ArchivoPedidoDragon[];
  observacion: string;
  /** Lo que no entró en la OBS por el largo máximo del Dragon. */
  cortado: string[];
};

/** Cambios de un renglón: "20155G: 1000N plásticas chinas" (sin repetir lo mismo dos veces). */
export function cambiosRenglon(r: Pick<RenglonPedido, "producto" | "articulo_dragon" | "observacion" | "observacion_auto">): string | null {
  const partes: string[] = [];
  for (const t of [r.observacion_auto, r.observacion]) {
    const v = (t ?? "").trim();
    if (!v) continue;
    const bajo = v.toLowerCase();
    if (partes.some((p) => p.toLowerCase().includes(bajo))) continue;
    // Si la de la persona ya incluye la automática, queda solo la de la persona.
    for (let i = partes.length - 1; i >= 0; i--) if (bajo.includes(partes[i].toLowerCase())) partes.splice(i, 1);
    partes.push(v);
  }
  if (!partes.length) return null;
  const cod = codigoRenglon(r);
  return `${cod ? `${cod}: ` : ""}${partes.join(" ")}`;
}

/**
 * Observación del pedido (la misma en todas las líneas):
 * "PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas · urgente Cotrab".
 * Si el Dragon tiene un largo máximo (Configuración), entra primero PED, después
 * OC, después los cambios y al final la observación general; lo que no entra se avisa.
 */
export function observacionPedidoRecibido(det: DetallePedido): { texto: string; cortado: string[] } {
  const p = det.pedido;
  const piezas: string[] = [p.codigo];
  if (p.oc_numero) piezas.push(`OC ${p.oc_numero}`);
  for (const r of det.renglones) {
    const c = cambiosRenglon(r);
    if (c) piezas.push(c);
  }
  if (p.observacion?.trim()) piezas.push(p.observacion.trim());
  const limpiar = (t: string) => t.replace(/[;\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  const max = det.config?.dragon_obs_max ?? null;

  let texto = "";
  const cortado: string[] = [];
  for (const pieza of piezas.map(limpiar)) {
    const nuevo = texto ? `${texto} · ${pieza}` : pieza;
    if (!cortado.length && (max == null || nuevo.length <= max)) {
      texto = nuevo;
    } else if (!texto) {
      texto = pieza.slice(0, max ?? undefined); // el PED siempre va, aunque sea cortado
    } else {
      // Respeta el orden: lo que viene después de algo que no entró, tampoco va.
      cortado.push(pieza);
    }
  }
  return { texto, cortado };
}

/** Qué lleva el pedido recibido. Solo con el pedido controlado (lo controla la base y la pantalla). */
export function armarPedidoRecibidoDragon(det: DetallePedido, hoy: string = hoyAAAAMMDD()): PedidoRecibidoDragon {
  const p = det.pedido;
  if (!p.cliente_codigo) throw new Error("Falta confirmar el cliente.");
  if (!p.fecha_entrega) throw new Error("Falta la fecha de entrega.");
  if (!det.renglones.length) throw new Error("El pedido no tiene renglones.");
  const sinCodigo = det.renglones.filter((r) => !codigoRenglon(r));
  if (sinCodigo.length) throw new Error(`Faltan códigos en los renglones ${sinCodigo.map((r) => r.orden).join(", ")}.`);

  const { texto, cortado } = observacionPedidoRecibido(det);
  const linea = (r: RenglonPedido, cantidad: number): LineaPedidoDragon => ({
    fechaPedido: hoy,
    cliente: p.cliente_codigo!.trim(),
    codigo: codigoRenglon(r)!.trim(),
    cantidad,
    fechaEntrega: aAAAAMMDD(p.fecha_entrega!),
    precioUnitario: r.precio,
    observaciones: texto,
    descuentoPct: Number(p.descuento_pct ?? 0),
  });

  const archivos: ArchivoPedidoDragon[] = [];
  const nv = det.renglones.filter((r) => Number(r.cantidad_nv) > 0).map((r) => linea(r, Number(r.cantidad_nv)));
  const prueba = det.renglones.filter((r) => Number(r.cantidad_prueba) > 0).map((r) => linea(r, Number(r.cantidad_prueba)));
  if (nv.length) archivos.push({ base: "NV", nombre: `${p.codigo}-NV.csv`, lineas: nv });
  if (prueba.length) archivos.push({ base: "PRUEBA", nombre: `${p.codigo}-PRUEBA.csv`, lineas: prueba });
  if (!archivos.length) throw new Error("No hay cantidades para mandar.");
  return { archivos, observacion: texto, cortado };
}
