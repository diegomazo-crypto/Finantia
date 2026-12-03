/**
 * Presupuesto 2027: cálculo por unidad de negocio (compute), estado de resultados
 * con la estructura del informe CEIPA (pyg) y base 2026E (base2026).
 *
 * Lógica copiada de Finantia Admon 1.0 sin cambios de fórmula; solo se convirtió
 * en módulo. Las pruebas en pruebas/ verifican que cuadra con el Excel v21.
 */
import { FIXED, DEFAULTS, SEGS, GMAX, PERIODOS_ACAD } from './parametros.js';

/** ¿La cuenta contable es matrícula de especializaciones? (no derechos pecuniarios ni maestrías; por su nombre) */
export const esEspecializacion = nombre => /posgrado|especiali/i.test(nombre) && !/derechos|maestr|mba/i.test(nombre);
/** ¿La cuenta contable es matrícula (o descuento) de maestrías o MBA? (no derechos pecuniarios) */
export const esMaestria = nombre => /maestr|mba/i.test(nombre) && !/derechos/i.test(nombre);
/** Parte (0–1) del valor 2026E de la unidad i en las cuentas que cumplen f, en la línea con código cod (IB o DS). */
export function parteCuentas(datos, i, f, cod = 'IB') {
  const li = datos.L.findIndex(l => l[1] === cod), DD = datos.DD && datos.DD[li];
  if (!DD || !datos.CTN) return 0;
  return DD.filter(e => e[0] === i && f((datos.CTN[e[2]] || []).join(' '))).reduce((a, e) => a + e[3], 0);
}
export const parteEspecializacion = (datos, i) => parteCuentas(datos, i, esEspecializacion);
/** Descuento real 2026E de maestrías de la unidad i: descuentos en cuentas de maestría ÷ bruto en cuentas de maestría. */
export function descuentoMaestria26(datos, i) {
  const b = parteCuentas(datos, i, esMaestria) * datos.H.IB[i], d = parteCuentas(datos, i, esMaestria, 'DS') * datos.H.DS[i];
  return b > 0 ? d / b : null;
}
/* Componente del ingreso según el nombre de la cuenta contable de 2026E */
export const COMPONENTES_INGRESO = [[/derechos pecuniarios/i, 'Derechos pecuniarios'], [/inscrip/i, 'Inscripciones'], [/posgrado|maestr|mba|especiali/i, 'Posgrado (especializaciones y maestrías)'], [/plus|extensiva/i, 'Plus'],
  [/escuela/i, 'Escuela'], [/tecnic/i, 'Técnicos laborales'], [/pregrado/i, 'Matrícula de pregrado no calculada por Planeación académica']];
/** Componentes que no siguen precio ni estudiantes: quedan en su valor de 2026E (Sabaneta: Escuela e investigación; Barranquilla: Escuela, con la Federación de Fútbol) */
export const componenteFijo = (i, k) => (i === 0 && (k === 'Escuela' || k === 'Otros')) || (i === 6 && k === 'Escuela');
export const COMPONENTE_PREGRADO = 'Matrícula de pregrado no calculada por Planeación académica';
export const componenteIngreso = nombre => (COMPONENTES_INGRESO.find(([re]) => re.test(nombre)) || [null, 'Otros'])[1];
/**
 * Otros ingresos 2026E de la unidad i (lo que Planeación académica no calcula) por componente, con su bruto y sus
 * descuentos según las cuentas contables. Quita la parte fija de pregrado (FIXED.parteAcademica) y, si la foto las trae,
 * las cuentas de especializaciones (esp) y de maestrías (mae). null si la base no trae el detalle por cuenta.
 */
export function otros2026(datos, i, { esp = false, mae = false } = {}) {
  const DD = datos.DD, CTN = datos.CTN, H = datos.H, L = datos.L;
  const liB = L.findIndex(l => l[1] === 'IB'), liD = L.findIndex(l => l[1] === 'DS');
  if (!DD || !CTN || !DD[liB] || !DD[liD] || !(H.IB[i] > 0)) return null;
  const nom = e => (CTN[e[2]] || []).join(' ');
  const sumar = (li, tot) => { const o = {}; for (const e of DD[li].filter(e => e[0] === i)) { const k = componenteIngreso(nom(e)); o[k] = (o[k] || 0) + e[3] * tot; } return o; };
  const ib = sumar(liB, H.IB[i]), ds = sumar(liD, H.DS[i]), PRE = COMPONENTE_PREGRADO;
  if (esp || mae) {
    const ib0 = { ...ib };
    for (const e of DD[liB].filter(e => e[0] === i)) if ((esp && esEspecializacion(nom(e))) || (mae && esMaestria(nom(e)))) ib[componenteIngreso(nom(e))] -= e[3] * H.IB[i];
    for (const k of Object.keys(ib0)) if (ib0[k] && ds[k]) ds[k] *= Math.max(0, ib[k]) / ib0[k];
  }
  const s = FIXED.parteAcademica[i];
  if (s > 0) {
    if (ib[PRE] == null) return null;
    const preg = ib[PRE], resto = Math.max(0, preg - s * H.IB[i]);
    ds[PRE] = (ds[PRE] || 0) * (preg ? resto / preg : 0); ib[PRE] = resto;
  }
  const comp = Object.keys(ib).filter(k => ib[k] > 0.5e6).map(k => ({ k, ib: ib[k], ds: Math.max(0, ds[k] || 0) })).sort((a, b) => b.ib - a.ib);
  const tIB = comp.reduce((a, c) => a + c.ib, 0), tDS = comp.reduce((a, c) => a + c.ds, 0);
  return tIB > 0 ? { comp, ib: tIB, ds: tDS, desc: tDS / tIB } : null;
}
/**
 * Diferencia en cambio (realizada y no realizada) dentro de los otros ingresos 2026E, por unidad. El auxiliar no la trae por
 * unidad, así que se reparte en proporción a los otros ingresos de cada una. null si la base no trae el detalle por cuenta.
 */
