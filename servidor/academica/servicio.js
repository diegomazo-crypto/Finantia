/**
 * Planeación académica · módulo aparte (no toca el Presupuesto hasta que la Rectoría lo dé por listo).
 *
 * Entradas que se recargan cuando llegan datos nuevos:
 *  - base académica: historial de estudiantes, planes de estudio y listado de matrícula de Registro, subidos juntos.
 *    Se leen en memoria y se guarda solo la base SIN documentos ni nombres (motor/academica/base.js);
 *  - planta docente agregada por cargo y sede (o la nómina por cargo del presupuesto, de la que se toman los docentes);
 *  - supuestos de la proyección y parámetros de asignación de tiempos completos.
 * El resultado (proyección, asignación por modelo e ingreso) se calcula con el motor y se guarda en memoria.
 *
 * Permisos (módulo ACADEMICA): ver con 'ver'; subir y editar con 'editar'.
 */
import { inflateRawSync, createInflateRaw } from 'node:zlib';
import { Readable } from 'node:stream';
import { exigir, veDetalleSensible } from '../admin/permisos.js';
import { modeloDe } from '../presupuesto/servicio.js';
import { cpsPorPeriodo } from '../../motor/cps.js';
import { registrar } from '../admin/bitacora.js';
import { falla, DATOS_INVALIDOS, NO_ENCONTRADO } from '../errores.js';
import { leerXlsx, recorrerXlsx, nombresHojas, esZip } from '../presupuesto/xlsx.js';
import { leerCsv } from '../presupuesto/nomina.js';
import { DEFAULTS, GMAX, FIXED } from '../../motor/parametros.js';
import { TOPE } from '../../motor/presupuesto.js';
import { construirBase, aObjetos, planeacionAcademica, resumenPorPeriodo, SUPUESTOS_ACADEMICOS, PARAMETROS_ASIGNACION, JORNADAS, explicarCostos, supuestosMedidos, TRAMOS_FUERA, SUBNIVELES, TIPOS_POSGRADO, SUPUESTOS_POSGRADO, CALENDARIO_PREGRADO, tablaMetas, conMetas, FUENTE_TASAS } from '../../motor/academica/index.js';

