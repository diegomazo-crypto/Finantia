/**
 * Nómina por cargo (cifrada, solo con detalle sensible) y evaluación del presupuesto del equipo
 * (solo 2027). Corre sobre PGlite con los usuarios de `npm run demo`; las cifras son de ejemplo.
 */
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar } from '../servidor/db/conexion.js';
import { crearServidor } from '../servidor/web/servidor.js';
import { sembrarDemo } from '../servidor/web/demo.js';
import { crearNomina, interpretarNomina, numero, leerCsv, contenidoDeArchivo, avisosCarga } from '../servidor/presupuesto/nomina.js';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { leerXlsx } from '../servidor/presupuesto/xlsx.js';
import { libroXlsx } from '../web/xlsx.js';
import { clase, costoAnual, planNomina, smmlv2027, SMMLV_2026 } from '../motor/nomina.js';
import { interpretarPersonas } from '../servidor/presupuesto/nomina.js';
import { validarEvaluacion, evaluacionDesdeFilas } from '../servidor/presupuesto/evaluacion.js';
import { crearAsistente } from '../servidor/presupuesto/asistente.js';
import { cifrasLectura, cambiosLectura } from '../motor/partidas.js';

const U = { su: 'superusuario@demo.finantia', adm: 'administracion@demo.finantia', apr: 'aprobacion@demo.finantia', con: 'consulta@demo.finantia' };
const LLAVE = randomBytes(32);
let db, srv, base, sinLlave, baseSinLlave, otraLlave, baseOtra;

const CSV = '﻿Rubro;Proceso;Cargo;Continúan;Nuevos;Vacantes;Salario 2026;Salario 2027;Costo anual\n'
  + '4.1 Costos de prestación;Docentes Pregrado;Profesor tiempo completo;10;1;0;$ 8.000.000;8.480.000;1.500.000.000,50\n'
  + '4.1;Docentes Pregrado;Coordinador académico;1;0;0;9000000;9540000;150000000\n'
  + 'DIRECCION;Rectoría;Cargo de dirección;1;0;0;40.000.000;42.400.000;700.000.000\n'
  + '"6.3";"Financiera; tributaria";"Analista ""senior""";2,5;0;1;5000000;5300000;250000000\n';