export function difCambioOI(datos) {
  const li = datos.L.findIndex(l => l[1] === 'OI'), DD = datos.DD && datos.DD[li], H = datos.H;
  if (!DD || !datos.CTN) return null;
  const T = H.OI.reduce((a, b) => a + b, 0), porUnidad = H.OI.map(() => 0);
  let general = 0;
  for (const e of DD) if (/diferencia en cambio/i.test((datos.CTN[e[2]] || []).join(' '))) { if (e[0] >= 0) porUnidad[e[0]] += e[3] * H.OI[e[0]]; else general += e[3] * T; }
  return H.OI.map((v, i) => porUnidad[i] + (T ? general * v / T : 0));
}
/** ¿La cuenta de la unidad i es matrícula de núcleo, la que calcula Planeación académica? (no derechos, inscripciones, Escuela…) */
export function esMatriculaNucleo(i, nombre) {
  if (/derechos|inscrip/i.test(nombre)) return false;
  if (i === 1) return esEspecializacion(nombre);
  if (i === 2) return esMaestria(nombre);
  return componenteIngreso(nombre) === COMPONENTE_PREGRADO;
}
/**
 * Otros ingresos 2026E de la unidad i por componente, quitando por cuenta lo que calcula Planeación académica: la matrícula
 * de núcleo de la unidad y, en Barranquilla, las cuentas de especializaciones (esp) y de maestrías (mae) si la foto las trae
 * (auditoría 2026-12-03, decisión de Diego: Escuela, investigación y derechos pecuniarios no los calcula Planeación académica).
 * Cada componente lleva su peso, su bruto 2026E (b26) y su descuento real 2026E (d26). parte = lo que se reemplaza ÷ bruto 2026E.
 * null si la base no trae el detalle por cuenta.
 */
export function otrosNoAcademicos(datos, i, { esp = false, mae = false } = {}) {
  const DD = datos.DD, CTN = datos.CTN, H = datos.H, L = datos.L;
  const liB = L.findIndex(l => l[1] === 'IB'), liD = L.findIndex(l => l[1] === 'DS');
  if (!DD || !CTN || !DD[liB] || !DD[liD] || !(H.IB[i] > 0)) return null;
  const nom = e => (CTN[e[2]] || []).join(' ');
  const fuera = n => esMatriculaNucleo(i, n) || (esp && esEspecializacion(n)) || (mae && esMaestria(n));
  const ib0 = {}, ib = {}, ds = {}; let quitado = 0;
  for (const e of DD[liB].filter(e => e[0] === i)) {
    const k = componenteIngreso(nom(e)), v = e[3] * H.IB[i];
    ib0[k] = (ib0[k] || 0) + v;
    if (fuera(nom(e))) quitado += v; else ib[k] = (ib[k] || 0) + v;
  }
  for (const e of DD[liD].filter(e => e[0] === i)) { const k = componenteIngreso(nom(e)); ds[k] = (ds[k] || 0) + e[3] * H.DS[i]; }
  /* descuentos 2026E de lo que se quita, en la proporción del bruto quitado de cada componente */
  const dsQuitado = sum(Object.keys(ib0).map(k => (ds[k] || 0) * (1 - (ib[k] || 0) / ib0[k])));
  /* el descuento de cada componente se reparte en la proporción de su bruto que queda */
  const comp = Object.keys(ib).filter(k => ib[k] > 0.5e6).map(k => ({ k, ib: ib[k], ds: Math.max(0, (ds[k] || 0) * ib[k] / ib0[k]) })).sort((a, b) => b.ib - a.ib);
  const tIB = sum(comp.map(c => c.ib)), tDS = sum(comp.map(c => c.ds));
  return { comp, ib: tIB, ds: tDS, desc: tIB ? tDS / tIB : 0, parte: quitado / H.IB[i], neto26: quitado - dsQuitado };
}
/** Forma compacta de otrosNoAcademicos para la foto de la versión: sin cuentas ni centros de costos. */
export function otrosFoto(o) {
  return o ? o.comp.map(c => ({ k: c.k, b26: c.ib, w: o.ib ? c.ib / o.ib : 0, d26: c.ib ? c.ds / c.ib : 0 })) : [];
}
export const sum = a => a.reduce((x, y) => x + y, 0);
export function nomK() { const m = FIXED.nomInc.mes; return { k: (13 - m) / 12, arr: 12 / ((m - 1) / (1 + FIXED.nomInc.inc26) + 13 - m) }; }
export function dOldOf(p) { return p.des.map((d, i) => (1 - d) / (1 - FIXED.des26[i]) - 1); }
export function descOf(p, H) { return H.IB.map((v, i) => { const b = v ? H.DS[i] / v : 0; return p.descU ? p.descU[i] : (b === 0 ? 0 : Math.max(0, b + FIXED.dMix[i] + p.dpp)); }); }
export function maeIB(p, MQ) {
  const M = FIXED.mae, q = (MQ && MQ[2]) || FIXED.metas[2].meta, ret = 1 + dOldOf(p)[2];
  const coh27 = sum(q) * p.cump * M.pago, c26 = M.c26 * ret * (M.v2 + M.v3), c25 = M.c25 * ret * M.v4;
  return { coh27, c26, c25, amort: M.amort, tot: coh27 + c26 + c25 + M.amort };
}
export function metaW(m, q) { return sum(q.map((v, k) => v * m.w[k])); }
export function effNew(p, MQ) {
  return p.dNew.map((d, i) => {
    if (i === 5 && FIXED.ure) { const meta = (MQ && MQ.ure != null) ? MQ.ure : FIXED.ure.meta; return meta * p.cumpURE / (FIXED.ure.ib26 * (1 + p.price)) - 1; }
    const m = FIXED.metas[i]; if (!m) return d;
    const q = (MQ && MQ[i]) || m.meta;
    return metaW(m, q) * p.cump / metaW(m, m.real) - 1;
  });
}

