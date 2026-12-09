import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Link corto y público al PDF compartido por WhatsApp:
 * https://ventas.resortesnv.com.ar/c/COT-0001-k7Hq2pXa4m
 * Sin login (proxy.ts la deja pasar). Vence a los 30 días.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^COT-\d+-[A-Za-z0-9]{10}$/.test(token)) return aviso("El link no es válido.", 404);

  const admin = createAdminClient();
  if (!admin) return aviso("El servicio no está disponible. Probá más tarde.", 503);

  const { data } = await admin.schema("ventas").rpc("link_pdf", { p_token: token });
  const link = ((data ?? []) as { ruta: string; codigo: string; vencido: boolean }[])[0];
  if (!link) return aviso("El link no es válido.", 404);
  if (link.vencido) return aviso(`El link de la cotización ${link.codigo} venció. Pedinos que te la enviemos de nuevo.`, 410);

  const { data: archivo, error } = await admin.storage.from("cotizaciones-pdf").download(link.ruta);
  if (error || !archivo) return aviso("No se encontró el PDF. Pedinos que te la enviemos de nuevo.", 404);

  return new Response(await archivo.arrayBuffer(), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${link.codigo}-NV-Resortes.pdf"`,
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
