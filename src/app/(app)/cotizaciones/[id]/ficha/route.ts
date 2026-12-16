import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generarPdfFichas } from "@/lib/pdf/ficha-pdf";
import { fichasDeCotizacion, pieDe } from "@/lib/fichas";
import { leerDocumento } from "../../datos";

/**
 * Ficha de un renglón de la cotización (?orden=N). Si el renglón lleva la
 * ficha adjunta, sale la de la cotización (la congelada si ya se envió); si
 * no, la de hoy del catálogo (/fichas/vista/pdf).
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
  const orden = Number(request.nextUrl.searchParams.get("orden"));
  const r = doc.renglones.find((x) => x.orden === orden);
  if (!r) return new NextResponse("El renglón no existe.", { status: 404 });

  const [datos] = fichasDeCotizacion({ renglones: [r] });
  if (!datos) {
    if (!r.a_desarrollar && r.id_producto) {
      return NextResponse.redirect(new URL(`/fichas/vista/pdf?producto=${r.id_producto}`, request.url));
    }
    return new NextResponse("Este renglón no tiene ficha.", { status: 404 });
  }
  const pdf = await generarPdfFichas([datos], pieDe({ empresa_telefono: doc.empresa.telefono, empresa_web: doc.empresa.web }));
  const nombre = r.a_desarrollar ? `${doc.codigo}-${r.orden}-Ficha-NV-Resortes.pdf` : `Ficha-${r.codigo_nv}-NV-Resortes.pdf`;
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nombre}"`,
      "Cache-Control": "no-store",
    },
  });
}
