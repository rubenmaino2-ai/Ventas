import Link from "next/link";
import { ArrowLeft, Ban, CircleAlert, Lock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError, obtenerSesion } from "@/lib/sesion";
import { formatFechaHora } from "@/lib/fechas";
import { formatFechaISO, formatNumero, formatPesos, formatPorcentaje } from "@/lib/formato";
import {
  NOMBRE_CAMBIO,
  caracteristicasTexto,
  codigoMostrado,
  descripcionDesarrollo,
  etiquetaCondicion,
  precioMostrado,
  preciosConIva,
  type CondicionIva,
} from "@/lib/cotizaciones";
import { leerConfiguracion, leerDocumento, textosPrecios } from "../datos";
import { topesFichaDe } from "@/lib/fichas";
import type { FichaProducto } from "../renglon-desarrollo";
import { AltasCotizacion, type AltaRenglon } from "./altas";
import { EstadoBadge } from "../estado-badge";
import { AccionesCotizacion } from "../acciones";
import { CotizacionForm, type EstadoForm, type Prospecto } from "../cotizacion-form";
import type { Terminal } from "../renglon-desarrollo";
import { Historial, type EntradaHistorial } from "./historial";

type Cabecera = {
  id_cotizacion: string;
  codigo: string;
  estado: string;
  id_cliente: string | null;
  id_prospecto: string | null;
  cliente_codigo: string | null;
  cliente_razon_social: string;
  atencion: string | null;
  contacto_email: string | null;
  contacto_telefono: string | null;
  fecha: string;
  validez_dias: number;
  plazo_entrega_dias: number;
  fecha_entrega_pedido: string | null;
  forma_pago: string;
  texto_precios: string;
  observaciones: string | null;
  descuento_pct: number;
  iva_pct: number;
  condicion_iva: CondicionIva;
  es_prueba: boolean;
  preparo_nombre: string;
  enviada_en: string | null;
  enviada_por: string | null;
  enviada_a: string | null;
  respondida_en: string | null;
  motivo_rechazo: string | null;
  pedido_generado_en: string | null;
  convertida_en: string | null;
  pedido_base: string | null;
  pedido_nro: string | null;
  motivo_anulacion: string | null;
  anulada_en: string | null;
  anulada_por: string | null;
};