const escuchar = async s => { await new Promise(r => s.listen(0, '127.0.0.1', r)); return `http://127.0.0.1:${s.address().port}`; };
async function pedir(b, metodo, ruta, { como, cuerpo, crudo, nombre } = {}) {
  const h = { 'X-Finantia': '1' };
  if (como) h['X-Finantia-Correo'] = como;
  if (cuerpo !== undefined) h['Content-Type'] = 'application/json';
  if (crudo !== undefined) { h['Content-Type'] = 'application/octet-stream'; h['X-Nombre'] = encodeURIComponent(nombre); }
  const r = await fetch(b + ruta, { method: metodo, headers: h, body: crudo !== undefined ? crudo : cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  return { status: r.status, datos: await r.json().catch(() => null) };
}
const ok = async (p, status = 200) => { const r = await p; assert.equal(r.status, status, JSON.stringify(r.datos)); return r.datos; };
const subir = (como, texto, nombre = 'nomina.csv', b = base) => pedir(b, 'POST', '/api/presupuesto/ejercicios/2027/nomina', { como, crudo: Buffer.isBuffer(texto) ? texto : Buffer.from(texto, 'utf8'), nombre });
const XLSX = readFileSync(new URL('./referencias/nomina_ejemplo.xlsx', import.meta.url));
const inflar = (d, max) => inflateRawSync(d, { maxOutputLength: max });
const aXlsx = async filas => Buffer.from(await libroXlsx(filas).arrayBuffer());

before(async () => {
  db = desdePGlite(new PGlite());
  await migrar(db);
  await sembrarDemo(db);
  const auth = { modo: 'desarrollo' };
  srv = crearServidor(db, { auth, nomina: crearNomina({ llave: LLAVE }) });
  sinLlave = crearServidor(db, { auth, nomina: crearNomina({ env: {} }) });
  otraLlave = crearServidor(db, { auth, nomina: crearNomina({ llave: randomBytes(32) }) });
  [base, baseSinLlave, baseOtra] = await Promise.all([srv, sinLlave, otraLlave].map(escuchar));
});
after(async () => { await Promise.all([srv, sinLlave, otraLlave].map(s => new Promise(r => s.close(r)))); await db.cerrar(); });

describe('Lectura del archivo de nómina', () => {
  test('números en formato colombiano o con punto decimal', () => {
    assert.equal(numero('$ 8.000.000'), 8e6);
    assert.equal(numero('1.500.000.000,50'), 1500000000.5);
    assert.equal(numero('1.500'), 1500);
    assert.equal(numero('2,5'), 2.5);
    assert.equal(numero('0.5'), 0.5);
    assert.equal(numero('259727785.1208'), 259727785.1208);
    assert.equal(numero('1,234,567'), 1234567);
    assert.equal(numero(''), 0);
    assert.ok(Number.isNaN(numero('abc')));
  });

  test('CSV con punto y coma, comillas y encabezados con tildes', () => {
    assert.deepEqual(leerCsv('a;"b;c";"d ""e"""\r\n1;2;3\n'), [['a', 'b;c', 'd "e"'], ['1', '2', '3']]);
    const f = interpretarNomina(CSV.slice(1));
    assert.equal(f.length, 4);
    assert.deepEqual(f.map(x => x.rubro), ['PRESTACION', 'PRESTACION', 'DIRECCION', 'ADMINISTRATIVOS']);
    assert.equal(f[3].proceso, 'Financiera; tributaria');
    assert.equal(f[3].cargo, 'Analista "senior"');
    assert.equal(f[3].continuan, 2.5);
    assert.equal(f[0].costoAnual, 1500000000.5);
  });

  test('acepta nombre y cédula de cada persona e ignora correos; rechaza rubros desconocidos y columnas faltantes', () => {
    const [f] = interpretarNomina('rubro;proceso;cargo;Cédula;Nombres;Apellidos;Correo;continuan;nuevos;vacantes;salario_2027;costo_anual\n4.1;A;B;1.017.123.456;Ana María;Pérez Gómez;ana@x.co;1;0;0;1;1');
    assert.equal(f.cedula, '1017123456');
    assert.equal(f.nombre, 'Ana María Pérez Gómez');
    assert.ok(!JSON.stringify(f).includes('ana@x.co'), 'el correo no se guarda');
    assert.throws(() => interpretarNomina('rubro;proceso;cargo;cedula;continuan;nuevos;vacantes;salario_2027;costo_anual\n4.1;A;B;<script>;1;0;0;1;1'), /cédula inválida/);
    assert.throws(() => interpretarNomina('rubro;proceso;cargo;continuan;nuevos;vacantes;salario_2027;costo_anual\n5.1;A;B;1;0;0;1;1'), /Fila 2: rubro "5.1" desconocido/);
    assert.throws(() => interpretarNomina('rubro;proceso;cargo\n4.1;A;B'), /No se reconoce el formato del archivo. Columnas encontradas: rubro, proceso, cargo.*Item informe.*por cargo faltan: continuan/s);
    assert.throws(() => interpretarNomina('rubro;proceso;cargo;continuan;nuevos;vacantes;salario_2027;costo_anual\n4.1;A;B;-1;0;0;1;1'), /Fila 2: valor inválido en continuan/);
  });
});

describe('Nómina por cargo por la API', () => {
  test('sin llave de cifrado no se puede cargar y lo dice', async () => {
    const r = await ok(pedir(baseSinLlave, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }));
    assert.deepEqual(r, { activa: false, carga: null, filas: [] });
    const s = await subir(U.adm, CSV, 'nomina.csv', baseSinLlave);
    assert.equal(s.status, 503);
    assert.match(s.datos.error, /FINANTIA_LLAVE_NOMINA/);
  });

  test('solo quien tiene el detalle sensible la ve; solo quien además edita la sube', async () => {
    assert.equal((await subir(U.con, CSV)).status, 403, 'consulta no sube');
    assert.equal((await subir(U.apr, CSV)).status, 403, 'aprobación sin detalle sensible no sube');
    const { id } = await ok(subir(U.adm, CSV, 'Nómina 2027.csv'));
    for (const como of [U.con, U.apr]) assert.equal((await pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como })).status, 403);
    const r = await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }));
    assert.equal(r.carga.id, id);
    assert.equal(r.carga.nombre, 'Nómina 2027.csv');
    assert.equal(r.carga.filas, 4);
    assert.equal(r.carga.personas, 16.5);
    assert.equal(r.carga.costoTotal, 2600000000.5);
    assert.equal(r.filas[2].cargo, 'Cargo de dirección');
    assert.equal((await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.su }))).filas.length, 4, 'el Superusuario la ve');
  });

  test('en la base queda cifrada; la bitácora guarda totales, no cargos ni salarios', async () => {
    const fila = (await db.query('SELECT cifrado, iv, etiqueta FROM nomina_carga WHERE retirado_en IS NULL')).rows[0];
    const crudo = Buffer.from(fila.cifrado).toString('latin1');
    assert.ok(!crudo.includes('Profesor') && !crudo.includes('8480000'), 'el contenido no está en claro');
    assert.equal(Buffer.from(fila.iv).length, 12);
    assert.equal(Buffer.from(fila.etiqueta).length, 16);
    const bit = (await db.query("SELECT accion, antes::text, despues::text, detalle FROM bitacora WHERE accion IN ('SUBIR_NOMINA', 'VER_NOMINA')")).rows;
    assert.ok(bit.some(b => b.accion === 'SUBIR_NOMINA') && bit.some(b => b.accion === 'VER_NOMINA'));
    assert.ok(bit.every(b => !JSON.stringify(b).includes('Profesor') && !JSON.stringify(b).includes('8480000')));
    const v = await ok(pedir(base, 'GET', '/api/presupuesto/versiones/1', { como: U.adm }));
    assert.ok(!JSON.stringify(v).includes('Cargo de dirección'), 'la nómina por cargo no entra en la versión (ni al asistente)');
  });

  test('con otra llave no se puede leer, pero se informa y se puede reemplazar', async () => {
    const r = await pedir(baseOtra, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm });
    assert.equal(r.status, 200);
    assert.match(r.datos.error, /descifrar/);
    assert.ok(r.datos.carga.id && !r.datos.filas.length, 'muestra la carga vigente sin su contenido');
  });

  test('rechaza otro formato y archivos que no son UTF-8', async () => {
    assert.equal((await subir(U.adm, CSV, 'nomina.xlsx')).status, 422, 'un CSV con extensión .xlsx');
    assert.equal((await subir(U.adm, XLSX, 'nomina.csv')).status, 422, 'un Excel con extensión .csv');
    assert.equal((await subir(U.adm, CSV, 'nomina.pdf')).status, 422);
    const latin1 = await pedir(base, 'POST', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm, crudo: Buffer.from('rubro;proceso;cargo;continuan;nuevos;vacantes;salario_2027;costo_anual\n4.1;Dirección;B;1;0;0;1;1', 'latin1'), nombre: 'n.csv' });
    assert.equal(latin1.status, 422);
    assert.match(latin1.datos.error, /UTF-8/);
  });

  test('una carga nueva reemplaza la anterior y borra su contenido; retirar también lo borra', async () => {
    const antes = (await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }))).carga.id;
    const { id } = await ok(subir(U.adm, CSV.replace('Profesor tiempo completo', 'Profesor TC')));
    const vieja = (await db.query('SELECT cifrado, retirado_en FROM nomina_carga WHERE id = $1', [antes])).rows[0];
    assert.equal(vieja.cifrado, null);
    assert.ok(vieja.retirado_en);
    assert.equal((await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }))).filas[0].cargo, 'Profesor TC');
    assert.equal((await pedir(base, 'DELETE', `/api/presupuesto/nomina/${id}`, { como: U.con })).status, 403);
    await ok(pedir(base, 'DELETE', `/api/presupuesto/nomina/${id}`, { como: U.adm }));
    assert.equal((await db.query('SELECT cifrado FROM nomina_carga WHERE id = $1', [id])).rows[0].cifrado, null);
    assert.equal((await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }))).carga, null);
    assert.equal((await pedir(base, 'DELETE', `/api/presupuesto/nomina/${id}`, { como: U.adm })).status, 404);
  });
});

