/**
 * Arranca Finantia 2.0.
 *
 *   DATABASE_URL=postgres://...  ENTRA_TENANT_ID=...  ENTRA_CLIENT_ID=...  node servidor/web/iniciar.js
 *
 * Para probar en un computador sin PostgreSQL ni Microsoft 365:
 *
 *   npm run demo
 *
 * levanta una base en memoria con usuarios de ejemplo y el modo de desarrollo.
 *
 * Servidor de pruebas en internet (sin Microsoft 365, todo el sitio detrás de una clave):
 *
 *   FINANTIA_MODO_PRUEBAS=1  FINANTIA_CLAVE_PRUEBAS=...  [DATABASE_URL=...]  node servidor/web/iniciar.js
 *
 * Usa PostgreSQL si hay DATABASE_URL; si no, una base PGlite guardada en FINANTIA_DIR_DATOS
 * (por defecto ./datos-servidor). La primera vez siembra los usuarios de ejemplo y la versión 1
 * del presupuesto 2027. La nómina usa FINANTIA_LLAVE_NOMINA o, si no está, una llave propia
 * guardada en FINANTIA_DIR_DATOS/llave_nomina (se sube desde la pantalla, nunca viene cargada). El auxiliar contable por centro de costos y
 * cuenta y la evaluación del equipo solo se cargan con FINANTIA_PRUEBAS_DETALLE=1.
 */
import { conectar, desdePGlite, migrar } from '../db/conexion.js';
import { crearServidor } from './servidor.js';

const puerto = Number(process.env.PORT || 3000);
let db;
if (process.env.FINANTIA_DEMO === '1') {
  process.env.FINANTIA_MODO_DESARROLLO = '1';
  const { PGlite } = await import('@electric-sql/pglite');
  db = desdePGlite(new PGlite());
  await migrar(db);
  const { sembrarDemo } = await import('./demo.js');
  await sembrarDemo(db);
  /* La demo no guarda nada en disco: una llave de nómina de un solo uso basta. */
  process.env.FINANTIA_LLAVE_NOMINA ||= (await import('node:crypto')).randomBytes(32).toString('base64');
} else if (process.env.FINANTIA_MODO_PRUEBAS === '1') {
  if (process.env.DATABASE_URL) db = await conectar();
  else {
    const { PGlite } = await import('@electric-sql/pglite');
    db = desdePGlite(new PGlite(process.env.FINANTIA_DIR_DATOS || './datos-servidor'));
  }
  await migrar(db);
  /* Separación de producción: con FINANTIA_COPIAR_A (dirección de la base de producción) copia esta base
     allá una sola vez. Si falla, el sitio de pruebas sigue arrancando y lo dice en el registro. */
  if (process.env.FINANTIA_COPIAR_A) {
    let destino;
    try {
      const { copiarBase } = await import('../db/copiar.js');
      destino = await conectar(process.env.FINANTIA_COPIAR_A);
      const r = await copiarBase(db, destino);
      console.log(r.omitido ? 'Copia a producción: ya se había hecho; no se repite' : `Copia a producción hecha: ${r.tablas} tablas, ${r.filas} filas`);
    } catch (e) { console.error('Copia a producción falló: ' + e.message); }
    finally { await destino?.cerrar().catch(() => {}); }
  }
  /* Sin FINANTIA_LLAVE_NOMINA, el sitio de pruebas usa una llave propia guardada junto a los datos (se crea la primera vez) */
  if (!process.env.FINANTIA_LLAVE_NOMINA) {
    const fs = await import('node:fs'), { join } = await import('node:path');
    const dir = process.env.FINANTIA_DIR_DATOS || './datos-servidor', archivo = join(dir, 'llave_nomina');
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(archivo)) fs.writeFileSync(archivo, (await import('node:crypto')).randomBytes(32).toString('base64'), { mode: 0o600 });
    process.env.FINANTIA_LLAVE_NOMINA = fs.readFileSync(archivo, 'utf8').trim();
    console.log('Nómina: llave de cifrado del sitio de pruebas en ' + archivo);
  }
  const hay = (await db.query('SELECT count(*)::int AS n FROM usuario')).rows[0].n;
  if (!hay) {
    const { sembrarDemo } = await import('./demo.js');
    await sembrarDemo(db, { detalle: process.env.FINANTIA_PRUEBAS_DETALLE === '1' });
    console.log('Base de pruebas sembrada con los usuarios de ejemplo');
  }
} else {
  db = await conectar();
  await migrar(db);
}
if (process.env.FINANTIA_SUPERUSUARIO_INICIAL) {
  const { asegurarSuperusuario } = await import('../admin/identidad.js');
  const r = await asegurarSuperusuario(db, process.env.FINANTIA_SUPERUSUARIO_INICIAL);
  console.log(`Superusuario inicial ${r.creado ? 'creado' : 'verificado'}`);
}
{
  const k = process.env.FINANTIA_LLAVE_NOMINA;
  if (k && Buffer.from(k, 'base64').length !== 32) console.warn('Aviso: FINANTIA_LLAVE_NOMINA no son 32 bytes en base64; la nómina por cargo queda apagada');
}
crearServidor(db).listen(puerto, () => console.log(`Finantia 2.0 en http://localhost:${puerto}`));
/* El ingreso del presupuesto es el de Planeación académica: al arrancar (después de cada deploy) los borradores de los
   ejercicios abiertos se ponen al día, para que todos vean el mismo ingreso aunque nadie haya editado nada todavía. */
