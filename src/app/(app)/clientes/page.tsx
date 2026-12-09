import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { formatFechaISO } from "@/lib/formato";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Fila = {
  id_cliente: string;
  codigo: string;
  razon_social: string;
  ciudad: string | null;
  cotizaciones: number;
  ultima: string | null;
};

/** Ficha comercial: sin búsqueda, los clientes con cotizaciones (la última primero). */
export default async function ClientesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase
    .schema("ventas")
    .rpc("clientes_comerciales", { p_texto: q?.trim() ?? "", p_limite: 100 });
  const filas = (data ?? []) as Fila[];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Clientes</h1>
        <p className="text-sm text-muted-foreground">
          Ficha comercial: cotizaciones, pedidos y último precio cotizado por código.
        </p>
      </div>
      <form className="flex gap-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
        <Input name="q" defaultValue={q ?? ""} placeholder="Código del Dragon o razón social…" className="max-w-md" />
        <Button type="submit" variant="secondary">
          Buscar
        </Button>
        {q && (
          <Button asChild variant="ghost">
            <Link href="/clientes">Limpiar</Link>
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
        <table className="w-full min-w-[640px] text-sm">
          <thead className="sticky top-0 bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="px-3 py-2">Código</th>
              <th className="px-3 py-2">Razón social</th>
              <th className="px-3 py-2">Ciudad</th>
              <th className="px-3 py-2 text-right">Cotizaciones</th>
              <th className="px-3 py-2">Última</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((c) => (
              <tr key={c.id_cliente} className="border-t border-hud-line/60 hover:bg-white/5">
                <td className="px-3 py-2 font-mono text-hud-cyan">
                  <Link href={`/clientes/${c.id_cliente}`} className="hover:underline">
                    {c.codigo}
                  </Link>
                </td>
                <td className="px-3 py-2">
                  <Link href={`/clientes/${c.id_cliente}`} className="hover:underline">
                    {c.razon_social}
                  </Link>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{c.ciudad ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{c.cotizaciones}</td>
                <td className="px-3 py-2 tabular-nums">{c.ultima ? formatFechaISO(c.ultima) : "—"}</td>
              </tr>
            ))}
            {!filas.length && (
              <tr>
                <td colSpan={5} className="px-3 py-10 text-center text-muted-foreground">
                  {q ? "No hay clientes con esa búsqueda." : "Todavía no hay clientes con cotizaciones."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
