/**
 * Módulo Presupuesto: ejercicios, versiones y su ciclo de aprobación.
 *
 *   BORRADOR ──enviar──▶ EN_REVISION ──aprobar (N veces)──▶ APROBADA ──(otra aprobada)──▶ REEMPLAZADA
 *       ▲                     │
 *       └──────devolver───────┘
 *
 * Los supuestos solo se editan en BORRADOR, por quien tenga Administración. Aprueba quien
 * tenga el rol Aprobación; cuántas aprobaciones y en qué orden lo define el módulo de
 * Administración. Quien envió la versión no puede aprobarla. Cada paso queda en la bitácora.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { crearModelo, DEFAULTS, ESCS, FIXED, lineasMensuales } from '../../motor/index.js';
import { resumenVigente, COMPONENTES_INGRESO, FAMILIA_AJUSTE, parteEspecializacion, parteCuentas, esMaestria, descuentoMaestria26, otrosNoAcademicos, otrosFoto, difCambioOI } from '../../motor/presupuesto.js';
import { tercerosDelAnio, repartirTerceros } from '../ejecucion/servicio.js';
import { exigir, veDetalleSensible } from '../admin/permisos.js';
import { registrar } from '../admin/bitacora.js';
import { falla, DATOS_INVALIDOS, NO_ENCONTRADO, ESTADO_INVALIDO, NO_AUTORIZADO } from '../errores.js';

const M = 'PRESUPUESTO';
export const MOTOR_VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url))).version;
const clone = o => JSON.parse(JSON.stringify(o));

/* ---------- datos base ---------- */

/** Revisa que la base tenga la forma que espera el motor. */
export function validarDatosBase(d) {
  const err = m => falla(DATOS_INVALIDOS, 'Datos base inválidos: ' + m);
  if (!d || typeof d !== 'object') err('no es un objeto');
  if (!Array.isArray(d.units) || d.units.length !== 7) err('se esperan 7 unidades');
  for (const k of ['IB', 'DS', 'OI', 'N', 'NS', 'C', 'F', 'V', 'VN', 'VI', 'DA', 'FX', 'X'])
    if (!Array.isArray(d.H?.[k]) || d.H[k].length !== 7 || d.H[k].some(v => !Number.isFinite(v))) err(`H.${k} debe tener 7 cifras`);
  if (!Array.isArray(d.L) || !d.L.length) err('faltan las líneas (L)');
  if (!Array.isArray(d.LP) || d.LP.length !== d.L.length) err('LP debe tener una fila por línea');
  if (!Array.isArray(d.LN) || d.LN.length !== d.L.length) err('LN debe tener un nombre por línea');
  d.L.forEach((l, i) => { if (!Array.isArray(l[3]) || l[3].length !== 7) err(`línea ${i} sin 7 unidades`); });
  for (const u of [...d.units, 'NOM', 'COS']) {
    const s = d.seas?.[u];
    if (!Array.isArray(s) || s.length !== 12) err(`estacionalidad ${u} debe tener 12 meses`);
    if (Math.abs(s.reduce((a, b) => a + b, 0) - 1) > 1e-6) err(`estacionalidad ${u} no suma 100%`);
  }
}

export async function cargarDatosBase(db, actor, { anioBase, descripcion, contenido }) {
  exigir(actor, M, 'editar');
  validarDatosBase(contenido);
  const texto = JSON.stringify(contenido), huella = createHash('sha256').update(texto).digest('hex');
  return db.tx(async t => {
    const r = (await t.query('INSERT INTO datos_base (anio_base, descripcion, contenido, huella, cargado_por) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [anioBase, descripcion, texto, huella, actor.id])).rows[0];
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'CARGAR_DATOS_BASE', entidad: 'datos_base', entidadId: r.id, despues: { anioBase, descripcion, huella } });
    return Number(r.id);
  });
}

/* ---------- supuestos ---------- */

const NUM = v => typeof v === 'number' && Number.isFinite(v);
/* Unidad del modelo de cada sede con metas por programa (pregrado) */
export const SEDES_METAS = { Sabaneta: 0, Barranquilla: 6 };
/** Con la tabla por programa, la meta por intake de la unidad es la suma de cada columna (no se edita aparte). */
export function metasDesdeTabla(cambios) {
  if (!cambios.metasPrograma && !cambios.metasPosgrado) return cambios;
  const metas = { ...(cambios.metas || {}) };
  for (const [u, L] of Object.entries(cambios.metasPrograma || {})) metas[SEDES_METAS[u]] = [0, 1, 2, 3, 4].map(k => L.reduce((a, q) => a + q.metas[k], 0));
  const P = cambios.metasPosgrado || {};
  if (P.ESPECIALIZACION) metas[1] = [0, 1].map(k => P.ESPECIALIZACION.reduce((a, q) => a + q.metas[k], 0));
  if (P.MAESTRIA) metas[2] = [P.MAESTRIA.reduce((a, q) => a + q.metas[0], 0)];
  return { ...cambios, metas };
}

/**
 * Programas de posgrado de la última base académica cargada, con los nuevos del año base de cada uno (para repartir
 * por defecto la meta de especializaciones y de maestrías entre programas). Solo nombres y conteos agregados.
 */
export async function programasPosgrado(db, actor) {
  exigir(actor, M, 'ver');
  const b = (await db.query('SELECT contenido FROM academica_base ORDER BY id DESC LIMIT 1')).rows[0];
  if (!b) return { programas: [] };
  const base = typeof b.contenido === 'string' ? JSON.parse(b.contenido) : b.contenido, por = {};
  for (const e of base.posgrado?.estudiantes || []) {
    const tipo = e.tipo || e.sub, programa = String(base.nombresProg?.[e.prog] || e.prog).replace(/\s+/g, ' ').trim();
    const o = (por[`${tipo}|${programa}`] ||= { tipo, programa, nuevos: 0 }); if (e.nuevo) o.nuevos++;
  }
  return { anioBase: base.posgrado?.anio || null, programas: Object.values(por).sort((a, b) => a.tipo.localeCompare(b.tipo) || b.nuevos - a.nuevos || a.programa.localeCompare(b.programa)) };
}

/** Revisa un cambio de supuestos contra la forma de DEFAULTS: solo claves conocidas y números. */
const NOMBRES_COMPONENTE = [...COMPONENTES_INGRESO.map(c => c[1]), 'Otros'];

