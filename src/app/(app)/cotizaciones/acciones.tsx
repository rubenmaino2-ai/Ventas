"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Ban,
  CheckCircle2,
  Copy,
  PencilLine,
  Download,
  FileDown,
  FileText,
  Mail,
  MessageCircle,
  Send,
  Trash2,
  Share2,
  Undo2,
  Link2,
  XCircle,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { claveDiaActual } from "@/lib/fechas";
import { formatFechaISO, sumarDias } from "@/lib/formato";
import { Buscador } from "./buscador";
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
  anularCotizacion,
  cambiarEstado,
  corregirCotizacion,
  eliminarCotizacion,
  enviarPorMail,
  generarPedidoDragon,
  marcarPrueba,
  prepararWhatsapp,
  registrarEnvio,
  vincularProspecto,
  type Resultado,
} from "./actions";
import { base64ABytes, comparteArchivos } from "@/lib/compartir";

/**
 * Botones de una cotización: PDF, mail, WhatsApp, respuesta del cliente,
 * pedido para el Dragon, prueba, eliminar y anular. En Borrador, `antesDe`
 * guarda el formulario primero (si falla, no sigue).
 */

/** PDF listo para compartir con el menú del sistema (Web Share API). */
type Compartible = { archivo: File; texto: string };

type ClienteDragon = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null; cuit?: string | null; motivo?: string };

