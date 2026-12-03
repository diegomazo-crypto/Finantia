/*
 * Finantia 2.0 · pestañas con información sensible del presupuesto: nómina por cargo y
 * evaluación del presupuesto del equipo (solo 2027). Las ven solo quienes tienen el detalle
 * sensible del módulo Presupuesto; el servidor lo vuelve a revisar en cada llamada.
 */
import { $, M, Mn, accion, api, cls, esc, fecha, modulo, nf0, nf1 } from './comun.js';
import { libroXlsx } from './xlsx.js';
import { planNomina, MODOS, smmlv2027 } from '/motor/nomina.js';
import { DEFAULTS, crearModelo } from '/motor/index.js';
import { valorPartida, cifrasLectura, cambiosLectura } from '/motor/partidas.js';

const RUBROS_NOMINA = [['PRESTACION', '4.1 Prestación de servicios'], ['ADM_ACADEMICA', '4.2 Administración académica'], ['UNIDADES', '4.3 Unidades de negocio'], ['VENTAS', '4.4 Ventas'],
  ['TECNOLOGIA', '6.1 Tecnología'], ['CORPORATIVO', '6.2 Corporativo'], ['ADMINISTRATIVOS', '6.3 Administrativo'], ['DIRECCION', '6.4 Dirección institucional']];
const NOMBRE_RUBRO = Object.fromEntries(RUBROS_NOMINA);
const clsM = x => cls(Math.round(x / 1e6));
/* Diferencia con flecha y signo (no solo color): ▲ el equipo está por encima, ▼ por debajo */
const dif = x => { const m = Math.round((x || 0) / 1e6); return `${m > 0 ? '▲ ' : m < 0 ? '▼ ' : ''}${m > 0 ? '+' : ''}${Mn(x)}`; };
/*
 * Lecturas de la evaluación: primera línea = titular; líneas con «- » = viñetas. Los textos viejos (en prosa) se parten:
 * la primera frase es el titular y cada frase siguiente una viñeta.
 */
