/**
 * Ingreso con Microsoft 365 (Entra ID). Esta función recibe los datos de un token
 * YA verificado por la capa web (firma, emisor, audiencia y vencimiento): el `oid`
 * del usuario, su correo y su nombre. Finantia solo deja entrar a quien el
 * Superusuario haya registrado en el módulo de Administración.
 */
import { cargarActor } from './permisos.js';
import { registrar } from './bitacora.js';
import { falla, NO_AUTORIZADO } from '../errores.js';

/**
 * @param {object} claims  {oid, correo, nombre} del token verificado
 * @param {object} [op]    registrar: true deja el ingreso en la bitácora y actualiza la fecha de último ingreso
 *                         (se usa una vez al iniciar sesión; en cada petición basta identificar)
 */
export async function ingresar(db, { oid, correo, correos, nombre }, { registrar: reg = true } = {}) {
  if (!oid) falla(NO_AUTORIZADO, 'Token sin identificador de usuario');
  const cs = [...new Set([correo, ...(correos || [])].filter(Boolean).map(x => String(x).trim().toLowerCase()))];
  const id = await db.tx(async t => {
    let u = (await t.query('SELECT id, correo, activo, entra_oid FROM usuario WHERE entra_oid = $1', [oid])).rows[0];
    if (!u) {
      u = (await t.query('SELECT id, correo, activo, entra_oid FROM usuario WHERE correo = ANY($1::text[]) ORDER BY id LIMIT 1 FOR UPDATE', [cs])).rows[0];
      if (!u) falla(NO_AUTORIZADO, `${cs[0] || 'Este usuario'} no está registrado en Finantia. Pida al administrador que lo dé de alta en Administración › Usuarios con ese correo.`);
      if (u.entra_oid && u.entra_oid !== oid) falla(NO_AUTORIZADO, 'El correo ya está vinculado a otra cuenta de Microsoft 365');
      await t.query('UPDATE usuario SET entra_oid = $2 WHERE id = $1', [u.id, oid]);
    }
    if (!u.activo) falla(NO_AUTORIZADO, 'Usuario desactivado');
    if (!reg) return Number(u.id);
    await t.query('UPDATE usuario SET ultimo_ingreso = now(), nombre = COALESCE(NULLIF($2, \'\'), nombre) WHERE id = $1', [u.id, nombre || '']);
    await registrar(t, { usuarioId: u.id, modulo: 'ADMINISTRACION', accion: 'INGRESO', entidad: 'usuario', entidadId: u.id });
    return Number(u.id);
  });
  return cargarActor(db, id);
}

/**
 * Primer superusuario para entrar con Microsoft 365 (FINANTIA_SUPERUSUARIO_INICIAL): si el correo no está
 * registrado, lo crea como superusuario; si ya está, lo deja activo y superusuario. Así el rector puede
 * entrar el primer día y registrar a los demás en Administración.
 */
export async function asegurarSuperusuario(db, correo) {
  const c = String(correo || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)) throw new Error('FINANTIA_SUPERUSUARIO_INICIAL no es un correo válido');
  return db.tx(async t => {
    const u = (await t.query('SELECT id, activo, es_superusuario FROM usuario WHERE correo = $1 FOR UPDATE', [c])).rows[0];
    if (u && u.activo && u.es_superusuario) return { id: Number(u.id), creado: false };
    let id;
    if (u) { id = Number(u.id); await t.query('UPDATE usuario SET activo = true, es_superusuario = true WHERE id = $1', [id]); }
    else id = Number((await t.query('INSERT INTO usuario (correo, nombre, es_superusuario) VALUES ($1, $1, true) RETURNING id', [c])).rows[0].id);
    await registrar(t, { usuarioId: id, modulo: 'ADMINISTRACION', accion: u ? 'EDITAR_USUARIO' : 'CREAR_USUARIO', entidad: 'usuario', entidadId: id, detalle: 'superusuario inicial (FINANTIA_SUPERUSUARIO_INICIAL)' });
    return { id, creado: !u };
  });
}
