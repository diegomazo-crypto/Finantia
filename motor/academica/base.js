/**
 * Planeación académica: construye la "base académica" a partir de los archivos de Registro.
 *
 * Entradas (filas de Excel como objetos {encabezado: valor}):
 *  - historial: hoja de vida académica de los estudiantes activos (DOCUMENTO, PROGRAMA, NIVEL, ESTADO, CODIGO,
 *    PERIODO_NOTA, TIPO_NOTA, NRO_MATRICULA, VALOR_MATRICULA, VALOR_NETO…), una fila por núcleo aprobado.
 *  - planes: planes de estudio (NIVEL, PROGRAMA, NOMBRE_PROGRAMA, PENSUM, PERIODO, NUCLEO, NOMBRE, ORDEN…).
 *  - listado: matrícula de un periodo con la sede, modalidad y jornada del grupo de cada estudiante
 *    (Cédula, Cod. Programa, Sede Estudiante, Sede grupo, Modalidad grupo, Jornada grupo, Tipo Nota, Núcleo).
 *
 * La base que sale NO tiene documentos ni nombres: cada estudiante queda como programa, estado, núcleos
 * pendientes y la mezcla de sede|jornada. Los documentos solo se usan en memoria para cruzar los archivos.
 * También trae las tasas históricas medidas y el valor de matrícula por unidad y jornada (agregados).
 */
const S = v => (v == null ? '' : String(v)).trim();
const N = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
export const JORNADAS = ['PD', 'PN', 'HN', 'HV', 'V', 'BD', 'BN'];
export const unidadDeSede = sede => (S(sede).toUpperCase().includes('BARRANQUILLA') ? 'Barranquilla' : 'Sabaneta');

/** '1529-4 - 2026' → '2026-04' (null si no se puede leer) */
export function periodoNota(t) {
  const m = /^\s*\d+-(\d+)\s*-\s*(\d{4})\s*$/.exec(S(t));
  return m ? `${m[2]}-${m[1].padStart(2, '0')}` : null;
}

/** Periodos de pregrado: 5 de 8 semanas por año ('AAAA-01' … 'AAAA-05'); los demás números son de posgrado o reconocimientos. */
export const esPeriodoPregrado = p => /^\d{4}-0[1-5]$/.test(p || '');

/** Jornada del grupo: PD, PN, HN (Sabaneta), HV, V (virtual), BD, BN (nodo Barranquilla). */
export function jornadaGrupo(sede, modalidad, jornada) {
  const s = S(sede).toUpperCase(), m = S(modalidad).toUpperCase(), j = S(jornada).toUpperCase();
  if (s.includes('BARRANQUILLA')) return j === 'DIURNA' ? 'BD' : 'BN';
  if (s === 'SABANETA') return j === 'DIURNA' ? 'PD' : m === 'HIBRIDA' ? 'HN' : 'PN';
  return m === 'HIBRIDA' ? 'HV' : 'V';
}

/** Planes ordenados por programa|pensum (periodo del plan, orden, fila), nombres de núcleo y núcleos comunes. */
export function leerPlanes(planes) {
  const filas = planes.map((r, i) => ({ nivel: S(r.NIVEL).toUpperCase(), prog: N(r.PROGRAMA), nomProg: S(r.NOMBRE_PROGRAMA), pensum: N(r.PENSUM),
    per: N(r.PERIODO) || 0, cod: S(r.NUCLEO), nombre: S(r.NOMBRE).toUpperCase(), orden: N(r.ORDEN), i })).filter(r => r.prog != null && r.cod);
  filas.sort((a, b) => a.prog - b.prog || a.pensum - b.pensum || a.per - b.per || (a.orden ?? 1e9) - (b.orden ?? 1e9) || a.i - b.i);
  const planes_ = {}, nombres = {}, niveles = {}, carreras = {};
  for (const r of filas) {
    (planes_[`${r.prog}|${r.pensum}`] ||= []).push(r.cod);
    if (!(r.cod in nombres)) nombres[r.cod] = r.nombre;
    niveles[r.prog] = r.nivel;
    if (r.nivel === 'PREGRADO') (carreras[r.nombre] ||= new Set()).add(r.nomProg);
  }
  const comunes = Object.keys(carreras).filter(k => carreras[k].size > 1).sort();
  /* año del plan en que aparece cada núcleo de pregrado por nombre (para no medir deserción con quienes ya se gradúan) */
  const anioPlan = {};
  for (const r of filas) if (r.nivel === 'PREGRADO' && r.per) anioPlan[r.nombre] = Math.min(anioPlan[r.nombre] ?? 99, r.per);
  const porProg = {};
  for (const k of Object.keys(planes_)) (porProg[Number(k.split('|')[0])] ||= []).push(k);
  return { planes: planes_, nombres, niveles, comunes, anioPlan, porProg };
}

