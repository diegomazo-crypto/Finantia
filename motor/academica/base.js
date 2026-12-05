/**
 * Planeación académica: construye la "base académica" a partir de los archivos de Registro.
 *
 * Entradas (filas de Excel como objetos {encabezado: valor}):
 *  - historial: hoja de vida académica de los estudiantes activos (DOCUMENTO, PROGRAMA, NIVEL, ESTADO, CODIGO,
 *    PERIODO_NOTA, TIPO_NOTA, NRO_MATRICULA, VALOR_MATRICULA, VALOR_NETO…), una fila por núcleo aprobado.
 *  - planes: planes de estudio (NIVEL, PROGRAMA, NOMBRE_PROGRAMA, PENSUM, PERIODO, NUCLEO, NOMBRE, ORDEN…).
 *  - listado (opcional): matrícula de un periodo con la sede, modalidad y jornada del grupo de cada estudiante
 *    (Cédula, Cod. Programa, Sede Estudiante, Sede grupo, Modalidad grupo, Jornada grupo, Tipo Nota, Núcleo).
 *
 * El historial puede ser solo de los activos o la historia completa (activos y retirados, con SEDE, MODALIDAD y
 * JORNADA del estudiante). Con la historia completa las tasas se miden periodo a periodo (tasasDesdeHistoria) y
 * el listado deja de ser necesario; los retirados no entran a la proyección.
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

/** Periodo de pregrado aproximado de una fecha (serial de Excel, 'AAAA-MM-DD…' o 'DD/MM/AAAA'): ene-feb 1, mar-abr 2, may-jul 3, ago-sep 4, oct-dic 5. */
export function periodoDeFecha(x) {
  let y, m;
  if (typeof x === 'number' && x > 1000) { const d = new Date(Math.round((x - 25569) * 864e5)); y = d.getUTCFullYear(); m = d.getUTCMonth() + 1; }
  else {
    const t = S(x), a = /^(\d{4})-(\d{1,2})/.exec(t), b = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
    if (a) { y = +a[1]; m = +a[2]; } else if (b) { y = +b[3]; m = +b[2]; } else return null;
  }
  if (!(m >= 1 && m <= 12)) return null;
  return `${y}-0${[1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 5, 5][m - 1]}`;
}

/** Periodos de pregrado: 5 de 8 semanas por año ('AAAA-01' … 'AAAA-05'); los demás números son de posgrado o reconocimientos. */
export const esPeriodoPregrado = p => /^\d{4}-0[1-5]$/.test(p || '');

/** Jornada del grupo: PD, PN, HN (Sabaneta), HV, V (virtual), BD, BN (nodo Barranquilla). «VIRTUAL BARRANQUILLA» es virtual. */
export function jornadaGrupo(sede, modalidad, jornada) {
  const s = S(sede).toUpperCase(), m = S(modalidad).toUpperCase(), j = S(jornada).toUpperCase();
  if (s.includes('BARRANQUILLA') && !s.includes('VIRTUAL')) return j === 'DIURNA' ? 'BD' : 'BN';
  if (s === 'SABANETA' || s === 'CENTRO') return j === 'DIURNA' ? 'PD' : m === 'HIBRIDA' ? 'HN' : 'PN';
  return m === 'HIBRIDA' ? 'HV' : 'V';
}
/**
 * Jornada del estudiante con su propia sede, modalidad y jornada (columnas SEDE, MODALIDAD, JORNADA de la historia).
 * Como la del grupo, salvo el nodo Barranquilla híbrido nocturno: en el listado esos estudiantes toman los grupos
 * híbridos nocturnos de Sabaneta (HN). Es la jornada más probable; con listado se usa la mezcla observada por perfil.
 */
export function jornadaEstudiante(sede, modalidad, jornada) {
  const s = S(sede).toUpperCase(), m = S(modalidad).toUpperCase(), j = S(jornada).toUpperCase();
  if (s.includes('BARRANQUILLA') && !s.includes('VIRTUAL') && m === 'HIBRIDA' && j === 'NOCTURNA') return 'HN';
  return jornadaGrupo(sede, modalidad, jornada);
}