export function validarSupuestos(s) {
  const err = m => falla(DATOS_INVALIDOS, 'Supuesto inválido: ' + m);
  const forma = (v, ref, ruta) => {
    if (ruta.endsWith('.descU')) {
      if (v !== null && (!Array.isArray(v) || v.length !== 7 || v.some(x => !NUM(x) || x < 0 || x > 1))) err(`${ruta} debe ser null o 7 porcentajes`);
      return;
    }
    if (Array.isArray(ref)) {
      if (!Array.isArray(v) || v.length !== ref.length || v.some(x => !NUM(x))) err(`${ruta} debe ser una lista de ${ref.length} números`); return;
    }
    if (typeof ref === 'object') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) err(`${ruta} debe ser un objeto`);
      for (const k of Object.keys(v)) {
        if (ruta.endsWith('.grp') || ruta.endsWith('.tope')) { if (!NUM(v[k])) err(`${ruta}.${k}`); continue; }
        if (!(k in ref) && !(ruta.endsWith('.lr') && (k === 'fS' || k === 'fB'))) err(`clave desconocida ${ruta}.${k}`);
        if (ruta.endsWith('.lr') && (k === 'fS' || k === 'fB')) { forma(v[k], [0, 0, 0, 0], `${ruta}.${k}`); continue; }
        forma(v[k], ref[k], `${ruta}.${k}`);
      }
      return;
    }
    if (!NUM(v)) err(`${ruta} debe ser un número`);
  };
  for (const k of Object.keys(s)) {
    if (k === 'params') {
      for (const e of Object.keys(s.params)) {
        if (!ESCS.includes(e)) err(`escenario desconocido ${e}`);
        forma(s.params[e], { ...DEFAULTS[e], tope: {} }, `params.${e}`);
        if (s.params[e].trm && s.params[e].trm.some(x => x < 500 || x > 50000)) err(`params.${e}.trm: la TRM va en pesos por dólar (entre 500 y 50.000)`);
      }
    } else if (k === 'metas') {
      for (const [mk, mv] of Object.entries(s.metas)) {
        if (mk === 'ure') { if (!NUM(mv) || mv < 0) err('metas.ure'); continue; }
        const ref = FIXED.metas[mk];
        if (!ref) err(`metas: unidad desconocida ${mk}`);
        if (!Array.isArray(mv) || mv.length !== ref.meta.length || mv.some(x => !NUM(x) || x < 0)) err(`metas.${mk} debe ser una lista de ${ref.meta.length} cantidades`);
      }
    } else if (k === 'metasPrograma') {
      /* metas comerciales de pregrado por programa e intake (una sola tabla; Planeación académica la lee de aquí) */
      const M = s.metasPrograma;
      if (!M || typeof M !== 'object' || Array.isArray(M)) err('metasPrograma debe ser un objeto');
      for (const [u, L] of Object.entries(M)) {
        if (!(u in SEDES_METAS)) err(`metasPrograma: sede desconocida ${u}`);
        if (!Array.isArray(L) || L.length > 60 || !L.every(q => q && typeof q.programa === 'string' && q.programa.trim() && q.programa.length <= 120 && Array.isArray(q.metas) && q.metas.length === 5 && q.metas.every(x => NUM(x) && x >= 0 && x <= 10000))) err(`metasPrograma.${u}`);
      }
    } else if (k === 'metasPosgrado') {
      /* metas de nuevos de posgrado por programa: especializaciones por intake (2) y maestrías y MBA (1) */
      const M = s.metasPosgrado;
      if (!M || typeof M !== 'object' || Array.isArray(M)) err('metasPosgrado debe ser un objeto');
      for (const [g, L] of Object.entries(M)) {
        const n = { ESPECIALIZACION: 2, MAESTRIA: 1 }[g]; if (!n) err(`metasPosgrado: nivel desconocido ${g}`);
        if (!Array.isArray(L) || L.length > 80 || !L.every(q => q && typeof q.programa === 'string' && q.programa.trim() && q.programa.length <= 150 && ['ESPECIALIZACION', 'MAESTRIA', 'MBA'].includes(q.tipo)
          && Array.isArray(q.metas) && q.metas.length === n && q.metas.every(x => NUM(x) && x >= 0 && x <= 10000))) err(`metasPosgrado.${g}`);
      }
    } else if (k === 'ingresosOtros') {
      /* lo que Planeación académica no calcula, por unidad: bruto del escenario Moderado (pesos) y descuento; null = volver al cálculo */
      const O = s.ingresosOtros;
      if (!O || typeof O !== 'object' || Array.isArray(O)) err('ingresosOtros debe ser un objeto');
      for (const [u, x] of Object.entries(O)) {
        if (!(Number(u) in FIXED.parteAcademica)) err(`ingresosOtros: unidad ${u} no tiene otros ingresos`);
        if (x === null) continue;
        if (Number(u) === 5) err('ingresosOtros: URE se presupuesta con su meta de ventas, no aquí');
        const val = (y, donde) => {
          if (!y || typeof y !== 'object' || !NUM(y.bruto) || y.bruto < 0 || y.bruto > 1e12 || !NUM(y.desc) || y.desc < 0 || y.desc > 0.95) err(`${donde}: bruto en pesos y descuento entre 0 y 95%`);
          if (Object.keys(y).some(k2 => !['bruto', 'desc', 'refIB', 'refD'].includes(k2))) err(`${donde}: clave desconocida`);
        };
        if (!x || typeof x !== 'object' || Array.isArray(x)) err(`ingresosOtros.${u} debe ser un objeto`);
        if (Object.keys(x).some(k2 => !['bruto', 'desc', 'refIB', 'refD', 'componentes'].includes(k2))) err(`ingresosOtros.${u}: clave desconocida`);
        if (x.bruto != null || x.desc != null) { const { componentes, ...y } = x; val(y, `ingresosOtros.${u}`); }
        if (x.componentes != null) {
          /* por componente (Escuela, Plus, Técnicos laborales, ...): bruto y descuento definitivos; null = volver al cálculo */
          const C = x.componentes;
          if (typeof C !== 'object' || Array.isArray(C)) err(`ingresosOtros.${u}.componentes debe ser un objeto`);
          for (const [kc, y] of Object.entries(C)) {
            if (!NOMBRES_COMPONENTE.includes(kc)) err(`ingresosOtros.${u}: componente desconocido ${kc}`);
            if (y !== null) val(y, `ingresosOtros.${u}.${kc}`);
          }
        }
      }
    } else if (k === 'ajustesRubro') {
      /* "línea.unidad": valor definitivo (pesos del año) o variación % sobre la regla, con nota; null = volver a la regla */
      const A = s.ajustesRubro;
      if (!A || typeof A !== 'object' || Array.isArray(A) || Object.keys(A).length > 400) err('ajustesRubro debe ser un objeto');
      for (const [key, a] of Object.entries(A)) {
        if (!/^\d{1,3}\.[0-6]$/.test(key)) err(`ajustesRubro: clave ${key} (se espera línea.unidad)`);
        if (a === null) continue;
        if (!a || typeof a !== 'object' || !['valor', 'pct'].includes(a.modo) || !NUM(a.valor)) err(`ajustesRubro.${key}: modo valor o pct y un número`);
        if (a.modo === 'valor' && (a.valor < 0 || a.valor > 1e12)) err(`ajustesRubro.${key}: el valor va en pesos, entre 0 y 1 billón`);
        if (a.modo === 'pct' && (a.valor < -1 || a.valor > 5)) err(`ajustesRubro.${key}: la variación va de −100% a +500%`);
        if (typeof a.nota !== 'string' || a.nota.trim().length < 3 || a.nota.length > 500) err(`ajustesRubro.${key}: la nota es obligatoria (3 a 500 caracteres)`);
        if (Object.keys(a).some(k2 => !['modo', 'valor', 'nota'].includes(k2))) err(`ajustesRubro.${key}: clave desconocida`);
      }
    } else if (k === 'esicVentas' || k === 'esicPct') { if (!NUM(s[k]) || s[k] < 0 || (k === 'esicPct' && s[k] > 1)) err(k); }
    else err(`clave desconocida ${k}`);
  }
}