/* ---------- tamaño de grupo y cátedra (hoja Docencia2027) ---------- */
export const TOPE = p => Object.assign({}, GMAX, Object.fromEntries(Object.entries((p && p.tope) || {}).filter(([, v]) => v)));
export const GRP = (() => { const o = {}; SEGS.forEach(([m, t, J, E]) => { const k = m + '_' + t; o[k] = o[k] || { J: 0, E: 0 }; o[k].J += J; o[k].E += E; }); Object.keys(o).forEach(k => (o[k] = o[k].E / o[k].J)); return o; })();
/* factor sobre la cátedra: los grupos con profesor de planta se mantienen y la cátedra absorbe el cambio en el número de grupos */
/** Costo de cátedra por grupo dictado por cátedra en una sede (precios 2026), de la programación 2027 (SEGS). */
export function costoGrupoCatedra(sede, vert) {
  let c = 0, g = 0;
  SEGS.forEach(([m, , J, , pt, cv, cn]) => { if ((sede === 'baq') !== (m === 'baq')) return; const x = vert ? cv : cn; if (!x) return; c += x; g += J * (1 - pt); });
  return g ? c / g : 0;
}
/** Vértice: costo de cátedra por grupo del día con cátedra en Sabaneta (específicos presenciales de jornada diurna, precios 2026). */
export function costoGrupoDia() {
  let c = 0, g = 0;
  SEGS.forEach(([m, , J, , pt, cv], k) => { if (m !== 'pres' || PERIODOS_ACAD.segs[k] !== 'PD' || !cv) return; c += cv; g += J * (1 - pt); });
  return g ? c / g : 0;
}
/** Vértice: pago de mentores de un núcleo de la noche (precios 2026). Los mentores se reparten entre los núcleos comunes
    de Sabaneta (sin cátedra con Vértice) según sus estudiantes. */
export function mentorPorNucleoNoche() {
  const total = FIXED.doc.teams_sab * FIXED.vertice.hours * FIXED.vertice.rate;
  let E = 0, En = 0, Jn = 0;
  SEGS.forEach(([m, t, J, Es, , cv], k) => { if (m === 'baq' || t !== 'c' || cv) return; E += Es; if (PERIODOS_ACAD.segs[k] === 'PN') { En += Es; Jn += J; } });
  return E && Jn ? total * En / E / Jn : 0;
}
/* Estudiantes y grupos 2027 por sede y tipo de curso */
export const GRPN = (() => { const o = {}; SEGS.forEach(([m, t, J, E]) => { const k = m + '_' + t; o[k] = o[k] || { J: 0, E: 0 }; o[k].J += J; o[k].E += E; }); return o; })();
/* Desde 2026-12-01 (Rectoría) el tamaño de grupo y los grupos van en enteros hacia arriba. gruposEnteros = false
   reproduce el simulador 1.0 publicado (tamaños y grupos con decimales); solo lo usan sus pruebas de equivalencia. */
