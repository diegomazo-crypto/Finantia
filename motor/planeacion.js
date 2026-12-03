/**
 * Planeación financiera · estados proforma a 5 años, flujo de caja libre y métricas de valor.
 *
 * Parte de la proyección del presupuesto (motor/proyeccion.js: 2026E, 2027 y 2028–2031 por
 * escenario) y le agrega los supuestos de planeación, explícitos y editables:
 *   tasa de descuento, crecimiento a perpetuidad, capex (% del ingreso neto + inversiones puntuales),
 *   capital de trabajo (% del cambio en el ingreso neto), impuesto, inversión inicial (año 0)
 *   y la deuda (cuota fija anual: intereses y capital).
 *
 * Flujo de caja libre (FCL) = EBITDA − impuestos operativos − capex − Δ capital de trabajo.
 * VPN = −inversión inicial + Σ FCL / (1 + tasa)^t, t = 1…5 (2027–2031).
 * TIR y payback se miden contra la inversión inicial: sin ella no aplican.
 * El pago a CINTANA (FX en la proyección) va dentro de "Gastos fijos y otros": no se muestra aparte.
 */
import { irr, payback } from './proyeccion.js';
import { FIXED } from './parametros.js';

export const SUPUESTOS_PLANEACION = {
  tasa: 0.12, gT: 0.03, capexPct: 0.04, ktPct: 0, impuesto: 0, inversionInicial: 0,
  inversiones: [0, 0, 0, 0, 0], /* 2027–2031, además del capex recurrente */
  deuda: [],                    /* [{ nombre, saldo, tasa, anios }] cuota fija anual desde 2027 */
  cajaInicial: null, cajaMinima: 2000e6
};

/** Mezcla los supuestos guardados sobre los de por defecto y los valida. */
export function supuestosPlaneacion(s = {}) {
  const out = { ...SUPUESTOS_PLANEACION, ...s };
  const num = (v, lo, hi, nombre) => { const x = Number(v); if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(`${nombre} fuera de rango`); return x; };
  out.tasa = num(out.tasa, 0.001, 1, 'Tasa de descuento');
  out.gT = num(out.gT, -0.5, 0.5, 'Crecimiento a perpetuidad');
  if (out.gT >= out.tasa) throw new Error('El crecimiento a perpetuidad debe ser menor que la tasa de descuento');
  out.capexPct = num(out.capexPct, 0, 1, 'Capex'); out.ktPct = num(out.ktPct, -1, 1, 'Capital de trabajo'); out.impuesto = num(out.impuesto, 0, 1, 'Impuesto');
  out.inversionInicial = num(out.inversionInicial, 0, 1e15, 'Inversión inicial');
  out.inversiones = Array.from({ length: 5 }, (_, k) => num(out.inversiones?.[k] ?? 0, 0, 1e15, 'Inversiones'));
  out.deuda = (out.deuda || []).map(d => ({ nombre: String(d.nombre || 'Crédito').slice(0, 80), saldo: num(d.saldo, 0, 1e15, 'Saldo de la deuda'), tasa: num(d.tasa, 0, 1, 'Tasa de la deuda'), anios: Math.round(num(d.anios, 1, 30, 'Plazo de la deuda')) }));
  out.cajaInicial = out.cajaInicial == null || out.cajaInicial === '' ? null : num(out.cajaInicial, -1e15, 1e15, 'Caja inicial');
  out.cajaMinima = num(out.cajaMinima, 0, 1e15, 'Caja mínima');
  return out;
}

/** Tabla de la deuda por año (5 años): intereses, capital y saldo final. Cuota fija anual. */
export function tablaDeuda(deuda) {
  const anios = Array.from({ length: 5 }, () => ({ intereses: 0, capital: 0, saldo: 0 }));
  for (const d of deuda) {
    let saldo = d.saldo;
    const cuota = d.tasa ? saldo * d.tasa / (1 - Math.pow(1 + d.tasa, -d.anios)) : saldo / d.anios;
    for (let k = 0; k < 5; k++) {
      if (k >= d.anios || saldo <= 0) { anios[k].saldo += Math.max(0, saldo); continue; }
      const i = saldo * d.tasa, c = k === d.anios - 1 ? saldo : Math.min(saldo, cuota - i); /* el último año cancela el saldo */
      saldo -= c; anios[k].intereses += i; anios[k].capital += c; anios[k].saldo += Math.max(0, saldo);
    }
  }
  return anios;
}

