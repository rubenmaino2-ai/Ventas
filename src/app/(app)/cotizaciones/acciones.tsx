"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Ban,
  CheckCircle2,
  Download,
  FileDown,
  FileText,
  Mail,
  MessageCircle,
  Send,
  Trash2,
  Undo2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { EstadoCotizacion } from "@/lib/cotizaciones";
import {
  cambiarEstado,
  darDeBaja,
  enviarPorMail,
  generarPedidoDragon,
  marcarPrueba,
  prepararWhatsapp,
  registrarEnvio,
  type Resultado,
} from "./actions";

/**
 * Botones de una cotización: PDF, mail, WhatsApp, respuesta del cliente,
 * pedido para el Dragon, prueba y borrar. En Borrador, `antesDe` guarda el
 * formulario primero (si falla, no sigue).
 */
export function AccionesCotizacion({
  id,
  codigo,
  estado,
  contactoEmail,
  esPrueba,
  antesDe,
  bloqueado = false,
}: {
  id: string;
  codigo: string;
  estado: EstadoCotizacion;
  contactoEmail: string | null;
  esPrueba: boolean;
  antesDe?: () => Promise<boolean>;
  bloqueado?: boolean;
}) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [dialogo, setDialogo] = useState<null | "mail" | "rechazo">(null);
  const [mail, setMail] = useState(contactoEmail ?? "");
  const [motivo, setMotivo] = useState("");

  const borrador = estado === "borrador";
  const sePuedeEnviar = ["borrador", "enviada", "vencida", "aprobada", "esperando_alta"].includes(estado);
  const esperaAlta = estado === "esperando_alta";
  const esperaRespuesta = estado === "enviada" || estado === "vencida";
  const ocupado = pendiente || bloqueado;

  async function preparar() {
    return antesDe ? antesDe() : true;
  }

  function correr(accion: () => Promise<Resultado<unknown>>, exito?: string, despues?: () => void) {
    iniciar(async () => {
      if (!(await preparar())) return;
      const r = await accion();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(r.mensaje ?? exito ?? "Listo.");
      despues?.();
      router.refresh();
    });
  }

  function abrirPdf(descargar: boolean) {
    // La ventana se abre en el click (si no, el navegador la bloquea) y se
    // carga después de guardar.
    const ventana = descargar ? null : window.open("about:blank", "_blank");
    iniciar(async () => {
      if (!(await preparar())) {
        ventana?.close();
        return;
      }
      const url = `/cotizaciones/${id}/pdf${descargar ? "?descargar=1" : ""}`;
      if (ventana) ventana.location.href = url;
      else window.location.href = url;
    });
  }

  function whatsapp() {
    const ventana = window.open("about:blank", "_blank");
    iniciar(async () => {
      if (!(await preparar())) {
        ventana?.close();
        return;
      }
      const r = await prepararWhatsapp(id);
      if (!r.ok || !r.datos) {
        ventana?.close();
        toast.error(r.ok ? "No se pudo armar el link." : r.error);
        return;
      }
      if (ventana) ventana.location.href = r.datos.link;
      else window.open(r.datos.link, "_blank");
      toast.success(borrador ? "Marcada como enviada. Adjuntá el PDF en WhatsApp." : "Abriendo WhatsApp.");
      router.refresh();
    });
  }

  function pedidoDragon() {
    iniciar(async () => {
      const r = await generarPedidoDragon(id);
      if (!r.ok || !r.datos) {
        toast.error(r.ok ? "No se pudo generar el pedido." : r.error);
        return;
      }
      const blob = new Blob([r.datos.contenido], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = r.datos.nombre;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Descargado ${r.datos.nombre}. Importalo en el Dragon (diseño 00PEDIDO).`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => abrirPdf(false)} disabled={ocupado}>
          <FileText className="size-4" /> Ver PDF
        </Button>
        <Button variant="outline" onClick={() => abrirPdf(true)} disabled={ocupado}>
          <Download className="size-4" /> Descargar PDF
        </Button>
        {sePuedeEnviar && (
          <>
            <Button onClick={() => setDialogo("mail")} disabled={ocupado}>
              <Mail className="size-4" /> Enviar por mail
            </Button>
            <Button variant="outline" onClick={whatsapp} disabled={ocupado}>
              <MessageCircle className="size-4" /> Compartir por WhatsApp
            </Button>
          </>
        )}
        {borrador && (
          <Button
            variant="ghost"
            onClick={() => correr(() => registrarEnvio(id, "manual"), "Marcada como enviada.")}
            disabled={ocupado}
          >
            <Send className="size-4" /> Marcar como enviada
          </Button>
        )}
      </div>

      {(esperaRespuesta || esperaAlta || estado === "aprobada" || estado === "rechazada" || estado === "pedido_generado") && (
        <div className="flex flex-wrap gap-2 border-t border-hud-line pt-3">
          {esperaRespuesta && (
            <>
              <Button
                className="bg-hud-ok text-hud-bg hover:bg-hud-ok/90"
                onClick={() => correr(() => cambiarEstado(id, "aprobada"), "Cotización aprobada.")}
                disabled={ocupado}
              >
                <CheckCircle2 className="size-4" /> Aprobada
              </Button>
              <Button variant="destructive" onClick={() => setDialogo("rechazo")} disabled={ocupado}>
                <XCircle className="size-4" /> Rechazada
              </Button>
            </>
          )}
          {estado === "aprobada" && (
            <Button onClick={pedidoDragon} disabled={ocupado} className="bg-hud-blue text-white hover:bg-hud-blue/90">
              <FileDown className="size-4" /> Generar pedido para Dragon
            </Button>
          )}
          {esperaAlta && (
            <>
              <Button disabled className="bg-hud-blue text-white">
                <FileDown className="size-4" /> Generar pedido para Dragon
              </Button>
              <p className="flex items-center text-xs text-hud-warn">
                Bloqueado: faltan códigos de productos a desarrollar (ver el bloque de arriba).
              </p>
            </>
          )}
          {estado === "pedido_generado" && (
            <Button variant="outline" onClick={pedidoDragon} disabled={ocupado}>
              <FileDown className="size-4" /> Volver a bajar el pedido (CSV)
            </Button>
          )}
          {(estado === "aprobada" || esperaAlta || estado === "rechazada") && (
            <Button
              variant="ghost"
              onClick={() => correr(() => cambiarEstado(id, "enviada"), "Respuesta deshecha: vuelve a Enviada.")}
              disabled={ocupado}
            >
              <Undo2 className="size-4" /> Deshacer respuesta
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 border-t border-hud-line pt-3 text-sm">
        <label className="flex items-center gap-2 text-muted-foreground">
          <Switch
            checked={esPrueba}
            disabled={ocupado}
            onCheckedChange={(v) => correr(() => marcarPrueba(id, v), v ? "Marcada como prueba." : "Ya no es prueba.")}
          />
          Es de prueba
        </label>
        {borrador && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={ocupado}
            onClick={() => {
              if (!confirm(`¿Borrar ${codigo}? Es un borrador: queda dado de baja.`)) return;
              iniciar(async () => {
                const r = await darDeBaja(id);
                if (!r.ok) return void toast.error(r.error);
                toast.success(`${codigo} borrada.`);
                router.push("/cotizaciones");
              });
            }}
          >
            <Trash2 className="size-4" /> Borrar borrador
          </Button>
        )}
      </div>

      <Dialog open={dialogo === "mail"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enviar {codigo} por mail</DialogTitle>
            <DialogDescription>
              Sale con el PDF adjunto. Las respuestas llegan al mail de ventas.
              {borrador && " Al enviarse pasa a Enviada y queda congelada."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="mail-destino">Para</Label>
            <Input
              id="mail-destino"
              type="email"
              value={mail}
              onChange={(e) => setMail(e.target.value)}
              placeholder="contacto@cliente.com"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button
              disabled={ocupado || !mail.trim()}
              onClick={() => correr(() => enviarPorMail(id, mail), undefined, () => setDialogo(null))}
            >
              <Mail className="size-4" /> {pendiente ? "Enviando…" : "Enviar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogo === "rechazo"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{codigo} rechazada</DialogTitle>
            <DialogDescription>Opcional: por qué no avanzó (precio, plazo, otro proveedor…).</DialogDescription>
          </DialogHeader>
          <Textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo" />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={ocupado}
              onClick={() =>
                correr(() => cambiarEstado(id, "rechazada", motivo), "Marcada como rechazada.", () => setDialogo(null))
              }
            >
              <Ban className="size-4" /> Marcar rechazada
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
