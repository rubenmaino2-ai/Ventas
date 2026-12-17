import { Circle, Image, Line, Path, Rect, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import { estilos, PALETA_PAPEL, type Dibujo } from "@/lib/resortes/dibujo";
import { partes, type Rico } from "@/lib/resortes/textos";

type Estilo = React.ComponentProps<typeof View>["style"];
import { GRIS, GRIS_LINEA, NEGRO, VERDE } from "./cotizacion-pdf";

/**
 * Piezas comunes de las hojas para el cliente (instructivo y hoja de
 * medidas): mismas fuentes, logos, franja verde y pie negro que la
 * cotización (cotizacion-pdf.tsx). A4 vertical, pensado para imprimirse en
 * blanco y negro.
 */

export type EmpresaPdf = {
  direccion: string;
  ciudad: string;
  telefono: string;
  whatsapp: string;
  email: string;
  web: string;
};

export type Logo = { data: Buffer; format: "png" };

/** Inter (woff latin) no trae "≈": en el PDF va "aprox.". */
export const pdfTexto = (t: string) => t.replace(/≈\s?/g, "aprox. ");

export const h = StyleSheet.create({
  pagina: {
    fontFamily: "Inter",
    fontSize: 10,
    color: NEGRO,
    paddingTop: 34,
    paddingBottom: 56,
    paddingHorizontal: 40,
    lineHeight: 1.4,
  },
  franjaVerde: { position: "absolute", top: 0, left: 0, right: 0, height: 5, backgroundColor: VERDE },
  continua: {
    position: "absolute",
    top: 14,
    left: 40,
    right: 40,
    fontFamily: "JetBrains Mono",
    fontSize: 7,
    color: GRIS,
    letterSpacing: 0.8,
  },
  etiqueta: { fontFamily: "JetBrains Mono", fontSize: 6.8, color: GRIS, letterSpacing: 1.1, textTransform: "uppercase" },
  encabezado: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  marca: { flexDirection: "row", alignItems: "center" },
  isotipo: { width: 40, height: 40 },
  logotipo: { width: 150, height: 19.7, marginLeft: 10 },
  desde: { fontFamily: "JetBrains Mono", fontSize: 6.5, color: GRIS, letterSpacing: 1.2, marginTop: 6 },
  numeroBloque: { alignItems: "flex-end" },
  numero: { fontSize: 18, fontWeight: 800, marginTop: 2, marginBottom: 2 },
  titulo: {
    fontSize: 22,
    fontWeight: 800,
    fontStyle: "italic",
    lineHeight: 1.25,
    marginTop: 16,
    paddingTop: 10,
    borderTopWidth: 1.2,
    borderTopColor: NEGRO,
  },
  resumen: { fontSize: 10.5, marginTop: 6 },
  seccion: { marginTop: 14 },
  h2: { fontSize: 13.5, fontWeight: 700, marginBottom: 5 },
  h3: { fontSize: 11.5, fontWeight: 700, marginBottom: 3 },
  p: { marginBottom: 4 },
  aviso: { marginTop: 14, borderWidth: 1.5, borderColor: NEGRO, padding: 10, backgroundColor: "#fff3ea" },
  vineta: { flexDirection: "row", marginBottom: 3 },
  punto: { width: 10 },
  paso: { flexDirection: "row", borderTopWidth: 0.6, borderTopColor: GRIS_LINEA, paddingTop: 8, paddingBottom: 6 },
  num: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.2,
    borderColor: NEGRO,
    backgroundColor: VERDE,
    marginRight: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  numTexto: { fontSize: 11, fontWeight: 700 },
  pasoCuerpo: { flex: 1, flexDirection: "row" },
  pasoTexto: { flex: 1 },
  pasoFigura: { width: 220, marginLeft: 12 },
  figuraPie: { fontSize: 9, fontWeight: 700, textAlign: "center", marginTop: 2 },
  dosCol: { flexDirection: "row", alignItems: "center" },
  pie: { marginTop: 14, paddingTop: 8, borderTopWidth: 0.6, borderTopColor: GRIS_LINEA, fontSize: 9.5 },
  franjaNegra: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 30,
    backgroundColor: NEGRO,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  franjaTexto: { fontFamily: "JetBrains Mono", fontSize: 6.3, color: "#ffffff", textAlign: "center" },
  hoja: { position: "absolute", top: 800, right: 40, fontFamily: "JetBrains Mono", fontSize: 6.5, color: GRIS },
});

/** Párrafo con **negritas**. */
export function RicoPdf({ t, style }: { t: Rico; style?: Estilo }) {
  return (
    <Text style={style ?? h.p}>
      {partes(pdfTexto(t)).map((p, i) =>
        p.negrita ? (
          <Text key={i} style={{ fontWeight: 700 }}>
            {p.texto}
          </Text>
        ) : (
          p.texto
        )
      )}
    </Text>
  );
}

/** Dibujo del Asistente con los componentes SVG de react-pdf. */
export function DibujoPdf({ dibujo, ancho }: { dibujo: Dibujo; ancho: number }) {
  const e = estilos(PALETA_PAPEL);
  const alto = (ancho * dibujo.h) / dibujo.w;
  return (
    <Svg viewBox={`0 0 ${dibujo.w} ${dibujo.h}`} width={ancho} height={alto}>
      {dibujo.formas.map((f, i) => {
        if (f.t === "text") {
          const x = e[f.c];
          return (
            <Text
              key={i}
              x={f.x}
              y={f.y}
              textAnchor={f.anchor}
              fill={x.fill}
              style={{ fontFamily: "Inter", fontSize: x.fontSize, fontWeight: x.fontWeight ?? 400 }}
            >
              {pdfTexto(f.texto)}
            </Text>
          );
        }
        const x = e[f.c];
        const p = {
          fill: x.fill ?? "none",
          stroke: x.stroke,
          strokeWidth: f.sw ?? x.strokeWidth,
          strokeDasharray: x.dash,
          opacity: x.opacity,
          strokeLinecap: x.cap,
          strokeLinejoin: x.join,
        };
        if (f.t === "line") return <Line key={i} x1={f.x1} y1={f.y1} x2={f.x2} y2={f.y2} {...p} />;
        if (f.t === "circle") return <Circle key={i} cx={f.cx} cy={f.cy} r={f.r} {...p} />;
        if (f.t === "rect") return <Rect key={i} x={f.x} y={f.y} width={f.w} height={f.h} rx={f.rx} {...p} />;
        return <Path key={i} d={f.d} {...p} />;
      })}
    </Svg>
  );
}

/** Franja verde, encabezado con los logos y el número, título y resumen. */
export function EncabezadoHoja({
  isotipo,
  logotipo,
  etiqueta,
  numero,
  fecha,
  titulo,
  resumen,
  continuacion,
}: {
  isotipo: Logo;
  logotipo: Logo;
  etiqueta: string;
  numero?: string;
  fecha?: string;
  titulo: string;
  resumen: Rico;
  continuacion: string;
}) {
  return (
    <>
      <View fixed style={h.franjaVerde} />
      <Text fixed style={h.continua} render={({ pageNumber }) => (pageNumber > 1 ? `${continuacion} · CONTINUACIÓN` : "")} />
      <View style={h.encabezado}>
        <View>
          <View style={h.marca}>
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            <Image src={isotipo} style={h.isotipo} />
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            <Image src={logotipo} style={h.logotipo} />
          </View>
          <Text style={h.desde}>DESDE 1988 · ROSARIO, ARGENTINA</Text>
        </View>
        <View style={h.numeroBloque}>
          <Text style={[h.etiqueta, { fontSize: 8, letterSpacing: 2 }]}>{etiqueta}</Text>
          {numero ? <Text style={h.numero}>{numero}</Text> : null}
          {fecha ? <Text style={{ fontSize: 8.5 }}>Fecha: {fecha}</Text> : null}
        </View>
      </View>
      <Text style={h.titulo}>{titulo}</Text>
      <RicoPdf t={resumen} style={h.resumen} />
    </>
  );
}

/** Pie: número de hoja y franja negra con los contactos (como la cotización). */
export function PieHoja({ empresa }: { empresa: EmpresaPdf }) {
  const contactos = [
    `${empresa.direccion} · ${empresa.ciudad}`,
    `Tel. ${empresa.telefono}`,
    `WA ${empresa.whatsapp}`,
    empresa.email,
    empresa.web,
  ].join(" · ");
  return (
    <>
      <Text
        fixed
        style={h.hoja}
        render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Hoja ${pageNumber} de ${totalPages}` : "")}
      />
      <View fixed style={h.franjaNegra}>
        <Text style={h.franjaTexto}>{contactos}</Text>
      </View>
    </>
  );
}

/** Número redondo de un paso o pregunta. */
export function NumeroPdf({ n }: { n: number | string }) {
  // "6.1" no entra en el círculo: va en una pastilla un poco más ancha.
  const largo = String(n).includes(".");
  return (
    <View style={largo ? [h.num, { width: 30 }] : h.num}>
      <Text style={largo ? [h.numTexto, { fontSize: 9.5 }] : h.numTexto}>{n}</Text>
    </View>
  );
}
