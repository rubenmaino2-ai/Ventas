import Link from "next/link";
import { CircleAlert, FileSpreadsheet, FileText, Image as ImageIcon, MessageCircle, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { formatFechaHora } from "@/lib/fechas";
import { formatFechaISO, formatNumero } from "@/lib/formato";
import { ESTADOS_PEDIDO, type EstadoPedido, type Pistas, type Semaforo } from "@/lib/pedidos/tipos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EstadoPedidoBadge, PuntoSemaforo } from "./insignias";

type Fila = {
  id_pedido: string;
  codigo: string;
  estado: EstadoPedido;
  tipo_detectado: string | null;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  cliente_pistas: Pistas | null;
  oc_numero: string | null;
  fecha_entrega: string | null;
  reparto: string;
  semaforo: Semaforo | null;
  cargado_nombre: string;
  cargado_en: string;
  motivo_descarte: string | null;
  pedido_base: string | null;
  pedido_nro: string | null;
  renglones: number;
  unidades: number;
  archivos: number;
};

type Origen = { id_pedido: string; tipo: string };

const ICONO_ORIGEN = {
  chat: MessageCircle,
  pdf: FileText,
  imagen: ImageIcon,
  planilla: FileSpreadsheet,
} as const;

/** Pedidos recibidos (PED-0001…): lo que mandan los clientes, leído con IA y controlado por una persona. */
export default async function PedidosPage({
  searchParams,
}: {
  searchParams: Promise<{ estado?: string; q?: string }>;
}) {
  const f = await searchParams;
  const supabase = await createClient();
  // Pasa a "Ingresado" lo que ya volvió del Dragon con PED-xxxx (también lo hace pg_cron).
  await supabase.schema("ventas").rpc("actualizar_pedidos_recibidos");

  let consulta = supabase
    .schema("ventas")
    .from("pedidos_recibidos_lista")
    .select("*")
    .order("numero", { ascending: false })
    .limit(300);
  const estado = f.estado && f.estado in ESTADOS_PEDIDO ? (f.estado as EstadoPedido) : null;
  if (estado) consulta = consulta.eq("estado", estado);
  else if (f.estado !== "todos") consulta = consulta.neq("estado", "descartado");
  const q = f.q?.trim().replace(/[,()%]/g, " ");
  if (q) {
    const numero = q.match(/^(?:ped-?)?0*(\d+)$/i)?.[1];
    const condiciones = [`cliente_nombre.ilike.%${q}%`, `cliente_codigo.ilike.${q}%`, `oc_numero.ilike.%${q}%`];
    if (numero) condiciones.push(`numero.eq.${numero}`);
    consulta = consulta.or(condiciones.join(","));
  }
  const { data, error } = await consulta;
  const filas = (data ?? []) as Fila[];

  // De dónde vino cada pedido (chat, PDF, foto, planilla), para el ícono.
  const ids = filas.map((p) => p.id_pedido);
  const { data: arch } = ids.length
    ? await supabase.schema("ventas").from("pedidos_recibidos_archivos").select("id_pedido, tipo").in("id_pedido", ids)
    : { data: [] as Origen[] };
  const origenes = new Map<string, Set<string>>();
  for (const a of (arch ?? []) as Origen[]) {
    if (!origenes.has(a.id_pedido)) origenes.set(a.id_pedido, new Set());
    origenes.get(a.id_pedido)!.add(a.tipo);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Pedidos recibidos</h1>
          <p className="text-sm text-muted-foreground">
            Lo que manda el cliente (chat, OC, Excel, fotos): la IA lo lee, una persona lo controla y sale el CSV para el Dragon.
          </p>
        </div>
        <Button asChild>
          <Link href="/pedidos/nuevo">
            <Plus className="size-4" />
            Cargar pedido
          </Link>
        </Button>
      </div>

      <form className="grid gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-3 sm:grid-cols-[220px_1fr_auto] sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="estado" className="text-xs text-muted-foreground">
            Estado
          </Label>
          <select
            id="estado"
            name="estado"
            defaultValue={f.estado ?? ""}
            className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
          >
            <option value="">Todos menos descartados</option>
            {Object.entries(ESTADOS_PEDIDO).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="todos">Todos</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="q" className="text-xs text-muted-foreground">
            Número, cliente u OC
          </Label>
          <Input id="q" name="q" defaultValue={f.q ?? ""} placeholder="Ej. PED-0012, Agromec o 128803" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary">
            Buscar
          </Button>
          {(f.q || f.estado) && (
            <Button asChild variant="ghost">
              <Link href="/pedidos">Limpiar</Link>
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

      <div className="max-h-[70vh] overflow-auto rounded-md border border-hud-line">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="sticky top-0 z-10 bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="sticky left-0 bg-hud-panel-alt px-3 py-2">Número</th>
              <th className="px-3 py-2">Cargado</th>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Origen</th>
              <th className="px-3 py-2">OC</th>
              <th className="px-3 py-2 text-right">Renglones</th>
              <th className="px-3 py-2">Entrega</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2">Cargó</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((p) => {
              const tipos = [...(origenes.get(p.id_pedido) ?? [])];
              const pista = p.cliente_pistas?.razon_social?.[0] ?? p.cliente_pistas?.contactos?.[0] ?? p.cliente_pistas?.telefonos?.[0];
              return (
                <tr key={p.id_pedido} className="border-t border-hud-line/60 hover:bg-white/5">
                  <td className="sticky left-0 bg-hud-panel px-3 py-1.5">
                    <Link
                      href={`/pedidos/${p.id_pedido}`}
                      className="flex items-center gap-2 font-mono font-bold text-hud-cyan hover:underline"
                    >
                      <PuntoSemaforo semaforo={p.estado === "descartado" ? null : p.semaforo} />
                      {p.codigo}
                    </Link>
                  </td>
                  <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{formatFechaHora(p.cargado_en)}</td>
                  <td className="px-3 py-1.5">
                    {p.id_cliente ? (
                      <span>
                        <span className="font-mono text-xs text-muted-foreground">{p.cliente_codigo}</span> {p.cliente_nombre}
                      </span>
                    ) : (
                      <span className="text-muted-foreground italic">{pista ? `¿${pista}?` : "Sin confirmar"}</span>
                    )}
                    {p.tipo_detectado && p.tipo_detectado !== "pedido" && (
                      <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold uppercase text-hud-warn">
                        {p.tipo_detectado}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5">
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      {tipos
                        .filter((t): t is keyof typeof ICONO_ORIGEN => t in ICONO_ORIGEN)
                        .map((t) => {
                          const I = ICONO_ORIGEN[t];
                          return <I key={t} className="size-4" aria-label={t} />;
                        })}
                      {!tipos.length && <span className="text-xs">texto</span>}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 font-mono text-xs">{p.oc_numero ?? <span className="text-muted-foreground">—</span>}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {p.renglones ? (
                      <>
                        {p.renglones} <span className="text-xs text-muted-foreground">({formatNumero(p.unidades)} u.)</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 tabular-nums">{formatFechaISO(p.fecha_entrega)}</td>
                  <td className="px-3 py-1.5">
                    <EstadoPedidoBadge estado={p.estado} />
                    {p.estado === "ingresado" && p.pedido_nro && (
                      <span className="block text-xs text-muted-foreground">
                        {p.pedido_base} {p.pedido_nro}
                      </span>
                    )}
                    {p.estado === "descartado" && p.motivo_descarte && (
                      <span className="block max-w-56 truncate text-xs text-muted-foreground" title={p.motivo_descarte}>
                        {p.motivo_descarte}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">{p.cargado_nombre}</td>
                </tr>
              );
            })}
            {!filas.length && (
              <tr>
                <td colSpan={9} className="px-3 py-10 text-center text-muted-foreground">
                  {f.q || f.estado ? "No hay pedidos con esa búsqueda." : "Todavía no hay pedidos recibidos."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
