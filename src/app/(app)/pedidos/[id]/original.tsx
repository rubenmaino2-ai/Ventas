"use client";

import { useState } from "react";
import { Download, Sparkles, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MensajeChat } from "@/lib/pedidos/chat-whatsapp";
import type { Hoja } from "@/lib/pedidos/archivos";

export type VistaArchivo = {
  id: string;
  nombre: string;
  tipo: "chat" | "texto" | "pdf" | "imagen" | "planilla" | "zip" | "otro";
  de_zip: boolean;
  url: string | null;
  mensajes?: MensajeChat[];
  omitidosAntes?: number;
  texto?: string;
  hojas?: Hoja[];
  heic?: boolean;
  error?: string;
};

function fechaChat(f: string) {
  const [d, h] = f.split(" ");
  const [a, m, dia] = d.split("-");
  return `${dia}/${m}/${a.slice(2)} ${h}`;
}

/** Lo que mandó el cliente, tal cual: chat como burbujas (NV a la derecha), PDF, fotos con zoom, planillas. */
export function Original({
  notas,
  textoPegado,
  archivos,
}: {
  notas: string | null;
  textoPegado: string | null;
  archivos: VistaArchivo[];
}) {
  const pestañas = [
    ...(textoPegado ? [{ id: "pegado", nombre: "Texto pegado" }] : []),
    ...archivos.map((a) => ({ id: a.id, nombre: a.nombre })),
  ];
  const [activa, setActiva] = useState(pestañas[0]?.id ?? "");
  const [zoom, setZoom] = useState(false);
  const archivo = archivos.find((a) => a.id === activa);

  return (
    <div className="min-w-0 space-y-3 xl:sticky xl:top-20 xl:self-start">
      {notas && (
        <div className="rounded-md border border-hud-cyan/30 bg-hud-cyan-soft px-3 py-2 text-sm">
          <p className="mb-0.5 flex items-center gap-1.5 text-xs font-bold text-hud-cyan">
            <Sparkles className="size-3.5" />
            Notas de la lectura (IA)
          </p>
          <p className="whitespace-pre-wrap">{notas}</p>
        </div>
      )}

      <div className="rounded-md border border-hud-line bg-hud-panel/60">
        <div className="flex gap-1 overflow-x-auto border-b border-hud-line p-1.5">
          {pestañas.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiva(t.id);
                setZoom(false);
              }}
              className={cn(
                "max-w-48 shrink-0 truncate rounded px-2.5 py-1 text-xs font-semibold",
                t.id === activa ? "bg-hud-cyan-soft text-hud-cyan" : "text-muted-foreground hover:bg-white/5"
              )}
              title={t.nombre}
            >
              {t.nombre}
            </button>
          ))}
          {!pestañas.length && <span className="px-2 py-1 text-xs text-muted-foreground">Sin archivos.</span>}
        </div>

        <div className="max-h-[75vh] overflow-auto p-3">
          {activa === "pegado" && textoPegado && <pre className="whitespace-pre-wrap font-sans text-sm">{textoPegado}</pre>}

          {archivo && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{archivo.de_zip ? "Venía dentro del .zip" : ""}</span>
                <span className="flex items-center gap-2">
                  {archivo.tipo === "imagen" && !archivo.heic && (
                    <button type="button" onClick={() => setZoom((z) => !z)} className="flex items-center gap-1 hover:text-foreground">
                      {zoom ? <ZoomOut className="size-3.5" /> : <ZoomIn className="size-3.5" />}
                      {zoom ? "Achicar" : "Agrandar"}
                    </button>
                  )}
                  {archivo.url && (
                    <a href={archivo.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-foreground">
                      <Download className="size-3.5" />
                      Abrir
                    </a>
                  )}
                </span>
              </div>

              {archivo.error && <p className="text-sm text-hud-bad">{archivo.error}</p>}

              {archivo.tipo === "chat" && archivo.mensajes && (
                <div className="space-y-1.5">
                  {!!archivo.omitidosAntes && (
                    <p className="text-center text-xs text-muted-foreground">
                      ({archivo.omitidosAntes} mensajes anteriores no se muestran)
                    </p>
                  )}
                  {archivo.mensajes.map((m, i) => (
                    <div key={i} className={cn("flex", m.esNV ? "justify-end" : "justify-start")}>
                      <div
                        className={cn(
                          "max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm",
                          m.esNV ? "bg-hud-cyan/15 text-foreground" : "bg-white/7 text-foreground"
                        )}
                      >
                        <p className="mb-0.5 text-[10px] font-semibold text-muted-foreground">
                          {m.esNV ? "NV" : m.remitente} · {fechaChat(m.fecha)}
                        </p>
                        <p className="whitespace-pre-wrap break-words">{m.texto}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {archivo.tipo === "texto" && <pre className="whitespace-pre-wrap font-sans text-sm">{archivo.texto}</pre>}

              {archivo.tipo === "pdf" && archivo.url && (
                <iframe src={archivo.url} title={archivo.nombre} className="h-[70vh] w-full rounded border border-hud-line bg-white" />
              )}

              {archivo.tipo === "imagen" && archivo.url && !archivo.heic && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={archivo.url}
                  alt={archivo.nombre}
                  onClick={() => setZoom((z) => !z)}
                  className={cn("rounded border border-hud-line", zoom ? "max-w-none cursor-zoom-out" : "w-full cursor-zoom-in")}
                  style={zoom ? { width: "220%" } : undefined}
                />
              )}
              {archivo.tipo === "imagen" && archivo.heic && (
                <p className="text-sm text-muted-foreground">
                  Foto HEIC: el navegador puede no mostrarla. Tocá Abrir para bajarla.
                </p>
              )}

              {archivo.tipo === "planilla" &&
                archivo.hojas?.map((h) => (
                  <div key={h.nombre} className="space-y-1">
                    {archivo.hojas!.length > 1 && <p className="text-xs font-bold text-muted-foreground">Hoja {h.nombre}</p>}
                    <table className="w-full text-xs">
                      <tbody>
                        {h.filas.map((f, i) => (
                          <tr key={i} className="border-t border-hud-line/40">
                            {f.map((c, j) => (
                              <td key={j} className="px-1.5 py-1 align-top">
                                {c}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

              {archivo.tipo === "otro" && (
                <p className="text-sm text-muted-foreground">Este tipo de archivo no se puede mostrar acá. Tocá Abrir.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
