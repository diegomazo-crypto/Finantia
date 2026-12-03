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

test('la foto de Planeación académica puede reemplazar una parte mayor de la unidad (Barranquilla con especializaciones)', () => {
  const sin = crearModelo(datos, {}), r0 = sin.run(sin.params.Moderado).units[6];
  const foto = { unidades: { 6: { bruto: 5e9, desc: 1e9, refIB: r0.IBmodelo, refD: r0.descModelo, parte: 0.8 } } };
  const m = crearModelo(datos, { ingresoAcademico: foto }), u = m.run(m.params.Moderado).units[6];
  assert.ok(Math.abs(u.IBot - r0.IBmodelo * 0.2) < 1 && Math.abs(u.IBpa - 5e9) < 1 && u.parte === 0.8);
  assert.ok(Math.abs(m.escenario('Moderado').pyg.units[6].IB - u.IB) < 1, 'el estado de resultados usa el mismo bruto');
});
