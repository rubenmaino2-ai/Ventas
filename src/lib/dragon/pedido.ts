import type { DocumentoCotizacion } from "@/lib/cotizaciones";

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
 *   5. Fecha de entrega, AAAAMMDD
 *   6. Precio unitario, decimal con PUNTO (15.50). Con coma el Dragon da error.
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
  precioUnitario: number;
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

/** Qué lleva el pedido: una línea por renglón de la cotización. */
export function armarPedidoDragon(doc: DocumentoCotizacion, hoy: string = hoyAAAAMMDD()): LineaPedidoDragon[] {
  if (!doc.cliente?.codigo) throw new Error("La cotización no tiene código de cliente del Dragon.");
  if (!doc.renglones.length) throw new Error("La cotización no tiene renglones.");

  return doc.renglones.map((r) => {
    if (!r.codigo_nv) {
      throw new Error(`El renglón ${r.orden} (${r.descripcion}) no tiene código NV: el Dragon no lo puede importar.`);
    }
    return {
      fechaPedido: hoy,
      cliente: doc.cliente.codigo.trim(),
      codigo: r.codigo_nv.trim(),
      cantidad: r.cantidad,
      fechaEntrega: aAAAAMMDD(doc.fecha_entrega),
      precioUnitario: r.precio_unitario,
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
        numeroDragon(l.precioUnitario),
        limpiar(l.observaciones),
        numeroDragon(l.descuentoPct),
      ].join(";") + "\r\n"
    )
    .join("");
}