export function construirBase({ historial, planes, listado, periodoListado = null }) {
  const P = leerPlanes(planes);
  /* listado: jornada y sede de cada estudiante matriculado (calificación normal) */
  const seg = new Map(), mixProg = {};
  const lis = [];
  for (const r of listado || []) {
    if (S(r['Tipo Nota']).toUpperCase() !== 'CALIFICACION NORMAL') continue;
    const doc = S(r['Cédula'] ?? r.Cedula); if (!doc || seg.has(doc)) continue;
    const j = jornadaGrupo(r['Sede grupo'], r['Modalidad grupo'], r['Jornada grupo']);
    const sede = S(r['Sede Estudiante']).toUpperCase();
    seg.set(doc, `${sede}|${j}`);
    const prog = N(r['Cod. Programa']);
    const m = (mixProg[prog] ||= {}); m[`${sede}|${j}`] = (m[`${sede}|${j}`] || 0) + 1;
    lis.push({ doc, j, unidad: unidadDeSede(sede), nucleo: S(r['Núcleo']).toUpperCase() });
  }
  for (const k in mixProg) { const t = Object.values(mixProg[k]).reduce((a, b) => a + b, 0); for (const x in mixProg[k]) mixProg[k][x] /= t; }
  /* historial por estudiante */
  const porDoc = new Map();
  for (const r of historial) {
    const doc = S(r.DOCUMENTO); if (!doc) continue;
    let e = porDoc.get(doc);
    if (!e) porDoc.set(doc, e = { prog: N(r.PROGRAMA), nivel: S(r.NIVEL).toUpperCase(), sub: S(r.SUBNIVEL).toUpperCase(), estado: S(r.ESTADO).toUpperCase(), cods: new Set(), normales: [] });
    e.cods.add(S(r.CODIGO));
    const per = periodoNota(r.PERIODO_NOTA);
    if (S(r.TIPO_NOTA).toUpperCase() === 'CALIFICACION NORMAL' && per) e.normales.push(per);
  }
  /* periodo en curso: el más reciente con notas normales; quien ya aprobó en él no vuelve a cursarlo */
  let ultimo = '';
  for (const e of porDoc.values()) if (e.nivel === 'PREGRADO') for (const p of e.normales) if (p > ultimo && esPeriodoPregrado(p)) ultimo = p;
  const estudiantes = [];
  for (const [doc, e] of porDoc) {
    if (e.nivel !== 'PREGRADO') continue;
    let best = null, bv = -1;
    for (const k of P.porProg[e.prog] || []) {
      const v = P.planes[k].filter(c => e.cods.has(c)).length;
      if (v > bv || (v === bv && Number(k.split('|')[1]) > Number(best.split('|')[1]))) { best = k; bv = v; }
    }
    const pend = best ? P.planes[best].filter(c => !e.cods.has(c)) : [];
    if (!pend.length) continue;
    const first = e.normales.length ? e.normales.reduce((a, b) => (a < b ? a : b)) : null;
    const mix = seg.has(doc) ? { [seg.get(doc)]: 1 } : (mixProg[e.prog] || {});
    estudiantes.push({ prog: e.prog, estado: e.estado.startsWith('MATRICULADO') ? 'MATRICULADO' : 'RESERVA', pend, first, enCurso: e.normales.includes(ultimo), mix });
  }
  const { porProg, ...planesSinIndice } = P;
  return { estudiantes, ...planesSinIndice, mixProg, tasas: tasasHistoricas({ listado: lis, porDoc, P, periodoListado: periodoListado || `${ultimo.slice(0, 4)}-01`, periodoActual: ultimo }),
    precios: precios(historial, seg, mixProg, ultimo), periodoActual: ultimo, resumen: { estudiantes: estudiantes.length, historial: porDoc.size, listado: lis.length } };
}

