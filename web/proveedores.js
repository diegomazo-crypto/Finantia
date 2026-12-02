/*
 * Finantia 2.0 · Ejecución › Proveedores: lo causado a cada tercero en el año, por rubro, mes y total,
 * de los balances de prueba por NIT cargados en Ejecución. Solo con el detalle sensible de Ejecución.
 */
import { $, EERR, MESES, Mn, P, almacen, api, cls, esc } from './comun.js';

const botonAbrir = (id, t) => `<button type="button" class="enlace" data-abrir="${id}" aria-expanded="false">▸ ${t}</button>`;
const marcar = (b, a) => { b.setAttribute('aria-expanded', String(a)); b.textContent = (a ? '▾ ' : '▸ ') + b.textContent.slice(2); };
function arbol(tabla) {
  tabla.addEventListener('click', e => {
    const b = e.target.closest('[data-abrir]'); if (!b) return;
    const abrir = b.getAttribute('aria-expanded') !== 'true'; marcar(b, abrir);
    tabla.querySelectorAll(`tr[data-de="${b.dataset.abrir}"]`).forEach(tr => { tr.hidden = !abrir; });
  });
  return () => tabla.querySelectorAll('[data-abrir][aria-expanded="true"]').forEach(b => { marcar(b, false); tabla.querySelectorAll(`tr[data-de="${b.dataset.abrir}"]`).forEach(tr => { tr.hidden = true; }); });
}

export async function vProveedores(c, anio, n) {
  const previo = anio;
  const u0 = Number(almacen.leer('finantia.provUnidad') ?? -1), ui = Number.isInteger(u0) && u0 >= 0 && u0 < n.length ? u0 : -1;
  const r0 = almacen.leer('finantia.provRubro');
  c.innerHTML = '<p class="nota">Calculando…</p>';
  let r; try { r = await api('GET', `/api/ejecucion/${anio}/proveedores?unidad=${ui < 0 ? '' : ui}`); }
  catch (e) { c.innerHTML = `<div class="tarjeta"><h2>Proveedores ${previo}</h2><p class="nota">${esc(e.message)}</p></div>`; return; }
  const nombreR = k => EERR.find(x => x[0] === k)?.[1] || k;
  const orden = k => { const i = EERR.findIndex(x => x[0] === k); return i < 0 ? 99 : i; };
  const R = r.rubros.sort((a, b) => orden(a.rubro) - orden(b.rubro)), rk = R.some(x => x.rubro === r0) ? r0 : '';
  const ver = R.filter(x => !rk || x.rubro === rk);
  const mesesV = r.meses.map((m, i) => m ? i : -1).filter(i => i >= 0), conAntes = r.antesDe != null;
  const cab = `<th>Rubro · proveedor</th>${conAntes ? `<th>${MESES[0]}–${MESES[r.antesDe - 2]}</th>` : ''}${mesesV.map(i => `<th>${MESES[i]}</th>`).join('')}<th>Total</th><th class="pct">%</th>`;
  const T = ver.reduce((a, x) => a + x.total, 0);
  const sumaR = (x, f) => x.proveedores.reduce((a, p) => a + f(p), 0);
  const celdas = (antes, meses, tot) => `${conAntes ? `<td>${Mn(antes)}</td>` : ''}${mesesV.map(i => `<td class="${cls(meses[i])}">${Mn(meses[i])}</td>`).join('')}<td><b>${Mn(tot)}</b></td><td class="pct">${T ? P(tot / T) : '—'}</td>`;
  const filas = ver.map(x => {
    const id = `pr-${x.rubro}`, ms = Array.from({ length: 12 }, (_, i) => sumaR(x, p => p.meses[i]));
    return `<tr class="det"><td>${botonAbrir(id, `${nombreR(x.rubro)} <small>(${x.terceros} terceros)</small>`)}</td>${celdas(sumaR(x, p => p.antes), ms, x.total)}</tr>`
      + x.proveedores.map(p => `<tr class="hijo n1" data-de="${id}" hidden><td>${esc(p.nombre || 'Sin nombre')}${p.nit ? ` <i>${esc(p.nit)}</i>` : ''}</td>${celdas(p.antes, p.meses, p.total)}</tr>`).join('');
  }).join('');
  const TM = Array.from({ length: 12 }, (_, i) => ver.reduce((a, x) => a + sumaR(x, p => p.meses[i]), 0)), TA = ver.reduce((a, x) => a + sumaR(x, p => p.antes), 0);
  const cargados = mesesV.map(i => MESES[i]).join(', ');
  c.innerHTML = `<div class="tarjeta"><h2>Proveedores ${previo} por rubro · ${ui < 0 ? 'Total CEIPA' : esc(n[ui])}</h2>
    <p class="nota">Millones de pesos. Lo causado (gasto contable) a cada tercero en ${previo}, por mes y en total, según los balances de prueba por NIT cargados en Ejecución${cargados ? ` (meses con detalle por NIT: ${cargados})` : ''}${conAntes ? `; la columna ${MESES[0]}–${MESES[r.antesDe - 2]} es el saldo acumulado que trae el balance de ${MESES[r.antesDe - 1]}` : ''}. Sin nómina ni cátedra. Cada movimiento se clasifica en su rubro y unidad como en Ejecución y se reparte entre los terceros de la cuenta según su movimiento del mes; el balance por NIT no trae centro de costos, así que la unidad es aproximada. Es lo causado, no lo pagado: los pagos (egresos) no están en el balance.</p>
    <div class="fila-drill">
      <label>Ver <select id="pv-unidad">${['Total CEIPA', ...n].map((t, i) => `<option value="${i - 1}" ${i - 1 === ui ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label>Rubro <select id="pv-rubro"><option value="">Todos los rubros</option>${R.map(x => `<option value="${x.rubro}" ${x.rubro === rk ? 'selected' : ''}>${nombreR(x.rubro)}</option>`).join('')}</select></label>
      <button type="button" class="btn" id="pv-cerrar">Cerrar todo</button>
    </div>
    ${R.length ? `<div class="tabla-cont"><table id="t-prov"><thead><tr>${cab}</tr></thead><tbody>${filas}
      <tr class="total"><td>Total</td>${celdas(TA, TM, T)}</tr></tbody></table></div>`
      : `<p class="nota">No hay balances por NIT de ${previo} cargados en Ejecución. Cárguelos abajo, en los archivos de ${previo} (el balance de prueba por NIT de Contai de cada mes), y esta vista se llena sola.</p>`}
    <p class="nota">Por rubro se muestran hasta 60 terceros; el resto se agrupa en «Otros».</p></div>`;
  if (R.length) $('#pv-cerrar').onclick = arbol($('#t-prov'));
  $('#pv-unidad').onchange = e => { almacen.poner('finantia.provUnidad', e.target.value); vProveedores(c, anio, n); };
  $('#pv-rubro').onchange = e => { almacen.poner('finantia.provRubro', e.target.value); vProveedores(c, anio, n); };
}
