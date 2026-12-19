import { after, NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autenticarCasilla, empresaCasilla } from "@/lib/pedidos/mail-servidor";
import { casillaPedidos, COLUMNAS_LECTURA, leerPedido, type ArchivoGuardado, type FilaLectura } from "@/lib/pedidos/leer";

// La lectura corre después de contestar (after): el script no espera a la IA.
export const maxDuration = 300;

/**
 * Paso 2 de 2 de un mail de la casilla de pedidos: los adjuntos ya se
 * subieron. El pedido pasa a "Leyendo…" y la IA lo lee igual que en la
 * etapa 1 (cuerpo del mail como texto, adjuntos como archivos). Contesta
 * enseguida; la lectura sigue en el servidor y termina en "Para
 * controlar" o "Error de lectura" (se reintenta desde la pantalla).
 *
 * Entrada: {id}. Salida: {ok, codigo, estado}.
 */
export async function POST(request: NextRequest) {
  if (!autenticarCasilla(request)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor." }, { status: 500 });
  const empresa = await empresaCasilla(admin);
  if (!empresa) return NextResponse.json({ error: "Falta configurar PEDIDOS_MAIL_EMPRESA_ID en el servidor." }, { status: 500 });

  let id: string | null = null;
  try {
    const b = (await request.json()) as { id?: unknown };
    id = typeof b.id === "string" && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null;
  } catch {
    /* id queda null */
  }
  if (!id) return NextResponse.json({ error: "Falta el id del pedido." }, { status: 400 });

  const ventas = admin.schema("ventas");
  const { data: antes } = await ventas
    .from("pedidos_recibidos")
    .select("codigo, estado")
    .eq("id_pedido_recibido", id)
    .eq("id_empresa", empresa)
    .eq("activo", true)
    .maybeSingle();
  if (!antes) return NextResponse.json({ error: "El pedido no existe." }, { status: 404 });

  const { data: estado, error } = await ventas.rpc("mail_pedido_listo", { p_empresa: empresa, p_id: id });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // Solo lee quien lo pasó de Recibiendo a Leyendo (un segundo "listo" no lee de nuevo).
  if (antes.estado === "recibiendo" && estado === "leyendo") {
    const idPedido = id;
    after(async () => {
      const fallar = (mensaje: string, detalle: string | null = null) => {
        if (detalle) console.error(`[pedidos] ${idPedido} error de lectura:`, detalle);
        return ventas.rpc("mail_error_lectura", { p_id: idPedido, p_mensaje: mensaje, p_detalle: detalle });
      };
      try {
        const [{ data: fila }, { data: archivos }] = await Promise.all([
          ventas.from("pedidos_recibidos").select(COLUMNAS_LECTURA).eq("id_pedido_recibido", idPedido).single(),
          ventas
            .from("pedidos_recibidos_archivos")
            .select("nombre, tipo, clase, storage_path, storage_path_lectura")
            .eq("id_pedido_recibido", idPedido)
            .eq("activo", true)
            .order("orden"),
        ]);
        const lectura = await leerPedido({
          fila: fila as unknown as FilaLectura,
          archivos: (archivos ?? []) as ArchivoGuardado[],
          admin,
          casilla: await casillaPedidos(admin, empresa),
          codigosConocidos: async (codigos) => {
            const { data, error } = await ventas.rpc("mail_codigos_conocidos", { p_empresa: empresa, p_codigos: codigos });
            return error ? null : new Set((data ?? []) as string[]);
          },
        });
        if (!lectura.ok) {
          await fallar(lectura.error, lectura.detalle);
          return;
        }
        const guardado = await ventas.rpc("mail_guardar_lectura", {
          p_id: idPedido,
          p_resultado: lectura.resultado,
          p_avisos: lectura.avisos,
          p_modelo: lectura.modelo,
        });
        if (guardado.error) await fallar(`La lectura no se pudo guardar: ${guardado.error.message}`, guardado.error.message);
      } catch (e) {
        await fallar("No se pudo leer el pedido. Probá de nuevo.", e instanceof Error ? e.message : String(e));
      }
    });
  }

  return NextResponse.json({ ok: true, codigo: antes.codigo, estado });
}
