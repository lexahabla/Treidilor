/**
 * ==============================================================================
 * TREIDILOR — VISTA PÚBLICA DE LAS FICHAS DE AMAZON (26/12/2026) · capa de LECTURA
 * ==============================================================================
 * Funciones PURAS: no escriben, no consultan red ni disco y no mutan la ficha (devuelven una copia). `catalog.ts` las aplica una sola vez,
 * al leer el catálogo público, de modo que TODAS las salidas (tarjetas, ficha, comparadores, buscador, JSON-LD, metaetiquetas, API,
 * asistente, ordenaciones y filtros) reciben la misma vista. El archivo de datos no cambia y las demás redes salen con la misma referencia.
 *
 * De una ficha de Amazon se retira:
 *   · importe, precio anterior, porcentaje, historial, señales de bajada y fechas de verificación;
 *   · valoración, número de reseñas y la puntuación interna calculada con ellos (`conversion_score`);
 *   · disponibilidad, plazo y coste de envío;
 *   · insignias de oferta o de valoración;
 *   · en los textos, SÓLO las afirmaciones de precio, oferta o valoración. El resto del contenido editorial se conserva tal cual y nunca se
 *     añade texto. Los números técnicos («512 GB», «5 GHz», «2 años de garantía») no se tocan.
 * Se conservan título, imágenes, galería, características, enlaces de afiliado, categoría y contenido propio.
 * ==============================================================================
 */

import { AMAZON_DATOS_PUBLICABLES, esAmazonRestringido, esRedAmazon, esUrlAmazon, ilustracionDeCategoria } from './amazonCumplimiento';
import { imagenesAmazonOcultas, imagenPublicable } from './imagenesAmazon';
import { CLAIM_RULES } from './publicClaims';

type Any = Record<string, any>;

const PRECIO_EN_TEXTO = /\d[\d.,]*\s*(?:€|eur(?:os?)?\b)|\boferta|descuento|rebaj|precio\s+(?:de\s+referencia|original|anterior|recomendado)|ahorr\w*\s+(?:de\s+)?(?:dinero|\d)/i;

/** «4,4/5», «4,4 de 5 estrellas», «5,0 sobre 5», «valoración de 4.4», «14 reseñas», «basada en 14». */
const ESTADISTICA_RESENAS = new RegExp(
  [
    '\\b[0-5](?:[.,]\\d+)?\\s*\\/\\s*5\\b(?!\\s*(?:ghz|mhz|hz|gb|tb|mb|mm|cm|kg|mah|wh|v\\b|w\\b|a\\b|g\\b|m\\b|%))',
    '\\b\\d(?:[.,]\\d+)?\\s*(?:de|sobre)\\s*5\\s*estrellas?\\b',
    '\\b\\d(?:[.,]\\d+)?\\s*estrellas?\\b',
    '\\b(?:valoraci[oó]n|puntuaci[oó]n|calificaci[oó]n)\\s+(?:media\\s+)?(?:de\\s+)?\\d',
    '\\b\\d[\\d.,]*\\s*(?:rese[nñ]as|opiniones|valoraciones|reviews|ratings)\\b',
    'basad[ao]s?\\s+en\\s+\\d',
  ].join('|'),
  'i',
);

/** «buenas valoraciones de usuarios», «bien valorado por los clientes», «valoración alta»… */
const VALORACION_CUALITATIVA = new RegExp(
  [
    '\\b(?:buenas|excelentes|altas?|positivas?|favorables|mejores)\\s+(?:valoraciones|opiniones|rese[nñ]as|puntuaciones|calificaciones)\\b',
    '\\bvaloraci[oó]n(?:es)?\\s+(?:alta|media|positiva|excelente|(?:de|por)\\s+(?:los\\s+)?(?:usuarios|clientes|compradores))',
    '\\bvalorad[oa]s?\\s+por\\s+(?:los\\s+)?(?:usuarios|clientes|compradores)\\b',
    '\\b(?:rese[nñ]as|opiniones)\\s+(?:reales|positivas|favorables|de\\s+(?:los\\s+)?(?:usuarios|clientes|compradores))\\b',
    '\\bbastantes\\s+rese[nñ]as\\b',
  ].join('|'),
  'i',
);

