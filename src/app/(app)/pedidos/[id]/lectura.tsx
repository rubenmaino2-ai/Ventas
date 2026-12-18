"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Loader2, PencilLine, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cargarAMano, leerPedido } from "../actions";

/**
 * Lectura con IA. Al abrir un pedido "Leyendo…" arranca sola; si otra
 * pantalla ya la está haciendo, espera y vuelve a mirar. Con error: el
 * motivo, Reintentar y Cargar a mano.
 */
export function Lectura({ id, estado, error }: { id: string; estado: "leyendo" | "error_lectura"; error: string | null }) {
  const router = useRouter();
  const [ocupado, setOcupado] = useState(false);
  const arrancada = useRef(false);

  async function leer() {
    setOcupado(true);
    const r = await leerPedido(id);
    if (!r.ok) {
      toast.error(r.error);
      setOcupado(false);
      router.refresh();
      return;
    }
    if (r.datos?.leyendo) {
      // La está leyendo otra pantalla: mirar de nuevo en unos segundos.
      setTimeout(() => router.refresh(), 6000);
      return;
    }
    router.refresh();
  }

  useEffect(() => {
    if (estado === "leyendo" && !arrancada.current) {
      arrancada.current = true;
      void leer();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado]);

  async function aMano() {
    setOcupado(true);
    const r = await cargarAMano(id);
    if (!r.ok) {
      toast.error(r.error);
      setOcupado(false);
      return;
    }
    router.refresh();
  }

  if (estado === "leyendo") {
    return (
      <div className="flex flex-col items-center gap-3 rounded-md border border-hud-line bg-hud-panel/60 px-4 py-12 text-center">
        <Loader2 className="size-8 animate-spin text-hud-cyan" />
        <p className="font-semibold">Leyendo…</p>
        <p className="max-w-md text-sm text-muted-foreground">
          La IA está leyendo lo que mandó el cliente. Con PDF escaneados o varias fotos puede tardar un par de minutos. Si
          salís y la lectura se corta, al volver a abrir el pedido se retoma.
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={aMano}>
          <PencilLine className="size-4" />
          Cargar a mano
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-md border border-hud-bad/40 bg-hud-bad/5 px-4 py-6">
      <p className="flex items-center gap-2 font-semibold text-hud-bad">
        <CircleAlert className="size-5" />
        Error de lectura
      </p>
      {error && <p className="text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={ocupado} onClick={leer}>
          {ocupado ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />}
          Reintentar
        </Button>
        <Button type="button" variant="secondary" disabled={ocupado} onClick={aMano}>
          <PencilLine className="size-4" />
          Cargar a mano
        </Button>
      </div>
    </div>
  );
}
