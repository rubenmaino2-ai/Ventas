import Link from "next/link";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { claveDiaActual } from "@/lib/fechas";
import { formatNumero } from "@/lib/formato";
import { mensajeError } from "@/lib/sesion";
import { descripcionDesarrollo, preciosConIva } from "@/lib/cotizaciones";
import { leerAsistencia } from "@/lib/asistencias";
import { leerConfiguracion, textosPrecios } from "../datos";
import {
  CotizacionForm,
  nuevaClaveRenglon,
  type ClienteElegido,
  type EstadoForm,
  type Prospecto,
  type RenglonForm,
} from "../cotizacion-form";
import type { FichaProducto, Terminal } from "../renglon-desarrollo";

/** Renglón que arma ventas.asistencia_para_cotizacion(). */
type RenglonAsistencia = {
  a_desarrollar: boolean;
  id_producto?: string;
  codigo_nv?: string;
  descripcion?: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n: number | null;
  terminal_carter?: string | null;
  terminal_vastago?: string | null;
  id_producto_base?: string | null;
  id_terminal_carter?: string | null;
  id_terminal_vastago?: string | null;
  observaciones_tecnicas?: string | null;
};
type DesdeAsistencia = {
  id_asistencia: string;
  codigo: string;
  cantidad: number;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  contacto: string | null;
  contacto_telefono: string | null;
  contacto_email: string | null;
  renglon: RenglonAsistencia;
};

/**
 * Cotización nueva: todas las condiciones salen de ventas.configuracion.
 * Con ?asistencia=ID (botón "Crear cotización" del Asistente) arranca con el
 * cliente y un renglón: el código sugerido, o "A desarrollar" con sus medidas.
 */
