/**
 * Supuestos en Excel: exporta todos los supuestos editables (los del presupuesto de una versión y los de
 * Planeación académica) a un libro, y lee el libro editado para mostrar los cambios y aplicarlos.
 *
 * Cada hoja es de uno de cuatro tipos:
 *   - lista:  una fila por supuesto (Clave oculta en la columna A) y una o tres columnas de valor (escenarios);
 *   - metas:  una fila por programa con sus metas por intake (se pueden agregar y quitar programas);
 *   - otros:  otros ingresos por unidad o componente: vacío = cálculo, lleno = valor definitivo;
 *   - rubros: ajustes por rubro por línea y unidad: vacío = regla, valor definitivo o variación %, con nota.
 * Los cambios se comparan contra los valores vigentes al subir el archivo, no contra los del día en que se exportó.
 */
import { inflateRawSync } from 'node:zlib';
import { puede } from '../admin/permisos.js';
import { ErrorFinantia, falla, DATOS_INVALIDOS, NO_AUTORIZADO } from '../errores.js';
import * as PS from '../presupuesto/servicio.js';
import * as AC from '../academica/servicio.js';
import { leerXlsx, nombresHojas } from '../presupuesto/xlsx.js';
import { libro, ESTILO as S, col } from './libro.js';
import { crearModelo, ESCS, FIXED, TOPE } from '../../motor/index.js';
import { FAMILIA_AJUSTE } from '../../motor/presupuesto.js';
import { conMetas, JORNADAS, TRAMOS_FUERA, TIPOS_POSGRADO } from '../../motor/academica/index.js';

export const TAMANO_MAXIMO = 5 * 1024 * 1024;
const json = x => (typeof x === 'string' ? JSON.parse(x) : x);
const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
const norm = x => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9%]/g, '');
const espacios = x => String(x ?? '').replace(/\s+/g, ' ').trim();
const inflar = (d, max) => inflateRawSync(d, { maxOutputLength: max });

const HOJA = { leame: 'Léame', esc: 'Escenarios', val: 'Valores generales', metas: 'Metas comerciales', otros: 'Otros ingresos', rubros: 'Ajustes por rubro', pa: 'Planeación académica' };
const JOR_N = { PD: 'Presencial diurna', PN: 'Presencial nocturna', HN: 'Híbrida nocturna', HV: 'Híbrida virtual', V: 'Virtual', BD: 'Barranquilla diurna', BN: 'Barranquilla nocturna' };
const TIPO_N = { ESPECIALIZACION: 'Especialización', MAESTRIA: 'Maestría', MBA: 'MBA' };
const UNIDADES_OTROS = [0, 1, 2, 3, 4, 6]; /* URE no: su dueño es la meta de ventas */
const FAM_AJ = { C: 'cátedra (2026E × IPC × volumen y programación)', V: '2026E × IPC × volumen', VN: '2026E × IPC × nuevos', VI: 'proporcional al ingreso neto de la unidad', F: '2026E × IPC', X: '2026E × IPC', FX: 'USD × TRM' };
const MELLIZOS = [['Solo si su grupo abre', 'abiertos'], ['Siempre los dos', true], ['Uno por periodo', false]];
const repartir = (tot, w) => {
  const sw = w.reduce((a, b) => a + b, 0) || w.length, x = w.map(p => (sw === w.length && !w.some(Boolean) ? 1 : p) * tot / sw), r = x.map(Math.floor);
  let falta = Math.round(tot) - r.reduce((a, b) => a + b, 0); x.map((v, i) => [v - r[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (falta-- > 0) r[i]++; }); return r;
};

/* ---------- tipos de valor: estilo en el libro, lectura, comparación y texto ---------- */

const nf = d => new Intl.NumberFormat('es-CO', { maximumFractionDigits: d });
const TIPO = {
  pct: { s: S.pctEd, medida: '%' },
  pesos: { s: S.entEd, medida: 'pesos' },
  ent: { s: S.entEd },
  num: { s: S.decEd },
  sino: { s: S.textoEd, medida: 'Sí / No' },
  opcion: { s: S.textoEd, medida: 'lista' }
};
function texto(d, v) {
  if (v == null) return d.vacio || '(vacío)';
  if (d.tipo === 'pct') return nf(2).format(v * 100) + '%';
  if (d.tipo === 'pesos') return '$ ' + nf(0).format(Math.round(v));
  if (d.tipo === 'sino') return v ? 'Sí' : 'No';
  if (d.tipo === 'opcion') return (d.opciones.find(o => o[1] === v) || [String(v)])[0];
  return nf(d.tipo === 'ent' ? 0 : 2).format(v);
}
const celda = (d, v) => {
  if (v == null) return { v: null, s: TIPO[d.tipo].s };
  if (d.tipo === 'sino') return { v: v ? 'Sí' : 'No', s: S.textoEd };
  if (d.tipo === 'opcion') return { v: texto(d, v), s: S.textoEd };
  return { v, s: TIPO[d.tipo].s };
};
/** Número de una celda: número de Excel o texto en formato colombiano ("6,3%", "$ 1.200.000"). null = vacía; NaN = no es número. */
function numero(x) {
  if (x == null || (typeof x === 'string' && !x.trim())) return null;
  if (typeof x === 'number') return x;
  let s = String(x).replace(/[$\s]/g, ''), pct = false;
  if (s.endsWith('%')) { pct = true; s = s.slice(0, -1); }
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = s === '' ? NaN : Number(s);
  return pct ? n / 100 : n;
}
/** Lee una celda según el supuesto: { v } o { error }. */
function leerValor(d, x) {
  const vacio = x == null || (typeof x === 'string' && !x.trim());
  if (vacio) return d.vacio ? { v: null } : { error: 'está vacío' };
  if (d.tipo === 'sino') {
    const t = norm(x); if (['si', 'true', 'verdadero', '1'].includes(t)) return { v: true }; if (['no', 'false', 'falso', '0'].includes(t)) return { v: false };
    return { error: `escriba Sí o No (dice «${espacios(x)}»)` };
  }
  if (d.tipo === 'opcion') {
    const o = d.opciones.find(([t]) => norm(t) === norm(x)); return o ? { v: o[1] } : { error: `elija una de: ${d.opciones.map(o => o[0]).join(' / ')}` };
  }
  const n = numero(x);
  if (!Number.isFinite(n)) return { error: `no es un número («${espacios(x)}»)` };
  if (d.tipo === 'ent' && !Number.isInteger(Math.round(n * 1e9) / 1e9)) return { error: 'debe ser un número entero' };
  const v = d.tipo === 'ent' ? Math.round(n) : n;
  if (v < d.min || v > d.max) {
    const r = d.tipo === 'pct' ? `${texto(d, d.min)} y ${texto(d, d.max)}` : `${texto(d, d.min)} y ${texto(d, d.max)}`;
    return { error: `debe estar entre ${r}${d.tipo === 'pct' && Math.abs(v) >= 1 && Math.abs(v / 100) <= Math.max(Math.abs(d.min), Math.abs(d.max)) ? ` (¿quiso decir ${nf(2).format(v)}%?)` : ''}` };
  }
  return { v };
}
const igual = (d, a, b) => {
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== 'number' || typeof b !== 'number') return a === b;
  return Math.abs(a - b) <= (d.tipo === 'pesos' ? 0.5 : d.tipo === 'pct' ? 1e-9 : 1e-9 * Math.max(1, Math.abs(a)));
};

