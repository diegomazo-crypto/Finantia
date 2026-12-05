/**
 * Motor de cálculo de Finantia 2.0 (módulo Presupuesto).
 *
 * Sin pantallas ni dependencias: recibe la base 2026E (datos/base2026.json) y los
 * supuestos de cada escenario, y devuelve el presupuesto 2027, el estado de
 * resultados por unidad, la proyección 2028–2031 con métricas, el mensual, el
 * flujo de caja y la sensibilidad. Reproduce Finantia Admon 1.0 y cuadra con el
 * Excel CEIPA_Modelo_Presupuesto2027_v21_202611 (ver pruebas/).
 */
import { ESCS, FIXED, DEFAULTS } from './parametros.js';
import { compute, pyg, base2026, sum, aplicarAjustes, otros2026 } from './presupuesto.js';
import { project, metricas } from './proyeccion.js';
import { mensual, mensualPyG, flujoCaja } from './mensual.js';

export * from './parametros.js';
export * from './presupuesto.js';
export * from './proyeccion.js';
export * from './mensual.js';
export * from './sensibilidad.js';
export * from './programacion.js';
export * from './intakes.js';
export * from './cps.js';

const clone = o => JSON.parse(JSON.stringify(o));

/** Metas de nuevos 2027 por defecto (Metas2027, Moderado) y meta de ventas URE. */
export function metasBase() {
  const m = {}; Object.keys(FIXED.metas).forEach(k => (m[k] = FIXED.metas[k].meta.slice())); m.ure = FIXED.ure.meta;
  return m;
}

/**
 * Fija las entradas comunes a todos los escenarios y devuelve el modelo.
 * @param {object} datos  contenido de datos/base2026.json
 * @param {object} [entradas]
 * @param {object} [entradas.params]  supuestos por escenario; se mezclan sobre DEFAULTS, p. ej. {Moderado: {price: 0.07}}
 * @param {object} [entradas.metas]   nuevos por intake (ver metasBase)
 * @param {number[][]} [entradas.LP]  nómina plan por línea × unidad (por defecto datos.LP, plan del equipo)
 * @param {number} [entradas.esicVentas]  ventas de pregrado ESIC (COP)
 * @param {number} [entradas.esicPct]     participación de CEIPA en esas ventas
 * @param {object} [entradas.ingresoAcademico]  {unidades: {i: {bruto, desc, refIB, refD}}}: ingreso de Planeación académica
 * @param {number[]} [entradas.tcExtra]   TC adicionales por unidad (por defecto, los de entradas.nominaPlan)
 */
export function crearModelo(datos, entradas = {}) {
  const H = datos.H, L = datos.L;
  const LP = entradas.LP || datos.LP;
  const metas = entradas.metas || metasBase();
  const esic = (entradas.esicVentas != null ? entradas.esicVentas : FIXED.esic.ventas) * (entradas.esicPct != null ? entradas.esicPct : FIXED.esic.pct);
  const planUnits = [0, 1, 2, 3, 4, 5, 6].map(i => sum(LP.map(v => v[i])));
  /* TC adicionales por unidad: del plan de nómina aplicado a la versión; sin él, los del plan del equipo (Excel v21) */
  const tcExtra = entradas.tcExtra || (entradas.nominaPlan && entradas.nominaPlan.tcExtra) || FIXED.tcExtraPlan;
  const params = {};
  ESCS.forEach(e => (params[e] = Object.assign(clone(DEFAULTS[e]), (entradas.params || {})[e] || {})));
  /** Presupuesto 2027 de los parámetros p con las entradas fijadas; o = choques u overrides de compute(). */
  /* ingreso de Planeación académica llevado a la versión (foto por unidad); sin él, el cálculo anterior */
  const academica = (entradas.ingresoAcademico && entradas.ingresoAcademico.unidades) || null;
  /* otros ingresos (lo que Planeación académica no calcula) cargados en Supuestos, por unidad */
  const otros = entradas.ingresosOtros || null;
  /* ajustes por rubro (valor definitivo o variación % sobre la regla), por línea y unidad */
  const ajustes = entradas.ajustesRubro || null;
  /* cátedra programada de Planeación académica (foto por sede y modelo) */
  const catedraPA = (entradas.ingresoAcademico && entradas.ingresoAcademico.catedra) || null;
  /* Lo que Planeación académica no calcula, por componente según las cuentas de 2026E (peso en el bruto y descuento real),
     solo en unidades con su foto: las versiones sin ella conservan su cálculo y cuadran con el Excel v21. Sin URE. */
  const compOtros = [0, 1, 2, 3, 4, 5, 6].map(i => {
    const a = academica && academica[i];
    if (!a || i === 5 || FIXED.parteAcademica[i] >= 1) return null;
    const o = otros2026(datos, i, { esp: !!a.especializaciones, mae: !!a.maestrias });
    return o && o.ib > 0 ? o.comp.map(c => ({ k: c.k, b26: c.ib, w: c.ib / o.ib, d26: c.ib ? c.ds / c.ib : 0 })) : null;
  });
  /* Diferencia en cambio fuera de los otros ingresos proyectados (auditoría M2), en las versiones con la foto de Planeación
     académica: las anteriores conservan su cálculo y cuadran con el Excel v21 */
  const oiFx = (entradas.ingresoAcademico && entradas.ingresoAcademico.oiFx) || null;
  /* bruto de la regla en el Moderado de hoy, para que lo cargado en otros ingresos quede fijo en él (auditoría M5) */
  const ibmMod = otros ? compute(params.Moderado, H, { metas, planUnits, esic, tcExtra }).units.map(u => u.IBmodelo) : null;
  /* M1: nómina del plan de quienes ganan hasta 2 SMMLV por unidad (líneas N × % hasta 2 SMMLV), que sigue el SMMLV del escenario.
     Solo en versiones con la foto de Planeación académica: las anteriores cuadran con el Excel v21 (nómina igual en los tres) */
  const planNS = academica ? [0, 1, 2, 3, 4, 5, 6].map(i => sum(L.map((l, li) => (l[1] === 'N' && LP[li] ? (LP[li][i] || 0) * (l[2] || 0) : 0)))) : null;
  const run = (p, o) => aplicarAjustes(compute(p, H, Object.assign({ metas, planUnits, esic, tcExtra, academica, otros, catedraPA, compOtros, ibmMod, oiFx, planNS }, o || {})), p, H, L, LP, ajustes, Object.assign({ planNS }, o || {}));
  const b26 = base2026(H);

  /** Calcula un escenario completo. */
  function escenario(nombre) {
    const p = params[nombre];
    if (!p) throw new Error('Escenario desconocido: ' + nombre);
    const r = run(p);
    const g = pyg(p, H, L, r, { metas, LP, esic, planNS });
    const pj = project(p, H, r.tot, r.units);
    const mon = mensual(datos, r);
    return {
      escenario: nombre, p, presupuesto: r, pyg: g, proyeccion: pj, metricas: metricas(pj),
      mensual: mon, mensualPyG: mensualPyG(datos, g), caja: flujoCaja(datos, p, r, g, mon, b26)
    };
  }

  return {
    datos, params, metas, LP, esic, planUnits, tcExtra, academica, run, base2026: b26,
    pyg2026: () => pyg(params.Moderado, H, L, null),
    escenario,
    todos: () => Object.fromEntries(ESCS.map(e => [e, escenario(e)]))
  };
}
