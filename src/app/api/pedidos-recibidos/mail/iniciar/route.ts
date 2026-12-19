import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autenticarCasilla, empresaCasilla } from "@/lib/pedidos/mail-servidor";
import { BUCKET_PEDIDOS } from "@/lib/pedidos/leer";
import { adjuntoIgnorado, claseAdjunto, remitenteOriginal } from "@/lib/pedidos/mail";

export const maxDuration = 60;

type AdjuntoEntrada = { nombre?: unknown; tipo?: unknown; tamano?: unknown };

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : null);

/**
 * Paso 1 de 2 de un mail de la casilla de pedidos (lo llama el Apps Script).
 * Recibe los datos del mail y la lista de adjuntos (sin el contenido: Vercel
 * no acepta más de 4,5 MB). Crea el pedido en "Recibiendo" y devuelve una
 * URL firmada por adjunto para que el script lo suba directo a Storage.
 * Idempotente por message_id: el mismo mail no crea otro pedido.
 *
 * Entrada: {message_id, de, de_nombre, para, asunto, fecha, cuerpo,
 *           adjuntos: [{nombre, tipo, tamano}]}
 * Salida:  {id, codigo, estado, existente, subir,
 *           adjuntos: [{indice, nombre, url | null, omitido | null}]}
 *           (indice = posición en la lista que mandó el script)
 */
export async function POST(request: NextRequest) {
  if (!autenticarCasilla(request)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor." }, { status: 500 });
  const empresa = await empresaCasilla(admin);
  if (!empresa) return NextResponse.json({ error: "Falta configurar PEDIDOS_MAIL_EMPRESA_ID en el servidor." }, { status: 500 });

  let b: Record<string, unknown>;
  try {
    b = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "El cuerpo no es JSON." }, { status: 400 });
  }
  const messageId = texto(b.message_id, 500)?.trim();
  if (!messageId) return NextResponse.json({ error: "Falta message_id." }, { status: 400 });
  const cuerpo = texto(b.cuerpo, 200_000) ?? "";
  const { data: conf } = await admin.schema("ventas").from("configuracion").select("pedidos_mail_casilla").eq("id_empresa", empresa).maybeSingle();
  const casilla = (conf?.pedidos_mail_casilla as string | null) ?? null;

  // Adjuntos: las imágenes de firma (< 5 KB) y similares no se suben.
  const entrada = (Array.isArray(b.adjuntos) ? b.adjuntos : []) as AdjuntoEntrada[];
  const lista = entrada.map((a, indice) => {
    const nombre = texto(a?.nombre, 200)?.trim() || `adjunto-${indice + 1}`;
    const tipo = texto(a?.tipo, 100);
    const tamano = typeof a?.tamano === "number" ? a.tamano : Number(a?.tamano) || 0;
    return { indice, nombre, tipo, tamano, ignorado: adjuntoIgnorado({ nombre, tipo, tamano }) };
  });
  const guardados = lista.filter((a) => !a.ignorado);

  const { data, error } = await admin.schema("ventas").rpc("mail_iniciar_pedido", {
    p_empresa: empresa,
    p: {
      message_id: messageId,
      de: texto(b.de, 300),
      de_nombre: texto(b.de_nombre, 200),
      para: texto(b.para, 1000),
      asunto: texto(b.asunto, 500),
      fecha: texto(b.fecha, 60),
      cuerpo,
      remitente_original: remitenteOriginal(cuerpo, casilla),
      archivos: guardados.map((a) => ({ nombre: a.nombre, tipo: a.tipo, tamano: a.tamano, clase: claseAdjunto(a.nombre, a.tipo) })),
    },
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  const r = data as {
    id: string;
    codigo: string;
    estado: string;
    existente: boolean;
    subir: boolean;
    archivos: { orden: number; storage_path: string }[];
  };

  // orden N = N-ésimo adjunto guardado (mismo filtro siempre: también al reintentar).
  const urls = new Map<number, string>();
  if (r.subir) {
    for (const a of r.archivos) {
      const g = guardados[a.orden - 1];
      if (!g) continue;
      const firmada = await admin.storage.from(BUCKET_PEDIDOS).createSignedUploadUrl(a.storage_path, { upsert: true });
      if (firmada.error) return NextResponse.json({ error: `No se pudo preparar la subida: ${firmada.error.message}` }, { status: 500 });
      urls.set(g.indice, firmada.data.signedUrl);
    }
  }

  return NextResponse.json({
    id: r.id,
    codigo: r.codigo,
    estado: r.estado,
    existente: r.existente,
    subir: r.subir,
    adjuntos: lista.map((a) => ({
      indice: a.indice,
      nombre: a.nombre,
      url: urls.get(a.indice) ?? null,
      omitido: a.ignorado ? "firma" : r.subir ? null : "ya_recibido",
    })),
  });
}
