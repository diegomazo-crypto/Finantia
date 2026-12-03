/**
 * Evaluación del presupuesto que propone el equipo financiero frente al modelo.
 *
 * Es un análisis de un solo ejercicio (2027): por decisión de la Rectoría no se repite en los
 * siguientes. Se guarda en la base (no en el repositorio) porque trae observaciones de
 * gobierno y salarios de cargos de dirección; por eso la ven y la cargan solo quienes tienen
 * el detalle sensible del módulo Presupuesto.
 *
 * Lo que se guarda son las cifras del equipo y las lecturas del análisis. La columna del
 * modelo la calcula la pantalla con la versión que se está viendo, salvo en las partidas por
 * proceso, que el modelo no tiene a ese nivel y vienen con su valor del momento del análisis.
 */
import { exigir, veDetalleSensible } from '../admin/permisos.js';
import { registrar } from '../admin/bitacora.js';
import { falla, DATOS_INVALIDOS, NO_AUTORIZADO, NO_ENCONTRADO } from '../errores.js';
import { obtenerVersion, modeloDe } from './servicio.js';
import { valorPartida, cifrasLectura } from '../../motor/partidas.js';
import { ESCS } from '../../motor/index.js';

const M = 'PRESUPUESTO';
export const EJERCICIOS = [2027];
export const RUBROS = ['NET', 'CD', 'PRESTACION', 'ADM_ACADEMICA', 'UNIDADES', 'MD', 'VENTAS', 'MB', 'GO', 'TECNOLOGIA', 'CORPORATIVO', 'ADMINISTRATIVOS', 'DIRECCION', 'RO', 'OTROS_INGRESOS', 'BANCARIOS', 'DA', 'OTROS_GASTOS', 'RN'];
export const UNIDADES = ['PRE', 'POS', 'MAE', 'PLUS', 'EXT', 'URE', 'BAQ'];

const texto = (v, max, campo) => {
  if (v == null || v === '') return '';
  if (typeof v !== 'string') falla(DATOS_INVALIDOS, `${campo}: debe ser texto`);
  if (v.length > max) falla(DATOS_INVALIDOS, `${campo}: máximo ${max} caracteres`);
  return v.trim();
};
const cifra = (v, campo) => { if (typeof v !== 'number' || !Number.isFinite(v)) falla(DATOS_INVALIDOS, `${campo}: debe ser un número (pesos)`); return v; };
const lista = (v, max, campo) => { if (v == null) return []; if (!Array.isArray(v)) falla(DATOS_INVALIDOS, `${campo}: debe ser una lista`); if (v.length > max) falla(DATOS_INVALIDOS, `${campo}: máximo ${max} elementos`); return v; };