/** Mezcla profunda: los objetos se combinan, las listas y los números se reemplazan. */
function mezclar(a, b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return clone(b);
  const o = a && typeof a === 'object' && !Array.isArray(a) ? clone(a) : {};
  for (const [k, v] of Object.entries(b)) o[k] = mezclar(o[k], v);
  return o;
}

/* ---------- cálculo ---------- */

function resumenEscenario(x) {
  const t = x.presupuesto.tot;
  return {
    tot: t,
    unidades: x.presupuesto.units.map(u => ({ IB: u.IB, DS: u.DS, NET: u.NET, OI: u.OI, N: u.N, C: u.C, TC: u.TC, EBITDA: u.EBITDA, RN: u.RN })),
    eerr: x.pyg.tot,
    eerrUnidades: x.pyg.units,
    proyeccion: x.proyeccion.rows,
    metricas: x.metricas,
    mensual: x.mensualPyG,
    caja: { saldoFinal: x.caja.saldoFinal, saldoMinimo: x.caja.saldoMinimo, mesMinimo: x.caja.mesMinimo, mesesBajoMinimo: x.caja.mesesBajoMinimo, meses: x.caja.meses }
  };
}

/**
 * Datos base cargados antes de que existiera el reparto de nómina por unidad (REP, Nomina_Asignacion):
 * se completa con el de datos/base2026.json de la instalación si la estructura de líneas coincide.
 */
let baseInstalada;
async function completarDatos(datos) {
  if (datos.REP && datos.DD) return datos;
  try {
    const f = baseInstalada ??= JSON.parse((await import('node:fs')).readFileSync(new URL('../../datos/base2026.json', import.meta.url)));
    let d = datos;
    if (!d.REP && f.REP && f.LP?.length === d.LP?.length) d = { ...d, REP: f.REP };
    /* Sin el auxiliar (sitio de pruebas): el reparto por centro de costos y cuenta de la base 2026 de la
       instalación, si las líneas coinciden; es el mismo que usa Ejecución. Solo llega a quien ve el detalle sensible. */
    if (!d.DD && f.DD && f.LN?.length === d.LN?.length && f.LN.every((n, i) => n === d.LN[i])) d = { ...d, DD: f.DD, CCN: f.CCN, CTN: f.CTN };
    return d;
  } catch { /* sin archivo: se deja como está */ }
  return datos;
}

export async function modeloDe(t, version) {
  const base = (await t.query('SELECT contenido FROM datos_base WHERE id = $1', [version.datos_base_id])).rows[0];
  const datos = await completarDatos(typeof base.contenido === 'string' ? JSON.parse(base.contenido) : base.contenido);
  return { datos, modelo: crearModelo(datos, version.supuestos || {}) };
}

/** Recalcula y guarda el resultado de los tres escenarios de una versión. */
async function recalcular(t, version) {
  const { modelo } = await modeloDe(t, version);
  for (const e of ESCS) {
    const r = resumenEscenario(modelo.escenario(e));
    await t.query(`INSERT INTO resultado (version_id, escenario, resumen, motor_version) VALUES ($1, $2, $3, $4)
                   ON CONFLICT (version_id, escenario) DO UPDATE SET resumen = EXCLUDED.resumen, motor_version = EXCLUDED.motor_version, calculado_en = now()`,
      [version.id, e, JSON.stringify(r), MOTOR_VERSION]);
  }
}

/* ---------- ejercicios y versiones ---------- */

export async function crearEjercicio(db, actor, anio) {
  exigir(actor, M, 'editar');
  if (!Number.isInteger(anio) || anio < 2026 || anio > 2100) falla(DATOS_INVALIDOS, `Año inválido: ${anio}`);
  return db.tx(async t => {
    if ((await t.query('SELECT 1 FROM ejercicio WHERE anio = $1', [anio])).rows.length) falla(ESTADO_INVALIDO, `El ejercicio ${anio} ya existe`);
    await t.query('INSERT INTO ejercicio (anio, creado_por) VALUES ($1, $2)', [anio, actor.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'CREAR_EJERCICIO', entidad: 'ejercicio', entidadId: anio });
  });
}

async function leerVersion(t, id, bloquear = false) {
  const v = (await t.query(`SELECT * FROM version WHERE id = $1${bloquear ? ' FOR UPDATE' : ''}`, [id])).rows[0];
  if (!v) falla(NO_ENCONTRADO, `No existe la versión ${id}`);
  v.id = Number(v.id); v.datos_base_id = Number(v.datos_base_id);
  if (typeof v.supuestos === 'string') v.supuestos = JSON.parse(v.supuestos);
  return v;
}

/**
 * Crea una versión en borrador. Parte de unos datos base (datosBaseId) con los supuestos
 * del Excel v21, o copia otra versión (copiaDe) con sus datos base y supuestos.
 */
