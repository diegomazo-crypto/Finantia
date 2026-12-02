/**
 * Ingreso de matrículas de pregrado del año objetivo desde la planeación académica.
 *
 * Valor por matrícula = promedio del último año del historial por unidad y jornada del estudiante (con menos de
 * 30 matrículas, el de la unidad) × (1 + incremento de precio). Descuento = % de ese mismo promedio.
 * Solo matrículas de núcleo: no incluye derechos pecuniarios, ESIC ni otros ingresos. Los estudiantes de ESIC no pagan matrícula.
 * Calibración: si se da el bruto facturado por matrícula del año base de una unidad, los valores de esa unidad se
 * multiplican por (facturado ÷ promedio del historial de la unidad); el % de descuento no cambia.
 */
export const MIN_MATRICULAS_PRECIO = 30;

export function valorMatricula(precios, unidad, jornada) {
  const v = precios?.valores || {}, a = v[`${unidad}|${jornada}`];
  if (a && a.n >= MIN_MATRICULAS_PRECIO) return { ...a, fuente: 'unidad y jornada' };
  return v[unidad] ? { ...v[unidad], fuente: 'promedio de la unidad' } : null;
}

/** @returns {{ filas, porUnidad }} filas por periodo, unidad y jornada; totales por unidad */
export function factoresPrecio(precios, valorFacturado = {}) {
  const out = {};
  for (const u of ['Sabaneta', 'Barranquilla']) {
    const h = precios?.valores?.[u]?.bruto, f = valorFacturado?.[u];
    out[u] = h && f > 0 ? f / h : 1;
  }
  return out;
}