/* ---------- lo que hay hoy ---------- */

async function contexto(db, actor, versionId) {
  const ctx = { P: null, A: null };
  if (versionId != null && puede(actor, 'PRESUPUESTO', 'ver')) {
    const v = await PS.obtenerVersion(db, actor, versionId), sup = json(v.supuestos) || {};
    const { datos, modelo } = await PS.modeloDe(db, { ...v, supuestos: sup });
    const regla = crearModelo(datos, { ...sup, ajustesRubro: undefined }).escenario('Moderado').pyg;
    const prog = await PS.programasPosgrado(db, actor).catch(() => ({ programas: [] }));
    ctx.P = { v, sup, datos, modelo, regla, prog, names: datos.names, ej: v.ejercicio };
  }
  if (puede(actor, 'ACADEMICA', 'ver')) {
    const r = (await db.query('SELECT contenido FROM academica_entrada WHERE tipo = $1', ['supuestos'])).rows[0];
    const G = AC.alDiaTasas((r && json(r.contenido)) || {}), D = AC.SUPUESTOS_POR_DEFECTO;
    const E = { ...D, ...G }, PG = { ...D.posgrado, ...(G.posgrado || {}) };
    for (const k of ['desercionBloque', 'enCurso', 'maxAnio']) PG[k] = { ...D.posgrado[k], ...((G.posgrado || {})[k] || {}) };
    ctx.A = { G, E, PG };
  }
  return ctx;
}

/* Hoja Escenarios: supuestos de cada escenario (Pesimista, Moderado, Optimista) */
function defsEscenarios(P) {
  const L = [], ej = P.ej, n = P.names;
  const f = (clave, grupo, supuesto, detalle, tipo, min, max, medida) => L.push({ clave, grupo, supuesto, detalle, tipo, min, max, medida: medida || TIPO[tipo].medida || '' });
  f('price', 'Precios e inflación', 'Incremento de matrícula', '', 'pct', -0.5, 1);
  f('ipc', 'Precios e inflación', 'IPC', '', 'pct', -0.5, 1);
  f('sm', 'Precios e inflación', 'Incremento del SMMLV', '', 'pct', -0.5, 1);
  f('cump', 'Metas y descuento', 'Cumplimiento de metas de nuevos', '', 'pct', 0, 3);
  f('cumpURE', 'Metas y descuento', 'Cumplimiento meta URE', '', 'pct', 0, 3);
  f('dpp', 'Metas y descuento', 'Ajuste del descuento', 'puntos porcentuales', 'pct', -0.5, 0.5);
  n.forEach((u, i) => f(`des.${i}`, 'Deserción de antiguos', 'Deserción de antiguos', u, 'pct', 0, 1));
  n.forEach((u, i) => f(`dNew.${i}`, 'Variación de estudiantes nuevos', 'Variación de estudiantes nuevos (unidades sin metas por intake)', u, 'pct', -1, 5));
  n.forEach((u, i) => f(`catAdj.${i}`, 'Ajuste de cátedra', 'Ajuste de cátedra', u, 'pct', -1, 5));
  for (let i = 0; i < 5; i++) f(`trm.${i}`, 'TRM', 'TRM', String(ej + i), 'num', 500, 50000, 'pesos por dólar');
  for (const [k, t] of [['ipc', 'IPC'], ['sm', 'Incremento del SMMLV'], ['g', 'Crecimiento de estudiantes'], ['dd', 'Variación del descuento (puntos porcentuales)']])
    for (let i = 0; i < 4; i++) f(`lr.${k}.${i}`, `Proyección ${ej + 1}–${ej + 4}`, t, String(ej + 1 + i), 'pct', -0.5, 1);
  for (const [k, t] of [['fS', 'Descuento de fundadores Sabaneta'], ['fB', 'Descuento de fundadores Barranquilla']])
    for (let i = 0; i < 4; i++) f(`lr.${k}.${i}`, 'Política de fundadores', t, `quien entra en ${ej + 1 + i}`, 'pct', 0, 0.95);
  f('gruposTC', 'Docencia', 'Profesor TC adicional: grupos al año (modelo normal)', '', 'ent', 0, 40, 'grupos');
  f('gruposTCVdia', 'Docencia', 'Profesor TC adicional: grupos del día al año (Vértice)', '', 'ent', 0, 40, 'grupos');
  f('nucleosTCVnoche', 'Docencia', 'Profesor TC adicional: núcleos de la noche al año (Vértice)', '', 'ent', 0, 40, 'núcleos');
  for (const [k, t] of [['pres', 'Presencial'], ['virt', 'Virtual'], ['baq', 'Barranquilla']]) f(`tope.${k}`, 'Docencia', 'Tope de estudiantes por grupo', t, 'ent', 5, 200, 'estudiantes');
  return L.map(d => ({ ...d, act: ESCS.map(e => valorEsc(P.modelo.params[e], d.clave)) }));
}
function valorEsc(p, clave) {
  const [a, b, c] = clave.split('.');
  if (a === 'tope') return TOPE(p)[b];
  if (a === 'lr') return (p.lr?.[b] ?? FIXED.fundDef[b])[Number(c)];
  if (b == null) return p[a] ?? 0;
  return p[a][Number(b)];
}
function ponerEsc(cam, p, clave, x) {
  const [a, b, c] = clave.split('.');
  if (a === 'tope') (cam.tope ??= { ...TOPE(p) })[b] = x;
  else if (a === 'lr') { cam.lr ??= clone(p.lr); (cam.lr[b] ??= [...(p.lr?.[b] ?? FIXED.fundDef[b])])[Number(c)] = x; }
  else if (b == null) cam[a] = x;
  else (cam[a] ??= [...p[a]])[Number(b)] = x;
}