export const OPCIONES_MOTOR = { gruposEnteros: true };
/** Tamaño de grupo en número entero, redondeado hacia arriba. */
export const tamanoEntero = x => (OPCIONES_MOTOR.gruposEnteros ? Math.ceil(x - 1e-9) : x);
/**
 * Grupos con el tamaño dado / grupos de hoy. Sin tamaño fijado (y bajo el tope) los grupos son los de hoy.
 * Con tamaño fijado, el tamaño va en entero hacia arriba y los grupos también son enteros: ⌈estudiantes / tamaño⌉.
 */
export function razonGrupos(k, fijado, tope) {
  const { J, E } = GRPN[k];
  if (!fijado && GRP[k] <= tope) return 1;
  const S = Math.min(tamanoEntero(fijado || GRP[k]), tope);
  return OPCIONES_MOTOR.gruposEnteros ? Math.ceil(E / S - 1e-9) / J : GRP[k] / S;
}
export function grpFactor(p, sede, vert) {
  const g = p.grp || {}; let a = 0, b = 0;
  SEGS.forEach(([m, t, J, E, pt, cv, cn]) => { if ((sede === 'baq') !== (m === 'baq')) return; const c = vert ? cv : cn; if (!c) return; const k = m + '_' + t, r = razonGrupos(k, g[k], TOPE(p)[m]), P = J * pt;
    a += c * Math.max(0, (J * r - P) / Math.max(1e-9, J - P)); b += c; });
  return b ? a / b : 1;
}
/**
 * Presupuesto 2027 de un escenario por unidad.
 * @param {object} p  parámetros del escenario (ver DEFAULTS)
 * @param {object} H  base 2026E por código y unidad (datos/base2026.json → H)
 * @param {object} [opts] {metas, planUnits, esic, dVol, dDesc, smOverride, tcExtra}
 *   metas: nuevos por intake; planUnits: nómina plan por unidad (suma de LP);
 *   tcExtra: profesores de tiempo completo adicionales por unidad según el plan de nómina (ver planNomina);
 *   con p.gruposTC, cada uno dicta esos grupos al año que dejan de ir a cátedra (Pregrado y Barranquilla);
 *   esic: participación ESIC en COP; dVol/dDesc/smOverride: choques de sensibilidad.
 * @returns {{units: object[], tot: object}}
 */
