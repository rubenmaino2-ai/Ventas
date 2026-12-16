"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Download, FilePlus2, FileText, Lightbulb, Mail, MessageCircle, Save, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { createClient } from "@/lib/supabase/client";
import { formatNumero, leerNumero } from "@/lib/formato";
import { terminalTexto } from "@/lib/cotizaciones";
import { TERMINALES } from "@/lib/ficha/terminales";
import { DIAMETROS_VASTAGO, calcularDesarrollo, vastagoPorFuerza, type TopesFicha } from "@/lib/ficha/calculo";
import type { PieFicha } from "@/lib/ficha/dibujo";
import { avisoDiferencia } from "@/lib/ficha/validar";
import { datosParaDibujo, medidasDe, type FilaCatalogo } from "@/lib/fichas";
import { FichaSvg } from "@/components/ficha/ficha-svg";
import { Buscador } from "../cotizaciones/buscador";
import type { Terminal } from "../cotizaciones/renglon-desarrollo";
import { guardarFicha, type Destinatario } from "./actions";
import { useEnvioFicha } from "./envio";

type ProductoBusqueda = { id_producto: string; codigo_nv: string; descripcion: string };
type ClienteBusqueda = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null };
type Sugerido = { id_producto: string; codigo_nv: string; descripcion: string; en_desarrollo: string | null };

export type InicialFicha = {
  id_ficha: string | null;
  modo: "catalogo" | "desarrollo";
  producto: FilaCatalogo | null;
  mostrar_descripcion: boolean;
  largo: string;
  carrera: string;
  fuerza: string;
  tc: string;
  tv: string;
  /** "" = según la fuerza. */
  dv: string;
  base: ProductoBusqueda | null;
  destinatario: Destinatario & { cliente_codigo: string | null };
};

const numero = (x: number | null | undefined) => (x === null || x === undefined ? "" : formatNumero(x));
const nombreDiametro = (d: number) => `${formatNumero(d)} mm${d === 12.45 ? " (GG)" : d === 16 ? " (EG)" : ""}`;
const OPCIONES_TERMINAL = Object.entries(TERMINALES).map(([k, t]) => ({ k, texto: `${k} – ${t.n}, ${t.d.toLowerCase()}` }));

/**
 * Ficha de producto: un código del catálogo o uno a desarrollar. El dibujo
 * se actualiza mientras se carga. Mirar o descargar no guarda nada; se
 * guarda con "Guardar", al enviarla o al crear una cotización.
 */
