/**
 * Módulo de Ejecución presupuestal: lectura del balance de prueba (incluido el formato por NIT de
 * Contai), clasificación por línea y unidad, semáforos, meses completados con el saldo anterior y
 * el servicio sobre PGlite. Todas las cifras y terceros son inventados.
 */
import { describe, test, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar } from '../servidor/db/conexion.js';
import { cargarActor } from '../servidor/admin/permisos.js';
import * as A from '../servidor/admin/admin.js';
import * as P from '../servidor/presupuesto/servicio.js';
import * as EJ from '../servidor/ejecucion/servicio.js';
import { leerBalance, fechaDelTitulo } from '../servidor/ejecucion/lectura.js';
import { semaforo, completarConSaldoAnterior, analizar } from '../motor/ejecucion.js';
import { datos } from './comun.js';

/* Balance por NIT con la forma del de Contai: título con la fecha, cuentas de mayor, total de la cuenta y una fila por tercero */
const ENC = ['Cuenta', 'Equivalencia', 'Nombre', 'NIT', 'Nombre NIT', 'Saldo Anterior', 'Débitos', 'Créditos', 'Nuevo Saldo'];
const BAL = [
  ['INSTITUCION DE EJEMPLO'], ['Balance de Prueba por NIT (Normal)  Sep-30-2026'], ENC,
  ['4', '', 'INGRESOS', '', '', -900, 0, 120, -1020],
  ['4305', '', 'SERVICIOS EDUCATIVOS', '', '', -900, 0, 120, -1020],
  ['43051402', '', 'MATRICULA PREGRADO', '', '', -900, 0, 120, -1020],
  ['43051402', '', 'MATRICULA PREGRADO', ' 1.000.000.001-1', 'ESTUDIANTE EJEMPLO UNO', -500, 0, 70, -570],
  ['43051402', '', 'MATRICULA PREGRADO', ' 1.000.000.002-2', 'ESTUDIANTE EJEMPLO DOS', -400, 0, 50, -450],
  ['1105', '', 'CAJA', '', '', 10, 5, 0, 15]
].map(f => f.map(x => (typeof x === 'number' ? x * 1e6 : x)));
const csv = filas => filas.map(f => f.map(x => (typeof x === 'string' && /[,"]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(',')).join('\n');

describe('Lectura del balance de prueba', () => {
  test('por NIT: usa el total de cada cuenta, sin terceros ni cuentas de mayor, con el saldo anterior', () => {
    const b = leerBalance(BAL);
    assert.equal(b.forma, 'débitos − créditos'); assert.equal(b.porTercero, true); assert.equal(b.conCC, false);
    assert.deepEqual(b.fecha, { mes: 9, anio: 2026 });
    const m = b.filas.find(f => f.cuenta === '43051402');
    assert.equal(b.filas.filter(f => f.cuenta.startsWith('4')).length, 1, 'ni 4 ni 4305 ni los terceros');
    assert.equal(m.movimiento, -120e6); assert.equal(m.anterior, -900e6);
    assert.ok(!JSON.stringify(b.filas).includes('EJEMPLO UNO'), 'las filas no llevan terceros');
    assert.deepEqual(b.terceros.map(t => [t[2], t[3], t[4]]), [['1.000.000.001-1', 'ESTUDIANTE EJEMPLO UNO', -70e6], ['1.000.000.002-2', 'ESTUDIANTE EJEMPLO DOS', -50e6]]);
  });
  test('sin fila de total: suma los terceros', () => {
    const b = leerBalance([ENC, ['51050601', '', 'SUELDOS', '1-1', 'A', 0, 30, 0, 30], ['51050601', '', 'SUELDOS', '2-2', 'B', 0, 20, 5, 15]]);
    assert.equal(b.filas[0].movimiento, 45);
  });
  test('con centro de costos y movimiento', () => {
    const b = leerBalance([['Cuenta', 'Centro de costos', 'Movimiento'], ['51050601', '1407002 Admon', '1.234,5'], ['5105', '1407002', 99]]);
    assert.deepEqual(b.filas.map(f => [f.cuenta, f.cc, f.movimiento]), [['51050601', '1407002', 1234.5]]);
  });
  test('fecha del título', () => {
    assert.deepEqual(fechaDelTitulo([['Balance a 31 de marzo de 2027']]), { mes: 3, anio: 2027 });
    assert.equal(fechaDelTitulo([['Balance de prueba']]), null);
  });
  test('rechaza un archivo sin columnas reconocibles', () => assert.throws(() => leerBalance([['a', 'b'], [1, 2]]), /No se reconoce/));
});

describe('Motor de ejecución', () => {
  test('semáforos', () => {
    assert.equal(semaforo('ingreso', 100, 99).color, 'verde');
    assert.equal(semaforo('ingreso', 100, 93).color, 'amarillo');
    assert.equal(semaforo('ingreso', 100, 80).color, 'rojo');
    assert.equal(semaforo('gasto', 100, 101).color, 'verde');
    assert.equal(semaforo('gasto', 100, 105).color, 'amarillo');
    assert.equal(semaforo('gasto', 100, 120).color, 'rojo');
    assert.equal(semaforo('gasto', 100, 50).color, 'azul');
    assert.equal(semaforo('gasto', 0, 10e6).color, 'rojo');
    assert.equal(semaforo('ingreso', -100, -50).color, 'verde', 'resultado negativo que mejora');
  });
  test('el saldo anterior completa los meses sin balance y cuadra el acumulado', () => {
    const R = Array(12).fill(null); R[2] = [[5, 0]];
    const P = Array.from({ length: 12 }, (_, m) => [[m === 0 ? 1 : 3, 0]]);
    const est = completarConSaldoAnterior(R, [{ mes: 3, previo: [[40, 0]] }], P);
    assert.deepEqual(est, [1, 2]);
    assert.equal(R[0][0][0] + R[1][0][0], 40); assert.equal(R[0][0][0], 10);
  });
  test('analizar devuelve rubros, líneas y serie', () => {
    const P = Array.from({ length: 12 }, () => datos.L.map(l => l[3].map(v => v / 12)));
    const a = analizar(datos, P, P.map((x, m) => (m < 3 ? x : null)), { hasta: 3 });
    const net = a.rubros.find(r => r.k === 'NET');
    assert.ok(Math.abs(net.pct - 1) < 1e-9); assert.equal(net.color, 'verde');
    assert.equal(a.serie.filter(s => s.cargado).length, 3);
  });
});

process.env.FINANTIA_LLAVE_NOMINA ||= (await import('node:crypto')).randomBytes(32).toString('base64');

describe('Servicio de ejecución', () => {
  let db, su, vis;
  before(async () => {
    db = desdePGlite(new PGlite()); await migrar(db);
    su = await cargarActor(db, await A.inicializarSuperusuario(db, { correo: 'su@ceipa.edu.co', nombre: 'Super' }, ['ceipa.edu.co']));
    const { DD, CCN, CTN, ...sinAuxiliar } = datos; /* como el sitio de pruebas: usa el reparto de datos/base2026.json */
    await P.cargarDatosBase(db, su, { anioBase: 2026, descripcion: 'Base', contenido: sinAuxiliar });
    const idv = await A.crearUsuario(db, su, { correo: 'vis@ceipa.edu.co', nombre: 'Consulta' }, ['ceipa.edu.co']);
    await A.asignarAcceso(db, su, idv, 'EJECUCION', 'VISUALIZACION');
    vis = await cargarActor(db, idv);
  });
  test('sube el balance de septiembre, rechaza el mes equivocado y estima enero a agosto', async () => {
    const contenido = Buffer.from(csv(BAL));
    await assert.rejects(EJ.subirMes(db, su, 2026, 8, { nombre: 'bal.csv', contenido }), /septiembre de 2026/);
    await assert.rejects(EJ.subirMes(db, vis, 2026, 9, { nombre: 'bal.csv', contenido }), e => e.codigo === 'NO_AUTORIZADO');
    const r = await EJ.subirMes(db, su, 2026, 9, { nombre: 'bal.csv', contenido });
    assert.equal(r.filas, 1); assert.equal(r.conCC, false);
    const t = await EJ.tablero(db, su, 2026);
    assert.deepEqual(t.estimados, [1, 2, 3, 4, 5, 6, 7, 8]);
    const ib = R => R.reduce((s, f, li) => s + (datos.L[li][1] === 'IB' ? f.reduce((a, b) => a + b, 0) : 0), 0);
    const aparte = t.meses[0].aparte.IB;
    assert.ok(Math.abs(ib(t.R[8]) + aparte - 120e6) < 1, 'septiembre: 120 de ingreso (ESIC aparte)');
    const acum = t.R.slice(0, 9).reduce((s, R) => s + ib(R), 0);
    assert.ok(Math.abs(acum - 1020e6 * ib(t.R[8]) / 120e6) < 10, 'el acumulado a septiembre es el nuevo saldo');
    assert.equal(t.sensible, true);
  });
  test('el detalle por cuenta exige el detalle sensible', async () => {
    const li = datos.L.findIndex(l => l[1] === 'IB');
    await assert.rejects(EJ.detalleLinea(db, vis, 2026, { linea: li }), e => e.codigo === 'NO_AUTORIZADO');
    const t = await EJ.tablero(db, vis, 2026); assert.equal(t.sensible, false);
  });
  test('terceros: se guardan cifrados, bajan en el detalle y dan el peso de cada tercero al presupuesto siguiente', async () => {
    const raw = (await db.query('SELECT filas, terceros, n_terceros FROM ejecucion_mes WHERE anio = 2026 AND mes = 9')).rows[0];
    assert.equal(raw.n_terceros, 2);
    assert.ok(!Buffer.from(raw.terceros).toString('latin1').includes('EJEMPLO'), 'el nombre del tercero no queda en claro');
    assert.ok(!JSON.stringify(raw.filas).includes('EJEMPLO'));
    const li = datos.L.findIndex(l => l[1] === 'IB');
    const det = await EJ.detalleLinea(db, su, 2026, { linea: li });
    const c = det.find(x => x.cuenta === '43051402');
    assert.deepEqual(c.terceros.map(t => t.nombre), ['ESTUDIANTE EJEMPLO UNO', 'ESTUDIANTE EJEMPLO DOS']);
    assert.ok(Math.abs(c.terceros.reduce((s, t) => s + t.valor, 0) - c.valor) < 1, 'los terceros suman la cuenta');
    assert.ok(Math.abs(c.terceros[0].valor / c.valor - 70 / 120) < 1e-9, 'septiembre: peso del movimiento del mes');
    /* Presupuesto 2027: peso de cada tercero en lo acumulado de 2026 (saldo anterior + septiembre) */
    const r = await P.tercerosCuenta(db, su, 2027, { cuenta: '43051402' });
    assert.equal(r.anio, 2026); assert.equal(r.hasta, 9);
    assert.ok(Math.abs(r.terceros[0].peso - 570 / 1020) < 1e-9);
    await assert.rejects(P.tercerosCuenta(db, vis, 2027, { cuenta: '43051402' }), e => e.codigo === 'NO_AUTORIZADO');
    await assert.rejects(P.tercerosCuenta(db, su, 2027, { cuenta: "4305'" }), e => e.codigo === 'DATOS_INVALIDOS');
    /* Sin llave del servidor: el balance se carga sin terceros */
    const llave = process.env.FINANTIA_LLAVE_NOMINA; delete process.env.FINANTIA_LLAVE_NOMINA;
    try {
      const r2 = await EJ.subirMes(db, su, 2026, 9, { nombre: 'bal.csv', contenido: Buffer.from(csv(BAL)) });
      assert.equal(r2.terceros, 0); assert.equal(r2.tercerosSinLlave, true);
    } finally { process.env.FINANTIA_LLAVE_NOMINA = llave; }
  });
  test('proveedores del año (Ejecución): lo causado a cada tercero por rubro y mes, con el saldo anterior aparte', async () => {
    const BAL10 = [
      ['INSTITUCION DE EJEMPLO'], ['Balance de Prueba por NIT (Normal)  Oct-31-2026'], ENC,
      ['51011901', '', 'GASTO DE EJEMPLO', '', '', 90, 30, 0, 120],
      ['51011901', '', 'GASTO DE EJEMPLO', ' 900.000.001-1', 'PROVEEDOR EJEMPLO UNO', 60, 20, 0, 80],
      ['51011901', '', 'GASTO DE EJEMPLO', ' 900.000.002-2', 'PROVEEDOR EJEMPLO DOS', 30, 10, 0, 40]
    ].map(f => f.map(x => (typeof x === 'number' ? x * 1e6 : x)));
    await EJ.subirMes(db, su, 2026, 10, { nombre: 'bal10.csv', contenido: Buffer.from(csv(BAL10)) });
    try {
      const r = await EJ.proveedores(db, su, 2026);
      assert.equal(r.anio, 2026); assert.equal(r.antesDe, 10); assert.equal(r.meses[9], true);
      const todos = r.rubros.flatMap(x => x.proveedores), de = n => todos.filter(p => p.nombre === n);
      const sum = (xs, f) => xs.reduce((a, p) => a + f(p), 0);
      assert.ok(r.rubros.every(x => !['IB', 'DS'].includes(x.rubro)), 'sin ingresos');
      assert.ok(Math.abs(sum(de('PROVEEDOR EJEMPLO UNO'), p => p.meses[9]) - 20e6) < 1, 'octubre: 20 al proveedor uno');
      assert.ok(Math.abs(sum(de('PROVEEDOR EJEMPLO UNO'), p => p.antes) - 60e6) < 1, 'enero a septiembre: 60 (saldo anterior)');
      assert.ok(Math.abs(sum(todos, p => p.total) - 120e6) < 1, 'el total es el nuevo saldo de la cuenta');
      const u0 = await EJ.proveedores(db, su, 2026, { unidad: '0' });
      assert.ok(sum(u0.rubros, x => x.total) <= 120e6 + 1);
      await assert.rejects(EJ.proveedores(db, vis, 2026), e => e.codigo === 'NO_AUTORIZADO');
      await assert.rejects(EJ.proveedores(db, su, 2026, { unidad: 'x' }), e => e.codigo === 'DATOS_INVALIDOS');
      /* Auxiliar de egresos: lo pagado por tercero frente a lo causado */
      const EGR = [['Auxiliar de comprobantes de egreso'], ['Fecha', 'Comprobante', 'Cuenta', 'Nit', 'Nombre tercero', 'Débito', 'Crédito'],
        ['15/10/2026', 'CE-1', '22050501', '900.000.001-1', 'PROVEEDOR EJEMPLO UNO', '50.000.000', '0'],
        ['15/10/2026', 'CE-1', '23654001', '900.000.001-1', 'PROVEEDOR EJEMPLO UNO', '0', '2.000.000'],
        ['15/10/2026', 'CE-1', '11100501', '900.000.001-1', 'PROVEEDOR EJEMPLO UNO', '0', '48.000.000'],
        ['2026-11-03', 'CE-2', '22050501', '900000002', 'PROVEEDOR EJEMPLO DOS', '10.000.000', '0'],
        ['2025-12-20', 'CE-0', '22050501', '900000002', 'PROVEEDOR EJEMPLO DOS', '5.000.000', '0'], ['', '', '', '', 'Total', '65.000.000', '50.000.000']];
      await assert.rejects(EJ.subirEgresos(db, vis, 2026, { nombre: 'egr.csv', contenido: Buffer.from(csv(EGR)) }), e => e.codigo === 'NO_AUTORIZADO');
      const ce = await EJ.subirEgresos(db, su, 2026, { nombre: 'egr.csv', contenido: Buffer.from(csv(EGR)) });
      assert.deepEqual(ce.meses, [10, 11]); assert.equal(ce.otrosAnios, 1); assert.equal(ce.terceros, 2);
      const raw = (await db.query('SELECT cifrado FROM ejecucion_egreso_mes WHERE anio = 2026 AND mes = 10')).rows[0];
      assert.ok(!Buffer.from(raw.cifrado).toString('latin1').includes('EJEMPLO'), 'el tercero no queda en claro');
      const e = (await EJ.proveedores(db, su, 2026)).egresos, uno = e.lista.find(x => x.nombre === 'PROVEEDOR EJEMPLO UNO');
      assert.equal(e.terceros, 2); assert.ok(Math.abs(e.total - 60e6) < 1, 'sin bancos ni retenciones: 50 + 10');
      assert.ok(Math.abs(uno.pagado - 50e6) < 1 && Math.abs(uno.meses[9] - 50e6) < 1 && uno.comprobantes === 1);
      assert.ok(Math.abs(uno.causado - 80e6) < 1, 'lo causado al mismo NIT, aunque el balance lo escriba con puntos y dígito');
      const otraForma = await EJ.subirEgresos(db, su, 2026, { nombre: 'egr2.csv', contenido: Buffer.from(csv([['Fecha', 'NIT', 'Beneficiario', 'Valor pagado'], ['2026-11-30', '900000002', 'PROVEEDOR EJEMPLO DOS', '7000000']])) });
      assert.deepEqual(otraForma.meses, [11], 'reemplaza solo noviembre');
      assert.ok(Math.abs((await EJ.proveedores(db, su, 2026)).egresos.total - 57e6) < 1);
      await assert.rejects(EJ.subirEgresos(db, su, 2026, { nombre: 'x.csv', contenido: Buffer.from('a,b\n1,2') }), /auxiliar de egresos/);
      await EJ.borrarEgresos(db, su, 2026, 11); await EJ.borrarEgresos(db, su, 2026, 10);
      assert.equal((await EJ.proveedores(db, su, 2026)).egresos.terceros, 0);
    } finally { await EJ.borrarMes(db, su, 2026, 10); }
  });
  test('quitar un balance', async () => {
    await EJ.borrarMes(db, su, 2026, 9);
    assert.equal((await EJ.tablero(db, su, 2026)).meses.length, 0);
    await assert.rejects(EJ.borrarMes(db, su, 2026, 9), e => e.codigo === 'NO_ENCONTRADO');
  });
});

describe('ESIC por fuera', () => {
  test('con centro de costos, todo el movimiento de ESIC va aparte y no entra en el real', async () => {
    const { mapaDesdeBase, clasificarBalance, participacion } = await import('../motor/ejecucion.js');
    const mapa = mapaDesdeBase(datos); if (!mapa) return;
    const part = participacion(datos.L.map(l => l[3]), datos);
    const cta = [...mapa.cuenta.keys()].find(c => /^72/.test(c)), ing = [...mapa.cuenta.keys()].find(c => /^4305/.test(c));
    const filas = [
      { cuenta: cta, cc: '1701003', nombreCC: 'DOCENCIA PREGRADO ESIC', movimiento: 100 },
      { cuenta: ing, cc: '1701001', nombreCC: 'CONVENIO EDUCATIVO ESIC', movimiento: -300 }
    ];
    const oi = [...mapa.cuenta.keys()].find(c => /^48/.test(c));
    const x = clasificarBalance(filas, datos, mapa, part);
    assert.equal(x.real.flat().reduce((s, v) => s + Math.abs(v), 0), 0);
    assert.equal(x.aparte.GASTO, 100);
    assert.equal((x.aparte.IB || 0) + (x.aparte.OI || 0), 300);
    /* Lo que CEIPA le factura a ESIC (otros ingresos) sí entra */
    const y = clasificarBalance([{ cuenta: oi, cc: '1701003', nombreCC: 'DOCENCIA PREGRADO ESIC', movimiento: -50 }], datos, mapa, part);
    assert.ok(Math.abs(y.real.flat().reduce((s, v) => s + v, 0) - 50) < 1e-6);
    assert.equal(y.aparte.OI, undefined);
  });
});