/** Juicios que dependen del importe retirado («precio competitivo», «relación calidad-precio») y disponibilidad sin acreditar. */
const JUICIO_DE_PRECIO = /\bprecio\s+(?:muy\s+|más\s+)?(?:competitiv|atractiv|baj|ajustad|econ[oó]mic|reducid|imbatible|excelente|contenid)|\b(?:buen|gran|mejor|excelente)\s+precio\b|relaci[oó]n\s+(?:calidad|prestaciones)\s*[-–/ ]\s*precio|equilibrio\s+entre\s+(?:el\s+)?precio|\bdisponible\s+(?:en|para)\s+(?:la\s+)?compra|\bvendido\s+y\s+(?:gestionado|enviado)\s+por|\benv[ií]o\s+gestionado/i;
/** Coletilla que se puede quitar sin tocar el resto de la frase. */
const COLETILLA_DE_PRECIO = /,?\s+por\s+su\s+(?:buen\s+)?equilibrio\s+entre\s+(?:el\s+)?precio\s+y\s+(?:las?\s+)?\p{L}+(?=[.!?…]?$)/iu;

const CLAVE_RESENAS = /^(?:(?:valoracion(?:es)?|opiniones|resenas?|calificacion|puntuacion)(?: media)?(?: de (?:los )?(?:clientes|usuarios|compradores))?|(?:average )?(?:customer )?(?:reviews?|ratings?)|numero de (?:valoraciones|resenas|opiniones)|estrellas)$/;
const CLAVE_COMERCIAL = /^(?:precio(?: .*)?|price|disponibilidad|availability|stock|descuento|oferta|coste de envio|plazo de entrega)$/;
const INSIGNIA = /\d+\s*%|\boferta|descuento|rebaj|ahorr|chollo|precio|valorad|valoraci|estrella|opinion|rese[nñ]a|env[ií]o|stock|[0-5](?:[.,]\d)?\s*\/\s*5/i;

const plano = (t: unknown) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_\s]+/g, ' ').trim();

/** ¿Este fragmento afirma un precio, una oferta o una valoración? */
export function afirmaDatoDeAmazon(texto: unknown): boolean {
  const t = String(texto ?? '');
  return Boolean(t.trim()) && [PRECIO_EN_TEXTO, CLAIM_RULES.discount, CLAIM_RULES.reviews, ESTADISTICA_RESENAS, VALORACION_CUALITATIVA, JUICIO_DE_PRECIO].some((re) => re.test(t));
}

