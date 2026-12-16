import Link from "next/link";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatNumero } from "@/lib/formato";
import { leerDatosCatalogo, leerFicha, pieDe, topesFichaDe, type Ficha } from "@/lib/fichas";
import { leerConfiguracion } from "../../cotizaciones/datos";
import type { Terminal } from "../../cotizaciones/renglon-desarrollo";
import { EditorFicha, type InicialFicha } from "../editor-ficha";

const txt = (x: number | null | undefined) => (x === null || x === undefined ? "" : formatNumero(x));

/**
 * Ficha nueva. ?producto=ID arranca con ese código; ?editar=ID edita una
 * ficha que todavía no se envió; ?duplicar=ID arranca con una copia (sin
 * guardar hasta que se guarde o se envíe).
 */
export default async function NuevaFichaPage({
  searchParams,
}: {
  searchParams: Promise<{ producto?: string; editar?: string; duplicar?: string }>;
}) {
  const { producto, editar, duplicar } = await searchParams;
  const supabase = await createClient();
  const [{ config }, { data: terms }] = await Promise.all([
    leerConfiguracion(supabase),
    supabase.schema("ventas").rpc("terminales"),
  ]);

  let origen: Ficha | null = null;
  const idOrigen = editar ?? duplicar;
  if (idOrigen) {
    const { f, error } = await leerFicha(supabase, idOrigen);
    if (!f) {
      return (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      );
    }
    origen = f;
  }

  const idProducto = origen ? (origen.a_desarrollar ? null : origen.id_producto) : (producto ?? null);
  const ids = [idProducto, origen?.id_producto_base].filter((x): x is string => !!x);
  const catalogo = await leerDatosCatalogo(supabase, ids);
  const base = origen?.id_producto_base ? catalogo.get(origen.id_producto_base) : undefined;
  const d = origen?.datos ?? {};

  const inicial: InicialFicha = {
    id_ficha: editar && origen ? origen.id_ficha : null,
    modo: origen?.a_desarrollar ? "desarrollo" : "catalogo",
    producto: idProducto ? (catalogo.get(idProducto) ?? null) : null,
    mostrar_descripcion: origen?.mostrar_descripcion ?? false,
    largo: origen?.a_desarrollar ? txt(d.largo) : "",
    carrera: origen?.a_desarrollar ? txt(d.carrera) : "",
    fuerza: origen?.a_desarrollar ? txt(d.fuerza) : "",
    tc: origen?.a_desarrollar ? (d.tc ?? "") : "",
    tv: origen?.a_desarrollar ? (d.tv ?? "") : "",
    dv: origen?.a_desarrollar && d.dVastago ? String(d.dVastago) : "",
    base: base
      ? { id_producto: base.id_producto, codigo_nv: base.codigo_nv, descripcion: base.descripcion ?? "" }
      : origen?.id_producto_base && origen.codigo_base
        ? { id_producto: origen.id_producto_base, codigo_nv: origen.codigo_base, descripcion: "" }
        : null,
    destinatario: {
      id_cliente: origen?.id_cliente ?? null,
      cliente_codigo: origen?.cliente_codigo ?? null,
      cliente_nombre: origen?.cliente_nombre ?? "",
      contacto: origen?.contacto ?? "",
      contacto_telefono: origen?.contacto_telefono ?? "",
      contacto_email: origen?.contacto_email ?? "",
    },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href={origen && editar ? `/fichas/${origen.id_ficha}` : "/fichas"} className="text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-xl font-semibold">
          {editar && origen ? `Editar ${origen.codigo}` : duplicar && origen ? `Ficha nueva (copia de ${origen.codigo})` : "Ficha nueva"}
        </h1>
      </div>
      <p className="max-w-3xl text-sm text-muted-foreground">
        Dibujo del resorte en proporción con sus medidas, fuerza y terminales. Mirar o descargar no guarda nada; se guarda al
        enviarla, al crear una cotización o con &quot;Guardar&quot;.
      </p>
      <EditorFicha inicial={inicial} pie={pieDe(config)} topes={topesFichaDe(config)} terminales={(terms ?? []) as Terminal[]} />
    </div>
  );
}