function rico(t) {
  t = String(t || '').replace(/\*\*/g, '').trim();
  if (!t) return '';
  let lineas = t.split(/\n+/).map(x => x.trim()).filter(Boolean);
  if (!lineas.some(x => /^[-•·]\s/.test(x))) {
    const fr = t.split(/(?<=[.;])\s+(?=[A-ZÁÉÍÓÚÑ¿(«$−+\d])/).map(x => x.trim()).filter(Boolean);
    lineas = fr.length > 1 ? [fr[0], ...fr.slice(1).map(x => '- ' + x)] : lineas;
  }
  let h = '', ul = false;
  for (const l of lineas) {
    const b = /^[-•·]\s+/.test(l);
    if (b && !ul) { h += '<ul>'; ul = true; } else if (!b && ul) { h += '</ul>'; ul = false; }
    const x = esc(l.replace(/^[-•·]\s+/, ''));
    /* «Acción:» y «Decisión:» resaltados con texto en negrita, no con color */
    h += b ? `<li>${x.replace(/^(Acción|Decisión|Causa|Efecto):/, '<b>$1:</b>')}</li>` : `<p class="tit">${x}</p>`;
  }
  return `<div class="rico">${h}${ul ? '</ul>' : ''}</div>`;
}
const n1 = x => (Number.isInteger(x) ? nf0 : nf1).format(x);
const descargar = (nombre, blob) => {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = nombre; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const PLANTILLA = [['rubro', 'proceso', 'cargo', 'continuan', 'nuevos', 'vacantes', 'salario_2026', 'salario_2027', 'costo_anual'],
  ['4.1', 'Docentes Tiempo Completo Pregrado', 'Profesor tiempo completo', 20, 2, 1, 9000000, 9540000, 3200000000]];

/* =========================================================
   NÓMINA POR CARGO
   ========================================================= */
export async function vNomina(c, v, escenario, ctx = {}) {
  const mod = modulo('PRESUPUESTO'), anio = v.ejercicio;
  let d;
  try { d = await api('GET', `/api/presupuesto/ejercicios/${anio}/nomina`); }
  catch (e) { c.innerHTML = `<div class="tarjeta"><h2>Nómina por cargo ${anio}</h2><p class="nota neg">${esc(e.message)}</p></div>`; return; }
  const filas = d.filas || [], R = v.resultados[escenario];
  /* La nómina del modelo en 4.1 incluye la cátedra, que no es nómina por cargo: se descuenta para comparar. */
  const nomModelo = k => (R.eerr['n_' + k] || 0) - (k === 'PRESTACION' ? R.tot.C || 0 : 0);
  const totModelo = RUBROS_NOMINA.reduce((s, [k]) => s + nomModelo(k), 0);
  const porRubro = RUBROS_NOMINA.map(([k, t]) => {
    const fs = filas.filter(f => f.rubro === k);
    const procesos = [...new Set(fs.map(f => f.proceso))].map(p => {
      const cs = fs.filter(f => f.proceso === p);
      return { proceso: p, cargos: cs, ...sumar(cs) };
    });
    return { k, t, procesos, ...sumar(fs) };
  });
  const tot = sumar(filas);
  const subir = mod.editar ? `<h3>${d.carga ? 'Reemplazar la nómina' : 'Subir la nómina'}</h3>
    <p class="nota"><b>Plan por persona (como en la 1.0):</b> suba dos archivos, uno después del otro y en cualquier orden: el plan del equipo (Cedula, Nombre colaborador, Centro de costos, Salario 2027, Costo anual, Area, Item informe, Nodo) y la base de nómina (Documento, Nombre, Cargo, Salario). Se cruzan por cédula: de la base salen el cargo y el salario 2026; quien no está en la base cuenta como cargo nuevo; sin salario 2027, con costo es una bolsa y sin costo una vacante. También sirve el Excel del modelo (hoja Nomina2027). El sistema clasifica a cada persona, calcula su costo y permite aplicar la nómina a la versión. <b>O por cargo:</b> un Excel o CSV con una fila por cargo y las columnas rubro, proceso, cargo, continuan, nuevos, vacantes, salario_2026 y salario_2027 (salario mensual sumado de las personas del cargo) y costo_anual (pesos). El costo anual sigue la regla del modelo: el incremento rige desde el 1 de abril (enero a marzo con el salario 2026), salvo el salario mínimo y el integral, que se ajustan desde el 1 de enero. Puede traer las columnas cedula y nombre (o nombres y apellidos) de cada persona, para la auditoría contable; correos y teléfonos se ignoran. Todo se guarda cifrado y solo lo ve quien tiene el detalle sensible; la carga anterior se retira y su contenido se borra.</p>
    <form class="formfila" id="subir-nomina"><label class="campo">Archivo Excel o CSV (máximo 15 MB)<input type="file" name="f" required accept=".xlsx,.csv,.txt"></label>
      <button class="btn primario" type="submit" ${d.activa ? '' : 'disabled'}>Subir</button> <button class="btn" type="button" id="plantilla">Descargar plantilla</button></form>` : '';
  c.innerHTML = `<div class="tarjeta"><h2>Nómina por cargo ${anio}</h2>
    <p class="nota">Información sensible: la ven solo quienes tienen el detalle de nómina en el módulo Presupuesto. Cada consulta queda en la bitácora. No se envía al asistente de Preguntas.</p>
    ${(d.avisos || []).map(a => `<p class="nota neg">${esc(a)}</p>`).join('')}
    ${d.activa ? '' : '<p class="nota neg">La carga de nómina no está activa en este servidor: falta la llave de cifrado (variable FINANTIA_LLAVE_NOMINA, 32 bytes en base64). En Render se agrega en Environment del servicio.</p>'}
    ${d.error ? `<p class="nota neg">${esc(d.error)} ${mod.editar ? 'Retire la carga o suba el archivo de nuevo: la carga nueva la reemplaza.' : ''}</p>` : ''}
    ${d.carga ? `<p class="nota">Archivo vigente: <b>${esc(d.carga.nombre)}</b>, subido por ${esc(d.carga.subidoPor)} el ${fecha(d.carga.subidoEn)}. ${nf0.format(d.carga.filas)} cargos, ${n1(d.carga.personas)} personas, costo anual ${M(d.carga.costoTotal)}.
      ${mod.editar ? ` <button class="btn peligro" type="button" id="retirar-nomina" data-id="${d.carga.id}">Retirar</button>` : ''}</p>` : '<p class="nota">Todavía no hay nómina cargada para este ejercicio.</p>'}
    ${subir}</div>
    ${d.personas ? '<div class="tarjeta" id="plan-personas"></div>' : ''}
    ${d.carga ? `<div class="tarjeta"><h3>Nómina cargada frente a la versión · ${escenario}</h3>
      <p class="nota">Millones de pesos. La nómina de la versión es la que lleva cada rubro del estado de resultados en esta versión; en 4.1 no incluye la cátedra (${Mn(R.tot.C)} M), que no se carga por cargo.</p>
      <div class="tabla-cont"><table><thead><tr><th>Rubro</th><th>Personas</th><th>Nómina cargada</th><th>Nómina en la versión</th><th>Diferencia</th></tr></thead><tbody>
      ${porRubro.filter(r => r.costo || nomModelo(r.k)).map(r => { const m = nomModelo(r.k); return `<tr><td>${esc(r.t)}</td><td>${n1(r.personas)}</td><td>${Mn(r.costo)}</td><td>${Mn(m)}</td><td class="${clsM(r.costo - m)}">${Mn(r.costo - m)}</td></tr>`; }).join('')}
      <tr class="total"><td>Total</td><td>${n1(tot.personas)}</td><td>${Mn(tot.costo)}</td><td>${Mn(totModelo)}</td><td class="${clsM(tot.costo - totModelo)}">${Mn(tot.costo - totModelo)}</td></tr>
      </tbody></table></div></div>
    ${d.personas ? '' : `<div class="tarjeta"><h3>Detalle por rubro, proceso y cargo</h3>
      <p class="nota">Pesos. Toque un proceso para ver sus cargos.</p>
      <div class="tabla-cont"><table id="t-nomina"><thead><tr><th>Rubro · proceso · cargo</th><th>Continúan</th><th>Nuevos</th><th>Vacantes</th><th>Salario mensual ${anio} (suma del cargo)</th><th>Costo anual</th></tr></thead><tbody>
      ${porRubro.filter(r => r.procesos.length).map(r => `<tr class="sub"><td>${esc(r.t)}</td><td>${n1(r.continuan)}</td><td>${n1(r.nuevos)}</td><td>${n1(r.vacantes)}</td><td></td><td>${nf0.format(r.costo)}</td></tr>
        ${r.procesos.map((p, j) => { const id = `${r.k}-${j}`; return `<tr class="det"><td><button type="button" class="enlace" data-abrir="${id}" aria-expanded="false">▸ ${esc(p.proceso)}</button></td><td>${n1(p.continuan)}</td><td>${n1(p.nuevos)}</td><td>${n1(p.vacantes)}</td><td></td><td>${nf0.format(p.costo)}</td></tr>
          ${p.cargos.map(x => `<tr class="cargo" data-de="${id}" hidden><td>${esc(x.cargo)}${x.nombre || x.cedula ? `<br><small class="nota">${esc([x.nombre, x.cedula && 'C.C. ' + x.cedula].filter(Boolean).join(' · '))}</small>` : ''}</td><td>${n1(x.continuan)}</td><td>${n1(x.nuevos)}</td><td>${n1(x.vacantes)}</td><td>${nf0.format(x.salario2027)}</td><td>${nf0.format(x.costoAnual)}</td></tr>`).join('')}`; }).join('')}`).join('')}
      <tr class="total"><td>Total</td><td>${n1(tot.continuan)}</td><td>${n1(tot.nuevos)}</td><td>${n1(tot.vacantes)}</td><td></td><td>${nf0.format(tot.costo)}</td></tr>
      </tbody></table></div></div>`}` : ''}`;
  if (d.personas) await planPersonas($('#plan-personas'), d, v, mod, ctx);
  $('#t-nomina')?.addEventListener('click', e => {
    const b = e.target.closest('[data-abrir]'); if (!b) return;
    const abierto = b.getAttribute('aria-expanded') === 'true';
    b.setAttribute('aria-expanded', String(!abierto)); b.textContent = (abierto ? '▸ ' : '▾ ') + b.textContent.slice(2);
    c.querySelectorAll(`tr[data-de="${b.dataset.abrir}"]`).forEach(tr => { tr.hidden = abierto; });
  });
  $('#plantilla')?.addEventListener('click', () => descargar(`CEIPA_Plantilla_NominaPorCargo_${anio}.xlsx`, libroXlsx(PLANTILLA, 'Nomina')));
  $('#retirar-nomina')?.addEventListener('click', async e => {
    const b = e.currentTarget;
    if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = '¿Retirar y borrar? Confirmar'; return; }
    try { await accion(() => api('DELETE', `/api/presupuesto/nomina/${b.dataset.id}`), 'Nómina retirada'); vNomina(c, v, escenario); } catch { /* aviso ya mostrado */ }
  });
  $('#subir-nomina')?.addEventListener('submit', async e => {
    e.preventDefault();
    const archivo = e.target.f.files[0]; if (!archivo) return;
    if (archivo.size > 15 * 1024 * 1024) return accion(() => Promise.reject(new Error("El archivo supera 15 MB"))).catch(() => {});
    try { await accion(() => api('POST', `/api/presupuesto/ejercicios/${anio}/nomina`, archivo, { cab: { 'X-Nombre': encodeURIComponent(archivo.name) } }), 'Nómina cargada y cifrada'); vNomina(c, v, escenario); } catch { /* aviso ya mostrado */ }
  });
}

function sumar(fs) {
  return fs.reduce((s, f) => ({ continuan: s.continuan + f.continuan, nuevos: s.nuevos + f.nuevos, vacantes: s.vacantes + f.vacantes, personas: s.personas + f.continuan + f.nuevos + f.vacantes, costo: s.costo + f.costoAnual }),
    { continuan: 0, nuevos: 0, vacantes: 0, personas: 0, costo: 0 });
}

/* =========================================================
   EVALUACIÓN DEL PRESUPUESTO DEL EQUIPO (solo 2027)
   ========================================================= */
const RUBROS_EV = {
  NET: ['Ingreso neto', 'total'], PRESTACION: ['Costo de prestación del servicio', 'det'], ADM_ACADEMICA: ['Administración académica', 'det'],
  UNIDADES: ['Unidades de negocio', 'det'], CD: ['Costos directos', 'sub'], MD: ['Margen directo', 'total'], VENTAS: ['Ventas', 'det'], MB: ['Margen bruto', 'total'],
  TECNOLOGIA: ['Tecnología', 'det'], CORPORATIVO: ['Corporativo', 'det'], ADMINISTRATIVOS: ['Administrativos', 'det'], DIRECCION: ['Dirección', 'det'], GO: ['Gastos de operación', 'sub'],
  RO: ['Resultado operacional', 'total'], OTROS_INGRESOS: ['Otros ingresos', 'det'], BANCARIOS: ['Gastos bancarios e impuestos asumidos', 'det'],
  DA: ['Depreciación y amortización', 'det'], OTROS_GASTOS: ['Otros gastos', 'det'], RN: ['Resultado neto', 'total']
};
/*
 * La evaluación del equipo trae los costos directos con las ventas adentro (estructura anterior).
 * Se pasa a la estructura vigente: costos directos sin ventas y margen directo; el orden es el del EERR.
 */
function rubrosEquipo(rubros) {
  const r = Object.fromEntries(rubros.map(x => [x.clave, x]));
  if (r.CD && r.VENTAS && !r.MD) {
    r.CD = { ...r.CD, equipo: r.CD.equipo - r.VENTAS.equipo, lectura: r.CD.lectura ? `${r.CD.lectura} (Cifra del equipo sin ventas, que ahora van después del margen directo.)` : '' };
    if (r.NET) r.MD = { clave: 'MD', equipo: r.NET.equipo - r.CD.equipo, lectura: '' };
  }
  return Object.keys(RUBROS_EV).filter(k => r[k]).map(k => r[k]);
}

export async function vEvaluacion(c, v, escenario) {
  const mod = modulo('PRESUPUESTO'), anio = v.ejercicio;
  let ev, redaccion = false;
  try { ({ evaluacion: ev, redaccion } = await api('GET', `/api/presupuesto/ejercicios/${anio}/evaluacion`)); }
  catch (e) { c.innerHTML = `<div class="tarjeta"><h2>Evaluación del presupuesto del equipo</h2><p class="nota neg">${esc(e.message)}</p></div>`; return; }
  const cargar = mod.editar ? `<h3>${ev ? 'Reemplazar la evaluación' : 'Cargar la evaluación'}</h3>
    <p class="nota">Suba el Excel del presupuesto del equipo (.xlsx, máximo 30 MB). Se leen la hoja <b>Escenarios</b> (filas «Inductor» y partidas CP…, columna «Presupuesto ${anio} … costos y gastos ajustados») y la hoja <b>Ingresos</b> (bloque ${anio}, columnas Sabaneta y Barranquilla). La columna Finantia se recalcula sola con la versión que esté viendo. Las lecturas, las observaciones y las conclusiones del análisis se conservan. También acepta el archivo JSON de la evaluación completa.</p>
    <form class="formfila" id="cargar-ev"><label class="campo">Archivo Excel o JSON<input type="file" name="f" required accept=".xlsx,.json"></label><button class="btn primario" type="submit">Cargar</button></form>
    <div id="ev-avisos"></div>` : '';
  if (!ev) {
    c.innerHTML = `<div class="tarjeta"><h2>Evaluación del presupuesto del equipo ${anio}</h2><p class="nota">Todavía no se ha cargado la evaluación de este ejercicio.</p>${cargar}</div>`;
  } else {
    const R = v.resultados[escenario], m = R.eerr, U = R.eerrUnidades, nombres = v.base.names, units = v.base.units || ['PRE', 'POS', 'MAE', 'PLUS', 'EXT', 'URE', 'BAQ'];
    /* Partidas por proceso: la columna Modelo se calcula con las líneas del modelo de esta versión y escenario; si no se puede, queda la del análisis */
    let moPartida = () => null;
    if (ev.partidas.length) {
      try {
        const datos = await api('GET', `/api/presupuesto/datos-base/${v.datos_base_id}`);
        const g = crearModelo(datos, v.supuestos || {}).escenario(escenario).pyg, uln = g.units.map(u => u.ln);
        moPartida = p => valorPartida(p.codigo, p.rubro, datos.L, datos.LN || [], uln);
      } catch { /* sin datos base: se usa la cifra guardada */ }
    }
    const partidas = ev.partidas.map(p => { const vivo = moPartida(p); return { ...p, modelo: vivo ?? p.modelo, vivo: vivo != null }; });
    const lect = estadoLectura(ev, v, escenario, m, units.map((_, i) => U[i]?.NET), p => moPartida(p) ?? p.modelo, nombres, units);
    const boton = mod.editar ? (redaccion
      ? `<div class="acciones"><button class="btn primario" type="button" id="ev-redactar">Actualizar lectura</button> <span class="nota" id="ev-redactando">Finantia reescribe las lecturas, las explicaciones de las partidas, las observaciones y las conclusiones con las cifras de V${v.numero} · ${escenario}. Tarda uno o dos minutos.</span></div>`
      : '<p class="nota">Para actualizar la lectura con Finantia, el asistente debe estar configurado en este servidor.</p>') : '';
    const fila = (t, tipo, eq, mo, lectura) => `<tr class="${tipo}"><td>${esc(t)}</td><td class="${cls(eq)}">${Mn(eq)}</td><td class="${cls(mo)}">${Mn(mo)}</td><td class="${clsM(eq - mo)}">${dif(eq - mo)}</td><td class="izq lectura">${rico(lectura)}</td></tr>`;
    const totEq = ev.unidades.reduce((s, u) => s + u.equipo, 0), totMo = ev.unidades.reduce((s, u) => s + (U[units.indexOf(u.unidad)]?.NET || 0), 0);
    c.innerHTML = `<div class="tarjeta"><h2>Presupuesto del equipo frente a Finantia · ${anio}</h2>
      <p class="nota">Millones de pesos; diferencia = equipo − Finantia. La columna Finantia es esta versión en el escenario ${escenario}; su ingreso es el que calcula Planeación académica con la programación académica.${ev.referencia ? ' ' + esc(ev.referencia) : ''}</p>
      <p class="nota">Cargada por ${esc(ev.cargadoPor)} el ${fecha(ev.cargadoEn)}</p>
      ${lect}${boton}
      <div class="tabla-cont"><table><thead><tr><th>Concepto</th><th>Equipo</th><th>Finantia</th><th>Diferencia</th><th class="izq">Lectura</th></tr></thead><tbody>
        ${rubrosEquipo(ev.rubros).map(r => fila(RUBROS_EV[r.clave][0], RUBROS_EV[r.clave][1], r.equipo, m[r.clave], r.lectura)).join('')}
      </tbody></table></div></div>
      ${ev.unidades.length ? `<div class="tarjeta"><h3>Ingresos netos por unidad: equipo frente a Planeación académica</h3><div class="tabla-cont"><table><thead><tr><th>Unidad</th><th>Equipo</th><th>Planeación académica</th><th>Diferencia</th><th class="izq">Explicación</th></tr></thead><tbody>
        ${ev.unidades.map(u => fila(nombres[units.indexOf(u.unidad)] || u.unidad, '', u.equipo, U[units.indexOf(u.unidad)]?.NET, u.lectura)).join('')}
        ${fila('Total ingresos netos', 'total', totEq, totMo, '')}
      </tbody></table></div></div>` : ''}
      ${ev.partidas.length ? `<div class="tarjeta"><h3>Partidas por proceso con diferencia</h3>
        <p class="nota">Millones de pesos. La columna Finantia suma las líneas de cada proceso (nómina, costo, licencias…) en esta versión y el escenario ${escenario}${partidas.some(p => !p.vivo) ? '; las marcadas con * son la cifra del momento del análisis' : ''}.</p>
        <div class="tabla-cont"><table><thead><tr><th>Código</th><th class="izq">Rubro</th><th>Equipo</th><th>Finantia</th><th>Diferencia</th><th class="izq">Explicación</th></tr></thead><tbody>
        ${partidas.map(p => `<tr><td>${esc(p.codigo)}</td><td class="izq">${esc(p.rubro)}</td><td>${Mn(p.equipo)}</td><td>${Mn(p.modelo)}${p.vivo ? '' : ' *'}</td><td class="${clsM(p.equipo - p.modelo)}">${dif(p.equipo - p.modelo)}</td><td class="izq lectura">${rico(p.explicacion)}</td></tr>`).join('')}
        </tbody></table></div></div>` : ''}
      ${ev.observaciones.length ? `<div class="tarjeta"><h3>Observaciones de gobierno y control</h3><dl class="obs">${ev.observaciones.map(o => `<dt>${esc(o.titulo)}</dt><dd>${rico(o.texto)}</dd>`).join('')}</dl></div>` : ''}
      ${ev.conclusiones.length ? `<div class="tarjeta"><h3>Conclusiones</h3><ol class="concl">${ev.conclusiones.map(t => `<li>${rico(t.replace(/^\s*\d+[.)]\s*/, ''))}</li>`).join('')}</ol></div>` : ''}
      ${cargar ? `<div class="tarjeta">${cargar}</div>` : ''}`;
  }
  $('#ev-redactar')?.addEventListener('click', async e => {
    const b = e.target; b.disabled = true; b.textContent = 'Redactando…';
    const n = $('#ev-redactando'); if (n) n.textContent = 'Finantia está escribiendo la lectura; no cierre esta pantalla.';
    try { await accion(() => api('POST', `/api/presupuesto/ejercicios/${anio}/evaluacion/lectura`, { version: v.id, escenario }), 'Lectura actualizada'); await vEvaluacion(c, v, escenario); }
    catch { b.disabled = false; b.textContent = 'Actualizar lectura'; if (n) n.textContent = ''; }
  });
  $('#cargar-ev')?.addEventListener('submit', async e => {
    e.preventDefault();
    const archivo = e.target.f.files[0]; if (!archivo) return;
    if (archivo.size > 30 * 1024 * 1024) return accion(() => Promise.reject(new Error('El archivo supera 30 MB'))).catch(() => {});
    try {
      const r = await accion(() => api('POST', `/api/presupuesto/ejercicios/${anio}/evaluacion/archivo`, archivo, { cab: { 'X-Nombre': encodeURIComponent(archivo.name) } }), 'Evaluación cargada');
      await vEvaluacion(c, v, escenario);
      if (r?.avisos?.length) { const d = $('#ev-avisos'); if (d) d.innerHTML = `<ul class="nota">${r.avisos.map(a => `<li>⚠ ${esc(a)}</li>`).join('')}</ul>`; }
    } catch { /* aviso ya mostrado */ }
  });
}

/*
 * ¿La lectura sigue al día? Compara la versión, el escenario y las cifras con que se escribió contra las de la pantalla.
 * El aviso lleva ⚠ o ✓ y texto, no solo color.
 */
function estadoLectura(ev, v, escenario, eerr, netU, moP, nombres, units) {
  const L = ev.lecturaDe;
  if (!L) return '<p class="alerta-est">⚠ <b>Lectura sin fecha de cifras:</b> no hay registro de con qué versión y escenario se escribieron estos textos. Puede no coincidir con las cifras de la tabla.</p>';
  const nombre = k => RUBROS_EV[k]?.[0] || (units.includes(k) ? nombres[units.indexOf(k)] || k : k);
  const motivos = [];
  if (L.versionId !== v.id) motivos.push(`se escribió con la versión V${L.version ?? '?'} y está viendo la V${v.numero}`);
  if (L.escenario !== escenario) motivos.push(`se escribió con el escenario ${esc(L.escenario || '?')} y está viendo el ${escenario}`);
  const cambios = cambiosLectura(L.cifras, cifrasLectura(ev, eerr, netU, moP));
  if (cambios.length) {
    const top = cambios.slice(0, 4).map(x => `${x.lado === 'modelo' ? 'Finantia' : 'Equipo'} · ${esc(nombre(x.clave))}: ${x.antes == null ? '—' : nf0.format(x.antes)} → ${x.ahora == null ? '—' : nf0.format(x.ahora)}`).join('; ');
    motivos.push(`cambiaron ${cambios.length} cifra${cambios.length === 1 ? '' : 's'} (millones): ${top}${cambios.length > 4 ? '…' : ''}`);
  }
  const cuando = `V${L.version ?? '?'} · ${esc(L.escenario || '?')}, el ${fecha(L.fecha)}${L.por ? ` por ${esc(L.por)}` : ''}`;
  if (!motivos.length) return `<p class="nota">✓ <b>Lectura al día:</b> escrita con ${cuando}; las cifras no han cambiado.</p>`;
  return `<p class="alerta-est">⚠ <b>Lectura desactualizada:</b> escrita con ${cuando}. Desde entonces ${motivos.join('; ')}.</p>`;
}

export { NOMBRE_RUBRO };

/* =========================================================
   PLAN DE NÓMINA POR PERSONA (como la hoja Nomina2027 y Finantia Admon 1.0)
   ========================================================= */
async function planPersonas(c, d, v, mod, ctx) {
  const datos = await api('GET', `/api/presupuesto/datos-base/${v.datos_base_id}`);
  const actual = v.supuestos?.nominaPlan || null;
  const st = { modo: actual?.modo || 'cont', personas: { ...(actual?.personas || {}) }, ajustes: JSON.parse(JSON.stringify(actual?.ajustes || {})), abiertos: new Set() };
  const sm27 = smmlv2027(v.supuestos?.params?.Moderado?.sm ?? DEFAULTS.Moderado.sm);
  const editable = mod.editar && v.estado === 'BORRADOR';
  /* Casillas de la 1.0: incluir vacantes / incluir cargos nuevos → modo del motor */
  const MODO = { '01': 'plan', '00': 'cont', '10': 'vac', '11': 'ambos' };
  const calc = () => planNomina(d.personas, { REP: datos.REP, nLineas: datos.LP.length, sm27, modo: st.modo, personasPorProceso: st.personas, ajustes: st.ajustes });
  const abrir = (id, n) => n ? `<button type="button" class="enlace" data-abrir="${id}" aria-expanded="${st.abiertos.has(id)}">${st.abiertos.has(id) ? '▾' : '▸'} ` : '';
  const pintar = () => {
    const r = calc(), incluye = { vac: st.modo === 'vac' || st.modo === 'ambos', nue: st.modo === 'plan' || st.modo === 'ambos' };
    const cnt = k => r.personas.filter(p => p.clase === k).length;
    const porRubro = RUBROS_NOMINA.map(([k, t]) => ({ k, t, ps: r.procesos.filter(g => g.rubro === k) })).filter(x => x.ps.length);
    const sumR = (ps, f) => ps.reduce((a, g) => a + g[f], 0);
    const w = p => p.clase === 'Vacante' || p.clase === 'Bolsa' ? 1 : (p.peso ?? 1);
    const enClase = (ps, ...k) => ps.filter(p => k.includes(p.clase)).reduce((a, p) => a + w(p), 0);
    const filasProceso = (g, rk, j) => {
      const id = `p-${rk}-${j}`, visible = st.abiertos.has(id);
      const ps = r.personas.filter(p => p.proceso === g.proceso);
      const cargos = [...new Set(ps.map(p => p.cargo))].sort((a, b) => a.localeCompare(b, 'es')).map(cg => ({ cargo: cg, ps: ps.filter(p => p.cargo === cg) }));
      return `<tr class="det"><td>${abrir(id, ps.length)}${esc(g.proceso)}${ps.length ? '</button>' : ''}</td><td>${n1(g.cont)}</td>
          <td>${editable ? `<input type="number" min="0" step="0.5" class="pl-aj" data-k="nuevos" data-proc="${esc(g.proceso)}" value="${g.nuevosAj}" aria-label="Nuevos de ${esc(g.proceso)}">` : n1(g.nuevosAj)}${g.nuevosAj !== g.nuevos ? ` <small class="nota">plan ${n1(g.nuevos)}</small>` : ''}</td>
          <td>${editable ? `<input type="number" min="0" step="1" class="pl-aj" data-k="vacantes" data-proc="${esc(g.proceso)}" value="${g.vacAj}" aria-label="Vacantes de ${esc(g.proceso)}">` : n1(g.vacAj)}${g.vacAj !== g.vac ? ` <small class="nota">plan ${n1(g.vac)}</small>` : ''}</td>
          <td>${n1(g.personas)}</td><td>${Mn(g.costoPlan)}</td><td class="${Math.abs(g.costo - g.costoPlan) > 5e5 ? 'chg' : ''}">${Mn(g.costo)}</td></tr>
        ${cargos.map((x, k) => { const idc = `${id}-${k}`, vc = visible && st.abiertos.has(idc);
          return `<tr class="cargo" data-de="${id}" ${visible ? '' : 'hidden'}><td class="n2">${abrir(idc, x.ps.length)}${esc(x.cargo)}</button></td><td>${n1(enClase(x.ps, 'Continúa'))}</td><td>${n1(enClase(x.ps, 'Nuevo', 'Bolsa'))}</td><td>${n1(enClase(x.ps, 'Vacante'))}</td><td></td>
            <td>${Mn(x.ps.reduce((a, p) => a + p.costo, 0))}</td><td>${Mn(x.ps.reduce((a, p) => a + p.costoAjustado, 0))}</td></tr>
          ${x.ps.map(p => `<tr class="persona" data-de="${idc}" data-pp="${id}" ${vc ? '' : 'hidden'}><td class="n3">${esc(p.nombre || p.clase)}${p.cedula ? ` <small class="nota">C.C. ${esc(p.cedula)}</small>` : ''}<br><small class="nota">${esc(p.clase)}${p.s26 ? ` · salario 2026 ${nf0.format(p.s26)}` : ''}${p.s27 ? ` · 2027 ${nf0.format(p.s27)}` : ''}${p.factor ? ` · factor ${p.factor.toFixed(4)}` : ''}${(p.peso ?? 1) !== 1 && p.s27 ? ` · pesa ${n1(p.peso)}` : ''}${p.unidad ? ` · ${esc(p.unidad)}` : ''}</small></td>
              <td>${p.clase === 'Continúa' ? n1(w(p)) : ''}</td><td>${p.clase === 'Nuevo' || p.clase === 'Bolsa' ? n1(w(p)) : ''}</td><td>${p.clase === 'Vacante' ? 1 : ''}</td><td></td>
              <td>${Mn(p.costo)}</td><td>${Mn(p.costoAjustado)}</td></tr>`).join('')}`; }).join('')}`;
    };
    const enVersion = actual ? `Esta versión usa el plan por persona: ${esc((MODOS.find(m => m[0] === actual.modo) || ['', actual.modo])[1].toLowerCase())}, ${Mn(actual.total)} M.` : 'Esta versión usa todavía la nómina de los datos base (plan del Excel v21).';
    c.innerHTML = `<h3>Plan de nómina por persona</h3>
      <p class="nota">Como en la hoja Nomina2027 del Excel v21: ${cnt('Continúa')} personas continúan, ${cnt('Nuevo') + cnt('Bolsa')} cargos nuevos (sin salario 2026, incluidas ${cnt('Bolsa')} bolsas de costo sin salario) y ${cnt('Vacante')} vacantes (sin salario 2027). Costo anual con el incremento desde abril, el piso del mínimo y del salario integral desde enero (SMMLV 2027 ${nf0.format(Math.round(sm27))}) y el factor prestacional. ${enVersion}</p>
      <div class="formfila">
        <label class="casilla"><input type="checkbox" id="pl-vac" ${incluye.vac ? 'checked' : ''}> Incluir las vacantes en el cálculo</label>
        <label class="casilla"><input type="checkbox" id="pl-nue" ${incluye.nue ? 'checked' : ''}> Incluir los cargos nuevos en el cálculo</label>
        ${editable ? `<button class="btn primario" type="button" id="pl-aplicar">Aplicar a la versión</button>${actual ? ' <button class="btn" type="button" id="pl-quitar">Volver a la nómina de los datos base</button>' : ''}` : ''}</div>
      ${editable ? '' : `<p class="nota">Puede simular con las casillas; ${mod.editar ? 'para guardar el cálculo en la versión, ábrala en borrador (esta está en ' + esc(String(v.estado).toLowerCase().replace('_', ' ')) + ')' : 'guardarlo en la versión requiere permiso de edición'}.</p>`}
      <p class="nota">Costo del plan: ${Mn(r.totalPlan)} M · ${esc((MODOS.find(m => m[0] === st.modo) || ['', ''])[1].toLowerCase())} y las personas de cada proceso: <b>${Mn(r.total)} M</b> (${r.total >= r.totalPlan ? '+' : ''}${Mn(r.total - r.totalPlan)} M). Nuevos y vacantes se pueden cambiar en cada proceso; el total de personas es continúan + nuevos + vacantes. Un nuevo cuesta lo que cuestan los nuevos del plan en su proceso (o el promedio por persona del proceso, si el plan no trae nuevos); una vacante cuesta el promedio por persona del proceso y solo se costea con la casilla de vacantes marcada. Toque un proceso para ver sus cargos y un cargo para ver sus personas.</p>
      <div class="tabla-cont"><table id="t-plan"><thead><tr><th>Rubro · proceso · cargo · persona</th><th>Continúan</th><th>Nuevos</th><th>Vacantes</th><th>Total personas</th><th>Costo plan</th><th>Costo ajustado</th></tr></thead><tbody>
      ${porRubro.map(x => `<tr class="sub"><td>${esc(x.t)}</td><td>${n1(sumR(x.ps, 'cont'))}</td><td>${n1(sumR(x.ps, 'nuevosAj'))}</td><td>${n1(sumR(x.ps, 'vacAj'))}</td><td>${n1(sumR(x.ps, 'personas'))}</td><td>${Mn(sumR(x.ps, 'costoPlan'))}</td><td>${Mn(sumR(x.ps, 'costo'))}</td></tr>
        ${x.ps.map((g, j) => filasProceso(g, x.k, j)).join('')}`).join('')}
      <tr class="total"><td>Total</td><td>${n1(sumR(r.procesos, 'cont'))}</td><td>${n1(sumR(r.procesos, 'nuevosAj'))}</td><td>${n1(sumR(r.procesos, 'vacAj'))}</td><td>${n1(sumR(r.procesos, 'personas'))}</td><td>${Mn(r.totalPlan)}</td><td>${Mn(r.total)}</td></tr>
      </tbody></table></div>`;
    const modo = () => { st.modo = MODO[`${+$('#pl-vac').checked}${+$('#pl-nue').checked}`]; pintar(); };
    $('#pl-vac')?.addEventListener('change', modo);
    $('#pl-nue')?.addEventListener('change', modo);
    $('#t-plan')?.addEventListener('click', e => {
      const b = e.target.closest('[data-abrir]'); if (!b) return;
      const id = b.dataset.abrir;
      if (st.abiertos.has(id)) { st.abiertos.delete(id); [...st.abiertos].filter(x => x.startsWith(id + '-')).forEach(x => st.abiertos.delete(x)); } else st.abiertos.add(id);
      pintar();
    });
    c.querySelectorAll('.pl-aj').forEach(i => i.addEventListener('change', () => {
      const proc = i.dataset.proc, k = i.dataset.k, n = Number(i.value);
      if (!Number.isFinite(n) || n < 0) return;
      const g = calc().procesos.find(x => x.proceso === proc), plan = k === 'nuevos' ? g.nuevos : g.vac;
      /* lo que había en un total de personas guardado antes pasa a los ajustes */
      if (st.personas[proc] != null) { st.ajustes[proc] = { ...(st.ajustes[proc] || {}), nuevos: g.nuevosAj }; delete st.personas[proc]; }
      const a = { ...(st.ajustes[proc] || {}) };
      if (Math.abs(n - plan) < 1e-9) delete a[k]; else a[k] = n;
      if (Object.keys(a).length) st.ajustes[proc] = a; else delete st.ajustes[proc];
      pintar();
    }));
    $('#pl-aplicar')?.addEventListener('click', async () => {
      try { await accion(() => api('POST', `/api/presupuesto/versiones/${v.id}/nomina`, { modo: st.modo, personas: st.personas, ajustes: st.ajustes }), 'Nómina aplicada y versión recalculada'); ctx.recargar?.(); } catch { /* aviso ya mostrado */ }
    });
    $('#pl-quitar')?.addEventListener('click', async () => {
      try { await accion(() => api('POST', `/api/presupuesto/versiones/${v.id}/nomina`, { modo: null }), 'La versión vuelve a la nómina de los datos base'); ctx.recargar?.(); } catch { /* aviso ya mostrado */ }
    });
  };
  pintar();
}
