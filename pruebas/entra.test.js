/**
 * Microsoft 365 (Entra ID): configuración y superusuario inicial.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { desdePGlite, migrar } from '../servidor/db/conexion.js';
import { configurarAutenticacion } from '../servidor/web/autenticacion.js';
import { asegurarSuperusuario, ingresar } from '../servidor/admin/identidad.js';

const T = '11111111-2222-3333-4444-555555555555', C = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

test('con ENTRA_* se usa Microsoft 365, también en el servidor de pruebas', () => {
  const a = configurarAutenticacion({ FINANTIA_MODO_PRUEBAS: '1', FINANTIA_CLAVE_PRUEBAS: 'x'.repeat(20), ENTRA_TENANT_ID: T, ENTRA_CLIENT_ID: C, FINANTIA_INACTIVIDAD_MIN: '20' });
  assert.equal(a.modo, 'entra'); assert.equal(a.tenant, T); assert.equal(a.clientId, C); assert.equal(a.inactividadMin, 20);
  assert.equal(configurarAutenticacion({ FINANTIA_MODO_PRUEBAS: '1', FINANTIA_CLAVE_PRUEBAS: 'x'.repeat(20) }).modo, 'pruebas');
  assert.throws(() => configurarAutenticacion({ ENTRA_TENANT_ID: 'ceipa.edu.co', ENTRA_CLIENT_ID: C }), /GUID/);
  assert.throws(() => configurarAutenticacion({}), /Faltan ENTRA_TENANT_ID/);
  assert.equal(a.redirectUri, null);
  assert.equal(configurarAutenticacion({ ENTRA_TENANT_ID: T, ENTRA_CLIENT_ID: C, ENTRA_REDIRECT_URI: 'https://ceipa.finantia.ai' }).redirectUri, 'https://ceipa.finantia.ai/');
  assert.throws(() => configurarAutenticacion({ ENTRA_TENANT_ID: T, ENTRA_CLIENT_ID: C, ENTRA_REDIRECT_URI: 'http://ceipa.finantia.ai/' }), /https/);
});

test('superusuario inicial: se crea una vez y entra con su cuenta de Microsoft 365', async () => {
  const db = desdePGlite(new PGlite()); await migrar(db);
  const r = await asegurarSuperusuario(db, 'Rector@Ejemplo.edu.co');
  assert.equal(r.creado, true);
  assert.equal((await asegurarSuperusuario(db, 'rector@ejemplo.edu.co')).creado, false);
  const a = await ingresar(db, { oid: 'oid-1', correo: 'rector@ejemplo.edu.co', nombre: 'Rector de prueba' });
  assert.equal(a.es_superusuario, true); assert.equal(a.nombre, 'Rector de prueba');
  await assert.rejects(ingresar(db, { oid: 'oid-2', correo: 'otra@ejemplo.edu.co' }), /no está registrado/);
  await assert.rejects(ingresar(db, { oid: 'oid-3', correo: 'rector@ejemplo.edu.co' }), /otra cuenta/);
  await assert.rejects(asegurarSuperusuario(db, 'no es correo'), /correo válido/);
  await db.cerrar();
});