describe('Evaluación del presupuesto del equipo', () => {
  const EV = {
    referencia: 'Ejemplo de prueba.',
    rubros: [{ clave: 'NET', equipo: 61e9, lectura: 'El equipo proyecta más ingreso.' }, { clave: 'RN', equipo: -1e8 }],
    unidades: [{ unidad: 'PRE', equipo: 33e9, lectura: 'Base distinta.' }, { unidad: 'BAQ', equipo: 7e9 }],
    partidas: [{ codigo: 'CP201', rubro: 'Materiales', equipo: 9e7, modelo: 4e7, explicacion: 'Desarrollo de material.' }],
    observaciones: [{ titulo: 'Soportes', texto: 'Validar partidas.' }],
    conclusiones: ['Conclusión de prueba.']
  };

  test('valida el contenido', () => {
    assert.throws(() => validarEvaluacion({ rubros: [{ clave: 'XX', equipo: 1 }] }), /clave desconocida/);
    assert.throws(() => validarEvaluacion({ rubros: [{ clave: 'NET', equipo: '1' }] }), /debe ser un número/);
    assert.throws(() => validarEvaluacion({ unidades: [{ unidad: 'PRE', equipo: 1 }, { unidad: 'PRE', equipo: 2 }] }), /repetidas/);
    assert.throws(() => validarEvaluacion({}), /no trae cifras/);
    assert.deepEqual(validarEvaluacion(EV).rubros[1], { clave: 'RN', equipo: -1e8, lectura: '' });
  });

  test('solo existe para 2027 y solo con el detalle sensible', async () => {
    // Viene cargada desde la instalación (datos/evaluacion2027.json): nadie tiene que volver a subirla
    const inicial = (await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm }))).evaluacion;
    assert.ok(inicial.rubros.length > 10 && inicial.unidades.length && inicial.partidas.length && inicial.conclusiones.length);
    assert.equal((await pedir(base, 'GET', '/api/presupuesto/ejercicios/2028/evaluacion', { como: U.adm })).status, 404);
    assert.equal((await pedir(base, 'PUT', '/api/presupuesto/ejercicios/2028/evaluacion', { como: U.adm, cuerpo: EV })).status, 404);
    assert.equal((await pedir(base, 'PUT', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.con, cuerpo: EV })).status, 403);
    assert.equal((await pedir(base, 'PUT', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm, cuerpo: { rubros: [{ clave: 'NET' }] } })).status, 422);
    await ok(pedir(base, 'PUT', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm, cuerpo: EV }));
    for (const como of [U.con, U.apr]) assert.equal((await pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como })).status, 403);
    const { evaluacion } = await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm }));
    assert.equal(evaluacion.cargadoPor, 'Equipo financiero (demo)');
    assert.deepEqual(evaluacion.partidas, EV.partidas);
    await ok(pedir(base, 'PUT', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm, cuerpo: { ...EV, conclusiones: ['Otra.'] } }));
    assert.deepEqual((await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.su }))).evaluacion.conclusiones, ['Otra.']);
    const bit = (await db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'CARGAR_EVALUACION'")).rows[0].n;
    assert.equal(bit, 3);
  });
});

