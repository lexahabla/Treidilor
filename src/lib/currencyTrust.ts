/**
 * CONFIANZA EN LA MONEDA. Causa demostrada: el contrato `automation-catalog/1` fija `currency: 'EUR'` en todas las fichas y varios cálculos asumen «EUR» cuando falta la moneda (`?? 'EUR'`), de modo que una
 * moneda SUPUESTA se trataba igual que una confirmada por la fuente. Sin cambiar el contrato v1 (congelado), este módulo distingue la base de la moneda y sirve a los consumidores nuevos (v2 aditivo, descuentos
 * verificados, historial verificado):
 *   · `fuente`   — la lectura de la tienda/API trajo la moneda explícita (dato confirmado).
 *   · `ficha`    — la ficha tiene `currency` guardada (declarada por el alta o la importación), sin lectura que la confirme.
 *   · `supuesta` — no hay moneda en la lectura ni en la ficha: se asumió «EUR» por defecto. NUNCA cuenta como verificada.
 * Las observaciones antiguas (sin `currencyBasis`) conservan su comportamiento: se tratan como `legada` (ni confirmadas ni descartadas) para no reescribir historiales.
 */
type Any = Record<string, any>;
export type CurrencyBasis = 'fuente' | 'ficha' | 'supuesta';

const ISO = /^[A-Za-z]{3}$/;
const iso = (v: unknown): string => (typeof v === 'string' && ISO.test(v.trim()) ? v.trim().toUpperCase() : '');

/** Base de la moneda de una lectura nueva: la que trae la fuente manda, luego la ficha; sin ninguna es supuesta. */
export function currencyBasisOf(readingCurrency: unknown, productCurrency: unknown): CurrencyBasis {
  if (iso(readingCurrency)) return 'fuente';
  if (iso(productCurrency)) return 'ficha';
  return 'supuesta';
}

export interface CurrencyInfo {
  /** Moneda guardada en la ficha, o null si no hay (el contrato v1 muestra «EUR» igualmente). */
  value: string | null;
  /** ¿La ficha trae moneda guardada? */
  declared: boolean;
  /** Moneda CONFIRMADA por la última lectura de la fuente (la moneda explícita de la lectura coincide con la de la ficha o la ficha no la tiene). */
  verified: boolean;
  basis: CurrencyBasis | 'legada' | 'sin_lectura';
  /** `true` cuando el «EUR» que muestra el contrato v1 es una suposición, no un dato. */
  assumedInV1: boolean;
}

export function currencyInfoOf(product: Any): CurrencyInfo {
  const stored = iso(product?.currency);
  const obs: Any[] = Array.isArray(product?.extra?.observations) ? product.extra.observations : [];
  const last = obs[obs.length - 1];
  const basis: CurrencyInfo['basis'] = !last ? 'sin_lectura' : (last.context?.currencyBasis as CurrencyBasis | undefined) ?? 'legada';
  const readingCurrency = iso(last?.context?.currency);
  const verified = basis === 'fuente' && Boolean(readingCurrency) && (!stored || stored === readingCurrency);
  return { value: stored || null, declared: Boolean(stored), verified, basis, assumedInV1: !stored };
}
