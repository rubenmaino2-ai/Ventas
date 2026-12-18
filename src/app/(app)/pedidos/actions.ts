"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { BUCKET_PEDIDOS, nombreSeguro } from "@/lib/pedidos/archivos";
import { bloquesParaIA, prepararArchivos, type ArchivoSubido } from "@/lib/pedidos/procesar";
import { ErrorLectura, leerConIA } from "@/lib/pedidos/lectura-ia";
import { armarPedidoRecibidoDragon, pedidoDragonCsv } from "@/lib/dragon/pedido";
import type { DetallePedido, Reparto } from "@/lib/pedidos/tipos";

export type Resultado<T = undefined> = { ok: true; datos?: T; mensaje?: string } | { ok: false; error: string };

const SIN_ADMIN =
  "Falta la variable SUPABASE_SERVICE_ROLE_KEY en Vercel: sin ella no se pueden guardar ni leer los archivos del pedido.";

function refrescar(id?: string) {
  revalidatePath("/pedidos");
  if (id) revalidatePath(`/pedidos/${id}`);
}

// ---------------------------------------------------------------------
// Carga
// ---------------------------------------------------------------------

/**
 * Antes de subir: la base controla que la persona pueda editar y da el id
 * del pedido; el servidor firma una URL de subida por archivo (los archivos
 * van directo del navegador al bucket privado, sin pasar por acá).
 */
export async function prepararSubida(
  lista: { nombre: string; mime: string | null; tamano: number }[]
): Promise<Resultado<{ id_pedido: string; subidas: { nombre: string; path: string; token: string }[] }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("preparar_pedido_recibido");
  if (error) return { ok: false, error: mensajeError(error) };
  const { id_empresa, id_pedido } = data as { id_empresa: string; id_pedido: string };
  if (!lista.length) return { ok: true, datos: { id_pedido, subidas: [] } };

  const admin = createAdminClient();
  if (!admin) return { ok: false, error: SIN_ADMIN };
  const grande = lista.find((a) => a.tamano > 50 * 1024 * 1024);
  if (grande) return { ok: false, error: `${grande.nombre} pesa más de 50 MB.` };

  const subidas = [];
  for (const [i, a] of lista.entries()) {
    const path = `${id_empresa}/${id_pedido}/${String(i + 1).padStart(2, "0")}-${nombreSeguro(a.nombre)}`;
    const { data: firma, error: e } = await admin.storage.from(BUCKET_PEDIDOS).createSignedUploadUrl(path);
    if (e || !firma) return { ok: false, error: "No se pudo preparar la subida de los archivos. Probá de nuevo." };
    subidas.push({ nombre: a.nombre, path, token: firma.token });
  }
  return { ok: true, datos: { id_pedido, subidas } };
}

/** Con los archivos ya subidos: abre los .zip, arma avisos y pistas, y da de alta el pedido ("Leyendo…"). */
export async function crearPedido(p: {
  id_pedido: string;
  texto: string;
  archivos: ArchivoSubido[];
}): Promise<Resultado<{ id: string; codigo: string }>> {
  const supabase = await createClient();
  let preparado: Awaited<ReturnType<typeof prepararArchivos>> = { archivos: [], avisos: [], pistas: {} };
  if (p.archivos.length) {
    const admin = createAdminClient();
    if (!admin) return { ok: false, error: SIN_ADMIN };
    const carpeta = p.archivos[0].storage_path.split("/").slice(0, 2).join("/");
    try {
      preparado = await prepararArchivos(admin, carpeta, p.archivos, p.texto ?? "");
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "No se pudieron preparar los archivos." };
    }
  } else if (p.texto?.trim()) {
    preparado = await prepararArchivos(null, "", [], p.texto);
  }

  const { data, error } = await supabase.schema("ventas").rpc("crear_pedido_recibido", {
    p: {
      id_pedido: p.id_pedido,
      origen: "pagina",
      texto_pegado: p.texto ?? "",
      archivos: preparado.archivos,
      avisos: preparado.avisos,
      pistas: preparado.pistas,
    },
  });
  if (error) return { ok: false, error: mensajeError(error) };
  const r = data as { id_pedido: string; codigo: string };
  refrescar();
  return { ok: true, datos: { id: r.id_pedido, codigo: r.codigo } };
}

