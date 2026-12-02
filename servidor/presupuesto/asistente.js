/**
 * Preguntas sobre una versión del presupuesto, respondidas por Claude (API de Anthropic).
 *
 * Solo funciona si el servidor tiene ANTHROPIC_API_KEY. Le envía a Claude los supuestos
 * y los resultados agregados de la versión (estado de resultados total y por unidad,
 * mensual y caja de los tres escenarios). No envía nómina por
 * persona ni por cargo: esos datos no están en la versión.
 */
import Anthropic from '@anthropic-ai/sdk';
import { exigir, puedePreguntar } from '../admin/permisos.js';
import { contextoEjecucion, contextoPlaneacion, contextoAcademica } from './contextos.js';
import { registrar } from '../admin/bitacora.js';
import { falla, DATOS_INVALIDOS, NO_DISPONIBLE, NO_AUTORIZADO, NO_ENCONTRADO } from '../errores.js';
import { obtenerVersion, contextoBase } from './servicio.js';
import { ESCS } from '../../motor/index.js';

const M = 'PRESUPUESTO';
export const MODELO_POR_DEFECTO = 'claude-opus-5-5';
const HISTORIAL = 6;

const SISTEMA = `Eres el asistente financiero de Finantia, la plataforma de presupuesto de la Institución Universitaria CEIPA (Medellín, Colombia).
Respondes preguntas del equipo directivo usando solo los datos que vienen en el mensaje, que son los del módulo donde se hace la pregunta.
- Responde en español, claro y directo, en frases completas. Cifras en millones de pesos colombianos con separador de miles (por ejemplo $57.974 M).
- Si el dato no está en lo que recibiste, dilo y explica qué haría falta; no inventes cifras.
- Cuando hagas un cálculo, muestra de dónde sale en una línea.
- Distingue los escenarios (Pesimista, Moderado, Optimista) y di cuál usas. Por defecto, el que indica el mensaje.
- Es información confidencial de CEIPA: no la relaciones con otras instituciones ni sugieras compartirla.`;

/* Cada módulo responde solo sobre lo suyo */
const FUERA = 'Si la pregunta es de otro módulo de Finantia o de un tema ajeno a este módulo, dilo en una frase y sugiere hacerla con el asistente desde ese módulo; no la respondas.';
const MODULOS = {
  PRESUPUESTO: { nombre: 'Presupuesto', sistema: `Estás en el módulo Presupuesto: respondes sobre la versión del presupuesto que viene en los datos (supuestos, estado de resultados, unidades, mensual y caja). La proyección a varios años y el valor (VPN, TIR, payback) son del módulo Planeación financiera: si preguntan por eso, indícales que lo consulten allá. ${FUERA}` },
  EJECUCION: { nombre: 'Ejecución presupuestal', contexto: (...a) => contextoEjecucion(...a),
    sistema: `Estás en el módulo Ejecución presupuestal: respondes sobre la ejecución del año frente al presupuesto (real contra presupuesto a la fecha, por rubro, por mes y por unidad, con sus semáforos). El reparto por unidad puede ser aproximado cuando el balance no trae centro de costos; dilo cuando importe. ${FUERA}` },
  ACADEMICA: { nombre: 'Planeación académica', contexto: (db, actor) => contextoAcademica(db, actor),
    sistema: `Estás en el módulo Planeación académica: respondes sobre la proyección de estudiantes de pregrado por periodo, la programación de grupos, la cátedra y los mentores por modelo y sede, el ingreso de pregrado por sede y programa y el de posgrado por tipo y cohorte, y sobre sus supuestos (tasas, reglas de programación, calendario, valor de matrícula). Es un módulo para evaluar: no cambia el presupuesto. No recibes datos de profesores ni de estudiantes individuales. ${FUERA}` },
  PLANEACION: { nombre: 'Planeación financiera', contexto: (...a) => contextoPlaneacion(...a),
    sistema: `Estás en el módulo Planeación financiera: respondes sobre la proyección proforma 2027–2031, el flujo de caja libre, VPN, TIR, payback, escenarios, sensibilidad, supuestos de planeación, el flujo de caja mensual del presupuesto y la caja real de bancos (saldos mensuales por cuenta y destinación, caja libre real y proyectada a diciembre). El dinero en cuentas con destinación específica no financia la operación. ${FUERA}` }
};

/** Nombre de la página desde donde se pregunta (texto corto, sin saltos de línea). */
const limpiarPagina = p => (typeof p === 'string' && p.trim() ? p.replace(/[\r\n«»]/g, ' ').trim().slice(0, 80) : null);
const mill = v => (v == null || !isFinite(v) ? null : Math.round(v / 1e6));
const millObj = o => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => typeof v === 'number').map(([k, v]) => [k, mill(v)]));

