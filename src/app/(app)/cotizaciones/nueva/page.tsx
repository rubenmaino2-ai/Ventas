import Link from "next/link";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { claveDiaActual } from "@/lib/fechas";
import { formatNumero, sumarDias } from "@/lib/formato";
import { leerConfiguracion, textosPrecios } from "../datos";
import { CotizacionForm, type EstadoForm } from "../cotizacion-form";

/** Cotización nueva: todas las condiciones salen de ventas.configuracion. */
export default async function NuevaCotizacionPage() {
  const supabase = await createClient();
  const { config, error } = await leerConfiguracion(supabase);

  if (!config) {
    return (
      <p className="flex items-start gap-2 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        {error ?? "Falta la configuración de Ventas."}
      </p>
    );
  }

  const hoy = claveDiaActual();
  const inicial: EstadoForm = {
    cliente: null,
    condicion_iva: "responsable_inscripto",
    atencion: "",
    contacto_email: "",
    contacto_telefono: "",
    fecha: hoy,
    validez_dias: String(config.validez_dias),
    plazo_entrega_dias: String(config.plazo_entrega_dias),
    fecha_entrega: sumarDias(hoy, config.plazo_entrega_dias),
    forma_pago: config.forma_pago,
    texto_precios: config.texto_precios,
    observaciones: "",
    descuento_pct: "0",
    iva_pct: formatNumero(config.iva_pct),
    es_prueba: false,
    renglones: [],
  };

  return (
    <div className="space-y-4">
      <div>
        <Link href="/cotizaciones" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Cotizaciones
        </Link>
        <h1 className="mt-1 text-2xl font-bold">Nueva cotización</h1>
        <p className="text-sm text-muted-foreground">El número COT-xxxx se asigna al crearla.</p>
      </div>
      <CotizacionForm inicial={inicial} textos={textosPrecios(config)} />
    </div>
  );
}
