"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CircleAlert, Eye, Lightbulb, RotateCcw, TriangleAlert, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NOMBRE_CAMBIO, terminalTexto } from "@/lib/cotizaciones";
import { formatNumero, leerNumero } from "@/lib/formato";
import { DIAMETROS_VASTAGO, TOPES_FICHA_DEFECTO, calcularDesarrollo, vastagoPorFuerza, type TopesFicha } from "@/lib/ficha/calculo";
import { Buscador } from "./buscador";

export type Terminal = { id_terminal: string; codigo: string; descripcion: string | null };

/** Características de un código del catálogo (ventas.ficha_producto / buscar_por_medidas). */
export type FichaProducto = {
  id_producto: string;
  codigo_nv: string;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n: number | null;
  id_terminal_carter?: string | null;
  terminal_carter: string | null;
  id_terminal_vastago?: string | null;
  terminal_vastago: string | null;
  en_desarrollo: string | null;
};

/** Lo que se edita de un renglón a desarrollar. */
export type DatosDesarrollo = {
  base: FichaProducto | null;
  carrera: string;
  largo: string;
  fuerza: string;
  id_tc: string | null;
  id_tv: string | null;
  obs_tec: string;
  /** Ø del vástago: "" = según la fuerza (src/lib/ficha/calculo.ts). */
  dv: string;
};

type ProductoBusqueda = { id_producto: string; codigo_nv: string; descripcion: string };

/** Qué cambió respecto del código base (misma regla que la base de datos). */
export function cambiosDesarrollo(d: DatosDesarrollo): string[] {
  if (!d.base) return [];
  const b = d.base;
  const num = (v: number | null | undefined) => (v === null || v === undefined ? null : Number(v));
  const c: string[] = [];
  if (leerNumero(d.carrera) !== num(b.carrera)) c.push("carrera");
  if (leerNumero(d.largo) !== num(b.largo)) c.push("largo");
  if (leerNumero(d.fuerza) !== num(b.fuerza_n)) c.push("fuerza");
  if ((d.id_tc ?? null) !== (b.id_terminal_carter ?? null)) c.push("terminal_carter");
  if ((d.id_tv ?? null) !== (b.id_terminal_vastago ?? null)) c.push("terminal_vastago");
  return c;
}

/**
 * Cárter y diámetros de un renglón a desarrollar (la misma cuenta que la
 * ficha). Los errores no bloquean el guardado de la cotización: solo dicen
 * por qué no se puede armar la ficha.
 */
export function calculoDesarrollo(d: DatosDesarrollo, terminales: Terminal[], topes: TopesFicha = TOPES_FICHA_DEFECTO) {
  const cod = (id: string | null) => terminales.find((x) => x.id_terminal === id)?.codigo ?? "";
  const entrada = {
    largo: leerNumero(d.largo) ?? 0,
    carrera: leerNumero(d.carrera) ?? 0,
    fuerza: leerNumero(d.fuerza) ?? 0,
    tc: cod(d.id_tc),
    tv: cod(d.id_tv),
    dVastago: leerNumero(d.dv),
  };
  return { entrada, r: calcularDesarrollo(entrada, topes) };
}

/** Link a la vista previa de la ficha de un renglón a desarrollar (sin guardar nada). */
export function urlFichaDesarrollo(e: ReturnType<typeof calculoDesarrollo>["entrada"], base: string | null | undefined) {
  const q = new URLSearchParams({
    largo: String(e.largo),
    carrera: String(e.carrera),
    fuerza: String(e.fuerza),
    tc: e.tc,
    tv: e.tv,
  });
  if (e.dVastago) q.set("dv", String(e.dVastago));
  if (base) q.set("base", base);
  return `/fichas/vista/pdf?${q}`;
}

/**
 * Renglón a desarrollar sin información: ni observaciones técnicas, ni
 * medidas, ni código base. Con observaciones técnicas alcanza (las medidas
 * dejan de ser obligatorias); la base valida lo mismo al guardar.
 */
