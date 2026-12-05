/**
 * Estructura del estado de resultados (dic. 2026): costos directos sin ventas, margen directo,
 * ventas, margen bruto. Es solo presentación: margen bruto y resultado neto no cambian.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearModelo, ESCS, eerrVigente, resumenVigente } from '../motor/index.js';
import { porRubro } from '../motor/ejecucion.js';
import { datos } from './comun.js';

const modelo = crearModelo(datos);
const cerca = (a, b, msg) => assert.ok(Math.abs(a - b) < 1, `${msg}: ${a} vs ${b}`);

test('EERR: CD sin ventas, MD = NET − CD, MB = MD − VENTAS, RN igual', () => {
  for (const esc of ESCS) {
    const x = modelo.escenario(esc);
    for (const o of [x.pyg.tot, ...x.pyg.units, ...x.mensualPyG]) {
      cerca(o.CD, o.PRESTACION + o.ADM_ACADEMICA + o.UNIDADES, `${esc} CD`);
      cerca(o.MD, o.NET - o.CD, `${esc} MD`);
      cerca(o.MB, o.NET - (o.PRESTACION + o.ADM_ACADEMICA + o.UNIDADES + o.VENTAS), `${esc} MB`);
      cerca(o.RN, o.MB - o.GO + o.OTROS_INGRESOS - o.BANCARIOS - o.DA - o.OTROS_GASTOS, `${esc} RN`);
    }
  }
});

test('resultados guardados con la estructura anterior pasan a la vigente sin cambiar MB ni RN', () => {
  const viejo = () => ({ NET: 100, PRESTACION: 30, ADM_ACADEMICA: 10, UNIDADES: 5, VENTAS: 8, CD: 53, MB: 47, RN: 12 });
  const o = eerrVigente(viejo());
  assert.deepEqual([o.CD, o.MD, o.MB, o.RN], [45, 55, 47, 12]);
  assert.equal(eerrVigente(o).CD, 45, 'idempotente');
  const r = resumenVigente({ eerr: viejo(), eerrUnidades: [viejo()], mensual: [viejo(), viejo()] });
  assert.equal(r.eerr.MD, 55); assert.equal(r.eerrUnidades[0].MD, 55); assert.equal(r.mensual[1].CD, 45);
});

test('ejecución: porRubro sigue la misma estructura', () => {
  const L = [['INGRESOS', 'IB'], ['INGRESOS', 'DS'], ['PRESTACION', 'N'], ['VENTAS', 'F'], ['DIRECCION', 'F']];
  const r = porRubro(L, [1000, 100, 300, 50, 200]);
  assert.deepEqual([r.NET, r.CD, r.MD, r.MB, r.GO, r.RO, r.RN], [900, 300, 600, 550, 200, 350, 350]);
});
