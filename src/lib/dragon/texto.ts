/**
 * Texto del archivo para el Dragon: solo caracteres comunes (ASCII), para
 * que la observación se lea bien y no cuente de más en el máximo de 50.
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
