"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { armarPedidoDragon, hoyAAAAMMDD, pedidoDragonCsv, type LineaPedidoDragon } from "@/lib/dragon/pedido";
import { armarPedidoRecibido } from "@/lib/pedidos/armar-servidor";
import { leerDocumento } from "../../cotizaciones/datos";

/**
 * "Para el Dragon": un solo archivo por base (NV y, si hace falta, PRUEBA)
 * con todos los pedidos recibidos y cotizaciones tildados. El Dragon arma
 * un pedido por cada cliente + observación, así que cada PED / COT sale
 * como pedido aparte. Las líneas las arman las mismas funciones de siempre
 * (armarArchivosPedido y armarPedidoDragon) y el formato es pedidoDragonCsv.
 */

type Resultado<T> = { ok: true; datos: T } | { ok: false; error: string };

export type ArchivoGenerado = { nombre: string; contenido: string; base: "NV" | "PRUEBA"; lineas: number; codigos: string[] };

/** Hora de Argentina "HHMM" para el nombre del archivo. */
function horaAR() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(new Date())
    .replace(":", "");
}

export async function generarArchivoDragon(seleccion: {
  pedidos: string[];
  cotizaciones: { id: string; fecha: string }[];
}): Promise<Resultado<{ archivos: ArchivoGenerado[]; avisos: string[] }>> {
  if (seleccion.pedidos.length === 0 && seleccion.cotizaciones.length === 0) {
    return { ok: false, error: "No tildaste nada." };
  }
  const supabase = await createClient();
  const hoy = hoyAAAAMMDD();
  const bases: Record<"NV" | "PRUEBA", { lineas: LineaPedidoDragon[]; pedidos: string[]; cotizaciones: string[]; codigos: string[] }> = {
    NV: { lineas: [], pedidos: [], cotizaciones: [], codigos: [] },
    PRUEBA: { lineas: [], pedidos: [], cotizaciones: [], codigos: [] },
  };
  const avisos: string[] = [];
  const errores: string[] = [];

  // Primero se arma TODO; si algo no se puede, no se marca nada.
  for (const id of seleccion.pedidos) {
    const r = await armarPedidoRecibido(supabase, id);
    if (!r.ok) {
      errores.push(r.error);
      continue;
    }
    for (const a of r.datos.archivos) {
      bases[a.base].lineas.push(...a.lineas);
      bases[a.base].pedidos.push(id);
      bases[a.base].codigos.push(r.datos.codigo);
    }
    if (r.datos.cortada) avisos.push(`${r.datos.codigo}: la observación no entra en 50 caracteres, va "${r.datos.observacion}".`);
  }
  for (const c of seleccion.cotizaciones) {
    const { doc, error } = await leerDocumento(supabase, c.id);
    if (!doc) {
      errores.push(error ?? "La cotización no existe.");
      continue;
    }
    if (c.fecha < `${hoy.slice(0, 4)}-${hoy.slice(4, 6)}-${hoy.slice(6, 8)}`) {
      errores.push(`${doc.codigo}: la fecha de entrega no puede ser anterior a hoy.`);
      continue;
    }
    try {
      bases.NV.lineas.push(...armarPedidoDragon(doc, c.fecha, hoy));
      bases.NV.cotizaciones.push(c.id);
      bases.NV.codigos.push(doc.codigo);
    } catch (e) {
      errores.push(`${doc.codigo}: ${(e as Error).message}`);
    }
  }
  if (errores.length) return { ok: false, error: `No se generó ningún archivo. ${errores.map((e) => e.replace(/\.?$/, ".")).join(" ")}` };

  const sello = `${hoy}-${horaAR()}`;
  const archivos: (ArchivoGenerado & { pedidos: string[]; cotizaciones: string[] })[] = [];
  for (const base of ["NV", "PRUEBA"] as const) {
    const b = bases[base];
    if (!b.lineas.length) continue;
    archivos.push({
      base,
      nombre: `DRAGON-${sello}-${base}.csv`,
      contenido: pedidoDragonCsv(b.lineas),
      lineas: b.lineas.length,
      pedidos: [...new Set(b.pedidos)],
      cotizaciones: b.cotizaciones,
      codigos: b.codigos,
    });
  }

  const { error } = await supabase.schema("ventas").rpc("registrar_archivo_dragon", {
    p: {
      archivos: archivos.map(({ base, nombre, contenido, lineas, pedidos, cotizaciones }) => ({
        base, nombre, contenido, lineas, pedidos, cotizaciones,
      })),
      pedidos: seleccion.pedidos,
      cotizaciones: seleccion.cotizaciones.map((c) => ({ id: c.id, fecha_entrega: c.fecha })),
    },
  });
  if (error) return { ok: false, error: mensajeError(error) };
  revalidatePath("/pedidos");
  revalidatePath("/pedidos/dragon");
  revalidatePath("/cotizaciones");
  return {
    ok: true,
    datos: {
      archivos: archivos.map(({ nombre, contenido, base, lineas, codigos }) => ({ nombre, contenido, base, lineas, codigos })),
      avisos,
    },
  };
}

/** Volver a bajar un archivo ya generado (tal cual salió). */
export async function bajarArchivoDragon(id: string): Promise<Resultado<{ nombre: string; contenido: string }>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .schema("ventas")
    .from("archivos_dragon")
    .select("nombre, contenido")
    .eq("id_archivo", id)
    .maybeSingle();
  if (error) return { ok: false, error: mensajeError(error) };
  if (!data) return { ok: false, error: "No se encontró el archivo." };
  return { ok: true, datos: data as { nombre: string; contenido: string } };
}
