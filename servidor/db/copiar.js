/**
 * Copia de una sola vez de toda la base de Finantia a otra (p. ej. del disco del sitio de pruebas,
 * PGlite, a PostgreSQL de producción). Se usa al separar producción de pruebas.
 *
 * - Migra el destino a la misma versión antes de copiar.
 * - Copia las tablas en orden de dependencias (llaves foráneas) y ajusta los contadores de id.
 * - Se hace una sola vez: deja una marca en la tabla `traspaso` del destino y, si ya existe, no hace nada.
 *   Lo que hubiera en el destino antes de la copia (p. ej. el superusuario inicial) se reemplaza.
 * - Todo va en una transacción: o se copia completo o el destino queda como estaba.
 */
import { migrar } from './conexion.js';

const LOTE = 200;

async function tablas(db) {
  const r = await db.query(`SELECT table_name AS t FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name NOT IN ('migracion', 'traspaso') ORDER BY 1`);
  return r.rows.map(x => x.t);
}

/* Orden en que cada tabla va después de las que referencia */
async function ordenar(db, lista) {
  const r = await db.query(`SELECT tc.table_name AS hija, ccu.table_name AS madre
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`);
  const dep = new Map(lista.map(t => [t, new Set()]));
  for (const { hija, madre } of r.rows) if (hija !== madre && dep.has(hija) && dep.has(madre)) dep.get(hija).add(madre);
  const orden = [], hecho = new Set();
  const visitar = (t, camino = new Set()) => {
    if (hecho.has(t)) return;
    if (camino.has(t)) throw new Error('Dependencia circular entre tablas: ' + t);
    camino.add(t);
    for (const m of dep.get(t)) visitar(m, camino);
    camino.delete(t); hecho.add(t); orden.push(t);
  };
  lista.forEach(t => visitar(t));
  return orden;
}

