// Prueba automática de Pedidos recibidos: lector del chat de WhatsApp,
// armado del material para la IA (zip, planillas, documento omitido) y
// CSV para el Dragon (observación, reparto NV/PRUEBA).
//
//   npm run test:pedidos
//
// Los chats de acá son INVENTADOS con el mismo formato que los reales (los
// archivos de clientes no se suben: el repo es público).

import { test } from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { utils, write } from "xlsx";
import { leerChatWhatsapp, pareceChatWhatsapp, chatParaIA } from "../src/lib/pedidos/whatsapp-chat.ts";
import { armarMaterial, AVISO_DOCUMENTO_OMITIDO, detectarTipo } from "../src/lib/pedidos/material.ts";
import { ESQUEMA_LECTURA, normalizarLectura } from "../src/lib/pedidos/lectura-ia.ts";
import { armarArchivosPedido, observacionPedido, cambiosDe } from "../src/lib/pedidos/csv.ts";

const CHAT = [
  "[12/10/26, 9:01:02 AM] Comercial Pérez: Los mensajes y las llamadas están cifrados de extremo a extremo. Solo las personas en este chat pueden leerlos.",
  "[12/10/26, 9:05:10 AM] Comercial Pérez: Hola, la factura de noviembre ya está pagada",
  "[12/17/26, 6:35:24 PM] Comercial Pérez: Buenas, te paso el pedido",
  "2 del que me cotizaste",
  "urgente",
  "[12/17/26, 6:40:00 PM] Tú: Dale, el 20155G a $65.000",
  "[12/17/26, 7:02:11 PM] +54 9 11 5555-1234: <documento omitido>",
  "[12/18/26, 12:00:00 AM] Comercial Pérez: Este mensaje no es compatible con WhatsApp Web.",
].join("\n");

test("chat: fechas mes/día/año, AM/PM, varias líneas, NV y sistema", () => {
  const c = leerChatWhatsapp(CHAT);
  assert.equal(c.mensajes.length, 4); // sin las dos líneas de sistema
  const pedido = c.mensajes[1];
  assert.equal(pedido.fecha, "2026-12-17");
  assert.equal(pedido.hora, "18:35");
  assert.equal(pedido.texto, "Buenas, te paso el pedido\n2 del que me cotizaste\nurgente");
  assert.equal(c.mensajes[2].deNV, true);
  assert.equal(c.mensajes[3].omitido, true);
  assert.equal(c.documentoOmitido, true);
  assert.deepEqual(c.remitentesCliente, ["Comercial Pérez", "+54 9 11 5555-1234"]);
  assert.deepEqual(c.telefonos, ["+54 9 11 5555-1234"]);
  const medianoche = leerChatWhatsapp("[12/18/26, 12:05:00 AM] Ana: hola").mensajes[0];
  assert.deepEqual([medianoche.fecha, medianoche.hora], ["2026-12-18", "00:05"]);
});

test("chat: texto para la IA marca a NV", () => {
  const t = chatParaIA(leerChatWhatsapp(CHAT));
  assert.match(t, /\[2026-12-17 18:40\] NV \(nosotros\): Dale, el 20155G/);
  assert.match(t, /CLIENTE Comercial Pérez: Buenas/);
  assert.equal(pareceChatWhatsapp(CHAT), true);
  assert.equal(pareceChatWhatsapp("Hola, mandame 3 del 16004"), false);
});

test("chat con espacios raros de WhatsApp antes de PM", () => {
  const c = leerChatWhatsapp("\u200e[1/5/27, 10:15:00\u202fPM] Ana: hola\n[1/5/27, 10:16:00\u202fPM] Ana: chau");
  assert.equal(c.mensajes[0].fecha, "2027-01-05");
  assert.equal(c.mensajes[0].hora, "22:15");
});

test("zip: usa chat.txt (no el .md) y avisa el documento omitido sin PDF", () => {
  const zip = zipSync({ "chat.txt": strToU8(CHAT), "chat.md": strToU8(CHAT) });
  const m = armarMaterial([{ nombre: "WhatsApp Chat.zip", tipo: "application/zip", clase: "chat", datos: zip }], null);
  assert.equal(m.bloques.filter((b) => b.type === "text").length, 1);
  assert.deepEqual(m.avisos.map((a) => a.texto), [AVISO_DOCUMENTO_OMITIDO]);
  assert.equal(m.pistas.contacto_whatsapp, "Comercial Pérez");
  assert.deepEqual(m.pistas.telefonos, ["+54 9 11 5555-1234"]);
});

test("zip + PDF de la OC: no avisa", () => {
  const zip = zipSync({ "chat.txt": strToU8(CHAT) });
  const pdf = strToU8("%PDF-1.4 prueba");
  const m = armarMaterial(
    [
      { nombre: "chat.zip", tipo: null, clase: "chat", datos: zip },
      { nombre: "OC 005776.pdf", tipo: "application/pdf", clase: "pdf", datos: pdf },
    ],
    null
  );
  assert.equal(m.avisos.length, 0);
  assert.ok(m.bloques.some((b) => b.type === "document"));
});

