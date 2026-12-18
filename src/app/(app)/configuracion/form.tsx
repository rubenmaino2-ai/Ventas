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

function SelectorDragon({ nombre, etiqueta, conIva }: { nombre: string; etiqueta: string; conIva: boolean }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={nombre}>{etiqueta}</Label>
      <select
        id={nombre}
        name={nombre}
        defaultValue={conIva ? "con" : "sin"}
        className="h-9 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
      >
        <option value="sin">Sin IVA</option>
        <option value="con">Con IVA incluido</option>
      </select>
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo
              nombre="texto_precios"
              etiqueta="Precios · Responsable Inscripto"
              valor={config.texto_precios}
              ayuda="Precios sin IVA + línea de IVA. Sale en Condiciones del PDF."
            />
            <Campo
              nombre="texto_precios_con_iva"
              etiqueta="Precios · Monotributista, Consumidor Final y Exento"
              valor={config.texto_precios_con_iva ?? "Precios en pesos, IVA incluido."}
              ayuda="Precios con IVA incluido, sin línea de IVA."
            />
          </div>
        </section>

        <section className={grupo}>
          <p className={titulo}>Pedido para el Dragon (CSV)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectorDragon
              nombre="dragon_precio_con_iva_ri"
              etiqueta="Precio que recibe el Dragon · Responsable Inscripto"
              conIva={config.dragon_precio_con_iva_ri}
            />
            <SelectorDragon
              nombre="dragon_precio_con_iva_otros"
              etiqueta="Precio que recibe el Dragon · Monotributista, Consumidor Final y Exento"
              conIva={config.dragon_precio_con_iva_otros}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Según cómo esté armado el diseño de importación del Dragon. Por defecto: sin IVA.
          </p>
          <div className="space-y-1">
            <Label htmlFor="dragon_obs_max">Largo máximo de la observación (OBS) que acepta el Dragon</Label>
            <Input
              id="dragon_obs_max"
              name="dragon_obs_max"
              inputMode="numeric"
              defaultValue={config.dragon_obs_max ?? ""}
              placeholder="Sin límite"
              className="w-40"
            />
            <p className="text-xs text-muted-foreground">
              Pedidos recibidos: si la OBS no entra, va primero el PED, después la OC, los cambios y al final la
              observación general, y la pantalla avisa qué quedó afuera. Vacío = sin límite.
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="listas_precio_con_iva">Listas de precios del Dragon que vienen con IVA incluido</Label>
            <Input
              id="listas_precio_con_iva"
              name="listas_precio_con_iva"
              defaultValue={(config.listas_precio_con_iva ?? []).join(", ")}
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">
              Separadas por coma (hoy: FINAL). Las demás vienen sin IVA. Solo dice cómo está cargado el precio en el
              Dragon: si la cotización muestra el IVA incluido o aparte lo decide la situación fiscal del cliente. Se
              aplica en la próxima importación de precios.
            </p>
          </div>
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

        <section className={grupo}>
          <p className={titulo}>Asistente de resortes</p>
          <p className="text-sm text-muted-foreground">
            Carga máxima de un resorte según el diámetro del vástago: el Asistente no sugiere resortes que pasen estos topes.
          </p>
          <div className="grid gap-3 sm:grid-cols-4">
            <Campo nombre="tope_vastago_8" etiqueta="Tope vástago Ø8 (N)" valor={formatNumero(config.tope_vastago_8 ?? 650)} />
            <Campo nombre="tope_vastago_10" etiqueta="Tope Ø10 y Ø11 (N)" valor={formatNumero(config.tope_vastago_10 ?? 1000)} />
            <Campo nombre="tope_vastago_12" etiqueta="Tope Ø12,45 y Ø16 (N)" valor={formatNumero(config.tope_vastago_12 ?? 2000)} />
            <Campo
              nombre="espacio_muerto_mm"
              etiqueta="Espacio muerto del tubo (mm)"
              valor={formatNumero(config.espacio_muerto_mm ?? 30)}
              ayuda="Para calcular la progresión de cada código."
            />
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