const frases = (t: string) => t.split(/(?<=[.!?])\s+(?=[\p{Lu}¿¡«"])/u).filter(Boolean);
const SEPARADOR = /(\s+con\s+|\s+y\s+|,\s+|;\s+)/;
const MIN_RESTO = 12;
const RESTO_DE_PRECIO = /^(?:un\s+)?(?:precio|equilibrio)\b/i;

/**
 * Quita de un elemento sólo las cláusulas afectadas; '' si no queda nada publicable. Conservador: si la afectada es la PRIMERA, lo demás
 * sólo se conserva cuando iba tras «con» («Precio de oferta de 389,99 € con Windows 11 incluido» → «Windows 11 incluido»). En una FRASE,
 * quitar un término de una enumeración la dejaría sin sentido: sólo se recorta lo introducido por «con» y, si no, se retira entera.
 */
export function recortarClausulas(texto: unknown, enFrase = false): string {
  const original = String(texto ?? '').trim().replace(COLETILLA_DE_PRECIO, '');
  if (!afirmaDatoDeAmazon(original)) return original;
  const trozos = original.split(SEPARADOR);
  let out = '';
  for (let i = 0; i < trozos.length; i += 2) {
    if (afirmaDatoDeAmazon(trozos[i])) {
      if (!/^\s+con\s+$/i.test(trozos[i === 0 ? 1 : i - 1] ?? '') && (i === 0 || enFrase)) return '';
      continue;
    }
    out += out ? trozos[i - 1] + trozos[i] : trozos[i];
  }
  out = out.trim();
  if (out.length < MIN_RESTO || afirmaDatoDeAmazon(out) || RESTO_DE_PRECIO.test(out)) return '';
  if (/[.!?…]$/.test(original) && !/[.!?…]$/.test(out)) out += original.slice(-1);
  return out.charAt(0).toUpperCase() + out.slice(1);
}

const sinFrases = (t: unknown): unknown => (typeof t === 'string' && afirmaDatoDeAmazon(t) ? frases(t).filter((s) => !afirmaDatoDeAmazon(s)).join(' ').trim() : t);
const conFrasesRecortadas = (t: unknown): unknown => (typeof t === 'string' && afirmaDatoDeAmazon(t) ? frases(t).map((s) => recortarClausulas(s, true)).filter(Boolean).join(' ').trim() : t);
const sinElementos = (l: unknown): unknown => (Array.isArray(l) ? l.map((x) => (typeof x === 'string' ? recortarClausulas(x) : x)).filter(Boolean) : l);
/** Texto con líneas (ficha técnica): se retiran las líneas afectadas y se conserva el formato del resto. */
const sinLineas = (t: unknown): unknown => (typeof t === 'string' && afirmaDatoDeAmazon(t) ? t.split('\n').filter((l) => !afirmaDatoDeAmazon(l)).join('\n') : t);

function sinCaracteristicas(specs: unknown): unknown {
  if (!specs || typeof specs !== 'object' || Array.isArray(specs)) return specs;
  return Object.fromEntries(Object.entries(specs as Any).filter(([k, v]) => {
    const clave = plano(k);
    return !CLAVE_RESENAS.test(clave) && !CLAVE_COMERCIAL.test(clave) && !(typeof v === 'string' && ESTADISTICA_RESENAS.test(v));
  }));
}

const CAMPOS_RETIRADOS = ['originalPrice', 'rating', 'reviewsCount', 'conversion_score', 'sales30d', 'popularity', 'inStock', 'lastPriceSync', 'shippingDays', 'shippingInfo', 'freeShipping'] as const;
const EXTRA_RETIRADO = ['observations', 'priceSignal', 'priceReading', 'refresh', 'scraperApiSource', 'crossMerchant', 'Ventas (30 días)'] as const;

function vistaDeAmazon(p: Any): Any {
  const out: Any = { ...p, price: 0, priceHistory: [], precioOculto: true };
  for (const k of CAMPOS_RETIRADOS) if (k in out) out[k] = undefined;
  for (const k of ['badge', 'awardBadge']) if (INSIGNIA.test(String(out[k] ?? ''))) out[k] = undefined;
  // La subcategoría manda: hay portátiles con el nombre de categoría antiguo «Fotografía y Vídeo».
  const tema = ilustracionDeCategoria(p.subcategory_id) === ilustracionDeCategoria() ? p.category : p.subcategory_id;
  if (!p.image) out.image = ilustracionDeCategoria(tema); // creada oculta desde la API: no guarda ninguna foto
  if (imagenesAmazonOcultas()) {
    if (p.image) out.image = imagenPublicable(p.image, tema);
    if (Array.isArray(p.gallery)) out.gallery = p.gallery.filter((u: unknown) => imagenPublicable(u) === u);
  }
  if ('description' in p) out.description = sinFrases(p.description);
  if ('verdict' in p) out.verdict = conFrasesRecortadas(p.verdict);
  if ('techSheet' in p) out.techSheet = sinLineas(p.techSheet);
  for (const k of ['pros', 'cons']) if (k in p) out[k] = sinElementos(p[k]);
  if ('specs' in p) out.specs = sinCaracteristicas(p.specs);
  if (p.extra && typeof p.extra === 'object') { out.extra = { ...p.extra }; for (const k of EXTRA_RETIRADO) delete out.extra[k]; }
  if (p.pricing) out.pricing = { ...p.pricing, price: 0, currentPrice: 0, originalPrice: undefined, discountPercentage: undefined, priceLastChecked: undefined, stockStatus: undefined, freeShipping: undefined };
  if (p.investigation) out.investigation = { ...p.investigation, pros: sinElementos(p.investigation.pros), cons: sinElementos(p.investigation.cons), hiddenDrawbacks: sinElementos(p.investigation.hiddenDrawbacks) };
  if (p.conversionHooks) out.conversionHooks = { ...p.conversionHooks, rating: 0, totalReviewsCount: 0, satisfactionScore: undefined };
  return out;
}

/** Ofertas de Amazon guardadas dentro de la ficha de OTRA red: no se publican (no tienen dato acreditado). Hoy no hay ninguna. */
function sinOfertasDeAmazon(p: Any): Any {
  const extra = p.extra as Any | undefined;
  if (!extra || typeof extra !== 'object') return p;
  const cambios: Any = {};
  if (Array.isArray(extra.offers)) {
    const libres = extra.offers.filter((o: Any) => !(esRedAmazon(o?.platform) || esUrlAmazon(o?.url) || esUrlAmazon(o?.affiliateUrl)));
    if (libres.length !== extra.offers.length) cambios.offers = libres;
  }
  const cross = extra.crossMerchant;
  if (cross && Array.isArray(cross.networks) && cross.networks.some(esRedAmazon)) {
    const filtrar = (m: unknown) => (m && typeof m === 'object' ? Object.fromEntries(Object.entries(m as Any).filter(([k]) => !esRedAmazon(k))) : m);
    cambios.crossMerchant = { ...cross, prices: filtrar(cross.prices), originalPrices: filtrar(cross.originalPrices) };
  }
  return Object.keys(cambios).length ? { ...p, extra: { ...extra, ...cambios } } : p;
}

/** Vista pública de una ficha cualquiera. Las que no tienen nada de Amazon se devuelven tal cual (misma referencia). */
export function vistaPublica<T>(product: T): T {
  if (AMAZON_DATOS_PUBLICABLES) return product;
  return (esAmazonRestringido(product) ? vistaDeAmazon(product as Any) : sinOfertasDeAmazon(product as Any)) as T;
}

/**
 * Alternativas «más económica», «mejor valorada» y «más vendida»: el panel las calculó con importes, valoraciones y ventas. Si interviene
 * una ficha de Amazon (la propia o la alternativa), el papel deja de estar acreditado: la alternativa se conserva como simplemente
 * vinculada (`alternative_product_ids`). Las fichas sin ninguna de Amazon por medio salen con la misma referencia.
 */
export function sinRolesDePrecio<T>(product: T, esOculta: (id: string) => boolean): T {
  const p = product as Any;
  const a = p.alternatives as Any | undefined;
  if (!a || typeof a !== 'object') return product;
  const lista = (varios: unknown, uno: unknown): string[] => (Array.isArray(varios) && varios.length ? varios : uno ? [uno] : []) as string[];
  const economicas = lista(a.cheaperOptionIds, a.cheaperOptionId);
  const similares = lista(a.similarOptionIds, a.similarOptionId);
  const todas = [...economicas, ...similares, ...(a.premiumOptionId ? [a.premiumOptionId as string] : [])];
  const fuera = p.precioOculto === true ? todas : todas.filter(esOculta);
  if (!fuera.length) return product;
  const queda = (ids: string[]) => ids.filter((id) => !fuera.includes(id));
  const e = queda(economicas); const s = queda(similares);
  return {
    ...p,
    alternatives: { ...a, cheaperOptionIds: e, cheaperOptionId: e[0], similarOptionIds: s, similarOptionId: s[0], premiumOptionId: fuera.includes(a.premiumOptionId) ? undefined : a.premiumOptionId },
    alternative_product_ids: [...new Set([...(p.alternative_product_ids ?? []), ...fuera])],
  } as T;
}
