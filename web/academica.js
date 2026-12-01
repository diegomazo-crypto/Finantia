/*
 * Finantia 2.0 · módulo de Planeación académica (aparte: no afecta el Presupuesto).
 *
 * Proyecta la programación de pregrado por periodo, jornada y núcleo desde la base académica de Registro
 * (sin datos personales), asigna los tiempos completos con el modelo tradicional y con Vértice, y calcula
 * el ingreso de matrículas. Las entradas (base, planta docente, supuestos y parámetros) se recargan aquí.
 */
import { $, M, P, accion, api, app, esc, fecha, modulo, nf0, nf1 } from './comun.js';
import { libroXlsx } from './xlsx.js';
import { vCalculo } from './academica_calculo.js';

const JOR = ['PD', 'PN', 'HN', 'HV', 'V', 'BD', 'BN'];
const JOR_N = { PD: 'Presencial diurna', PN: 'Presencial nocturna', HN: 'Híbrida nocturna', HV: 'Híbrida virtual', V: 'Virtual', BD: 'Barranquilla diurna', BN: 'Barranquilla nocturna' };
const VISTAS = [['resumen', 'Resumen'], ['programacion', 'Programación'], ['tc', 'Tiempos completos'], ['ingreso', 'Ingreso'], ['calculo', 'Cómo se calcula'], ['supuestos', 'Supuestos y archivos']];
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
      <p class="nota">Módulo aparte para evaluar: no cambia el presupuesto. ${d.base ? `Base académica al periodo ${esc(d.base.periodoActual)} (${n0(d.base.resumen?.estudiantes)} estudiantes de pregrado con núcleos pendientes).` : ''}</p></div></div>
    ${`<nav class="pestanas" aria-label="Vistas">${VISTAS.map(([k, t]) => `<a href="#/academica" data-vista="${k}" ${k === est.vista ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`}
    <section id="ac-cuerpo"></section>`;
  app.querySelectorAll('[data-vista]').forEach(a => a.onclick = e => { e.preventDefault(); est.vista = a.dataset.vista; pantallaAcademica(); });
  const c = $('#ac-cuerpo');
  if (est.vista === 'supuestos') return vSupuestos(c, d, mod);
  if (!r) {
    c.innerHTML = `<div class="tarjeta"><h2>Falta cargar la base académica</h2>
      <p>Esta vista se llena cuando se carga la base de estudiantes. En <a href="#/academica" data-ir="supuestos">Supuestos y archivos</a>, en «Cargar una base nueva»:</p>
      <ol class="pasos"><li>Historial de estudiantes activos (Excel de Registro).</li><li>Planes de estudio (Excel).</li><li>Listado de matrícula con sede y jornada (el Excel de pregrado; se toma la hoja del listado).</li><li>Pulse «Cargar». Tarda unos segundos.</li></ol>
      <p class="nota">Para la asignación de tiempos completos cargue también la planta docente (o la nómina por cargo del presupuesto) en la misma pestaña.</p></div>`;
    c.querySelector('[data-ir]').onclick = e => { e.preventDefault(); est.vista = 'supuestos'; pantallaAcademica(); };
    return;
  }
  if (est.vista === 'programacion') return vProgramacion(c, r);
  if (est.vista === 'tc') return vTC(c, r, d);
  if (est.vista === 'ingreso') return vIngreso(c, r);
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
      <div class="kpi"><small>Grupos ${A}</small><b>${n0(r.rango.mediana)}</b><small>entre ${n0(r.rango.min)} y ${n0(r.rango.max)} en ${r.replicas} réplicas</small></div>
      <div class="kpi"><small>Ingreso neto de matrículas ${A}</small><b>${M(neto)}</b><small>solo núcleos de pregrado</small></div>
      <div class="kpi"><small>Cátedra + mentores ${A}</small><b>${M(res('Vértice'))}</b><small>Vértice · tradicional ${M(res('Tradicional'))}</small></div>
    </div>
    <div class="tarjeta"><h2>Estudiantes y grupos por periodo</h2>
      <p class="nota">Estudiantes: promedio de ${r.replicas} réplicas de la simulación. Núcleos y grupos: la réplica mediana en grupos de ${A}, para que los grupos sean enteros.</p>
      ${tabla(['Periodo', 'Matriculados', 'En reserva', 'Graduados', 'Desertores', 'Estudiante-núcleo', 'Grupos'], r.porPeriodo.map(p => fila([p.periodo, n0(p.matriculados), n0(p.reserva), n0(p.graduados), n0(p.desertores), n0(p.estNucleo), n0(p.grupos)])))}
    </div>
    <div class="tarjeta"><h2>${A} por jornada</h2>
      ${tabla(['Jornada', 'Estudiante-núcleo', 'Grupos', 'Estudiantes por grupo'], JOR.filter(j => porJ[j]).map(j => fila([`${j} · ${JOR_N[j]}`, n0(porJ[j].est), n0(porJ[j].grupos), nf1.format(porJ[j].est / porJ[j].grupos)])))}
      ${r.alternas.length ? `<p class="nota">Estudiantes que toman el núcleo en otra jornada porque en la suya no abre (${A}): ${n0(r.alternas.filter(a => a.periodo.startsWith(A + '-')).reduce((s, a) => s + a.estudiantes, 0))}.</p>` : ''}
    </div>`;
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
function vIngreso(c, r) {
  const U = r.ingreso.porUnidad, A = r.anioObjetivo;
  c.innerHTML = `<div class="tarjeta"><h2>Ingreso de matrículas de pregrado ${A}</h2>
    ${tabla(['Unidad', 'Matrículas', 'Ingreso bruto', 'Descuentos', 'Ingreso neto'], Object.entries(U).map(([u, x]) => fila([u, n0(x.matriculados), M(x.bruto), M(x.descuentos), M(x.neto)])))}
    <p class="nota">Valor por matrícula = promedio del último año del historial por unidad y jornada del estudiante (con menos de 30 matrículas, el de la unidad) × (1 + ${P(r.price)}). Descuento = el de ese promedio. Solo matrículas de núcleo: no incluye derechos pecuniarios, ESIC ni otros ingresos; la virtual de un estudiante de Barranquilla va a Barranquilla.</p></div>
    <div class="tarjeta"><h2>Por periodo y jornada</h2>
    ${tabla(['Periodo · unidad · jornada', 'Matrículas', 'Valor', 'Descuento', 'Fuente del valor', 'Ingreso neto'], r.ingreso.filas.map(f => fila([`${f.periodo} · ${f.unidad} · ${f.jornada}`, n0(f.matriculados), n0(f.valor), P(f.descuento), f.fuente, M(f.neto)])))}</div>`;
}

/* ------------------------------------------------------------------ supuestos y archivos */
function notaTasas(t) {
  if (!t) return '<p class="nota">Tasas por periodo de 8 semanas. Sin base cargada no hay tasas medidas.</p>';
  if (t.metodo === 'historia') return `<p class="nota">Tasas por periodo de 8 semanas. «Medida» sale de la historia completa: estudiantes que entraron desde ${esc(t.ingresoDesde)} (planes de estudio nuevos), periodos ${esc(t.desde)} a ${esc(t.hasta)} (${t.periodos} periodos cerrados). Deserta: su última nota es de ese periodo y está retirado sin haber completado el plan. Ausente: no aprueba nada en el periodo siguiente sin haber desertado (pausa o pérdida de lo cursado). Regresa: de los ausentes, los que vuelven al periodo después. ${t.periodoListado ? `Pérdida: con el listado de matrícula (${esc(t.periodoListado)}), la proporción de estudiantes vigentes que no aprobó el núcleo.` : 'La pérdida no se puede medir sin el listado: la historia solo trae núcleos aprobados.'}</p>`;
  return `<p class="nota">Tasas por periodo de 8 semanas. «Medida» sale de la base: deserción y pérdida de quienes estaban en el listado de matrícula (${esc(t.periodoListado)}, ${t.periodos} periodos hasta hoy).</p>`;
}

function vSupuestos(c, d, mod) {
  const edita = mod?.editar, S = { ...d.porDefecto.supuestos, ...d.entradas.supuestos }, A0 = d.porDefecto.asignacion, Ae = d.entradas.asignacion;
  const T = d.base?.tasas?.por || {}, H = d.base?.tasas?.metodo === 'historia';
  const inp = (id, v, paso = '0.1') => `<input class="inp-num" type="number" step="${paso}" id="${id}" value="${v}" ${edita ? '' : 'disabled'}>`;
  const pct = v => Math.round(v * 1000) / 10;
  const fte = {}; for (const p of d.entradas.planta) fte[p.sede] = (fte[p.sede] || 0) + ((+p.continuan || 0) + (+p.nuevos || 0)) * (+p.dedicacion || 0);
  c.innerHTML = `
    <div class="tarjeta"><h2>Base académica</h2>
      ${d.bases.length ? tabla(['Archivos', 'Periodo en curso', 'Estudiantes', 'En reserva', 'Cargada'], d.bases.slice(0, 5).map((b, i) => fila([esc(b.nombre) + (i ? '' : ' <small>(en uso)</small>'), esc(b.resumen.periodoActual), n0(b.resumen.estudiantes), n0(b.resumen.reserva), `${fecha(b.cargadoEn)} · ${esc(b.cargadoPor)}`]))) : '<p class="nota">Todavía no hay base cargada.</p>'}
      ${edita ? `<h3>Cargar una base nueva</h3><div class="formfila">
        <label class="campo">Historia académica (Excel: la completa, con retirados, o la de los activos)<input type="file" id="ac-historial" accept=".xlsx,.csv"></label>
        <label class="campo">Planes de estudio (Excel)<input type="file" id="ac-planes" accept=".xlsx,.csv"></label>
        <label class="campo">Listado de matrícula (opcional si la historia trae SEDE, MODALIDAD y JORNADA)<input type="file" id="ac-listado" accept=".xlsx,.csv"></label>
        <button type="button" class="btn primario" id="ac-subir">Cargar</button></div>
        <p class="nota">Los archivos se leen en el servidor y no se guardan: solo queda la base sin documentos ni nombres (programa, estado, núcleos pendientes y jornada de cada estudiante), las tasas medidas y el valor promedio de matrícula.</p>` : ''}
    </div>
    <div class="tarjeta"><h2>Supuestos de la proyección</h2>
      ${notaTasas(d.base?.tasas)}
      ${tabla(['Jornada', 'Deserción %', 'Medida', 'Pérdida %', 'Medida', ...(H ? ['Ausente al siguiente', 'Regresa al siguiente'] : []), 'Tope de grupo', 'Mínimo para abrir'], JOR.map(j => fila([`${j} · ${JOR_N[j]}`,
        inp(`des-${j}`, pct(S.desercion[j])), T[j] ? P(T[j].desercion) : '—', inp(`per-${j}`, pct(S.perdida[j])), T[j]?.perdida != null ? P(T[j].perdida) : '—',
        ...(H ? [T[j] ? P(T[j].ausencia) : '—', T[j]?.regreso != null ? P(T[j].regreso) : '—'] : []), inp(`tope-${j}`, S.tope[j], '1'), inp(`min-${j}`, S.minimo[j], '1')])))}
      ${H ? `<p class="nota">Medido por unidad: Sabaneta deserción ${P(T.Sabaneta?.desercion)}, ausencia ${P(T.Sabaneta?.ausencia)}, regreso ${P(T.Sabaneta?.regreso)} · Barranquilla deserción ${P(T.Barranquilla?.desercion)}, ausencia ${P(T.Barranquilla?.ausencia)}, regreso ${P(T.Barranquilla?.regreso)} · Total deserción ${P(T.Total?.desercion)}, ausencia ${P(T.Total?.ausencia)}, regreso ${P(T.Total?.regreso)}.</p>` : ''}
      ${H && d.medidos && edita ? `<p class="nota">Con las tasas medidas: deserción por jornada la medida; pausa ${P(d.medidos.pausa)} (la ausencia medida menos la parte que explica la pérdida); recuperación ${P(d.medidos.recuperacion)} (el regreso medido). <button type="button" class="btn" id="ac-medidos">Usar las tasas medidas</button> (llena los campos; revise y guarde).</p>` : ''}
      <div class="formfila">
        <label class="campo">Reserva (pausa) por periodo %${inp('ac-pausa', pct(S.pausa))}</label>
        <label class="campo">Recuperación por periodo %${H ? '' : ' (ESTIMADO, no medido)'}${inp('ac-recup', pct(S.recuperacion))}</label>
        <label class="campo">Núcleos pendientes que puede tomar (ventana)${inp('ac-ventana', S.ventana, '1')}</label>
        <label class="campo">Réplicas${inp('ac-replicas', S.replicas, '1')}</label>
        <label class="campo">Incremento de precio %${inp('ac-price', pct(S.price))}</label>
        <label class="campo">IPC para cátedra y mentores %${inp('ac-ipc', pct(S.ipc))}</label>
      </div>
      <h3>Nuevos por intake (periodos 1 a 5)</h3>
      ${tabla(['Unidad', 'P1', 'P2', 'P3', 'P4', 'P5'], ['Sabaneta', 'Barranquilla'].map(u => fila([u, ...S.metas[u].map((v, i) => inp(`meta-${u}-${i}`, v, '1'))])))}
      <p class="nota">Por defecto, las metas del escenario Moderado del presupuesto.</p>
      ${edita ? '<div class="formfila"><button type="button" class="btn primario" id="ac-guardar-sup">Guardar supuestos</button><button type="button" class="btn" id="ac-def-sup">Volver a los de por defecto</button></div>' : ''}
    </div>
    <div class="tarjeta"><h2>Planta docente y asignación</h2>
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
    </div>`;
  if (!edita) return;
  const num = id => Number($('#' + id).value);
  $('#ac-subir').onclick = async e => {
    const roles = ['historial', 'planes', 'listado'].filter(r => $('#ac-' + r).files[0]), fs = roles.map(r => $('#ac-' + r).files[0]);
    if (!roles.includes('historial') || !roles.includes('planes')) return accion(async () => { throw new Error('Elija al menos la historia académica y los planes de estudio'); }).catch(() => {});
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Cargando…';
    const cab = { 'X-Archivos': encodeURIComponent(JSON.stringify(roles.map((r, i) => ({ rol: r, nombre: fs[i].name, tamano: fs[i].size })))) };
    try { await accion(() => api('POST', '/api/academica/base', new Blob(fs), { cab }), 'Base académica cargada'); est.vista = 'resumen'; await pantallaAcademica(); }
    catch { b.disabled = false; b.textContent = 'Cargar'; }
  };
  $('#ac-planta').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { await accion(() => api('POST', '/api/academica/planta', f, { cab: { 'X-Nombre': encodeURIComponent(f.name) } }), 'Planta cargada'); await pantallaAcademica(); } catch { e.target.value = ''; }
  };
  const guardar = async (tipo, cont, ok) => { try { await accion(() => api('PUT', `/api/academica/entradas/${tipo}`, cont), ok); await pantallaAcademica(); } catch { /* aviso ya mostrado */ } };
  $('#ac-guardar-sup').onclick = () => guardar('supuestos', {
    desercion: Object.fromEntries(JOR.map(j => [j, num(`des-${j}`) / 100])), perdida: Object.fromEntries(JOR.map(j => [j, num(`per-${j}`) / 100])),
    tope: Object.fromEntries(JOR.map(j => [j, num(`tope-${j}`)])), minimo: Object.fromEntries(JOR.map(j => [j, num(`min-${j}`)])),
    pausa: num('ac-pausa') / 100, recuperacion: num('ac-recup') / 100, ventana: num('ac-ventana'), replicas: num('ac-replicas'), price: num('ac-price') / 100, ipc: num('ac-ipc') / 100,
    metas: Object.fromEntries(['Sabaneta', 'Barranquilla'].map(u => [u, [0, 1, 2, 3, 4].map(i => num(`meta-${u}-${i}`))]))
  }, 'Supuestos guardados');
  if ($('#ac-medidos')) $('#ac-medidos').onclick = () => {
    const m = d.medidos;
    for (const j of JOR) { $(`#des-${j}`).value = pct(m.desercion[j]); $(`#per-${j}`).value = pct(m.perdida[j]); }
    $('#ac-pausa').value = pct(m.pausa); $('#ac-recup').value = pct(m.recuperacion);
  };
  $('#ac-def-sup').onclick = () => guardar('supuestos', {}, 'Supuestos de por defecto');
  $('#ac-guardar-as').onclick = () => guardar('asignacion', {
    incluir_vacantes: $('#as-vac').checked, incluir_nuevos: $('#as-nue').checked,
    tradicional: { grupos_por_TC_anio: num('as-trad') }, vertice: { grupos_dia_por_TC_anio: num('as-dia'), nucleos_noche_por_TC_anio: num('as-noche') }
  }, 'Parámetros guardados');
}