/* Hoja Valores generales: un solo valor para los tres escenarios */
function defsValores(P) {
  return [
    { clave: 'ure', grupo: 'Metas', supuesto: 'Meta de ventas de URE (ingreso bruto)', detalle: '', tipo: 'pesos', min: 0, max: 1e12, act: [P.sup.metas?.ure ?? FIXED.ure.meta] },
    { clave: 'esicVentas', grupo: 'Participación ESIC', supuesto: 'Ventas de pregrado de ESIC', detalle: '', tipo: 'pesos', min: 0, max: 1e12, act: [P.sup.esicVentas ?? FIXED.esic.ventas] },
    { clave: 'esicPct', grupo: 'Participación ESIC', supuesto: 'Participación de CEIPA en las ventas de ESIC', detalle: '', tipo: 'pct', min: 0, max: 1, act: [P.sup.esicPct ?? FIXED.esic.pct] }
  ].map(d => ({ ...d, medida: TIPO[d.tipo].medida }));
}

/* Hoja Planeación académica */
function defsAcademica(A) {
  const L = [];
  const f = (clave, grupo, supuesto, detalle, tipo, min, max, extra = {}) => L.push({ clave, grupo, supuesto, detalle, tipo, min, max, medida: extra.medida || TIPO[tipo].medida || '', ...extra });
  for (const j of JORNADAS) f(`desercion.${j}`, 'Tasas por jornada', 'Deserción por periodo', `${j} · ${JOR_N[j]}`, 'pct', 0, 1);
  for (const j of JORNADAS) f(`perdida.${j}`, 'Tasas por jornada', 'Pérdida de núcleos', `${j} · ${JOR_N[j]}`, 'pct', 0, 1);
  for (const j of JORNADAS) f(`minimo.${j}`, 'Tasas por jornada', 'Mínimo de estudiantes para abrir un grupo', `${j} · ${JOR_N[j]}`, 'ent', 1, 500, { medida: 'estudiantes' });
  for (const u of ['Sabaneta', 'Barranquilla']) f(`desercionNuevo.${u}`, 'Tasas por jornada', 'Deserción de los nuevos en su primer periodo', u, 'pct', 0, 1);
  f('pausa', 'Reserva y regreso', 'Reserva (pausa) por periodo', '', 'pct', 0, 1);
  f('recuperacion', 'Reserva y regreso', 'Recuperación de una sola vez (si no hay regreso por tiempo)', '', 'pct', 0, 1);
  for (const t of TRAMOS_FUERA) f(`regresoPorTiempo.${t}`, 'Reserva y regreso', 'Regreso por periodo según el tiempo por fuera', `${t} periodos por fuera`, 'pct', 0, 1, { vacio: '(medido en la historia)', medida: '% · vacío = medido' });
  f('ventana', 'Simulación', 'Núcleos pendientes que puede tomar (ventana)', '', 'ent', 1, 10, { medida: 'núcleos' });
  f('replicas', 'Simulación', 'Réplicas de la simulación', '', 'ent', 1, 200, { medida: 'réplicas' });
  f('crecimiento', 'Metas', 'Crecimiento anual de las metas después del año objetivo', '', 'pct', -0.5, 0.99);
  f('hibridasJuntas', 'Reglas de programación', 'La híbrida virtual (HV) y la híbrida nocturna (HN) se programan en los mismos grupos', '', 'sino');
  f('nocturnaBarranquillaPropia', 'Reglas de programación', 'El nocturno de Barranquilla toma los núcleos comunes en grupos propios (BN)', '', 'sino');
  f('mellizos', 'Reglas de programación', 'Mellizos (núcleos de 4 créditos que se cursan de a dos)', '', 'opcion', null, null, { opciones: MELLIZOS });
  for (const u of ['Sabaneta', 'Barranquilla']) f(`valorFacturado.${u}`, 'Valor de matrícula', 'Bruto facturado por matrícula del año base', u, 'pesos', 0, 1e9, { vacio: '(historial)', medida: 'pesos · vacío = historial' });
  for (const u of ['Sabaneta', 'Barranquilla']) f(`notasCredito.${u}`, 'Valor de matrícula', 'Notas crédito (% del neto facturado)', u, 'pct', 0, 0.5);
  for (const t of TIPOS_POSGRADO) f(`posgrado.desercionBloque.${t}`, 'Posgrado', 'Deserción entre bloques', TIPO_N[t], 'pct', 0, 1);
  for (const t of TIPOS_POSGRADO) f(`posgrado.enCurso.${t}`, 'Posgrado', 'Núcleos del bloque en curso', TIPO_N[t], 'ent', 0, 40, { medida: 'núcleos' });
  for (const t of TIPOS_POSGRADO) f(`posgrado.maxAnio.${t}`, 'Posgrado', 'Máximo de núcleos por año', TIPO_N[t], 'ent', 0, 40, { medida: 'núcleos' });
  f('posgrado.recuperacion', 'Posgrado', 'Regreso de la reserva', '', 'pct', 0, 1);
  f('posgrado.tope', 'Posgrado', 'Tope de grupo', '', 'ent', 1, 500, { medida: 'estudiantes' });
  f('posgrado.minimo', 'Posgrado', 'Mínimo para abrir un grupo', '', 'ent', 1, 500, { medida: 'estudiantes' });
  return L.map(d => ({ ...d, act: [valorPA(A, d.clave)] }));
}
function valorPA(A, clave) {
  const k = clave.split('.');
  if (k[0] === 'posgrado') return k.length === 3 ? A.PG[k[1]]?.[k[2]] ?? null : A.PG[k[1]] ?? null;
  if (k.length === 2) return A.E[k[0]]?.[k[1]] ?? null;
  return A.E[k[0]] ?? null;
}
function ponerPA(A, nuevo, clave, x) {
  const k = clave.split('.');
  if (k[0] === 'posgrado') {
    nuevo.posgrado = { ...(nuevo.posgrado || {}) };
    if (k.length === 3) nuevo.posgrado[k[1]] = { ...A.PG[k[1]], ...(nuevo.posgrado[k[1]] || {}), [k[2]]: x }; else nuevo.posgrado[k[1]] = x;
    return;
  }
  if (k.length === 1) { nuevo[k[0]] = x; return; }
  const o = { ...(A.E[k[0]] || {}), ...(nuevo[k[0]] || {}), [k[1]]: x };
  if (k[0] === 'regresoPorTiempo') { for (const t of Object.keys(o)) if (o[t] == null) delete o[t]; nuevo[k[0]] = Object.keys(o).length ? o : null; return; }
  nuevo[k[0]] = o;
}

