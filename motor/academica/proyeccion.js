/**
 * Planeación académica de pregrado: simulación por estudiante (Monte Carlo) de los próximos periodos.
 *
 * Cada periodo de 8 semanas:
 *  1. Entran los nuevos (tabla de metas comerciales por programa e intake; la jornada sale de la mezcla de los nuevos del año en curso).
 *  2. Cada estudiante activo se matricula o entra en reserva de cupo. Quien está en reserva tiene una sola oportunidad de volver,
 *     el periodo siguiente, con la tasa de recuperación (es lo que se mide: ausente en p+1 que vuelve en p+2); si no vuelve,
 *     sale (noVuelven; en el resumen por periodo se suma a los desertores). Con `regresoPorTiempo`, en cambio, el regreso es
 *     escalonado: cada periodo en reserva vuelve con la tasa del tramo de periodos que lleva por fuera, y si no vuelve sigue en reserva. Los que ya están en reserva siguen en reserva el periodo en curso
 *     (su matrícula ya se conoce) y tienen su oportunidad el periodo siguiente.
 *  3. Oferta: se abre un núcleo en una jornada si su demanda de primera opción llega al mínimo; el estudiante toma el
 *     primero de sus próximos `ventana` núcleos pendientes que esté abierto en su jornada o en una alterna; si ninguno, se abre el suyo.
 *  4. Grupos = techo(estudiantes ÷ tope de la jornada).
 *  5. Aprueba (o pierde y lo repite), se gradúa al terminar o deserta con la tasa de su jornada (los nuevos, en su primer
 *     periodo, con la deserción de nuevos de su sede).
 *
 * Los estudiantes (matriculados, reserva, graduados, desertores) son el promedio de las réplicas; la programación
 * (núcleos y grupos) es la de la réplica mediana en matrículas del año objetivo, para que los grupos sean enteros.
 */
import { JORNADAS, tramoFuera, claveNucleo, EQUIVALENCIAS_NUCLEOS } from './base.js';

/* Tasas medidas con la facturación 2026 cruzada con la historia (análisis del 2026-12-05, adoptado por Diego):
   deserción por periodo de los antiguos por jornada; los nuevos desertan en su primer periodo con la tasa de su sede
   (quien paga y no aprueba nada no aparece en la historia); reserva de cupo (pausa) = no paga el periodo siguiente sin retirarse;
   regreso con un periodo por fuera = el de la facturación (los demás tramos, los medidos en la historia);
   pérdida = núcleos perdidos por quienes siguen (listado 1-2026). */