export function compute(p, H, opts = {}) {
  const dVol = opts.dVol || 0, dDesc = opts.dDesc || 0;
  const sm = opts.smOverride != null ? opts.smOverride : p.sm;
  const n = 7, ipc = p.ipc, price = p.price, cat = p.ipc, mentInc = p.ipc;
  const baseDesc = H.IB.map((v, i) => (v ? H.DS[i] / v : 0));
  const desc = descOf(p, H); const dOld = dOldOf(p);
  const dN = effNew(p, opts.metas);
  const vol = H.IB.map((_, i) => (i === 2 && FIXED.mae.coh && H.IB[2] ? maeIB(p, opts.metas).tot / (H.IB[2] * (1 + price)) : FIXED.volShare[i] * (FIXED.shareNew[i] * (1 + dN[i]) + (1 - FIXED.shareNew[i]) * (1 + dOld[i])) + 1 - FIXED.volShare[i]) * (1 + dVol));
  const volN = dN.map(d => (1 + d) * (1 + dVol));
  const V = FIXED.vertice;
  const dNm = effNew(DEFAULTS.Moderado, opts.metas), pm = DEFAULTS.Moderado;
  const volMod = i => FIXED.volShare[i] * (FIXED.shareNew[i] * (1 + dNm[i]) + (1 - FIXED.shareNew[i]) * (1 + dOldOf(pm)[i])) + 1 - FIXED.volShare[i];
  const Dc = FIXED.doc;
  const mentors = (p.vert ? Dc.teams_sab * V.hours * V.rate * (1 + mentInc) : 0) * vol[0] / volMod(0);
  const catSab = (p.vert ? Dc.catV_sab : Dc.catNV_sab) * (1 + cat) * vol[0] / volMod(0) * grpFactor(p, 'sab', p.vert);
  const catBaq = Dc.cat_baq * (1 + cat) * vol[6] / volMod(6) * grpFactor(p, 'baq', 1);
  /* Tiempo completo adicional: los grupos que asume salen de la cátedra programada (sin bajar de cero) */
  const tcX = opts.tcExtra || [], gTC = p.gruposTC || 0;
  const ahorroTC = [0, 0, 0, 0, 0, 0, 0];
  /* Modelo normal: gruposTC grupos al año por profesor. Pregrado con Vértice: grupos del día que deja la cátedra
     (gruposTCVdia) y núcleos de la noche que lidera en lugar de los mentores (nucleosTCVnoche). */
  let ahorroMent = 0;
  if (p.vert) {
    const dia = Math.min(catSab, (tcX[0] || 0) * (p.gruposTCVdia || 0) * costoGrupoDia() * (1 + cat));
    ahorroMent = Math.min(mentors, (tcX[0] || 0) * (p.nucleosTCVnoche || 0) * mentorPorNucleoNoche() * (1 + mentInc) * vol[0] / volMod(0));
    ahorroTC[0] = dia + ahorroMent;
  } else ahorroTC[0] = Math.min(catSab, (tcX[0] || 0) * gTC * costoGrupoCatedra('sab', 0) * (1 + cat));
  ahorroTC[6] = Math.min(catBaq, (tcX[6] || 0) * gTC * costoGrupoCatedra('baq', 1) * (1 + cat));
  let mentNet = mentors - ahorroMent;
  let docSab = catSab - (ahorroTC[0] - ahorroMent) + mentNet;
  let docBaq = catBaq - ahorroTC[6];
  /* Cátedra programada de Planeación académica (foto del escenario Moderado, por modelo Tradicional/Vértice): reemplaza la
     cátedra programada y los mentores. Los escenarios y la sensibilidad la mueven en la misma proporción que la regla
     (IPC, volumen, tamaño de grupo). Su asignación ya usa la planta docente, así que no se descuentan TC adicionales. */
  const CP = opts.catedraPA, cpa = {};
  for (const i of [0, 6]) {
    const f = CP && CP[i]; if (!f) continue;
    const m = p.vert ? f.v : f.t, ref = f.ref[p.vert ? 1 : 0], regla = i === 0 ? catSab + mentors : catBaq, k = ref ? regla / ref : 1;
    cpa[i] = { cat: m.c * k, ment: m.m * k }; ahorroTC[i] = 0;
  }
  if (cpa[0]) { mentNet = cpa[0].ment; docSab = cpa[0].cat + cpa[0].ment; }
  if (cpa[6]) docBaq = cpa[6].cat + cpa[6].ment;
  const cin27 = FIXED.cintanaUSD[0] * p.trm[0];
  const fxTot = sum(H.FX);
  const u = [];
  for (let i = 0; i < n; i++) {
    const d = Math.max(0, desc[i] + (desc[i] === 0 && baseDesc[i] === 0 ? 0 : dDesc));
    const IBm = H.IB[i] * (1 + price) * vol[i];
    /* Dos partes por unidad: la que calcula Planeación académica (FIXED.parteAcademica) y la que no (derechos pecuniarios,
       Plus, extensión, URE, posgrado de Barranquilla). Sin datos cargados, cada parte sale de 2026E × (1 + incremento) × volumen. */
    /* Ingreso de Planeación académica: la foto se tomó con el escenario Moderado (refIB, refD); los demás escenarios y la
       sensibilidad la mueven en la misma proporción (precio y volumen) y con el mismo cambio de puntos de descuento.
       A.parte: parte de 2026E que reemplaza cuando la foto trae más que la parte fija (Barranquilla con especializaciones). */
    const A = opts.academica && opts.academica[i];
    /* foto con el desglose por componente (desde 2026-12-03): la parte académica es la matrícula de núcleo por cuenta */
    const nueva = !!(A && Array.isArray(A.otros));
    const s = A && A.parte != null ? A.parte : FIXED.parteAcademica[i];
    let IBpa = IBm * s, DSpa = IBm * s * d;
    if (A && s > 0) {
      const k = A.refIB ? IBm / A.refIB : 1;
      const dA = Math.max(0, (A.bruto ? A.desc / A.bruto : 0) + d - (A.refD != null ? A.refD : d));
      IBpa = A.bruto * k; DSpa = IBpa * dA;
    }
    /* Un solo volumen (auditoría 2026-12-03, decisión de Diego): con la foto nueva, los costos variables y los otros ingresos
       de la unidad se mueven con los estudiantes de Planeación académica: bruto de Planeación académica ÷ (bruto 2026E de esas
       cuentas × (1 + incremento)), en neto. En el Moderado es el volumen de Planeación académica; los demás escenarios y la sensibilidad
       lo mueven en la misma proporción que su ingreso. Sin la foto nueva, el volumen del cálculo anterior. */
    /* en neto (sin el efecto de un % de descuento distinto entre la facturación y la contabilidad) cuando la foto trae el neto 2026E */
    const volC = !(nueva && s > 0 && H.IB[i]) ? vol[i]
      : A.neto26 > 0 && A.bruto > 0 ? IBpa * (1 - A.desc / A.bruto) / ((1 + price) * A.neto26)
      : IBpa / (s * H.IB[i] * (1 + price));
    /* Otros ingresos cargados en Supuestos (valor del escenario Moderado), movidos igual entre escenarios */
    /* URE no: su dueño es la meta de ventas (Supuestos › Ingresos y metas comerciales) */
    const O = i !== 5 && opts.otros && opts.otros[i];
    /* Lo cargado es el valor del Moderado y queda fijo en él aunque luego cambien precio o metas (auditoría M5): los demás
       escenarios y la sensibilidad lo mueven en proporción al Moderado de hoy (opts.ibmMod); sin él, al de cuando se cargó */
    const refO = x => opts.ibmMod && opts.ibmMod[i] ? IBm / opts.ibmMod[i] : x.refIB ? IBm / x.refIB : 1;
    /* Por componente (opts.compOtros: cuentas de 2026E, en las unidades con la foto de Planeación académica): cada uno es
       su peso en 2026E × 2026E × incremento × volumen con el descuento real de sus cuentas más el cambio de puntos del
       escenario, o lo cargado en Supuestos para ese componente (O.componentes[k], valor del Moderado). */
    /* shift: solo el cambio de puntos del escenario y de la sensibilidad (auditoría M4): el ajuste por mezcla de programas
       (FIXED.dMix) es de la matrícula de pregrado, no de Escuela, Plus, técnicos ni derechos, que llevan su descuento real 2026E */
    const CO = nueva ? A.otros : opts.compOtros && opts.compOtros[i], shift = d - baseDesc[i] - (p.descU ? 0 : FIXED.dMix[i]);
    /* cálculo de un componente: foto nueva = su bruto 2026E × (1 + incremento) × volumen de Planeación académica (Barranquilla:
       solo los derechos pecuniarios siguen a los estudiantes; Escuela, Plus, técnicos y otros, sin volumen, como antes); anterior = parte fija */
    /* Sabaneta, Escuela (Federación Colombiana de Fútbol, proyectos de la Escuela como CPAE, bienestar) y Otros (educación formal
       investigación): el mismo valor de 2026E, sin incremento ni volumen, editable en Supuestos (decisión de Diego 2026-12-03) */
    const calcComp = c => nueva ? (componenteFijo(i, c.k) ? c.b26 * (1 + dVol) : c.b26 * (1 + price) * (i === 6 && c.k !== 'Derechos pecuniarios' ? 1 + dVol : volC)) : IBm * (1 - s) * c.w;
    let IBot = IBm * (1 - s), DSot = IBm * (1 - s) * d, comps = null;
    if (CO && CO.length && s < 1 && !(O && O.bruto != null)) {
      comps = CO.map(c => {
        const L = O && O.componentes && O.componentes[c.k];
        const ib = L ? L.bruto * refO(L) : calcComp(c);
        const dr = Math.max(0, (L ? L.desc : c.d26) + (L ? d - (L.refD != null ? L.refD : d) : shift));
        return { k: c.k, b26: c.b26, ib, ds: ib * dr, cargado: !!L, ibCalc: calcComp(c), dCalc: Math.max(0, c.d26 + shift) };
      });
      IBot = sum(comps.map(c => c.ib)); DSot = sum(comps.map(c => c.ds));
    } else if (O && O.bruto != null && s < 1) {
      const k = refO(O);
      const dO = Math.max(0, (O.desc || 0) + d - (O.refD != null ? O.refD : d));
      IBot = O.bruto * k; DSot = IBot * dO;
    }
    const dOt = IBot ? DSot / IBot : d;
    const IB = IBpa + IBot, DS = DSpa + DSot;
    const NET = IB - DS;
    const net26 = H.IB[i] - H.DS[i];
    const nf = net26 ? NET / net26 : 1;
    const esicV = opts.esic != null ? opts.esic : FIXED.esic.ventas * FIXED.esic.pct;
    /* sin la diferencia en cambio de 2026E (auditoría M2, decisión de Diego 2026-12-03): no es un ingreso que se repita */
    const oiFx = opts.oiFx ? opts.oiFx[i] || 0 : 0;
    const OI = (H.OI[i] - oiFx) * (1 + ipc) + (i === 0 ? esicV : 0);
    /* Plan de nómina por persona (hecho con el SMMLV del Moderado, FIXED.smPlan): con opts.planNS, quienes ganan hasta 2 SMMLV
       siguen el SMMLV del escenario (auditoría M1, decisión de Diego 2026-12-03) */
    const NK = nomK(); const N = opts.planUnits ? opts.planUnits[i] + (opts.planNS ? opts.planNS[i] * smPlanF(sm) : 0) : NK.arr * (H.N[i] * (1 + NK.k * ipc) + H.NS[i] * NK.k * (sm - ipc));
    let C = H.C[i] * (1 + cat) * volC;
    if (i === 0) C = Math.max(0, H.C[0] - Dc.catSab26) * (1 + cat) * volC + docSab;
    if (i === 6) C = Math.max(0, H.C[6] - Dc.catBaq26) * (1 + cat) * volC + docBaq;
    const adj = 1 + ((p.catAdj && p.catAdj[i]) || 0);
    C *= adj;
    /* cátedra programada por grupos (se reparte por periodo académico) y mentores de Vértice, con el ajuste de la unidad */
    const Cprog = i === 0 ? docSab * adj : i === 6 ? docBaq * adj : 0, Cment = i === 0 ? mentNet * adj : 0;
    const Vv = (H.V[i] * volC + H.VN[i] * volN[i]) * (1 + ipc);
    const VI = H.VI[i] * nf;
    const FX = fxTot ? H.FX[i] / fxTot * cin27 : 0;
    const F = H.F[i] * (1 + ipc);
    const DA = H.DA[i];
    const TC = N + C + Vv + VI + FX + F;
    const EBITDA = NET + OI - TC;
    const RN = EBITDA - DA;
    u.push({ IB, DS, NET, OI, N, C, V: Vv, VI, FX, F, TC, EBITDA, DA, RN, desc: IB ? DS / IB : d, descModelo: d, IBmodelo: IBm, academica: !!(A && s > 0), parte: s, IBpa, DSpa, IBot, DSot, descOtros: dOt, compOtros: comps, otrosCargados: !!(O && s < 1 && (O.bruto != null || (comps && comps.some(c => c.cargado)))), vol: volC, volIngreso: vol[i], volN: volN[i], nf, cin27, Cprog, Cment, ahorroTC: ahorroTC[i] * adj, tcExtra: tcX[i] || 0, catedraPA: !!cpa[i], docRegla: i === 0 ? catSab + mentors : i === 6 ? catBaq : 0, oiFx });
  }
  const tot = {};
  ['IB', 'DS', 'NET', 'OI', 'N', 'C', 'V', 'VI', 'FX', 'F', 'TC', 'EBITDA', 'DA', 'RN'].forEach(k => (tot[k] = sum(u.map(x => x[k]))));
  tot.mentors = mentNet;
  tot.ahorroTC = sum(u.map(x => x.ahorroTC));
  return { units: u, tot };
}