const M = 'ACADEMICA';
export const TAMANO_MAXIMO = 60 * 1024 * 1024;
const ROLES = ['historial', 'planes', 'listado'];
const OBLIGATORIOS = ['historial', 'planes'];
/* columnas del historial que usa el motor (el resto, como el nombre, no se lee) */
const COLS_HISTORIAL = ['DOCUMENTO', 'PROGRAMA', 'NIVEL', 'ESTADO', 'SEDE', 'MODALIDAD', 'JORNADA', 'CODIGO', 'PERIODO_NOTA', 'TIPO_NOTA', 'NRO_MATRICULA', 'VALOR_MATRICULA', 'VALOR_NETO', 'FECHA_RETIRO', 'SUBNIVEL'];
const json = x => (typeof x === 'string' ? JSON.parse(x) : x);
const norm = x => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const nombreArchivo = n => String(n || '').normalize('NFC').replace(/[\\/\x00-\x1f"<>|:*?]/g, '_').trim().slice(0, 180) || 'archivo';

/** Supuestos económicos por defecto: precio e IPC del escenario Moderado del presupuesto. */
export const SUPUESTOS_POR_DEFECTO = { ...SUPUESTOS_ACADEMICOS, price: DEFAULTS.Moderado.price, ipc: DEFAULTS.Moderado.ipc, posgrado: SUPUESTOS_POSGRADO, calendario: CALENDARIO_PREGRADO };

/* Sede del presupuesto de cada jornada de pregrado, para el tope por grupo */
const SEDE_TOPE = { PD: 'pres', PN: 'pres', HN: 'pres', HV: 'pres', V: 'virt', BD: 'baq', BN: 'baq' };

/**
 * Un dueño por variable (Diego, 2026-12-02): el incremento de matrícula, el IPC y el tope por grupo se editan solo en
 * Presupuesto › Supuestos. Planeación académica los toma del escenario Moderado de la versión vigente del año objetivo
 * (la aprobada; si no hay, la de número más alto). Sin versión, los valores por defecto del presupuesto.
 */
export async function supuestosDelPresupuesto(db, anio, versionId = null) {
  /* por defecto, la versión vigente del año; para llevar el ingreso a una versión, la de esa versión (sus metas y su precio) */
  const v = (versionId
    ? await db.query('SELECT id, numero, nombre, estado, datos_base_id, supuestos FROM version WHERE id = $1 AND ejercicio = $2', [versionId, anio])
    : await db.query(`SELECT id, numero, nombre, estado, datos_base_id, supuestos FROM version WHERE ejercicio = $1 ORDER BY (estado = 'APROBADA') DESC, numero DESC LIMIT 1`, [anio])).rows[0];
  let p = DEFAULTS.Moderado, version = null, modelo = null, vSup = null;
  if (v) {
    try { vSup = json(v.supuestos) || {}; ({ modelo } = await modeloDe(db, { ...v, supuestos: vSup })); p = modelo.params.Moderado; version = { id: Number(v.id), numero: v.numero, nombre: v.nombre, estado: v.estado }; } catch { /* sin datos base: por defecto */ }
  }
  const t = TOPE(p), mt = modelo?.metas || {}, F = FIXED.metas;
  /* metas comerciales: la tabla por programa e intake de la versión (o la de por defecto escalada a sus metas por intake) y las de posgrado */
  const metasPrograma = Object.fromEntries(Object.entries(conMetas({ metas: { Sabaneta: mt[0] || F[0].meta, Barranquilla: mt[6] || F[6].meta } }).metasPrograma)
    .map(([u, L]) => [u, vSup?.metasPrograma?.[u] || L.map(q => ({ programa: q.programa, metas: q.metas.map(x => Math.round(x)) }))]));
  const metasPosgrado = { ESPECIALIZACION: (mt[1] || F[1].meta).slice(), MAESTRIAS: (mt[2] || F[2].meta)[0] };
  return { anio, version, escenario: 'Moderado', price: p.price, ipc: p.ipc, metasPrograma, metasPosgrado, metasPosgradoProg: vSup?.metasPosgrado || null, topeSede: { pres: t.pres, virt: t.virt, baq: t.baq }, tope: Object.fromEntries(Object.entries(SEDE_TOPE).map(([j, k]) => [j, t[k] ?? GMAX[k]])) };
}

/**
 * Metas de las cohortes nuevas de posgrado desde el presupuesto: especializaciones por intake (en el orden de las cohortes)
 * y maestrías en total, repartido entre maestrías y MBA en la proporción que traen las cohortes (iguales si todas están en 0).
 */
export function metasPosgradoDe(nuevas, mp, porPrograma = null) {
  if (porPrograma) {     /* con metas por programa: la de cada cohorte es la suma de sus programas en su intake */
    const idx = {};
    return nuevas.map(q => { const i = (idx[q.tipo] = (idx[q.tipo] ?? -1) + 1), L = (porPrograma[q.tipo === 'ESPECIALIZACION' ? 'ESPECIALIZACION' : 'MAESTRIA'] || []).filter(x => x.tipo === q.tipo);
      return L.length && i < L[0].metas.length ? { ...q, metas: L.reduce((a, x) => a + x.metas[i], 0) } : q.tipo !== 'ESPECIALIZACION' && L.length ? { ...q, metas: 0 } : q; });
  }
  const esp = nuevas.filter(q => q.tipo === 'ESPECIALIZACION'), mae = nuevas.filter(q => q.tipo !== 'ESPECIALIZACION');
  const totM = mae.reduce((a, q) => a + (q.metas || 0), 0);
  return nuevas.map(q => {
    if (q.tipo === 'ESPECIALIZACION') { const i = esp.indexOf(q); return { ...q, metas: mp.ESPECIALIZACION[i] ?? 0 }; }
    return { ...q, metas: Math.round(totM ? mp.MAESTRIAS * (q.metas || 0) / totM : mp.MAESTRIAS / mae.length) };
  });
}

/** Supuestos con los que se calcula: los guardados sobre los de por defecto (con la tabla de metas escalada si solo hay totales). */
/** Supuestos guardados antes de adoptar las tasas de la facturación 2026 (Diego, 2026-12-05): sus tasas de permanencia
 *  se reemplazan por las nuevas por defecto; lo demás (metas, calendario, precios, posgrado…) se conserva. */
const CLAVES_TASAS = ['desercion', 'desercionNuevo', 'perdida', 'pausa', 'recuperacion', 'regresoPorTiempo'];
export const alDiaTasas = (g = {}) => (g.fuenteTasas === FUENTE_TASAS ? g : Object.fromEntries(Object.entries(g).filter(([k]) => !CLAVES_TASAS.includes(k))));
export const supuestosEfectivos = (guardados = {}) => { const g = alDiaTasas(guardados); return { ...SUPUESTOS_POR_DEFECTO, ...g, metasPrograma: conMetas(g).metasPrograma }; };

async function filasDe(nombre, bytes, op = {}) {
  if (/\.xlsx$/i.test(nombre) || esZip(bytes)) return leerXlsx(bytes, (d, max) => inflateRawSync(d, { maxOutputLength: max }), op);
  if (!/\.(csv|txt)$/i.test(nombre)) falla(DATOS_INVALIDOS, `Suba "${nombre}" como Excel (.xlsx) o CSV`);
  let t = new TextDecoder().decode(bytes);
  if (t.includes('�')) t = new TextDecoder('windows-1252').decode(bytes);
  return leerCsv(t);
}

/**
 * Lee el historial fila por fila (la historia completa puede pasar de 250.000 filas) y deja solo las columnas
 * que usa el motor. Devuelve un arreglo de objetos con la marca `conSede` si trae la sede del estudiante.
 */
async function leerHistorial(nombre, bytes) {
  let out = [], idx = null, h = 0;
  const OTRA = Symbol('otra hoja');
  const alFila = f => {
    if (!idx) {
      const n = f.map(norm);
      if (n.includes('documento') && n.includes('codigo')) idx = COLS_HISTORIAL.map(c => [c, n.indexOf(norm(c))]).filter(x => x[1] >= 0);
      else if (++h > 30) throw OTRA;
      return;
    }
    const o = {}; for (const [c, i] of idx) o[c] = f[i]; out.push(o);
  };
  const inflar = (d, max) => inflateRawSync(d, { maxOutputLength: max });
  let hojas = [];
  if (/\.xlsx$/i.test(nombre) || esZip(bytes)) {
    /* la hoja con los encabezados DOCUMENTO y CODIGO, aunque no sea la primera del libro */
    hojas = await nombresHojas(bytes, inflar);
    for (const hoja of hojas) {
      out = []; idx = null; h = 0;
      try { await recorrerXlsx(bytes, inflar, d => Readable.from([d]).pipe(createInflateRaw()), { hojas: [hoja], alFila }); } catch (e) { if (e !== OTRA) throw e; }
      if (idx) break;
    }
  } else { try { (await filasDe(nombre, bytes)).forEach(alFila); } catch (e) { if (e !== OTRA) throw e; } }
  if (!idx) falla(DATOS_INVALIDOS, `El archivo de historia académica «${nombreArchivo(nombre)}» no trae una hoja con los encabezados DOCUMENTO y CODIGO${hojas.length ? ` (hojas revisadas: ${hojas.join(', ')})` : ''}. ¿Quedó otro archivo en ese campo?`);
  const faltan = ['DOCUMENTO', 'PROGRAMA', 'NIVEL', 'ESTADO', 'CODIGO', 'PERIODO_NOTA', 'TIPO_NOTA'].filter(c => !idx.some(x => x[0] === c));
  if (faltan.length) falla(DATOS_INVALIDOS, `Al historial le faltan las columnas: ${faltan.join(', ')}`);
  out.conSede = ['SEDE', 'MODALIDAD', 'JORNADA'].every(c => idx.some(x => x[0] === c));
  return out;
}

/** Exige columnas en las filas leídas (comparando sin tildes ni mayúsculas). */
function exigirColumnas(filas, cols, que) {
  const enc = new Set(Object.keys(filas[0] || {}).map(norm));
  const faltan = cols.filter(c => !enc.has(norm(c)));
  if (faltan.length) falla(DATOS_INVALIDOS, `Al ${que} le faltan las columnas: ${faltan.join(', ')}`);
}

/**
 * Sube la base académica. `archivos`: [{ rol: historial|planes|listado, nombre, contenido: Uint8Array }].
 * Devuelve el id y el resumen. Los archivos no se guardan.
 */
export async function subirBase(db, actor, archivos) {
  exigir(actor, M, 'editar');
  const por = {};
  for (const a of archivos || []) { if (!ROLES.includes(a.rol)) falla(DATOS_INVALIDOS, `Archivo sin rol válido: ${a.rol}`); por[a.rol] = a; }
  const faltan = OBLIGATORIOS.filter(r => !por[r]);
  if (faltan.length) falla(DATOS_INVALIDOS, `Faltan archivos: ${faltan.join(', ')}`);
  const historial = await leerHistorial(por.historial.nombre, por.historial.contenido);
  const planes = aObjetos(await filasDe(por.planes.nombre, por.planes.contenido, { grande: true }), ['NUCLEO', 'PROGRAMA']);
  const listado = por.listado ? aObjetos(await filasDe(por.listado.nombre, por.listado.contenido, { grande: true, elegir: n => n.includes('listado') }), ['Cédula', 'Núcleo']) : null;
  exigirColumnas(planes, ['NIVEL', 'PROGRAMA', 'NOMBRE_PROGRAMA', 'PENSUM', 'PERIODO', 'NUCLEO', 'NOMBRE'], 'archivo de planes de estudio');
  if (listado) exigirColumnas(listado, ['Cédula', 'Cod. Programa', 'Sede Estudiante', 'Sede grupo', 'Modalidad grupo', 'Jornada grupo', 'Tipo Nota', 'Núcleo'], 'listado de matrícula');
  if (!listado && !historial.conSede) falla(DATOS_INVALIDOS, 'Sin listado de matrícula, el historial debe traer las columnas SEDE, MODALIDAD y JORNADA del estudiante');
  const base = construirBase({ historial, planes, listado });
  if (!base.estudiantes.length) falla(DATOS_INVALIDOS, 'El historial no dejó estudiantes de pregrado con núcleos pendientes; revise que sea el historial de estudiantes activos');
  const resumen = { ...base.resumen, periodoActual: base.periodoActual, reserva: base.estudiantes.filter(e => e.estado === 'RESERVA').length };
  const nombre = ROLES.filter(r => por[r]).map(r => nombreArchivo(por[r].nombre)).join(' · ');
  const id = await db.tx(async t => {
    const r = await t.query('INSERT INTO academica_base (nombre, contenido, resumen, cargado_por) VALUES ($1, $2, $3, $4) RETURNING id', [nombre, JSON.stringify(base), JSON.stringify(resumen), actor.id]);
    const nid = Number(r.rows[0].id);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'CARGAR_BASE_ACADEMICA', entidad: 'academica_base', entidadId: nid, despues: resumen, detalle: nombre });
    return nid;
  });
  await alPresupuesto(db, actor);
  return { id, resumen };
}