/**
 * Proforma de un escenario.
 * @param {object[]} filas  proyeccion.rows: [2026E, 2027, 2028, 2029, 2030, 2031] con IB, DS, NET, OI, N, C, V, VI, FX, F, EBITDA, DA
 * @param {object} sup  supuestosPlaneacion()
 * @param {number} [cajaInicial]  caja al inicio de 2027 (si sup.cajaInicial es null)
 */
export function proforma(filas, sup, cajaInicial = 0) {
  const deuda = tablaDeuda(sup.deuda);
  let caja = sup.cajaInicial ?? cajaInicial;
  const anios = filas.map((r, i) => {
    const costos = { N: r.N, CV: (r.C || 0) + (r.V || 0) + (r.VI || 0), FO: (r.F || 0) + (r.FX || 0) };
    const base = {
      anio: 2026 + i, IB: r.IB, DS: r.DS, NET: r.NET, OI: r.OI, ...costos, TC: costos.N + costos.CV + costos.FO,
      EBITDA: r.EBITDA, margen: r.NET ? r.EBITDA / r.NET : null, DA: r.DA, EBIT: r.EBITDA - r.DA
    };
    if (i === 0) return { ...base, referencia: true };
    const k = i - 1, dt = deuda[k];
    const INT = dt.intereses, UAI = base.EBIT - INT, IMP = sup.impuesto * Math.max(0, UAI), UN = UAI - IMP;
    const IMPOP = sup.impuesto * Math.max(0, base.EBIT); /* impuesto sobre la operación, sin el escudo de la deuda */
    const CAPEX = sup.capexPct * r.NET + sup.inversiones[k];
    const KT = sup.ktPct * (r.NET - filas[i - 1].NET);
    const FCL = r.EBITDA - IMPOP - CAPEX - KT;
    const SD = dt.intereses + dt.capital, ESC = IMPOP - IMP; /* escudo fiscal de los intereses */
    const FCA = FCL - SD + ESC; /* flujo después del servicio de la deuda */
    const cajaIni = caja; caja += FCA - (k === 0 ? sup.inversionInicial : 0);
    return { ...base, INT, UAI, IMP, UN, IMPOP, CAPEX, KT, FCL, INTd: dt.intereses, CAPd: dt.capital, SD, ESC, FCA, DEUDA: dt.saldo, cajaIni, cajaFin: caja, DF: 1 / Math.pow(1 + sup.tasa, i), DFCL: FCL / Math.pow(1 + sup.tasa, i) };
  });
  return { anios, metricas: metricasPlaneacion(anios, sup) };
}

export function metricasPlaneacion(anios, sup) {
  const p = anios.slice(1), flujos = [-sup.inversionInicial, ...p.map(a => a.FCL)];
  const desc = flujos.map((v, t) => v / Math.pow(1 + sup.tasa, t));
  const vpn = desc.reduce((s, v) => s + v, 0), ult = p[p.length - 1];
  const vt = ult.FCL * (1 + sup.gT) / (sup.tasa - sup.gT) / Math.pow(1 + sup.tasa, p.length);
  return {
    vpn, vt, vpnVT: vpn + vt, tir: irr(flujos), paybackSimple: payback(flujos), paybackDescontado: payback(desc),
    fclTotal: p.reduce((s, a) => s + a.FCL, 0), ebitdaTotal: p.reduce((s, a) => s + a.EBITDA, 0),
    margenPromedio: p.reduce((s, a) => s + (a.margen || 0), 0) / p.length,
    cajaMinima: Math.min(...p.map(a => a.cajaFin)), anioCajaMinima: p.reduce((m, a) => (a.cajaFin < m.cajaFin ? a : m), p[0]).anio,
    bajoMinimo: p.filter(a => a.cajaFin < sup.cajaMinima).map(a => a.anio), sinInversion: !(sup.inversionInicial > 0)
  };
}

/**
 * Caja del año con los extractos: real hasta el último mes cargado y proyección de los meses que faltan.
 * @param {object[]} cuentas    [{ id, destinacion: 'LIBRE'|'ESPECIFICA', activa }]
 * @param {object[]} extractos  [{ cuentaId, mes, saldoInicial, entradas, salidas, saldoFinal }]
 * @param {number[]} flujo      flujo neto presupuestado por mes (12)
 * @param {object[]} ajustes    [{ mes, concepto, valor }] entradas (+) o salidas (−) esperadas, se suman al flujo
 * @param {number}   cajaMinima saldo mínimo deseado de la caja libre
 * Las cuentas con destinación específica no financian la operación: su saldo se mantiene en la proyección.
 */
