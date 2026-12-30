import { codigoMostrado, finalDesdeNeto, type DocumentoCotizacion } from "../cotizaciones.ts";
import { esCodigoDragon, mensajeNoEsDelDragon } from "./cliente.ts";
import { textoDragon } from "./texto.ts";

/**
 * PEDIDO PARA EL DRAGONFISH — único lugar donde se arma.
 *
 * Hoy sale como archivo CSV para el diseño de importación "00PEDIDO" del
 * Dragon. Más adelante se va a mandar por la API REST del Dragon: en ese
 * momento se reemplaza solo `pedidoDragonCsv` por la llamada a la API;
 * `armarPedidoDragon` (qué datos lleva cada línea) queda igual.
 *
 * Formato probado en el Dragon:
 * - Separador ";", sin encabezado, una línea por renglón. Fin de línea CRLF.
 *   El Dragon arma UN pedido por cada combinación cliente + observación
 *   (probado el 19/12/2026 en la base PRUEBA): por eso varias cotizaciones
 *   y pedidos recibidos van en un mismo archivo ("Para el Dragon") y cada
 *   uno sale como pedido aparte. La base (NV / PRUEBA) es la que está
 *   abierta al importar; importar dos veces el mismo archivo duplica.
 * - Solo caracteres comunes, sin acentos ni "·" (ver ./texto.ts): si no, el
 *   Dragon rechaza el archivo entero sin avisar.
 * - Columnas, en este orden exacto:
 *   1. Fecha del pedido, AAAAMMDD (hoy)
 *   2. Código de cliente del Dragon (solo números: ver ./cliente.ts)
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
  if (!esCodigoDragon(doc.cliente.codigo)) {
    // Una cotización aprobada no se edita: el cliente se cambia con "Corregir".
    throw new Error(`${mensajeNoEsDelDragon(doc.cliente.codigo, doc.cliente.razon_social)} (con "Corregir" en la cotización).`);
  }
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
  const limpiar = (t: string) => textoDragon(t.replace(/[;\r\n]/g, " ")).trim();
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
