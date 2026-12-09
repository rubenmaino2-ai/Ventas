import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { autenticarImportacionDragon, fechaDragon, leerPlanilla, numeroDragon, texto } from "@/lib/dragon/importacion";

export const maxDuration = 60;

/** La lista de COSTO del Dragon: nunca se importa (la base también la rechaza). */
const LISTA_COSTO = "LISTA0";

const COLUMNAS = ["Artículo", "L. de precio", "Precio"];

/**
 * Buzón de precios del Dragon (PreciosDeArticulos.XLS). Lo llama el .bat
 * ExportarTodoSZ.bat de la PC del Dragon, no una persona: se autentica con
 * DRAGONFISH_IMPORT_SECRET (igual que /api/importar/clientes de Gestión).
 *
 * El Dragon lo genera como "Tabla_Precios de artículos.XLS" y el .bat lo
 * renombra a PreciosDeArticulos.XLS. Una fila por artículo y lista. Color
 * y talle se ignoran. LISTA0 (costo) se descarta acá y en la base. Todo va
 * en UNA llamada a ventas.importar_precios_dragon() (por conjunto, pensada
 * para ~48.000 filas), que REEMPLAZA todos los precios anteriores y
 * calcula el neto (listas con IVA de Configuración / 1,21).
 *
 * Ojo: Vercel corta los pedidos de más de 4,5 MB. Hoy el archivo pesa
 * ~1,1 MB (8.600 filas); si pasara ese límite hay que subirlo por otro
 * camino (ej. Storage de Supabase).
 */
export async function POST(request: NextRequest) {
  if (!autenticarImportacionDragon(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor." }, { status: 500 });
  }

  // Empresa: DRAGONFISH_EMPRESA_ID; si no está, la única con Configuración de Ventas.
  let idEmpresa = process.env.DRAGONFISH_EMPRESA_ID || null;
  if (!idEmpresa) {
    const { data } = await admin.schema("ventas").from("configuracion").select("id_empresa").limit(2);
    if (data?.length === 1) idEmpresa = data[0].id_empresa as string;
  }
  if (!idEmpresa) {
    return NextResponse.json({ error: "Falta configurar DRAGONFISH_EMPRESA_ID en el servidor." }, { status: 500 });
  }

  const formData = await request.formData();
  const archivo = formData.get("file");
  if (!(archivo instanceof File)) {
    return NextResponse.json({ error: "Falta el archivo (campo 'file', multipart/form-data)." }, { status: 400 });
  }

  let filas;
  try {
    filas = leerPlanilla(Buffer.from(await archivo.arrayBuffer()));
  } catch {
    return NextResponse.json({ error: "No se pudo leer el archivo como planilla." }, { status: 400 });
  }
  const faltan = COLUMNAS.filter((c) => filas.length > 0 && !(c in filas[0]));
  if (filas.length === 0 || faltan.length > 0) {
    return NextResponse.json(
      { error: filas.length === 0 ? "El archivo está vacío." : `Faltan columnas: ${faltan.join(", ")}.` },
      { status: 400 }
    );
  }

  let descartadasCosto = 0;
  const lote = [];
  for (const [i, fila] of filas.entries()) {
    const lista = texto(fila["L. de precio"]).toUpperCase();
    if (lista === LISTA_COSTO) {
      descartadasCosto++;
      continue;
    }
    lote.push({
      fila: i + 2, // fila 1 es el encabezado
      lista,
      descripcion_lista: texto(fila["Descripción"]) || null,
      codigo: texto(fila["Artículo"]),
      descripcion: texto(fila["Desc. Artículos"]) || null,
      vigencia: fechaDragon(fila["Vigencia"]),
      precio: numeroDragon(fila["Precio"]),
    });
  }

  const { data, error } = await admin
    .schema("ventas")
    .rpc("importar_precios_dragon", {
      p_id_empresa: idEmpresa,
      p_filas: lote,
      p_descartadas_costo: descartadasCosto,
    });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const r = data as { total: number; importadas: number; por_lista: Record<string, number>; errores: unknown[] };
  return NextResponse.json({
    filas_archivo: filas.length,
    descartadas_costo: descartadasCosto,
    importadas: r.importadas,
    por_lista: r.por_lista,
    errores: r.errores,
  });
}