/** Periodos de 8 semanas entre dos periodos 'AAAA-MM' (5 por año). */
export const periodosEntre = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 5 + Number(b.slice(5)) - Number(a.slice(5));

/**
 * Deserción por periodo y pérdida, medidas con el listado: de los matriculados en el periodo del listado,
 * quién sigue activo hoy (historial) y quién aprobó en ese periodo. La deserción se mide sin los del último
 * año del plan (pueden haberse graduado) y se lleva a tasa por periodo. Sin documentos en la salida.
 */
function tasasHistoricas({ listado, porDoc, P, periodoListado, periodoActual }) {
  if (!listado.length) return null;
  const k = Math.max(1, periodosEntre(periodoListado, periodoActual));
  const acc = {};
  const sumar = (clave, vivo, aprobo, mide) => {
    const o = (acc[clave] ||= { n: 0, vivos: 0, nVivos: 0, aprobaron: 0 });
    if (mide) { o.n++; if (vivo) o.vivos++; }
    if (vivo) { o.nVivos++; if (aprobo) o.aprobaron++; }
  };
  for (const r of listado) {
    const e = porDoc.get(r.doc), vivo = !!e, aprobo = !!e && e.normales.includes(periodoListado);
    const niv = P.anioPlan[r.nucleo], mide = niv == null || niv < 4;
    for (const c of [r.j, r.unidad, 'Total']) sumar(c, vivo, aprobo, mide);
  }
  const out = { periodoListado, periodos: k, por: {} };
  for (const c in acc) {
    const o = acc[c];
    out.por[c] = { matriculados: o.n, desercion: o.n ? 1 - Math.pow(o.vivos / o.n, 1 / k) : null, perdida: o.nVivos ? 1 - o.aprobaron / o.nVivos : null };
  }
  return out;
}

/** Valor de matrícula promedio (bruto y neto) por unidad|jornada, de las matrículas del último año del historial. */
function precios(historial, seg, mixProg, anio) {
  const vistos = new Set(), acc = {};
  const y = anio.slice(0, 4);
  for (const r of historial) {
    if (S(r.NIVEL).toUpperCase() !== 'PREGRADO') continue;
    const nm = N(r.NRO_MATRICULA), b = N(r.VALOR_MATRICULA), ne = N(r.VALOR_NETO); if (nm == null || b == null || ne == null || vistos.has(nm)) continue;
    const p = periodoNota(r.PERIODO_NOTA); if (!p || !p.startsWith(y) || p === anio) continue;
    vistos.add(nm);
    const doc = S(r.DOCUMENTO);
    let k = seg.get(doc);
    if (!k) { const m = mixProg[N(r.PROGRAMA)] || {}; k = Object.keys(m).sort((a, c) => m[c] - m[a])[0]; }
    if (!k) continue;
    const [sede, j] = k.split('|'); const u = unidadDeSede(sede);
    for (const kk of [`${u}|${j}`, u]) { const a = (acc[kk] ||= { n: 0, b: 0, ne: 0 }); a.n++; a.b += b; a.ne += ne; }
  }
  const out = {}; for (const k in acc) out[k] = { n: acc[k].n, bruto: acc[k].b / acc[k].n, neto: acc[k].ne / acc[k].n };
  return { anio: y, valores: out };
}

/** Filas de una hoja (la primera con encabezados) → objetos {encabezado: valor}. Busca la fila de encabezados entre las 10 primeras. */
export function aObjetos(filas, debeTener = []) {
  const norm = x => S(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const req = debeTener.map(norm);
  let h = filas.findIndex((f, i) => i < 10 && req.every(r => f.some(c => norm(c) === r)));
  if (h < 0) h = 0;
  const enc = filas[h].map(S);
  return filas.slice(h + 1).map(f => { const o = {}; enc.forEach((k, i) => { if (k) o[k] = f[i]; }); return o; });
}