/* Estado de resultados con la estructura del informe CEIPA (bloques), por unidad. L = líneas de Base2026: [bloque, código, %≤2SM, [7 unidades]] */
export const BLOCKS = ['PRESTACION', 'ADM_ACADEMICA', 'UNIDADES', 'VENTAS', 'TECNOLOGIA', 'CORPORATIVO', 'ADMINISTRATIVOS', 'DIRECCION', 'OTROS_INGRESOS', 'BANCARIOS', 'DA', 'OTROS_GASTOS'];
/** Valor 2027 de una línea presupuestal de la unidad i con la regla de su código (b = valor 2026E de la línea). */
/** Variación de la nómina de quienes ganan hasta 2 SMMLV frente al plan, con el SMMLV sm del escenario */
export const smPlanF = sm => (1 + sm) / (1 + FIXED.smPlan) - 1;
export function reglaLinea(code, b, i, x, H, p, { sm = p.sm, lp = null, esicV = 0, fxTot = sum(H.FX), sh = 0, planSM = false } = {}) {
  const ipc = p.ipc;
  if (code === 'IB') return H.IB[i] ? b / H.IB[i] * x.IB : 0;
  if (code === 'DS') return H.DS[i] ? b / H.DS[i] * x.DS : 0;
  if (code === 'N') { const NK = nomK(); return lp != null ? lp * (1 + (planSM ? sh * smPlanF(sm) : 0)) : b * NK.arr * (1 + NK.k * (sh * sm + (1 - sh) * ipc)); }
  if (code === 'PI') return i === 0 ? esicV : 0;
  /* la cátedra se reparte entre sus líneas con el total de la unidad antes de los ajustes por rubro */
  if (code === 'C') return H.C[i] ? b / H.C[i] * (x.C - ((x.aj && x.aj.C) || 0)) : 0;
  if (code === 'F') return b * (1 + ipc);
  /* sin la diferencia en cambio de 2026E (M2): se quita de la línea en proporción, igual que en compute() */
  if (code === 'OI') return b * (1 + ipc) * (H.OI[i] && x.oiFx ? 1 - x.oiFx / H.OI[i] : 1);
  if (code === 'V') return b * (1 + ipc) * x.vol;
  if (code === 'VN') return b * (1 + ipc) * x.volN;
  if (code === 'VI') return b * x.nf;
  if (code === 'FX') return fxTot ? b / fxTot * x.cin27 : 0;
  if (code === 'DA') return b;
  return 0;
}

