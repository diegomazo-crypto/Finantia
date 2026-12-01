/**
 * Planeación académica de pregrado: simulación por estudiante (Monte Carlo) de los próximos periodos.
 *
 * Cada periodo de 8 semanas:
 *  1. Entran los nuevos (metas por intake, repartidos con la mezcla de programa y jornada de los nuevos del año en curso).
 *  2. Cada estudiante activo se matricula o entra en reserva (pausa). Quien está en reserva tiene una sola oportunidad de volver,
 *     el periodo siguiente, con la tasa de recuperación (es lo que se mide: ausente en p+1 que vuelve en p+2); si no vuelve,
 *     sale (noVuelven; en el resumen por periodo se suma a los desertores). Con `regresoPorTiempo`, en cambio, el regreso es
 *     escalonado: cada periodo en reserva vuelve con la tasa del tramo de periodos que lleva por fuera, y si no vuelve sigue en reserva. Los que ya están en reserva siguen en reserva el periodo en curso
 *     (su matrícula ya se conoce) y tienen su oportunidad el periodo siguiente.
 *  3. Oferta: se abre un núcleo en una jornada si su demanda de primera opción llega al mínimo; el estudiante toma el
 *     primero de sus próximos `ventana` núcleos pendientes que esté abierto en su jornada o en una alterna; si ninguno, se abre el suyo.
 *  4. Grupos = techo(estudiantes ÷ tope de la jornada).
 *  5. Aprueba (o pierde y lo repite), se gradúa al terminar o deserta con la tasa de su jornada.
 *
 * Los estudiantes (matriculados, reserva, graduados, desertores) son el promedio de las réplicas; la programación
 * (núcleos y grupos) es la de la réplica mediana en grupos del año objetivo, para que los grupos sean enteros.
 */
import { JORNADAS, tramoFuera } from './base.js';

