/**
 * Especializaciones, MBA y maestrías: proyección por cohortes del año objetivo con el calendario académico
 * (Resolución 016 de 2026 del Consejo Académico para 2027).
 *
 * Posgrado se matricula y factura por bloques (especialización: bloque gerencial y bloque específico; MBA y
 * maestrías: bloques 1 a 4). El ingreso del año = estudiantes de cada cohorte × bloques que se liquidan en el año
 * × valor de un bloque (promedio de las matrículas del año base por tipo y unidad) × (1 + incremento de precio);
 * descuento = el % de ese mismo promedio. Entre un bloque y el siguiente se pierde la deserción por bloque.
 *  - Cohortes que continúan (año de ingreso a la vista en la historia): los bloques del calendario para su tipo y año.
 *  - Cohortes nuevas: meta × bloques del calendario, repartida con la mezcla de programa, unidad y modalidad de los
 *    que entraron en el año base.
 * Grupos (docencia del año): núcleos que se dictan en el año. Continúan: mín(faltan − bloque en curso, máximo por año);
 * nuevas: los núcleos de la cohorte en el año. Grupos = núcleos × techo(estudiantes ÷ tope), si hay el mínimo.
 */
export const SUPUESTOS_POSGRADO = {
  /* bloques que se liquidan en el año objetivo según el año de ingreso de la cohorte (las demás: 0) */
  continuan: [
    { tipo: 'ESPECIALIZACION', ingreso: '2026', bloques: 0, nota: 'Bloque específico 2026-2 liquidado en nov-2026' },
    { tipo: 'MBA', ingreso: '2025', bloques: 0, nota: 'Bloque 4 en dic-2026' },
    { tipo: 'MBA', ingreso: '2026', bloques: 2, nota: 'Bloques 2 (feb) y 3 (jul)' },
    { tipo: 'MAESTRIA', ingreso: '2026', bloques: 2, nota: 'Bloques 3 (abr) y 4 (ago)' }
  ],
  nuevas: [
    { tipo: 'ESPECIALIZACION', nombre: 'Especialización 2027-1', metas: 264, bloques: 2, nucleos: 9, nota: 'Gerencial feb, específico jun' },
    { tipo: 'ESPECIALIZACION', nombre: 'Especialización 2027-2', metas: 201, bloques: 2, nucleos: 6, nota: 'Gerencial jul, específico dic' },
    { tipo: 'MAESTRIA', nombre: 'Maestrías 2027-1', metas: 48, bloques: 3, nucleos: 12, nota: 'Bloques 1 (feb), 2 (may) y 3 (ago)' },
    { tipo: 'MBA', nombre: 'MBA 2027-1', metas: 9, bloques: 1, nucleos: 4, nota: 'Bloque 1 (ago)' },
    { tipo: 'MBA', nombre: 'MBA 2027-1 homologación', metas: 0, bloques: 2, nucleos: 8, nota: 'Bloques 1 (ago) y 2 (nov)' }
  ],
  desercionBloque: { ESPECIALIZACION: 0.05, MBA: 0.03, MAESTRIA: 0.03 },
  enCurso: { ESPECIALIZACION: 3, MBA: 4, MAESTRIA: 4 },
  maxAnio: { ESPECIALIZACION: 9, MBA: 8, MAESTRIA: 8 },
  recuperacion: 0.5,
  tope: 40,
  minimo: 8
};
export const SUBNIVELES = ['ESPECIALIZACION', 'MAESTRIA'];
export const TIPOS_POSGRADO = ['ESPECIALIZACION', 'MBA', 'MAESTRIA'];
const subDeTipo = t => (t === 'ESPECIALIZACION' ? 'ESPECIALIZACION' : 'MAESTRIA');

export function supuestosPosgrado(s = {}) {
  const D = SUPUESTOS_POSGRADO;
  return { ...D, ...s, desercionBloque: { ...D.desercionBloque, ...s.desercionBloque }, enCurso: { ...D.enCurso, ...s.enCurso }, maxAnio: { ...D.maxAnio, ...s.maxAnio },
    continuan: s.continuan || D.continuan, nuevas: s.nuevas || D.nuevas };
}

export function valorBloque(precios, tipo, unidad) {
  const v = precios?.porBloque || {};
  return v[`${tipo}|${unidad}`]?.matriculas >= 20 ? v[`${tipo}|${unidad}`] : v[tipo] || v[subDeTipo(tipo)] || null;
}

