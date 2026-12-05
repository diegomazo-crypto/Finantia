/**
 * Ingreso por intake: abre el ingreso bruto de cada unidad del modelo en estudiantes nuevos por intake,
 * estudiantes antiguos y, en pregrado, por modalidad (presencial y virtual), con precio por periodo,
 * descuento e ingreso neto. Cuadra exactamente con compute(): no cambia ninguna cifra del presupuesto,
 * solo la explica.
 *
 * Cómo se reparte (mismas fórmulas del modelo, hoja Ingresos2027):
 *  - Ingreso de nuevos = bruto 2026E × (1 + precio) × % pregrado × % nuevos × (1 + Δ nuevos). Como Δ nuevos sale
 *    de las metas ponderadas por periodos, cada intake recibe su parte según estudiantes × periodos que paga en el año,
 *    y el precio por estudiante-periodo es el de 2026 (bruto de nuevos 2026E ÷ nuevos ponderados reales) × (1 + precio).
 *  - Ingreso de antiguos = bruto 2026E × (1 + precio) × % pregrado × % antiguos × (1 + Δ antiguos). Estudiante-periodos
 *    de antiguos 2026 = estudiantes por periodo de la facturación × 5 periodos − nuevos ponderados reales.
 *  - Modalidad (solo pregrado): estudiantes según la mezcla de la facturación 2026; precio relativo entre modalidades
 *    según el bruto facturado por estudiante-periodo; descuento según el % proyectado 2027 por mezcla de programas,
 *    escalado para que el total de la unidad sea el % de descuento del escenario.
 *  - Especializaciones: sin modalidad (la facturación de posgrado de 2026 está incompleta).
 *  - Maestrías: cohortes (pago I de la cohorte nueva, pagos II y III de la anterior, diferidos).
 */
import { FIXED } from './parametros.js';
import { sum, dOldOf, descOf, effNew, maeIB } from './presupuesto.js';

const UNIDADES = [0, 6, 1, 2];