export const FUENTE_TASAS = 'facturacion-2026';
export const SUPUESTOS_ACADEMICOS = {
  fuenteTasas: FUENTE_TASAS,
  desercion: { PD: 0.029, PN: 0.062, HN: 0.026, HV: 0.048, V: 0.048, BD: 0.096, BN: 0.062 },
  desercionNuevo: { Sabaneta: 0.170, Barranquilla: 0.216 },   /* deserción del primer periodo de los nuevos (facturación 2026) */
  perdida: { PD: 0.023, PN: 0.031, HN: 0.022, HV: 0.033, V: 0.037, BD: 0.016, BN: 0.016 },
  pausa: 0.122,
  recuperacion: 0.60,          /* solo si no hay regreso por tiempo: de quienes entran en reserva, los que vuelven el periodo siguiente (una sola oportunidad) */
  regresoPorTiempo: { '1': 0.543, '2': 0.382, '3': 0.251, '4-5': 0.183, '6-10': 0.187, '11+': 0.140 },  /* regreso por periodo según periodos por fuera */
  valorFacturado: { Sabaneta: null, Barranquilla: null }, /* bruto facturado por matrícula del año base; si se da, calibra el valor del historial */
  preciosPrograma: null,   /* facturación del año base sin ESIC por unidad, programa y jornada: {unidad: {'PROGRAMA|JORNADA': {matriculas, bruto, descuento}}} */
  notasCredito: { Sabaneta: 0.0342, Barranquilla: 0.0579 },  /* notas crédito 2026 de pregrado ÷ neto facturado sin ESIC (auditoría 2026-12-02) */
  metas: { Sabaneta: [685, 202, 248, 300, 169], Barranquilla: [140, 34, 42, 51, 29] },  /* totales por intake del formato anterior (sin tabla por programa) */
  crecimiento: 0,              /* crecimiento anual de las metas después del año objetivo */
  tope: { PD: 40, PN: 40, HN: 40, HV: 40, V: 60, BD: 40, BN: 40 },  /* Barranquilla 40: Diego verificó los salones (2026-12-01) */
  minimo: { PD: 12, PN: 12, HN: 12, HV: 12, V: 15, BD: 8, BN: 8 },
  ventana: 3,
  replicas: 30,
  semilla: 7,
  periodos: 10,                /* periodos a simular después del periodo en curso */
  alterna: { BD: ['BN', 'V'], BN: ['BD', 'V'], PN: ['HN', 'PD'], HN: ['PN'], HV: ['V'], PD: [], V: [] },
  /* el mismo núcleo con el nombre del plan anterior → nombre del plan nuevo: se programan juntos */
  equivalencias: EQUIVALENCIAS_NUCLEOS,
  sinGrupo: ['PROYECCION PROFESIONAL'],
  /* núcleos distintos que se dictan en un mismo grupo (como lo hace el equipo con las introducciones a las ingenierías) */
  gruposCompartidos: [
    { nombre: 'INTRODUCCION A LAS INGENIERIAS', nucleos: ['INTRODUCCION A LA INGENIERIA DE SISTEMAS', 'INTRODUCCION A LA INGENIERIA INDUSTRIAL',
      'INTRODUCCION A LA INGENIERIA ROBOTICA', 'INTRODUCCION A LA INGENIERIA FINANCIERA Y DE RIESGOS', 'INTRODUCCION A LA INGENIERIA AMBIENTAL'] }
  ],  /* núcleos que el estudiante cursa sin grupo programado (como lo hace el equipo) */
  hibridasJuntas: true,                 /* híbrida virtual (HV) y nocturna (HN) en los mismos grupos (Diego, 2026-12-03) */
  nocturnaBarranquillaPropia: true,     /* el híbrido nocturno de Barranquilla va en grupos propios (BN), no con Sabaneta; la virtual sí se junta */
  mellizos: 'abiertos',                 /* núcleos de 4 créditos se cursan de a dos en el periodo: true = siempre; 'abiertos' = el segundo solo si su grupo abre; false = no */
  /* metas comerciales: nuevos por programa e intake (Así Vamos 2027 en el intake 1; Barranquilla enviada aparte por Diego; los intakes 2 a 5
     reparten la meta del escenario Moderado del presupuesto en proporción a la del intake 1). programa = nombre del programa en los planes;
     0 = no abre en ese intake. Dentro del programa, la jornada y el código salen de la mezcla de los nuevos del año en curso. */
  metasPrograma: {
    Sabaneta: [
      { programa: 'ADMINISTRACION DE NEGOCIOS INTERNACIONALES', metas: [86, 27, 33, 41, 23] },
      { programa: 'ADMINISTRACION DE EMPRESAS', metas: [130, 41, 51, 61, 35] },
      { programa: 'ADMINISTRACION DE MERCADEO', metas: [76, 24, 30, 36, 20] },
      { programa: 'ADMINISTRACION HUMANA', metas: [44, 14, 17, 21, 12] },
      { programa: 'ADMINISTRACION FINANCIERA', metas: [50, 16, 19, 24, 13] },
      { programa: 'CONTADURIA PUBLICA', metas: [38, 12, 15, 18, 10] },
      { programa: 'MARKETING DIGITAL', metas: [80, 25, 31, 38, 21] },
      { programa: 'DERECHO', metas: [48, 0, 0, 0, 0] },
      { programa: 'INGENIERIA DE SISTEMAS', metas: [43, 14, 17, 20, 11] },
      { programa: 'INGENIERIA FINANCIERA Y DE RIESGO', metas: [35, 11, 14, 16, 9] },
      { programa: 'INGENIERIA INDUSTRIAL', metas: [18, 6, 7, 8, 5] },
      { programa: 'INGENIERIA ROBOTICA', metas: [15, 5, 6, 7, 4] },
      { programa: 'ESTADISTICA Y CIENCIA DE DATOS', metas: [22, 7, 8, 10, 6] }
    ],
    Barranquilla: [
      { programa: 'ADMINISTRACION DE EMPRESAS', metas: [26, 7, 8, 10, 6] },
      { programa: 'ADMINISTRACION HUMANA', metas: [17, 5, 5, 7, 4] },
      { programa: 'ADMINISTRACION FINANCIERA', metas: [11, 3, 4, 4, 3] },
      { programa: 'CONTADURIA PUBLICA', metas: [14, 4, 5, 6, 3] },
      { programa: 'ADMINISTRACION DE MERCADEO', metas: [13, 4, 4, 5, 3] },
      { programa: 'ADMINISTRACION DE NEGOCIOS INTERNACIONALES', metas: [14, 4, 4, 6, 3] },
      { programa: 'INGENIERIA INDUSTRIAL', metas: [7, 2, 2, 3, 2] },
      { programa: 'INGENIERIA DE SISTEMAS', metas: [5, 1, 2, 2, 1] },
      { programa: 'DERECHO', metas: [13, 0, 0, 0, 0] },
      { programa: 'INGENIERIA FINANCIERA Y DE RIESGO', metas: [5, 1, 2, 2, 1] },
      { programa: 'MARKETING DIGITAL', metas: [5, 1, 2, 2, 1] },
      { programa: 'ESTADISTICA Y CIENCIA DE DATOS', metas: [5, 1, 2, 2, 1] },
      { programa: 'INGENIERIA ROBOTICA', metas: [5, 1, 2, 2, 1] }
    ]
  }
};
export { claveNucleo };

