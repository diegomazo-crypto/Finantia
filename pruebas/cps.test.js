/**
 * Costo de prestación por periodo: cuadra con el estado de resultados (2026E y 2027)
 * y la proyección de cada familia sigue a project().
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearModelo, ESCS, FIXED, PERIODOS_ACAD, costoGrupoCatedra, costoGrupoDia, cpsPorPeriodo, cpsPorPeriodoAcademico, sum } from '../motor/index.js';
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

test('por periodo académico cuadra con el costo de prestación 2027 de Pregrado y Barranquilla', () => {
  for (const e of ESCS) {
    const x = modelo.escenario(e);
    for (const u of [0, 6]) {
      const r = cpsPorPeriodoAcademico(datos, x, u);
      assert.equal(r.periodos.length, 5);
      cerca(sum(r.total), x.pyg.units[u].PRESTACION, `${e} unidad ${u}`);
      cerca(sum(r.grupos.catedra), x.presupuesto.units[u].C, `${e} cátedra ${u}`);
    }
    assert.equal(cpsPorPeriodoAcademico(datos, x, 1), null);
  }
  assert.equal(sum(PERIODOS_ACAD.nombres.map((_, k) => sum(Object.values(PERIODOS_ACAD.grupos).map(g => g[k])))), 808);
});

test('tiempo completo adicional: modelo normal (grupos al año) y Vértice (grupos del día y núcleos de la noche)', () => {
  const p = modelo.params.Moderado, tc = FIXED.tcExtraPlan[0];
  assert.equal(p.vert, 1);
  const r0 = modelo.run(p);
  assert.equal(r0.tot.ahorroTC, 0);
  /* con Vértice, Pregrado no usa gruposTC: solo Barranquilla (sin TC adicionales en el plan) */
  const r8 = modelo.run({ ...p, gruposTC: 8 });
  assert.equal(r8.units[0].ahorroTC, 0);
  /* Vértice: grupos del día salen de la cátedra; núcleos de la noche salen de los mentores */
  const rv = modelo.run({ ...p, gruposTCVdia: 5, nucleosTCVnoche: 5 });
  const dia = tc * 5 * costoGrupoDia() * (1 + p.ipc);
  cerca(r0.units[0].C - rv.units[0].C, rv.units[0].ahorroTC, 'el costo baja en lo ahorrado');
  assert.ok(rv.units[0].ahorroTC > dia && r0.tot.mentors - rv.tot.mentors > 0);
  cerca(rv.units[0].ahorroTC - (r0.tot.mentors - rv.tot.mentors), dia, 'grupos del día');
  cerca(r0.units[0].Cment - rv.units[0].Cment, (r0.tot.mentors - rv.tot.mentors) * r0.units[0].Cment / r0.tot.mentors, 'mentores por unidad');
  /* modelo normal (sin Vértice): 8 grupos al costo de la cátedra tradicional */
  const pn = { ...p, vert: 0 }, n0 = modelo.run(pn), n8 = modelo.run({ ...pn, gruposTC: 8, gruposTCVdia: 5, nucleosTCVnoche: 5 });
  cerca(n0.units[0].C - n8.units[0].C, tc * 8 * costoGrupoCatedra('sab', 0) * (1 + p.ipc), 'modelo normal');
  /* sin bajar de cero */
  const rMax = modelo.run({ ...p, gruposTC: 40, gruposTCVdia: 40, nucleosTCVnoche: 40 }, { tcExtra: [500, 0, 0, 0, 0, 0, 500] });
  assert.ok(rMax.units[0].C >= -1 && rMax.units[6].C >= 0 && rMax.tot.mentors >= 0);
  /* en cero el modelo no cambia (cuadre con el Excel) */
  assert.equal(modelo.run(p, { tcExtra: [10, 0, 0, 0, 0, 0, 10] }).tot.RN, r0.tot.RN);
});

test('tamaño de grupo y grupos en enteros hacia arriba al fijar un tamaño (Rectoría, 2026-12-01)', async () => {
  const { optimizarProgramacion, razonGrupos, GRPN } = await import('../motor/index.js');
  const p = modelo.params.Moderado;
  /* sin tamaño fijado la programación es la de hoy */
  assert.equal(razonGrupos('pres_c', 0, 40), 1);
  const o = optimizarProgramacion(modelo.run, p);
  for (const s of o.segmentos) {
    assert.ok(Number.isInteger(s.tamanoHoy) && Number.isInteger(s.tamanoOpt) && Number.isInteger(s.gruposOpt), s.k);
    assert.ok(s.tamanoHoy >= s.tamanoMedioHoy && s.tamanoHoy - s.tamanoMedioHoy < 1, s.k);
    assert.equal(s.gruposOpt, Math.ceil(GRPN[s.k].E / s.tamanoOpt), s.k);
    assert.ok(s.gruposOpt * s.tamanoOpt >= s.estudiantes, s.k);
  }
  /* un tamaño con decimales se toma como el entero siguiente */
  assert.equal(modelo.run({ ...p, grp: { pres_e: 19.2 } }).tot.RN, modelo.run({ ...p, grp: { pres_e: 20 } }).tot.RN);
});
