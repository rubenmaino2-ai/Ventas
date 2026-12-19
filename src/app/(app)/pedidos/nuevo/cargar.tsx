"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, FileUp, Loader2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { crearPedido, type ArchivoACargar } from "../actions";

const BUCKET = "pedidos-recibidos";
const ACEPTA = ".zip,.txt,.pdf,.jpg,.jpeg,.png,.heic,.heif,.webp,.xlsx,.xls,.csv,.ods,.docx,.doc,.odt,image/*,application/pdf";
const MAX_ARCHIVO = 50 * 1024 * 1024;
const PESO_LECTURA = 3.5 * 1024 * 1024; // fotos más pesadas se mandan achicadas a la IA

function claseDe(f: File): ArchivoACargar["clase"] {
  const n = f.name.toLowerCase();
  if (n.endsWith(".zip")) return "chat";
  if (n.endsWith(".pdf") || f.type === "application/pdf") return "pdf";
  if (/\.(xlsx|xls|csv|ods)$/.test(n)) return "planilla";
  if (n.endsWith(".txt")) return "texto";
  if (f.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp|gif)$/.test(n)) return "imagen";
  return "otro";
}

const esHeic = (f: File) => /\.(heic|heif)$/i.test(f.name) || /heic|heif/i.test(f.type);

/**
 * Copia JPG para que la IA pueda leer la foto: HEIC (iPhone) o fotos muy
 * pesadas. La hace el navegador (el iPhone sabe abrir HEIC). Si no puede,
 * se sube igual el original y la lectura avisa.
 */
async function copiaParaLeer(f: File): Promise<Blob | null> {
  try {
    const imagen = await createImageBitmap(f);
    const escala = Math.min(1, 2200 / Math.max(imagen.width, imagen.height));
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.round(imagen.width * escala);
    lienzo.height = Math.round(imagen.height * escala);
    lienzo.getContext("2d")!.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    return await new Promise((ok) => lienzo.toBlob((b) => ok(b), "image/jpeg", 0.85));
  } catch {
    return null;
  }
}

const tamano = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export function CargarPedido() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [archivos, setArchivos] = useState<File[]>([]);
  const [texto, setTexto] = useState("");
  const [paso, setPaso] = useState<string | null>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const camara = useRef<HTMLInputElement>(null);

  function agregar(lista: FileList | null) {
    if (!lista) return;
    const nuevos = [...lista].filter((f) => {
      if (f.size > MAX_ARCHIVO) {
        toast.error(`${f.name} pesa más de 50 MB.`);
        return false;
      }
      return true;
    });
    setArchivos((a) => [...a, ...nuevos].slice(0, 20));
  }

  async function cargar() {
    if (archivos.length === 0 && !texto.trim()) {
      toast.error("Subí al menos un archivo o pegá el texto del pedido.");
      return;
    }
    setPaso("Preparando…");
    try {
      // Copias para leer (HEIC o fotos pesadas), antes de crear el pedido.
      const copias = new Map<number, Blob>();
      for (const [i, f] of archivos.entries()) {
        if (claseDe(f) === "imagen" && (esHeic(f) || f.size > PESO_LECTURA)) {
          const c = await copiaParaLeer(f);
          if (c) copias.set(i, c);
        }
      }
      const r = await crearPedido({
        texto,
        archivos: archivos.map((f, i) => ({
          nombre: f.name,
          tipo: f.type,
          clase: claseDe(f),
          tamano: f.size,
          lectura: copias.has(i),
        })),
      });
      if (!r.ok) throw new Error(r.error);
      const { id, codigo, subidas } = r.datos!;

      for (const [i, f] of archivos.entries()) {
        setPaso(`Subiendo ${i + 1} de ${archivos.length}…`);
        const s = subidas.find((x) => x.orden === i + 1)!;
        const subida = await supabase.storage.from(BUCKET).uploadToSignedUrl(s.path, s.token, f, {
          contentType: f.type || "application/octet-stream",
        });
        if (subida.error) throw new Error(`No se pudo subir ${f.name}: ${subida.error.message}`);
        const copia = copias.get(i);
        if (copia && s.pathLectura && s.tokenLectura) {
          await supabase.storage.from(BUCKET).uploadToSignedUrl(s.pathLectura, s.tokenLectura, copia, {
            contentType: "image/jpeg",
          });
        }
      }
      toast.success(`${codigo} cargado. La IA lo está leyendo…`);
      router.push(`/pedidos/${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo cargar el pedido.");
      setPaso(null);
    }
  }

  return (
    <div className="space-y-5 rounded-md border border-hud-line bg-hud-panel/60 p-4">
      <div className="space-y-2">
        <Label>Archivos</Label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => entrada.current?.click()} disabled={!!paso}>
            <FileUp className="size-4" />
            Elegir archivos
          </Button>
          <Button type="button" variant="secondary" onClick={() => camara.current?.click()} disabled={!!paso}>
            <Camera className="size-4" />
            Sacar foto
          </Button>
          <input
            ref={entrada}
            type="file"
            multiple
            accept={ACEPTA}
            className="hidden"
            onChange={(e) => {
              agregar(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={camara}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              agregar(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          .zip del chat de WhatsApp, .txt, PDF, fotos (JPG, PNG, HEIC), Excel o CSV. WhatsApp Web exporta el chat sin
          archivos: si el cliente mandó la OC por ahí, descargala aparte y subila junto con el .zip.
        </p>
        {archivos.length > 0 && (
          <ul className="divide-y divide-hud-line/60 rounded-md border border-hud-line text-sm">
            {archivos.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-1.5">
                <span className="flex-1 truncate">{f.name}</span>
                <span className="text-xs text-muted-foreground">{tamano(f.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  disabled={!!paso}
                  onClick={() => setArchivos((a) => a.filter((_, j) => j !== i))}
                  aria-label={`Quitar ${f.name}`}
                >
                  <X className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="texto">O pegá el texto (chat copiado, mail…)</Label>
        <Textarea
          id="texto"
          rows={7}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          disabled={!!paso}
          placeholder="Pegá acá el mensaje del cliente"
        />
      </div>

      <div className="flex justify-end">
        <Button onClick={cargar} disabled={!!paso}>
          {paso ? <Loader2 className="size-4 animate-spin" /> : <FileUp className="size-4" />}
          {paso ?? "Cargar y leer"}
        </Button>
      </div>
    </div>
  );
}