/**
 * Tabla única de metas comerciales: nuevos por programa e intake (1 a 5) en cada unidad.
 * Formato: { Sabaneta: [{ programa, metas: [i1, i2, i3, i4, i5] }], Barranquilla: [...] }. El total de cada intake es la suma de la columna.
 * Compatibilidad con el formato anterior ({ programa, meta, intakes } más los totales por intake en `metas`): la meta de cada intake
 * se reparte entre los programas que abren en él en proporción a su meta, así que los totales y la mezcla quedan iguales.
 * Sin programas en una unidad: una sola fila «Todos los programas» con los totales (la mezcla es la de los nuevos del año en curso).
 */
export function tablaMetas(S) {
  const out = {};
  for (const u of ['Sabaneta', 'Barranquilla']) {
    const L = S.metasPrograma?.[u], tot = S.metas?.[u] || [0, 0, 0, 0, 0];
    if (!Array.isArray(L) || !L.length) { out[u] = [{ programa: null, metas: tot.slice() }]; continue; }
    if (L.every(q => Array.isArray(q.metas))) { out[u] = L.map(q => ({ programa: q.programa, metas: q.metas.slice(0, 5) })); continue; }
    const abre = (q, k) => !(Array.isArray(q.intakes) && q.intakes.length) || q.intakes.includes(k + 1);
    out[u] = L.map(q => ({ programa: q.programa, metas: tot.map((T, k) => { const d = L.reduce((a, x) => a + (abre(x, k) ? x.meta || 0 : 0), 0); return abre(q, k) && d ? T * (q.meta || 0) / d : 0; }) }));
  }
  return out;
}
/**
 * Si se dan solo los totales por intake (`metas`, formato anterior) sin tabla por programa, la tabla por defecto
 * se escala a esos totales: la mezcla de programas es la de por defecto y los totales, los dados.
 */