/** Lo que Claude recibe de la versión, en millones de COP. */
export function contextoVersion(v, base) {
  const R = v.resultados, n = base.names;
  const esc = Object.fromEntries(ESCS.map(e => [e, {
    estadoResultados: millObj(R[e].eerr),
    porUnidad: Object.fromEntries(R[e].eerrUnidades.map((u, i) => [n[i], millObj(u)])),
    mensual: R[e].mensual.map((x, i) => ({ mes: i + 1, ingresoNeto: mill(x.NET), ebitda: mill(x.EBITDA), resultado: mill(x.RN) })),
    caja: { saldoFinal: mill(R[e].caja.saldoFinal), saldoMinimo: mill(R[e].caja.saldoMinimo), mesSaldoMinimo: R[e].caja.mesMinimo + 1, saldoFinalPorMes: R[e].caja.meses.map(m => mill(m.SF)) }
  }]));
  return {
    version: { ejercicio: v.ejercicio, numero: v.numero, nombre: v.nombre, estado: v.estado, escenarioOficial: v.escenario_oficial },
    claves: 'IB ingreso bruto, DS descuentos y becas, NET ingreso neto, CD costos directos (PRESTACION, ADM_ACADEMICA, UNIDADES), MD margen directo = NET − CD, VENTAS, MB margen bruto = MD − VENTAS, GO gastos de operación (TECNOLOGIA, CORPORATIVO, ADMINISTRATIVOS, DIRECCION), RO resultado operacional, OTROS_INGRESOS, BANCARIOS, DA depreciación, OTROS_GASTOS, RN resultado neto, EBITDA; n_X es la nómina dentro del rubro X; FCF flujo libre de caja.',
    supuestosCambiados: v.supuestos || {},
    base2026E: { estadoResultados: millObj(base.eerr2026), porUnidad: Object.fromEntries(base.eerr2026Unidades.map((u, i) => [n[i], millObj(u)])) },
    escenarios: esc
  };
}

/**
 * @param {object} [op]
 * @param {object} [op.cliente]  cliente con messages.create (por defecto, el SDK de Anthropic)
 * @param {string} [op.modelo]
 * @param {object} [op.env]
 */
