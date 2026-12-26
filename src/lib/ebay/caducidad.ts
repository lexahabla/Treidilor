/**
 * TREIDILOR — eBay Refresh 01 · qué se publica de una ficha de eBay según la antigüedad de su última lectura (capa de LECTURA, no escribe).
 *
 *   hasta 6 h      todo lo leído del anuncio, con la fecha de la última comprobación
 *   de 6 a 24 h    sin precio, precio anterior, disponibilidad, envío, estado ni historial: «Ver precio en eBay»
 *   más de 24 h    la ficha deja de publicarse (título, fotos y características también proceden del anuncio)
 *
 * Una ficha que aún no se ha leído nunca se trata como la segunda fila, para que encender el sistema no vacíe el catálogo de golpe.
 * Además, siempre que la caducidad está activa se retiran datos que NO son del producto o que nadie ha comprobado: la valoración y las reseñas
 * (la importación guardó los votos del VENDEDOR), las insignias basadas en ellas, las ventas y los plazos antiguos, y los puntos del historial
 * anteriores a la vigilancia (los creaban las visitas repitiendo el precio guardado).
 * Con todo apagado, las fichas salen con la misma referencia: no cambia nada.
 */
import { CADUCA_ANUNCIO_MS, CADUCA_CONTENIDO_MS, caducidadActiva } from './config';
import { claveVigilancia, vigilanciaEnMemoria, type Item } from './estado';

type Any = Record<string, any>;
export const esEbay = (p: unknown): boolean => /^ebay(?:$|[^a-z])/i.test(String((p as Any)?.network ?? '')) || /^https?:\/\/(?:[a-z0-9-]+\.)*ebay\.[a-z.]{2,6}\//i.test(String((p as Any)?.affiliateUrl ?? ''));

export type Vigencia = 'vigente' | 'caducado' | 'vencido';
export function vigenciaDe(verificadoEn: string | null | undefined, ahora: number): Vigencia {
  const t = Date.parse(verificadoEn ?? '');
  if (!Number.isFinite(t)) return 'caducado';
  const edad = ahora - t;
  return edad <= CADUCA_ANUNCIO_MS ? 'vigente' : edad <= CADUCA_CONTENIDO_MS ? 'caducado' : 'vencido';
}

const INSIGNIA = /\d+\s*%|oferta|descuento|rebaj|valorad|vendid|estrella/i;
const DEL_ANUNCIO = /^(?:estado|ubicaci[oó]n|d[ií]as de env[ií]o|coste de env[ií]o|env[ií]o(?: desde)?|precio.*|disponibilidad|stock|vendedor|valoraci[oó]n|rese[nñ]as|descuento|ventas.*)$/i;
const sinClaves = (o: unknown): unknown => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o as Any).filter(([k]) => !DEL_ANUNCIO.test(k.trim()))) : o);

/** Vista pública de una ficha de eBay; null = no se publica. */
export function vistaEbay<T>(producto: T, item: Item | undefined, ahora: number): T | null {
  const p = producto as Any;
  const v = vigenciaDe(item?.ultimaConsultaOk, ahora);
  if (v === 'vencido') return null;
  const desde = item?.alta?.slice(0, 10);
  const out: Any = { ...p, rating: undefined, reviewsCount: undefined, sales30d: undefined, popularity: undefined, shippingDays: undefined };
  for (const k of ['badge', 'awardBadge']) if (INSIGNIA.test(String(out[k] ?? ''))) out[k] = undefined;
  if ('specs' in p) out.specs = sinClaves(p.specs);
  if (p.extra && typeof p.extra === 'object') { out.extra = sinClaves(p.extra) as Any; for (const k of ['Días de envío', 'observations', 'priceSignal', 'priceReading', 'refresh']) delete out.extra[k]; }
  if (p.conversionHooks) out.conversionHooks = { ...p.conversionHooks, rating: 0, totalReviewsCount: 0, satisfactionScore: undefined };
  if (v === 'vigente') {
    out.lastPriceSync = item!.ultimaConsultaOk;
    out.extra = { ...out.extra, Sincronizado: item!.ultimaConsultaOk }; // existencias y envío salen de esta misma lectura
    out.priceHistory = (p.priceHistory ?? []).filter((x: Any) => desde && String(x?.date) >= desde);
    return out as T;
  }
  Object.assign(out, { price: 0, priceHistory: [], precioOculto: true, precioOcultoTienda: 'eBay', originalPrice: undefined, inStock: undefined, freeShipping: undefined, shippingInfo: undefined, condition: undefined, lastPriceSync: undefined, conversion_score: undefined });
  if (p.pricing) out.pricing = { ...p.pricing, price: 0, currentPrice: 0, originalPrice: undefined, discountPercentage: undefined, priceLastChecked: undefined, stockStatus: undefined, freeShipping: undefined };
  return out as T;
}

let memoria: { origen: unknown; clave: string; hasta: number; salida: unknown[] } | null = null;
/** Aplica la vista a todo el catálogo público. Se guarda hasta que cambie el catálogo, el registro o alguna ficha cruce un plazo. */
export function conCaducidadEbay<T extends { id: string }>(productos: T[], ahora = Date.now()): T[] {
  if (!caducidadActiva()) return productos;
  const clave = claveVigilancia();
  if (memoria && memoria.origen === productos && memoria.clave === clave && ahora < memoria.hasta) return memoria.salida as T[];
  const { items } = vigilanciaEnMemoria();
  let hasta = Infinity;
  const salida = productos.flatMap((p) => {
    if (!esEbay(p)) return [p];
    const t = Date.parse(items[p.id]?.ultimaConsultaOk ?? '');
    for (const plazo of [CADUCA_ANUNCIO_MS, CADUCA_CONTENIDO_MS]) if (t + plazo >= ahora) hasta = Math.min(hasta, t + plazo + 1);
    const v = vistaEbay(p, items[p.id], ahora);
    return v ? [v] : [];
  });
  memoria = { origen: productos, clave, hasta, salida };
  return salida;
}

/** Para alertas y correos: fecha de la última comprobación si el dato sigue vigente; null si no se puede usar; undefined si no aplica. */
export function comprobacionEbay(p: unknown, ahora = Date.now()): string | null | undefined {
  if (!p || !esEbay(p) || !caducidadActiva()) return undefined;
  const en = vigilanciaEnMemoria().items[(p as Any).id]?.ultimaConsultaOk;
  return en && vigenciaDe(en, ahora) === 'vigente' ? en : null;
}
