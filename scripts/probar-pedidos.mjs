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
import { armarMaterial, AVISO_DOCUMENTO_OMITIDO } from "../src/lib/pedidos/material.ts";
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
  assert.equal(observacionPedido(PED).texto, "PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas · urgente Cotrab");
  assert.deepEqual(cambiosDe([{ codigo: "20283", observacion: "360N", observacion_auto: null }]), ["20283: 360N"]);
  assert.deepEqual(cambiosDe([{ codigo: "20283", observacion: "360n", observacion_auto: "20283: 360N" }]), ["20283: 360N"]);
});

test("observación con el máximo del Dragon (50): corta el cambio, saca el transporte", () => {
  const o = observacionPedido(PED, 50);
  assert.equal(o.texto, "PED-0012 · OC 005776 · 20155G: 1000N plásticas ch…");
  assert.equal(o.texto.length, 50);
  assert.equal(o.cortada, true);
  const corto = observacionPedido({ ...PED, renglones: [{ ...PED.renglones[0], observacion: null }] }, 50);
  assert.equal(corto.texto, "PED-0012 · OC 005776 · 20155G: 1000N");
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
    observaciones: "PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas · urgente Cotrab",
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
