/**
 * TREIDILOR — AMAZON CREATORS API · TOKENS EN MEMORIA
 *
 * Un token dura 1 h y Amazon limita los intentos (429 con espera de 5 min), así que se reutiliza. Reglas:
 *  - Cada credencial tiene su propio hueco (huella de versión + ID + secreto): dos credenciales nunca comparten token.
 *  - Guardar o borrar las credenciales del panel vacía todo (`olvidarTokens`); un token pedido ANTES del cambio ya no se guarda.
 *  - Una sola petición de token a la vez por credencial.
 * Sólo memoria: ni el token ni la huella se escriben en disco ni en registros.
 */
import { createHash } from 'node:crypto';

interface Entrada { valor: string; caduca: number }
const MARGEN_MS = 60_000;
const tokens = new Map<string, Entrada>();
const enVuelo = new Map<string, Promise<Entrada>>();
const esperas = new Map<string, number>();
let generacion = 0;

export const huella = (c: { id: string; secreto: string; version: string }): string => createHash('sha256').update(JSON.stringify([c.version, c.id, c.secreto])).digest('hex');

export function olvidarTokens(): void {
  tokens.clear(); enVuelo.clear(); esperas.clear(); generacion += 1;
}
/** Descarta un token concreto (Amazon dice que ha caducado), sin tocar el que otro haya renovado entretanto. */
export function descartarToken(clave: string, valor: string): void {
  if (tokens.get(clave)?.valor === valor) tokens.delete(clave);
}

export async function tokenDe(clave: string, ahora: () => number, pedir: () => Promise<Entrada>): Promise<string> {
  const t = tokens.get(clave);
  if (t && t.caduca > ahora() + MARGEN_MS) return t.valor;
  let p = enVuelo.get(clave);
  if (!p) {
    const g = generacion;
    p = pedir().then((e) => { if (g === generacion) tokens.set(clave, e); return e; }).finally(() => { if (enVuelo.get(clave) === p) enVuelo.delete(clave); });
    enVuelo.set(clave, p);
  }
  return (await p).valor;
}

/** Límite (429) vigente: segundos que faltan, o 0. Mientras dure no se vuelve a llamar. */
export const esperaPendiente = (clave: string, ahora: number): number => Math.max(0, Math.ceil(((esperas.get(clave) ?? 0) - ahora) / 1000));
export const anotarEspera = (clave: string, hasta: number): void => { esperas.set(clave, hasta); };
