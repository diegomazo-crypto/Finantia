/*
 * Finantia 2.0 · pestañas de análisis de una versión: ingresos, costo de prestación,
 * y sensibilidad; y los archivos del ejercicio.
 *
 * Ingresos, costo de prestación y sensibilidad corren en el navegador el mismo motor
 * que usa el servidor (/motor/index.js) con los datos base y los supuestos de la
 * versión, porque necesitan muchos cálculos (tornado, punto de equilibrio, tablas).
 */
import { $, ESCS, M, Mn, P, accion, anchos, api, cls, esc, fecha, modulo, nf0, nf1 } from './comun.js';

let motor = null;
const datosBase = new Map();

/** Modelo de la versión en el navegador. Comprueba que coincida con lo que guardó el servidor. */
async function modeloDe(v) {
  motor ??= await import('/motor/index.js');
  if (!datosBase.has(v.datos_base_id)) datosBase.set(v.datos_base_id, await api('GET', `/api/presupuesto/datos-base/${v.datos_base_id}`));
  const datos = datosBase.get(v.datos_base_id);
  const modelo = motor.crearModelo(datos, v.supuestos || {});
  const dif = Math.max(...ESCS.map(e => Math.abs(modelo.run(modelo.params[e]).tot.RN - v.resultados[e].tot.RN)));
  return { modelo, datos, H: datos.H, cuadra: dif < 1e6 };
}

/**
 * Detalle del estado de resultados por línea presupuestal (Base2026) y unidad, para el drill down.
 * g26 = 2026E; esc[e] = cada escenario. ln[li] es el total de la línea y units[i].ln[li] el de la unidad.
 */
export async function detalleLineas(v) {
  const { modelo, datos, cuadra } = await modeloDe(v);
  const g26 = modelo.pyg2026();
  const escs = Object.fromEntries(ESCS.map(e => [e, modelo.escenario(e).pyg]));
  const aj = new Set(Object.keys(v.supuestos?.ajustesRubro || {}).map(k => Number(k.split('.')[0])));
  return { L: datos.L, LN: datos.LN, DD: datos.DD, CCN: datos.CCN, CTN: datos.CTN, g26, esc: escs, cuadra, aj };
}

const editable = v => modulo('PRESUPUESTO').editar && v.estado === 'BORRADOR';
const avisoCuadre = c => c ? '' : '<p class="nota neg">El cálculo de esta pantalla no coincide con el guardado de la versión (el motor cambió). Edite y guarde un supuesto para recalcularla.</p>';
const guardar = async (v, cambios, ok, ctx) => {
  try { await accion(() => api('PATCH', `/api/presupuesto/versiones/${v.id}/supuestos`, cambios), ok); ctx.recargar(); } catch { /* aviso ya mostrado */ }
};
const pctInput = (k, x, extra = '') => `<input class="inp-num" type="number" step="0.1" inputmode="decimal" data-k="${esc(k)}" value="${+(x * 100).toFixed(2)}" ${extra}>`;