/* Metas comerciales: tabla por programa e intake (la misma de Supuestos › Ingresos y metas comerciales) */
const GRUPOS_METAS = [
  { id: 'Sabaneta', nombre: 'Pregrado Sabaneta', n: 5 }, { id: 'Barranquilla', nombre: 'Pregrado Barranquilla', n: 5 },
  { id: 'ESPECIALIZACION', nombre: 'Especializaciones', n: 2, pos: true, tipos: ['ESPECIALIZACION'] }, { id: 'MAESTRIA', nombre: 'Maestrías y MBA', n: 1, pos: true, tipos: ['MAESTRIA', 'MBA'] }
];
function tablasMetas(P) {
  const { sup, modelo, prog } = P, metas = modelo.metas;
  const T = conMetas({ metas: { Sabaneta: metas[0] || FIXED.metas[0].meta, Barranquilla: metas[6] || FIXED.metas[6].meta } }).metasPrograma;
  const out = {};
  for (const u of ['Sabaneta', 'Barranquilla']) out[u] = clone(sup.metasPrograma?.[u]) || (T[u] || []).filter(q => q.programa).map(q => ({ programa: q.programa, metas: q.metas.map(x => Math.round(x)) }));
  for (const [g, k] of [['ESPECIALIZACION', 1], ['MAESTRIA', 2]]) {
    const guard = sup.metasPosgrado?.[g]; if (guard) { out[g] = clone(guard); continue; }
    const L = (prog.programas || []).filter(p => (g === 'ESPECIALIZACION' ? p.tipo === 'ESPECIALIZACION' : p.tipo !== 'ESPECIALIZACION'));
    if (!L.length) { out[g] = []; continue; }
    const tot = metas[k] || FIXED.metas[k].meta, cols = tot.map(t => repartir(t, L.map(p => p.nuevos)));
    out[g] = L.map((p, i) => ({ programa: p.programa, tipo: p.tipo, metas: cols.map(c => c[i]) }));
  }
  return out;
}

/* Otros ingresos: por unidad o por componente (cuando la unidad los tiene) */
function defsOtros(P) {
  const r = P.modelo.run(P.modelo.params.Moderado).units, O = P.sup.ingresosOtros || {}, H = P.datos.H, L = [];
  for (const i of UNIDADES_OTROS) {
    const u = r[i]; if (!(u.parte < 1)) continue;
    const s = 1 - u.parte, o = O[i];
    if (u.compOtros) for (const c of u.compOtros) { const x = o?.componentes?.[c.k]; L.push({ clave: `${i}|${c.k}`, u: i, k: c.k, unidad: P.names[i], comp: c.k, b26: c.b26, cb: c.ibCalc, cd: c.dCalc, act: x ? { bruto: x.bruto, desc: x.desc } : null }); }
    else L.push({ clave: String(i), u: i, k: null, unidad: P.names[i], comp: '(toda la unidad)', b26: H.IB[i] * s, cb: u.IBmodelo * s, cd: u.descOtros ?? u.descModelo, act: o && o.bruto != null ? { bruto: o.bruto, desc: o.desc } : null });
  }
  return L;
}

/* Ajustes por rubro: cada costo y gasto (menos la nómina, que sale del plan por persona) por unidad */
function defsRubros(P) {
  const { datos, regla } = P, A = P.sup.ajustesRubro || {}, L = [];
  for (let u = 0; u < P.names.length; u++) {
    const lineas = datos.L.map((l, li) => [l, li]).filter(([l, li]) => FAMILIA_AJUSTE[l[1]] && l[1] !== 'N' && (l[3][u] || regla.units[u].ln[li] || A[`${li}.${u}`]))
      .sort((x, y) => x[0][0].localeCompare(y[0][0]) || datos.LN[x[1]].localeCompare(datos.LN[y[1]]));
    for (const [l, li] of lineas) {
      const k = `${li}.${u}`;
      L.push({ clave: k, unidad: P.names[u], bloque: String(l[0]).toLowerCase().replace(/_/g, ' ').replace(/^./, x => x.toUpperCase()), rubro: datos.LN[li], regla: FAM_AJ[l[1]] || FAM_AJ[FAMILIA_AJUSTE[l[1]]] || '', e26: l[3][u], r0: regla.units[u].ln[li], act: A[k] ? { ...A[k] } : null });
    }
  }
  return L;
}

