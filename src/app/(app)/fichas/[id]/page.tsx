import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleAlert, TriangleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatFechaHora } from "@/lib/fechas";
import { formatNumero } from "@/lib/formato";
import { terminalTexto } from "@/lib/cotizaciones";
import { TERMINALES } from "@/lib/ficha/terminales";
import { dibujoDeFicha, leerFicha, pieDe, type EnvioFicha } from "@/lib/fichas";
import { FichaSvg } from "@/components/ficha/ficha-svg";
import { leerConfiguracion } from "../../cotizaciones/datos";
import { AccionesFicha } from "./acciones";

/** Una ficha guardada: dibujo (de la copia guardada), envíos y cotización. */
export default async function FichaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { f } = await leerFicha(supabase, id);
  if (!f) notFound();

  const [{ config }, { data: enviosData }, { data: cot }, { data: usuarios }] = await Promise.all([
    leerConfiguracion(supabase),
    supabase
      .schema("ventas")
      .from("ficha_envios")
      .select("id_envio, canal, destino, fecha, id_usuario")
      .eq("id_ficha", id)
      .order("fecha", { ascending: false }),
    f.id_cotizacion
      ? supabase.schema("ventas").from("cotizaciones").select("codigo").eq("id_cotizacion", f.id_cotizacion).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("usuarios").select("id_usuario, nombre"),
  ]);
  const envios = (enviosData ?? []) as EnvioFicha[];
  const nombres = new Map(((usuarios ?? []) as { id_usuario: string; nombre: string }[]).map((u) => [u.id_usuario, u.nombre]));
  const { datos, motivo } = dibujoDeFicha(f);
  const d = f.datos;
  const terminal = (k: string | null | undefined, desc: string | null | undefined) =>
    k ? `${terminalTexto(k, desc ?? null)}${TERMINALES[k] ? ` (en la ficha: ${TERMINALES[k].n})` : ""}` : "—";

  return (
    <div className="space-y-5">
      <div>
        <Link href="/fichas" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Fichas
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-2xl font-bold">{f.codigo}</h1>
          <span className="text-lg font-semibold text-hud-cyan">
            {f.a_desarrollar ? `A desarrollar${f.codigo_base ? ` · basado en ${f.codigo_base}` : ""}` : f.codigo_nv}
          </span>
          {f.es_prueba && <span className="rounded bg-hud-warn/15 px-2 py-0.5 text-xs font-bold text-hud-warn">PRUEBA</span>}
        </div>
        <p className="text-sm text-muted-foreground">
          {f.id_cliente ? (
            <Link href={`/clientes/${f.id_cliente}`} className="hover:underline">
              <span className="font-mono">{f.cliente_codigo}</span> {f.cliente_nombre}
            </Link>
          ) : (
            (f.cliente_nombre || "Sin cliente")
          )}
          {f.contacto ? ` · ${f.contacto}` : ""}
          {f.contacto_telefono ? ` · ${f.contacto_telefono}` : ""}
          {f.contacto_email ? ` · ${f.contacto_email}` : ""}
          {` · Preparó ${f.usuario_nombre} el ${formatFechaHora(f.creado_en)}`}
        </p>
      </div>

      <AccionesFicha
        id={f.id_ficha}
        codigo={f.codigo}
        enviada={envios.length > 0}
        esPrueba={f.es_prueba}
        cotizacion={f.id_cotizacion && cot ? { id: f.id_cotizacion, codigo: (cot as { codigo: string }).codigo } : null}
        cliente={{
          id_cliente: f.id_cliente,
          cliente_codigo: f.cliente_codigo,
          cliente_nombre: f.cliente_nombre ?? "",
          contacto: f.contacto ?? "",
          contacto_telefono: f.contacto_telefono ?? "",
          contacto_email: f.contacto_email ?? "",
        }}
      />

      {motivo && (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {motivo}
        </p>
      )}
      {f.avisos?.map((t) => (
        <p key={t} className="flex items-start gap-2 text-sm text-hud-warn">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {t}
        </p>
      ))}
      {datos && <FichaSvg datos={datos} pie={pieDe(config)} />}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-md border border-hud-line bg-hud-panel p-3 text-sm">
          <p className="text-mono-label mb-1 text-xs font-bold text-muted-foreground">Datos guardados</p>
          <p>
            Largo {formatNumero(d.largo)} mm · Carrera {formatNumero(d.carrera)} mm · Cárter {formatNumero(d.carter)} mm · Fuerza{" "}
            {formatNumero(d.fuerza)} N
          </p>
          <p>
            Ø cuerpo {formatNumero(d.dCuerpo)} · Ø vástago {formatNumero(d.dVastago)}
          </p>
          <p>Terminal cárter: {terminal(d.tc, d.tcDesc)}</p>
          <p>Terminal vástago: {terminal(d.tv, d.tvDesc)}</p>
          {!f.a_desarrollar && <p className="text-muted-foreground">Descripción en la ficha: {f.mostrar_descripcion ? "sí" : "no"}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            Es una copia del momento en que se guardó: si después cambia el catálogo, esta ficha no cambia.
          </p>
        </div>
        <div className="rounded-md border border-hud-line bg-hud-panel p-3 text-sm">
          <p className="text-mono-label mb-2 text-xs font-bold text-muted-foreground">Envíos</p>
          {envios.length ? (
            <ul className="space-y-1">
              {envios.map((x) => (
                <li key={x.id_envio}>
                  {formatFechaHora(x.fecha)} · {x.canal === "mail" ? "Mail" : "WhatsApp"}
                  {x.destino ? ` a ${x.destino}` : ""}
                  {x.id_usuario ? ` · ${nombres.get(x.id_usuario) ?? ""}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Todavía no se envió. Mientras no se envíe, se puede editar.</p>
          )}
        </div>
      </div>
    </div>
  );
}
