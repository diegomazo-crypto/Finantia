/**
 * Copia de una sola vez de la base de pruebas a la de producción (servidor/db/copiar.js), PGlite → PGlite.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar, usaSsl } from '../servidor/db/conexion.js';
import { copiarBase } from '../servidor/db/copiar.js';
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

test('SSL: la dirección interna de Render va sin SSL; las externas, con SSL', () => {
  assert.equal(usaSsl('postgresql://u:p@dpg-abc123-a/finantia'), false);
  assert.equal(usaSsl('postgresql://u:p@dpg-abc123-a.virginia-postgres.render.com/finantia'), true);
  assert.equal(usaSsl('postgres://u:p@localhost.local/x?sslmode=disable'), false);
});
