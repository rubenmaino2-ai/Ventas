"use client";

import { useState } from "react";
import { ChevronRight, ExternalLink, Mail, Paperclip, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatFechaISO } from "@/lib/formato";
import { claveDiaAR } from "@/lib/fechas";
import type { VistaOriginal } from "@/lib/pedidos/original";
import type { MensajeChat } from "@/lib/pedidos/whatsapp-chat";

/** El original que mandó el cliente, una pestaña por archivo. */
export function OriginalVista({ vistas }: { vistas: VistaOriginal[] }) {
  const [actual, setActual] = useState(0);
  const v = vistas[actual];
  if (!v) return <p className="p-4 text-sm text-muted-foreground">No hay archivos ni texto.</p>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {vistas.length > 1 && (
        <div className="flex flex-wrap gap-1 border-b border-hud-line p-2">
          {vistas.map((x, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setActual(i)}
              className={cn(
                "max-w-[200px] truncate rounded px-2 py-1 text-xs",
                i === actual ? "bg-hud-cyan-soft text-hud-cyan" : "text-muted-foreground hover:bg-white/5"
              )}
              title={x.titulo}
            >
              {x.titulo}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 border-b border-hud-line px-3 py-1.5 text-xs text-muted-foreground">
        <span className="truncate">{v.titulo}</span>
        {v.url && (
          <a href={v.url} target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-1 hover:text-foreground">
            Abrir original <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <Contenido v={v} />
      </div>
    </div>
  );
}

function Contenido({ v }: { v: VistaOriginal }) {
  const [zoom, setZoom] = useState(1);
  switch (v.tipo) {
    case "mail":
      return <MailVista v={v} />;
    case "chat":
      return <Burbujas mensajes={v.mensajes} />;
    case "texto":
      return <pre className="whitespace-pre-wrap p-3 font-sans text-sm">{v.texto}</pre>;
    case "pdf":
      return v.url ? (
        <iframe src={v.url} title={v.titulo} className="h-[75vh] w-full bg-white" />
      ) : (
        <p className="p-4 text-sm text-muted-foreground">No se pudo abrir el PDF.</p>
      );
    case "imagen":
      return v.url ? (
        <div className="relative">
          <div className="sticky top-0 z-10 flex justify-end gap-1 p-2">
            <button type="button" className="rounded bg-black/60 p-1.5" onClick={() => setZoom((z) => Math.max(1, z - 0.5))} aria-label="Alejar">
              <ZoomOut className="size-4" />
            </button>
            <button type="button" className="rounded bg-black/60 p-1.5" onClick={() => setZoom((z) => Math.min(4, z + 0.5))} aria-label="Acercar">
              <ZoomIn className="size-4" />
            </button>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- link firmado de Storage, cambia cada vez */}
          <img src={v.url} alt={v.titulo} style={{ width: `${zoom * 100}%`, maxWidth: "none" }} className="-mt-11" />
        </div>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">No se pudo abrir la imagen.</p>
      );
    case "planilla":
      return (
        <div className="space-y-4 p-2">
          {v.hojas.map((h) => (
            <div key={h.nombre}>
              {v.hojas.length > 1 && <p className="mb-1 text-xs font-bold text-muted-foreground">{h.nombre}</p>}
              <table className="text-xs">
                <tbody>
                  {h.filas.map((f, i) => (
                    <tr key={i} className={cn("border-b border-hud-line/40", i === 0 && "font-bold")}>
                      <td className="px-1 text-right text-muted-foreground">{i + 1}</td>
                      {f.map((c, j) => (
                        <td key={j} className="whitespace-nowrap px-2 py-0.5">
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      );
    default:
      return <p className="p-4 text-sm text-muted-foreground">Este archivo no se puede mostrar acá. Usá “Abrir original”.</p>;
  }
}

function Burbujas({ mensajes }: { mensajes: MensajeChat[] }) {
  return (
    <div className="space-y-1.5 bg-[#0b141a] p-3">
      {mensajes.map((m, i) => {
        const anterior = mensajes.slice(0, i).findLast((x) => x.fecha)?.fecha ?? null;
        const dia = m.fecha && m.fecha !== anterior ? m.fecha : null;
        return (
          <div key={i}>
            {dia && (
              <p className="my-2 text-center">
                <span className="rounded bg-white/10 px-2 py-0.5 text-[11px] text-muted-foreground">{formatFechaISO(dia)}</span>
              </p>
            )}
            <div className={cn("flex", m.deNV ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm shadow",
                  m.deNV ? "bg-[#005c4b] text-white" : "bg-[#202c33] text-white",
                  m.omitido && "ring-1 ring-amber-400"
                )}
              >
                {!m.deNV && m.remitente && <p className="text-[11px] font-bold text-hud-cyan">{m.remitente}</p>}
                <p className="whitespace-pre-wrap break-words">{m.texto}</p>
                {m.hora && <p className="text-right text-[10px] text-white/50">{m.hora}</p>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Mail: encabezado, lo nuevo, el hilo citado plegado y los adjuntos (cada uno en su pestaña). */
function MailVista({ v }: { v: Extract<VistaOriginal, { tipo: "mail" }> }) {
  const lineasCitado = v.citado ? v.citado.split("\n").length : 0;
  return (
    <div className="space-y-3 p-3 text-sm">
      <div className="space-y-0.5 rounded-md border border-hud-line bg-white/5 p-2 text-xs">
        <p className="flex items-center gap-1.5 font-semibold text-foreground">
          <Mail className="size-3.5 text-hud-cyan" /> {v.asunto || "(sin asunto)"}
        </p>
        <p>
          <span className="text-muted-foreground">De:</span> {v.de}
        </p>
        {v.para && (
          <p className="truncate" title={v.para}>
            <span className="text-muted-foreground">Para:</span> {v.para}
          </p>
        )}
        {v.fecha && (
          <p>
            <span className="text-muted-foreground">Fecha:</span> {formatFechaISO(claveDiaAR(v.fecha))}{" "}
            {new Date(v.fecha).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Argentina/Buenos_Aires" })}
          </p>
        )}
        {v.reenviado && <p className="text-hud-warn">{v.reenviado}</p>}
        {v.adjuntos.length > 0 && (
          <p className="flex flex-wrap items-center gap-1 pt-1">
            <Paperclip className="size-3.5 text-muted-foreground" />
            {v.adjuntos.map((a, i) => (
              <span key={i} className="rounded bg-white/10 px-1.5">
                {a}
              </span>
            ))}
          </p>
        )}
      </div>
      {v.nuevo ? (
        <pre className="whitespace-pre-wrap font-sans">{v.nuevo}</pre>
      ) : (
        !v.citado && <p className="text-muted-foreground">(El mail no tiene texto.)</p>
      )}
      {v.citado && (
        <details className="group rounded-md border border-hud-line" open={!v.nuevo}>
          <summary className="flex cursor-pointer list-none items-center gap-1 px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
            Mail citado o reenviado ({lineasCitado} línea{lineasCitado === 1 ? "" : "s"})
          </summary>
          <pre className="whitespace-pre-wrap border-t border-hud-line p-2 font-sans text-xs text-muted-foreground">{v.citado}</pre>
        </details>
      )}
    </div>
  );
}