/* ---------- exportar ---------- */

const ENC = {
  esc: ['Clave', 'Grupo', 'Supuesto', 'Detalle', 'Medida', ...ESCS.map(e => `${e} ✎`)],
  val: ['Clave', 'Grupo', 'Supuesto', 'Detalle', 'Medida', 'Valor ✎'],
  metas: ['Unidad', 'Programa', 'Tipo', 'Intake 1 ✎', 'Intake 2 ✎', 'Intake 3 ✎', 'Intake 4 ✎', 'Intake 5 ✎', 'Total'],
  otros: ['Clave', 'Unidad', 'Componente', 'Bruto 2026E', 'Cálculo: bruto Moderado', 'Cálculo: descuento', 'Definitivo: bruto Moderado ✎', 'Definitivo: descuento ✎'],
  rubros: ['Clave', 'Unidad', 'Bloque', 'Rubro', 'Regla', 'Ejecutado 2026E', 'Presupuesto por regla (Moderado)', 'Valor definitivo ✎', 'Variación % sobre la regla ✎', 'Nota ✎']
};
const enc = h => h.map(v => ({ v, s: S.encabezado }));

function hojaLista(nombre, defs, encabezado) {
  const filas = [enc(encabezado)], listas = [];
  let g = null;
  for (const d of defs) {
    if (d.grupo !== g) { g = d.grupo; filas.push([null, { v: g, s: S.grupo }]); }
    filas.push([d.clave, d.grupo, d.supuesto, d.detalle, d.medida, ...d.act.map(v => celda(d, v))]);
    const ref = c => `${col(5 + c)}${filas.length}`;
    if (d.tipo === 'sino') d.act.forEach((_, c) => listas.push({ ref: ref(c), opciones: ['Sí', 'No'] }));
    if (d.tipo === 'opcion') d.act.forEach((_, c) => listas.push({ ref: ref(c), opciones: d.opciones.map(o => o[0]) }));
  }
  return { nombre, filas, anchos: [14, 26, 58, 28, 18, ...encabezado.slice(5).map(() => 14)], ocultas: [0], fijar: 1, listas };
}

export async function exportar(db, actor, { versionId = null } = {}) {
  const ctx = await contexto(db, actor, versionId);
  if (!ctx.P && !ctx.A) falla(NO_AUTORIZADO, 'No tiene acceso a Presupuesto ni a Planeación académica');
  const { P, A } = ctx, hoy = new Date(), hojas = [];
  const leame = [[{ v: 'Supuestos de Finantia', s: S.titulo }], [],
    ['Exportado', hoy.toISOString().slice(0, 16).replace('T', ' ') + ' (UTC)'],
    ...(P ? [['Versión del presupuesto', `V${P.v.numero} · ${P.v.nombre} (${P.v.estado.toLowerCase().replace('_', ' ')})`], ['Identificador de la versión', Number(P.v.id)], ['Ejercicio', P.ej]] : []),
    [], [{ v: 'Cómo se usa', s: S.grupo }],
    ['1.', 'Cambie solo las celdas de fondo naranja claro: son las columnas marcadas con ✎. Las demás columnas son de referencia.'],
    ['2.', 'Los porcentajes van como porcentaje (escriba 6,5% o 0,065). Los valores en pesos van completos, sin millones.'],
    ['3.', 'No cambie los nombres de las hojas ni el orden de las columnas. La columna A de algunas hojas está oculta: identifica cada supuesto.'],
    ['4.', 'En Metas comerciales puede agregar o quitar programas (filas). En las demás hojas no se agregan filas.'],
    ['5.', 'Otros ingresos: en blanco, la línea sale del cálculo; con un bruto, ese es el valor definitivo del escenario Moderado. Ajustes por rubro: en blanco, la regla; escriba un valor definitivo o una variación % (no los dos) y la nota, que es obligatoria.'],
    ['6.', 'Suba el archivo en Finantia › Supuestos › «Subir Excel editado». Antes de aplicar se muestra cada cambio con su valor actual y el nuevo; nada cambia hasta que se confirme. Los cambios se comparan con los valores vigentes al subirlo.'],
    [], [{ v: 'Lo que no está en este libro', s: S.grupo }],
    ['', 'Nómina por cargo (se carga en Presupuesto), calendario académico y cohortes de posgrado, equivalencias y grupos compartidos de núcleos, facturación por programa y planta docente (se cargan como archivo), y la programación optimizada (botones de Costo de prestación).']];
  hojas.push({ nombre: HOJA.leame, filas: leame, anchos: [26, 110] });
  if (P) {
    hojas.push(hojaLista(HOJA.esc, defsEscenarios(P), ENC.esc));
    hojas.push(hojaLista(HOJA.val, defsValores(P), ENC.val));
    const T = tablasMetas(P), fm = [enc(ENC.metas)];
    for (const g of GRUPOS_METAS) for (const q of T[g.id] || []) {
      const r = fm.length + 1;
      fm.push([g.nombre, { v: q.programa, s: S.textoEd }, g.pos ? { v: TIPO_N[q.tipo] || q.tipo, s: S.textoEd } : null,
        ...[0, 1, 2, 3, 4].map(k => (k < g.n ? { v: q.metas[k] ?? 0, s: S.entEd } : null)), { f: `SUM(D${r}:H${r})`, v: q.metas.reduce((a, b) => a + (b || 0), 0), s: S.ent }]);
    }
    hojas.push({ nombre: HOJA.metas, filas: fm, anchos: [24, 52, 16, 12, 12, 12, 12, 12, 12], fijar: 1, listas: [{ ref: `C2:C${Math.max(2, fm.length + 40)}`, opciones: Object.values(TIPO_N) }, { ref: `A2:A${Math.max(2, fm.length + 40)}`, opciones: GRUPOS_METAS.map(g => g.nombre) }] });
    const fo = [enc(ENC.otros)];
    for (const d of defsOtros(P)) fo.push([d.clave, d.unidad, d.comp, { v: d.b26, s: S.ent }, { v: d.cb, s: S.ent }, { v: d.cd, s: S.pct }, { v: d.act?.bruto ?? null, s: S.entEd }, { v: d.act?.desc ?? null, s: S.pctEd }]);
    hojas.push({ nombre: HOJA.otros, filas: fo, anchos: [10, 26, 44, 16, 18, 14, 20, 16], ocultas: [0], fijar: 1 });
    const fr = [enc(ENC.rubros)];
    for (const d of defsRubros(P)) fr.push([d.clave, d.unidad, d.bloque, d.rubro, d.regla, { v: d.e26, s: S.ent }, { v: d.r0, s: S.ent },
      { v: d.act?.modo === 'valor' ? d.act.valor : null, s: S.entEd }, { v: d.act?.modo === 'pct' ? d.act.valor : null, s: S.pctEd }, { v: d.act?.nota ?? null, s: S.textoEd }]);
    hojas.push({ nombre: HOJA.rubros, filas: fr, anchos: [10, 22, 22, 44, 30, 16, 18, 18, 16, 40], ocultas: [0], fijar: 1 });
  }
  if (A) hojas.push(hojaLista(HOJA.pa, defsAcademica(A), ENC.val));
  const ym = `${hoy.getUTCFullYear()}${String(hoy.getUTCMonth() + 1).padStart(2, '0')}`;
  const nombre = P ? `CEIPA_Supuestos_Presupuesto${P.ej}_v${P.v.numero}_${ym}.xlsx` : `CEIPA_Supuestos_PlaneacionAcademica_v1_${ym}.xlsx`;
  return { descarga: { nombre, contenido: libro(hojas) } };
}

