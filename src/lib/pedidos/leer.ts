import type { SupabaseClient } from "@supabase/supabase-js";
import { armarMaterial, type ArchivoBajado, type Aviso } from "./material.ts";
import { ErrorLectura, leerConIA, MENSAJE_SIN_CREDITO, type ResultadoLectura } from "./lectura-ia.ts";
import { limpiarEmails, mailParaIA, partirCitado, pistasMail } from "./mail.ts";
import { lectorSimple, MODELO_LECTOR_SIMPLE, type FuenteTexto } from "./lector-simple.ts";
import { textoDePdf } from "./pdf-texto.ts";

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
  /** Cuáles de estos códigos existen (catálogo o artículo del Dragon). null = no se pudo revisar. */
  codigosConocidos: (codigos: string[]) => Promise<Set<string> | null>;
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
    ? armarMaterial(bajados, mailParaIA(datosMail), { titulo: "Mail", primero: true })
    : armarMaterial(bajados, fila.texto_pegado);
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

  // Pistas que salen solas: remitente y teléfono del chat; mail y dominio del cliente.
  const completar = (r: ResultadoLectura): ResultadoLectura => {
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
    return r;
  };

  // 1) Lector simple, sin IA (gratis). Si entiende todo, la IA no se usa.
  const textos: FuenteTexto[] = material.textos
    .filter((t) => !(esMail && t.titulo === "Mail"))
    .map((t) => ({ titulo: t.titulo, texto: t.texto, tipo: t.tipo }));
  if (esMail && fila.mail_cuerpo) {
    const { nuevo, citado } = partirCitado(fila.mail_cuerpo);
    textos.unshift({ titulo: "Mail", texto: [fila.mail_asunto, nuevo].filter(Boolean).join("\n"), tipo: "mail", citado });
  }
  const sinTexto = [...material.imagenes];
  for (const pdf of material.pdfs) {
    const t = await textoDePdf(pdf.datos);
    if (t) textos.push({ titulo: pdf.nombre, texto: t, tipo: "pdf" });
    else sinTexto.push(pdf.nombre);
  }
  const simple = lectorSimple({ chat: material.chat, textos, sinTexto });
  if (simple.codigos.length > 0) {
    const conocidos = await opciones.codigosConocidos(simple.codigos).catch(() => null);
    if (!conocidos) simple.dudas.push("No se pudo revisar el catálogo.");
    else for (const c of simple.codigos) if (!conocidos.has(c)) simple.dudas.push(`El ${c} no está en el catálogo.`);
  }
  if (simple.dudas.length === 0) {
    return { ok: true, resultado: completar(simple.resultado), avisos, modelo: MODELO_LECTOR_SIMPLE };
  }

  // 2) No entendió todo: la IA.
  try {
    const lectura = await leerConIA(material.bloques);
    return { ok: true, resultado: completar(lectura.resultado), avisos, modelo: lectura.modelo };
  } catch (e) {
    const error = e instanceof ErrorLectura ? e : new ErrorLectura("La IA no respondió, probá de nuevo.", e instanceof Error ? e.message : String(e));
    if (!(e instanceof ErrorLectura)) console.error("[pedidos] lectura:", e);
    const dudas = simple.dudas.join(" ");
    // 3) Sin IA: si el lector simple encontró algo, se propone igual, con aviso. Si no, a mano.
    if (simple.resultado.renglones.length > 0) {
      return {
        ok: true,
        resultado: completar(simple.resultado),
        avisos: [
          ...(error.sinCredito ? [{ nivel: "amarillo" as const, texto: MENSAJE_SIN_CREDITO }] : []),
          ...avisos,
          {
            nivel: "amarillo",
            texto: `Leído sin IA y con dudas${error.sinCredito ? "" : ` (${error.message})`}. Revisá todo con cuidado: ${dudas}`.slice(0, 600),
          },
        ],
        modelo: MODELO_LECTOR_SIMPLE,
      };
    }
    return {
      ok: false,
      error: `${error.message} El lector sin IA tampoco pudo: ${dudas}`.slice(0, 480),
      detalle: `${error.detalle ?? ""} | lector simple: ${dudas}`.slice(0, 2000),
    };
  }
}

/** Casilla de pedidos de Configuración (para no tomarla como mail del cliente). */
export async function casillaPedidos(cliente: SupabaseClient, idEmpresa?: string | null): Promise<string | null> {
  let q = cliente.schema("ventas").from("configuracion").select("pedidos_mail_casilla").limit(1);
  if (idEmpresa) q = q.eq("id_empresa", idEmpresa);
  const { data } = await q.maybeSingle();
  return (data?.pedidos_mail_casilla as string | null) ?? null;
}
