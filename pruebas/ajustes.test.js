/* Ajustes por rubro: valor definitivo o variación % sobre la regla, por línea y unidad. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { crearModelo, ESCS } from '../motor/index.js';
import { validarSupuestos } from '../servidor/presupuesto/servicio.js';

const datos = JSON.parse(readFileSync(new URL('../datos/base2026.json', import.meta.url)));
const L = datos.L;
const linea = (code, i) => L.findIndex(l => l[1] === code && l[3][i] > 0);

test('un valor definitivo reemplaza la línea en todos los escenarios y cuadra con el estado de resultados', () => {
  const liF = linea('F', 0), liC = linea('C', 0), liV = linea('VN', 0);
  const base = crearModelo(datos, {});
  const m = crearModelo(datos, { ajustesRubro: { [`${liF}.0`]: { modo: 'valor', valor: 123e6, nota: 'contrato' }, [`${liC}.0`]: { modo: 'pct', valor: -0.1, nota: 'negociación' }, [`${liV}.0`]: { modo: 'pct', valor: 0.05, nota: 'x' } } });
  for (const e of ESCS) {
    const g0 = base.escenario(e).pyg, x = m.escenario(e), g = x.pyg;
    assert.ok(Math.abs(g.units[0].ln[liF] - 123e6) < 1, 'valor definitivo igual en ' + e);
    assert.ok(Math.abs(g.units[0].ln[liC] / g0.units[0].ln[liC] - 0.9) < 1e-9, '−10% sobre la regla');
    assert.ok(Math.abs(g.units[0].ln[liV] / g0.units[0].ln[liV] - 1.05) < 1e-9, '+5% sobre la regla');
    const d = (g.units[0].ln[liF] - g0.units[0].ln[liF]) + (g.units[0].ln[liC] - g0.units[0].ln[liC]) + (g.units[0].ln[liV] - g0.units[0].ln[liV]);
    assert.ok(Math.abs((g0.tot.EBITDA - g.tot.EBITDA) - d) < 1, 'el EBITDA baja exactamente lo ajustado');
    assert.ok(Math.abs(x.presupuesto.tot.EBITDA - g.tot.EBITDA) < 1, 'el cálculo por unidad y el estado de resultados cuadran');
    for (const li of L.keys()) if (![liF, liC, liV].includes(li)) assert.ok(Math.abs(g.units[0].ln[li] - g0.units[0].ln[li]) < 1, 'las demás líneas no cambian');
  }
});

test('validación de los ajustes por rubro', () => {
  assert.doesNotThrow(() => validarSupuestos({ ajustesRubro: { '12.0': { modo: 'valor', valor: 1e6, nota: 'contrato' }, '3.6': null } }));
  assert.throws(() => validarSupuestos({ ajustesRubro: { '12.0': { modo: 'valor', valor: 1e6 } } }), /nota es obligatoria/);
  assert.throws(() => validarSupuestos({ ajustesRubro: { '12.9': { modo: 'pct', valor: 0.1, nota: 'abc' } } }), /línea.unidad/);
  assert.throws(() => validarSupuestos({ ajustesRubro: { '12.0': { modo: 'pct', valor: 9, nota: 'abc' } } }), /variación/);
});
