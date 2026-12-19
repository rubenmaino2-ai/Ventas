import { CargarPedido } from "./cargar";

/** Cargar un pedido recibido: archivos (chat, OC, Excel, fotos) y/o texto pegado. */
export default function NuevoPedidoPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Cargar pedido</h1>
        <p className="text-sm text-muted-foreground">
          Subí todo lo que mandó el cliente para ESTE pedido (forman un solo pedido): el .zip del chat de WhatsApp, la OC
          en PDF o foto, el Excel… o pegá el texto. La IA lo lee y vos lo controlás antes de pasarlo al Dragon.
        </p>
      </div>
      <CargarPedido />
    </div>
  );
}
