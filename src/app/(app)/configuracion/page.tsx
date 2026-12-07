import { CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { obtenerSesion } from "@/lib/sesion";
import { formatFechaHora } from "@/lib/fechas";
import { leerConfiguracion } from "../cotizaciones/datos";
import { ConfiguracionForm } from "./form";

export default async function ConfiguracionPage() {
  const [sesion, supabase] = await Promise.all([obtenerSesion(), createClient()]);
  const { config, error } = await leerConfiguracion(supabase);

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Configuración</h1>
        <p className="text-sm text-muted-foreground">
          Valores con los que arranca cada cotización nueva y datos que salen en el PDF. Las cotizaciones ya
          creadas no cambian.
          {config && ` Última modificación: ${formatFechaHora(config.actualizado_en)}.`}
        </p>
      </div>
      {config ? (
        <ConfiguracionForm config={config} puedeEditar={sesion?.puedeEditar ?? false} />
      ) : (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {error ?? "No se encontró la configuración de Ventas."}
        </p>
      )}
    </div>
  );
}
