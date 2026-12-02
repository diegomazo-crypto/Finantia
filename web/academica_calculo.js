/*
 * Planeación académica · «Cómo se calcula»: el paso a paso del ingreso, la asignación de tiempos completos
 * y el costo de docencia, con las cifras intermedias y de dónde sale cada una.
 */
import { M, P, esc, nf0, nf1 } from './comun.js';

const JOR = ['PD', 'PN', 'HN', 'HV', 'V', 'BD', 'BN'];
const n0 = v => (v == null || !isFinite(v) ? '—' : nf0.format(Math.round(v)));
const pesos = v => '$' + n0(v);
const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
const tabla = (cab, filas, pie = '', izqCab = [0]) => `<div class="tabla-cont"><table><thead><tr>${cab.map((c, i) => `<th class="${izqCab.includes(i) ? 'izq' : ''}">${c}</th>`).join('')}</tr></thead><tbody>${filas.join('')}${pie}</tbody></table></div>`;
const fila = (celdas, clase = '', izq = [0], extra = {}) => `<tr class="${clase}">${celdas.map((c, i) => `<td class="${[izq.includes(i) ? 'izq' : '', extra[i] || ''].join(' ').trim()}">${c}</td>`).join('')}</tr>`;
const caja = (titulo, formula, cuerpo) => `<div class="tarjeta"><h2>${titulo}</h2><p><b>${formula}</b></p>${cuerpo}</div>`;

