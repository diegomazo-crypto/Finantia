/**
 * Ejecución presupuestal · seguimiento mensual del presupuesto.
 *
 * Base de comparación de cada año:
 *  - la versión aprobada del ejercicio en Finantia (sus líneas presupuestales por línea, unidad y mes);
 *  - o, si el año no se presupuestó en Finantia (2026, para probar), el informe comparativo del
 *    equipo que se sube aquí (presupuesto a la fecha y anual por línea y unidad, mensualizado con la
 *    estacionalidad de los datos base).
 * Cada mes se sube el balance de prueba; se clasifica en líneas y unidades con el reparto del
 * auxiliar contable (motor/ejecucion.js) cada vez que se consulta, así una mejora del reparto
 * se aplica también a los meses ya cargados.
 *
 * Permisos (módulo EJECUCION): ver el tablero con 'ver'; subir y borrar con 'editar'. El detalle por
 * centro de costos y cuenta, y lo que quedó sin clasificar, solo con el detalle sensible
 * (un centro de costos con una sola cuenta de sueldos deja ver un salario).
 */
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { exigir, veDetalleSensible } from '../admin/permisos.js';
import { registrar } from '../admin/bitacora.js';
import { cifrar, descifrar } from '../cifrado.js';
import { falla, DATOS_INVALIDOS, NO_ENCONTRADO, NO_AUTORIZADO } from '../errores.js';
import { leerXlsx, esZip } from '../presupuesto/xlsx.js';
import { leerCsv } from '../presupuesto/nomina.js';
import { leerBalance, leerComparativo, esHojaComparativo, leerEgresos, MESES_LARGOS } from './lectura.js';
import { mapaDesdeBase, clasificarBalance, participacion, mensualizar, completarConSaldoAnterior } from '../../motor/ejecucion.js';

const M = 'EJECUCION';
export const TAMANO_MAXIMO = 25 * 1024 * 1024; /* el informe mensual completo pesa unos 7 MB */
const inflar = (d, max) => inflateRawSync(d, { maxOutputLength: max });
const json = x => (typeof x === 'string' ? JSON.parse(x) : x);

