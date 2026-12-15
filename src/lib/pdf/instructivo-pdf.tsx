import { Document, Page, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { instructivo, type Instructivo } from "@/lib/resortes/textos";
import type { Entrada, Solucion } from "@/lib/resortes/motor";
import { formatFechaISO } from "@/lib/formato";
import { leerLogo, registrarFuentes } from "./cotizacion-pdf";
import {
  DibujoPdf,
  EncabezadoHoja,
  NumeroPdf,
  PieHoja,
  RicoPdf,
  h,
  type EmpresaPdf,
  type Logo,
} from "./hoja-cliente";

/**
 * Instructivo de colocación para el cliente (A4 vertical), con el mismo
 * texto y los mismos pasos que tutorial() del prototipo. Sale SIEMPRE de lo
 * guardado en ventas.asistencias (datos + opción elegida), aunque después
 * cambie el catálogo.
 *
 * - Los avisos de seguridad quedan en la primera hoja.
 * - Ningún paso se corta entre dos hojas (wrap={false}).
 * - Pensado para imprimirse en blanco y negro.
 */

export type AsistenciaPdf = {
  codigo: string;
  fecha: string;
  /** "Para: …" (contacto o nombre del cliente). */
  para: string;
  datos: Entrada;
  opcion: Solucion;
};

export function InstructivoPDF({
  a,
  ins,
  empresa,
  isotipo,
  logotipo,
}: {
  a: AsistenciaPdf;
  ins: Instructivo;
  empresa: EmpresaPdf;
  isotipo: Logo;
  logotipo: Logo;
}) {
  return (
    <Document title={`${a.codigo} · Instructivo · NV Resortes`} author="NV Resortes" subject={ins.encabezado.titulo}>
      <Page size="A4" style={h.pagina}>
        <EncabezadoHoja
          isotipo={isotipo}
          logotipo={logotipo}
          etiqueta="INSTRUCTIVO"
          numero={a.codigo}
          fecha={formatFechaISO(a.fecha)}
          titulo={ins.encabezado.titulo}
          resumen={ins.encabezado.resumen}
          continuacion={`INSTRUCTIVO ${a.codigo}`}
        />

        <View style={h.seccion} wrap={false}>
          <Text style={h.h2}>Qué es y qué hace</Text>
          <View style={h.dosCol}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              {ins.queEs.parrafos.map((p, i) => (
                <RicoPdf key={i} t={p} />
              ))}
            </View>
            <DibujoPdf dibujo={ins.queEs.figura} ancho={220} />
          </View>
        </View>

        <View style={h.aviso} wrap={false}>
          <Text style={h.h2}>Antes de empezar, por tu seguridad</Text>
          {ins.avisos.map((t, i) => (
            <View key={i} style={h.vineta}>
              <Text style={h.punto}>•</Text>
              <RicoPdf t={t} style={{ flex: 1 }} />
            </View>
          ))}
        </View>

        <View style={h.seccion} wrap={false}>
          <Text style={h.h2}>Qué vas a necesitar</Text>
          {ins.necesita.map((p, i) => (
            <RicoPdf key={i} t={p} />
          ))}
        </View>

        <View style={h.seccion}>
          <Text style={h.h2} minPresenceAhead={80}>
            Paso a paso
          </Text>
          {ins.pasos.map((p, i) => (
            <View key={i} style={h.paso} wrap={false}>
              <NumeroPdf n={i + 1} />
              <View style={h.pasoCuerpo}>
                <View style={h.pasoTexto}>
                  <Text style={h.h3}>{p.titulo}</Text>
                  {p.parrafos.map((t, j) => (
                    <RicoPdf key={j} t={t} />
                  ))}
                </View>
                {p.figura ? (
                  <View style={h.pasoFigura}>
                    <DibujoPdf dibujo={p.figura} ancho={220} />
                    {p.pie ? <Text style={h.figuraPie}>{p.pie}</Text> : null}
                  </View>
                ) : null}
              </View>
            </View>
          ))}
        </View>

        <View style={h.seccion} wrap={false}>
          <Text style={h.h2}>Cómo tiene que funcionar</Text>
          {ins.funciona.map((p, i) => (
            <RicoPdf key={i} t={p} />
          ))}
        </View>

        <View style={h.seccion}>
          <Text style={h.h2} minPresenceAhead={60}>
            Si algo no anda bien
          </Text>
          {ins.problemas.map((x, i) => (
            <View key={i} wrap={false} style={{ marginBottom: 3 }}>
              <Text style={{ fontWeight: 700 }}>{x.t}</Text>
              <RicoPdf t={x.d} />
            </View>
          ))}
        </View>

        <View style={h.seccion} wrap={false}>
          <Text style={h.h2}>Cuidados</Text>
          {ins.cuidados.map((p, i) => (
            <RicoPdf key={i} t={p} />
          ))}
        </View>

        <View style={h.pie} wrap={false}>
          {ins.pie.map((p, i) => (
            <RicoPdf key={i} t={p} />
          ))}
        </View>

        <PieHoja empresa={empresa} />
      </Page>
    </Document>
  );
}

/** PDF listo (Buffer) para descargar, adjuntar o compartir. */
export async function generarPdfInstructivo(a: AsistenciaPdf, empresa: EmpresaPdf): Promise<Buffer> {
  registrarFuentes();
  const ins = instructivo(a.datos, a.opcion, a.para, { whatsapp: empresa.whatsapp, email: empresa.email, web: empresa.web });
  return renderToBuffer(
    <InstructivoPDF a={a} ins={ins} empresa={empresa} isotipo={leerLogo("nv-isotipo.png")} logotipo={leerLogo("nv-logotipo-negro.png")} />
  );
}

export function nombreArchivoInstructivo(codigo: string) {
  return `${codigo}-Instructivo-NV-Resortes.pdf`;
}
