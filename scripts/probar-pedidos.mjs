// Prueba automática de Pedidos recibidos: lector del chat de WhatsApp y
// archivo para el Dragon (observación, reparto NV / PRUEBA, precio vacío).
//
//   npm run test:pedidos
//
// Datos inventados (el repo es público): no usar chats ni OC reales.

import { test } from "node:test";
import assert from "node:assert/strict";
import { esChatWhatsapp, leerChatWhatsapp, chatParaIA } from "../src/lib/pedidos/chat-whatsapp.ts";
import { armarPedidoRecibidoDragon, observacionPedidoRecibido, pedidoDragonCsv } from "../src/lib/dragon/pedido.ts";

const CHAT_WEB = [
  "[12/16/26, 9:02:11 AM] Juan Cliente: Hola buen día",
  "[12/16/26, 9:03:40 AM] Tú: Hola Juan, decime",
  "[12/17/26, 6:35:24 PM] Juan Cliente: Necesito 10 del 20283",
  "pero de 360N",
  "[12/17/26, 6:36:02 PM] +54 9 11 5555-1234: ‎<documento omitido>",
  "[12/17/26, 6:37:00 PM] Juan Cliente: Los mensajes y las llamadas están cifrados de extremo a extremo.",
].join("\n");

test("chat de WhatsApp Web: fechas mes/día, NV, varias líneas, omitidos", () => {
  assert.equal(esChatWhatsapp(CHAT_WEB), true);
  const c = leerChatWhatsapp(CHAT_WEB);
  assert.equal(c.mensajes.length, 4);
  assert.equal(c.mensajes[0].fecha, "2026-12-16 09:02");
  assert.equal(c.mensajes[1].esNV, true);
  assert.equal(c.mensajes[2].fecha, "2026-12-17 18:35");
  assert.equal(c.mensajes[2].texto, "Necesito 10 del 20283\npero de 360N");
  assert.equal(c.omitidos, 1);
  assert.deepEqual(c.remitentes, ["Juan Cliente", "+54 9 11 5555-1234"]);
  assert.match(chatParaIA(c), /\[16\/12\/2026 09:03\] NV \(nosotros\): Hola Juan/);
});

test("chat del celular en castellano: día/mes", () => {
  const c = leerChatWhatsapp("17/12/26, 18:35 - Pedro: hola\n17/12/26, 18:36 - Pedro: 5 del 16004");
  assert.equal(c.mensajes[1].fecha, "2026-12-17 18:36");
  assert.equal(esChatWhatsapp("hola\nchau"), false);
});

function detalle(extra = {}) {
  const renglon = (o) => ({
    id_renglon: `r${o.orden}`,
    articulo_dragon: null,
    articulo_descripcion: null,
    observacion: null,
    observacion_auto: null,
    precio: 100,
    cantidad_nv: o.cantidad,
    cantidad_prueba: 0,
    ...o,
  });
  return {
    pedido: {
      codigo: "PED-0012",
      cliente_codigo: "382020",
      fecha_entrega: "2026-12-30",
      oc_numero: "005776",
      observacion: "urgente Cotrab",
      descuento_pct: 0,
      ...extra.pedido,
    },
    config: { dragon_obs_max: null, ...extra.config },
    renglones: extra.renglones ?? [
      renglon({
        orden: 1,
        cantidad: 4,
        producto: { codigo_nv: "20155G" },
        observacion: "1000N plásticas chinas",
        observacion_auto: "1000N",
        precio: 15.5,
      }),
      renglon({ orden: 2, cantidad: 2, producto: null, articulo_dragon: "SITER053", precio: null }),
    ],
  };
}

test("observación del pedido: PED, OC, cambios y general", () => {
  const o = observacionPedidoRecibido(detalle());
  assert.equal(o.texto, "PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas · urgente Cotrab");
  assert.deepEqual(o.cortado, []);
});

test("observación con largo máximo: lo general queda afuera y se avisa", () => {
  let o = observacionPedidoRecibido(detalle({ config: { dragon_obs_max: 55 } }));
  assert.equal(o.texto, "PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas");
  assert.deepEqual(o.cortado, ["urgente Cotrab"]);
  // Si un cambio no entra, no se salta: queda afuera con todo lo que sigue.
  o = observacionPedidoRecibido(detalle({ config: { dragon_obs_max: 40 } }));
  assert.equal(o.texto, "PED-0012 · OC 005776");
  assert.deepEqual(o.cortado, ["20155G: 1000N plásticas chinas", "urgente Cotrab"]);
});

test("CSV: un archivo NV, precio con punto, sin precio vacío, descuento 0", () => {
  const a = armarPedidoRecibidoDragon(detalle(), "20261218");
  assert.equal(a.archivos.length, 1);
  assert.equal(a.archivos[0].nombre, "PED-0012-NV.csv");
  assert.equal(
    pedidoDragonCsv(a.archivos[0].lineas),
    "20261218;382020;20155G;4;20261230;15.50;PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas · urgente Cotrab;0\r\n" +
      "20261218;382020;SITER053;2;20261230;;PED-0012 · OC 005776 · 20155G: 1000N plásticas chinas · urgente Cotrab;0\r\n"
  );
});

test("CSV mitad y mitad: dos archivos", () => {
  const d = detalle({
    renglones: [
      { id_renglon: "a", orden: 1, cantidad: 7, cantidad_nv: 4, cantidad_prueba: 3, precio: 10, producto: { codigo_nv: "16004" }, articulo_dragon: null },
    ],
  });
  const a = armarPedidoRecibidoDragon(d, "20261218");
  assert.deepEqual(a.archivos.map((x) => [x.nombre, x.lineas[0].cantidad]), [
    ["PED-0012-NV.csv", 4],
    ["PED-0012-PRUEBA.csv", 3],
  ]);
});

test("CSV sin cliente o sin código: no sale", () => {
  assert.throws(() => armarPedidoRecibidoDragon(detalle({ pedido: { cliente_codigo: null } })), /cliente/);
  const d = detalle({ renglones: [{ id_renglon: "a", orden: 1, cantidad: 1, cantidad_nv: 1, cantidad_prueba: 0, producto: null, articulo_dragon: null }] });
  assert.throws(() => armarPedidoRecibidoDragon(d), /Faltan códigos/);
});