const id = t => '"' + t.replace(/"/g, '""') + '"';

/**
 * @returns {{ omitido: true } | { tablas: number, filas: number, detalle: Record<string, number> }}
 */
export async function copiarBase(origen, destino) {
  await migrar(destino);
  const lista = await tablas(origen);
  const enDestino = new Set(await tablas(destino));
  const faltan = lista.filter(t => !enDestino.has(t));
  if (faltan.length) throw new Error('El destino no tiene las tablas: ' + faltan.join(', '));
  const orden = await ordenar(origen, lista);
  return destino.tx(async t => {
    await t.query('SELECT pg_advisory_xact_lock(727002)');
    await t.query('CREATE TABLE IF NOT EXISTS traspaso (hecho_en timestamptz NOT NULL DEFAULT now(), tablas int NOT NULL, filas int NOT NULL)');
    if ((await t.query('SELECT 1 FROM traspaso LIMIT 1')).rows.length) return { omitido: true };
    await t.exec('TRUNCATE ' + orden.map(id).join(', ') + ' RESTART IDENTITY CASCADE');
    const detalle = {};
    let filas = 0;
    for (const tabla of orden) {
      let n = 0;
      for (let desde = 0; ; desde += LOTE) {
        /* json conserva jsonb, fechas y bytea (\x…) y json_populate_recordset los vuelve a su tipo */
        const r = await origen.query(`SELECT coalesce(json_agg(x), '[]'::json)::text AS j FROM (SELECT * FROM ${id(tabla)} ORDER BY 1 LIMIT ${LOTE} OFFSET ${desde}) x`);
        const j = r.rows[0].j, k = JSON.parse(j).length;
        if (!k) break;
        await t.query(`INSERT INTO ${id(tabla)} OVERRIDING SYSTEM VALUE SELECT * FROM json_populate_recordset(NULL::${id(tabla)}, $1::json)`, [j]);
        n += k;
        if (k < LOTE) break;
      }
      detalle[tabla] = n; filas += n;
      /* contadores de las columnas serial / identity */
      const s = await t.query(`SELECT column_name AS c, pg_get_serial_sequence($1, column_name) AS sec FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $2`, [id(tabla), tabla]);
      for (const { c, sec } of s.rows) if (sec) {
        await t.query(`SELECT setval($1, coalesce((SELECT max(${id(c)}) FROM ${id(tabla)}), 0) + 1, false)`, [sec]);
      }
    }
    await t.query('INSERT INTO traspaso (tablas, filas) VALUES ($1, $2)', [orden.length, filas]);
    return { tablas: orden.length, filas, detalle };
  });
}

/**
 * Copia los meses de Ejecución de un año (con sus terceros cifrados) de esta base a otra, p. ej. de pruebas
 * a producción. Reemplaza los meses que ya existan en el destino (mismo año y mes) y deja los demás.
 * Los terceros van cifrados con FINANTIA_LLAVE_NOMINA, que debe ser la misma en ambos sitios.
 * Quien carga en el destino es su primer superusuario activo; queda en la bitácora.
 * @returns {{ meses: number[] }}
 */
export async function copiarEjecucion(origen, destino, anio) {
  await migrar(destino);
  const meses = (await origen.query('SELECT mes FROM ejecucion_mes WHERE anio = $1 ORDER BY mes', [anio])).rows.map(x => Number(x.mes));
  if (!meses.length) return { meses };
  const su = (await destino.query('SELECT id FROM usuario WHERE es_superusuario AND activo ORDER BY id LIMIT 1')).rows[0];
  if (!su) throw new Error('El destino no tiene un superusuario activo');
  /* mes por mes: cada uno en su transacción, para no cargar todo el año en memoria */
  for (const mes of meses) {
    const r = await origen.query(`SELECT coalesce(json_agg(x), '[]'::json)::text AS j FROM (
      SELECT anio, mes, nombre, huella, forma, con_cc, filas, terceros, terceros_iv, terceros_etiqueta, n_terceros
      FROM ejecucion_mes WHERE anio = $1 AND mes = $2) x`, [anio, mes]);
    await destino.tx(async t => {
      await t.query('DELETE FROM ejecucion_mes WHERE anio = $1 AND mes = $2', [anio, mes]);
      await t.query(`INSERT INTO ejecucion_mes (anio, mes, nombre, huella, forma, con_cc, filas, cargado_en, terceros, terceros_iv, terceros_etiqueta, n_terceros, cargado_por)
        SELECT anio, mes, nombre, huella, forma, con_cc, filas, now(), terceros, terceros_iv, terceros_etiqueta, n_terceros, $2
        FROM json_populate_recordset(NULL::ejecucion_mes, $1::json)`, [r.rows[0].j, su.id]);
    });
  }
  await destino.query(`INSERT INTO bitacora (usuario_id, modulo, accion, entidad, entidad_id, despues, detalle)
    VALUES ($1, 'EJECUCION', 'SUBIR_BALANCE', 'ejecucion_mes', $2, $3::jsonb, 'Copiado desde el sitio de pruebas')`, [su.id, String(anio), JSON.stringify({ anio, meses })]);
  return { meses };
}

/**
 * Copia Planeación académica a producción: la última base académica (sin datos personales) y las entradas (supuestos,
 * parámetros de asignación y planta agregada). Reemplaza las entradas allá; la base entra como una base nueva, que pasa
 * a ser la vigente. Después pone al día el ingreso de Planeación académica en los borradores del presupuesto de allá.
 */
export async function copiarAcademica(origen, destino) {
  await migrar(destino);
  const su = (await destino.query('SELECT id FROM usuario WHERE es_superusuario AND activo ORDER BY id LIMIT 1')).rows[0];
  if (!su) throw new Error('El destino no tiene un superusuario activo');
  const b = (await origen.query(`SELECT json_build_object('nombre', nombre, 'contenido', contenido, 'resumen', resumen)::text AS j FROM academica_base ORDER BY id DESC LIMIT 1`)).rows[0];
  const e = (await origen.query(`SELECT coalesce(json_agg(json_build_object('tipo', tipo, 'contenido', contenido, 'nombre', nombre)), '[]'::json)::text AS j FROM academica_entrada`)).rows[0];
  const entradas = JSON.parse(e.j);
  let baseId = null;
  await destino.tx(async t => {
    if (b) {
      const x = JSON.parse(b.j);
      baseId = Number((await t.query('INSERT INTO academica_base (nombre, contenido, resumen, cargado_por) VALUES ($1, $2, $3, $4) RETURNING id',
        [x.nombre, JSON.stringify(x.contenido), JSON.stringify(x.resumen), su.id])).rows[0].id);
    }
    for (const x of entradas)
      await t.query(`INSERT INTO academica_entrada (tipo, contenido, nombre, actualizado_por) VALUES ($1, $2, $3, $4)
        ON CONFLICT (tipo) DO UPDATE SET contenido = EXCLUDED.contenido, nombre = EXCLUDED.nombre, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
        [x.tipo, JSON.stringify(x.contenido), x.nombre, su.id]);
    await t.query(`INSERT INTO bitacora (usuario_id, modulo, accion, entidad, entidad_id, despues, detalle)
      VALUES ($1, 'ACADEMICA', 'CARGAR_BASE_ACADEMICA', 'academica_base', $2, $3::jsonb, 'Copiado desde el sitio de pruebas')`,
      [su.id, String(baseId ?? ''), JSON.stringify({ base: baseId, entradas: entradas.map(x => x.tipo) })]);
  });
  const { sincronizarIngresoAcademico } = await import('../presupuesto/servicio.js');
  const p = b ? JSON.parse(b.j).resumen?.periodoActual : null;
  const versiones = p ? await sincronizarIngresoAcademico(destino, Number(su.id), Number(String(p).slice(0, 4)) + 1) : [];
  return { base: baseId, entradas: entradas.map(x => x.tipo), versiones };
}
