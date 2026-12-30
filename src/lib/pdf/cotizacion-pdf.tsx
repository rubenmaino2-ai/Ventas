import fs from "node:fs";
import path from "node:path";
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import {
  NOMBRE_CAMBIO,
  caracteristicasTexto,
  codigoMostrado,
  etiquetaCondicion,
  observacionesPdf,
  precioMostrado,
  textoPreciosPdf,
  type DocumentoCotizacion,
} from "@/lib/cotizaciones";
import { formatFechaISO, formatNumero, formatPesos, formatPorcentaje } from "@/lib/formato";
import type { DatosFicha } from "@/lib/ficha/dibujo";
import { fichasDeCotizacion, pieDe } from "@/lib/fichas";
import { PaginaFicha } from "./ficha-pdf";

/**
 * PDF de la cotización (A4 vertical), diseño aprobado:
 * franja verde arriba, encabezado con isotipo + logotipo, bloque cliente,
 * tabla de renglones (el encabezado se repite si pasa a otra hoja),
 * condiciones + datos para transferencia a la izquierda, totales a la
 * derecha, pie con el texto para aprobar y franja negra con los contactos.
 * Pensado para leerse bien impreso en blanco y negro.
 *
 * Se arma en el servidor (route handler /cotizaciones/[id]/pdf y el envío
 * por mail). Fuentes en assets/fonts, logos en public/ (next.config.ts los
 * incluye en el deploy).
 */

export const VERDE = "#92C842";
export const NEGRO = "#111111";
export const GRIS = "#6b6b6b";
export const GRIS_LINEA = "#c8c8c8";

const RAIZ = process.cwd();
const fuente = (archivo: string) => path.join(RAIZ, "assets", "fonts", archivo);

let fuentesRegistradas = false;
export function registrarFuentes() {
  if (fuentesRegistradas) return;
  Font.register({
    family: "Inter",
    fonts: [
      { src: fuente("inter-latin-400-normal.woff"), fontWeight: 400 },
      { src: fuente("inter-latin-600-normal.woff"), fontWeight: 600 },
      { src: fuente("inter-latin-700-normal.woff"), fontWeight: 700 },
      { src: fuente("inter-latin-800-normal.woff"), fontWeight: 800 },
      { src: fuente("inter-latin-700-italic.woff"), fontWeight: 700, fontStyle: "italic" },
      { src: fuente("inter-latin-800-italic.woff"), fontWeight: 800, fontStyle: "italic" },
    ],
  });
  Font.register({
    family: "JetBrains Mono",
    fonts: [
      { src: fuente("jetbrains-mono-latin-400-normal.woff"), fontWeight: 400 },
      { src: fuente("jetbrains-mono-latin-500-normal.woff"), fontWeight: 500 },
      { src: fuente("jetbrains-mono-latin-700-normal.woff"), fontWeight: 700 },
    ],
  });
  // Sin cortar palabras con guiones.
  Font.registerHyphenationCallback((palabra) => [palabra]);
  fuentesRegistradas = true;
}

export function leerLogo(archivo: string) {
  return { data: fs.readFileSync(path.join(RAIZ, "public", archivo)), format: "png" as const };
}