/** Valida y normaliza el contenido de la evaluación (cifras en pesos). */
export function validarEvaluacion(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) falla(DATOS_INVALIDOS, 'La evaluación debe ser un objeto JSON');
  const rubros = lista(c.rubros, RUBROS.length, 'rubros').map((r, i) => {
    if (!RUBROS.includes(r?.clave)) falla(DATOS_INVALIDOS, `rubros[${i}]: clave desconocida (${r?.clave}). Use: ${RUBROS.join(', ')}`);
    return { clave: r.clave, equipo: cifra(r.equipo, `rubros[${i}].equipo`), lectura: texto(r.lectura, 4000, `rubros[${i}].lectura`) };
  });
  if (new Set(rubros.map(r => r.clave)).size !== rubros.length) falla(DATOS_INVALIDOS, 'rubros: hay claves repetidas');
  const unidades = lista(c.unidades, UNIDADES.length, 'unidades').map((u, i) => {
    if (!UNIDADES.includes(u?.unidad)) falla(DATOS_INVALIDOS, `unidades[${i}]: unidad desconocida (${u?.unidad}). Use: ${UNIDADES.join(', ')}`);
    return { unidad: u.unidad, equipo: cifra(u.equipo, `unidades[${i}].equipo`), lectura: texto(u.lectura, 4000, `unidades[${i}].lectura`) };
  });
  if (new Set(unidades.map(u => u.unidad)).size !== unidades.length) falla(DATOS_INVALIDOS, 'unidades: hay unidades repetidas');
  const partidas = lista(c.partidas, 300, 'partidas').map((p, i) => ({
    codigo: texto(p?.codigo, 20, `partidas[${i}].codigo`), rubro: texto(p?.rubro, 200, `partidas[${i}].rubro`),
    equipo: cifra(p?.equipo, `partidas[${i}].equipo`), modelo: cifra(p?.modelo, `partidas[${i}].modelo`), explicacion: texto(p?.explicacion, 4000, `partidas[${i}].explicacion`)
  }));
  const observaciones = lista(c.observaciones, 30, 'observaciones').map((o, i) => ({ titulo: texto(o?.titulo, 300, `observaciones[${i}].titulo`), texto: texto(o?.texto, 6000, `observaciones[${i}].texto`) }));
  const conclusiones = lista(c.conclusiones, 30, 'conclusiones').map((t, i) => texto(t, 6000, `conclusiones[${i}]`));
  if (!rubros.length && !unidades.length) falla(DATOS_INVALIDOS, 'La evaluación no trae cifras del equipo (rubros o unidades)');
  const out = { referencia: texto(c.referencia, 1000, 'referencia'), rubros, unidades, partidas, observaciones, conclusiones };
  const l = lecturaDe(c.lecturaDe);
  if (l) out.lecturaDe = l;
  return out;
}

/* Con qué versión, escenario y cifras se escribió la lectura (la guarda «Actualizar lectura»; se conserva al subir el Excel) */
function lecturaDe(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const nums = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => k.length <= 20 && (v === null || Number.isFinite(v))).slice(0, 400));
  return {
    versionId: Number.isInteger(x.versionId) ? x.versionId : null, version: Number.isInteger(x.version) ? x.version : null,
    escenario: ESCS.includes(x.escenario) ? x.escenario : null, fecha: typeof x.fecha === 'string' ? x.fecha.slice(0, 40) : null,
    por: typeof x.por === 'string' ? x.por.slice(0, 120) : null,
    cifras: { equipo: nums(x.cifras?.equipo), modelo: nums(x.cifras?.modelo) }
  };
}

function exigirSensible(actor, accion) {
  exigir(actor, M, accion);
  if (!veDetalleSensible(actor, M)) falla(NO_AUTORIZADO, 'Sin permiso para ver la evaluación del equipo (requiere el detalle sensible del módulo Presupuesto)');
}
function exigirEjercicio(anio) {
  if (!EJERCICIOS.includes(anio)) falla(NO_ENCONTRADO, `La evaluación del equipo solo existe para el ejercicio ${EJERCICIOS.join(', ')}`);
}

export async function obtenerEvaluacion(db, actor, anio) {
  exigirSensible(actor, 'ver');
  exigirEjercicio(anio);
  const r = (await db.query(`SELECT e.contenido, e.cargado_en, u.nombre AS cargado_por FROM evaluacion_equipo e JOIN usuario u ON u.id = e.cargado_por WHERE e.ejercicio = $1`, [anio])).rows[0];
  if (!r) return null;
  return { ...(typeof r.contenido === 'string' ? JSON.parse(r.contenido) : r.contenido), cargadoEn: r.cargado_en, cargadoPor: r.cargado_por };
}