// ---------------------------------------------------------------------
// Lectura con IA
// ---------------------------------------------------------------------

/**
 * Lee el pedido con IA. La base "toma" la lectura (si ya hay otra pantalla
 * leyendo el mismo pedido, esta no hace nada). Si falla, queda "Error de
 * lectura" con el motivo; se puede reintentar o cargar a mano.
 */
export async function leerPedido(id: string): Promise<Resultado<{ leyendo: boolean }>> {
  const supabase = await createClient();
  const { data: toma, error: e1 } = await supabase.schema("ventas").rpc("iniciar_lectura_pedido", { p_id: id });
  if (e1) return { ok: false, error: mensajeError(e1) };
  if (!toma) return { ok: true, datos: { leyendo: true } };

  const fallar = async (mensaje: string): Promise<Resultado<{ leyendo: boolean }>> => {
    await supabase.schema("ventas").rpc("error_lectura_pedido", { p_id: id, p_mensaje: mensaje });
    refrescar(id);
    return { ok: false, error: mensaje };
  };

  try {
    const [{ data: ped }, { data: archivos }] = await Promise.all([
      supabase.schema("ventas").from("pedidos_recibidos").select("texto_pegado").eq("id_pedido", id).maybeSingle(),
      supabase
        .schema("ventas")
        .from("pedidos_recibidos_archivos")
        .select("storage_path, nombre, tipo")
        .eq("id_pedido", id)
        .order("orden"),
    ]);
    const admin = createAdminClient();
    if (!admin && archivos?.length) return await fallar(SIN_ADMIN);

    const { bloques, noLeidos } = await bloquesParaIA(admin, archivos ?? [], ped?.texto_pegado ?? null);
    if (!bloques.length) {
      return await fallar("No hay nada que la IA pueda leer (ni texto, ni PDF, ni fotos, ni planillas). Cargalo a mano.");
    }
    const resultado = await leerConIA(bloques);
    if (noLeidos.length) {
      const aviso = `No se pudieron leer: ${noLeidos.join(", ")}.`;
      resultado.notas = resultado.notas ? `${aviso} ${resultado.notas}` : aviso;
    }
    const { error } = await supabase
      .schema("ventas")
      .rpc("guardar_lectura_pedido", { p_id: id, p_resultado: resultado, p_pistas: {} });
    if (error) return await fallar(mensajeError(error));
    refrescar(id);
    return { ok: true, datos: { leyendo: false } };
  } catch (e) {
    // El mensaje de ErrorLectura ya está escrito para una persona; nunca trae la clave.
    return await fallar(e instanceof ErrorLectura ? e.message : "No se pudo leer el pedido. Probá de nuevo o cargalo a mano.");
  }
}

export async function cargarAMano(id: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("cargar_a_mano_pedido", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(id);
  return { ok: true };
}

// ---------------------------------------------------------------------
// Control
// ---------------------------------------------------------------------

export async function confirmarCliente(id: string, idCliente: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("confirmar_cliente_pedido", { p_id: id, p_id_cliente: idCliente });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(id);
  return { ok: true };
}

export type RenglonPayload = {
  id_renglon: string | null;
  id_producto: string | null;
  articulo_dragon: string | null;
  cantidad: number | null;
  cantidad_nv: number | null;
  cantidad_prueba: number | null;
  precio: number | null;
  fuerza_pedida: number | null;
  largo_pedido: number | null;
  carrera_pedida: number | null;
  tubo_pedido: number | null;
  fuerza_n: number | null;
  id_insumo_terminal_carter: string | null;
  id_insumo_terminal_vastago: string | null;
  observacion: string;
  medidas_confirmadas: boolean;
  aceptados: string[];
  codigo_cliente?: string | null;
  descripcion?: string | null;
};

export type PedidoPayload = {
  oc_numero?: string;
  fecha_entrega?: string;
  reparto?: Reparto;
  descuento_pct?: number;
  observacion?: string;
  oc_duplicada_confirmada?: boolean;
  aceptados?: string[];
  renglones?: RenglonPayload[];
};

export async function guardarPedido(id: string, p: PedidoPayload): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("guardar_pedido_recibido", { p_id: id, p });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(id);
  return { ok: true };
}

