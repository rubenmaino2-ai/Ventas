import { ErrorLectura, ESQUEMA_LECTURA, INSTRUCCIONES, normalizarLectura, type BloqueEntrada, type ResultadoLectura } from "./lectura-ia.ts";

/**
 * Lectura del pedido con Gemini (Google), por la API REST, siempre desde el
 * servidor. Mismas instrucciones, mismo esquema y misma regla de oro que la
 * lectura con Claude (lectura-ia.ts): la IA solo extrae, decide la base.
 *
 * Variables de entorno (Vercel):
 * - GEMINI_API_KEY: la saca Ruben en aistudio.google.com. Nunca en el
 *   código ni en logs (va en un encabezado, no en la URL).
 * - GEMINI_MODEL: por defecto gemini-flash-latest.
 *
 * Ojo: en el plan gratis de Google, lo que se manda puede usarse para
 * mejorar sus productos (decisión de Ruben: probar igual).
 */

const MODELO_POR_DEFECTO = "gemini-flash-latest";
const URL_API = "https://generativelanguage.googleapis.com/v1beta/models";
const ESPERA_MS = 90_000; // con un reintento y el respaldo de Claude entra en los 300 s de Vercel

export function modeloGemini(): string {
  return process.env.GEMINI_MODEL?.trim() || MODELO_POR_DEFECTO;
}

type ParteGemini = { text: string } | { inlineData: { mimeType: string; data: string } };

/** Los bloques que arma material.ts (formato Claude) → partes de Gemini. */
export function partesGemini(bloques: BloqueEntrada[]): ParteGemini[] {
  const partes: ParteGemini[] = [];
  for (const b of bloques) {
    if (b.type === "text") partes.push({ text: b.text });
    else if ((b.type === "document" || b.type === "image") && b.source.type === "base64") {
      partes.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } });
    }
  }
  return partes;
}

type RespuestaGemini = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  modelVersion?: string;
  error?: { code?: number; message?: string; status?: string };
};

class ErrorHttp extends Error {
  estado: number;
  constructor(estado: number, mensaje: string) {
    super(mensaje);
    this.estado = estado;
  }
}

