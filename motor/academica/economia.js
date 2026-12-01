/**
 * Ingreso de matrículas de pregrado del año objetivo desde la planeación académica.
 *
 * Valor por matrícula = promedio del último año del historial por unidad y jornada del estudiante (con menos de
 * 30 matrículas, el de la unidad) × (1 + incremento de precio). Descuento = % de ese mismo promedio.
 * Solo matrículas de núcleo: no incluye derechos pecuniarios, ESIC ni otros ingresos.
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

export function ingresoPregrado(proy, precios, { price, valorFacturado }) {
  const filas = [], porUnidad = {}, fac = factoresPrecio(precios, valorFacturado ?? proy.supuestos?.valorFacturado);
  for (const e of proy.estados) {
    if (!e.periodo.startsWith(`${proy.anioObjetivo}-`) || !e.matriculados) continue;
    const v = valorMatricula(precios, e.unidad, e.jornada); if (!v) continue;
    const f = fac[e.unidad] ?? 1;
    const desc = v.bruto ? 1 - v.neto / v.bruto : 0, valor = v.bruto * f * (1 + price);
    const bruto = e.matriculados * valor, descuentos = bruto * desc;
    filas.push({ periodo: e.periodo, unidad: e.unidad, jornada: e.jornada, matriculados: e.matriculados, valorBase: v.bruto * f, valorHistorial: v.bruto, calibracion: f, nBase: v.n, descuento: desc, valor, fuente: v.fuente, bruto, descuentos, neto: bruto - descuentos });
    const u = (porUnidad[e.unidad] ||= { matriculados: 0, bruto: 0, descuentos: 0, neto: 0 });
    u.matriculados += e.matriculados; u.bruto += bruto; u.descuentos += descuentos; u.neto += bruto - descuentos;
  }
  return { filas, porUnidad, calibracion: fac };
}
