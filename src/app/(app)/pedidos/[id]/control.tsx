"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, Check, ChevronDown, ChevronRight, Download, FileText, Loader2, Plus, RotateCcw, Save, Trash2, UserCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { formatFechaHora } from "@/lib/fechas";
import { formatFechaISO, formatNumero, formatPesos, leerNumero } from "@/lib/formato";
import { cambiosRenglon, observacionPedidoRecibido } from "@/lib/dragon/pedido";
import {
  codigoRenglon,
  type ClienteSugerido,
  type DetallePedido,
  type InsumoTerminal,
  type Motivo,
  type Reparto,
  type RenglonPedido,
} from "@/lib/pedidos/tipos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Buscador } from "../../cotizaciones/buscador";
import { ListaMotivos, PuntoSemaforo } from "../insignias";
import {
  confirmarCliente,
  descartarPedido,
  generarCsvPedido,
  guardarEquivalencia,
  guardarPedido,
  guardarRepartoCliente,
  marcarControlado,
  reabrirPedido,
  type PedidoPayload,
  type RenglonPayload,
} from "../actions";

type ClienteBuscado = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null };
type ProductoBuscado = {
  id_producto: string;
  codigo_nv: string;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n: number | null;
  en_desarrollo: string | null;
};
type ArticuloBuscado = { articulo: string; descripcion: string | null; veces: number };
type Opcion =
  | { tipo: "producto"; p: ProductoBuscado }
  | { tipo: "articulo"; a: ArticuloBuscado };

/** Renglón mientras se edita (números como texto, como se escriben). */
type Fila = {
  clave: string;
  id_renglon: string | null;
  orden: number;
  id_producto: string | null;
  articulo_dragon: string | null;
  codigo: string | null;
  descripcion: string | null;
  producto: RenglonPedido["producto"];
  cantidad: string;
  cantidad_nv: string;
  cantidad_prueba: string;
  precio: string;
  fuerza_pedida: string;
  largo_pedido: string;
  carrera_pedida: string;
  tubo_pedido: string;
  fuerza_n: string;
  id_insumo_terminal_carter: string;
  id_insumo_terminal_vastago: string;
  observacion: string;
  medidas_confirmadas: boolean;
  aceptados: string[];
  // Solo lectura (lo calcula la base)
  original: RenglonPedido | null;
};

const txt = (n: number | null | undefined) => (n === null || n === undefined ? "" : formatNumero(n));
let contador = 0;
const nuevaClave = () => `nuevo-${++contador}`;

function filaDe(r: RenglonPedido): Fila {
  return {
    clave: r.id_renglon,
    id_renglon: r.id_renglon,
    orden: r.orden,
    id_producto: r.id_producto,
    articulo_dragon: r.articulo_dragon,
    codigo: codigoRenglon(r),
    descripcion: r.producto?.descripcion ?? r.articulo_descripcion ?? null,
    producto: r.producto,
    cantidad: txt(r.cantidad),
    cantidad_nv: txt(r.cantidad_nv),
    cantidad_prueba: txt(r.cantidad_prueba),
    precio: r.precio === null ? "" : formatNumero(r.precio),
    fuerza_pedida: txt(r.fuerza_pedida),
    largo_pedido: txt(r.largo_pedido),
    carrera_pedida: txt(r.carrera_pedida),
    tubo_pedido: txt(r.tubo_pedido),
    fuerza_n: txt(r.fuerza_n),
    id_insumo_terminal_carter: r.id_insumo_terminal_carter ?? "",
    id_insumo_terminal_vastago: r.id_insumo_terminal_vastago ?? "",
    observacion: r.observacion ?? "",
    medidas_confirmadas: r.medidas_confirmadas,
    aceptados: r.aceptados ?? [],
    original: r,
  };
}

function payloadDe(f: Fila): RenglonPayload {
  return {
    id_renglon: f.id_renglon,
    id_producto: f.id_producto,
    articulo_dragon: f.articulo_dragon,
    cantidad: leerNumero(f.cantidad),
    cantidad_nv: leerNumero(f.cantidad_nv),
    cantidad_prueba: leerNumero(f.cantidad_prueba),
    precio: leerNumero(f.precio),
    fuerza_pedida: leerNumero(f.fuerza_pedida),
    largo_pedido: leerNumero(f.largo_pedido),
    carrera_pedida: leerNumero(f.carrera_pedida),
    tubo_pedido: leerNumero(f.tubo_pedido),
    fuerza_n: leerNumero(f.fuerza_n),
    id_insumo_terminal_carter: f.id_insumo_terminal_carter || null,
    id_insumo_terminal_vastago: f.id_insumo_terminal_vastago || null,
    observacion: f.observacion,
    medidas_confirmadas: f.medidas_confirmadas,
    aceptados: f.aceptados,
    codigo_cliente: f.original?.codigo_cliente ?? null,
    descripcion: f.original?.descripcion ?? null,
  };
}