export const SUPUESTOS_ACADEMICOS = {
  desercion: { PD: 0.017, PN: 0.017, HN: 0.043, HV: 0.043, V: 0.043, BD: 0.047, BN: 0.047 },
  perdida: { PD: 0.079, PN: 0.126, HN: 0.030, HV: 0.030, V: 0.077, BD: 0.035, BN: 0.035 },
  pausa: 0.125,
  recuperacion: 0.60,          /* ESTIMADO (no medido): de quienes entran en reserva, los que vuelven el periodo siguiente (una sola oportunidad) */
  regresoPorTiempo: null,      /* {'1','2','3','4-5','6-10','11+'} → regreso por periodo según periodos por fuera; si se da, reemplaza la recuperación de una sola vez */
  valorFacturado: { Sabaneta: null, Barranquilla: null }, /* bruto facturado por matrícula del año base; si se da, calibra el valor del historial */
  metas: { Sabaneta: [685, 202, 248, 300, 169], Barranquilla: [140, 34, 42, 51, 29] },
  crecimiento: 0,              /* crecimiento anual de las metas después del año objetivo */
  tope: { PD: 40, PN: 40, HN: 40, HV: 40, V: 60, BD: 30, BN: 30 },
  minimo: { PD: 12, PN: 12, HN: 12, HV: 12, V: 15, BD: 8, BN: 8 },
  ventana: 3,
  replicas: 30,
  semilla: 7,
  periodos: 10,                /* periodos a simular después del periodo en curso */
  alterna: { BD: ['BN', 'V'], BN: ['BD', 'V'], PN: ['HN', 'PD'], HN: ['PN'], HV: ['V'], PD: [], V: [] },
  /* el mismo núcleo con el nombre del plan anterior → nombre del plan nuevo: se programan juntos */
  equivalencias: {
    'BUSINESS TOOLS AND TECHNIQUES': 'ALDEA GLOBAL 2: BUSINESS TOOLS AND TECHNIQUES',
    'NEGOCIOS Y MERCADOS': 'BUSINESS INTELLIGENCE 1: NEGOCIOS Y MERCADOS',
    'MERCADOS Y TENDENCIAS': 'PROSPECTIVA 1: MERCADOS Y TENDENCIAS',
    'ANALISIS DEL ENTORNO Y CREATIVIDAD': 'LABORATORIO DE IDEAS DE NEGOCIOS 1: ANALISIS DE ENTORNO Y CREATIVIDAD',
    'ANALISIS CONTABLE TRIDIMENSIONAL': 'GESTION DE INFORMACION 2: ANALISIS CONTABLE TRIDIMENSIONAL'
  },
  sinGrupo: ['PROYECCION PROFESIONAL'],
  /* núcleos distintos que se dictan en un mismo grupo (como lo hace el equipo con las introducciones a las ingenierías) */
  gruposCompartidos: [
    { nombre: 'INTRODUCCION A LAS INGENIERIAS', nucleos: ['INTRODUCCION A LA INGENIERIA DE SISTEMAS', 'INTRODUCCION A LA INGENIERIA INDUSTRIAL',
      'INTRODUCCION A LA INGENIERIA ROBOTICA', 'INTRODUCCION A LA INGENIERIA FINANCIERA Y DE RIESGOS', 'INTRODUCCION A LA INGENIERIA AMBIENTAL'] }
  ],  /* núcleos que el estudiante cursa sin grupo programado (como lo hace el equipo) */
  nocturnaBarranquillaPropia: true,     /* el híbrido nocturno de Barranquilla va en grupos propios (BN), no con Sabaneta; la virtual sí se junta */
  mellizos: 'abiertos',                 /* núcleos de 4 créditos se cursan de a dos en el periodo: true = siempre; 'abiertos' = el segundo solo si su grupo abre; false = no */
  /* metas de nuevos por programa (Así Vamos 2027, intake 1; Barranquilla enviada aparte por Diego): reparten los nuevos de cada intake; null = la mezcla de los nuevos del año en curso.
     programa = nombre del programa en los planes; intakes = en qué intakes abre (vacío = todos). Dentro del programa, la jornada y el código salen de la mezcla del año en curso. */
  metasPrograma: {
    Sabaneta: [
      { programa: 'ADMINISTRACION DE NEGOCIOS INTERNACIONALES', meta: 86 }, { programa: 'ADMINISTRACION DE EMPRESAS', meta: 130 },
      { programa: 'ADMINISTRACION DE MERCADEO', meta: 76 }, { programa: 'ADMINISTRACION HUMANA', meta: 44 },
      { programa: 'ADMINISTRACION FINANCIERA', meta: 50 }, { programa: 'CONTADURIA PUBLICA', meta: 38 },
      { programa: 'MARKETING DIGITAL', meta: 80 }, { programa: 'DERECHO', meta: 48, intakes: [1] },
      { programa: 'INGENIERIA DE SISTEMAS', meta: 43 }, { programa: 'INGENIERIA FINANCIERA Y DE RIESGO', meta: 35 },
      { programa: 'INGENIERIA INDUSTRIAL', meta: 18 }, { programa: 'INGENIERIA ROBOTICA', meta: 15 },
      { programa: 'ESTADISTICA Y CIENCIA DE DATOS', meta: 22 }
    ],
    Barranquilla: [
      { programa: 'ADMINISTRACION DE EMPRESAS', meta: 26 }, { programa: 'ADMINISTRACION HUMANA', meta: 17 },
      { programa: 'ADMINISTRACION FINANCIERA', meta: 11 }, { programa: 'CONTADURIA PUBLICA', meta: 14 },
      { programa: 'ADMINISTRACION DE MERCADEO', meta: 13 }, { programa: 'ADMINISTRACION DE NEGOCIOS INTERNACIONALES', meta: 14 },
      { programa: 'INGENIERIA INDUSTRIAL', meta: 7 }, { programa: 'INGENIERIA DE SISTEMAS', meta: 5 },
      { programa: 'DERECHO', meta: 13, intakes: [1] }, { programa: 'INGENIERIA FINANCIERA Y DE RIESGO', meta: 5 },
      { programa: 'MARKETING DIGITAL', meta: 5 }, { programa: 'ESTADISTICA Y CIENCIA DE DATOS', meta: 5 },
      { programa: 'INGENIERIA ROBOTICA', meta: 5 }
    ]
  }
};
/** Nombre de núcleo para comparar: sin tildes, mayúsculas y espacios simples. */
export const claveNucleo = n => String(n ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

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
  const S = { ...SUPUESTOS_ACADEMICOS, ...sup };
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
  const jor = (s, o) => (s.bq && !comunes.has(o) ? 'HN' : s.seg);
  /* Pensum más reciente por programa (el que toman los nuevos) */
  const ultimoPlan = {};
  for (const k of Object.keys(base.planes)) { const [pr, pe] = k.split('|').map(Number); if (!(pr in ultimoPlan) || pe > ultimoPlan[pr]) ultimoPlan[pr] = pe; }
  /* Mezcla de los nuevos: programa, jornada y sede de quienes empezaron en el año en curso (o sin primera nota) */
  const mixN = { Sabaneta: {}, Barranquilla: {} };
  for (const e of base.estudiantes) {
    if (e.first && e.first < `${anio0}-01`) continue;
    for (const [k, w] of Object.entries(e.mix || {})) {
      const [sede, j] = k.split('|'); const m = mixN[unidad(sede)], kk = `${e.prog}|${j}|${sede}`;
      m[kk] = (m[kk] || 0) + w;
    }
  }
  const mezN = { Sabaneta: mezcla(mixN.Sabaneta), Barranquilla: mezcla(mixN.Barranquilla) };
  /* con metas por programa: mezcla por intake = meta del programa × participación de cada código y jornada dentro del programa */
  const progDe = pr => claveNucleo(base.nombresProg?.[pr] || '');
  const mezNI = {};
  for (const u of ['Sabaneta', 'Barranquilla']) {
    const L = S.metasPrograma?.[u]; if (!Array.isArray(L) || !L.length) continue;
    const fam = {}; for (const [k, w] of Object.entries(mixN[u])) { const f = progDe(Number(k.split('|')[0])); (fam[f] ||= {})[k] = w; }
    mezNI[u] = [1, 2, 3, 4, 5].map(tp => {
      const par = {};
      for (const q of L) {
        if (Array.isArray(q.intakes) && q.intakes.length && !q.intakes.includes(tp)) continue;
        const F = fam[claveNucleo(q.programa)]; if (!F || !(q.meta > 0)) continue;
        const t = Object.values(F).reduce((a, b) => a + b, 0);
        for (const [k, w] of Object.entries(F)) par[k] = (par[k] || 0) + q.meta * w / t;
      }
      return Object.keys(par).length ? mezcla(par) : mezN[u];
    });
  }
  const mezE = base.estudiantes.map(e => mezcla(e.mix && Object.keys(e.mix).length ? e.mix : { 'VIRTUAL SABANETA|V': 1 }));

  const estados = {};      /* periodo|unidad|jornada → {matriculados, reserva, graduados, desertores} (suma de réplicas) */
  const reps = [];
  const sumar = (o, k, v = 1) => { o[k] = (o[k] || 0) + v; };
  for (let rep = 0; rep < S.replicas; rep++) {
    const rnd = generador(S.semilla + rep * 7919);
    const dem = {}, grp = {}, alt = {};
    const E = base.estudiantes.map((e, i) => {
      const m = mezE[i], [sede, seg] = m.claves[elegir(rnd, m.pesos, m.total)].split('|');
      const activo = e.estado === 'MATRICULADO';
      return { pend: e.pend.slice(), seg: segDe(unidad(sede), seg), bq: bnPropia(unidad(sede), seg), u: unidad(sede), st: activo ? 'A' : 'R', k: activo ? 0 : (e.fuera || 1), forz: activo && !e.enCurso, skip: activo ? e.enCurso : true, cur: -1 };
    });
    PER.forEach((t, ti) => {
      const [ty, tp] = t.split('-').map(Number);
      if (ti >= 1) {
        for (const u of ['Sabaneta', 'Barranquilla']) {
          const z = mezNI[u]?.[tp - 1] || mezN[u]; if (!z.claves.length) continue;
          const tot = (S.metas[u]?.[tp - 1] || 0) * Math.pow(1 + (S.crecimiento || 0), Math.max(0, ty - anioObjetivo));
          const n = Math.floor(tot) + (rnd() < tot - Math.floor(tot) ? 1 : 0);
          for (let q = 0; q < n; q++) {
            const [pr, seg] = z.claves[elegir(rnd, z.pesos, z.total)].split('|');
            const plan = base.planes[`${pr}|${ultimoPlan[pr]}`]; if (!plan) continue;
            E.push({ pend: plan.slice(), seg: segDe(u, seg), bq: bnPropia(u, seg), u, st: 'A', forz: true, skip: false, cur: -1 });
          }
        }
      }
      /* quién se matricula */
      const mat = [];
      for (const s of E) {
        if (s.st === 'D' || s.st === 'G') continue;
        if (s.skip) { s.skip = false; continue; }
        if (s.forz) { s.forz = false; s.st = 'A'; mat.push(s); continue; }
        if (s.st === 'A') { if (rnd() < S.pausa) { s.st = 'R'; s.k = 1; } else mat.push(s); }
        else if (RT) {                /* regreso escalonado: tasa según los periodos que lleva por fuera */
          if (rnd() < RT[tramoFuera(s.k)]) { s.st = 'A'; s.k = 0; mat.push(s); } else s.k++;
        }
        else if (rnd() < S.recuperacion) { s.st = 'A'; mat.push(s); }
        else s.st = 'X';             /* no volvió en su oportunidad: sale */
      }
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
        if (seg !== s.seg) sumar(alt, `${t}|${s.seg}|${seg}`);
      }
      for (const [k, n] of Object.entries(asign)) if (!sinGrupo.has(k.split('|')[1])) sumar(grp, `${t}|${k}`, Math.ceil(n / S.tope[k.split('|')[0]]));
      /* resultado del periodo */
      for (const s of E) {
        if (s.st === 'D' || s.st === 'G') continue;
        const key = `${t}|${s.u}|${s.seg}`, o = (estados[key] ||= { matriculados: 0, reserva: 0, graduados: 0, desertores: 0, noVuelven: 0 });
        if (s.st === 'X') { s.st = 'D'; o.noVuelven++; continue; }
        if (s.cur !== -1) {
          o.matriculados++;
          const ap = s.cur.filter(() => rnd() >= S.perdida[s.seg]).sort((a, b) => b - a);
          for (const i of ap) s.pend.splice(i, 1);
          s.cur = -1;
          if (!s.pend.length) { s.st = 'G'; o.graduados++; continue; }
        } else o.reserva++;
        if (rnd() < S.desercion[s.seg]) { s.st = 'D'; o.desertores++; }
      }
    });
    const totObj = Object.entries(grp).reduce((a, [k, v]) => a + (k.startsWith(`${anioObjetivo}-`) ? v : 0), 0);
    reps.push({ dem, grp, alt, totObj });
  }
  const orden = reps.map((r, i) => i).sort((a, b) => reps[a].totObj - reps[b].totObj || a - b);
  const med = orden[Math.floor(S.replicas / 2)], R = reps[med];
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
    periodos: PER, anioObjetivo, supuestos: S, replicaMediana: med,
    estados: Object.entries(estados).map(([k, o]) => { const [periodo, unidad_, jornada] = k.split('|'); return { periodo, unidad: unidad_, jornada, ...Object.fromEntries(Object.entries(o).map(([c, v]) => [c, v / S.replicas])) }; })
      .sort((a, b) => ordenPer[a.periodo] - ordenPer[b.periodo] || a.unidad.localeCompare(b.unidad) || JORNADAS.indexOf(a.jornada) - JORNADAS.indexOf(b.jornada)),
    programacion,
    alternas: Object.entries(R.alt).map(([k, n]) => { const [periodo, de, a] = k.split('|'); return { periodo, de, a, estudiantes: n }; }),
    rango: { min: reps[orden[0]].totObj, mediana: R.totObj, max: reps[orden[orden.length - 1]].totObj }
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
