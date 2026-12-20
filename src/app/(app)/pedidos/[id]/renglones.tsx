"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, History, Plus, Search, Trash2, Undo2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { formatFechaISO, formatNumero, formatPesos, leerNumero } from "@/lib/formato";
import { Button } from "@/components/ui/button";
import { Buscador } from "../../cotizaciones/buscador";
import {
  aceptarRenglon,
  guardarEquivalencia,
  guardarRenglon,
  quitarRenglon,
  type Resultado,
} from "../actions";
import { Semaforo } from "../estado";
import type { InsumoTerminal, Motivo, PedidoRecibido, RenglonRecibido } from "./tipos";

export type Ejecutar = (f: () => Promise<Resultado<unknown>>, ok?: string) => Promise<boolean>;

type ProductoBusqueda = { id_producto: string; codigo_nv: string; descripcion: string };

const celda = "h-8 w-full rounded border border-transparent bg-transparent px-1.5 text-sm hover:border-hud-line focus:border-hud-cyan focus:outline-none disabled:hover:border-transparent";

/** Campo que guarda al salir (o con Enter) si cambió. */
function Campo({
  valor,
  onGuardar,
  disabled,
  className,
  placeholder,
  numero,
  ariaLabel,
}: {
  valor: string;
  onGuardar: (v: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  numero?: boolean;
  ariaLabel: string;
}) {
  return (
    <input
      key={valor}
      defaultValue={valor}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      inputMode={numero ? "decimal" : undefined}
      className={cn(celda, numero && "text-right tabular-nums", className)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          (e.target as HTMLInputElement).value = valor;
          (e.target as HTMLInputElement).blur();
        }
      }}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v !== valor) onGuardar(v);
      }}
    />
  );
}

const num = (n: number | null | undefined) => (n == null ? "" : formatNumero(n));

export function Renglones({
  pedido,
  insumos,
  editable,
  ejecutar,
}: {
  pedido: PedidoRecibido;
  insumos: InsumoTerminal[];
  editable: boolean;
  ejecutar: Ejecutar;
}) {
  const id = pedido.id_pedido_recibido;
  const carter = insumos.filter((i) => i.categoria === "terminal_carter");
  const vastago = insumos.filter((i) => i.categoria === "terminal_vastago");
  const conReparto = pedido.reparto === "50/50" || pedido.renglones.some((r) => r.reparto_manual);

  const guardar = (r: RenglonRecibido, cambios: Record<string, unknown>, ok?: string) =>
    ejecutar(() => guardarRenglon(id, { id_renglon: r.id_renglon, ...cambios }), ok);

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border border-hud-line">
        <table className="w-full min-w-[1150px] text-sm">
          <thead className="bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="w-8 px-2 py-2"></th>
              <th className="w-[150px] px-2 py-2">Código NV</th>
              <th className="w-[70px] px-2 py-2 text-right">Cant.</th>
              {conReparto && <th className="w-[110px] px-2 py-2 text-center">NV / PRUEBA</th>}
              <th className="w-[110px] px-2 py-2 text-right">Precio unit.</th>
              <th className="w-[80px] px-2 py-2 text-right">Fuerza N</th>
              <th className="w-[150px] px-2 py-2">Terminal cárter</th>
              <th className="w-[150px] px-2 py-2">Terminal vástago</th>
              <th className="px-2 py-2">Observación</th>
              <th className="w-[120px] px-2 py-2">Del cliente</th>
              <th className="w-10 px-2 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {pedido.renglones.map((r) => (
              <Fila
                key={r.id_renglon}
                r={r}
                pedido={pedido}
                carter={carter}
                vastago={vastago}
                editable={editable}
                conReparto={conReparto}
                guardar={guardar}
                ejecutar={ejecutar}
              />
            ))}
            {pedido.renglones.length === 0 && (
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
        <Button variant="secondary" size="sm" onClick={() => ejecutar(() => guardarRenglon(id, {}), "Renglón agregado.")}>
          <Plus className="size-4" />
          Agregar renglón
        </Button>
      )}
    </div>
  );
}

