/*
 * Finantia 2.0 · módulo de Planeación académica (aparte: no afecta el Presupuesto).
 *
 * Proyecta la programación de pregrado por periodo, jornada y núcleo desde la base académica de Registro
 * (sin datos personales), asigna los tiempos completos con el modelo tradicional y con Vértice, y calcula
 * el ingreso de matrículas. Las entradas (base, planta docente, supuestos y parámetros) se recargan aquí.
 */
import { $, M, Mn, P, accion, api, app, esc, fecha, modulo, nf0, nf1 } from './comun.js';
import { libroXlsx } from './xlsx.js';
import { vCalculo } from './academica_calculo.js';
import { fijarChat } from './chat.js';

const JOR = ['PD', 'PN', 'HN', 'HV', 'V', 'BD', 'BN'];
const JOR_N = { PD: 'Presencial diurna', PN: 'Presencial nocturna', HN: 'Híbrida nocturna', HV: 'Híbrida virtual', V: 'Virtual', BD: 'Barranquilla diurna', BN: 'Barranquilla nocturna' };
const VISTAS = [['resumen', 'Resumen'], ['programacion', 'Programación'], ['ingreso', 'Ingreso'], ['estudiantes', 'Estudiantes'], ['tc', 'Tiempos completos'], ['calculo', 'Cómo se calcula']];
const est = { vista: 'resumen', periodo: null, jornada: '' };
const n0 = v => (v == null || !isFinite(v) ? '—' : nf0.format(Math.round(v)));
const descargar = (nombre, blob) => {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = nombre; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const tabla = (cab, filas, pie = '') => `<div class="tabla-cont"><table><thead><tr>${cab.map((c, i) => `<th class="${i ? '' : 'izq'}">${c}</th>`).join('')}</tr></thead><tbody>${filas.join('')}${pie}</tbody></table></div>`;
const fila = (celdas, clase = '') => `<tr class="${clase}">${celdas.map((c, i) => `<td class="${i ? '' : 'izq'}">${c}</td>`).join('')}</tr>`;

export async function pantallaAcademica() {
  const d = await api('GET', '/api/academica');
  const mod = modulo('ACADEMICA'), r = d.resultado;
  app.innerHTML = `
    <div class="cabeza"><div><div class="miga">Planeación académica</div><h1>Programación, tiempos completos e ingreso de pregrado${r ? ' ' + r.anioObjetivo : ''}</h1>
      <p class="nota">El ingreso de pregrado y posgrado de Sabaneta y el pregrado de Barranquilla es el ingreso del presupuesto: las versiones en borrador lo toman solas; los supuestos de este módulo se editan en <a href="#/supuestos/calendario">Supuestos</a>. ${d.base ? `Base académica al periodo ${esc(d.base.periodoActual)} (${n0(d.base.resumen?.estudiantes)} estudiantes de pregrado con núcleos pendientes${d.base.resumen?.esic ? `; ${n0(d.base.resumen.esic)} de ESIC quedan por fuera: no abren grupos, no generan cátedra ni ingreso` : ''}).` : ''}</p></div></div>
    ${`<nav class="pestanas" aria-label="Vistas">${VISTAS.map(([k, t]) => `<a href="#/academica" data-vista="${k}" ${k === est.vista ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`}
    <section id="ac-cuerpo"></section>`;
  app.querySelectorAll('[data-vista]').forEach(a => a.onclick = e => { e.preventDefault(); est.vista = a.dataset.vista; pantallaAcademica(); });
  const c = $('#ac-cuerpo');
  if (!VISTAS.some(([k]) => k === est.vista)) est.vista = 'resumen';
  fijarChat({ modulo: 'ACADEMICA', anio: r?.anioObjetivo || d.delPresupuesto?.anio || new Date().getFullYear() + 1, pagina: VISTAS.find(([k]) => k === est.vista)?.[1] });
  if (!r) {
    c.innerHTML = `<div class="tarjeta"><h2>Falta cargar la base académica</h2>
      <p>Esta vista se llena cuando se carga la base de estudiantes. En el módulo <a href="#/supuestos/base">Supuestos › Base académica</a>, en «Cargar una base nueva»:</p>
      <ol class="pasos"><li>Historial de estudiantes activos (Excel de Registro).</li><li>Planes de estudio (Excel).</li><li>Listado de matrícula con sede y jornada (el Excel de pregrado; se toma la hoja del listado).</li><li>Pulse «Cargar». Tarda unos segundos.</li></ol>
      <p class="nota">Para la asignación de tiempos completos cargue también la planta docente (o la nómina por cargo del presupuesto) en la misma pestaña.</p></div>`;
    return;
  }
  if (est.vista === 'programacion') return vProgramacion(c, r);
  if (est.vista === 'tc') return vTC(c, r, d);
  if (est.vista === 'ingreso') return vIngreso(c, r);
  if (est.vista === 'estudiantes') return vEstudiantes(c, r);
  if (est.vista === 'calculo') return vCalculo(c, r, d);
  return vResumen(c, r);
}

/* ------------------------------------------------------------------ resumen */
function vResumen(c, r) {
  const A = r.anioObjetivo, delAnio = r.porPeriodo.filter(p => p.periodo.startsWith(A + '-'));
  const mat = delAnio.reduce((s, p) => s + p.matriculados, 0) / (delAnio.length || 1);
  const res = m => r.asignacion.resumen.filter(x => x.modelo === m).reduce((s, x) => s + x.costoDocencia, 0);
  const neto = Object.values(r.ingreso.porUnidad).reduce((s, u) => s + u.neto, 0);
  const porJ = {};
  for (const g of r.programacion) if (g.periodo.startsWith(A + '-')) { const o = (porJ[g.jornada] ||= { est: 0, grupos: 0 }); o.est += g.estudiantes; o.grupos += g.grupos; }
  c.innerHTML = `
    <div class="kpis">
      <div class="kpi"><small>Matriculados por periodo ${A} (promedio)</small><b>${n0(mat)}</b></div>
      <div class="kpi"><small>Grupos ${A}</small><b>${n0(Object.values(porJ).reduce((a, o) => a + o.grupos, 0))}</b><small>entre ${n0(r.rango.min)} y ${n0(r.rango.max)} en ${r.replicas} réplicas</small></div>
      <div class="kpi"><small>Ingreso neto de matrículas ${A}</small><b>${M(neto)}</b><small>solo núcleos de pregrado</small></div>
      <div class="kpi"><small>Cátedra + mentores ${A}</small><b>${M(res('Vértice'))}</b><small>Vértice · tradicional ${M(res('Tradicional'))}</small></div>
    </div>
    <div class="tarjeta"><h2>Estudiantes y grupos por periodo</h2>
      <p class="nota">Estudiantes: promedio de ${r.replicas} réplicas de la simulación. Núcleos y grupos: la réplica mediana en matrículas de ${A}, para que los grupos sean enteros y un cambio de regla se compare sobre los mismos estudiantes.</p>
      ${tabla(['Periodo', 'Matriculados', 'En reserva', 'Graduados', 'Desertores y reserva que no vuelve', 'Estudiante-núcleo', 'Grupos'], r.porPeriodo.map(p => fila([p.periodo, n0(p.matriculados), n0(p.reserva), n0(p.graduados), n0(p.desertores), n0(p.estNucleo), n0(p.grupos)])))}
    </div>
    <div class="tarjeta"><h2>${A} por jornada</h2>
      ${tabla(['Jornada', 'Estudiante-núcleo', 'Grupos', 'Estudiantes por grupo'], JOR.filter(j => porJ[j]).map(j => fila([`${j} · ${JOR_N[j]}`, n0(porJ[j].est), n0(porJ[j].grupos), nf1.format(porJ[j].est / porJ[j].grupos)])))}
      ${r.alternas.length ? `<p class="nota">Estudiantes que toman el núcleo en otra jornada porque en la suya no abre (${A}): ${n0(r.alternas.filter(a => a.periodo.startsWith(A + '-')).reduce((s, a) => s + a.estudiantes, 0))}.</p>` : ''}
    </div>`;
}

/* ------------------------------------------------------------------ estudiantes */
/* Cascada de matriculados por periodo y sede: del periodo anterior al siguiente con nuevos, quienes terminan, pasan a
   reserva, se retiran sin reservar (deserción) y vuelven de reserva o reingresan. Azul suma (+), naranja resta (−). */
const RENGLONES = [['nuevos', '+ Estudiantes nuevos (meta comercial)', 1], ['terminan', '− Terminan el plan de estudios', -1], ['aReserva', '− Pasan a reserva de cupo', -1],
  ['desertan', '− Se retiran sin reservar cupo (deserción)', -1], ['recuperados', '+ Vuelven de reserva de cupo y reingresos', 1]];
function cascada(r, X, pers) {
  const ant = t => r.periodos[r.periodos.indexOf(t) - 1];
  return pers.map(t => { const a = X[ant(t)] || {}, b = X[t] || {};
    return { t, ant: ant(t), ini: a.matriculados || 0, nuevos: b.nuevos || 0, terminan: a.terminan || 0, aReserva: b.aReserva || 0, desertan: a.desertan || 0, recuperados: b.recuperados || 0, fin: b.matriculados || 0 }; });
}
function graficoCascada(C, titulo) {
  const ini = C[0].ini, fin = C[C.length - 1].fin, suma = k => C.reduce((s, x) => s + x[k], 0);
  const barras = [{ t: `Matriculados ${C[0].ant}`, v: ini, total: true }, ...RENGLONES.map(([k, n, sg]) => ({ t: n.slice(2).replace(/ \(.*\)/, ''), v: sg * suma(k) })), { t: `Matriculados ${C[C.length - 1].t}`, v: fin, total: true }];
  let run = 0; const tops = barras.map(b => { if (b.total) { run = b.v; return [0, b.v]; } const a = run; run += b.v; return [Math.min(a, run), Math.max(a, run)]; });
  const max = Math.max(...tops.map(x => x[1])) * 1.12 || 1, W = 760, H = 260, izq = 10, base = 200, bw = (W - izq) / barras.length;
  const y = v => base - v / max * (base - 20);
  return `<svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titulo)}">
    <line class="eje cero" x1="${izq}" x2="${W}" y1="${base}" y2="${base}"/>
    ${barras.map((b, i) => { const [lo, hi] = tops[i], x = izq + i * bw + bw * 0.18, w = bw * 0.64, sg = b.total ? '' : b.v >= 0 ? '+' : '−';
      const cl = b.total ? 'tot' : b.v >= 0 ? 'sube' : 'baja';
      return `<rect class="cas ${cl}" x="${x}" y="${y(hi)}" width="${w}" height="${Math.max(1, y(lo) - y(hi))}" data-tip="${esc(b.t)}: ${sg}${n0(Math.abs(b.v))}"/>
        <text class="final" x="${x + w / 2}" y="${y(hi) - 6}" text-anchor="middle">${sg}${n0(Math.abs(b.v))}${b.total ? '' : b.v >= 0 ? ' ▲' : ' ▼'}</text>
        ${b.t.split(' ').reduce((ls, w2) => { const l = ls[ls.length - 1]; if (l && (l + ' ' + w2).length <= 16) ls[ls.length - 1] = l + ' ' + w2; else ls.push(w2); return ls; }, []).slice(0, 3).map((l, j) => `<text class="tick" x="${x + w / 2}" y="${base + 16 + j * 13}" text-anchor="middle">${esc(l)}</text>`).join('')}`; }).join('')}
  </svg>`;
}
function vEstudiantes(c, r) {
  const A = r.anioObjetivo, pers = r.periodos.filter(p => p.startsWith(A + '-'));
  if (!r.flujos?.length) { c.innerHTML = '<div class="tarjeta"><p class="nota">Recalcule la planeación académica para ver la cascada de estudiantes.</p></div>'; return; }
  const porU = { 'Total CEIPA': {} };
  for (const f of r.flujos) {
    (porU[f.unidad] ||= {})[f.periodo] = f;
    const T = (porU['Total CEIPA'][f.periodo] ||= { matriculados: 0, nuevos: 0, terminan: 0, desertan: 0, aReserva: 0, recuperados: 0 });
    for (const k of Object.keys(T)) T[k] += f[k] || 0;
  }
  const sedes = ['Sabaneta', 'Barranquilla', 'Total CEIPA'].filter(u => porU[u] && Object.keys(porU[u]).length);
  const sgn = (v, sg) => v ? `<span class="${sg > 0 ? 'cas-sube' : 'cas-baja'}">${sg > 0 ? '+' : '−'}${n0(v)}</span>` : '0';
  c.innerHTML = `<div class="tarjeta"><h2>Estudiantes por periodo ${A}</h2>
      <p class="nota">Matriculados de pregrado (sin ESIC), promedio de ${r.replicas} réplicas. Cada periodo parte de los matriculados del anterior: suman los nuevos de la meta comercial y quienes vuelven de reserva de cupo o reingresan (la base no separa unos de otros); restan quienes terminan el plan de estudios y quienes se retiran (al cierre del periodo anterior) y quienes pasan a reserva de cupo. Quienes se retiran sin reservar cupo van en un renglón aparte. Azul ▲ suma, naranja ▼ resta.</p></div>
    ${sedes.map(u => { const C = cascada(r, porU[u], pers), suma = k => C.reduce((s, x) => s + x[k], 0);
      return `<div class="tarjeta"><h2>${esc(u)}</h2>
        ${graficoCascada(C, `Cascada de estudiantes ${u} ${A}`)}
        ${tabla(['Concepto', ...pers, 'Año'], [
          fila(['Estudiantes del periodo anterior', ...C.map(x => n0(x.ini)), n0(C[0].ini)]),
          ...RENGLONES.map(([k, n, sg]) => fila([n, ...C.map(x => sgn(x[k], sg)), sgn(suma(k), sg)], 'det')),
        ], fila(['= Estudiantes del periodo', ...C.map(x => n0(x.fin)), n0(C[C.length - 1].fin)], 'total'))}</div>`; }).join('')}`;
}

/* ------------------------------------------------------------------ programación */
function vProgramacion(c, r) {
  const pers = r.periodos.filter(p => p.startsWith(r.anioObjetivo + '-'));
  if (!est.periodo || !r.periodos.includes(est.periodo)) est.periodo = pers[0];
  const g = r.programacion.filter(x => x.periodo === est.periodo && (!est.jornada || x.jornada === est.jornada));
  const tot = g.reduce((s, x) => ({ e: s.e + x.estudiantes, g: s.g + x.grupos }), { e: 0, g: 0 });
  c.innerHTML = `<div class="tarjeta"><h2>Programación por núcleo</h2>
    <div class="formfila"><label class="campo">Periodo<select id="ac-per">${r.periodos.map(p => `<option ${p === est.periodo ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
      <label class="campo">Jornada<select id="ac-jor"><option value="">Todas</option>${JOR.map(j => `<option value="${j}" ${j === est.jornada ? 'selected' : ''}>${j} · ${JOR_N[j]}</option>`).join('')}</select></label>
      <button type="button" class="btn" id="ac-xlsx">Descargar la programación (Excel)</button></div>
    ${tabla(['Núcleo', 'Jornada', 'Tipo', 'Estudiantes', 'De Sabaneta', 'De Barranquilla', 'Grupos'], g.map(x => fila([esc(x.nucleo), x.jornada, x.tipo, n0(x.estudiantes), n0(x.Sabaneta), n0(x.Barranquilla), n0(x.grupos)])),
      fila(['Total', '', '', n0(tot.e), '', '', n0(tot.g)], 'total'))}
    <p class="nota">Común = núcleo con el mismo nombre en dos o más carreras. Se abre un núcleo cuando su demanda de primera opción llega al mínimo de la jornada; si no, el estudiante toma otro de sus próximos núcleos o la jornada alterna.</p></div>`;
  $('#ac-per').onchange = e => { est.periodo = e.target.value; vProgramacion(c, r); };
  $('#ac-jor').onchange = e => { est.jornada = e.target.value; vProgramacion(c, r); };
  $('#ac-xlsx').onclick = () => {
    const filas = [['periodo', 'jornada', 'nucleo', 'tipo', 'estudiantes', 'de_Sabaneta', 'de_Barranquilla', 'grupos'], ...r.programacion.map(x => [x.periodo, x.jornada, x.nucleo, x.tipo, x.estudiantes, x.Sabaneta, x.Barranquilla, x.grupos])];
    descargar(`CEIPA_Programacion_PlaneacionAcademica_${r.anioObjetivo}.xlsx`, libroXlsx(filas, 'Programacion'));
  };
}

/* ------------------------------------------------------------------ tiempos completos */
function vTC(c, r, d) {
  const R = r.asignacion.resumen, A = r.anioObjetivo;
  const fte = Object.entries(r.asignacion.fte).map(([s, f]) => `${esc(s)} ${nf1.format(f)}`).join(' · ');
  const porModelo = m => R.filter(x => x.modelo === m);
  c.innerHTML = `<div class="tarjeta"><h2>Asignación de tiempos completos ${A}</h2>
    <p class="nota">Tiempos completos equivalentes: ${fte || 'sin planta cargada'}. Tradicional: ${d.porDefecto && (d.entradas.asignacion.tradicional?.grupos_por_TC_anio ?? d.porDefecto.asignacion.tradicional.grupos_por_TC_anio)} grupos por TC al año, primero a los de mayor costo de cátedra.
      Vértice (solo Sabaneta): grupos del día más núcleos comunes de la noche o virtuales que el TC lidera; los comunes con mentores no pagan cátedra. Barranquilla siempre en tradicional.</p>
    ${tabla(['Modelo · sede', 'TC', 'Grupos', 'Con planta', 'Con cátedra', 'Núcleos liderados', 'Cupos de TC sin usar', 'Cátedra', 'Mentores', 'Cátedra + mentores'],
      R.map(x => fila([`${x.modelo} · ${esc(x.sede)}`, nf1.format(x.tc), n0(x.grupos), n0(x.planta), n0(x.catedraGrupos), n0(x.lideradosTC), n0(x.capacidadSinUsar), M(x.catedra), M(x.mentores), M(x.costoDocencia)])),
      ['Tradicional', 'Vértice'].map(m => fila([`Total ${m}`, '', n0(porModelo(m).reduce((s, x) => s + x.grupos, 0)), n0(porModelo(m).reduce((s, x) => s + x.planta, 0)), n0(porModelo(m).reduce((s, x) => s + x.catedraGrupos, 0)), '', '',
        M(porModelo(m).reduce((s, x) => s + x.catedra, 0)), M(porModelo(m).reduce((s, x) => s + x.mentores, 0)), M(porModelo(m).reduce((s, x) => s + x.costoDocencia, 0))], 'total')).join(''))}
    <p class="nota">El costo de la planta (los TC) es el mismo en los dos modelos; aquí se compara lo que cambia: cátedra y mentores. Costo por grupo de cátedra = el de la programación de Registro que usa el presupuesto, con IPC ${P(r.ipc)}. Mentores por estudiante-núcleo común: $${n0(r.asignacion.mentorEst)}.</p></div>
    <div class="tarjeta"><h2>Detalle por jornada y tipo de núcleo</h2>
      ${tabla(['Modelo · sede', 'Jornada', 'Tipo', 'Grupos', 'Con planta', 'Liderados', 'Costo por grupo', 'Cátedra', 'Mentores'],
        r.asignacion.porTipo.sort((a, b) => a.modelo.localeCompare(b.modelo) || JOR.indexOf(a.jornada) - JOR.indexOf(b.jornada) || a.tipo.localeCompare(b.tipo))
          .map(x => fila([`${x.modelo} · ${esc(x.sede)}`, x.jornada, x.tipo, n0(x.grupos), n0(x.planta), n0(x.lideradosTC), n0(x.costoGrupo), M(x.catedra), M(x.mentores)])))}</div>`;
}

/* ------------------------------------------------------------------ ingreso */
/* Pesos sin decimales: valores por matrícula */
const TRAMOS = ['1', '2', '3', '4-5', '6-10', '11+'];
const pesos = v => (v == null || !isFinite(v) ? '—' : '$' + nf0.format(Math.round(v)));
const UNIDADES = ['Sabaneta', 'Barranquilla'];
const JOR_C = { ...JOR_N, BD: 'Nodo diurna', BN: 'Nodo nocturna' };

/* Cifras al pasar el mouse (o tocar) sobre una barra con data-tip. Sin estilos en el HTML (CSP): la posición se fija desde JS. */
function activarTips(c) {
  let tip = document.getElementById('tip-grafico');
  if (!tip) { tip = document.createElement('div'); tip.id = 'tip-grafico'; tip.className = 'tip-grafico'; tip.hidden = true; document.body.appendChild(tip); }
  const mostrar = (e, el) => {
    tip.textContent = el.dataset.tip; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight, x = Math.min(e.clientX + 14, innerWidth - w - 8), y = e.clientY - h - 12 < 8 ? e.clientY + 16 : e.clientY - h - 12;
    tip.style.left = `${Math.max(8, x)}px`; tip.style.top = `${y}px`;
  };
  for (const el of c.querySelectorAll('svg [data-tip]')) {
    el.querySelector('title')?.remove();
    el.addEventListener('mousemove', e => mostrar(e, el));
    el.addEventListener('click', e => mostrar(e, el));
    el.addEventListener('mouseleave', () => { tip.hidden = true; });
  }
}

/* Barras horizontales en SVG (sin estilos en línea, por la CSP). filas: [{ etiqueta, partes: [{ v, clase }], texto }] */
function barrasH(filas, { ancho = 760, alto = 34, izq = 190, der = 210 } = {}) {
  const max = Math.max(1, ...filas.map(f => f.partes.reduce((a, p) => a + p.v, 0)));
  const W = ancho, H = filas.length * alto + 8, esc_ = v => (v / max) * (W - izq - der);
  return `<div class="tabla-cont"><svg class="grafico barrash" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de barras">
    ${filas.map((f, i) => { let x = izq; const y = 4 + i * alto;
      const tz = f.partes.map(p => p.tip).filter(Boolean).join(' · ');
      return `<rect class="zona" data-tip="${esc(tz)}" x="0" y="${y}" width="${W}" height="${alto}"/><text class="tick" x="${izq - 8}" y="${y + alto / 2 + 4}" text-anchor="end">${esc(f.etiqueta)}</text>
        ${f.partes.map(p => { const w = esc_(p.v), r = `<rect class="${p.clase}" data-tip="${esc(p.tip || '')}" x="${x}" y="${y + 6}" width="${Math.max(0, w)}" height="${alto - 12}" rx="3"><title>${esc(p.tip || '')}</title></rect>`; x += w; return r; }).join('')}
        <text class="final" x="${x + 8}" y="${y + alto / 2 + 4}">${f.texto}</text>`; }).join('')}
  </svg></div>`;
}

/* Columnas apiladas por periodo (Sabaneta y Barranquilla) con el total encima */
function columnasPeriodo(per) {
  const W = 760, H = 260, L = 62, R = 14, T = 24, B = 28, n = per.length, bw = (W - L - R) / n;
  const tot = per.map(p => p.Sabaneta + p.Barranquilla), hi0 = Math.max(1, ...tot);
  const paso = (() => { const r = hi0 / 4, e = 10 ** Math.floor(Math.log10(r)), f = r / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * e; })();
  const hi = Math.ceil(hi0 / paso) * paso, y = v => T + (hi - v) / hi * (H - T - B);
  const marcas = []; for (let t = 0; t <= hi + paso / 2; t += paso) marcas.push(t);
  return `<div class="tabla-cont"><svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingreso neto por periodo">
    ${marcas.map(t => `<line class="${t ? 'eje' : 'eje cero'}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${Mn(t)}</text>`).join('')}
    ${per.map((p, i) => { const x = L + i * bw + bw * 0.22, w = bw * 0.56;
      const t = `Periodo ${p.periodo.split('-')[1]}`, ts = `${t} · Sabaneta: ${M(p.Sabaneta)} (${P(p.Sabaneta / tot[i])})`, tb = `${t} · Barranquilla: ${M(p.Barranquilla)} (${P(p.Barranquilla / tot[i])})`;
      return `<rect class="s1" data-tip="${esc(ts)}" x="${x}" y="${y(p.Sabaneta)}" width="${w}" height="${y(0) - y(p.Sabaneta)}" rx="2"><title>${esc(ts)}</title></rect>
        <rect class="s2" data-tip="${esc(tb)}" x="${x}" y="${y(tot[i])}" width="${w}" height="${y(p.Sabaneta) - y(tot[i])}" rx="2"><title>${esc(tb)}</title></rect>
        <text class="final" x="${x + w / 2}" y="${y(tot[i]) - 6}" text-anchor="middle">${M(tot[i])}</text>
        <text class="tick" x="${x + w / 2}" y="${H - 8}" text-anchor="middle">Periodo ${esc(p.periodo.split('-')[1])}</text>`; }).join('')}
  </svg></div>`;
}

function vIngreso(c, r) {
  const U = r.ingreso.porUnidad, A = r.anioObjetivo, F = r.ingreso.filas;
  const T = UNIDADES.reduce((o, u) => { const x = U[u] || {}; for (const k of ['matriculados', 'esic', 'bruto', 'descuentos', 'notas', 'neto']) o[k] += x[k] || 0; return o; }, { matriculados: 0, esic: 0, bruto: 0, descuentos: 0, notas: 0, neto: 0 });
  /* por periodo y por unidad · jornada (sumando los periodos) */
  const per = {}, uj = {};
  for (const f of F) {
    (per[f.periodo] ||= { periodo: f.periodo, Sabaneta: 0, Barranquilla: 0 })[f.unidad] += f.neto;
    const o = (uj[`${f.unidad}|${f.jornada}`] ||= { unidad: f.unidad, jornada: f.jornada, matriculados: 0, bruto: 0, descuentos: 0, neto: 0, fuente: f.fuente });
    o.matriculados += f.matriculados; o.bruto += f.bruto; o.descuentos += f.descuentos; o.neto += f.neto;
  }
  const periodos = Object.values(per).sort((a, b) => Number(a.periodo.split('-')[1]) - Number(b.periodo.split('-')[1]));
  const grupos = Object.values(uj).filter(x => x.matriculados >= 1).sort((a, b) => b.neto - a.neto);
  const kpi = (t, v, sub = '') => `<div class="kpi"><small>${t}</small><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  c.innerHTML = `<div class="tarjeta"><h2>Ingreso de matrículas de pregrado ${A}</h2>
    <div class="kpis">
      ${kpi('Ingreso neto', M(T.neto), `bruto ${M(T.bruto)} menos descuentos ${M(T.descuentos)}${T.notas ? ` y notas crédito ${M(T.notas)}` : ''}`)}
      ${UNIDADES.filter(u => U[u]).map(u => kpi(`Ingreso neto ${u}`, M(U[u].neto), `${P(U[u].neto / T.neto)} del total`)).join('')}
      ${kpi('Matrículas de núcleo', n0(T.matriculados), 'un estudiante en un núcleo, en un periodo')}
      ${kpi('Valor neto por matrícula', pesos(T.neto / T.matriculados), `bruto ${pesos(T.bruto / T.matriculados)}`)}
      ${kpi('Descuento promedio', P(T.descuentos / T.bruto))}
    </div>
    <h3>De bruto a neto por unidad</h3>
    ${barrasH(UNIDADES.filter(u => U[u]).map(u => ({ etiqueta: u, partes: [{ v: U[u].neto, clase: 'neto', tip: `${u} · ingreso neto: ${M(U[u].neto)} (bruto ${M(U[u].bruto)})` }, { v: U[u].descuentos, clase: 'desc', tip: `${u} · descuentos: ${M(U[u].descuentos)} (${P(U[u].descuentos / U[u].bruto)} del bruto)` }, { v: U[u].notas || 0, clase: 'nc', tip: `${u} · notas crédito: ${M(U[u].notas || 0)}` }], texto: `${M(U[u].neto)} neto · ${P(U[u].descuentos / U[u].bruto)} de descuento${U[u].notas ? ` · ${M(U[u].notas)} notas crédito` : ''}` })), { alto: 44 })}
    <div class="leyenda"><span><b class="neto"></b>Ingreso neto</span><span><b class="desc"></b>Descuentos</span><span><b class="nc"></b>Notas crédito (la barra completa es el ingreso bruto)</span></div>
    <p class="nota">Solo matrículas de núcleo de pregrado: no incluye derechos pecuniarios ni otros ingresos. Los estudiantes ESIC quedan por fuera de la planeación: no abren grupos, no generan cátedra ni ingreso.${r.ingreso.conTablaPrograma ? ' Valor y descuento por programa y jornada según la facturación del año base sin ESIC.' : ''} La virtual de un estudiante de Barranquilla va a Barranquilla.${Object.entries(r.ingreso.calibracion || {}).filter(([, f]) => Math.abs(f - 1) > 1e-9).map(([u, f]) => ` Valor de ${u} calibrado con la facturación (${f > 1 ? '+' : ''}${nf1.format((f - 1) * 100)}% sobre el historial).`).join('')}</p></div>

    <div class="tarjeta"><h2>Ingreso neto por periodo</h2>
    <p class="nota">Los cinco periodos de 8 semanas de ${A}. Millones de pesos; encima de cada columna, el total del periodo.</p>
    ${columnasPeriodo(periodos)}
    <div class="leyenda"><span><b class="s1"></b>Sabaneta</span><span><b class="s2"></b>Barranquilla</span></div></div>

    <div class="tarjeta"><h2>Ingreso por sede, nivel, modalidad y jornada</h2>
    <p class="nota">Pregrado (matrículas de núcleo) y posgrado (bloques liquidados en el año). Ordenado por sede: primero Sabaneta y luego Barranquilla; dentro de cada sede, por nivel (pregrado, especialización, maestrías, MBA) y modalidad. Las gráficas muestran el peso de cada nivel y modalidad dentro de su sede.</p>
    ${(() => { const G = agrupadoIngreso(F, r.posgrado), TT = G.reduce((a, g) => a + g.neto, 0);
      return [...new Set(G.map(g => g.sede))].map(sede => { const byK = {};
        for (const g of G.filter(g => g.sede === sede)) { const k = `${g.nivel} · ${g.modalidad}`; (byK[k] ||= { k, nivel: g.nivel, neto: 0 }).neto += g.neto; }
        const L = Object.values(byK).filter(x => x.neto > 0), ts = L.reduce((a, x) => a + x.neto, 0);
        return `<h3>${esc(sede)} · ${M(ts)} (${P(ts / TT)} del total)</h3>` + barrasH(L.map(x => ({ etiqueta: x.k, partes: [{ v: x.neto, clase: sede === 'Sabaneta' ? 's1' : 's2', tip: `${sede} · ${x.k}: ingreso neto ${M(x.neto)} (${P(x.neto / ts)} de la sede)` }], texto: `${M(x.neto)} · ${P(x.neto / ts)} de la sede` })), { izq: 260, der: 200 }); }).join('')
        + tablaAgrupada(G, TT); })()}
    <p class="nota">Pregrado: ${r.ingreso.conTablaPrograma ? `valor por matrícula = bruto facturado del año base por programa y jornada, sin ESIC (si hay menos de 30 matrículas, el del programa y, si no está, el de la unidad) × (1 + ${P(r.price)}); el descuento es el de esa misma fila` : `valor por matrícula = promedio del último año por unidad y jornada (si hay menos de 30 matrículas, el de la unidad) × (1 + ${P(r.price)}); el descuento es el de ese mismo promedio`}; luego se restan las notas crédito (${UNIDADES.map(u => `${u} ${P(r.ingreso.notasCredito?.[u] || 0)}`).join(', ')}). Los ESIC no generan ingreso. Posgrado: bloques liquidados en el año × valor del bloque; lo liquidado en diciembre es ingreso del año siguiente. El paso a paso está en «Cómo se calcula».</p>
    <details><summary>Detalle por periodo, unidad y jornada</summary>
    ${tabla(['Periodo · unidad · jornada', 'Matrículas', 'Valor', 'Descuento', 'Notas crédito', 'Fuente del valor', 'Ingreso neto'], F.filter(f => f.matriculados >= 0.5).map(f => fila([`${f.periodo} · ${f.unidad} · ${f.jornada}`, n0(f.matriculados), pesos(f.valor), P(f.descuento), M(f.notas || 0), f.fuente, M(f.neto)])))}</details>
    ${r.ingreso.porPrograma?.length ? `<details><summary>Detalle por programa</summary>${tabla(['Unidad · programa', 'Matrículas', 'Bruto', 'Descuento', 'Notas crédito', 'Ingreso neto'], r.ingreso.porPrograma.filter(x => x.matriculados >= 0.5).map(x => fila([`${x.unidad} · ${esc(x.programa)}`, n0(x.matriculados), M(x.bruto), x.bruto ? P(x.descuentos / x.bruto) : '—', M(x.notas), M(x.neto)])))}</details>` : ''}</div>`;
  c.insertAdjacentHTML('beforeend', tarjetaIntakes(r) + tarjetaPosgrado(r));
  activarTips(c);
}

/* Modalidad y jornada de cada código de jornada del estudiante (pregrado) */
const MOD_JOR = { PD: ['Presencial', 'Diurna'], PN: ['Presencial', 'Nocturna'], HN: ['Híbrida', 'Nocturna'], HV: ['Híbrida', 'Virtual'], V: ['Virtual', '—'], BD: ['Presencial', 'Diurna'], BN: ['Presencial e híbrida', 'Nocturna'] };
const NIVELES = ['Pregrado', 'Especialización', 'Maestrías', 'MBA'];
/* Filas por sede · nivel · modalidad · jornada (pregrado y posgrado) */
function agrupadoIngreso(F, G) {
  const o = {};
  const add = (sede, nivel, modalidad, jornada, cant, bruto, desc, neto) => {
    const x = (o[[sede, nivel, modalidad, jornada].join('|')] ||= { sede, nivel, modalidad, jornada, cant: 0, bruto: 0, descuentos: 0, neto: 0 });
    x.cant += cant; x.bruto += bruto; x.descuentos += desc; x.neto += neto;
  };
  for (const f of F) { const [m, j] = MOD_JOR[f.jornada] || [f.jornada, '—']; add(f.unidad, 'Pregrado', m, j, f.matriculados, f.bruto, f.descuentos, f.neto); }
  for (const f of G?.filas || []) add(f.unidad, TIPO_N[f.tipo] || f.tipo, f.modalidad ? f.modalidad.charAt(0) + f.modalidad.slice(1).toLowerCase() : '—', '—', f.bloques || 0, f.bruto, f.descuentos, f.neto);
  const ordS = s => (s === 'Sabaneta' ? 0 : s === 'Barranquilla' ? 1 : 2);
  const ordM = m => { const i = ['Presencial', 'Presencial e híbrida', 'Híbrida', 'Virtual'].indexOf(m); return i < 0 ? 9 : i; };
  const ordJ = j => { const i = ['Diurna', 'Nocturna', 'Virtual', '—'].indexOf(j); return i < 0 ? 9 : i; };
  return Object.values(o).filter(x => Math.abs(x.neto) >= 0.5 || x.cant >= 0.5).sort((a, b) => ordS(a.sede) - ordS(b.sede) || a.sede.localeCompare(b.sede) || NIVELES.indexOf(a.nivel) - NIVELES.indexOf(b.nivel) || ordM(a.modalidad) - ordM(b.modalidad) || ordJ(a.jornada) - ordJ(b.jornada));
}
function tablaAgrupada(G, TT) {
  const sum = L => L.reduce((a, x) => ({ cant: a.cant + x.cant, bruto: a.bruto + x.bruto, descuentos: a.descuentos + x.descuentos, neto: a.neto + x.neto }), { cant: 0, bruto: 0, descuentos: 0, neto: 0 });
  const celdas = x => [n0(x.cant), M(x.bruto), x.bruto ? P(x.descuentos / x.bruto) : '—', M(x.neto), P(x.neto / TT)];
  const filas = [];
  for (const sede of [...new Set(G.map(g => g.sede))]) {
    const S1 = G.filter(g => g.sede === sede);
    filas.push(fila([`<b>${esc(sede)}</b>`, '', '', ...celdas(sum(S1))], 'total'));
    for (const nivel of [...new Set(S1.map(g => g.nivel))]) {
      const N1 = S1.filter(g => g.nivel === nivel);
      filas.push(fila([`&nbsp;&nbsp;${esc(nivel)}`, '', '', ...celdas(sum(N1))], 'sub'));
      for (const g of N1) filas.push(fila(['', esc(g.modalidad), esc(g.jornada), ...celdas(g)]));
    }
  }
  return tabla(['Sede · nivel', 'Modalidad', 'Jornada', 'Matrículas o bloques', 'Ingreso bruto', 'Descuento', 'Ingreso neto', '% del total'], filas, fila(['Total', '', '', ...celdas(sum(G))], 'total'));
}
/* Ingreso de los nuevos según su intake: quien entra en el intake k paga los periodos k a 5 del año */
function tarjetaIntakes(r) {
  const I = r.ingreso.porIntake; if (!I) return '';
  const A = r.anioObjetivo;
  return `<div class="tarjeta"><h2>Ingreso de los nuevos ${A} según el intake de ingreso</h2>
    <p class="nota">Los periodos son enteros: quien entra en el intake 1 paga en ${A} los cinco periodos; el del intake 2, cuatro; … el del intake 5, uno. Matrículas pagadas = estudiantes que siguen matriculados en cada uno de esos periodos (quien deserta o se va a reserva deja de pagar desde el periodo siguiente). El resto del ingreso de pregrado del año es de los antiguos.</p>
    ${UNIDADES.filter(u => I[u]).map(u => { const X = I[u], tn = X.intakes.reduce((a, o) => a + o.neto, 0), tot = tn + X.antiguos.neto;
      return tabla([`Intake · ${u}`, 'Entran', 'Periodos que paga en el año', 'Matrículas pagadas', 'Ingreso neto', '% de la sede'],
        X.intakes.map(o => fila([`Intake ${o.intake}`, n0(o.entran), o.intake === 5 ? "1 (periodo 5)" : `${o.periodosPagados} (periodos ${o.intake} a 5)`, n0(o.matriculas), M(o.neto), P(o.neto / tot)]))
          .concat([fila(['Nuevos del año', n0(X.intakes.reduce((a, o) => a + o.entran, 0)), '', n0(X.intakes.reduce((a, o) => a + o.matriculas, 0)), M(tn), P(tn / tot)], 'sub'),
            fila(['Antiguos', '', '', n0(X.antiguos.matriculas), M(X.antiguos.neto), P(X.antiguos.neto / tot)])]),
        fila([`Total ${u}`, '', '', n0(X.intakes.reduce((a, o) => a + o.matriculas, 0) + X.antiguos.matriculas), M(tot), '100%'], 'total')); }).join('')}
    <p class="nota">Matrículas pagadas = estudiante-periodo de pregrado. Sale de la simulación: cada nuevo se sigue periodo a periodo desde su intake.</p></div>`;
}

const TIPO_N = { ESPECIALIZACION: 'Especialización', MBA: 'MBA', MAESTRIA: 'Maestrías' }, TIPOS = ['ESPECIALIZACION', 'MBA', 'MAESTRIA'];
function tarjetaPosgrado(r) {
  const G = r.posgrado; if (!G || !G.filas.length) return '<div class="tarjeta"><h2>Especializaciones, MBA y maestrías</h2><p class="nota">La base cargada no trae estudiantes de posgrado. Vuelva a cargar la historia completa (con NIVEL y SUBNIVEL) para calcularlos.</p></div>';
  const A = r.anioObjetivo, T = G.porTipo, K = ['estudiantes', 'bloques', 'estNucleo', 'grupos', 'bruto', 'descuentos', 'neto'];
  const sum = L => L.reduce((a, f) => { for (const k of K) a[k] += f[k] || 0; return a; }, Object.fromEntries(K.map(k => [k, 0])));
  const ordS = s => (s === 'Sabaneta' ? 0 : s === 'Barranquilla' ? 1 : 2);
  const F = G.filas.filter(f => f.estudiantes >= 0.5 || Math.abs(f.neto) >= 0.5), TT = sum(F).neto;
  const sedes = [...new Set(F.map(f => f.unidad))].sort((a, b) => ordS(a) - ordS(b) || a.localeCompare(b));
  const celdas = x => [n0(x.estudiantes), n0(x.bloques), n0(x.grupos), M(x.bruto), x.bruto ? P(x.descuentos / x.bruto) : '—', M(x.neto), TT ? P(x.neto / TT) : '—'];
  const filas = [], barras = [];
  for (const sede of sedes) {
    const S1 = F.filter(f => f.unidad === sede), s1 = sum(S1);
    filas.push(fila([`<b>${esc(sede)}</b>`, '', ...celdas(s1)], 'total'));
    for (const tipo of TIPOS.filter(t => S1.some(f => f.tipo === t))) {
      const N1 = S1.filter(f => f.tipo === tipo), n1 = sum(N1);
      filas.push(fila([`&nbsp;&nbsp;${TIPO_N[tipo]}`, '', ...celdas(n1)], 'sub'));
      barras.push({ etiqueta: `${sede} · ${TIPO_N[tipo]}`, texto: M(n1.neto), partes: [{ v: n1.neto, clase: 'neto', tip: `${sede} · ${TIPO_N[tipo]} · neto ${M(n1.neto)} (bruto ${M(n1.bruto)})` }, { v: n1.descuentos, clase: 'desc', tip: `${sede} · ${TIPO_N[tipo]} · descuentos ${M(n1.descuentos)} (${n1.bruto ? P(n1.descuentos / n1.bruto) : '—'})` }] });
      const P1 = {}; for (const f of N1) (P1[`${f.programa}|${f.modalidad}`] ||= []).push(f);
      for (const L of Object.values(P1).sort((x, y) => sum(y).neto - sum(x).neto)) filas.push(fila([`&nbsp;&nbsp;&nbsp;&nbsp;${esc(L[0].programa)}`, esc(L[0].modalidad || '—'), ...celdas(sum(L))]));
    }
  }
  return `<div class="tarjeta"><h2>Especializaciones, MBA y maestrías ${A}</h2>
    <div class="kpis">${TIPOS.filter(k => T[k]).map(k => `<div class="kpi"><small>Ingreso neto ${TIPO_N[k]}</small><b>${M(T[k].neto)}</b><small>${n0(T[k].bloques)} bloques liquidados · bruto ${M(T[k].bruto)} · ${n0(T[k].grupos)} grupos</small></div>`).join('')}</div>
    ${barrasH(barras, { izq: 250 })}
    <div class="leyenda"><span><b class="neto"></b>Ingreso neto</span><span><b class="desc"></b>Descuentos</span></div>
    <p class="nota">Agrupado por sede, luego por nivel y luego por programa (todas las cohortes del programa sumadas).</p>
    ${tabla(['Sede · nivel · programa', 'Modalidad', 'Estudiantes', 'Bloques liquidados en el año', 'Grupos', 'Ingreso bruto', 'Descuento', 'Ingreso neto', '% del posgrado'], filas, fila(['Total posgrado', '', ...celdas(sum(F))], 'total'))}
    <p class="nota">Cómo se calcula, con el calendario académico ${A} (Resolución 016 de 2026): posgrado se liquida por bloques (especialización: gerencial y específico; MBA y maestrías: bloques 1 a 4). Ingreso = estudiantes de cada cohorte × bloques que se liquidan en ${A} × valor promedio de un bloque en ${esc(G.anioBase || '')} por tipo y unidad × (1 + ${P(r.price)}); entre bloques se pierde la deserción por bloque. Lo liquidado en diciembre es ingreso del año siguiente. Una cohorte que continúa con 0 bloques sigue en clase (cuenta en grupos) pero ya pagó. Los grupos cuentan los núcleos que se dictan en el año.</p>
    <details><summary>Detalle por sede, programa y cohorte</summary>
    ${tabla(['Sede · programa', 'Modalidad', 'Cohorte', 'Estudiantes', 'Bloques', 'Núcleos', 'Grupos', 'Ingreso neto'], [...F].sort((a, b) => ordS(a.unidad) - ordS(b.unidad) || TIPOS.indexOf(a.tipo) - TIPOS.indexOf(b.tipo) || String(a.programa).localeCompare(String(b.programa)) || String(a.cohorte).localeCompare(String(b.cohorte))).map(f => fila([`${esc(f.unidad)} · ${esc(f.programa)}`, esc(f.modalidad || '—'), esc(f.cohorte), n0(f.estudiantes), n0(f.bloques), n0(f.estNucleo), n0(f.grupos), M(f.neto)])))}
    </details></div>`;
}

/* ------------------------------------------------------------------ supuestos y archivos */
function notaTasas(t) {
  if (!t) return '<p class="nota">Tasas por periodo de 8 semanas. Sin base cargada no hay tasas medidas.</p>';
  if (t.metodo === 'historia') return `<p class="nota">Tasas por periodo de 8 semanas. «Medida» sale de la historia completa: estudiantes que entraron desde ${esc(t.ingresoDesde)} (planes de estudio nuevos), periodos ${esc(t.desde)} a ${esc(t.hasta)} (${t.periodos} periodos cerrados). Deserta: su última nota es de ese periodo y está retirado sin haber completado el plan. Ausente: no aprueba nada en el periodo siguiente sin haber desertado (reserva de cupo o pérdida de lo cursado). Regresa: de los ausentes, los que vuelven al periodo después. ${t.periodoListado ? `Pérdida: con el listado de matrícula (${esc(t.periodoListado)}), la proporción de estudiantes vigentes que no aprobó el núcleo.` : 'La pérdida no se puede medir sin el listado: la historia solo trae núcleos aprobados.'}</p>`;
  return `<p class="nota">Tasas por periodo de 8 semanas. «Medida» sale de la base: deserción y pérdida de quienes estaban en el listado de matrícula (${esc(t.periodoListado)}, ${t.periodos} periodos hasta hoy).</p>`;
}

/* De dónde salen el precio, el IPC y los topes: un solo dueño, el presupuesto */
const origenPres = d => { const x = d.delPresupuesto; return x?.version ? `Viene del escenario Moderado de la versión V${x.version.numero} del presupuesto; se cambia en Supuestos › Macro y precios.` : 'Viene de los valores por defecto del presupuesto (todavía no hay versión del año); se cambia en Supuestos › Macro y precios.'; };

/* Pestañas de Supuestos de Planeación académica (la elegida se recuerda mientras la página esté abierta) */
const SUBP_AC = [['base', 'Base académica'], ['metas', 'Metas comerciales'], ['calendario', 'Calendario académico'], ['tasas', 'Tasas de permanencia y regreso'], ['reglas', 'Reglas de programación'], ['valor', 'Valor de matrícula'], ['planta', 'Planta docente']];
let spAcVal = 'base';
const spAc = () => (SUBP_AC.some(([k]) => k === spAcVal) ? spAcVal : 'base');
/** Supuestos de Planeación académica dentro del módulo Supuestos: `solo` = pestaña que se muestra. */
export async function supuestosAcademicos(c, solo, recargar) {
  const d = await api('GET', '/api/academica');
  return vSupuestos(c, d, modulo('ACADEMICA'), solo, recargar);
}
/* CSV de facturación por programa → {unidad: {'PROGRAMA|JORNADA': {matriculas, bruto, descuento}}} */
export function tablaPreciosPrograma(txt) {
  const lineas = txt.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  const sep = (lineas[0].match(/;/g) || []).length > (lineas[0].match(/,/g) || []).length ? ';' : ',';
  const partir = l => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map(x => x.trim()); };
  const cab = partir(lineas[0]).map(x => x.toLowerCase()), col = n => cab.indexOf(n);
  const req = ['unidad', 'programa', 'jornada', 'matriculas', 'bruto_por_matricula', 'pct_descuento'];
  const falta = req.filter(n => col(n) < 0); if (falta.length) throw new Error('Faltan columnas: ' + falta.join(', '));
  const numero = x => Number(String(x).replace(/\s/g, '').replace(/%$/, ''));
  const T = {};
  for (const l of lineas.slice(1)) {
    const v = partir(l), u = v[col('unidad')], prog = v[col('programa')].replace(/\|/g, '/').slice(0, 120), jor = v[col('jornada')].toUpperCase();
    if (!['Sabaneta', 'Barranquilla'].includes(u) || !prog || !/^(PD|PN|HN|HV|V|BD|BN|TODAS)$/.test(jor)) continue;
    let desc = numero(v[col('pct_descuento')]); if (desc > 1) desc /= 100;
    const o = { matriculas: numero(v[col('matriculas')]), bruto: numero(v[col('bruto_por_matricula')]), descuento: desc };
    if (!(o.bruto > 0) || !(o.descuento >= 0 && o.descuento < 1)) continue;
    (T[u] ||= {})[`${prog}|${jor}`] = o;
  }
  if (!Object.keys(T).length) throw new Error('El archivo no trae filas válidas');
  return T;
}

function vSupuestos(c, d, mod, solo, recargar = pantallaAcademica) {
  if (solo) spAcVal = solo;
  const edita = mod?.editar, S = { ...d.porDefecto.supuestos, ...d.entradas.supuestos }, A0 = d.porDefecto.asignacion, Ae = d.entradas.asignacion;
  const T = d.base?.tasas?.por || {}, H = d.base?.tasas?.metodo === 'historia';
  const inp = (id, v, paso = '0.1') => `<input class="inp-num" type="number" step="${paso}" id="${id}" value="${v}" ${edita ? '' : 'disabled'}>`;
  const inpF = (id, v) => `<input class="inp-fecha" type="date" id="${id}" value="${esc(v || '')}" ${edita ? '' : 'disabled'}>`;
  const pct = v => Math.round(v * 1000) / 10;
  const fte = {}; for (const p of d.entradas.planta) fte[p.sede] = (fte[p.sede] || 0) + ((+p.continuan || 0) + (+p.nuevos || 0)) * (+p.dedicacion || 0);
  c.innerHTML = `
    <div class="tarjeta"><div class="cabeza"><h2>Supuestos de Planeación académica</h2>${edita ? '<div class="acciones"><button type="button" class="btn primario" id="ac-guardar-sup">Guardar supuestos</button><button type="button" class="btn" id="ac-def-sup">Volver a los de por defecto</button></div>' : ''}</div>
      <p class="nota">«Guardar supuestos» guarda juntos el calendario, las tasas, las reglas de programación y la calibración del valor de matrícula, aunque estén en pestañas distintas. Las metas, el incremento de matrícula, el IPC y los topes son del presupuesto: aquí se ven como referencia y se editan en las pestañas del presupuesto de este mismo módulo (<a href="#/supuestos/macro">Macro y precios</a>, <a href="#/supuestos/metas">Ingresos y metas comerciales</a> y <a href="#/supuestos/costo">Docencia y costo de prestación</a>).</p>
      ${solo ? '' : `<nav class="pestanas" aria-label="Grupos de supuestos">${SUBP_AC.map(([k, t]) => `<a href="#" data-sp="${k}" ${k === spAc() ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`}</div>
    <div data-panel="base" ${spAc() === 'base' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Base académica</h2>
      ${d.bases.length ? tabla(['Archivos', 'Periodo en curso', 'Estudiantes', 'En reserva', 'Cargada'], d.bases.slice(0, 5).map((b, i) => fila([esc(b.nombre) + (i ? '' : ' <small>(en uso)</small>'), esc(b.resumen.periodoActual), n0(b.resumen.estudiantes), n0(b.resumen.reserva), `${fecha(b.cargadoEn)} · ${esc(b.cargadoPor)}`]))) : '<p class="nota">Todavía no hay base cargada.</p>'}
      ${edita ? `<h3>Cargar una base nueva</h3><div class="formfila">
        <label class="campo">Historia académica (Excel: la completa, con retirados, o la de los activos)<input type="file" id="ac-historial" accept=".xlsx,.csv"></label>
        <label class="campo">Planes de estudio (Excel)<input type="file" id="ac-planes" accept=".xlsx,.csv"></label>
        <label class="campo">Listado de matrícula (opcional si la historia trae SEDE, MODALIDAD y JORNADA)<input type="file" id="ac-listado" accept=".xlsx,.csv"></label>
        <button type="button" class="btn primario" id="ac-subir">Cargar</button></div>
        <p class="nota">Los archivos se leen en el servidor y no se guardan: solo queda la base sin documentos ni nombres (programa, estado, núcleos pendientes y jornada de cada estudiante), las tasas medidas y el valor promedio de matrícula.</p>` : ''}
    </div>
    </div><div data-panel="metas" ${spAc() === 'metas' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Metas comerciales de estudiantes nuevos</h2>
      <p class="nota">Una sola tabla por sede: nuevos por programa en cada intake (periodos 1 a 5); el total de cada intake es la suma de la columna y 0 = el programa no abre en ese intake. ${d.delPresupuesto?.version ? `Es la misma tabla del presupuesto (versión V${d.delPresupuesto.version.numero}): se edita en Supuestos › Ingresos y metas comerciales.` : 'Todavía no hay versión del presupuesto del año: son las de por defecto. Se editan en Supuestos › Ingresos y metas comerciales.'} Dentro de cada programa, la jornada sale de la mezcla de los nuevos del año en curso.</p>
      ${['Sabaneta', 'Barranquilla'].map(u => { const Lm = d.delPresupuesto?.metasPrograma?.[u] || d.metasComerciales?.[u] || []; const tot = [0, 1, 2, 3, 4].map(k => Lm.reduce((a, q) => a + (+q.metas[k] || 0), 0));
        return tabla([`Programa · ${u}`, 'Intake 1', 'Intake 2', 'Intake 3', 'Intake 4', 'Intake 5', 'Año'], Lm.map(q => fila([q.programa ? esc(q.programa) : 'Todos los programas', ...q.metas.map(v => n0(v)), `<b>${n0(q.metas.reduce((a, b) => a + b, 0))}</b>`])),
          fila([`Total ${u}`, ...tot.map(v => n0(v)), n0(tot.reduce((a, b) => a + b, 0))], 'total')); }).join('')}
      <h3>Posgrado: meta de nuevos por cohorte</h3>
      ${(() => { const D = d.porDefecto.supuestos.posgrado, G = { ...D, ...(S.posgrado || {}) }, Nw = G.nuevas || D.nuevas, MP = d.delPresupuesto?.metasPosgrado;
        let ie = 0; const totM = Nw.filter(q => q.tipo !== 'ESPECIALIZACION').reduce((a, q) => a + (q.metas || 0), 0), nM = Nw.filter(q => q.tipo !== 'ESPECIALIZACION').length;
        const R = d.resultado?.posgrado?.supuestos?.nuevas, meta = (q, i) => (R?.[i] ? R[i].metas : !MP ? q.metas : q.tipo === 'ESPECIALIZACION' ? MP.ESPECIALIZACION[ie++] ?? 0 : Math.round(totM ? MP.MAESTRIAS * (q.metas || 0) / totM : MP.MAESTRIAS / nM));
        const PP = d.delPresupuesto?.metasPosgradoProg;
        return tabla(['Cohorte nueva', 'Meta de nuevos'], Nw.map((q, i) => fila([esc(q.nombre || `${TIPO_N[q.tipo]} ${q.ingreso || ''}`), n0(meta(q, i))])))
          + (PP ? ['ESPECIALIZACION', 'MAESTRIA'].filter(g => PP[g]).map(g => tabla([g === 'ESPECIALIZACION' ? 'Especialización' : 'Maestría o MBA', ...PP[g][0].metas.map((_, k) => `Intake ${k + 1}`)], PP[g].map(q => fila([esc(q.programa) + (q.tipo === 'MBA' ? ' <small>(MBA)</small>' : ''), ...q.metas.map(x => n0(x))])))).join('') : ''); })()}
      <p class="nota">Posgrado: salen de las metas del presupuesto. Con la tabla por programa guardada en el presupuesto, cada programa entra con su propia meta; sin ella, especializaciones por intake y maestrías en total, repartido entre maestrías en educación y MBA en la proporción de las cohortes.</p>
    </div>
    </div><div data-panel="calendario" ${spAc() === 'calendario' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Calendario académico</h2>
      <h3>Pregrado</h3>
      ${(() => { const CD = d.porDefecto.supuestos.calendario, CA = S.calendario || CD;
        return `<p class="nota">Cargado con la ${esc(CA.resolucion || CD.resolucion)}. Las fechas son editables: si el Consejo Académico expide otra resolución, actualícelas aquí y guarde.</p>`
          + tabla(['Periodo de pregrado (8 semanas)', 'Inicio de clases', 'Fin'], CA.periodos.map((q, i) => fila([esc(q.periodo), inpF(`cp-${i}-a`, q.inicio), inpF(`cp-${i}-b`, q.fin)]))); })()}
      <p class="nota">Pregrado: la proyección usa cinco periodos de 8 semanas por año; las fechas son de referencia y coinciden con los cinco periodos del calendario.</p>
      <h3>Posgrado: inicio de clases y liquidación de cada bloque</h3>
      ${(() => { const D = d.porDefecto.supuestos.posgrado, G = { ...D, ...(S.posgrado || {}) }, C = G.continuan || D.continuan, Nw = G.nuevas || D.nuevas;
        const g = (k, t) => ({ ...D[k], ...(G[k] || {}) })[t];
        const AO = d.base?.periodoActual ? Number(d.base.periodoActual.slice(0, 4)) + 1 : 2027;
        const enA = q => (Array.isArray(q.bloques) ? q.bloques.filter(x => { const m = /^(\d{4})-(\d{2})/.exec(String(x.fecha || '')); return m && Number(m[1]) + (m[2] === '12' ? 1 : 0) === AO; }).length : +q.bloques || 0);
        const celdas = (q, pre) => [0, 1, 2, 3].map(j => { const x = Array.isArray(q.bloques) ? q.bloques[j] : null; return x ? `<small>${esc(x.nombre)}</small><br>${inpF(`${pre}-f${j}`, x.fecha)}` : '—'; });
        const nom = q => esc(q.nombre || `${TIPO_N[q.tipo]} ${q.ingreso || ''}`);
        return tabla(['Cohortes que continúan', 'Inicio de clases', 'Liquidación 1', 'Liquidación 2', 'Liquidación 3', 'Liquidación 4', `Bloques ${AO}`], C.map((q, i) => fila([nom(q), inpF(`pc-${i}-i`, q.inicio), ...celdas(q, `pc-${i}`), String(enA(q))])))
          + tabla(['Cohortes nuevas', `Núcleos en ${AO}`, 'Inicio de clases', 'Liquidación 1', 'Liquidación 2', 'Liquidación 3', 'Liquidación 4', `Bloques ${AO}`], Nw.map((q, i) => fila([nom(q), inp(`pn-${i}-n`, q.nucleos, '1'), inpF(`pn-${i}-i`, q.inicio), ...celdas(q, `pn-${i}`), String(enA(q))]))); })()}

      <p class="nota">Fechas de liquidación de cada bloque según el calendario académico (fecha límite de pago o cierre de la ventana de liquidación). El ingreso de un bloque cuenta en el año en que se liquida, salvo lo liquidado en diciembre, que es del año siguiente; «Bloques en el año» se recalcula al guardar. Metas por defecto: especializaciones 465 (presupuesto, en dos cohortes); maestrías y MBA 57 repartidos con la mezcla de 2026 (por confirmar).</p>
    </div>
    </div><div data-panel="tasas" ${spAc() === 'tasas' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Tasas de permanencia y regreso</h2>
      ${notaTasas(d.base?.tasas)}
      <p class="nota"><b>Tasas por defecto: facturación 2026 cruzada con la historia</b> (adoptadas el 2026-12-05). La facturación ve a quien paga y no aprueba nada, que la historia no ve. Deserción por jornada = la de los antiguos; los nuevos desertan en su primer periodo con la tasa de su sede (Sabaneta 17,0%, Barranquilla 21,6%). Reserva de cupo 12,2% = no paga el periodo siguiente sin retirarse. Regreso con un periodo por fuera 54,3%. Pérdida = núcleos perdidos por quienes siguen (listado 1-2026). La columna «Medida» sigue siendo la de la historia.</p>
      ${tabla(['Jornada', 'Deserción %', 'Medida', 'Pérdida %', 'Medida', ...(H ? ['Ausente al siguiente', 'Regresa al siguiente'] : []), 'Tope de grupo (del presupuesto)', 'Mínimo para abrir'], JOR.map(j => fila([`${j} · ${JOR_N[j]}`,
        inp(`des-${j}`, pct(S.desercion[j])), T[j] ? P(T[j].desercion) : '—', inp(`per-${j}`, pct(S.perdida[j])), T[j]?.perdida != null ? P(T[j].perdida) : '—',
        ...(H ? [T[j] ? P(T[j].ausencia) : '—', T[j]?.regreso != null ? P(T[j].regreso) : '—'] : []), String((d.delPresupuesto?.tope || S.tope)[j]), inp(`min-${j}`, S.minimo[j], '1')])))}
      ${H ? `<p class="nota">Medido por unidad: Sabaneta deserción ${P(T.Sabaneta?.desercion)}, ausencia ${P(T.Sabaneta?.ausencia)}, regreso ${P(T.Sabaneta?.regreso)} · Barranquilla deserción ${P(T.Barranquilla?.desercion)}, ausencia ${P(T.Barranquilla?.ausencia)}, regreso ${P(T.Barranquilla?.regreso)} · Total deserción ${P(T.Total?.desercion)}, ausencia ${P(T.Total?.ausencia)}, regreso ${P(T.Total?.regreso)}.</p>` : ''}
      ${H && d.medidos && edita ? `<p class="nota">Con las tasas medidas: deserción por jornada la medida; reserva de cupo ${P(d.medidos.pausa)} (la ausencia medida menos la parte que explica la pérdida); recuperación ${P(d.medidos.recuperacion)} (el regreso medido)${d.medidos.regresoPorTiempo ? '; regreso escalonado por tiempo por fuera (tabla de abajo)' : ''}. <button type="button" class="btn" id="ac-medidos">Usar las tasas medidas</button> (llena los campos; revise y guarde).</p>` : ''}
      <div class="formfila">
        <label class="campo">Deserción de los nuevos en su primer periodo, Sabaneta %${inp('ac-dn-Sabaneta', pct(S.desercionNuevo?.Sabaneta ?? 0))}</label>
        <label class="campo">Deserción de los nuevos en su primer periodo, Barranquilla %${inp('ac-dn-Barranquilla', pct(S.desercionNuevo?.Barranquilla ?? 0))}</label>
        <label class="campo">Reserva de cupo por periodo %${inp('ac-pausa', pct(S.pausa))}</label>
        <label class="campo">Recuperación de una sola vez % (si no hay regreso por tiempo)${H ? '' : ' (ESTIMADO, no medido)'}${inp('ac-recup', pct(S.recuperacion))}</label>
        <label class="campo">Núcleos pendientes que puede tomar (ventana)${inp('ac-ventana', S.ventana, '1')}</label>
        <label class="campo">Réplicas${inp('ac-replicas', S.replicas, '1')}</label>
      </div>
      <h3>Regreso de la reserva según el tiempo por fuera</h3>
      ${(() => { const RM = d.base?.tasas?.regresoPorTiempo || {}, RS = S.regresoPorTiempo && Object.keys(S.regresoPorTiempo).length ? S.regresoPorTiempo : (d.medidos?.regresoPorTiempo || {}); return tabla(['Periodos por fuera', 'Regreso por periodo %', 'Medido', 'Casos'], TRAMOS.map((t, i) => fila([t, inp(`rt-${i}`, RS[t] != null ? pct(RS[t]) : ''), RM[t] ? P(RM[t].regreso) : '—', RM[t] ? n0(RM[t].observaciones) : '—']))); })()}
      ${d.base && !d.medidos?.regresoPorTiempo ? '<p class="nota"><b>La base cargada no trae el tiempo por fuera de los estudiantes</b>, así que no se puede medir el regreso por tramo. Vuelva a cargar la historia completa (con FECHA_RETIRO) en Archivos; la tabla se llena sola.</p>' : ''}
      <p class="nota">El regreso es escalonado: cada periodo, quien está en reserva vuelve con la tasa del tiempo que lleva por fuera; si no vuelve, sigue en reserva y lo intenta el periodo siguiente. Los que ya están en reserva siguen así en el periodo en curso. Mientras no se escriban otras, se usan las tasas medidas en la historia; si la base no las trae, se usa la recuperación de una sola vez.</p>
      <h3>Posgrado: deserción, grupos y reserva</h3>
      ${(() => { const D = d.porDefecto.supuestos.posgrado, G = { ...D, ...(S.posgrado || {}) }, C = G.continuan || D.continuan, Nw = G.nuevas || D.nuevas;
        const g = (k, t) => ({ ...D[k], ...(G[k] || {}) })[t];
        const AO = d.base?.periodoActual ? Number(d.base.periodoActual.slice(0, 4)) + 1 : 2027;
        const enA = q => (Array.isArray(q.bloques) ? q.bloques.filter(x => { const m = /^(\d{4})-(\d{2})/.exec(String(x.fecha || '')); return m && Number(m[1]) + (m[2] === '12' ? 1 : 0) === AO; }).length : +q.bloques || 0);
        const celdas = (q, pre) => [0, 1, 2, 3].map(j => { const x = Array.isArray(q.bloques) ? q.bloques[j] : null; return x ? `<small>${esc(x.nombre)}</small><br>${inpF(`${pre}-f${j}`, x.fecha)}` : '—'; });
        const nom = q => esc(q.nombre || `${TIPO_N[q.tipo]} ${q.ingreso || ''}`);
        return tabla(['Tipo', 'Deserción entre bloques %', 'Núcleos del bloque en curso', 'Máximo de núcleos por año'], TIPOS.map(t => fila([TIPO_N[t], inp(`pd-${t}`, pct(g('desercionBloque', t))), inp(`pe-${t}`, g('enCurso', t), '1'), inp(`px-${t}`, g('maxAnio', t), '1')])))
          + `<div class="formfila"><label class="campo">Posgrado: regreso de la reserva %${inp('pg-rec', pct(G.recuperacion))}</label><label class="campo">Posgrado: tope de grupo${inp('pg-tope', G.tope, '1')}</label><label class="campo">Posgrado: mínimo para abrir${inp('pg-min', G.minimo, '1')}</label></div>`; })()}
    </div></div><div data-panel="reglas" ${spAc() === 'reglas' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Reglas de programación</h2>
      ${(() => { const D = d.porDefecto.supuestos, Q = S.equivalencias || D.equivalencias, SG = S.sinGrupo || D.sinGrupo, GCo = S.gruposCompartidos || D.gruposCompartidos || [], BQ = S.nocturnaBarranquillaPropia ?? D.nocturnaBarranquillaPropia, HJ = S.hibridasJuntas ?? D.hibridasJuntas;
        return `<div class="formfila"><label class="campo"><input type="checkbox" id="ac-bnprop" ${BQ ? 'checked' : ''} ${edita ? '' : 'disabled'}> El nocturno de Barranquilla toma los núcleos comunes en grupos propios (BN) y los específicos con Sabaneta (HN); la virtual se junta con Sabaneta</label></div>`
          + `<div class="formfila"><label class="campo"><input type="checkbox" id="ac-hibr" ${HJ ? 'checked' : ''} ${edita ? '' : 'disabled'}> La híbrida virtual (HV) y la híbrida nocturna (HN) se programan en los mismos grupos, con el tope de HN</label></div>`
          + `<label class="campo">Mismo núcleo en el plan anterior y en el nuevo (uno por línea: nombre anterior = nombre nuevo); se programan juntos<textarea id="ac-equiv" rows="5" style="width:100%" ${edita ? '' : 'disabled'}>${esc(Object.entries(Q).map(([a, b]) => `${a} = ${b}`).join('\n'))}</textarea></label>`
          + `<div class="formfila"><label class="campo">Mellizos (núcleos de 4 créditos que se cursan de a dos en el periodo)<select id="ac-mell" ${edita ? '' : 'disabled'}>${[['abiertos', 'El segundo solo si su grupo abre'], ['true', 'Siempre los dos'], ['false', 'Uno por periodo']].map(([v, t]) => `<option value="${v}" ${String(S.mellizos ?? D.mellizos) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>`
          + `<label class="campo">Núcleos que se cursan sin grupo programado (uno por línea)<textarea id="ac-singrupo" rows="2" style="width:100%" ${edita ? '' : 'disabled'}>${esc(SG.join('\n'))}</textarea></label>`
          + `<label class="campo">Núcleos distintos que se dictan en un mismo grupo (uno por línea: nombre del grupo = núcleo; núcleo; …)<textarea id="ac-gcomp" rows="3" style="width:100%" ${edita ? '' : 'disabled'}>${esc(GCo.map(g => `${g.nombre} = ${g.nucleos.join('; ')}`).join('\n'))}</textarea></label>`; })()}
    </div>
    </div><div data-panel="valor" ${spAc() === 'valor' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Valor de matrícula</h2>
      <p class="nota">Incremento de matrícula: <b>${P(d.delPresupuesto?.price ?? S.price)}</b>. ${origenPres(d)}</p>
      ${tabla(['Unidad', 'Bruto por matrícula en el historial', 'Bruto facturado por matrícula (opcional)', 'Ajuste'], ['Sabaneta', 'Barranquilla'].map(u => { const h = d.base?.precios?.valores?.[u]?.bruto, f = S.valorFacturado?.[u]; return fila([u, h ? pesos(h) : '—', inp(`vf-${u}`, f ?? '', '1000'), h && f ? P(f / h - 1) : 'sin ajuste']); }))}
      <p class="nota">Si se escribe el bruto facturado por matrícula (estudiante-periodo) del año base, todos los valores de esa unidad se ajustan en esa proporción; el % de descuento no cambia. Vacío: se usa el historial. Si hay facturación por programa (abajo), esta se usa en su lugar.</p>
    </div>
    <div class="tarjeta"><h2>Facturación del año base por programa (sin ESIC)</h2>
      <p class="nota">Valor bruto y % de descuento por unidad, programa y jornada, medidos en la facturación del año base sin los estudiantes ESIC. Cada programa se cobra con su valor y su descuento; si la jornada tiene menos de 30 matrículas se usa la fila del programa (TODAS) y, si el programa no está, la de la unidad (TOTAL UNIDAD). Los estudiantes ESIC quedan por fuera: no abren grupos, no generan cátedra ni ingreso.</p>
      ${(() => { const T = S.preciosPrograma; if (!T) return '<p class="nota"><b>Sin tabla cargada:</b> el valor y el descuento salen del historial académico por unidad y jornada.</p>';
        const L = Object.entries(T).flatMap(([u, o]) => Object.entries(o).map(([k, v]) => { const [prog, jor] = k.split('|'); return { u, prog, jor, ...v }; }));
        return `<p class="nota">${L.length} filas cargadas.</p><details><summary>Ver la tabla</summary>${tabla(['Unidad', 'Programa', 'Jornada', 'Matrículas', 'Bruto por matrícula', 'Descuento'], L.map(x => fila([x.u, esc(x.prog), x.jor, n0(x.matriculas), pesos(x.bruto), P(x.descuento)])))}</details>`; })()}
      ${edita ? `<div class="formfila"><label class="campo">Cargar la facturación por programa (CSV: unidad, programa, jornada, matriculas, bruto_por_matricula, pct_descuento)<input type="file" id="ac-precprog" accept=".csv,.txt"></label>${S.preciosPrograma ? '<button type="button" class="btn" id="ac-precprog-quitar">Quitar la tabla</button>' : ''}</div>` : ''}
      <h3>Notas crédito</h3>
      <div class="formfila">${['Sabaneta', 'Barranquilla'].map(u => `<label class="campo">${u}: % del neto facturado${inp(`nc-${u}`, Math.round(((S.notasCredito || {})[u] ?? 0) * 10000) / 100, '0.01')}</label>`).join('')}</div>
      <p class="nota">Las notas crédito del año base (anulaciones y devoluciones de matrícula) como % del neto facturado sin ESIC. Se restan del ingreso neto.</p>
    </div>
    </div><div data-panel="planta" ${spAc() === 'planta' ? '' : 'hidden'}>
    <div class="tarjeta"><h2>Planta docente y asignación</h2>
      <p class="nota">IPC para cátedra y mentores: <b>${P(d.delPresupuesto?.ipc ?? S.ipc)}</b>. ${origenPres(d)}</p>
      <p class="nota">${d.entradas.planta.length ? `Planta cargada (${esc(d.cargas.planta?.nombre || '')}, ${fecha(d.cargas.planta?.actualizadoEn)}): tiempos completos equivalentes que continúan más nuevos: ${Object.entries(fte).map(([s, f]) => `${esc(s)} ${nf1.format(f)}`).join(' · ')}.` : 'Sin planta cargada: los grupos van todos a cátedra.'}</p>
      ${edita ? `<div class="formfila"><label class="campo">Planta docente por cargo y sede, o la nómina por cargo del presupuesto (CSV o Excel)<input type="file" id="ac-planta" accept=".xlsx,.csv,.txt"></label></div>
        <p class="nota">Columnas: sede (o proceso), cargo, dedicacion (1 o 0,5; si falta, «medio tiempo» en el cargo = 0,5), continuan, nuevos, vacantes. De la nómina por cargo se toman los procesos «Docentes…». No se guardan salarios.</p>` : ''}
      <div class="formfila">
        <label class="campo">Tradicional: grupos por TC al año${inp('as-trad', Ae.tradicional?.grupos_por_TC_anio ?? A0.tradicional.grupos_por_TC_anio, '1')}</label>
        <label class="campo">Vértice: grupos del día por TC al año${inp('as-dia', Ae.vertice?.grupos_dia_por_TC_anio ?? A0.vertice.grupos_dia_por_TC_anio, '1')}</label>
        <label class="campo">Vértice: núcleos liderados por TC al año${inp('as-noche', Ae.vertice?.nucleos_noche_por_TC_anio ?? A0.vertice.nucleos_noche_por_TC_anio, '1')}</label>
        <label class="campo"><input type="checkbox" id="as-vac" ${(Ae.incluir_vacantes ?? A0.incluir_vacantes) ? 'checked' : ''} ${edita ? '' : 'disabled'}> Contar las vacantes</label>
        <label class="campo"><input type="checkbox" id="as-nue" ${(Ae.incluir_nuevos ?? A0.incluir_nuevos) ? 'checked' : ''} ${edita ? '' : 'disabled'}> Contar los cargos nuevos</label>
      </div>
      ${edita ? '<div class="formfila"><button type="button" class="btn primario" id="ac-guardar-as">Guardar parámetros de asignación</button></div>' : ''}
    </div></div>`;
  c.querySelectorAll('[data-sp]').forEach(a => a.onclick = e => { e.preventDefault(); spAcVal = a.dataset.sp;
    c.querySelectorAll('[data-sp]').forEach(x => { if (x === a) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); });
    c.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== spAcVal; }); });
  if (!edita) return;
  const num = id => Number($('#' + id).value);
  $('#ac-subir').onclick = async e => {
    const roles = ['historial', 'planes', 'listado'].filter(r => $('#ac-' + r).files[0]), fs = roles.map(r => $('#ac-' + r).files[0]);
    if (!roles.includes('historial') || !roles.includes('planes')) return accion(async () => { throw new Error('Elija al menos la historia académica y los planes de estudio'); }).catch(() => {});
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Cargando…';
    const cab = { 'X-Archivos': encodeURIComponent(JSON.stringify(roles.map((r, i) => ({ rol: r, nombre: fs[i].name, tamano: fs[i].size })))) };
    try { await accion(() => api('POST', '/api/academica/base', new Blob(fs), { cab }), 'Base académica cargada'); await recargar(); }
    catch { b.disabled = false; b.textContent = 'Cargar'; }
  };
  $('#ac-planta').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { await accion(() => api('POST', '/api/academica/planta', f, { cab: { 'X-Nombre': encodeURIComponent(f.name) } }), 'Planta cargada'); await recargar(); } catch { e.target.value = ''; }
  };
  const guardar = async (tipo, cont, ok) => { try { await accion(() => api('PUT', `/api/academica/entradas/${tipo}`, cont), ok); await recargar(); } catch { /* aviso ya mostrado */ } };
  let tablaProg = S.preciosPrograma ?? null;
  const recoger = () => ({
    desercion: Object.fromEntries(JOR.map(j => [j, num(`des-${j}`) / 100])), perdida: Object.fromEntries(JOR.map(j => [j, num(`per-${j}`) / 100])),
    minimo: Object.fromEntries(JOR.map(j => [j, num(`min-${j}`)])),
    desercionNuevo: Object.fromEntries(['Sabaneta', 'Barranquilla'].map(u => [u, num(`ac-dn-${u}`) / 100])),
    pausa: num('ac-pausa') / 100, recuperacion: num('ac-recup') / 100, ventana: num('ac-ventana'), replicas: num('ac-replicas'),
    nocturnaBarranquillaPropia: $('#ac-bnprop').checked,
    hibridasJuntas: $('#ac-hibr').checked,
    mellizos: ({ true: true, false: false, abiertos: 'abiertos' })[$('#ac-mell').value],
    equivalencias: Object.fromEntries($('#ac-equiv').value.split('\n').map(l => l.split('=').map(x => x.trim())).filter(x => x.length === 2 && x[0] && x[1])),
    gruposCompartidos: $('#ac-gcomp').value.split('\n').map(l => l.split('=')).filter(x => x.length === 2 && x[0].trim()).map(([n, l]) => ({ nombre: n.trim(), nucleos: l.split(';').map(x => x.trim()).filter(Boolean) })).filter(g => g.nucleos.length >= 2),
    sinGrupo: $('#ac-singrupo').value.split('\n').map(x => x.trim()).filter(Boolean),
    calendario: (() => { const CD = d.porDefecto.supuestos.calendario, CA = S.calendario || CD; return { resolucion: CA.resolucion || CD.resolucion, periodos: CA.periodos.map((q, i) => ({ periodo: q.periodo, inicio: $(`#cp-${i}-a`).value, fin: $(`#cp-${i}-b`).value })) }; })(),
    posgrado: (() => { const D = d.porDefecto.supuestos.posgrado, G = { ...D, ...(S.posgrado || {}) };
      const fechas = (q, pre) => (Array.isArray(q.bloques) ? q.bloques.map((x, j) => ({ nombre: x.nombre, fecha: $(`#${pre}-f${j}`).value })).filter(x => x.fecha) : q.bloques);
      return { recuperacion: num('pg-rec') / 100, tope: num('pg-tope'), minimo: num('pg-min'),
        continuan: (G.continuan || D.continuan).map((q, i) => ({ ...q, inicio: $(`#pc-${i}-i`).value, bloques: fechas(q, `pc-${i}`) })),
        nuevas: (G.nuevas || D.nuevas).map((q, i) => ({ ...q, inicio: $(`#pn-${i}-i`).value, nucleos: num(`pn-${i}-n`), bloques: fechas(q, `pn-${i}`) })),
        desercionBloque: Object.fromEntries(TIPOS.map(t => [t, num(`pd-${t}`) / 100])), enCurso: Object.fromEntries(TIPOS.map(t => [t, num(`pe-${t}`)])), maxAnio: Object.fromEntries(TIPOS.map(t => [t, num(`px-${t}`)])) }; })(),
    regresoPorTiempo: TRAMOS.every((t, i) => $(`#rt-${i}`).value.trim()) ? Object.fromEntries(TRAMOS.map((t, i) => [t, num(`rt-${i}`) / 100])) : null,
    valorFacturado: Object.fromEntries(['Sabaneta', 'Barranquilla'].map(u => [u, $(`#vf-${u}`).value.trim() ? num(`vf-${u}`) : null])),
    preciosPrograma: tablaProg,
    notasCredito: Object.fromEntries(['Sabaneta', 'Barranquilla'].map(u => [u, num(`nc-${u}`) / 100]))
  });
  $('#ac-guardar-sup').onclick = () => guardar('supuestos', recoger(), 'Supuestos guardados');
  if ($('#ac-precprog')) $('#ac-precprog').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { tablaProg = tablaPreciosPrograma(await f.text()); } catch (err) { e.target.value = ''; return accion(async () => { throw err; }).catch(() => {}); }
    await guardar('supuestos', recoger(), 'Facturación por programa cargada');
  };
  if ($('#ac-precprog-quitar')) $('#ac-precprog-quitar').onclick = () => { tablaProg = null; guardar('supuestos', recoger(), 'Tabla quitada'); };
  if ($('#ac-medidos')) $('#ac-medidos').onclick = () => {
    const m = d.medidos;
    for (const j of JOR) { $(`#des-${j}`).value = pct(m.desercion[j]); $(`#per-${j}`).value = pct(m.perdida[j]); }
    $('#ac-pausa').value = pct(m.pausa); $('#ac-recup').value = pct(m.recuperacion);
    if (m.regresoPorTiempo) TRAMOS.forEach((t, i) => { $(`#rt-${i}`).value = pct(m.regresoPorTiempo[t]); });
  };
  $('#ac-def-sup').onclick = () => guardar('supuestos', {}, 'Supuestos de por defecto');
  $('#ac-guardar-as').onclick = () => guardar('asignacion', {
    incluir_vacantes: $('#as-vac').checked, incluir_nuevos: $('#as-nue').checked,
    tradicional: { grupos_por_TC_anio: num('as-trad') }, vertice: { grupos_dia_por_TC_anio: num('as-dia'), nucleos_noche_por_TC_anio: num('as-noche') }
  }, 'Parámetros guardados');
}