async function pedir(modelo: string, cuerpo: unknown): Promise<RespuestaGemini> {
  const r = await fetch(`${URL_API}/${encodeURIComponent(modelo)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(ESPERA_MS),
  });
  const json = (await r.json().catch(() => ({}))) as RespuestaGemini;
  if (!r.ok) throw new ErrorHttp(r.status, `${json.error?.status ?? ""} ${json.error?.message ?? r.statusText}`.trim());
  return json;
}

/** Mensaje para una persona según el error de Google (el técnico va aparte). */
function errorDeGemini(e: unknown): ErrorLectura {
  if (e instanceof ErrorHttp) {
    const detalle = `Gemini ${e.estado}: ${e.message}`.slice(0, 2000);
    if (/API key|API_KEY|PERMISSION_DENIED|UNAUTHENTICATED/i.test(e.message) || e.estado === 401 || e.estado === 403)
      return new ErrorLectura("La clave de Gemini no es válida: revisá GEMINI_API_KEY en Vercel.", detalle);
    if (e.estado === 404) return new ErrorLectura("El modelo de Gemini configurado no existe: revisá GEMINI_MODEL en Vercel.", detalle);
    if (e.estado === 429)
      return new ErrorLectura("Se pasó el límite gratis de Gemini (por minuto o por día). Probá de nuevo en un rato o cargá los renglones a mano.", detalle);
    if (e.estado >= 500) return new ErrorLectura("Gemini no respondió (está saturado), probá de nuevo en un rato.", detalle);
    if (e.estado === 413 || /too large|exceeds/i.test(e.message))
      return new ErrorLectura("Los archivos son demasiado grandes para leerlos juntos. Probá con menos o más livianos.", detalle);
    return new ErrorLectura("Gemini rechazó la lectura por un error del sistema (quedó anotado). Probá de nuevo o cargá los renglones a mano.", detalle);
  }
  const detalle = e instanceof Error ? `Gemini ${e.name}: ${e.message}`.slice(0, 2000) : String(e).slice(0, 2000);
  return new ErrorLectura("Gemini no respondió, probá de nuevo.", detalle);
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function leerConGemini(bloques: BloqueEntrada[]): Promise<{ resultado: ResultadoLectura; modelo: string }> {
  if (!process.env.GEMINI_API_KEY) throw new ErrorLectura("Falta configurar la clave de Gemini (GEMINI_API_KEY en Vercel).", "GEMINI_API_KEY vacía");
  const modelo = modeloGemini();
  const contenido = [
    {
      role: "user",
      parts: [
        { text: "<material_del_cliente>" },
        ...partesGemini(bloques),
        { text: "</material_del_cliente>\nExtraé el pedido según el esquema." },
      ],
    },
  ];
  // 1º con el esquema como salida estructurada; si Google no acepta el esquema
  // (400), 2º con el esquema dentro de las instrucciones y salida JSON libre:
  // normalizarLectura deja igual todo en el formato de siempre.
  const conEsquema = {
    systemInstruction: { parts: [{ text: INSTRUCCIONES }] },
    contents: contenido,
    generationConfig: { responseMimeType: "application/json", responseJsonSchema: ESQUEMA_LECTURA, maxOutputTokens: 16000 },
  };
  const sinEsquema = {
    systemInstruction: {
      parts: [{ text: `${INSTRUCCIONES}\n\nRespondé SOLO con un objeto JSON que cumpla este esquema:\n${JSON.stringify(ESQUEMA_LECTURA)}` }],
    },
    contents: contenido,
    generationConfig: { responseMimeType: "application/json", maxOutputTokens: 16000 },
  };

  let respuesta: RespuestaGemini | null = null;
  let cuerpo: unknown = conEsquema;
  for (let intento = 1; intento <= 3 && !respuesta; intento++) {
    try {
      respuesta = await pedir(modelo, cuerpo);
    } catch (e) {
      if (e instanceof ErrorHttp && e.estado === 400 && cuerpo === conEsquema && /schema/i.test(e.message)) {
        console.error("[pedidos] Gemini no aceptó el esquema, va sin esquema:", e.message.slice(0, 300));
        cuerpo = sinEsquema;
        continue;
      }
      const reintentable = e instanceof ErrorHttp ? e.estado === 429 || e.estado >= 500 : !(e instanceof ErrorLectura);
      if (reintentable && intento < 2) {
        await espera(intento * 8000);
        continue;
      }
      const err = errorDeGemini(e);
      console.error("[pedidos] lectura Gemini:", err.detalle);
      throw err;
    }
  }
  if (!respuesta) throw new ErrorLectura("Gemini no respondió, probá de nuevo.", "Gemini sin respuesta");

  if (respuesta.promptFeedback?.blockReason) {
    throw new ErrorLectura("Gemini no quiso leer este material. Cargá los renglones a mano.", `blockReason ${respuesta.promptFeedback.blockReason}`);
  }
  const cand = respuesta.candidates?.[0];
  if (cand?.finishReason === "MAX_TOKENS") {
    throw new ErrorLectura("El pedido es demasiado largo para leerlo de una vez. Cargá los renglones a mano o dividilo.", "finishReason MAX_TOKENS");
  }
  const texto = (cand?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim()
    .replace(/^```(?:json)?\s*|\s*```$/g, "");
  let salida: unknown;
  try {
    salida = JSON.parse(texto);
  } catch {
    throw new ErrorLectura("Gemini no devolvió un resultado válido. Probá de nuevo.", `JSON inválido (finishReason ${cand?.finishReason ?? "?"}): ${texto.slice(0, 300)}`);
  }
  return { resultado: normalizarLectura(salida), modelo: respuesta.modelVersion ?? modelo };
}