export function conMetas(sup = {}) {
  const S = { ...SUPUESTOS_ACADEMICOS, ...sup };
  if (sup.metas && !sup.metasPrograma) {
    const T = tablaMetas(SUPUESTOS_ACADEMICOS), D = totalesMetas(T);
    S.metasPrograma = Object.fromEntries(Object.entries(T).map(([u, L]) => [u, L.map(q => ({ programa: q.programa, metas: q.metas.map((m, k) => (D[u][k] ? m * (sup.metas[u]?.[k] ?? D[u][k]) / D[u][k] : 0)) }))]));
  }
  return S;
}
/** Totales por intake de la tabla de metas. */
export const totalesMetas = T => Object.fromEntries(Object.entries(T).map(([u, L]) => [u, [0, 1, 2, 3, 4].map(k => L.reduce((a, q) => a + (q.metas[k] || 0), 0))]));

/** Generador reproducible (mulberry32). */
export function generador(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/* semilla derivada de varios enteros: cada estudiante y cada sorteo de nuevos tiene su propio flujo de azar, para que
   cambiar una regla de programación no mueva el azar (ni las cifras) de los estudiantes que esa regla no toca */
const semillaDe = (...xs) => { let h = 2166136261; for (const x of xs) { h = Math.imul(h ^ (x >>> 0), 16777619); h ^= h >>> 13; } return h >>> 0; };
const elegir = (rnd, pesos, total) => { let x = rnd() * total; for (let i = 0; i < pesos.length; i++) { x -= pesos[i]; if (x < 0) return i; } return pesos.length - 1; };
const unidad = sede => (String(sede).includes('BARRANQUILLA') ? 'Barranquilla' : 'Sabaneta');

/** Periodos simulados: el periodo en curso ('AAAA-MM') y los n siguientes, como 'AAAA-P'. */
export function periodosDesde(actual, n) {
  let y = Number(actual.slice(0, 4)), p = Number(actual.slice(5));
  const out = [`${y}-${p}`];
  for (let i = 0; i < n; i++) { p++; if (p > 5) { p = 1; y++; } out.push(`${y}-${p}`); }
  return out;
}

/** Claves ordenadas: el resultado no depende del orden en que se guardó el objeto (jsonb reordena las claves). */
function mezcla(par) {
  const claves = Object.keys(par).sort(), pesos = claves.map(k => par[k]);
  return { claves, pesos, total: pesos.reduce((a, b) => a + b, 0) };
}

/**
 * @param {object} base  salida de construirBase (sin documentos)
 * @param {object} [sup] supuestos; se mezclan sobre SUPUESTOS_ACADEMICOS
 * @returns {{ periodos, anioObjetivo, supuestos, estados, programacion, alternas, rango, replicaMediana }}
 */
export function proyectar(base, sup = {}) {
  const S = conMetas(sup);
  /* ESIC no es de CEIPA: no abre grupos, no genera cátedra ni ingreso y no entra en la mezcla de los nuevos */
  const ests = base.estudiantes.filter(e => !e.esic), esicExcluidos = base.estudiantes.length - ests.length;
  const PER = periodosDesde(base.periodoActual, S.periodos);
  const RT = S.regresoPorTiempo && Object.keys(S.regresoPorTiempo).length ? S.regresoPorTiempo : null;
  const anio0 = Number(base.periodoActual.slice(0, 4)), anioObjetivo = anio0 + 1;
  const EQ = Object.fromEntries(Object.entries(S.equivalencias || {}).map(([a, b]) => [claveNucleo(a), claveNucleo(b)]));
  const canon = {}; for (const n of Object.values(base.nombres)) canon[claveNucleo(n)] ||= n.replace(/\s+/g, ' ').trim();
  const memo = new Map();
  const GC = {}; for (const g of S.gruposCompartidos || []) for (const n of g.nucleos || []) GC[claveNucleo(n)] = g.nombre.replace(/\s+/g, ' ').trim();
  /* nombre con el que el núcleo se programa: canónico, con equivalencias y grupos compartidos */
  const nombre = c => { let v = memo.get(c); if (v === undefined) { const k = claveNucleo(base.nombres[c] || c), d = EQ[k] || k; v = GC[d] || canon[d] || d; memo.set(c, v); } return v; };
  const comunes = new Set(base.comunes.map(n => nombre(n)));
  const sinGrupo = new Set((S.sinGrupo || []).map(n => nombre(n)));
  const CR = base.creditos || {}, medio = c => S.mellizos && CR[c] === 4;
  const bnPropia = (u, seg) => !!S.nocturnaBarranquillaPropia && u === 'Barranquilla' && seg === 'HN';
  const segDe = (u, seg) => (bnPropia(u, seg) ? 'BN' : seg);
  /* jornada en la que el estudiante toma el núcleo: el nocturno de Barranquilla ve los comunes en BN y los específicos con Sabaneta (HN) */
  /* con hibridasJuntas, la híbrida virtual (HV) toma sus núcleos en los grupos de la híbrida nocturna (HN) */
  const hvJunta = s => !!S.hibridasJuntas && s.seg === 'HV';
  const jor = (s, o) => ((s.bq && !comunes.has(o)) || hvJunta(s) ? 'HN' : s.seg);
  /* Pensum más reciente por programa (el que toman los nuevos) */
  const ultimoPlan = {};
  for (const k of Object.keys(base.planes)) { const [pr, pe] = k.split('|').map(Number); if (!(pr in ultimoPlan) || pe > ultimoPlan[pr]) ultimoPlan[pr] = pe; }
  /* Mezcla de los nuevos: programa, jornada y sede de quienes empezaron en el año en curso (o sin primera nota) */
  const mixN = { Sabaneta: {}, Barranquilla: {} };
  for (const e of ests) {
    if (e.first && e.first < `${anio0}-01`) continue;
    for (const [k, w] of Object.entries(e.mix || {})) {
      const [sede, j] = k.split('|'); const m = mixN[unidad(sede)], kk = `${e.prog}|${j}|${sede}`;
      m[kk] = (m[kk] || 0) + w;
    }
  }
  const mezN = { Sabaneta: mezcla(mixN.Sabaneta), Barranquilla: mezcla(mixN.Barranquilla) };
  /* con metas por programa: mezcla por intake = meta del programa × participación de cada código y jornada dentro del programa */
  const progDe = pr => claveNucleo(base.nombresProg?.[pr] || '');
  const mezNI = {}, TM = tablaMetas(S), TOT = totalesMetas(TM);
  for (const u of ['Sabaneta', 'Barranquilla']) {
    const L = TM[u].filter(q => q.programa); if (!L.length) continue;
    const fam = {}; for (const [k, w] of Object.entries(mixN[u])) { const f = progDe(Number(k.split('|')[0])); (fam[f] ||= {})[k] = w; }
    mezNI[u] = [1, 2, 3, 4, 5].map(tp => {
      const par = {};
      for (const q of L) {
        const F = fam[claveNucleo(q.programa)], m = q.metas[tp - 1]; if (!F || !(m > 0)) continue;
        const t = Object.values(F).reduce((a, b) => a + b, 0);
        for (const [k, w] of Object.entries(F)) par[k] = (par[k] || 0) + m * w / t;
      }
      return Object.keys(par).length ? mezcla(par) : mezN[u];
    });
  }
  const mezE = ests.map(e => mezcla(e.mix && Object.keys(e.mix).length ? e.mix : { 'VIRTUAL SABANETA|V': 1 }));

  const estados = {};      /* periodo|unidad|jornada → {matriculados, reserva, graduados, desertores} (suma de réplicas) */
  /* periodo|unidad → cascada de matriculados (suma de réplicas): matriculados del periodo y entradas y salidas frente al anterior.
     matriculados(t) = matriculados(t−1) − terminan(t−1) − desertan(t−1) − aReserva(t) + nuevos(t) + recuperados(t).
     terminan y desertan se cuentan al cierre del periodo en que estaban matriculados; aReserva, nuevos y recuperados al
     inicio del periodo. recuperados = vuelven de reserva de cupo y reingresos (la historia no los separa). Los «en curso»
     del periodo actual cuentan como matriculados. */
  const flujos = {};
  const porProg = {};      /* periodo|unidad|jornada|programa → matrículas que pagan (sin ESIC) y nuevos por intake, del año objetivo */
  const reps = [];
  const sumar = (o, k, v = 1) => { o[k] = (o[k] || 0) + v; };
  for (let rep = 0; rep < S.replicas; rep++) {
    const semR = S.semilla + rep * 7919, rnd = generador(semR);
    let matObj = 0;
    const dem = {}, grp = {}, alt = {};
    const E = ests.map((e, i) => {
      const m = mezE[i], [sede, seg] = m.claves[elegir(rnd, m.pesos, m.total)].split('|');
      const activo = e.estado === 'MATRICULADO';
      return { r: generador(semillaDe(semR, 1, i)), pend: e.pend.slice(), seg: segDe(unidad(sede), seg), bq: bnPropia(unidad(sede), seg), u: unidad(sede), p: e.prog, esic: !!e.esic, st: activo ? 'A' : 'R', k: activo ? 0 : (e.fuera || 1), forz: activo && !e.enCurso, skip: activo ? e.enCurso : true, cur: -1 };
    });
    PER.forEach((t, ti) => {
      const [ty, tp] = t.split('-').map(Number);
      if (ti >= 1) {
        for (const u of ['Sabaneta', 'Barranquilla']) {
          const z = mezNI[u]?.[tp - 1] || mezN[u]; if (!z.claves.length) continue;
          const tot = (TOT[u]?.[tp - 1] || 0) * Math.pow(1 + (S.crecimiento || 0), Math.max(0, ty - anioObjetivo));
          const rI = generador(semillaDe(semR, 2, u === 'Sabaneta' ? 1 : 2, ti));
          const n = Math.floor(tot) + (rI() < tot - Math.floor(tot) ? 1 : 0);
          for (let q = 0; q < n; q++) {
            const [pr, seg] = z.claves[elegir(rI, z.pesos, z.total)].split('|');
            const plan = base.planes[`${pr}|${ultimoPlan[pr]}`]; if (!plan) continue;
            E.push({ r: generador(semillaDe(semR, 3, u === 'Sabaneta' ? 1 : 2, ti, q)), pend: plan.slice(), seg: segDe(u, seg), bq: bnPropia(u, seg), u, p: Number(pr), st: 'A', forz: true, skip: false, cur: -1, ik: ty === anioObjetivo ? tp : 0, nw: t });
          }
        }
      }
      /* quién se matricula */
      const mat = [], fl = u => (flujos[`${t}|${u}`] ||= { matriculados: 0, nuevos: 0, terminan: 0, desertan: 0, aReserva: 0, recuperados: 0 });
      for (const s of E) {
        if (s.st === 'D' || s.st === 'G') continue;
        if (s.skip) { s.skip = false; s.enc = s.st === 'A'; continue; }
        if (s.forz) { s.forz = false; s.st = 'A'; mat.push(s); continue; }
        if (s.st === 'A') { if (s.r() < S.pausa) { s.st = 'R'; s.k = 1; if (s.m) fl(s.u).aReserva++; } else mat.push(s); }
        else if (RT) {                /* regreso escalonado: tasa según los periodos que lleva por fuera */
          if (s.r() < RT[tramoFuera(s.k)]) { s.st = 'A'; s.k = 0; mat.push(s); } else s.k++;
        }
        else if (s.r() < S.recuperacion) { s.st = 'A'; mat.push(s); }
        else s.st = 'X';             /* no volvió en su oportunidad: sale */
      }
      for (const s of mat) { if (s.nw === t) fl(s.u).nuevos++; else if (!s.m) fl(s.u).recuperados++; }
      if (ty === anioObjetivo) matObj += mat.length;
      /* oferta */
      const primera = {};
      for (const s of mat) { const o = nombre(s.pend[0]); sumar(primera, `${jor(s, o)}|${o}`); }
      const abiertos = new Set(Object.keys(primera).filter(k => primera[k] >= S.minimo[k.split('|')[0]] || sinGrupo.has(k.split('|')[1])));
      const asign = {};
      for (const s of mat) {
        const opts = s.pend.slice(0, S.ventana).map(nombre);
        let el = opts.findIndex(o => abiertos.has(`${jor(s, o)}|${o}`)), seg = el >= 0 ? jor(s, opts[el]) : s.seg;
        if (el < 0) for (const a of S.alterna[s.seg] || []) { const j = opts.findIndex(o => abiertos.has(`${a}|${o}`)); if (j >= 0) { el = j; seg = a; break; } }
        if (el < 0) { el = 0; seg = jor(s, opts[0]); abiertos.add(`${seg}|${opts[0]}`); }
        s.cur = [el];
        sumar(asign, `${seg}|${opts[el]}`);
        sumar(dem, `${t}|${s.u}|${seg}|${opts[el]}`);
        if (medio(s.pend[el])) {     /* mellizo: el siguiente núcleo de 4 créditos pendiente, en el mismo periodo */
          const m = s.pend.findIndex((c, i) => i !== el && medio(c));
          const o2 = m >= 0 ? nombre(s.pend[m]) : null, sg2 = o2 && (abiertos.has(`${seg}|${o2}`) ? seg : jor(s, o2));
          if (o2 && (S.mellizos !== 'abiertos' || abiertos.has(`${sg2}|${o2}`))) { abiertos.add(`${sg2}|${o2}`); s.cur.push(m); sumar(asign, `${sg2}|${o2}`); sumar(dem, `${t}|${s.u}|${sg2}|${o2}`); }
        }
        if (seg !== s.seg && !(hvJunta(s) && seg === 'HN')) sumar(alt, `${t}|${s.seg}|${seg}`);
      }
      for (const [k, n] of Object.entries(asign)) if (!sinGrupo.has(k.split('|')[1])) sumar(grp, `${t}|${k}`, Math.ceil(n / S.tope[k.split('|')[0]]));
      /* resultado del periodo */
      for (const s of E) {
        if (s.st === 'D' || s.st === 'G') continue;
        const key = `${t}|${s.u}|${s.seg}`, o = (estados[key] ||= { matriculados: 0, reserva: 0, graduados: 0, desertores: 0, noVuelven: 0, n1: 0, n2: 0, n3: 0, n4: 0, n5: 0 });
        const enr = s.cur !== -1 || !!s.enc, f = fl(s.u); s.enc = false; s.m = enr;
        if (enr) f.matriculados++;
        if (s.st === 'X') { s.st = 'D'; o.noVuelven++; continue; }
        if (s.cur !== -1) {
          o.matriculados++;
          if (s.ik && t.startsWith(`${anioObjetivo}-`)) o['n' + s.ik]++;   /* nuevos del año objetivo por intake de ingreso */
          if (t.startsWith(`${anioObjetivo}-`)) {
            const q = (porProg[`${key}|${s.p ?? ''}`] ||= { matriculados: 0, esic: 0, n1: 0, n2: 0, n3: 0, n4: 0, n5: 0 });
            if (s.esic) q.esic++; else { q.matriculados++; if (s.ik) q['n' + s.ik]++; }
          }
          const ap = s.cur.filter(() => s.r() >= S.perdida[s.seg]).sort((a, b) => b - a);
          for (const i of ap) s.pend.splice(i, 1);
          s.cur = -1;
          if (!s.pend.length) { s.st = 'G'; o.graduados++; f.terminan++; continue; }
        } else o.reserva++;
        if (s.r() < ((S.desercionNuevo && s.nw === t) ? (S.desercionNuevo[s.u] ?? S.desercion[s.seg]) : S.desercion[s.seg])) { s.st = 'D'; o.desertores++; if (enr) f.desertan++; }
      }
    });
    const totObj = Object.entries(grp).reduce((a, [k, v]) => a + (k.startsWith(`${anioObjetivo}-`) ? v : 0), 0);
    reps.push({ dem, grp, alt, totObj, matObj });
  }
  const orden = reps.map((r, i) => i).sort((a, b) => reps[a].totObj - reps[b].totObj || a - b);
  /* la programación es la de la réplica mediana en matrículas del año objetivo: con el azar por estudiante, una regla de
     programación casi no cambia las matrículas, así que se compara la misma réplica con y sin la regla */
  const porMat = reps.map((r, i) => i).sort((a, b) => reps[a].matObj - reps[b].matObj || a - b);
  const med = porMat[Math.floor(S.replicas / 2)], R = reps[med];
  /* programación de la réplica mediana: periodo, jornada, núcleo, estudiantes (y por unidad), grupos */
  const prog = {};
  for (const [k, n] of Object.entries(R.dem)) {
    const [t, u, j, nu] = k.split('|'), kk = `${t}|${j}|${nu}`;
    const o = (prog[kk] ||= { periodo: t, jornada: j, nucleo: nu, tipo: comunes.has(nu) ? 'Común' : 'Específico', estudiantes: 0, Sabaneta: 0, Barranquilla: 0, grupos: R.grp[kk] || 0 });
    o.estudiantes += n; o[u] += n;
  }
  const ordenPer = Object.fromEntries(PER.map((p, i) => [p, i]));
  const programacion = Object.values(prog).sort((a, b) => ordenPer[a.periodo] - ordenPer[b.periodo] || JORNADAS.indexOf(a.jornada) - JORNADAS.indexOf(b.jornada) || b.estudiantes - a.estudiantes);
  return {
    esicExcluidos,
    periodos: PER, anioObjetivo, supuestos: S, replicaMediana: med,
    estados: Object.entries(estados).map(([k, o]) => { const [periodo, unidad_, jornada] = k.split('|'); return { periodo, unidad: unidad_, jornada, ...Object.fromEntries(Object.entries(o).map(([c, v]) => [c, v / S.replicas])) }; })
      .sort((a, b) => ordenPer[a.periodo] - ordenPer[b.periodo] || a.unidad.localeCompare(b.unidad) || JORNADAS.indexOf(a.jornada) - JORNADAS.indexOf(b.jornada)),
    porPrograma: Object.entries(porProg).map(([k, o]) => { const [periodo, unidad_, jornada, prog] = k.split('|'); return { periodo, unidad: unidad_, jornada, prog: prog === '' ? null : Number(prog), ...Object.fromEntries(Object.entries(o).map(([c, v]) => [c, v / S.replicas])) }; }),
    programacion,
    flujos: Object.entries(flujos).map(([k, o]) => { const [periodo, unidad_] = k.split('|'); return { periodo, unidad: unidad_, ...Object.fromEntries(Object.entries(o).map(([c, v]) => [c, v / S.replicas])) }; })
      .sort((a, b) => ordenPer[a.periodo] - ordenPer[b.periodo] || a.unidad.localeCompare(b.unidad)),
    alternas: Object.entries(R.alt).map(([k, n]) => { const [periodo, de, a] = k.split('|'); return { periodo, de, a, estudiantes: n }; }),
    rango: { min: reps[orden[0]].totObj, mediana: reps[orden[Math.floor(S.replicas / 2)]].totObj, programados: R.totObj, max: reps[orden[orden.length - 1]].totObj }
  };
}

/** Totales por periodo: matriculados, reserva, graduados, desertores (promedio), estudiante-núcleo y grupos (réplica mediana). */
export function resumenPorPeriodo(P) {
  const o = {};
  for (const p of P.periodos) o[p] = { periodo: p, matriculados: 0, reserva: 0, graduados: 0, desertores: 0, estNucleo: 0, grupos: 0 };
  for (const e of P.estados) for (const c of ['matriculados', 'reserva', 'graduados', 'desertores']) o[e.periodo][c] += e[c];
  for (const e of P.estados) o[e.periodo].desertores += e.noVuelven || 0;
  for (const g of P.programacion) { o[g.periodo].estNucleo += g.estudiantes; o[g.periodo].grupos += g.grupos; }
  return P.periodos.map(p => o[p]);
}
