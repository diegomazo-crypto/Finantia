/**
 * Costo de prestación por periodo: cuadra con el estado de resultados (2026E y 2027)
 * y la proyección de cada familia sigue a project().
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearModelo, ESCS, cpsPorPeriodo, sum } from '../motor/index.js';
import { datos } from './comun.js';

const modelo = crearModelo(datos);
const g26 = modelo.pyg2026();
const cerca = (a, b, msg) => assert.ok(Math.abs(a - b) < 1, `${msg}: ${a} vs ${b}`);

test('el total y los grupos cuadran con el bloque de prestación en 2026E y 2027', () => {
  for (const e of ESCS) {
    const x = modelo.escenario(e), r = cpsPorPeriodo(datos, g26, x);
    assert.deepEqual(r.anios, ['2026E', '2027', '2028', '2029', '2030', '2031']);
    cerca(r.total[0], g26.tot.PRESTACION, `${e} 2026E`);
    cerca(r.total[1], x.pyg.tot.PRESTACION, `${e} 2027`);
    cerca(r.grupos.planta[1] + r.grupos.catedra[1], x.pyg.tot.n_PRESTACION, `${e} nómina y cátedra`);
    cerca(r.grupos.catedra[1], x.presupuesto.tot.C, `${e} cátedra = C del motor`);
    r.total.forEach((t, k) => cerca(t, r.grupos.planta[k] + r.grupos.catedra[k] + r.grupos.otros[k], `${e} grupos ${k}`));
    for (let k = 2; k < 6; k++) {
      const rows = x.proyeccion.rows;
      cerca(r.grupos.catedra[k] / r.grupos.catedra[k - 1], rows[k].C / rows[k - 1].C, `${e} cátedra crece como C ${k}`);
      cerca(r.grupos.planta[k] / r.grupos.planta[k - 1], rows[k].N / rows[k - 1].N, `${e} planta crece como N ${k}`);
    }
    assert.ok(r.mentores[1] <= r.grupos.catedra[1]);
  }
});

test('por unidad trae 2026E y 2027 y suma el total', () => {
  const x = modelo.escenario('Moderado'), t = cpsPorPeriodo(datos, g26, x);
  const us = [0, 1, 2, 3, 4, 5, 6].map(i => cpsPorPeriodo(datos, g26, x, i));
  us.forEach((u, i) => { assert.equal(u.anios.length, 2); cerca(u.total[1], x.pyg.units[i].PRESTACION, `unidad ${i}`); });
  cerca(sum(us.map(u => u.total[1])), t.total[1], 'suma de unidades');
});