export function vCalculo(c, r, d = {}) {
  const A = r.anioObjetivo, pa = r.parametrosAsignacion, K = r.costos, m = K.mentores, V = pa.vertice;

  /* 1. Ingreso: matrículas del año por unidad y jornada (suma de los periodos; valores promedio ponderados) */
  const ing = {};
  for (const f of r.ingreso.filas) {
    const o = (ing[`${f.unidad}|${f.jornada}`] ||= { unidad: f.unidad, jornada: f.jornada, mat: 0, bruto: 0, descuentos: 0, notas: 0, neto: 0, fuentes: {} });
    o.mat += f.matriculados; o.bruto += f.bruto; o.descuentos += f.descuentos; o.notas += f.notas || 0; o.neto += f.neto;
    for (const [k, n] of Object.entries(f.fuentes || {})) o.fuentes[k] = (o.fuentes[k] || 0) + n;
  }
  const filasIng = Object.values(ing).map(o => ({ ...o, valor: o.mat ? o.bruto / o.mat : 0, valorBase: o.mat ? o.bruto / o.mat / (1 + r.price) : 0, desc: o.bruto ? o.descuentos / o.bruto : 0 }))
    .sort((a, b) => a.unidad.localeCompare(b.unidad) || JOR.indexOf(a.jornada) - JOR.indexOf(b.jornada));
  /* «Base del valor»: la fuente principal en una línea corta y el resto, si lo hay, en una segunda línea pequeña */
  const base = o => { const t = Object.values(o.fuentes).reduce((s, x) => s + x, 0), fu = Object.entries(o.fuentes).filter(x => !t || x[1] / t >= 0.001).sort((a, b) => b[1] - a[1]);
    if (!fu.length) return '—';
    const cap = k => esc(k.charAt(0).toUpperCase() + k.slice(1)), [[k0, n0_], ...resto] = fu;
    return `${cap(k0)}${resto.length && t ? ` <span class="base-pct">${P(n0_ / t)}</span>` : ''}${resto.length ? `<small>${resto.map(([k, n]) => `+ ${esc(k)} ${t ? P(n / t) : ''}`).join(' · ')}</small>` : ''}`; };
  const totIng = u => { const xs = filasIng.filter(x => x.unidad === u); return fila([`Total ${u}`, n0(sum(xs, x => x.mat)), '', '', '', M(sum(xs, x => x.bruto)), '', M(sum(xs, x => x.descuentos)), M(sum(xs, x => x.notas)), M(sum(xs, x => x.neto))], 'total'); };
  const ingreso = caja(`1. Ingreso de matrículas ${A}`, 'Matrículas del año × valor por matrícula 2027 − descuento − notas crédito = ingreso neto',
    `<ol class="pasos">
      <li><b>Matrículas:</b> estudiantes matriculados en cada periodo de ${A} (promedio de ${r.replicas} réplicas de la simulación), sumados en los 5 periodos, sin ESIC. Cada matrícula es un núcleo de 8 semanas.</li>
      <li><b>Valor por matrícula 2026:</b> el bruto facturado por matrícula en 2026 sin ESIC de cada programa y jornada (Supuestos › Valor de matrícula). Si un programa tiene menos de 30 matrículas se usa el programa en todas las jornadas, luego la unidad y jornada, y luego la unidad. La columna muestra el promedio ponderado de los programas de cada jornada.</li>
      <li><b>Valor 2027</b> = valor 2026 × (1 + ${P(r.price)} de incremento de precio).</li>
      <li><b>Descuento:</b> el % facturado en 2026 por cada programa y jornada (becas, convenios, fundadores).</li>
      <li><b>Notas crédito:</b> el % del neto de cada sede en 2026.</li></ol>
    ${tabla(['Unidad · jornada', 'Matrículas ' + A, 'Valor 2026', 'Base del valor', 'Valor 2027', 'Ingreso bruto', 'Descuento', 'Descuentos', 'Notas crédito', 'Ingreso neto'],
      filasIng.map(x => fila([`${x.unidad} · ${x.jornada}`, n0(x.mat), pesos(x.valorBase), base(x), pesos(x.valor), M(x.bruto), P(x.desc), M(x.descuentos), M(x.notas), M(x.neto)], '', [0], { 3: 'base' })),
      [...new Set(filasIng.map(x => x.unidad))].map(totIng).join(''), [0, 3])}
    <p class="nota">Solo matrículas de núcleo de pregrado: no incluye derechos pecuniarios, ESIC ni otros ingresos. La unidad es la sede del estudiante: un estudiante de Barranquilla en virtual cuenta para Barranquilla. «Base del valor» dice de qué nivel sale el valor de la mayoría de las matrículas; debajo, en pequeño, los otros niveles que se usaron y su parte.</p>`);

  /* 2. Asignación de tiempos completos */
  const R = r.asignacion.resumen, fte = r.asignacion.fte;
  const regla = x => (x.modelo === 'Vértice' && x.sede === 'Sabaneta'
    ? `${nf1.format(x.tc)} TC × ${V.grupos_dia_por_TC_anio} = ${n0(x.capacidad.dia)} grupos del día (${V.jornadas_dia.join(', ')}); ${nf1.format(x.tc)} × ${V.nucleos_noche_por_TC_anio} = ${n0(x.capacidad.lider)} núcleos liderados (comunes de ${V.jornadas_noche_lider.join(', ')})`
    : `${nf1.format(x.tc)} TC × ${pa.tradicional.grupos_por_TC_anio} = ${n0(x.capacidad.grupos)} grupos al año`);
  const porPer = x => (x.capacidad.porPeriodo || x.capacidad.porPeriodoDia).join(' · ') + (x.capacidad.porPeriodoLider ? ` | liderados ${x.capacidad.porPeriodoLider.join(' · ')}` : '');
  const asignacion = caja(`2. Asignación de tiempos completos ${A}`, 'TC equivalentes × grupos por TC = cupos del año → se reparten en los 5 periodos → se asignan a los grupos proyectados',
    `<ol class="pasos">
      <li><b>TC equivalentes</b> por sede = (continúan + cargos nuevos${pa.incluir_vacantes ? ' + vacantes' : ''}) × dedicación (medio tiempo = 0,5), de la planta cargada: ${Object.entries(fte).map(([s, f]) => `${esc(s)} ${nf1.format(f)}`).join(' · ') || 'sin planta'}. Solo Sabaneta y Barranquilla dictan pregrado.</li>
      <li><b>Tradicional:</b> cada TC dicta ${pa.tradicional.grupos_por_TC_anio} grupos al año. En cada periodo toma primero los grupos de mayor costo de cátedra (tabla 3).</li>
      <li><b>Vértice (solo Sabaneta):</b> cada TC dicta ${V.grupos_dia_por_TC_anio} grupos del día al año (${V.jornadas_dia.join(', ')}, primero los de mayor costo) y lidera ${V.nucleos_noche_por_TC_anio} núcleos comunes al año en ${V.jornadas_noche_lider.join(' y ')} (primero los de más estudiantes). Los comunes de ${V.comunes_con_mentores.join(', ')} no pagan cátedra: los acompañan mentores; si el núcleo lo lidera un TC, no se pagan mentores.</li>
      <li><b>Barranquilla</b> siempre con el modelo tradicional.</li></ol>
    ${tabla(['Modelo · sede', 'Regla', 'Cupos por periodo', 'Grupos proyectados', 'Grupos con TC', 'Núcleos liderados', 'Cupos sin usar'],
      R.map(x => fila([`${x.modelo} · ${esc(x.sede)}`, regla(x), porPer(x), n0(x.grupos), n0(x.planta), n0(x.lideradosTC), n0(x.capacidadSinUsar)], '', [0, 1])))}
    <p class="nota">Cupos sin usar: en ese periodo no había más grupos elegibles (en Vértice, grupos del día con cátedra o comunes de la noche y virtuales).</p>`);

  /* 3. Costo por grupo y mentores */
  const costos = caja('3. Costo por grupo de cátedra y de mentores', `Costo por grupo ${A} = cátedra de Registro 2026 ÷ grupos con cátedra × (1 + IPC ${P(K.ipc)})`,
    `<p class="nota">Sale de la programación 2027 de Registro que usa el presupuesto (hoja Docencia2027): grupos por jornada y tipo de núcleo, qué parte dicta la planta y cuánto cuesta la cátedra del resto, a precios 2026.</p>
    ${tabla(['Jornada · tipo', 'Grupos Registro', 'Estudiantes Registro', 'Grupos con cátedra', 'Cátedra 2026', 'Costo por grupo 2026', 'Costo por grupo ' + A],
      K.filas.map(x => fila([`${x.jornada} · ${x.tipo}`, n0(x.grupos), n0(x.estudiantes), n0(x.gruposCatedra), M(x.catedraTradicional), pesos(x.costoGrupo2026), pesos(x.costoGrupo)])))}
    <h3>Mentores de Vértice</h3>
    <p>${n0(m.equipos)} equipos × ${m.horas} horas × ${pesos(m.tarifa)} = ${M(m.total2026)} en 2026 ÷ ${n0(m.estudiantesComunes)} estudiantes de núcleos comunes en ${V.comunes_con_mentores.join(', ')} (Registro) = ${pesos(m.porEstudiante2026)} por estudiante-núcleo; × (1 + ${P(K.ipc)}) = <b>${pesos(m.porEstudiante)}</b> en ${A}.</p>`);

  /* 4. Costo de docencia por modelo */
  const pt = [...r.asignacion.porTipo].sort((a, b) => a.modelo.localeCompare(b.modelo) || a.sede.localeCompare(b.sede) || JOR.indexOf(a.jornada) - JOR.indexOf(b.jornada) || a.tipo.localeCompare(b.tipo));
  const totM = mo => { const xs = pt.filter(x => x.modelo === mo); return fila([`Total ${mo}`, '', n0(sum(xs, x => x.grupos)), n0(sum(xs, x => x.planta)), n0(sum(xs, x => (x.mentor ? 0 : x.catedraGrupos))), '', M(sum(xs, x => x.catedra)), '', M(sum(xs, x => x.mentores)), M(sum(xs, x => x.catedra + x.mentores))], 'total'); };
  const docencia = caja(`4. Costo de docencia ${A} por modelo`, '(Grupos − grupos con TC) × costo por grupo = cátedra · estudiantes de comunes con mentores no liderados × costo por estudiante = mentores',
    tabla(['Modelo · sede · jornada · tipo', 'Estudiantes', 'Grupos', 'Con TC', 'Con cátedra', 'Costo por grupo', 'Cátedra', 'Liderados por TC', 'Mentores', 'Cátedra + mentores'],
      pt.map(x => fila([`${x.modelo} · ${esc(x.sede)} · ${x.jornada} · ${x.tipo}${x.mentor ? ' (mentores)' : ''}`, n0(x.estudiantes), n0(x.grupos), n0(x.planta), x.mentor ? '0 (mentores)' : n0(x.catedraGrupos), x.mentor ? 'sin cátedra' : pesos(x.costoGrupo), M(x.catedra), n0(x.lideradosTC), M(x.mentores), M(x.catedra + x.mentores)])),
      ['Tradicional', 'Vértice'].map(totM).join('')) +
    `<p class="nota">Costo de prestación del servicio = cátedra + mentores + planta (TC) + otros costos de prestación. La planta y los otros costos son iguales en los dos modelos y salen del presupuesto; ${d.prestacion ? 'se suman en el paso 5' : 'se ven en el paso 5 solo con acceso al detalle sensible'}.</p>`);

  /* 5. Costo de prestación completo (solo con el detalle sensible) */
  let completo = '';
  const pr = d.prestacion;
  if (pr) {
    const filas = [];
    for (const sede of ['Sabaneta', 'Barranquilla']) {
      const u = pr.unidades[sede]; if (!u) continue;
      const otros = sum(u.otros, o => o.valor);
      for (const mo of ['Tradicional', 'Vértice']) {
        const x = r.asignacion.resumen.find(y => y.modelo === mo && y.sede === sede); if (!x) continue;
        const total = x.catedra + x.mentores + u.catedraNoProgramada + u.planta + otros;
        filas.push(fila([`${mo} · ${sede}`, M(x.catedra), M(x.mentores), M(u.catedraNoProgramada), M(u.planta), M(otros), M(total), M(u.cpsPresupuesto), M(total - u.cpsPresupuesto)]));
      }
    }
    const det = ['Sabaneta', 'Barranquilla'].filter(s2 => pr.unidades[s2]).map(s2 => `${s2}: ${pr.unidades[s2].otros.map(o => `${esc(o.nombre)} ${M(o.valor)}`).join(' · ') || 'sin otros costos'}`).join('<br>');
    completo = caja(`5. Costo de prestación completo ${A}`, 'Cátedra proyectada + mentores + cátedra no programada + planta + otros costos = costo de prestación',
      `<p class="nota">Planta, cátedra no programada y otros costos: totales por unidad del presupuesto, escenario Moderado, versión V${esc(pr.version.numero)} «${esc(pr.version.nombre)}» (${pr.version.estado === 'APROBADA' ? 'aprobada' : 'la más reciente'}). Son iguales en los dos modelos. Visible solo con acceso al detalle sensible.</p>
      ${tabla(['Modelo · sede', 'Cátedra proyectada', 'Mentores', 'Cátedra no programada', 'Planta', 'Otros costos', 'Costo de prestación', 'En el presupuesto', 'Diferencia'], filas)}
      <p class="nota"><b>Cátedra no programada</b>: la del presupuesto que no sale de la programación de grupos (cátedra total − cátedra programada). <b>Planta</b>: nómina del bloque de prestación del servicio. <b>Otros costos</b> por línea del presupuesto:<br>${det}</p>
      <p class="nota">La virtual (V) se carga a Sabaneta, como en el presupuesto. «En el presupuesto» es el costo de prestación de la unidad en esa versión (incluye la cátedra con Vértice que calculó el presupuesto).</p>`);
  }
  c.innerHTML = ingreso + asignacion + costos + docencia + completo;
}