export async function cargarEvaluacion(db, actor, anio, contenido) {
  exigirSensible(actor, 'editar');
  exigirEjercicio(anio);
  const c = validarEvaluacion(contenido);
  return db.tx(async t => {
    if (!(await t.query('SELECT 1 FROM ejercicio WHERE anio = $1', [anio])).rows.length) falla(NO_ENCONTRADO, `No existe el ejercicio ${anio}`);
    const antes = (await t.query('SELECT 1 FROM evaluacion_equipo WHERE ejercicio = $1', [anio])).rows.length > 0;
    await t.query(`INSERT INTO evaluacion_equipo (ejercicio, contenido, cargado_por) VALUES ($1, $2, $3)
      ON CONFLICT (ejercicio) DO UPDATE SET contenido = EXCLUDED.contenido, cargado_por = EXCLUDED.cargado_por, cargado_en = now()`, [anio, JSON.stringify(c), actor.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'CARGAR_EVALUACION', entidad: 'evaluacion', entidadId: anio,
      despues: { reemplaza: antes, rubros: c.rubros.length, unidades: c.unidades.length, partidas: c.partidas.length } });
    return { ok: true };
  });
}

/* =========================================================
   Carga desde el Excel del equipo (el libro que envía el equipo financiero, p. ej. «PRESUPUESTO 2027 ENVIADO V2.xlsx»)
   ========================================================= */
export const TAMANO_EXCEL = 30 * 1024 * 1024;
const norm = x => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/* Hoja Escenarios: fila «Inductor» (columna A) + concepto (columna B) → rubro. Ingresos y otros ingresos vienen con signo negativo. */
const INDUCTORES = {
  'ingresos': ['NET', -1], 'costos de prestacion del servicio': ['PRESTACION', 1], 'ventas': ['VENTAS', 1],
  'administracion academica': ['ADM_ACADEMICA', 1], 'unidades de negocio': ['UNIDADES', 1], 'tecnologia': ['TECNOLOGIA', 1],
  'corporativo': ['CORPORATIVO', 1], 'administrativos': ['ADMINISTRATIVOS', 1], 'direccion institucional': ['DIRECCION', 1],
  'otros ingresos': ['OTROS_INGRESOS', -1], 'gastos bancarios': ['BANCARIOS', 1], 'depreciacion y amortizacion': ['DA', 1], 'otros gastos': ['OTROS_GASTOS', 1]
};
/* Hoja Ingresos: filas por línea; Sabaneta va a su unidad y Barranquilla se suma en BAQ. Otros académicos, ESIC y pecuniarios de Sabaneta van con pregrado. */
const LINEAS = { 'pregrado': 'PRE', 'especializaciones': 'POS', 'maestrias': 'MAE', 'plus': 'PLUS', 'extension': 'EXT', 'ure': 'URE', 'otros academicos': 'PRE', 'esic': 'PRE', 'pecuniarios': 'PRE' };

/**
 * Extrae las cifras del equipo del libro: rubros de la hoja Escenarios (columna «Presupuesto 2027 … ajustados»),
 * ingresos netos por unidad de la hoja Ingresos (bloque 2027, columnas Sabaneta y Barranquilla) y el valor de cada
 * partida por proceso (códigos CP…). Las lecturas, la columna Modelo de las partidas, las observaciones y las conclusiones
 * se conservan de la evaluación anterior: son el análisis, no cifras del equipo.
 * @returns {{ contenido: object, avisos: string[] }}
 */
