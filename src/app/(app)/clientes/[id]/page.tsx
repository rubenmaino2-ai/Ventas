import Link from "next/link";
import { ArrowLeft, CircleAlert, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { etiquetaCondicion } from "@/lib/cotizaciones";
import { formatFechaISO, formatNumero, formatPesos } from "@/lib/formato";
import { Button } from "@/components/ui/button";
import { EstadoBadge } from "../../cotizaciones/estado-badge";

type Ficha = {
  cliente: {
    id: string;
    codigo: string;
    razon_social: string;
    ciudad: string | null;
    lista_precio: string | null;
    cuit: string | null;
  };
  cotizaciones: {
    id: string;
    codigo: string;
    fecha: string;
    estado: string;
    total: number;
    es_prueba: boolean;
    pedido_nro: string | null;
    condicion_iva: string;
    preparo: string;
  }[];
  pedidos: {
    cotizacion: string;
    id_cotizacion: string;
    base: string;
    nro_pedido: string;
    fecha_entrega: string | null;
    codigo_nv: string;
    cantidad: number;
    pendiente: number;
  }[];
  precios: {
    codigo_nv: string;
    descripcion: string;
    precio_unitario: number;
    precio_final: number;
    fecha: string;
    cotizacion: string;
    id_cotizacion: string;
    estado: string;
  }[];
};

const APROBADAS = ["aprobada", "esperando_alta", "pedido_generado", "convertida"];

export default async function FichaClientePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data, error }, { data: cond }] = await Promise.all([
    supabase.schema("ventas").rpc("ficha_cliente", { p_id_cliente: id }),
    supabase.schema("ventas").rpc("condicion_iva_cliente", { p_id_cliente: id }),
  ]);
  const ficha = data as Ficha | null;
  if (error || !ficha) {
    return (
      <p className="flex items-start gap-2 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        {error ? mensajeError(error) : "El cliente no existe."}
      </p>
    );
  }
  const condicion = ((cond ?? []) as { condicion_iva: string; origen: string; detalle: string }[])[0];
  const reales = ficha.cotizaciones.filter((c) => !c.es_prueba);
  const enviadas = reales.filter((c) => c.estado !== "borrador");
  const aprobadas = reales.filter((c) => APROBADAS.includes(c.estado));
  const montoAprobado = aprobadas.reduce((s, c) => s + Number(c.total), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/clientes" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Clientes
          </Link>
          <h1 className="mt-1 text-2xl font-bold">
            <span className="font-mono text-hud-cyan">{ficha.cliente.codigo}</span> {ficha.cliente.razon_social}
          </h1>
          <p className="text-sm text-muted-foreground">
            {[
              ficha.cliente.ciudad,
              ficha.cliente.cuit ? `CUIT ${ficha.cliente.cuit}` : null,
              ficha.cliente.lista_precio ? `Lista ${ficha.cliente.lista_precio}` : null,
              condicion ? `${etiquetaCondicion(condicion.condicion_iva)}${condicion.origen === "cargada" || condicion.origen === "dragon" ? "" : " (a confirmar)"}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <Button asChild>
          <Link href="/cotizaciones/nueva">
            <Plus className="size-4" /> Nueva cotización
          </Link>
        </Button>
      </div>

      <section className="grid gap-3 text-sm sm:grid-cols-4">
        <Dato titulo="Cotizaciones">{reales.length}</Dato>
        <Dato titulo="Enviadas">{enviadas.length}</Dato>
        <Dato titulo="Aprobadas">
          {aprobadas.length}
          {enviadas.length > 0 && (
            <span className="ml-2 text-muted-foreground">({Math.round((aprobadas.length * 100) / enviadas.length)} %)</span>
          )}
        </Dato>
        <Dato titulo="Monto aprobado">{formatPesos(montoAprobado)}</Dato>
      </section>

      <Bloque titulo="Cotizaciones">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="px-3 py-2">Número</th>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2">Preparó</th>
            </tr>
          </thead>
          <tbody>
            {ficha.cotizaciones.map((c) => (
              <tr key={c.id} className="border-t border-hud-line/60 hover:bg-white/5">
                <td className="px-3 py-2">
                  <Link href={`/cotizaciones/${c.id}`} className="font-mono font-bold text-hud-cyan hover:underline">
                    {c.codigo}
                  </Link>
                  {c.es_prueba && (
                    <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PRUEBA</span>
                  )}
                </td>
                <td className="px-3 py-2 tabular-nums">{formatFechaISO(c.fecha)}</td>
                <td className="px-3 py-2">
                  <EstadoBadge estado={c.estado} />
                  {c.pedido_nro && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{c.pedido_nro}</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{formatPesos(c.total)}</td>
                <td className="px-3 py-2 text-muted-foreground">{c.preparo}</td>
              </tr>
            ))}
            {!ficha.cotizaciones.length && <Vacio columnas={5} texto="Sin cotizaciones." />}
          </tbody>
        </table>
      </Bloque>

      <Bloque titulo="Pedidos vinculados a cotizaciones">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="px-3 py-2">Pedido</th>
              <th className="px-3 py-2">Cotización</th>
              <th className="px-3 py-2">Código</th>
              <th className="px-3 py-2 text-right">Cantidad</th>
              <th className="px-3 py-2 text-right">Pendiente</th>
              <th className="px-3 py-2">Entrega</th>
            </tr>
          </thead>
          <tbody>
            {ficha.pedidos.map((p, i) => (
              <tr key={`${p.nro_pedido}-${p.codigo_nv}-${i}`} className="border-t border-hud-line/60">
                <td className="px-3 py-2 font-mono text-xs">
                  {p.base} · {p.nro_pedido}
                </td>
                <td className="px-3 py-2">
                  <Link href={`/cotizaciones/${p.id_cotizacion}`} className="font-mono text-hud-cyan hover:underline">
                    {p.cotizacion}
                  </Link>
                </td>
                <td className="px-3 py-2 font-mono">{p.codigo_nv}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNumero(p.cantidad)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNumero(p.pendiente)}</td>
                <td className="px-3 py-2 tabular-nums">{formatFechaISO(p.fecha_entrega)}</td>
              </tr>
            ))}
            {!ficha.pedidos.length && <Vacio columnas={6} texto="Ningún pedido del Dragon vinculado a una cotización." />}
          </tbody>
        </table>
      </Bloque>

      <Bloque titulo="Último precio cotizado por código">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="px-3 py-2">Código</th>
              <th className="px-3 py-2">Descripción</th>
              <th className="px-3 py-2 text-right">Sin IVA</th>
              <th className="px-3 py-2 text-right">IVA incluido</th>
              <th className="px-3 py-2">Cotización</th>
            </tr>
          </thead>
          <tbody>
            {ficha.precios.map((p) => (
              <tr key={p.codigo_nv} className="border-t border-hud-line/60">
                <td className="px-3 py-2 font-mono font-semibold text-hud-cyan">{p.codigo_nv}</td>
                <td className="px-3 py-2">{p.descripcion}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatPesos(p.precio_unitario)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatPesos(p.precio_final)}</td>
                <td className="px-3 py-2">
                  <Link href={`/cotizaciones/${p.id_cotizacion}`} className="font-mono text-hud-cyan hover:underline">
                    {p.cotizacion}
                  </Link>{" "}
                  <span className="text-xs text-muted-foreground">
                    {formatFechaISO(p.fecha)} · <EstadoBadge estado={p.estado} />
                  </span>
                </td>
              </tr>
            ))}
            {!ficha.precios.length && <Vacio columnas={5} texto="Todavía no se le cotizó ningún código." />}
          </tbody>
        </table>
      </Bloque>
    </div>
  );
}

function Dato({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-hud-line bg-hud-panel/60 px-3 py-2">
      <p className="text-mono-label text-[10.5px] text-muted-foreground">{titulo}</p>
      <div className="mt-0.5 text-lg font-bold tabular-nums">{children}</div>
    </div>
  );
}

function Bloque({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <p className="text-mono-label text-xs font-bold text-muted-foreground">{titulo}</p>
      <div className="overflow-x-auto rounded-md border border-hud-line bg-hud-panel">{children}</div>
    </section>
  );
}

function Vacio({ columnas, texto }: { columnas: number; texto: string }) {
  return (
    <tr>
      <td colSpan={columnas} className="px-3 py-6 text-center text-muted-foreground">
        {texto}
      </td>
    </tr>
  );
}