function bajarArchivo(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Pantalla de control: cliente, encabezado, renglones con semáforo, Controlado y CSV. */
export function Control({
  detalle,
  sugeridos,
  terminales,
}: {
  detalle: DetallePedido;
  sugeridos: ClienteSugerido[];
  terminales: InsumoTerminal[];
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const p = detalle.pedido;
  const editable = p.estado === "para_controlar";

  const [cab, setCab] = useState({
    oc_numero: p.oc_numero ?? "",
    fecha_entrega: p.fecha_entrega ?? "",
    reparto: p.reparto,
    descuento_pct: txt(p.descuento_pct),
    observacion: p.observacion ?? "",
    oc_duplicada_confirmada: p.oc_duplicada_confirmada,
    aceptados: p.aceptados ?? [],
  });
  const [filas, setFilas] = useState<Fila[]>(() => detalle.renglones.map(filaDe));
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [sucio, setSucio] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [cambiarCliente, setCambiarCliente] = useState(!p.id_cliente);

  useEffect(() => {
    if (!sucio) return;
    const aviso = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [sucio]);

  const terminalesCarter = terminales.filter((t) => t.categoria === "terminal_carter");
  const terminalesVastago = terminales.filter((t) => t.categoria === "terminal_vastago");

  function cambiarCab<K extends keyof typeof cab>(k: K, v: (typeof cab)[K]) {
    setCab((c) => ({ ...c, [k]: v }));
    setSucio(true);
  }
  function cambiarFila(clave: string, cambio: Partial<Fila>) {
    setFilas((fs) => fs.map((f) => (f.clave === clave ? { ...f, ...cambio } : f)));
    setSucio(true);
  }

  // --- Guardar ---------------------------------------------------------
  const armarPayload = useCallback(
    (c = cab, fs = filas): PedidoPayload => ({
      oc_numero: c.oc_numero,
      fecha_entrega: c.fecha_entrega,
      reparto: c.reparto,
      descuento_pct: leerNumero(c.descuento_pct) ?? 0,
      observacion: c.observacion,
      oc_duplicada_confirmada: c.oc_duplicada_confirmada,
      aceptados: c.aceptados,
      renglones: fs.map(payloadDe),
    }),
    [cab, filas]
  );

  async function guardar(payload = armarPayload(), mensaje?: string): Promise<boolean> {
    for (const r of payload.renglones ?? []) {
      if (!r.cantidad || r.cantidad <= 0) {
        toast.error("Cada renglón necesita una cantidad mayor que 0.");
        return false;
      }
    }
    setOcupado("guardar");
    const r = await guardarPedido(p.id_pedido, payload);
    setOcupado(null);
    if (!r.ok) {
      toast.error(r.error);
      return false;
    }
    setSucio(false);
    if (mensaje) toast.success(mensaje);
    router.refresh();
    return true;
  }

  /** "Está bien" en un amarillo: se guarda enseguida (con lo demás que se haya cambiado). */
  function aceptarRenglon(clave: string, codigo: string, aceptar: boolean) {
    const fs = filas.map((f) =>
      f.clave === clave
        ? { ...f, aceptados: aceptar ? [...new Set([...f.aceptados, codigo])] : f.aceptados.filter((x) => x !== codigo) }
        : f
    );
    setFilas(fs);
    void guardar(armarPayload(cab, fs));
  }
  function aceptarPedido(codigo: string, aceptar: boolean) {
    const c = {
      ...cab,
      aceptados: aceptar ? [...new Set([...cab.aceptados, codigo])] : cab.aceptados.filter((x) => x !== codigo),
    };
    setCab(c);
    void guardar(armarPayload(c, filas));
  }

  // --- Cliente ---------------------------------------------------------
  const buscarClientes = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as ClienteBuscado[];
    },
    [supabase]
  );
  async function elegirCliente(idCliente: string) {
    if (sucio && !(await guardar())) return;
    setOcupado("cliente");
    const r = await confirmarCliente(p.id_pedido, idCliente);
    setOcupado(null);
    if (!r.ok) return void toast.error(r.error);
    setCambiarCliente(false);
    router.refresh();
  }

  // --- Códigos ---------------------------------------------------------
  const buscarCodigos = useCallback(
    async (texto: string): Promise<Opcion[]> => {
      const [prods, arts] = await Promise.all([
        supabase.schema("ventas").rpc("buscar_productos", { p_texto: texto, p_limite: 15 }),
        supabase.schema("ventas").rpc("buscar_articulos_dragon", { p_texto: texto, p_limite: 6 }),
      ]);
      if (prods.error) toast.error(prods.error.message);
      return [
        ...((prods.data ?? []) as ProductoBuscado[]).map((x) => ({ tipo: "producto" as const, p: x })),
        ...((arts.data ?? []) as ArticuloBuscado[]).map((x) => ({ tipo: "articulo" as const, a: x })),
      ];
    },
    [supabase]
  );
  function elegirCodigo(f: Fila, op: Opcion) {
    if (op.tipo === "producto") {
      if (op.p.en_desarrollo) return void toast.warning(`${op.p.codigo_nv} está en desarrollo: no se puede pedir.`);
      cambiarFila(f.clave, {
        id_producto: op.p.id_producto,
        articulo_dragon: null,
        codigo: op.p.codigo_nv,
        descripcion: op.p.descripcion,
        producto: null,
        medidas_confirmadas: false,
      });
    } else {
      cambiarFila(f.clave, {
        id_producto: null,
        articulo_dragon: op.a.articulo,
        codigo: op.a.articulo,
        descripcion: op.a.descripcion,
        producto: null,
        medidas_confirmadas: false,
      });
    }
  }
  function usarSugerencia(f: Fila, s: { id_producto: string; codigo: string }) {
    cambiarFila(f.clave, { id_producto: s.id_producto, articulo_dragon: null, codigo: s.codigo, descripcion: null, producto: null });
  }

  async function guardarCodigoCliente(f: Fila, tipo: "codigo" | "prefijo") {
    const r0 = f.original;
    if (!p.id_cliente || !r0?.codigo_cliente) return;
    if (sucio && !(await guardar())) return;
    const valor = tipo === "prefijo" ? r0.prefijo_sugerido! : r0.codigo_cliente;
    const texto =
      tipo === "prefijo"
        ? `¿Guardar la regla: los códigos de ${p.cliente_nombre} que empiezan con ${valor} son el código NV sin ese prefijo?`
        : `¿Guardar que el código ${valor} de ${p.cliente_nombre} es el ${f.codigo}?`;
    if (!window.confirm(texto)) return;
    setOcupado("equivalencia");
    const r = await guardarEquivalencia({
      id_cliente: p.id_cliente,
      tipo,
      valor,
      id_producto: tipo === "codigo" ? f.id_producto : null,
      articulo_dragon: tipo === "codigo" ? f.articulo_dragon : null,
      id_pedido: p.id_pedido,
    });
    setOcupado(null);
    if (!r.ok) return void toast.error(r.error);
    toast.success("Guardado. La próxima vez sale solo.");
    router.refresh();
  }

  // --- Acciones del pedido ----------------------------------------------
  async function controlado() {
    if (sucio && !(await guardar())) return;
    setOcupado("controlado");
    let r = await marcarControlado(p.id_pedido, false);
    if (r.ok && r.datos?.pedirConfirmacion) {
      if (!window.confirm(`${r.datos.pedirConfirmacion} ¿Los revisaste y están bien? Quedan aceptados a tu nombre.`)) {
        setOcupado(null);
        return;
      }
      r = await marcarControlado(p.id_pedido, true);
    }
    setOcupado(null);
    if (!r.ok) return void toast.error(r.error);
    toast.success("Pedido controlado. Ya podés generar el CSV.");
    router.refresh();
  }

  async function csv() {
    setOcupado("csv");
    const r = await generarCsvPedido(p.id_pedido);
    setOcupado(null);
    if (!r.ok) return void toast.error(r.error);
    for (const a of r.datos!.archivos) bajarArchivo(a.nombre, a.contenido);
    if (r.datos!.cortado.length) {
      toast.warning(`La observación no entró entera en el Dragon. Quedó afuera: ${r.datos!.cortado.join(" · ")}`, { duration: 12000 });
    }
    router.refresh();
  }

  async function reabrir() {
    if (!window.confirm("¿Volver a 'Para controlar'? Después hay que controlarlo de nuevo.")) return;
    setOcupado("reabrir");
    const r = await reabrirPedido(p.id_pedido);
    setOcupado(null);
    if (!r.ok) return void toast.error(r.error);
    router.refresh();
  }

  async function descartar() {
    const motivo = window.prompt("¿Por qué se descarta? (era una consulta, postventa, duplicado…)");
    if (motivo === null) return;
    setOcupado("descartar");
    const r = await descartarPedido(p.id_pedido, motivo);
    setOcupado(null);
    if (!r.ok) return void toast.error(r.error);
    setSucio(false);
    toast.success("Pedido descartado.");
    router.refresh();
  }

  async function repartoPorDefecto() {
    if (!p.id_cliente) return;
    const r = await guardarRepartoCliente(p.id_cliente, cab.reparto as Reparto, p.id_pedido);
    if (!r.ok) return void toast.error(r.error);
    toast.success(`Los pedidos de ${p.cliente_nombre} van a salir ${cab.reparto} por defecto.`);
    router.refresh();
  }

  // --- Datos para mostrar -------------------------------------------------
  const motivosPedido = p.motivos ?? [];
  const rojosPedido = motivosPedido.filter((m) => m.nivel === "rojo").length;
  const rojosRenglones = detalle.renglones.filter((r) => r.semaforo === "rojo").length;
  const ocDuplicada = motivosPedido.find((m) => m.codigo === "oc_duplicada" && m.nivel === "rojo");
  const esConsulta = p.tipo_detectado && p.tipo_detectado !== "pedido";
  const obs = observacionPedidoRecibido(detalle);
  const total = detalle.renglones.reduce((s, r) => s + (r.precio ?? 0) * Number(r.cantidad), 0);

  return (
    <div className="space-y-4">
      {/* Consulta / postventa */}
      {esConsulta && (
        <div className="space-y-2 rounded-md border border-hud-warn/40 bg-hud-warn/5 px-4 py-3 text-sm">
          <p>
            La lectura dice que esto es una <b>{p.tipo_detectado}</b>, no un pedido. No se inventan renglones.
          </p>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="secondary">
                <Link href="/cotizaciones/nueva">
                  <FileText className="size-4" />
                  Abrir en el cotizador
                </Link>
              </Button>
              <Button size="sm" variant="ghost" onClick={descartar} disabled={!!ocupado}>
                <Ban className="size-4" />
                Descartar
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Cliente */}
      <section className="space-y-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-mono-label text-xs font-bold text-muted-foreground">Cliente</h2>
          {p.id_cliente && editable && !cambiarCliente && (
            <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setCambiarCliente(true)}>
              Cambiar
            </button>
          )}
        </div>
        {p.id_cliente && (
          <div>
            <p className="font-semibold">
              <span className="font-mono text-sm text-muted-foreground">{p.cliente_codigo}</span>{" "}
              <Link href={`/clientes/${p.id_cliente}`} className="hover:underline">
                {p.cliente_nombre}
              </Link>
            </p>
            {p.cliente_confirmado_nombre && (
              <p className="text-xs text-muted-foreground">
                Confirmado por {p.cliente_confirmado_nombre} el {formatFechaHora(p.cliente_confirmado_en)}
              </p>
            )}
          </div>
        )}
        {editable && cambiarCliente && (
          <div className="space-y-2">
            <Pistas pistas={p.cliente_pistas} />
            {sugeridos.length > 0 && (
              <ul className="space-y-1">
                {sugeridos.map((s) => (
                  <li key={s.id_cliente} className="flex items-center gap-2 rounded border border-hud-line/60 px-2 py-1.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="font-mono text-xs text-muted-foreground">{s.codigo}</span> {s.razon_social}
                      <span className="block truncate text-xs text-muted-foreground">{s.motivo}</span>
                    </span>
                    <Button size="sm" variant="secondary" disabled={!!ocupado} onClick={() => elegirCliente(s.id_cliente)}>
                      <UserCheck className="size-4" />
                      Es este
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Buscador<ClienteBuscado>
              placeholder="Buscar cliente por nombre o código del Dragon"
              buscar={buscarClientes}
              clave={(c) => c.id_cliente}
              render={(c) => (
                <span>
                  <span className="font-mono text-xs text-muted-foreground">{c.codigo}</span> {c.razon_social}
                  {c.ciudad && <span className="text-xs text-muted-foreground"> · {c.ciudad}</span>}
                </span>
              )}
              onElegir={(c) => elegirCliente(c.id_cliente)}
            />
            <p className="text-xs text-muted-foreground">
              El cliente lo confirma siempre una persona. Al controlar, el teléfono, mail o contacto del pedido quedan
              guardados para reconocerlo la próxima vez.
            </p>
          </div>
        )}
      </section>

      {/* Encabezado */}
      <section className="grid gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="oc" className="text-xs text-muted-foreground">
            N° de OC
          </Label>
          <Input id="oc" value={cab.oc_numero} disabled={!editable} onChange={(e) => cambiarCab("oc_numero", e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="entrega" className="text-xs text-muted-foreground">
            Fecha de entrega
            {p.fecha_entrega_origen && p.fecha_entrega_origen !== "manual" && (
              <span className="ml-1 font-normal">
                ({p.fecha_entrega_origen === "pedido" ? "del pedido" : p.fecha_entrega_origen === "urgente" ? "urgente: hoy" : "hoy + plazo"})
              </span>
            )}
          </Label>
          <Input
            id="entrega"
            type="date"
            value={cab.fecha_entrega}
            disabled={!editable}
            onChange={(e) => cambiarCab("fecha_entrega", e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="reparto" className="text-xs text-muted-foreground">
            Base del Dragon
          </Label>
          <select
            id="reparto"
            value={cab.reparto}
            disabled={!editable}
            onChange={(e) => cambiarCab("reparto", e.target.value as Reparto)}
            className="h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm"
          >
            <option value="NV">NV</option>
            <option value="PRUEBA">PRUEBA</option>
            <option value="50/50">Mitad y mitad</option>
          </select>
          {editable && p.id_cliente && !sucio && cab.reparto !== (detalle.cliente?.reparto_config ?? "NV") && (
            <button type="button" className="text-left text-[11px] text-hud-cyan underline" onClick={repartoPorDefecto}>
              Usar {cab.reparto} siempre para este cliente
            </button>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor="desc" className="text-xs text-muted-foreground">
            Descuento %
          </Label>
          <Input
            id="desc"
            inputMode="decimal"
            value={cab.descuento_pct}
            disabled={!editable}
            onChange={(e) => cambiarCab("descuento_pct", e.target.value)}
          />
        </div>
        <div className="space-y-1 sm:col-span-2 lg:col-span-4">
          <Label htmlFor="obs" className="text-xs text-muted-foreground">
            Observación general (va al final de la OBS del Dragon)
          </Label>
          <Input
            id="obs"
            value={cab.observacion}
            disabled={!editable}
            placeholder="Ej. urgente Cotrab"
            onChange={(e) => cambiarCab("observacion", e.target.value)}
          />
        </div>
      </section>

      {/* Avisos del pedido */}
      {motivosPedido.length > 0 && (
        <section className="space-y-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
          <ListaMotivos
            motivos={motivosPedido}
            onAceptar={editable ? (c) => aceptarPedido(c, true) : undefined}
            onDesaceptar={editable ? (c) => aceptarPedido(c, false) : undefined}
          />
          {editable && ocDuplicada && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (!window.confirm(`${ocDuplicada.texto} ¿Seguro que no es el mismo pedido y querés seguir igual?`)) return;
                const c = { ...cab, oc_duplicada_confirmada: true };
                setCab(c);
                void guardar(armarPayload(c, filas));
              }}
            >
              No es el mismo pedido: seguir igual
            </Button>
          )}
        </section>
      )}

      {/* Renglones */}
      <section className="rounded-md border border-hud-line">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1100px] text-sm">
            <thead className="bg-hud-panel-alt">
              <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
                <th className="w-6 px-1 py-2" />
                <th className="px-2 py-2">Código NV</th>
                <th className="px-2 py-2 text-right">Cant.</th>
                <th className="px-2 py-2 text-right">Precio</th>
                <th className="px-2 py-2">Fuerza N</th>
                <th className="px-2 py-2">Terminal cárter</th>
                <th className="px-2 py-2">Terminal vástago</th>
                <th className="px-2 py-2">Observación</th>
                <th className="px-2 py-2">Cód. cliente</th>
                <th className="px-2 py-2">Base</th>
                <th className="w-8 px-1 py-2" />
              </tr>
            </thead>
            <tbody>
              {filas.map((f) => {
                const r0 = f.original;
                const abierta = abiertas.has(f.clave);
                const codigoCambiado = !!r0 && (f.id_producto !== r0.id_producto || f.articulo_dragon !== r0.articulo_dragon);
                const motivos: Motivo[] = codigoCambiado || !r0 ? [] : r0.motivos ?? [];
                const rojoMedidas = motivos.some((m) => m.codigo === "medidas" && m.nivel === "rojo");
                const prod = codigoCambiado ? null : f.producto;
                const sugerencias = r0?.sugerencias?.filter((s) => s.codigo !== f.codigo) ?? [];
                const auto = codigoCambiado ? null : r0?.observacion_auto;
                return (
                  <FilaRenglon key={f.clave}>
                    <tr className="border-t border-hud-line/60 align-top">
                      <td className="px-1 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setAbiertas((s) => {
                              const n = new Set(s);
                              if (n.has(f.clave)) n.delete(f.clave);
                              else n.add(f.clave);
                              return n;
                            })
                          }
                          className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
                          aria-label="Ver detalle del renglón"
                        >
                          {abierta ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        </button>
                      </td>
                      <td className="min-w-52 px-2 py-1.5">
                        <div className="flex items-start gap-2">
                          <PuntoSemaforo semaforo={codigoCambiado ? null : r0?.semaforo ?? null} className="mt-1.5" />
                          <div className="min-w-0 flex-1 space-y-1">
                            {f.codigo ? (
                              <p>
                                <span className="font-mono font-bold">{f.codigo}</span>
                                {f.articulo_dragon && <span className="ml-1 text-[10px] text-muted-foreground">(artículo)</span>}
                                {(prod?.descripcion ?? f.descripcion) && (
                                  <span className="block truncate text-xs text-muted-foreground" title={prod?.descripcion ?? f.descripcion ?? ""}>
                                    {prod?.descripcion ?? f.descripcion}
                                  </span>
                                )}
                              </p>
                            ) : (
                              <p className="text-xs text-hud-bad">Sin código</p>
                            )}
                            {editable && (
                              <Buscador<Opcion>
                                placeholder={f.codigo ? "Cambiar código" : "Buscar código o artículo"}
                                buscar={buscarCodigos}
                                clave={(o) => (o.tipo === "producto" ? o.p.id_producto : `a-${o.a.articulo}`)}
                                render={(o) =>
                                  o.tipo === "producto" ? (
                                    <span>
                                      <span className="font-mono font-bold">{o.p.codigo_nv}</span>{" "}
                                      <span className="text-xs text-muted-foreground">
                                        {o.p.descripcion} · {txt(o.p.largo)}/{txt(o.p.carrera)} mm · {txt(o.p.fuerza_n)} N
                                      </span>
                                    </span>
                                  ) : (
                                    <span>
                                      <span className="font-mono font-bold">{o.a.articulo}</span>{" "}
                                      <span className="text-xs text-muted-foreground">{o.a.descripcion} · artículo del Dragon</span>
                                    </span>
                                  )
                                }
                                onElegir={(o) => elegirCodigo(f, o)}
                                className="text-xs"
                              />
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="w-20 px-2 py-1.5">
                        <Input
                          inputMode="decimal"
                          value={f.cantidad}
                          disabled={!editable}
                          onChange={(e) => cambiarFila(f.clave, { cantidad: e.target.value })}
                          className="h-8 text-right"
                        />
                      </td>
                      <td className="w-28 px-2 py-1.5">
                        <Input
                          inputMode="decimal"
                          value={f.precio}
                          disabled={!editable}
                          placeholder="sin precio"
                          onChange={(e) => cambiarFila(f.clave, { precio: e.target.value })}
                          className="h-8 text-right"
                        />
                      </td>
                      <td className="w-24 px-2 py-1.5">
                        <Input
                          inputMode="decimal"
                          value={f.fuerza_n}
                          disabled={!editable || !f.id_producto}
                          placeholder={prod?.fuerza_n ? txt(prod.fuerza_n) : ""}
                          title="Vacío = la del catálogo. Si cambia, va a la observación."
                          onChange={(e) => cambiarFila(f.clave, { fuerza_n: e.target.value })}
                          className="h-8 text-right"
                        />
                      </td>
                      <td className="w-40 px-2 py-1.5">
                        <SelectTerminal
                          valor={f.id_insumo_terminal_carter}
                          opciones={terminalesCarter}
                          catalogo={prod?.terminal_carter ? `${prod.terminal_carter} – ${prod.terminal_carter_desc ?? ""}` : null}
                          disabled={!editable || !f.id_producto}
                          onChange={(v) => cambiarFila(f.clave, { id_insumo_terminal_carter: v })}
                        />
                      </td>
                      <td className="w-40 px-2 py-1.5">
                        <SelectTerminal
                          valor={f.id_insumo_terminal_vastago}
                          opciones={terminalesVastago}
                          catalogo={prod?.terminal_vastago ? `${prod.terminal_vastago} – ${prod.terminal_vastago_desc ?? ""}` : null}
                          disabled={!editable || !f.id_producto}
                          onChange={(v) => cambiarFila(f.clave, { id_insumo_terminal_vastago: v })}
                        />
                      </td>
                      <td className="min-w-44 px-2 py-1.5">
                        <Input
                          value={f.observacion}
                          disabled={!editable}
                          placeholder="Cambio pedido"
                          onChange={(e) => cambiarFila(f.clave, { observacion: e.target.value })}
                          className="h-8"
                        />
                        {auto && <p className="mt-0.5 text-[11px] text-muted-foreground">Automática: {auto}</p>}
                      </td>
                      <td className="px-2 py-1.5 font-mono text-xs">
                        {r0?.codigo_cliente ?? <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="w-32 px-2 py-1.5">
                        {cab.reparto === "50/50" ? (
                          <div className="flex items-center gap-1 text-xs">
                            <Input
                              inputMode="decimal"
                              value={f.cantidad_nv}
                              disabled={!editable}
                              title="NV"
                              onChange={(e) => cambiarFila(f.clave, { cantidad_nv: e.target.value })}
                              className="h-8 w-12 px-1 text-right"
                            />
                            /
                            <Input
                              inputMode="decimal"
                              value={f.cantidad_prueba}
                              disabled={!editable}
                              title="PRUEBA"
                              onChange={(e) => cambiarFila(f.clave, { cantidad_prueba: e.target.value })}
                              className="h-8 w-12 px-1 text-right"
                            />
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">{cab.reparto}</span>
                        )}
                      </td>
                      <td className="px-1 py-1.5">
                        {editable && (
                          <button
                            type="button"
                            onClick={() => {
                              setFilas((fs) => fs.filter((x) => x.clave !== f.clave));
                              setSucio(true);
                            }}
                            className="rounded p-1 text-muted-foreground hover:bg-white/5 hover:text-hud-bad"
                            aria-label="Quitar renglón"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                    {/* Motivos + acciones rápidas */}
                    {(motivos.length > 0 || sugerencias.length > 0 || codigoCambiado) && (
                      <tr>
                        <td />
                        <td colSpan={10} className="px-2 pb-2">
                          {codigoCambiado && (
                            <p className="text-xs text-hud-cyan">Código cambiado: tocá Guardar para volver a controlarlo.</p>
                          )}
                          <ListaMotivos
                            motivos={motivos}
                            onAceptar={editable ? (c) => aceptarRenglon(f.clave, c, true) : undefined}
                            onDesaceptar={editable ? (c) => aceptarRenglon(f.clave, c, false) : undefined}
                          />
                          {editable && (
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              {sugerencias.map((s) => (
                                <button
                                  key={s.id_producto}
                                  type="button"
                                  onClick={() => usarSugerencia(f, s)}
                                  className="rounded border border-hud-cyan/40 px-1.5 py-0.5 text-[11px] text-hud-cyan hover:bg-hud-cyan-soft"
                                  title={s.motivo}
                                >
                                  Usar {s.codigo} <span className="text-muted-foreground">({s.motivo})</span>
                                </button>
                              ))}
                              {rojoMedidas && f.fuerza_pedida && prod?.fuerza_n && leerNumero(f.fuerza_pedida) !== prod.fuerza_n && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const fs = filas.map((x) =>
                                      x.clave === f.clave ? { ...x, fuerza_n: f.fuerza_pedida, medidas_confirmadas: true } : x
                                    );
                                    setFilas(fs);
                                    void guardar(armarPayload(cab, fs));
                                  }}
                                  className="rounded border border-hud-warn/50 px-1.5 py-0.5 text-[11px] text-hud-warn hover:bg-hud-warn/10"
                                >
                                  Fabricar con {f.fuerza_pedida} N (va en la observación)
                                </button>
                              )}
                              {rojoMedidas && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!window.confirm("¿Confirmás que va este código aunque las medidas pedidas no coincidan?")) return;
                                    const fs = filas.map((x) => (x.clave === f.clave ? { ...x, medidas_confirmadas: true } : x));
                                    setFilas(fs);
                                    void guardar(armarPayload(cab, fs));
                                  }}
                                  className="rounded border border-hud-line px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-white/5"
                                >
                                  Va este código igual
                                </button>
                              )}
                              {p.id_cliente && r0?.codigo_origen === "prefijo_sugerido" && r0.prefijo_sugerido && !codigoCambiado && (
                                <button
                                  type="button"
                                  onClick={() => guardarCodigoCliente(f, "prefijo")}
                                  className="rounded border border-hud-ok/40 px-1.5 py-0.5 text-[11px] text-hud-ok hover:bg-hud-ok/10"
                                >
                                  Guardar regla: quitar prefijo {r0.prefijo_sugerido}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    {abierta && (
                      <tr className="bg-white/[0.02]">
                        <td />
                        <td colSpan={10} className="space-y-2 px-2 pb-3 pt-1 text-xs">
                          {r0?.texto_original && (
                            <p>
                              <span className="text-muted-foreground">Texto original: </span>
                              <span className="whitespace-pre-wrap">{r0.texto_original}</span>
                              {r0.confianza && r0.confianza !== "alta" && (
                                <span className="ml-1 text-hud-warn">(lectura {r0.confianza})</span>
                              )}
                            </p>
                          )}
                          {(r0?.descripcion || r0?.oem || r0?.terminales_texto || r0?.cambio_pedido) && (
                            <p className="text-muted-foreground">
                              {[
                                r0?.descripcion && `Descripción: ${r0.descripcion}`,
                                r0?.oem && `OEM: ${r0.oem}`,
                                r0?.terminales_texto && `Terminales: ${r0.terminales_texto}`,
                                r0?.cambio_pedido && `Cambio pedido: ${r0.cambio_pedido}`,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          )}
                          <div className="flex flex-wrap items-end gap-2">
                            <span className="text-muted-foreground">Medidas pedidas:</span>
                            {(
                              [
                                ["largo_pedido", "Largo", prod?.largo],
                                ["carrera_pedida", "Carrera", prod?.carrera],
                                ["tubo_pedido", "Tubo", prod?.carter],
                                ["fuerza_pedida", "Fuerza N", prod?.fuerza_n],
                              ] as const
                            ).map(([k, etiqueta, cat]) => (
                              <label key={k} className="space-y-0.5">
                                <span className="block text-[10px] text-muted-foreground">
                                  {etiqueta}
                                  {cat != null && <> (cat. {txt(cat)})</>}
                                </span>
                                <Input
                                  inputMode="decimal"
                                  value={f[k]}
                                  disabled={!editable}
                                  onChange={(e) => cambiarFila(f.clave, { [k]: e.target.value } as Partial<Fila>)}
                                  className="h-7 w-20 text-right text-xs"
                                />
                              </label>
                            ))}
                          </div>
                          {editable && p.id_cliente && r0?.codigo_cliente && f.codigo && (
                            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => guardarCodigoCliente(f, "codigo")}>
                              <Save className="size-3.5" />
                              Guardar código del cliente: {r0.codigo_cliente} = {f.codigo}
                            </Button>
                          )}
                        </td>
                      </tr>
                    )}
                  </FilaRenglon>
                );
              })}
              {!filas.length && (
                <tr>
                  <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                    Sin renglones.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {editable && (
          <div className="border-t border-hud-line p-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const clave = nuevaClave();
                setFilas((fs) => [
                  ...fs,
                  {
                    clave,
                    id_renglon: null,
                    orden: fs.length + 1,
                    id_producto: null,
                    articulo_dragon: null,
                    codigo: null,
                    descripcion: null,
                    producto: null,
                    cantidad: "1",
                    cantidad_nv: "",
                    cantidad_prueba: "",
                    precio: "",
                    fuerza_pedida: "",
                    largo_pedido: "",
                    carrera_pedida: "",
                    tubo_pedido: "",
                    fuerza_n: "",
                    id_insumo_terminal_carter: "",
                    id_insumo_terminal_vastago: "",
                    observacion: "",
                    medidas_confirmadas: false,
                    aceptados: [],
                    original: null,
                  },
                ]);
                setSucio(true);
              }}
            >
              <Plus className="size-4" />
              Agregar renglón
            </Button>
          </div>
        )}
      </section>

      {/* Lo que va al Dragon */}
      {detalle.renglones.length > 0 && (
        <section className="space-y-1 rounded-md border border-hud-line bg-hud-panel/60 p-3 text-xs">
          <p>
            <span className="text-muted-foreground">OBS para el Dragon: </span>
            <span className="font-mono">{obs.texto}</span>
          </p>
          {obs.cortado.length > 0 && (
            <p className="text-hud-warn">
              No entra en el largo máximo del Dragon ({detalle.config?.dragon_obs_max} caracteres): {obs.cortado.join(" · ")}
            </p>
          )}
          <p className="text-muted-foreground">
            Total del pedido (sin descuento): {formatPesos(total)} · Entrega {formatFechaISO(p.fecha_entrega)}
            {detalle.renglones.some((r) => cambiosRenglon(r)) ? "" : " · sin cambios respecto del catálogo"}
          </p>
        </section>
      )}

      {/* Botones */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 border-t border-hud-line bg-background/95 px-1 py-3 backdrop-blur">
        {p.estado === "controlado" || p.estado === "csv_generado" ? (
          <>
            <span className="mr-auto text-xs text-muted-foreground">
              Controlado por {p.controlado_nombre} el {formatFechaHora(p.controlado_en)}
              {p.csv_generado_en && <> · CSV bajado {p.csv_veces} {p.csv_veces === 1 ? "vez" : "veces"} (último: {formatFechaHora(p.csv_generado_en)})</>}
            </span>
            <Button variant="ghost" onClick={reabrir} disabled={!!ocupado}>
              <RotateCcw className="size-4" />
              Reabrir
            </Button>
            <Button variant="ghost" onClick={descartar} disabled={!!ocupado}>
              <Ban className="size-4" />
              Descartar
            </Button>
            <Button onClick={csv} disabled={!!ocupado}>
              {ocupado === "csv" ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {p.estado === "csv_generado" ? "Volver a bajar CSV" : "Generar CSV para el Dragon"}
            </Button>
          </>
        ) : p.estado === "ingresado" ? (
          <span className="mr-auto text-sm text-hud-ok">
            Ingresado en el Dragon: pedido {p.pedido_base} {p.pedido_nro} ({formatFechaHora(p.ingresado_en)}).
          </span>
        ) : p.estado === "descartado" ? (
          <span className="mr-auto text-sm text-muted-foreground">
            Descartado por {p.descartado_nombre} el {formatFechaHora(p.descartado_en)}: {p.motivo_descarte}
          </span>
        ) : (
          <>
            {(rojosPedido > 0 || rojosRenglones > 0) && !sucio && (
              <span className="mr-auto text-xs text-hud-bad">
                {rojosPedido + rojosRenglones} en rojo: corregilos para poder controlar.
              </span>
            )}
            {sucio && <span className="mr-auto text-xs text-hud-warn">Hay cambios sin guardar.</span>}
            {!esConsulta && (
              <Button variant="ghost" onClick={descartar} disabled={!!ocupado}>
                <Ban className="size-4" />
                Descartar
              </Button>
            )}
            <Button variant="secondary" onClick={() => guardar(undefined, "Guardado.")} disabled={!!ocupado || !sucio}>
              {ocupado === "guardar" ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              Guardar
            </Button>
            <Button onClick={controlado} disabled={!!ocupado || (!sucio && rojosPedido + rojosRenglones > 0)}>
              {ocupado === "controlado" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              Controlado
            </Button>
          </>
        )}
      </div>

      <Historial detalle={detalle} />
    </div>
  );
}

function FilaRenglon({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

function SelectTerminal({
  valor,
  opciones,
  catalogo,
  disabled,
  onChange,
}: {
  valor: string;
  opciones: InsumoTerminal[];
  catalogo: string | null;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <select
      value={valor}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      title={catalogo ? `Catálogo: ${catalogo}` : undefined}
      className={cn(
        "h-8 w-full rounded-md border border-input bg-transparent px-1 text-xs",
        valor ? "text-hud-warn" : "text-muted-foreground"
      )}
    >
      <option value="">{catalogo ? `Catálogo (${catalogo.split(" – ")[0]})` : "Como el catálogo"}</option>
      {opciones.map((t) => (
        <option key={t.id_insumo} value={t.id_insumo}>
          {t.terminal ?? t.codigo} – {t.descripcion}
        </option>
      ))}
    </select>
  );
}

function Pistas({ pistas }: { pistas: DetallePedido["pedido"]["cliente_pistas"] }) {
  const partes = [
    ...(pistas?.razon_social ?? []),
    ...(pistas?.cuit ?? []).map((c) => `CUIT ${c}`),
    ...(pistas?.contactos ?? []),
    ...(pistas?.telefonos ?? []),
    ...(pistas?.emails ?? []),
  ];
  if (!partes.length) return <p className="text-xs text-muted-foreground">La lectura no encontró datos del cliente.</p>;
  return (
    <p className="text-xs text-muted-foreground">
      Datos del pedido: <span className="text-foreground">{partes.join(" · ")}</span>
    </p>
  );
}

const ACCIONES: Record<string, string> = {
  alta: "Cargado",
  lectura: "Leído con IA",
  error_lectura: "Error de lectura",
  a_mano: "Cargado a mano",
  cliente: "Cliente confirmado",
  controlado: "Controlado",
  reabierto: "Reabierto",
  csv: "CSV generado",
  descartado: "Descartado",
};

function Historial({ detalle }: { detalle: DetallePedido }) {
  const [abierto, setAbierto] = useState(false);
  if (!detalle.historial?.length) return null;
  return (
    <section className="rounded-md border border-hud-line bg-hud-panel/60 p-3 text-xs">
      <button type="button" className="flex items-center gap-1 font-bold text-muted-foreground" onClick={() => setAbierto((a) => !a)}>
        {abierto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        Historial
      </button>
      {abierto && (
        <ul className="mt-2 space-y-1">
          {detalle.historial.map((h, i) => (
            <li key={i} className="flex gap-2">
              <span className="tabular-nums text-muted-foreground">{formatFechaHora(h.fecha)}</span>
              <span className="font-semibold">{ACCIONES[h.accion] ?? h.accion}</span>
              <span className="text-muted-foreground">{h.usuario}</span>
              {h.detalle != null && (
                <span className="truncate text-muted-foreground">{detalleTexto(h.detalle)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function detalleTexto(d: unknown): string {
  if (!d || typeof d !== "object") return "";
  return Object.entries(d as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
    .join(" · ");
}
