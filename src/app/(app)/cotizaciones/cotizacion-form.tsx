"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Eye, FlaskConical, History, Info, Pencil, Save, Tag, Trash2, UserPlus, UserRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatFechaISO, formatNumero, formatPesos, leerNumero, redondear2, sumarDias } from "@/lib/formato";
import { ProspectoForm, type Prospecto } from "./prospecto-form";
import {
  CONDICIONES_IVA,
  avisoPrecioLista,
  NOMBRE_CAMBIO,
  descripcionDesarrollo,
  etiquetaCondicion,
  finalDesdeNeto,
  netoDesdeFinal,
  preciosConIva,
  terminalesTexto,
  textoPreciosPdf,
  type CondicionIva,
  type PrecioDeLista,
} from "@/lib/cotizaciones";
import { TOPES_FICHA_DEFECTO, type TopesFicha } from "@/lib/ficha/calculo";
import { datosParaDibujo, type FilaCatalogo } from "@/lib/fichas";
import { Buscador } from "./buscador";
import { AvisoProspectoDragon, OpcionCliente, type ClienteBuscado } from "./cliente-dragon";
import { AccionesCotizacion } from "./acciones";
import { guardarCotizacion, type CotizacionPayload } from "./actions";
import {
  BotonRearmar,
  RenglonDesarrollo,
  calculoDesarrollo,
  cambiosDesarrollo,
  faltaInfoDesarrollo,
  type DatosDesarrollo,
  type FichaProducto,
  type Terminal,
} from "./renglon-desarrollo";

export type ClienteElegido = { id: string; codigo: string; razon_social: string };
export type { Prospecto };

export type RenglonForm = {
  key: string;
  id_renglon?: string | null;
  a_desarrollar: boolean;
  id_producto: string | null;
  codigo_nv: string | null;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n?: number | null;
  terminal_carter?: string | null;
  terminal_vastago?: string | null;
  cantidad: string;
  /** En la base de la condición: sin IVA (RI) o con IVA incluido (el resto). */
  precio: string;
  /** Solo a desarrollar. */
  dev?: DatosDesarrollo | null;
  /** La descripción sigue a las características hasta que se edita a mano. */
  desc_auto?: boolean;
  /** La ficha del renglón va al final del PDF de la cotización. */
  adjuntar_ficha?: boolean;
};

export type EstadoForm = {
  /** A quién: un cliente del Dragon o un prospecto (nunca los dos). */
  cliente: ClienteElegido | null;
  prospecto: Prospecto | null;
  condicion_iva: CondicionIva;
  atencion: string;
  contacto_email: string;
  contacto_telefono: string;
  fecha: string;
  validez_dias: string;
  plazo_entrega_dias: string;
  forma_pago: string;
  texto_precios: string;
  observaciones: string;
  descuento_pct: string;
  iva_pct: string;
  es_prueba: boolean;
  renglones: RenglonForm[];
};

/** Textos de "Precios" de Configuración, según la condición. */
export type TextosPrecios = { sinIva: string; conIva: string };

type Producto = {
  id_producto: string;
  codigo_nv: string;
  descripcion: string;
  carrera: number | null;
  largo: number | null;
  fuerza_n: number | null;
  terminal_carter: string | null;
  terminal_vastago: string | null;
  en_desarrollo: string | null;
};
type Cliente = ClienteBuscado;
type ProspectoBusqueda = Prospecto & { cliente_convertido_nombre: string | null };
type Contacto = { id_contacto: string; nombre: string; email: string | null; telefono: string | null };
type UltimoPrecio = {
  codigo_nv: string;
  precio_unitario: number;
  precio_final: number;
  fecha: string;
  cotizacion: string;
  estado: string;
};
type PrecioLista = { codigo_nv: string; lista: string; precio_neto: number; precio_final: number };
type InfoCondicion = {
  condicion_iva: CondicionIva;
  origen: "dragon" | "cargada" | "facturas" | "sin_dato";
  detalle: string;
};
type Sugerencias = {
  lista: string | null;
  descuento_pct: number | null;
  situacion_fiscal: string | null;
  hay_precios: boolean;
};
type AvisoConversion = { titulo: string; filas: { renglon: string; antes: string; despues: string }[] };

let contadorKey = 0;
const nuevaKey = () => `n${++contadorKey}-${Date.now()}`;

const aTexto = (n: number) => formatNumero(redondear2(n));
const desarrolloVacio = (): DatosDesarrollo => ({
  base: null,
  carrera: "",
  largo: "",
  fuerza: "",
  id_tc: null,
  id_tv: null,
  obs_tec: "",
  dv: "",
});

/** Qué se compara para saber si hay cambios sin guardar. */
function huella(f: EstadoForm) {
  return JSON.stringify({
    ...f,
    renglones: f.renglones.map((r) => [
      r.id_renglon,
      r.a_desarrollar,
      r.id_producto,
      r.descripcion,
      r.cantidad,
      r.precio,
      !!r.adjuntar_ficha,
      r.dev ? { ...r.dev, base: r.dev.base?.id_producto ?? null } : null,
    ]),
  });
}

/** Descripción automática de un renglón a desarrollar. */
function descAuto(d: DatosDesarrollo, terminales: Terminal[]) {
  const t = (id: string | null) => terminales.find((x) => x.id_terminal === id);
  return descripcionDesarrollo(
    {
      codigo_base: d.base?.codigo_nv ?? null,
      carrera: leerNumero(d.carrera),
      largo: leerNumero(d.largo),
      fuerza_n: leerNumero(d.fuerza),
      terminal_carter: t(d.id_tc)?.codigo ?? null,
      terminal_carter_desc: t(d.id_tc)?.descripcion ?? null,
      terminal_vastago: t(d.id_tv)?.codigo ?? null,
      terminal_vastago_desc: t(d.id_tv)?.descripcion ?? null,
    },
    formatNumero
  );
}

