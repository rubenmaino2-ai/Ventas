import Link from "next/link";
import { CircleAlert, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { claveDiaAR } from "@/lib/fechas";
import { formatFechaISO } from "@/lib/formato";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ESTADOS_PEDIDO, EstadoPedido, Semaforo } from "./estado";

type Fila = {
  id_pedido_recibido: string;
  codigo: string;
  estado: string;
  origen: string;
  tipo_detectado: string | null;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_razon_social: string | null;
  cliente_confirmado: boolean;
  oc_numero: string | null;
  semaforo: string | null;
  cargado_por_nombre: string;
  cargado_en: string;
  motivo_descarte: string | null;
  pedido_dragon_nro: string | null;
  pedido_dragon_base: string | null;
  renglones: number;
  archivos: number;
};

const TIPOS: Record<string, string> = { consulta: "Consulta", postventa: "Postventa", otro: "Otro" };

/**
 * Pedidos recibidos (PED-0001…): lo que mandó el cliente, leído por la IA y
 * controlado por una persona antes de pasar al Dragon.
 */
export default async function PedidosPage({ searchParams }: { searchParams: Promise<{ estado?: string; q?: string }> }) {
  const f = await searchParams;
  const supabase = await createClient();
  // Por defecto: lo pendiente (todo menos ingresados y descartados).
  const estado = f.estado ?? "pendientes";
  let consulta = supabase
    .schema("ventas")
    .from("pedidos_recibidos_lista")
    .select("*")
    .order("numero", { ascending: false })
    .limit(300);
  if (estado === "pendientes") consulta = consulta.not("estado", "in", "(ingresado,descartado)");
  else if (estado !== "todos") consulta = consulta.eq("estado", estado);
  const q = f.q?.trim().replace(/[,()%]/g, " ");
  if (q) {
    const numero = q.match(/^(?:ped-?)?0*(\d+)$/i)?.[1];
    const condiciones = [`cliente_razon_social.ilike.%${q}%`, `cliente_codigo.ilike.${q}%`, `oc_numero.ilike.%${q}%`];
    if (numero) condiciones.push(`numero.eq.${numero}`);
    consulta = consulta.or(condiciones.join(","));
  }
  const { data, error } = await consulta;
  const filas = (data ?? []) as Fila[];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Pedidos recibidos</h1>
          <p className="text-sm text-muted-foreground">
            Lo que manda el cliente (WhatsApp, mail, OC, Excel, fotos): la IA lo lee, la app lo valida y una persona lo
            controla antes de pasarlo al Dragon.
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
            defaultValue={estado}
            className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
          >
            <option value="pendientes">Pendientes</option>
            <option value="todos">Todos</option>
            {Object.entries(ESTADOS_PEDIDO).map(([valor, nombre]) => (
              <option key={valor} value={valor}>
                {nombre}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="q" className="text-xs text-muted-foreground">
            Número, cliente u OC
          </Label>
          <Input id="q" name="q" defaultValue={f.q ?? ""} placeholder="Ej. PED-0012, Comat o 005776" />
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
              <th className="px-3 py-2">Fecha</th>
              <th className="sticky left-0 bg-hud-panel-alt px-3 py-2">PED</th>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">OC</th>
              <th className="px-3 py-2">Origen</th>
              <th className="px-3 py-2">Cargó</th>
              <th className="px-3 py-2 text-right">Renglones</th>
              <th className="px-3 py-2">Semáforo</th>
              <th className="px-3 py-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((p) => (
              <tr key={p.id_pedido_recibido} className="border-t border-hud-line/60 hover:bg-white/5">
                <td className="px-3 py-1.5 tabular-nums">{formatFechaISO(claveDiaAR(p.cargado_en))}</td>
                <td className="sticky left-0 bg-hud-panel px-3 py-1.5">
                  <Link href={`/pedidos/${p.id_pedido_recibido}`} className="font-mono font-bold text-hud-cyan hover:underline">
                    {p.codigo}
                  </Link>
                </td>
                <td className="px-3 py-1.5">
                  {p.id_cliente ? (
                    <span>
                      <span className="font-mono text-xs text-muted-foreground">{p.cliente_codigo}</span> {p.cliente_razon_social}
                      {!p.cliente_confirmado && <span className="ml-1 text-xs text-hud-warn">(sin confirmar)</span>}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                  {p.tipo_detectado && p.tipo_detectado !== "pedido" && (
                    <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">
                      {TIPOS[p.tipo_detectado]}
                    </span>
                  )}
                </td>
                <td className="px-3 py-1.5 font-mono text-xs">{p.oc_numero ?? "—"}</td>
                <td className="px-3 py-1.5 text-xs text-muted-foreground">
                  {p.origen === "mail" ? "Mail" : "Carga"} · {p.archivos} archivo{p.archivos === 1 ? "" : "s"}
                </td>
                <td className="px-3 py-1.5 text-xs">{p.cargado_por_nombre}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.renglones}</td>
                <td className="px-3 py-1.5">
                  <Semaforo valor={p.semaforo} />
                </td>
                <td className="px-3 py-1.5">
                  <EstadoPedido estado={p.estado} />
                  {p.estado === "ingresado" && p.pedido_dragon_nro && (
                    <span className="block text-xs text-muted-foreground">
                      {p.pedido_dragon_base} {p.pedido_dragon_nro.replace(/^PED\s+X\s+/, "")}
                    </span>
                  )}
                  {p.estado === "descartado" && p.motivo_descarte && (
                    <span className="block max-w-[220px] truncate text-xs text-muted-foreground" title={p.motivo_descarte}>
                      {p.motivo_descarte}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {filas.length === 0 && !error && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">
                  No hay pedidos {estado === "pendientes" ? "pendientes" : "con ese filtro"}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
