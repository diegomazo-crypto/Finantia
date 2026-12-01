/**
 * Especializaciones y maestrías: proyección por cohortes del año objetivo (núcleos cursados, grupos e ingreso).
 *
 * La historia de posgrado solo trae notas del año en curso (los bloques de cada cohorte, no periodos de 8 semanas),
 * así que el cálculo es por cohortes y con supuestos de calendario:
 *  - Continúan (matriculados): núcleos del año objetivo = mín(núcleos que les faltan − los del bloque en curso,
 *    máximo de núcleos por año) × (1 − deserción anual). En reserva: mín(faltan, máximo) × recuperación × (1 − deserción).
 *  - Nuevos: meta de cada intake × núcleos que cursa en el año de ingreso, repartida con la mezcla de programa, unidad y
 *    modalidad de los que entraron en el año en curso.
 *  - Grupos: por programa, unidad, modalidad y cohorte, núcleos × techo(estudiantes ÷ tope); no abre con menos del mínimo.
 *  - Ingreso: núcleos × valor por núcleo del año en curso (subnivel y unidad) × (1 + incremento de precio); descuento
 *    = el % de ese mismo año.
 */
export const SUPUESTOS_POSGRADO = {
  ESPECIALIZACION: { metas: [264, 201], nucleosNuevos: [9, 6], enCurso: 3, maxAnio: 9, desercion: 0.09 },
  MAESTRIA: { metas: [57, 0], nucleosNuevos: [4, 2], enCurso: 4, maxAnio: 8, desercion: 0.06 },
  recuperacion: 0.5,
  tope: 40,
  minimo: 8
};
export const SUBNIVELES = ['ESPECIALIZACION', 'MAESTRIA'];

export function supuestosPosgrado(s = {}) {
  const D = SUPUESTOS_POSGRADO;
  return { ...D, ...s, ESPECIALIZACION: { ...D.ESPECIALIZACION, ...s.ESPECIALIZACION }, MAESTRIA: { ...D.MAESTRIA, ...s.MAESTRIA } };
}

export function valorNucleoPosgrado(precios, sub, unidad) {
  const v = precios?.valores || {};
  return v[`${sub}|${unidad}`]?.nucleos >= 30 ? v[`${sub}|${unidad}`] : v[sub] || null;
}

/** @returns {{ filas, porSubnivel, porUnidad, supuestos }} */
export function proyectarPosgrado(pos, sup = {}, { price = 0, nombresProg = {} } = {}) {
  const S = supuestosPosgrado(sup), filas = {};
  const fila = (sub, prog, unidad, modalidad, cohorte) => (filas[[sub, prog, unidad, modalidad, cohorte].join('|')] ||= { sub, prog, unidad, modalidad, cohorte, estudiantes: 0, estNucleo: 0 });
  const est = pos?.estudiantes || [];
  for (const e of est) {
    const P = S[e.sub]; if (!P) continue;
    const base = e.estado === 'MATRICULADO' ? Math.min(Math.max(0, e.pend - P.enCurso), P.maxAnio) : Math.min(e.pend, P.maxAnio) * S.recuperacion;
    if (!(base > 0)) continue;
    const q = e.estado === 'MATRICULADO' ? 1 : S.recuperacion, f = fila(e.sub, e.prog, e.unidad, e.modalidad, 'Continúan');
    f.estudiantes += q * (1 - P.desercion); f.estNucleo += base * (1 - P.desercion);
  }
  for (const sub of SUBNIVELES) {
    const P = S[sub], mix = {};
    for (const e of est) if (e.sub === sub && e.nuevo) { const k = `${e.prog}|${e.unidad}|${e.modalidad}`; mix[k] = (mix[k] || 0) + 1; }
    const tot = Object.values(mix).reduce((a, b) => a + b, 0); if (!tot) continue;
    P.metas.forEach((m, i) => {
      for (const [k, c] of Object.entries(mix)) {
        const [prog, unidad, modalidad] = k.split('|'), n = m * c / tot, f = fila(sub, Number(prog), unidad, modalidad, `Nuevos intake ${i + 1}`);
        f.estudiantes += n; f.estNucleo += n * (P.nucleosNuevos[i] ?? P.nucleosNuevos[P.nucleosNuevos.length - 1] ?? 0);
      }
    });
  }
  const porSubnivel = {}, porUnidad = {}, out = [];
  for (const f of Object.values(filas)) {
    const v = valorNucleoPosgrado(pos?.precios, f.sub, f.unidad);
    const nuc = f.estudiantes ? f.estNucleo / f.estudiantes : 0;
    f.programa = nombresProg[f.prog] || String(f.prog);
    f.grupos = f.estudiantes >= S.minimo ? Math.ceil(nuc) * Math.ceil(f.estudiantes / S.tope) : 0;
    f.valor = v ? v.bruto * (1 + price) : 0; f.descuento = v && v.bruto ? 1 - v.neto / v.bruto : 0;
    f.bruto = f.estNucleo * f.valor; f.descuentos = f.bruto * f.descuento; f.neto = f.bruto - f.descuentos;
    for (const [o, k] of [[porSubnivel, f.sub], [porUnidad, `${f.sub}|${f.unidad}`]]) {
      const a = (o[k] ||= { estudiantes: 0, estNucleo: 0, grupos: 0, bruto: 0, descuentos: 0, neto: 0 });
      for (const c of Object.keys(a)) a[c] += f[c];
    }
    out.push(f);
  }
  out.sort((a, b) => a.sub.localeCompare(b.sub) || b.neto - a.neto);
  return { filas: out, porSubnivel, porUnidad, supuestos: S, anioBase: pos?.anio || null };
}
