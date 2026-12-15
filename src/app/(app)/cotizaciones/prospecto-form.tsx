"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CONDICIONES_IVA, type CondicionIva } from "@/lib/cotizaciones";
import { guardarProspecto } from "./actions";

/** Prospecto: alguien que todavía no es cliente del Dragon (ventas.prospectos). */
export type Prospecto = {
  id_prospecto: string;
  nombre: string;
  contacto: string | null;
  telefono: string | null;
  email: string | null;
  cuit: string | null;
  condicion_iva: CondicionIva;
  observaciones: string | null;
  /** Ya se vinculó con un cliente del Dragon. */
  id_cliente_convertido?: string | null;
  cliente_convertido_codigo?: string | null;
  cliente_convertido_nombre?: string | null;
};

/**
 * Alta / edición de un prospecto. Solo el nombre es obligatorio; la
 * situación fiscal arranca en Consumidor Final y define el IVA de la
 * cotización igual que con los clientes.
 */
export function ProspectoForm({
  inicial,
  onGuardado,
  onCancelar,
}: {
  inicial?: Partial<Prospecto> | null;
  onGuardado: (p: Prospecto) => void;
  onCancelar?: () => void;
}) {
  const [pendiente, iniciar] = useTransition();
  const [v, setV] = useState({
    nombre: inicial?.nombre ?? "",
    contacto: inicial?.contacto ?? "",
    telefono: inicial?.telefono ?? "",
    email: inicial?.email ?? "",
    cuit: inicial?.cuit ?? "",
    condicion_iva: (inicial?.condicion_iva ?? "consumidor_final") as CondicionIva,
    observaciones: inicial?.observaciones ?? "",
  });
  const set = (k: keyof typeof v, x: string) => setV((p) => ({ ...p, [k]: x }));

  function guardar() {
    if (!v.nombre.trim()) return void toast.error("Falta el nombre o la razón social.");
    iniciar(async () => {
      const r = await guardarProspecto({ id_prospecto: inicial?.id_prospecto ?? null, ...v });
      if (!r.ok || !r.datos) return void toast.error(r.ok ? "No se pudo guardar." : r.error);
      toast.success(inicial?.id_prospecto ? "Prospecto guardado." : "Prospecto creado.");
      onGuardado({
        id_prospecto: r.datos.id,
        nombre: v.nombre.trim(),
        contacto: v.contacto.trim() || null,
        telefono: v.telefono.trim() || null,
        email: v.email.trim() || null,
        cuit: v.cuit.trim() || null,
        condicion_iva: v.condicion_iva,
        observaciones: v.observaciones.trim() || null,
      });
    });
  }

  return (
    <div className="space-y-3 rounded-md border border-dashed border-hud-cyan/50 bg-hud-cyan-soft/10 p-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="pr-nombre">Nombre o razón social *</Label>
          <Input id="pr-nombre" value={v.nombre} onChange={(e) => set("nombre", e.target.value)} autoFocus />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pr-cond">Situación fiscal</Label>
          <select
            id="pr-cond"
            value={v.condicion_iva}
            onChange={(e) => set("condicion_iva", e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
          >
            {CONDICIONES_IVA.map((c) => (
              <option key={c.valor} value={c.valor}>
                {c.etiqueta}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="pr-contacto">Contacto</Label>
          <Input id="pr-contacto" value={v.contacto} onChange={(e) => set("contacto", e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pr-tel">Teléfono / WhatsApp</Label>
          <Input id="pr-tel" value={v.telefono} onChange={(e) => set("telefono", e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pr-mail">Mail</Label>
          <Input id="pr-mail" type="email" value={v.email} onChange={(e) => set("email", e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pr-cuit">CUIT (opcional)</Label>
          <Input id="pr-cuit" value={v.cuit} placeholder="20-12345678-9" onChange={(e) => set("cuit", e.target.value)} />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="pr-obs">Observaciones</Label>
          <Textarea id="pr-obs" rows={1} value={v.observaciones} onChange={(e) => set("observaciones", e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={guardar} disabled={pendiente}>
          <Save className="size-4" /> {pendiente ? "Guardando…" : inicial?.id_prospecto ? "Guardar prospecto" : "Crear prospecto"}
        </Button>
        {onCancelar && (
          <Button size="sm" variant="ghost" onClick={onCancelar} disabled={pendiente}>
            Cancelar
          </Button>
        )}
      </div>
    </div>
  );
}
