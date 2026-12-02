/**
 * Partidas por proceso del presupuesto del equipo (códigos CP… de su hoja Escenarios) frente a las líneas del modelo.
 *
 * El modelo no usa los códigos CP: calcula líneas por proceso y tipo (nómina, costo, licencia…) y por unidad.
 * Aquí se busca, para cada partida, qué líneas del modelo le corresponden: por el bloque del estado de resultados
 * que indica el código y por el nombre del proceso. La docencia (2xx) se reparte por unidad, porque el equipo la
 * separa por programa (cátedra de maestría, de posgrado, ocasionales de Barranquilla…) y el modelo por unidad.
 */

const BLOQUE = { 2: 'PRESTACION', 3: 'VENTAS', 4: 'ADM_ACADEMICA', 5: 'UNIDADES', 6: 'TECNOLOGIA', 7: 'CORPORATIVO', 8: 'ADMINISTRATIVOS', 9: 'DIRECCION', 10: 'OTROS_INGRESOS', 11: 'BANCARIOS', 12: 'DA', 13: 'OTROS_GASTOS' };
/* Unidades del modelo: 0 pregrado, 1 especializaciones, 2 maestrías, 3 Plus, 4 extensión, 5 URE, 6 Barranquilla */
const ESPECIALES = {
  CP201: { nombre: 'reforma curricular' },
  CP203: { nombre: 'docentes otras vinculaciones', unidades: [2] },
  CP204: { nombre: 'docentes otras vinculaciones', unidades: [3] },
  CP205: { nombre: 'docentes otras vinculaciones', unidades: [1] },
  CP207: { nombre: 'docentes otras vinculaciones', unidades: [6] },
  CP208: { nombre: 'docentes otras vinculaciones', unidades: [0, 4, 5] },
  CP206: { nombre: 'docentes medio tiempo' },
  CP209: { nombre: 'docentes tiempo completo', unidades: [6] },
  CP210: { nombre: 'docentes tiempo completo', unidades: [3] },
  CP211: { nombre: 'docentes tiempo completo', unidades: [1, 2] },
  CP212: { nombre: 'docentes tiempo completo', unidades: [0, 4, 5] },
  CP420: { nombre: 'posgrado', unidades: [0, 1, 3, 4, 5, 6] },
  CP421: { nombre: 'posgrado', unidades: [2] },
  CP1001: { todo: true }, CP1201: { todo: true }
};

const base = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\([^)]*\)?/g, ' ').replace(/vicerrector/g, 'vicerector').replace(/[^a-z0-9]/g, '');

/** Bloque del estado de resultados de un código CP (CP2xx → PRESTACION, CP10xx → OTROS_INGRESOS…). */
export function bloqueDe(codigo) {
  const m = /^CP(\d+)$/.exec(codigo || '');
  return m ? BLOQUE[Math.floor(Number(m[1]) / 100)] || null : null;
}

/**
 * Líneas del modelo que corresponden a una partida.
 * @param {string} codigo  CP…
 * @param {string} nombre  nombre de la partida en el archivo del equipo
 * @param {Array} L   líneas de los datos base: [bloque, código de cálculo, …]
 * @param {string[]} LN  nombres de las líneas
 * @returns {Array<{ linea: number, unidades: number[]|null }>}  unidades null = todas
 */
export function lineasDePartida(codigo, nombre, L, LN) {
  const blq = bloqueDe(codigo); if (!blq) return [];
  const e = ESPECIALES[codigo] || {}, quiero = base(e.nombre || nombre), uni = e.unidades || null;
  const out = [];
  L.forEach((l, i) => {
    if (l[0] !== blq) return;
    const n = base(LN[i]);
    const igual = e.todo || n === quiero || (quiero.length >= 20 && n.length >= 20 && (n.startsWith(quiero.slice(0, 20)) && quiero.startsWith(n.slice(0, 20))));
    if (igual) out.push({ linea: i, unidades: uni });
  });
  return out;
}

/** Valor del modelo para una partida, con las líneas por unidad de un estado de resultados (pyg(...).units[i].ln). Ingresos en positivo. */
export function valorPartida(codigo, nombre, L, LN, unidadesLn) {
  const ls = lineasDePartida(codigo, nombre, L, LN);
  if (!ls.length) return null;
  return ls.reduce((s, { linea, unidades }) => s + (unidades || unidadesLn.map((_, i) => i)).reduce((a, u) => a + (unidadesLn[u]?.[linea] || 0), 0), 0);
}
