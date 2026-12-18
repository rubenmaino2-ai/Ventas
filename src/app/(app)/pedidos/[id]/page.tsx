import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensajeError } from "@/lib/sesion";
import { formatFechaHora } from "@/lib/fechas";
import { leerChatWhatsapp, type MensajeChat } from "@/lib/pedidos/chat-whatsapp";
import { BUCKET_PEDIDOS, extension, leerPlanilla, textoDe, type Hoja } from "@/lib/pedidos/archivos";
import type { ClienteSugerido, DetallePedido, InsumoTerminal } from "@/lib/pedidos/tipos";
import { EstadoPedidoBadge, PuntoSemaforo } from "../insignias";
import { Original, type VistaArchivo } from "./original";
import { Lectura } from "./lectura";
import { Control } from "./control";

// La lectura con IA (Server Action de esta página) puede tardar: PDF
// escaneados, varias fotos. Vercel corta a los 300 s.
export const maxDuration = 300;

const MAX_MENSAJES = 400;

/** Pedido recibido: original a la izquierda, pedido propuesto para controlar a la derecha. */
export default async function PedidoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.schema("ventas").rpc("pedido_recibido_detalle", { p_id: id });
  if (error) {
    return (
      <p className="flex items-start gap-2 text-sm text-destructive">
        <CircleAlert className="mt-0.5 size-4 shrink-0" />
        {mensajeError(error)}
      </p>
    );
  }
  const det = data as DetallePedido | null;
  if (!det) notFound();
  const p = det.pedido;

  const [{ data: sug }, { data: ins }] = await Promise.all([
    p.estado === "para_controlar" && !p.id_cliente
      ? supabase.schema("ventas").rpc("sugerir_cliente_pedido", { p_id: id })
      : Promise.resolve({ data: [] }),
    p.estado === "para_controlar" ? supabase.schema("ventas").rpc("insumos_terminales") : Promise.resolve({ data: [] }),
  ]);

  // Archivos para mirar: URLs firmadas de pocos minutos (bucket privado);
  // chats y planillas se leen acá y van ya armados.
  const admin = createAdminClient();
  const vistas: VistaArchivo[] = [];
  for (const a of det.archivos) {
    if (a.tipo === "zip") continue;
    const v: VistaArchivo = { id: a.id_archivo, nombre: a.nombre, tipo: a.tipo, de_zip: a.de_zip, url: null };
    if (admin) {
      const { data: firma } = await admin.storage.from(BUCKET_PEDIDOS).createSignedUrl(a.storage_path, 60 * 30);
      v.url = firma?.signedUrl ?? null;
      try {
        if (a.tipo === "chat" || a.tipo === "texto" || a.tipo === "planilla") {
          const { data: blob } = await admin.storage.from(BUCKET_PEDIDOS).download(a.storage_path);
          if (blob) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (a.tipo === "chat") {
              const chat = leerChatWhatsapp(textoDe(bytes));
              v.mensajes = chat.mensajes.slice(-MAX_MENSAJES) as MensajeChat[];
              v.omitidosAntes = Math.max(0, chat.mensajes.length - MAX_MENSAJES);
            } else if (a.tipo === "texto") {
              v.texto = textoDe(bytes).slice(0, 60_000);
            } else {
              v.hojas = leerPlanilla(bytes, 300) as Hoja[];
            }
          }
        }
      } catch {
        v.error = "No se pudo abrir este archivo.";
      }
      if (a.tipo === "imagen" && ["heic", "heif"].includes(extension(a.nombre))) v.heic = true;
    }
    vistas.push(v);
  }

  return (
    <div className="space-y-4">
      <Link href="/pedidos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" />
        Pedidos recibidos
      </Link>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2 font-mono text-2xl font-bold">
          {p.estado !== "descartado" && p.estado !== "leyendo" && p.estado !== "error_lectura" && (
            <PuntoSemaforo semaforo={p.semaforo} className="size-3.5" />
          )}
          {p.codigo}
        </h1>
        <EstadoPedidoBadge estado={p.estado} />
        <span className="text-sm text-muted-foreground">
          Cargó {p.cargado_nombre} el {formatFechaHora(p.cargado_en)}
        </span>
      </div>

      {!admin && det.archivos.length > 0 && (
        <p className="flex items-start gap-2 text-sm text-hud-warn">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          Falta la variable SUPABASE_SERVICE_ROLE_KEY en Vercel: no se pueden mostrar los archivos.
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Original notas={p.notas_ia} textoPegado={p.texto_pegado} archivos={vistas} />
        <div className="min-w-0 space-y-4">
          {p.estado === "leyendo" || p.estado === "error_lectura" ? (
            <Lectura id={p.id_pedido} estado={p.estado} error={p.error_lectura} />
          ) : (
            <Control
              key={`${p.estado}-${p.actualizado_en}`}
              detalle={det}
              sugeridos={(sug ?? []) as ClienteSugerido[]}
              terminales={(ins ?? []) as InsumoTerminal[]}
            />
          )}
        </div>
      </div>
    </div>
  );
}
