import Link from "next/link";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { mensajeError } from "@/lib/sesion";
import { Button } from "@/components/ui/button";
import { ParaDragon, type ArchivoDragon, type FilaDragon } from "./para-dragon";

/**
 * Para el Dragon: todo lo que hay que pasar al Dragon en un solo lugar
 * (pedidos recibidos Controlados y cotizaciones Aprobadas) y un solo
 * archivo por base con todo lo tildado.
 */
export default async function ParaDragonPage() {
  const supabase = await createClient();
  // Al abrir, se actualiza qué cotizaciones ya entraron al Dragon (Convertida).
  // Los pedidos recibidos los pasa a Ingresado el pg_cron cada 15 minutos.
  await supabase.schema("ventas").rpc("actualizar_estados");
  const [filas, archivos] = await Promise.all([
    supabase.schema("ventas").rpc("para_dragon"),
    supabase.schema("ventas").rpc("archivos_dragon_lista", { p_limite: 30 }),
  ]);
  const error = filas.error ?? archivos.error;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Para el Dragon</h1>
          <p className="text-sm text-muted-foreground">
            Pedidos recibidos controlados y cotizaciones aprobadas. Tildá los que están listos y bajá un solo archivo (NV
            y, si hace falta, PRUEBA): el Dragon arma un pedido por cada cliente y observación.
          </p>
        </div>
        <Button asChild variant="ghost">
          <Link href="/pedidos">
            <ArrowLeft className="size-4" /> Pedidos recibidos
          </Link>
        </Button>
      </div>
      {error ? (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {mensajeError(error)}
        </p>
      ) : (
        <ParaDragon filas={(filas.data ?? []) as FilaDragon[]} archivos={(archivos.data ?? []) as ArchivoDragon[]} />
      )}
    </div>
  );
}