/* Familia de compute() a la que suma cada código de costo o gasto (los que admiten ajuste por rubro) */
export const FAMILIA_AJUSTE = { N: 'N', C: 'C', V: 'V', VN: 'V', VI: 'VI', F: 'F', X: 'F', FX: 'FX' };

/**
 * Ajustes por rubro (Supuestos): para la línea li de la unidad i, un valor definitivo (pesos del año, igual en todos los
 * escenarios) o una variación % sobre la regla. Cambia la familia de costo de la unidad en la diferencia y deja en
 * x.ajLin el valor de la línea para el estado de resultados. aj = {"li.i": {modo: 'valor'|'pct', valor}}.
 */
export function aplicarAjustes(r, p, H, L, LP, aj, opts = {}) {
  if (!aj || !Object.keys(aj).length) return r;
  const sm = opts.smOverride != null ? opts.smOverride : p.sm;
  for (const [k, a] of Object.entries(aj)) {
    const [li, i] = k.split('.').map(Number), l = L[li], x = r.units[i];
    if (!a || !l || !x) continue;
    const [, code, sh, v] = l, fam = FAMILIA_AJUSTE[code];
    if (!fam) continue;
    const lp = code === 'N' && LP && LP[li] ? LP[li][i] : null;
    const y = reglaLinea(code, v[i], i, x, H, p, { sm, lp, sh, planSM: !!opts.planNS });
    const t = a.modo === 'valor' ? a.valor : y * (1 + a.valor);
    x.aj = x.aj || {}; x.ajLin = x.ajLin || {}; x.ajRegla = x.ajRegla || {};
    x.aj[fam] = (x.aj[fam] || 0) + t - y; x[fam] += t - y; x.ajLin[li] = t; x.ajRegla[li] = y;
  }
  for (const x of r.units) if (x.aj) { x.TC = x.N + x.C + x.V + x.VI + x.FX + x.F; x.EBITDA = x.NET + x.OI - x.TC; x.RN = x.EBITDA - x.DA; }
  ['N', 'C', 'V', 'VI', 'FX', 'F', 'TC', 'EBITDA', 'RN'].forEach(k => (r.tot[k] = sum(r.units.map(x => x[k]))));
  return r;
}

