/* Supuestos en Excel: exportar, editar el libro, revisar los cambios y aplicarlos. */
import { describe, test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar } from '../servidor/db/conexion.js';
import { cargarActor } from '../servidor/admin/permisos.js';
import * as A from '../servidor/admin/admin.js';
import * as P from '../servidor/presupuesto/servicio.js';
import * as SX from '../servidor/supuestos/excel.js';
import { libro } from '../servidor/supuestos/libro.js';
import { leerXlsx, nombresHojas } from '../servidor/presupuesto/xlsx.js';

const inf = (d, m) => inflateRawSync(d, { maxOutputLength: m });
/** El libro como { hoja: filas } (lo que vería quien lo abre) y de vuelta a .xlsx con otro escritor, como lo guardaría Excel. */
async function abrir(bytes) {
  const out = {};
  for (const h of await nombresHojas(bytes, inf)) out[h] = await leerXlsx(bytes, inf, { hojas: [h] });
  return out;
}
const guardar = H => libro(Object.entries(H).map(([nombre, filas]) => ({ nombre, filas })));
const fila = (H, hoja, clave) => H[hoja].find(f => f[0] === clave);

describe('supuestos en Excel', () => {
  let db, su, vis, id;
  before(async () => {
    db = desdePGlite(new PGlite()); await migrar(db);
    su = await cargarActor(db, await A.inicializarSuperusuario(db, { correo: 'su@ceipa.edu.co', nombre: 'Super' }, ['ceipa.edu.co']));
    const idv = await A.crearUsuario(db, su, { correo: 'vis@ceipa.edu.co', nombre: 'Consulta' }, ['ceipa.edu.co']);
    await A.asignarAcceso(db, su, idv, 'PRESUPUESTO', 'VISUALIZACION');
    vis = await cargarActor(db, idv);
    const datos = JSON.parse(readFileSync(new URL('../datos/base2026.json', import.meta.url)));
    const base = await P.cargarDatosBase(db, su, { anioBase: 2026, descripcion: 'demo', contenido: datos });
    await P.crearEjercicio(db, su, 2027);
    id = await P.crearVersion(db, su, { ejercicio: 2027, nombre: 'prueba', datosBaseId: base });
  });

  test('exporta todas las hojas y, sin tocarlo, no hay cambios', async () => {
    const x = await SX.exportar(db, su, { versionId: id });
    assert.match(x.descarga.nombre, /^CEIPA_Supuestos_Presupuesto2027_v1_\d{6}\.xlsx$/);
    const H = await abrir(x.descarga.contenido);
    assert.deepEqual(Object.keys(H), ['Léame', 'Escenarios', 'Valores generales', 'Metas comerciales', 'Otros ingresos', 'Ajustes por rubro', 'Planeación académica']);
    assert.equal(fila(H, 'Escenarios', 'price')[6], 0.063, 'incremento de matrícula del Moderado');
    assert.ok(H['Ajustes por rubro'].length > 50 && !H['Ajustes por rubro'].some(f => /nómina/i.test(String(f[4]))), 'rubros sin la nómina');
    const r = await SX.importar(db, su, { versionId: id, contenido: x.descarga.contenido });
    assert.deepEqual([r.cambios.length, r.errores.length, r.aplicado], [0, 0, false]);
    /* re-escrito por otro programa (sin estilos ni columnas ocultas) tampoco cambia nada */
    const r2 = await SX.importar(db, su, { versionId: id, contenido: guardar(H) });
    assert.deepEqual([r2.cambios.length, r2.errores.length], [0, 0]);
  });

  test('muestra los cambios sin aplicarlos y luego los aplica', async () => {
    const H = await abrir((await SX.exportar(db, su, { versionId: id })).descarga.contenido);
    fila(H, 'Escenarios', 'price')[6] = '7,5%';
    fila(H, 'Escenarios', 'des.0')[5] = 0.2;
    fila(H, 'Valores generales', 'esicPct')[5] = 0.1;
    H['Metas comerciales'][1][3] = 99;
    H['Metas comerciales'].push(['Pregrado Barranquilla', 'programa de prueba', '', 7, 1, 0, 0, 0]);
    H['Otros ingresos'][1][6] = '$ 1.200.000.000';
    const rub = H['Ajustes por rubro'][1]; rub[8] = -0.1; rub[9] = 'negociación con el proveedor';
    fila(H, 'Planeación académica', 'desercion.PD')[5] = 0.025;
    fila(H, 'Planeación académica', 'mellizos')[5] = 'Siempre los dos';
    const b = guardar(H);
    const r = await SX.importar(db, su, { versionId: id, contenido: b });
    assert.deepEqual(r.errores, []);
    assert.equal(r.cambios.length, 9, JSON.stringify(r.cambios.map(c => c.supuesto)));
    assert.ok(r.cambios.some(c => c.supuesto === 'Incremento de matrícula' && c.detalle === 'Moderado' && c.antes === '6,3%' && c.despues === '7,5%'));
    assert.ok(r.cambios.some(c => c.detalle === 'PROGRAMA DE PRUEBA' && c.antes === '(no está)'));
    assert.ok(!(await P.obtenerVersion(db, su, id)).supuestos.params?.Moderado?.price, 'revisar no guarda nada');

    const z = await SX.importar(db, su, { versionId: id, contenido: b, aplicar: true });
    assert.ok(z.aplicado);
    const v = await P.obtenerVersion(db, su, id), s = v.supuestos;
    assert.equal(s.params.Moderado.price, 0.075);
    assert.equal(s.params.Pesimista.des[0], 0.2);
    assert.equal(s.esicPct, 0.1);
    assert.equal(s.metasPrograma.Sabaneta[0].metas[0], 99);
    assert.deepEqual(s.metasPrograma.Barranquilla.at(-1), { programa: 'PROGRAMA DE PRUEBA', metas: [7, 1, 0, 0, 0] });
    assert.equal(Object.values(s.ingresosOtros)[0].bruto ?? Object.values(Object.values(s.ingresosOtros)[0].componentes)[0].bruto, 1.2e9);
    assert.deepEqual(s.ajustesRubro[rub[0]], { modo: 'pct', valor: -0.1, nota: 'negociación con el proveedor' });
    const ac = (await db.query("SELECT contenido FROM academica_entrada WHERE tipo = 'supuestos'")).rows[0].contenido;
    assert.equal((typeof ac === 'string' ? JSON.parse(ac) : ac).desercion.PD, 0.025);
    assert.equal((typeof ac === 'string' ? JSON.parse(ac) : ac).mellizos, true);
    /* el mismo archivo, ya aplicado, no tiene cambios */
    assert.equal((await SX.importar(db, su, { versionId: id, contenido: b })).cambios.length, 0);
    /* y dejar en blanco un ajuste lo devuelve a la regla */
    const H2 = await abrir((await SX.exportar(db, su, { versionId: id })).descarga.contenido);
    const r2 = H2['Ajustes por rubro'].find(f => f[0] === rub[0]); r2[8] = ''; r2[9] = '';
    await SX.importar(db, su, { versionId: id, contenido: guardar(H2), aplicar: true });
    assert.ok(!(await P.obtenerVersion(db, su, id)).supuestos.ajustesRubro?.[rub[0]]);
  });

  test('con problemas en el archivo no aplica nada y dice dónde están', async () => {
    const H = await abrir((await SX.exportar(db, su, { versionId: id })).descarga.contenido);
    fila(H, 'Escenarios', 'ipc')[6] = 7;
    fila(H, 'Escenarios', 'sm')[5] = 0.08;
    const rub = H['Ajustes por rubro'][2]; rub[7] = 1e8; rub[8] = 0.05; rub[9] = 'x';
    H['Metas comerciales'].push(['Medellín', 'OTRO', '', 1, 0, 0, 0, 0]);
    H['Planeación académica'].push(['desconocida', 'x', 'y', '', '', 1]);
    fila(H, 'Planeación académica', 'hibridasJuntas')[5] = 'tal vez';
    const r = await SX.importar(db, su, { versionId: id, contenido: guardar(H), aplicar: true });
    assert.equal(r.aplicado, false);
    const m = r.errores.map(e => e.mensaje).join(' | ');
    assert.match(m, /¿quiso decir 7%\?/);
    assert.match(m, /no los dos/);
    assert.match(m, /unidad desconocida/);
    assert.match(m, /fila desconocida/);
    assert.match(m, /Sí o No/);
    assert.ok(!(await P.obtenerVersion(db, su, id)).supuestos.params?.Pesimista?.sm, 'el cambio válido tampoco se aplicó');
  });

  test('permisos y estado de la versión', async () => {
    const x = await SX.exportar(db, vis, { versionId: id });
    const H = await abrir(x.descarga.contenido);
    assert.ok(!H['Planeación académica'], 'sin el módulo, sin su hoja');
    fila(H, 'Escenarios', 'price')[5] = 0.09;
    const r = await SX.importar(db, vis, { versionId: id, contenido: guardar(H), aplicar: true });
    assert.ok(!r.aplicado && r.errores.some(e => /su rol no edita/.test(e.mensaje)));
    await db.query("UPDATE version SET estado = 'APROBADA' WHERE id = $1", [id]);
    const r2 = await SX.importar(db, su, { versionId: id, contenido: guardar(H), aplicar: true });
    assert.ok(!r2.aplicado && r2.errores.some(e => /solo se editan borradores/.test(e.mensaje)));
    await db.query("UPDATE version SET estado = 'BORRADOR' WHERE id = $1", [id]);
    await assert.rejects(SX.importar(db, su, { versionId: id, contenido: Buffer.from('no es excel') }), /no se pudo leer como Excel/);
  });
});