function Fila({
  r,
  pedido,
  carter,
  vastago,
  editable,
  conReparto,
  guardar,
  ejecutar,
}: {
  r: RenglonRecibido;
  pedido: PedidoRecibido;
  carter: InsumoTerminal[];
  vastago: InsumoTerminal[];
  editable: boolean;
  conReparto: boolean;
  guardar: (r: RenglonRecibido, cambios: Record<string, unknown>, ok?: string) => Promise<boolean>;
  ejecutar: Ejecutar;
}) {
  const id = pedido.id_pedido_recibido;
  const [buscando, setBuscando] = useState(false);
  const [verPrecios, setVerPrecios] = useState(false);
  const supabase = useMemo(() => createClient(), []);
  const codigo = r.articulo_dragon ?? r.codigo_nv ?? "";
  const p = r.producto;
  const rojo = r.semaforo === "rojo";

  async function buscarProductos(texto: string) {
    const { data, error } = await supabase.schema("ventas").rpc("buscar_productos", { p_texto: texto, p_limite: 15 });
    if (error) toast.error(error.message);
    return (data ?? []) as ProductoBusqueda[];
  }

  const terminalCatalogo = (cod: string | null | undefined, desc: string | null | undefined) =>
    cod ? `Catálogo: ${cod}${desc ? ` – ${desc}` : ""}` : "Catálogo";

  // Lo que la persona puede hacer sobre los motivos.
  const medidas = r.motivos.find((m) => m.clave === "medidas");
  const prefijo = r.origen_codigo === "prefijo_deducido" ? r.sugerencias.find((s) => s.tipo === "prefijo")?.prefijo : undefined;
  const codigoCliente = r.codigo_cliente ?? (r.codigo_escrito && r.codigo_escrito !== r.codigo_nv ? r.codigo_escrito : null);
  const puedeGuardarCodigo =
    editable &&
    !!codigoCliente &&
    (r.id_producto || r.articulo_dragon) &&
    r.origen_codigo !== "equivalencia" &&
    !!pedido.cliente_confirmado_por;

  return (
    <>
      <tr className={cn("border-t border-hud-line/60 align-top", rojo && "bg-red-500/5")}>
        <td className="px-2 py-2">
          <Semaforo valor={r.semaforo} />
        </td>
        <td className="px-1 py-1">
          <Campo
            valor={codigo}
            disabled={!editable}
            ariaLabel={`Código del renglón ${r.orden}`}
            placeholder="Código"
            className="font-mono font-bold"
            onGuardar={(v) => guardar(r, { codigo: v })}
          />
          {p ? (
            <p className="px-1.5 text-[11px] leading-tight text-muted-foreground">{p.descripcion}</p>
          ) : r.articulo_dragon ? (
            <p className="px-1.5 text-[11px] text-muted-foreground">Artículo del Dragon</p>
          ) : null}
          {editable &&
            (buscando ? (
              <Buscador<ProductoBusqueda>
                placeholder="Buscar en el catálogo"
                autoFocus
                className="mt-1"
                buscar={buscarProductos}
                clave={(o) => o.id_producto}
                render={(o) => (
                  <span>
                    <span className="font-mono font-bold">{o.codigo_nv}</span> {o.descripcion}
                  </span>
                )}
                onElegir={(o) => {
                  setBuscando(false);
                  void guardar(r, { codigo: o.codigo_nv });
                }}
              />
            ) : (
              <button type="button" onClick={() => setBuscando(true)} className="flex items-center gap-1 px-1.5 text-[11px] text-hud-cyan hover:underline">
                <Search className="size-3" /> Buscar
              </button>
            ))}
        </td>
        <td className="px-1 py-1">
          <Campo
            numero
            valor={num(r.cantidad)}
            disabled={!editable}
            ariaLabel={`Cantidad del renglón ${r.orden}`}
            onGuardar={(v) => guardar(r, { cantidad: v === "" ? null : leerNumero(v) })}
          />
        </td>
        {conReparto && (
          <td className="px-1 py-1">
            <div className="flex items-center gap-1">
              <Campo
                numero
                valor={num(r.cantidad_nv)}
                disabled={!editable}
                ariaLabel={`Cantidad NV del renglón ${r.orden}`}
                onGuardar={(v) => guardar(r, { cantidad_nv: leerNumero(v) ?? 0, cantidad_prueba: r.cantidad_prueba ?? 0 })}
              />
              <span className="text-muted-foreground">/</span>
              <Campo
                numero
                valor={num(r.cantidad_prueba)}
                disabled={!editable}
                ariaLabel={`Cantidad PRUEBA del renglón ${r.orden}`}
                onGuardar={(v) => guardar(r, { cantidad_nv: r.cantidad_nv ?? 0, cantidad_prueba: leerNumero(v) ?? 0 })}
              />
            </div>
          </td>
        )}
        <td className="px-1 py-1">
          <Campo
            numero
            valor={r.precio == null ? "" : formatNumero(r.precio)}
            disabled={!editable}
            ariaLabel={`Precio del renglón ${r.orden}`}
            placeholder="Sin precio"
            onGuardar={(v) => guardar(r, { precio: v === "" ? null : leerNumero(v) })}
          />
          {codigo && (
            <button
              type="button"
              className="flex items-center gap-1 px-1.5 text-[11px] text-hud-cyan hover:underline"
              onClick={() => setVerPrecios((v) => !v)}
              aria-expanded={verPrecios}
            >
              <History className="size-3" />
              {verPrecios ? "Ocultar precios" : "Ver precios"}
            </button>
          )}
        </td>
        <td className="px-1 py-1">
          <Campo
            numero
            valor={r.fuerza_n == null ? "" : String(r.fuerza_n)}
            disabled={!editable || !r.id_producto}
            ariaLabel={`Fuerza del renglón ${r.orden}`}
            placeholder={p?.fuerza_n != null ? String(p.fuerza_n) : ""}
            onGuardar={(v) => guardar(r, { fuerza_n: v === "" ? null : leerNumero(v) })}
          />
        </td>
        <td className="px-1 py-1">
          <SelectorTerminal
            valor={r.id_insumo_carter}
            opciones={carter}
            disabled={!editable || !r.id_producto}
            vacio={terminalCatalogo(p?.terminal_carter, p?.terminal_carter_desc)}
            ariaLabel={`Terminal cárter del renglón ${r.orden}`}
            onElegir={(v) => guardar(r, { id_insumo_carter: v })}
          />
        </td>
        <td className="px-1 py-1">
          <SelectorTerminal
            valor={r.id_insumo_vastago}
            opciones={vastago}
            disabled={!editable || !r.id_producto}
            vacio={terminalCatalogo(p?.terminal_vastago, p?.terminal_vastago_desc)}
            ariaLabel={`Terminal vástago del renglón ${r.orden}`}
            onElegir={(v) => guardar(r, { id_insumo_vastago: v })}
          />
        </td>
        <td className="px-1 py-1">
          {r.observacion_auto && <p className="px-1.5 pt-1 text-xs font-semibold text-hud-cyan">{r.observacion_auto}</p>}
          <Campo
            valor={r.observacion ?? ""}
            disabled={!editable}
            ariaLabel={`Observación del renglón ${r.orden}`}
            placeholder={r.cambio_pedido ? `Pidió: ${r.cambio_pedido}` : "Observación"}
            onGuardar={(v) => guardar(r, { observacion: v })}
          />
        </td>
        <td className="px-2 py-2 text-xs">
          {codigoCliente && <p className="font-mono">{codigoCliente}</p>}
          {r.oem && <p className="text-muted-foreground">OEM {r.oem}</p>}
          {r.confianza && r.confianza !== "alta" && <p className="text-hud-warn">IA: confianza {r.confianza}</p>}
        </td>
        <td className="px-1 py-1">
          {editable && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground hover:text-destructive"
              aria-label={`Quitar renglón ${r.orden}`}
              onClick={() => ejecutar(() => quitarRenglon(id, r.id_renglon), "Renglón quitado.")}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </td>
      </tr>
      <tr className={cn("align-top", rojo && "bg-red-500/5")}>
        <td></td>
        <td colSpan={10} className="px-2 pb-2">
          {(r.texto_original || r.descripcion) && (
            <p className="text-[11px] text-muted-foreground">
              Original: <span className="italic">“{r.texto_original ?? r.descripcion}”</span>
              {medidasPedidas(r) && <span> · pidió {medidasPedidas(r)}</span>}
              {p && <span> · catálogo {medidasCatalogo(p)}</span>}
            </p>
          )}
          <Motivos motivos={r.motivos} />
          {verPrecios && (
            <PreciosAnteriores
              idRenglon={r.id_renglon}
              precioActual={r.precio}
              onUsar={editable ? (precio) => guardar(r, { precio }, `Precio: ${formatPesos(precio)}.`) : undefined}
              onCerrar={() => setVerPrecios(false)}
            />
          )}
          {editable && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {medidas && (
                <>
                  <Button size="xs" variant="outline" onClick={() => guardar(r, { medidas_decision: "cambio" }, "Queda como cambio pedido (va en la observación).")}>
                    Es un cambio pedido
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => guardar(r, { medidas_decision: "catalogo" }, "Se usa lo del catálogo.")}>
                    Descripción vieja: usar catálogo
                  </Button>
                  {medidas.codigos?.slice(0, 4).map((c) => (
                    <Button key={c.id_producto} size="xs" variant="outline" onClick={() => guardar(r, { codigo: c.codigo_nv }, `Ahora es el ${c.codigo_nv}.`)}>
                      Usar {c.codigo_nv}
                    </Button>
                  ))}
                </>
              )}
              {r.medidas_decision && !medidas && (
                <Button size="xs" variant="ghost" onClick={() => guardar(r, { medidas_decision: "" })}>
                  <Undo2 className="size-3" /> Revisar medidas de nuevo
                </Button>
              )}
              {prefijo && pedido.cliente_confirmado_por && (
                <Button size="xs" variant="outline" onClick={() => ejecutar(() => guardarEquivalencia(id, r.id_renglon, "prefijo", prefijo), `Regla guardada: ${prefijo} + código NV.`)}>
                  Guardar regla “{prefijo} + código NV” para este cliente
                </Button>
              )}
              {puedeGuardarCodigo && !prefijo && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => ejecutar(() => guardarEquivalencia(id, r.id_renglon, "codigo"), `Guardado: ${codigoCliente} → ${codigo} para este cliente.`)}
                >
                  Guardar código del cliente ({codigoCliente} → {codigo})
                </Button>
              )}
              {r.semaforo === "amarillo" && !r.aceptado_en && (
                <Button size="xs" variant="outline" onClick={() => ejecutar(() => aceptarRenglon(id, r.id_renglon, true))}>
                  <Check className="size-3" /> Está bien
                </Button>
              )}
              {r.aceptado_en && (
                <Button size="xs" variant="ghost" onClick={() => ejecutar(() => aceptarRenglon(id, r.id_renglon, false))}>
                  <Undo2 className="size-3" /> Aceptado — deshacer
                </Button>
              )}
            </div>
          )}
        </td>
      </tr>
    </>
  );
}

