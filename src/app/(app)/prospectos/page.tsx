import Link from "next/link";
import { CircleAlert, FilePlus2 } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { etiquetaCondicion, type CondicionIva } from "@/lib/cotizaciones";
import { formatFechaISO, formatPesos } from "@/lib/formato";
import { formatFechaHora } from "@/lib/fechas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EstadoBadge } from "../cotizaciones/estado-badge";
import type { Prospecto } from "../cotizaciones/prospecto-form";
import { EditarProspecto } from "./editar";

type Fila = Prospecto & {
  creado_en: string;
  convertido_en: string | null;
  cotizaciones: {
    id_cotizacion: string;
    codigo: string;
    estado: string;
    fecha: string;
    total: number;
    es_prueba: boolean;
  }[];
};

/**
 * Prospectos (ventas.prospectos): personas o empresas que todavía no son
 * clientes del Dragon, con sus cotizaciones y en qué estado están, para el
 * seguimiento. Los convertidos (ya vinculados a un cliente) van al final.
 */
export default async function ProspectosPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("prospectos_lista", { p_texto: q?.trim() || null });
  const filas = (data ?? []) as Fila[];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Prospectos</h1>
          <p className="text-sm text-muted-foreground">
            Todavía no son clientes del Dragon. Se les cotiza igual; si aprueban, se dan de alta en el Dragon y se vinculan.
          </p>
        </div>
        <EditarProspecto />
      </div>
      <form className="flex gap-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
        <Input name="q" defaultValue={q ?? ""} placeholder="Nombre o contacto…" className="max-w-md" />
        <Button type="submit" variant="secondary">
          Buscar
        </Button>
        {q && (
          <Button asChild variant="ghost">
            <Link href="/prospectos">Limpiar</Link>
          </Button>
        )}
      </form>
      {error && (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {mensajeError(error)}
        </p>
      )}
      <div className="overflow-x-auto rounded-md border border-hud-line">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="px-3 py-2">Prospecto</th>
              <th className="px-3 py-2">Contacto</th>
              <th className="px-3 py-2">Situación fiscal</th>
              <th className="px-3 py-2">Cotizaciones</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {filas.map((p) => (
              <tr key={p.id_prospecto} className="border-t border-hud-line/60 align-top hover:bg-white/5">
                <td className="px-3 py-2">
                  <p className="font-semibold">{p.nombre}</p>
                  {p.cuit && <p className="text-xs text-muted-foreground">CUIT {p.cuit}</p>}
                  {p.observaciones && <p className="max-w-[260px] text-xs text-muted-foreground">{p.observaciones}</p>}
                  <p className="text-[11px] text-muted-foreground">Desde {formatFechaHora(p.creado_en)}</p>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {p.contacto && <p className="text-foreground">{p.contacto}</p>}
                  {p.telefono && <p>{p.telefono}</p>}
                  {p.email && <p>{p.email}</p>}
                  {!p.contacto && !p.telefono && !p.email && "—"}
                </td>
                <td className="px-3 py-2">{etiquetaCondicion(p.condicion_iva as CondicionIva)}</td>
                <td className="px-3 py-2">
                  {p.cotizaciones.length === 0 && <span className="text-muted-foreground">—</span>}
                  <ul className="space-y-1">
                    {p.cotizaciones.map((c) => (
                      <li key={c.id_cotizacion} className="flex flex-wrap items-center gap-2">
                        <Link href={`/cotizaciones/${c.id_cotizacion}`} className="font-mono font-bold text-hud-cyan hover:underline">
                          {c.codigo}
                        </Link>
                        <EstadoBadge estado={c.estado} />
                        <span className="tabular-nums text-muted-foreground">
                          {formatFechaISO(c.fecha)} · {formatPesos(Number(c.total))}
                        </span>
                        {c.es_prueba && (
                          <span className="rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PRUEBA</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="px-3 py-2">
                  {p.id_cliente_convertido ? (
                    <Link href={`/clientes/${p.id_cliente_convertido}`} className="text-hud-ok hover:underline">
                      Convertido en cliente {p.cliente_convertido_codigo}
                      {p.cliente_convertido_nombre && (
                        <span className="block text-xs text-muted-foreground">{p.cliente_convertido_nombre}</span>
                      )}
                    </Link>
                  ) : (
                    <span className="rounded bg-hud-warn/15 px-1.5 py-0.5 text-[11px] font-bold text-hud-warn">PROSPECTO</span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-col items-end gap-1">
                    {!p.id_cliente_convertido && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/cotizaciones/nueva?prospecto=${p.id_prospecto}`}>
                          <FilePlus2 className="size-3.5" /> Cotizar
                        </Link>
                      </Button>
                    )}
                    {!p.id_cliente_convertido && <EditarProspecto prospecto={p} />}
                  </div>
                </td>
              </tr>
            ))}
            {!filas.length && (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">
                  {q ? "No hay prospectos con ese nombre." : "Todavía no hay prospectos. Se cargan al cotizar o con “Nuevo prospecto”."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
