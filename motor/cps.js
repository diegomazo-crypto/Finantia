/**
 * Composición del costo de prestación de servicios (bloque PRESTACION del estado
 * de resultados) por periodo: 2026E, presupuesto 2027 y proyección 2028–2031.
 *
 * 2026E y 2027 salen línea por línea del estado de resultados (pyg). La proyección
 * 2028–2031 del modelo es por familia de costo (nómina N, cátedra C, variables V,
 * sobre ingresos VI, fijos F); cada línea del bloque crece con el factor anual de
 * su familia, así que el total de cada familia sigue a project().
 */
import { sum } from './presupuesto.js';

const FAM = { N: 'N', C: 'C', V: 'V', VN: 'V', VI: 'VI', F: 'F', X: 'F' };
const GRUPO = { N: 'planta', C: 'catedra' };

/**
 * @param {object} datos  base2026.json (L, LN)
 * @param {object} g26    pyg() de 2026E (sin resultado de compute)
 * @param {object} x      escenario de crearModelo().escenario(): {pyg, presupuesto, proyeccion}
 * @param {number} [unidad]  índice de unidad; sin él, total institucional
 * @returns {{anios: string[], filas: object[], grupos: object, total: number[], neto: number[], mentores: number[]}}
 *   Con unidad solo trae 2026E y 2027 (la proyección del modelo es institucional).
 */
export function cpsPorPeriodo(datos, g26, x, unidad = null) {
  const L = datos.L, LN = datos.LN || [], rows = x.proyeccion.rows;
  const porUnidad = unidad != null;
  const n = porUnidad ? 2 : rows.length;
  const anios = ['2026E', '2027', '2028', '2029', '2030', '2031'].slice(0, n);
  const val = (g, li) => (porUnidad ? g.units[unidad].ln[li] : g.tot.ln[li]);
  const fac = (fam, k) => { const a = rows[k - 1][fam], b = rows[k][fam]; return a ? b / a : 1; };
  const filas = [];
  L.forEach(([blk, code], li) => {
    if (blk !== 'PRESTACION') return;
    const v = [val(g26, li), val(x.pyg, li)];
    for (let k = 2; k < n; k++) v.push(v[k - 1] * fac(FAM[code] || 'F', k));
    if (v.every(y => Math.abs(y) < 0.5)) return;
    const nombre = String(LN[li] || code).replace(/\s*\((nómina|costo)\)\s*$/i, '');
    filas.push({ linea: li, codigo: code, nombre, grupo: GRUPO[code] || 'otros', valores: v });
  });
  const suma = gr => anios.map((_, k) => sum(filas.filter(f => !gr || f.grupo === gr).map(f => f.valores[k])));
  const grupos = { planta: suma('planta'), catedra: suma('catedra'), otros: suma('otros') };
  const neto = porUnidad ? [g26.units[unidad].NET, x.pyg.units[unidad].NET] : rows.slice(0, n).map(r => r.NET);
  /* mentores de Vértice: parte de la cátedra de Pregrado Sabaneta; en la proyección crecen como la cátedra */
  const m27 = !porUnidad || unidad === 0 ? x.presupuesto.tot.mentors || 0 : 0;
  const mentores = anios.map((_, k) => (k === 0 ? 0 : k === 1 ? m27 : m27 * grupos.catedra[k] / (grupos.catedra[1] || 1)));
  return { anios, filas, grupos, total: suma(null), neto, mentores };
}
