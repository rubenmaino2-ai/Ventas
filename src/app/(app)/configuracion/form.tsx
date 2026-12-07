"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatNumero } from "@/lib/formato";
import type { Configuracion } from "../cotizaciones/datos";
import { guardarConfiguracion } from "./actions";

function Campo({
  nombre,
  etiqueta,
  valor,
  ayuda,
  mono,
  className,
}: {
  nombre: string;
  etiqueta: string;
  valor: string | number;
  ayuda?: string;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={`space-y-1 ${className ?? ""}`}>
      <Label htmlFor={nombre}>{etiqueta}</Label>
      <Input id={nombre} name={nombre} defaultValue={String(valor)} required className={mono ? "font-mono" : undefined} />
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  );
}

export function ConfiguracionForm({ config, puedeEditar }: { config: Configuracion; puedeEditar: boolean }) {
  const [estado, accion, pendiente] = useActionState(guardarConfiguracion, null);

  useEffect(() => {
    if (estado?.ok) toast.success("Configuración guardada. Las cotizaciones nuevas toman estos valores.");
    else if (estado?.error) toast.error(estado.error);
  }, [estado]);

  const grupo = "space-y-4 rounded-md border border-hud-line bg-hud-panel p-4";
  const titulo = "text-mono-label text-xs font-bold text-muted-foreground";

  return (
    <form action={accion} className="space-y-5">
      <fieldset disabled={!puedeEditar || pendiente} className="space-y-5">
        <section className={`corner-bracket ${grupo}`}>
          <p className={titulo}>Condiciones por defecto de cada cotización</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Campo nombre="validez_dias" etiqueta="Validez (días)" valor={config.validez_dias} />
            <Campo nombre="plazo_entrega_dias" etiqueta="Plazo de entrega (días)" valor={config.plazo_entrega_dias} />
            <Campo nombre="iva_pct" etiqueta="IVA (%)" valor={formatNumero(config.iva_pct)} />
          </div>
          <Campo nombre="forma_pago" etiqueta="Forma de pago" valor={config.forma_pago} />
          <Campo
            nombre="texto_precios"
            etiqueta="Precios"
            valor={config.texto_precios}
            ayuda="Texto que sale en Condiciones del PDF."
          />
        </section>

        <section className={grupo}>
          <p className={titulo}>Datos para transferencia</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo nombre="banco" etiqueta="Banco" valor={config.banco} />
            <Campo nombre="titular" etiqueta="Titular" valor={config.titular} />
            <Campo nombre="cuenta" etiqueta="Cuenta" valor={config.cuenta} />
            <Campo nombre="cbu" etiqueta="CBU" valor={config.cbu} mono />
            <Campo nombre="alias" etiqueta="Alias" valor={config.alias} mono />
          </div>
        </section>

        <section className={grupo}>
          <p className={titulo}>Datos de la empresa para el PDF</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo nombre="empresa_direccion" etiqueta="Dirección" valor={config.empresa_direccion} />
            <Campo nombre="empresa_ciudad" etiqueta="Ciudad" valor={config.empresa_ciudad} />
            <Campo nombre="empresa_telefono" etiqueta="Teléfono" valor={config.empresa_telefono} />
            <Campo nombre="empresa_whatsapp" etiqueta="WhatsApp" valor={config.empresa_whatsapp} />
            <Campo
              nombre="empresa_email"
              etiqueta="Mail"
              valor={config.empresa_email}
              ayuda="Las respuestas a los mails de cotización llegan acá."
            />
            <Campo nombre="empresa_web" etiqueta="Web" valor={config.empresa_web} />
          </div>
        </section>
      </fieldset>

      {puedeEditar && (
        <Button type="submit" disabled={pendiente}>
          <Save className="size-4" /> {pendiente ? "Guardando…" : "Guardar configuración"}
        </Button>
      )}
    </form>
  );
}