/** Lista de docentes por persona (docente, dedicación TC/MT/TCO, núcleos, salario): se agrega por sede y dedicación.
 *  No se guardan nombres, núcleos ni salarios: solo cuántos continúan por cargo. Sin columna de sede, todos van a Sabaneta;
 *  TC y TCO cuentan como tiempo completo, MT como medio tiempo, y la dedicación vacía como tiempo completo. */
function plantaDesdeLista(filas) {
  const h = filas.findIndex((f, i) => i < 15 && f.some(c => norm(c) === 'docente'));
  if (h < 0 || filas[h].some(c => norm(c) === 'cargo')) return null;
  const enc = filas[h].map(norm), cDoc = enc.indexOf('docente'), cSede = enc.findIndex(c => c === 'sede' || c === 'unidad');
  const datos = filas.slice(h + 1).filter(f => String(f[cDoc] ?? '').trim());
  const ded = x => { const t = norm(x); return t === 'tc' || t === 'tco' || /tiempocompleto/.test(t) ? 1 : t === 'mt' || /mediotiempo/.test(t) ? 0.5 : null; };
  let cDed = enc.findIndex(c => /dedicacion|tipo|vinculacion/.test(c));
  if (cDed < 0) { let mejor = 0; for (let j = 0; j < filas[h].length; j++) { const n = datos.filter(f => ded(f[j]) != null).length; if (n > mejor) { mejor = n; cDed = j; } } }
  const sedeDe = x => (/barranquilla/i.test(String(x ?? '')) ? 'Barranquilla' : /plus/i.test(String(x ?? '')) ? 'Plus' : 'Sabaneta');
  const por = {};
  for (const f of datos) {
    const d = (cDed >= 0 && ded(f[cDed])) || 1, sede = cSede >= 0 ? sedeDe(f[cSede]) : 'Sabaneta';
    const cargo = d === 0.5 ? 'Docente medio tiempo' : 'Docente de tiempo completo';
    (por[`${sede}|${cargo}`] ||= { sede, proceso: 'Lista de docentes', cargo, dedicacion: d, continuan: 0, nuevos: 0, vacantes: 0 }).continuan++;
  }
  const out = Object.values(por);
  if (!out.length) falla(DATOS_INVALIDOS, 'La lista de docentes no trae nombres en la columna DOCENTE');
  return out;
}

