import Link from "next/link";
import { ArrowLeft, CircleAlert, Lock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { formatFechaHora } from "@/lib/fechas";
import { formatFechaISO, formatNumero, formatPesos, formatPorcentaje } from "@/lib/formato";
import { leerDocumento } from "../datos";
import { EstadoBadge } from "../estado-badge";
import { AccionesCotizacion } from "../acciones";
import { CotizacionForm, type EstadoForm } from "../cotizacion-form";
import { Historial, type EntradaHistorial } from "./historial";

type Cabecera = {
  id_cotizacion: string;
  codigo: string;
  estado: string;
  id_cliente: string;
  cliente_codigo: string;
  cliente_razon_social: string;
  atencion: string | null;
  contacto_email: string | null;
  contacto_telefono: string | null;
  fecha: string;
  validez_dias: number;
  plazo_entrega_dias: number;
  fecha_entrega: string;
  forma_pago: string;
  texto_precios: string;
  observaciones: string | null;
  descuento_pct: number;
  iva_pct: number;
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
};

type Renglon = {
  id_renglon: string;
  id_producto: string | null;
  codigo_nv: string | null;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  cantidad: number;
  precio_unitario: number;
};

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
        <p className="text-sm text-muted-foreground">Preparó {c.preparo_nombre}</p>
      </div>
    </div>
  );

  // Borrador: se edita.
  if (c.estado === "borrador") {
    const { data: rs } = await supabase
      .schema("ventas")
      .from("cotizacion_renglones")
      .select("id_renglon, id_producto, codigo_nv, descripcion, carrera, largo, cantidad, precio_unitario")
      .eq("id_cotizacion", id)
      .eq("activo", true)
      .order("orden");
    const inicial: EstadoForm = {
      cliente: { id: c.id_cliente, codigo: c.cliente_codigo, razon_social: c.cliente_razon_social },
      atencion: c.atencion ?? "",
      contacto_email: c.contacto_email ?? "",
      contacto_telefono: c.contacto_telefono ?? "",
      fecha: c.fecha,
      validez_dias: String(c.validez_dias),
      plazo_entrega_dias: String(c.plazo_entrega_dias),
      fecha_entrega: c.fecha_entrega,
      forma_pago: c.forma_pago,
      texto_precios: c.texto_precios,
      observaciones: c.observaciones ?? "",
      descuento_pct: formatNumero(c.descuento_pct),
      iva_pct: formatNumero(c.iva_pct),
      es_prueba: c.es_prueba,
      renglones: ((rs ?? []) as Renglon[]).map((r) => ({
        key: r.id_renglon,
        id_renglon: r.id_renglon,
        id_producto: r.id_producto,
        codigo_nv: r.codigo_nv,
        descripcion: r.descripcion,
        carrera: r.carrera === null ? null : Number(r.carrera),
        largo: r.largo === null ? null : Number(r.largo),
        cantidad: formatNumero(r.cantidad),
        precio: formatNumero(r.precio_unitario),
      })),
    };
    return (
      <div className="space-y-4">
        {encabezado}
        <CotizacionForm key={JSON.stringify(inicial)} inicial={inicial} id={c.id_cotizacion} codigo={c.codigo} esPrueba={c.es_prueba} />
        <Historial entradas={historial} />
      </div>
    );
  }

  // Ya salió de Borrador: se muestra la copia congelada (lo que se envió).
  const { doc, error: errDoc } = await leerDocumento(supabase, id);
  if (!doc) {
    return <p className="text-sm text-destructive">{errDoc}</p>;
  }

  return (
    <div className="space-y-4">
      {encabezado}

      <section className="corner-bracket space-y-3 rounded-md border border-hud-line bg-hud-panel p-4">
        <AccionesCotizacion
          id={c.id_cotizacion}
          codigo={c.codigo}
          estado={doc.estado}
          contactoEmail={doc.contacto_email}
          esPrueba={c.es_prueba}
        />
      </section>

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
            <p className="text-mono-label text-[11px] text-muted-foreground">Cliente</p>
            <p className="font-semibold">{doc.cliente.razon_social}</p>
            <p className="text-sm text-muted-foreground">N° de cliente {doc.cliente.codigo}</p>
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
                <th className="py-2 text-right">P. unit.</th>
                <th className="py-2 text-right">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {doc.renglones.map((r) => (
                <tr key={r.orden} className="border-b border-hud-line/50">
                  <td className="py-2 font-mono font-semibold text-hud-cyan">{r.codigo_nv ?? "A desarrollar"}</td>
                  <td className="py-2">
                    {r.descripcion}
                    <span className="block text-xs text-muted-foreground">
                      {[r.carrera ? `Carrera ${formatNumero(r.carrera)} mm` : null, r.largo ? `Largo ${formatNumero(r.largo)} mm` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatNumero(r.cantidad)}</td>
                  <td className="py-2 text-right tabular-nums">{formatPesos(r.precio_unitario)}</td>
                  <td className="py-2 text-right tabular-nums">{formatPesos(r.subtotal)}</td>
                </tr>
              ))}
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
              {doc.plazo_entrega_dias} días ({formatFechaISO(doc.fecha_entrega)})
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
            <Linea k={`IVA ${formatPorcentaje(doc.iva_pct)}`} v={formatPesos(doc.totales.iva)} />
            <div className="flex justify-between border-t border-hud-line-strong pt-2 text-lg font-bold">
              <span>Total</span>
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
