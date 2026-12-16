import { fichaSVG, type DatosFicha, type PieFicha } from "@/lib/ficha/dibujo";

/**
 * La ficha en pantalla: el MISMO dibujo que el PDF (fichaSVG). Siempre sobre
 * fondo blanco, como la hoja. En pantallas angostas se desplaza a los
 * costados en vez de achicarse de más.
 */
export function FichaSvg({ datos, pie, className }: { datos: DatosFicha; pie: PieFicha; className?: string }) {
  return (
    <div className={`overflow-x-auto rounded-md bg-white ${className ?? ""}`} tabIndex={0} aria-label={`Ficha ${datos.codigo}`}>
      <svg
        viewBox="0 0 1000 650"
        role="img"
        aria-label={`Ficha del resorte a gas ${datos.codigo}`}
        className="block w-full min-w-[720px]"
        style={{ fontFamily: "Helvetica, Arial, sans-serif" }}
        // Lo arma fichaSVG (textos escapados): mismo origen que el PDF.
        dangerouslySetInnerHTML={{ __html: fichaSVG(datos, pie) }}
      />
    </div>
  );
}