export function AccionesCotizacion({
  id,
  codigo,
  estado,
  contactoEmail,
  esPrueba,
  antesDe,
  bloqueado = false,
  plazoDias = 0,
  fechaEntregaPedido = null,
  prospecto = null,
  idCorrige = null,
}: {
  id: string;
  codigo: string;
  estado: EstadoCotizacion;
  contactoEmail: string | null;
  esPrueba: boolean;
  antesDe?: () => Promise<boolean>;
  bloqueado?: boolean;
  /** Plazo de entrega de la cotización: la fecha del pedido sale de hoy + plazo. */
  plazoDias?: number;
  /** Fecha de entrega del último pedido generado (para volver a bajarlo). */
  fechaEntregaPedido?: string | null;
  /** Cotización a un prospecto todavía no vinculado con un cliente del Dragon. */
  prospecto?: { nombre: string; cuit: string | null } | null;
  /** Revisión (COT-0012-R1): a cuál corrige. Al eliminarla, la original vuelve a su estado. */
  idCorrige?: string | null;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [pendiente, iniciar] = useTransition();
  const [dialogo, setDialogo] = useState<
    null | "mail" | "rechazo" | "anular" | "compartir" | "pedido" | "vincular"
  >(null);
  const [fechaPedido, setFechaPedido] = useState("");
  const [sugeridos, setSugeridos] = useState<ClienteDragon[] | null>(null);
  const [elegido, setElegido] = useState<ClienteDragon | null>(null);
  const [mail, setMail] = useState(contactoEmail ?? "");
  const [motivo, setMotivo] = useState("");
  const [motivoAnulacion, setMotivoAnulacion] = useState("");
  const [listo, setListo] = useState<Compartible | null>(null);

  const borrador = estado === "borrador";
  const sePuedeEnviar = ["borrador", "enviada", "vencida", "aprobada", "esperando_alta"].includes(estado);
  const esperaAlta = estado === "esperando_alta";
  const esperaRespuesta = estado === "enviada" || estado === "vencida";
  const sePuedeAnular = ["enviada", "aprobada", "esperando_alta", "rechazada", "vencida"].includes(estado);
  const tienePedido = estado === "pedido_generado" || estado === "convertida";
  const sePuedeEliminar = (borrador || esPrueba) && estado !== "reemplazada";
  // Corregir: crea la revisión (COT-0012-R1). Desde una reemplazada abre la última.
  const sePuedeCorregir = ["enviada", "vencida", "rechazada", "aprobada", "esperando_alta", "reemplazada"].includes(estado);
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

  /** Revisión: COT-0012 → COT-0012-R1 en Borrador (o abre la que ya está en Borrador). */
  function corregir() {
    if (estado !== "reemplazada" && !confirm(
      `¿Corregir ${codigo}? Se crea una revisión en Borrador con todo copiado y ${codigo} pasa a "Reemplazada". Lo que ya se envió no cambia.`
    )) return;
    iniciar(async () => {
      const r = await corregirCotizacion(id);
      if (!r.ok || !r.datos) return void toast.error(r.ok ? "No se pudo corregir." : r.error);
      toast.success(r.datos.nueva ? `Se creó ${r.datos.codigo}: corregila y enviala.` : `Abriendo ${r.datos.codigo} (la última revisión).`);
      router.push(`/cotizaciones/${r.datos.id}`);
    });
  }

  /** Duplicar: cotización nueva con otro número; el cliente se elige de nuevo. */
  function duplicar() {
    iniciar(async () => {
      if (!(await preparar())) return;
      router.push(`/cotizaciones/nueva?duplicar=${id}`);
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

  /**
   * Compartir por WhatsApp. Si el navegador comparte archivos, abre el menú
   * del sistema con el PDF y el texto; si no, abre WhatsApp con el texto y un
   * link al PDF (vence a los 30 días). En los dos casos, Borrador → Enviada.
   */
  function whatsapp() {
    if (comparteArchivos()) {
      iniciar(async () => {
        if (!(await preparar())) return;
        const r = await prepararWhatsapp(id, "archivo");
        if (!r.ok || !r.datos?.pdf) {
          toast.error(r.ok ? "No se pudo armar el PDF." : r.error);
          return;
        }
        const archivo = new File([base64ABytes(r.datos.pdf)], r.datos.nombre, { type: "application/pdf" });
        await compartir({ archivo, texto: r.datos.texto });
      });
      return;
    }

    // La ventana se abre en el click (si no, el navegador la bloquea).
    const ventana = window.open("about:blank", "_blank");
    iniciar(async () => {
      if (!(await preparar())) {
        ventana?.close();
        return;
      }
      const r = await prepararWhatsapp(id, "link");
      if (!r.ok || !r.datos?.link) {
        ventana?.close();
        toast.error(r.ok ? "No se pudo armar el link." : r.error);
        return;
      }
      if (ventana) ventana.location.href = r.datos.link;
      else window.open(r.datos.link, "_blank");
      toast.success(borrador ? "Marcada como enviada. El mensaje lleva el link al PDF." : "Abriendo WhatsApp.");
      router.refresh();
    });
  }

  /**
   * Abre el menú de compartir. navigator.share se llama antes de cualquier
   * await: si el navegador dice que pasó mucho desde el click, se ofrece un
   * botón "Compartir ahora".
   */
  async function compartir(c: Compartible) {
    try {
      await navigator.share({ files: [c.archivo], text: c.texto, title: c.archivo.name });
    } catch (e) {
      const nombre = (e as DOMException)?.name;
      if (nombre === "AbortError") return; // canceló: no se marca nada
      if (nombre === "NotAllowedError") {
        setListo(c);
        setDialogo("compartir");
        return;
      }
      toast.error(`No se pudo compartir: ${(e as Error)?.message ?? "error del navegador"}`);
      return;
    }
    setListo(null);
    setDialogo(null);
    const r = await registrarEnvio(id, "whatsapp");
    if (!r.ok) toast.error(`Se compartió, pero no se pudo marcar como enviada: ${r.error}`);
    else toast.success(borrador ? "Compartida: pasó a Enviada." : "Compartida.");
    router.refresh();
  }

  /** Paso de confirmación: fecha de entrega = hoy + plazo (o la del último pedido), editable. */
  function abrirPedido() {
    const hoy = claveDiaActual();
    const anterior = fechaEntregaPedido && fechaEntregaPedido >= hoy ? fechaEntregaPedido : null;
    setFechaPedido(anterior ?? sumarDias(hoy, plazoDias));
    setDialogo("pedido");
  }

  function abrirVincular() {
    setElegido(null);
    setSugeridos(null);
    setDialogo("vincular");
    supabase
      .schema("ventas")
      .rpc("sugerir_clientes_prospecto", { p_id_cotizacion: id })
      .then(({ data, error }: { data: unknown[] | null; error: { message: string } | null }) => {
        if (error) toast.error(error.message);
        setSugeridos((data ?? []) as ClienteDragon[]);
      });
  }

  async function buscarClientes(texto: string) {
    const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
    if (error) toast.error(error.message);
    return (data ?? []) as ClienteDragon[];
  }

  function pedidoDragon() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaPedido)) return void toast.error("Elegí la fecha de entrega.");
    iniciar(async () => {
      const r = await generarPedidoDragon(id, fechaPedido);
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
      setDialogo(null);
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
        {sePuedeCorregir && (
          <Button variant="outline" onClick={corregir} disabled={ocupado}>
            <PencilLine className="size-4" /> {estado === "reemplazada" ? "Corregir (abre la última)" : "Corregir"}
          </Button>
        )}
        <Button variant="ghost" onClick={duplicar} disabled={ocupado}>
          <Copy className="size-4" /> Duplicar
        </Button>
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
          {estado === "aprobada" && !prospecto && (
            <Button onClick={abrirPedido} disabled={ocupado} className="bg-hud-blue text-white hover:bg-hud-blue/90">
              <FileDown className="size-4" /> Generar pedido para Dragon
            </Button>
          )}
          {(estado === "aprobada" || esperaAlta) && prospecto && (
            <>
              <Button disabled className="bg-hud-blue text-white">
                <FileDown className="size-4" /> Generar pedido para Dragon
              </Button>
              <p className="flex items-center text-xs text-hud-warn">Dar de alta el cliente en el Dragon y vincularlo.</p>
            </>
          )}
          {esperaAlta && !prospecto && (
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
            <Button variant="outline" onClick={abrirPedido} disabled={ocupado}>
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

      {prospecto && !borrador && estado !== "anulada" && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-hud-warn/40 bg-hud-warn/10 p-3 text-sm">
          <p className="flex-1">
            <span className="font-semibold text-hud-warn">Prospecto:</span> {prospecto.nombre} todavía no es cliente del
            Dragon. Cuando lo den de alta y se importe, vinculalo para poder generar el pedido.
          </p>
          <Button variant="outline" onClick={abrirVincular} disabled={ocupado}>
            <Link2 className="size-4" /> Vincular con cliente del Dragon
          </Button>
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
        {sePuedeAnular && (
          <Button
            variant="ghost"
            size="sm"
            className="text-hud-warn"
            disabled={ocupado}
            onClick={() => {
              setMotivoAnulacion("");
              setDialogo("anular");
            }}
          >
            <Ban className="size-4" /> Anular
          </Button>
        )}
        {tienePedido && !esPrueba && (
          <p className="text-xs text-muted-foreground">
            Tiene pedido: para anularla, primero hay que anular el pedido en el Dragon.
          </p>
        )}
        {sePuedeEliminar && (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={ocupado}
            onClick={() => {
              const aviso = borrador
                ? `¿Eliminar ${codigo}? Se borra con sus renglones y no se puede recuperar.`
                : `¿Eliminar ${codigo}? Es de prueba: se borra con sus renglones y no se puede recuperar.`;
              const cierre = idCorrige
                ? "La cotización que corrige vuelve al estado que tenía."
                : `El número ${codigo} no se vuelve a usar.`;
              if (!confirm(`${aviso} ${cierre}`)) return;
              iniciar(async () => {
                const r = await eliminarCotizacion(id);
                if (!r.ok) return void toast.error(r.error);
                toast.success(`${codigo} eliminada.`);
                router.push(idCorrige ? `/cotizaciones/${idCorrige}` : "/cotizaciones");
              });
            }}
          >
            <Trash2 className="size-4" /> Eliminar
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
      <Dialog open={dialogo === "anular"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular {codigo}</DialogTitle>
            <DialogDescription>
              Queda en la lista como Anulada, con el motivo. No se edita, no se reenvía ni genera pedido.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="motivo-anulacion">Motivo (obligatorio)</Label>
            <Textarea
              id="motivo-anulacion"
              value={motivoAnulacion}
              onChange={(e) => setMotivoAnulacion(e.target.value)}
              placeholder="Ej.: se cargó mal el cliente, se rehízo como COT-0012…"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={ocupado || !motivoAnulacion.trim()}
              onClick={() =>
                correr(() => anularCotizacion(id, motivoAnulacion), `${codigo} anulada.`, () => setDialogo(null))
              }
            >
              <Ban className="size-4" /> Anular
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogo === "pedido"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pedido para el Dragon · {codigo}</DialogTitle>
            <DialogDescription>
              Confirmá la fecha de entrega: es hoy + el plazo de la cotización ({plazoDias} días). Con esa fecha se arman
              los montajes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="fecha-pedido">Fecha de entrega</Label>
            <Input
              id="fecha-pedido"
              type="date"
              value={fechaPedido}
              min={claveDiaActual()}
              onChange={(e) => setFechaPedido(e.target.value)}
              autoFocus
            />
            {fechaPedido && <p className="text-xs text-muted-foreground">Entrega: {formatFechaISO(fechaPedido)}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button onClick={pedidoDragon} disabled={ocupado || !fechaPedido} className="bg-hud-blue text-white hover:bg-hud-blue/90">
              <FileDown className="size-4" /> {pendiente ? "Generando…" : "Bajar el pedido (CSV)"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialogo === "vincular"} onOpenChange={(o) => !o && setDialogo(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Vincular {prospecto?.nombre} con un cliente del Dragon</DialogTitle>
            <DialogDescription>
              Elegí el cliente ya importado del Dragon. La cotización (y las otras de este prospecto) pasan a ese cliente y
              se habilita el pedido.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <p className="text-mono-label text-[11px] text-muted-foreground">Coinciden por CUIT o nombre</p>
              {sugeridos === null ? (
                <p className="text-sm text-muted-foreground">Buscando…</p>
              ) : sugeridos.length === 0 ? (
                <p className="text-sm text-muted-foreground">Ninguno parecido. Buscalo abajo.</p>
              ) : (
                <ul className="space-y-1">
                  {sugeridos.map((c) => (
                    <li key={c.id_cliente}>
                      <button
                        type="button"
                        onClick={() => setElegido(c)}
                        className={`w-full rounded-md border px-3 py-2 text-left text-sm hover:bg-white/5 ${
                          elegido?.id_cliente === c.id_cliente ? "border-hud-cyan bg-hud-cyan-soft/30" : "border-hud-line"
                        }`}
                      >
                        <span className="font-mono text-hud-cyan">{c.codigo}</span> {c.razon_social}
                        <span className="text-muted-foreground">
                          {[c.cuit ? `CUIT ${c.cuit}` : null, c.ciudad].filter(Boolean).map((x) => ` · ${x}`).join("")}
                        </span>
                        {c.motivo && (
                          <span className={`ml-2 text-xs ${c.motivo === "Mismo CUIT" ? "text-hud-ok" : "text-hud-warn"}`}>
                            {c.motivo}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="space-y-1">
              <p className="text-mono-label text-[11px] text-muted-foreground">O buscalo</p>
              <Buscador<ClienteDragon>
                placeholder="Código del Dragon o razón social…"
                buscar={buscarClientes}
                clave={(c) => c.id_cliente}
                render={(c) => (
                  <span>
                    <span className="font-mono text-hud-cyan">{c.codigo}</span> {c.razon_social}
                    {c.ciudad && <span className="text-muted-foreground"> · {c.ciudad}</span>}
                  </span>
                )}
                onElegir={setElegido}
              />
            </div>
            {elegido && (
              <p className="rounded-md border border-hud-cyan/40 bg-hud-cyan-soft/20 px-3 py-2 text-sm">
                Elegido: <span className="font-mono text-hud-cyan">{elegido.codigo}</span> {elegido.razon_social}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button
              disabled={ocupado || !elegido}
              onClick={() =>
                elegido &&
                correr(() => vincularProspecto(id, elegido.id_cliente), undefined, () => setDialogo(null))
              }
            >
              <Link2 className="size-4" /> {pendiente ? "Vinculando…" : "Vincular"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={dialogo === "compartir"}
        onOpenChange={(o) => {
          if (!o) {
            setDialogo(null);
            setListo(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>El PDF de {codigo} está listo</DialogTitle>
            <DialogDescription>Tocá Compartir y elegí WhatsApp. Al compartirla, si es Borrador pasa a Enviada.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialogo(null)}>
              Cancelar
            </Button>
            <Button onClick={() => listo && void compartir(listo)}>
              <Share2 className="size-4" /> Compartir
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
