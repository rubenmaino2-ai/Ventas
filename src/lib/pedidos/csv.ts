import { exigirClienteDragon } from "../dragon/cliente.ts";
import { textoDragon } from "../dragon/texto.ts";
import type { LineaPedidoDragon } from "../dragon/pedido.ts";

/**
 * Qué lleva el CSV de un pedido recibido. El FORMATO del archivo es el del
 * cotizador (diseño 00PEDIDO): lo escribe `pedidoDragonCsv` de
 * src/lib/dragon/pedido.ts, no se duplica. Acá solo se arman las líneas:
 * - una por renglón y por base (NV / PRUEBA según el reparto);
 * - observación única del pedido, repetida en cada línea, con el PED
 *   primero (así el pedido pasa solo a "Ingresado" cuando vuelve del
 *   Dragon): "PED-0012 - OC 005776 - 20155G: 1000N plasticas chinas - urgente Cotrab";
 * - % descuento siempre (0 si no tiene).
 *
 * Archivo puro: lo prueba scripts/probar-pedidos.mjs.
 */

export type RenglonCsv = {
  orden: number;
  codigo: string | null; // código NV o artículo del Dragon
  cantidad_nv: number | null;
  cantidad_prueba: number | null;
  precio: number | null;
  observacion: string | null; // escrita a mano
  observacion_auto: string | null; // "20155G: 1000N" (la arma la base)
};

export type PedidoCsv = {
  codigo: string; // PED-0012
  cliente_codigo: string | null;
  /** Solo para el mensaje si el cliente no está en el Dragon. */
  cliente_razon_social?: string | null;
  oc_numero: string | null;
  fecha_entrega: string | null; // AAAA-MM-DD
  urgente: boolean;
  transporte: string | null;
  observacion: string | null;
  descuento_pct: number | null;
  renglones: RenglonCsv[];
};

export type ArchivoCsv = { base: "NV" | "PRUEBA"; nombre: string; lineas: LineaPedidoDragon[] };

const SEP = " - ";

const limpio = (t: string | null | undefined) => textoDragon((t ?? "").replace(/[;\r\n]+/g, " ")).replace(/\s+/g, " ").trim();

/** Cambios de los renglones: el texto automático y lo escrito a mano, sin repetir. */
export function cambiosDe(renglones: RenglonCsv[]): string[] {
  const salida: string[] = [];
  for (const r of renglones) {
    const auto = limpio(r.observacion_auto);
    const mano = limpio(r.observacion);
    let t = auto;
    if (mano) {
      const yaDice = auto && auto.toLowerCase().includes(mano.toLowerCase());
      if (!yaDice) {
        // "20155G: 1000N" + "plásticas chinas" → "20155G: 1000N plásticas chinas"
        t = auto ? `${auto} ${mano}` : r.codigo && !mano.toUpperCase().startsWith(r.codigo.toUpperCase()) ? `${r.codigo}: ${mano}` : mano;
      }
    }
    if (t && !salida.includes(t)) salida.push(t);
  }
  return salida;
}

/**
 * Observación del pedido. Con `max` (largo que acepta el Dragon: 50, en
 * configuracion.dragon_obs_max) se priorizan PED, OC y cambios: si no
 * entran se cortan con "..."; observación general y transporte se sacan.
 * `cortada` = no entró todo (la pantalla avisa).
 */
export function observacionPedido(p: PedidoCsv, max: number | null = null): { texto: string; cortada: boolean } {
  const oc = limpio(p.oc_numero);
  const transporte = limpio(p.transporte);
  const envio = p.urgente ? (transporte ? `urgente ${transporte}` : "urgente") : transporte ? `transporte ${transporte}` : "";
  // En orden de prioridad (lo primero nunca se saca).
  const partes: { texto: string; orden: number }[] = [
    { texto: p.codigo, orden: 0 },
    ...(oc ? [{ texto: `OC ${oc}`, orden: 1 }] : []),
    ...cambiosDe(p.renglones.filter((r) => (r.cantidad_nv ?? 0) + (r.cantidad_prueba ?? 0) > 0)).map((t) => ({ texto: t, orden: 2 })),
    ...(limpio(p.observacion) ? [{ texto: limpio(p.observacion), orden: 3 }] : []),
    ...(envio ? [{ texto: envio, orden: 4 }] : []),
  ];
  const todo = partes.map((x) => x.texto).join(SEP);
  if (!max || todo.length <= max) return { texto: todo, cortada: false };

  // No entra (el Dragon acepta 50): se recorre en orden de prioridad. Lo que
  // entra entero va; PED, OC y cambios que no entran se cortan con "..." para
  // que quede lo que se pueda; lo de menor prioridad que no entra se saca.
  let texto = "";
  for (const parte of partes) {
    const sep = texto ? SEP : "";
    const lugar = max - texto.length - sep.length;
    if (parte.texto.length <= lugar) {
      texto += sep + parte.texto;
    } else if (parte.orden <= 2 && lugar >= 6) {
      texto += sep + parte.texto.slice(0, lugar - 3).trimEnd() + "...";
    } else if (!texto) {
      texto = parte.texto.slice(0, max);
    }
  }
  return { texto, cortada: true };
}

/** "2026-12-18" → "20261218" */
const aDragon = (fecha: string) => fecha.slice(0, 10).replace(/-/g, "");

/**
 * Líneas del pedido, separadas por base: un archivo por base con renglones
 * (PED-0012-NV.csv y/o PED-0012-PRUEBA.csv).
 */
export function armarArchivosPedido(p: PedidoCsv, hoy: string, max: number | null = null): {
  archivos: ArchivoCsv[];
  observacion: string;
  cortada: boolean;
} {
  if (!p.cliente_codigo) throw new Error("Falta el cliente del Dragon.");
  exigirClienteDragon(p.cliente_codigo, p.cliente_razon_social);
  if (!p.fecha_entrega || !/^\d{4}-\d{2}-\d{2}/.test(p.fecha_entrega)) throw new Error("Falta la fecha de entrega.");
  const sinCodigo = p.renglones.filter((r) => !r.codigo);
  if (sinCodigo.length) throw new Error(`Falta el código en el renglón ${sinCodigo.map((r) => r.orden).join(", ")}.`);

  const obs = observacionPedido(p, max);
  const linea = (r: RenglonCsv, cantidad: number): LineaPedidoDragon => ({
    fechaPedido: hoy,
    cliente: p.cliente_codigo!.trim(),
    codigo: r.codigo!.trim(),
    cantidad,
    fechaEntrega: aDragon(p.fecha_entrega!),
    precioUnitario: r.precio ?? 0,
    observaciones: obs.texto,
    descuentoPct: p.descuento_pct ?? 0,
  });

  const nv = p.renglones.filter((r) => (r.cantidad_nv ?? 0) > 0).map((r) => linea(r, r.cantidad_nv!));
  const prueba = p.renglones.filter((r) => (r.cantidad_prueba ?? 0) > 0).map((r) => linea(r, r.cantidad_prueba!));
  if (nv.length === 0 && prueba.length === 0) throw new Error("El pedido no tiene cantidades.");

  // Siempre con la base en el nombre: PED-0012-NV.csv / PED-0012-PRUEBA.csv.
  const archivos: ArchivoCsv[] = [];
  if (nv.length) archivos.push({ base: "NV", nombre: `${p.codigo}-NV.csv`, lineas: nv });
  if (prueba.length) archivos.push({ base: "PRUEBA", nombre: `${p.codigo}-PRUEBA.csv`, lineas: prueba });
  return { archivos, observacion: obs.texto, cortada: obs.cortada };
}
