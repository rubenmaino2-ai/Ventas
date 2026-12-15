"use client";

import { Reintentar } from "./reintentar";

/** Si la página falla (ej. la base tarda demasiado), mensaje claro y Reintentar. */
export default function ErrorAsistente({ unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <Reintentar
      mensaje="No se pudo abrir el Asistente: el catálogo de resortes no llegó a cargarse. Probá de nuevo en un momento."
      onReintentar={() => unstable_retry()}
    />
  );
}