export async function crearVersion(db, actor, { ejercicio, nombre, datosBaseId = null, copiaDe = null, supuestos = {} }) {
  exigir(actor, M, 'editar');
  validarSupuestos(supuestos);
  supuestos = metasDesdeTabla(supuestos);
  const id = await db.tx(async t => {
    const ej = (await t.query('SELECT estado FROM ejercicio WHERE anio = $1', [ejercicio])).rows[0];
    if (!ej) falla(NO_ENCONTRADO, `No existe el ejercicio ${ejercicio}`);
    if (ej.estado !== 'ABIERTO') falla(ESTADO_INVALIDO, `El ejercicio ${ejercicio} está cerrado`);
    let base = datosBaseId, sup = supuestos;
    if (copiaDe) { const o = await leerVersion(t, copiaDe); base = o.datos_base_id; sup = mezclar(o.supuestos, supuestos); }
    if (!base) base = (await t.query('SELECT max(id) AS id FROM datos_base')).rows[0].id; /* por defecto, los últimos cargados */
    if (!base) falla(DATOS_INVALIDOS, 'Todavía no hay datos base cargados');
    if (!(await t.query('SELECT 1 FROM datos_base WHERE id = $1', [base])).rows.length) falla(NO_ENCONTRADO, `No existen los datos base ${base}`);
    const numero = Number((await t.query('SELECT COALESCE(max(numero), 0) + 1 AS n FROM version WHERE ejercicio = $1', [ejercicio])).rows[0].n);
    const r = (await t.query(`INSERT INTO version (ejercicio, numero, nombre, datos_base_id, supuestos, copia_de, creada_por) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [ejercicio, numero, nombre, base, JSON.stringify(sup), copiaDe, actor.id])).rows[0];
    const v = await leerVersion(t, r.id);
    await recalcular(t, v);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'CREAR_VERSION', entidad: 'version', entidadId: v.id, despues: { ejercicio, numero, nombre, datosBaseId: base, copiaDe } });
    return v.id;
  });
  await sincronizarIngresoAcademico(db, actor.id, ejercicio, { versionId: id });
  return id;
}

/** Cambia supuestos de una versión en borrador; guarda el valor anterior en la bitácora y recalcula. */
export async function editarSupuestos(db, actor, versionId, cambios) {
  exigir(actor, M, 'editar');
  validarSupuestos(cambios);
  cambios = metasDesdeTabla(cambios);
  const anio = await db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado !== 'BORRADOR') falla(ESTADO_INVALIDO, `La versión está ${v.estado}; solo se editan borradores`);
    const nuevo = mezclar(v.supuestos, cambios);
    if (cambios.ingresosOtros) {
      /* null = volver al cálculo; lo cargado guarda con qué bruto y descuento del Moderado se escribió, para mover los escenarios */
      const O = { ...(nuevo.ingresosOtros || {}) };
      for (const [u, x] of Object.entries(O)) if (x === null || u === '5') delete O[u];
      const { modelo } = await modeloDe(t, { ...v, supuestos: { ...nuevo, ingresosOtros: undefined } });
      const ref = modelo.run(modelo.params.Moderado).units;
      for (const u of Object.keys(cambios.ingresosOtros)) {
        if (!O[u]) continue;
        const c = cambios.ingresosOtros[u], r = { refIB: ref[u].IBmodelo, refD: ref[u].descModelo };
        if (c && c.bruto != null) { O[u] = { bruto: O[u].bruto, desc: O[u].desc, ...r }; continue; }
        /* por componente: lo nuevo guarda su referencia; cargar componentes reemplaza el total de la unidad */
        const C = { ...(O[u].componentes || {}) };
        for (const [kc, y] of Object.entries(C)) if (y === null) delete C[kc];
        for (const kc of Object.keys((c && c.componentes) || {})) if (C[kc]) C[kc] = { bruto: C[kc].bruto, desc: C[kc].desc, ...r };
        O[u] = Object.keys(C).length ? { componentes: C } : null;
        if (!O[u]) delete O[u];
      }
      if (Object.keys(O).length) nuevo.ingresosOtros = O; else delete nuevo.ingresosOtros;
    }
    if (cambios.ajustesRubro) {
      const A = { ...(nuevo.ajustesRubro || {}) };
      for (const [k, a] of Object.entries(A)) if (a === null) delete A[k];
      const { datos } = await modeloDe(t, v);
      for (const k of Object.keys(cambios.ajustesRubro)) {
        if (!A[k]) continue;
        const l = datos.L[Number(k.split('.')[0])];
        if (!l || !FAMILIA_AJUSTE[l[1]]) falla(DATOS_INVALIDOS, `Supuesto inválido: ajustesRubro.${k} no es una línea de costo o gasto`);
        if (l[1] === 'N') falla(DATOS_INVALIDOS, `Supuesto inválido: ajustesRubro.${k} es nómina; se calcula en Nómina por cargo`);
        A[k] = { ...A[k], nota: A[k].nota.trim() };
      }
      if (Object.keys(A).length) nuevo.ajustesRubro = A; else delete nuevo.ajustesRubro;
    }
    await t.query('UPDATE version SET supuestos = $2 WHERE id = $1', [v.id, JSON.stringify(nuevo)]);
    const antes = {};
    const tomar = (src, ch, dst) => { for (const k of Object.keys(ch)) { if (ch[k] && typeof ch[k] === 'object' && !Array.isArray(ch[k])) { dst[k] = {}; tomar(src?.[k], ch[k], dst[k]); } else dst[k] = src?.[k] ?? null; } };
    tomar(v.supuestos, cambios, antes);
    await recalcular(t, { ...v, supuestos: nuevo });
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'EDITAR_SUPUESTOS', entidad: 'version', entidadId: v.id, antes, despues: cambios });
    return v.ejercicio;
  });
  /* metas, precio, IPC y topes alimentan Planeación académica: su ingreso se pone al día en los borradores */
  await sincronizarIngresoAcademico(db, actor.id, anio);
}

/** Versión y sus datos base (para quien calcula algo sobre ella). */
export async function datosDeVersion(db, versionId) {
  const version = await leerVersion(db, versionId);
  const { datos } = await modeloDe(db, version);
  return { version, datos };
}

/**
 * Fija (o quita, con null) la nómina por línea y unidad que sale del plan por persona.
 * La llama el servicio de nómina, que ya revisó el permiso de detalle sensible. En la bitácora
 * quedan el modo, los totales de personas por proceso y el costo total: no hay datos de personas.
 */
export async function fijarNominaVersion(db, actor, versionId, valor) {
  exigir(actor, M, 'editar');
  return db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado !== 'BORRADOR') falla(ESTADO_INVALIDO, `La versión está ${v.estado}; solo se editan borradores`);
    const { LP: _lp, nominaPlan: antes, ...resto } = v.supuestos || {};
    const nuevo = valor ? { ...resto, LP: valor.LP, nominaPlan: valor.nominaPlan } : resto;
    await t.query('UPDATE version SET supuestos = $2 WHERE id = $1', [v.id, JSON.stringify(nuevo)]);
    await recalcular(t, { ...v, supuestos: nuevo });
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'NOMINA_VERSION', entidad: 'version', entidadId: v.id, antes: antes ?? null, despues: valor ? valor.nominaPlan : null });
    return valor ? valor.nominaPlan : null;
  });
}

/**
 * Ingreso de Planeación académica en la versión (decisión de la Rectoría, 2026-12-03: es el ingreso del presupuesto).
 * Reemplaza la matrícula de pregrado de Sabaneta y Barranquilla, especializaciones y maestrías/MBA de Sabaneta. Se
 * guarda una foto por unidad (bruto y descuento con notas crédito) junto con el ingreso que daba el cálculo por
 * volumen en el escenario Moderado (refIB, refD), para que los otros escenarios y la sensibilidad se muevan igual. Lo
 * demás de cada unidad (derechos pecuniarios, Plus, técnicos, Escuela/Federación, posgrado de Barranquilla, ESIC)
 * sigue en el presupuesto. Los borradores se actualizan solos (sincronizarIngresoAcademico); las versiones enviadas,
 * aprobadas o reemplazadas conservan la foto con la que se enviaron.
 */
const SISTEMA = { id: 0, activo: true, es_superusuario: true, accesos: {}, modulosActivos: new Set() };

/** Resultado vigente de Planeación académica, calculado por el sistema (lo que se lleva a la versión son totales por unidad). */
async function resultadoAcademico(db, versionId = null) {
  const { estado } = await import('../academica/servicio.js');
  /* con las metas, el precio y los topes de esa misma versión */
  const d = await estado(db, SISTEMA, { conPrestacion: false, versionPresupuesto: versionId });
  return { r: d.resultado, baseId: d.base?.id ?? null };
}

/** Foto del ingreso de Planeación académica para la versión v0, o { motivo } si no se puede tomar. */
async function fotoAcademica(db, v0, { r, baseId }, actorId) {
  if (!r) return { motivo: 'Planeación académica no tiene base cargada' };
  if (Number(r.anioObjetivo) !== Number(v0.ejercicio)) return { motivo: `Planeación académica proyecta ${r.anioObjetivo} y la versión es de ${v0.ejercicio}` };
  const { ingresoAcademico: _x, ...sinPA } = v0.supuestos || {};
  const { modelo, datos } = await modeloDe(db, { ...v0, supuestos: sinPA });
  const ref = modelo.run(modelo.params.Moderado).units;
  const pos = (tipos, sede = 'Sabaneta') => {
    const o = { bruto: 0, desc: 0 };
    for (const f of r.posgrado?.filas || []) if (f.unidad === sede && tipos.includes(f.tipo)) { o.bruto += f.bruto || 0; o.desc += f.descuentos || 0; }
    return o;
  };
  const pre = u => { const x = r.ingreso?.porUnidad?.[u] || {}; return { bruto: x.bruto || 0, desc: (x.descuentos || 0) + (x.notas || 0) }; };
  const comp = { 0: pre('Sabaneta'), 1: pos(['ESPECIALIZACION']), 2: pos(['MAESTRIA', 'MBA']), 6: pre('Barranquilla') };
  const unidades = {};
  for (const [i, x] of Object.entries(comp)) {
    if (!(x.bruto > 0)) continue;
    unidades[i] = { bruto: x.bruto, desc: x.desc, refIB: ref[i].IBmodelo, refD: ref[i].descModelo };
  }
  /* Barranquilla: especializaciones, maestrías y MBA también salen de Planeación académica (por cohortes) y reemplazan la
     parte de 2026E en sus cuentas de matrícula. Maestrías con el descuento real de 2026E de la sede (decisión de Diego
     del 2026-12-03), no con el de Planeación académica. */
  const espB = pos(['ESPECIALIZACION'], 'Barranquilla'), pE = parteEspecializacion(datos, 6);
  if (unidades[6] && espB.bruto > 0 && pE > 0) {
    unidades[6] = { ...unidades[6], bruto: unidades[6].bruto + espB.bruto, desc: unidades[6].desc + espB.desc, parte: FIXED.parteAcademica[6] + pE, especializaciones: { bruto: espB.bruto, desc: espB.desc } };
  }
  const maeB = pos(['MAESTRIA', 'MBA'], 'Barranquilla'), pM = parteCuentas(datos, 6, esMaestria), dM = descuentoMaestria26(datos, 6);
  if (unidades[6] && maeB.bruto > 0 && pM > 0 && dM != null) {
    const dsc = maeB.bruto * dM, u6 = unidades[6];
    unidades[6] = { ...u6, bruto: u6.bruto + maeB.bruto, desc: u6.desc + dsc, parte: (u6.parte ?? FIXED.parteAcademica[6]) + pM, maestrias: { bruto: maeB.bruto, desc: dsc, descuento26: dM } };
  }
  if (!Object.keys(unidades).length) return { motivo: 'Planeación académica no trae ingreso para llevar al presupuesto' };
  /* Planeación académica reemplaza solo las cuentas de matrícula de núcleo; lo demás (Escuela, investigación, derechos pecuniarios,
     Plus, técnicos…) sigue por componente con su descuento real 2026E. El desglose va en la foto, sin cuentas ni centros de costos,
     para que las pantallas lo calculen igual sin el auxiliar contable (auditoría 2026-12-03, decisiones de Diego C1 y C3). */
  for (const [i, u] of Object.entries(unidades)) {
    const o = otrosNoAcademicos(datos, Number(i), { esp: !!u.especializaciones, mae: !!u.maestrias });
    if (o) unidades[i] = { ...u, parte: o.parte, neto26: o.neto26, otros: otrosFoto(o) };
  }
  /* cátedra programada y mentores por sede y modelo; ref = la regla del presupuesto en el Moderado con ese modelo */
  const catedra = {};
  const porTipo = r.asignacion?.porTipo || [];
  const refV = [0, 1].map(vert => modelo.run({ ...modelo.params.Moderado, vert }).units);
  for (const [sede, i] of [['Sabaneta', 0], ['Barranquilla', 6]]) {
    const de = mod => porTipo.filter(x => x.sede === sede && x.modelo === mod).reduce((o, x) => ({ c: o.c + (x.catedra || 0), m: o.m + (x.mentores || 0) }), { c: 0, m: 0 });
    const t = de('Tradicional'), vv = de('Vértice');
    if (t.c + t.m > 0 && vv.c + vv.m > 0) catedra[i] = { t, v: vv, ref: [refV[0][i].docRegla, refV[1][i].docRegla] };
  }
  /* diferencia en cambio de los otros ingresos 2026E por unidad, que no se proyecta (auditoría M2); va en la foto porque
     sale del auxiliar contable, que no llega a quien no tiene el detalle sensible */
  const fx = difCambioOI(datos);
  return { foto: { unidades, ...(Object.keys(catedra).length ? { catedra } : {}), ...(fx ? { oiFx: fx } : {}), fuente: { baseAcademica: baseId, anio: r.anioObjetivo, incremento: r.price, tomadoEn: new Date().toISOString(), tomadoPor: actorId } } };
}

/* Misma foto si coinciden las cifras al peso (la fecha no cuenta) */
const huellaFoto = f => (f ? JSON.stringify([Object.entries(f.unidades).map(([i, x]) => [i, Math.round(x.bruto), Math.round(x.desc), Math.round(x.refIB), Math.round(x.refD * 1e6), x.parte ?? null, Math.round(x.neto26 || 0)]),
  Object.entries(f.catedra || {}).map(([i, x]) => [i, Math.round(x.t.c), Math.round(x.t.m), Math.round(x.v.c), Math.round(x.v.m), x.ref.map(Math.round)]), (f.oiFx || []).map(Math.round)]) : null);
const netoFoto = f => (f ? Object.fromEntries(Object.entries(f.unidades).map(([i, x]) => [i, Math.round(x.bruto - x.desc)])) : null);

async function guardarFoto(db, usuarioId, versionId, foto, detalle) {
  return db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado !== 'BORRADOR') falla(ESTADO_INVALIDO, `La versión está ${v.estado}; solo se editan borradores`);
    const { ingresoAcademico: antes, ...resto } = v.supuestos || {};
    if (detalle && huellaFoto(antes) === huellaFoto(foto)) return false;
    const nuevo = foto ? { ...resto, ingresoAcademico: foto } : resto;
    await t.query('UPDATE version SET supuestos = $2 WHERE id = $1', [v.id, JSON.stringify(nuevo)]);
    await recalcular(t, { ...v, supuestos: nuevo });
    await registrar(t, { usuarioId, modulo: M, accion: 'INGRESO_ACADEMICO', entidad: 'version', entidadId: v.id, antes: netoFoto(antes), despues: netoFoto(foto), detalle: detalle || null });
    return true;
  });
}

/** Lleva a la versión (o quita, con conectar = false) el ingreso de Planeación académica, a pedido del usuario. */
export async function ingresoAcademicoVersion(db, actor, versionId, { conectar = true } = {}) {
  exigir(actor, M, 'editar');
  let foto = null;
  if (conectar) {
    const v0 = await leerVersion(db, versionId);
    const x = await fotoAcademica(db, v0, await resultadoAcademico(db, versionId), actor.id);
    if (!x.foto) falla(ESTADO_INVALIDO, x.motivo);
    foto = x.foto;
  }
  await guardarFoto(db, actor.id, versionId, foto, null);
  return foto;
}

/**
 * Pone al día el ingreso de Planeación académica en los borradores del ejercicio (o solo en `versionId`). Se llama al
 * crear una versión, al cambiar supuestos y al cambiar la base o los supuestos de Planeación académica. Si Planeación
 * académica no tiene base del año, la versión queda como está. Nunca hace fallar la operación que la llama.
 * @returns {Promise<number[]>} ids de las versiones que cambiaron
 */
export async function sincronizarIngresoAcademico(db, usuarioId, anio, { versionId = null } = {}) {
  const cambiadas = [];
  try {
    const ids = (await db.query(`SELECT id FROM version WHERE ejercicio = $1 AND estado = 'BORRADOR'${versionId ? ' AND id = $2' : ''} ORDER BY id`, versionId ? [anio, versionId] : [anio])).rows.map(x => Number(x.id));
    if (!ids.length) return cambiadas;
    for (const id of ids) {
      const res = await resultadoAcademico(db, id);
      if (!res.r || Number(res.r.anioObjetivo) !== Number(anio)) return cambiadas;
      const x = await fotoAcademica(db, await leerVersion(db, id), res, usuarioId);
      if (x.foto && await guardarFoto(db, usuarioId, id, x.foto, 'automático: cambió Planeación académica o los supuestos')) cambiadas.push(id);
    }
  } catch (e) {
    console.error('No se pudo actualizar el ingreso de Planeación académica:', e?.message || e);
  }
  return cambiadas;
}

/** Recalcula los borradores del ejercicio con el motor actual (al arrancar, después de un cambio de cálculo). */
export async function recalcularBorradores(db, anio) {
  const ids = (await db.query(`SELECT id FROM version WHERE ejercicio = $1 AND estado = 'BORRADOR' ORDER BY id`, [anio])).rows.map(x => Number(x.id));
  for (const id of ids) await db.tx(async t => recalcular(t, await leerVersion(t, id, true)));
  return ids;
}

export async function enviarARevision(db, actor, versionId) {
  exigir(actor, M, 'editar');
  return db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado !== 'BORRADOR') falla(ESTADO_INVALIDO, `Solo se envía un borrador (está ${v.estado})`);
    await t.query(`UPDATE version SET estado = 'EN_REVISION', enviada_en = now(), enviada_por = $2 WHERE id = $1`, [v.id, actor.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'ENVIAR_REVISION', entidad: 'version', entidadId: v.id, antes: { estado: v.estado }, despues: { estado: 'EN_REVISION', ronda: v.ronda } });
  });
}

/**
 * Registra una aprobación. Cuando se completan las requeridas, la versión queda APROBADA,
 * la aprobada anterior del ejercicio pasa a REEMPLAZADA y se generan las líneas presupuestales
 * del escenario oficial (por defecto el Moderado).
 * @returns {{estado: string, aprobaciones: number, requeridas: number}}
 */
export async function aprobar(db, actor, versionId, { observaciones = null, escenarioOficial = null } = {}) {
  exigir(actor, M, 'aprobar');
  if (escenarioOficial && !ESCS.includes(escenarioOficial)) falla(DATOS_INVALIDOS, `Escenario desconocido: ${escenarioOficial}`);
  return db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado !== 'EN_REVISION') falla(ESTADO_INVALIDO, `Solo se aprueba una versión en revisión (está ${v.estado})`);
    if (Number(v.enviada_por) === actor.id) falla(NO_AUTORIZADO, 'Quien envió la versión no puede aprobarla');
    const cfg = (await t.query('SELECT aprobaciones_requeridas, en_orden FROM config_aprobacion WHERE modulo = $1', [M])).rows[0];
    const previas = (await t.query(`SELECT usuario_id FROM decision_aprobacion WHERE version_id = $1 AND ronda = $2 AND decision = 'APROBAR' ORDER BY id`, [v.id, v.ronda])).rows.map(r => Number(r.usuario_id));
    if (previas.includes(actor.id)) falla(ESTADO_INVALIDO, 'Ya aprobó esta versión');
    if (cfg.en_orden) {
      const turno = (await t.query('SELECT usuario_id FROM aprobador_orden WHERE modulo = $1 AND posicion = $2', [M, previas.length + 1])).rows[0];
      if (!turno || Number(turno.usuario_id) !== actor.id) falla(NO_AUTORIZADO, 'No es su turno de aprobar');
    }
    await t.query(`INSERT INTO decision_aprobacion (version_id, ronda, usuario_id, decision, observaciones) VALUES ($1, $2, $3, 'APROBAR', $4)`, [v.id, v.ronda, actor.id, observaciones]);
    const n = previas.length + 1, req = Number(cfg.aprobaciones_requeridas);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'APROBAR', entidad: 'version', entidadId: v.id, despues: { aprobacion: n, requeridas: req, ronda: v.ronda }, detalle: observaciones });
    if (n < req) return { estado: 'EN_REVISION', aprobaciones: n, requeridas: req };

    const oficial = escenarioOficial || 'Moderado';
    const anterior = (await t.query(`SELECT id FROM version WHERE ejercicio = $1 AND estado = 'APROBADA' FOR UPDATE`, [v.ejercicio])).rows[0];
    if (anterior) {
      await t.query(`UPDATE version SET estado = 'REEMPLAZADA', reemplazada_en = now(), reemplazada_por = $2 WHERE id = $1`, [anterior.id, v.id]);
      await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'REEMPLAZAR', entidad: 'version', entidadId: anterior.id, antes: { estado: 'APROBADA' }, despues: { estado: 'REEMPLAZADA', reemplazada_por: v.id } });
    }
    await t.query(`UPDATE version SET estado = 'APROBADA', aprobada_en = now(), escenario_oficial = $2 WHERE id = $1`, [v.id, oficial]);
    const { datos, modelo } = await modeloDe(t, v);
    const lineas = lineasMensuales(datos, modelo.escenario(oficial).pyg);
    for (let k = 0; k < lineas.length; k += 500) {
      const lote = lineas.slice(k, k + 500), vals = [], params = [];
      lote.forEach((l, j) => { const b = j * 7; vals.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`); params.push(v.id, l.linea, l.codigo, l.bloque, l.unidad, l.mes, Math.round(l.valor * 100) / 100); });
      await t.query(`INSERT INTO linea_presupuestal (version_id, linea, codigo, bloque, unidad, mes, valor) VALUES ${vals.join(', ')}`, params);
    }
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'VERSION_APROBADA', entidad: 'version', entidadId: v.id, antes: { estado: 'EN_REVISION' }, despues: { estado: 'APROBADA', escenario_oficial: oficial, lineas: lineas.length } });
    return { estado: 'APROBADA', aprobaciones: n, requeridas: req };
  });
}

