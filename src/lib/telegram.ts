// Copia de src/lib/telegram.ts de Tareas Gerenciales (mismo bot).

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

/**
 * Envía un mensaje de Telegram vía la API del bot (sendMessage).
 *
 * Degradación en silencio, mismo patrón que enviarEmail() en
 * @/lib/email: si todavía no cargamos TELEGRAM_BOT_TOKEN, o el
 * colaborador no vinculó su Telegram (chatId null/vacío), no hace
 * nada y no rompe el flujo que la llama — el mail sigue saliendo
 * igual. El día que carguemos el token y la gente se vincule, esto
 * empieza a mandar solo, sin tocar más código.
 */
export async function enviarTelegram(
  chatId: string | null | undefined,
  texto: string
): Promise<{ enviado: boolean }> {
  if (!BOT_TOKEN) {
    console.warn(
      `[telegram] TELEGRAM_BOT_TOKEN no configurada; no se envió el aviso a chat_id=${chatId ?? "?"}.`
    );
    return { enviado: false };
  }

  if (!chatId) {
    // No es un error: el colaborador simplemente no vinculó Telegram.
    return { enviado: false };
  }

  try {
    const res = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: texto,
          parse_mode: "HTML",
        }),
      }
    );

    const data = await res.json().catch(() => null);

    if (!res.ok || !data?.ok) {
      console.error("[telegram] La API de Telegram devolvió un error:", data);
      return { enviado: false };
    }

    return { enviado: true };
  } catch (err) {
    console.error("[telegram] Error inesperado enviando el mensaje:", err);
    return { enviado: false };
  }
}
