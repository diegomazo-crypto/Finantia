/**
 * Copia de una sola vez de la base de pruebas a la de producción (servidor/db/copiar.js), PGlite → PGlite.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar, usaSsl } from '../servidor/db/conexion.js';
import { copiarBase, copiarEjecucion, copiarAcademica } from '../servidor/db/copiar.js';
import { sembrarDemo } from '../servidor/web/demo.js';

const cuenta = async (db, t) => (await db.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;

test('copia toda la base una sola vez, conserva ids y deja los contadores listos', async () => {
  const origen = desdePGlite(new PGlite()), destino = desdePGlite(new PGlite());
  await migrar(origen);
  await sembrarDemo(origen, { detalle: false });
  const bytes = Buffer.from([0, 1, 2, 255, 92, 120, 200]);
  await origen.query(`INSERT INTO archivo (ejercicio, nombre, tipo, tamano, huella, contenido, subido_por)
    SELECT min(anio), 'x.bin', 'application/octet-stream', 7, 'h', $1, (SELECT min(id) FROM usuario) FROM ejercicio`, [bytes]);
  /* el destino ya arrancó: tiene un usuario propio que la copia reemplaza */
  await migrar(destino);
  await destino.query("INSERT INTO usuario (correo, nombre) VALUES ('otro@ejemplo.co', 'Otro')");

  const r = await copiarBase(origen, destino);
  assert.ok(r.tablas > 10 && r.filas > 0);
  for (const [t, n] of Object.entries(r.detalle)) assert.equal(await cuenta(destino, t), await cuenta(origen, t), t);
  assert.equal((await destino.query("SELECT count(*)::int AS n FROM usuario WHERE correo = 'otro@ejemplo.co'")).rows[0].n, 0);
  const ids = q => q.query('SELECT id, correo FROM usuario ORDER BY id').then(x => x.rows);
  assert.deepEqual(await ids(destino), await ids(origen));
  /* jsonb y fechas llegan iguales */
  const ver = q => q.query('SELECT * FROM version ORDER BY id').then(x => JSON.stringify(x.rows));
  assert.equal(await ver(destino), await ver(origen));
  const c = (await destino.query("SELECT contenido FROM archivo WHERE nombre = 'x.bin'")).rows[0].contenido;
  assert.deepEqual(Buffer.from(c), bytes);
  /* un usuario nuevo recibe el siguiente id */
  const max = (await destino.query('SELECT max(id)::int AS m FROM usuario')).rows[0].m;
  const nuevo = (await destino.query("INSERT INTO usuario (correo, nombre) VALUES ('nuevo@ejemplo.co', 'Nuevo') RETURNING id")).rows[0].id;
  assert.equal(Number(nuevo), max + 1);
  /* la segunda vez no hace nada */
  assert.deepEqual(await copiarBase(origen, destino), { omitido: true });
  assert.equal(await cuenta(destino, 'usuario'), await cuenta(origen, 'usuario') + 1);
});

test('copia los meses de Ejecución de un año (con terceros) y reemplaza los que ya existían', async () => {
  const origen = desdePGlite(new PGlite()), destino = desdePGlite(new PGlite());
  for (const d of [origen, destino]) { await migrar(d); await d.query("INSERT INTO usuario (correo, nombre, es_superusuario) VALUES ('su@ejemplo.co', 'Su', true)"); }
  const u = async d => (await d.query('SELECT min(id) AS id FROM usuario')).rows[0].id;
  const mes = async (d, m, nombre, ter) => d.query(`INSERT INTO ejecucion_mes (anio, mes, nombre, huella, forma, con_cc, filas, cargado_por, terceros, terceros_iv, terceros_etiqueta, n_terceros)
    VALUES (2026, $1, $2, 'h', 'movimiento', true, '[["5105",null,1,"x",null,null]]', $3, $4, $4, $4, $5)`, [m, nombre, await u(d), ter, ter ? 1 : 0]);
  const b = Buffer.from([9, 8, 7]);
  await mes(origen, 1, 'ene.csv', b); await mes(origen, 2, 'feb.csv', b);
  await mes(destino, 2, 'viejo.csv', null); await mes(destino, 3, 'mar.csv', null);
  assert.deepEqual(await copiarEjecucion(origen, destino, 2026), { meses: [1, 2] });
  const r = (await destino.query('SELECT mes, nombre, terceros, n_terceros FROM ejecucion_mes ORDER BY mes')).rows;
  assert.deepEqual(r.map(x => [x.mes, x.nombre, x.n_terceros]), [[1, 'ene.csv', 1], [2, 'feb.csv', 1], [3, 'mar.csv', 0]]);
  assert.deepEqual(Buffer.from(r[0].terceros), b);
  /* repetirla no duplica */
  await copiarEjecucion(origen, destino, 2026);
  assert.equal((await destino.query('SELECT count(*)::int AS n FROM ejecucion_mes')).rows[0].n, 3);
  assert.equal((await destino.query("SELECT count(*)::int AS n FROM bitacora WHERE accion = 'SUBIR_BALANCE'")).rows[0].n, 2);
});

test('copia Planeación académica (última base y entradas) y reemplaza las entradas', async () => {
  const origen = desdePGlite(new PGlite()), destino = desdePGlite(new PGlite());
  for (const d of [origen, destino]) { await migrar(d); await d.query("INSERT INTO usuario (correo, nombre, es_superusuario) VALUES ('su@ejemplo.co', 'Su', true)"); }
  const u = async d => (await d.query('SELECT min(id) AS id FROM usuario')).rows[0].id;
  /* datos inventados; sin periodo en el resumen no hay ejercicio que poner al día */
  for (const n of ['vieja', 'nueva']) await origen.query('INSERT INTO academica_base (nombre, contenido, resumen, cargado_por) VALUES ($1, $2, $3, $4)', [n, '{"x":1}', '{}', await u(origen)]);
  await origen.query(`INSERT INTO academica_entrada (tipo, contenido, actualizado_por) VALUES ('supuestos', '{"price":0.07}', $1)`, [await u(origen)]);
  await destino.query(`INSERT INTO academica_entrada (tipo, contenido, actualizado_por) VALUES ('supuestos', '{"price":0.01}', $1), ('asignacion', '{}', $1)`, [await u(destino)]);
  const r = await copiarAcademica(origen, destino);
  assert.deepEqual(r.entradas, ['supuestos']);
  assert.equal((await destino.query('SELECT nombre FROM academica_base ORDER BY id DESC LIMIT 1')).rows[0].nombre, 'nueva');
  assert.equal((await destino.query("SELECT contenido FROM academica_entrada WHERE tipo = 'supuestos'")).rows[0].contenido.price, 0.07);
  assert.equal((await destino.query('SELECT count(*)::int AS n FROM academica_entrada')).rows[0].n, 2, 'lo que no viene se deja');
});

test('SSL: la dirección interna de Render va sin SSL; las externas, con SSL', () => {
  assert.equal(usaSsl('postgresql://u:p@dpg-abc123-a/finantia'), false);
  assert.equal(usaSsl('postgresql://u:p@dpg-abc123-a.virginia-postgres.render.com/finantia'), true);
  assert.equal(usaSsl('postgres://u:p@localhost.local/x?sslmode=disable'), false);
});