describe('Evaluación del equipo desde su Excel', () => {
  /* Libro inventado con la forma del archivo del equipo: hoja Escenarios (signo contable) e Ingresos (bloque 2027) */
  const C = 'Presupuesto 2027 Ingreso sugerido con costos y gastos ajustados';
  const ESC = [
    ['CP', 'Concepto Presupuestal', '2026 a octubre', '', 'Presupuesto 2027 Ingreso sugerido + Solicitado inicial', '', C, ''],
    ['Inductor', 'Ingresos', -90, 1, -1000, 1, -1000, 1],
    ['Inductor', 'Costos de Prestación del Servicio', 10, 0, 420, 0, 400, 0],
    ['CP201', 'Actualización Materiales', 1, 0, 30, 0, 20, 0],
    ['CP201C', 'Costo', 1, 0, 30, 0, 20, 0],
    ['Inductor', 'Ventas', 5, 0, 100, 0, 100, 0],
    ['', 'Costo Directo', 0, 0, 0, 0, -500, 0],
    ['Inductor', 'Administración Académica', 5, 0, 200, 0, 200, 0],
    ['Inductor', 'Unidades de Negocio', 1, 0, 20, 0, 20, 0],
    ['Inductor', 'Tecnología', 1, 0, 50, 0, 50, 0],
    ['Inductor', 'Corporativo', 1, 0, 60, 0, 60, 0],
    ['Inductor', 'Administrativos', 1, 0, 40, 0, 40, 0],
    ['Inductor', 'Dirección Institucional', 1, 0, 80, 0, 80, 0],
    ['Inductor', 'Otros Ingresos', -1, 0, -70, 0, -70, 0],
    ['Inductor', 'Gastos Bancarios', 1, 0, 10, 0, 10, 0],
    ['Inductor', 'Depreciación y Amortización', 1, 0, 30, 0, 30, 0],
    ['Inductor', 'Otros Gastos', 1, 0, 20, 0, 20, 0],
    ['', 'Resultado Neto ', 0, 0, 0, 0, -5000, 0]
  ];
  const ING = [
    ['', '2026 Proyectado a octubre', '', '', '2027 Optimista - (Datos suministrados)'],
    ['', 'Total ceipa', 'Sabaneta', 'Barranquilla', 'Total ceipa', 'Sabaneta', 'Barranquilla'],
    ['Pregrado', 1, '', '', 600, 500, 100], ['Especializaciones', 1, '', '', 150, 140, 10], ['Maestrias', 1, '', '', 50, 50, 0],
    ['Plus', 1, '', '', 60, 55, 5], ['Extensión', 1, '', '', 20, 20, 0], ['URE', 1, '', '', 80, 70, 10],
    ['Otros academicos', 1, '', '', 5, 0, 5], ['Esic', 1, '', '', 0, 0, 0], ['Pecuniarios', 1, '', '', 35, 30, 5], ['TOTAL', 1, '', '', 1000, 865, 135]
  ];
  const ANT = { rubros: [{ clave: 'NET', equipo: 1, lectura: 'Lectura de ingresos.' }, { clave: 'CD', equipo: 1, lectura: 'Con ventas.' }], unidades: [{ unidad: 'PRE', equipo: 1, lectura: 'Lectura de pregrado.' }],
    partidas: [{ codigo: 'CP201', rubro: 'Materiales', equipo: 9, modelo: 4, explicacion: 'Material.' }, { codigo: 'CP999', rubro: 'Otra', equipo: 3, modelo: 2, explicacion: '' }],
    observaciones: [{ titulo: 'T', texto: 'X' }], conclusiones: ['C'] };

  test('toma la columna de costos y gastos ajustados, arma el EERR vigente y las unidades', () => {
    const { contenido: c, avisos } = evaluacionDesdeFilas({ escenarios: ESC, ingresos: ING, nombre: 'equipo.xlsx' }, ANT);
    const r = Object.fromEntries(c.rubros.map(x => [x.clave, x.equipo]));
    assert.deepEqual([r.NET, r.CD, r.MD, r.VENTAS, r.MB, r.GO, r.RO, r.OTROS_INGRESOS, r.RN], [1000, 620, 380, 100, 280, 230, 50, 70, 60]);
    assert.ok(avisos.some(a => /no cuadra/.test(a)), 'el resultado del archivo (5.000) no cuadra con el calculado (60)');
    assert.deepEqual(c.unidades.map(u => [u.unidad, u.equipo]), [['PRE', 530], ['POS', 140], ['MAE', 50], ['PLUS', 55], ['EXT', 20], ['URE', 70], ['BAQ', 135]]);
    assert.ok(!avisos.some(a => /no suman/.test(a)));
    assert.equal(c.rubros.find(x => x.clave === 'NET').lectura, 'Lectura de ingresos.');
    assert.equal(c.rubros.find(x => x.clave === 'CD').lectura, '', 'la lectura de costos directos era de la estructura con ventas');
    assert.equal(c.unidades[0].lectura, 'Lectura de pregrado.');
    assert.deepEqual(c.partidas.map(p => [p.codigo, p.equipo, p.modelo]), [['CP201', 20, 4], ['CP999', 3, 2]]);
    assert.ok(avisos.some(a => /CP999/.test(a)));
    assert.match(c.referencia, /equipo\.xlsx.*ajustados/);
    assert.deepEqual(validarEvaluacion(c).rubros.length, 19);
  });

  test('sin hoja Ingresos conserva las unidades anteriores; sin la columna del año falla', () => {
    const { contenido: c, avisos } = evaluacionDesdeFilas({ escenarios: ESC }, ANT);
    assert.deepEqual(c.unidades.map(u => [u.unidad, u.equipo]), [['PRE', 1]]);
    assert.ok(avisos.some(a => /no tiene la hoja Ingresos/.test(a)));
    assert.throws(() => evaluacionDesdeFilas({ escenarios: ESC, anio: 2028 }), /Presupuesto 2028/);
  });

  test('se sube por la API como Excel y el JSON sigue funcionando', async () => {
    const xl = Buffer.from(await libroXlsx(ESC, 'Escenarios').arrayBuffer());
    const sube = (como, b, nombre) => pedir(base, 'POST', '/api/presupuesto/ejercicios/2027/evaluacion/archivo', { como, crudo: b, nombre });
    assert.equal((await sube(U.con, xl, 'equipo.xlsx')).status, 403);
    assert.equal((await sube(U.adm, Buffer.from('hola'), 'equipo.pdf')).status, 422);
    const r = await ok(sube(U.adm, xl, 'equipo.xlsx'));
    assert.ok(r.avisos.some(a => /Ingresos/.test(a)));
    const { evaluacion } = await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm }));
    assert.equal(evaluacion.rubros.find(x => x.clave === 'NET').equipo, 1000);
    assert.ok(evaluacion.conclusiones.length, 'las conclusiones del análisis se conservan');
    await ok(sube(U.adm, Buffer.from(JSON.stringify({ rubros: [{ clave: 'NET', equipo: 5 }] })), 'ev.json'));
    assert.equal((await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm }))).evaluacion.rubros[0].equipo, 5);
  });
});