export function evaluacionDesdeFilas({ escenarios, ingresos = null, nombre = '', anio = 2027 }, anterior = null) {
  const avisos = [];
  /* Columna: la de «… ajustados» del año; si no está, la última que diga «presupuesto <año>» */
  const cab = escenarios.slice(0, 15).map((f, i) => ({ i, f: f.map(norm) }));
  let col = -1, filaCab = -1;
  for (const { i, f } of cab) {
    const k = f.findIndex(x => x.includes(`presupuesto ${anio}`) && x.includes('ajustad'));
    if (k >= 0) { col = k; filaCab = i; break; }
  }
  if (col < 0) for (const { i, f } of cab) { const ks = f.map((x, k) => (x.includes(`presupuesto ${anio}`) ? k : -1)).filter(k => k >= 0); if (ks.length) { col = ks.at(-1); filaCab = i; break; } }
  if (col < 0) falla(DATOS_INVALIDOS, `La hoja Escenarios no tiene una columna «Presupuesto ${anio}» (se busca la de costos y gastos ajustados)`);
  const tituloCol = String(escenarios[filaCab][col]).trim();
  const rub = {}, part = {};
  let rnArchivo = null, signo = 1;
  for (const f of escenarios.slice(filaCab + 1)) {
    const a = norm(f[0]), b = norm(f[1]), v = num(f[col]);
    /* Las partidas toman el signo de su inductor (las de ingresos vienen negativas en el archivo) */
    if (a === 'inductor') { signo = INDUCTORES[b]?.[1] ?? 1; if (INDUCTORES[b]) { const [k, s] = INDUCTORES[b]; if (v != null && rub[k] == null) rub[k] = s * v; } }
    else if (/^cp\d+$/.test(a) && v != null && part[a.toUpperCase()] == null) part[a.toUpperCase()] = { rubro: String(f[1]).trim(), equipo: signo * v };
    else if (!a && b === 'resultado neto' && v != null) rnArchivo = -v;
  }
  const faltan = Object.values(INDUCTORES).map(x => x[0]).filter(k => rub[k] == null);
  if (rub.NET == null) falla(DATOS_INVALIDOS, 'La hoja Escenarios no trae la fila «Inductor · Ingresos» en esa columna');
  if (faltan.length) { avisos.push(`Sin valor en el archivo (se toman como 0): ${faltan.join(', ')}`); for (const k of faltan) rub[k] = 0; }
  /* Estructura vigente del EERR: costos directos sin ventas, margen directo, ventas, margen bruto */
  rub.CD = rub.PRESTACION + rub.ADM_ACADEMICA + rub.UNIDADES;
  rub.MD = rub.NET - rub.CD; rub.MB = rub.MD - rub.VENTAS;
  rub.GO = rub.TECNOLOGIA + rub.CORPORATIVO + rub.ADMINISTRATIVOS + rub.DIRECCION;
  rub.RO = rub.MB - rub.GO;
  rub.RN = rub.RO + rub.OTROS_INGRESOS - rub.BANCARIOS - rub.DA - rub.OTROS_GASTOS;
  if (rnArchivo != null && Math.abs(rnArchivo - rub.RN) > 1000) avisos.push(`El resultado neto calculado (${Math.round(rub.RN)}) no cuadra con la fila «Resultado Neto» del archivo (${Math.round(rnArchivo)})`);

  /* Unidades: hoja Ingresos, bloque del año */
  let unidades = null;
  if (ingresos) {
    const iAnio = ingresos.findIndex(f => f.some(x => norm(x).startsWith(String(anio))));
    const c0 = iAnio >= 0 ? ingresos[iAnio].findIndex(x => norm(x).startsWith(String(anio))) : -1;
    const iSede = ingresos.findIndex((f, i) => i > iAnio && f.some((x, k) => k >= c0 && norm(x) === 'sabaneta'));
    if (c0 >= 0 && iSede >= 0) {
      const sedes = ingresos[iSede].map(norm), cS = sedes.findIndex((x, k) => k >= c0 && x === 'sabaneta'), cB = sedes.findIndex((x, k) => k >= c0 && x === 'barranquilla');
      const u = {}; let baq = 0;
      for (const f of ingresos.slice(iSede + 1)) {
        const k = LINEAS[norm(f[0])]; if (!k) continue;
        u[k] = (u[k] || 0) + (num(f[cS]) || 0); baq += cB >= 0 ? num(f[cB]) || 0 : 0;
      }
      u.BAQ = baq;
      unidades = UNIDADES.filter(k => u[k] != null).map(k => ({ unidad: k, equipo: u[k] }));
      const tot = unidades.reduce((s, x) => s + x.equipo, 0);
      if (Math.abs(tot - rub.NET) > 1000) avisos.push(`Los ingresos por unidad (${Math.round(tot)}) no suman el ingreso de la hoja Escenarios (${Math.round(rub.NET)})`);
    } else avisos.push(`La hoja Ingresos no tiene el bloque ${anio} con columnas Sabaneta y Barranquilla: se conservan los ingresos por unidad de la evaluación anterior`);
  } else avisos.push('El libro no tiene la hoja Ingresos: se conservan los ingresos por unidad de la evaluación anterior');

  const lect = (lista, clave, k) => (lista || []).find(x => x[clave] === k)?.lectura || '';
  const rubros = RUBROS.filter(k => rub[k] != null).map(k => ({ clave: k, equipo: rub[k], lectura: k === 'CD' ? '' : lect(anterior?.rubros, 'clave', k) }));
  unidades = (unidades || (anterior?.unidades || []).map(x => ({ unidad: x.unidad, equipo: x.equipo })))
    .map(x => ({ ...x, lectura: lect(anterior?.unidades, 'unidad', x.unidad) }));
  /* Partidas: las mismas del análisis, con la cifra nueva del equipo */
  const partidas = (anterior?.partidas || []).map(p => (part[p.codigo] ? { ...p, equipo: part[p.codigo].equipo } : p));
  const sinCifra = (anterior?.partidas || []).filter(p => !part[p.codigo]).map(p => p.codigo);
  if (sinCifra.length) avisos.push(`Partidas sin cifra en el archivo (quedan como estaban): ${sinCifra.join(', ')}`);
  const referencia = `Equipo: «${nombre || 'archivo del equipo'}», hoja Escenarios, columna «${tituloCol}»${unidades.length && ingresos ? '; ingresos por unidad de la hoja Ingresos' : ''}.`
    + (anterior ? ' Las lecturas, las partidas por proceso (columna Modelo), las observaciones y las conclusiones son del análisis anterior.' : '');
  return { contenido: { referencia, rubros, unidades, partidas, observaciones: anterior?.observaciones || [], conclusiones: anterior?.conclusiones || [], ...(anterior?.lecturaDe ? { lecturaDe: anterior.lecturaDe } : {}) }, avisos };
}

