import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generarPdfFichas } from "@/lib/pdf/ficha-pdf";
import { calcularDesarrollo } from "@/lib/ficha/calculo";
import { datosParaDibujo, leerDatosCatalogo, pieDe, topesFichaDe } from "@/lib/fichas";
import { leerConfiguracion } from "../../../cotizaciones/datos";

/**
 * PDF de una ficha SIN guardarla (mirar o descargar no la guarda).
 * - Código del catálogo: ?producto=ID[&descripcion=1]
 * - A desarrollar: ?largo=&carrera=&fuerza=&tc=&tv=[&dv=][&base=CÓDIGO]
 */
export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const q = request.nextUrl.searchParams;
  const { config } = await leerConfiguracion(supabase);
  let datos, motivo: string | null, nombre: string;

  const producto = q.get("producto");
  if (producto) {
    const fila = (await leerDatosCatalogo(supabase, [producto])).get(producto);
    if (!fila) return new NextResponse("El código no tiene ficha (solo resortes RG y GG activos).", { status: 404 });
    ({ datos, motivo } = datosParaDibujo(fila, { mostrarDescripcion: q.get("descripcion") === "1" }));
    nombre = `Ficha-${fila.codigo_nv}-NV-Resortes.pdf`;
  } else {
    const e = {
      largo: Number(q.get("largo")),
      carrera: Number(q.get("carrera")),
      fuerza: Number(q.get("fuerza")),
      tc: q.get("tc") ?? "",
      tv: q.get("tv") ?? "",
      dVastago: Number(q.get("dv")) || null,
    };
    const r = calcularDesarrollo(e, topesFichaDe(config));
    if (r.errores.length) return new NextResponse(r.errores.join(" "), { status: 422 });
    const base = q.get("base")?.trim();
    ({ datos, motivo } = datosParaDibujo(
      { ...e, carter: r.carter, dCuerpo: r.dCuerpo, dVastago: r.dVastago },
      { aDesarrollar: true, descripcion: base ? `Basado en ${base}` : "" }
    ));
    nombre = "Desarrollo-Ficha-NV-Resortes.pdf";
  }
  if (!datos) return new NextResponse(motivo ?? "La ficha no se puede armar.", { status: 422 });

  const pdf = await generarPdfFichas([datos], pieDe(config));
  const descargar = q.get("descargar") === "1";
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${nombre}"`,
      "Cache-Control": "no-store",
    },
  });
}