/** Planta docente desde un CSV/Excel: por cargo y sede, o la nómina por cargo del presupuesto (solo procesos «Docentes…»). */
export function leerPlanta(filas) {
  const lista = plantaDesdeLista(filas); if (lista) return lista;
  const o = aObjetos(filas, ['cargo']);
  const k = Object.fromEntries(Object.keys(o[0] || {}).map(c => [norm(c), c]));
  const v = (r, c) => r[k[c]];
  const num = x => { const s = String(x ?? '').trim(); if (!s) return 0; const n = Number(s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s); if (!Number.isFinite(n)) falla(DATOS_INVALIDOS, `Número inválido en la planta: ${s}`); return n; };
  if (!k.cargo || !k.continuan) falla(DATOS_INVALIDOS, 'La planta debe traer las columnas cargo y continuan (y sede o proceso)');
  const sedeDe = p => (/barranquilla/i.test(p) ? 'Barranquilla' : /posgrado/i.test(p) ? 'Posgrado' : /plus/i.test(p) ? 'Plus' : 'Sabaneta');
  const out = [];
  for (const r of o) {
    const cargo = String(v(r, 'cargo') ?? '').trim(); if (!cargo) continue;
    const proceso = String(v(r, 'proceso') ?? '').trim();
    if (!k.sede && !/^docentes/i.test(proceso)) continue;
    const sede = k.sede ? String(v(r, 'sede')).trim() : sedeDe(proceso);
    const dedicacion = k.dedicacion ? num(v(r, 'dedicacion')) : (/medio tiempo/i.test(cargo) ? 0.5 : 1);
    out.push({ sede, proceso, cargo, dedicacion, continuan: num(v(r, 'continuan')), nuevos: num(v(r, 'nuevos')), vacantes: num(v(r, 'vacantes')) });
  }
  if (!out.length) falla(DATOS_INVALIDOS, 'El archivo no trae cargos docentes');
  return out;
}

export async function subirPlanta(db, actor, { nombre, contenido }) {
  exigir(actor, M, 'editar');
  const planta = leerPlanta(await filasDe(nombre, contenido));
  await guardar(db, actor, 'planta', planta, nombreArchivo(nombre));
  return { filas: planta.length };
}

const FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Revisa los supuestos de Planeación académica (también la usa la carga desde Excel). */
export function validarSupuestosAcademicos(s) { validarSupuestos(s); }
function validarSupuestos(s) {
  const tasa = x => typeof x === 'number' && x >= 0 && x <= 1;
  for (const c of ['desercion', 'perdida', 'tope', 'minimo']) if (s[c] != null) for (const j of Object.keys(s[c])) {
    if (!JORNADAS.includes(j)) falla(DATOS_INVALIDOS, `Jornada desconocida: ${j}`);
    const x = s[c][j];
    if ((c === 'tope' || c === 'minimo') ? !(Number.isInteger(x) && x >= 1 && x <= 500) : !tasa(x)) falla(DATOS_INVALIDOS, `Valor inválido en ${c} ${j}`);
  }
  for (const c of ['pausa', 'recuperacion']) if (s[c] != null && !tasa(s[c])) falla(DATOS_INVALIDOS, `Valor inválido en ${c === 'pausa' ? 'reserva de cupo' : c}`);
  if (s.desercionNuevo != null) {
    if (typeof s.desercionNuevo !== 'object' || Array.isArray(s.desercionNuevo)) falla(DATOS_INVALIDOS, 'Deserción de nuevos inválida');
    for (const [u, x] of Object.entries(s.desercionNuevo)) if (!['Sabaneta', 'Barranquilla'].includes(u) || !tasa(x)) falla(DATOS_INVALIDOS, `Deserción de nuevos inválida: ${u}`);
  }
  if (s.fuenteTasas != null && !(typeof s.fuenteTasas === 'string' && s.fuenteTasas.length <= 40)) falla(DATOS_INVALIDOS, 'Fuente de tasas inválida');
  for (const c of ['price', 'ipc', 'crecimiento']) if (s[c] != null && !(typeof s[c] === 'number' && s[c] > -0.5 && s[c] < 1)) falla(DATOS_INVALIDOS, `Valor inválido en ${c}`);
  if (s.posgrado != null) {
    const P = s.posgrado, ent = (x, max) => typeof x === 'number' && x >= 0 && x <= max;
    if (typeof P !== 'object' || Array.isArray(P)) falla(DATOS_INVALIDOS, 'Supuestos de posgrado inválidos');
    for (const k of Object.keys(P)) if (!Object.keys(SUPUESTOS_POSGRADO).includes(k)) falla(DATOS_INVALIDOS, `Supuesto de posgrado desconocido: ${k}`);
    if (P.recuperacion != null && !tasa(P.recuperacion)) falla(DATOS_INVALIDOS, 'Valor inválido en recuperación de posgrado');
    for (const c of ['tope', 'minimo']) if (P[c] != null && !(Number.isInteger(P[c]) && P[c] >= 1 && P[c] <= 500)) falla(DATOS_INVALIDOS, `Valor inválido en ${c} de posgrado`);
    for (const c of ['desercionBloque', 'enCurso', 'maxAnio']) if (P[c] != null) for (const [t, x] of Object.entries(P[c])) {
      if (!TIPOS_POSGRADO.includes(t)) falla(DATOS_INVALIDOS, `Tipo de posgrado desconocido: ${t}`);
      if (c === 'desercionBloque' ? !tasa(x) : !ent(x, 40)) falla(DATOS_INVALIDOS, `Valor inválido en ${c} ${t}`);
    }
    if (P.unidadFactura != null) {
      if (typeof P.unidadFactura !== 'object' || Array.isArray(P.unidadFactura)) falla(DATOS_INVALIDOS, 'Sede de facturación inválida');
      for (const [t, u] of Object.entries(P.unidadFactura)) if (!TIPOS_POSGRADO.includes(t) || !(u == null || ['Sabaneta', 'Barranquilla'].includes(u))) falla(DATOS_INVALIDOS, `Sede de facturación inválida: ${t}`);
    }
    if (P.descuentoBloque != null) {
      if (typeof P.descuentoBloque !== 'object' || Array.isArray(P.descuentoBloque)) falla(DATOS_INVALIDOS, 'Descuento del bloque inválido');
      for (const [k, x] of Object.entries(P.descuentoBloque)) { const [t, u] = k.split('|');
        if (!TIPOS_POSGRADO.includes(t) || !['Sabaneta', 'Barranquilla'].includes(u) || !(x == null || tasa(x))) falla(DATOS_INVALIDOS, `Descuento del bloque inválido: ${k}`); }
    }
    if (P.netoBloque != null) {
      if (typeof P.netoBloque !== 'object' || Array.isArray(P.netoBloque)) falla(DATOS_INVALIDOS, 'Valor neto del bloque inválido');
      for (const [k, x] of Object.entries(P.netoBloque)) { const [t, u] = k.split('|');
        if (!TIPOS_POSGRADO.includes(t) || !['Sabaneta', 'Barranquilla'].includes(u) || !(x == null || (Number.isFinite(x) && x >= 0 && x <= 1e9))) falla(DATOS_INVALIDOS, `Valor neto del bloque inválido: ${k}`); }
    }
    for (const c of ['continuan', 'nuevas']) if (P[c] != null) {
      if (!Array.isArray(P[c]) || P[c].length > 20) falla(DATOS_INVALIDOS, `Cohortes inválidas en ${c}`);
      for (const q of P[c]) {
        const okB = Array.isArray(q?.bloques) ? q.bloques.length <= 6 && q.bloques.every(x => x && FECHA.test(String(x.fecha)) && typeof x.nombre === 'string' && x.nombre.length <= 40) : ent(q?.bloques, 6);
        if (!q || !TIPOS_POSGRADO.includes(q.tipo) || !okB) falla(DATOS_INVALIDOS, `Cohorte inválida en ${c}`);
        if (q.inicio != null && q.inicio !== '' && !FECHA.test(String(q.inicio))) falla(DATOS_INVALIDOS, 'Fecha de inicio inválida');
        if (q.nombre != null && !(typeof q.nombre === 'string' && q.nombre.length <= 80)) falla(DATOS_INVALIDOS, `Cohorte inválida en ${c}`);
        if (c === 'continuan' && !/^\d{4}$/.test(String(q.ingreso))) falla(DATOS_INVALIDOS, 'Año de ingreso inválido');
        if (c === 'continuan' && q.minPend != null && !ent(q.minPend, 40)) falla(DATOS_INVALIDOS, 'Núcleos pendientes mínimos inválidos');
        if (c === 'continuan' && ((q.valorRel != null && !(Number(q.valorRel) > 0 && Number(q.valorRel) <= 3)) || (q.tarifaBase != null && typeof q.tarifaBase !== 'boolean'))) falla(DATOS_INVALIDOS, 'Valor del bloque inválido');
        if (c === 'nuevas' && !(ent(q.metas, 10000) && ent(q.nucleos, 40) && typeof q.nombre === 'string' && q.nombre.length <= 80)) falla(DATOS_INVALIDOS, 'Cohorte nueva inválida');
      }
    }
  }
  if (s.equivalencias != null) {
    const Q = s.equivalencias;
    if (typeof Q !== 'object' || Array.isArray(Q) || Object.keys(Q).length > 200 || !Object.entries(Q).every(([a, b]) => a.length <= 150 && typeof b === 'string' && b.length <= 150 && b.trim())) falla(DATOS_INVALIDOS, 'Equivalencias de núcleos inválidas');
  }
  if (s.sinGrupo != null && !(Array.isArray(s.sinGrupo) && s.sinGrupo.length <= 50 && s.sinGrupo.every(x => typeof x === 'string' && x.length <= 150))) falla(DATOS_INVALIDOS, 'Núcleos sin grupo inválidos');
  if (s.gruposCompartidos != null && !(Array.isArray(s.gruposCompartidos) && s.gruposCompartidos.length <= 30 && s.gruposCompartidos.every(g => g && typeof g.nombre === 'string' && g.nombre.trim() && g.nombre.length <= 150 && Array.isArray(g.nucleos) && g.nucleos.length >= 2 && g.nucleos.length <= 20 && g.nucleos.every(x => typeof x === 'string' && x.length <= 150)))) falla(DATOS_INVALIDOS, 'Grupos compartidos inválidos');
  if (s.nocturnaBarranquillaPropia != null && typeof s.nocturnaBarranquillaPropia !== 'boolean') falla(DATOS_INVALIDOS, 'Valor inválido en nocturna de Barranquilla');
  if (s.hibridasJuntas != null && typeof s.hibridasJuntas !== 'boolean') falla(DATOS_INVALIDOS, 'Valor inválido en híbridas juntas');
  if (s.mellizos != null && ![true, false, 'abiertos'].includes(s.mellizos)) falla(DATOS_INVALIDOS, 'Valor inválido en mellizos');
  if (s.metasPrograma != null) {
    const M = s.metasPrograma;
    if (typeof M !== 'object' || Array.isArray(M)) falla(DATOS_INVALIDOS, 'Metas por programa inválidas');
    for (const [u, L] of Object.entries(M)) {
      if (!['Sabaneta', 'Barranquilla'].includes(u)) falla(DATOS_INVALIDOS, `Unidad desconocida en metas por programa: ${u}`);
      if (L != null && !(Array.isArray(L) && L.length <= 60 && L.every(q => q && typeof q.programa === 'string' && q.programa.trim() && q.programa.length <= 120 && (Array.isArray(q.metas)
        ? q.metas.length === 5 && q.metas.every(x => typeof x === 'number' && x >= 0 && x <= 10000)
        : typeof q.meta === 'number' && q.meta >= 0 && q.meta <= 10000 && (q.intakes == null || (Array.isArray(q.intakes) && q.intakes.every(i => [1, 2, 3, 4, 5].includes(i)))))))) falla(DATOS_INVALIDOS, 'Metas por programa inválidas');
    }
  }
  if (s.calendario != null) {
    const C = s.calendario;
    if (typeof C !== 'object' || Array.isArray(C) || !Array.isArray(C.periodos) || C.periodos.length > 10) falla(DATOS_INVALIDOS, 'Calendario inválido');
    for (const k of Object.keys(C)) if (!['resolucion', 'periodos'].includes(k)) falla(DATOS_INVALIDOS, `Calendario: campo desconocido ${k}`);
    if (C.resolucion != null && !(typeof C.resolucion === 'string' && C.resolucion.length <= 120)) falla(DATOS_INVALIDOS, 'Calendario inválido');
    for (const q of C.periodos) if (!q || !/^\d{4}-\d$/.test(String(q.periodo)) || !FECHA.test(String(q.inicio)) || !FECHA.test(String(q.fin)) || q.fin < q.inicio) falla(DATOS_INVALIDOS, 'Fechas de periodo inválidas en el calendario');
  }
  if (s.regresoPorTiempo != null) {
    if (typeof s.regresoPorTiempo !== 'object' || Array.isArray(s.regresoPorTiempo)) falla(DATOS_INVALIDOS, 'Regreso por tiempo inválido');
    for (const [t, x] of Object.entries(s.regresoPorTiempo)) {
      if (!TRAMOS_FUERA.includes(t)) falla(DATOS_INVALIDOS, `Tramo desconocido: ${t}`);
      if (!tasa(x)) falla(DATOS_INVALIDOS, `Valor inválido en regreso por tiempo ${t}`);
    }
    if (Object.keys(s.regresoPorTiempo).length && !TRAMOS_FUERA.every(t => s.regresoPorTiempo[t] != null)) falla(DATOS_INVALIDOS, 'Falta el regreso de algún tramo');
  }
  if (s.valorFacturado != null) {
    if (typeof s.valorFacturado !== 'object' || Array.isArray(s.valorFacturado)) falla(DATOS_INVALIDOS, 'Valor facturado inválido');
    for (const [u, x] of Object.entries(s.valorFacturado)) {
      if (!['Sabaneta', 'Barranquilla'].includes(u)) falla(DATOS_INVALIDOS, `Unidad desconocida: ${u}`);
      if (x != null && !(typeof x === 'number' && x >= 100000 && x <= 100000000)) falla(DATOS_INVALIDOS, `Valor facturado inválido para ${u}`);
    }
  }
  if (s.preciosPrograma != null) {
    const T = s.preciosPrograma;
    if (typeof T !== 'object' || Array.isArray(T)) falla(DATOS_INVALIDOS, 'Precios por programa inválidos');
    for (const [u, M] of Object.entries(T)) {
      if (!['Sabaneta', 'Barranquilla'].includes(u) || typeof M !== 'object' || Array.isArray(M) || Object.keys(M).length > 400) falla(DATOS_INVALIDOS, `Precios por programa inválidos para ${u}`);
      for (const [k, x] of Object.entries(M)) if (!(/^[^|]{1,120}\|(PD|PN|HN|HV|V|BD|BN|TODAS)$/.test(k) && x && Number.isFinite(x.matriculas) && x.matriculas >= 0 && Number.isFinite(x.bruto) && x.bruto >= 0 && x.bruto <= 100000000 && Number.isFinite(x.descuento) && x.descuento >= 0 && x.descuento < 1))
        falla(DATOS_INVALIDOS, `Precio por programa inválido: ${String(k).slice(0, 60)}`);
    }
  }
  if (s.notasCredito != null) {
    if (typeof s.notasCredito !== 'object' || Array.isArray(s.notasCredito)) falla(DATOS_INVALIDOS, 'Notas crédito inválidas');
    for (const [u, x] of Object.entries(s.notasCredito)) if (!['Sabaneta', 'Barranquilla'].includes(u) || !(typeof x === 'number' && x >= 0 && x < 0.5)) falla(DATOS_INVALIDOS, `Notas crédito inválidas para ${u}`);
  }
  if (s.replicas != null && !(Number.isInteger(s.replicas) && s.replicas >= 1 && s.replicas <= 60)) falla(DATOS_INVALIDOS, 'Las réplicas van de 1 a 60');
  if (s.ventana != null && !(Number.isInteger(s.ventana) && s.ventana >= 1 && s.ventana <= 6)) falla(DATOS_INVALIDOS, 'La ventana va de 1 a 6 núcleos');
  if (s.metas != null) for (const u of Object.keys(s.metas)) {
    if (!['Sabaneta', 'Barranquilla'].includes(u) || !Array.isArray(s.metas[u]) || s.metas[u].length !== 5 || s.metas[u].some(x => !(typeof x === 'number' && x >= 0 && x < 10000))) falla(DATOS_INVALIDOS, `Metas inválidas para ${u}`);
  }
}