export function ingresosPorIntake(p, H, metas = {}) {
  const dN = effNew(p, metas), dOld = dOldOf(p), desc = descOf(p, H), F = FIXED.mezcla;
  return UNIDADES.filter(i => H.IB[i]).map(i => {
    const m = FIXED.metas[i], q = (metas && metas[i]) || m.meta;
    const base = H.IB[i] * (1 + p.price), d = desc[i];
    if (i === 2 && FIXED.mae.coh) {
      const M = FIXED.mae, x = maeIB(p, metas), ret = 1 + dOld[2], n27 = sum(q) * p.cump;
      const filas = [
        { concepto: `Cohorte nueva (pago I)`, estudiantes: n27, periodos: 1, precio: M.pago, bruto: x.coh27 },
        { concepto: 'Cohorte anterior (pagos II y III)', estudiantes: M.c26 * ret, periodos: 2, precio: (M.v2 + M.v3) / 2, bruto: x.c26 },
        ...(x.c25 ? [{ concepto: 'Cohortes anteriores (pago IV)', estudiantes: M.c25 * ret, periodos: 1, precio: M.v4, bruto: x.c25 }] : []),
        { concepto: 'Ingresos diferidos (amortización)', estudiantes: null, periodos: null, precio: null, bruto: x.amort }
      ].map(f => ({ ...f, descPct: d, desc: f.bruto * d, neto: f.bruto * (1 - d) }));
      return { unidad: i, nombre: 'Maestrías', tipo: 'cohortes', descPct: d, filas, bruto: sum(filas.map(f => f.bruto)), desc: sum(filas.map(f => f.desc)), neto: sum(filas.map(f => f.neto)) };
    }
    const vs = FIXED.volShare[i], sN = FIXED.shareNew[i];
    const realW = sum(m.real.map((v, k) => v * m.w[k]));
    const precioNuevo26 = H.IB[i] * vs * sN / realW;                       // por estudiante-periodo, 2026
    const fact = F[i] && F[i].mods;
    const estPer26 = fact ? F[i].est * F.periodos : null;                  // estudiante-periodos 2026
    const antW26 = fact ? estPer26 - realW : null;
    const brutoNuevos = base * vs * sN * (1 + dN[i]), brutoAnt = base * vs * (1 - sN) * (1 + dOld[i]), brutoOtras = base * (1 - vs);
    /* reparto por modalidad: participación en estudiantes, precio relativo y descuento escalado */
    let mods = null;
    if (fact) {
      const peso = fact.map(f => f.part * f.rel), sp = sum(peso);
      const wDesc = sum(fact.map((f, k) => peso[k] / sp * f.desc27)), esc = wDesc ? d / wDesc : 1;
      mods = fact.map((f, k) => ({ mod: f.mod, partEst: f.part, partBruto: peso[k] / sp, desc: f.desc27 * esc }));
    }
    const abrir = (estudiantes, periodos, bruto) => {
      const r = { estudiantes, periodos, estPeriodos: estudiantes != null && periodos != null ? estudiantes * periodos : null, bruto };
      r.precio = r.estPeriodos ? bruto / r.estPeriodos : null;
      if (mods) {
        r.modalidades = mods.map(x => {
          const b = bruto * x.partBruto, e = estudiantes != null ? estudiantes * x.partEst : null, ep = r.estPeriodos != null ? r.estPeriodos * x.partEst : null;
          return { modalidad: x.mod, estudiantes: e, estPeriodos: ep, precio: ep ? b / ep : null, bruto: b, descPct: x.desc, desc: b * x.desc, neto: b * (1 - x.desc) };
        });
        r.desc = sum(r.modalidades.map(x => x.desc));
      } else r.desc = bruto * d;
      r.descPct = bruto ? r.desc / bruto : 0; r.neto = bruto - r.desc;
      return r;
    };
    const nuevosW = sum(q.map((v, k) => v * p.cump * m.w[k]));
    const filas = q.map((v, k) => ({ concepto: `Intake ${k + 1}`, intake: k + 1, ...abrir(v * p.cump, m.w[k], nuevosW ? brutoNuevos * v * p.cump * m.w[k] / nuevosW : 0) }));
    if (antW26 != null) {
      const antPer27 = antW26 * (1 + dOld[i]);
      filas.push({ concepto: 'Estudiantes antiguos', antiguos: true, ...abrir(antPer27 / F.periodos, F.periodos, brutoAnt) });
    } else filas.push({ concepto: 'Estudiantes antiguos', antiguos: true, ...abrir(null, null, brutoAnt) });
    if (brutoOtras) filas.push({ concepto: 'Otras líneas (inglés, Plus, posgrados, técnicos, contratos)', otras: true, estudiantes: null, periodos: null, estPeriodos: null, precio: null, bruto: brutoOtras, descPct: d, desc: brutoOtras * d, neto: brutoOtras * (1 - d) });
    /* descuento de la unidad: las filas de pregrado usan el % por modalidad escalado; se cuadra con el total del modelo */
    const bruto = sum(filas.map(f => f.bruto)), descTot = bruto * d, descFilas = sum(filas.map(f => f.desc));
    if (descFilas && Math.abs(descFilas - descTot) > 1) {
      const k = descTot / descFilas;
      filas.forEach(f => { f.desc *= k; f.neto = f.bruto - f.desc; f.descPct = f.bruto ? f.desc / f.bruto : 0; (f.modalidades || []).forEach(x => { x.desc *= k; x.neto = x.bruto - x.desc; x.descPct = x.bruto ? x.desc / x.bruto : 0; }); });
    }
    const nombre = { 0: 'Pregrado Sabaneta', 6: 'Pregrado Barranquilla', 1: 'Especializaciones' }[i];
    return { unidad: i, nombre, tipo: 'intakes', descPct: d, precioNuevo26, precioNuevo: precioNuevo26 * (1 + p.price), dNuevos: dN[i], dAntiguos: dOld[i], cump: p.cump,
      modalidades: mods && mods.map(x => x.mod), filas, bruto, desc: descTot, neto: bruto - descTot,
      nuevos: sum(q) * p.cump, nuevosReal: sum(m.real) };
  });
}
