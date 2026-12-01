/**
 * Asignación de los profesores de tiempo completo (TC) a los grupos proyectados y costo de docencia por modelo.
 *
 * Entradas separadas, que se recargan:
 *  - programación del año objetivo (salida de proyectar): periodo, jornada, núcleo, tipo, estudiantes, grupos;
 *  - planta docente agregada por cargo y sede (sin personas): dedicación, continúan, nuevos, vacantes;
 *  - parámetros de asignación (abajo);
 *  - costo por grupo de cátedra de la programación de Registro que usa el presupuesto (SEGS), con IPC.
 *
 * Tradicional: cada TC dicta `grupos_por_TC_anio` grupos al año, repartidos en los 5 periodos; se asignan
 * primero a los grupos de mayor costo de cátedra. Vértice (solo Sabaneta): cada TC dicta grupos del día y
 * lidera núcleos comunes de la noche o virtuales que acompañan mentores (al liderar, se ahorran esos mentores);
 * los comunes de las jornadas con mentores no pagan cátedra. Barranquilla siempre con el modelo tradicional.
 */
import { SEGS, PERIODOS_ACAD, FIXED } from '../parametros.js';

export const PARAMETROS_ASIGNACION = {
  incluir_nuevos: true,
  incluir_vacantes: false,
  tradicional: { grupos_por_TC_anio: 8 },
  vertice: { grupos_dia_por_TC_anio: 5, nucleos_noche_por_TC_anio: 5, jornadas_dia: ['PD'], jornadas_noche_lider: ['PN', 'V'], comunes_con_mentores: ['PD', 'PN', 'V'] },
  jornadas_por_sede: { Sabaneta: ['PD', 'PN', 'HN', 'HV', 'V'], Barranquilla: ['BD', 'BN'] }
};
export const MODELOS = ['Tradicional', 'Vértice'];

/** Equivalentes de tiempo completo por sede. */
export function tiemposCompletos(planta, par = PARAMETROS_ASIGNACION) {
  const F = {};
  for (const r of planta || []) {
    const n = (+r.continuan || 0) + (par.incluir_nuevos ? +r.nuevos || 0 : 0) + (par.incluir_vacantes ? +r.vacantes || 0 : 0);
    F[r.sede] = (F[r.sede] || 0) + n * (+r.dedicacion || 0);
  }
  return F;
}

/** Costo de un grupo de cátedra por jornada y tipo (Común/Específico), modelo tradicional, del año objetivo. */
export function costosGrupo(ipc) {
  const k = {}, j = {};
  SEGS.forEach(([, t, J, , pt, , cn], i) => {
    const jo = PERIODOS_ACAD.segs[i], ti = t === 'c' ? 'Común' : 'Específico', Jc = J * (1 - pt);
    for (const [o, key] of [[k, `${jo}|${ti}`], [j, jo]]) { const x = (o[key] ||= { Jc: 0, cn: 0 }); x.Jc += Jc; x.cn += cn; }
  });
  const c = x => (x && x.Jc > 0 ? (x.cn / x.Jc) * (1 + ipc) : null);
  return (jo, ti) => c(k[`${jo}|${ti}`]) ?? c(j[jo]) ?? 0;
}

/** Costo de mentores por estudiante-núcleo común (presupuesto 2026 de mentores ÷ estudiantes de esos comunes en Registro), con IPC. */
export function mentorPorEstudiante(ipc, par = PARAMETROS_ASIGNACION) {
  let E = 0;
  SEGS.forEach(([, t, , Es], i) => { if (t === 'c' && par.vertice.comunes_con_mentores.includes(PERIODOS_ACAD.segs[i])) E += Es; });
  return E ? (FIXED.doc.teams_sab * FIXED.vertice.hours * FIXED.vertice.rate / E) * (1 + ipc) : 0;
}

const reparto = (total, k) => { const t = Math.floor(total + 1e-9); return Array.from({ length: k }, (_, i) => Math.floor(t / k) + (i < t % k ? 1 : 0)); };

/**
 * @param {object[]} grupos   programación del año objetivo
 * @param {object[]} planta   filas de la planta docente
 * @param {object}   [par]    parámetros de asignación
 * @param {{ipc:number}} op
 * @returns {{ detalle, resumen, fte, mentorEst }}
 */