describe('Actualizar lectura de la evaluación con Finantia', () => {
  /* Cifras inventadas */
  const EV = {
    referencia: 'Prueba.', rubros: [{ clave: 'NET', equipo: 61e9, lectura: 'Lectura vieja de ingresos.' }, { clave: 'RN', equipo: -1e8, lectura: 'Vieja.' }],
    unidades: [{ unidad: 'PRE', equipo: 33e9, lectura: 'Vieja de pregrado.' }], partidas: [{ codigo: 'CP201', rubro: 'Materiales', equipo: 9e7, modelo: 4e7, explicacion: 'Vieja.' }],
    observaciones: [{ titulo: 'Soportes', texto: 'Validar.' }], conclusiones: ['Vieja.']
  };
  const RESP = { rubros: [{ clave: 'NET', lectura: 'Nueva lectura de ingresos.' }, { clave: 'RN', lectura: 'Nueva del resultado.' }], unidades: [{ unidad: 'PRE', lectura: 'Nueva de pregrado.' }],
    partidas: [{ codigo: 'CP201', explicacion: 'Nueva de materiales.' }, { codigo: 'CP000', explicacion: 'No existe: se ignora.' }],
    observaciones: [{ titulo: 'Soportes', texto: 'Validar con cifras nuevas.' }], conclusiones: ['Nueva 1.', 'Nueva 2.'] };

  test('reescribe los textos con la versión y el escenario y guarda con qué cifras', async () => {
    const llamadas = [];
    const cliente = { beta: { messages: { stream: req => { llamadas.push(req); return { finalMessage: async () => ({ model: req.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(RESP) }], usage: { input_tokens: 1, output_tokens: 1 } }) }; } } } };
    const s2 = crearServidor(db, { auth: { modo: 'desarrollo' }, nomina: crearNomina({ llave: LLAVE }), asistente: crearAsistente({ cliente, modelo: 'modelo-prueba' }) });
    const b2 = await escuchar(s2);
    try {
      await ok(pedir(base, 'PUT', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm, cuerpo: EV }));
      assert.equal((await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm }))).redaccion, false);
      assert.equal((await pedir(base, 'POST', '/api/presupuesto/ejercicios/2027/evaluacion/lectura', { como: U.adm, cuerpo: { version: 1, escenario: 'Moderado' } })).status, 503, 'sin llave no redacta');
      assert.equal((await pedir(b2, 'POST', '/api/presupuesto/ejercicios/2027/evaluacion/lectura', { como: U.con, cuerpo: { version: 1 } })).status, 403);
      assert.equal((await pedir(b2, 'POST', '/api/presupuesto/ejercicios/2027/evaluacion/lectura', { como: U.adm, cuerpo: { version: 1, escenario: 'Otro' } })).status, 422);
      const r = await ok(pedir(b2, 'POST', '/api/presupuesto/ejercicios/2027/evaluacion/lectura', { como: U.adm, cuerpo: { version: 1, escenario: 'Pesimista' } }));
      assert.equal(r.lecturaDe.escenario, 'Pesimista');
      const req = llamadas[0], txt = req.messages[0].content;
      assert.equal(req.output_config.format.type, 'json_schema');
      assert.match(txt, /lecturaAnterior/); assert.match(txt, /Lectura vieja de ingresos/); assert.match(txt, /escenario Pesimista/);
      assert.doesNotMatch(txt, /"LP"/, 'no envía la nómina por línea');
      const { evaluacion: e, redaccion } = await ok(pedir(b2, 'GET', '/api/presupuesto/ejercicios/2027/evaluacion', { como: U.adm }));
      assert.equal(redaccion, true);
      assert.deepEqual(e.rubros.map(x => x.lectura), ['Nueva lectura de ingresos.', 'Nueva del resultado.']);
      assert.equal(e.rubros[0].equipo, 61e9, 'las cifras del equipo no cambian');
      assert.equal(e.partidas[0].explicacion, 'Nueva de materiales.');
      assert.equal(e.partidas.length, 1);
      assert.deepEqual(e.conclusiones, ['Nueva 1.', 'Nueva 2.']);
      assert.equal(e.lecturaDe.versionId, 1);
      assert.equal(e.lecturaDe.cifras.equipo.NET, 61000);
      assert.ok(Number.isFinite(e.lecturaDe.cifras.modelo.NET) && Number.isFinite(e.lecturaDe.cifras.modelo.PRE));
      assert.equal((await db.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'REDACTAR_LECTURA'")).rows[0].n, 1);
      /* al subir el Excel del equipo, la marca de la lectura se conserva (y el aviso compara las cifras nuevas) */
      const { contenido } = evaluacionDesdeFilas({ escenarios: [['', 'x', 'Presupuesto 2027 ajustado'], ['Inductor', 'Ingresos', -5]] }, e);
      assert.deepEqual(contenido.lecturaDe, e.lecturaDe);
    } finally { await new Promise(r => s2.close(r)); }
  });

  test('avisa qué cifras cambiaron desde la lectura', () => {
    const ev = { rubros: [{ clave: 'NET', equipo: 10e6 }, { clave: 'RN', equipo: 2e6 }], unidades: [{ unidad: 'BAQ', equipo: 5e6 }], partidas: [{ codigo: 'CP1', equipo: 1e6, modelo: 3e6 }] };
    const a = cifrasLectura(ev, { NET: 9e6, RN: 1e6 }, [0, 0, 0, 0, 0, 0, 4e6], p => p.modelo);
    assert.deepEqual(a, { equipo: { NET: 10, RN: 2, BAQ: 5, CP1: 1 }, modelo: { NET: 9, RN: 1, BAQ: 4, CP1: 3 } });
    assert.deepEqual(cambiosLectura(a, a), []);
    const b = cifrasLectura(ev, { NET: 9.2e6, RN: -4e6 }, [0, 0, 0, 0, 0, 0, 4e6], p => p.modelo);
    assert.deepEqual(cambiosLectura(a, b), [{ lado: 'modelo', clave: 'RN', antes: 1, ahora: -4 }], 'medio millón no cuenta; el mayor primero');
  });
});