/** Carga la evaluación desde el Excel del equipo (o, si el archivo es .json, desde el JSON de siempre). */
export async function cargarEvaluacionArchivo(db, actor, anio, { nombre, contenido }, { leerHojas }) {
  exigirSensible(actor, 'editar');
  exigirEjercicio(anio);
  if (!contenido?.length) falla(DATOS_INVALIDOS, 'El archivo está vacío');
  if (/\.json$/i.test(nombre || '')) {
    let c; try { c = JSON.parse(new TextDecoder().decode(contenido)); } catch { falla(DATOS_INVALIDOS, 'El archivo no es un JSON válido'); }
    await cargarEvaluacion(db, actor, anio, c);
    return { ok: true, avisos: [] };
  }
  if (!/\.xlsx$/i.test(nombre || '')) falla(DATOS_INVALIDOS, 'Suba el presupuesto del equipo como Excel (.xlsx), con las hojas Escenarios e Ingresos');
  const { escenarios, ingresos } = await leerHojas(contenido);
  if (!escenarios) falla(DATOS_INVALIDOS, 'El libro no tiene la hoja «Escenarios»');
  const anterior = await leerAnterior(db, anio);
  const { contenido: c, avisos } = evaluacionDesdeFilas({ escenarios, ingresos, nombre, anio }, anterior);
  await cargarEvaluacion(db, actor, anio, c);
  return { ok: true, avisos };
}

async function leerAnterior(db, anio) {
  const r = (await db.query('SELECT contenido FROM evaluacion_equipo WHERE ejercicio = $1', [anio])).rows[0];
  return r ? (typeof r.contenido === 'string' ? JSON.parse(r.contenido) : r.contenido) : null;
}

/* =========================================================
   «Actualizar lectura»: datos para redactar y guardado de los textos
   ========================================================= */