/** Planes ordenados por programa|pensum (periodo del plan, orden, fila), nombres de núcleo y núcleos comunes. */
export function leerPlanes(planes) {
  const filas = planes.map((r, i) => ({ nivel: S(r.NIVEL).toUpperCase(), prog: N(r.PROGRAMA), nomProg: S(r.NOMBRE_PROGRAMA), pensum: N(r.PENSUM),
    per: N(r.PERIODO) || 0, cod: S(r.NUCLEO), nombre: S(r.NOMBRE).toUpperCase(), orden: N(r.ORDEN), cred: N(r.CREDITOS), i })).filter(r => r.prog != null && r.cod);
  filas.sort((a, b) => a.prog - b.prog || a.pensum - b.pensum || a.per - b.per || (a.orden ?? 1e9) - (b.orden ?? 1e9) || a.i - b.i);
  const planes_ = {}, nombres = {}, niveles = {}, carreras = {}, nombresProg = {}, creditos = {};
  for (const r of filas) {
    (planes_[`${r.prog}|${r.pensum}`] ||= []).push(r.cod);
    if (!(r.cod in nombres)) nombres[r.cod] = r.nombre;
    if (r.cred != null && !(r.cod in creditos)) creditos[r.cod] = r.cred;
    niveles[r.prog] = r.nivel;
    if (r.nomProg && !(r.prog in nombresProg)) nombresProg[r.prog] = r.nomProg.replace(/\s+/g, ' ').trim();
    if (r.nivel === 'PREGRADO') (carreras[r.nombre] ||= new Set()).add(r.nomProg);
  }
  const comunes = Object.keys(carreras).filter(k => carreras[k].size > 1).sort();
  /* año del plan en que aparece cada núcleo de pregrado por nombre (para no medir deserción con quienes ya se gradúan) */
  const anioPlan = {};
  for (const r of filas) if (r.nivel === 'PREGRADO' && r.per) anioPlan[r.nombre] = Math.min(anioPlan[r.nombre] ?? 99, r.per);
  const porProg = {};
  for (const k of Object.keys(planes_)) (porProg[Number(k.split('|')[0])] ||= []).push(k);
  return { planes: planes_, nombres, niveles, comunes, anioPlan, porProg, nombresProg, creditos };
}

const rangoEstado = e => (e.startsWith('MATRICULADO') ? 0 : e.startsWith('RETIRADO') ? 3 : e.includes('RESERVA') ? 1 : 2);
const normalizar = o => { const t = Object.values(o).reduce((a, b) => a + b, 0); return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / t])); };