if (process.env.FINANTIA_DEMO !== '1') setTimeout(async () => {
  try {
    const { sincronizarIngresoAcademico, recalcularBorradores } = await import('../presupuesto/servicio.js');
    const su = (await db.query('SELECT id FROM usuario WHERE es_superusuario ORDER BY id LIMIT 1')).rows[0];
    if (!su) return;
    for (const { anio } of (await db.query("SELECT anio FROM ejercicio WHERE estado = 'ABIERTO' ORDER BY anio")).rows) {
      const c = await sincronizarIngresoAcademico(db, Number(su.id), Number(anio));
      if (c.length) console.log(`Ingreso de Planeación académica puesto al día en ${anio}: versiones ${c.join(', ')}`);
      /* y con el motor de este deploy, aunque la foto no haya cambiado */
      await recalcularBorradores(db, Number(anio));
    }
  } catch (e) { console.error('No se pudo poner al día el ingreso de Planeación académica: ' + e.message); }
}, 3000);
/* Copia de Ejecución a producción (solo sitio de pruebas): con FINANTIA_COPIAR_EJECUCION_A (dirección de la base de
   producción) copia los meses del año FINANTIA_COPIAR_EJECUCION_ANIO (por defecto 2026), con sus terceros cifrados.
   Va después de abrir el puerto y mes por mes, para que el sitio arranque aunque la copia tarde o falle.
   Reemplaza esos meses allá; repetirla no duplica nada. Después se borra la variable. */
if (process.env.FINANTIA_COPIAR_EJECUCION_A) setTimeout(async () => {
  let destino;
  try {
    const { copiarEjecucion } = await import('../db/copiar.js');
    destino = await conectar(process.env.FINANTIA_COPIAR_EJECUCION_A);
    const r = await copiarEjecucion(db, destino, Number(process.env.FINANTIA_COPIAR_EJECUCION_ANIO || 2026));
    console.log(`Copia de Ejecución a producción hecha: meses ${r.meses.join(', ') || 'ninguno'}`);
  } catch (e) { console.error('Copia de Ejecución a producción falló: ' + e.message); }
  finally { await destino?.cerrar().catch(() => {}); }
}, 5000);

/* Copia de Planeación académica a producción (solo sitio de pruebas): con FINANTIA_COPIAR_ACADEMICA_A (dirección de la
   base de producción) copia la última base académica y los supuestos de Planeación académica, y pone al día el ingreso
   de los borradores de allá. Cada arranque con la variable vuelve a copiar: se borra la variable después. */
if (process.env.FINANTIA_COPIAR_ACADEMICA_A) setTimeout(async () => {
  let destino;
  try {
    const { copiarAcademica } = await import('../db/copiar.js');
    destino = await conectar(process.env.FINANTIA_COPIAR_ACADEMICA_A);
    const r = await copiarAcademica(db, destino);
    console.log(`Copia de Planeación académica a producción hecha: base ${r.base}, entradas ${r.entradas.join(', ')}, versiones al día ${r.versiones.join(', ') || 'ninguna'}`);
  } catch (e) { console.error('Copia de Planeación académica a producción falló: ' + e.message); }
  finally { await destino?.cerrar().catch(() => {}); }
}, 8000);
