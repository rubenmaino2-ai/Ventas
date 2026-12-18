import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BUCKET_PEDIDOS,
  abrirZip,
  extension,
  leerPlanilla,
  mimeDe,
  nombreSeguro,
  planillaParaIA,
  textoDe,
  tipoDeArchivo,
  type TipoArchivo,
} from "./archivos";
import { chatParaIA, esChatWhatsapp, leerChatWhatsapp, pareceTelefono, type ChatLeido } from "./chat-whatsapp";
import type { BloqueEntrada } from "./lectura-ia";
import type { Motivo, Pistas } from "./tipos";

/**
 * Lo que hace el servidor con los archivos de un pedido recibido, antes y
 * durante la lectura con IA. Solo servidor (usa el cliente service_role).
 */

export type ArchivoSubido = { storage_path: string; nombre: string; mime: string | null; tamano: number | null };
export type ArchivoRegistro = ArchivoSubido & { tipo: TipoArchivo; de_zip: boolean };

/** Lo que más pesa un chat que se manda a la IA (se queda con lo más reciente). */
const MAX_CHAT = 120_000;
const MAX_TEXTO = 80_000;

async function bajar(admin: SupabaseClient | null, path: string): Promise<Uint8Array> {
  if (!admin) throw new Error("Falta SUPABASE_SERVICE_ROLE_KEY.");
  const { data, error } = await admin.storage.from(BUCKET_PEDIDOS).download(path);
  if (error || !data) throw new Error(`No se pudo leer el archivo guardado (${path.split("/").pop()}).`);
  return new Uint8Array(await data.arrayBuffer());
}

/**
 * Al cargar: abre los .zip (chat exportado) y guarda su contenido suelto,
 * marca los .txt que son chats, arma los avisos y las pistas del cliente
 * (remitentes del chat).
 */
export async function prepararArchivos(
  admin: SupabaseClient | null,
  carpeta: string,
  subidos: ArchivoSubido[],
  textoPegado: string
): Promise<{ archivos: ArchivoRegistro[]; avisos: Motivo[]; pistas: Pistas }> {
  const archivos: ArchivoRegistro[] = [];
  const chats: ChatLeido[] = [];
  let n = subidos.length;

  for (const a of subidos) {
    const tipo = tipoDeArchivo(a.nombre, a.mime);
    if (tipo === "zip") {
      archivos.push({ ...a, tipo, de_zip: false });
      let contenido;
      try {
        contenido = abrirZip(await bajar(admin, a.storage_path));
      } catch {
        throw new Error(`No se pudo abrir ${a.nombre}. ¿Es un .zip válido?`);
      }
      for (const c of contenido) {
        n++;
        const path = `${carpeta}/${String(n).padStart(2, "0")}-${nombreSeguro(c.nombre)}`;
        const mime = mimeDe(c.nombre);
        const { error } = await admin!.storage
          .from(BUCKET_PEDIDOS)
          .upload(path, c.datos, { contentType: mime, upsert: true });
        if (error) throw new Error(`No se pudo guardar ${c.nombre} (del .zip).`);
        let t = tipoDeArchivo(c.nombre, mime);
        if (t === "texto") {
          const texto = textoDe(c.datos);
          if (esChatWhatsapp(texto)) {
            t = "chat";
            chats.push(leerChatWhatsapp(texto));
          }
        }
        archivos.push({ storage_path: path, nombre: c.nombre, mime, tamano: c.datos.length, tipo: t, de_zip: true });
      }
    } else if (tipo === "texto") {
      const texto = textoDe(await bajar(admin, a.storage_path));
      const esChat = esChatWhatsapp(texto);
      if (esChat) chats.push(leerChatWhatsapp(texto));
      archivos.push({ ...a, tipo: esChat ? "chat" : "texto", de_zip: false });
    } else {
      archivos.push({ ...a, tipo, de_zip: false });
    }
  }
  if (textoPegado.trim() && esChatWhatsapp(textoPegado)) chats.push(leerChatWhatsapp(textoPegado));

  // El chat de WhatsApp Web viene sin adjuntos: si menciona un documento y
  // no se subió ningún PDF ni foto, avisar.
  const avisos: Motivo[] = [];
  const omitidos = chats.reduce((s, c) => s + c.omitidos, 0);
  const hayDocumento = archivos.some((a) => a.tipo === "pdf" || a.tipo === "imagen" || a.tipo === "planilla");
  if (omitidos > 0 && !hayDocumento) {
    avisos.push({
      nivel: "amarillo",
      codigo: "documento_omitido",
      texto: "El chat menciona un documento que no vino. Si es la orden de compra, descargala y subila.",
    });
  }
  const heic = archivos.filter((a) => ["heic", "heif"].includes(extension(a.nombre)));
  if (heic.length) {
    avisos.push({
      nivel: "amarillo",
      codigo: "foto_heic",
      texto: `Las fotos HEIC (${heic.map((a) => a.nombre).join(", ")}) pueden no leerse: si falta algo, mandala como JPG.`,
    });
  }

  const telefonos = new Set<string>();
  const contactos = new Set<string>();
  for (const c of chats) {
    for (const r of c.remitentes) (pareceTelefono(r) ? telefonos : contactos).add(r);
  }
  return { archivos, avisos, pistas: { telefonos: [...telefonos], contactos: [...contactos] } };
}

