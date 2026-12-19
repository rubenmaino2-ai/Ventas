import type { SupabaseClient } from "@supabase/supabase-js";
import { armarMaterial, prepararWordViejo, type ArchivoBajado, type Aviso } from "./material.ts";
import { ErrorLectura, type ResultadoLectura } from "./lectura-ia.ts";
import { leerPedidoConIA } from "./ia.ts";
import { limpiarEmails, mailParaIA, pistasMail } from "./mail.ts";

/**
 * La lectura de un pedido recibido, igual venga de la página o del mail:
 * baja los archivos de Storage (llave de servicio), arma el material, lo
 * lee la IA y suma las pistas que salen solas (chat o mail). Quien llama
 * guarda el resultado con su función de la base (la de la pantalla valida
 * al usuario; la del mail es solo para service_role).
 */

export const BUCKET_PEDIDOS = "pedidos-recibidos";

export type FilaLectura = {
  origen: string;
  texto_pegado: string | null;
  mail_de: string | null;
  mail_de_nombre: string | null;
  mail_para: string | null;
  mail_asunto: string | null;
  mail_fecha: string | null;
  mail_cuerpo: string | null;
  mail_reenviado: boolean | null;
  mail_remitente_original: string | null;
};

export const COLUMNAS_LECTURA =
  "origen, texto_pegado, mail_de, mail_de_nombre, mail_para, mail_asunto, mail_fecha, mail_cuerpo, mail_reenviado, mail_remitente_original";

export type ArchivoGuardado = {
  nombre: string;
  tipo: string | null;
  clase: string;
  storage_path: string;
  storage_path_lectura: string | null;
};

export type Lectura =
  | { ok: true; resultado: ResultadoLectura; avisos: Aviso[]; modelo: string }
  | { ok: false; error: string; detalle: string | null };

export async function leerPedido(opciones: {
  fila: FilaLectura;
  archivos: ArchivoGuardado[];
  admin: SupabaseClient | null;
  casilla: string | null;
}): Promise<Lectura> {
  const { fila, archivos, admin, casilla } = opciones;
  if (archivos.length > 0 && !admin) {
    return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor.", detalle: "sin cliente admin" };
  }

  // Un archivo que no llegó no frena la lectura del resto: queda como aviso.
  const avisosCarga: Aviso[] = [];
  const bajados: ArchivoBajado[] = [];
  for (const a of archivos) {
    const { data, error } = await admin!.storage.from(BUCKET_PEDIDOS).download(a.storage_path);
    if (error || !data) {
      console.error("[pedidos] no se pudo bajar", a.storage_path, error?.message);
      avisosCarga.push({ nivel: "amarillo", texto: `${a.nombre}: no llegó al almacenamiento (no se pudo leer). Revisá el original.` });
      continue;
    }
    let lectura: Uint8Array | null = null;
    if (a.storage_path_lectura) {
      const copia = await admin!.storage.from(BUCKET_PEDIDOS).download(a.storage_path_lectura);
      if (copia.data) lectura = new Uint8Array(await copia.data.arrayBuffer());
    }
    bajados.push({ nombre: a.nombre, tipo: a.tipo, clase: a.clase, datos: new Uint8Array(await data.arrayBuffer()), lectura });
  }

  const listos = await prepararWordViejo(bajados);
  const esMail = fila.origen === "mail";
  const datosMail = {
    de: fila.mail_de,
    de_nombre: fila.mail_de_nombre,
    para: fila.mail_para,
    asunto: fila.mail_asunto,
    fecha: fila.mail_fecha,
    cuerpo: fila.mail_cuerpo,
    reenviado: !!fila.mail_reenviado,
    remitente_original: fila.mail_remitente_original,
  };
  const material = esMail
    ? armarMaterial(listos, mailParaIA(datosMail), { titulo: "Mail", primero: true })
    : armarMaterial(listos, fila.texto_pegado);
  const avisos = [...avisosCarga, ...material.avisos];
  if (material.bloques.length === 0) {
    // El aviso más útil primero (el .zip que no abre, el chat vacío…), no el "info" de un archivo de respaldo.
    const principal = avisos.find((a) => a.nivel !== "info") ?? avisos[0];
    return {
      ok: false,
      error: principal?.texto ?? "No hay nada para leer en lo que se subió.",
      detalle: `sin material para la IA; archivos: ${bajados.map((b) => `${b.nombre} [${b.tipo ?? "sin tipo"}, ${b.datos.byteLength} B]`).join("; ") || "ninguno"}`,
    };
  }

  let lectura;
  try {
    lectura = await leerPedidoConIA(material.bloques);
  } catch (e) {
    if (e instanceof ErrorLectura) return { ok: false, error: e.message, detalle: e.detalle };
    console.error("[pedidos] lectura:", e);
    return { ok: false, error: "No se pudo leer el pedido. Probá de nuevo.", detalle: e instanceof Error ? e.message : String(e) };
  }

  // Pistas que salen solas: remitente y teléfono del chat; mail y dominio del cliente.
  const r = lectura.resultado;
  const pistas = r.cliente_pistas as ResultadoLectura["cliente_pistas"] & { dominios?: string[] };
  pistas.telefonos = [...new Set([...(pistas.telefonos ?? []), ...material.pistas.telefonos])];
  if (!pistas.contacto_whatsapp && material.pistas.contacto_whatsapp) {
    pistas.contacto_whatsapp = material.pistas.contacto_whatsapp;
  }
  if (esMail) {
    const delMail = pistasMail(datosMail, casilla);
    // Quien reenvió (alguien de NV) nunca es el cliente.
    const deNV = datosMail.reenviado && datosMail.de ? [datosMail.de] : [];
    pistas.emails = limpiarEmails([...delMail.emails, ...(pistas.emails ?? [])], casilla, deNV);
    pistas.dominios = delMail.dominios;
  } else {
    pistas.emails = limpiarEmails(pistas.emails ?? [], casilla);
  }
  return { ok: true, resultado: r, avisos, modelo: lectura.modelo };
}

/** Casilla de pedidos de Configuración (para no tomarla como mail del cliente). */
export async function casillaPedidos(cliente: SupabaseClient, idEmpresa?: string | null): Promise<string | null> {
  let q = cliente.schema("ventas").from("configuracion").select("pedidos_mail_casilla").limit(1);
  if (idEmpresa) q = q.eq("id_empresa", idEmpresa);
  const { data } = await q.maybeSingle();
  return (data?.pedidos_mail_casilla as string | null) ?? null;
}
