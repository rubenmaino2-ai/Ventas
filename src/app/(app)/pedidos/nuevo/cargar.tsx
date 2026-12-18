"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, FileText, Loader2, Paperclip, Upload, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { BUCKET_PEDIDOS } from "@/lib/pedidos/tipos";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { crearPedido, prepararSubida } from "../actions";

const ACEPTA = ".zip,.txt,.md,.pdf,.jpg,.jpeg,.png,.heic,.heif,.webp,.xlsx,.xls,.csv,image/*,application/pdf";

function tamano(b: number) {
  return b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

/**
 * Formulario de carga. Los archivos suben directo del navegador al bucket
 * privado con una URL firmada por el servidor; después el servidor abre los
 * .zip y da de alta el pedido, y la pantalla del pedido arranca la lectura.
 */
export function CargarPedido() {
  const router = useRouter();
  const [archivos, setArchivos] = useState<File[]>([]);
  const [texto, setTexto] = useState("");
  const [paso, setPaso] = useState<string | null>(null);
  const [arrastrando, setArrastrando] = useState(false);
  const inputArchivos = useRef<HTMLInputElement>(null);
  const inputCamara = useRef<HTMLInputElement>(null);

  function sumar(lista: FileList | File[] | null) {
    if (!lista) return;
    const nuevos = Array.from(lista).filter((f) => f.size > 0);
    setArchivos((a) => {
      const claves = new Set(a.map((f) => `${f.name}-${f.size}`));
      return [...a, ...nuevos.filter((f) => !claves.has(`${f.name}-${f.size}`))];
    });
  }

  async function enviar() {
    if (!archivos.length && !texto.trim()) {
      toast.error("Subí al menos un archivo o pegá el texto del pedido.");
      return;
    }
    try {
      setPaso("Preparando…");
      const prep = await prepararSubida(archivos.map((f) => ({ nombre: f.name, mime: f.type || null, tamano: f.size })));
      if (!prep.ok) throw new Error(prep.error);
      const { id_pedido, subidas } = prep.datos!;

      const supabase = createClient();
      for (const [i, s] of subidas.entries()) {
        setPaso(`Subiendo ${i + 1} de ${subidas.length}…`);
        const f = archivos[i];
        const { error } = await supabase.storage
          .from(BUCKET_PEDIDOS)
          .uploadToSignedUrl(s.path, s.token, f, { contentType: f.type || undefined });
        if (error) throw new Error(`No se pudo subir ${f.name}. Probá de nuevo.`);
      }

      setPaso("Guardando…");
      const r = await crearPedido({
        id_pedido,
        texto,
        archivos: subidas.map((s, i) => ({
          storage_path: s.path,
          nombre: archivos[i].name,
          mime: archivos[i].type || null,
          tamano: archivos[i].size,
        })),
      });
      if (!r.ok) throw new Error(r.error);
      toast.success(`${r.datos!.codigo} cargado. Leyendo…`);
      router.push(`/pedidos/${r.datos!.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo cargar el pedido.");
      setPaso(null);
    }
  }

  const ocupado = paso !== null;

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setArrastrando(true);
        }}
        onDragLeave={() => setArrastrando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastrando(false);
          sumar(e.dataTransfer.files);
        }}
        className={`rounded-md border-2 border-dashed p-6 text-center transition-colors ${
          arrastrando ? "border-hud-cyan bg-hud-cyan-soft" : "border-hud-line bg-hud-panel/60"
        }`}
      >
        <Upload className="mx-auto size-8 text-muted-foreground" />
        <p className="mt-2 text-sm text-muted-foreground">
          Arrastrá los archivos acá, o elegilos. Chat (.zip / .txt), PDF, fotos (JPG, PNG, HEIC), Excel o CSV.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button type="button" variant="secondary" disabled={ocupado} onClick={() => inputArchivos.current?.click()}>
            <Paperclip className="size-4" />
            Elegir archivos
          </Button>
          <Button type="button" variant="secondary" disabled={ocupado} onClick={() => inputCamara.current?.click()}>
            <Camera className="size-4" />
            Sacar foto
          </Button>
        </div>
        <input
          ref={inputArchivos}
          type="file"
          multiple
          accept={ACEPTA}
          className="hidden"
          onChange={(e) => {
            sumar(e.target.files);
            e.target.value = "";
          }}
        />
        {/* En el celular abre la cámara directamente. */}
        <input
          ref={inputCamara}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            sumar(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {archivos.length > 0 && (
        <ul className="divide-y divide-hud-line/60 rounded-md border border-hud-line">
          {archivos.map((f, i) => (
            <li key={`${f.name}-${f.size}`} className="flex items-center gap-2 px-3 py-2 text-sm">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{tamano(f.size)}</span>
              <button
                type="button"
                disabled={ocupado}
                onClick={() => setArchivos((a) => a.filter((_, j) => j !== i))}
                className="rounded p-1 text-muted-foreground hover:bg-white/5 hover:text-foreground"
                aria-label={`Quitar ${f.name}`}
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="texto">Texto pegado (opcional)</Label>
        <Textarea
          id="texto"
          rows={7}
          value={texto}
          disabled={ocupado}
          onChange={(e) => setTexto(e.target.value)}
          onPaste={(e) => {
            // Una captura pegada (Ctrl+V) se suma como archivo.
            if (e.clipboardData.files.length) {
              e.preventDefault();
              sumar(e.clipboardData.files);
            }
          }}
          placeholder="Pegá acá el mail o el mensaje del cliente (si lo reenviaron, con los datos del remitente original)."
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {paso && (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {paso}
          </span>
        )}
        <Button type="button" disabled={ocupado || (!archivos.length && !texto.trim())} onClick={enviar}>
          Cargar y leer
        </Button>
      </div>
    </div>
  );
}
