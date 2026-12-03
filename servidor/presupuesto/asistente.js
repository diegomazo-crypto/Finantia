/**
 * Preguntas sobre una versión del presupuesto, respondidas por Claude (API de Anthropic).
 *
 * Solo funciona si el servidor tiene ANTHROPIC_API_KEY. Le envía a Claude los supuestos
 * y los resultados agregados de la versión (estado de resultados total y por unidad,
 * mensual y caja de los tres escenarios). No envía nómina por
 * persona ni por cargo: esos datos no están en la versión.
 */
import Anthropic from '@anthropic-ai/sdk';
import { exigir, puede, puedePreguntar } from '../admin/permisos.js';
import { contextoEjecucion, contextoPlaneacion, contextoAcademica } from './contextos.js';
import { registrar } from '../admin/bitacora.js';
import { falla, DATOS_INVALIDOS, NO_DISPONIBLE, NO_AUTORIZADO, NO_ENCONTRADO } from '../errores.js';
import { obtenerVersion, contextoBase } from './servicio.js';
import { ESCS } from '../../motor/index.js';
import * as EV from './evaluacion.js';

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

/* El asistente conoce toda Finantia: los datos del módulo donde se pregunta, un resumen de los demás módulos que el usuario
   puede ver y la guía de cómo se calcula cada cosa. Nunca recibe datos sensibles (personas, terceros, movimientos). */
const FUERA = 'Además de los datos de este módulo recibes «otrosModulos» (los demás módulos de Finantia que quien pregunta puede ver) y la guía de cálculo: responde también sobre ellos y sobre cómo funciona la aplicación, citando el módulo de donde sale cada cifra. Si la pregunta pide un dato que no recibes (nómina por persona o por cargo, datos de profesores o estudiantes, terceros, cuentas o movimientos bancarios), di que el asistente no recibe datos sensibles y en qué pantalla de Finantia se consulta. Si la pregunta es ajena a Finantia y a CEIPA, dilo en una frase.';