function validarAsignacion(a) {
  const n = x => typeof x === 'number' && x >= 0 && x <= 40;
  if (a.tradicional?.grupos_por_TC_anio != null && !n(a.tradicional.grupos_por_TC_anio)) falla(DATOS_INVALIDOS, 'Grupos por TC inválidos');
  for (const c of ['grupos_dia_por_TC_anio', 'nucleos_noche_por_TC_anio']) if (a.vertice?.[c] != null && !n(a.vertice[c])) falla(DATOS_INVALIDOS, `Valor inválido en ${c}`);
  for (const c of ['jornadas_dia', 'jornadas_noche_lider', 'comunes_con_mentores']) if (a.vertice?.[c] != null && !(Array.isArray(a.vertice[c]) && a.vertice[c].every(j => JORNADAS.includes(j)))) falla(DATOS_INVALIDOS, `Jornadas inválidas en ${c}`);
}

async function guardar(db, actor, tipo, contenido, nombre = null) {
  await db.tx(async t => {
    const antes = (await t.query('SELECT contenido FROM academica_entrada WHERE tipo = $1', [tipo])).rows[0];
    await t.query(`INSERT INTO academica_entrada (tipo, contenido, nombre, actualizado_por) VALUES ($1, $2, $3, $4)
      ON CONFLICT (tipo) DO UPDATE SET contenido = EXCLUDED.contenido, nombre = EXCLUDED.nombre, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`, [tipo, JSON.stringify(contenido), nombre, actor.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: tipo === 'planta' ? 'CARGAR_PLANTA_ACADEMICA' : 'EDITAR_SUPUESTOS_ACADEMICOS', entidad: 'academica_entrada', entidadId: tipo,
      antes: tipo === 'planta' ? null : antes ? json(antes.contenido) : null, despues: tipo === 'planta' ? { filas: contenido.length } : contenido, detalle: nombre });
  });
}