/* bloques efectivos: el primero completo y cada siguiente con la retención entre bloques */
const bloquesEf = (b, d) => { let t = 0; for (let i = 0; i < b; i++) t += (1 - d) ** i; return t; };

/** @returns {{ filas, porSubnivel, porTipo, porUnidad, supuestos, anioBase }} */
export function proyectarPosgrado(pos, sup = {}, { price = 0, nombresProg = {} } = {}) {
  const S = supuestosPosgrado(sup), filas = {};
  const fila = (tipo, prog, unidad, modalidad, cohorte) => (filas[[tipo, prog, unidad, modalidad, cohorte].join('|')] ||= { sub: subDeTipo(tipo), tipo, prog, unidad, modalidad, cohorte, estudiantes: 0, bloques: 0, estNucleo: 0 });
  const est = (pos?.estudiantes || []).map(e => ({ ...e, tipo: e.tipo || e.sub }));
  const cal = {}; for (const c of S.continuan) cal[`${c.tipo}|${c.ingreso}`] = c.bloques;
  for (const e of est) {
    const d = S.desercionBloque[e.tipo] ?? 0, q = e.estado === 'MATRICULADO' ? 1 : S.recuperacion;
    const b = cal[`${e.tipo}|${e.ingreso}`] ?? 0;
    const nuc = e.estado === 'MATRICULADO' ? Math.min(Math.max(0, e.pend - (S.enCurso[e.tipo] ?? 0)), S.maxAnio[e.tipo] ?? 0) : Math.min(e.pend, S.maxAnio[e.tipo] ?? 0);
    if (!(b > 0) && !(nuc > 0)) continue;
    const rez = !e.ingreso || Number(e.ingreso) < Number(pos?.anio || 0) - 1;
    const f = fila(e.tipo, e.prog, e.unidad, e.modalidad, rez ? 'Continúan (ingreso anterior, rezagados)' : `Continúan (ingreso ${e.ingreso})`);
    f.estudiantes += q; f.bloques += q * bloquesEf(b, d); f.estNucleo += q * nuc;
  }
  for (const c of S.nuevas) {
    if (!(c.metas > 0)) continue;
    const mix = {};
    for (const e of est) if (e.tipo === c.tipo && e.nuevo) { const k = `${e.prog}|${e.unidad}|${e.modalidad}`; mix[k] = (mix[k] || 0) + 1; }
    const tot = Object.values(mix).reduce((a, b) => a + b, 0); if (!tot) continue;
    for (const [k, n0] of Object.entries(mix)) {
      const [prog, unidad, modalidad] = k.split('|'), n = c.metas * n0 / tot, f = fila(c.tipo, Number(prog), unidad, modalidad, c.nombre);
      f.estudiantes += n; f.bloques += n * bloquesEf(c.bloques, S.desercionBloque[c.tipo] ?? 0); f.estNucleo += n * c.nucleos;
    }
  }
  const porSubnivel = {}, porTipo = {}, porUnidad = {}, out = [];
  for (const f of Object.values(filas)) {
    const v = valorBloque(pos?.precios, f.tipo, f.unidad);
    const nuc = f.estudiantes ? f.estNucleo / f.estudiantes : 0;
    f.programa = nombresProg[f.prog] || String(f.prog);
    f.grupos = f.estudiantes >= S.minimo && nuc > 0 ? Math.ceil(nuc) * Math.ceil(f.estudiantes / S.tope) : 0;
    f.valor = v ? v.bruto * (1 + price) : 0; f.descuento = v && v.bruto ? 1 - v.neto / v.bruto : 0;
    f.bruto = f.bloques * f.valor; f.descuentos = f.bruto * f.descuento; f.neto = f.bruto - f.descuentos;
    for (const [o, k] of [[porSubnivel, f.sub], [porTipo, f.tipo], [porUnidad, `${f.sub}|${f.unidad}`]]) {
      const a = (o[k] ||= { estudiantes: 0, bloques: 0, estNucleo: 0, grupos: 0, bruto: 0, descuentos: 0, neto: 0 });
      for (const c of Object.keys(a)) a[c] += f[c];
    }
    out.push(f);
  }
  out.sort((a, b) => a.sub.localeCompare(b.sub) || b.neto - a.neto);
  return { filas: out, porSubnivel, porTipo, porUnidad, supuestos: S, anioBase: pos?.anio || null };
}
