import { claveDiaAR } from "@/lib/fechas";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generarPdfInstructivo, nombreArchivoInstructivo } from "@/lib/pdf/instructivo-pdf";
import { empresaPdf, leerAsistencia, paraQuien } from "@/lib/asistencias";
import { leerConfiguracion } from "../../../cotizaciones/datos";

/**
 * Instructivo de una asistencia. Sale SIEMPRE de lo guardado (datos y opción
 * elegida). /asistente/[id]/pdf lo abre; con ?descargar=1 lo baja como
 * AST-0001-Instructivo-NV-Resortes.pdf.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const { a, error } = await leerAsistencia(supabase, id);
  if (!a) return new NextResponse(error ?? "La asistencia no existe.", { status: 404 });
  const { config } = await leerConfiguracion(supabase);

  const pdf = await generarPdfInstructivo(
    { codigo: a.codigo, fecha: claveDiaAR(a.creado_en), para: paraQuien(a), datos: a.datos, opcion: a.opcion },
    empresaPdf(config)
  );
  const descargar = request.nextUrl.searchParams.get("descargar") === "1";
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${nombreArchivoInstructivo(a.codigo)}"`,
      "Cache-Control": "no-store",
    },
  });
}
