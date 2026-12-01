/**
 * Cifrado de datos sensibles guardados en la base (terceros del balance de prueba).
 * AES-256-GCM con la misma llave de la nómina (FINANTIA_LLAVE_NOMINA, 32 bytes en base64),
 * que vive solo en el servidor. Sin llave no se guarda el dato sensible.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const llave = (env = process.env) => {
  if (!env.FINANTIA_LLAVE_NOMINA) return null;
  const k = Buffer.from(env.FINANTIA_LLAVE_NOMINA, 'base64');
  return k.length === 32 ? k : null;
};
export const hayLlave = env => !!llave(env);

/** { cifrado, iv, etiqueta } o null si no hay llave. `aad` ata el contenido a su registro. */
export function cifrar(obj, aad, env) {
  const k = llave(env); if (!k) return null;
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k, iv);
  c.setAAD(Buffer.from(aad));
  const cifrado = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { cifrado, iv, etiqueta: c.getAuthTag() };
}

/** El objeto descifrado, o null si no hay llave o no se puede descifrar (otra llave, contenido alterado). */
export function descifrar({ cifrado, iv, etiqueta }, aad, env) {
  const k = llave(env); if (!k || !cifrado) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv));
    d.setAAD(Buffer.from(aad)); d.setAuthTag(Buffer.from(etiqueta));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(cifrado)), d.final()]).toString('utf8'));
  } catch { return null; }
}