export function proyectarCaja({ cuentas, extractos, flujo, ajustes = [], cajaMinima = 0 }) {
  const activas = cuentas.filter(c => c.activa !== false), dest = new Map(cuentas.map(c => [c.id, c.destinacion]));
  const porMes = Array.from({ length: 12 }, (_, m) => extractos.filter(e => e.mes === m + 1));
  const ultimo = porMes.reduce((u, xs, m) => (xs.length ? m + 1 : u), 0);
  const aj = Array.from({ length: 12 }, (_, m) => ajustes.filter(a => a.mes === m + 1).reduce((s, a) => s + Number(a.valor || 0), 0));
  const meses = []; let libre = null, esp = null;
  for (let m = 0; m < 12; m++) {
    const xs = porMes[m], suma = (k, d) => xs.filter(e => !d || dest.get(e.cuentaId) === d).reduce((s, e) => s + Number(e[k]), 0);
    const ppto = (flujo[m] || 0) + aj[m];
    if (m < ultimo && xs.length) {
      const faltan = activas.filter(c => !xs.some(e => e.cuentaId === c.id)).map(c => c.id);
      libre = suma('saldoFinal', 'LIBRE'); esp = suma('saldoFinal', 'ESPECIFICA');
      meses.push({ mes: m + 1, tipo: 'real', faltan, inicial: suma('saldoInicial'), entradas: suma('entradas'), salidas: suma('salidas'),
        flujo: suma('saldoFinal') - suma('saldoInicial'), flujoPpto: flujo[m] || 0, ajuste: aj[m], libre, especifica: esp, total: libre + esp });
    } else if (m < ultimo) meses.push({ mes: m + 1, tipo: 'sin-dato', flujoPpto: flujo[m] || 0, ajuste: aj[m] });
    else if (libre == null) meses.push({ mes: m + 1, tipo: 'sin-dato', flujoPpto: flujo[m] || 0, ajuste: aj[m] });
    else { libre += ppto; meses.push({ mes: m + 1, tipo: 'proyectado', flujo: ppto, flujoPpto: flujo[m] || 0, ajuste: aj[m], libre, especifica: esp, total: libre + esp }); }
  }
  const proy = meses.filter(x => x.tipo === 'proyectado'), conSaldo = meses.filter(x => x.libre != null);
  const minimo = conSaldo.length ? conSaldo.reduce((a, x) => (x.libre < a.libre ? x : a)) : null;
  return {
    ultimo, meses, cierre: conSaldo.length ? conSaldo[conSaldo.length - 1] : null,
    minimo: minimo && { mes: minimo.mes, libre: minimo.libre },
    bajoMinimo: conSaldo.filter(x => x.libre < cajaMinima).map(x => x.mes), proyectados: proy.map(x => x.mes)
  };
}

/**
 * Flujo de caja mensual del presupuesto con los supuestos de Planeación financiera (auditoría M6: un solo dueño).
 * El presupuesto lo calcula con el capex, la caja inicial y la caja mínima fijas del motor (FIXED.capex, FIXED.cash);
 * aquí se cambian por las de Planeación: el capex es lineal en el ingreso neto y el saldo es acumulado, así que el ajuste es exacto.
 * @param {object} caja  resultado de flujoCaja() guardado en la versión
 * @param {number} NET   ingreso neto del año del escenario
 * @param {object} sup   supuestos de Planeación financiera (supuestosPlaneacion)
 */
export function cajaConPlaneacion(caja, NET, sup) {
  if (!caja || !Array.isArray(caja.meses) || !caja.meses.length) return caja;
  const dCap = ((sup.capexPct ?? FIXED.capex) - FIXED.capex) * NET / 12;
  let saldo = sup.cajaInicial ?? caja.meses[0].SI;
  const meses = caja.meses.map(x => {
    const CAP = x.CAP + dCap, TS = x.TS + dCap, FN = x.TE - TS, SI = saldo; saldo += FN;
    return { ...x, CAP, TS, FN, SI, SF: saldo };
  });
  const minimo = sup.cajaMinima ?? FIXED.cash.sm, saldoMinimo = Math.min(...meses.map(x => x.SF));
  return { ...caja, meses, saldoFinal: saldo, saldoMinimo, mesMinimo: meses.findIndex(x => x.SF === saldoMinimo),
    mesesBajoMinimo: meses.filter(x => x.SF < minimo).length, cajaMinima: minimo, capexPct: sup.capexPct ?? FIXED.capex };
}
