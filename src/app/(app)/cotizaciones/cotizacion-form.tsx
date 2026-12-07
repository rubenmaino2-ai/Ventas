"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { History, Save, Trash2, UserRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatFechaISO, formatNumero, formatPesos, leerNumero, redondear2, sumarDias } from "@/lib/formato";
import { Buscador } from "./buscador";
import { AccionesCotizacion } from "./acciones";
import { guardarCotizacion, type CotizacionPayload } from "./actions";

export type ClienteElegido = { id: string; codigo: string; razon_social: string };

export type RenglonForm = {
  key: string;
  id_renglon?: string | null;
  id_producto: string | null;
  codigo_nv: string | null;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  cantidad: string;
  precio: string;
};

export type EstadoForm = {
  cliente: ClienteElegido | null;
  atencion: string;
  contacto_email: string;
  contacto_telefono: string;
  fecha: string;
  validez_dias: string;
  plazo_entrega_dias: string;
  fecha_entrega: string;
  forma_pago: string;
  texto_precios: string;
  observaciones: string;
  descuento_pct: string;
  iva_pct: string;
  es_prueba: boolean;
  renglones: RenglonForm[];
};

type Producto = {
  id_producto: string;
  codigo_nv: string;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n: number | null;
  terminal_carter: string | null;
  terminal_vastago: string | null;
};
type Cliente = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null };
type Contacto = { id_contacto: string; nombre: string; email: string | null; telefono: string | null };
type UltimoPrecio = { codigo_nv: string; precio_unitario: number; fecha: string; cotizacion: string; estado: string };

let contadorKey = 0;
const nuevaKey = () => `n${++contadorKey}-${Date.now()}`;

/** Qué se compara para saber si hay cambios sin guardar. */
function huella(f: EstadoForm) {
  return JSON.stringify({
    ...f,
    renglones: f.renglones.map((r) => [r.id_renglon, r.id_producto, r.descripcion, r.cantidad, r.precio]),
  });
}