/** Devuelve la versión a borrador con observaciones (obligatorias). Las aprobaciones de la ronda se descartan. */
export async function devolver(db, actor, versionId, observaciones) {
  exigir(actor, M, 'aprobar');
  if (!observaciones || !String(observaciones).trim()) falla(DATOS_INVALIDOS, 'Para devolver una versión escriba las observaciones');
  return db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado !== 'EN_REVISION') falla(ESTADO_INVALIDO, `Solo se devuelve una versión en revisión (está ${v.estado})`);
    await t.query(`INSERT INTO decision_aprobacion (version_id, ronda, usuario_id, decision, observaciones) VALUES ($1, $2, $3, 'DEVOLVER', $4)`, [v.id, v.ronda, actor.id, observaciones]);
    await t.query(`UPDATE version SET estado = 'BORRADOR', ronda = ronda + 1, enviada_en = NULL, enviada_por = NULL WHERE id = $1`, [v.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'DEVOLVER', entidad: 'version', entidadId: v.id, antes: { estado: 'EN_REVISION', ronda: v.ronda }, despues: { estado: 'BORRADOR', ronda: v.ronda + 1 }, detalle: observaciones });
  });
}

/* ---------- consultas ---------- */

/**
 * Borra una versión. Un borrador lo borra quien edita el presupuesto; una versión en revisión o
 * reemplazada, solo el Superusuario. La aprobada no se borra nunca: es la que se ejecuta y se audita.
 * Se borran sus resultados, decisiones, líneas y preguntas; en la bitácora queda una copia
 * (nombre, estado, supuestos y resumen de los tres escenarios) para poder reconstruirla.
 */