export function CotizacionForm({
  inicial,
  textos,
  id,
  codigo,
  esPrueba = false,
  clienteInicial,
  idAsistencia,
  noCotizables = [],
  prospectoSugerido = null,
  idFicha,
  duplicadaDe,
  idCorrige,
  topes = TOPES_FICHA_DEFECTO,
}: {
  inicial: EstadoForm;
  textos: TextosPrecios;
  id?: string;
  codigo?: string;
  esPrueba?: boolean;
  /** Cotización nueva desde el Asistente: el cliente se elige al abrir (condición de IVA, descuento y precio de lista como siempre). */
  clienteInicial?: ClienteElegido | null;
  /** Asistencia (AST-) desde la que se crea: se vinculan las dos al guardar. */
  idAsistencia?: string | null;
  /** Códigos del Dragon a cuyo nombre no se cotiza (Configuración; ej. 9 = NV Resortes). */
  noCotizables?: string[];
  /** Desde el Asistente sin cliente del Dragon: datos de la consulta para el alta del prospecto. */
  prospectoSugerido?: Partial<Prospecto> | null;
  /** Ficha (FIC-) desde la que se crea: se vinculan las dos al guardar. */
  idFicha?: string | null;
  /** Cotización nueva duplicada de otra: al guardar queda la nota en el historial. */
  duplicadaDe?: string | null;
  /** Revisión (COT-0012-R1): al eliminarla, la original vuelve a su estado y se abre. */
  idCorrige?: string | null;
  /** Topes de fuerza por vástago (Configuración), para la ficha de los renglones a desarrollar. */
  topes?: TopesFicha;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [f, setF] = useState<EstadoForm>(inicial);
  const [guardado, setGuardado] = useState(() => huella(inicial));
  const [pendiente, iniciar] = useTransition();
  const [contactos, setContactos] = useState<Contacto[]>([]);
  const [ultimos, setUltimos] = useState<Record<string, UltimoPrecio>>({});
  const [lista, setLista] = useState<Record<string, PrecioLista>>({});
  // Precio de cada código en todas las listas: para avisar si se carga uno con o sin IVA al revés.
  const [enListas, setEnListas] = useState<Record<string, PrecioDeLista[]>>({});
  const [infoCond, setInfoCond] = useState<InfoCondicion | null>(null);
  const [sug, setSug] = useState<Sugerencias | null>(null);
  const [terminales, setTerminales] = useState<Terminal[]>([]);
  const [coinciden, setCoinciden] = useState<Record<string, string[]>>({});
  const [aviso, setAviso] = useState<AvisoConversion | null>(null);
  // Datos de la ficha de cada código del catálogo (null = no tiene ficha).
  const [fichasCat, setFichasCat] = useState<Record<string, FilaCatalogo | null>>({});
  // Cliente del Dragon o prospecto (alguien que todavía no es cliente).
  // Desde el Asistente sin cliente arranca con el alta del prospecto abierta
  // y cargada con los datos de la consulta.
  const sugerirAlta = !!prospectoSugerido && !inicial.prospecto && !inicial.cliente && !clienteInicial;
  const [modo, setModo] = useState<"cliente" | "prospecto">(inicial.prospecto || sugerirAlta ? "prospecto" : "cliente");
  const [editandoProspecto, setEditandoProspecto] = useState<"nuevo" | "editar" | null>(sugerirAlta ? "nuevo" : null);
  const precioRefs = useRef<Record<string, HTMLInputElement | null>>({});
  // Renglones a los que ya se les puso el precio de lista (una sola vez: si
  // después lo borran o lo cambian, no se vuelve a pisar).
  const prellenados = useRef<Set<string>>(new Set());
  // Cliente cuya condición de IVA ya se aplicó: recién ahí se sugiere el
  // precio de lista (si no, se convertiría dos veces y cambiaría el redondeo).
  const [condListaDe, setCondListaDe] = useState<string | null>(inicial.cliente?.id ?? null);
  const enfocar = useRef<string | null>(null);
  // El estado más reciente, para lo que corre después de un await.
  const ultimo = useRef(f);
  useEffect(() => {
    ultimo.current = f;
  });

  const sucio = huella(f) !== guardado;
  const set = <K extends keyof EstadoForm>(k: K, v: EstadoForm[K]) => setF((p) => ({ ...p, [k]: v }));
  const conIva = preciosConIva(f.condicion_iva);
  const ivaPct = leerNumero(f.iva_pct) ?? 0;

  /** Descripción de un terminal por su código (para los códigos del catálogo). */
  const descTerminal = (codigo: string | null | undefined) =>
    codigo ? (terminales.find((t) => t.codigo === codigo)?.descripcion ?? null) : null;

  /**
   * Cambio de condición de IVA: los precios pasan a la otra base (sin IVA ↔
   * con IVA), el texto de "Precios" se cambia si era el de Configuración y se
   * muestra cómo quedó cada precio.
   */
  function cambiarCondicion(nueva: CondicionIva, motivo?: string) {
    const p = ultimo.current;
    if (p.condicion_iva === nueva) return;
    const antesCon = preciosConIva(p.condicion_iva);
    const despuesCon = preciosConIva(nueva);
    const iva = leerNumero(p.iva_pct) ?? 0;
    const filas: AvisoConversion["filas"] = [];
    const precios: Record<string, string> = {};
    let texto = p.texto_precios;
    if (antesCon !== despuesCon) {
      p.renglones.forEach((r, i) => {
        const v = leerNumero(r.precio);
        if (v === null) return;
        const nuevo = despuesCon ? finalDesdeNeto(v, iva) : netoDesdeFinal(v, iva);
        precios[r.key] = aTexto(nuevo);
        filas.push({
          renglon: `${i + 1}. ${r.codigo_nv ?? "A desarrollar"}`,
          antes: `${formatPesos(v)} ${antesCon ? "IVA incl." : "+ IVA"}`,
          despues: `${formatPesos(nuevo)} ${despuesCon ? "IVA incl." : "+ IVA"}`,
        });
      });
      const viejo = antesCon ? textos.conIva : textos.sinIva;
      if (!texto.trim() || texto.trim() === viejo.trim()) texto = despuesCon ? textos.conIva : textos.sinIva;
    }
    setF((x) => ({
      ...x,
      condicion_iva: nueva,
      texto_precios: texto,
      renglones: x.renglones.map((r) => (r.key in precios ? { ...r, precio: precios[r.key] } : r)),
    }));
    const recalculo = despuesCon
      ? "Se recalcularon los precios con IVA incluido."
      : "Se recalcularon los precios sin IVA (el IVA va aparte).";
    if (filas.length) toast.info(recalculo);
    setAviso(
      filas.length
        ? {
            titulo: `${recalculo} ${motivo ?? "Condición cambiada"}: ${etiquetaCondicion(p.condicion_iva)} → ${etiquetaCondicion(nueva)}.`,
            filas,
          }
        : null
    );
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

  // Condición de IVA (de dónde sale) y lista / descuento del Dragon.
  useEffect(() => {
    if (!idCliente) return;
    let vigente = true;
    Promise.all([
      supabase.schema("ventas").rpc("condicion_iva_cliente", { p_id_cliente: idCliente }),
      supabase.schema("ventas").rpc("sugerencias_cliente", { p_id_cliente: idCliente }),
    ]).then(([c, s]) => {
      if (!vigente) return;
      setInfoCond((((c.data ?? []) as InfoCondicion[])[0] as InfoCondicion | undefined) ?? null);
      setSug((s.data as Sugerencias | null) ?? null);
    });
    return () => {
      vigente = false;
    };
  }, [idCliente, supabase]);

  // Terminales para los renglones a desarrollar.
  useEffect(() => {
    let vigente = true;
    supabase
      .schema("ventas")
      .rpc("terminales")
      .then(({ data }: { data: unknown[] | null }) => {
        if (vigente) setTerminales((data ?? []) as Terminal[]);
      });
    return () => {
      vigente = false;
    };
  }, [supabase]);

  // Datos de la ficha de los códigos del catálogo (para "Adjuntar ficha").
  const idsCatalogo = useMemo(
    () => [...new Set(f.renglones.filter((r) => !r.a_desarrollar && r.id_producto).map((r) => r.id_producto!))].sort().join("|"),
    [f.renglones]
  );
  useEffect(() => {
    const faltan = idsCatalogo.split("|").filter((x) => x && !(x in fichasCat));
    if (!faltan.length) return;
    let vigente = true;
    supabase
      .schema("ventas")
      .rpc("datos_ficha", { p_ids: faltan })
      .then(({ data }: { data: unknown[] | null }) => {
        if (!vigente) return;
        const filas = (data ?? []) as FilaCatalogo[];
        setFichasCat((prev) => {
          const nuevo = { ...prev };
          for (const x of faltan) nuevo[x] = filas.find((y) => y.id_producto === x) ?? null;
          return nuevo;
        });
      });
    return () => {
      vigente = false;
    };
  }, [idsCatalogo, fichasCat, supabase]);

  /** Por qué no se puede adjuntar la ficha de un renglón (null = se puede). */
  function motivoFicha(r: RenglonForm): string | null {
    if (r.a_desarrollar) {
      if (!r.dev) return "Sin medidas.";
      const { r: calc } = calculoDesarrollo(r.dev, terminales, topes);
      return calc.errores.length ? calc.errores.join(" ") : null;
    }
    if (!r.id_producto) return "Sin código.";
    if (!(r.id_producto in fichasCat)) return "Buscando los datos…";
    const fila = fichasCat[r.id_producto];
    if (!fila) return "Ese código no tiene ficha: solo resortes RG y GG que no estén en desarrollo.";
    return datosParaDibujo(fila).motivo;
  }
  const adjuntables = f.renglones.filter((r) => !motivoFicha(r));
  const todasAdjuntas = adjuntables.length > 0 && adjuntables.every((r) => r.adjuntar_ficha);

  // Último precio cotizado a este cliente y precio de su lista, por código.
  const codigos = useMemo(
    () => [...new Set(f.renglones.map((r) => r.codigo_nv).filter(Boolean))].sort().join("|"),
    [f.renglones]
  );
  useEffect(() => {
    if (!idCliente || !codigos) return;
    let vigente = true;
    const lista = codigos.split("|");
    Promise.all([
      supabase.schema("ventas").rpc("ultimos_precios", { p_id_cliente: idCliente, p_codigos: lista, p_excluir: id ?? null }),
      sug?.hay_precios
        ? supabase.schema("ventas").rpc("precios_lista", { p_id_cliente: idCliente, p_codigos: lista })
        : Promise.resolve({ data: [] as unknown[] }),
    ]).then(([u, l]) => {
      if (!vigente) return;
      const mapa: Record<string, UltimoPrecio> = {};
      for (const x of (u.data ?? []) as UltimoPrecio[]) mapa[x.codigo_nv] = x;
      setUltimos(mapa);
      const mapaL: Record<string, PrecioLista> = {};
      for (const x of (l.data ?? []) as PrecioLista[]) mapaL[x.codigo_nv] = x;
      setLista(mapaL);
      if (condListaDe !== idCliente) return;
      // Sugerencia: el precio de la lista del cliente en los renglones sin
      // precio. Neto o final según la condición de IVA (la regla la pone la
      // situación fiscal, no la lista). Siempre editable.
      // Se mira una copia: React puede correr este cálculo dos veces y tiene que dar lo mismo.
      const yaPuestos = new Set(prellenados.current);
      setF((prev) => {
        let cambio = false;
        const renglones = prev.renglones.map((r) => {
          const pl = r.codigo_nv ? mapaL[r.codigo_nv] : undefined;
          if (!pl || r.precio.trim() !== "" || yaPuestos.has(r.key)) return r;
          prellenados.current.add(r.key);
          cambio = true;
          const v = preciosConIva(prev.condicion_iva) ? Number(pl.precio_final) : Number(pl.precio_neto);
          return { ...r, precio: aTexto(v) };
        });
        return cambio ? { ...prev, renglones } : prev;
      });
    });
    return () => {
      vigente = false;
    };
  }, [idCliente, codigos, id, supabase, sug?.hay_precios, condListaDe]);

  // El precio de cada código en todas las listas (también para prospectos).
  useEffect(() => {
    const faltan = codigos.split("|").filter((x) => x && !(x in enListas));
    if (!faltan.length) return;
    let vigente = true;
    supabase
      .schema("ventas")
      .rpc("precios_de_listas", { p_codigos: faltan })
      .then(({ data }: { data: unknown[] | null }) => {
        if (!vigente) return;
        const filas = (data ?? []) as (PrecioDeLista & { codigo_nv: string })[];
        setEnListas((prev) => {
          const nuevo = { ...prev };
          for (const x of faltan) nuevo[x] = filas.filter((y) => y.codigo_nv === x);
          return nuevo;
        });
      });
    return () => {
      vigente = false;
    };
  }, [codigos, enListas, supabase]);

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

  const buscarProspectos = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_prospectos", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as ProspectoBusqueda[];
    },
    [supabase]
  );

  async function elegirCliente(c: Cliente) {
    if (noCotizables.includes(c.codigo.trim())) {
      toast.warning(
        `No se cotiza a nombre de ${c.razon_social} (${c.codigo.trim()}). Si todavía no es cliente del Dragon, cotizale como prospecto.`
      );
      setModo("prospecto");
      return;
    }
    setContactos([]);
    setCondListaDe(null);
    setF((p) => ({ ...p, cliente: { id: c.id_cliente, codigo: c.codigo, razon_social: c.razon_social }, prospecto: null }));
    // Precarga la condición de IVA (situación fiscal del Dragon; si no hay,
    // la elegida antes o la de sus facturas) y su descuento habitual como
    // descuento general, si todavía no se cargó uno. Todo editable.
    const [c1, s1] = await Promise.all([
      supabase.schema("ventas").rpc("condicion_iva_cliente", { p_id_cliente: c.id_cliente }),
      supabase.schema("ventas").rpc("sugerencias_cliente", { p_id_cliente: c.id_cliente }),
    ]);
    const info = ((c1.data ?? []) as InfoCondicion[])[0];
    if (info) cambiarCondicion(info.condicion_iva, "Condición del cliente");
    setCondListaDe(c.id_cliente);
    const s = s1.data as Sugerencias | null;
    const descActual = leerNumero(ultimo.current.descuento_pct) ?? 0;
    if (s?.descuento_pct && descActual === 0) {
      set("descuento_pct", formatNumero(Number(s.descuento_pct)));
      toast.info(`Descuento habitual del cliente en el Dragon: ${formatNumero(Number(s.descuento_pct))} %.`);
    }
  }

  /**
   * Prospecto elegido (o recién creado): su situación fiscal define el IVA
   * como la de un cliente, y su contacto completa "Atención" si está vacío.
   * Si ya se vinculó con un cliente del Dragon, se cotiza a ese cliente.
   */
  function elegirProspecto(p: Prospecto) {
    if (p.id_cliente_convertido && p.cliente_convertido_codigo) {
      toast.info(`${p.nombre} ya es cliente del Dragon (${p.cliente_convertido_codigo}): se cotiza a ese cliente.`);
      setModo("cliente");
      void elegirCliente({
        id_cliente: p.id_cliente_convertido,
        codigo: p.cliente_convertido_codigo,
        razon_social: p.cliente_convertido_nombre ?? p.nombre,
        ciudad: null,
      });
      return;
    }
    setContactos([]);
    setInfoCond(null);
    setSug(null);
    setEditandoProspecto(null);
    setF((x) => ({
      ...x,
      cliente: null,
      prospecto: p,
      atencion: x.atencion || p.contacto || "",
      contacto_email: x.contacto_email || p.email || "",
      contacto_telefono: x.contacto_telefono || p.telefono || "",
    }));
    cambiarCondicion(p.condicion_iva, "Situación fiscal del prospecto");
  }

  // Desde el Asistente: el cliente entra por el mismo camino que al elegirlo.
  const clienteAplicado = useRef(false);
  useEffect(() => {
    if (!clienteInicial || clienteAplicado.current) return;
    clienteAplicado.current = true;
    void elegirCliente({
      id_cliente: clienteInicial.id,
      codigo: clienteInicial.codigo,
      razon_social: clienteInicial.razon_social,
      ciudad: null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function agregarProducto(p: Producto) {
    if (p.en_desarrollo) {
      toast.error(`${p.codigo_nv}: ${p.en_desarrollo}. Todavía no se puede cotizar como código: agregalo "a desarrollar".`);
      return;
    }
    const key = nuevaKey();
    setF((prev) => ({
      ...prev,
      renglones: [
        ...prev.renglones,
        {
          key,
          a_desarrollar: false,
          id_producto: p.id_producto,
          codigo_nv: p.codigo_nv,
          descripcion: p.descripcion,
          carrera: p.carrera,
          largo: p.largo,
          fuerza_n: p.fuerza_n,
          terminal_carter: p.terminal_carter,
          terminal_vastago: p.terminal_vastago,
          cantidad: "1",
          precio: "",
        },
      ],
    }));
    enfocar.current = key;
  }

  function agregarDesarrollo() {
    const dev = desarrolloVacio();
    setF((prev) => ({
      ...prev,
      renglones: [
        ...prev.renglones,
        {
          key: nuevaKey(),
          a_desarrollar: true,
          id_producto: null,
          codigo_nv: null,
          descripcion: descAuto(dev, terminales),
          carrera: null,
          largo: null,
          cantidad: "1",
          precio: "",
          dev,
          desc_auto: true,
        },
      ],
    }));
  }

  function cambiarRenglon(key: string, cambios: Partial<RenglonForm>) {
    setF((p) => ({ ...p, renglones: p.renglones.map((r) => (r.key === key ? { ...r, ...cambios } : r)) }));
  }

  function cambiarDesarrollo(key: string, dev: DatosDesarrollo) {
    setF((p) => ({
      ...p,
      renglones: p.renglones.map((r) =>
        r.key === key ? { ...r, dev, descripcion: r.desc_auto ? descAuto(dev, terminales) : r.descripcion } : r
      ),
    }));
  }

  /** "Usar este código": el renglón deja de ser a desarrollar. */
  function usarCodigo(key: string, p: FichaProducto) {
    setF((prev) => ({
      ...prev,
      renglones: prev.renglones.map((r) =>
        r.key === key
          ? {
              ...r,
              a_desarrollar: false,
              id_producto: p.id_producto,
              codigo_nv: p.codigo_nv,
              descripcion: p.descripcion,
              carrera: p.carrera,
              largo: p.largo,
              fuerza_n: p.fuerza_n,
              terminal_carter: p.terminal_carter,
              terminal_vastago: p.terminal_vastago,
              dev: null,
              desc_auto: false,
            }
          : r
      ),
    }));
    setCoinciden((c) => ({ ...c, [key]: [] }));
    toast.success(`Renglón pasado al código ${p.codigo_nv}.`);
  }

  // Totales en pantalla (mismo cálculo que la base; lo que vale es lo guardado).
  // Responsable Inscripto: subtotal sin IVA + IVA. El resto: IVA incluido.
  const totales = useMemo(() => {
    const subtotal = redondear2(
      f.renglones.reduce((s, r) => s + redondear2((leerNumero(r.cantidad) ?? 0) * (leerNumero(r.precio) ?? 0)), 0)
    );
    const descuento = redondear2((subtotal * (leerNumero(f.descuento_pct) ?? 0)) / 100);
    if (conIva) {
      const total = redondear2(subtotal - descuento);
      const neto = netoDesdeFinal(total, ivaPct);
      return { subtotal, descuento, neto, iva: redondear2(total - neto), total };
    }
    const neto = redondear2(subtotal - descuento);
    const iva = redondear2((neto * ivaPct) / 100);
    return { subtotal, descuento, neto, iva, total: redondear2(neto + iva) };
  }, [f.renglones, f.descuento_pct, ivaPct, conIva]);

  const validaHasta = f.fecha && leerNumero(f.validez_dias) !== null ? sumarDias(f.fecha, leerNumero(f.validez_dias)!) : "";

  async function guardar(): Promise<boolean> {
    if (!f.cliente && !f.prospecto) {
      toast.error("Elegí un cliente del Dragon o un prospecto.");
      return false;
    }
    const sinInfo = f.renglones.findIndex((r) => r.a_desarrollar && r.dev && faltaInfoDesarrollo(r.dev));
    if (sinInfo >= 0) {
      toast.error(
        `Renglón ${sinInfo + 1}: falta información del producto a desarrollar. Cargá las medidas, el código en el que se basa o las observaciones técnicas.`
      );
      return false;
    }
    // Antes de guardar un renglón a desarrollar, avisa si ya hay códigos que cumplen.
    const repetidos = f.renglones
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.a_desarrollar && (coinciden[r.key]?.length ?? 0) > 0);
    if (repetidos.length) {
      const texto = repetidos
        .map(({ r, i }) => `Renglón ${i + 1}: ${coinciden[r.key].slice(0, 5).join(", ")}`)
        .join("\n");
      if (
        !window.confirm(
          `Ya hay códigos que cumplen estas medidas:\n${texto}\n\n¿Guardar igual como "a desarrollar"? (Cancelar para revisar y usar uno de esos códigos.)`
        )
      ) {
        return false;
      }
    }
    const payload: CotizacionPayload = {
      id_cotizacion: id ?? null,
      id_asistencia: id ? null : (idAsistencia ?? null),
      id_ficha: id ? null : (idFicha ?? null),
      duplicada_de: id ? null : (duplicadaDe ?? null),
      id_cliente: f.cliente?.id ?? null,
      id_prospecto: f.cliente ? null : (f.prospecto?.id_prospecto ?? null),
      condicion_iva: f.condicion_iva,
      atencion: f.atencion,
      contacto_email: f.contacto_email,
      contacto_telefono: f.contacto_telefono,
      fecha: f.fecha,
      validez_dias: leerNumero(f.validez_dias) ?? 0,
      plazo_entrega_dias: leerNumero(f.plazo_entrega_dias) ?? 0,
      forma_pago: f.forma_pago,
      texto_precios: f.texto_precios,
      observaciones: f.observaciones,
      descuento_pct: leerNumero(f.descuento_pct) ?? 0,
      iva_pct: ivaPct,
      // En una cotización ya creada, "prueba" se cambia con su propio interruptor.
      es_prueba: id ? undefined : f.es_prueba,
      renglones: f.renglones.map((r) =>
        r.a_desarrollar && r.dev
          ? {
              id_renglon: r.id_renglon ?? null,
              a_desarrollar: true,
              id_producto: null,
              descripcion: r.descripcion,
              cantidad: leerNumero(r.cantidad),
              precio: leerNumero(r.precio),
              id_producto_base: r.dev.base?.id_producto ?? null,
              carrera: leerNumero(r.dev.carrera),
              largo: leerNumero(r.dev.largo),
              fuerza_n: leerNumero(r.dev.fuerza),
              id_terminal_carter: r.dev.id_tc,
              id_terminal_vastago: r.dev.id_tv,
              observaciones_tecnicas: r.dev.obs_tec,
              ...(() => {
                // Ø vástago y cárter calculado: van a Producción al pedir el alta.
                const { entrada, r: calc } = calculoDesarrollo(r.dev, terminales, topes);
                const ok = !calc.errores.length;
                return {
                  d_vastago: ok ? (calc.dVastago ?? null) : (entrada.dVastago ?? null),
                  carter_calculado: ok ? (calc.carter ?? null) : null,
                  adjuntar_ficha: ok && !!r.adjuntar_ficha,
                };
              })(),
            }
          : {
              id_renglon: r.id_renglon ?? null,
              a_desarrollar: false,
              id_producto: r.id_producto,
              descripcion: r.descripcion,
              cantidad: leerNumero(r.cantidad),
              precio: leerNumero(r.precio),
              adjuntar_ficha: !!r.adjuntar_ficha && !motivoFicha(r),
            }
      ),
    };
    const r = await guardarCotizacion(payload);
    if (!r.ok || !r.datos) {
      toast.error(r.ok ? "No se pudo guardar." : r.error);
      return false;
    }
    setAviso(null);
    if (!id) {
      setGuardado(huella(f));
      if (r.mensaje) toast.warning(r.mensaje);
      else toast.success("Cotización creada.");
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

  const precioBase = (neto: number, final: number) => (conIva ? final : neto);

  return (
    <div className="space-y-5">
      {/* Cliente del Dragon o prospecto */}
      <section className="corner-bracket space-y-4 rounded-md border border-hud-line bg-hud-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-mono-label text-xs font-bold text-muted-foreground">Cliente</p>
          <div className="flex rounded-md border border-hud-line p-0.5 text-xs" role="tablist">
            {(
              [
                ["cliente", "Cliente del Dragon"],
                ["prospecto", "Prospecto (todavía no es cliente)"],
              ] as const
            ).map(([valor, etiqueta]) => (
              <button
                key={valor}
                type="button"
                role="tab"
                aria-selected={modo === valor}
                className={`rounded px-3 py-1 ${modo === valor ? "bg-hud-cyan-soft font-semibold text-hud-cyan" : "text-muted-foreground hover:text-foreground"}`}
                onClick={() => {
                  setModo(valor);
                  setEditandoProspecto(null);
                }}
              >
                {etiqueta}
              </button>
            ))}
          </div>
        </div>

        {modo === "cliente" &&
          (f.cliente ? (
            <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hud-line-strong bg-black/20 px-3 py-2">
              <p>
                <span className="font-mono text-sm text-hud-cyan">{f.cliente.codigo}</span>{" "}
                <span className="font-semibold">{f.cliente.razon_social}</span>
              </p>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  set("cliente", null);
                  setInfoCond(null);
                  setSug(null);
                }}
              >
                Cambiar
              </Button>
            </div>
            <AvisoProspectoDragon idCliente={f.cliente.id} codigo={f.cliente.codigo} onUsar={elegirCliente} />
            </>
          ) : (
            <>
              <Buscador<Cliente>
                placeholder="Buscar cliente por código del Dragon o razón social…"
                buscar={buscarClientes}
                clave={(c) => c.id_cliente}
                autoFocus={!f.prospecto}
                render={(c) => <OpcionCliente cliente={c} />}
                onElegir={elegirCliente}
              />
              {f.prospecto && (
                <p className="text-xs text-hud-warn">
                  Ahora está a nombre del prospecto {f.prospecto.nombre}. Si elegís un cliente, deja de ser del prospecto.
                </p>
              )}
            </>
          ))}

        {modo === "prospecto" && (
          <div className="space-y-2">
            {f.prospecto && editandoProspecto === null && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hud-line-strong bg-black/20 px-3 py-2">
                <p>
                  <span className="rounded bg-hud-warn/15 px-1.5 py-0.5 text-[10px] font-bold text-hud-warn">PROSPECTO</span>{" "}
                  <span className="font-semibold">{f.prospecto.nombre}</span>
                  <span className="text-sm text-muted-foreground">
                    {[f.prospecto.contacto, f.prospecto.telefono, f.prospecto.email, f.prospecto.cuit ? `CUIT ${f.prospecto.cuit}` : null]
                      .filter(Boolean)
                      .map((x) => ` · ${x}`)
                      .join("")}
                  </span>
                </p>
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setEditandoProspecto("editar")}>
                    <Pencil className="size-3.5" /> Editar
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      set("prospecto", null);
                      setEditandoProspecto(null);
                    }}
                  >
                    Cambiar
                  </Button>
                </div>
              </div>
            )}
            {!f.prospecto && editandoProspecto === null && (
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-[280px] flex-1">
                  <Buscador<ProspectoBusqueda>
                    placeholder="Buscar un prospecto ya cargado (nombre, contacto o CUIT)…"
                    buscar={buscarProspectos}
                    clave={(p) => p.id_prospecto}
                    autoFocus
                    render={(p) => (
                      <span>
                        <span className="font-semibold">{p.nombre}</span>
                        <span className="text-muted-foreground">
                          {[p.contacto, p.telefono].filter(Boolean).map((x) => ` · ${x}`).join("")}
                        </span>
                        {p.id_cliente_convertido && (
                          <span className="ml-2 text-xs text-hud-ok">ya es cliente {p.cliente_convertido_codigo}</span>
                        )}
                      </span>
                    )}
                    onElegir={elegirProspecto}
                  />
                </div>
                <Button variant="outline" onClick={() => setEditandoProspecto("nuevo")}>
                  <UserPlus className="size-4" /> Nuevo prospecto
                </Button>
              </div>
            )}
            {editandoProspecto && (
              <ProspectoForm
                inicial={editandoProspecto === "editar" ? f.prospecto : prospectoSugerido}
                onGuardado={(p) => {
                  setEditandoProspecto(null);
                  elegirProspecto(p);
                }}
                onCancelar={() => setEditandoProspecto(null)}
              />
            )}
            {f.cliente && (
              <p className="text-xs text-hud-warn">
                Ahora está a nombre del cliente {f.cliente.codigo} {f.cliente.razon_social}. Si elegís un prospecto, deja de ser del cliente.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Para alguien que todavía no está en el Dragon. Se cotiza igual (PDF, mail, WhatsApp); si la aprueba, hay que
              darlo de alta en el Dragon y vincularlo antes de generar el pedido.
            </p>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <Label htmlFor="condicion_iva">Condición de IVA</Label>
            <select
              id="condicion_iva"
              value={f.condicion_iva}
              onChange={(e) => cambiarCondicion(e.target.value as CondicionIva)}
              className="h-9 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
            >
              {CONDICIONES_IVA.map((c) => (
                <option key={c.valor} value={c.valor}>
                  {c.etiqueta}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-muted-foreground">
              {conIva ? "Precios con IVA incluido, sin línea de IVA." : "Precios sin IVA, más la línea de IVA."}
            </p>
            {infoCond && infoCond.origen === "dragon" && !/revisalo/i.test(infoCond.detalle) && (
              <p className="flex items-start gap-1 text-[11px] text-muted-foreground">
                <Tag className="mt-px size-3 shrink-0" /> {infoCond.detalle}
              </p>
            )}
            {infoCond && infoCond.origen !== "cargada" && (infoCond.origen !== "dragon" || /revisalo/i.test(infoCond.detalle)) && (
              <p className="flex items-start gap-1 text-[11px] text-hud-warn">
                <CircleAlert className="mt-px size-3 shrink-0" /> {infoCond.detalle}
              </p>
            )}
          </div>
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
        {f.cliente && sug && (sug.lista || sug.descuento_pct !== null) && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Tag className="size-3.5" /> Del Dragon:
            {sug.lista && (
              <span className="rounded border border-hud-line px-2 py-0.5">
                Lista {sug.lista}
                {!sug.hay_precios && " (sin precios cargados)"}
                {sug.hay_precios && " (precio sugerido al elegir cada código)"}
              </span>
            )}
            {sug.descuento_pct !== null && (
              <button
                type="button"
                className="rounded border border-hud-cyan/50 px-2 py-0.5 text-hud-cyan hover:bg-hud-cyan-soft/40"
                title="Usar este descuento"
                onClick={() => set("descuento_pct", formatNumero(sug.descuento_pct))}
              >
                Descuento habitual {formatNumero(sug.descuento_pct)} %
              </button>
            )}
          </div>
        )}
      </section>

      {/* Condiciones */}
      <section className="space-y-4 rounded-md border border-hud-line bg-hud-panel p-4">
        <p className="text-mono-label text-xs font-bold text-muted-foreground">
          Condiciones <span className="font-normal normal-case tracking-normal">(vienen de Configuración; se pueden cambiar)</span>
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <Label htmlFor="fecha">Fecha</Label>
            <Input id="fecha" type="date" value={f.fecha} onChange={(e) => set("fecha", e.target.value)} />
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
              onChange={(e) => set("plazo_entrega_dias", e.target.value)}
            />
            <p className="text-xs text-muted-foreground">La fecha se elige al generar el pedido.</p>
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
            {conIva && (
              <p className="text-xs text-muted-foreground">
                En el PDF sale: “{textoPreciosPdf({ condicion_iva: f.condicion_iva, texto_precios: f.texto_precios, congelada: false })}”
              </p>
            )}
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
        <p className="text-mono-label text-xs font-bold text-muted-foreground">
          Renglones{" "}
          <span className="font-normal normal-case tracking-normal">
            · precios {conIva ? "con IVA incluido" : "sin IVA"} ({etiquetaCondicion(f.condicion_iva)})
          </span>
        </p>
        {f.renglones.length > 0 && (
          <label
            className="flex w-fit items-center gap-2 text-sm"
            title={adjuntables.length ? "Las fichas van al final del PDF de la cotización, una por hoja." : "Ningún renglón tiene ficha."}
          >
            <input
              type="checkbox"
              className="size-4 accent-[var(--hud-cyan)]"
              checked={todasAdjuntas}
              disabled={!adjuntables.length}
              onChange={(e) =>
                setF((p) => ({
                  ...p,
                  renglones: p.renglones.map((r) => (motivoFicha(r) ? r : { ...r, adjuntar_ficha: e.target.checked })),
                }))
              }
            />
            Adjuntar todas las fichas
            <span className="text-xs text-muted-foreground">(al final del PDF, una por hoja; un código repetido va una sola vez)</span>
          </label>
        )}

        {aviso && (
          <div className="space-y-2 rounded-md border border-hud-warn/50 bg-hud-warn/10 p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <p className="flex items-start gap-1.5 font-semibold text-hud-warn">
                <Info className="mt-0.5 size-4 shrink-0" /> {aviso.titulo}
              </p>
              <Button variant="ghost" size="sm" onClick={() => setAviso(null)}>
                Entendido
              </Button>
            </div>
            <table className="text-xs">
              <tbody>
                {aviso.filas.map((x) => (
                  <tr key={x.renglon}>
                    <td className="pr-4 font-mono">{x.renglon}</td>
                    <td className="pr-2 text-muted-foreground tabular-nums">{x.antes}</td>
                    <td className="pr-2">→</td>
                    <td className="font-semibold tabular-nums">{x.despues}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-muted-foreground">Se graba al guardar. Revisá que los precios queden redondos.</p>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
                <th className="w-8 py-1">#</th>
                <th className="w-32 py-1">Código</th>
                <th className="py-1">Descripción</th>
                <th className="w-24 py-1 text-right">Cant.</th>
                <th className="w-44 py-1 text-right">{conIva ? "Precio final con IVA" : "Precio sin IVA"}</th>
                <th className="w-32 py-1 text-right">Subtotal</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {f.renglones.map((r, i) => {
                const sub = redondear2((leerNumero(r.cantidad) ?? 0) * (leerNumero(r.precio) ?? 0));
                const ultimo = r.codigo_nv ? ultimos[r.codigo_nv] : undefined;
                const deLista = r.codigo_nv ? lista[r.codigo_nv] : undefined;
                const valor = leerNumero(r.precio);
                const alReves = r.codigo_nv
                  ? avisoPrecioLista(valor, f.condicion_iva, enListas[r.codigo_nv] ?? [], sug?.lista)
                  : null;
                const cambios = r.dev ? cambiosDesarrollo(r.dev) : [];
                const medidas = [
                  r.carrera ? `Carrera ${formatNumero(r.carrera)} mm` : null,
                  r.largo ? `Largo ${formatNumero(r.largo)} mm` : null,
                  r.fuerza_n ? `${formatNumero(r.fuerza_n)} N` : null,
                  terminalesTexto({
                    terminal_carter: r.terminal_carter,
                    terminal_vastago: r.terminal_vastago,
                    terminal_carter_desc: descTerminal(r.terminal_carter),
                    terminal_vastago_desc: descTerminal(r.terminal_vastago),
                  }) || null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <tr key={r.key} className="border-t border-hud-line/60 align-top">
                    <td className="py-2 text-muted-foreground">{i + 1}</td>
                    <td className="py-2 font-mono font-semibold">
                      {r.a_desarrollar ? (
                        <span className="text-hud-warn">
                          {r.dev?.base ? `Desarrollo s/ ${r.dev.base.codigo_nv}` : "A DESARROLLAR"}
                          {cambios.length > 0 && (
                            <span className="block font-sans text-[11px] font-normal">
                              Cambia: {cambios.map((c) => NOMBRE_CAMBIO[c] ?? c).join(", ")}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-hud-cyan">{r.codigo_nv}</span>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <Input
                        value={r.descripcion}
                        onChange={(e) => cambiarRenglon(r.key, { descripcion: e.target.value, desc_auto: false })}
                        className="h-8"
                      />
                      {r.a_desarrollar && r.dev && !r.desc_auto && (
                        <BotonRearmar
                          onClick={() =>
                            cambiarRenglon(r.key, { desc_auto: true, descripcion: descAuto(r.dev!, terminales) })
                          }
                        />
                      )}
                      {!r.a_desarrollar && medidas && <p className="mt-1 text-xs text-muted-foreground">{medidas}</p>}
                      {r.a_desarrollar && r.dev && (
                        <RenglonDesarrollo
                          datos={r.dev}
                          terminales={terminales}
                          onCambiar={(d) => cambiarDesarrollo(r.key, d)}
                          onUsarCodigo={(p) => usarCodigo(r.key, p)}
                          onSugerencias={(cods) => setCoinciden((c) => ({ ...c, [r.key]: cods }))}
                          topes={topes}
                        />
                      )}
                      {(() => {
                        const motivo = motivoFicha(r);
                        return (
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-xs">
                            <label className={`flex items-center gap-1.5 ${motivo ? "text-muted-foreground" : ""}`} title={motivo ?? undefined}>
                              <input
                                type="checkbox"
                                className="size-3.5 accent-[var(--hud-cyan)]"
                                checked={!motivo && !!r.adjuntar_ficha}
                                disabled={!!motivo}
                                onChange={(e) => cambiarRenglon(r.key, { adjuntar_ficha: e.target.checked })}
                              />
                              Adjuntar ficha
                            </label>
                            {motivo ? (
                              <span className="text-muted-foreground">{motivo}</span>
                            ) : (
                              !r.a_desarrollar &&
                              r.id_producto && (
                                <a
                                  href={`/fichas/vista/pdf?producto=${r.id_producto}`}
                                  target="_blank"
                                  rel="noopener"
                                  className="flex items-center gap-1 text-hud-cyan hover:underline"
                                >
                                  <Eye className="size-3.5" /> Ver ficha
                                </a>
                              )
                            )}
                          </div>
                        );
                      })()}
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
                        aria-label={conIva ? "Precio final con IVA" : "Precio sin IVA"}
                        className="h-8 text-right"
                      />
                      {valor !== null && valor > 0 && (
                        <p className="mt-1 text-right text-[11px] text-muted-foreground tabular-nums">
                          {conIva
                            ? `Neto sin IVA: ${formatPesos(netoDesdeFinal(valor, ivaPct))}`
                            : `Con IVA: ${formatPesos(finalDesdeNeto(valor, ivaPct))}`}
                        </p>
                      )}
                      {alReves && (
                        <div className="mt-1 space-y-1 rounded-md border border-hud-warn/50 bg-hud-warn/10 p-2 text-xs text-hud-warn">
                          <p>
                            Este es el precio {alReves.conIva ? "sin IVA" : "con IVA incluido"} de la lista {alReves.lista}. Para{" "}
                            {alReves.quien} el {alReves.conIva ? "final con IVA" : "precio sin IVA"} es {formatPesos(alReves.sugerido)}
                          </p>
                          <Button size="xs" variant="outline" onClick={() => cambiarRenglon(r.key, { precio: aTexto(alReves.sugerido) })}>
                            Usar {formatPesos(alReves.sugerido)}
                          </Button>
                        </div>
                      )}
                      {ultimo && (
                        <button
                          type="button"
                          className="mt-1 flex w-full items-center justify-end gap-1 text-right text-[11px] text-hud-warn hover:underline"
                          title={`Cotizado el ${formatFechaISO(ultimo.fecha)} en ${ultimo.cotizacion}. Click para usarlo.`}
                          onClick={() =>
                            cambiarRenglon(r.key, {
                              precio: aTexto(precioBase(Number(ultimo.precio_unitario), Number(ultimo.precio_final))),
                            })
                          }
                        >
                          <History className="size-3" />
                          Último: {formatPesos(precioBase(Number(ultimo.precio_unitario), Number(ultimo.precio_final)))} (
                          {ultimo.cotizacion})
                        </button>
                      )}
                      {deLista && (
                        <button
                          type="button"
                          className="mt-1 flex w-full items-center justify-end gap-1 text-right text-[11px] text-hud-cyan hover:underline"
                          title={`Precio de la lista ${deLista.lista} del Dragon. Click para usarlo.`}
                          onClick={() =>
                            cambiarRenglon(r.key, {
                              precio: aTexto(precioBase(Number(deLista.precio_neto), Number(deLista.precio_final))),
                            })
                          }
                        >
                          <Tag className="size-3" />
                          Lista {deLista.lista}: {formatPesos(precioBase(Number(deLista.precio_neto), Number(deLista.precio_final)))}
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
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-[280px] flex-1">
            <Buscador<Producto>
              placeholder="Agregar artículo: código NV o descripción…"
              buscar={buscarProductos}
              clave={(p) => p.id_producto}
              render={(p) => (
                <span className="block">
                  <span className="font-mono font-semibold text-hud-cyan">{p.codigo_nv}</span> {p.descripcion}
                  {p.en_desarrollo && <span className="ml-2 text-xs text-hud-warn">{p.en_desarrollo}</span>}
                  <span className="block text-xs text-muted-foreground">
                    {[
                      p.carrera ? `Carrera ${formatNumero(p.carrera)}` : null,
                      p.largo ? `Largo ${formatNumero(p.largo)}` : null,
                      p.fuerza_n ? `${formatNumero(p.fuerza_n)} N` : null,
                      terminalesTexto({
                        terminal_carter: p.terminal_carter,
                        terminal_vastago: p.terminal_vastago,
                        terminal_carter_desc: descTerminal(p.terminal_carter),
                        terminal_vastago_desc: descTerminal(p.terminal_vastago),
                      }) || null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              )}
              onElegir={agregarProducto}
            />
          </div>
          <Button variant="outline" onClick={agregarDesarrollo}>
            <FlaskConical className="size-4" /> Agregar producto a desarrollar
          </Button>
        </div>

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
          {!conIva && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">IVA {formatNumero(ivaPct)} %</span>
              <span className="tabular-nums">{formatPesos(totales.iva)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-hud-line-strong pt-2 text-lg font-bold">
            <span>Total{conIva && <span className="ml-1 text-xs font-normal text-muted-foreground">IVA incluido</span>}</span>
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
            idCorrige={idCorrige ?? null}
          />
        )}
      </div>
    </div>
  );
}

export const nuevaClaveRenglon = nuevaKey;