/** Foto → JPG de hasta 1600 px (lo que mejor lee la IA y lo que menos pesa). */
async function fotoParaIA(datos: Uint8Array): Promise<string> {
  const salida = await sharp(datos, { failOn: "none" })
    .rotate()
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  return salida.toString("base64");
}

function recortarFinal(texto: string, max: number) {
  return texto.length <= max ? texto : "…(lo anterior del chat se omitió)\n" + texto.slice(texto.length - max);
}

/**
 * Lo que se le manda a la IA: textos, chats, planillas como texto; PDF y
 * fotos como documento / imagen. Los .zip no (su contenido ya está suelto).
 * `noLeidos` = archivos que no se pudieron preparar (se avisa, no frena).
 */
export async function bloquesParaIA(
  admin: SupabaseClient | null,
  archivos: { storage_path: string; nombre: string; tipo: TipoArchivo }[],
  textoPegado: string | null
): Promise<{ bloques: BloqueEntrada[]; noLeidos: string[] }> {
  const bloques: BloqueEntrada[] = [];
  const noLeidos: string[] = [];

  if (textoPegado?.trim()) {
    const t = textoPegado.trim();
    if (esChatWhatsapp(t)) {
      bloques.push({ tipo: "texto", titulo: "Chat de WhatsApp pegado", texto: recortarFinal(chatParaIA(leerChatWhatsapp(t)), MAX_CHAT) });
    } else {
      bloques.push({ tipo: "texto", titulo: "Texto pegado (mail o mensaje)", texto: recortarFinal(t, MAX_TEXTO) });
    }
  }

  for (const a of archivos) {
    try {
      if (a.tipo === "zip" || a.tipo === "otro") continue;
      const datos = await bajar(admin, a.storage_path);
      if (a.tipo === "chat") {
        bloques.push({
          tipo: "texto",
          titulo: `Chat de WhatsApp (${a.nombre})`,
          texto: recortarFinal(chatParaIA(leerChatWhatsapp(textoDe(datos))), MAX_CHAT),
        });
      } else if (a.tipo === "texto") {
        bloques.push({ tipo: "texto", titulo: `Archivo de texto (${a.nombre})`, texto: recortarFinal(textoDe(datos), MAX_TEXTO) });
      } else if (a.tipo === "planilla") {
        bloques.push({ tipo: "texto", titulo: `Planilla (${a.nombre})`, texto: recortarFinal(planillaParaIA(leerPlanilla(datos)), MAX_TEXTO) });
      } else if (a.tipo === "pdf") {
        bloques.push({ tipo: "pdf", titulo: a.nombre, base64: Buffer.from(datos).toString("base64") });
      } else if (a.tipo === "imagen") {
        bloques.push({ tipo: "imagen", titulo: a.nombre, base64: await fotoParaIA(datos), media: "image/jpeg" });
      }
    } catch {
      noLeidos.push(a.nombre);
    }
  }
  return { bloques, noLeidos };
}
