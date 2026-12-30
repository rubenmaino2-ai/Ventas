"use client";

import { useState } from "react";
import { Check, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type ArchivoPorBase = { base: "NV" | "PRUEBA"; nombre: string; contenido: string; codigos: string[] };

export function bajarArchivo(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const COLOR_BASE = {
  NV: "bg-hud-cyan/15 text-hud-cyan",
  PRUEBA: "bg-hud-warn/15 text-hud-warn",
} as const;

/**
 * Los archivos recién generados, uno por base del Dragon. Cada uno se baja
 * con su botón: si se bajan los dos juntos el navegador puede frenar el
 * segundo sin que se note, y cada base necesita el suyo.
 */
export function ArchivosPorBase({ archivos, onCerrar }: { archivos: ArchivoPorBase[]; onCerrar: () => void }) {
  const [bajados, setBajados] = useState<string[]>([]);
  const faltan = archivos.filter((a) => !bajados.includes(a.nombre));
  return (
    <Dialog open onOpenChange={(o) => !o && onCerrar()}>
      <DialogContent className="sm:max-w-xl" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            {archivos.length > 1 ? "Son 2 archivos: uno para NV y otro para PRUEBA" : `Archivo para la base ${archivos[0].base}`}
          </DialogTitle>
          <DialogDescription>
            Importá cada archivo una sola vez, con su base abierta en el Dragon (diseño 00PEDIDO).
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-3">
          {archivos.map((a) => (
            <li key={a.nombre} className="space-y-2 rounded-md border border-hud-line p-3 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <span className={`rounded px-2 py-0.5 text-sm font-bold ${COLOR_BASE[a.base]}`}>Base {a.base}</span>
                <span className="font-mono text-xs text-muted-foreground">{a.nombre}</span>
              </p>
              <p>
                Lleva: <span className="font-mono font-semibold">{a.codigos.join(", ")}</span>
              </p>
              <Button
                size="sm"
                variant={bajados.includes(a.nombre) ? "outline" : "default"}
                onClick={() => {
                  bajarArchivo(a.nombre, a.contenido);
                  setBajados((x) => [...x, a.nombre]);
                }}
              >
                {bajados.includes(a.nombre) ? <Check className="size-4" /> : <Download className="size-4" />}
                {bajados.includes(a.nombre) ? `Bajado (${a.base})` : `Bajar el de ${a.base}`}
              </Button>
            </li>
          ))}
        </ol>
        <DialogFooter className="items-center">
          {faltan.length > 0 && (
            <span className="text-xs text-hud-warn">Falta bajar: {faltan.map((a) => a.base).join(" y ")}</span>
          )}
          <Button variant="ghost" onClick={onCerrar}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