export function faltaInfoDesarrollo(d: DatosDesarrollo) {
  return (
    !d.obs_tec.trim() &&
    !d.base &&
    leerNumero(d.carrera) === null &&
    leerNumero(d.largo) === null &&
    leerNumero(d.fuerza) === null &&
    !d.id_tc &&
    !d.id_tv
  );
}

/**
 * Editor de un renglón "A desarrollar": basado en (opcional), carrera, largo,
 * fuerza, terminales y observaciones técnicas. Marca qué cambió respecto
 * del código base y busca códigos del catálogo que ya cumplan esas medidas
 * (ventas.buscar_por_medidas → buscador de Producción).
 */
export function RenglonDesarrollo({
  datos,
  terminales,
  onCambiar,
  onUsarCodigo,
  onSugerencias,
  topes = TOPES_FICHA_DEFECTO,
}: {
  datos: DatosDesarrollo;
  terminales: Terminal[];
  topes?: TopesFicha;
  onCambiar: (d: DatosDesarrollo) => void;
  onUsarCodigo: (p: FichaProducto) => void;
  onSugerencias: (codigos: string[]) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [sugeridos, setSugeridos] = useState<FichaProducto[]>([]);
  const cambios = cambiosDesarrollo(datos);
  const set = (c: Partial<DatosDesarrollo>) => onCambiar({ ...datos, ...c });

  const carrera = leerNumero(datos.carrera);
  const largo = leerNumero(datos.largo);
  const fuerza = leerNumero(datos.fuerza);

  // Códigos que ya cumplen estas medidas (con un respiro mientras se tipea).
  useEffect(() => {
    let vigente = true;
    const sinMedidas = carrera === null && largo === null && fuerza === null;
    const t = setTimeout(async () => {
      if (sinMedidas) {
        setSugeridos([]);
        onSugerencias([]);
        return;
      }
      const { data, error } = await supabase.schema("ventas").rpc("buscar_por_medidas", {
        p_carrera: carrera,
        p_largo: largo,
        p_fuerza_n: fuerza,
        p_id_terminal_carter: datos.id_tc,
        p_id_terminal_vastago: datos.id_tv,
      });
      if (!vigente) return;
      if (error) return void toast.error(error.message);
      const filas = (data ?? []) as FichaProducto[];
      setSugeridos(filas);
      onSugerencias(filas.filter((p) => !p.en_desarrollo).map((p) => p.codigo_nv));
    }, sinMedidas ? 0 : 400);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carrera, largo, fuerza, datos.id_tc, datos.id_tv, datos.base?.id_producto, supabase]);

  async function elegirBase(p: ProductoBusqueda) {
    const { data, error } = await supabase.schema("ventas").rpc("ficha_producto", { p_id_producto: p.id_producto });
    if (error) return void toast.error(error.message);
    const f = ((data ?? []) as FichaProducto[])[0];
    if (!f) return;
    // Precarga sus características; después se cambian las que difieren.
    onCambiar({
      ...datos,
      base: f,
      carrera: f.carrera === null ? "" : formatNumero(f.carrera),
      largo: f.largo === null ? "" : formatNumero(f.largo),
      fuerza: f.fuerza_n === null ? "" : formatNumero(f.fuerza_n),
      id_tc: f.id_terminal_carter ?? null,
      id_tv: f.id_terminal_vastago ?? null,
    });
  }

  const buscarBase = async (texto: string) => {
    const { data, error } = await supabase.schema("ventas").rpc("buscar_productos", { p_texto: texto, p_limite: 15 });
    if (error) toast.error(error.message);
    return (data ?? []) as ProductoBusqueda[];
  };

  const marcar = (campo: string) => (cambios.includes(campo) ? "border-hud-warn ring-1 ring-hud-warn/40" : "");
  const original = (campo: string, valor: string | null | undefined) =>
    cambios.includes(campo) ? (
      <p className="text-[11px] text-hud-warn">Cambia · base: {valor ?? "—"}</p>
    ) : null;
  const codTerminal = (id: string | null | undefined) => {
    const t = terminales.find((x) => x.id_terminal === id);
    return t ? terminalTexto(t.codigo, t.descripcion) : null;
  };
  const descDeCodigo = (codigo: string | null) => terminales.find((x) => x.codigo === codigo)?.descripcion ?? null;
  const sinInfo = faltaInfoDesarrollo(datos);
  const conObs = !!datos.obs_tec.trim();
  const calc = calculoDesarrollo(datos, terminales, topes);
  const sugeridoVastago = vastagoPorFuerza(calc.entrada.fuerza, topes);
  const hayMedidas = carrera !== null || largo !== null || fuerza !== null;

  return (
    <div className="mt-2 space-y-3 rounded-md border border-dashed border-hud-warn/50 bg-hud-warn/5 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[260px] flex-1 space-y-1">
          <Label className="text-xs">Basado en (opcional)</Label>
          {datos.base ? (
            <div className="flex items-center gap-2 rounded-md border border-hud-line bg-black/20 px-2 py-1 text-sm">
              <span className="font-mono font-semibold text-hud-cyan">{datos.base.codigo_nv}</span>
              <span className="truncate text-muted-foreground">{datos.base.descripcion}</span>
              <Button variant="ghost" size="icon-sm" title="Quitar el código base" onClick={() => set({ base: null })}>
                <X className="size-3.5" />
              </Button>
            </div>
          ) : (
            <Buscador<ProductoBusqueda>
              placeholder="Código existente, ej. 20020…"
              buscar={buscarBase}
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
        {datos.base && (
          <p className="pb-1 text-xs text-muted-foreground">
            {cambios.length
              ? `Cambia: ${cambios.map((c) => NOMBRE_CAMBIO[c] ?? c).join(", ")}`
              : "Todavía no cambiaste nada respecto del código base."}
          </p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="space-y-1">
          <Label className="text-xs">Carrera (mm)</Label>
          <Input
            inputMode="decimal"
            value={datos.carrera}
            onChange={(e) => set({ carrera: e.target.value })}
            className={`h-8 ${marcar("carrera")}`}
          />
          {original("carrera", datos.base?.carrera === null ? null : formatNumero(datos.base?.carrera))}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Largo (mm)</Label>
          <Input
            inputMode="decimal"
            value={datos.largo}
            onChange={(e) => set({ largo: e.target.value })}
            className={`h-8 ${marcar("largo")}`}
          />
          {original("largo", datos.base?.largo === null ? null : formatNumero(datos.base?.largo))}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Fuerza (N)</Label>
          <Input
            inputMode="decimal"
            value={datos.fuerza}
            onChange={(e) => set({ fuerza: e.target.value })}
            className={`h-8 ${marcar("fuerza")}`}
          />
          {original("fuerza", datos.base?.fuerza_n === null ? null : formatNumero(datos.base?.fuerza_n))}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Terminal cárter</Label>
          <select
            value={datos.id_tc ?? ""}
            onChange={(e) => set({ id_tc: e.target.value || null })}
            className={`h-8 w-full rounded-md border border-input bg-input/30 px-2 text-sm ${marcar("terminal_carter")}`}
          >
            <option value="">—</option>
            {terminales.map((t) => (
              <option key={t.id_terminal} value={t.id_terminal}>
                {terminalTexto(t.codigo, t.descripcion)}
              </option>
            ))}
          </select>
          {original("terminal_carter", codTerminal(datos.base?.id_terminal_carter))}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Terminal vástago</Label>
          <select
            value={datos.id_tv ?? ""}
            onChange={(e) => set({ id_tv: e.target.value || null })}
            className={`h-8 w-full rounded-md border border-input bg-input/30 px-2 text-sm ${marcar("terminal_vastago")}`}
          >
            <option value="">—</option>
            {terminales.map((t) => (
              <option key={t.id_terminal} value={t.id_terminal}>
                {terminalTexto(t.codigo, t.descripcion)}
              </option>
            ))}
          </select>
          {original("terminal_vastago", codTerminal(datos.base?.id_terminal_vastago))}
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Ø vástago</Label>
          <select
            value={datos.dv}
            onChange={(e) => set({ dv: e.target.value })}
            className="h-8 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
          >
            <option value="">Según la fuerza{sugeridoVastago ? ` (${formatNumero(sugeridoVastago)})` : ""}</option>
            {DIAMETROS_VASTAGO.map((d) => (
              <option key={d} value={String(d)}>
                {formatNumero(d)} mm{d === 12.45 ? " (GG)" : d === 16 ? " (EG)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {hayMedidas && (
        <div className="space-y-1 text-sm">
          {calc.r.errores.length ? (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <CircleAlert className="mt-px size-3.5 shrink-0" />
              Sin ficha: {calc.r.errores.join(" ")}
            </p>
          ) : (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Cárter calculado <b>{formatNumero(calc.r.carter!)} mm</b> · Ø cuerpo {formatNumero(calc.r.dCuerpo!)} · Ø vástago{" "}
                {formatNumero(calc.r.dVastago!)}
              </span>
              <a
                href={urlFichaDesarrollo(calc.entrada, datos.base?.codigo_nv)}
                target="_blank"
                rel="noopener"
                className="flex items-center gap-1 text-xs text-hud-cyan hover:underline"
              >
                <Eye className="size-3.5" /> Vista previa de la ficha
              </a>
            </p>
          )}
          {calc.r.avisos.map((t) => (
            <p key={t} className="flex items-start gap-1.5 text-xs text-hud-warn">
              <TriangleAlert className="mt-px size-3.5 shrink-0" /> {t}
            </p>
          ))}
        </div>
      )}

      <div className="space-y-1">
        <Label className="text-xs">Observaciones técnicas (van a Producción, no al PDF)</Label>
        <Textarea
          rows={2}
          value={datos.obs_tec}
          placeholder="Ej.: según muestra del cliente, mismo largo que el original con más fuerza…"
          onChange={(e) => set({ obs_tec: e.target.value })}
          className={sinInfo ? "border-hud-warn" : ""}
        />
        {sinInfo ? (
          <p className="flex items-start gap-1 text-[11px] text-hud-warn">
            <CircleAlert className="mt-px size-3 shrink-0" />
            Falta información: cargá las medidas (carrera, largo, fuerza, terminales), el código en el que se basa o
            las observaciones técnicas.
          </p>
        ) : (
          conObs && (
            <p className="text-[11px] text-muted-foreground">Con observaciones técnicas, las medidas no son obligatorias.</p>
          )
        )}
      </div>

      {sugeridos.length > 0 && (
        <div className="space-y-1 rounded-md border border-hud-cyan/40 bg-hud-cyan-soft/30 p-2 text-sm">
          <p className="flex items-center gap-1.5 font-semibold text-hud-cyan">
            <Lightbulb className="size-4" /> Ya hay códigos que cumplen estas medidas
            <span className="font-normal text-muted-foreground">(carrera y largo ± 2 mm, fuerza ± 5 %)</span>
          </p>
          <ul className="space-y-1">
            {sugeridos.map((p) => (
              <li key={p.id_producto} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <span className="font-mono font-semibold">{p.codigo_nv}</span>{" "}
                  <span className="text-muted-foreground">
                    {[
                      p.carrera ? `C ${formatNumero(p.carrera)}` : null,
                      p.largo ? `L ${formatNumero(p.largo)}` : null,
                      p.fuerza_n ? `${formatNumero(p.fuerza_n)} N` : null,
                      `Cárter ${terminalTexto(p.terminal_carter, descDeCodigo(p.terminal_carter))} · Vástago ${terminalTexto(
                        p.terminal_vastago,
                        descDeCodigo(p.terminal_vastago)
                      )}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {p.en_desarrollo && <span className="ml-2 text-xs text-hud-warn">{p.en_desarrollo}</span>}
                </span>
                {!p.en_desarrollo && (
                  <Button variant="outline" size="sm" onClick={() => onUsarCodigo(p)}>
                    Usar este código
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Botón para volver a armar la descripción automática. */
export function BotonRearmar({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
      title="Volver a armar la descripción con las características"
    >
      <RotateCcw className="size-3" /> Rearmar descripción
    </button>
  );
}