test("planilla → tabla de texto", () => {
  const libro = utils.book_new();
  utils.book_append_sheet(libro, utils.aoa_to_sheet([["Código", "Cant"], ["TA16004", 10], ["TA16072", 6]]), "Pedido");
  const datos = new Uint8Array(write(libro, { type: "array", bookType: "xlsx" }));
  const m = armarMaterial([{ nombre: "pedido.xlsx", tipo: null, clase: "planilla", datos }], null);
  assert.match(m.bloques[0].text, /TA16004 \| 10/);
});

test("HEIC sin copia JPG: avisa; con copia: imagen", () => {
  const sin = armarMaterial([{ nombre: "hoja.HEIC", tipo: "image/heic", clase: "imagen", datos: new Uint8Array(3) }], null);
  assert.equal(sin.bloques.length, 0);
  assert.equal(sin.avisos[0].nivel, "amarillo");
  const con = armarMaterial([{ nombre: "hoja.heic", tipo: "image/heic", clase: "imagen", datos: new Uint8Array(3), lectura: new Uint8Array(3) }], null);
  assert.equal(con.bloques[1].type, "image");
});

// Chat inventado con la forma del de WhatsApp Web (BOM y LRM incluidos), sin fotos.
const CHAT_CORTO = [
  "\uFEFF[12/18/26, 2:07:56 PM] Metalúrgica Inventada SA: Hola Rubén, te habla Juan",
  "[12/18/26, 2:08:13 PM] Metalúrgica Inventada SA: Necesito 100 amortiguadores 22029 300 N",
  "[12/18/26, 4:10:52\u202FPM] Tú: Hola Juan, dale ya lo paso",
].join("\n");
// WhatsApp Web guarda sin comprimir (store): level 0.
const ZIP_WEB = zipSync({ "chat.txt": strToU8(CHAT_CORTO), "chat.md": strToU8(CHAT_CORTO) }, { level: 0 });

for (const [como, nombre, tipo] of [
  ["Windows (x-zip-compressed)", "Metalúrgica Inventada SA.zip", "application/x-zip-compressed"],
  ["Android (application/zip)", "Metalúrgica Inventada SA.zip", "application/zip"],
  ["sin tipo", "Metalúrgica Inventada SA (1).zip", null],
  ["octet-stream y sin extensión", "chat", "application/octet-stream"],
]) {
  test(`zip de WhatsApp desde ${como}: se descomprime y va como texto`, () => {
    const m = armarMaterial([{ nombre, tipo, clase: "chat", datos: ZIP_WEB }], null);
    assert.equal(m.bloques.length, 1);
    assert.equal(m.bloques[0].type, "text");
    assert.match(m.bloques[0].text, /chat de WhatsApp/);
    assert.match(m.bloques[0].text, /100 amortiguadores 22029 300 N/);
    assert.deepEqual(m.avisos, []);
    assert.equal(m.pistas.contacto_whatsapp, "Metalúrgica Inventada SA");
  });
}

test(".txt suelto (text/plain, sin tipo): se lee como chat", () => {
  for (const tipo of ["text/plain", "", null]) {
    const m = armarMaterial([{ nombre: "WhatsApp Chat.txt", tipo, clase: "chat", datos: strToU8(CHAT_CORTO) }], null);
    assert.equal(m.bloques.length, 1);
    assert.match(m.bloques[0].text, /chat de WhatsApp/);
  }
});

test("nunca va a la IA un tipo que no acepta (solo texto, PDF e imágenes jpg/png/gif/webp)", () => {
  const raros = [
    { nombre: "x.zip", tipo: "application/x-zip-compressed", clase: "chat", datos: ZIP_WEB },
    { nombre: "x.docx", tipo: null, clase: "otro", datos: zipSync({ "word/document.xml": strToU8("<w/>") }) },
    { nombre: "audio.opus", tipo: "audio/ogg", clase: "otro", datos: new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0]) },
    { nombre: "foto.heic", tipo: "image/heic", clase: "imagen", datos: new Uint8Array(12) },
  ];
  const m = armarMaterial(raros, null);
  for (const b of m.bloques) {
    assert.ok(b.type === "text" || b.type === "document" || b.type === "image");
    if (b.type === "document") assert.equal(b.source.media_type, "application/pdf");
    if (b.type === "image") assert.ok(["image/jpeg", "image/png", "image/gif", "image/webp"].includes(b.source.media_type));
  }
});

test("detectar por contenido: PDF, JPG y zip con nombre o tipo equivocado", () => {
  assert.equal(detectarTipo("oc", null, strToU8("%PDF-1.7 ...")).clase, "pdf");
  assert.deepEqual(detectarTipo("foto.png", "image/png", new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), { clase: "imagen", media: "image/jpeg" });
  assert.equal(detectarTipo("pedido.txt", "text/plain", ZIP_WEB).clase, "zip");
  assert.equal(detectarTipo("pedido.xlsx", null, ZIP_WEB).clase, "planilla");
  assert.equal(detectarTipo("viejo.xls", "application/vnd.ms-excel", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1])).clase, "planilla");
  const heic = new Uint8Array([0, 0, 0, 24, ...strToU8("ftypheic")]);
  assert.equal(detectarTipo("IMG_1234", null, heic).clase, "heic");
});

