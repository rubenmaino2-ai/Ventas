"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Campo de búsqueda con lista desplegable. `buscar` se llama con el texto
 * (con una pausa corta mientras se escribe); `onElegir` recibe la opción.
 */
export function Buscador<T>({
  id,
  placeholder,
  buscar,
  clave,
  render,
  onElegir,
  minimo = 1,
  autoFocus,
  className,
}: {
  id?: string;
  placeholder: string;
  buscar: (texto: string) => Promise<T[]>;
  clave: (op: T) => string;
  render: (op: T) => React.ReactNode;
  onElegir: (op: T) => void;
  minimo?: number;
  autoFocus?: boolean;
  className?: string;
}) {
  const [texto, setTexto] = useState("");
  const [opciones, setOpciones] = useState<T[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(0);
  const [cargando, setCargando] = useState(false);
  const ultima = useRef(0);
  const buscarRef = useRef(buscar);
  useEffect(() => {
    buscarRef.current = buscar;
  }, [buscar]);

  useEffect(() => {
    if (texto.trim().length < minimo) return;
    const n = ++ultima.current;
    const t = setTimeout(async () => {
      setCargando(true);
      try {
        const r = await buscarRef.current(texto.trim());
        if (n === ultima.current) {
          setOpciones(r);
          setActivo(0);
        }
      } finally {
        if (n === ultima.current) setCargando(false);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [texto, minimo]);

  const visibles = texto.trim().length < minimo ? [] : opciones;

  function elegir(op: T) {
    onElegir(op);
    setTexto("");
    setOpciones([]);
    setAbierto(false);
  }

  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
      <Input
        id={id}
        value={texto}
        autoFocus={autoFocus}
        autoComplete="off"
        placeholder={placeholder}
        className="pl-8"
        onChange={(e) => {
          setTexto(e.target.value);
          setAbierto(true);
        }}
        onFocus={() => setAbierto(true)}
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActivo((a) => Math.min(a + 1, visibles.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActivo((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (visibles[activo]) elegir(visibles[activo]);
          } else if (e.key === "Escape") {
            setAbierto(false);
          }
        }}
      />
      {abierto && texto.trim().length >= minimo && (
        <div className="absolute z-50 mt-1 max-h-80 w-full overflow-y-auto rounded-md border border-hud-line-strong bg-hud-panel shadow-lg">
          {visibles.map((op, i) => (
            <button
              key={clave(op)}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => elegir(op)}
              onMouseEnter={() => setActivo(i)}
              className={cn(
                "block w-full px-3 py-2 text-left text-sm",
                i === activo ? "bg-hud-cyan-soft" : "hover:bg-white/5"
              )}
            >
              {render(op)}
            </button>
          ))}
          {!visibles.length && (
            <p className="px-3 py-2 text-sm text-muted-foreground">{cargando ? "Buscando…" : "Sin resultados."}</p>
          )}
        </div>
      )}
    </div>
  );
}
