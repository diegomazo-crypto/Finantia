/**
 * Planeación académica: base sin datos personales, proyección reproducible con grupos enteros, asignación de
 * tiempos completos por modelo, ingreso y el servicio sobre PGlite. Todos los estudiantes, documentos,
 * programas y valores son inventados.
 */
import { describe, test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar } from '../servidor/db/conexion.js';
import { cargarActor } from '../servidor/admin/permisos.js';
import * as A from '../servidor/admin/admin.js';
import * as AC from '../servidor/academica/servicio.js';
import { explicarCostos, costosGrupo, mentorPorEstudiante } from '../motor/academica/asignacion.js';
import { inflateRawSync, createInflateRaw } from 'node:zlib';
import { Readable } from 'node:stream';
import { leerXlsx, recorrerXlsx } from '../servidor/presupuesto/xlsx.js';
import { libroXlsx } from '../web/xlsx.js';
import { construirBase, periodoNota, periodoDeFecha, tramoFuera, proyectarPosgrado, bloquesEnAnio, SUPUESTOS_POSGRADO, CALENDARIO_PREGRADO, jornadaGrupo, jornadaEstudiante, tasasDesdeHistoria, supuestosMedidos, SUPUESTOS_ACADEMICOS, proyectar, asignar, tiemposCompletos, ingresoPregrado, planeacionAcademica, generador, tablaMetas, totalesMetas, conMetas } from '../motor/academica/index.js';

/* ---------- datos inventados: dos carreras de 10 núcleos con 3 comunes ---------- */
const COMUNES = ['MATEMATICAS', 'ETICA', 'INGLES'];
const plan = (prog, pref) => [...COMUNES.slice(0, 2), ...Array.from({ length: 7 }, (_, i) => `${pref} ${i + 1}`), COMUNES[2]]
  .map((nombre, i) => ({ NIVEL: 'PREGRADO', PROGRAMA: prog, NOMBRE_PROGRAMA: prog === 11 ? 'ADMINISTRACION' : 'CONTADURIA', PENSUM: 1, PERIODO: Math.floor(i / 3) + 1, NUCLEO: `${prog}-${i}`, NOMBRE: nombre, ORDEN: i }));
const PLANES = [...plan(11, 'GESTION'), ...plan(22, 'COSTOS')];
const JORNADAS_LIS = [['SABANETA', 'PRESENCIAL', 'DIURNA'], ['SABANETA', 'PRESENCIAL', 'NOCTURNA'], ['VIRTUAL', 'VIRTUAL', 'NOCTURNA'], ['NODO BARRANQUILLA', 'PRESENCIAL', 'NOCTURNA']];
const rnd = generador(3);
const HIST = [], LIS = [];
for (let i = 0; i < 160; i++) {
  const prog = i % 2 ? 11 : 22, doc = `90000${1000 + i}`, k = i % 4, sedeEst = k === 3 ? 'NODO BARRANQUILLA' : k === 2 ? 'VIRTUAL SABANETA' : 'SABANETA';
  const aprob = 1 + Math.floor(rnd() * 6), estado = i % 7 === 0 ? 'CON RESERVA DE CUPO' : 'MATRICULADO';
  const nucleos = PLANES.filter(p => p.PROGRAMA === prog);
  for (let a = 0; a < aprob; a++) {
    const per = a === aprob - 1 && i % 5 === 0 ? '1530-5 - 2026' : `15${26 + (a % 4)}-${(a % 4) + 1} - 2026`;
    HIST.push({ DOCUMENTO: doc, PROGRAMA: prog, NIVEL: 'PREGRADO', SUBNIVEL: 'PROFESIONAL', ESTADO: estado, CODIGO: nucleos[a].NUCLEO, PERIODO_NOTA: per, TIPO_NOTA: 'CALIFICACION NORMAL',
      NRO_MATRICULA: i * 10 + a, VALOR_MATRICULA: 2000000, VALOR_NETO: k === 3 ? 1400000 : 1700000 });
  }
  if (i < 150) LIS.push({ 'Cédula': doc, 'Cod. Programa': prog, 'Sede Estudiante': sedeEst, 'Sede grupo': JORNADAS_LIS[k][0], 'Modalidad grupo': JORNADAS_LIS[k][1], 'Jornada grupo': JORNADAS_LIS[k][2], 'Tipo Nota': 'CALIFICACION NORMAL', 'Núcleo': 'MATEMATICAS' });
}
/* dos del listado ya no están en el historial (desertaron) */
LIS.push({ ...LIS[0], 'Cédula': '900009998' }, { ...LIS[1], 'Cédula': '900009999' });
const PLANTA = [{ sede: 'Sabaneta', cargo: 'Docente de tiempo completo', dedicacion: 1, continuan: 2, nuevos: 1, vacantes: 1 }, { sede: 'Barranquilla', cargo: 'Docente de tiempo completo', dedicacion: 1, continuan: 0.5, nuevos: 0, vacantes: 0 }];
const SUP = { replicas: 6, periodos: 6, metas: { Sabaneta: [20, 10, 10, 10, 10], Barranquilla: [5, 2, 2, 2, 2] } };

describe('Base académica', () => {
  const B = construirBase({ historial: HIST, planes: PLANES, listado: LIS });
  test('lee periodos y jornadas de Registro', () => {
    assert.equal(periodoNota('1529-4 - 2026'), '2026-04');
    assert.equal(periodoNota('sin periodo'), null);
    assert.deepEqual(JORNADAS_LIS.map(([s, m, j]) => jornadaGrupo(s, m, j)), ['PD', 'PN', 'V', 'BN']);
    assert.equal(jornadaGrupo('SABANETA', 'HIBRIDA', 'NOCTURNA'), 'HN');
  });
  test('sin documentos ni nombres, con núcleos pendientes, estado y periodo en curso', () => {
    const txt = JSON.stringify(B);
    assert.ok(!/90000\d{4}/.test(txt), 'no guarda documentos');
    assert.equal(B.periodoActual, '2026-05');
    assert.equal(B.estudiantes.length, 160);
    assert.equal(B.estudiantes.filter(e => e.estado === 'RESERVA').length, 23);
    assert.equal(B.estudiantes.filter(e => e.enCurso).length, 32);
    assert.ok(B.estudiantes.every(e => e.pend.length >= 4 && e.pend.length <= 9));
    assert.deepEqual(B.comunes, COMUNES.slice().sort());
  });
  test('tasas medidas con el listado y valor de matrícula por unidad y jornada', () => {
    assert.equal(B.tasas.por.Total.matriculados, 152);
    assert.ok(B.tasas.por.Total.desercion > 0 && B.tasas.por.Total.desercion < 0.01);
    assert.equal(B.precios.anio, '2026');
    assert.equal(B.precios.valores['Barranquilla|BN'].neto, 1400000);
    assert.equal(B.precios.valores['Sabaneta|PD'].bruto, 2000000);
  });
});

/* ---------- historia completa (activos y retirados, con la sede del estudiante), sin listado ---------- */
const per = (y, m) => `15${m}-${m} - ${y}`;
const PERS = [[2025, 1], [2025, 2], [2025, 3], [2025, 4], [2025, 5], [2026, 1], [2026, 2], [2026, 3], [2026, 4], [2026, 5]];
const SEDES_C = [['SABANETA', 'PRESENCIAL', 'DIURNA'], ['VIRTUAL SABANETA', 'VIRTUAL', 'VIRTUAL'], ['NODO BARRANQUILLA', 'VIRTUAL', 'NOCTURNA'], ['VIRTUAL BARRANQUILLA', 'VIRTUAL', 'VIRTUAL']];
const HISTC = [];
const alumno = (i, estado, periodos, prog = 11, k = i % 4) => periodos.forEach((pi, a) => HISTC.push({ DOCUMENTO: `80000${1000 + i}`, PROGRAMA: prog, NIVEL: 'PREGRADO', ESTADO: estado,
  SEDE: SEDES_C[k][0], MODALIDAD: SEDES_C[k][1], JORNADA: SEDES_C[k][2], CODIGO: `${prog}-${a}`, PERIODO_NOTA: per(...PERS[pi]), TIPO_NOTA: 'CALIFICACION NORMAL',
  NRO_MATRICULA: i * 100 + a, VALOR_MATRICULA: 2000000, VALOR_NETO: 1600000 }));
for (let i = 0; i < 40; i++) alumno(i, 'MATRICULADO', [0, 1, 2, 3, 4, 5, 6, 8, 9]);         /* activos: 9 aprobados, ausentes en 2026-3 */
for (let i = 40; i < 50; i++) alumno(i, 'RETIRADO', [0, 1, 2]);                          /* desertan en 2025-3 */
for (let i = 50; i < 55; i++) alumno(i, 'RETIRADO', [0, 1, 2, 3, 3, 3, 3, 3, 3, 3]);     /* se gradúan en 2025-4 (10 núcleos) */
for (let i = 55; i < 65; i++) alumno(i, 'CON RESERVA DE CUPO', [0, 2, 3, 4]);           /* ausentes en 2025-2, regresan en 2025-3; en reserva desde 2026 */
for (let i = 70; i < 75; i++) alumno(i, 'MATRICULADO', [7, 8, 9], 22);                /* nuevos de 2026-3: fuera de la ventana medida */
for (let i = 65; i < 70; i++) alumno(i, 'RETIRADO', [0, 1], 11, 0);                      /* entraron antes de 2018: no cuentan en las tasas */
HISTC.filter(r => Number(r.DOCUMENTO) >= 800001065 && Number(r.DOCUMENTO) < 800001070).forEach(r => { if (r.PERIODO_NOTA === per(2025, 1)) r.PERIODO_NOTA = per(2017, 4); });