test("zip dañado o chat vacío: mensaje claro, nada a la IA", () => {
  const roto = armarMaterial([{ nombre: "chat.zip", tipo: "application/zip", clase: "chat", datos: ZIP_WEB.subarray(0, 40) }], null);
  assert.equal(roto.bloques.length, 0);
  assert.match(roto.avisos[0].texto, /No se pudo descomprimir el \.zip/);
  const vacio = armarMaterial([{ nombre: "chat.zip", tipo: "application/zip", clase: "chat", datos: zipSync({ "chat.txt": strToU8("  \n") }) }], null);
  assert.equal(vacio.bloques.length, 0);
  assert.match(vacio.avisos[0].texto, /El chat exportado está vacío/);
});

test("esquema de la IA dentro de los límites de la API (tipos unión ≤ 16, opcionales ≤ 24)", () => {
  let uniones = 0;
  let opcionales = 0;
  const recorrer = (nodo) => {
    if (!nodo || typeof nodo !== "object") return;
    if (Array.isArray(nodo.type) || nodo.anyOf) uniones++;
    if (nodo.properties) {
      const req = new Set(nodo.required ?? []);
      for (const [k, v] of Object.entries(nodo.properties)) {
        if (!req.has(k)) opcionales++;
        recorrer(v);
      }
    }
    if (nodo.items) recorrer(nodo.items);
  };
  recorrer(ESQUEMA_LECTURA);
  assert.ok(uniones <= 16, `tipos unión: ${uniones}`);
  assert.ok(opcionales <= 24, `opcionales: ${opcionales}`);
});

test("lectura de la IA: vacíos y números ausentes pasan a null", () => {
  const r = normalizarLectura({
    tipo: "pedido",
    cliente_pistas: { razon_social: "", emails: [], telefonos: [""], contacto: "Juan", contacto_whatsapp: "Metalúrgica Inventada SA", cuit: "" },
    oc_numero: "",
    fecha_pedido: "2026-12-18",
    fecha_entrega: "",
    urgente: false,
    transporte: "",
    renglones: [
      { texto_original: "Necesito 100 amortiguadores 22029 300 N", codigo_nv: "22029", codigo_cliente: "", oem: "", descripcion: "amortiguadores",
        cantidad: 100, fuerza_n: 300, terminales_texto: "", cambio_pedido: "", confianza: "alta" },
    ],
    notas: ["Saludo: te habla Juan"],
  });
  assert.equal(r.oc_numero, null);
  assert.equal(r.cliente_pistas.razon_social, null);
  assert.deepEqual(r.cliente_pistas.telefonos, []);
  const g = r.renglones[0];
  assert.equal(g.codigo_nv, "22029");
  assert.equal(g.cantidad, 100);
  assert.equal(g.fuerza_n, 300);
  assert.equal(g.precio_unitario, null);
  assert.equal(g.largo_mm, null);
  assert.equal(g.cambio_pedido, null);
});

const PED = {
  codigo: "PED-0012",
  cliente_codigo: "561089",
  oc_numero: "005776",
  fecha_entrega: "2026-12-30",
  urgente: true,
  transporte: "Cotrab",
  observacion: null,
  descuento_pct: 0,
  renglones: [
    { orden: 1, codigo: "20155G", cantidad_nv: 1, cantidad_prueba: 1, precio: 65000, observacion: "plásticas chinas", observacion_auto: "20155G: 1000N" },
  ],
};

test("observación: PED primero, OC, cambios, urgente con transporte", () => {
  assert.equal(observacionPedido(PED).texto, "PED-0012 - OC 005776 - 20155G: 1000N plasticas chinas - urgente Cotrab");
  assert.deepEqual(cambiosDe([{ codigo: "20283", observacion: "360N", observacion_auto: null }]), ["20283: 360N"]);
  assert.deepEqual(cambiosDe([{ codigo: "20283", observacion: "360n", observacion_auto: "20283: 360N" }]), ["20283: 360N"]);
});

test("observación con el máximo del Dragon (50): corta el cambio, saca el transporte", () => {
  const o = observacionPedido(PED, 50);
  assert.equal(o.texto, "PED-0012 - OC 005776 - 20155G: 1000N plasticas...");
  assert.equal(o.texto.length, 49);
  assert.equal(o.cortada, true);
  const corto = observacionPedido({ ...PED, renglones: [{ ...PED.renglones[0], observacion: null }] }, 50);
  assert.equal(corto.texto, "PED-0012 - OC 005776 - 20155G: 1000N");
  assert.equal(corto.cortada, true); // "urgente Cotrab" no entró
  assert.equal(observacionPedido({ ...PED, oc_numero: null, transporte: null, urgente: false, renglones: [] }, 50).cortada, false);
  assert.equal(observacionPedido(PED, 12).texto, "PED-0012");
});

