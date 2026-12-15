import { estilos, PALETA_PANTALLA, type Dibujo, type Estilo, type Paleta } from "@/lib/resortes/dibujo";

/** Pinta un dibujo del Asistente (lib/resortes/dibujo) como <svg>. */
export function DibujoSvg({
  dibujo,
  paleta = PALETA_PANTALLA,
  className,
}: {
  dibujo: Dibujo;
  paleta?: Paleta;
  className?: string;
}) {
  const e = estilos(paleta);
  const trazo = (x: Estilo, sw?: number) => ({
    fill: x.fill ?? "none",
    stroke: x.stroke,
    strokeWidth: sw ?? x.strokeWidth,
    strokeDasharray: x.dash,
    opacity: x.opacity,
    strokeLinecap: x.cap,
    strokeLinejoin: x.join,
  });
  return (
    <svg
      viewBox={`0 0 ${dibujo.w} ${dibujo.h}`}
      role="img"
      aria-label={dibujo.aria}
      className={className}
      style={{ display: "block", width: "100%", height: "auto" }}
    >
      {dibujo.formas.map((f, i) => {
        if (f.t === "text") {
          const x = e[f.c];
          return (
            <text
              key={i}
              x={f.x}
              y={f.y}
              textAnchor={f.anchor}
              fill={x.fill}
              fontSize={x.fontSize}
              fontWeight={x.fontWeight}
              fontFamily="Inter, system-ui, sans-serif"
            >
              {f.texto}
            </text>
          );
        }
        const x = trazo(e[f.c], f.sw);
        if (f.t === "line") return <line key={i} x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2} {...x} />;
        if (f.t === "circle") return <circle key={i} cx={f.cx} cy={f.cy} r={f.r} {...x} />;
        if (f.t === "rect") return <rect key={i} x={f.x} y={f.y} width={f.w} height={f.h} rx={f.rx} {...x} />;
        return <path key={i} d={f.d} {...x} />;
      })}
    </svg>
  );
}