export default async function NuevaCotizacionPage({
  searchParams,
}: {
  searchParams: Promise<{ asistencia?: string; prospecto?: string }>;
}) {
  const { asistencia, prospecto: idProspecto } = await searchParams;
  const supabase = await createClient();
  const { config, error } = await leerConfiguracion(supabase);

  if (!config) {
    return (
      <p className="flex items-start gap-2 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        {error ?? "Falta la configuración de Ventas."}
      </p>
    );
  }

  // Desde el Asistente.
  let desde: DesdeAsistencia | null = null;
  let renglones: RenglonForm[] = [];
  let clienteInicial: ClienteElegido | null = null;
  if (asistencia) {
    const { data, error: errA } = await supabase.schema("ventas").rpc("asistencia_para_cotizacion", { p_id: asistencia });
    if (errA || !data) {
      return (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {errA ? mensajeError(errA) : "La asistencia no existe."}
        </p>
      );
    }
    desde = data as DesdeAsistencia;
    const r = desde.renglon;
    const n = (x: number | null) => (x === null || x === undefined ? null : Number(x));
    const t = (x: number | null) => (x === null || x === undefined ? "" : formatNumero(Number(x)));
    if (!r.a_desarrollar && r.id_producto) {
      renglones = [
        {
          key: nuevaClaveRenglon(),
          a_desarrollar: false,
          id_producto: r.id_producto,
          codigo_nv: r.codigo_nv ?? null,
          descripcion: r.descripcion ?? "",
          carrera: n(r.carrera),
          largo: n(r.largo),
          fuerza_n: n(r.fuerza_n),
          terminal_carter: r.terminal_carter ?? null,
          terminal_vastago: r.terminal_vastago ?? null,
          cantidad: String(desde.cantidad),
          precio: "",
        },
      ];
    } else {
      // Código base ("Basado en") y códigos de terminal para la descripción.
      const { a } = await leerAsistencia(supabase, asistencia);
      let base: FichaProducto | null = null;
      if (r.id_producto_base) {
        const { data: f } = await supabase.schema("ventas").rpc("ficha_producto", { p_id_producto: r.id_producto_base });
        base = ((f ?? []) as FichaProducto[])[0] ?? null;
      }
      const fuerza = r.fuerza_n === null ? null : Math.round(Number(r.fuerza_n));
      const { data: terms } = await supabase.schema("ventas").rpc("terminales");
      const descT = (idT: string | null | undefined) =>
        ((terms ?? []) as Terminal[]).find((x) => x.id_terminal === idT)?.descripcion ?? null;
      const tc = r.id_terminal_carter ? (a?.opcion.tc ?? null) : null;
      const tv = r.id_terminal_vastago ? (a?.opcion.tv ?? null) : null;
      renglones = [
        {
          key: nuevaClaveRenglon(),
          a_desarrollar: true,
          id_producto: null,
          codigo_nv: null,
          descripcion: descripcionDesarrollo(
            {
              codigo_base: base?.codigo_nv ?? null,
              carrera: n(r.carrera),
              largo: n(r.largo),
              fuerza_n: fuerza,
              terminal_carter: tc,
              terminal_carter_desc: descT(r.id_terminal_carter),
              terminal_vastago: tv,
              terminal_vastago_desc: descT(r.id_terminal_vastago),
            },
            formatNumero
          ),
          desc_auto: true,
          carrera: n(r.carrera),
          largo: n(r.largo),
          fuerza_n: fuerza,
          terminal_carter: tc,
          terminal_vastago: tv,
          cantidad: String(desde.cantidad),
          precio: "",
          dev: {
            base,
            carrera: t(r.carrera),
            largo: t(r.largo),
            fuerza: fuerza === null ? "" : String(fuerza),
            id_tc: r.id_terminal_carter ?? null,
            id_tv: r.id_terminal_vastago ?? null,
            obs_tec: r.observaciones_tecnicas ?? "",
          },
        },
      ];
    }
    if (desde.id_cliente) {
      clienteInicial = { id: desde.id_cliente, codigo: desde.cliente_codigo ?? "", razon_social: desde.cliente_nombre ?? "" };
    }
  }

  // "Cotizar" desde la lista de prospectos: arranca a su nombre, con su
  // situación fiscal (define el IVA) y su contacto.
  const { data: pro } = idProspecto
    ? await supabase.schema("ventas").from("prospectos").select("*").eq("id_prospecto", idProspecto).eq("activo", true).maybeSingle()
    : { data: null };
  const prospecto = pro && !(pro as Prospecto).id_cliente_convertido ? (pro as Prospecto) : null;
  const textos = textosPrecios(config);

  const hoy = claveDiaActual();
  const inicial: EstadoForm = {
    cliente: null,
    prospecto,
    condicion_iva: prospecto?.condicion_iva ?? "responsable_inscripto",
    atencion: desde?.contacto ?? prospecto?.contacto ?? "",
    contacto_email: desde?.contacto_email ?? prospecto?.email ?? "",
    contacto_telefono: desde?.contacto_telefono ?? prospecto?.telefono ?? "",
    fecha: hoy,
    validez_dias: String(config.validez_dias),
    plazo_entrega_dias: String(config.plazo_entrega_dias),
    forma_pago: config.forma_pago,
    texto_precios: prospecto && preciosConIva(prospecto.condicion_iva) ? textos.conIva : config.texto_precios,
    observaciones: "",
    descuento_pct: "0",
    iva_pct: formatNumero(config.iva_pct),
    es_prueba: false,
    renglones,
  };

  return (
    <div className="space-y-4">
      <div>
        <Link href="/cotizaciones" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Cotizaciones
        </Link>
        <h1 className="mt-1 text-2xl font-bold">Nueva cotización</h1>
        <p className="text-sm text-muted-foreground">El número COT-xxxx se asigna al crearla.</p>
        {desde && (
          <p className="mt-1 text-sm text-hud-cyan">
            Desde la asistencia{" "}
            <Link href={`/asistente/${desde.id_asistencia}`} className="font-mono underline">
              {desde.codigo}
            </Link>
            {desde.id_cliente
              ? "."
              : ". No tiene cliente del Dragon: se cotiza como prospecto con los datos de la consulta (revisalos y tocá Crear prospecto). Si ya es cliente, elegí \"Cliente del Dragon\" y buscalo."}
          </p>
        )}
      </div>
      <CotizacionForm
        inicial={inicial}
        textos={textos}
        clienteInicial={clienteInicial}
        idAsistencia={desde?.id_asistencia ?? null}
        prospectoSugerido={
          desde && !desde.id_cliente
            ? {
                nombre: desde.cliente_nombre ?? desde.contacto ?? "",
                contacto: desde.contacto ?? "",
                telefono: desde.contacto_telefono ?? "",
                email: desde.contacto_email ?? "",
                observaciones: `Consulta del asistente ${desde.codigo}.`,
              }
            : null
        }
        noCotizables={config.clientes_no_cotizables ?? []}
      />
    </div>
  );
}