describe('Nómina en Excel (.xlsx)', () => {
  test('lee la primera hoja de un libro hecho en Excel: números, textos y encabezados con tildes', async () => {
    const filas = interpretarNomina(await leerXlsx(XLSX, inflar));
    assert.equal(filas.length, 4, 'la fila vacía se omite y la segunda hoja no se lee');
    assert.deepEqual(filas[0], { rubro: 'PRESTACION', proceso: 'Docentes Pregrado', cargo: 'Profesor tiempo completo', continuan: 10, nuevos: 1, vacantes: 0, salario2026: 8000000, salario2027: 8480000, costoAnual: 1500000000.5 });
    assert.equal(filas[2].costoAnual, 700000000, 'cifras escritas como texto con puntos de miles');
    assert.equal(filas[3].cargo, 'Analista "senior" <2>');
    assert.equal(filas[3].proceso, 'Financiera & tributaria');
    assert.equal(filas[3].continuan, 2.5);
  });

  test('da lo mismo subir el CSV o el Excel', async () => {
    const csv = interpretarNomina(CSV), xl = interpretarNomina(await leerXlsx(XLSX, inflar));
    assert.deepEqual(xl.map(f => f.costoAnual), csv.map(f => f.costoAnual));
  });

  test('la plantilla que se descarga se puede volver a subir', async () => {
    const f = interpretarNomina(await leerXlsx(await aXlsx([['rubro', 'proceso', 'cargo', 'continuan', 'nuevos', 'vacantes', 'salario_2026', 'salario_2027', 'costo_anual'], ['4.1', 'Docentes', 'Profesor', 20, 2, 1, 9000000, 9540000, 3200000000]]), inflar));
    assert.equal(f[0].costoAnual, 3200000000);
  });

  test('acepta nombre y cédula; rechaza fórmulas sin valor y archivos que no son Excel', async () => {
    const [p] = interpretarNomina(await leerXlsx(await aXlsx([['rubro', 'proceso', 'cargo', 'Cédula', 'Nombre', 'continuan', 'nuevos', 'vacantes', 'salario_2027', 'costo_anual'], ['4.1', 'A', 'B', 71234567, 'Juan Ejemplo', 1, 0, 0, 1, 1]]), inflar));
    assert.deepEqual([p.cedula, p.nombre], ['71234567', 'Juan Ejemplo'], 'la cédula numérica de Excel se lee sin decimales');
    await assert.rejects(async () => interpretarNomina(await leerXlsx(readFileSync(new URL('./referencias/nomina_formula_sin_valor.xlsx', import.meta.url)), inflar)), /fórmula sin valor/);
    await assert.rejects(leerXlsx(Buffer.from('no soy un zip'), inflar), /no es un .xlsx/);
    await assert.rejects(leerXlsx(XLSX.subarray(0, 1000), inflar), /no se pudo leer/);
  });

  test('se sube por la API, se cifra y se lee igual que el CSV', async () => {
    const { id } = await ok(subir(U.adm, XLSX, 'Nómina 2027.xlsx'));
    const v = await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }));
    assert.equal(v.carga.id, id);
    assert.equal(v.carga.nombre, 'Nómina 2027.xlsx');
    assert.equal(v.filas.length, 4);
    const r = (await db.query('SELECT cifrado FROM nomina_carga WHERE id = $1', [id])).rows[0];
    assert.ok(!Buffer.from(r.cifrado).toString('latin1').includes('Profesor'));
  });

  test('nombre y cédula quedan cifrados: no aparecen en la base sin descifrar ni en la bitácora', async () => {
    const libro = await aXlsx([['rubro', 'proceso', 'cargo', 'cedula', 'nombre', 'continuan', 'nuevos', 'vacantes', 'salario_2027', 'costo_anual'], ['6.3', 'Contabilidad', 'Analista', 98765432, 'Persona De Prueba', 1, 0, 0, 3000000, 45000000]]);
    const { id } = await ok(subir(U.adm, libro, 'nomina_personas.xlsx'));
    const v = await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }));
    assert.deepEqual([v.filas[0].cedula, v.filas[0].nombre], ['98765432', 'Persona De Prueba']);
    assert.equal((await pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.con })).status, 403);
    const todo = JSON.stringify((await db.query('SELECT * FROM nomina_carga WHERE id = $1', [id])).rows) + JSON.stringify((await db.query('SELECT * FROM bitacora')).rows);
    assert.ok(!todo.includes('98765432') && !todo.includes('Persona De Prueba'));
  });
});

/* Plan por persona como la hoja Nomina2027 (cifras inventadas). Fila modelo 8 = línea 3 (docentes TC); 100 = línea 95. */
const ENC_PERSONAS = ['Cédula', 'Nombre', 'Centro de costos', 'Área', 'Proceso (ítem informe)', 'Nodo', 'Salario mensual 2026', 'Salario mensual 2027', 'Incremento', 'Incremento regla', 'Dif. vs regla', 'Factor prestac.', 'Costo anual 2027', 'Fila modelo', 'Unidad modelo', 'Bolsa (costo sin salario)', 'Factor personas', 'Costo ajustado 2027', 'Cargo (BDD)', 'Valores adicionales (BDD)', 'Peso persona'];
const persona = (ced, nom, area, proc, s26, s27, fila, uni, { bolsa = '', factor = 1, cargo = 'Profesional' } = {}) => [ced, nom, 'CC', area, proc, 'Sabaneta', s26, s27, '', '', '', factor, '', fila, uni, bolsa, '', '', cargo, '', 1];
const PLAN = [
  ['NÓMINA 2027 POR PERSONA (prueba)'], ['Resumen'], ['Área', 'Proceso', 'Continúan'],
  ENC_PERSONAS,
  persona('1001', 'Persona Uno', 'Costos de Prestación del Servicio', 'Docentes TC', 3000000, 3200000, 8, 'PRE'),
  persona('1002', 'Persona Dos', 'Costos de Prestación del Servicio', 'Docentes TC', '', 2000000, 8, 'PRE'),
  persona('', '', 'Costos de Prestación del Servicio', 'Docentes TC', '', 0, 8, 'PRE'),
  persona('1004', 'Persona Cuatro', 'Administrativos', 'Financiera', 25000000, 24000000, 100, 'REPARTO', { factor: 1.5 }),
  persona('', '', 'Ventas', 'Comercial', '', 0, 100, 'REPARTO', { bolsa: 5000000 }),
  ['Personas en la BDD que no están en el plan (1)'], ['Cédula', 'Nombre'], ['9999', 'Otra Persona']
];