export function asignar(grupos, planta, par = PARAMETROS_ASIGNACION, { ipc }) {
  const P = { ...PARAMETROS_ASIGNACION, ...par, tradicional: { ...PARAMETROS_ASIGNACION.tradicional, ...par.tradicional }, vertice: { ...PARAMETROS_ASIGNACION.vertice, ...par.vertice } };
  const cg = costosGrupo(ipc), mEst = mentorPorEstudiante(ipc, P), F = tiemposCompletos(planta, P);
  const periodos = [...new Set(grupos.map(g => g.periodo))].sort();
  const detalle = [], resumen = [];
  for (const modelo of MODELOS) for (const [sede, jors] of Object.entries(P.jornadas_por_sede)) {
    const f = F[sede] || 0, vert = modelo === 'Vértice' && sede === 'Sabaneta', V = P.vertice;
    const nP = periodos.length || 1;
    const capT = reparto(f * P.tradicional.grupos_por_TC_anio, nP), capD = reparto(f * V.grupos_dia_por_TC_anio, nP), capN = reparto(f * V.nucleos_noche_por_TC_anio, nP);
    const r = { modelo, sede, tc: f, capacidad: vert ? { dia: capD.reduce((a, b) => a + b, 0), lider: capN.reduce((a, b) => a + b, 0), porPeriodoDia: capD, porPeriodoLider: capN } : { grupos: capT.reduce((a, b) => a + b, 0), porPeriodo: capT }, grupos: 0, planta: 0, catedraGrupos: 0, catedra: 0, mentores: 0, mentoresAhorrados: 0, lideradosTC: 0, capacidadSinUsar: 0 };
    periodos.forEach((p, i) => {
      const g = grupos.filter(x => x.periodo === p && jors.includes(x.jornada)).map(x => {
        const mentor = vert && V.comunes_con_mentores.includes(x.jornada) && x.tipo === 'Común';
        return { ...x, sede, modelo, mentor, costoGrupo: mentor ? 0 : cg(x.jornada, x.tipo), planta: 0, liderTC: false };
      });
      let sobra = 0;
      if (vert) {
        let c = capD[i];
        for (const x of g.filter(x => V.jornadas_dia.includes(x.jornada) && x.costoGrupo > 0).sort((a, b) => b.costoGrupo - a.costoGrupo)) {
          if (c <= 0) break; const k = Math.min(c, x.grupos); x.planta = k; c -= k;
        }
        sobra += c; c = capN[i];
        for (const x of g.filter(x => x.mentor && V.jornadas_noche_lider.includes(x.jornada)).sort((a, b) => b.estudiantes - a.estudiantes)) {
          if (c <= 0) break; x.liderTC = true; c -= 1;
        }
        sobra += c;
      } else {
        let c = capT[i];
        for (const x of [...g].sort((a, b) => b.costoGrupo - a.costoGrupo)) { if (c <= 0) break; const k = Math.min(c, x.grupos); x.planta = k; c -= k; }
        sobra += c;
      }
      for (const x of g) {
        x.catedraGrupos = x.grupos - x.planta; x.catedra = x.catedraGrupos * x.costoGrupo;
        x.mentores = x.mentor && !x.liderTC ? x.estudiantes * mEst : 0;
        x.mentoresAhorrados = x.mentor && x.liderTC ? x.estudiantes * mEst : 0;
        r.grupos += x.grupos; r.planta += x.planta; r.catedraGrupos += x.catedraGrupos; r.catedra += x.catedra;
        r.mentores += x.mentores; r.mentoresAhorrados += x.mentoresAhorrados; r.lideradosTC += x.liderTC ? 1 : 0;
        detalle.push(x);
      }
      r.capacidadSinUsar += sobra;
    });
    r.costoDocencia = r.catedra + r.mentores;
    resumen.push(r);
  }
  return { detalle, resumen, fte: F, mentorEst: mEst };
}

/**
 * De dónde sale cada costo: por jornada y tipo, la cátedra de la programación 2027 de Registro (SEGS, precios 2026),
 * los grupos con cátedra (grupos × (1 − % con planta)) y el costo por grupo con IPC; y el costo de mentores por estudiante.
 */
export function explicarCostos(ipc, par = PARAMETROS_ASIGNACION) {
  const k = {};
  SEGS.forEach(([, t, J, E, pt, cv, cn], i) => {
    const jo = PERIODOS_ACAD.segs[i], ti = t === 'c' ? 'Común' : 'Específico', x = (k[`${jo}|${ti}`] ||= { jornada: jo, tipo: ti, grupos: 0, estudiantes: 0, gruposCatedra: 0, catedraTradicional: 0, catedraVertice: 0 });
    x.grupos += J; x.estudiantes += E; x.gruposCatedra += J * (1 - pt); x.catedraTradicional += cn; x.catedraVertice += cv;
  });
  const cg = costosGrupo(ipc);
  const filas = Object.values(k).map(x => ({ ...x, costoGrupo2026: x.gruposCatedra ? x.catedraTradicional / x.gruposCatedra : null, costoGrupo: cg(x.jornada, x.tipo) }));
  let E = 0; SEGS.forEach(([, t, , Es], i) => { if (t === 'c' && par.vertice.comunes_con_mentores.includes(PERIODOS_ACAD.segs[i])) E += Es; });
  const m = { equipos: FIXED.doc.teams_sab, horas: FIXED.vertice.hours, tarifa: FIXED.vertice.rate };
  m.total2026 = m.equipos * m.horas * m.tarifa; m.estudiantesComunes = E; m.porEstudiante2026 = E ? m.total2026 / E : 0; m.porEstudiante = m.porEstudiante2026 * (1 + ipc);
  return { ipc, filas, mentores: m };
}
