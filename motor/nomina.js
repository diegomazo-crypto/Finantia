/**
 * Plan de nómina por persona (hoja Nomina2027 del Excel v21 y Finantia Admon 1.0).
 *
 * Cada persona del plan del equipo financiero trae su salario mensual 2026 (de la base de datos
 * de nómina; vacío si no está), su salario mensual 2027, el factor prestacional, la bolsa (costo
 * sin salario: comisiones, escalafón, metas), la fila del modelo (línea presupuestal) y la unidad.
 *
 *  - Clase (Nomina2027, columna I): sin salario 2027 → Bolsa si tiene bolsa, si no Vacante;
 *    sin salario 2026 → Nuevo; con ambos → Continúa.
 *  - Costo anual 2027 (columna M): salario 2026 hasta el mes del incremento (abril) y salario 2027
 *    desde ese mes, por el factor prestacional. Piso legal desde el 1 de enero: quien gane menos del
 *    SMMLV 2027 recibe su salario 2027 desde enero, y el salario integral (≥ 13 SMMLV 2026) se lleva
 *    al menos a 13 SMMLV 2027 todo el año. Bolsas: su valor.
 *  - Por proceso (filas 6–56): continúan y nuevos suman el peso de la persona (quien está en dos
 *    procesos pesa 0,5 en cada uno); las vacantes se cuentan y las bolsas cuentan como cargos nuevos.
 *    Nuevos y vacantes son editables por proceso (ajustes); total = continúan + nuevos + vacantes.
 *  - Costo: quienes continúan, su costo; los nuevos (y bolsas) del plan se escalan por nuevos editados ÷
 *    nuevos del plan; cada vacante, y cada nuevo de un proceso que no traía nuevos, cuesta el promedio
 *    por persona con salario del proceso y se reparte entre sus personas. Cargos a costear (1.0): con el
 *    modo del Excel (solo nuevos) las vacantes no se costean; sin nuevos, los nuevos no se costean.
 *  - Línea y unidad (Nomina_Asignacion): fila del modelo − 5 = línea presupuestal; la unidad fija
 *    va a su columna y REPARTO se reparte con la participación 2026 de la línea (datos.REP).
 */
export const SMMLV_2026 = 1750905;
export const UNIDADES = ['PRE', 'POS', 'MAE', 'PLUS', 'EXT', 'URE', 'BAQ'];
export const MODOS = [
  ['cont', 'Sin vacantes ni cargos nuevos (base, decisión del 2026-12-02)'],
  ['plan', 'Solo cargos nuevos (plan del equipo, como el Excel)'],
  ['vac', 'Solo vacantes (sin cargos nuevos)'],
  ['ambos', 'Vacantes y cargos nuevos']
];
const FILA0 = 5; /* Nomina_Asignacion: la línea 0 del modelo está en la fila 5 */
export const LINEA_TC = 3; /* Base2026: «Docentes tiempo completo (nómina)» */

const vacio = x => x == null || x === '';

export function clase(p) {
  if (!(p.s27 > 0)) return p.bolsa > 0 ? 'Bolsa' : 'Vacante';
  return vacio(p.s26) ? 'Nuevo' : 'Continúa';
}

/** Costo anual 2027 de una persona. op = { sm26, sm27, mes } */
export function costoAnual(p, { sm26 = SMMLV_2026, sm27, mes = 4 }) {
  if (!(p.s27 > 0)) return p.bolsa > 0 ? p.bolsa : 0;
  const g = vacio(p.s26) ? null : p.s26, h = p.s27;
  const integral = g != null && g >= 13 * sm26;
  const h2 = integral ? Math.max(h, 13 * sm27) : h;
  const antes = g == null || g < sm27 ? h2 : Math.max(Math.min(g, h2), integral ? 13 * sm27 : 0);
  return (antes * (mes - 1) + h2 * (13 - mes)) * (p.factor ?? 1);
}

/** SMMLV 2027 del piso legal: SMMLV 2026 × (1 + incremento del mínimo del escenario Moderado). */
export const smmlv2027 = smModerado => SMMLV_2026 * (1 + smModerado);

/**
 * @param {object[]} personas  filas del plan (s26, s27, factor, bolsa, fila, unidad, peso, proceso, rubro, cargo…)
 * @param {object} op  { REP, nLineas, sm27, mes, modo = 'plan', ajustes = { proceso: { nuevos, vacantes } }, personasPorProceso (versiones anteriores) }
 * @returns {{ personas, procesos, LP, tcExtra, total, totalPlan }}  tcExtra: TC adicionales por unidad (equivalentes)
 */