export async function celdasDe(nombre, bytes, op = {}) {
  if (/\.xlsx$/i.test(nombre) || esZip(bytes)) return leerXlsx(bytes, inflar, op);
  if (!/\.(csv|txt)$/i.test(nombre)) falla(DATOS_INVALIDOS, 'Suba el archivo como Excel (.xlsx) o CSV');
  let t = new TextDecoder().decode(bytes);
  if (t.includes('\uFFFD')) t = new TextDecoder('windows-1252').decode(bytes); /* CSV exportado en ANSI (Contai, Excel "CSV delimitado por comas") */
  return leerCsv(t);
}
const anioValido = a => { if (!Number.isInteger(a) || a < 2000 || a > 2100) falla(DATOS_INVALIDOS, 'Año inválido'); return a; };
const nombreArchivo = n => String(n || '').normalize('NFC').replace(/[\\/\x00-\x1f"<>|:*?]/g, '_').trim().slice(0, 180) || 'archivo';

/** Datos base de referencia: los de la versión aprobada del año o, si no hay, los últimos cargados. */
async function datosBase(db, id = null) {
  const r = (await db.query(id ? 'SELECT id, contenido FROM datos_base WHERE id = $1' : 'SELECT id, contenido FROM datos_base ORDER BY id DESC LIMIT 1', id ? [id] : [])).rows[0];
  if (!r) falla(NO_ENCONTRADO, 'Todavía no hay datos base cargados');
  return { id: Number(r.id), datos: json(r.contenido) };
}

/** Base de comparación del año: { origen, P (12 × línea × unidad), descripcion, datos } o null. */
export async function baseDelAnio(db, anio) {
  const v = (await db.query(`SELECT id, numero, nombre, datos_base_id, escenario_oficial, aprobada_en FROM version WHERE ejercicio = $1 AND estado = 'APROBADA'`, [anio])).rows[0];
  if (v) {
    const { datos } = await datosBase(db, Number(v.datos_base_id));
    const P = Array.from({ length: 12 }, () => datos.L.map(() => Array(7).fill(0)));
    const U = datos.units;
    for (const r of (await db.query('SELECT linea, unidad, mes, valor FROM linea_presupuestal WHERE version_id = $1', [v.id])).rows)
      P[r.mes - 1][r.linea][U.indexOf(r.unidad)] += Number(r.valor);
    return { origen: 'version', descripcion: `Versión aprobada V${v.numero} · ${v.nombre} (escenario ${v.escenario_oficial || 'Moderado'})`, P, datos, anual: null };
  }
  const b = (await db.query(`SELECT b.nombre, b.contenido, b.cargado_en, u.nombre AS por FROM ejecucion_base b JOIN usuario u ON u.id = b.cargado_por WHERE b.anio = $1`, [anio])).rows[0];
  if (!b) return null;
  const c = json(b.contenido), { datos } = await datosBase(db, c.datosBaseId ?? null).catch(() => datosBase(db));
  return {
    origen: 'informe', descripcion: `Informe comparativo "${b.nombre}" (presupuesto a ${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][c.hasta - 1]} y a diciembre), cargado por ${b.por}`,
    P: mensualizar(datos, c.anual, { aLaFecha: c.aLaFecha, hasta: c.hasta }), datos, anual: c.anual, cargadoEn: b.cargado_en
  };
}

const mapas = new Map();
let base0;
/** Base 2026 de la instalación (datos/base2026.json), que trae el reparto del auxiliar. */
const baseInstalada = () => { if (base0 === undefined) { try { base0 = JSON.parse(readFileSync(new URL('../../datos/base2026.json', import.meta.url))); } catch { base0 = null; } } return base0; };
/**
 * Reparto cuenta y centro de costos → línea y unidad: el de los datos base o, si se cargaron sin el
 * auxiliar (sitio de pruebas), el de la base 2026 de la instalación cuando las líneas coinciden.
 */
const mapaDe = datos => {
  if (!mapas.has(datos)) {
    if (mapas.size > 4) mapas.clear();
    const f = baseInstalada(), igual = f && f.LN?.length === datos.LN?.length && f.LN.every((n, i) => n === datos.LN[i]);
    mapas.set(datos, mapaDesdeBase(datos) || (igual ? mapaDesdeBase(f) : null));
  }
  return mapas.get(datos);
};

/** Clasifica los meses cargados del año. */
async function realDelAnio(db, anio, base, datos) {
  const filas = (await db.query(`SELECT m.mes, m.nombre, m.forma, m.con_cc, m.filas, m.cargado_en, u.nombre AS por FROM ejecucion_mes m JOIN usuario u ON u.id = m.cargado_por WHERE m.anio = $1 ORDER BY m.mes`, [anio])).rows;
  const mapa = mapaDe(datos);
  if (!mapa) falla(NO_ENCONTRADO, 'No hay reparto de cuentas y centros de costos para estos datos base (ni en los datos ni en datos/base2026.json), que se necesita para clasificar el balance');
  const anual = base ? base.P.reduce((acc, Pm) => acc.map((f, li) => f.map((x, u) => x + Pm[li][u])), datos.L.map(() => Array(7).fill(0))) : datos.L.map(l => l[3]);
  const part = participacion(anual, datos);
  const R = Array(12).fill(null), meses = [], detalle = Array(12).fill(null), sin = Array(12).fill(null);
  const saldos = [];
  for (const r of filas) {
    const crudo = json(r.filas), f = crudo.map(([cuenta, cc, movimiento, nombre, nombreCC]) => ({ cuenta, cc, movimiento, nombre, nombreCC }));
    const x = clasificarBalance(f, datos, mapa, part);
    R[r.mes - 1] = x.real; detalle[r.mes - 1] = x.detalle; sin[r.mes - 1] = x.sinClasificar;
    if (r.mes > 1 && crudo.some(c => c[5] != null)) {
      const xp = clasificarBalance(crudo.map(([cuenta, cc, , nombre, nombreCC, ant]) => ({ cuenta, cc, movimiento: ant || 0, nombre, nombreCC })), datos, mapa, part);
      saldos.push({ mes: r.mes, previo: xp.real, detalle: xp.detalle });
    }
    meses.push({ mes: r.mes, nombre: r.nombre, forma: r.forma, conCC: r.con_cc !== false, cargadoEn: r.cargado_en, cargadoPor: r.por, filas: f.length,
      total: x.total, sinClasificar: x.totalSinClasificar, nSinClasificar: x.sinClasificar.length, aparte: x.aparte });
  }
  /* Meses sin balance antes de uno que trae saldo anterior: se estiman con ese saldo (acumulado desde enero) */
  const estimados = completarConSaldoAnterior(R, saldos, base?.P);
  return { R, meses, detalle, sin, mapa, estimados, saldos };
}

/** Años con algo para mostrar: ejercicios con versión aprobada, bases cargadas y meses cargados. */
export async function anios(db, actor) {
  exigir(actor, M, 'ver');
  const r = await db.query(`SELECT ejercicio AS a FROM version WHERE estado = 'APROBADA' UNION SELECT anio FROM ejecucion_base UNION SELECT anio FROM ejecucion_mes UNION SELECT anio FROM ejercicio ORDER BY 1 DESC`);
  return r.rows.map(x => Number(x.a));
}

/** Todo lo que necesita el tablero: base mensual, real mensual y meses cargados (sin detalle sensible). */
export async function tablero(db, actor, anio) {
  exigir(actor, M, 'ver'); anioValido(anio);
  const base = await baseDelAnio(db, anio);
  const datos = base?.datos || (await datosBase(db)).datos;
  const { R, meses, estimados } = await realDelAnio(db, anio, base, datos);
  const sensible = veDetalleSensible(actor, M);
  return {
    anio, base: base ? { origen: base.origen, descripcion: base.descripcion } : null, estimados,
    lineas: { L: datos.L.map(([b, c]) => [b, c]), LN: datos.LN, units: datos.units, names: datos.names },
    P: base?.P || null, R, meses: sensible ? meses : meses.map(({ nSinClasificar, ...x }) => x), sensible
  };
}

const aadTerceros = (anio, mes) => `ejecucion_mes:${anio}-${mes}:terceros`;

/**
 * Terceros del año acumulados en los meses cargados hasta `hasta`: Map "cc|cuenta" → Map nit → { nit, nombre, valor }.
 * `conAnterior`: suma también el saldo anterior del primer mes cargado (lo acumulado desde enero), para tener el año
 * completo aunque solo se haya subido el último balance.
 */
export async function tercerosDelAnio(db, anio, { hasta = 12, conAnterior = false } = {}) {
  const filas = (await db.query('SELECT mes, terceros, terceros_iv, terceros_etiqueta FROM ejecucion_mes WHERE anio = $1 AND mes <= $2 AND terceros IS NOT NULL ORDER BY mes', [anio, hasta])).rows;
  const acc = new Map(); let primero = true, meses = 0;
  for (const r of filas) {
    const xs = descifrar({ cifrado: r.terceros, iv: r.terceros_iv, etiqueta: r.terceros_etiqueta }, aadTerceros(anio, r.mes));
    if (!xs) continue;
    meses++;
    for (const [cuenta, cc, nit, nombre, mov, ant] of xs) {
      const k = `${cc || ''}|${cuenta}`; let m = acc.get(k); if (!m) acc.set(k, (m = new Map()));
      const t = m.get(nit) || { nit, nombre, valor: 0 }; if (!t.nombre && nombre) t.nombre = nombre;
      t.valor += (mov || 0) + (conAnterior && primero ? ant || 0 : 0); m.set(nit, t);
    }
    primero = false;
  }
  return { porCuenta: acc, meses };
}

/**
 * Lo causado a cada tercero en el año, por rubro y mes, a partir de los balances de prueba por NIT cargados en Ejecución.
 * Cada movimiento clasificado (línea, unidad, centro de costos, cuenta) se reparte entre los terceros de esa cuenta en
 * ese mes según su movimiento. Sin nómina ni cátedra (no son proveedores) ni ingresos. Si el primer mes cargado trae el
 * saldo anterior, lo de los meses previos va en una columna aparte («antes»). `unidad` = índice de unidad o null (todas).
 */
export async function proveedoresDelAnio(db, anio, { unidad = null, max = 60 } = {}) {
  const base = await baseDelAnio(db, anio), datos = base?.datos || (await datosBase(db)).datos;
  const { detalle, saldos } = await realDelAnio(db, anio, base, datos);
  const filas = (await db.query('SELECT mes, terceros, terceros_iv, terceros_etiqueta FROM ejecucion_mes WHERE anio = $1 AND terceros IS NOT NULL ORDER BY mes', [anio])).rows;
  const porMes = Array(12).fill(null), antes = new Map(); let mesAntes = null;
  for (const r of filas) {
    const xs = descifrar({ cifrado: r.terceros, iv: r.terceros_iv, etiqueta: r.terceros_etiqueta }, aadTerceros(anio, r.mes)); if (!xs) continue;
    const m = new Map();
    for (const [cuenta, cc, nit, nombre, mov, ant] of xs) {
      const k = `${cc || ''}|${cuenta}`;
      if (mov) { let t = m.get(k); if (!t) m.set(k, (t = new Map())); const o = t.get(nit) || { nit, nombre, valor: 0 }; o.valor += mov; t.set(nit, o); }
      if (mesAntes == null && r.mes > 1 && ant) { let t = antes.get(k); if (!t) antes.set(k, (t = new Map())); const o = t.get(nit) || { nit, nombre, valor: 0 }; o.valor += ant; t.set(nit, o); }
    }
    porMes[r.mes - 1] = m;
    if (mesAntes == null) mesAntes = r.mes > 1 && antes.size ? r.mes : 0;
  }
  const esProveedor = li => { const [bloque, cod] = datos.L[li]; return !['N', 'C', 'IB', 'DS'].includes(cod) && bloque !== 'OTROS_INGRESOS'; };
  /* rubro → nit → { nombre, meses[12], antes } */
  const acc = new Map();
  const sumar = (dets, terc, col) => {
    for (const d of dets || []) {
      if (!esProveedor(d.li) || (unidad != null && d.u !== unidad)) continue;
      const rub = datos.L[d.li][0], T = terc && (terc.get(`${d.cc || ''}|${d.cuenta}`) || terc.get(`|${d.cuenta}`));
      const ts = [...(T?.values() || [])].filter(t => Math.abs(t.valor) >= 1), tot = ts.reduce((a, t) => a + t.valor, 0);
      const partes = ts.length && Math.abs(tot) >= 1 ? ts.map(t => [t.nit, t.nombre, d.valor * t.valor / tot]) : [['', 'Sin tercero en el balance por NIT', d.valor]];
      let R = acc.get(rub); if (!R) acc.set(rub, (R = new Map()));
      for (const [nit, nombre, v] of partes) {
        const o = R.get(nit) || { nit, nombre, meses: Array(12).fill(0), antes: 0 }; if (!o.nombre && nombre) o.nombre = nombre;
        if (col === 'antes') o.antes += v; else o.meses[col] += v; R.set(nit, o);
      }
    }
  };
  for (let m = 0; m < 12; m++) if (porMes[m]) sumar(detalle[m], porMes[m], m);
  const sAntes = mesAntes ? saldos.find(x => x.mes === mesAntes) : null;
  if (sAntes) sumar(sAntes.detalle, antes, 'antes');
  const rubros = [...acc].map(([rubro, R]) => {
    const xs = [...R.values()].map(o => ({ ...o, total: o.antes + o.meses.reduce((a, x) => a + x, 0) })).filter(o => Math.abs(o.total) >= 1).sort((a, b) => b.total - a.total);
    const top = xs.slice(0, max), resto = xs.slice(max);
    if (resto.length) top.push({ nit: '', nombre: `Otros ${resto.length} terceros`, meses: Array.from({ length: 12 }, (_, m) => resto.reduce((a, o) => a + o.meses[m], 0)), antes: resto.reduce((a, o) => a + o.antes, 0), total: resto.reduce((a, o) => a + o.total, 0), n: resto.length });
    return { rubro, terceros: xs.length, proveedores: top, total: xs.reduce((a, o) => a + o.total, 0) };
  }).filter(r => Math.abs(r.total) >= 1);
  const causadoPorNit = {};
  for (const R of acc.values()) for (const o of R.values()) if (o.nit) causadoPorNit[o.nit] = (causadoPorNit[o.nit] || 0) + o.antes + o.meses.reduce((a, x) => a + x, 0);
  return { anio, meses: porMes.map(Boolean), antesDe: sAntes ? mesAntes : null, rubros, nombres: datos.names || null, causadoPorNit };
}

/** Reparte `valor` entre los terceros de la cuenta según su peso; los más pequeños se agrupan. */
export function repartirTerceros(valor, terceros, max = 40) {
  const xs = [...(terceros?.values() || [])].filter(t => Math.abs(t.valor) >= 1), tot = xs.reduce((s, t) => s + t.valor, 0);
  if (!xs.length || Math.abs(tot) < 1) return [];
  const r = xs.map(t => ({ nit: t.nit, nombre: t.nombre, valor: valor * t.valor / tot })).sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
  if (r.length <= max) return r;
  const resto = r.slice(max);
  return [...r.slice(0, max), { nit: '', nombre: `Otros ${resto.length} terceros`, valor: resto.reduce((s, t) => s + t.valor, 0) }];
}

/** Detalle de una línea por centro de costos, cuenta y tercero, acumulado a `hasta` (solo con el detalle sensible). */
export async function detalleLinea(db, actor, anio, { linea, hasta = 12, unidad = null }) {
  exigir(actor, M, 'ver');
  if (!veDetalleSensible(actor, M)) falla(NO_AUTORIZADO, 'El detalle por centro de costos y cuenta requiere el detalle sensible del módulo Ejecución');
  const base = await baseDelAnio(db, anio), datos = base?.datos || (await datosBase(db)).datos;
  if (!Number.isInteger(linea) || linea < 0 || linea >= datos.L.length) falla(DATOS_INVALIDOS, 'Línea inválida');
  const { detalle, mapa } = await realDelAnio(db, anio, base, datos);
  const acc = new Map();
  for (let m = 0; m < Math.min(12, hasta); m++) for (const d of detalle[m] || []) {
    if (d.li !== linea || (unidad != null && d.u !== unidad)) continue;
    const k = `${d.cc}|${d.cuenta}`, a = acc.get(k) || { cc: d.cc, cuenta: d.cuenta, valor: 0, meses: Array(12).fill(0) };
    a.valor += d.valor; a.meses[m] += d.valor; acc.set(k, a);
  }
  const { porCuenta } = await tercerosDelAnio(db, anio, { hasta });
  return [...acc.values()].filter(a => Math.abs(a.valor) >= 1).map(a => ({ ...a, nombreCC: mapa.nombresCC.get(a.cc) || '', nombreCuenta: mapa.nombresCuenta.get(a.cuenta) || '',
    terceros: repartirTerceros(a.valor, porCuenta.get(`${a.cc || ''}|${a.cuenta}`) || porCuenta.get(`|${a.cuenta}`)) }))
    .sort((x, y) => Math.abs(y.valor) - Math.abs(x.valor));
}

/**
 * Lo causado a proveedores (terceros) en el año, por rubro, mes y total, de los balances por NIT cargados.
 * Solo con el detalle sensible de Ejecución. `unidad` = índice de la unidad, o vacío para todas.
 */
const cacheProv = new Map();
export async function proveedores(db, actor, anio, { unidad = '' } = {}) {
  exigir(actor, M, 'ver'); anioValido(anio);
  if (!veDetalleSensible(actor, M)) falla(NO_AUTORIZADO, 'El detalle por proveedor requiere el detalle sensible del módulo Ejecución');
  const u = unidad === '' || unidad == null ? null : Number(unidad);
  if (u != null && !(Number.isInteger(u) && u >= 0 && u < 20)) falla(DATOS_INVALIDOS, 'Unidad inválida');
  const marca = (await db.query('SELECT count(*)::int AS n, max(cargado_en) AS en FROM ejecucion_mes WHERE anio = $1 AND terceros IS NOT NULL', [anio])).rows[0];
  const egresos = await egresosDelAnio(db, anio);
  if (!marca?.n) return { anio, meses: Array(12).fill(false), antesDe: null, rubros: [], egresos: resumenEgresos(egresos, {}) };
  const clave = `${anio}|${u}|${marca.n}|${new Date(marca.en).getTime()}`;
  if (!cacheProv.has(clave)) { if (cacheProv.size > 20) cacheProv.clear(); cacheProv.set(clave, await proveedoresDelAnio(db, anio, { unidad: u })); }
  const r = cacheProv.get(clave), causado = u == null ? r.causadoPorNit : (await proveedoresTotal(db, anio, marca)).causadoPorNit;
  const { causadoPorNit, ...resto } = r;
  return { ...resto, egresos: resumenEgresos(egresos, causado) };
}
async function proveedoresTotal(db, anio, marca) {
  const clave = `${anio}|null|${marca.n}|${new Date(marca.en).getTime()}`;
  if (!cacheProv.has(clave)) cacheProv.set(clave, await proveedoresDelAnio(db, anio, { unidad: null }));
  return cacheProv.get(clave);
}

/* ------------------------------------------------------------------ auxiliar de egresos */
const aadEgresos = (anio, mes) => `ejecucion_egreso_mes:${anio}-${mes}`;

/** Pagos del año por tercero: { meses: bool[12], cargas: [{mes, nombre, cargadoEn}], porNit: Map nit → {nit, nombre, meses[12], comprobantes} } */
export async function egresosDelAnio(db, anio) {
  const filas = (await db.query('SELECT mes, nombre, cargado_en, cifrado, iv, etiqueta FROM ejecucion_egreso_mes WHERE anio = $1 ORDER BY mes', [anio])).rows;
  const meses = Array(12).fill(false), porNit = new Map(), cargas = [];
  for (const r of filas) {
    const xs = descifrar({ cifrado: r.cifrado, iv: r.iv, etiqueta: r.etiqueta }, aadEgresos(anio, r.mes)); if (!xs) continue;
    meses[r.mes - 1] = true; cargas.push({ mes: r.mes, nombre: r.nombre, cargadoEn: r.cargado_en });
    for (const [nit, nombre, valor, comp] of xs) {
      const o = porNit.get(nit) || { nit, nombre, meses: Array(12).fill(0), comprobantes: 0 }; if (!o.nombre && nombre) o.nombre = nombre;
      o.meses[r.mes - 1] += valor; o.comprobantes += comp; porNit.set(nit, o);
    }
  }
  return { meses, cargas, porNit };
}
/** Pagado por tercero en el año frente a lo causado (gasto sin nómina) en los balances por NIT. */
const nitClave = x => String(x || '').replace(/[\s.]/g, '').replace(/-\d$/, '');
export function resumenEgresos({ meses, cargas, porNit }, causado0 = {}, max = 80) {
  const causado = {}; for (const [k, v] of Object.entries(causado0 || {})) causado[nitClave(k)] = (causado[nitClave(k)] || 0) + v;
  const xs = [...porNit.values()].map(o => ({ ...o, pagado: o.meses.reduce((a, x) => a + x, 0), causado: causado[nitClave(o.nit)] ?? null })).sort((a, b) => b.pagado - a.pagado);
  const top = xs.slice(0, max), resto = xs.slice(max);
  if (resto.length) top.push({ nit: '', nombre: `Otros ${resto.length} terceros`, meses: Array.from({ length: 12 }, (_, m) => resto.reduce((a, o) => a + o.meses[m], 0)), comprobantes: resto.reduce((a, o) => a + o.comprobantes, 0), pagado: resto.reduce((a, o) => a + o.pagado, 0), causado: null, n: resto.length });
  return { meses, cargas, terceros: xs.length, total: xs.reduce((a, o) => a + o.pagado, 0), lista: top };
}

/**
 * Sube el auxiliar de egresos: reemplaza los meses del año que trae el archivo (las filas de otros años se ignoran).
 * Guarda por mes y tercero lo pagado y el número de comprobantes, cifrado. Pide editar en Ejecución y la llave del servidor.
 */
export async function subirEgresos(db, actor, anio, { nombre, contenido }) {
  exigir(actor, M, 'editar'); anioValido(anio);
  if (!veDetalleSensible(actor, M)) falla(NO_AUTORIZADO, 'Los pagos por tercero requieren el detalle sensible del módulo Ejecución');
  if (!contenido?.length) falla(DATOS_INVALIDOS, 'El archivo está vacío');
  const n = nombreArchivo(nombre);
  const { pagos, forma } = leerEgresos(await celdasDe(n, contenido, { hojas: ['Auxiliar', 'Egresos', 'Datos'], grande: true }));
  const delAnio = pagos.filter(p => p.anio === anio);
  if (!delAnio.length) falla(DATOS_INVALIDOS, `El archivo no trae pagos de ${anio} (trae de ${[...new Set(pagos.map(p => p.anio))].join(', ')})`);
  const porMes = new Map();
  for (const p of delAnio) {
    let m = porMes.get(p.mes); if (!m) porMes.set(p.mes, (m = new Map()));
    const o = m.get(p.nit) || { nit: p.nit, nombre: p.nombre, valor: 0, comps: new Set() }; if (!o.nombre && p.nombre) o.nombre = p.nombre;
    o.valor += p.valor; o.comps.add(p.comp || `${p.mes}-${o.comps.size}`); m.set(p.nit, o);
  }
  const huella = createHash('sha256').update(contenido).digest('hex'), r2 = x => Math.round(x * 100) / 100;
  const cifrados = [...porMes].map(([mes, m]) => { const xs = [...m.values()].filter(o => Math.abs(o.valor) >= 1).map(o => [o.nit, o.nombre, r2(o.valor), o.comps.size]);
    const c = cifrar(xs, aadEgresos(anio, mes)); if (!c) falla(DATOS_INVALIDOS, 'El servidor no tiene la llave de cifrado (FINANTIA_LLAVE_NOMINA): sin ella no se guardan pagos por tercero');
    return { mes, c, n: xs.length, total: xs.reduce((a, x) => a + x[2], 0) }; });
  return db.tx(async t => {
    for (const { mes, c, n: k, total } of cifrados)
      await t.query(`INSERT INTO ejecucion_egreso_mes (anio, mes, nombre, huella, n_terceros, total, cifrado, iv, etiqueta, cargado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (anio, mes) DO UPDATE SET nombre = EXCLUDED.nombre, huella = EXCLUDED.huella, n_terceros = EXCLUDED.n_terceros, total = EXCLUDED.total, cifrado = EXCLUDED.cifrado, iv = EXCLUDED.iv, etiqueta = EXCLUDED.etiqueta, cargado_por = EXCLUDED.cargado_por, cargado_en = now()`,
        [anio, mes, n, huella, k, total, c.cifrado, c.iv, c.etiqueta, actor.id]);
    const meses = cifrados.map(x => x.mes).sort((a, b) => a - b);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'SUBIR_EGRESOS', entidad: 'ejecucion_egreso_mes', entidadId: `${anio}`, despues: { anio, nombre: n, huella, forma, meses, filas: delAnio.length } });
    return { anio, meses, filas: delAnio.length, otrosAnios: pagos.length - delAnio.length, terceros: new Set(delAnio.map(p => p.nit)).size, forma };
  });
}

