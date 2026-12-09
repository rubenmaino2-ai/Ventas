"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleAlert, ExternalLink, FlaskConical, KeyRound, Link2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { URL_PRODUCCION } from "@/lib/apps";
import { formatFechaHora } from "@/lib/fechas";
import { asignarCodigoRenglon, solicitarAltaCodigo } from "../actions";
import { Buscador } from "../buscador";

export type AltaRenglon = {
  id_renglon: string;
  orden: number;
  descripcion: string;
  codigo_nv: string | null;
  codigo_asignado_origen: "muestra" | "manual" | null;
  codigo_asignado_en: string | null;
  id_muestra: string | null;
  muestra_codigo: string | null;
  muestra_estado: string | null;
  muestra_etapa: number | null;
  responsable: string | null;
  alta_solicitada_en: string | null;
  dias: number | null;
};

type Firmante = { id_usuario: string; nombre: string; tiene_pin: boolean };
type ProductoBusqueda = { id_producto: string; codigo_nv: string; descripcion: string; en_desarrollo: string | null };

const ETAPA: Record<number, string> = {
  1: "Recepción",
  2: "Análisis técnico, fórmula y catálogo",
  3: "Alta en el Dragonfish y precios",
};

/**
 * Renglones a desarrollar de una cotización aprobada: pedir el alta del
 * código (muestra en Producción, firmada) o asignarlo a mano del catálogo.
 */