/** Cómo funciona Finantia y cómo se calcula cada cifra (sin datos). */
export const GUIA = `Guía de Finantia (cómo se calcula cada cosa):
- Módulos: Presupuesto (versiones por año: borrador → enviada → aprobada; tres escenarios Pesimista, Moderado y Optimista), Ejecución presupuestal (real del año frente a la versión aprobada, por rubro, mes y unidad, desde el balance de prueba), Planeación financiera (proforma a 5 años, flujo de caja libre, VPN al 12%, TIR, payback, caja real de bancos con destinación), Planeación académica (estudiantes por periodo, programación de grupos, cátedra y mentores, ingreso de matrícula), Supuestos (cada variable tiene un solo dueño y se edita en un solo lugar) y Administración (usuarios, roles, bitácora).
- Unidades: Pregrado (Sabaneta), Especializaciones, Maestrías y MBA, Plus, Extensión, URE / Isolution y Barranquilla. Base de comparación: 2026E (ejecutado más proyección del cierre de 2026).
- Ingreso: la matrícula de pregrado (Sabaneta y Barranquilla), especializaciones y maestrías (Sabaneta y Barranquilla; las de Barranquilla con el descuento real de 2026) es la que calcula Planeación académica (estudiantes por programa y periodo × valor y descuento facturados 2026 sin ESIC − notas crédito), con las metas, el incremento de matrícula y los topes del escenario Moderado de la versión; Pesimista, Optimista y la sensibilidad la mueven con precio, volumen y puntos de descuento. Lo que Planeación académica no calcula (derechos pecuniarios, Plus, Extensión, Escuela, técnicos y otros de Barranquilla) se carga en Supuestos › Otros ingresos o, si no se carga, sale de 2026E × (1 + incremento) × volumen. URE se presupuesta con su meta de ventas. ESIC queda por fuera del ingreso, los costos y la programación.
- Nómina: plan por persona del equipo financiero (salario 2026 hasta marzo y 2027 desde abril × factor prestacional; piso del SMMLV desde enero; salario integral mínimo 13 SMMLV; bolsas por su valor). Base: sin vacantes ni cargos nuevos.
- Costo de prestación: planta (nómina de docentes), cátedra programada y mentores de Vértice de Sabaneta y Barranquilla tomados de Planeación académica (los tres escenarios usan el modelo Vértice en Sabaneta, salvo que supuestos.params[escenario].vert sea 0: entonces el tradicional), cátedra no programada (posgrado y demás) = 2026E × (1 + IPC) × volumen, y costos de Isolution y Extensión proporcionales al ingreso de su unidad.
- Demás costos y gastos, por tipo de línea: fijos = 2026E × (1 + IPC); variables = 2026E × (1 + IPC) × volumen (o × nuevos); proporcionales al ingreso neto de la unidad; CINTANA = USD × TRM; depreciación igual a 2026. En Supuestos › Ajustes por rubro se fija una línea de una unidad con un valor definitivo (igual en los tres escenarios) o una variación % sobre la regla, con nota obligatoria; esas líneas se marcan ✎ en el estado de resultados.
- Evaluación del equipo: compara el presupuesto que propone el equipo financiero (su Excel) con Finantia por rubro, unidad y partida; no alimenta ninguna cifra.
- Las versiones enviadas, aprobadas o reemplazadas conservan sus cifras; los borradores se ponen al día solos con Planeación académica.`;
const MODULOS = {
  PRESUPUESTO: { nombre: 'Presupuesto', sistema: `Estás en el módulo Presupuesto: respondes sobre la versión del presupuesto que viene en los datos (supuestos, estado de resultados, unidades, mensual y caja). El ingreso de matrícula es el que calcula Planeación académica con la programación académica (supuestos.ingresoAcademico); no hables de un «ingreso del modelo». La comparación con el presupuesto del equipo financiero está en Evaluación del equipo. La proyección a varios años y el valor (VPN, TIR, payback) vienen de Planeación financiera (en otrosModulos, si quien pregunta lo puede ver). ${FUERA}` },
  EJECUCION: { nombre: 'Ejecución presupuestal', contexto: (...a) => contextoEjecucion(...a),
    sistema: `Estás en el módulo Ejecución presupuestal: respondes sobre la ejecución del año frente al presupuesto (real contra presupuesto a la fecha, por rubro, por mes y por unidad, con sus semáforos). El reparto por unidad puede ser aproximado cuando el balance no trae centro de costos; dilo cuando importe. ${FUERA}` },
  ACADEMICA: { nombre: 'Planeación académica', contexto: (db, actor) => contextoAcademica(db, actor),
    sistema: `Estás en el módulo Planeación académica: respondes sobre la proyección de estudiantes de pregrado por periodo, la programación de grupos, la cátedra y los mentores por modelo y sede, el ingreso de pregrado por sede y programa y el de posgrado por tipo y cohorte, y sobre sus supuestos (tasas, reglas de programación, calendario, valor de matrícula). El ingreso de matrícula y la cátedra programada (con mentores) que calcula este módulo son los del Presupuesto. No recibes datos de profesores ni de estudiantes individuales. ${FUERA}` },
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
 * Resumen de los demás módulos que el usuario puede ver (sin datos sensibles), para que el asistente conozca toda Finantia.
 * Presupuesto: la versión vigente del ejercicio (la aprobada; si no hay, la de número más alto), en el escenario Moderado
 * con los totales de los tres escenarios.
 */
export async function contextoGlobal(db, actor, { anio, excluir }) {
  const out = {}, prueba = async (k, f) => { if (k === excluir || !puede(actor, k, 'ver')) return; try { out[k] = await f(); } catch (e) { out[k] = { aviso: 'No se pudo leer este módulo: ' + e.message }; } };
  const ejercicios = (await db.query('SELECT DISTINCT ejercicio FROM version ORDER BY ejercicio')).rows.map(r => Number(r.ejercicio));
  const anioP = ejercicios.includes(anio) ? anio : ejercicios[ejercicios.length - 1];
  await prueba('PRESUPUESTO', async () => {
    if (anioP == null) return { aviso: 'No hay versiones del presupuesto.' };
    const id = (await db.query(`SELECT id FROM version WHERE ejercicio = $1 ORDER BY (estado = 'APROBADA') DESC, numero DESC LIMIT 1`, [anioP])).rows[0].id;
    const v = await obtenerVersion(db, actor, Number(id)), base = await contextoBase(db, actor, v.datos_base_id), n = base.names, R = v.resultados;
    const S = v.supuestos || {}, IA = S.ingresoAcademico;
    return {
      version: { ejercicio: v.ejercicio, numero: v.numero, nombre: v.nombre, estado: v.estado },
      estadoResultadosPorEscenario: Object.fromEntries(ESCS.map(e => [e, millObj(R[e].eerr)])),
      porUnidadModerado: Object.fromEntries(R.Moderado.eerrUnidades.map((u, i) => [n[i], millObj(u)])),
      base2026E: millObj(base.eerr2026),
      supuestos: { params: S.params || {}, metas: S.metas || null, otrosIngresosCargados: S.ingresosOtros || null, ajustesPorRubro: S.ajustesRubro || null,
        planeacionAcademica: IA ? { ingresoNetoPorUnidad: Object.fromEntries(Object.entries(IA.unidades).map(([i, x]) => [n[i], mill(x.bruto - x.desc)])), catedraYMentores: Object.fromEntries(Object.entries(IA.catedra || {}).map(([i, x]) => [n[i], { tradicional: mill(x.t.c + x.t.m), vertice: mill(x.v.c + x.v.m) }])) } : null }
    };
  });
  await prueba('EJECUCION', () => contextoEjecucion(db, actor, new Date().getFullYear()));
  await prueba('PLANEACION', () => contextoPlaneacion(db, actor, anioP ?? anio, {}));
  await prueba('ACADEMICA', () => contextoAcademica(db, actor));
  return out;
}

/* ---------- «Actualizar lectura» de la evaluación del equipo ---------- */
const NOMBRES_RUBRO = { NET: 'Ingreso neto', CD: 'Costos directos', PRESTACION: 'Costo de prestación del servicio', ADM_ACADEMICA: 'Administración académica', UNIDADES: 'Unidades de negocio', MD: 'Margen directo', VENTAS: 'Ventas', MB: 'Margen bruto', GO: 'Gastos de operación', TECNOLOGIA: 'Tecnología', CORPORATIVO: 'Corporativo', ADMINISTRATIVOS: 'Administrativos', DIRECCION: 'Dirección', RO: 'Resultado operacional', OTROS_INGRESOS: 'Otros ingresos', BANCARIOS: 'Gastos bancarios e impuestos asumidos', DA: 'Depreciación y amortización', OTROS_GASTOS: 'Otros gastos', RN: 'Resultado neto' };
const NOMBRES_UNIDAD = { PRE: 'Pregrado Sabaneta', POS: 'Especializaciones', MAE: 'Maestrías', PLUS: 'Plus', EXT: 'Extensión', URE: 'URE', BAQ: 'Barranquilla' };

const SISTEMA_LECTURA = `Eres el analista financiero de Finantia, la plataforma de presupuesto de la Institución Universitaria CEIPA (Medellín, Colombia).
Reescribes la evaluación del presupuesto que propone el equipo financiero frente a Finantia, con las cifras vigentes que vienen en el mensaje. La lee la Rectoría para decidir.
- Español claro y directo, en frases completas, sin relleno. Cifras en millones de pesos colombianos con separador de miles (por ejemplo $5.203 M). Diferencia = equipo − Finantia. Nunca digas «modelo»: di «Finantia» y, para el ingreso, «Planeación académica».
- Formato para leer de un vistazo (se muestra en pantalla con viñetas). Solo texto plano: sin asteriscos, sin negritas, sin títulos con #.
  · Lectura de cada rubro, de cada unidad y explicación de cada partida: primera línea = titular corto (máximo 15 palabras) con la diferencia y su sentido, por ejemplo «Equipo $1.142 M por debajo de Planeación académica». Debajo, de dos a cuatro líneas que empiezan con «- », una causa por línea con su monto, por ejemplo «- Especializaciones: −$1.372 M, menos estudiantes nuevos en el segundo intake». Si la diferencia es menor de $50 M, solo el titular «Coinciden (diferencia de $X M)».
  · Observaciones: título corto; el texto es una línea de contexto y luego líneas «- » con los hechos y su cifra; la última «- Acción: …» dice qué hacer y quién.
  · Conclusiones: de cuatro a seis. Cada una: titular de una línea y de una a tres líneas «- » con el sustento; cuando haya algo que decidir, una línea «- Decisión: …». La primera, la brecha del resultado neto y sus causas principales.
- Di de dónde sale cada diferencia (precio, estudiantes, descuento, nómina sin vacantes ni cargos nuevos, cátedra, una partida concreta…) usando solo los datos recibidos.
- Solo hay dos ingresos: el de Planeación académica (programación académica: estudiantes por programa y periodo, precio y descuento facturados), que es el de Finantia, y el del equipo, que es su propia proyección. Derechos pecuniarios, Plus, extensión, URE y posgrado de Barranquilla, que Planeación académica no calcula, son otros ingresos de Finantia.
- Usa las lecturas anteriores como guía de causas, pero corrige toda cifra que ya no sea la vigente y no repitas causas que los datos ya no sostienen.
- Observaciones de gobierno y control: conserva las que siguen vigentes (son sobre cómo se arma el presupuesto, no solo cifras), actualiza sus cifras y quita las que ya no aplican. Puedes añadir una si los datos la muestran.
- No inventes cifras ni causas que no estén en los datos. Si algo no se puede explicar con lo recibido, dilo.
- Es información confidencial de CEIPA.`;

const ESQUEMA_LECTURA = {
  type: 'object', additionalProperties: false, required: ['rubros', 'unidades', 'partidas', 'observaciones', 'conclusiones'],
  properties: {
    rubros: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['clave', 'lectura'], properties: { clave: { type: 'string', enum: EV.RUBROS }, lectura: { type: 'string' } } } },
    unidades: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['unidad', 'lectura'], properties: { unidad: { type: 'string', enum: EV.UNIDADES }, lectura: { type: 'string' } } } },
    partidas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['codigo', 'explicacion'], properties: { codigo: { type: 'string' }, explicacion: { type: 'string' } } } },
    observaciones: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['titulo', 'texto'], properties: { titulo: { type: 'string' }, texto: { type: 'string' } } } },
    conclusiones: { type: 'array', items: { type: 'string' } }
  }
};

