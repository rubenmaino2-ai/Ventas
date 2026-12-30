/**
 * Texto que acepta la importación del Dragon: solo caracteres comunes
 * (ASCII). Con un "·" en la observación rechazaba el archivo entero, sin
 * avisar (probado el 30/12/2026: el mismo pedido con "-" entró).
 * "Peña · 3º…" → "Pena - 3o..."
 */
export function textoDragon(t: string): string {
  return t
    .replace(/[·•–—−]/g, "-")
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’´]/g, "'")
    .replace(/×/g, "x")
    .replace(/[Øø]/g, "D")
    .replace(/°/g, "o")
    .normalize("NFKD") // separa los acentos; "…" → "...", "º" → "o", "½" → "1⁄2"
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/⁄/g, "/")
    .replace(/[^\x20-\x7e]/g, " ");
}