export async function borrarVersion(db, actor, versionId) {
  exigir(actor, M, 'editar');
  return db.tx(async t => {
    const v = await leerVersion(t, versionId, true);
    if (v.estado === 'APROBADA') falla(ESTADO_INVALIDO, 'La versión aprobada no se puede borrar: es la que se ejecuta. Apruebe otra versión primero; la actual pasará a reemplazada.');
    if (v.estado !== 'BORRADOR' && !actor.es_superusuario) falla(NO_AUTORIZADO, `Solo el Superusuario borra una versión ${v.estado === 'EN_REVISION' ? 'en revisión' : 'reemplazada'}`);
    const resumen = Object.fromEntries((await t.query('SELECT escenario, resumen FROM resultado WHERE version_id = $1', [v.id])).rows
      .map(r => { const x = typeof r.resumen === 'string' ? JSON.parse(r.resumen) : r.resumen; return [r.escenario, x.tot ? { NET: x.tot.NET, EBITDA: x.tot.EBITDA, RN: x.tot.RN } : null]; }));
    await t.query('UPDATE version SET copia_de = NULL WHERE copia_de = $1', [v.id]);
    await t.query('UPDATE version SET reemplazada_por = NULL WHERE reemplazada_por = $1', [v.id]);
    for (const tabla of ['pregunta', 'linea_presupuestal', 'decision_aprobacion', 'resultado']) await t.query(`DELETE FROM ${tabla} WHERE version_id = $1`, [v.id]);
    await t.query('DELETE FROM version WHERE id = $1', [v.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'BORRAR_VERSION', entidad: 'version', entidadId: v.id,
      antes: { ejercicio: v.ejercicio, numero: v.numero, nombre: v.nombre, estado: v.estado, datosBaseId: v.datos_base_id, supuestos: v.supuestos, resumen } });
    return { borrada: v.id };
  });
}

