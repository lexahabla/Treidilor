/**
 * TREIDILOR — QUÉ SE PUBLICA CUANDO LA OFERTA YA NO ESTÁ DEMOSTRADA (capa de LECTURA, no escribe) · CATALOGO-UNIFICADO-05
 *
 * La ficha (título, fotos, análisis) sigue siendo válida; lo que deja de publicarse es lo que ya nadie respalda: precio, precio anterior,
 * disponibilidad, envío e historial. En su lugar, «Ver precio en <tienda>». Dos motivos:
 *   · la reverificación puso la marca `ofertaEnDuda` (ausencia, otra variante, precio contradictorio…);
 *   · el precio de AliExpress o Awin lleva más de `DIAS_PRECIO_VIGENTE` sin comprobarse, aunque el ciclo diario esté parado.
 * Amazon y eBay tienen su propia regla (`amazonVistaPublica.ts`, `ebay/caducidad.ts`).
 */
import { DIAS_PRECIO_VIGENTE } from '../comercial/elegibilidad';
import { verifiedAtOf } from '../commercialClaims';
import type { OfertaEnDuda } from './incidencias';

type Any = Record<string, any>;
const TIENDAS: Record<string, string> = { aliexpress: 'AliExpress', awin: 'la tienda' };
const enDominio = (url: unknown, re: RegExp): boolean => { try { return re.test(new URL(String(url ?? '')).hostname); } catch { return false; } };

/** Red cuya oferta comprueba la reverificación diaria; null = no le aplica esta regla. */
export function redReverificada(p: unknown): 'aliexpress' | 'awin' | null {
  const x = (p ?? {}) as Any; const red = String(x.network ?? '').trim().toLowerCase();
  if (red === 'aliexpress' || (!red && enDominio(x.affiliateUrl, /(^|\.)aliexpress\.com$/i))) return 'aliexpress';
  return red === 'awin' || (!red && enDominio(x.affiliateUrl, /(^|\.)awin1?\.com$/i)) ? 'awin' : null;
}

/** Motivo por el que la oferta guardada no puede publicarse; null = se puede. `p` es la ficha GUARDADA. */
export function dudaDe(p: unknown, ahora = Date.now()): OfertaEnDuda | null {
  const x = (p ?? {}) as Any;
  if (x.ofertaEnDuda?.motivo) return x.ofertaEnDuda as OfertaEnDuda;
  if (!redReverificada(x)) return null;
  const en = verifiedAtOf(x); // nunca comprobada: se sigue diciendo «Precio sin verificar con la tienda», como hasta ahora
  return en && ahora - Date.parse(en) > DIAS_PRECIO_VIGENTE * 86_400_000 ? { motivo: 'precio_caducado', desde: new Date(Date.parse(en) + DIAS_PRECIO_VIGENTE * 86_400_000).toISOString() } : null;
}

const INSIGNIA_DE_PRECIO = /\d+\s*%|oferta|descuento|rebaj/i;
/** Frases del texto que afirman algo de la oferta (importe, descuento, «comprobado el…»). «Confirma precio y envío antes de comprar» no lo hace. */
const FRASE_DE_OFERTA = /€|\bEUR\b|descuento|rebaj|(?<!-)\bprecio (?:de oferta|de referencia|con |reducid|competitiv|econ[oó]mic|ajustad|(?:muy )?bajo|muy)|\b(?:bajo|buen) precio|el precio corresponde|(?:precio|existencias|opci[oó]n(?:es)?)\b.{0,80}\b(?:comprobad|consultad)[oa]s?\b/i;
const sinFrases = (v: unknown, corte: RegExp, union: string): string => String(v).split(corte).filter((f) => !FRASE_DE_OFERTA.test(f)).join(union).trim();

/** La misma ficha sin nada que dependa de la oferta. La usan esta regla y la caducidad de eBay. */
export function sinDatosDeOferta<T>(producto: T, tienda: string): T {
  const p = producto as Any;
  const out: Any = { ...p, price: 0, priceHistory: [], precioOculto: true, precioOcultoTienda: tienda, originalPrice: undefined, inStock: undefined, freeShipping: undefined, shippingInfo: undefined, condition: undefined, lastPriceSync: undefined, conversion_score: undefined, ofertaEnDuda: undefined };
  for (const k of ['description', 'verdict']) if (typeof p[k] === 'string') out[k] = sinFrases(p[k], /(?<=[.!?])\s+/, ' ');
  if (typeof p.techSheet === 'string') out.techSheet = sinFrases(p.techSheet, /\s+·\s+/, ' · ');
  for (const k of ['pros', 'cons']) if (Array.isArray(p[k])) out[k] = p[k].filter((f: unknown) => !FRASE_DE_OFERTA.test(String(f)));
  for (const k of ['badge', 'awardBadge']) if (INSIGNIA_DE_PRECIO.test(String(out[k] ?? ''))) out[k] = undefined;
  if (p.pricing) out.pricing = { ...p.pricing, price: 0, currentPrice: 0, originalPrice: undefined, discountPercentage: undefined, priceLastChecked: undefined, stockStatus: undefined, freeShipping: undefined };
  return out as T;
}

export const vistaEnDuda = <T,>(p: T): T => {
  const x = sinDatosDeOferta(p, TIENDAS[redReverificada(p) ?? ''] ?? 'la tienda') as Any;
  if (x.extra && typeof x.extra === 'object') { x.extra = { ...x.extra }; for (const k of ['observations', 'priceSignal', 'priceReading', 'refresh', 'comprobacionPrecio', 'Días de envío']) delete x.extra[k]; }
  return x as T;
};
