"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Mensaje de error con botón Reintentar (vuelve a pedir la página). */
export function Reintentar({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  return (
    <div className="flex min-h-[30vh] flex-col items-center justify-center gap-4 text-center">
      <p className="flex max-w-xl items-start gap-2 text-destructive">
        <CircleAlert className="mt-0.5 size-5 shrink-0" />
        {mensaje}
      </p>
      <Button
        disabled={pendiente}
        onClick={() => (onReintentar ? onReintentar() : iniciar(() => router.refresh()))}
      >
        <RotateCcw className={pendiente ? "size-4 animate-spin" : "size-4"} /> Reintentar
      </Button>
    </div>
  );
}
