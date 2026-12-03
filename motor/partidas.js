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

/* =========================================================
   Cifras con las que se escribió la lectura de la evaluación (para avisar cuando queda desactualizada)
   ========================================================= */
const UNID = ['PRE', 'POS', 'MAE', 'PLUS', 'EXT', 'URE', 'BAQ'];
const mill = v => (v == null || !Number.isFinite(v) ? null : Math.round(v / 1e6));

/**
 * Cifras (millones de COP, redondeadas) que sostienen la lectura: las del equipo y las del modelo en la versión y el escenario.
 * @param {object} ev  evaluación (rubros, unidades, partidas)
 * @param {object} eerr  estado de resultados del modelo (pesos, por clave)
 * @param {number[]} netUnidades  ingreso neto del modelo por unidad, en el orden PRE…BAQ (pesos)
 * @param {(p: object) => number} modeloPartida  valor del modelo para cada partida (pesos)
 */
export function cifrasLectura(ev, eerr, netUnidades, modeloPartida) {
  const o = { equipo: {}, modelo: {} };
  for (const r of ev.rubros || []) { o.equipo[r.clave] = mill(r.equipo); o.modelo[r.clave] = mill(eerr?.[r.clave]); }
  for (const u of ev.unidades || []) { o.equipo[u.unidad] = mill(u.equipo); o.modelo[u.unidad] = mill(netUnidades?.[UNID.indexOf(u.unidad)]); }
  for (const p of ev.partidas || []) { o.equipo[p.codigo] = mill(p.equipo); o.modelo[p.codigo] = mill(modeloPartida(p)); }
  return o;
}

/**
 * Qué cifras cambiaron desde que se escribió la lectura (diferencias de 1 millón o más), de la mayor a la menor.
 * @returns {{ lado: 'equipo'|'modelo', clave: string, antes: number|null, ahora: number|null }[]}
 */
export function cambiosLectura(guardadas, actuales) {
  const out = [];
  for (const lado of ['modelo', 'equipo']) {
    const a = guardadas?.[lado] || {}, b = actuales?.[lado] || {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (a[k] === b[k]) continue;
      if (a[k] != null && b[k] != null && Math.abs(a[k] - b[k]) < 1) continue;
      out.push({ lado, clave: k, antes: a[k] ?? null, ahora: b[k] ?? null });
    }
  }
  return out.sort((x, y) => Math.abs((y.ahora ?? 0) - (y.antes ?? 0)) - Math.abs((x.ahora ?? 0) - (x.antes ?? 0)));
}