export function planNomina(personas, { REP, nLineas, sm27, mes = 4, modo = 'plan', personasPorProceso = {}, ajustes = {}, lineaTC = LINEA_TC }) {
  const exV = modo === 'plan' || modo === 'cont', exN = modo === 'cont' || modo === 'vac';
  const P = personas.map(p => ({ ...p, clase: clase(p), costo: costoAnual(p, { sm27, mes }) }));
  const porProc = new Map();
  for (const p of P) {
    const k = p.proceso;
    if (!porProc.has(k)) porProc.set(k, { proceso: k, rubro: p.rubro, cont: 0, nuevos: 0, vac: 0, costoPlan: 0, cCont: 0, cNue: 0, wNue: 0, cBolsa: 0 });
    const g = porProc.get(k), w = p.peso ?? 1;
    /* las bolsas (costo sin salario) cuentan como cargos nuevos */
    if (p.clase === 'Continúa') { g.cont += w; g.cCont += p.costo; }
    else if (p.clase === 'Nuevo') { g.nuevos += w; g.wNue += w; g.cNue += p.costo; }
    else if (p.clase === 'Bolsa') { g.nuevos += 1; g.cBolsa += p.costo; }
    else g.vac += 1;
    g.costoPlan += p.costo;
  }
  for (const g of porProc.values()) {
    g.tot = g.cont + g.nuevos + g.vac;
    /* Nuevos y vacantes editables por proceso. Compatibilidad: un total de personas guardado antes
       (personasPorProceso) se lee como cargos nuevos de más o de menos. */
    const a = ajustes[g.proceso] || {}, leg = personasPorProceso[g.proceso];
    g.nuevosAj = a.nuevos ?? (leg != null ? Math.max(0, g.nuevos + leg - g.tot) : g.nuevos);
    g.vacAj = a.vacantes ?? g.vac;
    g.personas = g.cont + g.nuevosAj + g.vacAj;
    /* costo promedio por persona con salario del proceso: lo que cuesta una vacante, o un nuevo donde el plan no trae nuevos */
    const wSal = g.cont + g.wNue, prom = wSal ? (g.cCont + g.cNue) / wSal : 0;
    g.kN = exN ? 0 : g.nuevos ? g.nuevosAj / g.nuevos : 0;
    const extra = (exV ? 0 : g.vacAj * prom) + (!exN && !g.nuevos ? g.nuevosAj * prom : 0);
    const S = g.cCont + g.cNue * g.kN;
    g.factor = S ? 1 + extra / S : 1;
    g.sinCosto = !S && extra > 0;
    g.costo = 0;
  }
  const LP = Array.from({ length: nLineas }, () => [0, 0, 0, 0, 0, 0, 0]);
  for (const p of P) {
    const g = porProc.get(p.proceso);
    p.costoAjustado = p.clase === 'Continúa' ? p.costo * g.factor : p.clase === 'Nuevo' ? p.costo * g.kN * g.factor : p.clase === 'Bolsa' ? p.costo * g.kN : 0;
    g.costo += p.costoAjustado;
    if (!p.costoAjustado) continue;
    const li = p.fila - FILA0;
    if (p.unidad === 'REPARTO') REP[li].forEach((s, j) => (LP[li][j] += p.costoAjustado * s));
    else LP[li][UNIDADES.indexOf(p.unidad)] += p.costoAjustado;
  }
  const procesos = [...porProc.values()];
  /* Profesores de tiempo completo adicionales por unidad, en equivalentes: (costo del plan en la línea de docentes
     de tiempo completo − costo de quienes continúan) ÷ costo promedio de un profesor que continúa. */
  const tcExtra = [0, 0, 0, 0, 0, 0, 0], cont = [0, 0, 0, 0, 0, 0, 0];
  let cCont = 0, wCont = 0;
  for (const p of P) {
    if (p.fila - FILA0 !== lineaTC || p.clase !== 'Continúa') continue;
    cCont += p.costo; wCont += p.peso ?? 1;
    if (p.unidad === 'REPARTO') REP[lineaTC].forEach((s, j) => (cont[j] += p.costo * s)); else cont[UNIDADES.indexOf(p.unidad)] += p.costo;
  }
  const prom = wCont ? cCont / wCont : 0;
  if (prom && LP[lineaTC]) LP[lineaTC].forEach((v, j) => (tcExtra[j] = Math.max(0, (v - cont[j]) / prom)));
  return {
    personas: P, procesos, LP, tcExtra,
    total: procesos.reduce((s, g) => s + g.costo, 0),
    totalPlan: procesos.reduce((s, g) => s + g.costoPlan, 0)
  };
}

/** Revisa que la fila y la unidad de cada persona existan en el modelo. Devuelve el primer error o null. */
export function revisarAsignacion(personas, nLineas) {
  for (const [i, p] of personas.entries()) {
    const li = p.fila - FILA0;
    if (!Number.isInteger(li) || li < 0 || li >= nLineas) return `Fila ${i + 2}: fila del modelo ${p.fila} fuera de rango (${FILA0}–${FILA0 + nLineas - 1})`;
    if (p.unidad !== 'REPARTO' && !UNIDADES.includes(p.unidad)) return `Fila ${i + 2}: unidad "${p.unidad}" desconocida (${UNIDADES.join(', ')} o REPARTO)`;
  }
  return null;
}