describe('Base académica con la historia completa', () => {
  const B = construirBase({ historial: HISTC, planes: PLANES });
  test('jornada del estudiante: la virtual de Barranquilla es virtual y va a la unidad Barranquilla', () => {
    assert.deepEqual(SEDES_C.map(([s, m, j]) => jornadaEstudiante(s, m, j)), ['PD', 'V', 'BN', 'V']);
    assert.equal(jornadaEstudiante('CENTRO', 'PRESENCIAL', 'NOCTURNA'), 'PN');
  });
  test('los retirados no entran a la proyección; se reconocen los graduados; sin documentos', () => {
    assert.equal(B.estudiantes.length, 55);
    assert.equal(B.resumen.retirados, 20); assert.equal(B.resumen.graduados, 5); assert.equal(B.resumen.listado, 0);
    assert.equal(B.estudiantes.filter(e => e.estado === 'RESERVA').length, 10);
    assert.ok(!/80000\d{4}/.test(JSON.stringify(B)));
    assert.deepEqual(B.estudiantes[3].mix, { 'VIRTUAL BARRANQUILLA|V': 1 });
    assert.ok(Math.abs(Object.values(B.mixProg[11]).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  });
  test('tasas por periodo: deserción, graduación, ausencia y regreso, solo con quienes entraron desde 2018', () => {
    const T = B.tasas;
    assert.equal(T.metodo, 'historia'); assert.equal(T.ingresoDesde, '2018-01');
    assert.deepEqual([T.desde, T.hasta, T.periodos], ['2025-01', '2026-02', 7]);
    /* observaciones: 40 activos × 7 + 10 desertores × 3 + 5 graduados × 4 + 10 en reserva × 4 (2025-1, 3, 4, 5) */
    assert.equal(T.por.Total.observaciones, 280 + 30 + 20 + 40);
    assert.equal(T.por.Total.desercion, 10 / 370);
    assert.equal(T.por.Total.graduacion, 5 / 370);
    /* ausentes: los 10 de reserva en 2025-1 (regresan en 2025-3) y en 2025-5 (no regresan); los 40 activos en 2026-2 (regresan en 2026-4) */
    assert.equal(T.por.Total.ausencia, 60 / 370);
    assert.equal(T.por.Total.regreso, 50 / 60);
    assert.equal(T.por.PD.observaciones + T.por.V.observaciones + T.por.BN.observaciones, 370);
    assert.equal(T.por.Barranquilla.observaciones + T.por.Sabaneta.observaciones, 370);
    assert.equal(tasasDesdeHistoria({ porDoc: new Map(), periodoActual: '2026-05' }), null);
  });
  test('supuestos con las tasas medidas', () => {
    const m = supuestosMedidos(B.tasas, SUPUESTOS_ACADEMICOS);
    assert.equal(m.desercion.PD, B.tasas.por.PD.desercion);
    assert.equal(m.desercion.HV, SUPUESTOS_ACADEMICOS.desercion.HV, 'sin observaciones queda la actual');
    assert.equal(m.recuperacion, 50 / 60);
    const rt = B.tasas.regresoPorTiempo; assert.ok(rt['1']?.observaciones > 0 && rt['1'].regreso >= 0 && rt['1'].regreso <= 1, JSON.stringify(rt));
    assert.ok(m.pausa > 0 && m.pausa < B.tasas.por.Total.ausencia);
    assert.equal(supuestosMedidos(construirBase({ historial: HIST, planes: PLANES, listado: LIS }).tasas, SUPUESTOS_ACADEMICOS), null);
    assert.ok(proyectar(B, { ...SUP, ...m }).programacion.length > 0);
  });
  test('el Excel grande se lee por partes igual que entero', async () => {
    const filas = [['DOCUMENTO', 'CODIGO', 'NOTA'], ...Array.from({ length: 3000 }, (_, i) => [`D${i}`, `C-${i % 37}`, i / 10])];
    const x = Buffer.from(await libroXlsx(filas).arrayBuffer());
    const enteras = await leerXlsx(x, (d, max) => inflateRawSync(d, { maxOutputLength: max }));
    const partes = [];
    await recorrerXlsx(x, (d, max) => inflateRawSync(d, { maxOutputLength: max }), d => Readable.from([d]).pipe(createInflateRaw({ chunkSize: 1024 })), { alFila: f => partes.push(f) });
    assert.deepEqual(partes, enteras);
    await assert.rejects(recorrerXlsx(x, (d, max) => inflateRawSync(d, { maxOutputLength: max }), d => Readable.from([d]).pipe(createInflateRaw()), { alFila: () => {}, maxCeldas: 100 }), /demasiadas celdas/);
  });
});

describe('Proyección, asignación e ingreso', () => {
  const B = construirBase({ historial: HIST, planes: PLANES, listado: LIS });
  const P = proyectar(B, SUP);
  test('reglas: núcleo sin grupo, equivalencias de nombre y nocturno de Barranquilla', () => {
    const tot = r => r.programacion.reduce((a, x) => a + x.grupos, 0);
    const nus = [...new Set(P.programacion.map(x => x.nucleo))], [a, b] = nus;
    const R1 = proyectar(B, { ...SUP, sinGrupo: [a.toLowerCase()] });
    assert.ok(R1.programacion.filter(x => x.nucleo === a).every(x => x.grupos === 0) && R1.programacion.some(x => x.nucleo === a), 'se cursa pero sin grupo');
    const R2 = proyectar(B, { ...SUP, equivalencias: { [a]: b } });
    assert.ok(!R2.programacion.some(x => x.nucleo === a), 'se programa con el nombre nuevo');
    assert.ok(tot(R2) <= tot(proyectar(B, { ...SUP, equivalencias: {} })) + 2);
    const R3 = proyectar(B, { ...SUP, nocturnaBarranquillaPropia: false }), R4 = proyectar(B, { ...SUP, nocturnaBarranquillaPropia: true });
    const bq = r => r.programacion.filter(x => x.jornada === 'HN').reduce((a, x) => a + x.Barranquilla, 0);
    assert.ok(bq(R4) <= bq(R3));
    const R6 = proyectar(B, { ...SUP, hibridasJuntas: true }), R7 = proyectar(B, { ...SUP, hibridasJuntas: false });
    assert.ok(!R6.programacion.some(x => x.jornada === 'HV'), 'HV toma sus núcleos en los grupos de HN');
    assert.ok(tot(R6) <= tot(R7) + 2);
    const R5 = proyectar(B, { ...SUP, gruposCompartidos: [{ nombre: 'GRUPO COMUN', nucleos: [a, b] }] });
    assert.ok(R5.programacion.some(x => x.nucleo === 'GRUPO COMUN') && !R5.programacion.some(x => x.nucleo === a || x.nucleo === b), 'los dos núcleos van en un grupo');
    assert.ok(tot(R5) <= tot(P) + 2);
  });
  test('azar por estudiante: una regla de Sabaneta no mueve las cifras de Barranquilla', () => {
    const cr = {}; for (const pl of Object.values(B.planes)) pl.forEach(c => { cr[c] = 4; });
    const B4 = { ...B, creditos: cr }, bq = r => JSON.stringify(r.estados.filter(x => x.unidad === 'Barranquilla'));
    const R0 = proyectar(B4, { ...SUP, mellizos: 'abiertos' }), R1 = proyectar(B4, { ...SUP, mellizos: 'abiertos', minimo: { ...SUPUESTOS_ACADEMICOS.minimo, ...(SUP.minimo || {}), PD: 1000, PN: 1000, HN: 1000 } });
    assert.equal(bq(R1), bq(R0));
  });
  test('mellizos: los núcleos de 4 créditos se cursan de a dos; una matrícula por periodo', () => {
    const cr = {}; for (const pl of Object.values(B.planes)) pl.forEach(c => { cr[c] = 4; });
    const B4 = { ...B, creditos: cr }, est = r => r.programacion.reduce((a, x) => a + x.estudiantes, 0);
    const R0 = proyectar(B4, { ...SUP, mellizos: false }), R1 = proyectar(B4, { ...SUP, mellizos: true });
    assert.ok(est(R1) > est(R0) * 1.4, 'cada estudiante ve dos núcleos (y termina antes)');
    const mat = r => r.estados.reduce((a, x) => a + x.matriculados, 0);
    assert.ok(Math.abs(mat(R1) - mat(R0)) / mat(R0) < 0.25, 'la matrícula sigue siendo una por periodo');
    assert.ok(est(proyectar(B4, { ...SUP, mellizos: 'abiertos' })) <= est(R1));
  });
  test('reproducible con la misma semilla; grupos enteros que respetan el tope', () => {
    assert.deepEqual(proyectar(B, SUP).programacion, P.programacion);
    const alReves = { ...B, mixProg: {}, estudiantes: B.estudiantes.map(e => ({ ...e, mix: Object.fromEntries(Object.entries(e.mix).reverse()) })) };
    assert.deepEqual(proyectar(alReves, SUP).programacion, P.programacion, 'no depende del orden de las claves (jsonb las reordena)');
    assert.equal(P.periodos[0], '2026-5'); assert.equal(P.periodos.length, 7); assert.equal(P.anioObjetivo, 2027);
    for (const g of P.programacion) {
      assert.ok(Number.isInteger(g.grupos) && g.grupos >= 1);
      assert.ok(g.estudiantes <= g.grupos * ({ PD: 40, PN: 40, HN: 40, HV: 40, V: 60, BD: 40, BN: 40 })[g.jornada]);
      assert.equal(g.tipo, COMUNES.includes(g.nucleo) ? 'Común' : 'Específico');
    }
    assert.ok(P.rango.min <= P.rango.mediana && P.rango.mediana <= P.rango.max);
  });
  test('los estados cuadran: nadie se pierde entre matriculados, reserva y salidas', () => {
    const p0 = P.estados.filter(e => e.periodo === '2026-5').reduce((s, e) => s + e.matriculados + e.reserva + e.noVuelven, 0);
    assert.ok(Math.abs(p0 - 160) < 1e-9, `periodo en curso ${p0}`);
  });
  test('tradicional: la planta no pasa de su capacidad; Vértice: comunes con mentores sin cátedra', () => {
    const obj = P.programacion.filter(g => g.periodo.startsWith('2027-'));
    const r = asignar(obj, PLANTA, {}, { ipc: 0.05 });
    assert.deepEqual(tiemposCompletos(PLANTA), { Sabaneta: 3, Barranquilla: 0.5 });
    const t = r.resumen.find(x => x.modelo === 'Tradicional' && x.sede === 'Sabaneta');
    assert.ok(t.planta <= 3 * 8 && t.planta > 0);
    assert.equal(t.planta + t.catedraGrupos, t.grupos);
    assert.ok(r.resumen.find(x => x.modelo === 'Tradicional' && x.sede === 'Barranquilla').planta <= 4, 'medio TC: 4 grupos al año');
    const v = r.detalle.filter(x => x.modelo === 'Vértice' && x.sede === 'Sabaneta');
    assert.ok(v.filter(x => x.mentor).every(x => x.catedra === 0 && x.tipo === 'Común' && ['PD', 'PN', 'V'].includes(x.jornada)));
    assert.ok(v.filter(x => x.liderTC).every(x => x.mentores === 0 && x.mentoresAhorrados > 0));
    const vr = r.resumen.find(x => x.modelo === 'Vértice' && x.sede === 'Sabaneta');
    assert.ok(vr.planta <= 3 * 5 && vr.lideradosTC <= 3 * 5);
  });
  test('ingreso = matrículas × valor con precio, menos el descuento medido', () => {
    const ing = ingresoPregrado(P, B.precios, { price: 0.1 });
    const f = ing.filas.find(x => x.unidad === 'Barranquilla' && x.jornada === 'BN');
    assert.ok(Math.abs(f.valor - 2200000) < 1e-6); assert.ok(Math.abs(f.descuento - 0.3) < 1e-9);
    assert.ok(Math.abs(f.neto - f.matriculados * 2200000 * 0.7 * (1 - f.nc)) < 1e-3);
    const tot = planeacionAcademica(B, { supuestos: SUP, planta: PLANTA, price: 0.1, ipc: 0.05 });
    assert.ok(tot.ingreso.porUnidad.Sabaneta.neto > 0);
  });
  test('periodo de una fecha y tramos de tiempo por fuera', () => {
    assert.equal(periodoDeFecha('2026-03-15 00:00:00'), '2026-02'); assert.equal(periodoDeFecha('15/11/2025'), '2025-05');
    assert.equal(periodoDeFecha(46023), '2026-01'); assert.equal(periodoDeFecha(''), null);
    assert.deepEqual([1, 2, 3, 4, 5, 6, 10, 11].map(tramoFuera), ['1', '2', '3', '4-5', '4-5', '6-10', '6-10', '11+']);
  });
  test('calibración: el bruto facturado ajusta el valor de la unidad y no el % de descuento', () => {
    const h = B.precios.valores.Barranquilla.bruto;
    const ing = ingresoPregrado(P, B.precios, { price: 0.1, valorFacturado: { Barranquilla: h * 0.8 } });
    const f = ing.filas.find(x => x.unidad === 'Barranquilla' && x.jornada === 'BN');
    assert.ok(Math.abs(f.valor - 2200000 * 0.8) < 1e-6); assert.ok(Math.abs(f.descuento - 0.3) < 1e-9);
    assert.ok(Math.abs(ing.calibracion.Barranquilla - 0.8) < 1e-12); assert.equal(ing.calibracion.Sabaneta, 1);
    const sinAjuste = ingresoPregrado(P, B.precios, { price: 0.1 });
    assert.ok(Math.abs(ing.porUnidad.Sabaneta.neto - sinAjuste.porUnidad.Sabaneta.neto) < 1e-6);
  });
  test('ESIC: queda por fuera de la planeación (no abre grupos, no genera cátedra ni ingreso)', () => {
    const esicDocs = new Set(['900001000', '900001004', '900001008', '900001012']);
    const HE = HIST.map(h => esicDocs.has(h.DOCUMENTO) ? { ...h, VALOR_NETO: 0 } : h);
    const BE = construirBase({ historial: HE, planes: PLANES, listado: LIS });
    assert.equal(BE.estudiantes.filter(e => e.esic).length, 4);
    assert.equal(BE.resumen.esic, 4);
    const sinEsic = { ...BE, estudiantes: BE.estudiantes.filter(e => !e.esic) };
    const PE = proyectar(BE, SUP), PS = proyectar(sinEsic, SUP);
    assert.equal(PE.esicExcluidos, 4);
    assert.deepEqual(PE.programacion, PS.programacion, 'la programación es la misma que sin los ESIC');
    assert.deepEqual(PE.estados, PS.estados);
    const ie = ingresoPregrado(PE, BE.precios, { price: 0, notasCredito: {} }), is = ingresoPregrado(PS, BE.precios, { price: 0, notasCredito: {} });
    assert.equal(ie.porUnidad.Sabaneta.neto, is.porUnidad.Sabaneta.neto);
    assert.ok(PE.porPrograma.every(x => x.esic === 0));
  });
  test('descuento por programa y notas crédito', () => {
    const tabla = { Sabaneta: { 'ADMINISTRACION|TODAS': { matriculas: 100, bruto: 3000000, descuento: 0.1 }, 'TOTAL UNIDAD|TODAS': { matriculas: 500, bruto: 2500000, descuento: 0.2 } } };
    const ing = ingresoPregrado(P, B.precios, { price: 0.1, preciosPrograma: tabla, notasCredito: { Sabaneta: 0.05 }, nombresProg: { 11: 'Administración', 22: 'CONTADURIA' } });
    const adm = ing.porPrograma.find(x => x.unidad === 'Sabaneta' && x.programa === 'Administración');
    const con = ing.porPrograma.find(x => x.unidad === 'Sabaneta' && x.programa === 'CONTADURIA');
    assert.ok(Math.abs(adm.bruto - adm.matriculados * 3300000) < 1e-3);
    assert.ok(Math.abs(adm.descuentos - adm.bruto * 0.1) < 1e-3);
    assert.ok(Math.abs(adm.notas - (adm.bruto - adm.descuentos) * 0.05) < 1e-3);
    assert.ok(Math.abs(con.bruto - con.matriculados * 2750000) < 1e-3, 'sin fila del programa usa la de la unidad');
    assert.ok(Math.abs(con.neto - con.bruto * 0.8 * 0.95) < 1e-3);
    assert.ok(ing.conTablaPrograma);
  });
  test('facturación 2026: los nuevos desertan en su primer periodo con la tasa de su sede', () => {
    const cero = Object.fromEntries(Object.keys(SUPUESTOS_ACADEMICOS.desercion).map(j => [j, 0]));
    const S1 = { ...SUP, pausa: 0, desercion: cero, perdida: cero, regresoPorTiempo: null };
    const n1 = (Q, p) => Q.estados.filter(e => e.periodo === p).reduce((a, e) => a + e.n1, 0);
    const Q0 = proyectar(B, { ...S1, desercionNuevo: { Sabaneta: 0, Barranquilla: 0 } }), Q1 = proyectar(B, { ...S1, desercionNuevo: { Sabaneta: 1, Barranquilla: 1 } });
    assert.ok(n1(Q1, '2027-1') > 0 && n1(Q1, '2027-1') === n1(Q0, '2027-1'), 'el primer periodo se matriculan todos');
    assert.ok(n1(Q0, '2027-2') > 0); assert.equal(n1(Q1, '2027-2'), 0, 'con 100% de deserción de nuevos ninguno sigue al segundo periodo');
  });
  test('supuestos guardados antes de la facturación 2026: se toman las tasas nuevas y se conserva lo demás', () => {
    const viejo = { desercion: { PD: 0.5 }, pausa: 0.5, replicas: 3 }, E = AC.supuestosEfectivos(viejo);
    assert.equal(E.pausa, SUPUESTOS_ACADEMICOS.pausa); assert.equal(E.desercion.PD, SUPUESTOS_ACADEMICOS.desercion.PD); assert.equal(E.replicas, 3);
    assert.equal(AC.supuestosEfectivos({ ...viejo, fuenteTasas: 'facturacion-2026' }).pausa, 0.5, 'lo guardado después se respeta');
  });
  test('reserva: una sola oportunidad de volver; quien no vuelve sale como desertor', () => {
    const soloReserva = { ...B, estudiantes: B.estudiantes.map(e => ({ ...e, estado: 'RESERVA', enCurso: false })) };
    const S0 = { ...SUP, pausa: 0, recuperacion: 0, regresoPorTiempo: null, desercionNuevo: null, desercion: Object.fromEntries(Object.keys(SUPUESTOS_ACADEMICOS.desercion).map(j => [j, 0])), metas: { Sabaneta: [0, 0, 0, 0, 0], Barranquilla: [0, 0, 0, 0, 0] } };
    const Q = proyectar(soloReserva, S0);
    const tot = (p, c) => Q.estados.filter(e => e.periodo === p).reduce((s, e) => s + e[c], 0);
    const n = soloReserva.estudiantes.length;
    assert.equal(tot('2026-5', 'matriculados'), 0); assert.equal(tot('2026-5', 'reserva'), n, 'en el periodo en curso siguen en reserva');
    assert.equal(tot('2027-1', 'noVuelven'), n);
    assert.equal(tot('2027-2', 'matriculados') + tot('2027-2', 'reserva'), 0, 'nadie vuelve después');
    const E = proyectar({ ...soloReserva, estudiantes: soloReserva.estudiantes.map(e => ({ ...e, fuera: 1 })) }, { ...S0, regresoPorTiempo: { 1: 0, 2: 1, 3: 0, '4-5': 0, '6-10': 0, '11+': 0 } });
    const te = (p, c) => E.estados.filter(e => e.periodo === p).reduce((s, e) => s + e[c], 0);
    assert.equal(te('2027-1', 'matriculados'), 0, 'escalonado: con 1 periodo por fuera la tasa es 0');
    assert.equal(te('2027-2', 'matriculados'), n, 'al periodo siguiente lleva 2 y vuelven todos');
    assert.equal(te('2027-1', 'noVuelven'), 0, 'escalonado: quien no vuelve sigue en reserva');
    const Q1 = proyectar(soloReserva, { ...S0, recuperacion: 1 });
    assert.equal(Q1.estados.filter(e => e.periodo === '2027-1').reduce((s, e) => s + e.matriculados, 0), n);
  });
});

describe('Especializaciones y maestrías', () => {
  const PL = [];
  for (let k = 0; k < 9; k++) PL.push({ NIVEL: 'POSGRADO', SUBNIVEL: 'ESPECIALIZACION', PROGRAMA: 900, NOMBRE_PROGRAMA: 'ESPECIALIZACION DE PRUEBA', PENSUM: 1, PERIODO: 1 + Math.floor(k / 3), NUCLEO: `E${k}`, NOMBRE: `NUCLEO E${k}` });
  for (let k = 0; k < 16; k++) PL.push({ NIVEL: 'POSGRADO', SUBNIVEL: 'MAESTRIA', PROGRAMA: 901, NOMBRE_PROGRAMA: 'MAESTRIA DE PRUEBA', PENSUM: 1, PERIODO: 1 + Math.floor(k / 4), NUCLEO: `M${k}`, NOMBRE: `NUCLEO M${k}` });
  const H = [];
  const est = (i, sub, prog, pref, aprobados, estado = 'MATRICULADO', sede = 'SABANETA') => { for (let a = 0; a < aprobados; a++) H.push({ DOCUMENTO: `70000${1000 + i}`, PROGRAMA: prog, NIVEL: 'POSGRADO', SUBNIVEL: sub, ESTADO: estado,
    SEDE: sede, MODALIDAD: 'PRESENCIAL', JORNADA: 'NOCTURNA', CODIGO: `${pref}${a}`, PERIODO_NOTA: `1531-3 - 2026`, TIPO_NOTA: 'CALIFICACION NORMAL', NRO_MATRICULA: 5000 + i, VALOR_MATRICULA: 12000000, VALOR_NETO: 9000000 }); };
  for (let i = 0; i < 20; i++) est(i, 'ESPECIALIZACION', 900, 'E', 3);            /* les faltan 6: 3 del bloque en curso y 3 en el año siguiente */
  for (let i = 20; i < 30; i++) est(i, 'MAESTRIA', 901, 'M', 4, 'MATRICULADO', 'VIRTUAL BARRANQUILLA'); /* les faltan 12 */
  est(30, 'ESPECIALIZACION', 900, 'E', 2, 'RETIRADO');
  const B = construirBase({ historial: [...HISTC, ...H], planes: [...PLANES, ...PL] });
  test('base: estudiantes vigentes, núcleos que faltan y valor por núcleo del año', () => {
    assert.equal(B.posgrado.anio, '2026'); assert.equal(B.posgrado.estudiantes.length, 30);
    assert.ok(B.posgrado.estudiantes.filter(e => e.sub === 'ESPECIALIZACION').every(e => e.pend === 6 && e.nuevo && e.unidad === 'Sabaneta'));
    assert.ok(B.posgrado.estudiantes.filter(e => e.sub === 'MAESTRIA').every(e => e.pend === 12 && e.unidad === 'Barranquilla'));
    assert.ok(Math.abs(B.posgrado.precios.valores.ESPECIALIZACION.bruto - 21 * 12000000 / 62) < 1e-6, 'incluye la matrícula del retirado'); assert.equal(B.posgrado.precios.valores.MAESTRIA.neto, 2250000);
    assert.ok(!/70000\d{4}/.test(JSON.stringify(B.posgrado)));
  });
  /* calendario por defecto, pero con el específico de la especialización 2026 liquidado en 2026 (para aislar a los nuevos) */
  const sinEspecifico2027 = () => SUPUESTOS_POSGRADO.continuan.map(c => (c.tipo === 'ESPECIALIZACION' ? { ...c, bloques: [{ nombre: 'Específico', fecha: '2026-11-14' }] } : c));
  test('proyección: bloques del calendario por cohorte, grupos e ingreso con precio', () => {
    assert.ok(B.posgrado.estudiantes.every(e => e.ingreso === '2026' && e.tipo === e.sub));
    const vb = B.posgrado.precios.porBloque;
    assert.ok(Math.abs(vb.ESPECIALIZACION.bruto - 12000000) < 1e-6 && vb.MAESTRIA.neto === 9000000);
    const S = { nuevas: [{ tipo: 'ESPECIALIZACION', nombre: 'E 2027-1', metas: 10, bloques: 2, nucleos: 9 }], desercionBloque: { ESPECIALIZACION: 0.1, MAESTRIA: 0 }, continuan: sinEspecifico2027(),
      unidadFactura: { MAESTRIA: null }, descuentoBloque: { 'MAESTRIA|Sabaneta': null } };   /* sin las reglas de la facturación 2026 */
    const R = proyectarPosgrado(B.posgrado, S, { price: 0.1, nombresProg: B.nombresProg });
    const e = R.porTipo.ESPECIALIZACION, m = R.porTipo.MAESTRIA;
    assert.ok(Math.abs(e.bloques - 10 * 1.9) < 1e-9, 'continúan 2026: 0 bloques; nuevos 2 bloques con 10% de deserción entre ellos');
    assert.equal(m.bloques, 20, 'maestrías 2026: bloques 3 y 4 en el año');
    assert.ok(Math.abs(e.bruto - 19 * 12000000 * 1.1) < 1e-3); assert.ok(Math.abs(m.neto - 20 * 9000000 * 1.1) < 1e-3);
    const c = R.filas.find(f => f.sub === 'ESPECIALIZACION' && f.cohorte.startsWith('Continúan'));
    assert.equal(c.bruto, 0); assert.equal(c.grupos, 3, 'siguen en clase: 3 núcleos'); assert.equal(c.programa, 'ESPECIALIZACION DE PRUEBA');
    assert.ok(R.porUnidad['MAESTRIA|Barranquilla'].neto > 0);
  });
  test('facturación 2026: las maestrías se facturan en Sabaneta con su descuento real', () => {
    const S = { nuevas: [], desercionBloque: { ESPECIALIZACION: 0, MAESTRIA: 0 }, continuan: sinEspecifico2027() };
    const R = proyectarPosgrado(B.posgrado, S, { price: 0, nombresProg: B.nombresProg });
    assert.equal(R.porUnidad['MAESTRIA|Barranquilla'], undefined, 'ninguna maestría queda en Barranquilla');
    assert.ok(R.filas.filter(f => f.tipo === 'MAESTRIA').every(f => f.unidad === 'Sabaneta' && Math.abs(f.descuento - 0.328) < 1e-12));
  });
  test('metas de posgrado por programa del presupuesto: cada programa entra con su meta', () => {
    const S = { nuevas: [{ tipo: 'ESPECIALIZACION', nombre: 'E 2027-1', metas: 99, bloques: 2, nucleos: 9 }, { tipo: 'ESPECIALIZACION', nombre: 'E 2027-2', metas: 99, bloques: 1, nucleos: 6 }], desercionBloque: { ESPECIALIZACION: 0, MAESTRIA: 0 },
      porPrograma: { ESPECIALIZACION: [{ programa: 'ESPECIALIZACION DE PRUEBA', tipo: 'ESPECIALIZACION', metas: [7, 3] }, { programa: 'OTRA', tipo: 'ESPECIALIZACION', metas: [5, 5] }] } };
    const R = proyectarPosgrado(B.posgrado, S, { nombresProg: B.nombresProg });
    const nuevos = c => R.filas.filter(f => f.cohorte === c).reduce((a, f) => a + f.estudiantes, 0);
    assert.ok(Math.abs(nuevos('E 2027-1') - 7) < 1e-9 && Math.abs(nuevos('E 2027-2') - 3) < 1e-9, 'la meta del programa reemplaza la de la cohorte; un programa sin estudiantes en la base no entra');
    assert.deepEqual(AC.metasPosgradoDe(S.nuevas, null, S.porPrograma).map(q => q.metas), [12, 8]);
  });
  test('calendario con fechas: solo cuentan los bloques que se liquidan en el año objetivo', () => {
    const q = { tipo: 'MBA', bloques: [{ nombre: 'B1', fecha: '2026-11-30' }, { nombre: 'B2', fecha: '2027-02-15' }, { nombre: 'B3', fecha: '2027-07-12' }, { nombre: 'B4', fecha: '2028-02-07' }] };
    assert.equal(bloquesEnAnio(q, 2027), 2); assert.equal(bloquesEnAnio(q, 2028), 1); assert.equal(bloquesEnAnio({ bloques: 3 }, 2027), 3);
    const D = SUPUESTOS_POSGRADO, n = c => bloquesEnAnio(c, 2027);
    assert.deepEqual(D.continuan.map(n), [1, 1, 2, 2], 'el específico de la especialización 2026-2 se factura en diciembre y el bloque 4 del MBA 2025 se dicta en 2027: ingreso de 2027; MBA y maestrías 2026 liquidan 2 bloques en 2027');
    assert.deepEqual(D.nuevas.map(n), [2, 1, 3, 1, 2], 'el específico de la especialización 2027-2 se liquida en diciembre: es ingreso de 2028');
    assert.equal(bloquesEnAnio({ bloques: [{ fecha: '2026-12-10' }, { fecha: '2027-12-01' }] }, 2027), 1, 'diciembre pasa al año siguiente');
    const P2 = { anio: 2026, estudiantes: [{ tipo: 'ESPECIALIZACION', sub: 'ESPECIALIZACION', ingreso: '2026', estado: 'MATRICULADO', pend: 6, prog: 1, unidad: 'Sabaneta', modalidad: 'P' }, { tipo: 'ESPECIALIZACION', sub: 'ESPECIALIZACION', ingreso: '2026', estado: 'MATRICULADO', pend: 2, prog: 1, unidad: 'Sabaneta', modalidad: 'P' }], precios: { porBloque: {}, valores: {} } };
    const R2 = proyectarPosgrado(P2, { nuevas: [], continuan: [{ tipo: 'ESPECIALIZACION', ingreso: '2026', minPend: 5, bloques: [{ nombre: 'Específico', fecha: '2026-12-01' }] }] }, {});
    assert.equal(R2.porTipo.ESPECIALIZACION.bloques, 1, 'solo la cohorte con 5 o más núcleos pendientes paga el específico en 2027');
    const P3 = { ...P2, precios: { porBloque: { ESPECIALIZACION: { matriculas: 50, bruto: 10e6, neto: 8e6 } }, valores: {} } };
    const cq = (extra) => proyectarPosgrado(P3, { nuevas: [], continuan: [{ tipo: 'ESPECIALIZACION', ingreso: '2026', minPend: 5, ...extra, bloques: [{ nombre: 'Específico', fecha: '2026-12-01' }] }] }, { price: 0.1 }).porTipo.ESPECIALIZACION;
    assert.ok(Math.abs(cq({}).neto - 8e6 * 1.1) < 1, 'por defecto: valor promedio del bloque con el incremento');
    assert.ok(Math.abs(cq({ valorRel: 0.9, tarifaBase: true }).neto - 8e6 * 0.9) < 1, 'el específico a su valor y con la tarifa del año base');
    assert.equal(cq({ valorRel: 0.9 }).bloques, 1, 'los bloques se cuentan igual');
    const viejo = [{ tipo: 'ESPECIALIZACION', ingreso: '2026', nombre: 'Especialización 2026-2', bloques: [{ nombre: 'Específico', fecha: '2026-11-13' }] }];
    assert.equal(proyectarPosgrado(P2, { nuevas: [], continuan: viejo }, {}).porTipo.ESPECIALIZACION.bloques, 1, 'un calendario guardado con la fecha vieja se pone al día');
    assert.equal(CALENDARIO_PREGRADO.periodos.length, 5);
    const S = { nuevas: [{ tipo: 'ESPECIALIZACION', nombre: 'E 2027-1', metas: 10, nucleos: 9, bloques: [{ nombre: 'Gerencial', fecha: '2027-02-15' }, { nombre: 'Específico', fecha: '2028-01-20' }] }], desercionBloque: { ESPECIALIZACION: 0 }, continuan: sinEspecifico2027() };
    const R = proyectarPosgrado(B.posgrado, S, {});
    assert.equal(R.anioObjetivo, 2027); assert.equal(R.porTipo.ESPECIALIZACION.bloques, 10, 'el específico pasa a 2028');
  });
});

describe('Servicio de planeación académica', () => {
  let db, su, vis;
  const csv = filas => { const k = Object.keys(filas[0]); return [k.join(';'), ...filas.map(f => k.map(c => f[c]).join(';'))].join('\n'); };
  const archivo = (rol, nombre, filas) => ({ rol, nombre, contenido: Buffer.from(csv(filas)) });
  before(async () => {
    db = desdePGlite(new PGlite()); await migrar(db);
    su = await cargarActor(db, await A.inicializarSuperusuario(db, { correo: 'su@ceipa.edu.co', nombre: 'Super' }, ['ceipa.edu.co']));
    const idv = await A.crearUsuario(db, su, { correo: 'vis@ceipa.edu.co', nombre: 'Consulta' }, ['ceipa.edu.co']);
    await A.asignarAcceso(db, su, idv, 'ACADEMICA', 'VISUALIZACION');
    vis = await cargarActor(db, idv);
  });
  test('carga la base desde los tres archivos y no guarda documentos', async () => {
    const arch = [archivo('historial', 'hist.csv', HIST), archivo('planes', 'planes.csv', PLANES), archivo('listado', 'listado.csv', LIS)];
    await assert.rejects(AC.subirBase(db, vis, arch), e => e.codigo === 'NO_AUTORIZADO');
    await assert.rejects(AC.subirBase(db, su, arch.slice(0, 2)), /SEDE, MODALIDAD y JORNADA/);
    await assert.rejects(AC.subirBase(db, su, [arch[0]]), /Faltan archivos: planes/);
    await assert.rejects(AC.subirBase(db, su, [archivo('historial', 'otro.csv', PLANES), arch[1]]), /«otro.csv» no trae una hoja con los encabezados DOCUMENTO y CODIGO/);
    await assert.rejects(AC.subirBase(db, su, [arch[0], archivo('planes', 'p.csv', [{ X: 1 }]), arch[2]]), /columnas|NUCLEO/);
    const r = await AC.subirBase(db, su, arch);
    assert.equal(r.resumen.estudiantes, 160); assert.equal(r.resumen.periodoActual, '2026-05');
    const g = (await db.query('SELECT contenido::text AS t FROM academica_base')).rows[0].t;
    assert.ok(!/90000\d{4}/.test(g));
    const { contextoAcademica } = await import('../servidor/presupuesto/contextos.js');
    const cx = await contextoAcademica(db, su), tx = JSON.stringify(cx);
    assert.ok(cx.porPeriodo.length && Object.keys(cx.gruposPorPeriodoJornadaTipo).length && Object.keys(cx.ingresoPregradoPorSede).length, 'el asistente recibe grupos e ingreso agregados');
    assert.ok(!/90000\d{4}/.test(tx), 'sin documentos de estudiantes');
  });
  test('carga la historia completa sin listado y ofrece las tasas medidas', async () => {
    const r = await AC.subirBase(db, su, [archivo('historial', 'historia.csv', HISTC), archivo('planes', 'planes.csv', PLANES)]);
    assert.equal(r.resumen.estudiantes, 55); assert.equal(r.resumen.retirados, 20);
    const e = await AC.estado(db, su, { baseId: r.id });
    assert.equal(e.base.tasas.metodo, 'historia');
    assert.equal(e.medidos.recuperacion, 50 / 60);
    assert.equal((await AC.estado(db, su, { baseId: r.id - 1 })).medidos, null, 'con el listado no hay tasas de la historia');
    await db.query('DELETE FROM academica_base WHERE id = $1', [r.id]);
  });
  test('planta desde la lista de docentes por persona: se agrega sin nombres ni salarios', () => {
    const filas = [[], [null, 'LISTA DE DOCENTES'], [], ['No', 'DOCENTE', null, 'nucleos pregrado', 'salario docente'],
      [1, 'A', 'TC', 'bloque común', 1000], [2, 'B', 'TCO', 'Ingenierias', 2000], [3, 'C', 'MT', null, 500], [4, 'D', null, 'Derecho', 900], [null, null, null, null, null]];
    const p = AC.leerPlanta(filas);
    assert.deepEqual(p.map(x => [x.sede, x.dedicacion, x.continuan]), [['Sabaneta', 1, 3], ['Sabaneta', 0.5, 1]]);
    assert.ok(!/salario|1000|"A"/.test(JSON.stringify(p)), 'no guarda nombres ni salarios');
  });
  test('equivalencias: aprobar el núcleo con el nombre nuevo cumple el del plan anterior', () => {
    const pl = [['NIVEL', 'PROGRAMA', 'NOMBRE_PROGRAMA', 'PENSUM', 'PERIODO', 'NUCLEO', 'NOMBRE'],
      ['PREGRADO', 1, 'P', 1, 1, 'OLD', 'NEGOCIOS Y MERCADOS'], ['PREGRADO', 1, 'P', 1, 2, 'X2', 'OTRO'], ['PREGRADO', 2, 'Q', 1, 1, 'NEW', 'BUSINESS INTELLIGENCE 1: NEGOCIOS Y MERCADOS']];
    const planes = pl.slice(1).map(r => Object.fromEntries(pl[0].map((k, i) => [k, r[i]])));
    const h = c => ({ DOCUMENTO: '9', PROGRAMA: 1, NIVEL: 'PREGRADO', ESTADO: 'MATRICULADO', SEDE: 'SABANETA', MODALIDAD: 'PRESENCIAL', JORNADA: 'DIURNA', CODIGO: c, PERIODO_NOTA: '2026-01', TIPO_NOTA: 'CALIFICACION NORMAL' });
    const B = construirBase({ historial: [h('NEW')], planes });
    assert.deepEqual(B.estudiantes[0].pend, ['X2']);
  });
  test('planta desde la nómina por cargo (solo docentes) y supuestos validados', async () => {
    const nom = [{ rubro: 'Docentes', proceso: 'Docentes Tiempo Completo Sabaneta', cargo: 'Docente de tiempo completo', continuan: 3, nuevos: 1, vacantes: 0, costo_anual: 1 },
      { rubro: 'Docentes', proceso: 'Docentes Medio Tiempo Sabaneta', cargo: 'Docente medio tiempo', continuan: 2, nuevos: 0, vacantes: 0, costo_anual: 1 },
      { rubro: 'Admin', proceso: 'Rectoría', cargo: 'Asistente', continuan: 1, nuevos: 0, vacantes: 0, costo_anual: 1 }];
    await AC.subirPlanta(db, su, { nombre: 'nomina.csv', contenido: Buffer.from(csv(nom)) });
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { pausa: 2 }), /reserva de cupo/);
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { valorFacturado: { Barranquilla: 5 } }), /facturado/);
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { regresoPorTiempo: { 1: 0.3 } }), /tramo/);
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { posgrado: { nuevas: [{ tipo: 'DOCTORADO', bloques: 1 }] } }), /Cohorte/);
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { posgrado: { nuevas: [{ tipo: 'MBA', nombre: 'x', metas: 1, nucleos: 1, bloques: [{ nombre: 'B1', fecha: '2027-13-01' }] }] } }), /Cohorte/);
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { calendario: { periodos: [{ periodo: '2027-1', inicio: '2027-03-21', fin: '2027-01-26' }] } }), /calendario/);
    await assert.rejects(AC.guardarEntrada(db, vis, 'supuestos', {}), e => e.codigo === 'NO_AUTORIZADO');
    await AC.guardarEntrada(db, su, 'supuestos', { ...SUP, posgrado: SUPUESTOS_POSGRADO, calendario: CALENDARIO_PREGRADO });
    await AC.guardarEntrada(db, su, 'asignacion', { tradicional: { grupos_por_TC_anio: 6 } });
    const e = await AC.estado(db, vis);
    assert.equal(e.entradas.planta.length, 2);
    assert.ok(!JSON.stringify(e.entradas.planta).includes('costo'), 'no guarda salarios');
    assert.equal(e.resultado.asignacion.fte.Sabaneta, 5);
    assert.ok(e.resultado.asignacion.resumen.find(x => x.modelo === 'Tradicional' && x.sede === 'Sabaneta').planta <= 30);
    assert.equal(e.resultado.anioObjetivo, 2027);
    assert.ok(!('prestacion' in e), 'sin detalle sensible no ve planta ni otros costos del presupuesto');
    assert.equal((await AC.estado(db, su)).prestacion, null, 'sin versión del presupuesto 2027 no hay costos que sumar');
    const bit = (await db.query(`SELECT accion FROM bitacora WHERE modulo = 'ACADEMICA' ORDER BY id`)).rows.map(r => r.accion);
    assert.deepEqual(bit, ['CARGAR_BASE_ACADEMICA', 'CARGAR_BASE_ACADEMICA', 'CARGAR_PLANTA_ACADEMICA', 'EDITAR_SUPUESTOS_ACADEMICOS', 'EDITAR_SUPUESTOS_ACADEMICOS']);
  });
  test('el presupuesto adopta el ingreso de Planeación académica y los borradores lo mantienen al día', async () => {
    const P = await import('../servidor/presupuesto/servicio.js');
    const { readFileSync } = await import('node:fs');
    const { crearModelo, FIXED, otrosNoAcademicos } = await import('../motor/index.js');
    const datos = JSON.parse(readFileSync(new URL('../datos/base2026.json', import.meta.url)));
    const base = await P.cargarDatosBase(db, su, { anioBase: 2026, descripcion: 'demo', contenido: datos });
    await P.crearEjercicio(db, su, 2027);
    const id = await P.crearVersion(db, su, { ejercicio: 2027, nombre: 'v', datosBaseId: base });
    assert.ok((await P.obtenerVersion(db, su, id)).supuestos.ingresoAcademico, 'una versión nueva nace con el ingreso de Planeación académica');
    await assert.rejects(P.ingresoAcademicoVersion(db, vis, id), e => e.codigo === 'NO_AUTORIZADO');
    const foto = await P.ingresoAcademicoVersion(db, su, id);
    assert.ok(foto.unidades[0] && foto.unidades[6], 'pregrado de las dos sedes');
    const e = await AC.estado(db, su), U = e.resultado.ingreso.porUnidad;
    assert.ok(Math.abs(foto.unidades[0].bruto - U.Sabaneta.bruto) < 1 && Math.abs(foto.unidades[0].desc - U.Sabaneta.descuentos - U.Sabaneta.notas) < 1);
    const v = await P.obtenerVersion(db, su, id), m = crearModelo(datos, v.supuestos), sin = crearModelo(datos, {});
    const r = m.run(m.params.Moderado).units, r0 = sin.run(sin.params.Moderado).units;
    const pM = m.params.Moderado;
    for (const i of [0, 6]) {
      const a = foto.unidades[i], o = otrosNoAcademicos(datos, i, { esp: !!a.especializaciones, mae: !!a.maestrias });
      /* auditoría 2026-12-03 (C1): Planeación académica reemplaza solo la matrícula de núcleo, por cuenta */
      assert.ok(Math.abs(a.parte - o.parte) < 1e-12 && a.otros.length === o.comp.length, 'la foto trae la parte por cuenta y el desglose');
      assert.ok(Math.abs(r[i].IBpa - a.bruto) < 1 && Math.abs(r[i].NET - (r[i].IBot - r[i].DSot + a.bruto - a.desc)) < 1, 'Moderado: la parte reemplazada es exactamente la de Planeación académica');
      /* C2: un solo volumen, el de Planeación académica */
      const vol = (a.bruto - a.desc) / ((1 + pM.price) * o.neto26);
      assert.ok(Math.abs(r[i].vol - vol) < 1e-12, 'el volumen de costos es el de Planeación académica');
      for (const c of r[i].compOtros) {
        /* Sabaneta: Escuela e investigación en su valor de 2026E (Diego, 2026-12-03) */
        if ((i === 0 && (c.k === 'Escuela' || c.k === 'Otros')) || (i === 6 && c.k === 'Escuela')) { assert.ok(Math.abs(c.ib - c.b26) < 1, `${c.k}: valor de 2026E`); continue; }
        const vO = i === 6 && c.k !== 'Derechos pecuniarios' ? 1 : vol;
        assert.ok(Math.abs(c.ib - c.b26 * (1 + pM.price) * vO) < 1, `${c.k}: 2026E × incremento × volumen`);
      }
      assert.ok(Math.abs(r[i].IBot - r[i].compOtros.reduce((t, c) => t + c.ib, 0)) < 1 && Math.abs(o.ib - r[i].compOtros.reduce((t, c) => t + c.b26, 0)) < 1, 'otros ingresos completos (Escuela, investigación, derechos)');
    }
    /* C3: sin el auxiliar contable (quien no ve el detalle sensible) el cálculo es el mismo */
    { const { DD, CCN, CTN, ...sinAux } = datos; const ms = crearModelo(sinAux, v.supuestos);
      assert.ok(Math.abs(ms.run(ms.params.Moderado).tot.RN - m.run(pM).tot.RN) < 1, 'mismo resultado sin el reparto por cuenta'); }
    for (const i of [3, 4, 5]) assert.ok(Math.abs(r[i].NET - r0[i].NET) < 1e-6, 'las unidades que Planeación académica no calcula no cambian');
    /* la cátedra programada y los mentores son los de Planeación académica (modelo del escenario) */
    assert.ok(foto.catedra && foto.catedra[0], 'la foto trae la cátedra de Sabaneta');
    const fc = foto.catedra[0][m.params.Moderado.vert ? 'v' : 't'];
    assert.ok(Math.abs(r[0].Cprog - (fc.c + fc.m)) < 1 && Math.abs(r[0].Cment - fc.m) < 1 && r[0].catedraPA, 'Moderado: cátedra de Planeación académica');
    assert.ok(Math.abs((r[0].C - r[0].Cprog) - Math.max(0, datos.H.C[0] - FIXED.doc.catSab26) * (1 + pM.ipc) * r[0].vol) < 1, 'la cátedra no programada sigue la regla con el volumen de Planeación académica');
    const tr = m.run({ ...m.params.Moderado, vert: 0 }).units[0], ft = foto.catedra[0].t;
    assert.ok(Math.abs(tr.Cprog - (ft.c + ft.m)) < 1, 'sin Vértice, la del modelo tradicional');
    /* los choques de sensibilidad siguen moviendo el ingreso reemplazado */
    const up = m.run(m.params.Moderado, { dVol: 0.1 }).units;
    assert.ok(Math.abs(up[0].IB / r[0].IB - 1.1) < 1e-9, 'volumen +10% mueve 10% el bruto');
    const dd = m.run(m.params.Moderado, { dDesc: 0.01 }).units;
    assert.ok(Math.abs((dd[0].DS - r[0].DS) / r[0].IB - 0.01) < 1e-9, '+1 punto de descuento');
    assert.ok(Math.abs(m.escenario('Moderado').pyg.units[0].IB - r[0].IB) < 1, 'el estado de resultados usa el bruto reemplazado');
    assert.equal((await P.ingresoAcademicoVersion(db, su, id, { conectar: false })), null);
    assert.ok(!('ingresoAcademico' in (await P.obtenerVersion(db, su, id)).supuestos), 'vuelve al cálculo anterior');
    await assert.rejects(P.editarSupuestos(db, su, id, { ingresoAcademico: foto }), /clave desconocida/, 'no se escribe a mano');
    /* al cambiar los supuestos de Planeación académica, el borrador vuelve a tomar su ingreso */
    await AC.guardarEntrada(db, su, 'supuestos', { ...SUP, posgrado: SUPUESTOS_POSGRADO, calendario: CALENDARIO_PREGRADO });
    assert.ok((await P.obtenerVersion(db, su, id)).supuestos.ingresoAcademico, 'se pone al día solo');
    /* subir el incremento de matrícula del presupuesto cambia el ingreso de Planeación académica en el borrador */
    const neto0 = x => x.unidades[0].bruto - x.unidades[0].desc;
    const a0 = (await P.obtenerVersion(db, su, id)).supuestos.ingresoAcademico;
    await P.editarSupuestos(db, su, id, { params: { Moderado: { price: 0.2 } } });
    const a1 = (await P.obtenerVersion(db, su, id)).supuestos.ingresoAcademico;
    assert.ok(neto0(a1) > neto0(a0) * 1.05, 'con +20% de matrícula el ingreso de PA sube');
    /* una versión enviada conserva su foto */
    await P.enviarARevision(db, su, id);
    const w = await P.crearVersion(db, su, { ejercicio: 2027, nombre: 'w', copiaDe: id });
    await P.editarSupuestos(db, su, w, { params: { Moderado: { price: 0.05 } } });
    assert.ok(neto0((await P.obtenerVersion(db, su, w)).supuestos.ingresoAcademico) < neto0(a1), 'cada borrador toma el ingreso con su propio precio y sus metas');
    assert.equal(neto0((await P.obtenerVersion(db, su, id)).supuestos.ingresoAcademico), neto0(a1), 'la enviada no cambia');
    /* otros ingresos (lo que Planeación académica no calcula) cargados en Supuestos */
    assert.throws(() => P.validarSupuestos({ ingresosOtros: { 9: { bruto: 1e6, desc: 0 } } }), /no tiene otros ingresos/);
    P.validarSupuestos({ ingresosOtros: { 1: { componentes: { 'Derechos pecuniarios': { bruto: 1e6, desc: 0 } } } } });
    assert.throws(() => P.validarSupuestos({ esicPct: 1.5 }), /esicPct/);
    assert.throws(() => P.validarSupuestos({ ingresosOtros: { 3: { bruto: 1e6, desc: 1.2 } } }), /descuento/);
    assert.throws(() => P.validarSupuestos({ ingresosOtros: { 5: { bruto: 1e6, desc: 0 } } }), /meta de ventas/, 'URE tiene un solo dueño');
    const sinOt = await P.obtenerVersion(db, su, w), mS = crearModelo(datos, sinOt.supuestos), rS = mS.run(mS.params.Moderado).units;
    assert.ok(Math.abs(rS[3].IBot - rS[3].IBmodelo) < 1 && rS[3].otrosCargados === false, 'sin cargar, Plus es el cálculo');
    await P.editarSupuestos(db, su, w, { ingresosOtros: { 3: { bruto: 900e6, desc: 0.1 }, 6: { bruto: 300e6, desc: 0.2 } } });
    const vw = await P.obtenerVersion(db, su, w), mw = crearModelo(datos, vw.supuestos), rw = mw.run(mw.params.Moderado).units;
    assert.ok(vw.supuestos.ingresosOtros[3].refIB > 0, 'guarda la referencia del Moderado');
    assert.ok(Math.abs(rw[3].IB - 900e6) < 1 && Math.abs(rw[3].DS - 90e6) < 1 && rw[3].otrosCargados, 'Moderado: Plus es lo cargado');
    assert.ok(Math.abs(rw[6].IBot - 300e6) < 1 && Math.abs(rw[6].IBpa - rS[6].IBpa) < 1, 'Barranquilla: solo cambia la parte que no es de Planeación académica');
    assert.ok(Math.abs(rw[0].NET - rS[0].NET) < 1, 'las demás unidades no cambian');
    const upw = mw.run(mw.params.Moderado, { dVol: 0.1 }).units;
    assert.ok(Math.abs(upw[3].IB / rw[3].IB - 1.1) < 1e-9, 'la sensibilidad mueve lo cargado');
    await P.editarSupuestos(db, su, w, { ingresosOtros: { 3: null } });
    const vw2 = await P.obtenerVersion(db, su, w);
    assert.ok(!(3 in vw2.supuestos.ingresosOtros) && vw2.supuestos.ingresosOtros[6], 'null vuelve al cálculo solo esa línea');
    await P.editarSupuestos(db, su, w, { ingresosOtros: { 6: null } });
    assert.ok(!('ingresosOtros' in (await P.obtenerVersion(db, su, w)).supuestos));
    /* por componente: cargar uno cambia solo ese componente */
    assert.throws(() => P.validarSupuestos({ ingresosOtros: { 6: { componentes: { Inventado: { bruto: 1, desc: 0 } } } } }), /componente desconocido/);
    const CO = rS[6].compOtros;
    assert.ok(CO && CO.length > 0 && CO.every(c => !c.cargado), 'Barranquilla abre sus otros ingresos por componente');
    assert.ok(Math.abs(CO.reduce((a, c) => a + c.ib, 0) - rS[6].IBot) < 1, 'los componentes suman los otros ingresos');
    const k0 = CO[0].k;
    await P.editarSupuestos(db, su, w, { ingresosOtros: { 6: { componentes: { [k0]: { bruto: CO[0].ib + 50e6, desc: 0.05 } } } } });
    const vc = await P.obtenerVersion(db, su, w), mc = crearModelo(datos, vc.supuestos), rc = mc.run(mc.params.Moderado).units;
    assert.ok(vc.supuestos.ingresosOtros[6].componentes[k0].refIB > 0, 'guarda la referencia del Moderado');
    const c0 = rc[6].compOtros.find(c => c.k === k0);
    assert.ok(c0.cargado && Math.abs(c0.ib - (CO[0].ib + 50e6)) < 1 && Math.abs(c0.ds - c0.ib * 0.05) < 1 && rc[6].otrosCargados, 'el componente es lo cargado');
    rc[6].compOtros.filter(c => c.k !== k0).forEach(c => assert.ok(Math.abs(c.ib - CO.find(x => x.k === c.k).ib) < 1 && !c.cargado, `${c.k} no cambia`));
    assert.ok(Math.abs(rc[6].IBot - rS[6].IBot - 50e6) < 1 && Math.abs(rc[6].IBpa - rS[6].IBpa) < 1, 'solo sube ese componente');
    assert.ok(Math.abs(mc.run(mc.params.Moderado, { dVol: 0.1 }).units[6].compOtros.find(c => c.k === k0).ib / c0.ib - 1.1) < 1e-9, 'la sensibilidad lo mueve');
    await P.editarSupuestos(db, su, w, { ingresosOtros: { 6: { componentes: { [k0]: null } } } });
    assert.ok(!('ingresosOtros' in (await P.obtenerVersion(db, su, w)).supuestos), 'null vuelve al cálculo');
    /* ajustes por rubro: solo líneas de costo o gasto; null vuelve a la regla */
    const liIB = datos.L.findIndex(l => l[1] === 'IB'), liF = datos.L.findIndex(l => l[1] === 'F' && l[3][0] > 0);
    await assert.rejects(P.editarSupuestos(db, su, w, { ajustesRubro: { [`${liIB}.0`]: { modo: 'valor', valor: 1, nota: 'abc' } } }), /no es una línea de costo/);
    await P.editarSupuestos(db, su, w, { ajustesRubro: { [`${liF}.0`]: { modo: 'valor', valor: 5e6, nota: '  contrato  ' } } });
    const va = await P.obtenerVersion(db, su, w);
    assert.equal(va.supuestos.ajustesRubro[`${liF}.0`].nota, 'contrato');
    await P.editarSupuestos(db, su, w, { ajustesRubro: { [`${liF}.0`]: null } });
    assert.ok(!('ajustesRubro' in (await P.obtenerVersion(db, su, w)).supuestos));
  });
});