/** Guarda supuestos o parámetros de asignación (se mezclan sobre los de por defecto al calcular). */
export async function guardarEntrada(db, actor, tipo, contenido) {
  exigir(actor, M, 'editar');
  if (!['supuestos', 'asignacion'].includes(tipo)) falla(NO_ENCONTRADO, 'Entrada desconocida');
  if (!contenido || typeof contenido !== 'object' || Array.isArray(contenido)) falla(DATOS_INVALIDOS, 'Contenido inválido');
  (tipo === 'supuestos' ? validarSupuestos : validarAsignacion)(contenido);
  if (tipo === 'supuestos') contenido = { ...contenido, fuenteTasas: FUENTE_TASAS };  /* lo que se guarda se editó sobre las tasas vigentes */
  await guardar(db, actor, tipo, contenido);
  if (tipo === 'supuestos') await alPresupuesto(db, actor);
}

/* El ingreso de Planeación académica es el del presupuesto: los borradores del año se ponen al día */
async function alPresupuesto(db, actor) {
  const { sincronizarIngresoAcademico } = await import('../presupuesto/servicio.js');
  const b = (await db.query('SELECT resumen FROM academica_base ORDER BY id DESC LIMIT 1')).rows[0];
  const p = b && json(b.resumen)?.periodoActual;
  if (p) await sincronizarIngresoAcademico(db, actor.id, Number(String(p).slice(0, 4)) + 1);
}

const cache = new Map();
/** Calcula (o toma de la memoria) el resultado de una base con las entradas dadas. */
function calcular(baseId, base, entradas, pres = null) {
  const clave = baseId + '|' + JSON.stringify(entradas) + '|' + JSON.stringify(pres);
  if (!cache.has(clave)) {
    if (cache.size > 6) cache.clear();
    const s = supuestosEfectivos(entradas.supuestos);
    if (pres) {
      Object.assign(s, { price: pres.price, ipc: pres.ipc, tope: { ...s.tope, ...pres.tope }, metasPrograma: pres.metasPrograma });
      s.posgrado = { ...SUPUESTOS_POSGRADO, ...(s.posgrado || {}) };
      s.posgrado.nuevas = metasPosgradoDe(s.posgrado.nuevas || SUPUESTOS_POSGRADO.nuevas, pres.metasPosgrado, pres.metasPosgradoProg);
      s.posgrado.porPrograma = pres.metasPosgradoProg;
    }
    /* regreso escalonado: si no se ha escrito, se usa el medido en la historia (si la base lo trae) */
    if (!(s.regresoPorTiempo && Object.keys(s.regresoPorTiempo).length)) s.regresoPorTiempo = supuestosMedidos(base.tasas, s)?.regresoPorTiempo || null;
    const r = planeacionAcademica(base, { supuestos: s, asignacion: entradas.asignacion, planta: entradas.planta, price: s.price, ipc: s.ipc });
    const P = r.proyeccion;
    const porTipo = {};
    for (const x of r.asignacion.detalle) {
      const k = `${x.modelo}|${x.sede}|${x.jornada}|${x.tipo}`;
      const o = (porTipo[k] ||= { modelo: x.modelo, sede: x.sede, jornada: x.jornada, tipo: x.tipo, grupos: 0, planta: 0, catedraGrupos: 0, catedra: 0, mentores: 0, lideradosTC: 0, costoGrupo: x.costoGrupo });
      o.estudiantes = (o.estudiantes || 0) + x.estudiantes; o.mentor = x.mentor; o.grupos += x.grupos; o.planta += x.planta; o.catedraGrupos += x.catedraGrupos; o.catedra += x.catedra; o.mentores += x.mentores; o.lideradosTC += x.liderTC ? 1 : 0;
    }
    cache.set(clave, {
      anioObjetivo: P.anioObjetivo, periodos: P.periodos, rango: P.rango, replicas: s.replicas,
      porPeriodo: resumenPorPeriodo(P), estados: P.estados, programacion: P.programacion, alternas: P.alternas,
      asignacion: { resumen: r.asignacion.resumen, porTipo: Object.values(porTipo), fte: r.asignacion.fte, mentorEst: r.asignacion.mentorEst },
      flujos: P.flujos, ingreso: r.ingreso, posgrado: r.posgrado, price: s.price, ipc: s.ipc,
      costos: explicarCostos(s.ipc, { ...PARAMETROS_ASIGNACION, ...entradas.asignacion, vertice: { ...PARAMETROS_ASIGNACION.vertice, ...entradas.asignacion.vertice } }),
      parametrosAsignacion: { ...PARAMETROS_ASIGNACION, ...entradas.asignacion, tradicional: { ...PARAMETROS_ASIGNACION.tradicional, ...entradas.asignacion.tradicional }, vertice: { ...PARAMETROS_ASIGNACION.vertice, ...entradas.asignacion.vertice } }
    });
  }
  return cache.get(clave);
}