/* ---------- importar ---------- */

async function leerLibro(bytes) {
  let nombres;
  try { nombres = await nombresHojas(bytes, inflar); } catch (e) { falla(DATOS_INVALIDOS, `El archivo no se pudo leer como Excel (.xlsx): ${e.message}`); }
  const hojas = {};
  for (const [k, n] of Object.entries(HOJA)) {
    const real = nombres.find(x => norm(x) === norm(n));
    hojas[k] = real ? await leerXlsx(bytes, inflar, { hojas: [real] }) : null;
  }
  return hojas;
}
const encabezadoOk = (fila, esperado) => esperado.every((h, i) => norm(String(fila?.[i] ?? '').replace('✎', '')) === norm(h.replace('✎', '')));

/**
 * Lee el libro editado y devuelve los cambios frente a lo vigente; con `aplicar`, los guarda (todo o nada si hay errores).
 * @returns {{ cambios: Array<{hoja, supuesto, detalle, antes, despues}>, errores: Array<{hoja, donde, mensaje}>, avisos: string[], aplicado: boolean }}
 */
export async function importar(db, actor, { versionId = null, contenido, aplicar = false }) {
  if (!contenido || !contenido.length) falla(DATOS_INVALIDOS, 'El archivo está vacío');
  const ctx = await contexto(db, actor, versionId), { P, A } = ctx;
  if (!P && !A) falla(NO_AUTORIZADO, 'No tiene acceso a Presupuesto ni a Planeación académica');
  const H = await leerLibro(contenido);
  const cambios = [], errores = [], avisos = [];
  const err = (hoja, donde, mensaje) => errores.push({ hoja, donde, mensaje });
  const cam = (hoja, supuesto, detalle, antes, despues) => cambios.push({ hoja, supuesto, detalle, antes, despues });

  /* versión de la que salió el archivo */
  const idArchivo = (H.leame || []).find(f => norm(f[0]) === norm('Identificador de la versión'))?.[1];
  if (P && idArchivo != null && Number(idArchivo) !== Number(P.v.id)) avisos.push(`El archivo se exportó de otra versión del presupuesto; los cambios se comparan con V${P.v.numero} · ${P.v.nombre}, que es la que se va a modificar.`);

  /* hojas de lista: Escenarios, Valores generales, Planeación académica */
  const lista = (k, defs, encabezado, alCambio) => {
    const filas = H[k];
    if (!filas) { avisos.push(`No se encontró la hoja «${HOJA[k]}»: sus supuestos no cambian.`); return; }
    if (!encabezadoOk(filas[0], encabezado)) { err(HOJA[k], 'encabezado', 'cambiaron las columnas; exporte de nuevo y edite sin mover columnas'); return; }
    const porClave = new Map(defs.map(d => [d.clave, d])), vistos = new Set();
    for (const f of filas.slice(1)) {
      const clave = espacios(f[0]);
      if (!clave) { if (f.slice(2).some(x => espacios(x))) err(HOJA[k], espacios(f[2]) || 'fila nueva', 'en esta hoja no se agregan filas'); continue; }
      const d = porClave.get(clave);
      if (!d) { err(HOJA[k], espacios(f[2]) || clave, 'fila desconocida (no cambie la columna A, que está oculta)'); continue; }
      if (vistos.has(clave)) { err(HOJA[k], `${d.supuesto} ${d.detalle}`.trim(), 'la fila está repetida'); continue; }
      vistos.add(clave);
      d.act.forEach((act, c) => {
        const r = leerValor(d, f[5 + c]), donde = [d.supuesto, d.detalle, encabezado.length > 6 ? ESCS[c] : ''].filter(Boolean).join(' · ');
        if (r.error) return err(HOJA[k], donde, r.error);
        if (!igual(d, act, r.v)) { alCambio(d, c, r.v); cam(HOJA[k], d.supuesto, [d.detalle, encabezado.length > 6 ? ESCS[c] : ''].filter(Boolean).join(' · '), texto(d, act), texto(d, r.v)); }
      });
    }
  };

  const cambiosP = {}, nuevoA = A ? clone(A.G) : null;
  let hayA = false;
  if (P) {
    const params = {};
    lista('esc', defsEscenarios(P), ENC.esc, (d, c, x) => ponerEsc(params[ESCS[c]] ??= {}, P.modelo.params[ESCS[c]], d.clave, x));
    if (Object.keys(params).length) cambiosP.params = params;
    lista('val', defsValores(P), ENC.val, (d, c, x) => { if (d.clave === 'ure') cambiosP.metas = { ...(cambiosP.metas || {}), ure: x }; else cambiosP[d.clave] = x; });
    leerMetas(P, H.metas, cambiosP, cam, err, avisos);
    leerOtros(P, H.otros, cambiosP, cam, err, avisos);
    leerRubros(P, H.rubros, cambiosP, cam, err, avisos);
  }
  if (A) lista('pa', defsAcademica(A), ENC.val, (d, c, x) => { hayA = true; ponerPA(A, nuevoA, d.clave, x); });
  else if (H.pa) avisos.push('La hoja «Planeación académica» no se lee: su usuario no tiene ese módulo.');
  if (!P && (H.esc || H.metas)) avisos.push('Las hojas del presupuesto no se leen: su usuario no tiene ese módulo.');

  /* permisos y validación completa antes de guardar nada */
  const hayP = Object.keys(cambiosP).length > 0;
  if (hayP && !puede(actor, 'PRESUPUESTO', 'editar')) err('Presupuesto', 'permiso', 'su rol no edita supuestos del presupuesto');
  if (hayP && P.v.estado !== 'BORRADOR') err('Presupuesto', 'versión', `V${P.v.numero} está ${P.v.estado.toLowerCase().replace('_', ' ')}; solo se editan borradores (cree una copia en Presupuesto)`);
  if (hayA && !puede(actor, 'ACADEMICA', 'editar')) err(HOJA.pa, 'permiso', 'su rol no edita los supuestos de Planeación académica');
  const valida = (hoja, fn) => { try { fn(); } catch (e) { if (e instanceof ErrorFinantia) err(hoja, 'validación', e.message); else throw e; } };
  if (hayP) valida('Presupuesto', () => PS.validarSupuestos(cambiosP));
  if (hayA) valida(HOJA.pa, () => AC.validarSupuestosAcademicos(nuevoA));

  let aplicado = false;
  if (aplicar && !errores.length && (hayP || hayA)) {
    if (hayP) await PS.editarSupuestos(db, actor, P.v.id, cambiosP);
    if (hayA) await AC.guardarEntrada(db, actor, 'supuestos', nuevoA);
    aplicado = true;
  }
  return { cambios, errores, avisos, aplicado, version: P ? { id: Number(P.v.id), numero: P.v.numero, nombre: P.v.nombre, estado: P.v.estado } : null };
}

