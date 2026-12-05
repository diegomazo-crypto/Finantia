/**
 * Especializaciones, MBA y maestrías: proyección por cohortes del año objetivo con el calendario académico
 * (Resolución 016 de 2026 del Consejo Académico para 2027), cargado con fechas y editable.
 *
 * Posgrado se matricula y factura por bloques (especialización: bloque gerencial y bloque específico; MBA y
 * maestrías: bloques 1 a 4). Cada cohorte trae la fecha de liquidación de cada bloque; los bloques del año objetivo
 * son los que se liquidan en ese año. El ingreso del año = estudiantes de cada cohorte × bloques del año
 * × valor de un bloque (promedio de las matrículas del año base por tipo y unidad) × (1 + incremento de precio);
 * descuento = el % de ese mismo promedio. Entre un bloque y el siguiente se pierde la deserción por bloque.
 *  - Cohortes que continúan (año de ingreso a la vista en la historia): los bloques del calendario para su tipo y año.
 *  - Cohortes nuevas: meta × bloques del calendario, repartida con la mezcla de programa, unidad y modalidad de los
 *    que entraron en el año base.
 * Grupos (docencia del año): núcleos que se dictan en el año. Continúan: mín(faltan − bloque en curso, máximo por año);
 * nuevas: los núcleos de la cohorte en el año. Grupos = núcleos × techo(estudiantes ÷ tope), si hay el mínimo.
 */
