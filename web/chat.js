/*
 * Asistente (Claude) como chat flotante en cada página de los módulos que lo tienen (Presupuesto, Ejecución,
 * Planeación financiera, Planeación académica y Supuestos, que usa el del módulo dueño de la pestaña). Cada pantalla le dice al chat dónde está el usuario (módulo, año o versión,
 * escenario y página) con fijarChat; el router lo apaga al cambiar de ruta. Lo ve quien tenga el permiso de
 * Preguntas del módulo (Administración › Usuarios); el servidor vuelve a verificarlo y solo envía datos agregados.
 */
import { $, accion, almacen, api, esc, fecha, modulo } from './comun.js';

const NOMBRE = { PRESUPUESTO: 'Presupuesto', EJECUCION: 'Ejecución presupuestal', PLANEACION: 'Planeación financiera', ACADEMICA: 'Planeación académica' };
const SUG = {
  PRESUPUESTO: ['¿Por qué cambia el EBITDA frente a 2026E?', '¿Qué unidades pierden plata y por qué?', '¿Cuál es el mes más apretado de caja?'],
  EJECUCION: ['¿Qué rubros se están pasando del presupuesto?', '¿Qué unidad va peor frente al presupuesto?', '¿Cómo vamos en ingresos netos a la fecha?'],
  PLANEACION: ['¿Qué explica la diferencia de VPN entre escenarios?', '¿Qué variable mueve más el VPN?', '¿En qué año se aprieta la caja?'],
  ACADEMICA: ['¿Cuántos grupos abre cada sede y por qué?', '¿Qué programas dejan más ingreso neto?', '¿Cuánto cuesta la cátedra por modelo y sede?']
};
let ctx = null;
/* Respuesta del asistente: texto escapado con un formato mínimo (títulos, negritas y viñetas) */
const formato = t => esc(t).split('\n').map(l => l.replace(/^#{1,6}\s+(.*)$/, '<b>$1</b>').replace(/^\s*[-*]\s+/, '• ').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')).join('\n');

const ruta = c => (c.modulo === 'PRESUPUESTO' ? `/api/presupuesto/versiones/${c.version}/preguntas` : `/api/preguntas/${c.modulo}/${c.anio}`);
const abierto = () => almacen.leer('finantia.chatAbierto') === '1';

/** ctx = { modulo, anio, version, escenario, pagina } o null para quitar el chat. */
export function fijarChat(c) {
  const ok = c && NOMBRE[c.modulo] && modulo(c.modulo)?.preguntas && (c.modulo === 'PRESUPUESTO' ? c.version : c.anio);
  ctx = ok ? c : null;
  let raiz = $('#chat');
  if (!ctx) { if (raiz) raiz.hidden = true; return; }
  if (!raiz) { document.body.insertAdjacentHTML('beforeend', '<div id="chat"></div>'); raiz = $('#chat'); }
  raiz.hidden = false;
  pintar();
}

function pintar() {
  const raiz = $('#chat'), c = ctx;
  if (!abierto()) {
    raiz.innerHTML = '<button type="button" class="chat-btn" id="chat-abrir" aria-label="Abrir el asistente">💬 Preguntar</button>';
    $('#chat-abrir').onclick = () => { almacen.poner('finantia.chatAbierto', '1'); pintar(); };
    return;
  }
  const donde = [NOMBRE[c.modulo], c.pagina, c.escenario ? 'escenario ' + c.escenario : ''].filter(Boolean).join(' · ');
  raiz.innerHTML = `<section class="chat-panel" role="dialog" aria-label="Asistente de Finantia">
    <header><div><b>Asistente</b><small>${esc(donde)}</small></div><button type="button" class="enlace" id="chat-cerrar" aria-label="Cerrar el asistente">✕</button></header>
    <div class="chat-log" id="chat-log"><p class="nota">Cargando…</p></div>
    <div class="chat-sug">${(SUG[c.modulo] || []).map(s => `<button class="btn chico" type="button">${esc(s)}</button>`).join('')}</div>
    <form class="chat-form" id="chat-form"><textarea name="q" maxlength="4000" rows="2" placeholder="Pregunte sobre lo que ve en esta página"></textarea><button class="btn primario" type="submit">Enviar</button></form>
    <p class="nota chat-pie">Responde con las cifras agregadas del módulo; no recibe nómina por persona, centros de costos ni terceros.</p></section>`;
  $('#chat-cerrar').onclick = () => { almacen.poner('finantia.chatAbierto', '0'); pintar(); };
  const f = $('#chat-form');
  raiz.querySelectorAll('.chat-sug button').forEach(b => b.onclick = () => { f.q.value = b.textContent; f.q.focus(); });
  f.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
  f.onsubmit = async e => {
    e.preventDefault();
    const q = f.q.value.trim(); if (!q) return;
    const btn = f.querySelector('button'), log = $('#chat-log'); btn.disabled = true; btn.textContent = 'Pensando…';
    f.q.value = ''; f.q.disabled = true; f.q.placeholder = 'Esperando la respuesta…';
    if (log.querySelector('p.nota')) log.innerHTML = '';
    log.insertAdjacentHTML('beforeend', `<div class="qa-msg u"><span class="who">Usted</span>${esc(q)}</div><div class="qa-msg pensando"><span class="who">Asistente</span>…</div>`);
    log.scrollTop = log.scrollHeight;
    try {
      const r = await accion(() => api('POST', ruta(c), { pregunta: q, escenario: c.escenario || null, version: c.version || null, pagina: c.pagina || null }));
      log.querySelector('.pensando').outerHTML = `<div class="qa-msg"><span class="who">Asistente</span>${formato(r.respuesta)}</div>`;
    } catch { log.querySelector('.pensando')?.remove(); if (!f.q.value) f.q.value = q; }
    finally { btn.disabled = false; btn.textContent = 'Enviar'; f.q.disabled = false; f.q.placeholder = 'Pregunte sobre lo que ve en esta página'; f.q.focus(); log.scrollTop = log.scrollHeight; }
  };
  cargar(c);
}

async function cargar(c) {
  const clave = ruta(c);
  let r; try { r = await api('GET', clave); } catch (e) { $('#chat-log').innerHTML = `<p class="nota">${esc(e.message)}</p>`; return; }
  if (ctx !== c || !$('#chat-log')) return;
  const log = $('#chat-log');
  if (!r.activo) {
    log.innerHTML = '<p class="nota neg">El asistente no está activo en este servidor: falta configurar la llave de la API de Anthropic.</p>';
    $('#chat-form').querySelectorAll('textarea, button').forEach(x => { x.disabled = true; });
    return;
  }
  log.innerHTML = r.preguntas.length ? r.preguntas.slice(-20).map(q => `<div class="qa-msg u"><span class="who">${esc(q.nombre)} · ${fecha(q.fecha)}</span>${esc(q.pregunta)}</div><div class="qa-msg"><span class="who">Asistente</span>${formato(q.respuesta)}</div>`).join('')
    : '<p class="nota">Pregunte lo que quiera sobre esta página. Las preguntas quedan guardadas y las ve quien tenga Preguntas en el módulo.</p>';
  log.scrollTop = log.scrollHeight;
}
