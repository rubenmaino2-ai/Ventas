import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { armarMaterial, type ArchivoBajado } from "@/lib/pedidos/material";
import { ErrorLectura, leerConIA } from "@/lib/pedidos/lectura-ia";

// La IA puede tardar con PDF escaneados largos.
export const maxDuration = 300;

const BUCKET = "pedidos-recibidos";

type Archivo = {
  nombre: string;
  tipo: string | null;
  clase: string;
  storage_path: string;
  storage_path_lectura: string | null;
};

/**
 * Lee un pedido recibido con la IA. Lo llama la pantalla de carga apenas
 * terminan de subir los archivos (y "Reintentar"). El pedido tiene que
 * estar en "Leyendo…". Los archivos se bajan de Storage con la llave de
 * servicio, pero solo después de ver el pedido con la sesión del usuario
 * (RLS por empresa). El resultado se guarda con ventas.guardar_lectura_pedido,
 * que es donde se aplican las reglas (la IA solo extrae).
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Tenés que iniciar sesión." }, { status: 401 });

  const ventas = supabase.schema("ventas");
  const { data: pedido } = await ventas
    .from("pedidos_recibidos")
    .select("id_pedido_recibido, estado, texto_pegado")
    .eq("id_pedido_recibido", id)
    .eq("activo", true)
    .maybeSingle();
  if (!pedido) return NextResponse.json({ error: "El pedido no existe." }, { status: 404 });
  if (pedido.estado !== "leyendo") return NextResponse.json({ ok: true, estado: pedido.estado });

  const fallar = async (mensaje: string) => {
    await ventas.rpc("error_lectura_pedido", { p_id: id, p_mensaje: mensaje });
    return NextResponse.json({ ok: false, error: mensaje });
  };

  const { data: archivos } = await ventas
    .from("pedidos_recibidos_archivos")
    .select("nombre, tipo, clase, storage_path, storage_path_lectura")
    .eq("id_pedido_recibido", id)
    .eq("activo", true)
    .order("orden");

  const admin = createAdminClient();
  if ((archivos?.length ?? 0) > 0 && !admin) {
    return fallar("Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor.");
  }

  const bajados: ArchivoBajado[] = [];
  for (const a of (archivos ?? []) as Archivo[]) {
    const { data, error } = await admin!.storage.from(BUCKET).download(a.storage_path);
    if (error || !data) return fallar(`No se pudo bajar ${a.nombre} del almacenamiento. ¿Terminó de subirse?`);
    let lectura: Uint8Array | null = null;
    if (a.storage_path_lectura) {
      const copia = await admin!.storage.from(BUCKET).download(a.storage_path_lectura);
      if (copia.data) lectura = new Uint8Array(await copia.data.arrayBuffer());
    }
    bajados.push({ nombre: a.nombre, tipo: a.tipo, clase: a.clase, datos: new Uint8Array(await data.arrayBuffer()), lectura });
  }

  const material = armarMaterial(bajados, pedido.texto_pegado as string | null);
  if (material.bloques.length === 0) {
    return fallar(material.avisos[0]?.texto ?? "No hay nada para leer en lo que se subió.");
  }

  let lectura;
  try {
    lectura = await leerConIA(material.bloques);
  } catch (e) {
    return fallar(e instanceof ErrorLectura ? e.message : "No se pudo leer el pedido.");
  }

  // Pistas que salen solas del chat (remitente y su teléfono): se suman a las de la IA.
  const r = lectura.resultado;
  const pistas = r.cliente_pistas;
  pistas.telefonos = [...new Set([...(pistas.telefonos ?? []), ...material.pistas.telefonos])];
  if (!pistas.contacto_whatsapp && material.pistas.contacto_whatsapp) {
    pistas.contacto_whatsapp = material.pistas.contacto_whatsapp;
  }

  const { data: semaforo, error } = await ventas.rpc("guardar_lectura_pedido", {
    p_id: id,
    p_resultado: r,
    p_avisos: material.avisos,
    p_modelo: lectura.modelo,
  });
  if (error) return fallar(`La lectura no se pudo guardar: ${mensajeError(error)}`);
  return NextResponse.json({ ok: true, estado: "para_controlar", semaforo });
}