function medidasPedidas(r: RenglonRecibido): string {
  const x = [
    r.fuerza_pedida_n != null && `${formatNumero(r.fuerza_pedida_n)} N`,
    r.largo_mm != null && `largo ${formatNumero(r.largo_mm)}`,
    r.carrera_mm != null && `carrera ${formatNumero(r.carrera_mm)}`,
    r.tubo_mm != null && `tubo ${formatNumero(r.tubo_mm)}`,
    r.terminales_texto,
  ].filter(Boolean);
  return x.join(", ");
}

function medidasCatalogo(p: NonNullable<RenglonRecibido["producto"]>): string {
  return [
    p.fuerza_n != null && `${formatNumero(p.fuerza_n)} N`,
    p.largo != null && `largo ${formatNumero(p.largo)}`,
    p.carrera != null && `carrera ${formatNumero(p.carrera)}`,
    p.carter != null && `tubo ${formatNumero(p.carter)}`,
  ]
    .filter(Boolean)
    .join(", ");
}

type PrecioAnterior = {
  fecha: string;
  comprobante?: string;
  codigo?: string;
  estado?: string;
  cantidad: number;
  descuento_pct?: number;
  precio_neto: number;
  precio_final: number;
  /** Facturas: cuánto abajo de la lista de HOY quedó lo que pagó (%). */
  desc_lista?: number | null;
};
type Patron = {
  tipo: "lista_descuento" | "lista_sin_descuento" | "precio_especial" | "un_codigo" | "sin_facturas" | "sin_lista";
  lista?: string;
  comprobante?: string;
  fecha?: string;
  codigos?: number;
  desc_min?: number;
  desc_max?: number;
  desc_prom?: number;
  descuento_ficha?: number | null;
  vieja?: boolean;
};
type Precios = {
  sin_cliente?: boolean;
  sin_codigo?: boolean;
  codigo?: string;
  facturas?: PrecioAnterior[];
  cotizaciones?: PrecioAnterior[];
  lista?: { lista: string; precio_neto: number | null; precio_final: number | null } | null;
  patron?: Patron | null;
};

