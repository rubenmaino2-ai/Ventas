import Link from "next/link";
import { CircleAlert, FlaskConical, Hourglass, Plus, TrendingUp } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { ESTADOS } from "@/lib/cotizaciones";
import { formatFechaISO, formatPesos } from "@/lib/formato";
import { claveDiaActual, formatFechaHora } from "@/lib/fechas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EstadoBadge } from "./estado-badge";

type Fila = {
  id_cotizacion: string;
  codigo: string;
  estado: string;
  cliente_codigo: string | null;
  cliente_razon_social: string;
  atencion: string | null;
  fecha: string;
  valida_hasta: string;
  preparo_nombre: string;
  es_prueba: boolean;
  renglones: number;
  total: number;
  pedido_nro: string | null;
  id_cliente: string | null;
  id_prospecto: string | null;
  pendientes_alta: number;
  motivo_anulacion: string | null;
  revision: number;
  reemplazada_por: string | null;
  reemplazada_por_codigo: string | null;
};

type Eliminada = {
  fecha: string;
  codigo: string;
  estado: string;
  cliente_codigo: string | null;
  cliente_razon_social: string | null;
  total: number | null;
  es_prueba: boolean;
  usuario: string;
};

/** Valor del filtro de estado que muestra las eliminadas (vienen del historial). */
const ELIMINADAS = "eliminadas";

const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];

type Filtros = { estado?: string; q?: string; desde?: string; hasta?: string; reemplazadas?: string };

