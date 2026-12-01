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
import { construirBase, periodoNota, jornadaGrupo, proyectar, asignar, tiemposCompletos, ingresoPregrado, planeacionAcademica, generador } from '../motor/academica/index.js';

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

describe('Proyección, asignación e ingreso', () => {
  const B = construirBase({ historial: HIST, planes: PLANES, listado: LIS });
  const P = proyectar(B, SUP);
  test('reproducible con la misma semilla; grupos enteros que respetan el tope', () => {
    assert.deepEqual(proyectar(B, SUP).programacion, P.programacion);
    const alReves = { ...B, mixProg: {}, estudiantes: B.estudiantes.map(e => ({ ...e, mix: Object.fromEntries(Object.entries(e.mix).reverse()) })) };
    assert.deepEqual(proyectar(alReves, SUP).programacion, P.programacion, 'no depende del orden de las claves (jsonb las reordena)');
    assert.equal(P.periodos[0], '2026-5'); assert.equal(P.periodos.length, 7); assert.equal(P.anioObjetivo, 2027);
    for (const g of P.programacion) {
      assert.ok(Number.isInteger(g.grupos) && g.grupos >= 1);
      assert.ok(g.estudiantes <= g.grupos * ({ PD: 40, PN: 40, HN: 40, HV: 40, V: 60, BD: 30, BN: 30 })[g.jornada]);
      assert.equal(g.tipo, COMUNES.includes(g.nucleo) ? 'Común' : 'Específico');
    }
    assert.ok(P.rango.min <= P.rango.mediana && P.rango.mediana <= P.rango.max);
  });
  test('los estados cuadran: nadie se pierde entre matriculados, reserva y salidas', () => {
    const p0 = P.estados.filter(e => e.periodo === '2026-5').reduce((s, e) => s + e.matriculados + e.reserva, 0);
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
    assert.ok(Math.abs(f.neto - f.matriculados * 2200000 * 0.7) < 1e-3);
    const tot = planeacionAcademica(B, { supuestos: SUP, planta: PLANTA, price: 0.1, ipc: 0.05 });
    assert.ok(tot.ingreso.porUnidad.Sabaneta.neto > 0);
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
    await assert.rejects(AC.subirBase(db, su, arch.slice(0, 2)), /Faltan archivos: listado/);
    await assert.rejects(AC.subirBase(db, su, [arch[0], archivo('planes', 'p.csv', [{ X: 1 }]), arch[2]]), /columnas|NUCLEO/);
    const r = await AC.subirBase(db, su, arch);
    assert.equal(r.resumen.estudiantes, 160); assert.equal(r.resumen.periodoActual, '2026-05');
    const g = (await db.query('SELECT contenido::text AS t FROM academica_base')).rows[0].t;
    assert.ok(!/90000\d{4}/.test(g));
  });
  test('planta desde la nómina por cargo (solo docentes) y supuestos validados', async () => {
    const nom = [{ rubro: 'Docentes', proceso: 'Docentes Tiempo Completo Sabaneta', cargo: 'Docente de tiempo completo', continuan: 3, nuevos: 1, vacantes: 0, costo_anual: 1 },
      { rubro: 'Docentes', proceso: 'Docentes Medio Tiempo Sabaneta', cargo: 'Docente medio tiempo', continuan: 2, nuevos: 0, vacantes: 0, costo_anual: 1 },
      { rubro: 'Admin', proceso: 'Rectoría', cargo: 'Asistente', continuan: 1, nuevos: 0, vacantes: 0, costo_anual: 1 }];
    await AC.subirPlanta(db, su, { nombre: 'nomina.csv', contenido: Buffer.from(csv(nom)) });
    await assert.rejects(AC.guardarEntrada(db, su, 'supuestos', { pausa: 2 }), /pausa/);
    await assert.rejects(AC.guardarEntrada(db, vis, 'supuestos', {}), e => e.codigo === 'NO_AUTORIZADO');
    await AC.guardarEntrada(db, su, 'supuestos', SUP);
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
    assert.deepEqual(bit, ['CARGAR_BASE_ACADEMICA', 'CARGAR_PLANTA_ACADEMICA', 'EDITAR_SUPUESTOS_ACADEMICOS', 'EDITAR_SUPUESTOS_ACADEMICOS']);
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