const b = (nombre, fecha) => ({ nombre, fecha });
export const CALENDARIO_PREGRADO = {
  resolucion: 'Resolución 016 de 2026 del Consejo Académico',
  periodos: [
    { periodo: '2027-1', inicio: '2027-01-26', fin: '2027-03-21' },
    { periodo: '2027-2', inicio: '2027-04-05', fin: '2027-05-30' },
    { periodo: '2027-3', inicio: '2027-06-08', fin: '2027-08-01' },
    { periodo: '2027-4', inicio: '2027-08-09', fin: '2027-10-03' },
    { periodo: '2027-5', inicio: '2027-10-11', fin: '2027-12-05' }
  ]
};
export const SUPUESTOS_POSGRADO = {
  /* fechas de liquidación de cada bloque (Res. 016 de 2026); cuentan las del año objetivo (diciembre pasa al año siguiente) */
  continuan: [
    /* específico de la Especialización 2026-2: se dicta del 9 al 13 de noviembre de 2026, se factura en diciembre y es ingreso de 2027 (Diego, 2026-12-02).
       Solo para esa cohorte: quienes tienen 5 o más núcleos pendientes (la 2026-1 ya pagó su específico). Se cobra con la tarifa 2026
       (tarifaBase, Diego 2026-12-02) y al valor del bloque específico: 8,25 M neto en la facturación 2026 frente a 9,2 M del promedio (valorRel) */
    { tipo: 'ESPECIALIZACION', ingreso: '2026', nombre: 'Especialización 2026-2', inicio: '', minPend: 5, valorRel: 0.897, tarifaBase: true, bloques: [b('Específico', '2026-12-01')] },
    /* bloque 4 del MBA 2025-1: se liquida del 30 de noviembre al 4 de diciembre de 2026, se paga hasta febrero y se dicta en 2027 (Diego, 2026-12-02) */
    { tipo: 'MBA', ingreso: '2025', nombre: 'MBA 2025-1', inicio: '2025-08-04', bloques: [b('Bloque 4', '2026-12-04')] },
    { tipo: 'MBA', ingreso: '2026', nombre: 'MBA 2026-1', inicio: '2026-08-10', bloques: [b('Bloque 2', '2027-02-15'), b('Bloque 3', '2027-07-12'), b('Bloque 4', '2028-02-07')] },
    { tipo: 'MAESTRIA', ingreso: '2026', nombre: 'Maestrías 2026-1', inicio: '2026-08-03', bloques: [b('Bloque 2', '2026-10-12'), b('Bloque 3', '2027-04-05'), b('Bloque 4', '2027-08-02')] }
  ],
  nuevas: [
    { tipo: 'ESPECIALIZACION', nombre: 'Especialización 2027-1', inicio: '2027-02-22', metas: 264, nucleos: 9, bloques: [b('Gerencial', '2027-02-15'), b('Específico', '2027-06-25')] },
    { tipo: 'ESPECIALIZACION', nombre: 'Especialización 2027-2', inicio: '2027-07-19', metas: 201, nucleos: 6, bloques: [b('Gerencial', '2027-07-13'), b('Específico', '2027-12-10')] },
    { tipo: 'MAESTRIA', nombre: 'Maestrías 2027-1', inicio: '2027-03-01', metas: 48, nucleos: 12, bloques: [b('Bloque 1', '2027-02-19'), b('Bloque 2', '2027-05-17'), b('Bloque 3', '2027-08-23'), b('Bloque 4', '2028-02-28')] },
    { tipo: 'MBA', nombre: 'MBA 2027-1', inicio: '2027-08-09', metas: 9, nucleos: 4, bloques: [b('Bloque 1', '2027-08-01'), b('Bloque 2', '2028-02-21'), b('Bloque 3', '2028-07-24'), b('Bloque 4', '2029-02-12')] },
    { tipo: 'MBA', nombre: 'MBA 2027-1 homologación', inicio: '2027-08-09', metas: 0, nucleos: 8, bloques: [b('Bloque 1', '2027-08-01'), b('Bloque 2', '2027-11-16'), b('Bloque 3', '2028-02-01')] }
  ],
  desercionBloque: { ESPECIALIZACION: 0.05, MBA: 0.03, MAESTRIA: 0.03 },
  /* valor neto de un bloque en el año objetivo por «TIPO|sede», en lugar del promedio de la historia (el descuento sigue siendo el
     de la historia). Vacío por defecto: en maestrías de Sabaneta el bloque de la historia ya queda por debajo del valor triangulado
     por la auditoría (2026-12-02); el promedio inflado venía de Barranquilla, con descuento cerca de 12%. */
  netoBloque: {},
  /* sede donde se factura cada tipo (liquidaciones 2026): las maestrías de educación se facturan todas en Virtual Sabaneta,
     aunque la historia ponga a algunos estudiantes en Virtual Barranquilla (Diego, 2026-12-05) */
  unidadFactura: { MAESTRIA: 'Sabaneta' },
  /* descuento de un bloque por «TIPO|sede» en lugar del de la historia: maestrías de educación 32,8% (cohorte 2026, bloque 1) */
  descuentoBloque: { 'MAESTRIA|Sabaneta': 0.328 },
  enCurso: { ESPECIALIZACION: 3, MBA: 4, MAESTRIA: 4 },
  maxAnio: { ESPECIALIZACION: 9, MBA: 8, MAESTRIA: 8 },
  recuperacion: 0.5,
  tope: 40,
  minimo: 8
};
/** Año contable de una liquidación: lo liquidado en diciembre es ingreso del año siguiente, en todos los niveles (Diego, 2026-12-02). */
export const anioContable = fecha => { const m = /^(\d{4})-(\d{2})/.exec(String(fecha || '')); return m ? Number(m[1]) + (m[2] === '12' ? 1 : 0) : null; };
/** Bloques de una cohorte que son ingreso del año (lista con fechas; un número se toma tal cual). */
export const bloquesEnAnio = (q, anio) => (Array.isArray(q?.bloques) ? q.bloques.filter(x => anioContable(x?.fecha) === Number(anio)).length : Number(q?.bloques) || 0);
export const SUBNIVELES = ['ESPECIALIZACION', 'MAESTRIA'];
export const TIPOS_POSGRADO = ['ESPECIALIZACION', 'MBA', 'MAESTRIA'];
const subDeTipo = t => (t === 'ESPECIALIZACION' ? 'ESPECIALIZACION' : 'MAESTRIA');

/* Calendarios guardados antes de las decisiones de Diego del 2026-12-02: si una cohorte guardada trae la fecha vieja
   que venía por defecto, se toma la nueva; y hereda minPend, valorRel y tarifaBase de la cohorte por defecto del mismo nombre. */
