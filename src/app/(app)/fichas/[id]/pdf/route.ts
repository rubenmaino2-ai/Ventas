import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generarPdfFichas } from "@/lib/pdf/ficha-pdf";
import { dibujoDeFicha, leerFicha, nombreArchivoFicha, pieDe } from "@/lib/fichas";
import { leerConfiguracion } from "../../../cotizaciones/datos";

/**
 * PDF de una ficha guardada. Sale SIEMPRE de la copia guardada, aunque
 * después cambie el catálogo. ?descargar=1 la baja con su nombre.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const { f, error } = await leerFicha(supabase, id);
  if (!f) return new NextResponse(error ?? "La ficha no existe.", { status: 404 });
  const { datos, motivo } = dibujoDeFicha(f);
  if (!datos) return new NextResponse(motivo ?? "La ficha no se puede armar.", { status: 422 });
  const { config } = await leerConfiguracion(supabase);
  const pdf = await generarPdfFichas([datos], pieDe(config), `${f.a_desarrollar ? f.codigo : `Ficha ${f.codigo_nv}`} · NV Resortes`);
  const descargar = request.nextUrl.searchParams.get("descargar") === "1";
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${nombreArchivoFicha(f)}"`,
      "Cache-Control": "no-store",
    },
  });
}