export async function borrarEgresos(db, actor, anio, mes) {
  exigir(actor, M, 'editar');
  const r = (await db.query('DELETE FROM ejecucion_egreso_mes WHERE anio = $1 AND mes = $2 RETURNING nombre, huella', [anio, mes])).rows[0];
  if (!r) falla(NO_ENCONTRADO, `No hay egresos cargados para ${mes}/${anio}`);
  await registrar(db, { usuarioId: actor.id, modulo: M, accion: 'BORRAR_EGRESOS', entidad: 'ejecucion_egreso_mes', entidadId: `${anio}-${mes}`, antes: { anio, mes, ...r } });
}

/** Lo que quedó sin clasificar, acumulado a `hasta` (solo con el detalle sensible). */
export async function sinClasificar(db, actor, anio, { hasta = 12 } = {}) {
  exigir(actor, M, 'ver');
  if (!veDetalleSensible(actor, M)) falla(NO_AUTORIZADO, 'Requiere el detalle sensible del módulo Ejecución');
  const base = await baseDelAnio(db, anio), datos = base?.datos || (await datosBase(db)).datos;
  const { sin } = await realDelAnio(db, anio, base, datos);
  const acc = new Map();
  for (let m = 0; m < Math.min(12, hasta); m++) for (const s of sin[m] || []) {
    const k = `${s.cc}|${s.cuenta}`, a = acc.get(k) || { ...s, valor: 0 };
    a.valor += s.valor; acc.set(k, a);
  }
  return [...acc.values()].sort((x, y) => Math.abs(y.valor) - Math.abs(x.valor));
}

