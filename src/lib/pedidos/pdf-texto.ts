import { extractText, getDocumentProxy } from "unpdf";

/**
 * Texto de un PDF (gratis, en el servidor). Un PDF hecho por un sistema
 * trae el texto adentro; uno escaneado es una imagen y devuelve null.
 */
export async function textoDePdf(datos: Uint8Array): Promise<string | null> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(datos)); // copia: pdf.js se queda con el buffer
    const { text } = await extractText(pdf, { mergePages: true });
    const limpio = (Array.isArray(text) ? text.join("\n") : text).trim();
    // Menos de 20 letras: es un escaneo (a lo sumo un sello o un número de página).
    return limpio.replace(/[^A-Za-zÁÉÍÓÚáéíóúÑñ]/g, "").length >= 20 ? limpio : null;
  } catch {
    return null;
  }
}
