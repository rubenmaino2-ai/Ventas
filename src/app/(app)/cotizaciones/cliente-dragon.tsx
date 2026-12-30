"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { esCodigoDragon } from "@/lib/dragon/cliente";
import { Button } from "@/components/ui/button";

/** Lo que devuelve ventas.buscar_clientes (los del Dragon vienen primero). */
export type ClienteBuscado = {
  id_cliente: string;
  codigo: string;
  razon_social: string;
  ciudad: string | null;
  /** Solo en los prospectos: el cliente del Dragon que se le parece. */
  parecido_id?: string | null;
  parecido_codigo?: string | null;
  parecido_razon_social?: string | null;
};

/** Marca de los códigos "P…": no están en el Dragon. */
export function MarcaProspecto({ codigo }: { codigo: string | null | undefined }) {
  if (!codigo || esCodigoDragon(codigo)) return null;
  return (
    <span className="ml-1.5 rounded bg-hud-warn/15 px-1.5 py-0.5 text-[10px] font-bold text-hud-warn">
      Prospecto (no está en el Dragon)
    </span>
  );
}

/** Un renglón del buscador de clientes. */
export function OpcionCliente({ cliente: c }: { cliente: ClienteBuscado }) {
  return (
    <span>
      <span className="font-mono text-hud-cyan">{c.codigo}</span> {c.razon_social}
      {c.ciudad && <span className="text-muted-foreground"> · {c.ciudad}</span>}
      <MarcaProspecto codigo={c.codigo} />
      {c.parecido_codigo && (
        <span className="block text-xs text-hud-warn">
          Se parece a {c.parecido_codigo} {c.parecido_razon_social}, que sí está en el Dragon.
        </span>
      )}
    </span>
  );
}

/**
 * Aviso debajo de un cliente elegido que no está en el Dragon. Si hay uno
 * del Dragon con nombre parecido, ofrece usarlo. Con un cliente del Dragon
 * no muestra nada.
 */
export function AvisoProspectoDragon({
  idCliente,
  codigo,
  onUsar,
}: {
  idCliente: string;
  codigo: string | null;
  onUsar?: (c: ClienteBuscado) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [hallado, setHallado] = useState<{ de: string; cliente: ClienteBuscado | null } | null>(null);
  const esProspecto = !!codigo && !esCodigoDragon(codigo);

  useEffect(() => {
    if (!esProspecto) return;
    let vigente = true;
    supabase
      .schema("ventas")
      .rpc("cliente_dragon_parecido", { p_id_cliente: idCliente })
      .then(({ data }: { data: unknown[] | null }) => {
        if (vigente) setHallado({ de: idCliente, cliente: ((data ?? []) as ClienteBuscado[])[0] ?? null });
      });
    return () => {
      vigente = false;
    };
  }, [esProspecto, idCliente, supabase]);

  if (!esProspecto) return null;
  const parecido = hallado?.de === idCliente ? hallado.cliente : null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-hud-warn/50 bg-hud-warn/10 px-3 py-2 text-sm text-hud-warn">
      <CircleAlert className="size-4 shrink-0" />
      <span>
        {codigo} es un prospecto de Gestión: no está en el Dragon y no se le puede generar el pedido.
        {parecido && " ¿No será este?"}
      </span>
      {parecido && onUsar && (
        <Button size="sm" variant="outline" onClick={() => onUsar(parecido)}>
          Usar {parecido.codigo} {parecido.razon_social}
          {parecido.ciudad ? ` · ${parecido.ciudad}` : ""}
        </Button>
      )}
    </div>
  );
}