const s = StyleSheet.create({
  pagina: {
    fontFamily: "Inter",
    fontSize: 9,
    color: NEGRO,
    paddingTop: 34,
    paddingBottom: 62,
    paddingHorizontal: 40,
    lineHeight: 1.3,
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
  mono: { fontFamily: "JetBrains Mono" },
  etiqueta: { fontFamily: "JetBrains Mono", fontSize: 6.8, color: GRIS, letterSpacing: 1.1, textTransform: "uppercase" },

  encabezado: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  marca: { flexDirection: "row", alignItems: "center" },
  isotipo: { width: 44, height: 44 },
  logotipo: { width: 158, height: 20.8 },
  desde: { fontFamily: "JetBrains Mono", fontSize: 6.5, color: GRIS, letterSpacing: 1.2, marginTop: 6 },
  numeroBloque: { alignItems: "flex-end" },
  numero: { fontSize: 22, fontWeight: 800, letterSpacing: -0.3, lineHeight: 1.15, marginTop: 2, marginBottom: 4 },
  fechaLinea: { fontSize: 8.5, color: NEGRO },

  cliente: {
    flexDirection: "row",
    marginTop: 20,
    borderTopWidth: 1.2,
    borderTopColor: NEGRO,
    borderBottomWidth: 0.6,
    borderBottomColor: GRIS_LINEA,
    paddingVertical: 10,
  },
  clienteCol: { flex: 1, paddingRight: 12 },
  clienteNombre: { fontSize: 11.5, fontWeight: 700, marginTop: 3 },
  clienteDato: { fontSize: 8.5, color: NEGRO, marginTop: 2 },

  tabla: { marginTop: 16 },
  filaEncabezado: {
    flexDirection: "row",
    borderBottomWidth: 0.9,
    borderBottomColor: NEGRO,
    paddingBottom: 4,
    paddingTop: 4,
    backgroundColor: "#ffffff",
  },
  fila: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: GRIS_LINEA, paddingVertical: 6 },
  colCodigo: { width: 72, paddingRight: 6 },
  colDescripcion: { flex: 1, paddingRight: 8 },
  colCantidad: { width: 40, textAlign: "right" },
  colPrecio: { width: 78, textAlign: "right" },
  colSubtotal: { width: 84, textAlign: "right" },
  codigo: { fontFamily: "JetBrains Mono", fontSize: 8.5, fontWeight: 500 },
  codigoDesarrollo: { fontFamily: "JetBrains Mono", fontSize: 7, fontWeight: 700 },
  medidas: { fontSize: 7.2, color: GRIS, marginTop: 1.5 },

  pie: { flexDirection: "row", justifyContent: "space-between", marginTop: 18 },
  condiciones: { width: "56%" },
  condicion: { flexDirection: "row", marginTop: 3 },
  condicionClave: { width: 82, fontSize: 8, color: GRIS },
  condicionValor: { flex: 1, fontSize: 8.3 },
  transferencia: { marginTop: 12, borderWidth: 0.9, borderColor: NEGRO, padding: 8 },
  totales: { width: "38%" },
  totalLinea: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 3.5 },
  totalClave: { fontSize: 8.5, color: GRIS },
  totalValor: { fontSize: 9 },
  totalFinal: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginTop: 6,
    paddingTop: 6,
    paddingBottom: 4,
    borderTopWidth: 0.9,
    borderTopColor: NEGRO,
    borderBottomWidth: 3.5,
    borderBottomColor: VERDE,
  },
  totalFinalValor: { fontSize: 16, fontWeight: 800 },

  cierre: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    marginTop: 22,
    paddingTop: 10,
    borderTopWidth: 0.5,
    borderTopColor: GRIS_LINEA,
  },
  cierreTexto: { width: "50%", fontSize: 8, color: NEGRO },
  lema: { width: "46%", textAlign: "right", fontSize: 10, fontWeight: 800, fontStyle: "italic" },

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
  hoja: {
    position: "absolute",
    top: 796,
    right: 40,
    fontFamily: "JetBrains Mono",
    fontSize: 6.5,
    color: GRIS,
  },
});

function medidasTexto(carrera: number | null, largo: number | null) {
  const partes: string[] = [];
  if (carrera) partes.push(`Carrera ${formatNumero(carrera)} mm`);
  if (largo) partes.push(`Largo ${formatNumero(largo)} mm`);
  return partes.join(" · ");
}

function Condicion({ clave, valor }: { clave: string; valor: string }) {
  return (
    <View style={s.condicion}>
      <Text style={s.condicionClave}>{clave}</Text>
      <Text style={s.condicionValor}>{valor}</Text>
    </View>
  );
}

