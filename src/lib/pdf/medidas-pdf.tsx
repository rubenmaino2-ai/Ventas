import { Document, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { hojaPreguntas, type HojaPreguntas, type Pregunta } from "@/lib/resortes/preguntas";
import { leerLogo, registrarFuentes } from "./cotizacion-pdf";
import { DibujoPdf, EncabezadoHoja, NumeroPdf, PieHoja, RicoPdf, h, type EmpresaPdf, type Logo } from "./hoja-cliente";

/**
 * Hoja de medidas para el cliente ("Qué necesitamos para tu resorte"):
 * preguntas 1 a 5, la 6 con 6.1 a 6.3 (con sangría) y al final las fotos.
 * Igual para todos los clientes: se comparte con el link fijo
 * https://ventas.resortesnv.com.ar/c/medidas. Mismo estilo que el
 * instructivo. Cada pregunta va entera en una hoja (wrap={false}) y los
 * títulos no quedan solos al pie (minPresenceAhead).
 */

/** Sangría de las subpreguntas 6.1 a 6.3: ancho del número + su margen. */
const SANGRIA = 32;

function PreguntaPdf({ p, sangria = 0 }: { p: Pregunta; sangria?: number }) {
  return (
    <View style={[h.paso, { marginLeft: sangria }]} wrap={false}>
      <NumeroPdf n={p.n} />
      <View style={h.pasoCuerpo}>
        <View style={h.pasoTexto}>
          <Text style={h.h3}>{p.titulo}</Text>
          {p.parrafos.map((t, j) => (
            <RicoPdf key={j} t={t} />
          ))}
          {p.aclaracion && <RicoPdf t={p.aclaracion} style={{ fontSize: 9, color: "#555b52", marginBottom: 4 }} />}
          <Text style={{ fontWeight: 700, marginTop: 4 }}>{p.respuesta}</Text>
        </View>
        <View style={h.pasoFigura}>
          <DibujoPdf dibujo={p.figura} ancho={200} />
        </View>
      </View>
    </View>
  );
}

export function MedidasPDF({
  hoja,
  empresa,
  isotipo,
  logotipo,
}: {
  hoja: HojaPreguntas;
  empresa: EmpresaPdf;
  isotipo: Logo;
  logotipo: Logo;
}) {
  const seis = hoja.sinPeso;
  return (
    <Document title="Cómo medir tu tapa · NV Resortes" author="NV Resortes" subject={hoja.titulo}>
      <Page size="A4" style={h.pagina}>
        <EncabezadoHoja
          isotipo={isotipo}
          logotipo={logotipo}
          etiqueta="HOJA DE MEDIDAS"
          titulo={hoja.titulo}
          resumen={hoja.resumen}
          continuacion="HOJA DE MEDIDAS"
        />
        <View style={h.seccion}>
          <View wrap={false} minPresenceAhead={160}>
            <Text style={h.h2}>{hoja.medir.titulo}</Text>
            <RicoPdf t={hoja.medir.intro} />
          </View>
          {hoja.medir.preguntas.map((p) => (
            <PreguntaPdf key={p.n} p={p} />
          ))}
          {/* 6: título y explicación; si no entra con la 6.1 abajo, pasa a la hoja siguiente. */}
          <View style={h.paso} wrap={false} minPresenceAhead={160}>
            <NumeroPdf n={seis.n} />
            <View style={h.pasoTexto}>
              <Text style={h.h3}>{seis.titulo}</Text>
              <RicoPdf t={seis.intro} />
            </View>
          </View>
          {seis.preguntas.map((p) => (
            <PreguntaPdf key={p.n} p={p} sangria={SANGRIA} />
          ))}
        </View>
        <View style={[h.seccion, h.paso, { flexDirection: "column" }]} wrap={false}>
          <Text style={h.h2}>{hoja.fotos.titulo}</Text>
          {hoja.fotos.parrafos.map((p, i) => (
            <RicoPdf key={i} t={p} />
          ))}
          <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 6 }}>
            {hoja.fotos.figuras.map((f, i) => (
              <DibujoPdf key={i} dibujo={f} ancho={240} />
            ))}
          </View>
        </View>
        <View style={h.pie} wrap={false}>
          {hoja.pie.map((p, i) => (
            <RicoPdf key={i} t={p} />
          ))}
        </View>
        <PieHoja empresa={empresa} />
      </Page>
    </Document>
  );
}

export async function generarPdfMedidas(empresa: EmpresaPdf): Promise<Buffer> {
  registrarFuentes();
  const hoja = hojaPreguntas({ whatsapp: empresa.whatsapp, email: empresa.email, web: empresa.web });
  return renderToBuffer(
    <MedidasPDF hoja={hoja} empresa={empresa} isotipo={leerLogo("nv-isotipo.png")} logotipo={leerLogo("nv-logotipo-negro.png")} />
  );
}

export const NOMBRE_PDF_MEDIDAS = "Como-medir-tu-tapa-NV-Resortes.pdf";
