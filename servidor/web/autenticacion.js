/**
 * Identidad de quien hace cada petición.
 *
 * - Modo "entra" (producción): el navegador inicia sesión con Microsoft 365 (MSAL) y envía
 *   el token de identidad en `Authorization: Bearer`. Aquí se verifica la firma con las
 *   llaves públicas del inquilino de CEIPA, el emisor, la audiencia y el vencimiento.
 * - Modo "desarrollo": sin Microsoft 365; el navegador elige un usuario registrado y lo envía
 *   en `X-Finantia-Correo`. Solo se activa con FINANTIA_MODO_DESARROLLO=1 y nunca con
 *   NODE_ENV=production.
 * - Con ENTRA_TENANT_ID y ENTRA_CLIENT_ID definidos se usa siempre Microsoft 365, también en el servidor de
 *   pruebas (FINANTIA_MODO_PRUEBAS=1 sigue guardando la base en disco, pero ya no hay claves personales).
 * - Modo "pruebas": servidor de pruebas en internet, sin Microsoft 365. Se activa con
 *   FINANTIA_MODO_PRUEBAS=1 y exige FINANTIA_CLAVE_PRUEBAS (12 caracteres o más). Cada persona
 *   entra con su correo y su clave personal y recibe una cookie de sesión (servidor/web/pruebas.js);
 *   sin sesión, todo el sitio muestra solo la página de ingreso. Sí se permite con NODE_ENV=production.
 */
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ingresar } from '../admin/identidad.js';
import { cargarActor } from '../admin/permisos.js';
import { registrar as registrarBitacora } from '../admin/bitacora.js';
import { falla, NO_AUTORIZADO, SIN_SESION } from '../errores.js';
import { crearPruebas, sesionDe } from './pruebas.js';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function configurarAutenticacion(env = process.env) {
  if (env.ENTRA_TENANT_ID && env.ENTRA_CLIENT_ID) return configurarEntra(env);
  if (env.FINANTIA_MODO_PRUEBAS === '1') {
    const clave = String(env.FINANTIA_CLAVE_PRUEBAS || '');
    if (clave.length < 12) throw new Error('El modo de pruebas exige FINANTIA_CLAVE_PRUEBAS de 12 caracteres o más');
    return { modo: 'pruebas', pruebas: crearPruebas(clave, env) };
  }
  const dev = env.FINANTIA_MODO_DESARROLLO === '1';
  if (dev && env.NODE_ENV === 'production') throw new Error('El modo de desarrollo no se permite con NODE_ENV=production');
  if (dev) return { modo: 'desarrollo' };
  if (!env.ENTRA_TENANT_ID || !env.ENTRA_CLIENT_ID) throw new Error('Faltan ENTRA_TENANT_ID y ENTRA_CLIENT_ID (o FINANTIA_MODO_DESARROLLO=1 para pruebas locales)');
  return configurarEntra(env);
}

/* Microsoft 365 (Entra ID) de un solo inquilino: el de CEIPA. Los dos valores son los GUID que muestra
   el registro de la aplicación ("Id. de directorio (inquilino)" e "Id. de aplicación (cliente)"). */
function configurarEntra(env) {
  const tenant = String(env.ENTRA_TENANT_ID).trim(), clientId = String(env.ENTRA_CLIENT_ID).trim();
  if (!GUID.test(tenant) || !GUID.test(clientId)) throw new Error('ENTRA_TENANT_ID y ENTRA_CLIENT_ID deben ser los identificadores (GUID) del registro de la aplicación en Entra ID');
  const inactividadMin = Math.max(5, Number(env.FINANTIA_INACTIVIDAD_MIN) || 30);
  /* Dirección registrada en Entra para volver del inicio de sesión. Si el sitio se abre por otra dirección
     (p. ej. pruebas.finantia.ai), el navegador se pasa a esta antes de ir a Microsoft. */
  let redirectUri = null;
  if (env.ENTRA_REDIRECT_URI) {
    let u; try { u = new URL(String(env.ENTRA_REDIRECT_URI).trim()); } catch { u = null; }
    if (!u || u.protocol !== 'https:' || u.search || u.hash) throw new Error('ENTRA_REDIRECT_URI debe ser una dirección https sin parámetros, p. ej. https://ceipa.finantia.ai/');
    redirectUri = u.origin + '/';
  }
  const jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`));
  return {
    modo: 'entra', tenant, clientId, inactividadMin, redirectUri,
    async verificar(token) {
      const { payload } = await jwtVerify(token, jwks, { issuer: `https://login.microsoftonline.com/${tenant}/v2.0`, audience: clientId, algorithms: ['RS256'] });
      if (payload.tid && payload.tid !== tenant) throw new Error('Token de otro inquilino');
      /* el usuario de Microsoft (UPN) puede ser distinto del correo con que se dio de alta: se prueban los dos */
      const correos = [...new Set([payload.preferred_username, payload.email, payload.upn].filter(Boolean).map(x => String(x).trim().toLowerCase()))];
      return { oid: payload.oid, correo: correos[0], correos, nombre: payload.name };
    }
  };
}

/** Devuelve el actor de la petición o lanza NO_AUTORIZADO. `registrar` deja constancia del inicio de sesión. */
export async function identificar(db, auth, req, { registrar = false } = {}) {
  if (auth.modo === 'pruebas') {
    const s = sesionDe(auth.pruebas, req);
    if (!s) falla(SIN_SESION, 'Sin sesión o sesión cerrada por inactividad');
    const u = (await db.query('SELECT activo FROM usuario WHERE id = $1', [s.usuarioId])).rows[0];
    if (!u?.activo) { auth.pruebas.sesiones.delete(s.token); falla(SIN_SESION, 'Usuario desactivado'); }
    return cargarActor(db, s.usuarioId);
  }
  if (auth.modo === 'desarrollo') {
    const correo = String(req.headers['x-finantia-correo'] || '').trim().toLowerCase();
    if (!correo) falla(SIN_SESION, 'Sin sesión');
    const u = (await db.query('SELECT id, activo FROM usuario WHERE correo = $1', [correo])).rows[0];
    if (!u) falla(NO_AUTORIZADO, 'Este usuario no está registrado en Finantia');
    if (!u.activo) falla(NO_AUTORIZADO, 'Usuario desactivado');
    if (registrar) await db.query('UPDATE usuario SET ultimo_ingreso = now() WHERE id = $1', [u.id]);
    if (registrar) await registrarBitacora(db, { usuarioId: u.id, modulo: 'ADMINISTRACION', accion: 'INGRESO', entidad: 'usuario', entidadId: u.id, detalle: 'modo de desarrollo' });
    return cargarActor(db, u.id);
  }
  const h = String(req.headers.authorization || '');
  if (!h.startsWith('Bearer ')) falla(SIN_SESION, 'Sin sesión');
  let claims;
  try { claims = await auth.verificar(h.slice(7)); } catch { falla(SIN_SESION, 'Sesión inválida o vencida'); }
  return ingresar(db, claims, { registrar });
}


