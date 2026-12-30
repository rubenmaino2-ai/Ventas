"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCheck, CircleAlert, Download, FileOutput, FileText, Loader2, RotateCcw, Sparkles, Trash2, Undo2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { formatFechaISO, formatNumero } from "@/lib/formato";
import { formatFechaHora } from "@/lib/fechas";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { VistaOriginal } from "@/lib/pedidos/original";
import { esCodigoDragon } from "@/lib/dragon/cliente";
import { Buscador } from "../../cotizaciones/buscador";
import { AvisoProspectoDragon, MarcaProspecto, OpcionCliente, type ClienteBuscado } from "../../cotizaciones/cliente-dragon";
import {
  cambiarClientePedido,
  cargarAMano,
  controlarPedido,
  descartarPedido,
  generarCsv,
  guardarPedido,
  guardarRepartoCliente,
  recuperarPedido,
  volverALeer,
  type Resultado,
} from "../actions";
import { Semaforo } from "../estado";
import { OriginalVista } from "./original-vista";
import { Motivos, Renglones } from "./renglones";
import type { InsumoTerminal, PedidoRecibido } from "./tipos";

const EDITABLES = ["para_controlar", "controlado"];

const campo = "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm disabled:opacity-60";

function bajarArchivo(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ControlPedido({
  pedido,
  insumos,
  original,
}: {
  pedido: PedidoRecibido;
  insumos: InsumoTerminal[];
  original: VistaOriginal[];
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [ocupado, setOcupado] = useState(false);
  const [leyendo, setLeyendo] = useState(pedido.estado === "leyendo");
  const [descartando, setDescartando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [cambiandoCliente, setCambiandoCliente] = useState(false);
  const [clienteNuevo, setClienteNuevo] = useState<ClienteBuscado | null>(null);
  const id = pedido.id_pedido_recibido;
  const editable = EDITABLES.includes(pedido.estado);

  const ejecutar = useCallback(
    async (f: () => Promise<Resultado<unknown>>, ok?: string) => {
      setOcupado(true);
      try {
        const r = await f();
        if (!r.ok) {
          toast.error(r.error);
          return false;
        }
        if (ok) toast.success(ok);
        router.refresh();
        return true;
      } finally {
        setOcupado(false);
      }
    },
    [router]
  );

  // "Leyendo…": la lectura arranca sola al abrir el pedido. Un mail lo lee
  // el servidor apenas llega: la pantalla espera (se actualiza cada 8 s) y
  // solo lo lee ella si en 5 minutos no terminó. "Recibiendo" también espera.
  const lanzado = useRef(false);
  const leer = useCallback(() => {
    lanzado.current = true;
    setLeyendo(true);
    fetch(`/api/pedidos/${id}/leer`, { method: "POST" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (j.error) toast.error(j.error);
      })
      .catch(() => toast.error("Se cortó la conexión mientras se leía. Recargá la página."))
      .finally(() => {
        lanzado.current = false;
        setLeyendo(false);
        router.refresh();
      });
  }, [id, router]);

  /** Reintentar / Leer con lo que llegó: vuelve a "Leyendo…" y lee ya (también un mail). */
  async function reintentar() {
    if (await ejecutar(() => volverALeer(id))) leer();
  }

  useEffect(() => {
    if (!["leyendo", "recibiendo"].includes(pedido.estado) || lanzado.current) return;
    if (pedido.estado === "leyendo" && pedido.origen !== "mail") {
      const t0 = setTimeout(leer, 0);
      return () => clearTimeout(t0);
    }
    const t = setInterval(() => {
      if (lanzado.current) return;
      const minutos = (Date.now() - Date.parse(pedido.actualizado_en)) / 60_000;
      if (pedido.estado === "leyendo" && minutos > 5) leer();
      else router.refresh();
    }, 8000);
    return () => clearInterval(t);
  }, [leer, pedido.estado, pedido.origen, pedido.actualizado_en, router]);

  async function buscarClientes(texto: string) {
    const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
    if (error) toast.error(error.message);
    return (data ?? []) as ClienteBuscado[];
  }

  const elegirCliente = (o: ClienteBuscado) =>
    void ejecutar(() => guardarPedido(id, { id_cliente: o.id_cliente }), `Cliente: ${o.razon_social}.`);

  /** Con el CSV ya generado: el pedido vuelve a Controlado (o a Para controlar si quedó algo para revisar). */
  async function cambiarCliente() {
    if (!clienteNuevo) return;
    const nuevo = clienteNuevo;
    const ok = await ejecutar(async () => {
      const r = await cambiarClientePedido(id, nuevo.id_cliente);
      if (r.ok) {
        const d = r.datos as { estado: string; motivo: string | null };
        if (d.estado === "controlado") toast.success(`Ahora es de ${nuevo.razon_social}. Generá el archivo de nuevo desde Para el Dragon.`, { duration: 10000 });
        else toast.warning(`Ahora es de ${nuevo.razon_social}, pero ${d.motivo}: revisalo y marcalo Controlado.`, { duration: 10000 });
      }
      return r;
    });
    if (ok) {
      setCambiandoCliente(false);
      setClienteNuevo(null);
    }
  }

  async function csv() {
    setOcupado(true);
    try {
      const r = await generarCsv(id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      for (const a of r.datos!.archivos) bajarArchivo(a.nombre, a.contenido);
      if (r.datos!.cortada) toast.warning(`La observación no entraba entera en el Dragon: quedó “${r.datos!.observacion}”.`);
      else toast.success(r.datos!.archivos.length > 1 ? "Se bajaron los dos archivos (NV y PRUEBA)." : "CSV generado.");
      router.refresh();
    } finally {
      setOcupado(false);
    }
  }

  const rojos = pedido.semaforo === "rojo";
  const motivoTipo = pedido.motivos.find((m) => m.clave === "tipo");
  const motivoOc = pedido.motivos.find((m) => m.clave === "oc");
  const otrosMotivos = pedido.motivos.filter((m) => !["tipo", "oc", "cliente"].includes(m.clave ?? ""));
  const renglonesRojos = pedido.renglones.filter((r) => r.semaforo === "rojo").length;
  const renglonesAmarillos = pedido.renglones.filter((r) => r.semaforo === "amarillo" && !r.aceptado_en).length;
  const pistas = pedido.cliente_pistas ?? {};
  const textoPistas = [
    pistas.razon_social,
    pistas.contacto_whatsapp,
    pistas.contacto,
    ...(pistas.emails ?? []),
    ...(pistas.telefonos ?? []),
    pistas.cuit && `CUIT ${pistas.cuit}`,
  ].filter(Boolean);

  // ---- Recibiendo (mail: el Apps Script todavía sube los adjuntos)
  if (pedido.estado === "recibiendo" && !leyendo) {
    return (
      <div className="space-y-3 rounded-md border border-hud-line bg-hud-panel/60 p-6">
        <div className="flex items-center gap-3">
          <Loader2 className="size-5 animate-spin text-hud-cyan" />
          <div>
            <p className="font-semibold">Recibiendo el mail…</p>
            <p className="text-sm text-muted-foreground">
              La casilla de pedidos está subiendo los adjuntos{pedido.mail_asunto ? ` de “${pedido.mail_asunto}”` : ""}. Si en 15
              minutos no avanza, se reintenta solo; si falla 3 veces queda en Gmail con la etiqueta “Error/Revisar a mano”.
            </p>
          </div>
        </div>
        <Button size="sm" variant="secondary" onClick={reintentar} disabled={ocupado}>
          <RotateCcw className="size-4" /> Leer con lo que llegó
        </Button>
      </div>
    );
  }

  // ---- Leyendo / error de lectura
  if (leyendo || pedido.estado === "leyendo") {
    return (
      <div className="flex items-center gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-6">
        <Loader2 className="size-5 animate-spin text-hud-cyan" />
        <div>
          <p className="font-semibold">Leyendo…</p>
          <p className="text-sm text-muted-foreground">La IA está leyendo lo que mandó el cliente. Puede tardar un minuto con PDF escaneados.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
      {/* ---- Izquierda: el original */}
      <section className="flex max-h-[85vh] min-h-[300px] flex-col overflow-hidden rounded-md border border-hud-line bg-hud-panel/60 xl:sticky xl:top-20">
        <OriginalVista vistas={original} />
      </section>

      {/* ---- Derecha: el pedido */}
      <section className="min-w-0 space-y-4">
        {pedido.estado === "error_lectura" && (
          <div className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3">
            <p className="flex items-start gap-2 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              Error de lectura: {pedido.error_lectura}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={reintentar} disabled={ocupado}>
                <RotateCcw className="size-4" /> Reintentar
              </Button>
              <Button size="sm" variant="secondary" onClick={() => ejecutar(() => cargarAMano(id))} disabled={ocupado}>
                Cargar los renglones a mano
              </Button>
            </div>
          </div>
        )}

        {pedido.notas_ia?.length > 0 && (
          <div className="rounded-md border border-hud-line bg-hud-panel/60 p-3">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-bold text-hud-cyan">
              <Sparkles className="size-3.5" /> Notas de la lectura
            </p>
            <ul className="list-disc space-y-0.5 pl-5 text-sm">
              {pedido.notas_ia.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        )}

        {motivoTipo && (
          <div className="space-y-2 rounded-md border border-red-500/40 bg-red-500/10 p-3">
            <p className="text-sm text-red-300">{motivoTipo.texto}</p>
            {editable && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" asChild>
                  <Link href="/cotizaciones/nueva">
                    <FileText className="size-4" /> Abrir en el cotizador
                  </Link>
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setDescartando(true)}>
                  Descartar
                </Button>
                <Button size="sm" variant="ghost" onClick={() => ejecutar(() => guardarPedido(id, { tipo_confirmado: true }))}>
                  Sí es un pedido
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ---- Encabezado */}
        <div className="space-y-3 rounded-md border border-hud-line bg-hud-panel/60 p-3">
          <div className="flex items-center gap-2">
            <Semaforo valor={pedido.semaforo} />
            <p className="text-sm font-semibold">
              {pedido.semaforo === "verde"
                ? "Todo coincide."
                : rojos
                  ? `Hay cosas en rojo${renglonesRojos ? ` (${renglonesRojos} renglón${renglonesRojos > 1 ? "es" : ""})` : ""}: hay que corregirlas.`
                  : `Dudoso${renglonesAmarillos ? `: ${renglonesAmarillos} renglón${renglonesAmarillos > 1 ? "es" : ""} para revisar` : ""}.`}
            </p>
          </div>

          {/* Cliente */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Cliente</Label>
            {pedido.id_cliente ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  <span className="font-mono text-xs text-muted-foreground">{pedido.cliente_codigo}</span> {pedido.cliente_razon_social}
                  <MarcaProspecto codigo={pedido.cliente_codigo} />
                </span>
                {pedido.cliente_confirmado_por ? (
                  <span className="text-xs text-emerald-400">Confirmado</span>
                ) : (
                  editable && (
                    <Button size="xs" onClick={() => ejecutar(() => guardarPedido(id, { id_cliente: pedido.id_cliente }), "Cliente confirmado.")}>
                      Confirmar cliente
                    </Button>
                  )
                )}
              </div>
            ) : (
              <p className="text-sm text-red-400">Sin cliente: elegilo.</p>
            )}
            {pedido.id_cliente && (editable || pedido.estado === "csv_generado") && (
              <AvisoProspectoDragon
                idCliente={pedido.id_cliente}
                codigo={pedido.cliente_codigo}
                onUsar={
                  editable
                    ? elegirCliente
                    : (o) => {
                        setClienteNuevo(o);
                        setCambiandoCliente(true);
                      }
                }
              />
            )}
            {editable && pedido.cliente_sugerencias?.length > 0 && !pedido.cliente_confirmado_por && (
              <div className="flex flex-wrap gap-1.5">
                {pedido.cliente_sugerencias
                  .filter((s) => s.id_cliente !== pedido.id_cliente)
                  // Los del Dragon primero (sort estable: dentro de cada grupo queda el puntaje).
                  .sort((a, b) => Number(esCodigoDragon(b.codigo)) - Number(esCodigoDragon(a.codigo)))
                  .map((s) => (
                    <Button
                      key={s.id_cliente}
                      size="xs"
                      variant="outline"
                      title={s.motivo}
                      onClick={() => ejecutar(() => guardarPedido(id, { id_cliente: s.id_cliente }), `Cliente: ${s.razon_social}.`)}
                    >
                      {s.codigo} {s.razon_social}
                      <MarcaProspecto codigo={s.codigo} /> <span className="text-muted-foreground">· {s.motivo}</span>
                    </Button>
                  ))}
              </div>
            )}
            {editable && (
              <Buscador<ClienteBuscado>
                placeholder="Buscar otro cliente del Dragon (nombre o código)"
                buscar={buscarClientes}
                clave={(o) => o.id_cliente}
                render={(o) => <OpcionCliente cliente={o} />}
                onElegir={elegirCliente}
              />
            )}
            {pedido.estado === "csv_generado" && !cambiandoCliente && (
              <Button size="xs" variant="outline" onClick={() => setCambiandoCliente(true)} disabled={ocupado}>
                Cambiar cliente
              </Button>
            )}
            {pedido.estado === "csv_generado" && cambiandoCliente && (
              <div className="space-y-2 rounded-md border border-hud-warn/50 bg-hud-warn/10 p-3 text-sm">
                <p className="text-hud-warn">
                  Este pedido ya salió en un archivo. Si ese archivo se importó en el Dragon, el pedido viejo hay que anularlo allá:
                  acá se genera uno nuevo, a nombre del cliente que elijas y con su descuento, su lista de precios y su base.
                </p>
                {clienteNuevo ? (
                  <>
                    <p>
                      Pasa a <span className="font-mono text-hud-cyan">{clienteNuevo.codigo}</span>{" "}
                      <span className="font-semibold">{clienteNuevo.razon_social}</span>
                      <MarcaProspecto codigo={clienteNuevo.codigo} />
                    </p>
                    <AvisoProspectoDragon idCliente={clienteNuevo.id_cliente} codigo={clienteNuevo.codigo} onUsar={setClienteNuevo} />
                  </>
                ) : (
                  <Buscador<ClienteBuscado>
                    placeholder="Cliente del Dragon (nombre o código)"
                    autoFocus
                    buscar={buscarClientes}
                    clave={(o) => o.id_cliente}
                    render={(o) => <OpcionCliente cliente={o} />}
                    onElegir={setClienteNuevo}
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={cambiarCliente} disabled={ocupado || !clienteNuevo || !esCodigoDragon(clienteNuevo.codigo)}>
                    Cambiar cliente
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCambiandoCliente(false);
                      setClienteNuevo(null);
                    }}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
            {textoPistas.length > 0 && (
              <p className="text-xs text-muted-foreground">Lo que dice el material: {textoPistas.join(" · ")}</p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="oc" className="text-xs text-muted-foreground">
                N° OC
              </Label>
              <input
                id="oc"
                key={pedido.oc_numero ?? ""}
                defaultValue={pedido.oc_numero ?? ""}
                disabled={!editable}
                className={campo}
                onBlur={(e) => e.target.value.trim() !== (pedido.oc_numero ?? "") && ejecutar(() => guardarPedido(id, { oc_numero: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="entrega" className="text-xs text-muted-foreground">
                Fecha de entrega
                {pedido.fecha_entrega_origen === "config" && " (hoy + plazo)"}
                {pedido.fecha_entrega_origen === "urgente" && " (urgente)"}
                {pedido.fecha_entrega_origen === "oc" && " (de la OC)"}
              </Label>
              <input
                id="entrega"
                type="date"
                key={pedido.fecha_entrega ?? ""}
                defaultValue={pedido.fecha_entrega ?? ""}
                disabled={!editable}
                className={campo}
                onBlur={(e) => e.target.value && e.target.value !== pedido.fecha_entrega && ejecutar(() => guardarPedido(id, { fecha_entrega: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="reparto" className="text-xs text-muted-foreground">
                Base del Dragon
              </Label>
              <select
                id="reparto"
                value={pedido.reparto}
                disabled={!editable}
                className={campo}
                onChange={(e) => ejecutar(() => guardarPedido(id, { reparto: e.target.value }))}
              >
                <option value="NV">NV</option>
                <option value="PRUEBA">PRUEBA</option>
                <option value="50/50">50/50 (mitad en cada una)</option>
              </select>
              {editable && pedido.id_cliente && pedido.reparto !== (pedido.cliente_reparto ?? "NV") && (
                <button
                  type="button"
                  className="text-[11px] text-hud-cyan hover:underline"
                  onClick={() => ejecutar(() => guardarRepartoCliente(id, pedido.id_cliente!, pedido.reparto), "Guardado para los próximos pedidos de este cliente.")}
                >
                  Usar siempre {pedido.reparto} con este cliente
                </button>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="descuento" className="text-xs text-muted-foreground">
                % descuento{pedido.cliente_descuento != null && ` (ficha: ${formatNumero(pedido.cliente_descuento)})`}
              </Label>
              <input
                id="descuento"
                inputMode="decimal"
                key={String(pedido.descuento_pct)}
                defaultValue={formatNumero(pedido.descuento_pct)}
                disabled={!editable}
                className={cn(campo, "text-right")}
                onBlur={(e) => {
                  const v = Number(e.target.value.replace(",", "."));
                  if (Number.isFinite(v) && v !== Number(pedido.descuento_pct)) void ejecutar(() => guardarPedido(id, { descuento_pct: v }));
                }}
              />
            </div>
          </div>

          {motivoOc && (
            <div className={cn("rounded-md p-2 text-sm", motivoOc.nivel === "rojo" ? "bg-red-500/10 text-red-300" : "bg-white/5 text-muted-foreground")}>
              <p>{motivoOc.texto}</p>
              {editable && (
                <label className="mt-1 flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={pedido.oc_duplicada_confirmada}
                    onChange={(e) => ejecutar(() => guardarPedido(id, { oc_duplicada_confirmada: e.target.checked }))}
                  />
                  Ya lo revisé: es otro pedido con la misma OC, cargarlo igual
                </label>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
            <div className="space-y-1">
              <Label htmlFor="transporte" className="text-xs text-muted-foreground">
                Transporte{pedido.urgente && " · URGENTE"}
              </Label>
              <input
                id="transporte"
                key={pedido.transporte ?? ""}
                defaultValue={pedido.transporte ?? ""}
                disabled={!editable}
                className={campo}
                onBlur={(e) => e.target.value.trim() !== (pedido.transporte ?? "") && ejecutar(() => guardarPedido(id, { transporte: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="obs" className="text-xs text-muted-foreground">
                Observación general (va al Dragon)
              </Label>
              <input
                id="obs"
                key={pedido.observacion ?? ""}
                defaultValue={pedido.observacion ?? ""}
                disabled={!editable}
                className={campo}
                onBlur={(e) => e.target.value.trim() !== (pedido.observacion ?? "") && ejecutar(() => guardarPedido(id, { observacion: e.target.value }))}
              />
            </div>
          </div>

          <Motivos motivos={otrosMotivos} />
        </div>

        {/* ---- Renglones */}
        {(pedido.tipo_detectado === "pedido" || pedido.tipo_confirmado || pedido.renglones.length > 0 || pedido.estado === "error_lectura") && (
          <Renglones pedido={pedido} insumos={insumos} editable={editable && !ocupado} ejecutar={ejecutar} />
        )}

        {/* ---- Acciones */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
          {pedido.estado === "para_controlar" && (
            <Button onClick={() => ejecutar(() => controlarPedido(id), "Pedido controlado. Ya está en Para el Dragon.")} disabled={ocupado || rojos}>
              <CheckCheck className="size-4" /> Controlado
            </Button>
          )}
          {["controlado", "csv_generado", "ingresado"].includes(pedido.estado) && (
            <>
              <Button asChild>
                <Link href="/pedidos/dragon">
                  <FileOutput className="size-4" /> Ver en Para el Dragon
                </Link>
              </Button>
              <Button variant="ghost" onClick={csv} disabled={ocupado}>
                <Download className="size-4" /> {pedido.estado === "controlado" ? "CSV solo de este pedido" : "Volver a bajar su CSV"}
              </Button>
            </>
          )}
          {!["ingresado", "descartado"].includes(pedido.estado) && (
            <Button variant="ghost" onClick={() => setDescartando(true)} disabled={ocupado}>
              <Trash2 className="size-4" /> Descartar
            </Button>
          )}
          {pedido.estado === "descartado" && (
            <Button variant="secondary" onClick={() => ejecutar(() => recuperarPedido(id), "Pedido recuperado.")} disabled={ocupado}>
              <Undo2 className="size-4" /> Recuperar
            </Button>
          )}
          {pedido.estado === "para_controlar" && rojos && (
            <span className="text-xs text-red-400">“Controlado” se habilita sin nada en rojo.</span>
          )}
          {ocupado && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        </div>

        {descartando && (
          <div className="space-y-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
            <Label htmlFor="motivo">Motivo del descarte</Label>
            <Textarea
              id="motivo"
              rows={2}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej. era una consulta, duplicado, postventa…"
            />
            <div className="flex gap-2">
              <Button
                variant="destructive"
                size="sm"
                disabled={ocupado || !motivo.trim()}
                onClick={async () => {
                  if (await ejecutar(() => descartarPedido(id, motivo), "Pedido descartado.")) setDescartando(false);
                }}
              >
                Descartar
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDescartando(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        )}

        {/* ---- Quién y cuándo */}
        <div className="space-y-0.5 text-xs text-muted-foreground">
          <p>
            Cargó {pedido.cargado_por_nombre} el {formatFechaHora(pedido.cargado_en)}
            {pedido.lectura_modelo && ` · leído con ${pedido.lectura_modelo}`}
            {pedido.fecha_pedido && ` · fecha del pedido ${formatFechaISO(pedido.fecha_pedido)}`}
          </p>
          {pedido.controlado_en && (
            <p>
              Controló {pedido.controlado_por_nombre} el {formatFechaHora(pedido.controlado_en)}
            </p>
          )}
          {pedido.csv_generado_en && <p>CSV generado el {formatFechaHora(pedido.csv_generado_en)}</p>}
          {pedido.estado === "ingresado" && pedido.pedido_dragon_nro && (
            <p className="text-emerald-400">
              Ingresado en el Dragon: {pedido.pedido_dragon_base} {pedido.pedido_dragon_nro.replace(/^PED\s+X\s+/, "")}
            </p>
          )}
          {pedido.estado === "descartado" && <p>Descartado: {pedido.motivo_descarte}</p>}
        </div>
      </section>
    </div>
  );
}
