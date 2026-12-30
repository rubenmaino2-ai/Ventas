"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, Download, FileDown, Lock } from "lucide-react";
import { claveDiaActual, formatFechaHora } from "@/lib/fechas";
import { formatFechaISO, sumarDias } from "@/lib/formato";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { bajarArchivoDragon, generarArchivoDragon } from "./actions";

export type FilaDragon = {
  tipo: "pedido" | "cotizacion";
  id: string;
  codigo: string;
  cliente_codigo: string | null;
  cliente: string | null;
  detalle: string | null;
  reparto: "NV" | "PRUEBA" | "50/50";
  fecha_entrega: string | null;
  plazo_entrega_dias?: number | null;
  renglones: number;
  estado_dragon: "listo" | "en_archivo" | "ingresado" | "bloqueado";
  motivo: string | null;
  listo_en: string | null;
  archivo: { id: string | null; nombre: string; en: string; por: string | null } | null;
  dragon: string | null;
  ingresado_en: string | null;
};

export type ArchivoDragon = {
  id_archivo: string;
  base: "NV" | "PRUEBA";
  nombre: string;
  lineas: number;
  creado_en: string;
  creado_por_nombre: string | null;
  codigos: string[];
};

const ESTADOS: Record<FilaDragon["estado_dragon"], { nombre: string; clase: string }> = {
  listo: { nombre: "Listo", clase: "bg-hud-ok/15 text-hud-ok" },
  en_archivo: { nombre: "En archivo", clase: "bg-hud-cyan/15 text-hud-cyan" },
  ingresado: { nombre: "Ingresado en el Dragon", clase: "bg-white/10 text-muted-foreground" },
  bloqueado: { nombre: "Falta algo", clase: "bg-hud-warn/15 text-hud-warn" },
};

const ORDEN: FilaDragon["estado_dragon"][] = ["listo", "en_archivo", "bloqueado", "ingresado"];

const DOS_DIAS = 2 * 24 * 60 * 60 * 1000;

