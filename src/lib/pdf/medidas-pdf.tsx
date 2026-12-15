import { Document, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { hojaPreguntas, type HojaPreguntas, type Pregunta } from "@/lib/resortes/preguntas";
import { leerLogo, registrarFuentes } from "./cotizacion-pdf";
import { DibujoPdf, EncabezadoHoja, NumeroPdf, PieHoja, RicoPdf, h, type EmpresaPdf, type Logo } from "./hoja-cliente";

/**
 * Hoja de medidas para el cliente ("Qué necesitamos para tu resorte"): las 8
 * preguntas ilustradas y las 2 fotos. Igual para todos los clientes: se
 * comparte con el link fijo https://ventas.resortesnv.com.ar/c/medidas.
 * Mismo estilo que el instructivo.
 */

function PreguntaPdf({ p }: { p: Pregunta }) {
  return (
    <View style={h.paso} wrap={false}>
      <NumeroPdf n={p.n} />
      <View style={h.pasoCuerpo}>
        <View style={h.pasoTexto}>
          <Text style={h.h3}>{p.titulo}</Text>
          {p.parrafos.map((t, j) => (
            <RicoPdf key={j} t={t} />
          ))}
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
          <Text style={h.h2}>{hoja.medir.titulo}</Text>
          <RicoPdf t={hoja.medir.intro} />
          {hoja.medir.preguntas.map((p) => (
            <PreguntaPdf key={p.n} p={p} />
          ))}
        </View>
        <View style={h.seccion} wrap={false}>
          <Text style={h.h2}>{hoja.fotos.titulo}</Text>
          <View style={h.dosCol}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              {hoja.fotos.parrafos.map((p, i) => (
                <RicoPdf key={i} t={p} />
              ))}
            </View>
            <DibujoPdf dibujo={hoja.fotos.figura} ancho={200} />
          </View>
        </View>
        <View style={h.seccion}>
          <Text style={h.h2} minPresenceAhead={120}>
            {hoja.sinPeso.titulo}
          </Text>
          <RicoPdf t={hoja.sinPeso.intro} />
          {hoja.sinPeso.preguntas.map((p) => (
            <PreguntaPdf key={p.n} p={p} />
          ))}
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