/** Nombre de núcleo para comparar: sin tildes, mayúsculas y espacios simples. */
export const claveNucleo = n => String(n ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** El mismo núcleo con el nombre del plan anterior → nombre del plan nuevo: aprobar uno cumple el otro y se programan juntos. */
export const EQUIVALENCIAS_NUCLEOS = {
  'BUSINESS TOOLS AND TECHNIQUES': 'ALDEA GLOBAL 2: BUSINESS TOOLS AND TECHNIQUES',
  'NEGOCIOS Y MERCADOS': 'BUSINESS INTELLIGENCE 1: NEGOCIOS Y MERCADOS',
  'MERCADOS Y TENDENCIAS': 'PROSPECTIVA 1: MERCADOS Y TENDENCIAS',
  'ANALISIS DEL ENTORNO Y CREATIVIDAD': 'LABORATORIO DE IDEAS DE NEGOCIOS 1: ANALISIS DE ENTORNO Y CREATIVIDAD',
  'ANALISIS CONTABLE TRIDIMENSIONAL': 'GESTION DE INFORMACION 2: ANALISIS CONTABLE TRIDIMENSIONAL'
};

export function construirBase({ historial, planes, listado = null, periodoListado = null }) {
  const P = leerPlanes(planes);
  /* historial por estudiante (con la historia completa, también la jornada propia del estudiante) */
  const porDoc = new Map();
  for (const r of historial) {
    const doc = S(r.DOCUMENTO); if (!doc) continue;
    let e = porDoc.get(doc);
    if (!e) porDoc.set(doc, e = { rango: 9, progs: new Set(), cods: new Set(), normales: [] });
    /* quien tiene varios programas (2.200 en la historia) queda con el registro vigente: matriculado, luego en
       reserva, luego retirado; así un retiro de un programa anterior no saca a un estudiante activo */
    const estado = S(r.ESTADO).toUpperCase(), rango = rangoEstado(estado);
    e.progs.add(N(r.PROGRAMA));
    if (rango < e.rango) {
      const sede = S(r.SEDE).toUpperCase();
      Object.assign(e, { rango, prog: N(r.PROGRAMA), nivel: S(r.NIVEL).toUpperCase(), subnivel: S(r.SUBNIVEL).toUpperCase(), modalidad: S(r.MODALIDAD).toUpperCase(), estado, perRetiro: periodoDeFecha(r.FECHA_RETIRO),
        seg: sede ? `${sede}|${jornadaEstudiante(sede, r.MODALIDAD, r.JORNADA)}` : null, perfil: sede ? `${sede}|${S(r.MODALIDAD).toUpperCase()}|${S(r.JORNADA).toUpperCase()}` : null });
    }
    e.cods.add(S(r.CODIGO));
    const per = periodoNota(r.PERIODO_NOTA);
    if (S(r.TIPO_NOTA).toUpperCase() === 'CALIFICACION NORMAL' && per) e.normales.push(per);
  }
  /* listado: jornada y sede de cada estudiante matriculado (calificación normal) */
  const seg = new Map(), mixLis = {}, porPerfil = {};
  const lis = [];
  for (const r of listado || []) {
    if (S(r['Tipo Nota']).toUpperCase() !== 'CALIFICACION NORMAL') continue;
    const doc = S(r['Cédula'] ?? r.Cedula); if (!doc || seg.has(doc)) continue;
    const j = jornadaGrupo(r['Sede grupo'], r['Modalidad grupo'], r['Jornada grupo']);
    const sede = S(r['Sede Estudiante']).toUpperCase();
    seg.set(doc, `${sede}|${j}`);
    const prog = N(r['Cod. Programa']);
    const m = (mixLis[prog] ||= {}); m[`${sede}|${j}`] = (m[`${sede}|${j}`] || 0) + 1;
    lis.push({ doc, j, unidad: unidadDeSede(sede), nucleo: S(r['Núcleo']).toUpperCase() });
    /* mezcla de jornadas de grupo por perfil del estudiante (sede|modalidad|jornada propios): un estudiante del
       nodo con modalidad virtual toma grupos del nodo y virtuales, por ejemplo */
    const pf = porDoc.get(doc)?.perfil;
    if (pf) { const q = (porPerfil[pf] ||= {}); q[`${pf.split('|')[0]}|${j}`] = (q[`${pf.split('|')[0]}|${j}`] || 0) + 1; }
  }
  const retirado = e => e.estado.startsWith('RETIRADO');
  /* mezcla sede|jornada por programa: la del listado; sin listado, la de los activos de la historia */
  let mixProg = mixLis;
  if (!lis.length) {
    mixProg = {};
    for (const e of porDoc.values()) if (e.nivel === 'PREGRADO' && e.seg && !retirado(e)) { const m = (mixProg[e.prog] ||= {}); m[e.seg] = (m[e.seg] || 0) + 1; }
  }
  for (const k in mixProg) mixProg[k] = normalizar(mixProg[k]);
  /* periodo en curso: el más reciente con notas normales; quien ya aprobó en él no vuelve a cursarlo */
  let ultimo = '';
  for (const e of porDoc.values()) if (e.nivel === 'PREGRADO') for (const p of e.normales) if (p > ultimo && esPeriodoPregrado(p)) ultimo = p;
  /* núcleos que le faltan a cada estudiante de pregrado, con el pensum de su programa que más tiene aprobado */
  /* un núcleo del plan cuenta como aprobado si se aprobó su código, otro código con el mismo nombre o su equivalente
     del plan nuevo (p. ej. NEGOCIOS Y MERCADOS ↔ BUSINESS INTELLIGENCE 1: NEGOCIOS Y MERCADOS) */
  const EQ = Object.fromEntries(Object.entries(EQUIVALENCIAS_NUCLEOS).map(([a, b]) => [claveNucleo(a), claveNucleo(b)]));
  const claveDe = c => { const k = claveNucleo(P.nombres[c] || c); return EQ[k] || k; };
  const aprobado = e => { if (!e.claves) e.claves = new Set([...e.cods].filter(c => P.nombres[c]).map(claveDe)); return c => e.cods.has(c) || e.claves.has(claveDe(c)); };
  const faltantes = (e, prog = e.prog) => {
    const ok = aprobado(e);
    let best = null, bv = -1;
    for (const k of P.porProg[prog] || []) {
      const v = P.planes[k].filter(ok).length;
      if (v > bv || (v === bv && Number(k.split('|')[1]) > Number(best.split('|')[1]))) { best = k; bv = v; }
    }
    return best ? P.planes[best].filter(c => !ok(c)) : null;
  };
  /* ESIC: ninguna columna lo marca. Regla de la auditoría (2026-12-02): estudiante de pregrado cuya última matrícula
     del año en curso tiene valor neto < 5% del bruto (su ingreso llega por la participación ESIC, no por matrícula).
     Siguen contando para grupos y docencia, pero no generan ingreso de matrícula. */
  const esic = esicDelAnio(historial, ultimo.slice(0, 4));
  const estudiantes = [];
  let retirados = 0, graduados = 0, nEsic = 0;
  for (const [doc, e] of porDoc) {
    if (e.nivel !== 'PREGRADO') continue;
    const pend = faltantes(e);
    if (retirado(e)) {
      retirados++;
      e.graduado = [...e.progs].some(pr => { const f = faltantes(e, pr); return f != null && f.length <= 1; });
      if (e.graduado) graduados++;
      continue;
    }
    if (!pend || !pend.length) continue;
    const first = e.normales.length ? e.normales.reduce((a, b) => (a < b ? a : b)) : null;
    const pf = porPerfil[e.perfil];
    const mix = seg.has(doc) ? { [seg.get(doc)]: 1 } : pf && Object.values(pf).reduce((x, y) => x + y, 0) >= 20 ? normalizar(pf) : e.seg ? { [e.seg]: 1 } : (mixProg[e.prog] || {});
    const activo = e.estado.startsWith('MATRICULADO');
    const ult = e.normales.filter(esPeriodoPregrado).reduce((a, b) => (a > b ? a : b), '');
    if (esic.has(doc)) nEsic++;
    estudiantes.push({ prog: e.prog, estado: activo ? 'MATRICULADO' : 'RESERVA', pend, first, enCurso: e.normales.includes(ultimo), mix, ...(esic.has(doc) ? { esic: true } : {}),
      ...(activo ? {} : { fuera: ult ? Math.max(1, periodosEntre(ult, ultimo)) : null }) });
  }
  /* posgrado: estudiantes vigentes (matriculados y en reserva) con los núcleos que les faltan; año de ingreso = el de su primera nota */
  const posgrado = [];
  let anioPos = '';
  for (const e of porDoc.values()) if (e.nivel === 'POSGRADO') for (const p of e.normales) if (p.slice(0, 4) > anioPos) anioPos = p.slice(0, 4);
  for (const e of porDoc.values()) {
    if (e.nivel !== 'POSGRADO' || retirado(e) || !['ESPECIALIZACION', 'MAESTRIA'].includes(e.subnivel)) continue;
    const pend = faltantes(e); if (!pend || !pend.length) continue;
    const ingreso = e.normales.length ? e.normales.reduce((a, b) => (a < b ? a : b)).slice(0, 4) : null;
    posgrado.push({ sub: e.subnivel, tipo: tipoPosgrado(e.subnivel, P.nombresProg[e.prog]), prog: e.prog, unidad: unidadDeSede(e.seg ? e.seg.split('|')[0] : ''), modalidad: e.modalidad === 'VIRTUAL' ? 'Virtual' : 'Presencial',
      estado: e.estado.startsWith('MATRICULADO') ? 'MATRICULADO' : 'RESERVA', pend: pend.length, ingreso, nuevo: ingreso === anioPos });
  }
  const segDe = doc => seg.get(doc) || porDoc.get(doc)?.seg || null;
  const tl = tasasHistoricas({ listado: lis, porDoc, P, periodoListado: periodoListado || `${ultimo.slice(0, 4)}-01`, periodoActual: ultimo });
  const th = retirados ? tasasDesdeHistoria({ porDoc, periodoActual: ultimo }) : null;
  let tasas = th || tl;
  if (th && tl) for (const c in th.por) if (tl.por[c]) th.por[c].perdida = tl.por[c].perdida;
  if (th && tl) Object.assign(th, { periodoListado: tl.periodoListado });
  const { porProg, ...planesSinIndice } = P;
  return { estudiantes, ...planesSinIndice, mixProg, tasas,
    precios: precios(historial, segDe, mixProg, ultimo, esic), periodoActual: ultimo,
    posgrado: { anio: anioPos, estudiantes: posgrado, precios: preciosPosgrado(historial, anioPos, P.nombresProg) },
    resumen: { posgrado: posgrado.length, estudiantes: estudiantes.length, esic: nEsic, historial: porDoc.size, listado: lis.length, retirados, graduados } };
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
    const e = porDoc.get(r.doc), vivo = !!e && !e.estado.startsWith('RETIRADO'), aprobo = !!e && e.normales.includes(periodoListado);
    const niv = P.anioPlan[r.nucleo], mide = niv == null || niv < 4;
    for (const c of [r.j, r.unidad, 'Total']) sumar(c, vivo, aprobo, mide);
  }
  const out = { metodo: 'listado', periodoListado, periodos: k, por: {} };
  for (const c in acc) {
    const o = acc[c];
    out.por[c] = { matriculados: o.n, desercion: o.n ? 1 - Math.pow(o.vivos / o.n, 1 / k) : null, perdida: o.nVivos ? 1 - o.aprobaron / o.nVivos : null };
  }
  return out;
}