/**
 * Lo que la planeación académica no recalcula del costo de prestación, tomado del presupuesto (escenario Moderado)
 * del año objetivo: planta (nómina de prestación), cátedra no programada y otros costos, en totales por unidad.
 * Versión: la aprobada del ejercicio; si no hay, la de número más alto. Solo con el detalle sensible.
 */
export async function prestacionPresupuesto(db, anio) {
  const v = (await db.query(`SELECT id, numero, nombre, estado, datos_base_id, supuestos FROM version WHERE ejercicio = $1 ORDER BY (estado = 'APROBADA') DESC, numero DESC LIMIT 1`, [anio])).rows[0];
  if (!v) return null;
  const { datos, modelo } = await modeloDe(db, { ...v, supuestos: json(v.supuestos) });
  const x = modelo.escenario('Moderado'), g26 = modelo.pyg2026();
  const unidades = {};
  for (const [nombre, u] of [['Sabaneta', 0], ['Barranquilla', 6]]) {
    const r = x.presupuesto.units[u], c = cpsPorPeriodo(datos, g26, x, u);
    unidades[nombre] = {
      planta: c.grupos.planta[1], catedraNoProgramada: r.C - r.Cprog, catedraPresupuesto: c.grupos.catedra[1], mentoresPresupuesto: r.Cment,
      otros: c.filas.filter(f => f.grupo === 'otros').map(f => ({ nombre: f.nombre, valor: f.valores[1] })), cpsPresupuesto: c.total[1]
    };
  }
  return { version: { id: Number(v.id), numero: v.numero, nombre: v.nombre, estado: v.estado }, escenario: 'Moderado', unidades };
}

/** Todo lo de la pantalla: bases cargadas, entradas y el resultado de la base elegida (o la última). */
export async function estado(db, actor, { baseId = null, conPrestacion = true, versionPresupuesto = null } = {}) {
  exigir(actor, M, 'ver');
  const bases = (await db.query(`SELECT b.id, b.nombre, b.resumen, b.cargado_en, u.nombre AS por FROM academica_base b JOIN usuario u ON u.id = b.cargado_por ORDER BY b.id DESC`)).rows
    .map(b => ({ id: Number(b.id), nombre: b.nombre, resumen: json(b.resumen), cargadoEn: b.cargado_en, cargadoPor: b.por }));
  const ent = {};
  for (const r of (await db.query(`SELECT e.tipo, e.contenido, e.nombre, e.actualizado_en, u.nombre AS por FROM academica_entrada e JOIN usuario u ON u.id = e.actualizado_por`)).rows)
    ent[r.tipo] = { contenido: json(r.contenido), nombre: r.nombre, actualizadoEn: r.actualizado_en, actualizadoPor: r.por };
  const entradas = { supuestos: alDiaTasas(ent.supuestos?.contenido || {}), asignacion: ent.asignacion?.contenido || {}, planta: ent.planta?.contenido || [] };
  const out = { bases, entradas, cargas: Object.fromEntries(Object.entries(ent).map(([k, v]) => [k, { nombre: v.nombre, actualizadoEn: v.actualizadoEn, actualizadoPor: v.actualizadoPor }])),
    porDefecto: { supuestos: SUPUESTOS_POR_DEFECTO, asignacion: PARAMETROS_ASIGNACION }, base: null, resultado: null,
    metasComerciales: tablaMetas(supuestosEfectivos(entradas.supuestos)) };
  out.delPresupuesto = await supuestosDelPresupuesto(db, bases[0]?.resumen?.periodoActual ? Number(bases[0].resumen.periodoActual.slice(0, 4)) + 1 : new Date().getFullYear() + 1);
  const id = baseId ?? bases[0]?.id;
  if (id == null) return out;
  const b = (await db.query('SELECT id, contenido FROM academica_base WHERE id = $1', [id])).rows[0];
  if (!b) falla(NO_ENCONTRADO, 'No existe esa base académica');
  const base = json(b.contenido);
  out.base = { id: Number(b.id), periodoActual: base.periodoActual, tasas: base.tasas, precios: base.precios, resumen: bases.find(x => x.id === Number(b.id))?.resumen };
  /* supuestos que resultan de las tasas medidas (para el botón «Usar las tasas medidas»; no se aplican solos) */
  out.medidos = supuestosMedidos(base.tasas, supuestosEfectivos(entradas.supuestos));
  if (Number(base.periodoActual.slice(0, 4)) + 1 !== out.delPresupuesto.anio || versionPresupuesto) out.delPresupuesto = await supuestosDelPresupuesto(db, Number(base.periodoActual.slice(0, 4)) + 1, versionPresupuesto);
  out.resultado = calcular(Number(b.id), base, entradas, out.delPresupuesto);
  if (conPrestacion && veDetalleSensible(actor, M)) out.prestacion = await prestacionPresupuesto(db, out.resultado.anioObjetivo).catch(() => null);
  return out;
}