/* Metas de nuevos por intake: se editan solo en Supuestos; en Ingresos se muestran para leer. */
const SEDE_DE_UNIDAD = { 0: 'Sabaneta', 6: 'Barranquilla', 1: 'ESPECIALIZACION', 2: 'MAESTRIA' };
const POSGRADO = ['ESPECIALIZACION', 'MAESTRIA'];
let academica = null, progPos = null;
/* reparte un total entero en partes proporcionales a los pesos (mayor residuo) */
const repartir = (tot, w) => { const sw = w.reduce((a, b) => a + b, 0) || w.length, x = w.map(p => (sw === w.length && !w.some(Boolean) ? 1 : p) * tot / sw), r = x.map(Math.floor);
  let falta = Math.round(tot) - r.reduce((a, b) => a + b, 0); x.map((v, i) => [v - r[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (falta-- > 0) r[i]++; }); return r; };
/**
 * Tabla de metas por programa e intake de la versión: pregrado (Sabaneta y Barranquilla) y posgrado (especializaciones;
 * maestrías y MBA). Sin tabla guardada, la de por defecto: pregrado, la de Planeación académica escalada a las metas de la
 * versión; posgrado, la meta repartida entre programas según los nuevos del año base de la última base académica.
 */
async function tablaMetasDe(v, metas) {
  academica ??= await import('/motor/academica/proyeccion.js');
  progPos ??= await api('GET', '/api/presupuesto/programas-posgrado').catch(() => ({ programas: [] }));
  const { FIXED } = motor;
  const T = academica.conMetas({ metas: { Sabaneta: metas[0] || FIXED.metas[0].meta, Barranquilla: metas[6] || FIXED.metas[6].meta } }).metasPrograma;
  const out = Object.fromEntries(Object.entries(T).map(([u, L]) => [u, v.supuestos?.metasPrograma?.[u] || L.map(q => ({ programa: q.programa, metas: q.metas.map(x => Math.round(x)) }))]));
  for (const [g, k] of [['ESPECIALIZACION', 1], ['MAESTRIA', 2]]) {
    const guard = v.supuestos?.metasPosgrado?.[g]; if (guard) { out[g] = guard; continue; }
    const P = progPos.programas.filter(p => (g === 'ESPECIALIZACION' ? p.tipo === 'ESPECIALIZACION' : p.tipo !== 'ESPECIALIZACION')); if (!P.length) continue;
    const tot = metas[k] || FIXED.metas[k].meta, cols = tot.map(t => repartir(t, P.map(p => p.nuevos)));
    out[g] = P.map((p, i) => ({ programa: p.programa, tipo: p.tipo, metas: cols.map(c => c[i]) }));
  }
  return out;
}
function tarjetaMetas(v, metas, dN, ed, TP) {
  const { FIXED, sum } = motor;
  const filasPrograma = (k, m) => { const u = SEDE_DE_UNIDAD[k], L = TP?.[u]; if (!L) return null;
    return L.map((q, i) => `<tr class="det"><td>${esc(q.programa.charAt(0) + q.programa.slice(1).toLowerCase())}${q.tipo === 'MBA' ? ' <small>(MBA)</small>' : ''}</td>${q.metas.map((x, j) => `<td>${ed ? `<input class="inp-num" type="number" min="0" step="1" data-mp="${u}.${i}.${j}" value="${x}" aria-label="${esc(q.programa)} intake ${j + 1}">` : nf0.format(x)}</td>`).join('')}<td data-mpt="${u}.${i}">${nf0.format(sum(q.metas))}</td></tr>`).join('')
      + `<tr class="sub"><td>Meta ${v.ejercicio} (suma de los programas)</td>${(metas[k] || m.meta).map((x, j) => `<td data-mps="${u}.${j}">${nf0.format(x)}</td>`).join('')}<td data-mps="${u}.t">${nf0.format(sum(metas[k] || m.meta))}</td></tr>`; };
  return `    <div class="tarjeta"><div class="cabeza"><h2>Metas de estudiantes nuevos por intake</h2>
      <div class="acciones">${ed ? '<button class="btn primario" id="guardar-metas" type="button" disabled>Guardar metas</button>' : ''}</div></div>
      <p class="nota">Cantidad de estudiantes nuevos por intake, frente a lo real del año anterior. Una sola tabla por programa e intake (pregrado de Sabaneta y Barranquilla, especializaciones, y maestrías con MBA): la meta de cada intake es la suma de los programas, y Planeación académica usa esta misma tabla. Cada intake pesa por los periodos que paga en el año. La variación de nuevos de cada escenario = metas ponderadas × cumplimiento ÷ real ponderado − 1. ${ed ? 'Las metas son comunes a los tres escenarios.' : 'Se editan en el módulo <a href="#/supuestos/metas">Supuestos</a>.'}</p>
      ${Object.entries(FIXED.metas).map(([k, m]) => `
        <h3>${esc(m.label)}</h3>
        <div class="tabla-cont"><table><thead><tr><th>Intake</th>${m.w.map((_, j) => `<th>${j + 1}</th>`).join('')}<th>Total</th></tr></thead><tbody>
          <tr><td>Periodos que paga</td>${m.w.map(w => `<td>${w}</td>`).join('')}<td></td></tr>
          <tr><td>Real año anterior</td>${m.real.map(x => `<td>${nf0.format(x)}</td>`).join('')}<td>${nf0.format(sum(m.real))}</td></tr>
          ${filasPrograma(k, m) ?? `<tr class="sub"><td>Meta ${v.ejercicio}</td>${(metas[k] || m.meta).map((x, j) => `<td>${ed ? `<input class="inp-num" type="number" min="0" step="1" data-meta="${k}.${j}" value="${x}" aria-label="Meta intake ${j + 1}">` : nf0.format(x)}</td>`).join('')}<td>${nf0.format(sum(metas[k] || m.meta))}</td></tr>`}
          <tr><td>Variación de nuevos</td><td class="izq" colspan="${m.w.length + 1}">${ESCS.map(e => `${e} ${P(dN[e][k])}`).join(' · ')}</td></tr>
        </tbody></table></div>`).join('')}
      <h3>URE / Isolution</h3>
      <div class="formfila"><label class="campo">Meta de ventas ${v.ejercicio} (millones)${ed ? `<input class="inp-num" type="number" min="0" step="10" data-meta="ure" value="${Math.round((metas.ure ?? FIXED.ure.meta) / 1e6)}">` : `<b>${M(metas.ure ?? FIXED.ure.meta)}</b>`}</label>
        <span class="nota">Bruto 2026E ${M(FIXED.ure.ib26)}. Variación: ${ESCS.map(e => `${e} ${P(dN[e][5])}`).join(' · ')}</span></div>
    </div>`;
}

/**
 * Supuestos que antes se editaban en Ingresos y en Costo de prestación (metas de nuevos, profesores de tiempo completo
 * adicionales y topes por grupo): ahora solo se editan aquí, en la pestaña Supuestos. Aplican a los tres escenarios.
 */
export async function vSupuestosOperativos(c, v, ctx) {
  const { modelo, H } = await modeloDe(v);
  const { effNew, TOPE, FIXED } = motor;
  const ed = editable(v), metas = modelo.metas, p = modelo.params.Moderado, tope = TOPE(p);
  const dN = Object.fromEntries(ESCS.map(e => [e, effNew(modelo.params[e], metas)]));
  const REGLA = { gruposTC: 8, gruposTCVdia: 5, nucleosTCVnoche: 5 };
  const gTC = p.gruposTC || 0, gVd = p.gruposTCVdia || 0, gVn = p.nucleosTCVnoche || 0;
  const TP = await tablaMetasDe(v, metas);
  c.innerHTML = `${tarjetaMetas(v, metas, dN, ed, TP)}
    ${tarjetaOtros(v, modelo, H, ed)}
    <div class="tarjeta"><h2>Docencia: profesores de tiempo completo adicionales y tope por grupo</h2>
      <p class="nota">Aplican a los tres escenarios. Planeación académica toma de aquí los topes (y el incremento de matrícula y el IPC del escenario Moderado).</p>
      <h3>Lo que asume cada profesor de tiempo completo adicional</h3>
      <form class="formfila" id="grupos-tc">
        <label class="campo">Modelo normal: grupos al año${ed ? `<input class="inp-num" type="number" min="0" max="40" step="1" name="g" value="${gTC}">` : ` <b>${gTC}</b>`}</label>
        <label class="campo">Vértice: grupos del día al año${ed ? `<input class="inp-num" type="number" min="0" max="40" step="1" name="vd" value="${gVd}">` : ` <b>${gVd}</b>`}</label>
        <label class="campo">Vértice: núcleos de la noche al año${ed ? `<input class="inp-num" type="number" min="0" max="40" step="1" name="vn" value="${gVn}">` : ` <b>${gVn}</b>`}</label>
        ${ed ? '<button class="btn" type="submit">Guardar</button> <button class="btn" type="button" id="regla-tc">Regla de la Rectoría (8 · 5 · 5)</button>' : ''}</form>
      <p class="nota">El ahorro en cátedra que resulta se ve en Costo de prestación.</p>
      <h3>Tope de estudiantes por grupo</h3>
      <form class="formfila" id="topes">
        ${[['pres', 'Presencial'], ['virt', 'Virtual'], ['baq', 'Barranquilla']].map(([k, t]) => `<label class="campo">${t}${ed ? `<input class="inp-num" type="number" min="5" max="200" step="1" name="${k}" value="${tope[k]}">` : `<b>${tope[k]}</b>`}</label>`).join('')}
        ${ed ? '<button class="btn" type="submit">Guardar topes</button>' : ''}
      </form>
      <p class="nota">Referencia de la Rectoría: presencial 40, virtual 60, Barranquilla 40.</p></div>`;
  if (!ed) return;
  const guardarTC = x => guardar(v, { params: Object.fromEntries(ESCS.map(e => [e, x])) }, 'Profesores de tiempo completo guardados y versión recalculada', ctx);
  $('#grupos-tc').onsubmit = e => {
    e.preventDefault(); const f = new FormData(e.target), x = { gruposTC: Number(f.get('g')), gruposTCVdia: Number(f.get('vd')), nucleosTCVnoche: Number(f.get('vn')) };
    if (Object.values(x).some(g => !Number.isInteger(g) || g < 0 || g > 40)) return accion(() => Promise.reject(new Error('Los grupos y núcleos van de 0 a 40 al año')));
    guardarTC(x);
  };
  $('#regla-tc').onclick = () => guardarTC(REGLA);
  const pendOt = {};
  c.querySelectorAll('[data-ot]').forEach(inp => (inp.oninput = () => { pendOt[inp.dataset.ot.replace(/\.[bd]$/, '')] = true; $('#guardar-otros').disabled = false; }));
  $('#guardar-otros').onclick = () => {
    const out = {}, q = key => c.querySelector(`[data-ot="${CSS.escape(key)}"]`);
    for (const key of Object.keys(pendOt)) {
      const [u, k] = key.split('|'), b = q(`${key}.b`).value.trim(), d = q(`${key}.d`).value.trim();
      let x = null;
      if (b !== '') {
        const bruto = Number(b) * 1e6, desc = d === '' ? Number(q(`${key}.d`).placeholder) / 100 : Number(d) / 100;
        if (!isFinite(bruto) || bruto < 0) return accion(() => Promise.reject(new Error('El bruto va en millones de pesos, positivo')));
        if (!isFinite(desc) || desc < 0 || desc > 0.95) return accion(() => Promise.reject(new Error('El descuento va de 0% a 95%')));
        x = { bruto, desc };
      }
      if (k) ((out[u] ||= { componentes: {} }).componentes[k] = x); else out[u] = x;
    }
    guardar(v, { ingresosOtros: out }, 'Otros ingresos guardados y versión recalculada', ctx);
  };
  $('#topes').onsubmit = e => {
    e.preventDefault(); const f = new FormData(e.target), t = {};
    for (const k of ['pres', 'virt', 'baq']) { const x = Number(f.get(k)); if (!Number.isInteger(x) || x < 5 || x > 200) return accion(() => Promise.reject(new Error('Los topes van de 5 a 200 estudiantes'))); t[k] = x; }
    guardar(v, { params: Object.fromEntries(ESCS.map(x => [x, { tope: t }])) }, 'Topes guardados y versión recalculada', ctx);
  };
  const pend = {};
  let tablaCambio = false;
  c.addEventListener('input', e => {
    const mp = e.target.dataset.mp;
    if (mp) {
      const [u, i, j] = mp.split('.'); TP[u][i].metas[j] = Number(e.target.value); tablaCambio = true; $('#guardar-metas').disabled = false;
      const col = [0, 1, 2, 3, 4].map(k => TP[u].reduce((a, q) => a + (q.metas[k] || 0), 0));
      c.querySelector(`[data-mpt="${u}.${i}"]`).textContent = nf0.format(TP[u][i].metas.reduce((a, b) => a + (b || 0), 0));
      col.forEach((x, k) => { c.querySelector(`[data-mps="${u}.${k}"]`).textContent = nf0.format(x); });
      c.querySelector(`[data-mps="${u}.t"]`).textContent = nf0.format(col.reduce((a, b) => a + b, 0));
      return;
    }
    const k = e.target.dataset.meta; if (!k) return; pend[k] = Number(e.target.value); $('#guardar-metas').disabled = false;
  });
  $('#guardar-metas').onclick = () => {
    const out = {};
    for (const [k, x] of Object.entries(pend)) {
      if (!isFinite(x) || x < 0) return accion(() => Promise.reject(new Error('Las metas deben ser cantidades positivas')));
      if (k === 'ure') { out.ure = x * 1e6; continue; }
      const [u, j] = k.split('.');
      out[u] ??= [...(metas[u] || FIXED.metas[u].meta)];
      out[u][Number(j)] = Math.round(x);
    }
    if (tablaCambio && Object.values(TP).some(L => L.some(q => q.metas.some(x => !Number.isInteger(x) || x < 0)))) return accion(() => Promise.reject(new Error('Las metas por programa deben ser cantidades enteras positivas')));
    const pre = Object.fromEntries(['Sabaneta', 'Barranquilla'].filter(u => TP[u]).map(u => [u, TP[u]])), pos = Object.fromEntries(POSGRADO.filter(g => TP[g]).map(g => [g, TP[g]]));
    guardar(v, { metas: out, ...(tablaCambio ? { metasPrograma: pre, ...(Object.keys(pos).length ? { metasPosgrado: pos } : {}) } : {}) }, 'Metas guardadas y versión recalculada', ctx);
  };
}

/* Ingresos que Planeación académica no calcula: se cargan aquí (valor del escenario Moderado); vacío = cálculo. */
const NOMBRE_OTROS = { 0: 'Pregrado Sabaneta: Escuela, investigación y derechos pecuniarios', 1: 'Especializaciones Sabaneta: derechos pecuniarios y otros', 2: 'Maestrías Sabaneta: derechos pecuniarios e inscripciones', 3: 'Plus', 4: 'Extensión', 5: 'URE (meta de ventas)', 6: 'Barranquilla: posgrado, derechos pecuniarios y otros' };
const UNIDADES_OTROS = [0, 1, 2, 3, 4, 6]; /* URE no: su dueño es la meta de ventas */
function tarjetaOtros(v, modelo, H, ed) {
  const r = modelo.run(modelo.params.Moderado), O = v.supuestos?.ingresosOtros || {};
  const m1 = x => +(x / 1e6).toFixed(1), pc = x => +(x * 100).toFixed(1);
  const inputs = (key, nombre, bCalc, dCalc, carg) => ed
    ? `<td><input class="inp-num" type="number" min="0" step="0.1" inputmode="decimal" data-ot="${key}.b" placeholder="${m1(bCalc)}" value="${carg ? m1(carg.bruto) : ''}" aria-label="Bruto ${esc(nombre)} en millones"></td>
       <td><input class="inp-num" type="number" min="0" max="95" step="0.1" inputmode="decimal" data-ot="${key}.d" placeholder="${pc(dCalc)}" value="${carg ? +(carg.desc * 100).toFixed(2) : ''}" aria-label="Descuento ${esc(nombre)} en %"></td>`
    : `<td>${carg ? Mn(carg.bruto) : '—'}</td><td>${carg ? P(carg.desc) : '—'}</td>`;
  let tb = 0, tn = 0, t26 = 0;
  const filas = UNIDADES_OTROS.filter(i => r.units[i].parte < 1).map(i => {
    const u = r.units[i], s = 1 - u.parte, o = O[i], net = u.IBot - u.DSot;
    tb += u.IBot; tn += net; t26 += H.IB[i] * s;
    const fuente = u.otrosCargados ? '✓ Cargado' : 'Cálculo';
    if (u.compOtros) {
      /* por componente: cada uno con su cálculo y su valor definitivo */
      const C = o?.componentes || {};
      const sub = `<tr class="sub"><td class="izq">${esc(NOMBRE_OTROS[i])}</td><td>${Mn(H.IB[i] * s)}</td><td></td><td></td><td>${Mn(u.IBot)}</td><td>${P(u.IBot ? u.DSot / u.IBot : null)}</td><td>${Mn(net)}</td><td class="izq">${u.compOtros.some(c => c.cargado) ? '✓ Por componente' : 'Cálculo'}</td></tr>`;
      return sub + u.compOtros.map(c => `<tr class="det"><td class="izq"><span class="sangria">↳ ${esc(c.k)}</span></td><td>${Mn(c.b26)}</td><td>${Mn(c.ibCalc)}</td><td>${P(c.dCalc)}</td>${inputs(`${i}|${c.k}`, c.k, c.ibCalc, c.dCalc, C[c.k])}<td>${Mn(c.ib - c.ds)}</td><td class="izq">${c.cargado ? '✓ Cargado' : 'Cálculo'}</td></tr>`).join('');
    }
    const calcB = u.IBmodelo * s, calcD = u.descOtros ?? u.descModelo;
    return `<tr><td class="izq">${esc(NOMBRE_OTROS[i])}</td><td>${Mn(H.IB[i] * s)}</td><td>${Mn(calcB)}</td><td>${P(calcD)}</td>${inputs(String(i), NOMBRE_OTROS[i], calcB, calcD, o && o.bruto != null ? o : null)}<td>${Mn(net)}</td><td class="izq">${fuente}</td></tr>`;
  }).join('');
  return `<div class="tarjeta"><h2>Otros ingresos (lo que Planeación académica no calcula)</h2>
    <p class="nota">La matrícula de pregrado, especializaciones y maestrías la calcula Planeación académica y se ajusta en sus propios supuestos (metas por programa, valor de matrícula y tasas). Lo demás se ajusta aquí, componente por componente cuando la unidad los tiene (Barranquilla: Escuela, Plus, técnicos laborales, derechos pecuniarios…). URE no está aquí porque se presupuesta con su meta de ventas (arriba). En blanco, cada línea sale del bruto 2026E × (1 + incremento de matrícula) × volumen, con su descuento de 2026E (columnas «Cálculo»), salvo Escuela e investigación de Pregrado Sabaneta y Escuela de Barranquilla, que quedan en su valor de 2026E; si se carga un valor, ese es el bruto y el descuento del escenario Moderado, y Pesimista, Optimista y la sensibilidad lo mueven con el precio, el volumen y los puntos de descuento del escenario. De 2028 a 2031 cada unidad crece con su proyección. Borrar el bruto vuelve al cálculo. Millones de pesos.</p>
    <div class="tabla-cont"><table><thead><tr><th class="izq">Línea</th><th>Bruto 2026E</th><th>Cálculo: bruto Moderado</th><th>Cálculo: descuento</th><th>Cargado: bruto Moderado</th><th>Cargado: descuento %</th><th>Neto Moderado</th><th class="izq">Fuente</th></tr></thead><tbody>${filas}
      <tr class="total"><td class="izq">Total</td><td>${Mn(t26)}</td><td></td><td></td><td>${Mn(tb)}</td><td></td><td>${Mn(tn)}</td><td></td></tr></tbody></table></div>
    ${ed ? '<div class="acciones"><button class="btn" type="button" id="guardar-otros" disabled>Guardar otros ingresos</button></div>' : ''}</div>`;
}

/* Desglose del ingreso de cada unidad: matrícula (Planeación académica) y otros ingresos (cargados o calculados). */
function tarjetaDesglose(r, n, escenario, datos, IA) {
  const F = motor.FIXED;
  const linea = (t, fuente, b, d, cl = 'det') => `<tr class="${cl}"><td class="izq">${t}</td><td class="izq">${fuente}</td><td>${Mn(b)}</td><td>${P(b ? d / b : null)}</td><td>${Mn(d)}</td><td>${Mn(b - d)}</td></tr>`;
  const filas = r.units.map((u, i) => {
    const s = u.parte ?? F.parteAcademica[i];
    const pa = s > 0 ? linea(nombrePA(i, IA?.unidades?.[i]) || 'Matrícula', u.academica ? 'Planeación académica' : 'Cálculo (sin Planeación académica)', u.IBpa, u.DSpa) : '';
    const comp = s < 1 && i !== 5 && u.compOtros && u.compOtros.length > 1 ? u.compOtros : null;
    const nomOt = i === 6 && IA?.unidades?.[6]?.maestrias ? 'Barranquilla: Escuela, Plus, técnicos, derechos pecuniarios y otros' : NOMBRE_OTROS[i];
    const ot = s < 1 ? linea(nomOt || 'Otros', i === 5 ? 'Meta de ventas en Supuestos' : u.otrosCargados ? '✓ Supuestos (cargado)' : 'Cálculo: 2026E × incremento × volumen', u.IBot, u.DSot)
      + (comp ? comp.map(c => linea(`<span class="sangria">↳ ${esc(c.k)}</span>`, c.cargado ? '✓ Supuestos (cargado)' : `Cálculo: 2026E por cuenta (bruto 2026E ${Mn(c.b26)})`, c.ib, c.ds, 'det n2')).join('') : '') : '';
    return `<tr class="sub"><td class="izq" colspan="2">${esc(n[i])}</td><td>${Mn(u.IB)}</td><td>${P(u.IB ? u.DS / u.IB : null)}</td><td>${Mn(u.DS)}</td><td>${Mn(u.NET)}</td></tr>${pa}${ot}`;
  }).join('');
  return `<div class="tarjeta"><h2>Desglose del ingreso · ${esc(escenario)}</h2>
    <p class="nota">Cada unidad en dos partes: la matrícula que calcula Planeación académica y lo que no calcula (derechos pecuniarios, Plus, extensión, URE, posgrado de Barranquilla), que se carga en Supuestos › Ingresos o, si no se carga, se calcula. Los renglones ↳ abren esos otros ingresos en sus componentes según las cuentas contables de 2026E (Barranquilla: Escuela, Plus, técnicos laborales, derechos pecuniarios…); cada componente se ajusta en Supuestos › Ingresos. Las especializaciones y maestrías de Barranquilla salen de Planeación académica, por cohortes; las maestrías, con el descuento real de 2026. Millones de pesos.</p>
    <div class="tabla-cont"><table><thead><tr><th class="izq">Línea</th><th class="izq">Fuente</th><th>Bruto</th><th>% desc.</th><th>Descuentos</th><th>Neto</th></tr></thead><tbody>${filas}
      <tr class="total"><td class="izq" colspan="2">Total CEIPA</td><td>${Mn(r.tot.IB)}</td><td>${P(r.tot.DS / r.tot.IB)}</td><td>${Mn(r.tot.DS)}</td><td>${Mn(r.tot.NET)}</td></tr></tbody></table></div></div>`;
}

/* =========================================================
   AJUSTES POR RUBRO (Supuestos): valor definitivo o variación % sobre la regla, por línea y unidad, con nota.
   ========================================================= */
const FAM_AJ = { N: 'nómina (plan por persona)', C: 'cátedra (2026E × IPC × volumen y programación)', V: '2026E × IPC × volumen', VN: '2026E × IPC × nuevos', VI: 'proporcional al ingreso neto de la unidad', F: '2026E × IPC', X: '2026E × IPC', FX: 'USD × TRM' };
const bloque = b => String(b).toLowerCase().replace(/_/g, ' ').replace(/^./, x => x.toUpperCase());
export async function vAjustesRubro(c, v, ctx) {
  const { modelo, datos } = await modeloDe(v);
  const ed = editable(v), A = v.supuestos?.ajustesRubro || {}, n = v.base.names, L = datos.L;
  const regla = motor.crearModelo(datos, { ...(v.supuestos || {}), ajustesRubro: undefined }).escenario('Moderado').pyg;
  const g = modelo.escenario('Moderado').pyg;
  let u0 = 0; try { u0 = Number(localStorage.getItem('finantia.ajUnidad')) || 0; } catch {}
  const ui = n[u0] ? u0 : 0;
  const dTot = g.tot.EBITDA - regla.tot.EBITDA;
  const marca = a => (a.modo === 'valor' ? `✎ Valor definitivo ${Mn(a.valor)}` : `✎ Variación ${a.valor >= 0 ? '▲ +' : '▼ '}${P(a.valor)}`);
  const dif = d => `<td class="${cls(-d)}">${Math.round(d / 1e6) ? (d >= 0 ? '▲ +' : '▼ ') + Mn(Math.abs(d)) : '—'}</td>`;
  /* resumen: todos los ajustes cargados, de todas las unidades */
  const cargados = Object.entries(A).map(([k, a]) => {
    const [li, i] = k.split('.').map(Number), r0 = regla.units[i].ln[li], r1 = g.units[i].ln[li];
    return `<tr><td class="izq">${esc(datos.LN[li])}</td><td class="izq">${esc(n[i])}</td><td>${Mn(r0)}</td><td class="izq">${marca(a)}</td><td>${Mn(r1)}</td>${dif(r1 - r0)}<td class="izq">${esc(a.nota)}</td>${ed ? `<td><button class="btn" type="button" data-quitar="${k}">Quitar</button></td>` : ''}</tr>`;
  }).join('');
  /* tabla de la unidad: cada costo y gasto con su ejecutado 2026E, su presupuesto por regla y la casilla para ajustarlo */
  const lineas = L.map((l, li) => [l, li]).filter(([l, li]) => FAM_AJ[l[1]] && l[1] !== 'N' && (l[3][ui] || regla.units[ui].ln[li] || A[`${li}.${ui}`]))
    .sort((x, y) => x[0][0].localeCompare(y[0][0]) || datos.LN[x[1]].localeCompare(datos.LN[y[1]]));
  let blq = null, t = { e: 0, r: 0, a: 0 }, sb = null;
  const sub = () => (sb ? `<tr class="sub"><td class="izq" colspan="2">Subtotal ${esc(bloque(blq))}</td><td>${Mn(sb.e)}</td><td>${Mn(sb.r)}</td>${ed ? '<td></td><td></td>' : '<td></td>'}<td>${Mn(sb.a)}</td>${dif(sb.a - sb.r)}${ed ? '<td></td>' : ''}</tr>` : '');
  let filas = '';
  for (const [l, li] of lineas) {
    if (l[0] !== blq) { filas += sub(); blq = l[0]; sb = { e: 0, r: 0, a: 0 }; filas += `<tr class="sub"><td class="izq" colspan="${ed ? 9 : 7}"><b>${esc(bloque(blq))}</b></td></tr>`; }
    const k = `${li}.${ui}`, a = A[k], e26 = l[3][ui], r0 = regla.units[ui].ln[li], r1 = g.units[ui].ln[li];
    sb.e += e26; sb.r += r0; sb.a += r1; t.e += e26; t.r += r0; t.a += r1;
    const celdas = ed
      ? `<td><select data-ajm="${k}" aria-label="Tipo de ajuste ${esc(datos.LN[li])}"><option value="">Regla</option><option value="valor" ${a?.modo === 'valor' ? 'selected' : ''}>Valor definitivo (M)</option><option value="pct" ${a?.modo === 'pct' ? 'selected' : ''}>Variación %</option></select></td>
         <td><input class="inp-num" type="number" step="0.1" inputmode="decimal" data-ajv="${k}" value="${a ? (a.modo === 'valor' ? +(a.valor / 1e6).toFixed(1) : +(a.valor * 100).toFixed(2)) : ''}" placeholder="${+(r0 / 1e6).toFixed(1)}" aria-label="Valor del ajuste ${esc(datos.LN[li])}"></td>`
      : `<td class="izq" colspan="1">${a ? marca(a) : 'Regla'}</td>`;
    filas += `<tr class="${a ? 'det ajustado' : 'det'}"><td class="izq">${a ? '✎ ' : ''}${esc(datos.LN[li])}</td><td class="izq"><small class="nota">${esc(FAM_AJ[l[1]])}</small></td><td>${Mn(e26)}</td><td>${Mn(r0)}</td>${celdas}<td>${Mn(r1)}</td>${dif(r1 - r0)}
      ${ed ? `<td><input type="text" data-ajn="${k}" maxlength="500" value="${esc(a?.nota || '')}" placeholder="Por qué (obligatoria)" aria-label="Nota ${esc(datos.LN[li])}"></td>` : ''}</tr>`;
  }
  filas += sub();
  c.innerHTML = `<div class="tarjeta"><h2>Ajustes por rubro</h2>
    <p class="nota">Cada costo y gasto sale de una regla según su tipo (fijos: 2026E × IPC; variables: con el volumen; Isolution y Extensión: con su ingreso; CINTANA: USD × TRM). En la tabla de cada unidad se ve el ejecutado 2026E, lo presupuestado por la regla y la casilla para ajustarlo: <b>valor definitivo</b> en millones (por ejemplo, un contrato negociado; es el mismo en los tres escenarios) o <b>variación %</b> sobre la regla (por ejemplo, una renegociación; se aplica en cada escenario). Elegir «Regla» quita el ajuste. La nota es obligatoria y todo queda en la bitácora. En el estado de resultados la línea se marca con ✎. La nómina no está aquí: se calcula en Presupuesto › Nómina por cargo. Millones de pesos, escenario Moderado.</p>
    <div class="formfila"><label class="campo">Unidad <select id="aj-unidad">${n.map((x, i) => `<option value="${i}" ${i === ui ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      ${ed ? '<button class="btn primario" type="button" id="aj-guardar" disabled>Guardar ajustes</button>' : ''}</div>
    <div class="tabla-cont"><table><thead><tr><th class="izq">Rubro</th><th class="izq">Regla</th><th>Ejecutado 2026E</th><th>Presupuesto ${v.ejercicio} (regla)</th>${ed ? '<th>Ajuste</th><th>Valor</th>' : '<th class="izq">Ajuste</th>'}<th>Con el ajuste</th><th>Diferencia</th>${ed ? '<th class="izq">Nota</th>' : ''}</tr></thead><tbody>${filas}
      <tr class="total"><td class="izq" colspan="2">Total ${esc(n[ui])}</td><td>${Mn(t.e)}</td><td>${Mn(t.r)}</td>${ed ? '<td></td><td></td>' : '<td></td>'}<td>${Mn(t.a)}</td>${dif(t.a - t.r)}${ed ? '<td></td>' : ''}</tr></tbody></table></div></div>
    <div class="tarjeta"><h2>Ajustes cargados en todas las unidades</h2>
    ${cargados ? `<div class="tabla-cont"><table><thead><tr><th class="izq">Rubro</th><th class="izq">Unidad</th><th>Regla</th><th class="izq">Ajuste</th><th>Con el ajuste</th><th>Diferencia</th><th class="izq">Nota</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>${cargados}
      <tr class="total"><td class="izq" colspan="5">Efecto en el EBITDA (Moderado)</td><td class="${cls(dTot)}">${dTot >= 0 ? '▲ +' : '▼ '}${Mn(Math.abs(dTot))}</td><td colspan="${ed ? 2 : 1}"></td></tr></tbody></table></div>`
      : '<p class="nota">Esta versión no tiene ajustes: todas las líneas siguen su regla.</p>'}</div>`;
  $('#aj-unidad').onchange = e => { try { localStorage.setItem('finantia.ajUnidad', e.target.value); } catch {} vAjustesRubro(c, v, ctx); };
  if (!ed) return;
  const pend = new Set();
  c.querySelectorAll('[data-ajm],[data-ajv],[data-ajn]').forEach(x => (x.oninput = x.onchange = () => { pend.add(x.dataset.ajm || x.dataset.ajv || x.dataset.ajn); $('#aj-guardar').disabled = false; }));
  $('#aj-guardar').onclick = () => {
    const out = {}, q = (a, k) => c.querySelector(`[${a}="${k}"]`);
    for (const k of pend) {
      const modo = q('data-ajm', k).value, txt = q('data-ajv', k).value.trim(), nota = q('data-ajn', k).value.trim(), nom = datos.LN[Number(k.split('.')[0])];
      if (!modo) { if (A[k]) out[k] = null; continue; }
      const x = Number(txt);
      if (txt === '' || !isFinite(x)) return accion(() => Promise.reject(new Error(`${nom}: escriba el valor del ajuste`)));
      if (modo === 'valor' && x < 0) return accion(() => Promise.reject(new Error(`${nom}: el valor definitivo va en millones, positivo`)));
      if (nota.length < 3) return accion(() => Promise.reject(new Error(`${nom}: escriba la nota (por qué se ajusta)`)));
      out[k] = { modo, valor: modo === 'valor' ? x * 1e6 : x / 100, nota };
    }
    if (!Object.keys(out).length) return;
    guardar(v, { ajustesRubro: out }, 'Ajustes guardados y versión recalculada', ctx);
  };
  c.querySelectorAll('[data-quitar]').forEach(b => (b.onclick = () => guardar(v, { ajustesRubro: { [b.dataset.quitar]: null } }, 'Ajuste quitado: la línea vuelve a su regla', ctx)));
}

/* =========================================================
   INGRESOS
   ========================================================= */
export async function vIngresos(c, v, escenario, ctx) {
  const { modelo, H, cuadra, datos } = await modeloDe(v);
  const { FIXED, effNew, maeIB, sum } = motor;
  const p = modelo.params[escenario], r = modelo.run(p), n = v.base.names;
  const ed = editable(v);
  const ib26 = sum(H.IB), ds26 = sum(H.DS);

  const puente = ESCS.map(e => {
    const q = modelo.params[e], x = modelo.run(q).tot;
    return { e, precio: ib26 * q.price, volumen: x.IB - ib26 * (1 + q.price), IB: x.IB, DS: x.DS, NET: x.NET, OI: x.OI };
  });
  const metas = modelo.metas;
  const dN = Object.fromEntries(ESCS.map(e => [e, effNew(modelo.params[e], metas)]));
  const mae = maeIB(p, metas);
  const IA = v.supuestos?.ingresoAcademico, conPA = !!IA;
  // Volumen de cada unidad: el mismo del motor. En las unidades de Planeación académica es el implícito sobre el neto
  // (u.vol); en las demás, el bruto sobre 2026E × (1 + matrícula). El total pondera por el bruto 2026E.
  const volPuente = (u, i) => u.academica || !H.IB[i] ? u.vol : u.IB / H.IB[i] / (1 + p.price);
  const volTot = ib26 ? r.units.reduce((a, u, i) => a + H.IB[i] * volPuente(u, i), 0) / ib26 : 0;

  c.innerHTML = `${avisoCuadre(cuadra)}
    ${tarjetaAcademica(v, IA, r, n, escenario, ed)}
    ${tarjetaDesglose(r, n, escenario, datos, IA)}
    <div class="tarjeta"><h2>Puente del ingreso por unidad · ${escenario}</h2>
      <p class="nota">${conPA ? 'La matrícula de pregrado (Sabaneta y Barranquilla), especializaciones y maestrías de Sabaneta es la que calcula Planeación académica con la programación académica (marcadas PA; el volumen es el implícito, medido sobre el ingreso neto como en el cálculo de costos). Lo que Planeación académica no calcula (derechos pecuniarios, Plus, extensión, URE, posgrado de Barranquilla) es lo cargado en Supuestos › Ingresos o, si no se cargó, el bruto 2026E × (1 + incremento de matrícula) × volumen.' : `Ingreso bruto ${v.ejercicio} = ingreso bruto 2026E × (1 + incremento de matrícula) × factor de volumen. Esta versión no tiene el ingreso de Planeación académica.`} Millones de pesos.</p>
      <div class="tabla-cont"><table><thead><tr><th>Unidad</th><th>Bruto 2026E</th><th>Matrícula</th><th>Volumen</th><th>Bruto ${v.ejercicio}</th><th>Descuento</th><th>Descuentos</th><th>Neto ${v.ejercicio}</th><th>Var. neto</th></tr></thead><tbody>
      ${r.units.map((u, i) => { const n26 = H.IB[i] - H.DS[i]; return `<tr><td>${esc(n[i])}</td><td>${Mn(H.IB[i])}</td><td>${P(p.price)}</td><td>${nf1.format(volPuente(u, i) * 100)}%${u.academica ? ' <span class="nota" title="Volumen implícito de Planeación académica, medido sobre el ingreso neto (el mismo que usa el cálculo de costos)">PA</span>' : ''}</td><td>${Mn(u.IB)}</td><td>${P(u.desc)}</td><td>${Mn(u.DS)}</td><td>${Mn(u.NET)}</td><td class="${cls(u.NET - n26)}">${P(n26 ? u.NET / n26 - 1 : null)}</td></tr>`; }).join('')}
      <tr class="total"><td>Total</td><td>${Mn(ib26)}</td><td></td><td>${nf1.format(volTot * 100)}%</td><td>${Mn(r.tot.IB)}</td><td>${P(r.tot.DS / r.tot.IB)}</td><td>${Mn(r.tot.DS)}</td><td>${Mn(r.tot.NET)}</td><td>${P(r.tot.NET / (ib26 - ds26) - 1)}</td></tr>
      </tbody></table></div></div>

    ${conPA ? '' : '<div class="tarjeta" id="ing-intake"></div>'}

    <div class="tarjeta"><h2>De dónde sale el ingreso en cada escenario</h2>
      <p class="nota">Total CEIPA, millones de pesos. Efecto precio = bruto 2026E × incremento de matrícula; efecto volumen = el resto del cambio en el bruto.</p>
      <div class="tabla-cont"><table><thead><tr><th>Concepto</th><th>2026E</th>${puente.map(x => `<th>${x.e}</th>`).join('')}</tr></thead><tbody>
        <tr><td>Ingreso bruto 2026E</td><td>${Mn(ib26)}</td>${puente.map(() => `<td>${Mn(ib26)}</td>`).join('')}</tr>
        <tr class="det"><td>+ Efecto precio</td><td></td>${puente.map(x => `<td>${Mn(x.precio)}</td>`).join('')}</tr>
        <tr class="det"><td>+ Efecto volumen</td><td></td>${puente.map(x => `<td class="${cls(x.volumen)}">${Mn(x.volumen)}</td>`).join('')}</tr>
        <tr class="sub"><td>Ingreso bruto</td><td>${Mn(ib26)}</td>${puente.map(x => `<td>${Mn(x.IB)}</td>`).join('')}</tr>
        <tr class="det"><td>− Descuentos y becas</td><td>${Mn(ds26)}</td>${puente.map(x => `<td>${Mn(x.DS)}</td>`).join('')}</tr>
        <tr class="sub"><td>Ingreso neto</td><td>${Mn(ib26 - ds26)}</td>${puente.map(x => `<td>${Mn(x.NET)}</td>`).join('')}</tr>
        <tr class="det"><td>+ Otros ingresos (con ESIC${IA && IA.oiFx ? '; sin la diferencia en cambio de 2026E, que no se repite' : ''})</td><td>${Mn(sum(H.OI))}</td>${puente.map(x => `<td>${Mn(x.OI)}</td>`).join('')}</tr>
        <tr class="total"><td>Ingreso total</td><td>${Mn(ib26 - ds26 + sum(H.OI))}</td>${puente.map(x => `<td>${Mn(x.NET + x.OI)}</td>`).join('')}</tr>
      </tbody></table></div></div>

    ${tarjetaMetas(v, metas, dN, false, await tablaMetasDe(v, metas))}

    ${conPA ? '' : `<div class="rejilla">
    <div class="tarjeta"><h2>Maestrías por cohortes · ${escenario}</h2>
      <p class="nota">El ingreso de maestrías no se escala con la meta: la cohorte nueva paga el primer pago, la cohorte anterior los pagos II y III con la deserción del escenario, más los ingresos diferidos.</p>
      <div class="tabla-cont"><table><tbody>
        <tr><td>Cohorte ${v.ejercicio} (pago I)</td><td>${M(mae.coh27)}</td></tr>
        <tr><td>Cohorte ${v.ejercicio - 1} (pagos II y III)</td><td>${M(mae.c26)}</td></tr>
        <tr><td>Cohortes anteriores</td><td>${M(mae.c25)}</td></tr>
        <tr><td>Ingresos diferidos (amortización)</td><td>${M(mae.amort)}</td></tr>
        <tr class="total"><td>Ingreso bruto Maestrías</td><td>${M(mae.tot)}</td></tr>
      </tbody></table></div></div>
    <div class="tarjeta"><h2>Barranquilla · ${escenario}</h2>
      <p class="nota">El volumen de estudiantes solo mueve el ${P(FIXED.volShare[6])} del ingreso que viene de pregrado; el resto se mantiene. El descuento incluye el ajuste por mezcla de programas (+${P(FIXED.dMix[6])}).</p>
      <div class="tabla-cont"><table><tbody>
        <tr><td>Bruto 2026E</td><td>${M(H.IB[6])}</td></tr>
        <tr><td>Factor de volumen</td><td>${nf1.format(r.units[6].vol * 100)}%</td></tr>
        <tr><td>Variación de nuevos</td><td>${P(dN[escenario][6])}</td></tr>
        <tr><td>Descuento</td><td>${P(r.units[6].desc)}</td></tr>
        <tr><td>Bruto ${v.ejercicio}</td><td>${M(r.units[6].IB)}</td></tr>
        <tr class="total"><td>Neto ${v.ejercicio}</td><td>${M(r.units[6].NET)}</td></tr>
      </tbody></table></div></div>
    </div>`}`;

  if (!conPA) vIntakes($('#ing-intake'), motor.ingresosPorIntake(p, H, metas), { escenario, anio: v.ejercicio, precio: p.price });
  c.querySelectorAll('[data-pa]').forEach(b => (b.onclick = async () => {
    const conectar = b.dataset.pa === '1';
    try { await accion(() => api('POST', `/api/presupuesto/versiones/${v.id}/ingreso-academico`, { conectar }), conectar ? 'Ingreso de Planeación académica llevado a la versión' : 'La versión volvió al cálculo anterior del ingreso'); ctx.recargar(); } catch { /* aviso ya mostrado */ }
  }));

}

/* Ingreso de Planeación académica en la versión: es el ingreso del presupuesto (los borradores se ponen al día solos). */
const NOMBRE_PA = { 0: 'Matrícula de pregrado', 1: 'Especializaciones (Sabaneta)', 2: 'Maestrías y MBA (Sabaneta)', 6: 'Matrícula de pregrado (Barranquilla)' };
const nombrePA = (i, f) => (i === 6 && f?.maestrias ? 'Matrícula de pregrado, especializaciones y maestrías (Barranquilla)' : i === 6 && f?.especializaciones ? 'Matrícula de pregrado y especializaciones (Barranquilla)' : NOMBRE_PA[i]);
function tarjetaAcademica(v, IA, r, n, escenario, ed) {
  if (!IA) return `<div class="tarjeta aviso-pa"><h2>⚠ Ingreso de Planeación académica: no está en esta versión</h2>
    <p class="nota">El ingreso del presupuesto es el que calcula Planeación académica. ${ed ? 'Esta versión todavía no lo tiene (por ejemplo, porque Planeación académica no tenía base cargada del año cuando se creó).' : `Esta versión está ${esc(String(v.estado).toLowerCase().replace('_', ' '))} y se calculó antes de adoptarlo; conserva su ingreso.`} Para la diferencia con el ingreso del equipo financiero vea Evaluación del equipo.</p>
    ${ed ? '<div class="acciones"><button class="btn primario" type="button" data-pa="1">Tomar el ingreso de Planeación académica</button></div>' : ''}</div>`;
  const F = motor.FIXED, f = IA.fuente || {};
  const filas = Object.entries(IA.unidades).map(([i, a]) => {
    const u = r.units[i], restoNet = u.IBot - u.DSot;
    return `<tr><td>${esc(n[i])}</td><td class="izq">${nombrePA(Number(i), a)}</td><td>${Mn(a.bruto - a.desc)}</td><td>${Mn(u.NET - restoNet)}</td><td>${Mn(restoNet)}</td><td>${Mn(u.NET)}</td></tr>`;
  }).join('');
  const aldia = ed ? 'Mientras la versión esté en borrador se pone al día sola cuando cambian las metas, el incremento de matrícula, el IPC, los topes o la base y los supuestos de Planeación académica.' : 'La versión ya no es borrador: conserva el ingreso con el que se envió.';
  return `<div class="tarjeta"><h2>Ingreso de Planeación académica · ${escenario}</h2>
    <p class="nota">El ingreso de estas líneas es el que calcula Planeación académica (estudiantes por programa y periodo, precio y descuento facturados 2026 sin ESIC, notas crédito), escenario Moderado (tomado el ${esc(fecha(f.tomadoEn))}). ${aldia} Pesimista, Optimista y la sensibilidad lo mueven con el precio, el volumen y los puntos de descuento del escenario. La comparación con el ingreso del equipo financiero está en Evaluación del equipo. Maestrías y MBA aún no están verificadas con la facturación de posgrado 2026. Millones de pesos, neto.</p>
    <div class="tabla-cont"><table><thead><tr><th>Unidad</th><th class="izq">Línea</th><th>Planeación académica (Moderado)</th><th>En este escenario</th><th>Resto de la unidad (derechos, Plus, técnicos, otros)</th><th>Neto de la unidad</th></tr></thead><tbody>${filas}</tbody></table></div></div>`;
}

/* Ingreso por intake, con drill down a modalidad: estudiantes, precio por periodo, bruto, descuento y neto. */
const precioM = x => (x == null || !isFinite(x) ? '—' : '$' + (x / 1e6).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' M');
const est0 = x => (x == null ? '—' : nf0.format(x));
let unidadIntake = 0;
function vIntakes(c, datos, { escenario, anio, precio }) {
  const u = datos.find(x => x.unidad === unidadIntake) || datos[0]; unidadIntake = u.unidad;
  const abiertas = new Set();
  const celdas = f => `<td>${est0(f.estudiantes)}</td><td>${f.periodos ?? '—'}</td><td>${precioM(f.precio)}</td><td>${Mn(f.bruto)}</td><td>${P(f.descPct)}</td><td>${Mn(f.desc)}</td><td>${Mn(f.neto)}</td>`;
  const pintar = () => {
    const nota = u.tipo === 'cohortes'
      ? `Maestrías se presupuesta por cohortes: la cohorte nueva paga el primer pago (${precioM(u.filas[0].precio)}) y la anterior los pagos II y III, con la deserción del escenario; más los ingresos recibidos antes y reconocidos en ${anio}.`
      : `Estudiantes = meta de nuevos × cumplimiento del escenario (${P(u.cump)}). Cada intake paga en ${anio} los periodos que le quedan del año. Precio por periodo = ingreso implícito por estudiante-periodo 2026 × (1 + ${P(precio)}).${u.modalidades ? ' Clic en un intake para abrirlo por modalidad: la mezcla de estudiantes, el precio relativo y el descuento salen de la facturación 2026 por modalidad (el descuento, con la tendencia de los programas nuevos).' : ' Especializaciones no se abre por modalidad: la facturación de posgrado 2026 está incompleta.'}`;
    c.innerHTML = `<h2>Ingresos por intake · ${esc(escenario)}</h2>
      <nav class="pestanas" aria-label="Unidades">${datos.map(x => `<a href="#" data-u="${x.unidad}" ${x.unidad === u.unidad ? 'aria-current="page"' : ''}>${esc(x.nombre)}</a>`).join('')}</nav>
      <p class="nota">${nota} Millones de pesos; cuadra con el presupuesto de la unidad.</p>
      ${u.tipo === 'intakes' ? `<div class="kpis"><div class="kpi"><small>Nuevos ${anio}</small><b>${est0(u.nuevos)}</b><small>${est0(u.nuevosReal)} en ${anio - 1}</small></div>
        <div class="kpi"><small>Variación de nuevos (ponderada)</small><b class="${cls(u.dNuevos)}">${P(u.dNuevos)}</b><small>antiguos ${P(u.dAntiguos)}</small></div>
        <div class="kpi"><small>Precio por periodo de un nuevo</small><b>${precioM(u.precioNuevo)}</b><small>${precioM(u.precioNuevo26)} en ${anio - 1}</small></div>
        <div class="kpi"><small>Ingreso neto ${anio}</small><b>${M(u.neto)}</b><small>descuento ${P(u.descPct)}</small></div></div>` : ''}
      <div class="tabla-cont"><table><thead><tr><th>Concepto</th><th>Estudiantes</th><th>Periodos que paga</th><th>Precio por periodo</th><th>Ingreso bruto</th><th>% desc.</th><th>Descuentos</th><th>Ingreso neto</th></tr></thead><tbody>
      ${u.filas.map((f, k) => {
        const abre = f.modalidades && abiertas.has(k);
        return `<tr ${f.modalidades ? `class="clic" data-f="${k}" title="Abrir por modalidad"` : ''}><td>${f.modalidades ? (abre ? '▾ ' : '▸ ') : ''}${esc(f.concepto)}${f.antiguos && f.estudiantes != null ? ' <small class="nota">(promedio por periodo)</small>' : ''}</td>${celdas(f)}</tr>
        ${abre ? f.modalidades.map(x => `<tr class="det"><td>${esc(x.modalidad)}</td>${celdas({ ...x, periodos: f.periodos })}</tr>`).join('') : ''}`;
      }).join('')}
      <tr class="total"><td>Total ${esc(u.nombre)}</td><td></td><td></td><td></td><td>${Mn(u.bruto)}</td><td>${P(u.descPct)}</td><td>${Mn(u.desc)}</td><td>${Mn(u.neto)}</td></tr>
      </tbody></table></div>
      ${u.tipo === 'intakes' ? `<p class="nota">El precio de los antiguos sale distinto al de los nuevos porque el modelo supone que el ${P(motor.FIXED.shareNew[u.unidad])} del ingreso viene de nuevos, mientras en la facturación 2026 los nuevos pesan ${u.unidad === 1 ? 'una proporción que no se conoce' : 'una proporción algo mayor de los estudiante-periodos'}. Es un supuesto a validar con Registro (Supuestos 2.1).</p>` : ''}`;
    c.querySelectorAll('[data-u]').forEach(a => a.onclick = ev => { ev.preventDefault(); unidadIntake = Number(a.dataset.u); vIntakes(c, datos, { escenario, anio, precio }); });
    c.querySelectorAll('tr[data-f]').forEach(tr => tr.onclick = () => { const k = Number(tr.dataset.f); abiertas.has(k) ? abiertas.delete(k) : abiertas.add(k); pintar(); });
  };
  pintar();
}

/* Composición del costo de prestación por periodo: planta (nómina), cátedra y otros costos; 2026E, 2027 y proyección. */
let unidadCps = -1;
function vCpsPeriodo(c, { datos, g26, x, n, escenario }) {
  const r = motor.cpsPorPeriodo(datos, g26, x, unidadCps < 0 ? null : unidadCps);
  const A = r.anios, T = r.total;
  const pct = (v, k) => (T[k] ? v / T[k] : null);
  const GR = [['planta', 'Profesores de planta (nómina)'], ['catedra', 'Cátedra (otras vinculaciones)'], ['otros', 'Otros costos de prestación']];
  const fila = (nombre, v, clase = '') => `<tr${clase ? ` class="${clase}"` : ''}><td>${nombre}</td>${v.map(y => `<td>${Mn(y)}</td>`).join('')}</tr>`;
  const tabs = [[-1, 'Total CEIPA'], ...n.map((t, i) => [i, t])];
  c.innerHTML = `<h2>Cómo se reparte el costo de prestación · ${esc(escenario)}</h2>
    <nav class="pestanas" aria-label="Unidades">${tabs.map(([i, t]) => `<a href="#" data-cu="${i}" ${i === unidadCps ? 'aria-current="page"' : ''}>${esc(t)}</a>`).join('')}</nav>
    <p class="nota">${A.length > 2 ? `Cada periodo es un año: 2026E, el presupuesto ${A[1]} y la proyección 2028–2031, en la que cada línea crece como su familia de costo (la nómina con IPC y salario mínimo, la cátedra con IPC y crecimiento de estudiantes).` : `Por unidad se muestran 2026E y el presupuesto ${A[1]}; la proyección 2028–2031 del modelo es institucional (pestaña Total CEIPA).`} Millones de pesos.</p>
    <div class="tabla-cont"><table><thead><tr><th>Participación en el costo de prestación</th>${A.map(a => `<th>${a}</th>`).join('')}</tr></thead><tbody>
    ${GR.map(([g, t]) => `<tr><td>${t}</td>${r.grupos[g].map((y, k) => `<td>${P(pct(y, k))}</td>`).join('')}</tr>`).join('')}
    <tr class="total"><td>Costo de prestación como % del ingreso neto</td>${T.map((y, k) => `<td>${P(r.neto[k] ? y / r.neto[k] : null)}</td>`).join('')}</tr>
    </tbody></table></div>
    <h3>Detalle por línea</h3>
    <div class="tabla-cont"><table><thead><tr><th>Concepto</th>${A.map(a => `<th>${a}</th>`).join('')}</tr></thead><tbody>
    ${GR.map(([g, t]) => {
      const fs = r.filas.filter(f => f.grupo === g); if (!fs.length) return '';
      return fila(t, r.grupos[g], 'sub') + (g === 'catedra'
        ? (r.mentores.some(y => y) ? fila('de la cual, mentores de Vértice', r.mentores, 'det') : '')
        : fs.map(f => fila(esc(f.nombre), f.valores, 'det')).join(''));
    }).join('')}
    ${fila('Total costo de prestación', T, 'total')}
    </tbody></table></div>
    ${unidadCps < 0 ? '' : tablaPeriodoAcad(motor.cpsPorPeriodoAcademico(datos, x, unidadCps), fila, GR)}`;
  c.querySelectorAll('[data-cu]').forEach(a => a.onclick = ev => { ev.preventDefault(); unidadCps = Number(a.dataset.cu); vCpsPeriodo(c, { datos, g26, x, n, escenario }); });
}

/* Costo de prestación 2027 de la unidad por periodo académico (solo Pregrado y Barranquilla tienen programación por periodo). */
function tablaPeriodoAcad(r, fila, GR) {
  if (!r) return `<h3>Por periodo académico 2027</h3><p class="nota">Esta unidad no tiene programación de grupos por periodo académico. Solo Pregrado y Barranquilla la tienen (archivo de grupos 2027).</p>`;
  const A = r.periodos, T = r.total, tot = v => v.reduce((a, b) => a + b, 0);
  const filaT = (n, v, cl) => fila(n, [...v, tot(v)], cl);
  return `<h3>Por periodo académico 2027</h3>
    <p class="nota">La cátedra se reparte con los grupos programados en cada periodo (archivo de grupos 2027), según el costo por grupo de cada jornada. La nómina de planta y los demás costos se pagan todo el año y se reparten por igual entre los cinco periodos, como si duraran lo mismo. Millones de pesos.</p>
    <div class="tabla-cont"><table><thead><tr><th>Concepto</th>${A.map(a => `<th>${a}</th>`).join('')}<th>Total 2027</th></tr></thead><tbody>
    <tr class="det"><td>Grupos programados</td>${r.gruposPeriodo.map(g => `<td>${nf0.format(g)}</td>`).join('')}<td>${nf0.format(tot(r.gruposPeriodo))}</td></tr>
    ${GR.map(([g, t]) => {
      const fs = r.filas.filter(f => f.grupo === g); if (!fs.length) return '';
      return filaT(t, r.grupos[g], 'sub') + (g === 'catedra'
        ? (r.mentores.some(y => y) ? filaT('de la cual, mentores de Vértice', r.mentores, 'det') : '')
        : fs.map(f => filaT(esc(f.nombre), f.valores, 'det')).join(''));
    }).join('')}
    ${filaT('Total costo de prestación', T, 'total')}
    <tr><td>Cátedra como % del costo del periodo</td>${r.grupos.catedra.map((y, k) => `<td>${P(T[k] ? y / T[k] : null)}</td>`).join('')}<td>${P(tot(T) ? tot(r.grupos.catedra) / tot(T) : null)}</td></tr>
    </tbody></table></div>`;
}

/* =========================================================
   COSTO DE PRESTACIÓN
   ========================================================= */
const SEG = { pres_c: 'Presencial · comunes', pres_e: 'Presencial · específicos', virt_c: 'Virtual · comunes', virt_e: 'Virtual · específicos', baq_c: 'Barranquilla · comunes', baq_e: 'Barranquilla · específicos' };

/* Cátedra programada y mentores: de Planeación académica (si la versión la tiene) frente a la regla anterior. */
function tarjetaCatedraPA(modelo, p, n, escenario, v) {
  const r = modelo.run(p), r0 = modelo.run(p, { catedraPA: null });
  if (!r.units[0].catedraPA && !r.units[6].catedraPA) return `<div class="tarjeta aviso-pa"><h2>⚠ Cátedra: esta versión no tiene la de Planeación académica</h2>
    <p class="nota">La cátedra programada sale de la programación de grupos 2027 del equipo × (1 + IPC) × volumen × tamaño de grupo. ${editable(v) ? 'Se toma de Planeación académica cuando la versión se pone al día con ella.' : 'La versión ya no es borrador y conserva su cálculo.'}</p></div>`;
  const filas = [0, 6].map(i => { const a = r.units[i], b = r0.units[i], d = a.Cprog - b.Cprog;
    return `<tr><td>${esc(n[i])}</td><td>${Mn(a.Cprog - a.Cment)}</td><td>${Mn(a.Cment)}</td><td>${Mn(a.Cprog)}</td><td>${Mn(b.Cprog)}</td><td class="${cls(-d)}">${d >= 0 ? '▲ +' : '▼ '}${Mn(Math.abs(d))}</td><td class="izq">${a.catedraPA ? 'Planeación académica' : 'Regla'}</td></tr>`; }).join('');
  return `<div class="tarjeta"><h2>Cátedra programada de Planeación académica · ${esc(escenario)}</h2>
    <p class="nota">La cátedra de los grupos programados y los mentores de Vértice son los que calcula Planeación académica con su programación, sus reglas, los topes y la asignación de la planta docente (modelo ${p.vert ? 'Vértice' : 'tradicional'}, precios ${v.ejercicio}). Pesimista, Optimista, la sensibilidad y las palancas de optimización la mueven en la misma proporción que la regla anterior. La cátedra no programada (posgrado y demás) y la planta siguen igual. Millones de pesos.</p>
    <div class="tabla-cont"><table><thead><tr><th>Sede</th><th>Cátedra</th><th>Mentores</th><th>Total</th><th>Regla anterior (programación del equipo)</th><th>Diferencia</th><th class="izq">Fuente</th></tr></thead><tbody>${filas}</tbody></table></div></div>`;
}

export async function vCosto(c, v, escenario, ctx) {
  const { modelo, datos, cuadra } = await modeloDe(v);
  const { optimizarProgramacion, TOPE, OPT0 } = motor;
  const p = modelo.params[escenario], R = v.resultados[escenario], n = v.base.names;
  const ed = editable(v);
  const U = R.eerrUnidades, B = v.base.eerr2026Unidades;
  const r0 = modelo.run({ ...p, vert: 0 }), r1 = modelo.run({ ...p, vert: 1 });
  const o = optimizarProgramacion(modelo.run, p);
  const tope = TOPE(p);
  /* Tiempo completo adicional: profesores del plan de nómina y ahorro en la cátedra de cada sede */
  const REGLA = { gruposTC: 8, gruposTCVdia: 5, nucleosTCVnoche: 5 };
  const gTC = p.gruposTC || 0, gVd = p.gruposTCVdia || 0, gVn = p.nucleosTCVnoche || 0, rx = modelo.run(p), rR = modelo.run({ ...p, ...REGLA });
  const difRegla = gTC !== REGLA.gruposTC || (p.vert && (gVd !== REGLA.gruposTCVdia || gVn !== REGLA.nucleosTCVnoche));
  const cpu = x => '$' + nf1.format(x * (1 + p.ipc) / 1e6) + ' M';
  const TCS = [[0, !!p.vert], [6, false]].map(([i, vt]) => ({ n: n[i], tc: modelo.tcExtra[i] || 0, vt,
    regla: vt ? `Vértice: ${gVd} grupos del día (${cpu(motor.costoGrupoDia())} c/u) y ${gVn} núcleos de la noche en lugar de mentores (${cpu(motor.mentorPorNucleoNoche())} c/u)`
      : `Modelo normal: ${gTC} grupos al año (${cpu(motor.costoGrupoCatedra(i === 6 ? 'baq' : 'sab', i === 6 ? 1 : 0))} c/u)`,
    ahorro: rx.units[i].ahorroTC, ahorroR: rR.units[i].ahorroTC }));
  const aplicada = Object.values(p.grp || {}).some(x => x);
  /* Palancas por separado: cada una se aplica o se quita sola; el impacto es el de esa palanca con las demás como están. */
  const COM = ['pres_c', 'virt_c', 'baq_c'], ESP = ['pres_e', 'virt_e', 'baq_e'];
  const g = p.grp || {}, estado = { vert: !!p.vert, com: COM.some(k => g[k]), esp: ESP.some(k => g[k]) };
  const params = st => ({ vert: st.vert ? 1 : 0, grp: Object.fromEntries([...COM.map(k => [k, st.com ? o.grp[k] : 0]), ...ESP.map(k => [k, st.esp ? o.grp[k] : 0])]) });
  const calc = st => { const r = modelo.run({ ...p, ...params(st) }); return { cat: r.units[0].C + r.units[6].C, RN: r.tot.RN }; };
  const ninguna = calc({ vert: false, com: false, esp: false }), hoy = calc(estado);
  const PALANCAS = [['vert', '1. Vértice', 'Comunes de Sabaneta con profesores de planta y núcleos fusionados con mentores'],
    ['com', '2. Comunes al tope', `Cursos comunes con el tope por grupo (${tope.pres} / ${tope.virt} / ${tope.baq})`],
    ['esp', '3. Específicos al mínimo', `Cursos específicos con al menos ${OPT0.pres_e} / ${OPT0.virt_e} / ${OPT0.baq_e} estudiantes (por validar con la Vicerrectoría Académica)`]];
  const filasPalanca = PALANCAS.map(([k, t, d]) => {
    const sola = calc({ vert: false, com: false, esp: false, [k]: true }), con = calc({ ...estado, [k]: true }), sin = calc({ ...estado, [k]: false });
    return { k, t, d, activa: estado[k], sola: ninguna.cat - sola.cat, catMarg: sin.cat - con.cat, rnMarg: con.RN - sin.RN };
  });

  c.innerHTML = `${avisoCuadre(cuadra)}
    <div class="tarjeta"><h2>Costo de prestación por unidad · ${escenario}</h2>
      <p class="nota">Rubro 4.1 del estado de resultados: docencia de planta (nómina) y cátedra y demás costos de prestación. Millones de pesos. Un valor negativo en «cátedra y otros» viene de los repartos del informe 2026 entre unidades.</p>
      <div class="tabla-cont"><table><thead><tr><th>Unidad</th><th>2026E</th><th>${v.ejercicio}</th><th>Nómina</th><th>Cátedra y otros</th><th>% del neto</th><th>Var.</th></tr></thead><tbody>
      ${U.map((u, i) => `<tr><td>${esc(n[i])}</td><td>${Mn(B[i].PRESTACION)}</td><td>${Mn(u.PRESTACION)}</td><td>${Mn(u.n_PRESTACION)}</td><td>${Mn(u.PRESTACION - u.n_PRESTACION)}</td><td>${P(u.NET ? u.PRESTACION / u.NET : null)}</td><td>${P(B[i].PRESTACION ? u.PRESTACION / B[i].PRESTACION - 1 : null)}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td>${Mn(v.base.eerr2026.PRESTACION)}</td><td>${Mn(R.eerr.PRESTACION)}</td><td>${Mn(R.eerr.n_PRESTACION)}</td><td>${Mn(R.eerr.PRESTACION - R.eerr.n_PRESTACION)}</td><td>${P(R.eerr.PRESTACION / R.eerr.NET)}</td><td>${P(R.eerr.PRESTACION / v.base.eerr2026.PRESTACION - 1)}</td></tr>
      </tbody></table></div></div>

    ${tarjetaCatedraPA(modelo, p, n, escenario, v)}

    <div class="tarjeta" id="cps-periodo"></div>

    <div class="tarjeta"><h2>Profesores de tiempo completo adicionales · ${escenario}</h2>
      ${rx.units[0].catedraPA || rx.units[6].catedraPA ? '<p class="nota">⚠ La cátedra programada es la de Planeación académica, cuya asignación ya reparte los grupos entre la planta docente: por eso aquí no se descuenta un ahorro adicional en las sedes con esa cátedra.</p>' : ''}
      <p class="nota">Cada profesor de tiempo completo que se suma en Nómina asume cursos que hoy se pagan por cátedra (o, en Vértice, a mentores). Regla de la Rectoría: en el modelo normal, 8 grupos al año; en Vértice, un grupo del día y el liderazgo de un núcleo de la noche en cada periodo académico (5 y 5 al año). Los valores aplican a los tres escenarios. Millones de pesos de ${v.ejercicio}.</p>
      <div class="tabla-cont"><table><thead><tr><th>Sede</th><th>Tiempo completo adicionales</th><th>Qué asume cada uno</th><th>Ahorro</th>${difRegla ? '<th>Con la regla de la Rectoría</th>' : ''}</tr></thead><tbody>
      ${TCS.map(t => `<tr><td>${t.n}</td><td>${nf1.format(t.tc)}</td><td class="izq">${t.regla}</td><td class="${cls(t.ahorro)}">${M(t.ahorro)}</td>${difRegla ? `<td>${M(t.ahorroR)}</td>` : ''}</tr>`).join('')}
      <tr class="total"><td>Total</td><td>${nf1.format(TCS.reduce((a, t) => a + t.tc, 0))}</td><td></td><td class="${cls(TCS.reduce((a, t) => a + t.ahorro, 0))}">${M(TCS.reduce((a, t) => a + t.ahorro, 0))}</td>${difRegla ? `<td>${M(TCS.reduce((a, t) => a + t.ahorroR, 0))}</td>` : ''}</tr>
      </tbody></table></div>
      <form class="formfila" id="grupos-tc">
        <span class="campo">Modelo normal: grupos al año <b>${gTC}</b></span>
        <span class="campo">Vértice: grupos del día al año <b>${gVd}</b></span>
        <span class="campo">Vértice: núcleos de la noche al año <b>${gVn}</b></span>
        <span class="nota">Se cambian en el módulo <a href="#/supuestos/costo">Supuestos</a>.</span></form>
      <p class="nota">Solo Pregrado y Barranquilla tienen costo de cátedra por grupo (programación 2027); en las demás unidades el tiempo completo adicional no cambia la cátedra. Pregrado usa la regla de Vértice cuando el escenario tiene Vértice activo; Barranquilla, la del modelo normal. El ahorro no pasa de la cátedra programada ni del pago de mentores. Supuesto: el pago de mentores de un núcleo de la noche se reparte por estudiantes entre los núcleos comunes de Sabaneta.</p></div>

    <div class="rejilla">
    <div class="tarjeta"><h2>Pregrado Sabaneta: tradicional frente a Vértice</h2>
      <p class="nota">Tradicional: cada grupo con su profesor. Vértice: comunes con profesores de planta y núcleos fusionados con mentores. ${p.vert ? 'El escenario usa Vértice.' : 'El escenario usa el sistema tradicional.'}</p>
      <div class="tabla-cont"><table><tbody>
        <tr><td>Costo de prestación con sistema tradicional</td><td>${M(r0.units[0].C)}</td></tr>
        <tr><td>Costo de prestación con Vértice</td><td>${M(r1.units[0].C)}</td></tr>
        <tr class="det"><td>de los cuales, mentores</td><td>${M(r1.tot.mentors)}</td></tr>
        <tr class="total"><td>Ahorro de Vértice</td><td class="${cls(r0.units[0].C - r1.units[0].C)}">${M(r0.units[0].C - r1.units[0].C)}</td></tr>
      </tbody></table></div></div>

    <div class="tarjeta"><h2>Tope de estudiantes por grupo</h2>
      <p class="nota">Máximo por grupo en cada sede; aplica a los tres escenarios.</p>
      <form class="formfila" id="topes">
        ${[['pres', 'Presencial'], ['virt', 'Virtual'], ['baq', 'Barranquilla']].map(([k, t]) => `<span class="campo">${t} <b>${tope[k]}</b></span>`).join('')}
        <span class="nota">Se cambian en el módulo <a href="#/supuestos/costo">Supuestos</a>.</span>
      </form></div>
    </div>

    <div class="tarjeta"><div class="cabeza"><h2>Programación académica optimizada · ${escenario}</h2>
      <div class="acciones">${ed ? (aplicada ? '<button class="btn" id="quitar-opt" type="button">Volver a la programación actual</button>' : '<button class="btn primario" id="aplicar-opt" type="button">Aplicar las tres palancas</button>') : ''}</div></div>
      <p class="nota">Tres palancas sobre la cátedra de Sabaneta y Barranquilla: (1) Vértice, (2) cursos comunes al tope por grupo, (3) cursos específicos al tamaño mínimo (${OPT0.pres_e} / ${OPT0.virt_e} / ${OPT0.baq_e}, por validar con la Vicerrectoría Académica). Los profesores de planta dictan los mismos grupos; cambia cuántos van a cátedra.${aplicada ? ' <b>Este escenario ya tiene la programación optimizada.</b>' : ''}</p>
      <div class="kpis">
        <div class="kpi"><small>Cátedra actual</small><b>${M(o.catedra[0])}</b></div>
        <div class="kpi"><small>Con las tres palancas</small><b>${M(o.catedra[3])}</b></div>
        <div class="kpi"><small>Ahorro total</small><b class="pos">${M(o.ahorro.total)}</b><small>Vértice ${M(o.ahorro.vertice)} · comunes ${M(o.ahorro.comunes)} · específicos ${M(o.ahorro.especificos)}</small></div>
      </div>
      <h3>Cada palanca por separado</h3>
      <p class="nota">«Sola» es el ahorro de cátedra si se aplicara únicamente esa palanca, sin ninguna otra. «Con las demás como están» es lo que la palanca suma hoy al escenario: ahorro de cátedra y efecto sobre el resultado neto. Las palancas se traslapan (por ejemplo, Vértice cambia los grupos comunes de Sabaneta), por eso las cifras «solas» no se suman.</p>
      <div class="tabla-cont"><table id="t-palancas"><thead><tr><th>Palanca</th><th>Estado</th><th>Ahorro de cátedra sola</th><th>Ahorro de cátedra con las demás como están</th><th>Efecto en el resultado neto</th>${ed ? '<th></th>' : ''}</tr></thead><tbody>
      ${filasPalanca.map(x => `<tr><td class="izq"><b>${x.t}</b><br><span class="nota">${esc(x.d)}</span></td><td>${x.activa ? '<span class="estado APROBADA">Aplicada</span>' : '<span class="estado BORRADOR">Sin aplicar</span>'}</td>
        <td class="${cls(x.sola)}">${M(x.sola)}</td><td class="${cls(x.catMarg)}">${M(x.catMarg)}</td><td class="${cls(x.rnMarg)}">${M(x.rnMarg)}</td>
        ${ed ? `<td><button type="button" class="btn ${x.activa ? '' : 'primario'}" data-palanca="${x.k}">${x.activa ? 'Quitar' : 'Aplicar'}</button></td>` : ''}</tr>`).join('')}
      <tr class="total"><td>Programación de hoy en el escenario</td><td></td><td></td><td>${M(ninguna.cat - hoy.cat)}</td><td class="${cls(hoy.RN - ninguna.RN)}">${M(hoy.RN - ninguna.RN)}</td>${ed ? '<td></td>' : ''}</tr>
      </tbody></table></div>
      <p class="nota">La fila final compara la programación de hoy con la de ninguna palanca. Cátedra de hoy: ${M(hoy.cat)}.</p>
      <h3>Tamaño de grupo con las tres palancas</h3>
      <div class="tabla-cont"><table><thead><tr><th>Sede y tipo de curso</th><th>Estudiantes</th><th>Grupos hoy</th><th>Tamaño hoy</th><th>Tamaño optimizado</th><th>Grupos optimizados</th></tr></thead><tbody>
      ${o.segmentos.map(s => `<tr><td>${SEG[s.k]}</td><td>${nf0.format(s.estudiantes)}</td><td>${nf0.format(s.gruposHoy)}</td><td>${nf0.format(s.tamanoHoy)}</td><td>${nf0.format(s.tamanoOpt)}</td><td>${nf0.format(s.gruposOpt)}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td>${nf0.format(o.segmentos.reduce((a, s) => a + s.estudiantes, 0))}</td><td>${nf0.format(o.segmentos.reduce((a, s) => a + s.gruposHoy, 0))}</td><td></td><td></td><td>${nf0.format(o.segmentos.reduce((a, s) => a + s.gruposOpt, 0))}</td></tr>
      </tbody></table></div></div>`;

  vCpsPeriodo($('#cps-periodo'), { datos, g26: modelo.pyg2026(), x: modelo.escenario(escenario), n, escenario });

  if (!ed) return;
  c.querySelectorAll('[data-palanca]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.palanca, st = { ...estado, [k]: !estado[k] }, t = PALANCAS.find(x => x[0] === k)[1];
    guardar(v, { params: { [escenario]: params(st) } }, `${t}: ${st[k] ? 'aplicada' : 'quitada'} en el escenario ${escenario}`, ctx);
  }));
  $('#aplicar-opt')?.addEventListener('click', () => guardar(v, { params: { [escenario]: { vert: 1, grp: o.grp } } }, `Programación optimizada aplicada al escenario ${escenario}`, ctx));
  $('#quitar-opt')?.addEventListener('click', () => guardar(v, { params: { [escenario]: { grp: Object.fromEntries(Object.keys(SEG).map(k => [k, 0])) } } }, 'Se volvió a la programación actual', ctx));
}

/* =========================================================
   SENSIBILIDAD
   ========================================================= */
export async function vSensibilidad(c, v, escenario) {
  const { modelo, H, cuadra } = await modeloDe(v);
  const { tornado, equilibrio, tablaVolumenDescuento, tablaVolumenSMMLV, EJES } = motor;
  const p = modelo.params[escenario], base = modelo.run(p), RN0 = base.tot.RN;
  const t = tornado(modelo.run, p, H, modelo.esic);
  const max = Math.max(...t.map(x => x.w), 1);
  const t1 = tablaVolumenDescuento(modelo.run, p), t2 = tablaVolumenSMMLV(modelo.run, p), sm = EJES.sm(p);
  const tabla = (filas, cols, datos, fc, cc) => `<div class="tabla-cont"><table><thead><tr><th>Volumen \\ ${cc}</th>${cols.map(x => `<th>${fc(x)}</th>`).join('')}</tr></thead><tbody>
    ${filas.map((a, i) => `<tr><td>${a > 0 ? '+' : ''}${P(a)}</td>${datos[i].map((x, j) => `<td class="${cls(x)} ${a === 0 && (cols[j] === 0 || Math.abs(cols[j] - p.sm) < 1e-9) ? 'marca' : ''}">${Mn(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;

  c.innerHTML = `${avisoCuadre(cuadra)}
    <div class="tarjeta"><h2>Qué mueve más el resultado · ${escenario}</h2>
      <p class="nota">Cambio en el resultado neto ${v.ejercicio} (base ${M(RN0)}) al mover cada supuesto por sí solo. Ordenado de mayor a menor efecto. A la izquierda, el choque desfavorable; a la derecha, el favorable.</p>
      <div class="tornado">${t.map(x => {
        const wa = Math.abs(x.a) / max * 50, wb = Math.abs(x.b) / max * 50;
        return `<div class="fila-t"><span class="et">${esc(x.l)}<small>${esc(x.r)}</small></span>
          <span class="pista"><span class="llenado ${x.a < 0 ? 'neg' : ''}" data-w="${wa.toFixed(2)}" data-l="${(x.a < 0 ? 50 - wa : 50).toFixed(2)}"></span><span class="llenado ${x.b < 0 ? 'neg' : ''}" data-w="${wb.toFixed(2)}" data-l="${(x.b < 0 ? 50 - wb : 50).toFixed(2)}"></span><span class="cero"></span></span>
          <span class="vals">${M(x.a)} / ${M(x.b)}</span></div>`;
      }).join('')}</div></div>

    <div class="tarjeta"><h2>Punto de equilibrio y metas inversas</h2>
      <p class="nota">Cuánto tendría que moverse cada palanca, sola y con todo lo demás igual, para que el resultado neto llegue al objetivo.</p>
      <form class="formfila" id="objetivo"><label class="campo">Objetivo de resultado neto (millones)<input class="inp-num" type="number" step="50" name="tgt" value="0"></label>
        <button class="btn" type="button" data-pct="0">Equilibrio ($0)</button><button class="btn" type="button" data-pct="0.03">3% del ingreso neto</button><button class="btn" type="button" data-pct="0.05">5% del ingreso neto</button>
        <button class="btn primario" type="submit">Calcular</button></form>
      <div id="equilibrio"></div></div>

    <div class="rejilla">
      <div class="tarjeta"><h3>Volumen de estudiantes × descuento</h3><p class="nota">Resultado neto (millones) con choques sobre el escenario ${escenario}. Resaltado, sin choque.</p>${tabla(EJES.dVol, EJES.dDesc, t1, x => (x > 0 ? '+' : '') + nf1.format(x * 100) + ' pp', 'descuento')}</div>
      <div class="tarjeta"><h3>Volumen de estudiantes × incremento del SMMLV</h3><p class="nota">Resultado neto (millones). El SMMLV mueve la nómina de quienes ganan hasta 2 salarios mínimos.${t2.every(f => f.every(x => Math.abs(x - f[0]) < 1)) ? ' Con el plan de nómina por persona (base vigente), el SMMLV no cambia la nómina y la tabla no varía entre columnas.' : ''}</p>${tabla(EJES.dVol, sm, t2, x => P(x), 'SMMLV')}</div>
    </div>`;
  anchos(c);

  const pintar = tgt => {
    const q = equilibrio(modelo.run, p, H, tgt);
    const fila = (t_, actual, obj, f, mejor) => {
      const holg = obj == null ? null : mejor(obj, actual);
      return `<tr><td>${t_}</td><td>${f(actual)}</td><td>${obj == null ? 'Fuera de rango' : f(obj)}</td><td class="izq ${holg == null ? '' : holg ? 'pos' : 'neg'}">${obj == null ? 'Esa palanca sola no alcanza el objetivo' : holg ? 'Holgura: se cumple aun empeorando hasta ese valor' : 'Debe moverse hasta ese valor'}</td></tr>`;
    };
    $('#equilibrio').innerHTML = `<p class="nota">Objetivo: ${M(tgt)} · resultado actual ${M(RN0)}.</p><div class="tabla-cont"><table><thead><tr><th>Palanca</th><th>Actual</th><th>Valor para el objetivo</th><th class="izq">Lectura</th></tr></thead><tbody>
      ${fila('Cumplimiento de la meta de nuevos', q.cumplimiento.actual, q.cumplimiento.objetivo, P, (o, a) => o <= a)}
      ${fila('Descuento promedio', q.descuento.actual, q.descuento.objetivo, P, (o, a) => o >= a)}
      ${fila('Nómina total', q.nomina.actual, q.nomina.objetivo, M, (o, a) => o >= a)}
      ${fila('Incremento de matrícula', q.matricula.actual, q.matricula.objetivo, P, (o, a) => o <= a)}
      ${fila('Deserción de antiguos (promedio)', q.desercion.actual, q.desercion.objetivo, P, (o, a) => o >= a)}
    </tbody></table></div>`;
  };
  const f = $('#objetivo');
  f.onsubmit = e => { e.preventDefault(); pintar(Number(f.tgt.value) * 1e6 || 0); };
  f.querySelectorAll('[data-pct]').forEach(b => b.onclick = () => { const x = Math.round(base.tot.NET * Number(b.dataset.pct) / 1e6); f.tgt.value = x; pintar(x * 1e6); });
  pintar(0);
}

/* =========================================================
   ARCHIVOS DEL EJERCICIO
   ========================================================= */
const tamano = b => b < 1024 ? `${b} B` : b < 1048576 ? `${nf0.format(b / 1024)} KB` : `${nf1.format(b / 1048576)} MB`;

export async function vArchivos(c, anio) {
  const mod = modulo('PRESUPUESTO');
  const lista = await api('GET', `/api/presupuesto/ejercicios/${anio}/archivos`);
  c.innerHTML = `<div class="tarjeta"><h2>Archivos del presupuesto ${anio}</h2>
    <p class="nota">Soportes para elaborar el presupuesto: matrículas, programación académica, contratos, cotizaciones. Los ve todo el equipo del módulo y no se cifran: la nómina por persona o por cargo no va aquí, sino en la pestaña Nómina por cargo de una versión. Un archivo retirado deja de verse pero queda en la bitácora.</p>
    ${lista.length ? `<div class="tabla-cont"><table><thead><tr><th>Archivo</th><th class="izq">Descripción</th><th>Tamaño</th><th class="izq">Subido por</th><th></th></tr></thead><tbody>
      ${lista.map(a => `<tr><td>${esc(a.nombre)}</td><td class="izq nota">${esc(a.descripcion || '')}</td><td>${tamano(a.tamano)}</td><td class="izq">${esc(a.subido_por)}<div class="nota">${fecha(a.subido_en)}</div></td>
        <td><button class="btn" type="button" data-bajar="${a.id}" data-nombre="${esc(a.nombre)}">Descargar</button>${mod.editar ? ` <button class="btn peligro" type="button" data-retirar="${a.id}">Retirar</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="nota">Todavía no hay archivos.</p>'}
    ${mod.editar ? `<h3>Subir un archivo</h3><form class="formfila" id="subir">
      <label class="campo">Archivo (máximo 15 MB)<input type="file" name="f" required accept=".xlsx,.xls,.csv,.pdf,.docx,.pptx,.txt,.json,.png,.jpg,.jpeg,.zip"></label>
      <label class="campo">Descripción<input name="d" maxlength="500" placeholder="Ej.: matriculados 2026-2 por programa"></label>
      <button class="btn primario" type="submit">Subir</button></form>` : ''}</div>`;
  c.onclick = async e => {
    const b = e.target.closest('[data-bajar], [data-retirar]'); if (!b) return;
    if (b.dataset.bajar) {
      try {
        const blob = await accion(() => api('GET', `/api/presupuesto/archivos/${b.dataset.bajar}`, undefined, { binario: true }));
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = b.dataset.nombre; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch { /* aviso ya mostrado */ }
      return;
    }
    if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = '¿Retirar? Confirmar'; return; }
    try { await accion(() => api('DELETE', `/api/presupuesto/archivos/${b.dataset.retirar}`), 'Archivo retirado'); vArchivos(c, anio); } catch { /* */ }
  };
  $('#subir')?.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, archivo = f.f.files[0]; if (!archivo) return;
    if (archivo.size > 15 * 1024 * 1024) return accion(() => Promise.reject(new Error('El archivo supera 15 MB'))).catch(() => {});
    const cab = { 'X-Nombre': encodeURIComponent(archivo.name) };
    if (f.d.value.trim()) cab['X-Descripcion'] = encodeURIComponent(f.d.value.trim());
    try { await accion(() => api('POST', `/api/presupuesto/ejercicios/${anio}/archivos`, archivo, { cab }), 'Archivo subido'); vArchivos(c, anio); } catch { /* */ }
  });
}