function leerMetas(P, filas, cambiosP, cam, err, avisos) {
  const hoja = HOJA.metas;
  if (!filas) { avisos.push(`No se encontró la hoja «${hoja}»: las metas no cambian.`); return; }
  if (!encabezadoOk(filas[0], ENC.metas)) { err(hoja, 'encabezado', 'cambiaron las columnas; exporte de nuevo y edite sin mover columnas'); return; }
  const act = tablasMetas(P), nuevo = {};
  for (const f of filas.slice(1)) {
    if (!f.slice(0, 8).some(x => espacios(x))) continue;
    const g = GRUPOS_METAS.find(x => norm(x.nombre) === norm(f[0]) || norm(x.id) === norm(f[0]));
    const programa = espacios(f[1]).toUpperCase(), donde = `${espacios(f[0]) || '(sin unidad)'} · ${programa || '(sin programa)'}`;
    if (!g) { err(hoja, donde, `unidad desconocida; use: ${GRUPOS_METAS.map(x => x.nombre).join(', ')}`); continue; }
    if (!programa || programa.length > 150) { err(hoja, donde, 'falta el nombre del programa'); continue; }
    const L = (nuevo[g.id] ??= []);
    if (L.some(q => q.programa === programa)) { err(hoja, donde, 'el programa está repetido'); continue; }
    const q = { programa, metas: [] };
    if (g.pos) {
      const t = Object.keys(TIPO_N).find(k => norm(TIPO_N[k]) === norm(f[2]) || norm(k) === norm(f[2])) || (g.tipos.length === 1 && !espacios(f[2]) ? g.tipos[0] : null);
      if (!t || !g.tipos.includes(t)) { err(hoja, donde, `tipo inválido; use ${g.tipos.map(k => TIPO_N[k]).join(' o ')}`); continue; }
      q.tipo = t;
    }
    let ok = true;
    for (let k = 0; k < g.n; k++) {
      const n = numero(f[3 + k]), x = n == null ? 0 : n;
      if (!Number.isFinite(x) || !Number.isInteger(x) || x < 0 || x > 10000) { err(hoja, `${donde} · intake ${k + 1}`, 'la meta es un número entero entre 0 y 10.000'); ok = false; }
      q.metas.push(Number.isFinite(x) ? x : 0);
    }
    for (let k = g.n; k < 5; k++) { const n = numero(f[3 + k]); if (n) { err(hoja, `${donde} · intake ${k + 1}`, `${g.nombre} solo tiene ${g.n === 1 ? 'un intake' : `${g.n} intakes`}`); ok = false; } }
    if (ok) L.push(q);
  }
  for (const g of GRUPOS_METAS) {
    const A0 = act[g.id] || [], N = nuevo[g.id];
    if (!N) { if (A0.length) avisos.push(`${g.nombre}: la hoja no tiene filas; sus metas no cambian.`); continue; }
    if (N.length > (g.pos ? 80 : 60)) { err(hoja, g.nombre, 'demasiados programas'); continue; }
    const m0 = new Map(A0.map(q => [espacios(q.programa).toUpperCase(), q])), m1 = new Map(N.map(q => [q.programa, q]));
    let cambio = false;
    const fmt = q => q.metas.slice(0, g.n).map(x => nf(0).format(x || 0)).join(' · ');
    for (const [p, q] of m1) {
      const o = m0.get(p);
      if (!o) { cambio = true; cam(hoja, `Metas de nuevos ${g.nombre}`, p + (q.tipo && g.tipos.length > 1 ? ` (${TIPO_N[q.tipo]})` : ''), '(no está)', fmt(q)); continue; }
      if (fmt(o) !== fmt(q) || (g.pos && o.tipo !== q.tipo)) { cambio = true; cam(hoja, `Metas de nuevos ${g.nombre}`, p, fmt(o) + (g.pos && o.tipo !== q.tipo ? ` (${TIPO_N[o.tipo]})` : ''), fmt(q) + (g.pos && o.tipo !== q.tipo ? ` (${TIPO_N[q.tipo]})` : '')); }
    }
    for (const [p, o] of m0) if (!m1.has(p)) { cambio = true; cam(hoja, `Metas de nuevos ${g.nombre}`, p, fmt(o), '(se quita)'); }
    if (!cambio) continue;
    if (g.pos) (cambiosP.metasPosgrado ??= {})[g.id] = N.map(q => ({ programa: q.programa, tipo: q.tipo, metas: q.metas.slice(0, g.n) }));
    else (cambiosP.metasPrograma ??= {})[g.id] = N.map(q => ({ programa: q.programa, metas: q.metas.slice(0, 5) }));
  }
}

