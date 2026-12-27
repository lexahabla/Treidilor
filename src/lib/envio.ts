/**
 * TREIDILOR — GASTOS DE ENVÍO: QUÉ SE PUEDE AFIRMAR (regla única; pura, vale en servidor y navegador)
 *
 * Los gastos y el plazo son datos distintos: que algo llegue en dos días no dice cuánto cuesta. Sólo es «gratis» si la fuente lo declara
 * (marca explícita, coste numérico 0 o texto sin condiciones). Lo que falta es `desconocido`: ni gratis ni con coste.
 *   gratis · condicionado («gratis desde 29 €») · coste · desconocido
 */
export type GastoEnvio = 'gratis' | 'condicionado' | 'coste' | 'desconocido';
export interface Gastos { gasto: GastoEnvio; importe: number | null; moneda: string | null; /** Texto de la fuente que pone la condición. */ condicion?: string }
export interface DatosEnvio {
  /** `true` lo afirma la fuente. `false` es el valor por defecto de muchos importadores: no prueba nada. */
  free?: unknown;
  /** Importe numérico ya leído de un campo de coste de la fuente; 0 = gratis declarado. */
  cost?: unknown;
  /** Campos cuyo contenido ES el coste («Gratis», «4.49 EUR»). */
  campos?: unknown[];
  /** Textos libres sobre el envío. */
  textos?: unknown[];
}

const GRATIS = /\bfree\s+(?:\w+\s+)?(?:shipping|delivery|postage)\b|\b(?:shipping|delivery)\s+(?:is\s+)?free\b|\b(?:env[ií]os?|entrega|portes)\b[^.·|;]{0,25}?\b(?:gratis|gratuit[oa]s?)\b|\b(?:gratis|gratuit[oa]s?)\b[^.·|;]{0,12}\b(?:env[ií]os?|entrega)\b|\bsin (?:gastos|costes?) de env[ií]o\b|\bllega gratis\b|livraison\s+gratuite|kostenloser\s+versand/i;
const SOLO_GRATIS = /^(?:env[ií]o\s+)?(?:gratis|gratuito|free|sin coste)$/i;
const NEGADO = /\b(?:no|sin|not)\b(?:\s+\S+){0,3}?\s+(?:gratis|gratuit[oa]s?|free)\b|\b(?:no|not)\s+(?:gratis|gratuit[oa]s?|free)\b/i;
const CONDICION = /\bon orders?\b|\b(?:over|above|minimum|min|if|when|until|only|selected|members?|prime|code|coupon)\b|\bfrom\s*[€$£]?\s*\d|\bpedidos?\b|\bcompras?\b|\bsuperior(?:es)?\b|\ba partir de\b|\bdesde\s*[€$£]?\s*\d|\bm[aá]s de\s*\d|\bm[ií]nim[oa]\b|\bsuscri|\bprimer\b|\bnuevos? (?:usuarios?|clientes?)\b|\bcup[oó]n|\bc[oó]digo\b|\bsoci[oa]s?\b|\bseleccionad|\bs[oó]lo\b|\bhasta\b|\bexcept|\bexcluy|\bsalvo\b|[€$£]\s*\d|\d\s*(?:€|\$|£|eur\b|usd\b)/i;
const SIN_CONDICION = /on all orders|en todos los pedidos|en todas las compras|sin (?:pedido |compra )?m[ií]nim[oa]|no minimum/gi;

const limpio = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const dice = (t: string): boolean => (GRATIS.test(t) || SOLO_GRATIS.test(t)) && !NEGADO.test(t.replace(SIN_CONDICION, ''));
const conCondicion = (t: string): boolean => dice(t) && CONDICION.test(t.replace(SIN_CONDICION, ''));

/** ¿El texto afirma, sin condiciones, que el envío es gratis? */
export const textoEnvioGratis = (texto: unknown): boolean => { const t = limpio(texto); return t !== '' && dice(t) && !conCondicion(t); };
/** ¿El texto habla de envío gratis, con o sin condiciones? */
export const mencionaEnvioGratis = (texto: unknown): boolean => GRATIS.test(limpio(texto));

/** Importe positivo de un campo de coste. «0.00» sin moneda es un relleno habitual de los feeds: no se interpreta. */
function importeDe(v: unknown): { importe: number; moneda: string | null } | null {
  const m = limpio(v).match(/^(?:env[ií]o:?\s*)?(€|\$|£)?\s*(\d{1,4}(?:[.,]\d{1,2})?)\s*(€|\$|£|[A-Z]{3})?\b/i);
  const n = m ? Number(m[2].replace(',', '.')) : NaN;
  if (!m || !(n > 0)) return null;
  const s = (m[3] ?? m[1] ?? '').toUpperCase();
  return { importe: Math.round(n * 100) / 100, moneda: ({ '€': 'EUR', $: 'USD', '£': 'GBP' } as Record<string, string>)[s] ?? (s || null) };
}

export function gastosDeEnvio(d: DatosEnvio): Gastos {
  const campos = (d.campos ?? []).map(limpio).filter(Boolean);
  const todos = [...campos, ...(d.textos ?? []).map(limpio).filter(Boolean)];
  const numero = typeof d.cost === 'number' && Number.isFinite(d.cost) && d.cost >= 0 ? d.cost : null;
  const leido = numero ? { importe: numero, moneda: null } : campos.map(importeDe).find(Boolean) ?? null;
  const condicion = todos.find(conCondicion);
  if (condicion) return leido ? { gasto: 'coste', ...leido, condicion } : { gasto: 'condicionado', importe: null, moneda: null, condicion };
  const gratis = d.free === true || numero === 0 || todos.some(textoEnvioGratis);
  if (gratis && leido) return { gasto: 'desconocido', importe: null, moneda: null }; // se contradicen
  if (gratis) return { gasto: 'gratis', importe: 0, moneda: null };
  return leido ? { gasto: 'coste', ...leido } : { gasto: 'desconocido', importe: null, moneda: null };
}

/** Gastos de una ficha guardada (campos planos y el coste que el adaptador deja en las especificaciones). */
export const gastosDeFicha = (p: { freeShipping?: unknown; shippingInfo?: unknown; specs?: unknown }): Gastos =>
  gastosDeEnvio({ free: p?.freeShipping, campos: [(p?.specs as Record<string, unknown> | undefined)?.['Coste de envío']], textos: [p?.shippingInfo] });

const URGENTE = /\burgente\b|\bexpr[eé]s+\b|\bexpress\b|\b24\s*h(?:oras?)?\b|\b(?:next|same)[- ]day\b|\bma[ñn]ana\b|\ben el d[ií]a\b/i;
/** ¿La fuente ofrece entrega urgente? `null` = no lo dice. Es una modalidad de entrega: no se deduce del plazo ni implica un precio. */
export const entregaUrgente = (...textos: unknown[]): boolean | null => (textos.some((t) => URGENTE.test(limpio(t))) ? true : null);
/** Plazo declarado, en días; `null` = desconocido. Un campo vacío no son 0 días. */
export const plazoEnDias = (v: unknown): number | null => { if (v === null || v === undefined || limpio(String(v)) === '') return null; const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : null; };