export function CotizacionForm({
  inicial,
  id,
  codigo,
  esPrueba = false,
}: {
  inicial: EstadoForm;
  id?: string;
  codigo?: string;
  esPrueba?: boolean;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [f, setF] = useState<EstadoForm>(inicial);
  const [guardado, setGuardado] = useState(() => huella(inicial));
  const [pendiente, iniciar] = useTransition();
  const [contactos, setContactos] = useState<Contacto[]>([]);
  const [ultimos, setUltimos] = useState<Record<string, UltimoPrecio>>({});
  const precioRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const enfocar = useRef<string | null>(null);

  const sucio = huella(f) !== guardado;
  const set = <K extends keyof EstadoForm>(k: K, v: EstadoForm[K]) => setF((p) => ({ ...p, [k]: v }));

  // Fecha de entrega = fecha + plazo (se recalcula al cambiar fecha o plazo;
  // después se puede editar a mano).
  function cambiarFechaOPlazo(cambios: Partial<Pick<EstadoForm, "fecha" | "plazo_entrega_dias">>) {
    setF((p) => {
      const n = { ...p, ...cambios };
      const plazo = leerNumero(n.plazo_entrega_dias);
      if (n.fecha && plazo !== null) n.fecha_entrega = sumarDias(n.fecha, plazo);
      return n;
    });
  }

  // Contactos del cliente (public.contactos) para completar "Atención".
  const idCliente = f.cliente?.id;
  useEffect(() => {
    if (!idCliente) return;
    let vigente = true;
    supabase
      .from("contactos")
      .select("id_contacto, nombre, email, telefono")
      .eq("id_cliente", idCliente)
      .eq("activo", true)
      .order("nombre")
      .then(({ data }: { data: unknown[] | null }) => {
        if (vigente) setContactos((data ?? []) as Contacto[]);
      });
    return () => {
      vigente = false;
    };
  }, [idCliente, supabase]);

  // Último precio cotizado a este cliente por cada código.
  const codigos = useMemo(
    () => [...new Set(f.renglones.map((r) => r.codigo_nv).filter(Boolean))].sort().join("|"),
    [f.renglones]
  );
  useEffect(() => {
    if (!idCliente || !codigos) return;
    let vigente = true;
    supabase
      .schema("ventas")
      .rpc("ultimos_precios", { p_id_cliente: idCliente, p_codigos: codigos.split("|"), p_excluir: id ?? null })
      .then(({ data }: { data: unknown[] | null }) => {
        if (!vigente) return;
        const mapa: Record<string, UltimoPrecio> = {};
        for (const u of (data ?? []) as UltimoPrecio[]) mapa[u.codigo_nv] = u;
        setUltimos(mapa);
      });
    return () => {
      vigente = false;
    };
  }, [idCliente, codigos, id, supabase]);

  // Al agregar un artículo, el cursor va al precio del renglón nuevo.
  useEffect(() => {
    if (enfocar.current && precioRefs.current[enfocar.current]) {
      precioRefs.current[enfocar.current]?.focus();
      enfocar.current = null;
    }
  });

  // Aviso al salir con cambios sin guardar.
  useEffect(() => {
    if (!sucio) return;
    const aviso = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [sucio]);

  const buscarClientes = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as Cliente[];
    },
    [supabase]
  );
  const buscarProductos = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_productos", { p_texto: texto, p_limite: 20 });
      if (error) toast.error(error.message);
      return (data ?? []) as Producto[];
    },
    [supabase]
  );

  function agregarProducto(p: Producto) {
    const key = nuevaKey();
    setF((prev) => ({
      ...prev,
      renglones: [
        ...prev.renglones,
        {
          key,
          id_producto: p.id_producto,
          codigo_nv: p.codigo_nv,
          descripcion: p.descripcion,
          carrera: p.carrera,
          largo: p.largo,
          cantidad: "1",
          precio: "",
        },
      ],
    }));
    enfocar.current = key;
  }

  function cambiarRenglon(key: string, cambios: Partial<RenglonForm>) {
    setF((p) => ({ ...p, renglones: p.renglones.map((r) => (r.key === key ? { ...r, ...cambios } : r)) }));
  }

  // Totales en pantalla (mismo cálculo que la base; lo que vale es lo guardado).
  const totales = useMemo(() => {
    const subtotal = redondear2(
      f.renglones.reduce((s, r) => s + redondear2((leerNumero(r.cantidad) ?? 0) * (leerNumero(r.precio) ?? 0)), 0)
    );
    const descuento = redondear2((subtotal * (leerNumero(f.descuento_pct) ?? 0)) / 100);
    const neto = redondear2(subtotal - descuento);
    const iva = redondear2((neto * (leerNumero(f.iva_pct) ?? 0)) / 100);
    return { subtotal, descuento, neto, iva, total: redondear2(neto + iva) };
  }, [f.renglones, f.descuento_pct, f.iva_pct]);

  const validaHasta = f.fecha && leerNumero(f.validez_dias) !== null ? sumarDias(f.fecha, leerNumero(f.validez_dias)!) : "";

  async function guardar(): Promise<boolean> {
    if (!f.cliente) {
      toast.error("Elegí un cliente.");
      return false;
    }
    const payload: CotizacionPayload = {
      id_cotizacion: id ?? null,
      id_cliente: f.cliente.id,
      atencion: f.atencion,
      contacto_email: f.contacto_email,
      contacto_telefono: f.contacto_telefono,
      fecha: f.fecha,
      validez_dias: leerNumero(f.validez_dias) ?? 0,
      plazo_entrega_dias: leerNumero(f.plazo_entrega_dias) ?? 0,
      fecha_entrega: f.fecha_entrega,
      forma_pago: f.forma_pago,
      texto_precios: f.texto_precios,
      observaciones: f.observaciones,
      descuento_pct: leerNumero(f.descuento_pct) ?? 0,
      iva_pct: leerNumero(f.iva_pct) ?? 0,
      // En una cotización ya creada, "prueba" se cambia con su propio interruptor.
      es_prueba: id ? undefined : f.es_prueba,
      renglones: f.renglones.map((r) => ({
        id_renglon: r.id_renglon ?? null,
        id_producto: r.id_producto,
        descripcion: r.descripcion,
        cantidad: leerNumero(r.cantidad),
        precio_unitario: leerNumero(r.precio),
      })),
    };
    const r = await guardarCotizacion(payload);
    if (!r.ok || !r.datos) {
      toast.error(r.ok ? "No se pudo guardar." : r.error);
      return false;
    }
    if (!id) {
      setGuardado(huella(f));
      toast.success("Cotización creada.");
      router.replace(`/cotizaciones/${r.datos.id}`);
      return false; // la página cambia: lo que venía después no sigue
    }
    setGuardado(huella(f));
    router.refresh();
    return true;
  }

  function guardarClick() {
    iniciar(async () => {
      if ((await guardar()) && id) toast.success("Guardado.");
    });
  }

  return (
    <div className="space-y-5">
      {/* Cliente */}
      <section className="corner-bracket space-y-4 rounded-md border border-hud-line bg-hud-panel p-4">
        <p className="text-mono-label text-xs font-bold text-muted-foreground">Cliente</p>
        {f.cliente ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hud-line-strong bg-black/20 px-3 py-2">
            <p>
              <span className="font-mono text-sm text-hud-cyan">{f.cliente.codigo}</span>{" "}
              <span className="font-semibold">{f.cliente.razon_social}</span>
            </p>
            <Button variant="ghost" size="sm" onClick={() => set("cliente", null)}>
              Cambiar
            </Button>
          </div>
        ) : (
          <Buscador<Cliente>
            placeholder="Buscar cliente por código del Dragon o razón social…"
            buscar={buscarClientes}
            clave={(c) => c.id_cliente}
            autoFocus
            render={(c) => (
              <span>
                <span className="font-mono text-hud-cyan">{c.codigo}</span> {c.razon_social}
                {c.ciudad && <span className="text-muted-foreground"> · {c.ciudad}</span>}
              </span>
            )}
            onElegir={(c) => {
              setContactos([]);
              set("cliente", { id: c.id_cliente, codigo: c.codigo, razon_social: c.razon_social });
            }}
          />
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="atencion">Atención (contacto)</Label>
            <Input id="atencion" value={f.atencion} onChange={(e) => set("atencion", e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="contacto_email">Mail del contacto</Label>
            <Input
              id="contacto_email"
              type="email"
              value={f.contacto_email}
              onChange={(e) => set("contacto_email", e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="contacto_telefono">Teléfono / WhatsApp</Label>
            <Input
              id="contacto_telefono"
              value={f.contacto_telefono}
              placeholder="341 555-1234"
              onChange={(e) => set("contacto_telefono", e.target.value)}
            />
          </div>
        </div>
        {f.cliente && contactos.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            Contactos del cliente:
            {contactos.map((c) => (
              <button
                key={c.id_contacto}
                type="button"
                className="flex items-center gap-1 rounded border border-hud-line px-2 py-1 hover:bg-white/5 hover:text-foreground"
                onClick={() =>
                  setF((p) => ({
                    ...p,
                    atencion: c.nombre,
                    contacto_email: c.email ?? p.contacto_email,
                    contacto_telefono: c.telefono ?? p.contacto_telefono,
                  }))
                }
              >
                <UserRound className="size-3" /> {c.nombre}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Condiciones */}
      <section className="space-y-4 rounded-md border border-hud-line bg-hud-panel p-4">
        <p className="text-mono-label text-xs font-bold text-muted-foreground">
          Condiciones <span className="font-normal normal-case tracking-normal">(vienen de Configuración; se pueden cambiar)</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="space-y-1">
            <Label htmlFor="fecha">Fecha</Label>
            <Input id="fecha" type="date" value={f.fecha} onChange={(e) => cambiarFechaOPlazo({ fecha: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="validez">Validez (días)</Label>
            <Input
              id="validez"
              inputMode="numeric"
              value={f.validez_dias}
              onChange={(e) => set("validez_dias", e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Hasta {formatFechaISO(validaHasta)}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="plazo">Plazo de entrega (días)</Label>
            <Input
              id="plazo"
              inputMode="numeric"
              value={f.plazo_entrega_dias}
              onChange={(e) => cambiarFechaOPlazo({ plazo_entrega_dias: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="entrega">Fecha de entrega</Label>
            <Input
              id="entrega"
              type="date"
              value={f.fecha_entrega}
              onChange={(e) => set("fecha_entrega", e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="descuento">Descuento general (%)</Label>
            <Input
              id="descuento"
              inputMode="decimal"
              value={f.descuento_pct}
              onChange={(e) => set("descuento_pct", e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="iva">IVA (%)</Label>
            <Input id="iva" inputMode="decimal" value={f.iva_pct} onChange={(e) => set("iva_pct", e.target.value)} />
          </div>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="forma_pago">Forma de pago</Label>
            <Input id="forma_pago" value={f.forma_pago} onChange={(e) => set("forma_pago", e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="texto_precios">Precios</Label>
            <Input id="texto_precios" value={f.texto_precios} onChange={(e) => set("texto_precios", e.target.value)} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="observaciones">Observaciones (salen en el PDF)</Label>
          <Textarea
            id="observaciones"
            rows={2}
            value={f.observaciones}
            onChange={(e) => set("observaciones", e.target.value)}
          />
        </div>
      </section>

      {/* Renglones */}
      <section className="space-y-3 rounded-md border border-hud-line bg-hud-panel p-4">
        <p className="text-mono-label text-xs font-bold text-muted-foreground">Renglones</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
                <th className="w-8 py-1">#</th>
                <th className="w-28 py-1">Código</th>
                <th className="py-1">Descripción</th>
                <th className="w-24 py-1 text-right">Cant.</th>
                <th className="w-40 py-1 text-right">P. unitario</th>
                <th className="w-32 py-1 text-right">Subtotal</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {f.renglones.map((r, i) => {
                const sub = redondear2((leerNumero(r.cantidad) ?? 0) * (leerNumero(r.precio) ?? 0));
                const ultimo = r.codigo_nv ? ultimos[r.codigo_nv] : undefined;
                const medidas = [
                  r.carrera ? `Carrera ${formatNumero(r.carrera)} mm` : null,
                  r.largo ? `Largo ${formatNumero(r.largo)} mm` : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr key={r.key} className="border-t border-hud-line/60 align-top">
                    <td className="py-2 text-muted-foreground">{i + 1}</td>
                    <td className="py-2 font-mono font-semibold text-hud-cyan">{r.codigo_nv ?? "A desarrollar"}</td>
                    <td className="py-2 pr-3">
                      <Input
                        value={r.descripcion}
                        onChange={(e) => cambiarRenglon(r.key, { descripcion: e.target.value })}
                        className="h-8"
                      />
                      {medidas && <p className="mt-1 text-xs text-muted-foreground">{medidas}</p>}
                    </td>
                    <td className="py-2 pl-2">
                      <Input
                        inputMode="decimal"
                        value={r.cantidad}
                        onChange={(e) => cambiarRenglon(r.key, { cantidad: e.target.value })}
                        className="h-8 text-right"
                      />
                    </td>
                    <td className="py-2 pl-2">
                      <Input
                        ref={(el) => {
                          precioRefs.current[r.key] = el;
                        }}
                        inputMode="decimal"
                        placeholder="$ 0,00"
                        value={r.precio}
                        onChange={(e) => cambiarRenglon(r.key, { precio: e.target.value })}
                        className="h-8 text-right"
                      />
                      {ultimo && (
                        <button
                          type="button"
                          className="mt-1 flex w-full items-center justify-end gap-1 text-right text-[11px] text-hud-warn hover:underline"
                          title={`Cotizado el ${formatFechaISO(ultimo.fecha)} en ${ultimo.cotizacion}. Click para usarlo.`}
                          onClick={() =>
                            cambiarRenglon(r.key, { precio: String(ultimo.precio_unitario).replace(".", ",") })
                          }
                        >
                          <History className="size-3" />
                          Último: {formatPesos(ultimo.precio_unitario)} ({ultimo.cotizacion})
                        </button>
                      )}
                    </td>
                    <td className="py-2 pt-3.5 text-right tabular-nums">{formatPesos(sub)}</td>
                    <td className="py-2 pl-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="Quitar renglón"
                        onClick={() => setF((p) => ({ ...p, renglones: p.renglones.filter((x) => x.key !== r.key) }))}
                      >
                        <Trash2 className="size-4 text-muted-foreground" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Buscador<Producto>
          placeholder="Agregar artículo: código NV o descripción…"
          buscar={buscarProductos}
          clave={(p) => p.id_producto}
          render={(p) => (
            <span className="block">
              <span className="font-mono font-semibold text-hud-cyan">{p.codigo_nv}</span> {p.descripcion}
              <span className="block text-xs text-muted-foreground">
                {[
                  p.carrera ? `Carrera ${formatNumero(p.carrera)}` : null,
                  p.largo ? `Largo ${formatNumero(p.largo)}` : null,
                  p.fuerza_n ? `${formatNumero(p.fuerza_n)} N` : null,
                  p.terminal_carter || p.terminal_vastago
                    ? `Terminales: ${p.terminal_carter ?? "—"} / ${p.terminal_vastago ?? "—"}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          )}
          onElegir={agregarProducto}
        />

        <div className="ml-auto w-full max-w-xs space-y-1 pt-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="tabular-nums">{formatPesos(totales.subtotal)}</span>
          </div>
          {totales.descuento > 0 && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Descuento {formatNumero(leerNumero(f.descuento_pct))} %</span>
              <span className="tabular-nums">- {formatPesos(totales.descuento)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-muted-foreground">IVA {formatNumero(leerNumero(f.iva_pct))} %</span>
            <span className="tabular-nums">{formatPesos(totales.iva)}</span>
          </div>
          <div className="flex justify-between border-t border-hud-line-strong pt-2 text-lg font-bold">
            <span>Total</span>
            <span className="tabular-nums">{formatPesos(totales.total)}</span>
          </div>
        </div>
      </section>

      <div className="sticky bottom-0 z-20 -mx-4 space-y-3 border-t border-hud-line-strong bg-hud-panel-alt/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={guardarClick} disabled={pendiente || (!!id && !sucio)}>
            <Save className="size-4" />
            {pendiente ? "Guardando…" : id ? "Guardar borrador" : "Crear cotización"}
          </Button>
          {!id && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={f.es_prueba}
                onChange={(e) => set("es_prueba", e.target.checked)}
                className="size-4 accent-[var(--hud-cyan)]"
              />
              Es de prueba
            </label>
          )}
          {id && (
            <span className={`text-xs ${sucio ? "text-hud-warn" : "text-muted-foreground"}`}>
              {sucio ? "Hay cambios sin guardar (se guardan solos al ver/enviar el PDF)." : "Todo guardado."}
            </span>
          )}
        </div>
        {id && codigo && (
          <AccionesCotizacion
            id={id}
            codigo={codigo}
            estado="borrador"
            contactoEmail={f.contacto_email || null}
            esPrueba={esPrueba}
            bloqueado={pendiente}
            antesDe={async () => (sucio ? guardar() : true)}
          />
        )}
      </div>
    </div>
  );
}

export const nuevaClaveRenglon = nuevaKey;