describe('Plan de nómina por persona (como el Excel v21)', () => {
  const sm27 = smmlv2027(0.095), d = JSON.parse(readFileSync(new URL('../datos/base2026.json', import.meta.url)));

  test('clase y costo anual con la regla del Excel', () => {
    const c = (s26, s27, o = {}) => costoAnual({ s26, s27, factor: 1, ...o }, { sm27 });
    assert.equal(c(3000000, 3200000), 3000000 * 3 + 3200000 * 9, 'incremento desde abril');
    assert.equal(c(SMMLV_2026, 1917241), 1917241 * 12, 'quien gana menos del SMMLV 2027 lo recibe desde enero');
    assert.equal(c(25000000, 24000000), 13 * sm27 * 12, 'salario integral: al menos 13 SMMLV 2027 todo el año');
    assert.equal(c(null, 2000000), 24000000, 'cargo nuevo: el salario 2027 todo el año');
    assert.equal(c(3000000, 3200000, { factor: 0 }), 0, 'factor prestacional 0: sin costo, como en el Excel');
    assert.equal(c(null, 0, { bolsa: 5000000 }), 5000000);
    assert.deepEqual([clase({ s26: 1, s27: 1 }), clase({ s26: null, s27: 1 }), clase({ s27: 0 }), clase({ s27: 0, bolsa: 9 })], ['Continúa', 'Nuevo', 'Vacante', 'Bolsa']);
  });

  test('lee el plan desde su encabezado, se detiene en las notas y reparte por línea y unidad', async () => {
    const P = interpretarPersonas(await leerXlsx(await aXlsx(PLAN), inflar), d.LP.length);
    assert.equal(P.length, 5, 'la tabla de personas fuera del plan no se lee');
    assert.deepEqual([P[0].cedula, P[0].nombre, P[0].rubro, P[1].s26, P[3].rubro], ['1001', 'Persona Uno', 'PRESTACION', null, 'ADMINISTRATIVOS']);
    const r = planNomina(P, { REP: d.REP, nLineas: d.LP.length, sm27 });
    assert.deepEqual(r.personas.map(p => p.clase), ['Continúa', 'Nuevo', 'Vacante', 'Continúa', 'Bolsa']);
    const doc = r.procesos.find(g => g.proceso === 'Docentes TC');
    assert.deepEqual([doc.cont, doc.nuevos, doc.vac, doc.personas, doc.factor], [1, 1, 1, 3, 1]);
    assert.equal(r.LP[3][0], 37800000 + 24000000, 'unidad fija: todo a pregrado');
    const fin = 13 * sm27 * 12 * 1.5 + 5000000;
    d.REP[95].forEach((s, j) => assert.ok(Math.abs(r.LP[95][j] - fin * s) < 1e-3, 'REPARTO con la participación 2026 de la línea'));
    assert.ok(Math.abs(r.total - (61800000 + fin)) < 1e-3);
  });

  test('cargos a costear, nuevos y vacantes editables por proceso; las bolsas cuentan como nuevos', async () => {
    const P = interpretarPersonas(await leerXlsx(await aXlsx(PLAN), inflar), d.LP.length);
    const op = { REP: d.REP, nLineas: d.LP.length, sm27 };
    const doc = (o = {}) => planNomina(P, { ...op, ...o }).procesos.find(g => g.proceso === 'Docentes TC');
    const cerca = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-3, `${m}: ${a} vs ${b}`);
    /* Docentes TC: continúa 37,8 M, nuevo 24 M, una vacante; promedio por persona con salario 30,9 M */
    cerca(doc().costo, 61.8e6, 'solo nuevos (Excel): la vacante no se costea');
    cerca(doc({ modo: 'ambos' }).costo, 92.7e6, 'la vacante se costea al promedio del proceso');
    assert.equal(doc({ modo: 'ambos' }).factor, 1.5);
    cerca(doc({ modo: 'cont' }).costo, 37.8e6, 'sin vacantes ni nuevos');
    cerca(doc({ modo: 'vac' }).costo, 68.7e6, 'solo vacantes');
    const aj = doc({ ajustes: { 'Docentes TC': { nuevos: 2, vacantes: 3 } } });
    assert.deepEqual([aj.cont, aj.nuevosAj, aj.vacAj, aj.personas], [1, 2, 3, 6], 'total = continúan + nuevos + vacantes');
    cerca(aj.costo, 37.8e6 + 48e6, 'dos nuevos al costo del nuevo del plan; las vacantes no se costean en el modo del Excel');
    cerca(doc({ modo: 'ambos', ajustes: { 'Docentes TC': { vacantes: 2 } } }).costo, 61.8e6 + 2 * 30.9e6, 'dos vacantes al promedio');
    cerca(doc({ personasPorProceso: { 'Docentes TC': 4 } }).costo, 85.8e6, 'versiones anteriores: el total de más se lee como nuevos');
    /* tiempo completo adicional = (costo del plan en la línea de TC − costo de quien continúa) ÷ costo de quien continúa */
    const tc = planNomina(P, op).tcExtra;
    assert.ok(Math.abs(tc[0] - 24 / 37.8) < 1e-9, 'el nuevo vale 24/37,8 de un TC que continúa');
    assert.deepEqual(tc.slice(1), [0, 0, 0, 0, 0, 0]);
    assert.ok(Math.abs(planNomina(P, { ...op, ajustes: { 'Docentes TC': { nuevos: 2 } } }).tcExtra[0] - 48 / 37.8) < 1e-9, 'subir nuevos en el proceso suma tiempo completo');
    /* una bolsa cuenta como nuevo y sigue la casilla de nuevos */
    const conBolsa = planNomina(P, op).procesos.find(g => g.cBolsa > 0);
    assert.ok(conBolsa && conBolsa.nuevos >= 1, 'el plan de prueba trae una bolsa');
    cerca(planNomina(P, { ...op, modo: 'cont' }).procesos.find(g => g.proceso === conBolsa.proceso).costo, conBolsa.cCont, 'sin nuevos, la bolsa no se costea');
  });

  test('se sube por la API, se aplica a la versión y la versión se recalcula; quitarlo la devuelve a los datos base', async () => {
    await ok(subir(U.adm, await aXlsx(PLAN), 'plan_personas.xlsx'));
    const n = await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/nomina', { como: U.adm }));
    assert.equal(n.carga.formato, 'personas');
    assert.equal(n.personas.length, 5);
    const vid = (await ok(pedir(base, 'GET', '/api/presupuesto/ejercicios/2027/versiones', { como: U.adm })))[0].id;
    const antes = await ok(pedir(base, 'GET', `/api/presupuesto/versiones/${vid}`, { como: U.adm }));
    assert.equal((await pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.apr, cuerpo: { modo: 'plan' } })).status, 403, 'sin detalle sensible no se aplica');
    assert.equal((await pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.adm, cuerpo: { modo: 'otro' } })).status, 422);
    assert.equal((await pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.adm, cuerpo: { modo: 'plan', personas: { 'No existe': 2 } } })).status, 422);
    assert.equal((await pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.adm, cuerpo: { modo: 'plan', ajustes: { 'Docentes TC': { nuevos: -1 } } } })).status, 422);
    assert.equal((await pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.adm, cuerpo: { modo: 'plan', ajustes: { 'Docentes TC': { bolsas: 1 } } } })).status, 422);
    const np = await ok(pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.adm, cuerpo: { modo: 'ambos', ajustes: { 'Docentes TC': { nuevos: 2, vacantes: 1 } } } }));
    assert.equal(np.modo, 'ambos');
    assert.deepEqual(np.ajustes, { 'Docentes TC': { nuevos: 2, vacantes: 1 } });
    const desp = await ok(pedir(base, 'GET', `/api/presupuesto/versiones/${vid}`, { como: U.con }));
    assert.ok(Math.abs(desp.resultados.Moderado.tot.N - np.total) < 1, 'la nómina del modelo es la del plan aplicado');
    assert.ok(desp.supuestos.LP && desp.supuestos.nominaPlan.total === np.total);
    assert.ok(!JSON.stringify(desp).includes('Persona Uno') && !/(^|[^0-9.])1001([^0-9]|$)/.test(JSON.stringify(desp)), 'la versión no lleva datos de personas (la cédula 1001 como dato suelto)');
    const bit = JSON.stringify((await db.query("SELECT * FROM bitacora WHERE accion = 'NOMINA_VERSION'")).rows);
    assert.ok(bit.includes('ambos') && !bit.includes('Persona Uno'));
    await ok(pedir(base, 'POST', `/api/presupuesto/versiones/${vid}/nomina`, { como: U.adm, cuerpo: { modo: null } }));
    const vuelta = await ok(pedir(base, 'GET', `/api/presupuesto/versiones/${vid}`, { como: U.adm }));
    assert.equal(vuelta.resultados.Moderado.tot.RN, antes.resultados.Moderado.tot.RN);
    assert.ok(!vuelta.supuestos.LP && !vuelta.supuestos.nominaPlan);
  });
});

