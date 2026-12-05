/* Finantia 2.0 · pantallas (JavaScript sin dependencias). Rutas con #/… */

import { vIngresos, vCosto, vSensibilidad, vArchivos, detalleLineas, vSupuestosOperativos, vAjustesRubro } from './analisis.js';
import { vNomina, vEvaluacion } from './sensible.js';
import { pantallaPlaneacion, aBancos } from './planeacion.js';
import { pantallaEjecucion } from './ejecucion.js';
import { pantallaAcademica, supuestosAcademicos } from './academica.js';
import { fijarChat } from './chat.js';
import { $, ACCIONES, EERR, ESCS, ESTADOS, M, MESES, Mn, P, ROLES, accion, almacen, anchos, api, app, aviso, cls, esc, fecha, ganchos, kpi, modulo, nf0, nf1, sesion } from './comun.js';

async function iniciar() {
  sesion.config = await api('GET', '/api/config');
  if (sesion.config.modo === 'entra') {
    /* Microsoft solo devuelve a la dirección registrada: desde otra dirección del mismo sitio se pasa a ella */
    const destino = sesion.config.redirectUri && new URL(sesion.config.redirectUri).origin;
    if (destino && destino !== location.origin) { location.replace(destino + location.pathname + location.hash); return; }
    await cargarScript('/vendor/msal-browser-2.38.3.min.js'); /* copia local de @azure/msal-browser 2.38.3 (MIT): la CDN de Microsoft ya no la sirve */
    sesion.msal = new window.msal.PublicClientApplication({
      auth: { clientId: sesion.config.clientId, authority: `https://login.microsoftonline.com/${sesion.config.tenant}`, redirectUri: sesion.config.redirectUri || location.origin + '/' },
      cache: { cacheLocation: 'sessionStorage' }
    });
    const vuelta = await sesion.msal.handleRedirectPromise();
    const cuenta = vuelta?.account || sesion.msal.getAllAccounts()[0];
    if (cuenta) {
      const t = vuelta?.idToken ? vuelta : await sesion.msal.acquireTokenSilent({ account: cuenta, scopes: ['openid', 'profile', 'email'] }).catch(() => null);
      if (t?.idToken) {
        sesion.token = t.idToken;
        ganchos.renovar = async () => {
          const n = await sesion.msal.acquireTokenSilent({ account: cuenta, scopes: ['openid', 'profile', 'email'], forceRefresh: true });
          if (!n?.idToken) return false; sesion.token = n.idToken; return true;
        };
        vigilarInactividad(sesion.config.inactividadMin || 30);
        return entrar();
      }
    }
    return pantallaIngreso();
  }
  if (sesion.config.modo === 'pruebas') return entrar(); /* la sesión va en una cookie; sin ella el servidor muestra el ingreso */
  sesion.correo = almacen.leer('finantia.correo');
  return sesion.correo ? entrar() : pantallaIngreso();
}

/* Cierre por inactividad con Microsoft 365 (igual que en el sitio de pruebas): sin teclado ni ratón en N minutos se sale. */
function vigilarInactividad(min) {
  let t; const reiniciar = () => { clearTimeout(t); t = setTimeout(() => { /* solo se borra la sesión de Finantia en este navegador; no se cierra Microsoft 365 (correo, Teams) */
    sesion.msal.logoutRedirect({ onRedirectNavigate: () => false }).finally(() => location.reload()); }, min * 60000); };
  ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(e => window.addEventListener(e, reiniciar, { passive: true }));
  reiniciar();
}

function cargarScript(src) {
  return new Promise((ok, mal) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => mal(new Error('No se pudo cargar el inicio de sesión de Microsoft')); document.head.append(s); });
}

async function entrar() {
  try { sesion.perfil = await api('POST', '/api/ingreso', {}); }
  catch (e) {
    if (sesion.config.modo === 'pruebas') return location.reload();
    sesion.correo = null; almacen.poner('finantia.correo', null); return pantallaIngreso(e.message);
  }
  $('#cabecera').hidden = false;
  $('#quien').textContent = sesion.perfil.nombre;
  window.addEventListener('hashchange', enrutar);
  enrutar();
}

async function salir(recargar = true) {
  almacen.poner('finantia.correo', null);
  if (sesion.config?.modo === 'pruebas') {
    if (recargar) await api('POST', '/api/pruebas/salir', {}).catch(() => null);
    else almacen.poner('finantia.motivo', 'Su sesión se cerró por inactividad o venció. Vuelva a entrar.');
    return location.reload();
  }
  if (sesion.msal) { sesion.msal.logoutRedirect(); return; }
  if (recargar) location.replace('/#/');
  location.reload();
}
$('#salir').addEventListener('click', () => salir());
ganchos.sinSesion = () => salir(false);

async function pantallaIngreso(error) {
  $('#cabecera').hidden = true;
  const dev = sesion.config.modo === 'desarrollo';
  app.innerHTML = `<div class="ingreso">
    <img src="/marca/finantia.png" alt="Finantia" width="88" height="88">
    <h1>Finantia</h1><p class="nota">Plataforma financiera de la Institución Universitaria CEIPA</p>
    <div class="tarjeta">
      ${error ? `<p class="nota neg">${esc(error)}</p>` : ''}
      ${dev ? `<h3>${sesion.config.pruebas ? 'Sitio de pruebas' : 'Modo de desarrollo'}</h3><p class="nota">Sin Microsoft 365. Elija con qué usuario entrar.</p><div class="usuarios-demo" id="lista-dev">Cargando…</div>`
            : `<p>Ingrese con su cuenta institucional de Microsoft 365.</p><button class="btn primario" id="entrar-ms" type="button">Ingresar con Microsoft</button>`}
    </div></div>`;
  if (!dev) { $('#entrar-ms').onclick = () => sesion.msal.loginRedirect({ scopes: ['openid', 'profile', 'email'] }); return; }
  const us = await api('GET', '/api/desarrollo/usuarios');
  $('#lista-dev').innerHTML = us.map(u => `<button class="btn" type="button" data-correo="${esc(u.correo)}"><b>${esc(u.nombre)}</b><small>${esc(u.correo)}</small></button>`).join('') || '<p class="nota">No hay usuarios.</p>';
  $('#lista-dev').onclick = e => {
    const b = e.target.closest('button[data-correo]'); if (!b) return;
    sesion.correo = b.dataset.correo; almacen.poner('finantia.correo', sesion.correo); entrar();
  };
}

/* ---------- enrutador ---------- */

function pintarMenu(actual) {
  const items = [];
  if (modulo('PRESUPUESTO')) items.push(['presupuesto', 'Presupuesto']);
  if (modulo('EJECUCION')) items.push(['ejecucion', 'Ejecución']);
  if (modulo('PLANEACION')) items.push(['planeacion', 'Planeación financiera']);
  if (modulo('ACADEMICA')) items.push(['academica', 'Planeación académica']);
  if (modulo('PRESUPUESTO') || modulo('ACADEMICA')) items.push(['supuestos', 'Supuestos']);
  if (sesion.perfil.admin.ver) items.push(['admin', 'Administración']);
  $('#menu').innerHTML = items.map(([k, t]) => `<a href="#/${k}" ${actual === k ? 'aria-current="page"' : ''}>${t}</a>`).join('');
}

async function enrutar() {
  const partes = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const [mod, ...resto] = partes;
  pintarMenu(mod);
  fijarChat(null);
  try {
    if (!mod) {
      if (modulo('PRESUPUESTO')) return (location.hash = '#/presupuesto');
      if (modulo('EJECUCION')) return (location.hash = '#/ejecucion');
      if (modulo('PLANEACION')) return (location.hash = '#/planeacion');
      if (modulo('ACADEMICA')) return (location.hash = '#/academica');
      if (sesion.perfil.admin.ver) return (location.hash = '#/admin');
      return sinModulos();
    }
    if (mod === 'presupuesto' && modulo('PRESUPUESTO')) {
      if (resto[0] === 'v') return await pantallaVersion(Number(resto[1]), resto[2] || 'resumen');
      return await pantallaEjercicios(resto[0] ? Number(resto[0]) : null);
    }
    if (mod === 'ejecucion' && modulo('EJECUCION')) return await pantallaEjecucion(resto[0] ? Number(resto[0]) : null);
    if (mod === 'academica' && modulo('ACADEMICA')) return await pantallaAcademica();
    if (mod === 'supuestos' && (modulo('PRESUPUESTO') || modulo('ACADEMICA'))) return await pantallaSupuestos(resto[0]);
    if (mod === 'planeacion' && modulo('PLANEACION')) return await pantallaPlaneacion(resto[0] ? Number(resto[0]) : null, resto[1] ? Number(resto[1]) : null);
    if (mod === 'admin' && sesion.perfil.admin.ver) return await pantallaAdmin(resto[0] || 'usuarios');
    app.innerHTML = '<div class="tarjeta"><h2>No disponible</h2><p class="nota">No tiene acceso a esta sección.</p></div>';
  } catch (e) {
    app.innerHTML = `<div class="tarjeta"><h2>No se pudo cargar</h2><p class="nota">${esc(e.message)}</p></div>`;
  }
}

/* =========================================================
   SUPUESTOS · módulo propio: todos los supuestos en un solo lugar, en pestañas
   Un dueño por variable. Los del presupuesto son de una versión (se elige arriba; solo un borrador se edita);
   los de Planeación académica son del módulo académico. Cada pestaña aparece si el usuario tiene ese módulo.
   ========================================================= */
