/*
 * Finantia 2.0 · Ejecución › Proveedores: lo causado a cada tercero en el año, por rubro, mes y total,
 * de los balances de prueba por NIT cargados en Ejecución, y lo pagado a cada tercero según el auxiliar de egresos.
 * Solo con el detalle sensible de Ejecución.
 */
import { $, EERR, MESES, Mn, P, accion, almacen, api, aviso, cls, esc, modulo, nf0 } from './comun.js';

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
    <p class="nota">Millones de pesos. Lo causado (gasto contable) a cada tercero en ${previo}, por mes y en total, según los balances de prueba por NIT cargados en Ejecución${cargados ? ` (meses con detalle por NIT: ${cargados})` : ''}${conAntes ? `; la columna ${MESES[0]}–${MESES[r.antesDe - 2]} es el saldo acumulado que trae el balance de ${MESES[r.antesDe - 1]}` : ''}. Sin nómina ni cátedra. Cada movimiento se clasifica en su rubro y unidad como en Ejecución y se reparte entre los terceros de la cuenta según su movimiento del mes; el balance por NIT no trae centro de costos, así que la unidad es aproximada. Es lo causado; lo pagado está abajo, en «Pagos por tercero».</p>
    <div class="fila-drill">
      <label>Ver <select id="pv-unidad">${['Total CEIPA', ...n].map((t, i) => `<option value="${i - 1}" ${i - 1 === ui ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <label>Rubro <select id="pv-rubro"><option value="">Todos los rubros</option>${R.map(x => `<option value="${x.rubro}" ${x.rubro === rk ? 'selected' : ''}>${nombreR(x.rubro)}</option>`).join('')}</select></label>
      <button type="button" class="btn" id="pv-cerrar">Cerrar todo</button>
    </div>
    ${R.length ? `<div class="tabla-cont"><table id="t-prov"><thead><tr>${cab}</tr></thead><tbody>${filas}
      <tr class="total"><td>Total</td>${celdas(TA, TM, T)}</tr></tbody></table></div>`
      : `<p class="nota">No hay balances por NIT de ${previo} cargados en Ejecución. Cárguelos abajo, en los archivos de ${previo} (el balance de prueba por NIT de Contai de cada mes), y esta vista se llena sola.</p>`}
    <p class="nota">Por rubro se muestran hasta 60 terceros; el resto se agrupa en «Otros».</p></div>
    ${tarjetaEgresos(r.egresos, previo)}`;
  if (R.length) $('#pv-cerrar').onclick = arbol($('#t-prov'));
  activarEgresos(c, anio, n);
  $('#pv-unidad').onchange = e => { almacen.poner('finantia.provUnidad', e.target.value); vProveedores(c, anio, n); };
  $('#pv-rubro').onchange = e => { almacen.poner('finantia.provRubro', e.target.value); vProveedores(c, anio, n); };
}

/* ------------------------------------------------------------------ pagos (auxiliar de egresos) */
function tarjetaEgresos(e, anio) {
  if (!e) return '';
  const edita = !!modulo('EJECUCION')?.editar, ms = e.meses.map((m, i) => m ? i : -1).filter(i => i >= 0);
  const fila = o => `<tr><td>${esc(o.nombre || 'Sin nombre')}${o.nit ? ` <i>${esc(o.nit)}</i>` : ''}</td>${ms.map(i => `<td>${Mn(o.meses[i])}</td>`).join('')}<td><b>${Mn(o.pagado)}</b></td><td>${nf0.format(o.comprobantes)}</td><td>${o.causado == null ? '—' : Mn(o.causado)}</td><td class="${o.causado == null ? '' : cls(o.causado - o.pagado)}">${o.causado == null ? '—' : Mn(o.causado - o.pagado)}</td></tr>`;
  return `<div class="tarjeta" id="pv-egresos"><h2>Pagos por tercero ${anio}</h2>
    <p class="nota">Millones de pesos. Lo pagado a cada tercero según el auxiliar de egresos, frente a lo causado en gasto (sin nómina) en los balances por NIT. La diferencia no es una deuda exacta: los pagos también cubren compras de activos, anticipos y cuentas por pagar de años anteriores. Es Total CEIPA: los egresos no traen unidad.</p>
    ${e.lista.length ? `<div class="tabla-cont"><table><thead><tr><th>Tercero</th>${ms.map(i => `<th>${MESES[i]}</th>`).join('')}<th>Pagado</th><th>Comprob.</th><th>Causado</th><th>Causado − pagado</th></tr></thead><tbody>${e.lista.map(fila).join('')}
      <tr class="total"><td>Total (${nf0.format(e.terceros)} terceros)</td>${ms.map(i => `<td>${Mn(e.lista.reduce((a, o) => a + o.meses[i], 0))}</td>`).join('')}<td><b>${Mn(e.total)}</b></td><td></td><td></td><td></td></tr></tbody></table></div>
      <p class="nota">Se muestran los 80 terceros con más pagos; el resto se agrupa en «Otros». Meses cargados: ${e.cargas.map(x => `${MESES[x.mes - 1]}${edita ? ` <button type="button" class="enlace" data-egr-quitar="${x.mes}" title="Quitar los pagos de ${MESES[x.mes - 1]}">✕</button>` : ''}`).join(' · ')}.</p>`
      : `<p class="nota">Todavía no hay egresos de ${anio} cargados.</p>`}
    ${edita ? `<div class="formfila"><label class="campo">Auxiliar de egresos (Excel o CSV)<input type="file" id="pv-egr" accept=".xlsx,.csv,.txt"></label></div>
      <p class="nota">Sirve el auxiliar de los comprobantes de egreso de Contai, de un mes o de varios: cada mes que trae el archivo reemplaza al que estaba. Columnas: <b>Fecha</b>, <b>NIT</b> del tercero, <b>Nombre</b> del tercero, y <b>Valor</b> pagado; o, si es el auxiliar contable, <b>Cuenta</b>, <b>Débito</b> y <b>Crédito</b> (se toma lo cancelado en las cuentas del tercero, sin bancos ni retenciones). Comprobante es opcional. Los pagos se guardan cifrados.</p>` : ''}</div>`;
}
function activarEgresos(c, anio, n) {
  const inp = $('#pv-egr');
  if (inp) inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return; inp.disabled = true;
    try {
      const r = await accion(() => api('POST', `/api/ejecucion/${anio}/egresos`, f, { cab: { 'X-Nombre': encodeURIComponent(f.name) } }));
      aviso(`Egresos cargados: ${nf0.format(r.filas)} filas de ${r.meses.map(m => MESES[m - 1]).join(', ')}, ${nf0.format(r.terceros)} terceros${r.otrosAnios ? `; ${nf0.format(r.otrosAnios)} filas de otros años se ignoraron` : ''}.`);
      vProveedores(c, anio, n);
    } catch { inp.disabled = false; inp.value = ''; }
  };
  c.querySelectorAll('[data-egr-quitar]').forEach(b => b.onclick = async () => {
    if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = '¿Quitar?'; return; }
    await accion(() => api('DELETE', `/api/ejecucion/${anio}/egresos/${b.dataset.egrQuitar}`), 'Mes retirado'); vProveedores(c, anio, n);
  });
}