export function EditorFicha({
  inicial,
  pie,
  topes,
  terminales,
}: {
  inicial: InicialFicha;
  pie: PieFicha;
  topes: TopesFicha;
  terminales: Terminal[];
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [idFicha, setIdFicha] = useState<string | null>(inicial.id_ficha);
  const [modo, setModo] = useState(inicial.modo);
  const [producto, setProducto] = useState<FilaCatalogo | null>(inicial.producto);
  const [mostrarDesc, setMostrarDesc] = useState(inicial.mostrar_descripcion);
  const [largo, setLargo] = useState(inicial.largo);
  const [carrera, setCarrera] = useState(inicial.carrera);
  const [fuerza, setFuerza] = useState(inicial.fuerza);
  const [tc, setTc] = useState(inicial.tc);
  const [tv, setTv] = useState(inicial.tv);
  const [dv, setDv] = useState(inicial.dv);
  const [base, setBase] = useState<ProductoBusqueda | null>(inicial.base);
  const [dest, setDest] = useState(inicial.destinatario);
  const [sugeridos, setSugeridos] = useState<Sugerido[]>([]);

  const envio = useEnvioFicha({ alTerminar: (id) => router.push(`/fichas/${id}`) });

  // ---- Código del catálogo
  const catalogo = useMemo(() => {
    if (!producto) return null;
    const { datos, motivo } = datosParaDibujo(producto, { mostrarDescripcion: mostrarDesc });
    return { datos, motivo, aviso: avisoDiferencia(medidasDe(producto)) };
  }, [producto, mostrarDesc]);

  async function elegirProducto(p: { id_producto: string }) {
    const { data, error } = await supabase.schema("ventas").rpc("datos_ficha", { p_ids: [p.id_producto] });
    if (error) return void toast.error(error.message);
    const fila = ((data ?? []) as FilaCatalogo[])[0];
    if (!fila) return void toast.error("Ese código no tiene ficha: solo resortes RG y GG activos que no estén en desarrollo.");
    setProducto(fila);
  }

  // ---- A desarrollar
  const entrada = useMemo(
    () => ({
      largo: leerNumero(largo) ?? 0,
      carrera: leerNumero(carrera) ?? 0,
      fuerza: leerNumero(fuerza) ?? 0,
      tc,
      tv,
      dVastago: leerNumero(dv),
    }),
    [largo, carrera, fuerza, tc, tv, dv]
  );
  const desarrollo = useMemo(() => {
    const r = calcularDesarrollo(entrada, topes);
    if (r.errores.length) return { r, datos: null };
    const { datos } = datosParaDibujo(
      { ...entrada, carter: r.carter, dCuerpo: r.dCuerpo, dVastago: r.dVastago },
      { aDesarrollar: true, descripcion: base ? `Basado en ${base.codigo_nv}` : "" }
    );
    return { r, datos };
  }, [entrada, topes, base]);
  const sugeridoVastago = vastagoPorFuerza(entrada.fuerza, topes);

  async function elegirBase(p: ProductoBusqueda) {
    const { data, error } = await supabase.schema("ventas").rpc("datos_ficha", { p_ids: [p.id_producto] });
    if (error) return void toast.error(error.message);
    const f = ((data ?? []) as FilaCatalogo[])[0];
    setBase(p);
    if (!f) return void toast.message("Ese código no tiene medidas para la ficha: cargalas a mano.");
    // Precarga sus medidas; después se cambian las que difieren.
    setLargo(numero(f.largo));
    setCarrera(numero(f.carrera));
    setFuerza(numero(f.fuerza));
    if (f.terminal_carter && TERMINALES[f.terminal_carter]) setTc(f.terminal_carter);
    if (f.terminal_vastago && TERMINALES[f.terminal_vastago]) setTv(f.terminal_vastago);
    setDv(f.d_vastago && DIAMETROS_VASTAGO.includes(Number(f.d_vastago)) ? String(f.d_vastago) : "");
  }

  // ¿Ya existe un código con esas medidas?
  const idTerminal = useCallback((codigo: string) => terminales.find((t) => t.codigo === codigo)?.id_terminal ?? null, [terminales]);
  useEffect(() => {
    if (modo !== "desarrollo") return;
    let vigente = true;
    const t = setTimeout(async () => {
      if (!(entrada.largo > 0 && entrada.carrera > 0 && entrada.fuerza > 0)) {
        setSugeridos([]);
        return;
      }
      const { data } = await supabase.schema("ventas").rpc("buscar_por_medidas", {
        p_carrera: entrada.carrera,
        p_largo: entrada.largo,
        p_fuerza_n: entrada.fuerza,
        p_id_terminal_carter: idTerminal(entrada.tc),
        p_id_terminal_vastago: idTerminal(entrada.tv),
      });
      if (vigente) setSugeridos(((data ?? []) as Sugerido[]).filter((s) => s.codigo_nv !== base?.codigo_nv));
    }, 400);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [modo, entrada, idTerminal, supabase, base?.codigo_nv]);

  function usarCodigo(s: Sugerido) {
    setModo("catalogo");
    void elegirProducto(s);
  }

  // ---- Destinatario
  const buscarClientes = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as ClienteBusqueda[];
    },
    [supabase]
  );
  const buscarProductos = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_productos", { p_texto: texto, p_limite: 20 });
      if (error) toast.error(error.message);
      return (data ?? []) as ProductoBusqueda[];
    },
    [supabase]
  );

  // ---- Qué se muestra y si se puede enviar
  const datos = modo === "catalogo" ? (catalogo?.datos ?? null) : desarrollo.datos;
  const motivo =
    modo === "catalogo"
      ? producto
        ? (catalogo?.motivo ?? null)
        : "Elegí un código del catálogo."
      : desarrollo.r.errores.join(" ") || null;

  const urlPdf = (descargar: boolean) => {
    const q = new URLSearchParams();
    if (modo === "catalogo" && producto) {
      q.set("producto", producto.id_producto);
      if (mostrarDesc) q.set("descripcion", "1");
    } else {
      q.set("largo", String(entrada.largo));
      q.set("carrera", String(entrada.carrera));
      q.set("fuerza", String(entrada.fuerza));
      q.set("tc", tc);
      q.set("tv", tv);
      if (entrada.dVastago) q.set("dv", String(entrada.dVastago));
      if (base) q.set("base", base.codigo_nv);
    }
    if (descargar) q.set("descargar", "1");
    return `/fichas/vista/pdf?${q}`;
  };

  /** Guarda (alta o edición si no se envió) y devuelve el id. */
  async function guardar(): Promise<string | null> {
    if (motivo) {
      toast.error(motivo);
      return null;
    }
    const r = await guardarFicha({
      id_ficha: idFicha,
      a_desarrollar: modo === "desarrollo",
      id_producto: modo === "catalogo" ? (producto?.id_producto ?? null) : null,
      mostrar_descripcion: mostrarDesc,
      entrada: modo === "desarrollo" ? entrada : null,
      id_producto_base: modo === "desarrollo" ? (base?.id_producto ?? null) : null,
      id_cliente: dest.id_cliente,
      cliente_nombre: dest.cliente_nombre,
      contacto: dest.contacto,
      contacto_telefono: dest.contacto_telefono,
      contacto_email: dest.contacto_email,
    });
    if (!r.ok || !r.datos) {
      toast.error(r.ok ? "No se pudo guardar." : r.error);
      return null;
    }
    setIdFicha(r.datos.id);
    return r.datos.id;
  }

  const terminalApp = (codigo: string | null, desc: string | null) =>
    codigo ? `${terminalTexto(codigo, desc)}${TERMINALES[codigo] ? ` · en la ficha: ${TERMINALES[codigo].n}` : ""}` : "—";
  const descProd = (codigo: string) => terminales.find((t) => t.codigo === codigo)?.descripcion ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Tipo de ficha">
        {(
          [
            ["catalogo", "A. Código del catálogo"],
            ["desarrollo", "B. Código a desarrollar"],
          ] as const
        ).map(([v, t]) => (
          <Button key={v} variant={modo === v ? "default" : "outline"} role="radio" aria-checked={modo === v} onClick={() => setModo(v)}>
            {t}
          </Button>
        ))}
      </div>

      {modo === "catalogo" ? (
        <div className="grid gap-3 rounded-md border border-hud-line bg-hud-panel/60 p-3 sm:grid-cols-[minmax(0,420px)_auto] sm:items-end">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Código</Label>
            {producto ? (
              <div className="flex items-center gap-2 rounded-md border border-hud-line bg-black/20 px-2 py-1.5 text-sm">
                <span className="font-mono font-semibold text-hud-cyan">{producto.codigo_nv}</span>
                <span className="truncate text-muted-foreground">{producto.descripcion}</span>
                <Button variant="ghost" size="icon-sm" title="Elegir otro código" onClick={() => setProducto(null)}>
                  <X className="size-3.5" />
                </Button>
              </div>
            ) : (
              <Buscador<ProductoBusqueda>
                placeholder="Buscar código o descripción, ej. 20017…"
                buscar={buscarProductos}
                clave={(p) => p.id_producto}
                render={(p) => (
                  <span>
                    <span className="font-mono font-semibold text-hud-cyan">{p.codigo_nv}</span> {p.descripcion}
                  </span>
                )}
                onElegir={elegirProducto}
                autoFocus
              />
            )}
          </div>
          <label className="flex items-center gap-2 pb-1 text-sm">
            <Switch checked={mostrarDesc} onCheckedChange={setMostrarDesc} />
            Mostrar la descripción
          </label>
          {producto && (
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Cárter: {terminalApp(producto.terminal_carter, producto.terminal_carter_desc)} · Vástago:{" "}
              {terminalApp(producto.terminal_vastago, producto.terminal_vastago_desc)}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3 rounded-md border border-dashed border-hud-warn/50 bg-hud-warn/5 p-3">
          <div className="max-w-[420px] space-y-1">
            <Label className="text-xs">Basado en (opcional)</Label>
            {base ? (
              <div className="flex items-center gap-2 rounded-md border border-hud-line bg-black/20 px-2 py-1 text-sm">
                <span className="font-mono font-semibold text-hud-cyan">{base.codigo_nv}</span>
                <span className="truncate text-muted-foreground">{base.descripcion}</span>
                <Button variant="ghost" size="icon-sm" title="Quitar el código base" onClick={() => setBase(null)}>
                  <X className="size-3.5" />
                </Button>
              </div>
            ) : (
              <Buscador<ProductoBusqueda>
                placeholder="Código existente, ej. 20020…"
                buscar={buscarProductos}
                clave={(p) => p.id_producto}
                render={(p) => (
                  <span>
                    <span className="font-mono font-semibold text-hud-cyan">{p.codigo_nv}</span> {p.descripcion}
                  </span>
                )}
                onElegir={elegirBase}
              />
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Campo label="Largo abierto (mm)" value={largo} onChange={setLargo} />
            <Campo label="Carrera (mm)" value={carrera} onChange={setCarrera} />
            <Campo label="Fuerza (N)" value={fuerza} onChange={setFuerza} />
            <SelectTerminal label="Terminal cárter" value={tc} onChange={setTc} />
            <SelectTerminal label="Terminal vástago" value={tv} onChange={setTv} />
            <div className="space-y-1">
              <Label className="text-xs">Ø vástago</Label>
              <select
                value={dv}
                onChange={(e) => setDv(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
              >
                <option value="">Según la fuerza{sugeridoVastago ? ` (${formatNumero(sugeridoVastago)})` : ""}</option>
                {DIAMETROS_VASTAGO.map((d) => (
                  <option key={d} value={String(d)}>
                    {nombreDiametro(d)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {desarrollo.r.carter !== undefined && !desarrollo.r.errores.length && (
            <p className="text-sm">
              Cárter calculado <b>{formatNumero(desarrollo.r.carter)} mm</b> · Ø cuerpo <b>{formatNumero(desarrollo.r.dCuerpo!)}</b> · Ø
              vástago <b>{formatNumero(desarrollo.r.dVastago!)}</b>
            </p>
          )}
          {desarrollo.r.avisos.map((t) => (
            <p key={t} className="flex items-start gap-1.5 text-sm text-hud-warn">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {t}
            </p>
          ))}
          {sugeridos.length > 0 && (
            <div className="space-y-1 rounded-md border border-hud-cyan/40 bg-hud-cyan-soft/30 p-2 text-sm">
              <p className="flex items-center gap-1.5 font-semibold text-hud-cyan">
                <Lightbulb className="size-4" /> Ya existe un código con esas medidas
                <span className="font-normal text-muted-foreground">(carrera y largo ± 2 mm, fuerza ± 5 %)</span>
              </p>
              <ul className="space-y-1">
                {sugeridos.map((s) => (
                  <li key={s.id_producto} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <span className="font-mono font-semibold">{s.codigo_nv}</span>{" "}
                      <span className="text-muted-foreground">{s.descripcion}</span>
                      {s.en_desarrollo && <span className="ml-2 text-xs text-hud-warn">{s.en_desarrollo}</span>}
                    </span>
                    {!s.en_desarrollo && (
                      <Button variant="outline" size="sm" onClick={() => usarCodigo(s)}>
                        Usar este código
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            La ficha dice &quot;A DESARROLLAR&quot; y &quot;medidas sujetas a confirmación técnica&quot;. Terminales en Producción:{" "}
            {tc ? terminalTexto(tc, descProd(tc)) : "—"} / {tv ? terminalTexto(tv, descProd(tv)) : "—"}
          </p>
        </div>
      )}

      {motivo && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {motivo}
        </p>
      )}
      {modo === "catalogo" && catalogo?.aviso && (
        <p className="flex items-start gap-2 text-sm text-hud-warn">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {catalogo.aviso} (solo para vos: la ficha sale igual, sin acotar el
          centro de los terminales).
        </p>
      )}

      {datos && <FichaSvg datos={datos} pie={pie} />}

      <div className="space-y-2 rounded-md border border-hud-line bg-hud-panel/60 p-3">
        <p className="text-mono-label text-xs font-bold text-muted-foreground">Para quién (opcional)</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">
            Nombre
            <Input value={dest.contacto} onChange={(e) => setDest({ ...dest, contacto: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">
            Teléfono
            <Input value={dest.contacto_telefono} onChange={(e) => setDest({ ...dest, contacto_telefono: e.target.value })} />
          </label>
          <label className="grid gap-1 text-sm">
            Mail
            <Input type="email" value={dest.contacto_email} onChange={(e) => setDest({ ...dest, contacto_email: e.target.value })} />
          </label>
        </div>
        {dest.id_cliente ? (
          <div className="flex max-w-xl items-center justify-between gap-2 rounded-md border border-hud-line px-3 py-1.5 text-sm">
            <span>
              <span className="font-mono text-hud-cyan">{dest.cliente_codigo}</span> {dest.cliente_nombre}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDest({ ...dest, id_cliente: null, cliente_codigo: null, cliente_nombre: "" })}
            >
              Quitar
            </Button>
          </div>
        ) : (
          <div className="max-w-xl space-y-1">
            <Label className="text-xs text-muted-foreground">¿Ya es cliente? Buscalo</Label>
            <Buscador<ClienteBusqueda>
              placeholder="Buscar cliente…"
              buscar={buscarClientes}
              clave={(x) => x.id_cliente}
              render={(x) => (
                <span>
                  <span className="font-mono text-hud-cyan">{x.codigo}</span> {x.razon_social}
                </span>
              )}
              onElegir={(x) => setDest({ ...dest, id_cliente: x.id_cliente, cliente_codigo: x.codigo, cliente_nombre: x.razon_social })}
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" asChild disabled={!datos}>
          <a href={datos ? urlPdf(false) : undefined} target="_blank" rel="noopener" aria-disabled={!datos}>
            <FileText className="size-4" /> Ver PDF
          </a>
        </Button>
        <Button variant="outline" asChild disabled={!datos}>
          <a href={datos ? urlPdf(true) : undefined} aria-disabled={!datos}>
            <Download className="size-4" /> Descargar PDF
          </a>
        </Button>
        <Button disabled={!datos || envio.pendiente} onClick={() => envio.abrirMail(guardar, dest.contacto_email)}>
          <Mail className="size-4" /> Enviar por mail
        </Button>
        <Button variant="outline" disabled={!datos || envio.pendiente} onClick={() => envio.whatsapp(guardar)}>
          <MessageCircle className="size-4" /> Compartir por WhatsApp
        </Button>
        <Button
          variant="secondary"
          disabled={!datos || envio.pendiente}
          onClick={() =>
            envio.iniciar(async () => {
              const id = await guardar();
              if (id) router.push(`/cotizaciones/nueva?ficha=${id}`);
            })
          }
        >
          <FilePlus2 className="size-4" /> Crear cotización
        </Button>
        <Button
          variant="ghost"
          disabled={!datos || envio.pendiente}
          onClick={() =>
            envio.iniciar(async () => {
              const id = await guardar();
              if (id) {
                toast.success("Ficha guardada.");
                router.push(`/fichas/${id}`);
              }
            })
          }
        >
          <Save className="size-4" /> Guardar
        </Button>
      </div>
      {envio.dialogos}
    </div>
  );
}

function Campo({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className="h-8" />
    </div>
  );
}

function SelectTerminal({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-full rounded-md border border-input bg-input/30 px-2 text-sm">
        <option value="">—</option>
        {OPCIONES_TERMINAL.map((o) => (
          <option key={o.k} value={o.k}>
            {o.texto}
          </option>
        ))}
      </select>
    </div>
  );
}