const pct = (n: number | null | undefined) => `${formatNumero(n ?? 0)} %`;

/**
 * "Cómo le cobramos": lo deduce la base de su última factura con 2 o más
 * códigos (ventas._patron_precio_cliente). Todos con el mismo % abajo de la
 * lista = lista con descuento; cada uno distinto = precio especial.
 */
function ComoLeCobramos({ patron }: { patron: Patron }) {
  const factura = patron.comprobante ? `${patron.comprobante} del ${formatFechaISO(patron.fecha)}` : "";
  let texto: React.ReactNode;
  let clase = "border-hud-line text-muted-foreground";
  switch (patron.tipo) {
    case "lista_descuento":
      clase = "border-hud-ok/40 text-hud-ok";
      texto = (
        <>
          <b>Compra con lista {patron.lista} y descuento.</b> En la factura {factura} los {patron.codigos} códigos quedaron
          parejos a −{pct(patron.desc_prom)} de la lista de hoy (la ficha dice {pct(patron.descuento_ficha)}). Va el precio
          de lista y el descuento lo aplica el Dragon.
        </>
      );
      break;
    case "lista_sin_descuento":
      clase = "border-hud-ok/40 text-hud-ok";
      texto = (
        <>
          <b>Compra con lista {patron.lista} sin descuento.</b> En la factura {factura} pagó el precio de lista.
        </>
      );
      break;
    case "precio_especial":
      clase = "border-hud-warn/40 text-hud-warn";
      texto = (
        <>
          <b>Precio especial por código.</b> En la factura {factura} cada código quedó con un % distinto de la lista{" "}
          {patron.lista} (de −{pct(patron.desc_min)} a −{pct(patron.desc_max)}). Revisá el precio contra sus compras
          anteriores: puede tener precio fijo sin descuento.
        </>
      );
      break;
    case "un_codigo":
      texto = (
        <>
          No alcanza para saberlo: su última factura ({factura}) tiene un solo código de la lista {patron.lista} (quedó a −
          {pct(patron.desc_prom)}).
        </>
      );
      break;
    case "sin_facturas":
      texto = <>No tiene facturas de códigos de su lista {patron.lista}: no se puede saber cómo le cobramos.</>;
      break;
    default:
      texto = <>El cliente no tiene lista de precios cargada en el Dragon.</>;
  }
  return (
    <div className={cn("rounded border px-2 py-1", clase)}>
      <p>{texto}</p>
      {patron.vieja && ["lista_descuento", "precio_especial", "un_codigo"].includes(patron.tipo) && (
        <p className="text-muted-foreground">
          Ojo: la factura tiene más de 2 meses y la lista subió desde entonces, por eso el % da más alto que el de la
          ficha.
        </p>
      )}
    </div>
  );
}

