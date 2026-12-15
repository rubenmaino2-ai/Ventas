import Link from "next/link";
import { CircleAlert, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { claveDiaAR } from "@/lib/fechas";
import { formatFechaISO } from "@/lib/formato";
import { n0 } from "@/lib/resortes/motor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Fila = {
  id_asistencia: string;
  codigo: string;
  creado_en: string;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  contacto: string | null;
  codigo_resorte: string | null;
  cantidad: number;
  opcion: { f?: number; l?: number; s?: number; base?: string } | null;
  usuario_nombre: string;
  es_prueba: boolean;
  id_cotizacion: string | null;
  cotizacion: { codigo: string } | null;
  envios: { count: number }[];
};

/** Lista de asistencias (AST-0001…), con búsqueda por número, cliente y código. */
export default async function AsistentePage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const f = await searchParams;
  const supabase = await createClient();
  let consulta = supabase
    .schema("ventas")
    .from("asistencias")
    .select(
      "id_asistencia, codigo, creado_en, id_cliente, cliente_codigo, cliente_nombre, contacto, codigo_resorte, cantidad, opcion, usuario_nombre, es_prueba, id_cotizacion, cotizacion:cotizaciones!asistencias_id_cotizacion_fkey(codigo), envios:asistencia_envios(count)"
    )
    .eq("activo", true)
    .order("numero", { ascending: false })
    .limit(300);
  const q = f.q?.trim().replace(/[,()%]/g, " ");
  if (q) {
    const numero = q.match(/^(?:ast-?)?0*(\d+)$/i)?.[1];
    const condiciones = [
      `cliente_nombre.ilike.%${q}%`,
      `cliente_codigo.ilike.${q}%`,
      `contacto.ilike.%${q}%`,
      `codigo_resorte.ilike.%${q}%`,
    ];
    if (numero) condiciones.push(`numero.eq.${numero}`);
    consulta = consulta.or(condiciones.join(","));
  }
  const { data, error } = await consulta;
  const filas = (data ?? []) as unknown as Fila[];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Asistente de resortes</h1>
          <p className="text-sm text-muted-foreground">
            Con los datos de la tapa dice qué resorte a gas va, dónde se coloca y arma el instructivo para el cliente.
          </p>
        </div>
        <Button asChild>
          <Link href="/asistente/nuevo">
            <Plus className="size-4" />
            Nueva asistencia
          </Link>
        </Button>
      </div>

      <form className="grid gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="q" className="text-xs text-muted-foreground">
            Número, cliente o código del resorte
          </Label>
          <Input id="q" name="q" defaultValue={f.q ?? ""} placeholder="Ej. AST-0012, Sispare o 20058G8" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary">
            Buscar
          </Button>
          {f.q && (
            <Button asChild variant="ghost">
              <Link href="/asistente">Limpiar</Link>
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
              <th className="px-3 py-2">Resorte</th>
              <th className="px-3 py-2 text-right">Cant.</th>
              <th className="px-3 py-2">Envíos</th>
              <th className="px-3 py-2">Cotización</th>
              <th className="px-3 py-2">Preparó</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((a) => {
              const envios = a.envios?.[0]?.count ?? 0;
              return (
                <tr key={a.id_asistencia} className="border-t border-hud-line/60 hover:bg-white/5">
                  <td className="px-3 py-2">
                    <Link href={`/asistente/${a.id_asistencia}`} className="font-mono font-bold text-hud-cyan hover:underline">
                      {a.codigo}
                    </Link>
                    {a.es_prueba && (
                      <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PRUEBA</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{formatFechaISO(claveDiaAR(a.creado_en))}</td>
                  <td className="px-3 py-2">
                    {a.id_cliente ? (
                      <Link href={`/clientes/${a.id_cliente}`} className="hover:underline">
                        <span className="font-mono text-xs text-muted-foreground">{a.cliente_codigo}</span> {a.cliente_nombre}
                      </Link>
                    ) : (
                      <span>{a.cliente_nombre ?? a.contacto ?? <span className="text-muted-foreground">Sin datos</span>}</span>
                    )}
                    {a.contacto && (a.id_cliente || a.cliente_nombre) && (
                      <span className="block text-xs text-muted-foreground">{a.contacto}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {a.codigo_resorte ? (
                      <span className="font-mono">NV {a.codigo_resorte}</span>
                    ) : (
                      <span className="text-hud-warn">A desarrollar</span>
                    )}
                    {a.opcion?.f ? <span className="ml-2 text-xs text-muted-foreground">{n0(a.opcion.f)} N</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{a.cantidad}</td>
                  <td className="px-3 py-2 text-muted-foreground">{envios ? `${envios}` : "—"}</td>
                  <td className="px-3 py-2">
                    {a.id_cotizacion && a.cotizacion ? (
                      <Link href={`/cotizaciones/${a.id_cotizacion}`} className="font-mono text-hud-cyan hover:underline">
                        {a.cotizacion.codigo}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{a.usuario_nombre}</td>
                </tr>
              );
            })}
            {!filas.length && (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-muted-foreground">
                  {f.q ? "No hay asistencias con esa búsqueda." : "Todavía no hay asistencias."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
