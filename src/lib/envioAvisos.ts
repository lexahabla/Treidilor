/**
 * TREIDILOR — ENVÍO DE AVISOS: qué se puede repetir sin riesgo de mandar dos veces lo mismo.
 *
 *   temporal     consta que NO se entregó y puede salir más tarde (sin conexión, 4xx, clave mal configurada) → se reintenta
 *   permanente   el servidor de correo rechaza la dirección o el mensaje (5xx) → no se repite
 *   incierto     la conexión se cortó y no se sabe si llegó → NO se repite: es preferible perder un aviso que duplicarlo
 *
 * El respaldo por webhook sólo se usa si el correo falló de forma temporal. Cada aviso lleva una clave estable (Message-ID del correo y
 * `idempotencyKey` del webhook) para que el destino pueda descartar una repetición. Los detalles guardados no incluyen direcciones ni claves.
 */
import { createHash } from 'node:crypto';
import { enviarCorreo, type GenericMailPayload } from './mailer';

export type FalloEnvio = 'temporal' | 'permanente' | 'incierto';
export interface ResultadoEnvio { ok: boolean; tipo?: FalloEnvio; detalle?: string }

export const MAX_INTENTOS_ENVIO = 5;
/** 10 min, 30 min, 90 min, 4 h 30 min y, como mucho, 6 horas. */
export const esperaReintentoMs = (intentos: number): number => Math.min(10 * 3 ** Math.max(0, intentos - 1), 360) * 60_000;
export const claveDeAviso = (...partes: Array<string | number>): string => createHash('sha256').update(partes.join('|')).digest('hex').slice(0, 32);

const SIN_CONECTAR = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

export async function enviarPorWebhook(url: string, cuerpo: Record<string, unknown>, esperaMs = 4_000): Promise<ResultadoEnvio> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(esperaMs) });
    if (r.ok) return { ok: true };
    // 429 y 503: no lo ha procesado. Otros 5xx pueden llegar después de haber enviado.
    return { ok: false, tipo: r.status === 429 || r.status === 503 ? 'temporal' : r.status >= 500 || r.status === 408 ? 'incierto' : 'permanente', detalle: `webhook HTTP ${r.status}` };
  } catch (e) {
    const codigo = String((e as { cause?: { code?: string } })?.cause?.code ?? '');
    return { ok: false, tipo: SIN_CONECTAR.has(codigo) ? 'temporal' : 'incierto', detalle: `webhook ${codigo || (e as Error).name}` };
  }
}

/** Correo y, sólo si consta que no salió, webhook de respaldo. */
export async function enviarAviso(correo: GenericMailPayload & { clave: string }, webhook?: { url: string; cuerpo: Record<string, unknown> }): Promise<ResultadoEnvio> {
  const r = await enviarCorreo(correo);
  if (r.ok || r.tipo !== 'temporal' || !webhook?.url) return r;
  const w = await enviarPorWebhook(webhook.url, { ...webhook.cuerpo, idempotencyKey: correo.clave });
  return w.ok || w.tipo === 'incierto' ? w : { ok: false, tipo: 'temporal', detalle: `${r.detalle ?? 'correo'}; ${w.detalle}` };
}