function bajar(nombre: string, contenido: string) {
  const url = URL.createObjectURL(new Blob([contenido], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const enlace = (f: FilaDragon) => (f.tipo === "pedido" ? `/pedidos/${f.id}` : `/cotizaciones/${f.id}`);

/** "En archivo" hace más de 2 días y todavía no aparece en el Dragon. */
function demorado(f: FilaDragon, ahora: number) {
  return f.estado_dragon === "en_archivo" && !!f.archivo && ahora - new Date(f.archivo.en).getTime() > DOS_DIAS;
}

export function ParaDragon({ filas, archivos }: { filas: FilaDragon[]; archivos: ArchivoDragon[] }) {
  const router = useRouter();
  const [pendiente, iniciar] = useTransition();
  const [tildados, setTildados] = useState<Set<string>>(new Set());
  const [confirmando, setConfirmando] = useState(false);
  const [fechas, setFechas] = useState<Record<string, string>>({});
  const [ahora] = useState(() => Date.now());

  const ordenadas = useMemo(
    () => [...filas].sort((a, b) => ORDEN.indexOf(a.estado_dragon) - ORDEN.indexOf(b.estado_dragon)),
    [filas]
  );
  const listos = filas.filter((f) => f.estado_dragon === "listo");
  const demorados = filas.filter((f) => demorado(f, ahora));
  const elegidas = ordenadas.filter((f) => tildados.has(f.id));
  const repetidas = elegidas.filter((f) => f.estado_dragon !== "listo");
  const cotizaciones = elegidas.filter((f) => f.tipo === "cotizacion");
  const hoy = claveDiaActual();

  function tildar(f: FilaDragon, si: boolean) {
    setTildados((t) => {
      const n = new Set(t);
      if (si) n.add(f.id);
      else n.delete(f.id);
      return n;
    });
  }

  function abrir() {
    if (!elegidas.length) return void toast.error("Tildá al menos uno.");
    // Fecha de entrega de cada cotización: la del pedido anterior (si no pasó) o hoy + plazo.
    const iniciales: Record<string, string> = {};
    for (const c of cotizaciones) {
      iniciales[c.id] =
        fechas[c.id] ??
        (c.fecha_entrega && c.fecha_entrega >= hoy ? c.fecha_entrega : sumarDias(hoy, c.plazo_entrega_dias ?? 0));
    }
    setFechas(iniciales);
    setConfirmando(true);
  }

  function generar() {
    const faltaFecha = cotizaciones.find((c) => !/^\d{4}-\d{2}-\d{2}$/.test(fechas[c.id] ?? "") || fechas[c.id] < hoy);
    if (faltaFecha) return void toast.error(`${faltaFecha.codigo}: elegí una fecha de entrega desde hoy.`);
    iniciar(async () => {
      const r = await generarArchivoDragon({
        pedidos: elegidas.filter((f) => f.tipo === "pedido").map((f) => f.id),
        cotizaciones: cotizaciones.map((c) => ({ id: c.id, fecha: fechas[c.id] })),
      });
      if (!r.ok) {
        toast.error(r.error, { duration: 15000 });
        return;
      }
      for (const a of r.datos.archivos) bajar(a.nombre, a.contenido);
      const nombres = r.datos.archivos.map((a) => a.nombre).join(" y ");
      toast.success(
        r.datos.archivos.length > 1
          ? `Se bajaron ${nombres}. Importá cada uno en su base del Dragon (NV y PRUEBA).`
          : `Se bajó ${nombres}. Importalo en la base ${r.datos.archivos[0].base} del Dragon (diseño 00PEDIDO).`,
        { duration: 10000 }
      );
      for (const aviso of r.datos.avisos) toast.warning(aviso, { duration: 10000 });
      setTildados(new Set());
      setConfirmando(false);
      router.refresh();
    });
  }

  function rebajar(a: ArchivoDragon) {
    iniciar(async () => {
      const r = await bajarArchivoDragon(a.id_archivo);
      if (!r.ok) return void toast.error(r.error);
      bajar(r.datos.nombre, r.datos.contenido);
      toast.success(`Se bajó otra vez ${r.datos.nombre}. Ojo: si ya lo importaste, importarlo de nuevo duplica los pedidos.`);
    });
  }

  return (
    <div className="space-y-5">
      {demorados.length > 0 && (
        <div className="flex items-start gap-2 rounded-md border border-hud-warn/40 bg-hud-warn/10 p-3 text-sm text-hud-warn">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <p>
            {demorados.length === 1 ? "Hay uno" : `Hay ${demorados.length}`} en un archivo hace más de 2 días que todavía no
            aparece en el Dragon: {demorados.map((d) => d.codigo).join(", ")}. Fijate si se importó (el Dragon exporta los
            pedidos a las 6 de la mañana) antes de volver a bajarlo.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          onClick={() => setTildados(new Set(listos.map((f) => f.id)))}
          disabled={!listos.length || pendiente}
        >
          Tildar todos los listos ({listos.length})
        </Button>
        {tildados.size > 0 && (
          <Button variant="ghost" onClick={() => setTildados(new Set())} disabled={pendiente}>
            Destildar
          </Button>
        )}
        <Button onClick={abrir} disabled={!tildados.size || pendiente} className="bg-hud-blue text-white hover:bg-hud-blue/90">
          <FileDown className="size-4" /> Generar archivo para el Dragon{tildados.size ? ` (${tildados.size})` : ""}
        </Button>
      </div>

      <div className="max-h-[60vh] overflow-auto rounded-md border border-hud-line">
        <table className="w-full min-w-[960px] text-sm">
          <thead className="sticky top-0 z-10 bg-hud-panel-alt">
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="w-8 px-3 py-2" />
              <th className="px-3 py-2">Número</th>
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2">Detalle</th>
              <th className="px-3 py-2">Base</th>
              <th className="px-3 py-2 text-right">Renglones</th>
              <th className="px-3 py-2">Entrega</th>
              <th className="px-3 py-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {ordenadas.map((f) => {
              const tildable = f.estado_dragon === "listo" || f.estado_dragon === "en_archivo";
              const tarde = demorado(f, ahora);
              return (
                <tr key={f.id} className="border-t border-hud-line/60 hover:bg-white/5">
                  <td className="px-3 py-1.5">
                    {tildable ? (
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--hud-cyan)]"
                        checked={tildados.has(f.id)}
                        onChange={(e) => tildar(f, e.target.checked)}
                        aria-label={`Tildar ${f.codigo}`}
                      />
                    ) : f.estado_dragon === "bloqueado" ? (
                      <Lock className="size-3.5 text-hud-warn" />
                    ) : null}
                  </td>
                  <td className="px-3 py-1.5">
                    <Link href={enlace(f)} className="font-mono font-bold text-hud-cyan hover:underline">
                      {f.codigo}
                    </Link>
                    <span className="block text-[10px] text-muted-foreground">
                      {f.tipo === "pedido" ? "Pedido recibido" : "Cotización"}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">
                    <span className="font-mono text-xs text-muted-foreground">{f.cliente_codigo}</span> {f.cliente ?? "—"}
                  </td>
                  <td className="px-3 py-1.5 text-xs text-muted-foreground">{f.detalle ?? "—"}</td>
                  <td className="px-3 py-1.5 font-mono text-xs">{f.reparto}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{f.renglones}</td>
                  <td className="px-3 py-1.5 text-xs tabular-nums">
                    {f.fecha_entrega
                      ? formatFechaISO(f.fecha_entrega)
                      : f.tipo === "cotizacion"
                        ? `se elige (${f.plazo_entrega_dias ?? 0} días)`
                        : "—"}
                  </td>
                  <td className="px-3 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${ESTADOS[f.estado_dragon].clase}`}>
                      {ESTADOS[f.estado_dragon].nombre}
                    </span>
                    {f.motivo && <span className="block max-w-[260px] text-xs text-hud-warn">{f.motivo}</span>}
                    {f.archivo && f.estado_dragon !== "listo" && (
                      <span className={`block text-xs ${tarde ? "text-hud-warn" : "text-muted-foreground"}`}>
                        {f.archivo.nombre} · {formatFechaHora(f.archivo.en)}
                        {f.archivo.por ? ` · ${f.archivo.por}` : ""}
                      </span>
                    )}
                    {f.estado_dragon === "ingresado" && f.dragon && (
                      <span className="block text-xs text-muted-foreground">
                        Pedido {f.dragon.replace(/PED\s+X\s+/, "")}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {ordenadas.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                  No hay nada para pasar al Dragon. Acá aparecen los pedidos recibidos al marcarlos Controlado y las
                  cotizaciones al aprobarlas.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <section className="space-y-2">
        <h2 className="text-mono-label text-[12px] font-bold text-muted-foreground">Archivos generados</h2>
        <div className="max-h-[40vh] overflow-auto rounded-md border border-hud-line">
          <table className="w-full min-w-[800px] text-sm">
            <thead className="sticky top-0 z-10 bg-hud-panel-alt">
              <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2">Quién</th>
                <th className="px-3 py-2">Archivo</th>
                <th className="px-3 py-2 text-right">Líneas</th>
                <th className="px-3 py-2">Lleva</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {archivos.map((a) => (
                <tr key={a.id_archivo} className="border-t border-hud-line/60 hover:bg-white/5">
                  <td className="px-3 py-1.5 text-xs tabular-nums">{formatFechaHora(a.creado_en)}</td>
                  <td className="px-3 py-1.5 text-xs">{a.creado_por_nombre ?? "—"}</td>
                  <td className="px-3 py-1.5 font-mono text-xs">{a.nombre}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{a.lineas}</td>
                  <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">{a.codigos.join(", ")}</td>
                  <td className="px-3 py-1.5 text-right">
                    <Button size="sm" variant="ghost" onClick={() => rebajar(a)} disabled={pendiente}>
                      <Download className="size-3.5" /> Bajar
                    </Button>
                  </td>
                </tr>
              ))}
              {archivos.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    Todavía no se generó ningún archivo desde acá.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={confirmando} onOpenChange={(o) => !o && !pendiente && setConfirmando(false)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Archivo para el Dragon</DialogTitle>
            <DialogDescription>
              Va {elegidas.length === 1 ? "1 pedido" : `${elegidas.length} pedidos`} en un solo archivo por base. Cada uno
              entra al Dragon como un pedido aparte.
            </DialogDescription>
          </DialogHeader>

          {repetidas.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              <p>
                {repetidas.map((r) => r.codigo).join(", ")} {repetidas.length === 1 ? "ya salió" : "ya salieron"} en un
                archivo. Si ya {repetidas.length === 1 ? "se importó" : "se importaron"} en el Dragon, volver a importar
                duplica el pedido. Seguí solo si estás seguro de que no entró.
              </p>
            </div>
          )}

          <ul className="max-h-[40vh] space-y-2 overflow-auto text-sm">
            {elegidas.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-hud-line/60 px-2 py-1.5">
                <span>
                  <span className="font-mono font-bold">{f.codigo}</span>{" "}
                  <span className="text-muted-foreground">
                    {f.cliente} · {f.reparto}
                  </span>
                </span>
                {f.tipo === "cotizacion" ? (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    Entrega
                    <Input
                      type="date"
                      className="h-8 w-[150px]"
                      min={hoy}
                      value={fechas[f.id] ?? ""}
                      onChange={(e) => setFechas((x) => ({ ...x, [f.id]: e.target.value }))}
                    />
                  </label>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Entrega {f.fecha_entrega ? formatFechaISO(f.fecha_entrega) : "—"}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {cotizaciones.length > 0 && (
            <p className="text-xs text-muted-foreground">
              La fecha de entrega de cada cotización es hoy + su plazo; cambiala si hace falta. Con esa fecha se arman los
              montajes.
            </p>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmando(false)} disabled={pendiente}>
              Cancelar
            </Button>
            <Button
              onClick={generar}
              disabled={pendiente}
              className={repetidas.length ? "bg-destructive text-white hover:bg-destructive/90" : "bg-hud-blue text-white hover:bg-hud-blue/90"}
            >
              <FileDown className="size-4" />
              {pendiente ? "Generando…" : repetidas.length ? "Sí, generar igual" : "Generar y bajar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
