import { ErrorLectura, leerConIA as leerConClaude, type BloqueEntrada, type ResultadoLectura } from "./lectura-ia.ts";
import { leerConGemini } from "./lectura-gemini.ts";

/**
 * Qué IA lee el pedido:
 * - Con GEMINI_API_KEY: primero Gemini (Google). Si falla y hay
 *   ANTHROPIC_API_KEY, prueba con Claude; si Claude también falla, se
 *   muestra el error de Gemini (con los dos en el detalle técnico).
 * - Sin GEMINI_API_KEY: Claude, como siempre.
 */
export async function leerPedidoConIA(bloques: BloqueEntrada[]): Promise<{ resultado: ResultadoLectura; modelo: string }> {
  if (!process.env.GEMINI_API_KEY) return leerConClaude(bloques);
  try {
    return await leerConGemini(bloques);
  } catch (eGemini) {
    if (!process.env.ANTHROPIC_API_KEY) throw eGemini;
    try {
      return await leerConClaude(bloques);
    } catch (eClaude) {
      const g = eGemini instanceof ErrorLectura ? eGemini : new ErrorLectura("Gemini no respondió, probá de nuevo.", String(eGemini));
      const c = eClaude instanceof ErrorLectura ? `${eClaude.message} ${eClaude.detalle ?? ""}` : String(eClaude);
      throw new ErrorLectura(g.message, `${g.detalle ?? ""} || respaldo Claude: ${c}`.slice(0, 2000));
    }
  }
}
