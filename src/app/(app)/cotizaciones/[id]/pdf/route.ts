import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generarPdfCotizacion, nombreArchivoPdf } from "@/lib/pdf/cotizacion-pdf";
import { leerDocumento } from "../../datos";

/**
 * PDF de la cotización. /cotizaciones/[id]/pdf lo abre en el navegador;
 * con ?descargar=1 lo baja como COT-xxxx.pdf. Sale de ventas.documento():
 * la copia congelada si ya se envió, o el borrador actual.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const { doc, error } = await leerDocumento(supabase, id);
  if (!doc) return new NextResponse(error ?? "La cotización no existe.", { status: 404 });

  const pdf = await generarPdfCotizacion(doc);
  const descargar = request.nextUrl.searchParams.get("descargar") === "1";
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${nombreArchivoPdf(doc)}"`,
      "Cache-Control": "no-store",
    },
  });
}