export async function listarVersiones(db, actor, ejercicio) {
  exigir(actor, M, 'ver');
  return (await db.query('SELECT id, numero, nombre, estado, escenario_oficial, ronda, creada_en, enviada_en, aprobada_en, reemplazada_por FROM version WHERE ejercicio = $1 ORDER BY numero', [ejercicio])).rows
    .map(r => ({ ...r, id: Number(r.id) }));
}

/** Versión con sus supuestos, el resultado de los tres escenarios y el historial de decisiones. */
export async function obtenerVersion(db, actor, versionId) {
  exigir(actor, M, 'ver');
  const v = await leerVersion(db, versionId);
  const res = {};
  for (const r of (await db.query('SELECT escenario, resumen, motor_version, calculado_en FROM resultado WHERE version_id = $1', [v.id])).rows)
    res[r.escenario] = { ...resumenVigente(typeof r.resumen === 'string' ? JSON.parse(r.resumen) : r.resumen), motorVersion: r.motor_version, calculadoEn: r.calculado_en };
  const decisiones = (await db.query(`SELECT d.ronda, d.decision, d.observaciones, d.fecha, u.nombre FROM decision_aprobacion d JOIN usuario u ON u.id = d.usuario_id WHERE d.version_id = $1 ORDER BY d.id`, [v.id])).rows;
  return { ...v, resultados: res, decisiones };
}