export function CotizacionPDF({
  doc,
  isotipo,
  logotipo,
  fichas = [],
}: {
  doc: DocumentoCotizacion;
  isotipo: { data: Buffer; format: "png" };
  logotipo: { data: Buffer; format: "png" };
  /** Fichas de los renglones con "Adjuntar ficha": van al final, una por hoja. */
  fichas?: DatosFicha[];
}) {
  const e = doc.empresa;
  const conIva = doc.precios_con_iva;
  const contactos = [
    `${e.direccion} · ${e.ciudad}`,
    `Tel. ${e.telefono}`,
    `WA ${e.whatsapp}`,
    e.email,
    e.web,
  ].join(" · ");

  return (
    <Document title={`${doc.codigo} · NV Resortes`} author="NV Resortes" subject={`Cotización ${doc.codigo}`}>
      <Page size="A4" style={s.pagina}>
        <View fixed style={s.franjaVerde} />
        <Text
          fixed
          style={s.continua}
          render={({ pageNumber }) =>
            pageNumber > 1 ? `COTIZACIÓN ${doc.codigo} · ${doc.prospecto?.nombre ?? doc.cliente.razon_social} · CONTINUACIÓN` : ""
          }
        />

        {/* Encabezado */}
        <View style={s.encabezado}>
          <View>
            <View style={s.marca}>
              {/* eslint-disable-next-line jsx-a11y/alt-text */}
              <Image src={isotipo} style={s.isotipo} />
              {/* eslint-disable-next-line jsx-a11y/alt-text */}
              <Image src={logotipo} style={[s.logotipo, { marginLeft: 10 }]} />
            </View>
            <Text style={s.desde}>DESDE 1988 · ROSARIO, ARGENTINA</Text>
          </View>
          <View style={s.numeroBloque}>
            <Text style={[s.etiqueta, { fontSize: 8, letterSpacing: 2 }]}>COTIZACIÓN</Text>
            <Text style={s.numero}>{doc.codigo}</Text>
            <Text style={s.fechaLinea}>Fecha: {formatFechaISO(doc.fecha)}</Text>
            <Text style={s.fechaLinea}>Válida hasta: {formatFechaISO(doc.valida_hasta)}</Text>
          </View>
        </View>

        {/* Cliente */}
        <View style={s.cliente}>
          <View style={s.clienteCol}>
            <Text style={s.etiqueta}>Cliente</Text>
            {doc.prospecto ? (
              // Prospecto (todavía no es cliente del Dragon): sus datos, sin N° de cliente.
              <>
                <Text style={s.clienteNombre}>{doc.prospecto.nombre}</Text>
                {doc.prospecto.cuit ? <Text style={s.clienteDato}>CUIT {doc.prospecto.cuit}</Text> : null}
                {doc.prospecto.telefono ? <Text style={s.clienteDato}>Tel. {doc.prospecto.telefono}</Text> : null}
              </>
            ) : (
              <>
                <Text style={s.clienteNombre}>{doc.cliente.razon_social}</Text>
                {doc.cliente.codigo ? <Text style={s.clienteDato}>N° de cliente {doc.cliente.codigo}</Text> : null}
              </>
            )}
            <Text style={s.clienteDato}>Condición IVA: {etiquetaCondicion(doc.condicion_iva)}</Text>
          </View>
          <View style={s.clienteCol}>
            <Text style={s.etiqueta}>Atención</Text>
            <Text style={s.clienteNombre}>{doc.atencion || "—"}</Text>
            {doc.contacto_email ? <Text style={s.clienteDato}>{doc.contacto_email}</Text> : null}
            <Text style={s.clienteDato}>Preparó: {doc.preparo}</Text>
          </View>
        </View>

        {/* Renglones */}
        <View style={s.tabla}>
          <View style={s.filaEncabezado} fixed>
            <Text style={[s.etiqueta, s.colCodigo]}>Código</Text>
            <Text style={[s.etiqueta, s.colDescripcion]}>Descripción</Text>
            <Text style={[s.etiqueta, s.colCantidad]}>Cant.</Text>
            <Text style={[s.etiqueta, s.colPrecio]}>{conIva ? "P. unit. IVA inc." : "P. unit."}</Text>
            <Text style={[s.etiqueta, s.colSubtotal]}>Subtotal</Text>
          </View>
          {doc.renglones.map((r) => {
            // A desarrollar: la descripción ya trae las características (se
            // repiten solo si se editó y no las nombra).
            const medidas = r.a_desarrollar
              ? r.descripcion.includes(caracteristicasTexto(r, formatNumero))
                ? ""
                : caracteristicasTexto(r, formatNumero)
              : medidasTexto(r.carrera, r.largo);
            const cambios = r.a_desarrollar && r.codigo_base && r.cambios?.length
              ? `Cambia respecto de ${r.codigo_base}: ${r.cambios.map((c) => NOMBRE_CAMBIO[c] ?? c).join(", ")}`
              : "";
            const observaciones = observacionesPdf(doc, r);
            const p = precioMostrado(r, conIva, doc.iva_pct);
            return (
              <View key={r.orden} style={s.fila} wrap={false}>
                <Text style={[r.a_desarrollar ? s.codigoDesarrollo : s.codigo, s.colCodigo]}>
                  {codigoMostrado(r, true)}
                </Text>
                <View style={s.colDescripcion}>
                  <Text>{r.descripcion}</Text>
                  {medidas ? <Text style={s.medidas}>{medidas}</Text> : null}
                  {cambios ? <Text style={s.medidas}>{cambios}</Text> : null}
                  {observaciones ? <Text style={s.medidas}>{observaciones}</Text> : null}
                </View>
                <Text style={s.colCantidad}>{formatNumero(r.cantidad)}</Text>
                <Text style={s.colPrecio}>{formatPesos(p.unitario)}</Text>
                <Text style={s.colSubtotal}>{formatPesos(p.subtotal)}</Text>
              </View>
            );
          })}
        </View>

        {/* Condiciones + totales */}
        <View style={s.pie} wrap={false}>
          <View style={s.condiciones}>
            <Text style={s.etiqueta}>Condiciones</Text>
            <Condicion clave="Precios" valor={textoPreciosPdf(doc)} />
            <Condicion
              clave="Validez"
              valor={`${doc.validez_dias} días (hasta el ${formatFechaISO(doc.valida_hasta)})`}
            />
            <Condicion clave="Plazo de entrega" valor={`${doc.plazo_entrega_dias} días`} />
            <Condicion clave="Forma de pago" valor={doc.forma_pago} />
            {doc.observaciones ? <Condicion clave="Observaciones" valor={doc.observaciones} /> : null}

            <View style={s.transferencia}>
              <Text style={[s.etiqueta, { marginBottom: 3 }]}>Datos para transferencia</Text>
              <Condicion clave="Banco" valor={e.banco} />
              <Condicion clave="Titular" valor={e.titular} />
              <Condicion clave="Cuenta" valor={e.cuenta} />
              <View style={s.condicion}>
                <Text style={s.condicionClave}>CBU</Text>
                <Text style={[s.condicionValor, s.mono, { fontWeight: 500 }]}>{e.cbu}</Text>
              </View>
              <View style={s.condicion}>
                <Text style={s.condicionClave}>Alias</Text>
                <Text style={[s.condicionValor, s.mono, { fontWeight: 700 }]}>{e.alias}</Text>
              </View>
            </View>
          </View>

          <View style={s.totales}>
            <View style={s.totalLinea}>
              <Text style={s.totalClave}>Subtotal</Text>
              <Text style={s.totalValor}>{formatPesos(doc.totales.subtotal)}</Text>
            </View>
            {doc.totales.descuento > 0 ? (
              <View style={s.totalLinea}>
                <Text style={s.totalClave}>Descuento {formatPorcentaje(doc.descuento_pct)}</Text>
                <Text style={s.totalValor}>- {formatPesos(doc.totales.descuento)}</Text>
              </View>
            ) : null}
            {!conIva ? (
              <View style={s.totalLinea}>
                <Text style={s.totalClave}>IVA {formatPorcentaje(doc.iva_pct)}</Text>
                <Text style={s.totalValor}>{formatPesos(doc.totales.iva)}</Text>
              </View>
            ) : null}
            <View style={s.totalFinal}>
              {/* "IVA incluido" en una segunda línea: en una sola se pisaba con importes grandes. */}
              <View>
                <Text style={[s.etiqueta, { fontSize: 9, color: NEGRO, fontWeight: 700 }]}>Total</Text>
                {conIva ? <Text style={[s.etiqueta, { fontSize: 7, marginTop: 1 }]}>IVA incluido</Text> : null}
              </View>
              <Text style={s.totalFinalValor}>{formatPesos(doc.totales.total)}</Text>
            </View>
          </View>
        </View>

        {/* Cierre */}
        <View style={s.cierre} wrap={false}>
          <Text style={s.cierreTexto}>
            {doc.corrige ? `Esta cotización reemplaza a la ${doc.corrige}.\n` : ""}
            Quedamos a la espera de su confirmación. ¡Muchas gracias!
          </Text>
          <Text style={s.lema}>Ingeniería en elevación para vehículos y más.</Text>
        </View>

        <Text
          fixed
          style={s.hoja}
          render={({ pageNumber, totalPages }) => {
            // Las hojas de las fichas no cuentan: "Hoja 1 de 1" es la cotización.
            const hojas = totalPages - fichas.length;
            return hojas > 1 ? `Hoja ${pageNumber} de ${hojas}` : "";
          }}
        />
        <View fixed style={s.franjaNegra}>
          <Text style={s.franjaTexto}>{contactos}</Text>
        </View>
      </Page>
      {fichas.map((f, i) => (
        <PaginaFicha key={`ficha${i}`} datos={f} pie={pieDe({ empresa_telefono: e.telefono, empresa_web: e.web })} />
      ))}
    </Document>
  );
}

/** PDF listo (Buffer) para descargar o adjuntar. Sin fichas adjuntas, igual que siempre. */
export async function generarPdfCotizacion(doc: DocumentoCotizacion): Promise<Buffer> {
  registrarFuentes();
  return renderToBuffer(
    <CotizacionPDF
      doc={doc}
      isotipo={leerLogo("nv-isotipo.png")}
      logotipo={leerLogo("nv-logotipo-negro.png")}
      fichas={fichasDeCotizacion(doc)}
    />
  );
}

export function nombreArchivoPdf(doc: DocumentoCotizacion) {
  return `${doc.codigo}.pdf`;
}