export default async function CotizacionesPage({ searchParams }: { searchParams: Promise<Filtros> }) {
  const f = await searchParams;
  const supabase = await createClient();

  // Vencidas y convertidas al día (además del pg_cron cada 15 minutos).
  await supabase.schema("ventas").rpc("actualizar_estados");

  const verEliminadas = f.estado === ELIMINADAS;
  let consulta = supabase
    .schema("ventas")
    .from("cotizaciones_lista")
    .select("*")
    .order("numero", { ascending: false })
    .order("revision", { ascending: false })
    .limit(300);
  if (f.estado && !verEliminadas) consulta = consulta.eq("estado", f.estado);
  if (f.desde) consulta = consulta.gte("fecha", f.desde);
  if (f.hasta) consulta = consulta.lte("fecha", f.hasta);
  const q = f.q?.trim().replace(/[,()%]/g, " ");
  // Buscar por número ("COT-0012", "12") trae todas sus revisiones;
  // "COT-0012-R1" solo esa.
  const buscaNumero = q?.match(/^(?:cot-?)?0*(\d+)(?:-?r(\d+))?$/i);
  if (q) {
    const condiciones = [`cliente_razon_social.ilike.%${q}%`, `cliente_codigo.ilike.${q}%`, `atencion.ilike.%${q}%`];
    if (buscaNumero?.[2]) condiciones.push(`and(numero.eq.${buscaNumero[1]},revision.eq.${buscaNumero[2]})`);
    else if (buscaNumero) condiciones.push(`numero.eq.${buscaNumero[1]}`);
    consulta = consulta.or(condiciones.join(","));
  }
  // Por defecto, solo la última revisión de cada número.
  const verReemplazadas = f.reemplazadas === "1" || f.estado === "reemplazada" || !!buscaNumero;
  if (!verReemplazadas) consulta = consulta.neq("estado", "reemplazada");

  const hoyMes = claveDiaActual(); // AAAA-MM-DD
  const inicioMes = `${hoyMes.slice(0, 7)}-01`;
  const [{ data, error }, { count: esperando }, { data: tasaData }, { data: elimData }] = await Promise.all([
    consulta,
    supabase
      .schema("ventas")
      .from("cotizaciones_lista")
      .select("id_cotizacion", { count: "exact", head: true })
      .eq("estado", "enviada")
      .eq("es_prueba", false),
    supabase.schema("ventas").rpc("tasa_aprobacion", { p_desde: inicioMes, p_hasta: hoyMes }),
    verEliminadas
      ? supabase.schema("ventas").rpc("cotizaciones_eliminadas", { p_limite: 300 })
      : Promise.resolve({ data: null }),
  ]);
  const eliminadas = ((elimData ?? []) as Eliminada[]).filter((e) => {
    if (!q) return true;
    const t = q.toLowerCase();
    return [e.codigo, e.cliente_codigo, e.cliente_razon_social].some((x) => x?.toLowerCase().includes(t));
  });
  const tasa = ((tasaData ?? []) as { enviadas: number; aprobadas: number }[])[0] ?? { enviadas: 0, aprobadas: 0 };
  const pct = tasa.enviadas ? Math.round((tasa.aprobadas * 100) / tasa.enviadas) : null;
  const mes = MESES[Number(hoyMes.slice(5, 7)) - 1];
  const filas = (data ?? []) as Fila[];
  const hoy = claveDiaActual();
  const hayFiltros = Boolean(f.estado || f.q || f.desde || f.hasta || f.reemplazadas);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Cotizaciones</h1>
          <p className="text-sm text-muted-foreground">
            Número correlativo COT-0001… Total: con IVA (Responsable Inscripto: subtotal + IVA).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex items-center gap-2 rounded-md border border-hud-line px-3 py-2 text-sm"
            title={`De las cotizaciones enviadas por primera vez en ${mes} (sin las de prueba), cuántas se aprobaron.`}
          >
            <TrendingUp className="size-4 text-hud-ok" />
            Aprobación {mes}
            <span className="rounded bg-hud-ok/15 px-1.5 font-mono font-bold text-hud-ok">
              {pct === null ? "—" : `${pct} %`}
            </span>
            <span className="text-xs text-muted-foreground">
              {tasa.aprobadas}/{tasa.enviadas}
            </span>
          </div>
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
            <option value={ELIMINADAS}>Eliminadas</option>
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
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Muestra también las versiones viejas que se corrigieron">
            <input type="checkbox" name="reemplazadas" value="1" defaultChecked={f.reemplazadas === "1"} className="size-3.5" />
            Ver reemplazadas
          </label>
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

      {verEliminadas ? (
        <div className="overflow-x-auto rounded-md border border-hud-line">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-hud-panel-alt">
              <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
                <th className="px-3 py-2">Número</th>
                <th className="px-3 py-2">Cliente</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2">Estado que tenía</th>
                <th className="px-3 py-2">Eliminada</th>
                <th className="px-3 py-2">Por</th>
              </tr>
            </thead>
            <tbody>
              {eliminadas.map((e, i) => (
                <tr key={`${e.codigo}-${i}`} className="border-t border-hud-line/60 text-muted-foreground">
                  <td className="px-3 py-2 font-mono font-bold line-through">
                    {e.codigo}
                    {e.es_prueba && (
                      <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn no-underline">PRUEBA</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-mono text-xs">{e.cliente_codigo}</span> {e.cliente_razon_social}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{e.total === null ? "—" : formatPesos(e.total)}</td>
                  <td className="px-3 py-2">
                    <EstadoBadge estado={e.estado} />
                  </td>
                  <td className="px-3 py-2 tabular-nums">{formatFechaHora(e.fecha)}</td>
                  <td className="px-3 py-2">{e.usuario}</td>
                </tr>
              ))}
              {!eliminadas.length && (
                <tr>
                  <td colSpan={6} className="px-3 py-10 text-center">
                    No hay cotizaciones eliminadas.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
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
                    {c.revision > 0 && (
                      <span
                        className="ml-2 rounded bg-hud-cyan-soft px-1.5 text-[10px] font-bold text-hud-cyan"
                        title={`Revisión ${c.revision}: corrige a la anterior`}
                      >
                        R{c.revision}
                      </span>
                    )}
                    {c.es_prueba && (
                      <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PRUEBA</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{formatFechaISO(c.fecha)}</td>
                  <td className="px-3 py-2">
                    {c.id_cliente ? (
                      <Link href={`/clientes/${c.id_cliente}`} className="hover:underline">
                        <span className="font-mono text-xs text-muted-foreground">{c.cliente_codigo}</span>{" "}
                        {c.cliente_razon_social}
                      </Link>
                    ) : (
                      <Link href="/prospectos" className="hover:underline" title="Todavía no es cliente del Dragon">
                        <span className="rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PROSPECTO</span>{" "}
                        {c.cliente_razon_social}
                      </Link>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{c.atencion ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatPesos(c.total)}</td>
                  <td className={`px-3 py-2 tabular-nums ${porVencer ? "text-hud-warn" : ""}`}>
                    {formatFechaISO(c.valida_hasta)}
                  </td>
                  <td className="px-3 py-2">
                    <EstadoBadge estado={c.estado} />
                    {c.pendientes_alta > 0 && ["aprobada", "esperando_alta"].includes(c.estado) && (
                      <span
                        className="ml-2 inline-flex items-center gap-0.5 text-[11px] text-hud-warn"
                        title="Renglones a desarrollar sin código"
                      >
                        <FlaskConical className="size-3" />
                        {c.pendientes_alta}
                      </span>
                    )}
                    {c.pedido_nro && <span className="ml-2 font-mono text-[11px] text-muted-foreground">{c.pedido_nro}</span>}
                    {c.reemplazada_por && (
                      <Link
                        href={`/cotizaciones/${c.reemplazada_por}`}
                        className="mt-0.5 block font-mono text-[11px] text-muted-foreground hover:underline"
                      >
                        → {c.reemplazada_por_codigo}
                      </Link>
                    )}
                    {c.estado === "anulada" && c.motivo_anulacion && (
                      <span className="mt-0.5 block max-w-[220px] truncate text-[11px] text-muted-foreground" title={c.motivo_anulacion}>
                        {c.motivo_anulacion}
                      </span>
                    )}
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
      )}
    </div>
  );
}