export function crearAsistente({ cliente = null, modelo = null, env = process.env } = {}) {
  const activo = !!cliente || !!env.ANTHROPIC_API_KEY;
  const mod = modelo || env.FINANTIA_MODELO || MODELO_POR_DEFECTO;
  let c = cliente;
  const sdk = () => (c ??= new Anthropic());

  function validar(actor, modulo, pregunta, escenario) {
    if (!MODULOS[modulo]) falla(NO_ENCONTRADO, `El módulo ${modulo} no tiene Preguntas`);
    exigir(actor, modulo, 'ver');
    if (!puedePreguntar(actor, modulo)) falla(NO_AUTORIZADO, 'No tiene acceso a Preguntas en este módulo. Pídaselo al Superusuario en Administración.');
    if (!activo) falla(NO_DISPONIBLE, 'El asistente no está configurado en este servidor (falta ANTHROPIC_API_KEY).');
    const q = String(pregunta || '').trim();
    if (!q) falla(DATOS_INVALIDOS, 'Escriba la pregunta');
    if (q.length > 4000) falla(DATOS_INVALIDOS, 'La pregunta es demasiado larga (máximo 4.000 caracteres)');
    if (escenario != null && !ESCS.includes(escenario)) falla(DATOS_INVALIDOS, `Escenario desconocido: ${escenario}`);
    return q;
  }

  /** Llama a Claude con los datos del módulo y guarda la pregunta. `previas` filtra el historial propio. */
  async function consultar(db, actor, { modulo, anio, versionId = null, escenario = null, q, datos, previas, pagina = null }) {
    const etiqueta = `Datos del módulo ${MODULOS[modulo].nombre} (JSON, millones de COP):\n${datos}`;
    const messages = [];
    previas.forEach((p, i) => {
      messages.push({ role: 'user', content: i === 0 ? [{ type: 'text', text: etiqueta, cache_control: { type: 'ephemeral' } }, { type: 'text', text: p.pregunta }] : p.pregunta });
      messages.push({ role: 'assistant', content: p.respuesta });
    });
    const texto = `${pagina ? `El usuario pregunta desde la página «${pagina}» del módulo.\n` : ''}${escenario ? `Escenario por defecto: ${escenario}.\n\n` : ''}${q}`;
    messages.push({ role: 'user', content: previas.length ? texto : [{ type: 'text', text: etiqueta, cache_control: { type: 'ephemeral' } }, { type: 'text', text: texto }] });
    let r;
    try {
      r = await sdk().beta.messages.create({
        model: mod, max_tokens: 8000, system: `${SISTEMA}\n${MODULOS[modulo].sistema}`, messages,
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'
      });
    } catch (e) {
      const estado = e?.status;
      falla(NO_DISPONIBLE, estado === 429 ? 'El asistente está ocupado; intente en un momento.' : estado === 401 ? 'La llave del asistente no es válida.' : 'No se pudo consultar al asistente.');
    }
    const respuesta = r.stop_reason === 'refusal'
      ? 'El asistente no puede responder esta pregunta. Intente formularla de otra manera.'
      : (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim() || 'Sin respuesta.';
    const id = Number((await db.query(
      'INSERT INTO pregunta (version_id, usuario_id, escenario, pregunta, respuesta, modelo, tokens_entrada, tokens_salida, modulo, anio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id',
      [versionId, actor.id, escenario, q, respuesta, r.model || mod, r.usage?.input_tokens ?? null, r.usage?.output_tokens ?? null, modulo, anio])).rows[0].id);
    await registrar(db, { usuarioId: actor.id, modulo, accion: 'PREGUNTAR', entidad: versionId ? 'version' : 'anio', entidadId: versionId ?? anio, detalle: `pregunta ${id}` });
    return { id, pregunta: q, respuesta, escenario };
  }

  /** Presupuesto: preguntas sobre una versión. */
  async function preguntar(db, actor, versionId, { pregunta, escenario = 'Moderado', pagina = null }) {
    const q = validar(actor, M, pregunta, escenario);
    const v = await obtenerVersion(db, actor, versionId);
    const base = await contextoBase(db, actor, v.datos_base_id);
    const previas = (await db.query("SELECT pregunta, respuesta FROM pregunta WHERE modulo = 'PRESUPUESTO' AND version_id = $1 AND usuario_id = $2 AND respuesta IS NOT NULL ORDER BY id DESC LIMIT $3",
      [versionId, actor.id, HISTORIAL])).rows.reverse();
    return consultar(db, actor, { modulo: M, anio: v.ejercicio, versionId, escenario, q, datos: JSON.stringify(contextoVersion(v, base)), previas, pagina: limpiarPagina(pagina) });
  }

  async function historial(db, actor, versionId) {
    exigir(actor, M, 'ver');
    if (!puedePreguntar(actor, M)) falla(NO_AUTORIZADO, 'No tiene acceso a Preguntas en este módulo.');
    return (await db.query(`SELECT p.id, p.pregunta, p.respuesta, p.escenario, p.fecha, u.nombre FROM pregunta p JOIN usuario u ON u.id = p.usuario_id
      WHERE p.modulo = 'PRESUPUESTO' AND p.version_id = $1 ORDER BY p.id DESC LIMIT 50`, [versionId])).rows.map(x => ({ ...x, id: Number(x.id) })).reverse();
  }

  /** Ejecución y Planeación: preguntas sobre el año del módulo, con los datos agregados del módulo. */
  async function preguntarModulo(db, actor, modulo, anio, { pregunta, escenario = null, versionId = null, pagina = null }) {
    if (modulo === M) { if (!versionId) falla(DATOS_INVALIDOS, 'Falta la versión'); return preguntar(db, actor, versionId, { pregunta, escenario: escenario || 'Moderado', pagina }); }
    const q = validar(actor, modulo, pregunta, escenario);
    const datos = JSON.stringify(await MODULOS[modulo].contexto(db, actor, anio, { escenario, versionId }));
    const previas = (await db.query('SELECT pregunta, respuesta FROM pregunta WHERE modulo = $1 AND anio = $2 AND usuario_id = $3 AND respuesta IS NOT NULL ORDER BY id DESC LIMIT $4',
      [modulo, anio, actor.id, HISTORIAL])).rows.reverse();
    return consultar(db, actor, { modulo, anio, escenario, q, datos, previas, pagina: limpiarPagina(pagina) });
  }

  async function historialModulo(db, actor, modulo, anio) {
    if (!MODULOS[modulo] || modulo === M) falla(NO_ENCONTRADO, `El módulo ${modulo} no tiene Preguntas por año`);
    exigir(actor, modulo, 'ver');
    if (!puedePreguntar(actor, modulo)) falla(NO_AUTORIZADO, 'No tiene acceso a Preguntas en este módulo.');
    return (await db.query(`SELECT p.id, p.pregunta, p.respuesta, p.escenario, p.fecha, u.nombre FROM pregunta p JOIN usuario u ON u.id = p.usuario_id
      WHERE p.modulo = $1 AND p.anio = $2 ORDER BY p.id DESC LIMIT 50`, [modulo, anio])).rows.map(x => ({ ...x, id: Number(x.id) })).reverse();
  }

  return { activo, modelo: mod, preguntar, historial, preguntarModulo, historialModulo };
}