describe('plan del equipo + base de nómina (datos inventados)', () => {
  const mapa = JSON.parse(readFileSync(new URL('../datos/nomina_mapa.json', import.meta.url)));
  const op = { mapa, nLineas: 117 };
  const plan = leerCsv([
    'Cedula;Nombre colaborador;Centro de costos; SALARIO 2027 ; SALARIO ORDINARIO 2027 ; Costo anual ; Area ;Item informe;Nodo',
    '111;PERSONA UNO;FINANCIERA;10.000.000;10.000.000;180.000.000;Administrativos;Financiera y Tributaria;Sabaneta',
    '222;PERSONA DOS;DOCENTES TIEM COMPLETO PREGR;5000000;5000000;45000000;Costos de Prestación del Servicio;Docentes Tiempo Completo Pregrado;Sabaneta',
    '222;PERSONA DOS;MAESTRIAS PRESENCIAL;5000000;5000000;45000000;Costos de Prestación del Servicio;Posgrado - Maestría;Sabaneta',
    ';PLAZA NUEVA;COMERCIAL BQLLA;2000000;2000000;36000000;Ventas;Gastos de Venta y Publicidad;Barranquilla',
    ';COMISIONES;COMERCIAL SABANETA;0;0;50000000;Ventas;Gastos de Venta y Publicidad;Sabaneta',
    ';VACANTE;INVESTIGACIONES;0;0;0;Administración Académica;Investigación;Sabaneta',
    ';OCASIONALES;DOCENTES OCASIONALES;0;0;90000000;Costos de Prestación del Servicio;Docentes Ocasionales Pregrado Sabaneta;Sabaneta',
    ';AJUSTE;FINANCIERA;0;0;-28567444;Administrativos;Financiera y Tributaria;Sabaneta',
    ';;;;;311000000;;;'
  ].join('\n'));
  const bdd = leerCsv('DOCUMENTO;NOMBRE;CECO;CARGO; VALORES ADICIONALES ; SALARIO ;CIA\n111;PERSONA UNO;X;ANALISTA FINANCIERO;0;9000000;CEIPA\n222;PERSONA DOS;Y;DOCENTE;0;4800000;CEIPA');

  test('se cruzan por cédula en cualquier orden', () => {
    const solo = contenidoDeArchivo(plan, null, op);
    assert.equal(solo.personas.length, 6);
    assert.ok(avisosCarga(solo).some(a => /Falta la base de nómina/.test(a)));
    const c = contenidoDeArchivo(bdd, solo, op), d = contenidoDeArchivo(plan, contenidoDeArchivo(bdd, null, op), op);
    assert.deepEqual(c.personas, d.personas);
    const [uno, dosA, dosB, nuevo, bolsa, vac] = c.personas;
    assert.equal(uno.s26, 9000000); assert.equal(uno.cargo, 'Analista financiero'); assert.equal(uno.factor, 1.5);
    assert.equal(uno.unidad, 'REPARTO'); assert.equal(uno.rubro, 'ADMINISTRATIVOS'); assert.equal(uno.cedula, '111');
    assert.equal(dosA.peso, 0.5); assert.equal(dosB.peso, 0.5); assert.equal(dosA.unidad, 'PRE'); assert.equal(dosB.unidad, 'MAE');
    assert.equal(nuevo.s26, null); assert.equal(nuevo.unidad, 'BAQ');
    assert.equal(bolsa.bolsa, 50000000); assert.equal(vac.bolsa, null); assert.equal(vac.s27, 0);
    assert.equal(avisosCarga(c).length, 2);
    assert.match(avisosCarga(c)[1], /1 fila con costo negativo \(ajustes: Financiera y Tributaria; −\$29 M\)/);
    assert.match(avisosCarga(c)[0], /No entran al plan 1 fila de docentes ocasionales y de cátedra \(Docentes Ocasionales Pregrado Sabaneta; \$90 M/);
  });
  test('ítem desconocido y archivo sin formato', () => {
    const malo = leerCsv('Cedula;Nombre colaborador;SALARIO 2027;Costo anual;Area;Item informe;Nodo\n1;A;1;12;Ventas;Inventado;Sabaneta');
    assert.throws(() => contenidoDeArchivo(malo, null, op), /Ítems informe que no están en la asignación del modelo: "Inventado" \(fila 2\)/);
    assert.match(avisosCarga(contenidoDeArchivo(bdd, null, op))[0], /Base de nómina cargada \(2 personas\)/);
  });
});
