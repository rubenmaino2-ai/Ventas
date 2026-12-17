import { formatFechaHora } from "@/lib/fechas";
import { estadoInfo } from "@/lib/cotizaciones";

export type EntradaHistorial = {
  fecha: string;
  tabla: string;
  accion: string;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  usuario: string;
};

const NOMBRES: Record<string, string> = {
  estado: "estado",
  cliente_razon_social: "cliente",
  atencion: "atención",
  contacto_email: "mail",
  contacto_telefono: "teléfono",
  fecha: "fecha",
  validez_dias: "validez",
  plazo_entrega_dias: "plazo de entrega",
  fecha_entrega: "fecha de entrega",
  fecha_entrega_pedido: "entrega del pedido",
  cliente_codigo: "cliente (código)",
  forma_pago: "forma de pago",
  texto_precios: "precios",
  observaciones: "observaciones",
  descuento_pct: "descuento %",
  iva_pct: "IVA %",
  es_prueba: "prueba",
  descripcion: "descripción",
  cantidad: "cantidad",
  precio_unitario: "precio",
  enviada_a: "enviada a",
  motivo_rechazo: "motivo",
  motivo_anulacion: "motivo de anulación",
  pedido_nro: "pedido",
};

function valor(k: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (k === "estado") return estadoInfo(String(v)).etiqueta;
  if (typeof v === "boolean") return v ? "sí" : "no";
  return String(v);
}

/** Qué pasó, en una línea. Solo los campos que importan a una persona. */
function resumen(e: EntradaHistorial): string {
  const d = e.despues ?? {};
  if (e.tabla === "cotizaciones" && e.accion === "alta") return "Creó la cotización";
  if (e.accion === "corregida") return `Corrigió la cotización: la reemplaza ${valor("", d.reemplazada_por)}`;
  if (e.accion === "correccion") return `Revisión que corrige a ${valor("", d.corrige)}`;
  if (e.accion === "duplicada") return `Duplicada de ${valor("", d.duplicada_de)}`;
  if (e.tabla === "cotizacion_renglones") {
    const cod = (d.codigo_nv as string) ?? "";
    if (e.accion === "alta") return `Agregó renglón ${cod} · cant. ${valor("", d.cantidad)} · $ ${valor("", d.precio_unitario)}`;
    if (e.accion === "baja") return "Quitó un renglón";
  }
  const partes = Object.keys(d)
    .filter((k) => NOMBRES[k])
    .map((k) => `${NOMBRES[k]}: ${valor(k, e.antes?.[k])} → ${valor(k, d[k])}`);
  if (e.tabla === "cotizacion_renglones") return partes.length ? `Renglón: ${partes.join(" · ")}` : "";
  if (d.congelado === undefined && d.enviada_en && !partes.length) return "Volvió a enviarla";
  return partes.join(" · ");
}

export function Historial({ entradas }: { entradas: EntradaHistorial[] }) {
  const filas = entradas.map((e) => ({ ...e, texto: resumen(e) })).filter((e) => e.texto);
  return (
    <section className="rounded-md border border-hud-line bg-hud-panel/60 p-4">
      <p className="text-mono-label mb-2 text-xs font-bold text-muted-foreground">Historial de cambios</p>
      {filas.length ? (
        <ul className="space-y-1.5 text-sm">
          {filas.map((e, i) => (
            <li key={i} className="grid gap-x-3 sm:grid-cols-[150px_110px_1fr]">
              <span className="tabular-nums text-muted-foreground">{formatFechaHora(e.fecha)}</span>
              <span className="font-semibold">{e.usuario}</span>
              <span className="text-muted-foreground">{e.texto}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Sin cambios registrados.</p>
      )}
    </section>
  );
}
