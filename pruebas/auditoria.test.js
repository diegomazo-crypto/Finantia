/**
 * Hallazgos menores de la auditoría de supuestos (2026-12-03): M4 (el ajuste por mezcla no va a los otros ingresos)
 * y M5 (lo cargado en otros ingresos queda fijo en el Moderado aunque cambien precio o metas).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearModelo, FIXED } from '../motor/index.js';
import { otrosNoAcademicos, otrosFoto } from '../motor/presupuesto.js';
import { datos } from './comun.js';

const foto = i => { const o = otrosNoAcademicos(datos, i); const IB = datos.H.IB[i] * o.parte;
  return { bruto: IB * 1.1, desc: IB * 0.2, refIB: datos.H.IB[i] * 1.063, refD: 0.2, parte: o.parte, neto26: o.neto26, otros: otrosFoto(o) }; };

test('M4: los otros ingresos llevan su descuento real 2026E sin el ajuste por mezcla de pregrado', () => {
  assert.ok(FIXED.dMix[0] > 0 && FIXED.dMix[6] > 0);
  const m = crearModelo(datos, { ingresoAcademico: { unidades: { 0: foto(0), 6: foto(6) } } });
  for (const i of [0, 6]) {
    const u = m.run(m.params.Moderado).units[i];
    for (const c of u.compOtros) { const f = u.compOtros && foto(i).otros.find(x => x.k === c.k);
      assert.ok(Math.abs(c.ds / c.ib - f.d26) < 1e-9, `unidad ${i}, ${c.k}: ${c.ds / c.ib} vs ${f.d26}`); }
  }
  /* el cambio de puntos del escenario sí se aplica */
  const p = { ...m.params.Moderado, dpp: m.params.Moderado.dpp + 0.01 };
  const c = m.run(p).units[0].compOtros[0], f = foto(0).otros.find(x => x.k === c.k);
  assert.ok(Math.abs(c.ds / c.ib - (f.d26 + 0.01)) < 1e-9);
});

test('M5: lo cargado en otros ingresos queda fijo en el Moderado aunque cambie el precio', () => {
  const base = crearModelo(datos);
  const ref = base.run(base.params.Moderado).units[3];
  const otros = { 3: { bruto: 900e6, desc: 0.1, refIB: ref.IBmodelo, refD: ref.descModelo } };
  const m = crearModelo(datos, { ingresosOtros: otros, params: { Moderado: { price: base.params.Moderado.price + 0.02 } } });
  const u = m.run(m.params.Moderado).units[3];
  assert.ok(Math.abs(u.IBot - 900e6) < 1, `Moderado ${u.IBot}`);
  const pes = m.run(m.params.Pesimista).units[3];
  assert.ok(Math.abs(pes.IBot / 900e6 - pes.IBmodelo / u.IBmodelo) < 1e-9, 'los otros escenarios se mueven en proporción al Moderado');
});

test('M6: el flujo de caja mensual toma capex, caja inicial y caja mínima de Planeación financiera', async () => {
  const { cajaConPlaneacion, supuestosPlaneacion } = await import('../motor/planeacion.js');
  const x = crearModelo(datos).escenario('Moderado'), NET = x.presupuesto.tot.NET, caja = x.caja;
  const igual = cajaConPlaneacion(caja, NET, supuestosPlaneacion({}));
  caja.meses.forEach((m, k) => assert.ok(Math.abs(igual.meses[k].SF - m.SF) < 1e-3, 'con los valores por defecto no cambia'));
  const c = cajaConPlaneacion(caja, NET, supuestosPlaneacion({ capexPct: 0.05, cajaInicial: 1000e6, cajaMinima: 3000e6 }));
  assert.equal(c.meses[0].SI, 1000e6);
  assert.ok(Math.abs(c.meses[0].CAP - caja.meses[0].CAP - 0.01 * NET / 12) < 1e-3);
  assert.ok(Math.abs(c.saldoFinal - (1000e6 + caja.saldoFinal - caja.meses[0].SI - 0.01 * NET)) < 1);
  assert.equal(c.mesesBajoMinimo, c.meses.filter(m => m.SF < 3000e6).length);
  assert.equal(c.cajaMinima, 3000e6);
});

