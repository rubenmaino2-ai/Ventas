import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { casillaPedidos, COLUMNAS_LECTURA, leerPedido, type ArchivoGuardado, type FilaLectura } from "@/lib/pedidos/leer";

// La IA puede tardar con PDF escaneados largos.
export const maxDuration = 300;

/**
 * Lee un pedido recibido con la IA. Lo llama la pantalla de control
 * mientras el pedido está "Leyendo…" (y "Reintentar"). Los archivos se
 * bajan de Storage con la llave de servicio, pero solo después de ver el
 * pedido con la sesión del usuario (RLS por empresa). El resultado se
 * guarda con ventas.guardar_lectura_pedido, que es donde se aplican las
 * reglas (la IA solo extrae). Los que llegan por mail los lee solo el
 * servidor (/api/pedidos-recibidos/mail/listo); acá vuelven con Reintentar.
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
    .select(`id_pedido_recibido, estado, id_empresa, ${COLUMNAS_LECTURA}`)
    .eq("id_pedido_recibido", id)
    .eq("activo", true)
    .maybeSingle();
  if (!pedido) return NextResponse.json({ error: "El pedido no existe." }, { status: 404 });
  if (pedido.estado !== "leyendo") return NextResponse.json({ ok: true, estado: pedido.estado });

  const fallar = async (mensaje: string, detalle: string | null = null) => {
    if (detalle) console.error(`[pedidos] ${id} error de lectura:`, detalle);
    await ventas.rpc("error_lectura_pedido", { p_id: id, p_mensaje: mensaje, p_detalle: detalle });
    return NextResponse.json({ ok: false, error: mensaje });
  };

  const { data: archivos } = await ventas
    .from("pedidos_recibidos_archivos")
    .select("nombre, tipo, clase, storage_path, storage_path_lectura")
    .eq("id_pedido_recibido", id)
    .eq("activo", true)
    .order("orden");

  const admin = createAdminClient();
  const lectura = await leerPedido({
    fila: pedido as unknown as FilaLectura,
    archivos: (archivos ?? []) as ArchivoGuardado[],
    admin,
    casilla: await casillaPedidos(supabase, pedido.id_empresa as string),
    codigosConocidos: async (codigos) => {
      const { data, error } = await ventas.rpc("codigos_conocidos", { p_codigos: codigos });
      return error ? null : new Set((data ?? []) as string[]);
    },
  });
  if (!lectura.ok) return fallar(lectura.error, lectura.detalle);

  const { data: semaforo, error } = await ventas.rpc("guardar_lectura_pedido", {
    p_id: id,
    p_resultado: lectura.resultado,
    p_avisos: lectura.avisos,
    p_modelo: lectura.modelo,
  });
  if (error) return fallar(`La lectura no se pudo guardar: ${mensajeError(error)}`, error.message);
  return NextResponse.json({ ok: true, estado: "para_controlar", semaforo });
}