/**
 * Tasas por periodo medidas con la historia completa, por jornada del estudiante, unidad y total.
 * Para cada estudiante con nota normal en un periodo p (de los `ventana` periodos cerrados más recientes que
 * tienen dos periodos siguientes cerrados):
 *  - deserta: p es su última nota normal, está RETIRADO y no se graduó (le falta más de un núcleo del plan);
 *  - se gradúa: p es su última nota y está RETIRADO con el plan completo (o le falta uno);
 *  - ausente: no tiene nota en p+1 sin haber desertado ni haberse graduado (reserva de cupo o pérdida de todo lo cursado);
 *  - regresa: de los ausentes, los que tienen nota en p+2.
 * Regreso por tiempo por fuera: para cada estudiante sin nota en p que ya tenía notas antes, no graduado y no retirado
 * antes de p+1 (por FECHA_RETIRO; sin fecha, un retirado no cuenta), la proporción que tiene nota en p+1, según los
 * periodos que lleva sin nota contando p (tramos 1, 2, 3, 4-5, 6-10, 11+). Es una tasa por periodo: quien no vuelve
 * puede volver después.
 * El periodo en curso no se usa (sus notas están incompletas). Solo cuentan quienes entraron desde `ingresoDesde`
 * (2018: planes de estudio nuevos). Sin documentos en la salida.
 */
