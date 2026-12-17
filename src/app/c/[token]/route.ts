import { createAdminClient } from "@/lib/supabase/admin";
import { esLectorVistaPrevia, paginaVistaPrevia } from "@/lib/vista-previa";

/**
 * Link corto y público al PDF compartido por WhatsApp:
 * https://ventas.resortesnv.com.ar/c/COT-0001-k7Hq2pXa4m (cotización) o
 * /c/AST-0001-k7Hq2pXa4m (instructivo del Asistente) o /c/FIC-0001-k7Hq2pXa4m
 * (ficha de producto).
 * Sin login (proxy.ts la deja pasar). Vence a los 30 días.
 * Al lector de vistas previas de WhatsApp le devuelve la tarjeta (sin cliente
 * ni total); a las personas, el PDF.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const m = token.match(/^(COT|AST|FIC)-\d+(?:-R\d+)?-[A-Za-z0-9]{10}$/);
  if (!m) return aviso("El link no es válido.", 404);
  const instructivo = m[1] === "AST";
  const ficha = m[1] === "FIC";
  const que = instructivo ? "del instructivo" : ficha ? "de la ficha" : "de la cotización";
  const lo = instructivo ? "lo" : "la";

  const admin = createAdminClient();
  // Ficha: la tarjeta y el archivo llevan el código del resorte (20017) o el FIC si es a desarrollar.
  const datosFicha = ficha && admin
    ? (((await admin.schema("ventas").rpc("link_pdf_ficha", { p_token: token })).data ?? []) as { codigo_nv: string | null; a_desarrollar: boolean }[])[0]
    : undefined;

  if (esLectorVistaPrevia(request.headers.get("user-agent"))) {
    const codigo = token.replace(/-[A-Za-z0-9]{10}$/, "");
    return paginaVistaPrevia(
      instructivo
        ? { titulo: "Cómo colocar tu resorte a gas", descripcion: "Instructivo con tus medidas · Resortes NV", url: request.url }
        : ficha
          ? {
              titulo: datosFicha && !datosFicha.a_desarrollar && datosFicha.codigo_nv ? `Ficha ${datosFicha.codigo_nv}` : "Ficha del resorte a gas",
              descripcion: "Medidas y terminales · Resortes NV",
              url: request.url,
            }
          : { titulo: `Cotización ${codigo}`, descripcion: "Resortes NV · Resortes a gas", url: request.url }
    );
  }

  if (!admin) return aviso("El servicio no está disponible. Probá más tarde.", 503);

  const { data } = await admin.schema("ventas").rpc("link_pdf", { p_token: token });
  const link = ((data ?? []) as { ruta: string; codigo: string; vencido: boolean }[])[0];
  if (!link) return aviso("El link no es válido.", 404);
  if (link.vencido) {
    return aviso(
      instructivo
        ? `El link del instructivo ${link.codigo} venció. Pedinos que te lo enviemos de nuevo.`
        : ficha
          ? "El link de la ficha venció. Pedinos que te la enviemos de nuevo."
          : `El link de la cotización ${link.codigo} venció. Pedinos que te la enviemos de nuevo.`,
      410
    );
  }

  const { data: archivo, error } = await admin.storage.from("cotizaciones-pdf").download(link.ruta);
  if (error || !archivo) {
    return aviso(`No se encontró el PDF ${que}. Pedinos que te ${lo} enviemos de nuevo.`, 404);
  }

  const nombre = instructivo
    ? `${link.codigo}-Instructivo-NV-Resortes.pdf`
    : ficha
      ? datosFicha && !datosFicha.a_desarrollar && datosFicha.codigo_nv
        ? `Ficha-${datosFicha.codigo_nv}-NV-Resortes.pdf`
        : `${link.codigo}-Ficha-NV-Resortes.pdf`
      : `${link.codigo}-NV-Resortes.pdf`;
  return new Response(await archivo.arrayBuffer(), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${nombre}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function aviso(texto: string, status: number) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>NV Resortes</title></head>
<body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;color:#1a1a1a">
<div style="height:4px;background:#92C842;margin-bottom:24px"></div>
<p style="font-size:16px;line-height:1.5">${texto.replace(/[<>&]/g, "")}</p>
<p style="font-size:13px;color:#6b7280">NV Resortes · resortesnv.com.ar</p></body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" } });
}