/**
 * "Ver precios": últimas 3 facturas del cliente de ese código, últimas 3
 * cotizaciones y el precio de su lista (ventas.precios_anteriores_renglon).
 * Solo muestra; "Usar" copia el precio sin IVA al renglón.
 */
function PreciosAnteriores({
  idRenglon,
  precioActual,
  onUsar,
  onCerrar,
}: {
  idRenglon: string;
  precioActual: number | null;
  onUsar?: (precio: number) => void;
  onCerrar: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [datos, setDatos] = useState<Precios | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    supabase
      .schema("ventas")
      .rpc("precios_anteriores_renglon", { p_id_renglon: idRenglon })
      .then(({ data, error: e }) => {
        if (!vivo) return;
        if (e) setError(e.message);
        else setDatos(data as Precios);
      });
    return () => {
      vivo = false;
    };
  }, [supabase, idRenglon]);

  const usar = (n: number) =>
    onUsar && n !== precioActual ? (
      <Button size="xs" variant="outline" className="h-5 px-1.5 text-[10px]" onClick={() => onUsar(n)}>
        Usar
      </Button>
    ) : null;

  // Las facturas ya traen el descuento del cliente: usarlas como precio del
  // renglón descontaría dos veces (el CSV manda el % aparte). Solo referencia.
  const fila = (x: PrecioAnterior, etiqueta: string, conUsar = true) => (
    <tr key={etiqueta} className="border-t border-hud-line/40">
      <td className="py-0.5 pr-3">{formatFechaISO(x.fecha)}</td>
      <td className="py-0.5 pr-3 font-mono">{etiqueta}</td>
      <td className="py-0.5 pr-3 text-right">{formatNumero(x.cantidad)} u.</td>
      <td className="py-0.5 pr-3 text-right font-semibold">{formatPesos(x.precio_neto)}</td>
      <td className="py-0.5 pr-3 text-right text-muted-foreground">{formatPesos(x.precio_final)} c/IVA</td>
      <td className="py-0.5 pr-3 text-muted-foreground">
        {x.desc_lista != null ? `−${formatNumero(x.desc_lista)} % de la lista hoy` : ""}
      </td>
      <td className="py-0.5">{conUsar ? usar(x.precio_neto) : null}</td>
    </tr>
  );

  return (
    <div className="mt-1.5 max-w-3xl rounded border border-hud-cyan/40 bg-hud-panel-alt/60 p-2 text-xs">
      <div className="mb-1 flex items-center justify-between">
        <span className="font-semibold text-hud-cyan">Precios anteriores {datos?.codigo ? `del ${datos.codigo}` : ""} (sin IVA)</span>
        <button type="button" className="text-muted-foreground hover:text-foreground" onClick={onCerrar}>
          Cerrar
        </button>
      </div>
      {error ? (
        <p className="text-destructive">{error}</p>
      ) : !datos ? (
        <p className="text-muted-foreground">Buscando…</p>
      ) : datos.sin_cliente ? (
        <p className="text-muted-foreground">Elegí el cliente del pedido para ver sus compras anteriores.</p>
      ) : datos.sin_codigo ? (
        <p className="text-muted-foreground">El renglón no tiene código.</p>
      ) : (
        <div className="space-y-1.5">
          {datos.patron && <ComoLeCobramos patron={datos.patron} />}
          <div>
            <p className="text-mono-label text-[10px] text-muted-foreground">Últimas compras (facturas del Dragon, ya descontadas: solo referencia)</p>
            {datos.facturas?.length ? (
              <table>
                <tbody>{datos.facturas.map((f) => fila(f, f.comprobante ?? "", false))}</tbody>
              </table>
            ) : (
              <p className="text-muted-foreground">Este cliente nunca compró este código.</p>
            )}
          </div>
          {!!datos.cotizaciones?.length && (
            <div>
              <p className="text-mono-label text-[10px] text-muted-foreground">Últimas cotizaciones (precio antes del descuento general)</p>
              <table>
                <tbody>
                  {datos.cotizaciones.map((c) =>
                    fila(c, `${c.codigo ?? ""}${c.descuento_pct ? ` (−${formatNumero(c.descuento_pct)} %)` : ""}`)
                  )}
                </tbody>
              </table>
            </div>
          )}
          {datos.lista?.precio_neto != null && (
            <p className="flex items-center gap-2">
              <span className="text-muted-foreground">Lista {datos.lista.lista}:</span>
              <span className="font-semibold">{formatPesos(datos.lista.precio_neto)}</span>
              <span className="text-muted-foreground">({formatPesos(datos.lista.precio_final)} c/IVA, sin descuento)</span>
              {usar(datos.lista.precio_neto)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function Motivos({ motivos }: { motivos: Motivo[] }) {
  if (!motivos.length) return null;
  return (
    <ul className="mt-0.5 space-y-0.5 text-xs">
      {motivos.map((m, i) => (
        <li
          key={i}
          className={cn(
            m.nivel === "rojo" && "text-red-400",
            m.nivel === "amarillo" && "text-amber-300",
            m.nivel === "info" && "text-muted-foreground"
          )}
        >
          {m.nivel === "rojo" ? "● " : m.nivel === "amarillo" ? "● " : "· "}
          {m.texto}
        </li>
      ))}
    </ul>
  );
}

function SelectorTerminal({
  valor,
  opciones,
  disabled,
  vacio,
  ariaLabel,
  onElegir,
}: {
  valor: string | null;
  opciones: InsumoTerminal[];
  disabled: boolean;
  vacio: string;
  ariaLabel: string;
  onElegir: (v: string | null) => void;
}) {
  return (
    <select
      value={valor ?? ""}
      disabled={disabled}
      aria-label={ariaLabel}
      title={vacio}
      onChange={(e) => onElegir(e.target.value || null)}
      className={cn(celda, "cursor-pointer text-xs")}
    >
      <option value="">{vacio}</option>
      {opciones.map((o) => (
        <option key={o.id_insumo} value={o.id_insumo}>
          {o.codigo} – {o.descripcion}
        </option>
      ))}
    </select>
  );
}
