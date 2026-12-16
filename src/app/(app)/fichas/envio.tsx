"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Mail, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { base64ABytes, comparteArchivos } from "@/lib/compartir";
import { enviarFichaPorMail, prepararWhatsappFicha, registrarEnvioWhatsappFicha } from "./actions";

/**
 * Envío de una ficha por mail o WhatsApp, igual que el instructivo y la
 * cotización. `obtenerId` devuelve el id de la ficha (en el editor, la
 * guarda primero: mirar o descargar no la guarda, enviarla sí).
 */
export function useEnvioFicha({ alTerminar }: { alTerminar?: (id: string) => void } = {}) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [dialogo, setDialogo] = useState<null | "mail" | "compartir">(null);
  const [mail, setMail] = useState("");
  const [listo, setListo] = useState<{ archivo: File; texto: string; id: string } | null>(null);
  const [obtener, setObtener] = useState<null | (() => Promise<string | null>)>(null);

  async function compartir(x: { archivo: File; texto: string; id: string }) {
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
    const r = await registrarEnvioWhatsappFicha(x.id);
    if (!r.ok) toast.error(`Se compartió, pero no se pudo registrar el envío: ${r.error}`);
    else toast.success("Compartido.");
    if (alTerminar) alTerminar(x.id);
    else router.refresh();
  }

  /** Celular: menú del sistema con el PDF. PC: WhatsApp con el link corto. */
  function whatsapp(obtenerId: () => Promise<string | null>) {
    if (comparteArchivos()) {
      iniciar(async () => {
        const id = await obtenerId();
        if (!id) return;
        const r = await prepararWhatsappFicha(id, "archivo");
        if (!r.ok || !r.datos?.pdf) {
          toast.error(r.ok ? "No se pudo armar el PDF." : r.error);
          return;
        }
        const archivo = new File([base64ABytes(r.datos.pdf)], r.datos.nombre, { type: "application/pdf" });
        await compartir({ archivo, texto: r.datos.texto, id });
      });
      return;
    }
    const ventana = window.open("about:blank", "_blank");
    iniciar(async () => {
      const id = await obtenerId();
      if (!id) {
        ventana?.close();
        return;
      }
      const r = await prepararWhatsappFicha(id, "link");
      if (!r.ok || !r.datos?.link) {
        ventana?.close();
        toast.error(r.ok ? "No se pudo armar el link." : r.error);
        return;
      }
      if (ventana) ventana.location.href = r.datos.link;
      else window.open(r.datos.link, "_blank");
      toast.success("Abriendo WhatsApp. El mensaje lleva el link a la ficha.");
      if (alTerminar) alTerminar(id);
      else router.refresh();
    });
  }

  function abrirMail(obtenerId: () => Promise<string | null>, destino: string | null) {
    setMail(destino ?? "");
    setObtener(() => obtenerId);
    setDialogo("mail");
  }

  function mandarMail() {
    if (!obtener) return;
    iniciar(async () => {
      const id = await obtener();
      if (!id) return;
      const r = await enviarFichaPorMail(id, mail);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(r.mensaje ?? "Mail enviado.");
      setDialogo(null);
      if (alTerminar) alTerminar(id);
      else router.refresh();
    });
  }

  const dialogos = (
    <>
      <Dialog open={dialogo === "mail"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enviar la ficha por mail</DialogTitle>
            <DialogDescription>Sale con la ficha en PDF adjunta. Las respuestas llegan al mail de ventas.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="mail-ficha">Para</Label>
            <Input id="mail-ficha" type="email" value={mail} onChange={(e) => setMail(e.target.value)} autoFocus />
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
    </>
  );

  return { whatsapp, abrirMail, dialogos, pendiente, iniciar };
}
