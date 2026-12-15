/**
 * Compartir un PDF por WhatsApp desde el navegador. Lo usan cotizaciones e
 * instructivos del Asistente.
 */

/** ¿Es un celular o tablet? (En la PC el menú de compartir de Windows no ofrece WhatsApp.) */
export function esCelular(): boolean {
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile) return true;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/** ¿Celular que comparte archivos? Se pregunta en el click. En la PC, siempre el link. */
export function comparteArchivos(): boolean {
  try {
    if (typeof navigator === "undefined" || typeof navigator.share !== "function" || !navigator.canShare) return false;
    if (!esCelular()) return false;
    const prueba = new File([new Uint8Array([37])], "prueba.pdf", { type: "application/pdf" });
    return navigator.canShare({ files: [prueba] });
  } catch {
    return false;
  }
}

export function base64ABytes(base64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
