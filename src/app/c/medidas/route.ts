import { createAdminClient } from "@/lib/supabase/admin";
import { empresaPdf } from "@/lib/asistencias";
import { generarPdfMedidas, NOMBRE_PDF_MEDIDAS } from "@/lib/pdf/medidas-pdf";
import { esLectorVistaPrevia, paginaVistaPrevia } from "@/lib/vista-previa";

/**
 * Hoja de medidas para el cliente ("Cómo medir tu tapa"): link público fijo
 * que no vence, https://ventas.resortesnv.com.ar/c/medidas
 * (?descargar=1 la baja). Sin login. Los datos de contacto del pie salen de
 * Configuración.
 */
export async function GET(request: Request) {
  if (esLectorVistaPrevia(request.headers.get("user-agent"))) {
    return paginaVistaPrevia({ titulo: "Cómo medir tu tapa", descripcion: "Hoja con dibujos · Resortes NV", url: request.url });
  }

  let config = null;
  const admin = createAdminClient();
  if (admin) {
    const empresa = process.env.DRAGONFISH_EMPRESA_ID;
    let consulta = admin
      .schema("ventas")
      .from("configuracion")
      .select("empresa_direccion, empresa_ciudad, empresa_telefono, empresa_whatsapp, empresa_email, empresa_web")
      .limit(2);
    if (empresa) consulta = consulta.eq("id_empresa", empresa);
    const { data } = await consulta;
    if (data?.length === 1) config = data[0];
  }

  const pdf = await generarPdfMedidas(empresaPdf(config));
  const descargar = new URL(request.url).searchParams.get("descargar") === "1";
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${descargar ? "attachment" : "inline"}; filename="${NOMBRE_PDF_MEDIDAS}"`,
      "Cache-Control": "public, max-age=3600",
      "X-Robots-Tag": "noindex",
    },
  });
}
