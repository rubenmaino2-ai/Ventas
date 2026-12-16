// Prueba automática del cálculo de la ficha (src/lib/ficha). Es casos.mjs
// del prototipo: si algo no coincide, el cálculo está mal pasado.
//
//   npm run test:ficha

import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularDesarrollo as c } from "../src/lib/ficha/calculo.ts";
import { fichaSVG, diferenciaMedidas } from "../src/lib/ficha/dibujo.ts";
import { motivoBloqueo, faltanDibujos } from "../src/lib/ficha/validar.ts";

const r = (largo, carrera, fuerza, tc, tv, dVastago) => c({ largo, carrera, fuerza, tc, tv, dVastago });

test("control: mismas medidas que el 20017", () => {
  const x = r(495, 200, 170, "5R", "01");
  assert.deepEqual([x.carter, x.dCuerpo, x.dVastago, x.errores.length], [245, 18.5, 8, 0]);
});

test("vástago según la fuerza", () => {
  let x = r(500, 200, 900, "4R", "4R");
  assert.deepEqual([x.carter, x.dCuerpo, x.dVastago], [264, 22, 10]);
  x = r(700, 300, 1500, "14", "1R");
  assert.deepEqual([x.carter, x.dCuerpo, x.dVastago], [352, 28.3, 12.45]);
  x = r(800, 300, 1500, "14", "14", 16); // EG
  assert.deepEqual([x.carter, x.dCuerpo, x.errores.length], [464, 33, 0]);
});

test("errores y avisos", () => {
  assert.match(r(450, 200, 400, "01", "01").errores[0], /495 mm/);
  assert.match(r(500, 200, 900, "5R", "5R", 8).errores[0], /650 N/);
  assert.match(r(500, 200, 2500, "5R", "5R").errores[0], /2000 N/);
  assert.equal(r(500, 200, 400, "14", "14").avisos.length, 2); // rosca 3/8 con vástago de 8
  assert.match(r(700, 320, 1500, "1R", "1R").errores[0], /760 mm/); // GG: carrera + 60
});

test("topes de Configuración", () => {
  const x = c({ largo: 500, carrera: 200, fuerza: 700, tc: "5R", tv: "5R" }, { d8: 800, d10: 1000, d12: 2000 });
  assert.equal(x.dVastago, 8);
});

test("dibujo", () => {
  const d = { codigo: "20017", largo: 495, carrera: 200, carter: 245, fuerza: 170, dCuerpo: 18.5, dVastago: 8, tc: "5R", tv: "01" };
  const svg = fichaSVG(d, { telefono: "341-000-0000", web: "ejemplo.com.ar" });
  assert.match(svg, /Largo abierto 495/);
  assert.match(svg, /341-000-0000   ejemplo\.com\.ar/);
  assert.doesNotMatch(svg, />5R</); // el cliente ve el nombre del terminal, no el código
  assert.equal(diferenciaMedidas(d), 0);
});

test("cuándo no se puede enviar una ficha", () => {
  const ok = { largo: 495, carrera: 200, carter: 245, fuerza: 170, dCuerpo: 18.5, dVastago: 8, tc: "5R", tv: "01" };
  assert.equal(motivoBloqueo(ok), null);
  assert.match(motivoBloqueo({ ...ok, tc: "36" }), /Falta el dibujo del terminal 36/);
  assert.match(motivoBloqueo({ ...ok, carter: 270 }), /no cierran: suman 520 y el largo dice 495/);
  assert.equal(motivoBloqueo({ ...ok, carter: 249 }), null); // 4 mm: sale igual
  assert.match(motivoBloqueo({ ...ok, dCuerpo: null }), /Ø del cuerpo/);
  assert.deepEqual(faltanDibujos({ tc: "36", tv: "40" }), ["36", "40"]);
  // 17128: el cárter es más corto que la carrera, aunque la suma cierra.
  const c17128 = { largo: 575, carrera: 300, carter: 235, fuerza: 255, dCuerpo: 18.5, dVastago: 8, tc: "16", tv: "16" };
  assert.equal(motivoBloqueo(c17128), "El cárter (235) no puede ser más corto que la carrera (300). Corregilo en Producción.");
  assert.match(motivoBloqueo({ ...ok, carter: 200 }), /no puede ser más corto/); // igual también bloquea
});

test("rótula inclinada (16 y 41), como el 18039", () => {
  const d = { codigo: "18039", largo: 443, carrera: 165, carter: 240, fuerza: 400, dCuerpo: 18.5, dVastago: 8, tc: "4R", tv: "41" };
  assert.equal(motivoBloqueo(d), null);
  assert.equal(diferenciaMedidas(d), 0);
  const svg = fichaSVG(d);
  assert.match(svg, />Rótula plástica</);
  assert.match(svg, />Rótula inclinada</);
  assert.doesNotMatch(svg, /rotate\(14\)/); // el 41 va sin perno, como el 16
  assert.doesNotMatch(svg, /Perno M8x1,25 x 16, con tuerca/);
  assert.deepEqual(faltanDibujos({ tc: "16", tv: "41" }), []);
});