export const TRAMOS_FUERA = ['1', '2', '3', '4-5', '6-10', '11+'];
export const tramoFuera = k => (k <= 1 ? '1' : k === 2 ? '2' : k === 3 ? '3' : k <= 5 ? '4-5' : k <= 10 ? '6-10' : '11+');

export function tasasDesdeHistoria({ porDoc, periodoActual, ventana = 7, ingresoDesde = '2018-01' }) {
  const per = new Set(), docs = [];
  for (const e of porDoc.values()) {
    if (e.nivel !== 'PREGRADO') continue;
    const ps = [...new Set(e.normales.filter(esPeriodoPregrado))].sort(); if (!ps.length) continue;
    if (ps[0] < ingresoDesde) continue; /* solo quienes entraron con los planes de estudio nuevos */
    for (const p of ps) per.add(p);
    docs.push({ e, ps: new Set(ps), last: ps[ps.length - 1] });
  }
  const cerrados = [...per].filter(p => p < periodoActual).sort();
  const medir = cerrados.slice(0, Math.max(0, cerrados.length - 2)).slice(-ventana);
  if (!medir.length) return null;
  const sig = Object.fromEntries(medir.map(p => { const i = cerrados.indexOf(p); return [p, [cerrados[i + 1], cerrados[i + 2]]]; }));
  const acc = {};
  for (const { e, ps, last } of docs) {
    const j = e.seg ? e.seg.split('|')[1] : null, u = unidadDeSede(e.seg ? e.seg.split('|')[0] : '');
    for (const p of medir) {
      if (!ps.has(p)) continue;
      const ret = e.estado.startsWith('RETIRADO') && last === p;
      const des = ret && !e.graduado, gr = ret && !!e.graduado;
      const aus = !ps.has(sig[p][0]) && !des && !gr, vuelve = aus && ps.has(sig[p][1]);
      for (const c of [j, u, 'Total']) {
        if (!c) continue;
        const o = (acc[c] ||= { n: 0, des: 0, gr: 0, aus: 0, vuelve: 0 });
        o.n++; o.des += des; o.gr += gr; o.aus += aus; o.vuelve += vuelve;
      }
    }
  }
  const rt = {};
  for (const { e, ps } of docs) {
    if (e.graduado) continue;
    const ret = e.estado.startsWith('RETIRADO'), notas = [...ps].sort();
    for (const p of medir) {
      if (ps.has(p)) continue;
      let prev = null; for (const q of notas) { if (q < p) prev = q; else break; }
      if (!prev) continue;
      const p1 = sig[p][0];
      if (ret && (!e.perRetiro || e.perRetiro <= p1)) continue;
      const o = (rt[tramoFuera(periodosEntre(prev, p))] ||= { n: 0, v: 0 }); o.n++; o.v += ps.has(p1);
    }
  }
  const out = { metodo: 'historia', ingresoDesde, desde: medir[0], hasta: medir[medir.length - 1], periodos: medir.length, por: {},
    regresoPorTiempo: Object.fromEntries(TRAMOS_FUERA.filter(t => rt[t]).map(t => [t, { observaciones: rt[t].n, regreso: rt[t].v / rt[t].n }])) };
  for (const c in acc) {
    const o = acc[c];
    out.por[c] = { matriculados: Math.round(o.n / medir.length), observaciones: o.n, desercion: o.des / o.n, graduacion: o.gr / o.n, ausencia: o.aus / o.n, regreso: o.aus ? o.vuelve / o.aus : null, perdida: null };
  }
  return out;
}