describe('Metas comerciales e ingreso por intake', () => {
  const B = construirBase({ historial: HIST, planes: PLANES, listado: LIS });
  test('cascada de estudiantes: cada periodo cierra con el anterior por sede', () => {
    const P = proyectar(B, SUP), F = {};
    for (const f of P.flujos) (F[f.unidad] ||= {})[f.periodo] = f;
    let n = 0;
    for (const [u, X] of Object.entries(F)) P.periodos.forEach((t, i) => {
      if (!i || !X[t]) return; const a = X[P.periodos[i - 1]] || { matriculados: 0, terminan: 0, desertan: 0 }, b = X[t];
      assert.ok(Math.abs(a.matriculados - a.terminan - a.desertan - b.aReserva + b.nuevos + b.recuperados - b.matriculados) < 1e-9, `${u} ${t}`); n++;
    });
    assert.ok(n >= 4 && P.flujos.some(f => f.nuevos > 0) && P.flujos.some(f => f.terminan > 0) && P.flujos.some(f => f.aReserva > 0));
  });
  test('una sola tabla por programa e intake: el formato anterior se convierte sin cambiar totales ni mezcla', () => {
    const viejo = { metas: { Sabaneta: [30, 10, 10, 10, 10], Barranquilla: [5, 2, 2, 2, 2] }, metasPrograma: { Sabaneta: [{ programa: 'ADMINISTRACION', meta: 20 }, { programa: 'CONTADURIA', meta: 10, intakes: [1] }], Barranquilla: null } };
    const T = tablaMetas({ ...SUPUESTOS_ACADEMICOS, ...viejo });
    assert.deepEqual(T.Sabaneta.map(q => q.metas.map(x => Math.round(x * 100) / 100)), [[20, 10, 10, 10, 10], [10, 0, 0, 0, 0]]);
    assert.deepEqual(totalesMetas(T), { Sabaneta: [30, 10, 10, 10, 10], Barranquilla: [5, 2, 2, 2, 2] });
    const nuevo = { metasPrograma: { Sabaneta: [{ programa: 'ADMINISTRACION', metas: [20, 10, 10, 10, 10] }, { programa: 'CONTADURIA', metas: [10, 0, 0, 0, 0] }], Barranquilla: null }, metas: viejo.metas };
    const a = proyectar(B, { ...SUP, ...viejo }), b = proyectar(B, { ...SUP, ...nuevo });
    assert.deepEqual(a.estados, b.estados, 'mismo resultado con los dos formatos');
    assert.deepEqual(totalesMetas(tablaMetas(conMetas({ metas: { Sabaneta: [10, 0, 0, 0, 0], Barranquilla: [0, 0, 0, 0, 0] } }))).Sabaneta.map(Math.round), [10, 0, 0, 0, 0], 'solo totales: la tabla por defecto se escala');
  });
  test('los nuevos pagan desde su intake: el del intake k, a lo sumo 6 − k periodos', () => {
    const r = planeacionAcademica(B, { supuestos: { ...SUP, pausa: 0, desercion: Object.fromEntries(Object.keys(SUPUESTOS_ACADEMICOS.desercion).map(j => [j, 0])) }, price: 0.05, ipc: 0.05 });
    const I = r.ingreso.porIntake.Sabaneta;
    for (const o of I.intakes) { assert.ok(o.entran > 0); assert.ok(o.periodosPorEstudiante <= 6 - o.intake + 1e-9 && o.periodosPorEstudiante > 6 - o.intake - 1.5, `intake ${o.intake}`); }
    const tot = Object.values(r.ingreso.porIntake).reduce((a, u) => a + u.antiguos.neto + u.intakes.reduce((b, o) => b + o.neto, 0), 0);
    assert.ok(Math.abs(tot - Object.values(r.ingreso.porUnidad).reduce((a, u) => a + u.neto, 0)) < 1, 'nuevos + antiguos = ingreso de pregrado');
  });
  test('un dueño: la tabla del presupuesto fija las metas por intake de Sabaneta y Barranquilla', async () => {
    const { validarSupuestos, metasDesdeTabla } = await import('../servidor/presupuesto/servicio.js');
    const c = { metasPrograma: { Sabaneta: [{ programa: 'A', metas: [10, 1, 0, 2, 3] }, { programa: 'B', metas: [5, 0, 0, 0, 1] }], Barranquilla: [{ programa: 'A', metas: [4, 1, 1, 1, 1] }] } };
    validarSupuestos(c);
    assert.deepEqual(metasDesdeTabla(c).metas, { 0: [15, 1, 0, 2, 4], 6: [4, 1, 1, 1, 1] });
    const p = { metasPosgrado: { ESPECIALIZACION: [{ programa: 'E1', tipo: 'ESPECIALIZACION', metas: [3, 2] }, { programa: 'E2', tipo: 'ESPECIALIZACION', metas: [1, 0] }], MAESTRIA: [{ programa: 'M', tipo: 'MAESTRIA', metas: [6] }, { programa: 'MBA', tipo: 'MBA', metas: [4] }] } };
    validarSupuestos(p);
    assert.deepEqual(metasDesdeTabla(p).metas, { 1: [4, 2], 2: [10] });
    assert.throws(() => validarSupuestos({ metasPosgrado: { MAESTRIA: [{ programa: 'M', tipo: 'MAESTRIA', metas: [1, 2] }] } }), /metasPosgrado/);
    assert.throws(() => validarSupuestos({ metasPrograma: { Medellin: [] } }), /sede desconocida/);
    assert.throws(() => validarSupuestos({ metasPrograma: { Sabaneta: [{ programa: 'A', metas: [1] }] } }), /metasPrograma/);
    const nuevas = SUPUESTOS_POSGRADO.nuevas, r = AC.metasPosgradoDe(nuevas, { ESPECIALIZACION: [100, 50], MAESTRIAS: 30 });
    assert.deepEqual(r.filter(q => q.tipo === 'ESPECIALIZACION').map(q => q.metas), [100, 50]);
    assert.equal(r.filter(q => q.tipo !== 'ESPECIALIZACION').reduce((a, q) => a + q.metas, 0), 30);
  });
  test('el servicio acepta la tabla nueva y rechaza filas mal formadas', async () => {
    const db = desdePGlite(new PGlite()); await migrar(db);
    const su = await cargarActor(db, await A.inicializarSuperusuario(db, { correo: 'su@ceipa.edu.co', nombre: 'Super' }, ['ceipa.edu.co']));
    await AC.guardarEntrada(db, su, 'supuestos', { metasPrograma: { Sabaneta: [{ programa: 'X', metas: [1, 2, 3, 4, 5] }] } });
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { metasPrograma: { Sabaneta: [{ programa: 'X', metas: [1, 2] }] } }), /Metas por programa/);
  });
});

describe('Cómo se calcula', () => {
  test('el costo por grupo y de mentores que se explica es el mismo que usa la asignación', () => {
    const K = explicarCostos(0.05), cg = costosGrupo(0.05);
    for (const x of K.filas) {
      assert.ok(Math.abs(x.costoGrupo - cg(x.jornada, x.tipo)) < 1e-6);
      if (x.gruposCatedra) assert.ok(Math.abs(x.costoGrupo - x.costoGrupo2026 * 1.05) < 1e-6);
    }
    assert.ok(Math.abs(K.mentores.porEstudiante - mentorPorEstudiante(0.05)) < 1e-9);
  });
});