type Renglon = {
  id_renglon: string;
  id_producto: string | null;
  codigo_nv: string | null;
  a_desarrollar: boolean;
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

const CANAL: Record<string, string> = { mail: "por mail", whatsapp: "por WhatsApp", manual: "(marcada a mano)" };

export default async function CotizacionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  await supabase.schema("ventas").rpc("actualizar_estados");

  const [{ data: cab, error }, { data: hist }] = await Promise.all([
    supabase.schema("ventas").from("cotizaciones").select("*").eq("id_cotizacion", id).eq("activo", true).maybeSingle(),
    supabase.schema("ventas").rpc("historial_cotizacion", { p_id: id }),
  ]);

  if (error || !cab) {
    return (
      <p className="flex items-start gap-2 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        {error ? mensajeError(error) : "La cotización no existe."}
      </p>
    );
  }
  const c = cab as Cabecera;
  const historial = (hist ?? []) as EntradaHistorial[];

  // Asistencia (AST-) desde la que se creó, si la hay.
  const idAsistencia = (c as { id_asistencia?: string | null }).id_asistencia ?? null;
  const { data: ast } = idAsistencia
    ? await supabase.schema("ventas").from("asistencias").select("codigo").eq("id_asistencia", idAsistencia).maybeSingle()
    : { data: null };

  const encabezado = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <Link href="/cotizaciones" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Cotizaciones
        </Link>
        <h1 className="mt-1 flex items-center gap-3 text-2xl font-bold">
          <span className="font-mono">{c.codigo}</span>
          <EstadoBadge estado={c.estado} className="text-xs" />
          {c.es_prueba && (
            <span className="rounded bg-hud-warn/15 px-2 py-0.5 text-xs font-bold text-hud-warn">PRUEBA</span>
          )}
        </h1>
        <p className="text-sm text-muted-foreground">
          Preparó {c.preparo_nombre}
          {idAsistencia && ast && (
            <>
              {" · Desde el Asistente: "}
              <Link href={`/asistente/${idAsistencia}`} className="font-mono text-hud-cyan hover:underline">
                {(ast as { codigo: string }).codigo}
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );

  // Borrador: se edita.
  if (c.estado === "borrador") {
    const [{ data: rs }, { config }, { data: terms }, { data: pro }] = await Promise.all([
      supabase
        .schema("ventas")
        .from("cotizacion_renglones")
        .select(
          "id_renglon, id_producto, codigo_nv, a_desarrollar, descripcion, carrera, largo, fuerza_n, id_terminal_carter, terminal_carter, id_terminal_vastago, terminal_vastago, id_producto_base, codigo_base, observaciones_tecnicas, d_vastago, adjuntar_ficha, cantidad, precio_unitario, precio_final"
        )
        .eq("id_cotizacion", id)
        .eq("activo", true)
        .order("orden"),
      leerConfiguracion(supabase),
      supabase.schema("ventas").rpc("terminales"),
      c.id_prospecto && !c.id_cliente
        ? supabase.schema("ventas").from("prospectos").select("*").eq("id_prospecto", c.id_prospecto).maybeSingle()
        : Promise.resolve({ data: null }),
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
    const conIva = preciosConIva(c.condicion_iva);
    const inicial: EstadoForm = {
      cliente: c.id_cliente ? { id: c.id_cliente, codigo: c.cliente_codigo ?? "", razon_social: c.cliente_razon_social } : null,
      prospecto: (pro as Prospecto | null) ?? null,
      condicion_iva: c.condicion_iva,
      atencion: c.atencion ?? "",
      contacto_email: c.contacto_email ?? "",
      contacto_telefono: c.contacto_telefono ?? "",
      fecha: c.fecha,
      validez_dias: String(c.validez_dias),
      plazo_entrega_dias: String(c.plazo_entrega_dias),
      forma_pago: c.forma_pago,
      texto_precios: c.texto_precios,
      observaciones: c.observaciones ?? "",
      descuento_pct: formatNumero(c.descuento_pct),
      iva_pct: formatNumero(c.iva_pct),
      es_prueba: c.es_prueba,
      renglones: renglones.map((r) => {
        const comun = {
          key: r.id_renglon,
          id_renglon: r.id_renglon,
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
        if (!r.a_desarrollar) {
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
      }),
    };
    return (
      <div className="space-y-4">
        {encabezado}
        <CotizacionForm
          key={JSON.stringify(inicial)}
          inicial={inicial}
          textos={textosPrecios(config)}
          id={c.id_cotizacion}
          codigo={c.codigo}
          esPrueba={c.es_prueba}
          noCotizables={config?.clientes_no_cotizables ?? []}
          topes={topesFichaDe(config)}
        />
        <Historial entradas={historial} />
      </div>
    );
  }

  // Ya salió de Borrador: se muestra la copia congelada (lo que se envió).
  const [{ doc, error: errDoc }, { data: altasData }, sesion, { data: anulo }] = await Promise.all([
    leerDocumento(supabase, id),
    supabase.schema("ventas").rpc("altas_de_cotizacion", { p_id: id }),
    obtenerSesion(),
    c.anulada_por
      ? supabase.from("usuarios").select("nombre").eq("id_usuario", c.anulada_por).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!doc) {
    return <p className="text-sm text-destructive">{errDoc}</p>;
  }
  const altas = (altasData ?? []) as AltaRenglon[];
  const conIva = doc.precios_con_iva;
  const mostrarAltas = altas.length > 0 && ["aprobada", "esperando_alta", "pedido_generado", "convertida"].includes(doc.estado);

  return (
    <div className="space-y-4">
      {encabezado}

      {c.estado === "anulada" && (
        <section className="flex items-start gap-3 rounded-md border border-hud-bad/40 bg-hud-bad/10 p-4 text-sm">
          <Ban className="mt-0.5 size-5 shrink-0 text-hud-bad" />
          <div>
            <p className="font-bold text-hud-bad">Cotización anulada</p>
            <p>Motivo: {c.motivo_anulacion ?? "—"}</p>
            <p className="text-muted-foreground">
              {[
                c.anulada_en ? formatFechaHora(c.anulada_en) : null,
                (anulo as { nombre?: string } | null)?.nombre ?? null,
              ]
                .filter(Boolean)
                .join(" · ")}
              . No se edita, no se reenvía ni genera pedido.
            </p>
          </div>
        </section>
      )}

      <section className="corner-bracket space-y-3 rounded-md border border-hud-line bg-hud-panel p-4">
        <AccionesCotizacion
          id={c.id_cotizacion}
          codigo={c.codigo}
          estado={doc.estado}
          contactoEmail={doc.contacto_email}
          esPrueba={c.es_prueba}
          plazoDias={doc.plazo_entrega_dias}
          fechaEntregaPedido={c.fecha_entrega_pedido}
          prospecto={
            c.id_cliente === null && c.id_prospecto
              ? { nombre: doc.prospecto?.nombre ?? c.cliente_razon_social, cuit: doc.prospecto?.cuit ?? null }
              : null
          }
        />
      </section>

      {mostrarAltas && (
        <AltasCotizacion
          idCotizacion={c.id_cotizacion}
          renglones={altas}
          editable={!!sesion?.puedeEditar && ["aprobada", "esperando_alta"].includes(doc.estado)}
        />
      )}

      <section className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Dato titulo="Enviada">
          {c.enviada_en ? `${formatFechaHora(c.enviada_en)} ${CANAL[c.enviada_por ?? ""] ?? ""}` : "—"}
          {c.enviada_a && <span className="block text-muted-foreground">{c.enviada_a}</span>}
        </Dato>
        <Dato titulo="Respuesta">
          {c.respondida_en ? formatFechaHora(c.respondida_en) : "—"}
          {c.motivo_rechazo && <span className="block text-muted-foreground">Motivo: {c.motivo_rechazo}</span>}
        </Dato>
        <Dato titulo="Pedido para Dragon">{c.pedido_generado_en ? formatFechaHora(c.pedido_generado_en) : "—"}</Dato>
        <Dato titulo="Pedido importado">
          {c.pedido_nro ? (
            <>
              <span className="font-mono">{c.pedido_nro}</span>
              <span className="block text-muted-foreground">
                {c.pedido_base} · {formatFechaHora(c.convertida_en)}
              </span>
            </>
          ) : (
            "—"
          )}
        </Dato>
      </section>

      <section className="space-y-4 rounded-md border border-hud-line bg-hud-panel p-4">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Lock className="size-3.5" /> Copia congelada de lo enviado
          {doc.congelado_en ? ` el ${formatFechaHora(doc.congelado_en)}` : ""}. Si cambia el catálogo, esto no cambia.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-mono-label text-[11px] text-muted-foreground">
              Cliente
              {c.id_prospecto && (
                <span className="ml-2 rounded bg-hud-warn/15 px-1.5 py-0.5 text-[10px] font-bold normal-case text-hud-warn">
                  {c.id_cliente ? "era prospecto" : "PROSPECTO"}
                </span>
              )}
            </p>
            <p className="font-semibold">{doc.prospecto?.nombre ?? doc.cliente.razon_social}</p>
            {doc.cliente.codigo ? (
              <p className="text-sm text-muted-foreground">
                N° de cliente {doc.cliente.codigo}
                {doc.prospecto && doc.cliente.razon_social !== doc.prospecto.nombre && ` (${doc.cliente.razon_social})`}
              </p>
            ) : (
              <p className="text-sm text-hud-warn">Todavía no es cliente del Dragon</p>
            )}
            {doc.prospecto?.cuit && <p className="text-sm text-muted-foreground">CUIT {doc.prospecto.cuit}</p>}
            <p className="text-sm text-muted-foreground">Condición IVA: {etiquetaCondicion(doc.condicion_iva)}</p>
          </div>
          <div>
            <p className="text-mono-label text-[11px] text-muted-foreground">Atención</p>
            <p className="font-semibold">{doc.atencion ?? "—"}</p>
            <p className="text-sm text-muted-foreground">
              {[doc.contacto_email, doc.contacto_telefono].filter(Boolean).join(" · ") || "—"}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-sm">
            <thead>
              <tr className="text-mono-label border-b border-hud-line-strong text-left text-[11px] text-muted-foreground">
                <th className="py-2">Código</th>
                <th className="py-2">Descripción</th>
                <th className="py-2 text-right">Cant.</th>
                <th className="py-2 text-right">P. unit. ({conIva ? "IVA incl." : "sin IVA"})</th>
                <th className="py-2 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {doc.renglones.map((r) => {
                const p = precioMostrado(r, conIva, doc.iva_pct);
                const car = r.a_desarrollar ? caracteristicasTexto(r, formatNumero) : "";
                return (
                  <tr key={r.orden} className="border-b border-hud-line/50 align-top">
                    <td className="py-2 font-mono font-semibold">
                      <span className={r.a_desarrollar && !r.codigo_nv ? "text-hud-warn" : "text-hud-cyan"}>
                        {codigoMostrado(r)}
                      </span>
                      {r.a_desarrollar && r.codigo_nv && (
                        <span className="block font-sans text-[11px] font-normal text-muted-foreground">
                          {codigoMostrado(r, true)}
                        </span>
                      )}
                    </td>
                    <td className="py-2">
                      {r.descripcion}
                      <span className="block text-xs text-muted-foreground">
                        {r.a_desarrollar
                          ? car
                          : [r.carrera ? `Carrera ${formatNumero(r.carrera)} mm` : null, r.largo ? `Largo ${formatNumero(r.largo)} mm` : null]
                              .filter(Boolean)
                              .join(" · ")}
                      </span>
                      {r.a_desarrollar && (r.cambios?.length ?? 0) > 0 && (
                        <span className="block text-xs text-hud-warn">
                          Cambia: {r.cambios!.map((x) => NOMBRE_CAMBIO[x] ?? x).join(", ")}
                        </span>
                      )}
                      {r.observaciones_tecnicas && (
                        <span className="block text-xs text-muted-foreground">Obs. técnicas: {r.observaciones_tecnicas}</span>
                      )}
                      {(r.adjuntar_ficha || (!r.a_desarrollar && r.id_producto)) && (
                        <a
                          href={`/cotizaciones/${id}/ficha?orden=${r.orden}`}
                          target="_blank"
                          rel="noopener"
                          className="block text-xs text-hud-cyan hover:underline"
                        >
                          Ver ficha{r.adjuntar_ficha ? " (va adjunta al PDF)" : ""}
                        </a>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatNumero(r.cantidad)}</td>
                    <td className="py-2 text-right tabular-nums">{formatPesos(p.unitario)}</td>
                    <td className="py-2 text-right tabular-nums">{formatPesos(p.subtotal)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_280px]">
          <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Fecha</dt>
            <dd>{formatFechaISO(doc.fecha)}</dd>
            <dt className="text-muted-foreground">Validez</dt>
            <dd>
              {doc.validez_dias} días (hasta el {formatFechaISO(doc.valida_hasta)})
            </dd>
            <dt className="text-muted-foreground">Plazo de entrega</dt>
            <dd>
              {doc.plazo_entrega_dias} días
              {c.fecha_entrega_pedido && (
                <span className="text-muted-foreground"> · pedido con entrega el {formatFechaISO(c.fecha_entrega_pedido)}</span>
              )}
            </dd>
            <dt className="text-muted-foreground">Forma de pago</dt>
            <dd>{doc.forma_pago}</dd>
            <dt className="text-muted-foreground">Precios</dt>
            <dd>{doc.texto_precios}</dd>
            {doc.observaciones && (
              <>
                <dt className="text-muted-foreground">Observaciones</dt>
                <dd className="whitespace-pre-line">{doc.observaciones}</dd>
              </>
            )}
          </dl>
          <div className="space-y-1 text-sm">
            <Linea k="Subtotal" v={formatPesos(doc.totales.subtotal)} />
            {doc.totales.descuento > 0 && (
              <Linea k={`Descuento ${formatPorcentaje(doc.descuento_pct)}`} v={`- ${formatPesos(doc.totales.descuento)}`} />
            )}
            {!conIva && <Linea k={`IVA ${formatPorcentaje(doc.iva_pct)}`} v={formatPesos(doc.totales.iva)} />}
            <div className="flex justify-between border-t border-hud-line-strong pt-2 text-lg font-bold">
              <span>Total{conIva && <span className="ml-1 text-xs font-normal text-muted-foreground">IVA incluido</span>}</span>
              <span className="tabular-nums">{formatPesos(doc.totales.total)}</span>
            </div>
          </div>
        </div>
      </section>

      <Historial entradas={historial} />
    </div>
  );
}

function Dato({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-hud-line bg-hud-panel/60 px-3 py-2">
      <p className="text-mono-label text-[10.5px] text-muted-foreground">{titulo}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

function Linea({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{k}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  );
}
