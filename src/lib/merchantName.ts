/**
 * Nombre de comercio SEGURO. Causa demostrada de «[object Object]» en `merchant`: `String(valor)` aplicado a un objeto (p. ej. `{ name: 'Amazon' }`, el vendedor que entregan algunas fuentes)
 * produce el literal «[object Object]». Esta función acepta texto o un objeto con un nombre, descarta lo que no sea un nombre real y NUNCA inventa uno: sin nombre válido devuelve `fallback`.
 */
const NAME_KEYS = ['name', 'title', 'storeName', 'shopName', 'sellerName', 'merchantName', 'label'] as const;
const MALFORMED = /^\[?\s*object\b[^\]]*\]?$|^(undefined|null|nan)$/i;

export function isMalformedMerchant(value: unknown): boolean {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' || MALFORMED.test(text);
}

/** Texto del comercio, o `fallback` si el valor no contiene un nombre utilizable. */
export function merchantName(value: unknown, fallback = ''): string {
  let candidate: unknown = value;
  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
    candidate = NAME_KEYS.map((k) => (candidate as Record<string, unknown>)[k]).find((v) => typeof v === 'string' && v.trim() !== '');
  }
  const text = typeof candidate === 'string' ? candidate.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  return text && !MALFORMED.test(text) ? text : fallback;
}
