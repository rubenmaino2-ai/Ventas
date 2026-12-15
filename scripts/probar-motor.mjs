// Prueba automática del motor del Asistente de resortes.
//
// Compara src/lib/resortes/motor.ts con los resultados del prototipo
// (casos.json) usando la misma copia del catálogo (catalogo.json). Si algo no
// coincide, el motor está mal pasado.
//
// catalogo.json y casos.json NO están en el repo (el repo es público y el
// catálogo es de NV). Se pasan por carpeta:
//
//   RESORTES_REF=/ruta/a/asistente_referencia npm run test:motor
//
// Sin la carpeta, la prueba avisa y no falla.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { resolver, conStock } from "../src/lib/resortes/motor.ts";

const REF = process.env.RESORTES_REF;
const hay = REF && fs.existsSync(path.join(REF, "catalogo.json")) && fs.existsSync(path.join(REF, "casos.json"));

if (!hay) {
  test("motor (sin datos de referencia)", { skip: "Falta RESORTES_REF con catalogo.json y casos.json" }, () => {});
} else {
  const cat = JSON.parse(fs.readFileSync(path.join(REF, "catalogo.json"), "utf8"));
  const casos = JSON.parse(fs.readFileSync(path.join(REF, "casos.json"), "utf8"));

  // Lo mismo que trae casos.json: x redondeado al mm, fuerzas en el borde con 1 decimal.
  const resumen = (o) =>
    o && {
      cod: o.cod,
      n: o.n,
      f: o.f,
      l: o.l,
      s: o.s,
      a: o.a,
      y: o.y,
      x: Math.round(o.x),
      cierra_N: Math.round(o.cierra * 10) / 10,
      abre_N: Math.round(o.abre * 10) / 10,
    };

  for (const c of casos.resolver) {
    test(`resolver: ${c.nombre}`, () => {
      const r = resolver(c.entrada, cat);
      assert.deepEqual(r.opciones.map(resumen), c.opciones);
      assert.deepEqual(resumen(r.ideal), c.ideal);
    });
  }

  // Stock: se prueba sobre el cajón que queda vertical (100 cm, 30 kg, 40 cm).
  const cajon = casos.resolver.find((c) => c.nombre.startsWith("cajon, queda vertical")).entrada;
  for (const c of casos.conStock) {
    test(`conStock: ${c.codigo}`, () => {
      const fila = cat.find((x) => x[0] === c.codigo);
      assert.ok(fila, `No está ${c.codigo} en el catálogo`);
      const r = conStock(cajon, fila, cat);
      assert.equal(r.ok, c.ok);
      if (r.ok) {
        assert.equal(r.min, c.min);
        assert.deepEqual(resumen(r.mejor), c.mejor);
      } else {
        assert.equal(r.motivo, c.motivo);
      }
      const sirveActual = r.ok && (r.mejor.cod !== null || r.actual !== null);
      assert.equal(sirveActual, c.sirve_con_carga_actual);
    });
  }
}
