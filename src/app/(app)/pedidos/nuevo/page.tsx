import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CargarPedido } from "./cargar";

/** Cargar pedido: archivos (chat .zip/.txt, PDF, fotos, Excel) y/o texto pegado. Todo junto = un pedido. */
export default function NuevoPedidoPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link href="/pedidos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" />
        Pedidos recibidos
      </Link>
      <div>
        <h1 className="text-2xl font-bold">Cargar pedido</h1>
        <p className="text-sm text-muted-foreground">
          Subí todo lo que mandó el cliente para este pedido: el chat exportado de WhatsApp (.zip o .txt), la orden de compra
          (PDF o foto), el Excel. Varios archivos juntos son un solo pedido. También podés pegar el texto de un mail o mensaje.
        </p>
      </div>
      <CargarPedido />
    </div>
  );
}
