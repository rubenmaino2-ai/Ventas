import type { SupabaseClient } from "@supabase/supabase-js";
import { formatNumero } from "@/lib/formato";
import { descripcionDesarrollo, preciosConIva, type CondicionIva } from "@/lib/cotizaciones";
import type { RenglonForm } from "./cotizacion-form";
import type { FichaProducto, Terminal } from "./renglon-desarrollo";

type Renglon = {
  id_renglon: string;
  id_producto: string | null;
  codigo_nv: string | null;
  a_desarrollar: boolean;
  codigo_asignado_origen: string | null;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n: number | null;
  id_terminal_carter: string | null;
  terminal_carter: string | null;
  id_terminal_vastago: string | null;
  terminal_vastago: string | null;
  id_producto_base: string | null;
  codigo_base: string | null;
  observaciones_tecnicas: string | null;
  d_vastago: number | null;
  adjuntar_ficha: boolean;
  cantidad: number;
  precio_unitario: number;
  precio_final: number;
};

const num = (v: number | null) => (v === null ? null : Number(v));
const txt = (v: number | null) => (v === null ? "" : formatNumero(v));

/**
 * Renglones de una cotización como los usa el formulario, con los precios en
 * la base de `condicion` (sin IVA para RI, con IVA para el resto).
 *
 * - Editar (borrador, también una revisión): cada renglón conserva su
 *   `id_renglon`, así la base mantiene la muestra y el código asignado.
 * - `duplicar`: renglones nuevos (sin `id_renglon` ni muestra). Un renglón a
 *   desarrollar que ya recibió su código pasa como código del catálogo.
 */
export async function renglonesFormDe(
  supabase: SupabaseClient,
  idCotizacion: string,
  condicion: CondicionIva,
  { duplicar = false }: { duplicar?: boolean } = {}
): Promise<RenglonForm[]> {
  const [{ data: rs }, { data: terms }] = await Promise.all([
    supabase
      .schema("ventas")
      .from("cotizacion_renglones")
      .select(
        "id_renglon, id_producto, codigo_nv, a_desarrollar, codigo_asignado_origen, descripcion, carrera, largo, fuerza_n, id_terminal_carter, terminal_carter, id_terminal_vastago, terminal_vastago, id_producto_base, codigo_base, observaciones_tecnicas, d_vastago, adjuntar_ficha, cantidad, precio_unitario, precio_final"
      )
      .eq("id_cotizacion", idCotizacion)
      .eq("activo", true)
      .order("orden"),
    supabase.schema("ventas").rpc("terminales"),
  ]);
  const renglones = (rs ?? []) as Renglon[];
  const terminales = (terms ?? []) as Terminal[];
  const descT = (idT: string | null) => terminales.find((t) => t.id_terminal === idT)?.descripcion ?? null;

  // Fichas de los códigos base (para marcar qué cambió).
  const bases = new Map<string, FichaProducto>();
  await Promise.all(
    [...new Set(renglones.map((r) => r.id_producto_base).filter((x): x is string => !!x))].map(async (idBase) => {
      const { data } = await supabase.schema("ventas").rpc("ficha_producto", { p_id_producto: idBase });
      const f = ((data ?? []) as FichaProducto[])[0];
      if (f) bases.set(idBase, f);
    })
  );

  const conIva = preciosConIva(condicion);
  return renglones.map((r) => {
    const comun = {
      key: duplicar ? `d-${r.id_renglon}` : r.id_renglon,
      id_renglon: duplicar ? null : r.id_renglon,
      descripcion: r.descripcion,
      carrera: num(r.carrera),
      largo: num(r.largo),
      fuerza_n: num(r.fuerza_n),
      terminal_carter: r.terminal_carter,
      terminal_vastago: r.terminal_vastago,
      cantidad: formatNumero(r.cantidad),
      precio: formatNumero(conIva ? r.precio_final : r.precio_unitario),
      adjuntar_ficha: r.adjuntar_ficha,
    };
    const yaTieneCodigo = r.a_desarrollar && duplicar && !!r.id_producto && !!r.codigo_nv;
    if (!r.a_desarrollar || yaTieneCodigo) {
      return { ...comun, a_desarrollar: false, id_producto: r.id_producto, codigo_nv: r.codigo_nv };
    }
    const auto = descripcionDesarrollo(
      {
        codigo_base: r.codigo_base,
        carrera: num(r.carrera),
        largo: num(r.largo),
        fuerza_n: num(r.fuerza_n),
        terminal_carter: r.terminal_carter,
        terminal_carter_desc: descT(r.id_terminal_carter),
        terminal_vastago: r.terminal_vastago,
        terminal_vastago_desc: descT(r.id_terminal_vastago),
      },
      formatNumero
    );
    return {
      ...comun,
      a_desarrollar: true,
      id_producto: null,
      codigo_nv: null,
      desc_auto: auto === r.descripcion,
      dev: {
        base: r.id_producto_base ? (bases.get(r.id_producto_base) ?? null) : null,
        carrera: txt(r.carrera),
        largo: txt(r.largo),
        fuerza: txt(r.fuerza_n),
        id_tc: r.id_terminal_carter,
        id_tv: r.id_terminal_vastago,
        obs_tec: r.observaciones_tecnicas ?? "",
        dv: r.d_vastago === null ? "" : String(Number(r.d_vastago)),
      },
    };
  });
}
