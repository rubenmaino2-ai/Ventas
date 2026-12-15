"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, Download, FilePlus2, FileText, Mail, MessageCircle, Pencil, Share2, Trash2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { base64ABytes, comparteArchivos } from "@/lib/compartir";
import { Buscador } from "../../cotizaciones/buscador";
import {
  bajaAsistencia,
  cambiarCliente,
  enviarInstructivoPorMail,
  marcarPruebaAsistencia,
  prepararWhatsappInstructivo,
  registrarEnvioWhatsapp,
} from "../actions";

type DatosCliente = {
  id_cliente: string | null;
  cliente_codigo: string | null;
  cliente_nombre: string;
  contacto: string;
  contacto_telefono: string;
  contacto_email: string;
};
type ClienteBusqueda = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null };

/**
 * Botones de una asistencia: PDF, mail, WhatsApp (igual que la cotización),
 * editar (si no se envió), duplicar, crear cotización, prueba, baja y datos
 * del cliente.
 */
export function AccionesAsistencia({
  id,
  codigo,
  enviada,
  esPrueba,
  contactoEmail,
  cotizacion,
  cliente,
}: {
  id: string;
  codigo: string;
  enviada: boolean;
  esPrueba: boolean;
  contactoEmail: string | null;
  cotizacion: { id: string; codigo: string } | null;
  cliente: DatosCliente;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [pendiente, iniciar] = useTransition();
  const [dialogo, setDialogo] = useState<null | "mail" | "baja" | "cliente" | "compartir" | "sin-cliente">(null);
  const [mail, setMail] = useState(contactoEmail ?? "");
  const [listo, setListo] = useState<{ archivo: File; texto: string } | null>(null);
  const [c, setC] = useState<DatosCliente>(cliente);

  const buscarClientes = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as ClienteBusqueda[];
    },
    [supabase]
  );

  async function compartir(x: { archivo: File; texto: string }) {
    try {
      await navigator.share({ files: [x.archivo], text: x.texto, title: x.archivo.name });
    } catch (e) {
      const nombre = (e as DOMException)?.name;
      if (nombre === "AbortError") return;
      if (nombre === "NotAllowedError") {
        setListo(x);
        setDialogo("compartir");
        return;
      }
      toast.error(`No se pudo compartir: ${(e as Error)?.message ?? "error del navegador"}`);
      return;
    }
    setListo(null);
    setDialogo(null);
    const r = await registrarEnvioWhatsapp(id);
    if (!r.ok) toast.error(`Se compartió, pero no se pudo registrar el envío: ${r.error}`);
    else toast.success("Compartido.");
    router.refresh();
  }

  /** Celular: menú del sistema con el PDF. PC: WhatsApp con el link corto. */
  function whatsapp() {
    if (comparteArchivos()) {
      iniciar(async () => {
        const r = await prepararWhatsappInstructivo(id, "archivo");
        if (!r.ok || !r.datos?.pdf) {
          toast.error(r.ok ? "No se pudo armar el PDF." : r.error);
          return;
        }
        const archivo = new File([base64ABytes(r.datos.pdf)], r.datos.nombre, { type: "application/pdf" });
        await compartir({ archivo, texto: r.datos.texto });
      });
      return;
    }
    const ventana = window.open("about:blank", "_blank");
    iniciar(async () => {
      const r = await prepararWhatsappInstructivo(id, "link");
      if (!r.ok || !r.datos?.link) {
        ventana?.close();
        toast.error(r.ok ? "No se pudo armar el link." : r.error);
        return;
      }
      if (ventana) ventana.location.href = r.datos.link;
      else window.open(r.datos.link, "_blank");
      toast.success("Abriendo WhatsApp. El mensaje lleva el link al instructivo.");
      router.refresh();
    });
  }

  function mandarMail() {
    iniciar(async () => {
      const r = await enviarInstructivoPorMail(id, mail);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(r.mensaje ?? "Mail enviado.");
      setDialogo(null);
      router.refresh();
    });
  }

  function guardarCliente() {
    iniciar(async () => {
      const r = await cambiarCliente(id, {
        id_cliente: c.id_cliente,
        cliente_nombre: c.cliente_nombre,
        contacto: c.contacto,
        contacto_telefono: c.contacto_telefono,
        contacto_email: c.contacto_email,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(r.mensaje ?? "Guardado.");
      setDialogo(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" asChild>
          <a href={`/asistente/${id}/pdf`} target="_blank" rel="noopener">
            <FileText className="size-4" /> Ver PDF
          </a>
        </Button>
        <Button variant="outline" asChild>
          <a href={`/asistente/${id}/pdf?descargar=1`}>
            <Download className="size-4" /> Descargar PDF
          </a>
        </Button>
        <Button onClick={() => setDialogo("mail")} disabled={pendiente}>
          <Mail className="size-4" /> Enviar por mail
        </Button>
        <Button variant="outline" onClick={whatsapp} disabled={pendiente}>
          <MessageCircle className="size-4" /> Compartir por WhatsApp
        </Button>
        {cotizacion ? (
          <Button variant="secondary" asChild>
            <Link href={`/cotizaciones/${cotizacion.id}`}>
              <FileText className="size-4" /> Ver {cotizacion.codigo}
            </Link>
          </Button>
        ) : cliente.id_cliente ? (
          <Button variant="secondary" asChild>
            <Link href={`/cotizaciones/nueva?asistencia=${id}`}>
              <FilePlus2 className="size-4" /> Crear cotización
            </Link>
          </Button>
        ) : (
          // Cotizar pide un cliente del Dragon; el instructivo no.
          <Button variant="secondary" onClick={() => setDialogo("sin-cliente")}>
            <FilePlus2 className="size-4" /> Crear cotización
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!enviada && (
          <Button variant="ghost" size="sm" asChild>
            <Link href={`/asistente/nuevo?editar=${id}`}>
              <Pencil className="size-4" /> Editar
            </Link>
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <Link href={`/asistente/nuevo?duplicar=${id}`}>
            <Copy className="size-4" /> Duplicar
          </Link>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDialogo("cliente")}>
          <UserRound className="size-4" /> Cliente y contacto
        </Button>
        <label className="flex items-center gap-2 px-2 text-sm text-muted-foreground">
          <Switch
            checked={esPrueba}
            disabled={pendiente}
            onCheckedChange={(v) =>
              iniciar(async () => {
                const r = await marcarPruebaAsistencia(id, v);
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

      <Dialog open={dialogo === "mail"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enviar {codigo} por mail</DialogTitle>
            <DialogDescription>Sale con el instructivo en PDF adjunto. Las respuestas llegan al mail de ventas.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="mail">Para</Label>
            <Input id="mail" type="email" value={mail} onChange={(e) => setMail(e.target.value)} autoFocus />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button onClick={mandarMail} disabled={pendiente}>
              <Mail className="size-4" /> Enviar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogo === "compartir"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>PDF listo</DialogTitle>
            <DialogDescription>Tocá para abrir el menú de compartir y elegí WhatsApp.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => listo && compartir(listo)}>
              <Share2 className="size-4" /> Compartir ahora
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogo === "sin-cliente"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Falta el cliente</DialogTitle>
            <DialogDescription>
              Para cotizar hay que cargarlo primero en el Dragon. El instructivo se puede mandar igual.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Si ya está en el Dragon, buscalo en &quot;Cliente y contacto&quot; y después tocá de nuevo Crear cotización.
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cerrar
            </Button>
            <Button onClick={() => setDialogo("cliente")}>
              <UserRound className="size-4" /> Buscar el cliente
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
              disabled={pendiente}
              onClick={() =>
                iniciar(async () => {
                  const r = await bajaAsistencia(id);
                  if (!r.ok) {
                    toast.error(r.error);
                    return;
                  }
                  toast.success(r.mensaje ?? "Dada de baja.");
                  router.push("/asistente");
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
            <DialogTitle>Cliente y contacto</DialogTitle>
            <DialogDescription>Se puede cambiar aunque ya se haya enviado. El instructivo sale a nombre del contacto.</DialogDescription>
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
                  placeholder="…o solo el nombre"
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
            <Button onClick={guardarCliente} disabled={pendiente}>
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