/** Sube el balance de prueba de un mes (reemplaza el anterior del mismo mes). */
export async function subirMes(db, actor, anio, mes, { nombre, contenido }) {
  exigir(actor, M, 'editar'); anioValido(anio);
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) falla(DATOS_INVALIDOS, 'Mes inválido');
  if (!contenido?.length) falla(DATOS_INVALIDOS, 'El archivo está vacío');
  const n = nombreArchivo(nombre);
  const { filas, terceros, forma, conCC, fecha } = leerBalance(await celdasDe(n, contenido, { hojas: ['Balance de prueba', 'Balance', 'BP', 'Datos'], grande: true }));
  if (fecha && (fecha.mes !== mes || fecha.anio !== anio))
    falla(DATOS_INVALIDOS, `El archivo dice que es el balance de ${MESES_LARGOS[fecha.mes - 1]} de ${fecha.anio}, pero se está subiendo como ${MESES_LARGOS[mes - 1]} de ${anio}. Elija el mes correcto.`);
  const deResultados = filas.filter(f => /^[4-7]/.test(f.cuenta) && (f.movimiento || f.anterior));
  if (!deResultados.length) falla(DATOS_INVALIDOS, 'El balance no trae movimiento en cuentas de resultados (clases 4 a 7)');
  const huella = createHash('sha256').update(contenido).digest('hex');
  return db.tx(async t => {
    const antes = (await t.query('SELECT nombre, huella FROM ejecucion_mes WHERE anio = $1 AND mes = $2', [anio, mes])).rows[0] || null;
    const r2 = x => (x == null ? null : Math.round(x * 100) / 100);
    await t.query(`INSERT INTO ejecucion_mes (anio, mes, nombre, huella, forma, con_cc, filas, cargado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (anio, mes) DO UPDATE SET nombre = EXCLUDED.nombre, huella = EXCLUDED.huella, forma = EXCLUDED.forma, con_cc = EXCLUDED.con_cc, filas = EXCLUDED.filas, cargado_por = EXCLUDED.cargado_por, cargado_en = now()`,
      [anio, mes, n, huella, forma, conCC, JSON.stringify(deResultados.map(f => [f.cuenta, f.cc, r2(f.movimiento), f.nombre || '', f.nombreCC || '', r2(f.anterior)])), actor.id]);
    /* Terceros (NIT y nombre): cifrados; sin llave del servidor no se guardan */
    const c = terceros.length ? cifrar(terceros.map(([cu, cc, nit, nom, mov, ant]) => [cu, cc, nit, nom, r2(mov), r2(ant)]), aadTerceros(anio, mes)) : null;
    await t.query('UPDATE ejecucion_mes SET terceros = $3, terceros_iv = $4, terceros_etiqueta = $5, n_terceros = $6 WHERE anio = $1 AND mes = $2',
      [anio, mes, c?.cifrado ?? null, c?.iv ?? null, c?.etiqueta ?? null, c ? terceros.length : 0]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'SUBIR_BALANCE', entidad: 'ejecucion_mes', entidadId: `${anio}-${mes}`, antes, despues: { anio, mes, nombre: n, huella, forma, conCC, filas: deResultados.length, terceros: c ? terceros.length : 0 } });
    return { anio, mes, filas: deResultados.length, forma, conCC, terceros: c ? terceros.length : 0, tercerosSinLlave: terceros.length > 0 && !c };
  });
}

