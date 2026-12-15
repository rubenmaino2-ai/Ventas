import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatFechaHora } from "@/lib/fechas";
import { n0 } from "@/lib/resortes/motor";
import { dibujo } from "@/lib/resortes/dibujo";
import { instructivo } from "@/lib/resortes/textos";
import { avisos, encabezado, medidas } from "@/lib/resortes/calculo";
import { contactoDe, leerAsistencia, paraQuien, type EnvioAsistencia } from "@/lib/asistencias";
import { DibujoSvg } from "@/components/resortes/dibujo-svg";
import { HojaInstructivo, Texto } from "@/components/resortes/hojas";
import { leerConfiguracion } from "../../cotizaciones/datos";
import { AccionesAsistencia } from "./acciones";

/** Una asistencia guardada: resultado, instructivo, envíos y cotización. */
export default async function AsistenciaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { a } = await leerAsistencia(supabase, id);
  if (!a) notFound();

  const [{ config }, { data: enviosData }, { data: cot }, { data: usuarios }] = await Promise.all([
    leerConfiguracion(supabase),
    supabase
      .schema("ventas")
      .from("asistencia_envios")
      .select("id_envio, canal, destino, fecha, id_usuario")
      .eq("id_asistencia", id)
      .order("fecha", { ascending: false }),
    a.id_cotizacion
      ? supabase.schema("ventas").from("cotizaciones").select("codigo, estado").eq("id_cotizacion", a.id_cotizacion).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("usuarios").select("id_usuario, nombre"),
  ]);
  const envios = (enviosData ?? []) as EnvioAsistencia[];
  const nombres = new Map(((usuarios ?? []) as { id_usuario: string; nombre: string }[]).map((u) => [u.id_usuario, u.nombre]));
  const q = { ...a.datos, acostado: a.opcion.acostado };
  const S = a.opcion;
  const e = encabezado(S);
  const ins = instructivo(q, S, paraQuien(a), contactoDe(config));
  const dib = dibujo(a.datos, S, { ang: a.datos.a1, cotas: true, arco: true, peso: true, w: 640, h: 430 });
  // Lo guardado (si no estuviera, se vuelve a armar igual).
  const meds = (a.resultado?.medidas as [string, string, string][] | undefined) ?? medidas(a.datos, S);
  const avs = (a.resultado?.avisos as string[] | undefined) ?? avisos(a.datos, S);

  return (
    <div className="space-y-5">
      <div>
        <Link href="/asistente" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Asistente
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-2xl font-bold">{a.codigo}</h1>
          {a.es_prueba && <span className="rounded bg-hud-warn/15 px-2 py-0.5 text-xs font-bold text-hud-warn">PRUEBA</span>}
        </div>
        <p className="text-sm text-muted-foreground">
          {a.id_cliente ? (
            <Link href={`/clientes/${a.id_cliente}`} className="hover:underline">
              <span className="font-mono">{a.cliente_codigo}</span> {a.cliente_nombre}
            </Link>
          ) : (
            (a.cliente_nombre ?? "Sin cliente")
          )}
          {a.contacto ? ` · ${a.contacto}` : ""}
          {a.contacto_telefono ? ` · ${a.contacto_telefono}` : ""}
          {a.contacto_email ? ` · ${a.contacto_email}` : ""}
          {` · Preparó ${a.usuario_nombre} el ${formatFechaHora(a.creado_en)}`}
        </p>
      </div>

      <AccionesAsistencia
        id={a.id_asistencia}
        codigo={a.codigo}
        enviada={envios.length > 0}
        esPrueba={a.es_prueba}
        contactoEmail={a.contacto_email}
        cotizacion={a.id_cotizacion && cot ? { id: a.id_cotizacion, codigo: (cot as { codigo: string }).codigo } : null}
        cliente={{
          id_cliente: a.id_cliente,
          cliente_codigo: a.cliente_codigo,
          cliente_nombre: a.cliente_nombre ?? "",
          contacto: a.contacto ?? "",
          contacto_telefono: a.contacto_telefono ?? "",
          contacto_email: a.contacto_email ?? "",
        }}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="space-y-4">
          <div>
            <span className="text-muted-foreground">{e.sub}</span>
            <b className="block text-4xl font-extrabold leading-none text-hud-cyan">{e.cod}</b>
            <span className="text-muted-foreground">{e.desc}</span>
          </div>
          <div className="rounded-md border border-hud-line bg-hud-panel p-2">
            <DibujoSvg dibujo={dib} />
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
            {meds.map(([t, v, d]) => (
              <div key={t} className="border-t-[3px] border-hud-cyan pt-1.5 text-sm text-muted-foreground">
                {t}
                <b className="block text-2xl font-bold text-foreground">{v}</b>
                {d}
              </div>
            ))}
          </div>
          <ul className="list-disc space-y-1.5 rounded-md border border-hud-warn/40 bg-hud-warn/10 py-3 pr-4 pl-8 text-sm">
            {avs.map((t, i) => (
              <li key={i}>
                <Texto t={t} />
              </li>
            ))}
          </ul>
          <div className="rounded-md border border-hud-line bg-hud-panel p-3 text-sm">
            <p className="text-mono-label mb-1 text-xs font-bold text-muted-foreground">Datos de la tapa</p>
            <p>
              Largo {n0(a.datos.largo / 10)} cm · {n0(a.datos.peso, 1)} kg
              {a.datos.tipo !== "porton" ? ` · profundidad ${n0(a.datos.prof / 10)} cm` : ""} · abre de {n0(a.datos.a0)}° a{" "}
              {n0(a.datos.a1)}°{a.datos.tmin ? ` · hasta ${a.datos.tmin} °C` : ""}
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
        </section>
        <section>
          <HojaInstructivo ins={ins} />
        </section>
      </div>
    </div>
  );
}
