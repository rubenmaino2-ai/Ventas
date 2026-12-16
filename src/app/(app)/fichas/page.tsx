import Link from "next/link";
import { CircleAlert, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { claveDiaAR } from "@/lib/fechas";
import { formatFechaISO, formatNumero } from "@/lib/formato";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Fila = {
  id_ficha: string;
  codigo: string;
  creado_en: string;
  a_desarrollar: boolean;
  codigo_nv: string | null;
  codigo_base: string | null;
  datos: { largo?: number; carrera?: number; fuerza?: number } | null;
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string | null;
  contacto: string | null;
  usuario_nombre: string;
  es_prueba: boolean;
  id_cotizacion: string | null;
  cotizacion: { codigo: string } | null;
  envios: { count: number }[];
};

/** Lista de fichas (FIC-0001…), con búsqueda por número, cliente y código. */
export default async function FichasPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const f = await searchParams;
  const supabase = await createClient();
  let consulta = supabase
    .schema("ventas")
    .from("fichas")
    .select(
      "id_ficha, codigo, creado_en, a_desarrollar, codigo_nv, codigo_base, datos, id_cliente, cliente_codigo, cliente_nombre, contacto, usuario_nombre, es_prueba, id_cotizacion, cotizacion:cotizaciones!fichas_id_cotizacion_fkey(codigo), envios:ficha_envios(count)"
    )
    .eq("activo", true)
    .order("numero", { ascending: false })
    .limit(300);
  const q = f.q?.trim().replace(/[,()%]/g, " ");
  if (q) {
    const numero = q.match(/^(?:fic-?)?0*(\d+)$/i)?.[1];
    const condiciones = [
      `cliente_nombre.ilike.%${q}%`,
      `cliente_codigo.ilike.${q}%`,
      `contacto.ilike.%${q}%`,
      `codigo_nv.ilike.%${q}%`,
      `codigo_base.ilike.%${q}%`,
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
          <h1 className="text-2xl font-bold">Fichas</h1>
          <p className="text-sm text-muted-foreground">
            Dibujo del resorte con sus medidas, fuerza y terminales: de un código del catálogo o de uno a desarrollar.
          </p>
        </div>
        <Button asChild>
          <Link href="/fichas/nueva">
            <Plus className="size-4" />
            Ficha nueva
          </Link>
        </Button>
      </div>

      <form className="grid gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <div className="space-y-1">
          <Label htmlFor="q" className="text-xs text-muted-foreground">
            Número, cliente o código
          </Label>
          <Input id="q" name="q" defaultValue={f.q ?? ""} placeholder="Ej. FIC-0012, Sispare o 20017" />
        </div>
        <div className="flex gap-2">
          <Button type="submit" variant="secondary">
            Buscar
          </Button>
          {f.q && (
            <Button asChild variant="ghost">
              <Link href="/fichas">Limpiar</Link>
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
        <table className="w-full min-w-[860px] text-sm">
          <thead className="sticky top-0 z-10 bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="sticky left-0 bg-hud-panel-alt px-3 py-2">Número</th>
              <th className="px-3 py-2">Fecha</th>
              <th className="px-3 py-2">Para</th>
              <th className="px-3 py-2">Resorte</th>
              <th className="px-3 py-2">Medidas</th>
              <th className="px-3 py-2">Envíos</th>
              <th className="px-3 py-2">Cotización</th>
              <th className="px-3 py-2">Preparó</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((a) => {
              const envios = a.envios?.[0]?.count ?? 0;
              const d = a.datos ?? {};
              return (
                <tr key={a.id_ficha} className="border-t border-hud-line/60 hover:bg-white/5">
                  <td className="sticky left-0 bg-hud-panel px-3 py-1.5">
                    <Link href={`/fichas/${a.id_ficha}`} className="font-mono font-bold text-hud-cyan hover:underline">
                      {a.codigo}
                    </Link>
                    {a.es_prueba && (
                      <span className="ml-2 rounded bg-hud-warn/15 px-1.5 text-[10px] font-bold text-hud-warn">PRUEBA</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 tabular-nums">{formatFechaISO(claveDiaAR(a.creado_en))}</td>
                  <td className="px-3 py-1.5">
                    {a.id_cliente ? (
                      <Link href={`/clientes/${a.id_cliente}`} className="hover:underline">
                        <span className="font-mono text-xs text-muted-foreground">{a.cliente_codigo}</span> {a.cliente_nombre}
                      </Link>
                    ) : (
                      <span>{a.cliente_nombre || a.contacto || <span className="text-muted-foreground">—</span>}</span>
                    )}
                    {a.contacto && (a.id_cliente || a.cliente_nombre) && (
                      <span className="block text-xs text-muted-foreground">{a.contacto}</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5">
                    {a.a_desarrollar ? (
                      <span className="text-hud-warn">
                        A desarrollar{a.codigo_base ? <span className="text-muted-foreground"> · base {a.codigo_base}</span> : null}
                      </span>
                    ) : (
                      <span className="font-mono">NV {a.codigo_nv}</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-xs tabular-nums text-muted-foreground">
                    {formatNumero(d.largo)} / {formatNumero(d.carrera)} mm · {formatNumero(d.fuerza)} N
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">{envios ? `${envios}` : "—"}</td>
                  <td className="px-3 py-1.5">
                    {a.id_cotizacion && a.cotizacion ? (
                      <Link href={`/cotizaciones/${a.id_cotizacion}`} className="font-mono text-hud-cyan hover:underline">
                        {a.cotizacion.codigo}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">{a.usuario_nombre}</td>
                </tr>
              );
            })}
            {!filas.length && (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-muted-foreground">
                  {f.q ? "No hay fichas con esa búsqueda." : "Todavía no hay fichas."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