export function AltasCotizacion({
  idCotizacion,
  renglones,
  editable,
}: {
  idCotizacion: string;
  renglones: AltaRenglon[];
  editable: boolean;
}) {
  const faltan = renglones.filter((r) => !r.codigo_nv);
  return (
    <section className="space-y-3 rounded-md border border-hud-warn/40 bg-hud-panel p-4">
      <p className="flex items-center gap-2 text-mono-label text-xs font-bold text-hud-warn">
        <FlaskConical className="size-4" /> Productos a desarrollar
        <span className="font-normal normal-case tracking-normal text-muted-foreground">
          {faltan.length
            ? `· faltan ${faltan.length} código${faltan.length === 1 ? "" : "s"}: el pedido para el Dragon queda bloqueado hasta tenerlos`
            : "· todos tienen código"}
        </span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="text-mono-label text-left text-[11px] text-muted-foreground">
              <th className="w-10 py-1">#</th>
              <th className="py-1">Descripción</th>
              <th className="w-[38%] py-1">Código / alta</th>
            </tr>
          </thead>
          <tbody>
            {renglones.map((r) => (
              <tr key={r.id_renglon} className="border-t border-hud-line/60 align-top">
                <td className="py-2 text-muted-foreground">{r.orden}</td>
                <td className="py-2 pr-3">{r.descripcion}</td>
                <td className="py-2">
                  <EstadoAlta r={r} idCotizacion={idCotizacion} editable={editable} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function EstadoAlta({ r, idCotizacion, editable }: { r: AltaRenglon; idCotizacion: string; editable: boolean }) {
  const linkMuestra = r.id_muestra ? (
    <a
      href={`${URL_PRODUCCION}/muestras/${r.id_muestra}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-mono text-hud-cyan hover:underline"
    >
      {r.muestra_codigo} <ExternalLink className="size-3" />
    </a>
  ) : null;

  if (r.codigo_nv) {
    return (
      <p>
        <span className="font-mono font-semibold text-hud-ok">{r.codigo_nv}</span>{" "}
        <span className="text-xs text-muted-foreground">
          {r.codigo_asignado_origen === "muestra" ? "de la muestra " : "asignado a mano "}
          {r.codigo_asignado_en ? formatFechaHora(r.codigo_asignado_en) : ""}
        </span>
        {linkMuestra && <span className="ml-2 text-xs">{linkMuestra}</span>}
      </p>
    );
  }

  const enCurso = r.muestra_estado === "en_curso";
  return (
    <div className="space-y-1.5">
      {r.id_muestra && (
        <p className="text-xs">
          {linkMuestra}{" "}
          {enCurso ? (
            <span className={r.dias !== null && r.dias > 5 ? "text-hud-bad" : "text-muted-foreground"}>
              · etapa {r.muestra_etapa} {r.muestra_etapa ? `(${ETAPA[r.muestra_etapa]})` : ""}
              {r.responsable ? ` · ${r.responsable}` : ""} · pedida hace {r.dias ?? 0} día{r.dias === 1 ? "" : "s"}
            </span>
          ) : (
            <span className="text-hud-bad">
              · {r.muestra_estado === "no_viable" ? "no viable" : r.muestra_estado === "anulada" ? "anulada" : r.muestra_estado}
              : asigná un código o pedí el alta de nuevo
            </span>
          )}
        </p>
      )}
      {!r.id_muestra && (
        <p className="flex items-center gap-1 text-xs text-hud-warn">
          <CircleAlert className="size-3" /> Sin código
          {r.dias !== null ? ` · aprobada hace ${r.dias} día${r.dias === 1 ? "" : "s"}` : ""}
        </p>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2">
          {!enCurso && <SolicitarAlta r={r} idCotizacion={idCotizacion} />}
          <AsignarCodigo r={r} idCotizacion={idCotizacion} />
        </div>
      )}
    </div>
  );
}

function SolicitarAlta({ r, idCotizacion }: { r: AltaRenglon; idCotizacion: string }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [abierto, setAbierto] = useState(false);
  const [firmantes, setFirmantes] = useState<Firmante[]>([]);
  const [usuario, setUsuario] = useState("");
  const [pin, setPin] = useState("");
  const [aplicacion, setAplicacion] = useState("");
  const [pendiente, iniciar] = useTransition();

  async function abrir() {
    setAbierto(true);
    setPin("");
    const { data, error } = await supabase.schema("ventas").rpc("firmantes");
    if (error) return void toast.error(error.message);
    setFirmantes((data ?? []) as Firmante[]);
  }

  function confirmar() {
    if (!aplicacion.trim()) return void toast.error("Contá para qué lo usa el cliente (aplicación).");
    if (!usuario) return void toast.error("Elegí quién firma.");
    iniciar(async () => {
      const res = await solicitarAltaCodigo(idCotizacion, r.id_renglon, aplicacion, usuario, pin);
      if (!res.ok) {
        setPin("");
        return void toast.error(res.error);
      }
      toast.success(res.mensaje ?? "Listo.");
      setAbierto(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button size="sm" onClick={abrir}>
        <FlaskConical className="size-4" /> Solicitar alta de código
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Solicitar alta de código · renglón {r.orden}</DialogTitle>
            <DialogDescription>
              Se crea una muestra en Producción (recepción cerrada) con el cliente, la cotización y las características
              del renglón. Cuando se cierre la etapa 3, el renglón toma el código solo.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p className="rounded-md border border-hud-line bg-black/20 p-2 text-sm">{r.descripcion}</p>
            <div className="space-y-1">
              <Label htmlFor="aplicacion">Aplicación (para qué lo usa el cliente)</Label>
              <Input id="aplicacion" value={aplicacion} onChange={(e) => setAplicacion(e.target.value)} />
            </div>
            <div className="grid grid-cols-[1fr_120px] gap-3">
              <div className="space-y-1">
                <Label htmlFor="firmante">Firma</Label>
                <select
                  id="firmante"
                  value={usuario}
                  onChange={(e) => setUsuario(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-input/30 px-2 text-sm"
                >
                  <option value="">Elegí quién firma…</option>
                  {firmantes.map((f) => (
                    <option key={f.id_usuario} value={f.id_usuario} disabled={!f.tiene_pin}>
                      {f.nombre}
                      {f.tiene_pin ? "" : " (sin PIN)"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="pin">PIN</Label>
                <Input
                  id="pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  autoComplete="off"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => e.key === "Enter" && confirmar()}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Firman los usuarios con acceso a Producción, con su PIN de 4 números.
            </p>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAbierto(false)}>
              Cancelar
            </Button>
            <Button onClick={confirmar} disabled={pendiente || pin.length !== 4}>
              <KeyRound className="size-4" /> {pendiente ? "Creando…" : "Firmar y crear la muestra"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AsignarCodigo({ r, idCotizacion }: { r: AltaRenglon; idCotizacion: string }) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [abierto, setAbierto] = useState(false);
  const [pendiente, iniciar] = useTransition();

  const buscar = async (texto: string) => {
    const { data, error } = await supabase.schema("ventas").rpc("buscar_productos", { p_texto: texto, p_limite: 15 });
    if (error) toast.error(error.message);
    return (data ?? []) as ProductoBusqueda[];
  };

  function elegir(p: ProductoBusqueda) {
    if (p.en_desarrollo) return void toast.error(`${p.codigo_nv}: ${p.en_desarrollo}. Todavía no se puede usar.`);
    if (!window.confirm(`¿Asignar el código ${p.codigo_nv} al renglón ${r.orden}?`)) return;
    iniciar(async () => {
      const res = await asignarCodigoRenglon(idCotizacion, r.id_renglon, p.id_producto);
      if (!res.ok) return void toast.error(res.error);
      toast.success(res.mensaje ?? "Listo.");
      setAbierto(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setAbierto(true)} disabled={pendiente}>
        <Link2 className="size-4" /> Asignar código
      </Button>
      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Asignar código · renglón {r.orden}</DialogTitle>
            <DialogDescription>
              Elegí el código del catálogo que corresponde a este producto. Se usa en el pedido para el Dragon.
            </DialogDescription>
          </DialogHeader>
          <p className="rounded-md border border-hud-line bg-black/20 p-2 text-sm">{r.descripcion}</p>
          <Buscador<ProductoBusqueda>
            placeholder="Código NV o descripción…"
            buscar={buscar}
            clave={(p) => p.id_producto}
            autoFocus
            render={(p) => (
              <span>
                <span className="font-mono font-semibold text-hud-cyan">{p.codigo_nv}</span> {p.descripcion}
                {p.en_desarrollo && <span className="ml-2 text-xs text-hud-warn">{p.en_desarrollo}</span>}
              </span>
            )}
            onElegir={elegir}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
