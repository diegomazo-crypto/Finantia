/**
 * Ingreso por intake: cuadra con el presupuesto de cada unidad en los tres escenarios.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearModelo, ESCS, ingresosPorIntake, sum } from '../motor/index.js';
import { datos } from './comun.js';

const modelo = crearModelo(datos);

test('el ingreso por intake y modalidad cuadra con el bruto, el descuento y el neto de cada unidad', () => {
  for (const e of ESCS) {
    const p = modelo.params[e], r = modelo.run(p);
    for (const u of ingresosPorIntake(p, datos.H, modelo.metas)) {
      const x = r.units[u.unidad];
      assert.ok(Math.abs(u.bruto - x.IB) < 1, `${e} ${u.nombre} bruto`);
      assert.ok(Math.abs(u.neto - x.NET) < 1, `${e} ${u.nombre} neto`);
      assert.ok(Math.abs(sum(u.filas.map(f => f.neto)) - x.NET) < 1, `${e} ${u.nombre} filas`);
      for (const f of u.filas.filter(f => f.modalidades)) {
        assert.ok(Math.abs(sum(f.modalidades.map(m => m.bruto)) - f.bruto) < 1);
        assert.ok(Math.abs(sum(f.modalidades.map(m => m.estudiantes)) - f.estudiantes) < 1e-6);
      }
    }
  }
  const [pre] = ingresosPorIntake(modelo.params.Moderado, datos.H, modelo.metas);
  assert.equal(pre.nombre, 'Pregrado Sabaneta'); assert.equal(pre.filas[0].estudiantes, 685); assert.equal(pre.filas[0].periodos, 5);
  assert.deepEqual(pre.filas[0].modalidades.map(m => m.modalidad), ['Presencial', 'Virtual']);
  assert.ok(pre.filas[0].modalidades[0].descPct < pre.filas[0].modalidades[1].descPct);
});
