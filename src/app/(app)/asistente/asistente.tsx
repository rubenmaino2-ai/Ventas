"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, ClipboardCopy, Download, FileText, MessageCircle, RotateCcw, Save, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { comparteArchivos } from "@/lib/compartir";
import { telefonoWhatsapp } from "@/lib/whatsapp";
import { KMED, n0, type Entrada, type Fila, type Solucion, type Topes } from "@/lib/resortes/motor";
import { dibujo } from "@/lib/resortes/dibujo";
import { instructivo, mensajePreguntas, type Contacto } from "@/lib/resortes/textos";
import { hojaPreguntas, leerRespuestas } from "@/lib/resortes/preguntas";
import {
  ANGULOS_TIPO,
  EJEMPLO,
  avisos,
  calcular,
  curva,
  encabezado,
  medidas,
  resumen,
  textoCurva,
  textoOpcion,
  textoStock,
  type CampoId,
  type Valores,
} from "@/lib/resortes/calculo";
import { DibujoSvg } from "@/components/resortes/dibujo-svg";
import { HojaInstructivo, HojaPreguntasVista, Texto } from "@/components/resortes/hojas";
import { Buscador } from "../cotizaciones/buscador";
import { guardarAsistencia } from "./actions";

type ClienteElegido = { id: string; codigo: string; razon_social: string };
type ClienteBusqueda = { id_cliente: string; codigo: string; razon_social: string; ciudad: string | null };
type ContactoCliente = { id_contacto: string; nombre: string; email: string | null; telefono: string | null };

export type InicialAsistente = {
  id: string | null;
  codigo: string | null;
  valores: Valores;
  stock: Fila | null;
  /** Opción elegida al guardar (para volver a marcarla al editar o duplicar). */
  elegida: Solucion | null;
  cliente: ClienteElegido | null;
  cliente_nombre: string;
  contacto: string;
  contacto_telefono: string;
  contacto_email: string;
  es_prueba: boolean;
};

type Pestana = "calculo" | "preguntas" | "instructivo";

const MISMA = (a: Solucion, b: Solucion) =>
  a.cod === b.cod && a.l === b.l && a.s === b.s && Math.round(a.f) === Math.round(b.f) && !!a.acostado === !!b.acostado && !!a.stock === !!b.stock;

const campoClase =
  "h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-base outline-none md:text-sm dark:bg-input/30 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Dibujitos de "¿cómo queda la tapa?" (los del prototipo). */
const ICONOS: Record<string, string[]> = {
  porton: ["M10 6v44|d", "M10 6h52M4 6v44", "M16 46Q50 44 58 16"],
  cajon: ["M12 34h50|d", "M12 34V4M12 40h50v12H12z", "M52 28Q48 10 22 6"],
  capot: ["M12 36h50|d", "M12 36L42 4M12 42h50v10H12z", "M56 30Q56 18 47 10"],
  bajo: ["M10 40V4M10 42h54v8H10z", "M11 30L42 45|g"],
};
const TIPOS: [string, string][] = [
  ["porton", "Cuelga y queda horizontal"],
  ["cajon", "Cajón, queda vertical"],
  ["capot", "Capot, queda inclinada"],
  ["bajo", "Cajón poco profundo"],
];