test('M2: con la foto de Planeación académica, la diferencia en cambio de 2026E sale de los otros ingresos', async () => {
  const { difCambioOI } = await import('../motor/presupuesto.js');
  const fx = difCambioOI(datos), tot = fx.reduce((a, b) => a + b, 0);
  assert.ok(tot > 500e6 && tot < 700e6, `diferencia en cambio 2026E ${tot}`);
  const sin = crearModelo(datos), con = crearModelo(datos, { ingresoAcademico: { unidades: { 0: foto(0) }, oiFx: fx } });
  const p = sin.params.Moderado, a = sin.run(p).units, b = con.run(p).units;
  for (const i of [1, 3, 6]) assert.ok(Math.abs(a[i].OI - b[i].OI - fx[i] * (1 + p.ipc)) < 1, `unidad ${i}`);
  assert.ok(Math.abs(con.escenario('Moderado').proyeccion.rows[2].OI - sin.escenario('Moderado').proyeccion.rows[2].OI) > 100e6, 'también en 2028–2031');
});

test('M1: con la foto de Planeación académica, quienes ganan hasta 2 SMMLV siguen el SMMLV del escenario', async () => {
  const { smPlanF } = await import('../motor/presupuesto.js');
  const sin = crearModelo(datos), con = crearModelo(datos, { ingresoAcademico: { unidades: { 0: foto(0) } } });
  const N = (m, e) => m.run(m.params[e]).tot.N, G = (m, e) => m.escenario(e).pyg.tot;
  assert.ok(Math.abs(N(sin, 'Pesimista') - N(sin, 'Optimista')) < 1, 'sin la foto, igual al Excel v21');
  assert.ok(Math.abs(N(con, 'Moderado') - N(sin, 'Moderado')) < 1, 'el Moderado (9,5 %) no cambia');
  assert.ok(N(con, 'Pesimista') > N(con, 'Moderado') && N(con, 'Moderado') > N(con, 'Optimista'));
  const ns = con.run(con.params.Pesimista).tot.N - N(sin, 'Pesimista');
  assert.ok(ns > 0 && Math.abs(ns / smPlanF(0.12) - (N(con, 'Optimista') - N(sin, 'Optimista')) / smPlanF(0.07)) < 1, 'proporcional a la variación del SMMLV');
  for (const e of ['Pesimista', 'Optimista']) assert.ok(Math.abs(G(con, e).RN - con.run(con.params[e]).tot.RN) < 1, `${e}: estado de resultados por línea = total`);
});

test('M2: el estado de resultados por línea también quita la diferencia en cambio (cuadra con el total)', async () => {
  const { difCambioOI } = await import('../motor/presupuesto.js');
  const m = crearModelo(datos, { ingresoAcademico: { unidades: { 0: foto(0) }, oiFx: difCambioOI(datos) } });
  for (const e of ['Pesimista', 'Moderado', 'Optimista']) {
    const x = m.escenario(e);
    assert.ok(Math.abs(x.pyg.tot.OTROS_INGRESOS - x.presupuesto.tot.OI) < 1, `${e} OI ${x.pyg.tot.OTROS_INGRESOS} vs ${x.presupuesto.tot.OI}`);
    assert.ok(Math.abs(x.pyg.tot.RN - x.presupuesto.tot.RN) < 1, `${e} RN`);
  }
});

test('Escuela e investigación de Sabaneta quedan en su valor de 2026E, sin incremento ni volumen, y se pueden cargar en Supuestos', () => {
  const m = crearModelo(datos, { ingresoAcademico: { unidades: { 0: foto(0) } } });
  for (const e of ['Pesimista', 'Moderado', 'Optimista']) {
    const cs = m.run(m.params[e]).units[0].compOtros, f = foto(0).otros;
    for (const k of ['Escuela', 'Otros']) assert.ok(Math.abs(cs.find(c => c.k === k).ib - f.find(c => c.k === k).b26) < 1, `${e} ${k}`);
    const d = cs.find(c => c.k === 'Derechos pecuniarios'), fd = f.find(c => c.k === 'Derechos pecuniarios');
    assert.ok(d.ib > fd.b26, 'los derechos pecuniarios sí siguen precio y estudiantes');
  }
  const r = m.run(m.params.Moderado).units[0];
  const otros = { 0: { componentes: { Escuela: { bruto: 900e6, desc: 0, refIB: r.IBmodelo, refD: r.descModelo } } } };
  const m2 = crearModelo(datos, { ingresoAcademico: { unidades: { 0: foto(0) } }, ingresosOtros: otros });
  assert.ok(Math.abs(m2.run(m2.params.Moderado).units[0].compOtros.find(c => c.k === 'Escuela').ib - 900e6) < 1);
});

test('Escuela de Barranquilla queda en su valor de 2026E', () => {
  const m = crearModelo(datos, { ingresoAcademico: { unidades: { 6: foto(6) } } });
  const c = m.run(m.params.Moderado).units[6].compOtros.find(x => x.k === 'Escuela'), f = foto(6).otros.find(x => x.k === 'Escuela');
  assert.ok(Math.abs(c.ib - f.b26) < 1);
});
