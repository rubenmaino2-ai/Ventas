/**
 * Tarjeta de vista previa para los links públicos (/c/…). Cuando WhatsApp
 * (u otro lector de vistas previas) pide el link, se le devuelve una página
 * mínima con el logo NV sobre fondo negro, título y descripción. Las
 * personas reciben el PDF de siempre.
 */

/** ¿Lo pide el lector de vistas previas (WhatsApp, Facebook, Telegram…)? */
export function esLectorVistaPrevia(userAgent: string | null): boolean {
  return /WhatsApp|facebookexternalhit|Facebot|TelegramBot|Twitterbot|Slackbot|LinkedInBot|Discordbot|SkypeUriPreview/i.test(
    userAgent ?? ""
  );
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function paginaVistaPrevia({ titulo, descripcion, url }: { titulo: string; descripcion: string; url: string }): Response {
  const origen = new URL(url).origin;
  const imagen = `${origen}/og-nv.png`;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descripcion)}">
<meta name="robots" content="noindex">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Resortes NV">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descripcion)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(imagen)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="600">
<meta property="og:image:height" content="600">
<meta property="og:image:alt" content="NV Resortes">
<meta name="twitter:card" content="summary">
</head><body style="margin:0;background:#000;color:#fff;font-family:Arial,sans-serif">
<p style="padding:24px">${esc(titulo)} · ${esc(descripcion)}</p></body></html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300", "X-Robots-Tag": "noindex" },
  });
}
