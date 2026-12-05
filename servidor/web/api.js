/** Rutas de la API. Cada ruta llama a un servicio, que es quien revisa los permisos. */
import * as A from '../admin/admin.js';
import { puede, puedePreguntar, veDetalleSensible } from '../admin/permisos.js';
import * as P from '../presupuesto/servicio.js';
import * as AR from '../presupuesto/archivos.js';
import * as EV from '../presupuesto/evaluacion.js';
import * as PL from '../planeacion/servicio.js';
import * as BC from '../planeacion/bancos.js';
import * as EJ from '../ejecucion/servicio.js';
import * as AC from '../academica/servicio.js';
import * as PR from './pruebas.js';
import * as SX from '../supuestos/excel.js';
import { TAMANO_MAXIMO as NOMINA_MAX } from '../presupuesto/nomina.js';
import { leerXlsx, nombresHojas } from '../presupuesto/xlsx.js';
import { inflateRawSync } from 'node:zlib';
import { falla, DATOS_INVALIDOS } from '../errores.js';
import { DEFAULTS, FIXED } from '../../motor/parametros.js';

const ruta = (metodo, patron, fn, extra = {}) => ({ metodo, patron: new RegExp('^' + patron.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn, ...extra });
/* Hojas Escenarios e Ingresos del Excel del equipo (si el libro no tiene alguna, queda en null) */
const inflarZ = (d, max) => inflateRawSync(d, { maxOutputLength: max });
async function leerHojasEquipo(bytes) {
  const n = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const hojas = (await nombresHojas(bytes, inflarZ)).map(n);
  const leer = async h => (hojas.includes(h) ? leerXlsx(bytes, inflarZ, { hojas: [h], grande: true }) : null);
  return { escenarios: await leer('escenarios'), ingresos: await leer('ingresos') };
}
const nombreDe = headers => { try { return decodeURIComponent(headers['x-nombre'] || ''); } catch { falla(DATOS_INVALIDOS, 'Nombre de archivo inválido'); } };
/** Varios archivos en un cuerpo: la cabecera X-Archivos trae [{rol, nombre, tamano}] y el cuerpo, los archivos seguidos. */
function partes(headers, body) {
  let lista;
  try { lista = JSON.parse(decodeURIComponent(headers['x-archivos'] || '')); } catch { falla(DATOS_INVALIDOS, 'Lista de archivos inválida'); }
  if (!Array.isArray(lista) || !lista.length || lista.length > 5) falla(DATOS_INVALIDOS, 'Lista de archivos inválida');
  let p = 0;
  const out = lista.map(a => {
    const n = Number(a?.tamano);
    if (!Number.isInteger(n) || n < 0 || p + n > body.length) falla(DATOS_INVALIDOS, 'Los tamaños de los archivos no cuadran con el cuerpo');
    const x = { rol: String(a.rol || ''), nombre: String(a.nombre || ''), contenido: body.subarray(p, p + n) }; p += n; return x;
  });
  if (p !== body.length) falla(DATOS_INVALIDOS, 'Los tamaños de los archivos no cuadran con el cuerpo');
  return out;
}
const entero = v => { const n = Number(v); if (!Number.isInteger(n)) falla(DATOS_INVALIDOS, `Número inválido: ${v}`); return n; };

/** Lo que el navegador necesita saber del usuario para armar el menú. */
function perfil(a) {
  const modulos = [...a.modulosActivos].filter(m => m !== 'ADMINISTRACION').map(m => ({
    modulo: m, rol: a.accesos[m]?.rol || (a.es_superusuario ? 'SUPERUSUARIO' : null),
    ver: puede(a, m, 'ver'), editar: puede(a, m, 'editar'), aprobar: puede(a, m, 'aprobar'), detalleSensible: veDetalleSensible(a, m), preguntas: puedePreguntar(a, m)
  })).filter(x => x.ver);
  const admin = { ver: puede(a, 'ADMINISTRACION', 'ver'), editar: puede(a, 'ADMINISTRACION', 'editar') };
  return { id: a.id, nombre: a.nombre, correo: a.correo, superusuario: a.es_superusuario, modulos, admin };
}

export function rutasApi(db, auth, asistente, nomina) {
  const rutas = [
    /* Para el chequeo de salud de Render: el servicio responde y llega a la base */
    ruta('GET', '/api/salud', async () => { await db.query('SELECT 1'); return { ok: true }; }, { publica: true }),
    ruta('GET', '/api/config', () => (auth.modo === 'entra' ? { modo: 'entra', tenant: auth.tenant, clientId: auth.clientId, inactividadMin: auth.inactividadMin, redirectUri: auth.redirectUri } : { modo: auth.modo }), { publica: true }),
    ruta('POST', '/api/ingreso', ({ actor }) => perfil(actor), { registrarIngreso: true }),
    ruta('GET', '/api/yo', ({ actor }) => perfil(actor)),

    /* Administración */
    ruta('GET', '/api/admin/modulos', ({ actor }) => A.listarModulos(db, actor)),
    ruta('GET', '/api/admin/usuarios', ({ actor }) => A.listarUsuarios(db, actor)),
    ruta('POST', '/api/admin/usuarios', async ({ actor, body }) => ({ id: await A.crearUsuario(db, actor, body) })),
    ruta('PATCH', '/api/admin/usuarios/:id', async ({ actor, params, body }) => {
      const id = entero(params.id);
      if ('activo' in body) await A.cambiarActivo(db, actor, id, !!body.activo);
      if ('superusuario' in body) await A.cambiarSuperusuario(db, actor, id, !!body.superusuario);
    }),
    ruta('PUT', '/api/admin/usuarios/:id/accesos/:modulo', ({ actor, params, body }) =>
      A.asignarAcceso(db, actor, entero(params.id), params.modulo, body.rol, { detalleSensible: !!body.detalleSensible, preguntas: !!body.preguntas })),
    ruta('DELETE', '/api/admin/usuarios/:id/accesos/:modulo', ({ actor, params }) => A.quitarAcceso(db, actor, entero(params.id), params.modulo)),
    ruta('GET', '/api/admin/aprobacion/:modulo', ({ actor, params }) => A.obtenerConfigAprobacion(db, actor, params.modulo)),
    ruta('PUT', '/api/admin/aprobacion/:modulo', ({ actor, params, body }) => A.configurarAprobacion(db, actor, params.modulo, body)),
    ruta('GET', '/api/admin/bitacora', ({ actor, query }) => A.consultarBitacora(db, actor, {
      modulo: query.modulo || null, usuarioId: query.usuario ? entero(query.usuario) : null, desde: query.desde || null, hasta: query.hasta || null, limite: query.limite || 200
    })),

    /* Supuestos en Excel: exportar todos y subir el libro editado (con aplicar=1 se guardan; sin él, solo se revisan) */
    ruta('GET', '/api/supuestos/excel', ({ actor, query }) => SX.exportar(db, actor, { versionId: query.version ? entero(query.version) : null })),
    ruta('POST', '/api/supuestos/excel', ({ actor, query, body }) => SX.importar(db, actor, { versionId: query.version ? entero(query.version) : null, contenido: body, aplicar: query.aplicar === '1' }), { crudo: SX.TAMANO_MAXIMO }),

    /* Presupuesto */
    ruta('GET', '/api/presupuesto/ejercicios', ({ actor }) => P.listarEjercicios(db, actor)),
    ruta('POST', '/api/presupuesto/ejercicios', ({ actor, body }) => P.crearEjercicio(db, actor, entero(body.anio))),
    ruta('GET', '/api/presupuesto/datos-base', ({ actor }) => P.listarDatosBase(db, actor)),
    ruta('GET', '/api/presupuesto/programas-posgrado', ({ actor }) => P.programasPosgrado(db, actor)),
    ruta('GET', '/api/presupuesto/ejercicios/:anio/versiones', ({ actor, params }) => P.listarVersiones(db, actor, entero(params.anio))),
    ruta('POST', '/api/presupuesto/versiones', async ({ actor, body }) => ({ id: await P.crearVersion(db, actor, {
      ejercicio: entero(body.ejercicio), nombre: String(body.nombre || '').trim() || 'Versión sin nombre',
      datosBaseId: body.datosBaseId ? entero(body.datosBaseId) : null, copiaDe: body.copiaDe ? entero(body.copiaDe) : null, supuestos: body.supuestos || {}
    }) })),
    ruta('GET', '/api/presupuesto/versiones/:id', async ({ actor, params }) => {
      const v = await P.obtenerVersion(db, actor, entero(params.id));
      return { ...v, base: await P.contextoBase(db, actor, v.datos_base_id), porDefecto: DEFAULTS, cintanaUSD: FIXED.cintanaUSD, esicPorDefecto: FIXED.esic };
    }),
    ruta('PATCH', '/api/presupuesto/versiones/:id/supuestos', ({ actor, params, body }) => P.editarSupuestos(db, actor, entero(params.id), body)),
    ruta('DELETE', '/api/presupuesto/versiones/:id', ({ actor, params }) => P.borrarVersion(db, actor, entero(params.id))),
    ruta('POST', '/api/presupuesto/versiones/:id/ingreso-academico', ({ actor, params, body }) => P.ingresoAcademicoVersion(db, actor, entero(params.id), { conectar: body?.conectar !== false })),
    ruta('POST', '/api/presupuesto/versiones/:id/enviar', ({ actor, params }) => P.enviarARevision(db, actor, entero(params.id))),
    ruta('POST', '/api/presupuesto/versiones/:id/aprobar', ({ actor, params, body }) => P.aprobar(db, actor, entero(params.id), { observaciones: body.observaciones || null, escenarioOficial: body.escenarioOficial || null })),
    ruta('POST', '/api/presupuesto/versiones/:id/devolver', ({ actor, params, body }) => P.devolver(db, actor, entero(params.id), body.observaciones)),
    ruta('GET', '/api/presupuesto/versiones/:id/lineas', ({ actor, params, query }) => P.lineasPresupuestales(db, actor, entero(params.id), { unidad: query.unidad || null, mes: query.mes ? entero(query.mes) : null })),
    ruta('GET', '/api/presupuesto/versiones/:id/bitacora', ({ actor, params }) => P.historialVersion(db, actor, entero(params.id))),
    ruta('GET', '/api/presupuesto/datos-base/:id', ({ actor, params }) => P.contenidoDatosBase(db, actor, entero(params.id))),

    /* Archivos del ejercicio */
    ruta('GET', '/api/presupuesto/ejercicios/:anio/archivos', ({ actor, params }) => AR.listarArchivos(db, actor, entero(params.anio))),
    ruta('POST', '/api/presupuesto/ejercicios/:anio/archivos', async ({ actor, params, body, headers }) => {
      let nombre, descripcion;
      try { nombre = decodeURIComponent(headers['x-nombre'] || ''); descripcion = headers['x-descripcion'] ? decodeURIComponent(headers['x-descripcion']) : null; }
      catch { falla(DATOS_INVALIDOS, 'Nombre de archivo inválido'); }
      return { id: await AR.subirArchivo(db, actor, entero(params.anio), { nombre, descripcion, contenido: body }) };
    }, { crudo: AR.TAMANO_MAXIMO }),
    ruta('GET', '/api/presupuesto/archivos/:id', async ({ actor, params }) => ({ descarga: await AR.descargarArchivo(db, actor, entero(params.id)) })),
    ruta('DELETE', '/api/presupuesto/archivos/:id', ({ actor, params }) => AR.retirarArchivo(db, actor, entero(params.id))),

    /* Nómina por cargo (cifrada; requiere el detalle sensible) */
    ruta('GET', '/api/presupuesto/ejercicios/:anio/nomina', ({ actor, params }) => nomina.ver(db, actor, entero(params.anio))),
    ruta('POST', '/api/presupuesto/ejercicios/:anio/nomina', async ({ actor, params, body, headers }) => {
      let nombre;
      try { nombre = decodeURIComponent(headers['x-nombre'] || ''); } catch { falla(DATOS_INVALIDOS, 'Nombre de archivo inválido'); }
      return { id: await nomina.subir(db, actor, entero(params.anio), { nombre, contenido: body }) };
    }, { crudo: NOMINA_MAX }),
    ruta('POST', '/api/presupuesto/versiones/:id/nomina', ({ actor, params, body }) => nomina.aplicar(db, actor, entero(params.id), body)),
    ruta('DELETE', '/api/presupuesto/nomina/:id', ({ actor, params }) => nomina.retirar(db, actor, entero(params.id))),

    /* Evaluación del presupuesto del equipo (solo 2027; requiere el detalle sensible) */
    ruta('GET', '/api/presupuesto/ejercicios/:anio/terceros', ({ actor, params, query }) => P.tercerosCuenta(db, actor, entero(params.anio), { cuenta: query.cuenta, cc: query.cc || '' })),
    ruta('GET', '/api/presupuesto/ejercicios/:anio/evaluacion', async ({ actor, params }) => ({ evaluacion: await EV.obtenerEvaluacion(db, actor, entero(params.anio)), redaccion: asistente.activo })),
    ruta('PUT', '/api/presupuesto/ejercicios/:anio/evaluacion', ({ actor, params, body }) => EV.cargarEvaluacion(db, actor, entero(params.anio), body)),
    ruta('POST', '/api/presupuesto/ejercicios/:anio/evaluacion/lectura', ({ actor, params, body }) => asistente.redactarEvaluacion(db, actor, entero(params.anio), { versionId: entero(body?.version), escenario: body?.escenario || 'Moderado' })),
    ruta('POST', '/api/presupuesto/ejercicios/:anio/evaluacion/archivo', ({ actor, params, body, headers }) => EV.cargarEvaluacionArchivo(db, actor, entero(params.anio), { nombre: nombreDe(headers), contenido: body }, { leerHojas: leerHojasEquipo }), { crudo: EV.TAMANO_EXCEL }),

    /* Ejecución presupuestal */
    ruta('GET', '/api/ejecucion', ({ actor }) => EJ.anios(db, actor)),
    ruta('GET', '/api/ejecucion/:anio', ({ actor, params }) => EJ.tablero(db, actor, entero(params.anio))),
    ruta('GET', '/api/ejecucion/:anio/lineas/:li', ({ actor, params, query }) => EJ.detalleLinea(db, actor, entero(params.anio), {
      linea: entero(params.li), hasta: query.hasta ? entero(query.hasta) : 12, unidad: query.unidad != null && query.unidad !== '' ? entero(query.unidad) : null
    })),
    ruta('GET', '/api/ejecucion/:anio/proveedores', ({ actor, params, query }) => EJ.proveedores(db, actor, entero(params.anio), { unidad: query.unidad ?? '' })),
    ruta('POST', '/api/ejecucion/:anio/egresos', ({ actor, params, body, headers }) => EJ.subirEgresos(db, actor, entero(params.anio), { nombre: nombreDe(headers), contenido: body }), { crudo: EJ.TAMANO_MAXIMO }),
    ruta('DELETE', '/api/ejecucion/:anio/egresos/:mes', ({ actor, params }) => EJ.borrarEgresos(db, actor, entero(params.anio), entero(params.mes))),
    ruta('GET', '/api/ejecucion/:anio/sin-clasificar', ({ actor, params, query }) => EJ.sinClasificar(db, actor, entero(params.anio), { hasta: query.hasta ? entero(query.hasta) : 12 })),
    ruta('POST', '/api/ejecucion/:anio/base', ({ actor, params, body, headers }) => EJ.subirBase(db, actor, entero(params.anio), { nombre: nombreDe(headers), contenido: body }), { crudo: EJ.TAMANO_MAXIMO }),
    ruta('DELETE', '/api/ejecucion/:anio/base', ({ actor, params }) => EJ.borrarBase(db, actor, entero(params.anio))),
    ruta('POST', '/api/ejecucion/:anio/meses/:mes', ({ actor, params, body, headers }) => EJ.subirMes(db, actor, entero(params.anio), entero(params.mes), { nombre: nombreDe(headers), contenido: body }), { crudo: EJ.TAMANO_MAXIMO }),
    ruta('DELETE', '/api/ejecucion/:anio/meses/:mes', ({ actor, params }) => EJ.borrarMes(db, actor, entero(params.anio), entero(params.mes))),

    /* Planeación financiera */
    ruta('GET', '/api/planeacion/flujo', ({ actor, query }) => PL.flujoDeCaja(db, actor, {
      ejercicio: query.ejercicio ? entero(query.ejercicio) : null, versionId: query.version ? entero(query.version) : null
    })),
    ruta('GET', '/api/planeacion/proforma', ({ actor, query }) => PL.proyeccionProforma(db, actor, {
      ejercicio: query.ejercicio ? entero(query.ejercicio) : null, versionId: query.version ? entero(query.version) : null, escenario: query.escenario || null
    })),
    ruta('GET', '/api/bancos/cuentas', ({ actor }) => BC.listarCuentas(db, actor)),
    ruta('POST', '/api/bancos/cuentas', ({ actor, body }) => BC.crearCuenta(db, actor, body)),
    ruta('PUT', '/api/bancos/cuentas/:id', ({ actor, params, body }) => BC.editarCuenta(db, actor, entero(params.id), body)),
    ruta('GET', '/api/planeacion/caja/:anio', ({ actor, params }) => BC.cajaDelAnio(db, actor, entero(params.anio))),
    ruta('PUT', '/api/planeacion/caja/:anio/ajustes', ({ actor, params, body }) => BC.guardarAjustes(db, actor, entero(params.anio), body)),
    ruta('PUT', '/api/planeacion/caja/:anio/tasas', ({ actor, params, body }) => BC.guardarTasas(db, actor, entero(params.anio), body)),
    ruta('POST', '/api/planeacion/extractos-pdf', ({ actor, body, headers }) => BC.subirExtractoPdf(db, actor, { nombre: nombreDe(headers), contenido: body }), { crudo: BC.TAMANO_MAXIMO }),
    ruta('POST', '/api/planeacion/caja/:anio/:mes/cuentas/:cuenta', ({ actor, params, body, headers }) => BC.subirExtracto(db, actor, entero(params.cuenta), entero(params.anio), entero(params.mes), { nombre: nombreDe(headers), contenido: body }), { crudo: BC.TAMANO_MAXIMO }),
    ruta('PUT', '/api/planeacion/caja/:anio/:mes/cuentas/:cuenta', ({ actor, params, body }) => BC.registrarExtracto(db, actor, entero(params.cuenta), entero(params.anio), entero(params.mes), body)),
    ruta('DELETE', '/api/planeacion/caja/:anio/:mes/cuentas/:cuenta', ({ actor, params }) => BC.borrarExtracto(db, actor, entero(params.cuenta), entero(params.anio), entero(params.mes))),
    ruta('PUT', '/api/planeacion/supuestos/:anio', ({ actor, params, body }) => PL.guardarSupuestos(db, actor, entero(params.anio), body)),

    /* Planeación académica (módulo aparte) */
    ruta('GET', '/api/academica', ({ actor, query }) => AC.estado(db, actor, { baseId: query.base ? entero(query.base) : null })),
    ruta('POST', '/api/academica/base', ({ actor, body, headers }) => AC.subirBase(db, actor, partes(headers, body)), { crudo: AC.TAMANO_MAXIMO }),
    ruta('POST', '/api/academica/planta', ({ actor, body, headers }) => AC.subirPlanta(db, actor, { nombre: nombreDe(headers), contenido: body }), { crudo: 5 * 1024 * 1024 }),
    ruta('PUT', '/api/academica/entradas/:tipo', ({ actor, params, body }) => AC.guardarEntrada(db, actor, params.tipo, body)),

    /* Preguntas al asistente */
    ruta('GET', '/api/presupuesto/versiones/:id/preguntas', async ({ actor, params }) => ({ activo: asistente.activo, preguntas: await asistente.historial(db, actor, entero(params.id)) })),
    ruta('POST', '/api/presupuesto/versiones/:id/preguntas', ({ actor, params, body }) => asistente.preguntar(db, actor, entero(params.id), { pregunta: body.pregunta, escenario: body.escenario || 'Moderado', pagina: body.pagina || null })),
    ruta('GET', '/api/preguntas/:modulo/:anio', async ({ actor, params }) => ({ activo: asistente.activo, preguntas: await asistente.historialModulo(db, actor, params.modulo, entero(params.anio)) })),
    ruta('POST', '/api/preguntas/:modulo/:anio', ({ actor, params, body }) => asistente.preguntarModulo(db, actor, params.modulo, entero(params.anio), { pregunta: body.pregunta, escenario: body.escenario || null, versionId: body.version ? entero(body.version) : null, pagina: body.pagina || null }))
  ];
  if (auth.modo === 'pruebas') rutas.push(
    ruta('GET', '/api/admin/claves-pruebas', ({ actor }) => PR.listarClaves(db, actor)),
    ruta('POST', '/api/admin/usuarios/:id/clave-pruebas', ({ actor, params }) => PR.generarClave(db, auth.pruebas, actor, entero(params.id))),
    ruta('DELETE', '/api/admin/usuarios/:id/clave-pruebas', ({ actor, params }) => PR.quitarClave(db, auth.pruebas, actor, entero(params.id)))
  );
  if (auth.modo === 'desarrollo') rutas.push(ruta('GET', '/api/desarrollo/usuarios', async () =>
    (await db.query('SELECT correo, nombre, es_superusuario FROM usuario WHERE activo ORDER BY nombre')).rows, { publica: true }));
  return rutas;
}