/**
 * Supuestos con las tasas medidas en la historia (método 'historia'):
 *  - deserción por jornada = la medida (si la jornada no tiene observaciones, queda la actual);
 *  - pausa = la ausencia medida sin la parte que explica la pérdida: en la historia, «ausente» es no aprobar nada en
 *    el periodo siguiente, que incluye a quien se matriculó y perdió. pausa = (ausencia − p̄) / (1 − p̄), con p̄ la
 *    pérdida de los supuestos ponderada por los estudiantes de cada jornada (o la medida, si hubo listado);
 *  - recuperación = el regreso medido al periodo siguiente;
 *  - regreso por tiempo por fuera = el medido por tramo (si todos los tramos tienen al menos 30 observaciones).
 */
export function supuestosMedidos(tasas, sup) {
  if (!tasas || tasas.metodo !== 'historia') return null;
  const T = tasas.por, out = { desercion: { ...sup.desercion }, perdida: { ...sup.perdida } };
  for (const j of JORNADAS) {
    if (T[j]?.observaciones >= 30) out.desercion[j] = T[j].desercion;
    if (T[j]?.perdida != null) out.perdida[j] = T[j].perdida;
  }
  let n = 0, pp = 0;
  for (const j of JORNADAS) if (T[j]) { n += T[j].observaciones; pp += T[j].observaciones * out.perdida[j]; }
  const pb = n ? pp / n : 0;
  out.pausa = Math.max(0, (T.Total.ausencia - pb) / (1 - pb));
  if (T.Total.regreso != null) out.recuperacion = T.Total.regreso;
  const R = tasas.regresoPorTiempo || {};
  if (TRAMOS_FUERA.every(t => R[t]?.observaciones >= 30)) out.regresoPorTiempo = Object.fromEntries(TRAMOS_FUERA.map(t => [t, R[t].regreso]));
  return out;
}

/** Valor de matrícula promedio (bruto y neto) por unidad|jornada, de las matrículas del último año del historial. */
/** Documentos de pregrado cuya última matrícula del año `y` tiene neto < 5% del bruto (estudiantes de ESIC). */
export function esicDelAnio(historial, y) {
  const ult = new Map();
  for (const r of historial) {
    if (S(r.NIVEL).toUpperCase() !== 'PREGRADO') continue;
    const nm = N(r.NRO_MATRICULA), b = N(r.VALOR_MATRICULA), ne = N(r.VALOR_NETO); if (nm == null || b == null || ne == null) continue;
    const p = periodoNota(r.PERIODO_NOTA); if (!p || !p.startsWith(y)) continue;
    const doc = S(r.DOCUMENTO), a = ult.get(doc);
    if (!a || p > a.p || (p === a.p && nm > a.nm)) ult.set(doc, { p, nm, b, ne });
  }
  return new Set([...ult].filter(([, a]) => a.b > 0 && a.ne < 0.05 * a.b).map(([d]) => d));
}