/** Lo que Claude recibe para redactar: cifras del equipo y del modelo (millones), textos anteriores y supuestos de la versión. */
export function contextoLectura({ ev, v, R, netU, modeloPartida }, escenario) {
  const d = (a, b) => (a == null || b == null ? null : a - b);
  const sup = { ...(v.supuestos || {}) };
  delete sup.LP;
  if (sup.nominaPlan) sup.nominaPlan = { modo: sup.nominaPlan.modo, total: mill(sup.nominaPlan.total) };
  if (sup.ingresoAcademico) sup.ingresoAcademico = { netoPorUnidad: Object.fromEntries(Object.entries(sup.ingresoAcademico.unidades || {}).map(([i, x]) => [EV.UNIDADES[i], mill(x.bruto - x.desc)])), tomadoEn: sup.ingresoAcademico.fuente?.tomadoEn };
  delete sup.metasPrograma; delete sup.metasPosgrado;
  return {
    version: { numero: v.numero, nombre: v.nombre, estado: v.estado }, escenario,
    nota: 'nominaPlan.modo «cont» = nómina sin vacantes ni cargos nuevos. ingresoAcademico = ingreso de Planeación académica (Moderado) que usa Finantia.',
    rubros: ev.rubros.map(r => { const e = mill(r.equipo), m = mill(R.eerr?.[r.clave]); return { clave: r.clave, nombre: NOMBRES_RUBRO[r.clave], equipo: e, finantia: m, diferencia: d(e, m), lecturaAnterior: r.lectura || '' }; }),
    unidades: ev.unidades.map(u => { const e = mill(u.equipo), m = mill(netU[EV.UNIDADES.indexOf(u.unidad)]); return { unidad: u.unidad, nombre: NOMBRES_UNIDAD[u.unidad], ingresoNetoEquipo: e, ingresoNetoFinantia: m, diferencia: d(e, m), lecturaAnterior: u.lectura || '' }; }),
    partidas: ev.partidas.map(p => { const e = mill(p.equipo), m = mill(modeloPartida(p)); return { codigo: p.codigo, rubro: p.rubro, equipo: e, finantia: m, diferencia: d(e, m), explicacionAnterior: p.explicacion || '' }; }),
    observacionesAnteriores: ev.observaciones, conclusionesAnteriores: ev.conclusiones,
    finantiaPorUnidad: Object.fromEntries(EV.UNIDADES.map((k, i) => [k, millObj(R.eerrUnidades?.[i])])),
    claves: 'IB ingreso bruto, DS descuentos, NET ingreso neto, C cátedra, N nómina, OI otros ingresos, RN resultado neto.',
    supuestosDeLaVersion: sup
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
    const etiqueta = `Datos del módulo ${MODULOS[modulo].nombre} y, en «otrosModulos», de los demás módulos que puede ver quien pregunta (JSON, millones de COP):\n${datos}`;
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
        model: mod, max_tokens: 8000, system: `${SISTEMA}\n${MODULOS[modulo].sistema}\n\n${GUIA}`, messages,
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
    return consultar(db, actor, { modulo: M, anio: v.ejercicio, versionId, escenario, q, datos: JSON.stringify({ ...contextoVersion(v, base), otrosModulos: await contextoGlobal(db, actor, { anio: v.ejercicio, excluir: M }) }), previas, pagina: limpiarPagina(pagina) });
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
    const datos = JSON.stringify({ ...(await MODULOS[modulo].contexto(db, actor, anio, { escenario, versionId })), otrosModulos: await contextoGlobal(db, actor, { anio, excluir: modulo }) });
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

  /**
   * «Actualizar lectura»: Claude reescribe las lecturas, explicaciones, observaciones y conclusiones de la evaluación del
   * equipo con las cifras de la versión y el escenario que se están viendo, y se guardan con esas cifras (para avisar
   * cuando quedan desactualizadas).
   */
  async function redactarEvaluacion(db, actor, anio, { versionId, escenario = 'Moderado' }) {
    if (!activo) falla(NO_DISPONIBLE, 'Finantia no tiene configurado el asistente en este servidor (falta ANTHROPIC_API_KEY).');
    if (!Number.isInteger(versionId)) falla(DATOS_INVALIDOS, 'Falta la versión');
    const d = await EV.datosLectura(db, actor, anio, { versionId, escenario });
    const datos = JSON.stringify(contextoLectura(d, escenario));
    const req = {
      model: mod, max_tokens: 32000, system: SISTEMA_LECTURA,
      messages: [{ role: 'user', content: `Datos de la evaluación (JSON, millones de COP), versión V${d.v.numero} escenario ${escenario}:\n${datos}\n\nReescribe todas las lecturas de rubros y unidades, la explicación de cada partida, las observaciones y las conclusiones.` }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESQUEMA_LECTURA } },
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'
    };
    let r;
    try {
      const m = sdk().beta.messages;
      r = m.stream ? await m.stream(req).finalMessage() : await m.create(req);
    } catch (e) {
      const estado = e?.status;
      falla(NO_DISPONIBLE, estado === 429 ? 'El asistente está ocupado; intente en un momento.' : estado === 401 ? 'La llave del asistente no es válida.' : 'No se pudo redactar la lectura; intente de nuevo.');
    }
    if (r.stop_reason === 'refusal') falla(NO_DISPONIBLE, 'El asistente no pudo redactar la lectura.');
    if (r.stop_reason === 'max_tokens') falla(NO_DISPONIBLE, 'La lectura quedó incompleta; intente de nuevo.');
    let textos;
    try { textos = JSON.parse((r.content || []).filter(b => b.type === 'text').map(b => b.text).join('')); }
    catch { falla(NO_DISPONIBLE, 'La respuesta del asistente no se pudo leer; intente de nuevo.'); }
    const partidasModelo = Object.fromEntries(d.ev.partidas.map(p => [p.codigo, d.modeloPartida(p)]));
    const lecturaDe = { versionId, version: d.v.numero, escenario, fecha: new Date().toISOString(), por: actor.nombre || null, cifras: d.cifras };
    await EV.guardarLectura(db, actor, anio, textos, { lecturaDe, partidasModelo, modelo: `${r.model || mod} · ${r.usage?.input_tokens ?? '?'}+${r.usage?.output_tokens ?? '?'} tokens` });
    return { ok: true, lecturaDe };
  }

  return { activo, modelo: mod, preguntar, historial, preguntarModulo, historialModulo, redactarEvaluacion };
}