test("CSV 50/50: dos archivos con la misma observación", () => {
  const r = armarArchivosPedido(PED, "20261219");
  assert.deepEqual(r.archivos.map((a) => a.nombre), ["PED-0012-NV.csv", "PED-0012-PRUEBA.csv"]);
  assert.deepEqual(r.archivos[0].lineas[0], {
    fechaPedido: "20261219",
    cliente: "561089",
    codigo: "20155G",
    cantidad: 1,
    fechaEntrega: "20261230",
    precioUnitario: 65000,
    observaciones: "PED-0012 - OC 005776 - 20155G: 1000N plasticas chinas - urgente Cotrab",
    descuentoPct: 0,
  });
});

test("CSV solo NV: un archivo", () => {
  const r = armarArchivosPedido({ ...PED, renglones: [{ ...PED.renglones[0], cantidad_nv: 2, cantidad_prueba: 0 }] }, "20261219");
  assert.deepEqual(r.archivos.map((a) => a.nombre), ["PED-0012-NV.csv"]);
  assert.throws(() => armarArchivosPedido({ ...PED, cliente_codigo: null }, "20261219"), /cliente/);
});

// ---------------------------------------------------------------------
// Casilla de mail (etapa 2). Mails inventados.
// ---------------------------------------------------------------------
import {
  adjuntoIgnorado,
  claseAdjunto,
  remitenteOriginal,
  pistasMail,
  limpiarEmails,
  partirCitado,
  mailParaIA,
} from "../src/lib/pedidos/mail.ts";

const CASILLA = "pedidos.resortesnv@gmail.com";

const REENVIO_OUTLOOK = [
  "Te paso la OC de Vassalli",
  "",
  "Saludos, Juan",
  "",
  "-----Mensaje original-----",
  "De: Natalia Pérez [mailto:nperez@vassalli.com.ar]",
  "Enviado el: jueves, 18 de diciembre de 2026 10:15",
  "Para: Ventas NV <ventas@resortesnv.com.ar>",
  "Asunto: OC 128803",
  "",
  "Adjunto OC 128803.",
].join("\n");

const REENVIO_GMAIL = [
  "---------- Forwarded message ---------",
  "De: Compras Quiromed <compras@quiromed.com.ar>",
  "Date: mié, 17 dic 2026 a las 16:02",
  "Subject: OC 17620",
  "To: <juan@resortesnv.com.ar>",
  "",
  "Buenas tardes, adjunto la orden de compra 17620.",
].join("\n");

const RESPUESTA = [
  "Confirmo, mandame 4 del que me cotizaste.",
  "",
  "El jue, 18 dic 2026 a las 9:30, Ventas NV <ventas@resortesnv.com.ar>",
  "escribió:",
  "> Te cotizamos el 20155G a $65.000 + IVA.",
  ">",
  "> El mié, 17 dic 2026, Pepe <pepe@taller.com.ar> escribió:",
  ">> ¿Tienen resorte para Sandero?",
].join("\n");

test("mail: adjuntos de firma (< 5 KB) y .p7s no se suben", () => {
  assert.equal(adjuntoIgnorado({ nombre: "image001.jpg", tipo: "image/jpeg", tamano: 3100 }), true);
  assert.equal(adjuntoIgnorado({ nombre: "foto-oc.jpg", tipo: "image/jpeg", tamano: 180_000 }), false);
  assert.equal(adjuntoIgnorado({ nombre: "OC 128803.pdf", tipo: "application/pdf", tamano: 2000 }), false);
  assert.equal(adjuntoIgnorado({ nombre: "smime.p7s", tipo: "application/pkcs7-signature", tamano: 4000 }), true);
  assert.equal(claseAdjunto("Pedido.xlsx", null), "planilla");
  assert.equal(claseAdjunto("scan", "application/pdf"), "pdf");
});

test("mail: remitente original de un reenvío (Outlook, Gmail) y de una respuesta", () => {
  assert.equal(remitenteOriginal(REENVIO_OUTLOOK, CASILLA), "nperez@vassalli.com.ar");
  assert.equal(remitenteOriginal(REENVIO_GMAIL, CASILLA), "compras@quiromed.com.ar");
  // "El … escribió:" en dos líneas; el de NV se saltea → el cliente del hilo.
  assert.equal(remitenteOriginal(RESPUESTA, CASILLA), "pepe@taller.com.ar");
  assert.equal(remitenteOriginal("Hola, sin reenvío", CASILLA), null);
});

