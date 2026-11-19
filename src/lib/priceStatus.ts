/**
 * ==============================================================================
 * TREIDILOR — ESTADO DEL PRECIO DE UNA OFERTA (política pura, C2 del Agente 04)
 * ==============================================================================
 * Distingue, con los datos que el catálogo YA guarda (`extra.refresh`, `lastPriceSync`, `extra.Sincronizado`, `extra.priceReading`, `inStock`):
 *   · `actualizado_verificado`        precio válido, verificado contra la fuente dentro del plazo y sin fallo posterior, con disponibilidad confirmada.
 *   · `pendiente_actualizacion`       precio válido pero sin verificación dentro del plazo (o solo capturado/importado): toca volver a consultar.
 *   · `error_obtencion`               el último intento de consulta falló y es posterior a la última verificación: se CONSERVA el precio anterior como «pendiente».
 *   · `sin_disponibilidad_confirmada` precio verificado pero la fuente declara el producto agotado o no ha confirmado si hay stock.
 *   · `sin_precio`                    no hay precio válido (nunca se trata como 0 ni como «gratis»).
 * Es una vista de LECTURA: no escribe nada ni consulta a ninguna fuente. El servicio de refresco (`offerRefresh.ts`) sigue siendo el único que modifica precios y
 * ya no sobrescribe con lecturas vacías o erróneas (`isValidPrice`, fallo → solo metadatos); esta política hace explícito qué significa cada situación.
 * Plazo por defecto: 30 días, el mismo que las advertencias `captura_antigua`/`verificacion_antigua` del Agente 04 (`UMBRALES_CALIDAD`).
 * ==============================================================================
 */

import { captureDateOf, verifiedAtOf } from './commercialClaims';

export type PriceStatusState =
  | 'actualizado_verificado'
  | 'pendiente_actualizacion'
  | 'error_obtencion'
  | 'sin_disponibilidad_confirmada'
  | 'sin_precio';

export type AvailabilityState = 'confirmada' | 'agotado' | 'no_confirmada';

export interface PriceStatus {
  state: PriceStatusState;
  /** Dimensión de disponibilidad (independiente del precio). */
  availability: AvailabilityState;
  /** Motivo legible y estable (lo que se mostraría o registraría). */
  reason: string;
  /** Días desde la última verificación real (null si nunca). */
  verifiedAgeDays: number | null;
  /** Días desde la captura del precio (null si no consta). */
  captureAgeDays: number | null;
  /** ¿Hay que volver a consultar la fuente? */
  needsRefresh: boolean;
  /** Mensaje saneado del último error de consulta, si es el estado vigente. */
  lastError: string | null;
}

export const DEFAULT_MAX_AGE_DAYS = 30;

const DAY = 86_400_000;
type Any = Record<string, any>;

const ageDays = (iso: string | null, now: Date): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / DAY)) : null;
};

const validPrice = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function priceStatusOf(product: Any | null | undefined, now: Date = new Date(), opts: { maxAgeDays?: number } = {}): PriceStatus {
  const p = product ?? {};
  const maxAge = opts.maxAgeDays && opts.maxAgeDays > 0 ? opts.maxAgeDays : DEFAULT_MAX_AGE_DAYS;
  const verifiedAt = verifiedAtOf(p);
  const capturedAt = captureDateOf(p);
  const verifiedAgeDays = ageDays(verifiedAt, now);
  const captureAgeDays = ageDays(capturedAt, now);
  const meta = (p.extra?.refresh ?? {}) as Any;
  const lastAttempt = typeof meta.lastAttemptAt === 'string' ? Date.parse(meta.lastAttemptAt) : NaN;
  const lastVerified = verifiedAt ? Date.parse(verifiedAt) : NaN;
  // Fallo vigente: el último intento terminó en error y es posterior a la última verificación (o no hay verificación).
  const failing = meta.status === 'error' && (meta.failures ?? 0) > 0 && Number.isFinite(lastAttempt) && (!Number.isFinite(lastVerified) || lastAttempt > lastVerified);
  const lastError = failing && typeof meta.lastError === 'string' ? meta.lastError.slice(0, 300) : null;

  const verifiedFresh = verifiedAgeDays !== null && verifiedAgeDays <= maxAge;
  // Disponibilidad: solo se afirma lo que declara la fuente (`inStock`); sin dato nunca se supone que hay stock (misma regla que `stock.ts`).
  const availability: AvailabilityState = p.inStock === false ? 'agotado' : p.inStock === true && (verifiedFresh || (captureAgeDays !== null && captureAgeDays <= maxAge)) ? 'confirmada' : 'no_confirmada';

  const base = { availability, verifiedAgeDays, captureAgeDays, lastError };
  if (!validPrice(p.price)) return { ...base, state: 'sin_precio', reason: 'No hay un precio válido (ausente, cero o no numérico); no se publica ni se trata como gratis.', needsRefresh: true };
  if (failing) return { ...base, state: 'error_obtencion', reason: 'La última consulta de precio falló; se conserva el precio anterior como pendiente de actualización.', needsRefresh: true };
  if (!verifiedFresh) {
    const motivo = verifiedAt === null ? (capturedAt === null ? 'El precio no tiene verificación ni fecha de captura.' : 'El precio solo consta como capturado/importado, sin verificación contra la fuente.') : `La última verificación es de hace ${verifiedAgeDays} días (límite ${maxAge}).`;
    return { ...base, state: 'pendiente_actualizacion', reason: motivo, needsRefresh: true };
  }
  if (availability !== 'confirmada') {
    return { ...base, state: 'sin_disponibilidad_confirmada', reason: availability === 'agotado' ? 'Precio verificado, pero la fuente declara el producto agotado.' : 'Precio verificado, pero la fuente no ha confirmado si hay stock.', needsRefresh: availability === 'no_confirmada' };
  }
  return { ...base, state: 'actualizado_verificado', reason: `Precio verificado hace ${verifiedAgeDays} días con disponibilidad confirmada.`, needsRefresh: false };
}

/** Resumen por estado de una lista de productos (para informes y para medir antes de decidir un refresco). */
export function summarizePriceStatus(products: Any[], now: Date = new Date(), opts: { maxAgeDays?: number } = {}): Record<PriceStatusState, number> {
  const out: Record<PriceStatusState, number> = { actualizado_verificado: 0, pendiente_actualizacion: 0, error_obtencion: 0, sin_disponibilidad_confirmada: 0, sin_precio: 0 };
  for (const p of products) out[priceStatusOf(p, now, opts).state] += 1;
  return out;
}
