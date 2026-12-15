import Link from "next/link";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { origenApp } from "@/lib/origen";
import { EJEMPLO } from "@/lib/resortes/calculo";
import { contactoDe, leerAsistencia, leerCatalogo, topesDe } from "@/lib/asistencias";
import { leerConfiguracion } from "../../cotizaciones/datos";
import { Asistente, type InicialAsistente } from "../asistente";

/**
 * Asistente de resortes: nueva asistencia, o ?editar=ID (si todavía no se
 * envió) / ?duplicar=ID (copia los datos en una nueva).
 */
export default async function NuevaAsistenciaPage({
  searchParams,
}: {
  searchParams: Promise<{ editar?: string; duplicar?: string }>;
}) {
  const { editar, duplicar } = await searchParams;
  const supabase = await createClient();
  const [{ config, error }, { cat, error: errCat }] = await Promise.all([leerConfiguracion(supabase), leerCatalogo(supabase)]);

  if (!config || errCat || !cat.length) {
    return (
      <p className="flex items-start gap-2 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        {error ?? errCat ?? "No se pudo cargar el catálogo de resortes. Recargá la página."}
      </p>
    );
  }

  let inicial: InicialAsistente = {
    id: null,
    codigo: null,
    valores: EJEMPLO,
    stock: null,
    elegida: null,
    cliente: null,
    cliente_nombre: "",
    contacto: "",
    contacto_telefono: "",
    contacto_email: "",
    es_prueba: false,
  };
  let titulo = "Asistente de resortes a gas";
  const desde = editar ?? duplicar;
  if (desde) {
    const { a, error: errA } = await leerAsistencia(supabase, desde);
    if (!a) {
      return (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          {errA ?? "La asistencia no existe."}
        </p>
      );
    }
    inicial = {
      id: editar ? a.id_asistencia : null,
      codigo: editar ? a.codigo : null,
      valores: { ...EJEMPLO, ...(a.entrada?.valores ?? {}) },
      stock: a.entrada?.stock ?? null,
      elegida: a.opcion,
      cliente: a.id_cliente ? { id: a.id_cliente, codigo: a.cliente_codigo ?? "", razon_social: a.cliente_nombre ?? "" } : null,
      cliente_nombre: a.cliente_nombre ?? "",
      contacto: a.contacto ?? "",
      contacto_telefono: a.contacto_telefono ?? "",
      contacto_email: a.contacto_email ?? "",
      es_prueba: editar ? a.es_prueba : false,
    };
    titulo = editar ? `Editar ${a.codigo}` : `Nueva asistencia (copia de ${a.codigo})`;
  }

  return (
    <div className="space-y-4">
      <div>
        <Link href="/asistente" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Asistente
        </Link>
        <h1 className="mt-1 text-2xl font-bold">{titulo}</h1>
        <p className="text-sm text-muted-foreground">
          Cargá los datos de la tapa y te dice qué resorte va, dónde se coloca y cómo explicárselo al cliente.
        </p>
      </div>
      <Asistente
        cat={cat}
        topes={topesDe(config)}
        contacto={contactoDe(config)}
        linkMedidas={`${await origenApp()}/c/medidas`}
        inicial={inicial}
      />
    </div>
  );
}