function leerOtros(P, filas, cambiosP, cam, err, avisos) {
  const hoja = HOJA.otros;
  if (!filas) { avisos.push(`No se encontró la hoja «${hoja}»: los otros ingresos no cambian.`); return; }
  if (!encabezadoOk(filas[0], ENC.otros)) { err(hoja, 'encabezado', 'cambiaron las columnas; exporte de nuevo y edite sin mover columnas'); return; }
  const defs = new Map(defsOtros(P).map(d => [d.clave, d])), dB = { tipo: 'pesos', min: 0, max: 1e12 }, dD = { tipo: 'pct', min: 0, max: 0.95 };
  for (const f of filas.slice(1)) {
    const clave = espacios(f[0]), d = defs.get(clave);
    if (!clave) { if (f.slice(1).some(x => espacios(x))) err(hoja, espacios(f[2]) || 'fila nueva', 'en esta hoja no se agregan filas'); continue; }
    if (!d) { err(hoja, espacios(f[2]) || clave, 'fila desconocida (no cambie la columna A, que está oculta)'); continue; }
    const donde = `${d.unidad} · ${d.comp}`, b = leerValor({ ...dB, vacio: '1' }, f[6]), ds = leerValor({ ...dD, vacio: '1' }, f[7]);
    if (b.error) { err(hoja, `${donde} · bruto`, b.error); continue; }
    if (ds.error) { err(hoja, `${donde} · descuento`, ds.error); continue; }
    if (b.v == null && ds.v != null) { err(hoja, donde, 'falta el bruto (borre también el descuento para volver al cálculo)'); continue; }
    const n = b.v == null ? null : { bruto: b.v, desc: ds.v ?? d.cd };
    const eq = (n == null && d.act == null) || (n && d.act && Math.abs(n.bruto - d.act.bruto) < 0.5 && Math.abs(n.desc - d.act.desc) < 1e-9);
    if (eq) continue;
    const t = x => (x ? `${texto(dB, x.bruto)} con ${texto(dD, x.desc)} de descuento` : '(cálculo)');
    cam(hoja, 'Otros ingresos (Moderado)', donde, t(d.act), t(n));
    const O = (cambiosP.ingresosOtros ??= {});
    if (d.k) ((O[d.u] ??= { componentes: {} }).componentes[d.k] = n); else O[d.u] = n;
  }
}

function leerRubros(P, filas, cambiosP, cam, err, avisos) {
  const hoja = HOJA.rubros;
  if (!filas) { avisos.push(`No se encontró la hoja «${hoja}»: los ajustes por rubro no cambian.`); return; }
  if (!encabezadoOk(filas[0], ENC.rubros)) { err(hoja, 'encabezado', 'cambiaron las columnas; exporte de nuevo y edite sin mover columnas'); return; }
  const defs = new Map(defsRubros(P).map(d => [d.clave, d])), dV = { tipo: 'pesos', min: 0, max: 1e12, vacio: '1' }, dP = { tipo: 'pct', min: -1, max: 5, vacio: '1' };
  const t = a => (!a ? '(regla)' : a.modo === 'valor' ? `valor definitivo ${texto(dV, a.valor)}` : `variación ${a.valor >= 0 ? '▲ +' : '▼ '}${texto(dP, a.valor)}`);
  for (const f of filas.slice(1)) {
    const clave = espacios(f[0]), d = defs.get(clave);
    if (!clave) { if (f.slice(1).some(x => espacios(x))) err(hoja, espacios(f[3]) || 'fila nueva', 'en esta hoja no se agregan filas'); continue; }
    if (!d) { err(hoja, espacios(f[3]) || clave, 'fila desconocida (no cambie la columna A, que está oculta)'); continue; }
    const donde = `${d.unidad} · ${d.rubro}`, v = leerValor(dV, f[7]), p = leerValor(dP, f[8]), nota = espacios(f[9]);
    if (v.error) { err(hoja, `${donde} · valor`, v.error); continue; }
    if (p.error) { err(hoja, `${donde} · variación`, p.error); continue; }
    if (v.v != null && p.v != null) { err(hoja, donde, 'escriba un valor definitivo o una variación %, no los dos'); continue; }
    const n = v.v != null ? { modo: 'valor', valor: v.v, nota } : p.v != null ? { modo: 'pct', valor: p.v, nota } : null;
    if (n && (nota.length < 3 || nota.length > 500)) { err(hoja, donde, 'la nota es obligatoria (3 a 500 caracteres)'); continue; }
    const a = d.act;
    const eq = (!n && !a) || (n && a && n.modo === a.modo && Math.abs(n.valor - a.valor) <= (n.modo === 'valor' ? 0.5 : 1e-9) && n.nota === espacios(a.nota));
    if (eq) continue;
    cam(hoja, 'Ajuste por rubro', donde, t(a) + (a ? ` · ${espacios(a.nota)}` : ''), t(n) + (n ? ` · ${nota}` : ''));
    (cambiosP.ajustesRubro ??= {})[clave] = n;
  }
}