export function pyg(p, H, L, r, opts = {}) {
  const sm = opts.smOverride != null ? opts.smOverride : p.sm, ipc = p.ipc, price = p.price;
  const fxTot = sum(H.FX);
  const out = [];
  for (let i = 0; i < 7; i++) {
    const x = r ? r.units[i] : null, o = { IB: 0, DS: 0 }; BLOCKS.forEach(b => { o[b] = 0; o['n_' + b] = 0; }); const ln = new Array(L.length).fill(0);
    const LP = opts.LP, esicV = opts.esic != null ? opts.esic : FIXED.esic.ventas * FIXED.esic.pct;
    L.forEach(([blk, code, sh, v], li) => {
      const b = v[i]; const lp = (x && LP && code === 'N') ? LP[li][i] : null;
      if (!b && !lp && !(x && code === 'PI' && i === 0) && !(x && x.ajLin && x.ajLin[li] != null)) return;
      let y = !x ? b : reglaLinea(code, b, i, x, H, p, { sm, lp, esicV, fxTot, sh, planSM: !!opts.planNS });
      /* ajuste por rubro cargado en Supuestos: reemplaza el valor de la regla (ver aplicarAjustes) */
      if (x && x.ajLin && x.ajLin[li] != null) y = x.ajLin[li];
      ln[li] = y;
      if (code === 'IB') o.IB += y; else if (code === 'DS') o.DS += y; else { o[blk] = (o[blk] || 0) + y; if (code === 'N' || code === 'C') o['n_' + blk] += y; }
    });
    Object.defineProperty(o, 'ln', { value: ln, enumerable: false });
    o.NET = o.IB - o.DS; o.CD = o.PRESTACION + o.ADM_ACADEMICA + o.UNIDADES; o.MD = o.NET - o.CD; o.MB = o.MD - o.VENTAS;
    o.GO = o.TECNOLOGIA + o.CORPORATIVO + o.ADMINISTRATIVOS + o.DIRECCION; o.RO = o.MB - o.GO;
    o.RN = o.RO + o.OTROS_INGRESOS - o.BANCARIOS - o.DA - o.OTROS_GASTOS; o.EBITDA = o.RN + o.DA;
    out.push(o);
  }
  const tot = {}; Object.keys(out[0]).forEach(k => (tot[k] = sum(out.map(o => o[k]))));
  Object.defineProperty(tot, 'ln', { value: L.map((_, li) => sum(out.map(o => o.ln[li]))), enumerable: false });
  return { units: out, tot };
}

export function base2026(H) {
  const t = k => sum(H[k]);
  const IB = t('IB'), DS = t('DS'), NET = IB - DS, OI = t('OI');
  const N = t('N'), C = t('C'), V = t('V') + t('VN'), VI = t('VI'), FX = t('FX'), F = t('F') + t('X'), DA = t('DA');
  const TC = N + C + V + VI + FX + F, EBITDA = NET + OI - TC;
  return { IB, DS, NET, OI, N, C, V, VI, FX, F, TC, EBITDA, DA, RN: EBITDA - DA };
}


/**
 * Estructura vigente del estado de resultados (dic. 2026): los costos directos ya no incluyen ventas;
 * margen directo = ingreso neto − costos directos; margen bruto = margen directo − ventas (no cambia).
 * Pasa a esa estructura un EERR guardado antes del cambio (sin MD). Devuelve el mismo objeto.
 */
export function eerrVigente(o) {
  if (o && typeof o === 'object' && o.MD == null && o.CD != null && o.VENTAS != null && o.NET != null) {
    o.CD = o.CD - o.VENTAS; o.MD = o.NET - o.CD;
  }
  return o;
}

/** Aplica eerrVigente al resumen guardado de un escenario (total, unidades y meses). */
export function resumenVigente(x) {
  if (!x) return x;
  eerrVigente(x.eerr);
  (x.eerrUnidades || []).forEach(eerrVigente);
  (x.mensual || []).forEach(eerrVigente);
  return x;
}
