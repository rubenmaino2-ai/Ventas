"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, Download, FilePlus2, FileText, Mail, MessageCircle, Pencil, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { Buscador } from "../../cotizaciones/buscador";
import { bajaFicha, cambiarDestinatario, marcarPruebaFicha } from "../actions";
import { useEnvioFicha } from "../envio";

type DatosCliente = {
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string;
  contacto: string;
  contacto_telefono: string;
  contacto_email: string;
};
type ClienteBusqueda = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null };

/** Botones de una ficha guardada: PDF, mail, WhatsApp, cotización, editar, duplicar, prueba y baja. */
export function AccionesFicha({
  id,
  codigo,
  enviada,
  esPrueba,
  cotizacion,
  cliente,
}: {
  id: string;
  codigo: string;
  enviada: boolean;
  esPrueba: boolean;
  cotizacion: { id: string; codigo: string } | null;
  cliente: DatosCliente;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [pendiente, iniciar] = useTransition();
  const [dialogo, setDialogo] = useState<null | "baja" | "cliente">(null);
  const [c, setC] = useState<DatosCliente>(cliente);
  const envio = useEnvioFicha();
  const obtenerId = async () => id;

  const buscarClientes = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as ClienteBusqueda[];
    },
    [supabase]
  );

  function guardarCliente() {
    iniciar(async () => {
      const r = await cambiarDestinatario(id, {
        id_cliente: c.id_cliente,
        cliente_nombre: c.cliente_nombre,
        contacto: c.contacto,
        contacto_telefono: c.contacto_telefono,
        contacto_email: c.contacto_email,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.mensaje ?? "Guardado.");
      setDialogo(null);
      router.refresh();
    });
  }

  const ocupado = pendiente || envio.pendiente;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" asChild>
          <a href={`/fichas/${id}/pdf`} target="_blank" rel="noopener">
            <FileText className="size-4" /> Ver PDF
          </a>
        </Button>
        <Button variant="outline" asChild>
          <a href={`/fichas/${id}/pdf?descargar=1`}>
            <Download className="size-4" /> Descargar PDF
          </a>
        </Button>
        <Button onClick={() => envio.abrirMail(obtenerId, cliente.contacto_email)} disabled={ocupado}>
          <Mail className="size-4" /> Enviar por mail
        </Button>
        <Button variant="outline" onClick={() => envio.whatsapp(obtenerId)} disabled={ocupado}>
          <MessageCircle className="size-4" /> Compartir por WhatsApp
        </Button>
        {cotizacion ? (
          <Button variant="secondary" asChild>
            <Link href={`/cotizaciones/${cotizacion.id}`}>
              <FileText className="size-4" /> Ver {cotizacion.codigo}
            </Link>
          </Button>
        ) : (
          <Button variant="secondary" asChild title={cliente.id_cliente ? undefined : "Sin cliente del Dragon: se cotiza como prospecto"}>
            <Link href={`/cotizaciones/nueva?ficha=${id}`}>
              <FilePlus2 className="size-4" /> Crear cotización
            </Link>
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!enviada && (
          <Button variant="ghost" size="sm" asChild>
            <Link href={`/fichas/nueva?editar=${id}`}>
              <Pencil className="size-4" /> Editar
            </Link>
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link href={`/fichas/nueva?duplicar=${id}`}>
            <Copy className="size-4" /> Duplicar
          </Link>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDialogo("cliente")}>
          <UserRound className="size-4" /> Para quién
        </Button>
        <label className="flex items-center gap-2 px-2 text-sm text-muted-foreground">
          <Switch
            checked={esPrueba}
            disabled={ocupado}
            onCheckedChange={(v) =>
              iniciar(async () => {
                const r = await marcarPruebaFicha(id, v);
                if (!r.ok) toast.error(r.error);
                else toast.success(r.mensaje ?? "Listo.");
                router.refresh();
              })
            }
          />
          De prueba
        </label>
        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDialogo("baja")}>
          <Trash2 className="size-4" /> Dar de baja
        </Button>
      </div>

      {envio.dialogos}

      <Dialog open={dialogo === "baja"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Dar de baja {codigo}?</DialogTitle>
            <DialogDescription>
              Deja de verse en la lista. No se borra: queda en la base con su historial. El número no se vuelve a usar.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={ocupado}
              onClick={() =>
                iniciar(async () => {
                  const r = await bajaFicha(id);
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(r.mensaje ?? "Dada de baja.");
                  router.push("/fichas");
                })
              }
            >
              <Trash2 className="size-4" /> Dar de baja
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogo === "cliente"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Para quién</DialogTitle>
            <DialogDescription>Se puede cambiar aunque ya se haya enviado. El mensaje sale a nombre del contacto.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {c.id_cliente ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-hud-line px-3 py-2 text-sm">
                <span>
                  <span className="font-mono text-hud-cyan">{c.cliente_codigo}</span> {c.cliente_nombre}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setC({ ...c, id_cliente: null, cliente_codigo: null })}>
                  Cambiar
                </Button>
              </div>
            ) : (
              <>
                <Buscador<ClienteBusqueda>
                  placeholder="Buscar cliente…"
                  buscar={buscarClientes}
                  clave={(x) => x.id_cliente}
                  render={(x) => (
                    <span>
                      <span className="font-mono text-hud-cyan">{x.codigo}</span> {x.razon_social}
                    </span>
                  )}
                  onElegir={(x) => setC({ ...c, id_cliente: x.id_cliente, cliente_codigo: x.codigo, cliente_nombre: x.razon_social })}
                />
                <Input
                  placeholder="…o solo el nombre de la empresa"
                  value={c.cliente_nombre}
                  onChange={(e) => setC({ ...c, cliente_nombre: e.target.value })}
                />
              </>
            )}
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="grid gap-1 text-sm">
                A nombre de
                <Input value={c.contacto} onChange={(e) => setC({ ...c, contacto: e.target.value })} />
              </label>
              <label className="grid gap-1 text-sm">
                Teléfono
                <Input value={c.contacto_telefono} onChange={(e) => setC({ ...c, contacto_telefono: e.target.value })} />
              </label>
              <label className="grid gap-1 text-sm">
                Mail
                <Input value={c.contacto_email} onChange={(e) => setC({ ...c, contacto_email: e.target.value })} />
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button onClick={guardarCliente} disabled={ocupado}>
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