/** Evaluación, versión y cifras (equipo y modelo en esa versión y escenario) con las que se redacta la lectura. */
export async function datosLectura(db, actor, anio, { versionId, escenario }) {
  exigirSensible(actor, 'editar');
  exigirEjercicio(anio);
  if (!ESCS.includes(escenario)) falla(DATOS_INVALIDOS, `Escenario desconocido: ${escenario}`);
  const ev = await leerAnterior(db, anio);
  if (!ev) falla(NO_ENCONTRADO, 'Primero cargue la evaluación del equipo');
  const v = await obtenerVersion(db, actor, versionId);
  if (Number(v.ejercicio) !== anio) falla(DATOS_INVALIDOS, `La versión es del ejercicio ${v.ejercicio}`);
  const R = v.resultados?.[escenario];
  if (!R) falla(NO_ENCONTRADO, 'La versión no tiene resultados calculados');
  let moP = p => p.modelo;
  try {
    const { datos, modelo } = await modeloDe(db, v);
    const uln = modelo.escenario(escenario).pyg.units.map(u => u.ln);
    moP = p => valorPartida(p.codigo, p.rubro, datos.L, datos.LN || [], uln) ?? p.modelo;
  } catch { /* sin líneas del modelo: la cifra del análisis */ }
  const netU = UNIDADES.map((_, i) => R.eerrUnidades?.[i]?.NET);
  return { ev, v, R, netU, modeloPartida: moP, cifras: cifrasLectura(ev, R.eerr, netU, moP) };
}

/**
 * Guarda los textos redactados sobre la evaluación vigente (las cifras del equipo no se tocan).
 * Solo reemplaza los textos que vienen; los demás quedan como estaban.
 */
export async function guardarLectura(db, actor, anio, textos, meta) {
  exigirSensible(actor, 'editar');
  exigirEjercicio(anio);
  return db.tx(async t => {
    const r = (await t.query('SELECT contenido FROM evaluacion_equipo WHERE ejercicio = $1 FOR UPDATE', [anio])).rows[0];
    if (!r) falla(NO_ENCONTRADO, 'Primero cargue la evaluación del equipo');
    const ev = typeof r.contenido === 'string' ? JSON.parse(r.contenido) : r.contenido;
    const porClave = (lista, k, campo) => Object.fromEntries((lista || []).filter(x => typeof x?.[campo] === 'string' && x[campo].trim()).map(x => [x[k], x[campo].trim()]));
    const tr = porClave(textos.rubros, 'clave', 'lectura'), tu = porClave(textos.unidades, 'unidad', 'lectura'), tp = porClave(textos.partidas, 'codigo', 'explicacion');
    const nuevo = {
      ...ev,
      /* la nota sobre de dónde salen las lecturas la reemplaza la marca lecturaDe */
      referencia: String(ev.referencia || '').split(/\s(?:Lecturas escritas|Las lecturas, )/)[0],
      rubros: ev.rubros.map(x => ({ ...x, lectura: tr[x.clave] ?? x.lectura })),
      unidades: ev.unidades.map(x => ({ ...x, lectura: tu[x.unidad] ?? x.lectura })),
      partidas: ev.partidas.map(x => ({ ...x, explicacion: tp[x.codigo] ?? x.explicacion, ...(meta.partidasModelo?.[x.codigo] != null ? { modelo: meta.partidasModelo[x.codigo] } : {}) })),
      observaciones: Array.isArray(textos.observaciones) && textos.observaciones.length ? textos.observaciones : ev.observaciones,
      conclusiones: Array.isArray(textos.conclusiones) && textos.conclusiones.length ? textos.conclusiones : ev.conclusiones,
      lecturaDe: meta.lecturaDe
    };
    const c = validarEvaluacion(nuevo);
    await t.query('UPDATE evaluacion_equipo SET contenido = $2 WHERE ejercicio = $1', [anio, JSON.stringify(c)]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'REDACTAR_LECTURA', entidad: 'evaluacion', entidadId: anio,
      despues: { version: meta.lecturaDe.version, escenario: meta.lecturaDe.escenario, rubros: Object.keys(tr).length, unidades: Object.keys(tu).length, partidas: Object.keys(tp).length, observaciones: c.observaciones.length, conclusiones: c.conclusiones.length }, detalle: meta.modelo || null });
    return c;
  });
}