const FECHAS_VIEJAS = { 'MBA 2025-1|Bloque 4': '2026-11-30', 'Especialización 2026-2|Específico': '2026-11-13' };
function alDia(c) {
  const d = SUPUESTOS_POSGRADO.continuan.find(x => x.nombre === c?.nombre);
  if (!d || !Array.isArray(c.bloques)) return c;
  const bloques = c.bloques.map(x => { const k = `${c.nombre}|${x?.nombre}`, nueva = d.bloques.find(y => y.nombre === x?.nombre)?.fecha; return FECHAS_VIEJAS[k] === x?.fecha && nueva ? { ...x, fecha: nueva } : x; });
  const her = Object.fromEntries(['minPend', 'valorRel', 'tarifaBase'].filter(k => c[k] == null && d[k] != null).map(k => [k, d[k]]));
  return { ...c, bloques, ...her };
}
export function supuestosPosgrado(s = {}) {
  const D = SUPUESTOS_POSGRADO;
  if (Array.isArray(s?.continuan)) s = { ...s, continuan: s.continuan.map(alDia) };
  return { ...D, ...s, desercionBloque: { ...D.desercionBloque, ...s.desercionBloque }, enCurso: { ...D.enCurso, ...s.enCurso }, maxAnio: { ...D.maxAnio, ...s.maxAnio }, netoBloque: { ...D.netoBloque, ...s.netoBloque },
    unidadFactura: { ...D.unidadFactura, ...s.unidadFactura }, descuentoBloque: { ...D.descuentoBloque, ...s.descuentoBloque },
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
  const fila = (tipo, prog, unidad0, modalidad, cohorte, unidad = S.unidadFactura?.[tipo] || unidad0) => (filas[[tipo, prog, unidad, modalidad, cohorte].join('|')] ||= { sub: subDeTipo(tipo), tipo, prog, unidad, modalidad, cohorte, estudiantes: 0, bloques: 0, peso: 0, estNucleo: 0 });
  const est = (pos?.estudiantes || []).map(e => ({ ...e, tipo: e.tipo || e.sub }));
  const anio = Number(pos?.anio || 0) + 1, cal = {};
  /* minPend: la cohorte se reconoce por los núcleos que le faltan (p. ej. la Especialización 2026-2 frente a la 2026-1, que entraron el mismo año) */
  /* valorRel: valor de esos bloques frente al promedio del bloque; tarifaBase: se cobran a la tarifa del año base (sin incremento) */
  for (const c of S.continuan) (cal[`${c.tipo}|${c.ingreso}`] ||= []).push({ b: bloquesEnAnio(c, anio), minPend: Number(c.minPend) || 0, k: (c.valorRel > 0 ? Number(c.valorRel) : 1) / (c.tarifaBase ? 1 + price : 1) });
  const bloquesDe = e => (cal[`${e.tipo}|${e.ingreso}`] || []).reduce((a, x) => (e.pend >= x.minPend ? { b: a.b + x.b, w: a.w + x.b * x.k } : a), { b: 0, w: 0 });
  for (const e of est) {
    const d = S.desercionBloque[e.tipo] ?? 0, q = e.estado === 'MATRICULADO' ? 1 : S.recuperacion;
    const { b, w } = bloquesDe(e);
    const nuc = e.estado === 'MATRICULADO' ? Math.min(Math.max(0, e.pend - (S.enCurso[e.tipo] ?? 0)), S.maxAnio[e.tipo] ?? 0) : Math.min(e.pend, S.maxAnio[e.tipo] ?? 0);
    if (!(b > 0) && !(nuc > 0)) continue;
    const rez = !e.ingreso || Number(e.ingreso) < Number(pos?.anio || 0) - 1;
    const f = fila(e.tipo, e.prog, e.unidad, e.modalidad, rez ? 'Continúan (ingreso anterior, rezagados)' : `Continúan (ingreso ${e.ingreso})`);
    const ef = q * bloquesEf(b, d); f.estudiantes += q; f.bloques += ef; f.peso += b ? ef * w / b : 0; f.estNucleo += q * nuc;
  }
  const nomProg = p => String(nombresProg[p] || p).replace(/\s+/g, ' ').trim();
  const reparto = (c, n, filtro) => {     /* reparte n nuevos con la mezcla de programa, unidad y modalidad de los nuevos del año base que pasan el filtro */
    const mix = {};
    for (const e of est) if (e.tipo === c.tipo && e.nuevo && filtro(e)) { const k = `${e.prog}|${e.unidad}|${e.modalidad}`; mix[k] = (mix[k] || 0) + 1; }
    let tot = Object.values(mix).reduce((a, b) => a + b, 0);
    if (!tot) { for (const e of est) if (e.tipo === c.tipo && filtro(e)) { const k = `${e.prog}|${e.unidad}|${e.modalidad}`; mix[k] = (mix[k] || 0) + 1; } tot = Object.values(mix).reduce((a, b) => a + b, 0); }
    if (!tot) return;
    for (const [k, n0] of Object.entries(mix)) {
      const [prog, unidad, modalidad] = k.split('|'), x = n * n0 / tot, f = fila(c.tipo, Number(prog), unidad, modalidad, c.nombre);
      const ef = x * bloquesEf(bloquesEnAnio(c, anio), S.desercionBloque[c.tipo] ?? 0); f.estudiantes += x; f.bloques += ef; f.peso += ef; f.estNucleo += x * c.nucleos;
    }
  };
  const PP = S.porPrograma || null, idxCoh = {};
  for (const c of S.nuevas) {
    const i = (idxCoh[c.tipo] = (idxCoh[c.tipo] ?? -1) + 1), g = c.tipo === 'ESPECIALIZACION' ? 'ESPECIALIZACION' : 'MAESTRIA';
    const L = PP?.[g]?.filter(q => q.tipo === c.tipo);
    if (L && L.length && i < (PP[g][0]?.metas?.length || 0)) {   /* metas por programa del presupuesto: cada programa con su propia meta */
      for (const q of L) if (q.metas[i] > 0) reparto(c, q.metas[i], e => nomProg(e.prog) === q.programa);
      continue;
    }
    if (c.metas > 0) reparto(c, c.metas, () => true);
  }
  const porSubnivel = {}, porTipo = {}, porUnidad = {}, out = [];
  for (const f of Object.values(filas)) {
    const v = valorBloque(pos?.precios, f.tipo, f.unidad);
    const nuc = f.estudiantes ? f.estNucleo / f.estudiantes : 0;
    f.programa = nombresProg[f.prog] || String(f.prog);
    f.grupos = f.estudiantes >= S.minimo && nuc > 0 ? Math.ceil(nuc) * Math.ceil(f.estudiantes / S.tope) : 0;
    const db = S.descuentoBloque?.[`${f.tipo}|${f.unidad}`];
    f.descuento = db != null ? Number(db) : v && v.bruto ? 1 - v.neto / v.bruto : 0;
    const nb = Number(S.netoBloque?.[`${f.tipo}|${f.unidad}`]) || 0;
    f.valor = nb > 0 ? nb / (1 - f.descuento) : v ? v.bruto * (1 + price) : 0; f.valorFijado = nb > 0;
    f.bruto = f.peso * f.valor; delete f.peso; f.descuentos = f.bruto * f.descuento; f.neto = f.bruto - f.descuentos;
    for (const [o, k] of [[porSubnivel, f.sub], [porTipo, f.tipo], [porUnidad, `${f.sub}|${f.unidad}`]]) {
      const a = (o[k] ||= { estudiantes: 0, bloques: 0, estNucleo: 0, grupos: 0, bruto: 0, descuentos: 0, neto: 0 });
      for (const c of Object.keys(a)) a[c] += f[c];
    }
    out.push(f);
  }
  out.sort((a, b) => a.sub.localeCompare(b.sub) || b.neto - a.neto);
  return { filas: out, porSubnivel, porTipo, porUnidad, supuestos: S, anioBase: pos?.anio || null, anioObjetivo: anio || null };
}