export function Asistente({
  cat,
  topes,
  contacto,
  linkMedidas,
  inicial,
}: {
  cat: Fila[];
  topes: Topes;
  contacto: Contacto;
  linkMedidas: string;
  inicial: InicialAsistente;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [pendiente, iniciar] = useTransition();
  const [tab, setTab] = useState<Pestana>("calculo");
  const [v, setV] = useState<Valores>(inicial.valores);
  // Campos que el cliente no contestó (quedan vacíos y marcados).
  const [vacios, setVacios] = useState<Set<CampoId>>(new Set());
  const [stockFila, setStockFila] = useState<Fila | null>(inicial.stock);
  const [stockMsg, setStockMsg] = useState<string | null>(null);
  const [sel, setSel] = useState<Solucion | null>(inicial.elegida);
  const [ang, setAng] = useState(100);

  const [cliente, setCliente] = useState<ClienteElegido | null>(inicial.cliente);
  const [clienteNombre, setClienteNombre] = useState(inicial.cliente_nombre);
  const [persona, setPersona] = useState(inicial.contacto);
  const [telefono, setTelefono] = useState(inicial.contacto_telefono);
  const [mail, setMail] = useState(inicial.contacto_email);
  const [contactos, setContactos] = useState<ContactoCliente[]>([]);
  const [esPrueba, setEsPrueba] = useState(inicial.es_prueba);

  const [stc, setStc] = useState("");
  const [stl, setStl] = useState("");
  const [sts, setSts] = useState("");
  const [stv, setStv] = useState("8");

  const [resp, setResp] = useState("");
  const [leido, setLeido] = useState<{
    texto: string;
    plancha: string | null;
    marco: string | null;
    nros?: { plancha: string; marco: string };
  } | null>(null);

  // Cálculo: sale de los valores del formulario (y del resorte de stock probado).
  const calc = useMemo(() => calcular(v, cat, topes, stockFila), [v, cat, topes, stockFila]);
  const ok = "q" in calc ? calc : null;
  const lista = useMemo(() => ok?.lista ?? [], [ok]);
  // Opción elegida: la que se tocó si sigue en la lista; si no, la primera.
  const S = useMemo(() => {
    if (!lista.length) return null;
    return (sel && lista.find((o) => MISMA(o, sel))) || lista[0];
  }, [lista, sel]);

  const q = ok?.q ?? null;
  const angulo = q ? q.a0 + ((q.a1 - q.a0) * ang) / 100 : 0;

  const set = (id: CampoId, valor: string) => {
    setV((p) => {
      const n = { ...p, [id]: valor };
      if (id === "tipo") {
        const t = valor as keyof typeof ANGULOS_TIPO;
        [n.a0, n.a1] = ANGULOS_TIPO[t].map(String) as [string, string];
        const prof = parseFloat(p.prof);
        if (t === "bajo" && prof > 15) n.prof = "10";
        else if ((t === "cajon" || t === "capot") && Number.isFinite(prof) && prof <= 10) n.prof = "40";
      }
      return n;
    });
    if (vacios.has(id)) {
      const n = new Set(vacios);
      n.delete(id);
      setVacios(n);
    }
  };

  // Contactos del cliente elegido, para completar a nombre de quién va.
  const idCliente = cliente?.id;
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
        if (vigente) setContactos((data ?? []) as ContactoCliente[]);
      });
    return () => {
      vigente = false;
    };
  }, [idCliente, supabase]);

  const buscarClientes = useCallback(
    async (texto: string) => {
      const { data, error } = await supabase.schema("ventas").rpc("buscar_clientes", { p_texto: texto, p_limite: 15 });
      if (error) toast.error(error.message);
      return (data ?? []) as ClienteBusqueda[];
    },
    [supabase]
  );

  // ---- Stock ----
  /** Prueba un resorte de stock: si sirve, queda elegido (como en el prototipo). */
  function probarStock(r: Fila) {
    setStockMsg(null);
    setStockFila(r);
    const c = calcular(v, cat, topes, r);
    if ("q" in c && c.stock?.mejor) setSel(c.stock.mejor);
  }
  function buscarStock() {
    const c = stc.trim().toUpperCase();
    const r = cat.find((x) => x[0].toUpperCase() === c);
    if (!S) return;
    if (r) probarStock(r);
    else {
      setStockMsg(
        c ? "No encuentro ese código entre los resortes a gas con medidas completas. Cargá las medidas a mano." : "Escribí un código."
      );
    }
  }
  function stockMedidas() {
    const l = parseFloat(stl.replace(",", ".")),
      c = parseFloat(sts.replace(",", "."));
    if (!S) return;
    const okL = Number.isFinite(l) && l >= 120 && l <= 1250,
      okC = Number.isFinite(c) && c >= 20 && c <= 600;
    if (!okL || !okC || l < c * 2) {
      setStockMsg("Revisá el largo y la carrera: estirado tiene que medir más del doble de la carrera.");
      return;
    }
    probarStock(["", "Resorte de stock", Math.round(l), c, 0, "", "", KMED, +stv, 0]);
  }

  // ---- Lector de respuestas ----
  function cargarRespuestas() {
    const r = leerRespuestas(resp);
    if (!r.algo || !r.ok.length) {
      setLeido({
        texto: 'No encontré respuestas numeradas. Cada una tiene que empezar con su número, por ejemplo "2) 100".',
        plancha: null,
        marco: null,
      });
      return;
    }
    // Arranca de cero: nada de la consulta anterior. Lo no contestado queda
    // vacío y marcado.
    const n: Valores = { ...EJEMPLO, cg: "", alto: "" };
    const falta = new Set<CampoId>();
    const poner = (id: CampoId, valor: string | null) => {
      if (valor === null) {
        n[id] = "";
        falta.add(id);
      } else n[id] = valor;
    };
    if (r.tipo) {
      n.tipo = r.tipo;
      [n.a0, n.a1] = ANGULOS_TIPO[r.tipo].map(String) as [string, string];
    } else {
      n.tipo = "";
      falta.add("tipo");
    }
    poner("largo", r.largo);
    if (r.peso !== null) {
      n.modo = "peso";
      n.peso = r.peso;
    } else if (r.ancho !== null) {
      // Sin peso: por partes, con el ancho; plancha y marco se cargan a mano
      // con las respuestas 6.2 y 6.3 (7 y 8 en la hoja vieja).
      n.modo = "material";
      n.ancho = r.ancho;
      for (const k of ["esp", "pared", "ca", "cb"] as CampoId[]) poner(k, null);
    } else {
      n.modo = "peso";
      poner("peso", null);
    }
    if (r.tipo !== "porton") poner("prof", r.prof);
    if (r.frio === "no") n.frio = "no";
    else if (r.frio === "si") {
      n.frio = "si";
      poner("tfrio", r.tfrio);
    } else poner("frio", null);

    setV(n);
    setVacios(falta);
    setStockFila(null);
    setStockMsg(null);
    setSel(null);
    setLeido({
      texto: `Cargado: ${r.ok.join(", ")}.${r.no.length ? " Falta o no se entiende: " + r.no.join(", ") + ". Quedó vacío y marcado." : ""} Revisalo en Calcular.`,
      plancha: r.plancha,
      marco: r.marco,
      nros: r.nros,
    });
    setTab("calculo");
    window.scrollTo(0, 0);
  }

  // ---- Guardar ----
  function guardar() {
    if (!ok || !S) {
      toast.error("Primero hace falta una solución en Calcular.");
      return;
    }
    const q0 = ok.q;
    const datos = { ...q0, acostado: S.acostado };
    iniciar(async () => {
      const r = await guardarAsistencia({
        id_asistencia: inicial.id,
        id_cliente: cliente?.id ?? null,
        cliente_nombre: cliente ? cliente.razon_social : clienteNombre,
        contacto: persona,
        contacto_telefono: telefono,
        contacto_email: mail,
        entrada: { valores: v, stock: stockFila },
        datos,
        opcion: S,
        resultado: {
          lista,
          medidas: medidas(q0, S),
          avisos: avisos(q0, S),
          resumen: resumen(q0, S),
          peso_partes: ok.partes,
        },
        codigo_resorte: S.cod,
        es_prueba: esPrueba,
      });
      if (!r.ok || !r.datos) {
        toast.error(r.ok ? "No se pudo guardar." : r.error);
        return;
      }
      toast.success(inicial.id ? "Guardada." : "Asistencia creada.");
      router.push(`/asistente/${r.datos.id}`);
    });
  }

  const hoja = useMemo(() => hojaPreguntas(contacto), [contacto]);
  const ins = useMemo(
    () => (q && S ? instructivo({ ...q, acostado: S.acostado }, S, persona.trim() || clienteNombre.trim(), contacto) : null),
    [q, S, persona, clienteNombre, contacto]
  );

  const marcado = (id: CampoId) => vacios.has(id);
  const numInput = (id: CampoId, props: React.ComponentProps<"input"> = {}) => (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      step="any"
      value={v[id]}
      onChange={(e) => set(id, e.target.value)}
      aria-invalid={marcado(id) || undefined}
      className={cn(marcado(id) && "border-hud-warn ring-2 ring-hud-warn/40")}
      {...props}
    />
  );
  const sel_ = (id: CampoId, opciones: [string, string][]) => (
    <select
      id={id}
      value={v[id]}
      onChange={(e) => set(id, e.target.value)}
      className={cn(campoClase, "bg-hud-panel", marcado(id) && "border-hud-warn ring-2 ring-hud-warn/40")}
    >
      {marcado(id) && v[id] === "" && <option value="">— Sin contestar —</option>}
      {opciones.map(([val, t]) => (
        <option key={val} value={val}>
          {t}
        </option>
      ))}
    </select>
  );

  const tipo = v.tipo,
    porton = tipo === "porton",
    modo = v.modo,
    mc = v.marco;

  return (
    <div className="space-y-5">
      {/* Pestañas */}
      <nav className="flex flex-wrap gap-1 border-b border-hud-line">
        {(
          [
            ["calculo", "Calcular"],
            ["preguntas", "Preguntas al cliente"],
            ["instructivo", "Instructivo"],
          ] as [Pestana, string][]
        ).map(([k, t]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            aria-current={tab === k ? "page" : undefined}
            className={cn(
              "min-h-11 rounded-t-md px-4 py-2 text-sm font-semibold",
              tab === k ? "bg-hud-cyan text-hud-bg" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t}
          </button>
        ))}
      </nav>

      {/* Quién consulta (todo opcional) y guardar: arriba en todas las pestañas */}
      <section className="corner-bracket grid gap-4 rounded-md border border-hud-line bg-hud-panel p-4 lg:grid-cols-[1fr_auto]">
        <div className="space-y-3">
          <p className="text-mono-label text-xs font-bold text-muted-foreground">
            Quién consulta <span className="font-normal normal-case">(opcional: se puede guardar y mandar sin estos datos)</span>
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="grid gap-1 text-sm">
              Nombre
              <Input value={persona} onChange={(e) => setPersona(e.target.value)} maxLength={80} placeholder="Sale en el instructivo" />
            </label>
            <label className="grid gap-1 text-sm">
              Teléfono
              <Input value={telefono} onChange={(e) => setTelefono(e.target.value)} maxLength={40} inputMode="tel" />
            </label>
            <label className="grid gap-1 text-sm">
              Mail
              <Input value={mail} onChange={(e) => setMail(e.target.value)} maxLength={120} type="email" />
            </label>
          </div>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              ¿Ya es cliente? Buscalo. <span className="text-xs">(Solo hace falta para crear la cotización.)</span>
            </p>
            {cliente ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-hud-line-strong bg-black/20 px-3 py-2">
                <p>
                  <span className="font-mono text-sm text-hud-cyan">{cliente.codigo}</span>{" "}
                  <span className="font-semibold">{cliente.razon_social}</span>
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCliente(null);
                    setClienteNombre("");
                    setContactos([]);
                  }}
                >
                  Quitar
                </Button>
              </div>
            ) : (
              <Buscador<ClienteBusqueda>
                placeholder="Buscar cliente del Dragon por código o nombre…"
                buscar={buscarClientes}
                clave={(c) => c.id_cliente}
                render={(c) => (
                  <span>
                    <span className="font-mono text-hud-cyan">{c.codigo}</span> {c.razon_social}
                    {c.ciudad ? <span className="text-muted-foreground"> · {c.ciudad}</span> : null}
                  </span>
                )}
                onElegir={(c) => {
                  setCliente({ id: c.id_cliente, codigo: c.codigo, razon_social: c.razon_social });
                  setClienteNombre(c.razon_social);
                }}
              />
            )}
            {cliente && contactos.length > 0 && (
              <select
                className={cn(campoClase, "bg-hud-panel")}
                value=""
                onChange={(e) => {
                  const c = contactos.find((x) => x.id_contacto === e.target.value);
                  if (!c) return;
                  setPersona(c.nombre);
                  setTelefono(c.telefono ?? "");
                  setMail(c.email ?? "");
                }}
              >
                <option value="">Usar un contacto del cliente…</option>
                {contactos.map((c) => (
                  <option key={c.id_contacto} value={c.id_contacto}>
                    {c.nombre}
                    {c.telefono ? ` · ${c.telefono}` : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
        <div className="flex flex-col items-start gap-3 lg:items-end">
          <Button onClick={guardar} disabled={pendiente || !S}>
            <Save className="size-4" /> {inicial.id ? `Guardar ${inicial.codigo ?? ""}` : "Guardar"}
          </Button>
          {!inicial.id && (
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <Switch checked={esPrueba} onCheckedChange={setEsPrueba} /> De prueba
            </label>
          )}
          <p className="max-w-56 text-xs text-muted-foreground lg:text-right">
            Al guardar toma su número AST-xxxx. El PDF y los envíos salen de lo guardado.
          </p>
        </div>
      </section>

      {/* ============ CALCULAR ============ */}
      <div hidden={tab !== "calculo"} className="grid items-start gap-8 lg:grid-cols-[minmax(0,370px)_minmax(0,1fr)]">
        <form className="grid gap-5" onSubmit={(e) => e.preventDefault()} noValidate>
          {leido && (
            <div className="space-y-1 rounded-md border border-hud-warn/50 bg-hud-warn/10 p-3 text-sm">
              <p>{leido.texto}</p>
              {leido.plancha && (
                <p>
                  <b>{leido.nros?.plancha ?? "6.2"} (plancha):</b> {leido.plancha}
                </p>
              )}
              {leido.marco && (
                <p>
                  <b>{leido.nros?.marco ?? "6.3"} (marco):</b> {leido.marco}
                </p>
              )}
            </div>
          )}
          <fieldset className={cn("grid gap-2", marcado("tipo") && "rounded-md ring-2 ring-hud-warn/60")}>
            <legend className="mb-2 text-lg font-bold">Cuando la abrís del todo, ¿cómo queda la tapa?</legend>
            <div className="grid grid-cols-2 gap-2">
              {TIPOS.map(([val, t]) => (
                <label
                  key={val}
                  className={cn(
                    "relative grid cursor-pointer justify-items-center gap-1 rounded-md border border-hud-line p-2 text-center text-sm",
                    tipo === val ? "border-hud-cyan bg-hud-cyan text-hud-bg" : "hover:border-hud-line-strong"
                  )}
                >
                  <input
                    type="radio"
                    name="tipo"
                    value={val}
                    checked={tipo === val}
                    onChange={() => set("tipo", val)}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  />
                  <svg viewBox="0 0 72 56" className="h-14 w-[72px]" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round">
                    {ICONOS[val].map((d, i) => {
                      const [path, extra] = d.split("|");
                      return <path key={i} d={path} strokeDasharray={extra === "d" ? "2 6" : undefined} strokeWidth={extra === "g" ? 4 : undefined} />;
                    })}
                  </svg>
                  {t}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="grid gap-3">
            <legend className="mb-2 text-lg font-bold">La tapa</legend>
            <label className="grid gap-1 text-sm font-medium">
              ¿Cuántos centímetros hay desde la bisagra hasta el borde que se levanta?
              {numInput("largo", { min: 15, max: 300 })}
            </label>
            <label className="grid gap-1 text-sm font-medium">
              ¿Sabés cuánto pesa la tapa, con todo lo que lleva puesto?
              {sel_("modo", [
                ["peso", "Sí, sabe el peso"],
                ["material", "No: calcularlo por partes"],
                ["balanza", "No, pero puede levantarla con balanza"],
              ])}
            </label>
            {modo === "peso" && (
              <label className="grid gap-1 text-sm font-medium">
                ¿Cuántos kilos pesa?
                {numInput("peso", { min: 0.5, max: 500 })}
              </label>
            )}
            {modo === "balanza" && (
              <label className="grid gap-1 text-sm font-medium">
                Poné la tapa horizontal y levantala del borde con una balanza de colgar. ¿Cuántos kilos marca?
                {numInput("bal", { min: 0.2, max: 300 })}
              </label>
            )}
            {modo === "material" && (
              <div className="grid gap-3">
                <label className="grid gap-1 text-sm font-medium">
                  ¿Cuántos centímetros tiene de ancho, del lado de las bisagras?
                  {numInput("ancho", { min: 10, max: 400 })}
                </label>
                <div className="grid grid-cols-2 items-end gap-2">
                  <label className="grid gap-1 text-sm font-medium">
                    ¿De qué material es la plancha?
                    {sel_("mat", [
                      ["7850", "Chapa de hierro"],
                      ["2700", "Aluminio"],
                      ["8000", "Acero inoxidable"],
                      ["750", "MDF"],
                      ["650", "Aglomerado o melamina"],
                      ["600", "Madera o multilaminado"],
                      ["2500", "Vidrio"],
                      ["1190", "Acrílico"],
                    ])}
                  </label>
                  <label className="grid gap-1 text-sm font-medium">
                    ¿Qué espesor tiene, en milímetros?
                    {numInput("esp", { min: 0, max: 80 })}
                  </label>
                </div>
                <label className="grid gap-1 text-sm font-medium">
                  ¿La plancha va de un lado o de los dos?
                  {sel_("placas", [
                    ["1", "de un solo lado"],
                    ["2", "de los dos lados"],
                  ])}
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  ¿Tiene marco? ¿Es de caño o de ángulo?
                  {sel_("marco", [
                    ["no", "No tiene marco"],
                    ["cuadrado", "Caño cuadrado o rectangular"],
                    ["redondo", "Caño redondo"],
                    ["angulo", "Ángulo"],
                  ])}
                </label>
                {mc !== "no" && (
                  <div className="grid gap-3">
                    <div className="grid grid-cols-2 items-end gap-2">
                      <label className="grid gap-1 text-sm font-medium">
                        ¿De qué material es el marco?
                        {sel_("matm", [
                          ["7850", "Hierro"],
                          ["2700", "Aluminio"],
                          ["8000", "Acero inoxidable"],
                        ])}
                      </label>
                      <label className="grid gap-1 text-sm font-medium">
                        ¿Qué espesor tiene la pared, en milímetros?
                        {numInput("pared", { min: 0.5, max: 12 })}
                      </label>
                    </div>
                    <div className="grid grid-cols-2 items-end gap-2">
                      <label className="grid gap-1 text-sm font-medium">
                        {mc === "redondo" ? "¿Qué diámetro tiene, en milímetros?" : "¿Qué medida tiene, en milímetros?"}
                        {numInput("ca", { min: 8, max: 200 })}
                      </label>
                      {mc !== "redondo" && (
                        <label className="grid gap-1 text-sm font-medium">
                          por
                          {numInput("cb", { min: 8, max: 200 })}
                        </label>
                      )}
                    </div>
                    <label className="grid gap-1 text-sm font-medium">
                      ¿Cuántos travesaños tiene en el medio?
                      {numInput("trav", { min: 0, max: 20, inputMode: "numeric" })}
                    </label>
                  </div>
                )}
                <label className="grid gap-1 text-sm font-medium">
                  ¿Lleva algo más que pese, como cerradura, vidrio o manijas? ¿Cuántos kilos?
                  {numInput("extra", { min: 0, max: 200 })}
                </label>
                {ok?.partes && (
                  <div>
                    <table className="w-full text-sm">
                      <tbody>
                        {[...ok.partes, ["Peso calculado", ok.partes.reduce((x, y) => x + y[1], 0)] as [string, number]].map(
                          ([t, kg], i, arr) => (
                            <tr key={i} className={cn("border-t border-hud-line", i === arr.length - 1 && "font-bold")}>
                              <td className="py-1">{t}</td>
                              <td className="py-1 text-right">{n0(kg, 1)} kg</td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                    {mc !== "no" && (
                      <p className="mt-1 text-sm text-muted-foreground">
                        Si no estás seguro del espesor del caño, medí con balanza: es lo que más cambia el resultado.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </fieldset>

          <fieldset className="grid gap-3">
            <legend className="mb-2 text-lg font-bold">Lugar y uso</legend>
            {!porton && (
              <label className="grid gap-1 text-sm font-medium">
                Por dentro, ¿cuántos centímetros hay desde la bisagra hacia abajo, hasta el fondo?
                {numInput("prof", { min: 4, max: 200 })}
              </label>
            )}
            <label className="grid gap-1 text-sm font-medium">
              Donde va a estar, ¿puede hacer más frío que 10 grados bajo cero?
              {sel_("frio", [
                ["no", "No"],
                ["si", "Sí"],
              ])}
            </label>
            {v.frio === "si" && (
              <label className="grid gap-1 text-sm font-medium">
                ¿A cuántos grados llega? Cargalo con el menos adelante
                {numInput("tfrio", { min: -60, max: -10, inputMode: "numeric" })}
              </label>
            )}
          </fieldset>

          <details className="border-t border-hud-line pt-3">
            <summary className="min-h-8 cursor-pointer font-semibold">Ajustes finos</summary>
            <div className="mt-2 grid gap-3">
              <label className="grid gap-1 text-sm font-medium">
                Cuando la destrabás, ¿querés que suba sola o la ayudás un poco?
                {sel_("arranque", [
                  ["ayuda", "La ayuda un poco y sigue sola"],
                  ["sola", "Que suba sola (necesita traba)"],
                ])}
              </label>
              {tipo === "bajo" && (
                <label className="grid gap-1 text-sm font-medium">
                  Si el resorte va acostado, que se sostenga sola desde (°)
                  {numInput("sosten", { min: 15, max: 60, inputMode: "numeric" })}
                </label>
              )}
              <label className="grid gap-1 text-sm font-medium">
                ¿Cuántos resortes querés poner?
                {sel_("cant", [
                  ["2", "2, uno por lado"],
                  ["1", "1"],
                  ["0", "Que elija solo"],
                ])}
              </label>
              {porton && (
                <label className="grid gap-1 text-sm font-medium">
                  ¿Cuántos centímetros de alto tiene el lateral?
                  <small className="font-normal text-muted-foreground">Vacío: igual al largo de la tapa.</small>
                  {numInput("alto", { min: 10, max: 300 })}
                </label>
              )}
              <div className="grid grid-cols-2 items-end gap-2">
                <label className="grid gap-1 text-sm font-medium">
                  Ángulo cerrada (°)
                  {numInput("a0", { min: -90, max: 60 })}
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Ángulo abierta (°)
                  {numInput("a1", { min: -45, max: 110 })}
                </label>
              </div>
              <p className="text-sm text-muted-foreground">0° es horizontal, 90° vertical hacia arriba, −90° colgando.</p>
              <label className="grid gap-1 text-sm font-medium">
                Bisagra al centro de gravedad (cm)
                <small className="font-normal text-muted-foreground">Vacío: la mitad de la tapa.</small>
                {numInput("cg", { min: 1, max: 300 })}
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Separación del soporte respecto de la tapa (cm)
                {numInput("e", { min: 0, max: 20 })}
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Terminales
                {sel_("terminal", [
                  ["todos", "Cualquiera"],
                  ["rotula", "Solo rótulas"],
                  ["ojal", "Solo ojales"],
                ])}
              </label>
            </div>
          </details>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setV(EJEMPLO);
              setVacios(new Set());
              setStockFila(null);
              setStockMsg(null);
              setStc("");
              setSel(null);
              setLeido(null);
            }}
          >
            <RotateCcw className="size-4" /> Volver al ejemplo
          </Button>
        </form>

        <div className="min-w-0">
          {"err" in calc ? (
            <p role="alert" className="flex items-start gap-2 font-semibold text-hud-warn">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {calc.err}
            </p>
          ) : q && S ? (
            <Resultado
              q={q}
              S={S}
              lista={lista}
              ang={ang}
              setAng={setAng}
              angulo={angulo}
              elegir={setSel}
              irInstructivo={() => setTab("instructivo")}
              stock={
                <div className="space-y-2 rounded-md border border-hud-line bg-hud-panel p-4">
                  <h2 className="text-lg font-bold">Usar uno que tengo en stock</h2>
                  <p className="text-sm">Le cambiamos la carga. Escribí el código y te digo si sirve y con cuántos N.</p>
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="grid flex-[1_1_150px] gap-1 text-sm">
                      Código NV
                      <Input
                        value={stc}
                        onChange={(e) => setStc(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && buscarStock()}
                        list="asistente-codigos"
                        autoComplete="off"
                        placeholder="20058G8"
                      />
                    </label>
                    <Button type="button" onClick={buscarStock}>
                      Ver si sirve
                    </Button>
                  </div>
                  <datalist id="asistente-codigos">
                    {cat.map((x) => (
                      <option key={x[0]} value={x[0]} />
                    ))}
                  </datalist>
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold">No tiene código: cargar medidas</summary>
                    <div className="mt-2 grid gap-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="grid gap-1 text-sm">
                          Largo estirado (mm)
                          <Input type="number" inputMode="decimal" min={120} max={1250} value={stl} onChange={(e) => setStl(e.target.value)} />
                        </label>
                        <label className="grid gap-1 text-sm">
                          Carrera (mm)
                          <Input type="number" inputMode="decimal" min={20} max={600} value={sts} onChange={(e) => setSts(e.target.value)} />
                        </label>
                      </div>
                      <label className="grid gap-1 text-sm">
                        Vástago
                        <select className={cn(campoClase, "bg-hud-panel")} value={stv} onChange={(e) => setStv(e.target.value)}>
                          <option value="8">Ø8</option>
                          <option value="10">Ø10</option>
                          <option value="12.45">Ø12,5</option>
                          <option value="16">Ø16</option>
                        </select>
                      </label>
                      <Button type="button" variant="outline" onClick={stockMedidas}>
                        Ver si sirve
                      </Button>
                    </div>
                  </details>
                  <div role="status" className="space-y-1 text-sm">
                    {stockMsg && <p>{stockMsg}</p>}
                    {!stockMsg &&
                      ok?.stock &&
                      textoStock(ok.stock).map((t, i) => (
                        <p key={i}>
                          <Texto t={t} />
                        </p>
                      ))}
                    {stockFila && (
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline"
                        onClick={() => {
                          setStockFila(null);
                          setStockMsg(null);
                        }}
                      >
                        Sacar el resorte de stock de las opciones
                      </button>
                    )}
                  </div>
                </div>
              }
            />
          ) : null}
        </div>
      </div>

      {/* ============ PREGUNTAS AL CLIENTE ============ */}
      <div hidden={tab !== "preguntas"}>
        <Preguntas
          hoja={hoja}
          linkMedidas={linkMedidas}
          telefono={telefono}
          resp={resp}
          setResp={setResp}
          cargar={cargarRespuestas}
          leido={leido?.texto ?? null}
        />
      </div>

      {/* ============ INSTRUCTIVO ============ */}
      <div hidden={tab !== "instructivo"} className="space-y-4">
        {ins ? (
          <>
            <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
              <p className="text-muted-foreground">
                Vista previa. Para descargarlo o mandarlo por mail o WhatsApp, primero guardá la asistencia.
              </p>
              <Button onClick={guardar} disabled={pendiente}>
                <Save className="size-4" /> Guardar
              </Button>
            </div>
            <HojaInstructivo ins={ins} />
          </>
        ) : (
          <p className="text-muted-foreground">Primero hace falta una solución en la pestaña Calcular.</p>
        )}
      </div>
    </div>
  );
}

/** Panel de resultados (derecha de Calcular). */
function Resultado({
  q,
  S,
  lista,
  ang,
  setAng,
  angulo,
  elegir,
  irInstructivo,
  stock,
}: {
  q: Entrada;
  S: Solucion;
  lista: Solucion[];
  ang: number;
  setAng: (n: number) => void;
  angulo: number;
  elegir: (s: Solucion) => void;
  irInstructivo: () => void;
  stock: React.ReactNode;
}) {
  const e = encabezado(S);
  const dib = useMemo(
    () => dibujo(q, S, { ang: angulo, cotas: ang === 100, arco: ang === 100, peso: true, w: 640, h: 430 }),
    [q, S, angulo, ang]
  );
  const [copiado, setCopiado] = useState<string | null>(null);
  async function copiar() {
    try {
      await navigator.clipboard.writeText(resumen(q, S));
      setCopiado("Copiado");
    } catch {
      setCopiado("No se pudo copiar");
    }
    setTimeout(() => setCopiado(null), 1600);
  }

  return (
    <div className="grid gap-6" aria-live="polite">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <span className="text-muted-foreground">{e.sub}</span>
          <b className="block text-4xl font-extrabold leading-none text-hud-cyan sm:text-5xl">{e.cod}</b>
          <span className="text-muted-foreground">{e.desc}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={irInstructivo}>
            <FileText className="size-4" /> Ver instructivo del cliente
          </Button>
          <Button type="button" variant="outline" onClick={copiar}>
            <ClipboardCopy className="size-4" /> {copiado ?? "Copiar resumen"}
          </Button>
        </div>
      </div>

      <div className="rounded-md border border-hud-line bg-hud-panel p-2">
        <DibujoSvg dibujo={dib} />
        <label className="flex items-center gap-3 px-2 pt-1 pb-2 text-sm font-semibold">
          Apertura
          <input
            type="range"
            min={0}
            max={100}
            value={ang}
            onChange={(ev) => setAng(+ev.target.value)}
            className="flex-1 accent-[var(--hud-cyan)]"
          />
          <output className="min-w-11 text-right">{Math.round((ang * (q.a1 - q.a0)) / 100)}°</output>
        </label>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
        {medidas(q, S).map(([t, val, d]) => (
          <div key={t} className="border-t-[3px] border-hud-cyan pt-1.5 text-sm text-muted-foreground">
            {t}
            <b className="block text-2xl font-bold text-foreground">{val}</b>
            {d}
          </div>
        ))}
      </div>

      <ul className="list-disc space-y-1.5 rounded-md border border-hud-warn/40 bg-hud-warn/10 py-3 pr-4 pl-8 text-sm">
        {avisos(q, S).map((a, i) => (
          <li key={i}>
            <Texto t={a} />
          </li>
        ))}
      </ul>

      <div>
        <h2 className="mb-2 text-lg font-bold">¿Alcanza en todo el recorrido?</h2>
        <p className="text-sm text-muted-foreground">{textoCurva(q, S)}</p>
        <Curva q={q} S={S} g={angulo} />
      </div>

      <div>
        <h2 className="mb-2 text-lg font-bold">Opciones</h2>
        <div className="grid gap-2">
          {lista.map((o, i) => {
            const t = textoOpcion(o);
            const activa = o === S;
            return (
              <button
                key={i}
                type="button"
                aria-pressed={activa}
                onClick={() => elegir(o)}
                className={cn(
                  "grid grid-cols-2 items-center gap-2 rounded-md border px-3.5 py-2.5 text-left text-sm sm:grid-cols-[1.1fr_1.3fr_1fr]",
                  activa ? "border-2 border-hud-cyan bg-hud-cyan/10" : "border-hud-line hover:border-hud-line-strong"
                )}
              >
                <span>
                  <b className="block font-mono text-base">{t.titulo}</b>
                  <small className="text-muted-foreground">{t.sub}</small>
                </span>
                <small className="text-muted-foreground [overflow-wrap:anywhere]">
                  {t.medidas}
                  <br />
                  {t.terminales}
                </small>
                <small className="text-muted-foreground">
                  {t.cerrar}
                  <br />
                  {t.abrir}
                </small>
              </button>
            );
          })}
        </div>
      </div>

      {stock}
    </div>
  );
}

/** Curva de momentos: resorte (llena) y peso (punteada), según la apertura. */
function Curva({ q, S, g }: { q: Entrada; S: Solucion; g: number }) {
  const W = 640,
    H = 240,
    l = 40,
    b = 30,
    N = 40;
  const P = curva(q, S);
  const mx = Math.max(...P.map((p) => Math.max(p.Mr, p.Mp))) * 1.12,
    mn = Math.min(0, ...P.map((p) => Math.min(p.Mr, p.Mp)));
  const X = (i: number) => l + ((W - l - 12) * i) / N,
    Y = (val: number) => H - b - ((H - b - 14) * (val - mn)) / (mx - mn);
  const pt = (k: "Mr" | "Mp") => P.map((p, i) => (i ? "L" : "M") + X(i).toFixed(1) + " " + Y(p[k]).toFixed(1)).join("");
  const pr = ((g - q.a0) / (q.a1 - q.a0)) * N;
  const e = P[Math.round(pr)] ?? P[P.length - 1];
  const st = [10, 20, 50, 100, 200, 500, 1000, 2000].find((x) => (mx - mn) / x <= 5) || 5000;
  const lineas: number[] = [];
  for (let val = 0; val < mx; val += st) lineas.push(val);
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Momento del resorte y del peso según la apertura" className="mt-2 w-full">
        {lineas.map((val) => (
          <g key={val}>
            <line x1={l} x2={W - 12} y1={Y(val)} y2={Y(val)} stroke="var(--hud-line)" />
            <text x={l - 6} y={Y(val) + 5} textAnchor="end" fontSize={14} fill="var(--hud-text-soft)">
              {n0(val)}
            </text>
          </g>
        ))}
        <path d={pt("Mp")} fill="none" stroke="#ff8a4c" strokeWidth={3} strokeDasharray="3 5" />
        <path d={pt("Mr")} fill="none" stroke="var(--hud-cyan)" strokeWidth={4} />
        <line x1={X(pr)} x2={X(pr)} y1={12} y2={H - b} stroke="var(--hud-text)" strokeDasharray="2 4" />
        <text x={l} y={H - 8} fontSize={14} fill="var(--hud-text-soft)">
          Cerrada
        </text>
        <text x={W - 12} y={H - 8} textAnchor="end" fontSize={14} fill="var(--hud-text-soft)">
          Abierta
        </text>
      </svg>
      <p className="mt-1.5 text-sm">
        <span className="font-bold text-hud-cyan">Resorte (línea llena): {n0(e.Mr)} Nm</span>
        &nbsp; <span className="font-bold text-[#ff8a4c]">Peso (punteada): {n0(e.Mp)} Nm</span>
      </p>
    </>
  );
}

/** Pestaña "Preguntas al cliente": compartir la hoja y leer lo que contestó. */
function Preguntas({
  hoja,
  linkMedidas,
  telefono,
  resp,
  setResp,
  cargar,
  leido,
}: {
  hoja: ReturnType<typeof hojaPreguntas>;
  linkMedidas: string;
  telefono: string;
  resp: string;
  setResp: (t: string) => void;
  cargar: () => void;
  leido: string | null;
}) {
  const archivo = useRef<File | null>(null);
  // En el celular se baja el PDF de antemano: el menú de compartir tiene que
  // abrirse en el mismo click.
  useEffect(() => {
    if (!comparteArchivos()) return;
    let vigente = true;
    fetch(`${linkMedidas}?descargar=1`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((b) => {
        if (vigente) archivo.current = new File([b], "Como-medir-tu-tapa-NV-Resortes.pdf", { type: "application/pdf" });
      })
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [linkMedidas]);

  async function compartir() {
    if (archivo.current && comparteArchivos()) {
      try {
        await navigator.share({ files: [archivo.current], text: mensajePreguntas(), title: archivo.current.name });
        return;
      } catch (e) {
        if ((e as DOMException)?.name === "AbortError") return;
        // Si el navegador no deja, sigue con el link.
      }
    }
    const texto = mensajePreguntas(linkMedidas);
    window.open(`https://wa.me/${telefonoWhatsapp(telefono) ?? ""}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-7 md:grid-cols-2">
        <div className="space-y-3">
          <h2 className="text-lg font-bold">1. Mandale las preguntas</h2>
          <p className="text-sm">Le llega un mensaje corto con la hoja de dibujos. Contesta con el número de cada pregunta.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={compartir}>
              <MessageCircle className="size-4" /> Compartir por WhatsApp
            </Button>
            <Button variant="outline" asChild>
              <a href={`${linkMedidas}?descargar=1`}>
                <Download className="size-4" /> Descargar PDF
              </a>
            </Button>
          </div>
          <Burbuja
            titulo="Cómo medir tu tapa"
            desc="Hoja con dibujos · Resortes NV"
            texto={mensajePreguntas(linkMedidas)}
            link={linkMedidas}
          />
        </div>
        <div className="space-y-3">
          <h2 className="text-lg font-bold">2. Pegá lo que contestó</h2>
          <p className="text-sm">Lee los números y completa el cálculo. Te marca lo que no entienda.</p>
          <Textarea
            value={resp}
            onChange={(e) => setResp(e.target.value)}
            rows={6}
            placeholder={"1) B\n2) 100\n3) 30\n4) 40\n5) no"}
          />
          <div className="flex flex-wrap gap-2">
            <Button onClick={cargar}>Cargar respuestas</Button>
            {resp && (
              <Button variant="ghost" onClick={() => setResp("")}>
                <X className="size-4" /> Borrar
              </Button>
            )}
          </div>
          {leido && (
            <p role="status" className="text-sm">
              {leido}
            </p>
          )}
        </div>
      </div>
      <HojaPreguntasVista hoja={hoja} />
    </div>
  );
}

/** Cómo le llega el mensaje en WhatsApp (tarjeta + texto). */
export function Burbuja({ titulo, desc, texto, link }: { titulo: string; desc: string; texto: string; link: string }) {
  const [antes, despues] = link && texto.includes(link) ? texto.split(link) : [texto, null];
  return (
    <div className="max-w-[440px]">
      <div className="rounded-[10px] bg-[#d9fdd3] p-1.5 text-[15px] leading-snug text-[#111b21]">
        <div className="grid grid-cols-[72px_minmax(0,1fr)] overflow-hidden rounded-[7px] bg-[#c8f0c0]">
          <div className="grid place-items-center bg-[#0b0d0a] text-2xl font-extrabold italic text-[#5EE421]">NV</div>
          <div className="px-2.5 py-2 text-sm">
            <b className="block">{titulo}</b>
            <span className="block text-[#54656f]">{desc}</span>
            <span className="block text-[#54656f]">{link.replace(/^https?:\/\//, "").split("/")[0]}</span>
          </div>
        </div>
        <div className="px-1.5 pt-2 pb-1 whitespace-pre-line [overflow-wrap:anywhere]">
          {antes}
          {despues !== null && (
            <>
              <u className="text-[#027eb5]">{link}</u>
              {despues}
            </>
          )}
        </div>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">Así le llega por WhatsApp.</p>
    </div>
  );
}