/* Nombre de programa comparable entre la facturación y los planes (mayúsculas, sin tildes ni espacios dobles) */
export const claveProg = x => String(x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
/** Precio por programa y jornada de la facturación del año base: busca programa+jornada, programa, unidad+jornada y unidad (cada uno con 30 matrículas o más). */
export function precioPrograma(tabla, unidad, jornada, nombre) {
  const T = tabla?.[unidad]; if (!T) return null;
  const k = claveProg(nombre), ok = x => x && x.matriculas >= MIN_MATRICULAS_PRECIO && x.bruto > 0;
  if (k && ok(T[`${k}|${jornada}`])) return { ...T[`${k}|${jornada}`], fuente: 'programa y jornada' };
  if (k && ok(T[`${k}|TODAS`])) return { ...T[`${k}|TODAS`], fuente: 'programa' };
  if (ok(T[`TOTAL UNIDAD|${jornada}`])) return { ...T[`TOTAL UNIDAD|${jornada}`], fuente: 'unidad y jornada (facturación)' };
  if (T['TOTAL UNIDAD|TODAS']?.bruto > 0) return { ...T['TOTAL UNIDAD|TODAS'], fuente: 'unidad (facturación)' };
  return null;
}

/**
 * Ingreso de pregrado del año objetivo. Los estudiantes de ESIC no pagan matrícula (su ingreso llega por la participación
 * ESIC): cuentan para grupos pero no aquí. Con la facturación del año base por programa (Supuestos › Valor de matrícula),
 * cada programa paga su bruto por matrícula × (1 + incremento) con su propio % de descuento; sin ella, el promedio del
 * historial por unidad y jornada (calibrado con el bruto facturado si se escribió). Al neto se le restan las notas crédito
 * (% del neto de cada unidad en el año base).
 */
export function ingresoPregrado(proy, precios, { price, valorFacturado, preciosPrograma, notasCredito, nombresProg = {} }) {
  const S = proy.supuestos || {}, fac = factoresPrecio(precios, valorFacturado ?? S.valorFacturado);
  const tabla = preciosPrograma ?? S.preciosPrograma, nc = notasCredito ?? S.notasCredito ?? {};
  const anio = `${proy.anioObjetivo}-`;
  /* filas de cálculo: por programa (si la proyección lo trae) o por periodo, unidad y jornada (proyecciones anteriores) */
  const fuente = proy.porPrograma?.length ? proy.porPrograma : proy.estados.map(e => ({ ...e, prog: null, esic: 0 }));
  const items = [], porProg = {};
  for (const e of fuente) {
    if (!e.periodo.startsWith(anio) || !(e.matriculados || e.esic)) continue;
    const nombre = e.prog != null ? nombresProg[e.prog] : null;
    let v = tabla ? precioPrograma(tabla, e.unidad, e.jornada, nombre) : null, valorBase, desc, f = 1;
    if (v) { valorBase = v.bruto; desc = v.descuento; }
    else { v = valorMatricula(precios, e.unidad, e.jornada); if (!v) continue; f = fac[e.unidad] ?? 1; valorBase = v.bruto * f; desc = v.bruto ? 1 - v.neto / v.bruto : 0; }
    const valor = valorBase * (1 + price), n = e.matriculados || 0, ncu = nc[e.unidad] || 0;
    const bruto = n * valor, descuentos = bruto * desc, notas = (bruto - descuentos) * ncu;
    const it = { periodo: e.periodo, unidad: e.unidad, jornada: e.jornada, prog: e.prog, programa: nombre || null, matriculados: n, esic: e.esic || 0,
      nuevos: [1, 2, 3, 4, 5].map(k => e['n' + k] || 0), valorBase, calibracion: f, descuento: desc, nc: ncu, valor, fuente: v.fuente, bruto, descuentos, notas, neto: bruto - descuentos - notas };
    items.push(it);
    if (nombre) { const q = (porProg[`${e.unidad}|${claveProg(nombre)}`] ||= { unidad: e.unidad, programa: nombre, matriculados: 0, esic: 0, bruto: 0, descuentos: 0, notas: 0, neto: 0 });
      for (const c of ['matriculados', 'esic', 'bruto', 'descuentos', 'notas', 'neto']) q[c] += it[c]; }
  }
  /* agregado por periodo, unidad y jornada (lo que muestran las pantallas) */
  const agg = {}, porUnidad = {};
  for (const it of items) {
    const k = `${it.periodo}|${it.unidad}|${it.jornada}`;
    const o = (agg[k] ||= { periodo: it.periodo, unidad: it.unidad, jornada: it.jornada, matriculados: 0, esic: 0, nuevos: [0, 0, 0, 0, 0], bruto: 0, descuentos: 0, notas: 0, neto: 0, fuentes: {} });
    for (const c of ['matriculados', 'esic', 'bruto', 'descuentos', 'notas', 'neto']) o[c] += it[c];
    it.nuevos.forEach((x, i) => { o.nuevos[i] += x; }); o.fuentes[it.fuente] = (o.fuentes[it.fuente] || 0) + it.matriculados;
    const u = (porUnidad[it.unidad] ||= { matriculados: 0, esic: 0, bruto: 0, descuentos: 0, notas: 0, neto: 0 });
    for (const c of ['matriculados', 'esic', 'bruto', 'descuentos', 'notas', 'neto']) u[c] += it[c];
  }
  const filas = Object.values(agg).map(o => { const fu = Object.entries(o.fuentes).sort((a, b) => b[1] - a[1]);
    return { ...o, valor: o.matriculados ? o.bruto / o.matriculados : 0, descuento: o.bruto ? o.descuentos / o.bruto : 0, nc: nc[o.unidad] || 0,
      fuente: fu.length > 1 ? `${fu[0][0]} y otras` : fu[0]?.[0] || '—', fuentes: undefined }; });
  return { filas, porUnidad, calibracion: fac, porPrograma: Object.values(porProg).sort((a, b) => a.unidad.localeCompare(b.unidad) || b.neto - a.neto),
    conTablaPrograma: !!tabla, notasCredito: nc, porIntake: ingresoPorIntake(items, proy.anioObjetivo) };
}

/**
 * Ingreso de los nuevos del año según el intake en que entran: quien entra en el intake k paga los periodos k a 5 del año
 * (el intake 1 paga 5, el 5 paga 1), menos los que salen en el camino. Por unidad e intake: estudiantes que entran,
 * matrículas que pagan en el año (estudiante-periodo), periodos pagados por estudiante e ingreso bruto y neto.
 * El resto del ingreso del año es de los antiguos.
 */
export function ingresoPorIntake(filas, anio) {
  const out = {};
  for (const f of filas) {
    const p = Number(f.periodo.split('-')[1]), u = (out[f.unidad] ||= { intakes: [1, 2, 3, 4, 5].map(k => ({ intake: k, entran: 0, matriculas: 0, bruto: 0, neto: 0 })), antiguos: { matriculas: 0, bruto: 0, neto: 0 } });
    let nNuevos = 0;
    f.nuevos.forEach((n, i) => {
      if (!n) return; nNuevos += n;
      const o = u.intakes[i], b = n * f.valor;
      o.matriculas += n; o.bruto += b; o.neto += b * (1 - f.descuento) * (1 - (f.nc || 0));
      if (p === i + 1 && f.periodo.startsWith(`${anio}-`)) o.entran += n;
    });
    const a = Math.max(0, f.matriculados - nNuevos), b = a * f.valor;
    u.antiguos.matriculas += a; u.antiguos.bruto += b; u.antiguos.neto += b * (1 - f.descuento) * (1 - (f.nc || 0));
  }
  for (const u of Object.values(out)) for (const o of u.intakes) { o.periodosPagados = 6 - o.intake; o.periodosPorEstudiante = o.entran ? o.matriculas / o.entran : 0; }
  return out;
}