function precios(historial, segDe, mixProg, anio, esic = new Set()) {
  const vistos = new Set(), acc = {};
  const y = anio.slice(0, 4);
  for (const r of historial) {
    if (S(r.NIVEL).toUpperCase() !== 'PREGRADO') continue;
    const nm = N(r.NRO_MATRICULA), b = N(r.VALOR_MATRICULA), ne = N(r.VALOR_NETO); if (nm == null || b == null || ne == null || vistos.has(nm)) continue;
    const p = periodoNota(r.PERIODO_NOTA); if (!p || !p.startsWith(y) || p === anio) continue;
    vistos.add(nm);
    const doc = S(r.DOCUMENTO); if (esic.has(doc)) continue;
    let k = segDe(doc);
    if (!k) { const m = mixProg[N(r.PROGRAMA)] || {}; k = Object.keys(m).sort((a, c) => m[c] - m[a])[0]; }
    if (!k) continue;
    const [sede, j] = k.split('|'); const u = unidadDeSede(sede);
    for (const kk of [`${u}|${j}`, u]) { const a = (acc[kk] ||= { n: 0, b: 0, ne: 0 }); a.n++; a.b += b; a.ne += ne; }
  }
  const out = {}; for (const k in acc) out[k] = { n: acc[k].n, bruto: acc[k].b / acc[k].n, neto: acc[k].ne / acc[k].n };
  return { anio: y, valores: out };
}

/**
 * Valor de posgrado del año más reciente: por núcleo cursado (subnivel|unidad y subnivel: suma del valor de las matrículas,
 * cada NRO_MATRICULA una vez, ÷ núcleos con nota normal) y por bloque (tipo|unidad y tipo, con MBA aparte: valor
 * promedio de una matrícula, que es un bloque).
 */
export const tipoPosgrado = (sub, nombreProg) => (/MBA/.test(S(nombreProg).toUpperCase()) ? 'MBA' : sub);

function preciosPosgrado(historial, anio, nombresProg = {}) {
  const mats = new Map(), acc = {}, bloque = {};
  for (const r of historial) {
    if (S(r.NIVEL).toUpperCase() !== 'POSGRADO' || S(r.TIPO_NOTA).toUpperCase() !== 'CALIFICACION NORMAL') continue;
    const p = periodoNota(r.PERIODO_NOTA); if (!p || p.slice(0, 4) !== anio) continue;
    const nm = N(r.NRO_MATRICULA), b = N(r.VALOR_MATRICULA), ne = N(r.VALOR_NETO); if (nm == null || b == null || ne == null) continue;
    const sub = S(r.SUBNIVEL).toUpperCase(), u = unidadDeSede(r.SEDE);
    const keys = [`${sub}|${u}`, sub];
    let m = mats.get(nm);
    if (!m) {
      mats.set(nm, m = true);
      for (const k of keys) { const a = (acc[k] ||= { n: 0, nuc: 0, b: 0, ne: 0 }); a.n++; a.b += b; a.ne += ne; }
      const t = tipoPosgrado(sub, nombresProg[N(r.PROGRAMA)]);
      for (const k of [`${t}|${u}`, t]) { const a = (bloque[k] ||= { n: 0, b: 0, ne: 0 }); a.n++; a.b += b; a.ne += ne; }
    }
    for (const k of keys) acc[k].nuc++;
  }
  const out = {}, porBloque = {};
  for (const k in acc) { const a = acc[k]; out[k] = { matriculas: a.n, nucleos: a.nuc, bruto: a.b / a.nuc, neto: a.ne / a.nuc }; }
  for (const k in bloque) { const a = bloque[k]; porBloque[k] = { matriculas: a.n, bruto: a.b / a.n, neto: a.ne / a.n }; }
  return { anio, valores: out, porBloque };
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