/* Supuestos en dos niveles: grupo por tema y, dentro, la pestaña (P = Presupuesto, A = Planeación académica) */
const SUP_GRUPOS = [['general', 'Generales'], ['ingresos', 'Ingresos'], ['estudiantes', 'Estudiantes y programación'], ['costos', 'Costos y gastos']];
const SUP_TABS = [
  ['macro', 'Macro y precios', 'P', 'general'], ['archivos', 'Archivos del presupuesto', 'P', 'general'], ['base', 'Base académica', 'A', 'general'],
  ['metas', 'Ingresos y metas comerciales', 'P', 'ingresos'], ['valor', 'Valor de matrícula', 'A', 'ingresos'], ['metasA', 'Metas comerciales', 'Asolo', 'ingresos'],
  ['calendario', 'Calendario académico', 'A', 'estudiantes'], ['tasas', 'Tasas de permanencia y regreso', 'A', 'estudiantes'], ['reglas', 'Reglas de programación', 'A', 'estudiantes'],
  ['costo', 'Docencia y costo de prestación', 'P', 'costos'], ['planta', 'Planta docente', 'A', 'costos'], ['rubros', 'Ajustes por rubro', 'P', 'costos']
];
async function pantallaSupuestos(pestana) {
  const P_ = !!modulo('PRESUPUESTO'), A_ = !!modulo('ACADEMICA');
  const tabs = SUP_TABS.filter(([, , m]) => (m === 'P' && P_) || (m === 'A' && A_) || (m === 'Asolo' && A_ && !P_));
  const t0 = pestana || almacen.leer('finantia.supModulo'), tab = tabs.some(([k]) => k === t0) ? t0 : tabs[0][0];
  almacen.poner('finantia.supModulo', tab);
  const esP = SUP_TABS.find(([k]) => k === tab)[2] === 'P';
  const grupo = SUP_TABS.find(([k]) => k === tab)[3], grupos = SUP_GRUPOS.filter(([gk]) => tabs.some(x => x[3] === gk));
  /* Versión del presupuesto que se edita: la elegida, o el borrador más reciente del último ejercicio */
  let v = null, versiones = [], ejercicios = [];
  if (P_) {
    ejercicios = await api('GET', '/api/presupuesto/ejercicios');
    const guard = Number(almacen.leer('finantia.supVersion'));
    for (const e of ejercicios) { const vs = await api('GET', `/api/presupuesto/ejercicios/${e.anio}/versiones`); versiones.push(...vs.map(x => ({ ...x, anio: e.anio }))); if (versiones.some(x => x.id === guard)) break; }
    const elegida = versiones.find(x => x.id === guard) || versiones.filter(x => x.anio === ejercicios[0]?.anio).sort((a, z) => (a.estado === 'BORRADOR') - (z.estado === 'BORRADOR') || a.numero - z.numero).pop();
    if (elegida) { v = await api('GET', `/api/presupuesto/versiones/${elegida.id}`); almacen.poner('finantia.supVersion', String(v.id)); }
  }
  const anioV = v?.ejercicio, delAnio = versiones.filter(x => x.anio === anioV);
  app.innerHTML = `
    <div class="cabeza"><div><div class="miga">Supuestos</div><h1>Supuestos${v ? ' ' + v.ejercicio : ''}</h1>
      <p class="nota">Cada variable se define una sola vez, aquí. ${P_ ? 'Los del presupuesto pertenecen a una versión: solo un borrador se edita; una versión enviada o aprobada se ve en solo lectura (para cambiarla, cree una copia en Presupuesto).' : ''} ${A_ && P_ ? 'Planeación académica toma el incremento de matrícula, el IPC, las metas y los topes del escenario Moderado de la versión vigente del año (la aprobada; si no hay, la de número más alto).' : ''}</p></div>
      <div class="acciones" style="align-items:flex-end">${P_ && v ? `<label class="campo">Versión del presupuesto <select id="sup-version">${delAnio.map(x => `<option value="${x.id}" ${x.id === v.id ? 'selected' : ''}>V${x.numero} · ${esc(x.nombre)} (${ESTADOS[x.estado]})</option>`).join('')}</select></label>` : ''}
        ${(P_ && v) || A_ ? `<button class="btn" type="button" id="sx-bajar" title="Todos los supuestos en un libro de Excel para editarlos">⬇ Exportar a Excel</button>` : ''}
        ${(P_ && v && modulo('PRESUPUESTO').editar) || (A_ && modulo('ACADEMICA').editar) ? `<label class="btn" title="Sube el libro editado: primero se muestran los cambios">⬆ Subir Excel editado<input type="file" id="sx-subir" accept=".xlsx" hidden></label>` : ''}</div></div>
    <section id="sx-revision"></section>
    ${P_ && v ? `<p class="nota"><span class="estado ${v.estado}">${ESTADOS[v.estado]}</span> <a href="#/presupuesto/v/${v.id}">V${v.numero} · ${esc(v.nombre)}</a>${ejercicios.length > 1 ? ` · Otros ejercicios: ${ejercicios.filter(e => e.anio !== anioV).map(e => `<a href="#" data-ej="${e.anio}">${e.anio}</a>`).join(' · ')}` : ''}</p>` : ''}
    <nav class="pestanas" aria-label="Grupos de supuestos">${grupos.map(([gk, gt]) => `<a href="#/supuestos/${tabs.find(x => x[3] === gk)[0]}" ${gk === grupo ? 'aria-current="page"' : ''}>${gt}</a>`).join('')}</nav>
    <nav class="pestanas sub" aria-label="Supuestos de ${esc(grupos.find(x => x[0] === grupo)[1])}">${tabs.filter(x => x[3] === grupo).map(([k, t, m]) => `<a href="#/supuestos/${k}" ${k === tab ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <section id="sup-cuerpo"></section>`;
  $('#sup-version')?.addEventListener('change', e => { almacen.poner('finantia.supVersion', e.target.value); pantallaSupuestos(tab); });
  app.querySelectorAll('[data-ej]').forEach(a => a.onclick = async e => { e.preventDefault(); const vs = await api('GET', `/api/presupuesto/ejercicios/${a.dataset.ej}/versiones`); if (vs.length) { almacen.poner('finantia.supVersion', String(vs[vs.length - 1].id)); pantallaSupuestos(tab); } });
  app.querySelector('.pestanas.sub [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  const c = $('#sup-cuerpo'), recargar = () => { cacheVersion = null; pantallaSupuestos(tab); };
  excelSupuestos(v, recargar);
  const pag = 'Supuestos › ' + (tabs.find(([k]) => k === tab)?.[1] || '');
  if (esP && v) fijarChat({ modulo: 'PRESUPUESTO', version: v.id, anio: v.ejercicio, escenario: 'Moderado', pagina: pag });
  else if (!esP) fijarChat({ modulo: 'ACADEMICA', anio: anioV || new Date().getFullYear() + 1, pagina: pag });
  if (esP) {
    if (!v) { c.innerHTML = '<div class="tarjeta"><p class="nota">Todavía no hay versiones del presupuesto. Cree una en Presupuesto.</p></div>'; return; }
    await vSupuestos(c, v, null, { recargar }, tab); anchos(c); return;
  }
  await supuestosAcademicos(c, tab === 'metasA' ? 'metas' : tab, recargar);
}

/* Supuestos en Excel: exportar todos, subir el libro editado, revisar los cambios y aplicarlos */
function excelSupuestos(v, recargar) {
  const url = `/api/supuestos/excel${v ? `?version=${v.id}` : ''}`, caja = $('#sx-revision');
  $('#sx-bajar')?.addEventListener('click', async () => {
    try {
      const blob = await accion(() => api('GET', url, undefined, { binario: true }), 'Excel de supuestos descargado');
      const hoy = new Date(), ym = `${hoy.getFullYear()}${String(hoy.getMonth() + 1).padStart(2, '0')}`;
      const a = document.createElement('a'), u = URL.createObjectURL(blob);
      a.href = u; a.download = v ? `CEIPA_Supuestos_Presupuesto${v.ejercicio}_v${v.numero}_${ym}.xlsx` : `CEIPA_Supuestos_PlaneacionAcademica_v1_${ym}.xlsx`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 1000);
    } catch { /* aviso ya mostrado */ }
  });
  const inp = $('#sx-subir'); if (!inp) return;
  inp.addEventListener('change', async () => {
    const f = inp.files[0]; inp.value = ''; if (!f) return;
    caja.innerHTML = '<div class="tarjeta"><p class="nota">Leyendo el Excel…</p></div>';
    let r;
    try { r = await accion(() => api('POST', url, f)); } catch { caja.innerHTML = ''; return; }
    const tabla = (cab, filas) => `<div class="tabla-cont"><table><thead><tr>${cab.map(h => `<th class="izq">${h}</th>`).join('')}</tr></thead><tbody>${filas}</tbody></table></div>`;
    const n = r.cambios.length, puede = n && !r.errores.length;
    caja.innerHTML = `<div class="tarjeta"><div class="cabeza"><h2>Cambios del Excel «${esc(f.name)}»</h2>
        <div class="acciones">${puede ? `<button class="btn primario" type="button" id="sx-aplicar">✓ Aplicar ${n} cambio${n === 1 ? '' : 's'}</button>` : ''}<button class="btn" type="button" id="sx-cancelar">${puede ? 'Cancelar' : 'Cerrar'}</button></div></div>
      ${r.version ? `<p class="nota">Se compara con lo vigente en V${r.version.numero} · ${esc(r.version.nombre)}${A_DE(r) ? ' y en Planeación académica' : ''}. Nada cambia hasta que pulse «Aplicar».</p>` : '<p class="nota">Nada cambia hasta que pulse «Aplicar».</p>'}
      ${r.avisos.map(a => `<p class="nota">⚠ ${esc(a)}</p>`).join('')}
      ${r.errores.length ? `<h3>⚠ ${r.errores.length} problema${r.errores.length === 1 ? '' : 's'} en el archivo</h3><p class="nota">Corrija el Excel y vuélvalo a subir; mientras haya problemas no se aplica nada.</p>
        ${tabla(['Hoja', 'Dónde', 'Problema'], r.errores.map(e => `<tr><td class="izq">${esc(e.hoja)}</td><td class="izq">${esc(e.donde)}</td><td class="izq">⚠ ${esc(e.mensaje)}</td></tr>`).join(''))}` : ''}
      ${n ? `<h3>${n} cambio${n === 1 ? '' : 's'}</h3>${tabla(['Hoja', 'Supuesto', 'Detalle', 'Valor actual', 'Valor nuevo'], r.cambios.map(x => `<tr class="det"><td class="izq">${esc(x.hoja)}</td><td class="izq">${esc(x.supuesto)}</td><td class="izq">${esc(x.detalle)}</td><td class="izq">${esc(x.antes)}</td><td class="izq"><b>✎ ${esc(x.despues)}</b></td></tr>`).join(''))}`
        : r.errores.length ? '' : '<p class="nota">✓ El archivo no tiene cambios frente a los supuestos vigentes.</p>'}</div>`;
    caja.scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('#sx-cancelar').onclick = () => { caja.innerHTML = ''; };
    $('#sx-aplicar')?.addEventListener('click', async e => {
      e.target.disabled = true; e.target.textContent = 'Aplicando y recalculando…';
      try {
        const z = await accion(() => api('POST', url + (url.includes('?') ? '&' : '?') + 'aplicar=1', f));
        if (!z.aplicado) { aviso(z.errores.length ? 'El archivo tiene problemas; no se aplicó nada' : 'No había cambios que aplicar', !!z.errores.length); e.target.disabled = false; return; }
        aviso(`✓ ${z.cambios.length} cambio${z.cambios.length === 1 ? '' : 's'} aplicado${z.cambios.length === 1 ? '' : 's'}; los resultados se recalcularon`);
        recargar();
      } catch { e.target.disabled = false; e.target.textContent = `✓ Aplicar ${n} cambio${n === 1 ? '' : 's'}`; }
    });
  });
}
const A_DE = r => r.cambios.some(x => x.hoja === 'Planeación académica');

function sinModulos() {
  app.innerHTML = `<div class="tarjeta"><h2>Bienvenido a Finantia</h2><p class="nota">Su usuario está activo pero todavía no tiene módulos asignados. Pida acceso al superusuario.</p></div>`;
}

/* =========================================================
   PRESUPUESTO · ejercicios y versiones
   ========================================================= */
async function pantallaEjercicios(anio) {
  const mod = modulo('PRESUPUESTO');
  const ejercicios = await api('GET', '/api/presupuesto/ejercicios');
  if (!anio && ejercicios.length) anio = ejercicios[0].anio;
  const versiones = anio ? await api('GET', `/api/presupuesto/ejercicios/${anio}/versiones`) : [];
  const ej = ejercicios.find(e => e.anio === anio);
  const sig = (ejercicios[0]?.anio || new Date().getFullYear()) + 1;

  app.innerHTML = `
    <div class="cabeza"><div><div class="miga">Presupuesto</div><h1>Ejercicios presupuestales</h1>
      <p class="nota">Su rol: ${esc(ROLES[mod.rol] || 'Superusuario')}${mod.aprobar ? ' · puede aprobar' : ''}</p></div>
      <div class="acciones">${mod.editar ? `<button class="btn" id="nuevo-ej" type="button">Abrir ejercicio ${sig}</button>` : ''}</div></div>
    ${ejercicios.length ? `<nav class="pestanas" aria-label="Ejercicios">${ejercicios.map(e => `<a href="#/presupuesto/${e.anio}" ${e.anio === anio ? 'aria-current="page"' : ''}>${e.anio}</a>`).join('')}</nav>` : ''}
    ${ej ? `<div class="tarjeta">
      <div class="cabeza"><h2>Versiones del presupuesto ${anio}</h2><span class="nota">${ej.aprobada ? 'Tiene una versión aprobada' : 'Sin versión aprobada todavía'}</span></div>
      ${versiones.length ? `<ul class="lista-v">${versiones.map(v => `<li>
          <span class="estado ${v.estado}">${ESTADOS[v.estado]}</span>
          <a class="nombre" href="#/presupuesto/v/${v.id}">V${v.numero} · ${esc(v.nombre)}</a>
          ${v.ronda > 1 ? `<span class="nota">ronda ${v.ronda}</span>` : ''}
          <span class="der">Creada ${fecha(v.creada_en)}${v.aprobada_en ? ' · aprobada ' + fecha(v.aprobada_en) : ''}
          ${mod.editar && v.estado !== 'APROBADA' && (v.estado === 'BORRADOR' || sesion.perfil.superusuario) ? ` <button type="button" class="btn peligro chico" data-borrar="${v.id}" data-nombre="V${v.numero}">Borrar</button>` : ''}</span></li>`).join('')}</ul>
        ${mod.editar ? '<p class="nota">Un borrador lo puede borrar quien edita; una versión en revisión o reemplazada, solo el Superusuario. La versión aprobada no se borra. Al borrar queda constancia en la bitácora.</p>' : ''}`
        : '<p class="nota">Este ejercicio todavía no tiene versiones.</p>'}
      ${mod.editar ? `<form class="formfila" id="nueva-v">
          <label class="campo">Nombre de la versión<input name="nombre" required maxlength="120" placeholder="Ej.: Presupuesto ${anio} · ajuste de nómina"></label>
          <label class="campo">Partir de<select name="copiaDe"><option value="">Supuestos por defecto</option>${versiones.map(v => `<option value="${v.id}">Copia de V${v.numero}</option>`).join('')}</select></label>
          <button class="btn primario" type="submit">Crear versión</button></form>` : ''}
    </div><section id="archivos"></section>` : '<div class="tarjeta"><p class="nota">Todavía no hay ejercicios abiertos.</p></div>'}`;
  if (ej) vArchivos($('#archivos'), anio).catch(e => { $('#archivos').innerHTML = `<div class="tarjeta"><p class="nota">${esc(e.message)}</p></div>`; });

  app.querySelectorAll('[data-borrar]').forEach(b => b.addEventListener('click', async () => {
    if (b.dataset.confirmar !== '1') { b.dataset.confirmar = '1'; b.textContent = `¿Borrar ${b.dataset.nombre}? Confirmar`; return; }
    try { await accion(() => api('DELETE', `/api/presupuesto/versiones/${b.dataset.borrar}`), `${b.dataset.nombre} borrada`); pantallaEjercicios(anio); } catch { /* aviso ya mostrado */ }
  }));
  $('#nuevo-ej')?.addEventListener('click', () => accion(() => api('POST', '/api/presupuesto/ejercicios', { anio: sig }), `Ejercicio ${sig} abierto`).then(() => { location.hash = '#/presupuesto/' + sig; }));
  $('#nueva-v')?.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    const r = await accion(() => api('POST', '/api/presupuesto/versiones', { ejercicio: anio, nombre: f.get('nombre'), copiaDe: f.get('copiaDe') || null }), 'Versión creada');
    location.hash = '#/presupuesto/v/' + r.id;
  });
}

/* =========================================================
   PRESUPUESTO · una versión
   ========================================================= */
const PESTANAS = [['resumen', 'Estado de resultados'], ['ingresos', 'Ingresos'], ['unidades', 'Por unidad'], ['costos', 'Costos y gastos'], ['costo', 'Costo de prestación'], ['nomina', 'Nómina por cargo', 'sensible'], ['sensibilidad', 'Sensibilidad'], ['evaluacion', 'Evaluación del equipo', 'sensible', 2027], ['aprobacion', 'Aprobación']];
/* Nómina por cargo y evaluación: solo con el detalle sensible; la evaluación del equipo existe solo para 2027. */
const pestanasDe = v => PESTANAS.filter(([k, , sens, anio]) => (!sens || modulo('PRESUPUESTO')?.detalleSensible) && (!anio || anio === v.ejercicio));
let cacheVersion = null;

async function pantallaVersion(id, pestana) {
  const v = cacheVersion?.id === id && cacheVersion.t > Date.now() - 2000 ? cacheVersion.v : await api('GET', `/api/presupuesto/versiones/${id}`);
  cacheVersion = { id, v, t: Date.now() };
  const esc0 = almacen.leer('finantia.escenario');
  const escenario = ESCS.includes(esc0) ? esc0 : (v.escenario_oficial || 'Moderado');
  const r = v.resultados[escenario];
  if (pestana === 'supuestos') { almacen.poner('finantia.supVersion', String(id)); location.hash = '#/supuestos'; return; }
  const pestanas = pestanasDe(v);
  if (!pestanas.some(([k]) => k === pestana)) pestana = 'resumen';
  app.innerHTML = `
    <div class="cabeza"><div>
      <div class="miga"><a href="#/presupuesto/${v.ejercicio}">Presupuesto ${v.ejercicio}</a></div>
      <h1>V${v.numero} · ${esc(v.nombre)}</h1>
      <p class="nota"><span class="estado ${v.estado}">${ESTADOS[v.estado]}</span> Ronda ${v.ronda} · calculada ${fecha(r?.calculadoEn)}${v.escenario_oficial ? ' · escenario oficial: ' + v.escenario_oficial : ''}</p></div>
      ${['resumen', 'supuestos'].includes(pestana) ? '' : `<div class="acciones" role="group" aria-label="Escenario">${ESCS.map(e => `<button type="button" class="btn ${e === escenario ? 'primario' : ''}" data-esc="${e}" aria-pressed="${e === escenario}">${e}</button>`).join('')}</div>`}
    </div>
    <div class="kpis">
      ${kpi('Ingreso neto', r.tot.NET)} ${kpi('EBITDA', r.tot.EBITDA, P(r.tot.EBITDA / r.tot.NET) + ' del neto')}
      ${kpi('Resultado neto', r.tot.RN)} ${kpi('Caja mínima', r.caja.saldoMinimo, 'mes ' + MESES[r.caja.mesMinimo])}
    </div>
    <p class="nota">Cifras del escenario ${escenario}.${modulo('PLANEACION') ? ` La proyección 2027–2031 y el valor (VPN, TIR, payback) de esta versión están en <a href="#/planeacion/${v.ejercicio}/${id}">Planeación financiera</a>.` : ''} Los supuestos de esta versión se editan en el módulo <a href="#/presupuesto/v/${id}/supuestos">Supuestos</a>.</p>
    <nav class="pestanas" aria-label="Secciones">${pestanas.map(([k, t]) => `<a href="#/presupuesto/v/${id}/${k}" ${k === pestana ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <section id="cuerpo"></section>`;
  app.querySelectorAll('[data-esc]').forEach(b => b.onclick = () => { almacen.poner('finantia.escenario', b.dataset.esc); pantallaVersion(id, pestana); });
  app.querySelector('.pestanas [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  fijarChat({ modulo: 'PRESUPUESTO', version: id, anio: v.ejercicio, escenario, pagina: (pestanas.find(([k]) => k === pestana) || PESTANAS[0])[1] });
  const cuerpo = $('#cuerpo');
  const fn = {
    resumen: vResumen, ingresos: vIngresos, unidades: vUnidades, costos: vCostos, costo: vCosto,
    sensibilidad: vSensibilidad, supuestos: vSupuestos, aprobacion: vAprobacion, nomina: vNomina, evaluacion: vEvaluacion
  }[pestana] || vResumen;
  if (['ingresos', 'costo', 'sensibilidad'].includes(pestana)) cuerpo.innerHTML = '<p class="nota">Calculando…</p>';
  await fn(cuerpo, v, escenario, { recargar: () => { cacheVersion = null; pantallaVersion(id, pestana); } });
  anchos(cuerpo);
}



/* ---------- Drill down del estado de resultados (el de tres niveles de Finantia Admon 1.0) ----------
   Rubro → línea del presupuesto → centro de costos → cuenta, con el reparto del auxiliar contable 2026.
   El centro de costos y la cuenta solo llegan a quien tiene el detalle sensible; sin él, las líneas de
   nómina de cada rubro se ven agrupadas, como en el simulador de la Junta. Los subtotales se abren por unidad.
   Arriba se escoge Total CEIPA o una unidad, y toda la tabla pasa a esa unidad. */
/** Líneas de un renglón: ingreso bruto y descuentos son las suyas; los rubros, las de su bloque. */
const lineasDe = (D, k) => !D ? [] : D.L.map(([b, c], li) => (k === 'IB' || k === 'DS' ? c === k : b === k && c !== 'IB' && c !== 'DS') ? li : -1).filter(li => li >= 0);
const hayValor = (xs, min = 5e5) => xs.some(x => Math.abs(x || 0) >= min);
const botonAbrir = (id, t) => `<button type="button" class="enlace" data-abrir="${id}" aria-expanded="false">▸ ${t}</button>`;
const marcar = (b, a) => { b.setAttribute('aria-expanded', String(a)); b.textContent = (a ? '▾ ' : '▸ ') + b.textContent.slice(2); };
/** Abre y cierra las filas de un árbol: al cerrar un renglón se cierran también sus hijos. */
function arbol(tabla) {
  const cerrar = id => tabla.querySelectorAll(`tr[data-de="${id}"]`).forEach(tr => {
    tr.hidden = true; const h = tr.querySelector('[data-abrir]'); if (h && h.getAttribute('aria-expanded') === 'true') { marcar(h, false); cerrar(h.dataset.abrir); }
  });
  tabla.addEventListener('click', e => {
    const b = e.target.closest('[data-abrir]'); if (!b) return;
    const abrir = b.getAttribute('aria-expanded') !== 'true';
    marcar(b, abrir);
    if (abrir) tabla.querySelectorAll(`tr[data-de="${b.dataset.abrir}"]`).forEach(tr => { tr.hidden = false; }); else cerrar(b.dataset.abrir);
  });
  return () => tabla.querySelectorAll('[data-abrir][aria-expanded="true"]').forEach(b => { if (!b.closest('tr[data-de]')) { marcar(b, false); cerrar(b.dataset.abrir); } });
}
/** Rubro como % del ingreso neto (sin signo de menos en costos: se leen como "x % del ingreso"). */
const pctIng = (x, base) => (base > 0 && x != null ? P(x / base) : '—');

/* Línea de traslado entre unidades (p. ej. Virtualidad en 2026E: resta en unas unidades y suma en otras, neto ≈ 0) */
const esTraslado = (D, li) => { const v = D.L[li][3] || []; return v.some(x => x < -1e6) && v.some(x => x > 1e6); };
async function detalleSeguro(v) { try { return await detalleLineas(v); } catch { return null; } }

/** Del excedente 2026E al de cada escenario (el puente de Finantia Admon 1.0), con CINTANA aparte. */
function puenteExcedente(v) {
  const b = v.base.base2026, R = v.resultados;
  const pasos = [['Ingreso neto', t => t.NET - b.NET], ['Otros ingresos (con ESIC)', t => t.OI - b.OI], ['Nómina', t => -(t.N - b.N)], ['Cátedra y mentores', t => -(t.C - b.C)],
    ['Variables y ligados al ingreso', t => -(t.V + t.VI - b.V - b.VI)], ['CINTANA', t => -(t.FX - b.FX)], ['Fijos, ESIC y no recurrentes', t => -(t.F - b.F)], ['Depreciación y amortización', t => -(t.DA - b.DA)]];
  return `<div class="tarjeta"><h3>Del excedente 2026E al ${v.ejercicio}</h3>
    <p class="nota">Cuánto suma o resta cada concepto al resultado neto frente a 2026E. Millones de pesos; un valor negativo es un mayor costo o un menor ingreso. CINTANA = USD ${nf0.format(v.cintanaUSD?.[0] ?? 0)} × la TRM ${v.ejercicio} del escenario (ver Supuestos).</p>
    <div class="tabla-cont"><table><thead><tr><th>Concepto</th>${ESCS.map(e => `<th>${e}</th>`).join('')}</tr></thead><tbody>
    <tr class="sub"><td>Excedente 2026E</td>${ESCS.map(() => `<td class="${cls(b.RN)}">${Mn(b.RN)}</td>`).join('')}</tr>
    ${pasos.map(([t, f]) => `<tr class="det"><td>${t}</td>${ESCS.map(e => { const x = f(R[e].tot); return `<td class="${cls(x)}">${Mn(x)}</td>`; }).join('')}</tr>`).join('')}
    <tr class="total"><td>Excedente ${v.ejercicio}</td>${ESCS.map(e => `<td class="${cls(R[e].tot.RN)}">${Mn(R[e].tot.RN)}</td>`).join('')}</tr>
    </tbody></table></div></div>`;
}

/* Selector de nómina en el estado de resultados: qué cargos del plan por persona se costean (como en la pestaña de nómina).
   Cambiarlo recalcula la versión; solo en borrador y con permiso de edición y detalle sensible. */
const MODOS_NOMINA = [['cont', 'Sin vacantes ni cargos nuevos (base)'], ['plan', 'Solo cargos nuevos'], ['vac', 'Solo vacantes'], ['ambos', 'Vacantes y cargos nuevos']];
function selectorNomina(v) {
  const mod = modulo('PRESUPUESTO'), np = v.supuestos?.nominaPlan, sinNom = almacen.leer('finantia.eerrSinNomina') === '1';
  const actual = sinNom ? 'sin' : (np?.modo || '');
  const puede = mod?.editar && mod?.detalleSensible && v.estado === 'BORRADOR';
  const ops = [...(np ? [] : [['', 'Nómina de los datos base']]), ...MODOS_NOMINA.map(([k, t]) => [k, t, !puede && k !== (np?.modo || '')]), ['sin', 'Excluir la nómina (solo vista)']];
  return `<label>Nómina <select id="eerr-nomina" title="Los cargos a costear recalculan la versión (en borrador, con edición y detalle sensible); excluir la nómina es solo una vista">${ops.map(([k, t, dis]) => `<option value="${k}" ${k === actual ? 'selected' : ''} ${dis ? 'disabled' : ''}>${esc(t)}</option>`).join('')}</select></label>${np && !sinNom ? ` <span class="nota">${Mn(np.total)} M</span>` : ''}`;
}
function activarSelectorNomina(v, repintar) {
  const s = $('#eerr-nomina'); if (!s) return;
  const np = v.supuestos?.nominaPlan, modo0 = np?.modo || '';
  s.onchange = async () => {
    if (s.value === 'sin') { almacen.poner('finantia.eerrSinNomina', '1'); return repintar(); }
    almacen.poner('finantia.eerrSinNomina', '0');
    if (s.value === modo0) return repintar();
    const sel = s, val = s.value; sel.disabled = true;
    try {
      await accion(() => api('POST', `/api/presupuesto/versiones/${v.id}/nomina`, val ? { modo: val, personas: np?.personas || {}, ajustes: np?.ajustes || {} } : { modo: null }), 'Nómina aplicada y versión recalculada');
      cacheVersion = null; await pantallaVersion(v.id, 'resumen');
    } catch { sel.value = modo0; sel.disabled = false; }
  };
}

async function vResumen(c, v) {
  const sinNom = almacen.leer('finantia.eerrSinNomina') === '1';
  /* Vista sin nómina: a cada rubro se le resta su nómina (líneas de nómina y cátedra, n_) y se rehacen los subtotales */
  const sn = o => { if (!sinNom || !o) return o; const x = { ...o }; for (const [k, , tipo] of EERR) if (tipo === 'det' && x['n_' + k]) { x[k] -= x['n_' + k]; x['n_' + k] = 0; }
    x.NET = x.IB - x.DS; x.CD = x.PRESTACION + x.ADM_ACADEMICA + x.UNIDADES; x.MD = x.NET - x.CD; x.MB = x.MD - x.VENTAS;
    x.GO = x.TECNOLOGIA + x.CORPORATIVO + x.ADMINISTRATIVOS + x.DIRECCION; x.RO = x.MB - x.GO; x.RN = x.RO + x.OTROS_INGRESOS - x.BANCARIOS - x.DA - x.OTROS_GASTOS; x.EBITDA = x.RN + x.DA; return x; };
  const R0 = v.resultados, R = Object.fromEntries(ESCS.map(e => [e, { ...R0[e], eerr: sn(R0[e].eerr), eerrUnidades: R0[e].eerrUnidades.map(sn) }]));
  const b0 = sn(v.base.eerr2026), BU = v.base.eerr2026Unidades.map(sn), n = v.base.names;
  const D = await detalleSeguro(v), aux = !!D?.DD;
  const u0 = Number(almacen.leer('finantia.eerrUnidad') ?? -1), ui = Number.isInteger(u0) && u0 >= 0 && u0 < n.length ? u0 : -1;
  const b = ui < 0 ? b0 : BU[ui], eerr = e => ui < 0 ? R[e].eerr : R[e].eerrUnidades[ui];
  const G = D ? [D.g26, ...ESCS.map(e => D.esc[e])] : [];
  const lin = (g, li) => (ui < 0 ? g.tot : g.units[ui]).ln[li] || 0;
  /* Una entrada del auxiliar es [unidad (−1 = sobre el total de la línea), centro de costos, cuenta, participación] */
  const aux1 = (g, li, [uu, , , sh]) => uu < 0 ? lin(g, li) * sh : ui >= 0 && ui !== uu ? 0 : (g.units[uu].ln[li] || 0) * sh;
  /* % sobre el ingreso neto de cada columna (del alcance que se está viendo, o de la unidad en su fila) */
  const netos = [b.NET, ...ESCS.map(e => eerr(e).NET)];
  const celdas = (xs, bases = netos) => xs.map((x, j) => `<td class="${cls(x)}">${Mn(x)}</td><td class="pct">${pctIng(x, bases[j])}</td>`).join('') + `<td>${P(xs[0] ? xs[2] / xs[0] - 1 : null)}</td>`;
  const fila = (nivel, de, t, xs, id, hijos, bases) => `<tr class="hijo n${nivel}" data-de="${de}" hidden><td>${id && hijos ? botonAbrir(id, t) : t}</td>${celdas(xs, bases)}</tr>${id && hijos ? hijos : ''}`;
  const porMod = (a, z) => Math.abs(z.xs[2]) - Math.abs(a.xs[2]);
  const nombre = ([cod, nom]) => `${esc(nom)} <i>${esc(cod)}</i>`;
  /* Niveles bajo un rubro: grupo (nómina / costos y gastos) → línea → centro de costos → cuenta. `d` = nivel de la línea. */
  /* La cuenta se abre en terceros (se piden al servidor al abrirla): peso de cada tercero en la cuenta el año anterior */
  let nTerc = 0;
  function cuentas(li, id, ens, d) {
    return ens.map(en => ({ en, xs: G.map(g => aux1(g, li, en)) })).filter(x => hayValor(x.xs, 5e4)).sort(porMod)
      .map(({ en, xs }) => {
        const tid = `${id}-t${nTerc++}`, cod = D.CTN[en[2]][0], cc = D.CCN[en[1]]?.[0] ?? '';
        const t = `<button type="button" class="enlace" data-abrir="${tid}" data-terc data-cuenta="${esc(cod)}" data-cc="${esc(cc)}" data-xs="${xs.join(',')}" data-nivel="${d + 3}" aria-expanded="false">▸ ${nombre(D.CTN[en[2]])}</button>`;
        return `<tr class="hijo n${d + 2}" data-de="${id}" hidden><td>${t}</td>${celdas(xs)}</tr>`;
      }).join('');
  }
  const cacheTerc = new Map();
  async function abrirTerceros(b) {
    if (b.dataset.cargado) return; b.dataset.cargado = '1';
    const tr = b.closest('tr'), xs = b.dataset.xs.split(',').map(Number), tid = b.dataset.abrir, k = `${b.dataset.cuenta}|${b.dataset.cc}`;
    let r;
    try {
      if (!cacheTerc.has(k)) cacheTerc.set(k, api('GET', `/api/presupuesto/ejercicios/${v.ejercicio}/terceros?${new URLSearchParams({ cuenta: b.dataset.cuenta, cc: b.dataset.cc })}`));
      r = await cacheTerc.get(k);
    } catch (e) { cacheTerc.delete(k); delete b.dataset.cargado; return aviso(e.message, true); }
    const visible = b.getAttribute('aria-expanded') === 'true', nv = b.dataset.nivel;
    const html = r.terceros.length
      ? r.terceros.map(t => `<tr class="hijo n${nv} tercero" data-de="${tid}" ${visible ? '' : 'hidden'}><td>${esc(t.nombre || 'Sin nombre')}${t.nit ? ` <i>${esc(t.nit)}</i>` : ''}</td>${celdas(xs.map(x => x * t.peso))}</tr>`).join('')
      : `<tr class="hijo n${nv} tercero" data-de="${tid}" ${visible ? '' : 'hidden'}><td colspan="10" class="nota">${r.hasta ? `Esta cuenta no tiene terceros en el balance por NIT de ${r.anio}.` : `No hay balances por NIT de ${r.anio} cargados en Ejecución.`}</td></tr>`;
    tr.insertAdjacentHTML('afterend', html);
  }
  function centros(li, id, d) {
    const por = new Map(); (D.DD[li] || []).forEach(en => { if (!por.has(en[1])) por.set(en[1], []); por.get(en[1]).push(en); });
    return [...por].map(([cc, ens]) => ({ cc, ens, xs: G.map(g => ens.reduce((s, en) => s + aux1(g, li, en), 0)) })).filter(x => hayValor(x.xs)).sort(porMod)
      .map(({ cc, ens, xs }) => { const idc = `${id}-c${cc}`; return fila(d + 1, id, nombre(D.CCN[cc]), xs, idc, cuentas(li, idc, ens, d)); }).join('');
  }
  const lineas = (de, ls, d) => ls.map(li => ({ li, xs: G.map(g => lin(g, li)) })).filter(x => hayValor(x.xs)).sort(porMod)
    .map(({ li, xs }) => { const id = `${de}-l${li}`; return fila(d, de, esc(D.LN[li]) + (D.aj?.has(li) ? ' <span title="Ajustado en Supuestos › Ajustes por rubro">✎</span>' : ''), xs, id, aux ? centros(li, id, d) : ''); }).join('');
  /* Nómina = líneas de nómina y de cátedra (códigos N y C), como el n_ del motor */
  const esNomina = li => D.L[li][1] === 'N' || D.L[li][1] === 'C';
  function hijosDe(k, tipo) {
    if (tipo !== 'det' && k !== 'IB') return ui < 0 ? n.map((t, i) => ({ t, i, xs: [BU[i][k], ...ESCS.map(e => R[e].eerrUnidades[i][k])] })).filter(x => hayValor(x.xs))
      .map(x => fila(1, k, esc(x.t), x.xs, null, '', [BU[x.i].NET, ...ESCS.map(e => R[e].eerrUnidades[x.i].NET)])).join('') : '';
    const ls = lineasDe(D, k);
    if (sinNom) { const sinN = ls.filter(li => !esNomina(li)); if (!aux && sinN.length < 2) return ''; }
    else if (!aux && ls.length < 2) return '';
    const nom = sinNom ? [] : ls.filter(esNomina), tra = ls.filter(li => !esNomina(li) && esTraslado(D, li)), cos = ls.filter(li => !esNomina(li) && !tra.includes(li));
    if (!tra.length && (!nom.length || !cos.length)) return lineas(k, sinNom ? cos : ls, 1);
    const grupo = (sufijo, t, grp) => { if (!grp.length) return ''; const id = `${k}-${sufijo}`, xs = G.map(g => grp.reduce((s, li) => s + lin(g, li), 0));
      return hayValor(xs) ? fila(1, k, t, xs, id, lineas(id, grp, 2)) : ''; };
    return grupo('gN', 'Nómina', nom) + grupo('gC', 'Costos y gastos', cos) + grupo('gT', 'Traslados entre unidades', tra);
  }
  c.innerHTML = `${D && !D.cuadra ? '<p class="nota neg">El detalle se calculó de nuevo en el navegador y no coincide del todo con lo guardado (el motor cambió). Edite y guarde un supuesto para recalcular la versión.</p>' : ''}
    <div class="tarjeta"><h2>Estado de resultados ${v.ejercicio} · tres escenarios frente a 2026E${sinNom ? ' · sin nómina' : ''}</h2>
    ${sinNom ? '<p class="nota neg">Vista sin nómina: a cada rubro se le resta la nómina de planta y la cátedra (en 2026E y en los tres escenarios). Es solo una vista; la versión no cambia.</p>' : ''}
    <p class="nota">Millones de pesos. La columna % es cada rubro sobre el ingreso neto de esa columna (en las filas por unidad, sobre el ingreso neto de la unidad). La variación es la del escenario Moderado frente a 2026E. ${!D ? 'El detalle por línea no está disponible en este momento.' : aux ? 'Toque un rubro (▸) para abrirlo en nómina y costos y gastos, y luego por línea, centro de costos, cuenta (reparto según el auxiliar contable 2026) y tercero (peso de cada tercero en la cuenta según los balances por NIT del año anterior cargados en Ejecución; es una estimación).' : 'Toque un rubro (▸) para verlo en nómina y costos y gastos, y luego por línea.'}${ui < 0 ? ' Los subtotales se abren por unidad.' : ''}</p>
    <div class="fila-drill">
      <label>Ver <select id="ver-unidad">${['Total CEIPA', ...n].map((t, i) => `<option value="${i - 1}" ${i - 1 === ui ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
      <button type="button" class="btn" id="cerrar-todo">Cerrar todo</button>
      ${selectorNomina(v)}
    </div>
    <div class="tabla-cont"><table id="t-eerr"><thead><tr><th>Rubro${ui < 0 ? '' : ' · ' + esc(n[ui])}</th><th>2026E</th><th class="pct">%</th>${ESCS.map(e => `<th>${e}</th><th class="pct">%</th>`).join('')}<th>Var. Mod.</th></tr></thead><tbody>
    ${EERR.map(([k, t, tipo]) => {
      const hijos = D ? hijosDe(k, tipo) : '';
      return `<tr class="${tipo}"><td>${hijos ? botonAbrir(k, t) : t}</td>${celdas([b[k], ...ESCS.map(e => eerr(e)[k])])}</tr>${hijos}`;
    }).join('')}
    </tbody></table></div></div>
    ${ui < 0 ? puenteExcedente(v) : ''}
    ${sinNom ? '' : `<div class="tarjeta"><h3>Nómina dentro de cada rubro (escenario Moderado${ui < 0 ? '' : ' · ' + esc(n[ui])})</h3>
    <div class="tabla-cont"><table><thead><tr><th>Rubro</th><th>Nómina 2026E</th><th>Nómina ${v.ejercicio}</th><th>% del rubro ${v.ejercicio}</th></tr></thead><tbody>
    ${EERR.filter(x => x[2] === 'det' && eerr('Moderado')['n_' + x[0]]).map(([k, t]) => { const e = eerr('Moderado'); return `<tr><td>${t}</td><td>${Mn(b['n_' + k])}</td><td>${Mn(e['n_' + k])}</td><td>${P(e[k] ? e['n_' + k] / e[k] : null)}</td></tr>`; }).join('')}
    </tbody></table></div></div>`}`;
  $('#cerrar-todo').onclick = arbol($('#t-eerr'));
  $('#t-eerr').addEventListener('click', e => { const b = e.target.closest('[data-terc]'); if (b) abrirTerceros(b); });
  $('#ver-unidad').onchange = e => { almacen.poner('finantia.eerrUnidad', e.target.value); vResumen(c, v); };
  activarSelectorNomina(v, () => vResumen(c, v));
}

async function vUnidades(c, v, escenario) {
  const r = v.resultados[escenario], UA = r.eerrUnidades, B = v.base.eerr2026Unidades, nA = v.base.names;
  const D = await detalleSeguro(v), G = D?.esc[escenario];
  /* Unidades incluidas en el análisis (por defecto, todas); el Total suma solo las elegidas */
  let sel = []; try { sel = JSON.parse(almacen.leer('finantia.unidadesSel') || '[]'); } catch { sel = []; }
  sel = sel.filter(i => Number.isInteger(i) && i >= 0 && i < UA.length); if (!sel.length) sel = UA.map((_, i) => i);
  const todas = sel.length === UA.length, U = sel.map(i => UA[i]), n = sel.map(i => nA[i]);
  const sumar = f => sel.reduce((s, i) => s + (f(i) || 0), 0);
  const totK = k => todas ? r.eerr[k] : sumar(i => UA[i][k]);
  const max = Math.max(...U.map(u => Math.abs(u.EBITDA)), 1);
  /* Cifras en millones o en % del ingreso neto de cada unidad (y del total) */
  /* Vista: '2' millones y % (por defecto), '0' solo millones, '1' solo % */
  const modo = ['0', '1', '2'].includes(almacen.leer('finantia.unidadesPct')) ? almacen.leer('finantia.unidadesPct') : '2';
  const enPct = modo === '1', ambos = modo === '2', netos = [...U.map(u => u.NET), totK('NET')];
  const celda = (x, j) => enPct ? `<td class="${cls(x)}">${pctIng(x, netos[j])}</td>`
    : `<td class="${cls(x)}">${Mn(x)}</td>` + (ambos ? `<td class="pct">${pctIng(x, netos[j])}</td>` : '');
  const thPct = ambos ? '<th class="pct">%</th>' : '';
  const xsDe = li => [...sel.map(i => G.units[i].ln[li] || 0), todas ? G.tot.ln[li] || 0 : sumar(i => G.units[i].ln[li])];
  const filas = (de, ls, d) => ls.map(li => ({ li, xs: xsDe(li) })).filter(x => hayValor(x.xs))
    .sort((a, z) => Math.abs(z.xs[z.xs.length - 1]) - Math.abs(a.xs[a.xs.length - 1]))
    .map(({ li, xs }) => `<tr class="hijo n${d}" data-de="${de}" hidden><td>${esc(D.LN[li])}</td>${xs.map(celda).join('')}</tr>`).join('');
  /* Rubro → nómina (N y C) / costos y gastos → línea */
  const lineas = (k, tipo) => {
    const ls = tipo === 'det' && k !== 'DS' && D ? lineasDe(D, k) : [];
    const nom = ls.filter(li => D.L[li][1] === 'N' || D.L[li][1] === 'C'), tra = ls.filter(li => !nom.includes(li) && esTraslado(D, li)), cos = ls.filter(li => !nom.includes(li) && !tra.includes(li));
    if (!tra.length && (!nom.length || !cos.length)) return filas(k, ls, 1);
    const grupo = (suf, t, grp) => { if (!grp.length) return ''; const id = `${k}-${suf}`, xs = xsDe(grp[0]).map((_, j) => grp.reduce((s, li) => s + xsDe(li)[j], 0));
      return hayValor(xs) ? `<tr class="hijo n1" data-de="${k}" hidden><td>${botonAbrir(id, t)}</td>${xs.map(celda).join('')}</tr>${filas(id, grp, 2)}` : ''; };
    return grupo('gN', 'Nómina', nom) + grupo('gC', 'Costos y gastos', cos) + grupo('gT', 'Traslados entre unidades', tra);
  };
  const tTot = todas ? 'Total' : 'Total elegidas';
  c.innerHTML = `<div class="tarjeta"><h2>Estado de resultados por unidad · ${escenario}</h2><p class="nota">${enPct || ambos ? `${ambos ? 'Millones de pesos y, al lado, ' : ''}cada rubro como % del ingreso neto de la unidad (en ${tTot}, del ingreso neto ${todas ? 'de CEIPA' : 'de las unidades elegidas'}).` : 'Millones de pesos.'}${todas ? '' : ' El total suma solo las unidades elegidas.'}${D ? ' Toque un rubro para ver sus líneas del presupuesto en cada unidad.' : ''}</p>
    <fieldset class="sel-unidades"><legend>Unidades en el análisis</legend>
      ${nA.map((x, i) => `<label class="chip"><input type="checkbox" data-uni="${i}" ${sel.includes(i) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}
      <button class="btn" type="button" id="uni-todas" ${todas ? 'disabled' : ''}>Todas</button></fieldset>
    <div class="fila-drill"><label>Cifras <select id="unidades-pct">${[['2', 'Millones y % del ingreso neto'], ['0', 'Solo millones de pesos'], ['1', 'Solo % del ingreso neto']].map(([k, t]) => `<option value="${k}" ${modo === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="tabla-cont"><table id="t-unidades"><thead><tr><th>Rubro</th>${n.map(x => `<th>${esc(x)}</th>${thPct}`).join('')}<th>${tTot}</th>${thPct}</tr></thead><tbody>
    ${EERR.map(([k, t, tipo]) => { const h = lineas(k, tipo); return `<tr class="${tipo}"><td>${h ? botonAbrir(k, t) : t}</td>${[...U.map(u => u[k]), totK(k)].map(celda).join('')}</tr>${h}`; }).join('')}
    ${enPct || ambos ? '' : `<tr><td>Margen EBITDA</td>${U.map(u => `<td>${P(u.NET ? u.EBITDA / u.NET : null)}</td>`).join('')}<td>${P(totK('NET') ? totK('EBITDA') / totK('NET') : null)}</td></tr>`}
    </tbody></table></div></div>
    <div class="rejilla">
    <div class="tarjeta"><h3>EBITDA por unidad</h3><div class="barras">
      ${U.map((u, i) => { const w = Math.abs(u.EBITDA) / max * 50; return `<div class="barra"><span>${esc(n[i])}</span><span class="pista"><span class="llenado ${u.EBITDA < 0 ? 'neg' : ''}" data-w="${w.toFixed(2)}" data-l="${(u.EBITDA < 0 ? 50 - w : 50).toFixed(2)}"></span></span><span>${M(u.EBITDA)}</span></div>`; }).join('')}
    </div><p class="nota">El centro de la barra es cero.</p></div>
    <div class="tarjeta"><h3>Ingreso neto frente a 2026E</h3><div class="tabla-cont"><table><thead><tr><th>Unidad</th><th>2026E</th><th>${v.ejercicio}</th><th>Var.</th></tr></thead><tbody>
      ${sel.map(i => { const u = UA[i], b = B[i].IB - B[i].DS; return `<tr><td>${esc(nA[i])}</td><td>${Mn(b)}</td><td>${Mn(u.NET)}</td><td>${P(b ? u.NET / b - 1 : null)}</td></tr>`; }).join('')}
    </tbody></table></div></div></div>`;
  arbol($('#t-unidades'));
  $('#unidades-pct').onchange = e => { almacen.poner('finantia.unidadesPct', e.target.value); vUnidades(c, v, escenario); };
  const guardarSel = xs => { almacen.poner('finantia.unidadesSel', JSON.stringify(xs)); vUnidades(c, v, escenario); };
  c.querySelectorAll('[data-uni]').forEach(x => x.onchange = () => {
    const xs = [...c.querySelectorAll('[data-uni]:checked')].map(y => Number(y.dataset.uni));
    if (!xs.length) { x.checked = true; return aviso('Deje al menos una unidad', true); }
    guardarSel(xs.length === UA.length ? [] : xs);
  });
  $('#uni-todas').onclick = () => guardarSel([]);
}

/* ---------- Costos y gastos: todos los rubros de costo y gasto, con selector por unidad y por rubro ----------
   Rubro → línea del presupuesto → centro de costos → cuenta (reparto del auxiliar 2026, solo con detalle sensible).
   Por defecto deja fuera la nómina (está en su propia pestaña); se puede incluir. Unidades lado a lado en el escenario elegido. */
const RUBROS_COSTO = EERR.filter(([k, , tipo]) => tipo === 'det' && !['DS', 'OTROS_INGRESOS'].includes(k));
async function vCostos(c, v, escenario) {
  const D = await detalleSeguro(v), nA = v.base.names;
  if (!D) { c.innerHTML = '<div class="tarjeta"><h2>Costos y gastos</h2><p class="nota">El detalle por línea no está disponible en este momento.</p></div>'; return; }
  const aux = !!D.DD, g26 = D.g26, gE = D.esc[escenario];
  /* Unidades en columnas (por defecto, todas); el total suma solo las elegidas */
  let sel = []; try { sel = JSON.parse(almacen.leer('finantia.costosSel') || '[]'); } catch { sel = []; }
  sel = sel.filter(i => Number.isInteger(i) && i >= 0 && i < nA.length); if (!sel.length) sel = nA.map((_, i) => i);
  const todas = sel.length === nA.length;
  const r0 = almacen.leer('finantia.costosRubro'), rk = RUBROS_COSTO.some(([k]) => k === r0) ? r0 : '';
  const conNom = almacen.leer('finantia.costosNomina') === '1';
  const esNomina = li => D.L[li][1] === 'N' || D.L[li][1] === 'C';
  const rubros = RUBROS_COSTO.filter(([k]) => !rk || k === rk);
  const lineasR = k => lineasDe(D, k).filter(li => conNom || !esNomina(li));
  /* Valor de una línea (o de un reparto del auxiliar) en cada columna: unidades elegidas, total elegidas, total 2026E */
  const enU = (g, li, u, en) => { const x = g.units[u].ln[li] || 0; if (!en) return x; const [uu, , , sh] = en; return uu < 0 || uu === u ? x * sh : 0; };
  /* columnas: unidades elegidas (escenario), total elegidas, total 2026E y, ocultas, 2026E de cada unidad (para el color) */
  const cols = (li, en) => { const us = sel.map(u => enU(gE, li, u, en)), bs = sel.map(u => enU(g26, li, u, en)); return [...us, us.reduce((a, x) => a + x, 0), bs.reduce((a, x) => a + x, 0), ...bs]; };
  const sumaC = xss => xss.reduce((a, xs) => a.map((x, j) => x + xs[j]), Array(2 * sel.length + 2).fill(0));
  const T = sumaC(rubros.flatMap(([k]) => lineasR(k)).map(li => cols(li)));
  const nT = sel.length; /* índice de la columna total elegidas; nT + 1 = 2026E */
  /* Color: por debajo de lo ejecutado 2026E, o por encima de 2026E × (1 + IPC del escenario) */
  const ipc = v.supuestos?.params?.[escenario]?.ipc ?? v.porDefecto[escenario].ipc;
  const alerta = (x, b) => { if (Math.abs(x) < 5e5 && Math.abs(b) < 5e5) return ''; if (x < 0 || b < 0) return ''; if (x < b * 0.999) return ' cg-bajo'; if (x > b * (1 + ipc) * 1.001 + 5e5 * (b ? 0 : 1)) return ' cg-sobre'; return ''; };
  const tip = (x, b) => { const a = alerta(x, b); return a ? ` title="${a === ' cg-bajo' ? 'Por debajo de lo ejecutado' : 'Por encima del incremento (IPC ' + P(ipc) + ') sobre lo ejecutado'} en 2026E: ${Mn(b)}"` : ''; };
  const celdas = xs => xs.slice(0, nT).map((x, j) => `<td class="${cls(x)}${alerta(x, xs[nT + 2 + j])}"${tip(x, xs[nT + 2 + j])}>${Mn(x)}</td>`).join('')
    + `<td class="${cls(xs[nT])}${alerta(xs[nT], xs[nT + 1])}"${tip(xs[nT], xs[nT + 1])}><b>${Mn(xs[nT])}</b></td><td class="pct">${T[nT] ? P(xs[nT] / T[nT]) : '—'}</td><td>${Mn(xs[nT + 1])}</td><td>${P(xs[nT + 1] ? xs[nT] / xs[nT + 1] - 1 : null)}</td>`;
  const porTot = (a, z) => Math.abs(z.xs[nT]) - Math.abs(a.xs[nT]);
  const nombre = ([cod, nom]) => `${esc(nom)} <i>${esc(cod)}</i>`;
  const fila = (nivel, de, t, xs, id, hijos) => `<tr class="hijo n${nivel}" data-de="${de}" hidden><td>${id && hijos ? botonAbrir(id, t) : t}</td>${celdas(xs)}</tr>${id && hijos ? hijos : ''}`;
  const cuentas = (li, id, ens, d) => ens.map(en => ({ en, xs: cols(li, en) })).filter(x => hayValor(x.xs, 5e4)).sort(porTot)
    .map(({ en, xs }) => `<tr class="hijo n${d + 2}" data-de="${id}" hidden><td>${nombre(D.CTN[en[2]])}</td>${celdas(xs)}</tr>`).join('');
  const centros = (li, id, d) => { const por = new Map(); (D.DD[li] || []).forEach(en => { if (!por.has(en[1])) por.set(en[1], []); por.get(en[1]).push(en); });
    return [...por].map(([cc, ens]) => ({ cc, ens, xs: sumaC(ens.map(en => cols(li, en))) })).filter(x => hayValor(x.xs)).sort(porTot)
      .map(({ cc, ens, xs }) => { const idc = `${id}-c${cc}`; return fila(d + 1, id, nombre(D.CCN[cc]), xs, idc, cuentas(li, idc, ens, d)); }).join(''); };
  const lineas = (de, ls, d) => ls.map(li => ({ li, xs: cols(li) })).filter(x => hayValor(x.xs)).sort(porTot)
    .map(({ li, xs }) => { const id = `${de}-l${li}`; return fila(d, de, esc(D.LN[li]) + (esTraslado(D, li) ? ' <i>traslado entre unidades</i>' : '') + (esNomina(li) ? ' <i>nómina</i>' : '') + (D.aj?.has(li) ? ' <span title="Ajustado en Supuestos › Ajustes por rubro">✎</span>' : ''), xs, id, aux ? centros(li, id, d) : ''); }).join('');
  const cuerpoT = rubros.map(([k, t]) => { const ls = lineasR(k), xs = sumaC(ls.map(li => cols(li))); if (!hayValor(xs)) return ''; const h = lineas(k, ls, 1);
    return `<tr class="det"><td>${h ? botonAbrir(k, t) : t}</td>${celdas(xs)}</tr>${h}`; }).join('');
  const tTot = todas ? 'Total' : 'Total elegidas';
  c.innerHTML = `${!D.cuadra ? '<p class="nota neg">El detalle se calculó de nuevo en el navegador y no coincide del todo con lo guardado (el motor cambió). Edite y guarde un supuesto para recalcular la versión.</p>' : ''}
    <div class="tarjeta"><h2>Costos y gastos ${v.ejercicio} por unidad · ${escenario}</h2>
    <p class="nota">Millones de pesos del escenario ${escenario} (se cambia arriba), una columna por unidad. ${tTot}: la suma de las unidades elegidas; el % es cada renglón sobre el total de costos y gastos de la selección; al lado, 2026E y la variación. ${conNom ? 'Incluye la nómina y la cátedra (marcadas «nómina»).' : 'Sin nómina ni cátedra: están en «Nómina por cargo» y en el estado de resultados.'} Toque un rubro (▸) para ver sus líneas${aux ? ', luego el centro de costos y la cuenta (reparto según el auxiliar contable 2026)' : ''}.</p>
    <div class="leyenda"><span><b class="cg-bajo"></b>Por debajo de lo ejecutado en 2026E</span><span><b class="cg-sobre"></b>Por encima de 2026E + el incremento aplicado (IPC ${escenario} ${P(ipc)})</span><span class="nota">Se compara cada celda con la misma unidad en 2026E; pase el cursor para ver el valor de 2026E.</span></div>
    <fieldset class="sel-unidades"><legend>Unidades en el análisis</legend>
      ${nA.map((x, i) => `<label class="chip"><input type="checkbox" data-cgu="${i}" ${sel.includes(i) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}
      <button class="btn" type="button" id="cg-todas" ${todas ? 'disabled' : ''}>Todas</button></fieldset>
    <div class="fila-drill">
      <label>Rubro <select id="cg-rubro"><option value="">Todos los rubros</option>${RUBROS_COSTO.map(([k, t]) => `<option value="${k}" ${k === rk ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="chip"><input type="checkbox" id="cg-nomina" ${conNom ? 'checked' : ''}> Incluir nómina</label>
      <button type="button" class="btn" id="cg-cerrar">Cerrar todo</button>
    </div>
    <div class="tabla-cont"><table id="t-costos"><thead><tr><th>Rubro · línea</th>${sel.map(i => `<th>${esc(nA[i])}</th>`).join('')}<th>${tTot}</th><th class="pct">%</th><th>2026E</th><th>Var.</th></tr></thead><tbody>
    ${cuerpoT || `<tr><td colspan="${nT + 5}" class="nota">No hay costos ni gastos en esta selección.</td></tr>`}
    <tr class="total"><td>Total costos y gastos</td>${celdas(T)}</tr>
    </tbody></table></div></div>`;
  $('#cg-cerrar').onclick = arbol($('#t-costos'));
  const guardarSel = xs => { almacen.poner('finantia.costosSel', JSON.stringify(xs)); vCostos(c, v, escenario); };
  c.querySelectorAll('[data-cgu]').forEach(x => x.onchange = () => {
    const xs = [...c.querySelectorAll('[data-cgu]:checked')].map(y => Number(y.dataset.cgu));
    if (!xs.length) { x.checked = true; return aviso('Deje al menos una unidad', true); }
    guardarSel(xs.length === nA.length ? [] : xs);
  });
  $('#cg-todas').onclick = () => guardarSel([]);
  $('#cg-rubro').onchange = e => { almacen.poner('finantia.costosRubro', e.target.value); vCostos(c, v, escenario); };
  $('#cg-nomina').onchange = e => { almacen.poner('finantia.costosNomina', e.target.checked ? '1' : '0'); vCostos(c, v, escenario); };
  anchos(c);
}


/* ---------- supuestos ---------- */
const SUP_ESC = [
  ['price', 'Incremento de matrícula', 'p'], ['ipc', 'IPC', 'p'], ['sm', 'Incremento del SMMLV', 'p'],
  ['cump', 'Cumplimiento de metas de nuevos', 'p'], ['cumpURE', 'Cumplimiento meta URE', 'p'], ['dpp', 'Ajuste del descuento (pp)', 'p']
];
const SUP_UNI = [['des', 'Deserción de antiguos'], ['dNew', 'Variación de estudiantes nuevos (unidades sin metas por intake)'], ['catAdj', 'Ajuste de cátedra']];

async function vSupuestos(c, v, _esc, ctx, solo) {
  const mod = modulo('PRESUPUESTO'), editable = mod.editar && v.estado === 'BORRADOR';
  const val = (e, k) => v.supuestos?.params?.[e]?.[k] ?? v.porDefecto[e][k];
  const cambiado = (e, k) => v.supuestos?.params?.[e]?.[k] !== undefined;
  const inp = (e, k, x, i) => {
    const id = `${e}.${k}${i == null ? '' : '.' + i}`, num = (x * 100).toFixed(2).replace(/\.?0+$/, '');
    return editable ? `<input class="inp-num" type="number" step="0.01" inputmode="decimal" data-k="${id}" value="${num}" aria-label="${esc(id)}">` : P(x);
  };
  const tablaEsc = ks => `<div class="tabla-cont"><table><thead><tr><th>Supuesto</th>${ESCS.map(e => `<th>${e}</th>`).join('')}</tr></thead><tbody>
    ${SUP_ESC.filter(([k]) => ks.includes(k)).map(([k, t]) => `<tr><td>${t}</td>${ESCS.map(e => `<td>${cambiado(e, k) ? '• ' : ''}${inp(e, k, val(e, k))}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
  const tablaUni = ([k, t]) => `<div class="tarjeta"><h3>${t} por unidad</h3><div class="tabla-cont"><table><thead><tr><th>Escenario</th>${v.base.names.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>
      ${ESCS.map(e => `<tr><td>${cambiado(e, k) ? '• ' : ''}${e}</td>${val(e, k).map((x, i) => `<td>${inp(e, k, x, i)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div></div>`;
  const uni = k => SUP_UNI.find(x => x[0] === k);
  /* Pestañas de Supuestos: cada variable vive en una sola (un dueño por variable) */
  const SUBP = [['macro', 'Macro y precios'], ['metas', 'Ingresos y metas comerciales'], ['costo', 'Docencia y costo de prestación'], ['rubros', 'Ajustes por rubro'], ['archivos', 'Archivos']];
  const sp0 = solo || almacen.leer('finantia.supPestana'), sp = SUBP.some(([k]) => k === sp0) ? sp0 : 'macro';
  c.innerHTML = `<div class="tarjeta"><div class="cabeza"><h2>Supuestos de la versión</h2>
      <div class="acciones">${editable ? '<button class="btn primario" id="guardar" type="button" disabled>Guardar y recalcular</button>' : ''}</div></div>
    <p class="nota">${editable ? 'Valores en porcentaje (la TRM, en pesos). Los cambios de las tablas por escenario y por unidad se guardan juntos con este botón, aunque estén en pestañas distintas; las metas, los profesores TC y los topes tienen su propio botón. Todo queda en la bitácora con el valor anterior.' : v.estado === 'BORRADOR' ? 'Solo lectura: su rol no edita supuestos.' : 'Solo lectura: la versión ya no es un borrador. Para cambiarla, cree una copia.'} Marcados con • los que difieren del valor por defecto. Planeación académica toma de aquí el incremento de matrícula, el IPC, las metas y los topes.</p>
    ${solo ? '' : `<nav class="pestanas" aria-label="Grupos de supuestos">${SUBP.map(([k, t]) => `<a href="#" data-sp="${k}" ${k === sp ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`}</div>
    <div data-panel="macro" ${sp === 'macro' ? '' : 'hidden'}>
    <div class="tarjeta"><h3>Precios e inflación por escenario</h3>${tablaEsc(['price', 'ipc', 'sm'])}
      <p class="nota">El IPC y el incremento del SMMLV mueven la nómina (plan por persona) y los costos; el incremento de matrícula, el valor de cada periodo.</p></div>
    <div class="tarjeta"><h3>TRM y pago a CINTANA</h3>
      <p class="nota">TRM en pesos por dólar. El pago a CINTANA es de USD ${nf0.format(v.cintanaUSD?.[0] ?? 0)} al año en ${(v.cintanaUSD || []).map((u, i) => u ? v.ejercicio + i : null).filter(Boolean).join(' y ')}; el contrato sigue vigente en ${v.ejercicio + 2} sin pago y luego termina, así que la TRM de esos años no cambia el resultado. El costo va en Dirección institucional (línea Cintana) y, en 2026E, fue de ${M(v.base.base2026.FX)}.</p>
      <div class="tabla-cont"><table><thead><tr><th>Escenario</th>${val('Moderado', 'trm').map((_, i) => `<th>TRM ${v.ejercicio + i}</th>`).join('')}</tr></thead><tbody>
      ${ESCS.map(e => `<tr><td>${cambiado(e, 'trm') ? '• ' : ''}${e}</td>${val(e, 'trm').map((x, i) => `<td>${editable ? `<input class="inp-num" type="number" step="50" min="1000" inputmode="decimal" data-k="${e}.trm.${i}" data-cop="1" value="${x}" aria-label="TRM ${v.ejercicio + i} ${e}">` : nf0.format(x)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>
      <h4>Pago a CINTANA en pesos</h4>
      <div class="tabla-cont"><table><thead><tr><th>Escenario</th>${val('Moderado', 'trm').map((_, i) => `<th>${v.ejercicio + i}</th>`).join('')}</tr></thead><tbody>
      <tr class="det"><td>USD</td>${val('Moderado', 'trm').map((_, i) => `<td>${nf0.format(v.cintanaUSD?.[i] || 0)}</td>`).join('')}</tr>
      ${ESCS.map(e => `<tr><td>${e}</td>${val(e, 'trm').map((x, i) => `<td>${Mn((v.cintanaUSD?.[i] || 0) * x)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div><p class="nota">Millones de pesos.</p></div></div>
    <div data-panel="metas" ${sp === 'metas' ? '' : 'hidden'}>
    <div class="tarjeta"><h3>Cumplimiento de metas y descuento por escenario</h3>${tablaEsc(['cump', 'cumpURE', 'dpp'])}
      <p class="nota">En pregrado, especializaciones y maestrías el Moderado toma los estudiantes de Planeación académica (ingreso, costos variables y otros ingresos). Ahí el cumplimiento, la deserción y la variación de nuevos solo separan el Pesimista y el Optimista del Moderado y sirven de choque en la sensibilidad; en Plus, Extensión y URE siguen moviendo su volumen.</p></div>
    ${tablaUni(uni('des'))}${tablaUni(uni('dNew'))}
    ${(() => { const ev = v.supuestos?.esicVentas ?? v.esicPorDefecto?.ventas ?? 0, ep = v.supuestos?.esicPct ?? v.esicPorDefecto?.pct ?? 0, mc = v.supuestos?.esicVentas != null || v.supuestos?.esicPct != null;
      return `<div class="tarjeta"><h3>Participación ESIC</h3>
      <p class="nota">Otros ingresos de Sabaneta: ventas de pregrado de ESIC × participación de CEIPA, igual en los tres escenarios. ESIC tiene su propio equipo y programación: sus estudiantes no pagan matrícula a CEIPA ni abren grupos o cátedra, y su costo de 2026E no sigue en ${v.ejercicio}. ${mc ? '• Valor cargado en esta versión.' : 'Valor por defecto del modelo, pendiente de validar con el convenio ESIC.'}</p>
      <div class="tabla-cont"><table><thead><tr><th>Ventas de pregrado ESIC (millones)</th><th>Participación de CEIPA (%)</th><th>Ingreso CEIPA (millones)</th></tr></thead><tbody><tr>
        <td>${editable ? `<input class="inp-num" type="number" min="0" step="1" inputmode="decimal" id="esic-ventas" value="${+(ev / 1e6).toFixed(1)}" aria-label="Ventas de pregrado ESIC en millones">` : Mn(ev)}</td>
        <td>${editable ? `<input class="inp-num" type="number" min="0" max="100" step="0.1" inputmode="decimal" id="esic-pct" value="${+(ep * 100).toFixed(2)}" aria-label="Participación ESIC en porcentaje">` : P(ep)}</td>
        <td id="esic-ingreso">${Mn(ev * ep)}</td></tr></tbody></table></div>
      ${editable ? '<div class="acciones"><button class="btn" type="button" id="guardar-esic" disabled>Guardar participación ESIC</button></div>' : ''}</div>`; })()}
    <div id="sup-operativos"><p class="nota">Cargando metas y docencia…</p></div></div>
    <div data-panel="costo" ${sp === 'costo' ? '' : 'hidden'}>
    ${tablaUni(uni('catAdj'))}
    <div id="sup-docencia"></div></div>
    <div data-panel="rubros" ${sp === 'rubros' ? '' : 'hidden'}><div id="sup-rubros"><p class="nota">Cargando ajustes…</p></div></div>
    <div data-panel="archivos" ${sp === 'archivos' ? '' : 'hidden'}><div id="sup-archivos"><p class="nota">Cargando archivos…</p></div></div>
`;
  c.querySelectorAll('[data-sp]').forEach(a => a.onclick = e => {
    e.preventDefault(); almacen.poner('finantia.supPestana', a.dataset.sp);
    c.querySelectorAll('[data-sp]').forEach(x => { if (x !== a) x.removeAttribute('aria-current'); else x.setAttribute('aria-current', 'page'); });
    c.querySelectorAll('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== a.dataset.sp; });
  });
  vArchivos($('#sup-archivos'), v.ejercicio).catch(e => { $('#sup-archivos').innerHTML = `<div class="tarjeta"><p class="nota">${esc(e.message)}</p></div>`; });
  vAjustesRubro($('#sup-rubros'), v, ctx).catch(e => { $('#sup-rubros').innerHTML = `<div class="tarjeta"><p class="nota">${esc(e.message)}</p></div>`; });
  await vSupuestosOperativos($('#sup-operativos'), v, ctx);
  { const doc = $('#sup-operativos').lastElementChild; if (doc && doc.querySelector('#topes')) $('#sup-docencia').append(doc); }
  if (!editable) return;
  {
    const vi = $('#esic-ventas'), pi = $('#esic-pct'), b = $('#guardar-esic');
    const leer = () => ({ esicVentas: Number(vi.value) * 1e6, esicPct: Number(pi.value) / 100 });
    const al = () => { const x = leer(); $('#esic-ingreso').textContent = Mn(x.esicVentas * x.esicPct); b.disabled = false; };
    vi.addEventListener('input', e => { e.stopPropagation(); al(); }); pi.addEventListener('input', e => { e.stopPropagation(); al(); });
    b.onclick = async () => {
      const x = leer(); if (!(x.esicVentas >= 0) || !(x.esicPct >= 0 && x.esicPct <= 1)) return aviso('Ventas en millones y participación entre 0 y 100%', true);
      await accion(() => api('PATCH', `/api/presupuesto/versiones/${v.id}/supuestos`, x), 'Participación ESIC guardada y versión recalculada');
      cacheVersion = null; ctx.recargar();
    };
  }
  const pend = {};
  c.addEventListener('input', e => {
    const k = e.target.dataset.k; if (!k) return;
    pend[k] = Number(e.target.value) / (e.target.dataset.cop ? 1 : 100); $('#guardar').disabled = !Object.keys(pend).length;
  });
  $('#guardar').onclick = async () => {
    const params = {};
    for (const [k, x] of Object.entries(pend)) {
      if (!isFinite(x)) return aviso('Hay un valor que no es un número', true);
      const [e, campo, i] = k.split('.');
      params[e] ??= {};
      if (i == null) params[e][campo] = x;
      else { params[e][campo] ??= [...val(e, campo)]; params[e][campo][Number(i)] = x; }
    }
    await accion(() => api('PATCH', `/api/presupuesto/versiones/${v.id}/supuestos`, { params }), 'Supuestos guardados y versión recalculada');
    cacheVersion = null; ctx.recargar();
  };
}

/* ---------- aprobación ---------- */
async function vAprobacion(c, v) {
  const mod = modulo('PRESUPUESTO');
  const historial = await api('GET', `/api/presupuesto/versiones/${v.id}/bitacora`);
  const yoEnvie = historial.some(h => h.accion === 'ENVIAR_REVISION' && h.nombre === sesion.perfil.nombre) && v.enviada_por === sesion.perfil.id;
  const puedeEnviar = mod.editar && v.estado === 'BORRADOR';
  const puedeDecidir = mod.aprobar && v.estado === 'EN_REVISION';
  let lineas = null;
  if (v.estado === 'APROBADA' || v.estado === 'REEMPLAZADA') lineas = await api('GET', `/api/presupuesto/versiones/${v.id}/lineas`);

  c.innerHTML = `<div class="rejilla">
    <div class="tarjeta"><h2>Estado de la versión</h2>
      <p><span class="estado ${v.estado}">${ESTADOS[v.estado]}</span> · ronda ${v.ronda}</p>
      <ul class="historial">
        <li>Creada ${fecha(v.creada_en)}</li>
        ${v.enviada_en ? `<li>Enviada a revisión ${fecha(v.enviada_en)}</li>` : ''}
        ${v.aprobada_en ? `<li>Aprobada ${fecha(v.aprobada_en)} · escenario oficial ${esc(v.escenario_oficial)}</li>` : ''}
        ${v.reemplazada_en ? `<li>Reemplazada ${fecha(v.reemplazada_en)}</li>` : ''}
      </ul>
      ${puedeEnviar ? `<p class="nota">Al enviarla, la versión queda bloqueada para edición hasta que la aprueben o la devuelvan.</p><button class="btn primario" id="enviar" type="button">Enviar a revisión</button>` : ''}
      ${puedeDecidir ? (yoEnvie ? '<p class="nota">Usted envió esta versión, así que no puede aprobarla. La decide otro aprobador.</p>' : `
        <form id="decidir">
          <label class="campo">Observaciones<textarea name="obs" maxlength="2000" placeholder="Obligatorias para devolver"></textarea></label>
          <div class="formfila">
            <label class="campo">Escenario oficial<select name="esc">${ESCS.map(e => `<option ${e === 'Moderado' ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
            <button class="btn primario" type="submit" value="aprobar">Aprobar</button>
            <button class="btn peligro" type="submit" value="devolver">Devolver con observaciones</button>
          </div></form>`) : ''}
      ${v.estado === 'EN_REVISION' && !mod.aprobar ? '<p class="nota">Esperando la decisión de los aprobadores.</p>' : ''}
    </div>
    <div class="tarjeta"><h2>Decisiones</h2>
      ${v.decisiones.length ? `<ul class="historial">${v.decisiones.map(d => `<li><time>${fecha(d.fecha)}</time><b>${esc(d.nombre)}</b> ${d.decision === 'APROBAR' ? 'aprobó' : 'devolvió'} (ronda ${d.ronda})${d.observaciones ? `<div class="nota">${esc(d.observaciones)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="nota">Todavía no hay decisiones.</p>'}
    </div></div>
    ${lineas ? vLineas(lineas, v) : ''}
    <div class="tarjeta"><h2>Historial de la versión</h2>
      <ul class="historial">${historial.map(h => `<li><time>${fecha(h.fecha)}</time><b>${esc(h.nombre || 'Sistema')}</b> · ${esc(ACCIONES[h.accion] || h.accion)}${resumenCambio(h)}</li>`).join('')}</ul></div>`;

  $('#enviar')?.addEventListener('click', async () => {
    await accion(() => api('POST', `/api/presupuesto/versiones/${v.id}/enviar`), 'Versión enviada a revisión');
    cacheVersion = null; pantallaVersion(v.id, 'aprobacion');
  });
  $('#decidir')?.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target), que = e.submitter?.value;
    if (que === 'devolver' && !String(f.get('obs')).trim()) return aviso('Para devolver la versión escriba las observaciones', true);
    const r = await accion(() => que === 'devolver'
      ? api('POST', `/api/presupuesto/versiones/${v.id}/devolver`, { observaciones: f.get('obs') })
      : api('POST', `/api/presupuesto/versiones/${v.id}/aprobar`, { observaciones: f.get('obs') || null, escenarioOficial: f.get('esc') }));
    aviso(que === 'devolver' ? 'Versión devuelta al borrador' : r?.estado === 'APROBADA' ? 'Versión aprobada' : `Aprobación registrada (${r.aprobaciones} de ${r.requeridas})`);
    cacheVersion = null; pantallaVersion(v.id, 'aprobacion');
  });
}

function resumenCambio(h) {
  if (h.accion !== 'EDITAR_SUPUESTOS' || !h.despues?.params) return '';
  const partes = [];
  for (const [e, o] of Object.entries(h.despues.params)) for (const [k, x] of Object.entries(o)) {
    const antes = h.antes?.params?.[e]?.[k];
    const f = y => Array.isArray(y) ? y.map(P).join(' / ') : typeof y === 'number' ? P(y) : 'por defecto';
    partes.push(`${e} · ${k}: ${f(antes)} → ${f(x)}`);
  }
  return `<div class="nota">${esc(partes.join('; '))}</div>`;
}

function vLineas(lineas, v) {
  const nombres = Object.fromEntries(EERR.map(([k, t]) => [k, t]));
  const grupos = {};
  for (const l of lineas) {
    const k = l.bloque === 'INGRESOS' ? l.codigo : l.bloque;
    grupos[k] ??= { total: 0, n: new Set() }; grupos[k].total += l.valor; grupos[k].n.add(l.linea);
  }
  return `<div class="tarjeta"><h2>Líneas presupuestales aprobadas</h2>
    <p class="nota">${nf0.format(lineas.length)} registros (línea × unidad × mes) del escenario ${esc(v.escenario_oficial)}. Son la base del seguimiento a la ejecución.</p>
    <div class="tabla-cont"><table><thead><tr><th>Rubro</th><th>Líneas</th><th>Total año</th></tr></thead><tbody>
    ${Object.entries(grupos).map(([b, x]) => `<tr><td>${esc(nombres[b] || b)}</td><td>${x.n.size}</td><td>${M(x.total)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}

/* =========================================================
   ADMINISTRACIÓN
   ========================================================= */
const CON_PREGUNTAS = ['PRESUPUESTO', 'EJECUCION', 'PLANEACION', 'ACADEMICA'];
const ADM = [['usuarios', 'Usuarios y accesos'], ['aprobacion', 'Aprobaciones'], ['bancos', 'Bancos y cuentas'], ['bitacora', 'Bitácora']];

async function pantallaAdmin(seccion) {
  app.innerHTML = `<div class="cabeza"><div><div class="miga">Administración</div><h1>${esc((ADM.find(a => a[0] === seccion) || ADM[0])[1])}</h1></div></div>
    <nav class="pestanas" aria-label="Secciones">${ADM.map(([k, t]) => `<a href="#/admin/${k}" ${k === seccion ? 'aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <section id="cuerpo"></section>`;
  const fn = { usuarios: aUsuarios, aprobacion: aAprobacion, bancos: aBancos, bitacora: aBitacora }[seccion] || aUsuarios;
  await fn($('#cuerpo'));
}

async function aUsuarios(c) {
  const edita = sesion.perfil.admin.editar, su = sesion.perfil.superusuario, claves = su && sesion.config.modo === 'pruebas';
  const [us, mods, cl] = await Promise.all([api('GET', '/api/admin/usuarios'), api('GET', '/api/admin/modulos'), claves ? api('GET', '/api/admin/claves-pruebas') : []]);
  const conClave = new Map(cl.map(x => [x.usuarioId, x.creadaEn]));
  const modsAcc = mods.filter(m => m.codigo !== 'ADMINISTRACION' || su);
  const celda = (u, m) => {
    const a = u.accesos.find(x => x.modulo === m.codigo);
    if (!edita) return a ? `${ROLES[a.rol]}${a.detalle_sensible ? ' · detalle' : ''}` : '—';
    return `<select data-u="${u.id}" data-m="${m.codigo}" aria-label="Rol de ${esc(u.nombre)} en ${esc(m.nombre)}"><option value="">Sin acceso</option>
      ${Object.entries(ROLES).map(([k, t]) => `<option value="${k}" ${a?.rol === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
      ${(m.codigo === 'PRESUPUESTO' || m.codigo === 'EJECUCION') && a ? `<label class="nota"><input type="checkbox" data-sens="${u.id}" data-m="${m.codigo}" data-rol="${a.rol}" data-preg="${a.preguntas ? 1 : 0}" ${a.detalle_sensible ? 'checked' : ''}> detalle sensible (${m.codigo === 'EJECUCION' ? 'centros de costos y cuentas' : 'nómina por cargo y evaluación del equipo'})</label>` : ''}
      ${CON_PREGUNTAS.includes(m.codigo) && a ? `<label class="nota"><input type="checkbox" data-pregu="${u.id}" data-m="${m.codigo}" data-rol="${a.rol}" data-sensv="${a.detalle_sensible ? 1 : 0}" ${a.preguntas ? 'checked' : ''}> Preguntas (asistente)</label>` : ''}`;
  };
  c.innerHTML = `${claves ? `<div class="tarjeta" id="clave-nueva" hidden></div>` : ''}<div class="tarjeta">
    ${claves ? '<p class="nota"><b>Sitio de pruebas:</b> cada persona entra con su correo y una clave personal. Genérela aquí y entréguesela por un canal privado; se muestra una sola vez. Generar una nueva o quitarla cierra sus sesiones abiertas.</p>' : ''}
    <p class="nota">Cada persona tiene un rol por módulo. Visualización consulta; Administración edita; Aprobación aprueba o devuelve. El detalle sensible solo lo ve quien tenga la casilla marcada. La pestaña Preguntas (asistente) de cada módulo solo la ve quien tenga marcada «Preguntas» en ese módulo; el Superusuario la ve siempre.</p>
    <div class="tabla-cont"><table><thead><tr><th>Persona</th><th class="izq">Estado</th>${modsAcc.map(m => `<th class="izq">${esc(m.nombre)}${m.activo ? '' : ' (en pausa)'}</th>`).join('')}${claves ? '<th class="izq">Clave del sitio</th>' : ''}<th class="izq">Último ingreso</th></tr></thead><tbody>
    ${us.map(u => `<tr><td><b>${esc(u.nombre)}</b>${u.es_superusuario ? ' <span class="estado APROBADA">Superusuario</span>' : ''}<div class="nota">${esc(u.correo)}</div></td>
      <td class="izq">${u.activo ? '<span class="estado">Activo</span>' : '<span class="estado inactivo">Inactivo</span>'}
        <div class="acciones-celda">${edita && u.id !== sesion.perfil.id ? `<button class="btn" type="button" data-activo="${u.id}" data-v="${u.activo ? 0 : 1}">${u.activo ? 'Desactivar' : 'Activar'}</button>` : ''}
        ${su && u.id !== sesion.perfil.id ? `<button class="btn" type="button" data-super="${u.id}" data-v="${u.es_superusuario ? 0 : 1}">${u.es_superusuario ? 'Quitar superusuario' : 'Hacer superusuario'}</button>` : ''}</div></td>
      ${modsAcc.map(m => `<td class="izq">${celda(u, m)}</td>`).join('')}
      ${claves ? `<td class="izq">${conClave.has(u.id) ? `<span class="nota">Desde ${fecha(conClave.get(u.id))}</span>` : '<span class="nota">Sin clave</span>'}
        <div class="acciones-celda"><button class="btn" type="button" data-clave="${u.id}">${conClave.has(u.id) ? 'Nueva clave' : 'Generar clave'}</button>
        ${conClave.has(u.id) ? `<button class="btn peligro" type="button" data-quitar-clave="${u.id}">Quitar</button>` : ''}</div></td>` : ''}
      <td class="izq nota">${fecha(u.ultimo_ingreso)}</td></tr>`).join('')}
    </tbody></table></div></div>
    ${edita ? `<div class="tarjeta"><h2>Agregar persona</h2><p class="nota">Use el correo institucional de Microsoft 365. La persona entra sin módulos; luego asígnele un rol.</p>
      <form class="formfila" id="nuevo-u"><label class="campo">Nombre<input name="nombre" required maxlength="120"></label>
      <label class="campo">Correo<input name="correo" type="email" required maxlength="200" placeholder="nombre@ceipa.edu.co"></label>
      <button class="btn primario" type="submit">Agregar</button></form></div>` : ''}`;
  const recargar = () => aUsuarios(c);
  c.onchange = async e => {
    const t = e.target;
    try {
      if (t.matches('select[data-u]')) {
        const prev = us.find(x => x.id === Number(t.dataset.u))?.accesos.find(x => x.modulo === t.dataset.m);
        await accion(() => t.value ? api('PUT', `/api/admin/usuarios/${t.dataset.u}/accesos/${t.dataset.m}`, { rol: t.value, detalleSensible: !!prev?.detalle_sensible, preguntas: !!prev?.preguntas })
          : api('DELETE', `/api/admin/usuarios/${t.dataset.u}/accesos/${t.dataset.m}`), 'Acceso actualizado');
      } else if (t.matches('input[data-sens]')) {
        await accion(() => api('PUT', `/api/admin/usuarios/${t.dataset.sens}/accesos/${t.dataset.m}`, { rol: t.dataset.rol, detalleSensible: t.checked, preguntas: t.dataset.preg === '1' }), 'Acceso actualizado');
      } else if (t.matches('input[data-pregu]')) {
        await accion(() => api('PUT', `/api/admin/usuarios/${t.dataset.pregu}/accesos/${t.dataset.m}`, { rol: t.dataset.rol, detalleSensible: t.dataset.sensv === '1', preguntas: t.checked }), 'Acceso actualizado');
      } else return;
    } catch { /* aviso ya mostrado */ }
    recargar();
  };
  c.onclick = async e => {
    const k = e.target.closest('button[data-clave], button[data-quitar-clave], button[data-copiar]');
    if (k?.dataset.copiar) { try { await navigator.clipboard.writeText(k.dataset.copiar); aviso('Clave copiada'); } catch { aviso('Copie la clave a mano', true); } return; }
    if (k?.dataset.clave) {
      try {
        const r = await accion(() => api('POST', `/api/admin/usuarios/${k.dataset.clave}/clave-pruebas`, {}));
        await recargar();
        const box = $('#clave-nueva');
        box.innerHTML = `<h3>Clave de ${esc(r.correo)}</h3><p class="clave-mostrada"><code>${esc(r.clave)}</code> <button class="btn" type="button" data-copiar="${esc(r.clave)}">Copiar</button></p>
          <p class="nota">Entréguela por un canal privado (no por correo junto con la dirección del sitio). No se vuelve a mostrar; si se pierde, genere otra.</p>`;
        box.hidden = false; box.scrollIntoView({ behavior: 'smooth' });
      } catch { /* aviso ya mostrado */ }
      return;
    }
    if (k?.dataset.quitarClave) {
      try { await accion(() => api('DELETE', `/api/admin/usuarios/${k.dataset.quitarClave}/clave-pruebas`), 'Clave retirada'); } catch { /* */ }
      return recargar();
    }
    const b = e.target.closest('button[data-activo], button[data-super]'); if (!b) return;
    const cuerpo = b.dataset.activo ? { activo: b.dataset.v === '1' } : { superusuario: b.dataset.v === '1' };
    try { await accion(() => api('PATCH', `/api/admin/usuarios/${b.dataset.activo || b.dataset.super}`, cuerpo), 'Usuario actualizado'); } catch { /* */ }
    recargar();
  };
  $('#nuevo-u')?.addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await accion(() => api('POST', '/api/admin/usuarios', { nombre: f.get('nombre'), correo: f.get('correo') }), 'Persona agregada'); recargar(); } catch { /* */ }
  });
}

async function aAprobacion(c) {
  const [cfg, us] = await Promise.all([api('GET', '/api/admin/aprobacion/PRESUPUESTO'), api('GET', '/api/admin/usuarios')]);
  const edita = sesion.perfil.admin.editar;
  const aprobadores = us.filter(u => u.activo && u.accesos.some(a => a.modulo === 'PRESUPUESTO' && a.rol === 'APROBACION'));
  const nombre = id => us.find(u => u.id === id)?.nombre || `Usuario ${id}`;
  c.innerHTML = `<div class="tarjeta"><h2>Aprobación del presupuesto</h2>
    <p class="nota">Cuántas aprobaciones necesita una versión y, si se quiere, en qué orden. Quien envía una versión no puede aprobarla. Un superusuario aprueba solo si además tiene el rol de Aprobación.</p>
    <form id="cfg">
      <div class="formfila"><label class="campo">Aprobaciones requeridas<select name="n" ${edita ? '' : 'disabled'}>${[1, 2, 3, 4, 5].map(n => `<option ${n === cfg.aprobaciones_requeridas ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="campo"><span><input type="checkbox" name="orden" ${cfg.en_orden ? 'checked' : ''} ${edita ? '' : 'disabled'}> Aprobar en un orden fijo</span></label></div>
      <div id="orden"></div>
      ${edita ? '<button class="btn primario" type="submit">Guardar</button>' : ''}
      <p class="nota">Personas con rol de Aprobación: ${aprobadores.map(u => esc(u.nombre)).join(', ') || 'ninguna todavía'}. Última modificación ${fecha(cfg.actualizado_en)}.</p>
    </form></div>`;
  const f = $('#cfg');
  const pintarOrden = () => {
    const n = Number(f.n.value), orden = f.orden.checked;
    $('#orden').innerHTML = !orden ? '' : `<div class="formfila">${Array.from({ length: n }, (_, i) => `<label class="campo">${i + 1}.º aprobador<select name="ap${i}" ${edita ? '' : 'disabled'}>
      <option value="">Elegir…</option>${aprobadores.map(u => `<option value="${u.id}" ${cfg.aprobadores[i] === u.id ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}
      ${cfg.aprobadores[i] && !aprobadores.some(u => u.id === cfg.aprobadores[i]) ? `<option value="${cfg.aprobadores[i]}" selected>${esc(nombre(cfg.aprobadores[i]))}</option>` : ''}</select></label>`).join('')}</div>`;
  };
  pintarOrden(); f.n.onchange = pintarOrden; f.orden.onchange = pintarOrden;
  f.onsubmit = async e => {
    e.preventDefault();
    const n = Number(f.n.value), orden = f.orden.checked;
    const lista = orden ? Array.from({ length: n }, (_, i) => Number(f['ap' + i].value)).filter(Boolean) : [];
    try { await accion(() => api('PUT', '/api/admin/aprobacion/PRESUPUESTO', { aprobacionesRequeridas: n, enOrden: orden, aprobadores: lista }), 'Configuración guardada'); aAprobacion(c); } catch { /* */ }
  };
}

async function aBitacora(c) {
  const [us, mods] = await Promise.all([api('GET', '/api/admin/usuarios'), api('GET', '/api/admin/modulos')]);
  c.innerHTML = `<div class="tarjeta"><form class="formfila" id="filtro">
      <label class="campo">Módulo<select name="modulo"><option value="">Todos</option>${mods.map(m => `<option value="${m.codigo}">${esc(m.nombre)}</option>`).join('')}</select></label>
      <label class="campo">Persona<select name="usuario"><option value="">Todas</option>${us.map(u => `<option value="${u.id}">${esc(u.nombre)}</option>`).join('')}</select></label>
      <label class="campo">Desde<input type="date" name="desde"></label><label class="campo">Hasta<input type="date" name="hasta"></label>
      <button class="btn primario" type="submit">Filtrar</button></form>
    <p class="nota">La bitácora no se puede editar ni borrar. Muestra los últimos 200 registros del filtro.</p>
    <div id="registros"></div></div>`;
  const cargar = async () => {
    const f = new FormData($('#filtro')), q = new URLSearchParams();
    for (const k of ['modulo', 'usuario', 'desde', 'hasta']) if (f.get(k)) q.set(k, f.get(k));
    if (q.get('hasta')) q.set('hasta', q.get('hasta') + 'T23:59:59');
    const rs = await api('GET', '/api/admin/bitacora?' + q);
    $('#registros').innerHTML = rs.length ? `<div class="tabla-cont"><table><thead><tr><th>Fecha</th><th class="izq">Persona</th><th class="izq">Módulo</th><th class="izq">Acción</th><th class="izq">Detalle</th></tr></thead><tbody>
      ${rs.map(r => `<tr><td>${fecha(r.fecha)}</td><td class="izq">${esc(r.correo || 'Sistema')}</td><td class="izq">${esc(r.modulo || '')}</td><td class="izq">${esc(ACCIONES[r.accion] || r.accion)}</td>
        <td class="izq nota">${esc(detalleBitacora(r))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="nota">Sin registros para este filtro.</p>';
  };
  $('#filtro').onsubmit = e => { e.preventDefault(); accion(cargar); };
  await cargar();
}

function detalleBitacora(r) {
  const partes = [];
  if (r.entidad) partes.push(`${r.entidad}${r.entidad_id ? ' ' + r.entidad_id : ''}`);
  if (r.detalle) partes.push(typeof r.detalle === 'string' ? r.detalle : JSON.stringify(r.detalle));
  if (r.despues && r.accion !== 'EDITAR_SUPUESTOS') partes.push(JSON.stringify(r.despues).slice(0, 160));
  return partes.join(' · ');
}

iniciar().catch(e => { app.innerHTML = `<div class="tarjeta"><h2>Finantia no pudo iniciar</h2><p class="nota">${esc(e.message)}</p></div>`; });

/* Indicadores fijos: la primera fila de tarjetas de resumen de cada pantalla queda visible bajo el
   encabezado al bajar (pedido de Diego). Se marca sola cada vez que se pinta una pantalla. */
const cab = document.querySelector('header.top');
if (cab && 'ResizeObserver' in window) new ResizeObserver(() => document.documentElement.style.setProperty('--alto-cab', cab.offsetHeight + 'px')).observe(cab);
new MutationObserver(() => {
  const k = app.querySelector('.kpis');
  if (k && !k.classList.contains('fijas')) { app.querySelectorAll('.kpis.fijas').forEach(x => x.classList.remove('fijas')); k.classList.add('fijas'); }
}).observe(app, { childList: true, subtree: true });
