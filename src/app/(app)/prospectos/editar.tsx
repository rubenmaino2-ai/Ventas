"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ProspectoForm, type Prospecto } from "../cotizaciones/prospecto-form";

/** "Nuevo prospecto" o "Editar" desde la lista de prospectos. */
export function EditarProspecto({ prospecto }: { prospecto?: Prospecto }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      {prospecto ? (
        <Button variant="ghost" size="sm" onClick={() => setAbierto(true)}>
          <Pencil className="size-3.5" /> Editar
        </Button>
      ) : (
        <Button onClick={() => setAbierto(true)}>
          <UserPlus className="size-4" /> Nuevo prospecto
        </Button>
      )}
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{prospecto ? `Editar ${prospecto.nombre}` : "Nuevo prospecto"}</DialogTitle>
            <DialogDescription>
              Alguien que todavía no es cliente del Dragon. La situación fiscal define el IVA de sus cotizaciones.
            </DialogDescription>
          </DialogHeader>
          <ProspectoForm
            inicial={prospecto ?? null}
            onGuardado={() => {
              setAbierto(false);
              router.refresh();
            }}
            onCancelar={() => setAbierto(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
