import Link from "next/link";
import { CircleAlert, Hourglass, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { ESTADOS } from "@/lib/cotizaciones";
import { formatFechaISO, formatPesos } from "@/lib/formato";
import { claveDiaActual } from "@/lib/fechas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EstadoBadge } from "./estado-badge";

type Fila = {
  id_cotizacion: string;
  codigo: string;
  estado: string;
  cliente_codigo: string;
  cliente_razon_social: string;
  atencion: string | null;
  fecha: string;
  valida_hasta: string;
  preparo_nombre: string;
  es_prueba: boolean;
  renglones: number;
  total: number;
  pedido_nro: string | null;
};

type Filtros = { estado?: string; q?: string; desde?: string; hasta?: string };

export default async function CotizacionesPage({ searchParams }: { searchParams: Promise<Filtros> }) {
  const f = await searchParams;
  const supabase = await createClient();

  // Vencidas y convertidas al día (además del pg_cron cada 15 minutos).
  await supabase.schema("ventas").rpc("actualizar_estados");

  let consulta = supabase
    .schema("ventas")
    .from("cotizaciones_lista")
    .select("*")
    .order("numero", { ascending: false })
    .limit(300);
  if (f.estado) consulta = consulta.eq("estado", f.estado);
  if (f.desde) consulta = consulta.gte("fecha", f.desde);
  if (f.hasta) consulta = consulta.lte("fecha", f.hasta);
  const q = f.q?.trim().replace(/[,()%]/g, " ");
  if (q) {
    const numero = q.match(/^(?:cot-?)?0*(\d+)$/i)?.[1];
    const condiciones = [`cliente_razon_social.ilike.%${q}%`, `cliente_codigo.ilike.${q}%`, `atencion.ilike.%${q}%`];
    if (numero) condiciones.push(`numero.eq.${numero}`);
    consulta = consulta.or(condiciones.join(","));
  }

  const [{ data, error }, { count: esperando }] = await Promise.all([
    consulta,
    supabase
      .schema("ventas")
      .from("cotizaciones_lista")
      .select("id_cotizacion", { count: "exact", head: true })
      .eq("estado", "enviada")
      .eq("es_prueba", false),
  ]);
  const filas = (data ?? []) as Fila[];
  const hoy = claveDiaActual();
  const hayFiltros = Boolean(f.estado || f.q || f.desde || f.hasta);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Cotizaciones</h1>
          <p className="text-sm text-muted-foreground">Precios en pesos, más IVA. Número correlativo COT-0001…</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/cotizaciones?estado=enviada"
            className="flex items-center gap-2 rounded-md border border-hud-line px-3 py-2 text-sm hover:bg-white/5"
            title="Enviadas, sin respuesta del cliente"
          >
            <Hourglass className="size-4 text-hud-cyan" />
            Esperando respuesta
            <span className="rounded bg-hud-cyan-soft px-1.5 font-mono font-bold text-hud-cyan">{esperando ?? 0}</span>
          </Link>
          <Button asChild>
            <Link href="/cotizaciones/nueva">
              <Plus className="size-4" />
              Nueva cotización
            </Link>
          </Button>
        </div>
      </div>

      <form className="grid gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-3 sm:grid-cols-[1fr_180px_150px_150px_auto] sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="q" className="text-xs text-muted-foreground">
            Cliente, código o número
          </Label>
          <Input id="q" name="q" defaultValue={f.q ?? ""} placeholder="Ej. Sispare, 382020 o COT-0012" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="estado" className="text-xs text-muted-foreground">
            Estado
          </Label>
          <select
            id="estado"
            name="estado"
            defaultValue={f.estado ?? ""}
            className="h-9 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
          >
            <option value="">Todos</option>
            {ESTADOS.map((e) => (
              <option key={e.valor} value={e.valor}>
                {e.etiqueta}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="desde" className="text-xs text-muted-foreground">
            Desde
          </Label>
          <Input id="desde" name="desde" type="date" defaultValue={f.desde ?? ""} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="hasta" className="text-xs text-muted-foreground">
            Hasta
          </Label>
          <Input id="hasta" name="hasta" type="date" defaultValue={f.hasta ?? ""} />
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary">
            Filtrar
          </Button>
          {hayFiltros && (
            <Button asChild variant="ghost">
              <Link href="/cotizaciones">Limpiar</Link>
            </Button>
          )}
        </div>
      </form>

      {error && (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {mensajeError(error)}
        </p>
      )}

      <div className="overflow-x-auto rounded-md border border-hud-line">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="px-3 py-2">Número</th>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Atención</th>
              <th className="px-3 py-2 text-right">Total</th>
              <th className="px-3 py-2">Válida hasta</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2">Preparó</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((c) => {
              const porVencer = c.estado === "enviada" && c.valida_hasta <= hoy;
              return (
                <tr key={c.id_cotizacion} className="border-t border-hud-line/60 hover:bg-white/5">
                  <td className="px-3 py-2">
                    <Link href={`/cotizaciones/${c.id_cotizacion}`} className="font-mono font-bold text-hud-cyan hover:underline">
                      {c.codigo}
                    </Link>
                    {c.es_prueba && (
                      <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PRUEBA</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{formatFechaISO(c.fecha)}</td>
                  <td className="px-3 py-2">
                    <span className="font-mono text-xs text-muted-foreground">{c.cliente_codigo}</span>{" "}
                    {c.cliente_razon_social}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{c.atencion ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatPesos(c.total)}</td>
                  <td className={`px-3 py-2 tabular-nums ${porVencer ? "text-hud-warn" : ""}`}>
                    {formatFechaISO(c.valida_hasta)}
                  </td>
                  <td className="px-3 py-2">
                    <EstadoBadge estado={c.estado} />
                    {c.pedido_nro && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{c.pedido_nro}</span>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{c.preparo_nombre}</td>
                </tr>
              );
            })}
            {!filas.length && (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-muted-foreground">
                  {hayFiltros ? "No hay cotizaciones con esos filtros." : "Todavía no hay cotizaciones."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