/** Líneas presupuestales de una versión aprobada (o reemplazada), con filtros opcionales. */
export async function lineasPresupuestales(db, actor, versionId, { unidad = null, mes = null } = {}) {
  exigir(actor, M, 'ver');
  return (await db.query(`SELECT linea, codigo, bloque, unidad, mes, valor FROM linea_presupuestal WHERE version_id = $1 AND ($2::text IS NULL OR unidad = $2) AND ($3::int IS NULL OR mes = $3) ORDER BY linea, unidad, mes`,
    [versionId, unidad, mes])).rows.map(r => ({ ...r, valor: Number(r.valor) }));
}

export async function listarEjercicios(db, actor) {
  exigir(actor, M, 'ver');
  return (await db.query(`SELECT e.anio, e.estado, e.creado_en,
      (SELECT count(*)::int FROM version v WHERE v.ejercicio = e.anio) AS versiones,
      (SELECT v.id FROM version v WHERE v.ejercicio = e.anio AND v.estado = 'APROBADA') AS aprobada
    FROM ejercicio e ORDER BY e.anio DESC`)).rows.map(r => ({ ...r, aprobada: r.aprobada == null ? null : Number(r.aprobada) }));
}

export async function listarDatosBase(db, actor) {
  exigir(actor, M, 'ver');
  return (await db.query('SELECT id, anio_base, descripcion, huella, cargado_en FROM datos_base ORDER BY id DESC')).rows.map(r => ({ ...r, id: Number(r.id) }));
}

/** Contenido de unos datos base, para que el navegador corra el motor (sensibilidad, programación, ingresos). */
export async function contenidoDatosBase(db, actor, id) {
  exigir(actor, M, 'ver');
  const r = (await db.query('SELECT contenido FROM datos_base WHERE id = $1', [id])).rows[0];
  if (!r) falla(NO_ENCONTRADO, `No existen los datos base ${id}`);
  return sinAuxiliar(await completarDatos(typeof r.contenido === 'string' ? JSON.parse(r.contenido) : r.contenido), actor);
}

/** El reparto por centro de costos y cuenta (auxiliar contable) solo va a quien ve el detalle sensible. */
export function sinAuxiliar(datos, actor) {
  if (veDetalleSensible(actor, M)) return datos;
  const { DD, CCN, CTN, ...resto } = datos;
  return resto;
}

const cacheBase = new Map();
/** Lo que las pantallas necesitan de los datos base: nombres de unidades y líneas y el estado de resultados 2026E. */
export async function contextoBase(db, actor, datosBaseId) {
  exigir(actor, M, 'ver');
  if (!cacheBase.has(datosBaseId)) {
    const r = (await db.query('SELECT contenido FROM datos_base WHERE id = $1', [datosBaseId])).rows[0];
    if (!r) falla(NO_ENCONTRADO, `No existen los datos base ${datosBaseId}`);
    const datos = typeof r.contenido === 'string' ? JSON.parse(r.contenido) : r.contenido;
    const m = crearModelo(datos), g = m.pyg2026();
    cacheBase.set(datosBaseId, { units: datos.units, names: datos.names, base2026: m.base2026, eerr2026: g.tot, eerr2026Unidades: g.units });
  }
  return cacheBase.get(datosBaseId);
}

/** Cambios de supuestos y pasos de aprobación de una versión, el más reciente primero. */
export async function historialVersion(db, actor, versionId) {
  exigir(actor, M, 'ver');
  return (await db.query(`SELECT b.fecha, u.nombre, b.accion, b.antes, b.despues, b.detalle FROM bitacora b LEFT JOIN usuario u ON u.id = b.usuario_id
    WHERE b.modulo = 'PRESUPUESTO' AND b.entidad = 'version' AND b.entidad_id = $1 ORDER BY b.id DESC LIMIT 200`, [String(versionId)])).rows;
}

/**
 * Terceros de una cuenta para el drill down del presupuesto: cómo se repartió esa cuenta entre terceros en el año
 * anterior, según los balances de prueba por NIT cargados en Ejecución (lo acumulado al último mes cargado).
 * Es una estimación del peso de cada tercero, no un compromiso. Solo con el detalle sensible del Presupuesto.
 */
const cacheTerceros = new Map();
export async function tercerosCuenta(db, actor, anio, { cuenta, cc = '' }) {
  exigir(actor, M, 'ver');
  if (!veDetalleSensible(actor, M)) falla(NO_AUTORIZADO, 'El detalle por tercero requiere el detalle sensible del módulo Presupuesto');
  if (!/^\d{1,12}$/.test(String(cuenta || ''))) falla(DATOS_INVALIDOS, 'Cuenta inválida');
  const previo = anio - 1;
  const marca = (await db.query('SELECT max(mes) AS mes, max(cargado_en) AS en FROM ejecucion_mes WHERE anio = $1 AND terceros IS NOT NULL', [previo])).rows[0];
  if (!marca?.mes) return { anio: previo, hasta: null, terceros: [] };
  const clave = `${previo}|${marca.mes}|${new Date(marca.en).getTime()}`;
  if (!cacheTerceros.has(clave)) { cacheTerceros.clear(); cacheTerceros.set(clave, await tercerosDelAnio(db, previo, { conAnterior: true })); }
  const { porCuenta } = cacheTerceros.get(clave);
  const m = porCuenta.get(`${cc || ''}|${cuenta}`) || porCuenta.get(`|${cuenta}`);
  return { anio: previo, hasta: Number(marca.mes), terceros: repartirTerceros(1, m).map(t => ({ nit: t.nit, nombre: t.nombre, peso: t.valor })) };
}