/** "Guardar código del cliente": su código (o su prefijo) → código NV. */
export async function guardarEquivalencia(p: {
  id_cliente: string;
  tipo: "codigo" | "prefijo";
  valor: string;
  id_producto?: string | null;
  articulo_dragon?: string | null;
  id_pedido?: string | null;
}): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("guardar_equivalencia_cliente", { p });
  if (error) return { ok: false, error: mensajeError(error) };
  if (p.id_pedido) refrescar(p.id_pedido);
  return { ok: true };
}

export async function guardarRepartoCliente(idCliente: string, reparto: Reparto, idPedido?: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("guardar_reparto_cliente", { p_id_cliente: idCliente, p_reparto: reparto });
  if (error) return { ok: false, error: mensajeError(error) };
  if (idPedido) refrescar(idPedido);
  return { ok: true };
}

/**
 * Controlado: la base exige 0 rojos. Si quedan amarillos sin revisar
 * devuelve `pedirConfirmacion` y la pantalla pregunta antes de aceptarlos.
 */
export async function marcarControlado(
  id: string,
  aceptarAmarillos: boolean
): Promise<Resultado<{ pedirConfirmacion?: string }>> {
  const supabase = await createClient();
  const { error } = await supabase
    .schema("ventas")
    .rpc("marcar_controlado_pedido", { p_id: id, p_aceptar_amarillos: aceptarAmarillos });
  if (error) {
    if (!aceptarAmarillos && error.hint === "Confirmá para aceptarlos.") {
      return { ok: true, datos: { pedirConfirmacion: error.message } };
    }
    return { ok: false, error: mensajeError(error) };
  }
  refrescar(id);
  return { ok: true };
}

export async function reabrirPedido(id: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("reabrir_pedido_recibido", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(id);
  return { ok: true };
}

export async function descartarPedido(id: string, motivo: string): Promise<Resultado> {
  const supabase = await createClient();
  const { error } = await supabase.schema("ventas").rpc("descartar_pedido_recibido", { p_id: id, p_motivo: motivo });
  if (error) return { ok: false, error: mensajeError(error) };
  refrescar(id);
  return { ok: true };
}

/**
 * CSV para el Dragon (uno por base: PED-0012-NV.csv y/o PED-0012-PRUEBA.csv).
 * Se arma del detalle guardado y recién después se registra (estado "CSV generado").
 */
export async function generarCsvPedido(
  id: string
): Promise<Resultado<{ archivos: { nombre: string; contenido: string }[]; cortado: string[] }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("pedido_recibido_detalle", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  const det = data as DetallePedido | null;
  if (!det) return { ok: false, error: "El pedido no existe." };
  if (!["controlado", "csv_generado"].includes(det.pedido.estado)) {
    return { ok: false, error: "El CSV sale recién cuando el pedido está controlado." };
  }
  let armado;
  try {
    armado = armarPedidoRecibidoDragon(det);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo armar el pedido." };
  }
  const { error: e2 } = await supabase.schema("ventas").rpc("registrar_csv_pedido", { p_id: id });
  if (e2) return { ok: false, error: mensajeError(e2) };
  refrescar(id);
  return {
    ok: true,
    datos: {
      archivos: armado.archivos.map((a) => ({ nombre: a.nombre, contenido: pedidoDragonCsv(a.lineas) })),
      cortado: armado.cortado,
    },
  };
}