test("mail: pistas del cliente (directo, reenviado por NV, dominio genérico)", () => {
  const base = { de_nombre: null, para: CASILLA, asunto: "OC", fecha: null, cuerpo: "" };
  assert.deepEqual(pistasMail({ ...base, de: "nperez@vassalli.com.ar", reenviado: false, remitente_original: null }, CASILLA), {
    emails: ["nperez@vassalli.com.ar"],
    dominios: ["vassalli.com.ar"],
  });
  assert.deepEqual(
    pistasMail({ ...base, de: "juan@resortesnv.com.ar", reenviado: true, remitente_original: "compras@quiromed.com.ar" }, CASILLA),
    { emails: ["compras@quiromed.com.ar"], dominios: ["quiromed.com.ar"] }
  );
  // Gmail: el mail sirve, el dominio no.
  assert.deepEqual(pistasMail({ ...base, de: "pepe.taller@gmail.com", reenviado: false, remitente_original: null }, CASILLA), {
    emails: ["pepe.taller@gmail.com"],
    dominios: [],
  });
  // Reenviado sin encontrar el original: no hay pista (nunca el de NV).
  assert.deepEqual(pistasMail({ ...base, de: "juan@resortesnv.com.ar", reenviado: true, remitente_original: null }, CASILLA), {
    emails: [],
    dominios: [],
  });
  assert.deepEqual(
    limpiarEmails(["Compras@Quiromed.com.ar", CASILLA, "juan@resortesnv.com.ar", "juan.nv@gmail.com"], CASILLA, ["juan.nv@gmail.com"]),
    ["compras@quiromed.com.ar"]
  );
});

test("mail: lo nuevo arriba, el hilo citado aparte", () => {
  const r = partirCitado(RESPUESTA);
  assert.equal(r.nuevo, "Confirmo, mandame 4 del que me cotizaste.");
  assert.ok(r.citado.startsWith("El jue, 18 dic 2026"));
  const f = partirCitado(REENVIO_GMAIL);
  assert.equal(f.nuevo, "");
  assert.ok(f.citado.includes("orden de compra 17620"));
  assert.equal(partirCitado(REENVIO_OUTLOOK).nuevo, "Te paso la OC de Vassalli\n\nSaludos, Juan");
  assert.deepEqual(partirCitado("Solo texto"), { nuevo: "Solo texto", citado: "" });
});

test("mail: texto para la IA con encabezado, aviso de reenvío y cuerpo primero", () => {
  const t = mailParaIA({
    de: "juan@resortesnv.com.ar",
    de_nombre: "Juan",
    para: CASILLA,
    asunto: "Fwd: OC 17620",
    fecha: "2026-12-18T13:00:00.000Z",
    cuerpo: REENVIO_GMAIL,
    reenviado: true,
    remitente_original: "compras@quiromed.com.ar",
  });
  assert.ok(t.startsWith("De: Juan <juan@resortesnv.com.ar>\nPara: "));
  assert.ok(t.includes("el cliente es el remitente original compras@quiromed.com.ar"));
  const m = armarMaterial([], t, { titulo: "Mail", primero: true });
  assert.equal(m.bloques[0].type, "text");
  assert.ok(m.bloques[0].text.startsWith("--- Mail ---\nDe: Juan"));
});

