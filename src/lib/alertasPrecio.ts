/**
 * ==============================================================================
 * TREIDILOR — QUÉ ALERTAS SE PUEDEN CREAR Y EJECUTAR (Amazon Compliance 02, 26/12/2026)
 * ==============================================================================
 * Requisitos del Programa de Afiliados de Amazon.es, §2(y): el Sitio no debe tener seguimiento de precios ni alertas de precio.
 *
 * 1. FICHAS DE AMAZON: nunca. No se crean ni reactivan alertas (de precio o de stock) y las que ya existen no se ejecutan: no se lee el
 *    precio, no se anota la comprobación, no hay aviso interno ni correo. No se borran: quien las creó puede verlas, pausarlas o eliminarlas.
 * 2. INTERRUPTOR GLOBAL `PRICE_ALERTS_ENABLED` (por defecto, activas): con `false` se detienen las alertas de PRECIO de todas las tiendas
 *    sin tocar lo guardado; al retirarlo vuelven a funcionar igual. Los avisos de vuelta a stock de otras tiendas no dependen de él.
 *
 * El veredicto se toma con la ficha del catálogo o, si ya no existe, con lo que se guardó de ella.
 * ==============================================================================
 */

import { esAmazonRestringido, esGuardadoDeAmazon } from './amazonCumplimiento';

export interface BloqueoAlerta {
  code: 'alertas_no_disponibles_amazon' | 'alertas_pausadas';
  message: string;
}

export const BLOQUEO_AMAZON: BloqueoAlerta = {
  code: 'alertas_no_disponibles_amazon',
  message: 'Las alertas no están disponibles para productos de Amazon.',
};
export const BLOQUEO_PAUSA: BloqueoAlerta = {
  code: 'alertas_pausadas',
  message: 'Las alertas de precio están pausadas. Las que ya tenías se conservan.',
};

export function alertasPrecioActivas(): boolean {
  return !/^(?:false|0|no|off)$/i.test(String(process.env.PRICE_ALERTS_ENABLED ?? '').trim());
}

export function esAlertaDeAmazon(ficha: unknown, guardado?: unknown): boolean {
  return esAmazonRestringido(ficha) || esGuardadoDeAmazon(guardado);
}

/** Motivo por el que no se puede crear, reactivar ni ejecutar una alerta de PRECIO; null si se puede. */
export function bloqueoDeAlertaDePrecio(ficha: unknown, guardado?: unknown): BloqueoAlerta | null {
  if (esAlertaDeAmazon(ficha, guardado)) return BLOQUEO_AMAZON;
  return alertasPrecioActivas() ? null : BLOQUEO_PAUSA;
}
