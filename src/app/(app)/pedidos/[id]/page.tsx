import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { armarOriginal, type MailOriginal } from "@/lib/pedidos/original";
import { EstadoPedido } from "../estado";
import { ControlPedido } from "./control";
import type { InsumoTerminal, PedidoRecibido } from "./tipos";

/** Pantalla de control: a la izquierda el original, a la derecha el pedido propuesto. */
export default async function PedidoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const ventas = supabase.schema("ventas");
  const { data, error } = await ventas.rpc("pedido_recibido", { p_id: id });
  if (error || !data) notFound();
  const pedido = data as PedidoRecibido;

  const [{ data: insumos }, { data: archivos }, { data: extra }] = await Promise.all([
    ventas.rpc("insumos_terminal"),
    ventas
      .from("pedidos_recibidos_archivos")
      .select("nombre, tipo, clase, storage_path, storage_path_lectura")
      .eq("id_pedido_recibido", id)
      .eq("activo", true)
      .order("orden"),
    ventas
      .from("pedidos_recibidos")
      .select("texto_pegado, origen, mail_de, mail_de_nombre, mail_para, mail_asunto, mail_fecha, mail_cuerpo, mail_reenviado, mail_remitente_original")
      .eq("id_pedido_recibido", id)
      .maybeSingle(),
  ]);
  const original = await armarOriginal(
    createAdminClient(),
    archivos ?? [],
    (extra?.texto_pegado as string | null) ?? null,
    extra?.origen === "mail" ? (extra as MailOriginal) : null
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/pedidos" className="text-muted-foreground hover:text-foreground" aria-label="Volver a la lista">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="font-mono text-2xl font-bold">{pedido.codigo}</h1>
        <EstadoPedido estado={pedido.estado} />
      </div>
      <ControlPedido pedido={pedido} insumos={(insumos ?? []) as InsumoTerminal[]} original={original} />
    </div>
  );
}