// Word inventado: encabezado con la OC, un párrafo y la tabla de renglones.
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (t) => `<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const celda = (t) => `<w:tc><w:tcPr><w:tcW w:w="2000"/></w:tcPr>${p(t)}</w:tc>`;
const fila = (...cs) => `<w:tr><w:trPr/>${cs.map(celda).join("")}</w:tr>`;
function wordInventado() {
  return zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "word/document.xml": strToU8(
      `<?xml version="1.0"?><w:document ${W}><w:body>` +
        p("Orden de Compra N&#176; 4521") +
        `<w:p><w:r><w:t>Entrega:</w:t></w:r><w:r><w:tab/><w:t>20/01/2027</w:t></w:r></w:p>` +
        `<w:tbl><w:tblPr><w:tblW w:w="5000"/></w:tblPr>` +
        fila("Código", "Descripción", "Cant.", "Precio") +
        fila("20155G", "Resorte gas 300N &amp; rótula", "10", "65.000") +
        fila("16004", "Resorte gas", "4", "") +
        `</w:tbl>` +
        p("Firma: Compras") +
        `</w:body></w:document>`
    ),
    "word/header1.xml": strToU8(`<w:hdr ${W}>${p("Metalúrgica Ejemplo S.A. - CUIT 30-11111111-1")}</w:hdr>`),
    "word/header2.xml": strToU8(`<w:hdr ${W}>${p("Metalúrgica Ejemplo S.A. - CUIT 30-11111111-1")}</w:hdr>`),
  });
}

test("word: .docx a texto con encabezado y la tabla fila por fila", () => {
  const datos = wordInventado();
  assert.deepEqual(detectarTipo("OC 4521.docx", null, datos), { clase: "word" });
  assert.deepEqual(detectarTipo("OC.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", datos), { clase: "word" });
  const m = armarMaterial([{ nombre: "OC 4521.docx", tipo: null, clase: "otro", datos }], null);
  assert.equal(m.avisos.length, 0);
  const t = m.bloques[0].text;
  assert.match(t, /documento de Word/);
  assert.match(t, /\[Encabezado\]\nMetalúrgica Ejemplo S\.A\. - CUIT 30-11111111-1/);
  assert.equal(t.match(/Metalúrgica/g).length, 1, "el encabezado repetido va una vez");
  assert.match(t, /Orden de Compra N° 4521/);
  assert.match(t, /Entrega: 20\/01\/2027/);
  assert.match(t, /Código \| Descripción \| Cant\. \| Precio\n20155G \| Resorte gas 300N & rótula \| 10 \| 65\.000\n16004 \| Resorte gas \| 4 \| \n/);
  assert.match(t, /Firma: Compras$/);
});

test("word: sin extensión, dentro de un zip, y .doc viejo con aviso", () => {
  const datos = wordInventado();
  const sinNombre = armarMaterial([{ nombre: "adjunto", tipo: "application/octet-stream", clase: "otro", datos }], null);
  assert.match(sinNombre.bloques[0].text, /20155G \| Resorte gas/);
  const zip = zipSync({ "WhatsApp Chat.txt": strToU8(CHAT), "OC.docx": datos });
  const enZip = armarMaterial([{ nombre: "chat.zip", tipo: "application/zip", clase: "chat", datos: zip }], null);
  assert.ok(enZip.bloques.some((b) => b.type === "text" && /16004 \| Resorte gas \| 4/.test(b.text)));
  const doc = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
  const viejo = armarMaterial([{ nombre: "OC.doc", tipo: "application/msword", clase: "otro", datos: doc }], null);
  assert.equal(viejo.bloques.length, 0);
  assert.match(viejo.avisos[0].texto, /Word viejo \(\.doc\).*\.docx o PDF/);
});

test("word: .odt (LibreOffice) con tabla", () => {
  const xml =
    `<office:document-content><office:body><office:text>` +
    `<text:h>Pedido 77</text:h><text:p>Cliente: <text:span>Taller Ejemplo</text:span></text:p>` +
    `<table:table><table:table-column/><table:table-row><table:table-cell><text:p>20155G</text:p></table:table-cell>` +
    `<table:table-cell><text:p>6</text:p></table:table-cell></table:table-row></table:table>` +
    `</office:text></office:body></office:document-content>`;
  const datos = zipSync({ mimetype: strToU8("application/vnd.oasis.opendocument.text"), "content.xml": strToU8(xml) });
  const m = armarMaterial([{ nombre: "pedido.odt", tipo: null, clase: "otro", datos }], null);
  assert.match(m.bloques[0].text, /Pedido 77\nCliente: Taller Ejemplo\n\n20155G \| 6/);
});

// Gemini con la respuesta de Google simulada (sin red ni clave real).
import { leerConGemini, partesGemini } from "../src/lib/pedidos/lectura-gemini.ts";
import { leerPedidoConIA } from "../src/lib/pedidos/ia.ts";

function simularGoogle(respuestas) {
  const pedidos = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    pedidos.push({ url: String(url), init, cuerpo: JSON.parse(init.body) });
    const r = respuestas.shift();
    return new Response(JSON.stringify(r.json), { status: r.estado ?? 200 });
  };
  return { pedidos, restaurar: () => (globalThis.fetch = original) };
}
const LECTURA_OK = {
  tipo: "pedido",
  cliente_pistas: { razon_social: "", emails: [], telefonos: [], contacto: "", contacto_whatsapp: "", cuit: "" },
  oc_numero: "4245", fecha_pedido: "", fecha_entrega: "Diciembre 2026", urgente: false, transporte: "",
  renglones: [{ texto_original: "25 | 23092", codigo_nv: "23092", codigo_cliente: "", oem: "", descripcion: "Amortiguador", cantidad: 25,
    terminales_texto: "", cambio_pedido: "", confianza: "alta" }],
  notas: [],
};
const respuestaOk = (obj) => ({ json: { candidates: [{ content: { parts: [{ text: "pensando", thought: true }, { text: JSON.stringify(obj) }] }, finishReason: "STOP" }], modelVersion: "gemini-x" } });

test("gemini: partes (texto, PDF, imagen), clave en encabezado, esquema y resultado", async () => {
  assert.deepEqual(
    partesGemini([
      { type: "text", text: "hola" },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "QQ==" } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "Qg==" } },
    ]),
    [{ text: "hola" }, { inlineData: { mimeType: "application/pdf", data: "QQ==" } }, { inlineData: { mimeType: "image/png", data: "Qg==" } }]
  );
  process.env.GEMINI_API_KEY = "clave-de-prueba";
  const g = simularGoogle([respuestaOk(LECTURA_OK)]);
  try {
    const { resultado, modelo } = await leerConGemini([{ type: "text", text: "OC 4245" }]);
    assert.equal(modelo, "gemini-x");
    assert.equal(resultado.oc_numero, "4245");
    assert.equal(resultado.renglones[0].cantidad, 25);
    assert.equal(resultado.renglones[0].precio_unitario, null);
    assert.equal(resultado.cliente_pistas.razon_social, null);
    const p = g.pedidos[0];
    assert.match(p.url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-flash-latest:generateContent$/);
    assert.ok(!p.url.includes("clave-de-prueba"), "la clave no va en la URL");
    assert.equal(p.init.headers["x-goog-api-key"], "clave-de-prueba");
    assert.ok(p.cuerpo.generationConfig.responseJsonSchema);
  } finally {
    g.restaurar();
  }
});

test("gemini: si no acepta el esquema va sin esquema; límite gratis con mensaje claro", async () => {
  process.env.GEMINI_API_KEY = "clave-de-prueba";
  let g = simularGoogle([{ estado: 400, json: { error: { status: "INVALID_ARGUMENT", message: "Invalid JSON schema" } } }, respuestaOk(LECTURA_OK)]);
  try {
    const { resultado } = await leerConGemini([{ type: "text", text: "x" }]);
    assert.equal(resultado.renglones.length, 1);
    assert.equal(g.pedidos[1].cuerpo.generationConfig.responseJsonSchema, undefined);
    assert.match(g.pedidos[1].cuerpo.systemInstruction.parts[0].text, /Respondé SOLO con un objeto JSON/);
  } finally {
    g.restaurar();
  }
  g = simularGoogle([{ estado: 400, json: { error: { status: "INVALID_ARGUMENT", message: "API key not valid" } } }]);
  try {
    await assert.rejects(leerConGemini([{ type: "text", text: "x" }]), /clave de Gemini no es válida/);
  } finally {
    g.restaurar();
  }
});

test("ia: con Gemini y sin Claude, el error es el de Gemini", async () => {
  process.env.GEMINI_API_KEY = "clave-de-prueba";
  const antes = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const noExiste = { estado: 404, json: { error: { status: "NOT_FOUND", message: "model not found" } } };
  const g = simularGoogle([noExiste, { ...noExiste }]);
  try {
    await assert.rejects(leerPedidoConIA([{ type: "text", text: "x" }]), /modelo de Gemini/);
  } finally {
    g.restaurar();
    if (antes !== undefined) process.env.ANTHROPIC_API_KEY = antes;
    delete process.env.GEMINI_API_KEY;
  }
});

test("gemini: modelo saturado → prueba el siguiente; todos saturados → mensaje de saturado", async () => {
  process.env.GEMINI_API_KEY = "clave-de-prueba";
  process.env.GEMINI_MODEL = "gemini-4-hydrogen";
  const saturado = { estado: 503, json: { error: { status: "UNAVAILABLE", message: "high demand" } } };
  let g = simularGoogle([saturado, respuestaOk(LECTURA_OK)]);
  try {
    const { resultado } = await leerConGemini([{ type: "text", text: "x" }]);
    assert.equal(resultado.oc_numero, "4245");
    assert.match(g.pedidos[0].url, /gemini-4-hydrogen:/);
    assert.match(g.pedidos[1].url, /gemini-flash-latest:/);
  } finally {
    g.restaurar();
  }
  g = simularGoogle([saturado, saturado, { estado: 404, json: { error: { status: "NOT_FOUND", message: "no" } } }]);
  try {
    await assert.rejects(leerConGemini([{ type: "text", text: "x" }]), (e) => {
      assert.match(e.detalle, /gemini-4-hydrogen 503.*gemini-flash-latest 503.*gemini-flash-lite-latest 404/);
      return true;
    });
    assert.equal(g.pedidos.length, 3, "con un 404 en la lista no hace la vuelta extra");
  } finally {
    g.restaurar();
    delete process.env.GEMINI_MODEL;
  }
});

// ---------------------------------------------------------------------
// Clientes que no son del Dragon y precios con / sin IVA (datos inventados)
// ---------------------------------------------------------------------
import { esCodigoDragon } from "../src/lib/dragon/cliente.ts";
import { armarPedidoDragon, pedidoDragonCsv } from "../src/lib/dragon/pedido.ts";
import { avisoPrecioLista, textoPreciosPdf } from "../src/lib/cotizaciones.ts";

const pedidoInventado = (codigo, cliente_codigo, cliente_razon_social = "TALLER EJEMPLO") => ({
  codigo, cliente_codigo, cliente_razon_social, oc_numero: null, fecha_entrega: "2027-01-20", urgente: false,
  transporte: null, observacion: null, descuento_pct: 0,
  renglones: [{ orden: 1, codigo: "16004", cantidad_nv: 2, cantidad_prueba: 0, precio: 10, observacion: null, observacion_auto: null }],
});
const cotizacionInventada = (codigo, razon_social = "TALLER EJEMPLO") => ({
  codigo: "COT-0900", cliente: { id: "x", codigo, razon_social }, condicion_iva: "responsable_inscripto", iva_pct: 21, descuento_pct: 0,
  renglones: [{ orden: 1, codigo_nv: "16004", a_desarrollar: false, cantidad: 2, precio_unitario: 15.5 }],
});

test("cliente del Dragon: solo números", () => {
  for (const c of ["900001", "9", " 118 ".trim(), " 900001 "]) assert.ok(esCodigoDragon(c), c);
  for (const c of ["P30", "p30", "", null, undefined, "90-1", "900001A", "9 1"]) assert.ok(!esCodigoDragon(c), String(c));
});

test("CSV: un cliente P corta con el mensaje, uno del Dragon sale igual que siempre", () => {
  const msg = "el cliente TALLER EJEMPLO (P30) es un prospecto de Gestión, no existe en el Dragon. Elegí el cliente del Dragon";
  assert.throws(() => armarArchivosPedido(pedidoInventado("PED-0900", "P30"), "20261230"), { message: msg });
  assert.throws(() => armarPedidoDragon(cotizacionInventada("P30"), "2027-01-20", "20261230"), (e) => e.message.startsWith(msg));
  assert.equal(
    pedidoDragonCsv(armarArchivosPedido(pedidoInventado("PED-0900", "900001"), "20261230").archivos[0].lineas),
    "20261230;900001;16004;2;20270120;10;PED-0900;0\r\n"
  );
  assert.equal(
    pedidoDragonCsv(armarPedidoDragon(cotizacionInventada("900001"), "2027-01-20", "20261230")),
    "20261230;900001;16004;2;20270120;15.50;COT-0900;0\r\n"
  );
});

const LISTAS = [
  { lista: "GEN", precio_neto: 1000, precio_final: 1210 },
  { lista: "VAR", precio_neto: 1001.5, precio_final: 1211.82 },
  { lista: "FINAL", precio_neto: 1500, precio_final: 1815 },
];

test("aviso de precio: sin IVA a uno que no es RI, con IVA a un RI", () => {
  assert.deepEqual(avisoPrecioLista(1001.5, "monotributista", LISTAS), { lista: "VAR", sugerido: 1211.82, conIva: true, quien: "un monotributista" });
  assert.equal(avisoPrecioLista(1001, "consumidor_final", LISTAS).lista, "VAR", "la más cercana");
  assert.equal(avisoPrecioLista(1001, "consumidor_final", LISTAS, "GEN").lista, "GEN", "gana la lista del cliente");
  assert.deepEqual(avisoPrecioLista(1815, "responsable_inscripto", LISTAS), { lista: "FINAL", sugerido: 1500, conIva: false, quien: "un Responsable Inscripto" });
  assert.ok(avisoPrecioLista(999, "exento", LISTAS), "1 peso justo entra");
  assert.equal(avisoPrecioLista(998.9, "exento", LISTAS), null);
  assert.equal(avisoPrecioLista(1211.82, "monotributista", LISTAS), null, "ya está bien");
  assert.equal(avisoPrecioLista(1001.5, "responsable_inscripto", LISTAS), null, "ya está bien");
  assert.equal(avisoPrecioLista(null, "exento", LISTAS), null);
  assert.equal(avisoPrecioLista(1210, "monotributista", [...LISTAS, { lista: "X", precio_neto: 1210, precio_final: 1464.1 }]), null,
    "si también es un precio final correcto no molesta");
});

test("PDF: Precios finales con IVA incluido para el que no es RI", () => {
  const t = (texto_precios, extra = {}) => textoPreciosPdf({ condicion_iva: "monotributista", congelada: false, texto_precios, ...extra });
  for (const x of ["", null, "Precios en pesos, IVA incluido.", "Precios en pesos, más IVA.", "Precios + IVA", "Precios finales con IVA incluido",
    "Los precios no incluyen IVA.", "Precios en pesos, IVA 21% incluido", "Precios sin I.V.A."]) {
    assert.equal(t(x), "Precios finales con IVA incluido.", String(x));
  }
  assert.equal(t("Precios en dólares más IVA."), "Precios finales con IVA incluido. Precios en dólares.");
  assert.equal(t("Precios en pesos, más IVA.", { condicion_iva: "responsable_inscripto" }), "Precios en pesos, más IVA.");
  assert.equal(t("Precios más IVA", { congelada: true }), "Precios más IVA", "lo ya enviado no cambia");
  assert.equal(t("Precios más IVA", { congelada: true, precios_finales_en_pdf: true }), "Precios finales con IVA incluido.");
});

test("CSV del Dragon: solo caracteres comunes y nunca más de 50 en la observación", () => {
  const p = { ...pedidoInventado("PED-0900", "900001"), oc_numero: "Nº 45–B", transporte: "Expreso Ñandú", urgente: true, observacion: "Ø 8 · “caño” ½ → 100 °C 😀" };
  p.renglones[0].observacion = "rótulas plásticas… según muestra";
  for (const max of [null, 50, 30]) {
    const { archivos, observacion } = armarArchivosPedido(p, "20261230", max);
    const csv = pedidoDragonCsv(archivos[0].lineas);
    assert.match(csv, /^[\x20-\x7e\r\n]+$/);
    assert.equal(csv.split(";")[6], observacion.trim(), "lo que se muestra es lo que va");
    if (max) assert.ok(observacion.length <= max, observacion);
    assert.match(csv, /PED-0900/);
  }
});