export async function borrarMes(db, actor, anio, mes) {
  exigir(actor, M, 'editar');
  return db.tx(async t => {
    const r = (await t.query('DELETE FROM ejecucion_mes WHERE anio = $1 AND mes = $2 RETURNING nombre, huella', [anio, mes])).rows[0];
    if (!r) falla(NO_ENCONTRADO, `No hay balance cargado para ${mes}/${anio}`);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'BORRAR_BALANCE', entidad: 'ejecucion_mes', entidadId: `${anio}-${mes}`, antes: { anio, mes, ...r } });
  });
}

/** Sube el informe comparativo como base de comparación de un año sin versión aprobada en Finantia. */
export async function subirBase(db, actor, anio, { nombre, contenido }) {
  exigir(actor, M, 'editar'); anioValido(anio);
  if ((await db.query(`SELECT 1 FROM version WHERE ejercicio = $1 AND estado = 'APROBADA'`, [anio])).rows.length)
    falla(DATOS_INVALIDOS, `El ${anio} ya tiene una versión aprobada en Finantia: esa es la base de comparación`);
  if (!contenido?.length) falla(DATOS_INVALIDOS, 'El archivo está vacío');
  const n = nombreArchivo(nombre);
  const { id: datosBaseId, datos } = await datosBase(db);
  const c = leerComparativo(await celdasDe(n, contenido, { elegir: esHojaComparativo }), datos);
  const huella = createHash('sha256').update(contenido).digest('hex');
  return db.tx(async t => {
    await t.query(`INSERT INTO ejecucion_base (anio, nombre, huella, contenido, cargado_por) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (anio) DO UPDATE SET nombre = EXCLUDED.nombre, huella = EXCLUDED.huella, contenido = EXCLUDED.contenido, cargado_por = EXCLUDED.cargado_por, cargado_en = now()`,
      [anio, n, huella, JSON.stringify({ anual: c.anual, aLaFecha: c.aLaFecha, real: c.real, hasta: c.hasta, datosBaseId }), actor.id]);
    await registrar(t, { usuarioId: actor.id, modulo: M, accion: 'SUBIR_BASE_EJECUCION', entidad: 'ejecucion_base', entidadId: anio, despues: { anio, nombre: n, huella, hasta: c.hasta, lineas: c.lineas } });
    return { anio, hasta: c.hasta, lineas: c.lineas, faltan: c.faltan };
  });
}

export async function borrarBase(db, actor, anio) {
  exigir(actor, M, 'editar');
  const r = (await db.query('DELETE FROM ejecucion_base WHERE anio = $1 RETURNING nombre, huella', [anio])).rows[0];
  if (!r) falla(NO_ENCONTRADO, `No hay informe base cargado para ${anio}`);
  await registrar(db, { usuarioId: actor.id, modulo: M, accion: 'BORRAR_BASE_EJECUCION', entidad: 'ejecucion_base', entidadId: anio, antes: r });
}
