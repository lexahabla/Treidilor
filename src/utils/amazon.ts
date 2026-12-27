/**
 * ==============================================================================
 * TREIDILOR — HELPERS DE AMAZON
 * ==============================================================================
 * Utilidades para construir enlaces de salida hacia Amazon España a partir de
 * un ASIN (cesta de compra con el tag de afiliado asociado).
 *
 * La tag se toma de la variable de entorno pública PUBLIC_AMAZON_ASSOCIATE_TAG
 * (declarada en Easy Panel / .env). Se mantienen dos fallbacks por seguridad:
 *   1. AMAZON_ASSOCIATE_TAG (tag de servidor, si existe).
 *   2. El tag legado del proyecto (tradylor-21).
 * ==============================================================================
 */

const FALLBACK_ASSOCIATE_TAG = 'tradylor-21';

/** Formato canónico de ASIN: 10 caracteres alfanuméricos en mayúsculas. */
const ASIN_RE = /^[A-Z0-9]{10}$/;

/** Devuelve la tag de afiliado de Amazon (env pública con fallbacks). */
export function getAmazonAssociateTag(): string {
  const fromPublic =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.PUBLIC_AMAZON_ASSOCIATE_TAG
      : undefined;
  const fromServer =
    typeof process !== 'undefined' && process.env
      ? process.env.AMAZON_ASSOCIATE_TAG
      : undefined;

  for (const candidate of [fromPublic, fromServer]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return FALLBACK_ASSOCIATE_TAG;
}

/**
 * Normaliza un ASIN recibido de cualquier origen:
 * quita espacios, guiones y convierte a mayúsculas.
 */
export function sanitizeAsin(asin: string): string {
  return String(asin ?? '')
    .trim()
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

/**
 * Devuelve true si el valor ya normalizado tiene forma de ASIN válido.
 */
export function isValidAsin(asin: string): boolean {
  return ASIN_RE.test(sanitizeAsin(asin));
}

/**
 * Enlace de salida de Amazon España para un ASIN: la PÁGINA DEL PRODUCTO con el tag de afiliado (/dp/ASIN?tag=…).
 *
 * Histórico: este helper construía la URL de la CESTA (/gp/aws/cart/add.html) y por eso conserva su nombre; el enlace de afiliado debe
 * llevar a la ficha del producto, así que ahora devuelve lo mismo que getAmazonProductUrl. Los enlaces de cesta ya guardados en
 * fichas existentes se convierten con amazonCartToProductUrl.
 *
 * @param asin  Código ASIN del producto (se sanitiza automáticamente).
 * @param tag   Tag de afiliado opcional; por defecto PUBLIC_AMAZON_ASSOCIATE_TAG.
 * @returns     URL de la ficha del producto. Cadena vacía si el ASIN no es válido.
 */
export function getAmazonAddToCartUrl(asin: string, tag?: string): string {
  return getAmazonProductUrl(asin, tag);
}

/**
 * Convierte un enlace de CESTA de Amazon (…/gp/aws/cart/add.html?ASIN.1=…&AssociateTag=…) en el de la FICHA del producto
 * (https://<mismo dominio>/dp/<ASIN>?tag=<mismo tag>). Cualquier otra URL (no Amazon, otra ruta, sin ASIN válido) se devuelve igual.
 */
export function amazonCartToProductUrl(url: string): string {
  try {
    const parsed = new URL(String(url ?? '').trim());
    if (!/(^|\.)amazon\.[a-z]{2,3}(\.[a-z]{2})?$/i.test(parsed.hostname)) return url;
    if (!/\/gp\/aws\/cart\/add\.html$/i.test(parsed.pathname)) return url;
    const asin = sanitizeAsin(parsed.searchParams.get('ASIN.1') ?? parsed.searchParams.get('ASIN') ?? '');
    if (!ASIN_RE.test(asin)) return url;
    const tag = (parsed.searchParams.get('AssociateTag') ?? parsed.searchParams.get('tag') ?? '').trim() || getAmazonAssociateTag();
    return `${parsed.protocol}//${parsed.hostname}/dp/${asin}?${new URLSearchParams({ tag }).toString()}`;
  } catch {
    return url;
  }
}

/**
 * Enlace de producto de Amazon con tag de afiliado (/dp/ASIN?tag=…).
 * Es la vía "clic → Comprar ahora → misma tramitación de pago Chewbacca"
 * que SÍ acredita comisión (las URLs /checkout/p no la acreditan).
 */
export function getAmazonProductUrl(asin: string, tag?: string): string {
  const clean = sanitizeAsin(asin);
  if (!ASIN_RE.test(clean)) return '';

  const associateTag =
    typeof tag === 'string' && tag.trim() ? tag.trim() : getAmazonAssociateTag();

  const params = new URLSearchParams({ tag: associateTag });
  return `https://www.amazon.es/dp/${clean}?${params.toString()}`;
}

/**
 * Añade el parámetro `tag` a una URL de Amazon que no lo lleve
 * (best effort: en rutas de producto/cesta acredita comisión; en rutas
 * /checkout/p Amazon lo ignora, pero no altera la navegación).
 */
export function appendAmazonTag(url: string, tag?: string): string {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)amazon\.[a-z]{2,3}(\.[a-z]{2})?$/i.test(parsed.hostname)) return url;
    if (parsed.searchParams.has('tag')) return parsed.toString();
    const associateTag =
      typeof tag === 'string' && tag.trim() ? tag.trim() : getAmazonAssociateTag();
    parsed.searchParams.set('tag', associateTag);
    return parsed.toString();
  } catch {
    return url;
  }
}

const AMAZON_ASIN_IN_PATH_RE = /\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?#]|$)/i;
const ASIN_QUERY_RE = /[?&]asin=([A-Z0-9]{10})(?:[&#]|$)/i;

/**
 * Extrae el ASIN de una URL de Amazon (…/dp/B0…, …/gp/product/B0…, ?asin=B0…)
 * o de cualquier otra URL que lo contenga en el path. Devuelve '' si no hay ASIN.
 */
export function extractAsinFromUrl(url: string): string {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  const path = (() => {
    try {
      return new URL(raw).pathname + new URL(raw).search;
    } catch {
      return raw;
    }
  })();
  const match = AMAZON_ASIN_IN_PATH_RE.exec(path) || ASIN_QUERY_RE.exec(path);
  return match ? match[1].toUpperCase() : '';
}

/**
 * ENTRADA ÚNICA DE AMAZON (B2, 12/12/2026): URL de producto de amazon.es o ASIN. Recuperada de 9a5ee6b;
 * la usa la búsqueda de Amazon del catálogo unificado.
 *
 * Reglas:
 *  · ASIN suelto: 10 letras o números (se ignoran espacios y guiones).
 *  · URL: sólo `amazon.es` / `www.amazon.es` (la etiqueta de afiliado es de amazon.es). Otros marketplaces se rechazan.
 *  · Enlaces cortos (amzn.to, amzn.eu, a.co…): se rechazan SIN resolverlos (no hay petición de red).
 *  · Rutas admitidas: /dp/, /gp/product/, /gp/aw/d/, /exec/obidos/asin/ y el parámetro ?asin=. Los demás parámetros (tag, ref,
 *    linkCode, language, psc…) se ignoran: no cambian la identidad del producto.
 *  · Nunca lanza: devuelve el motivo.
 */
export type EntradaAmazonCodigo =
  | 'vacia' | 'formato_no_valido' | 'url_malformada' | 'protocolo_no_admitido' | 'enlace_corto' | 'marketplace_no_admitido' | 'no_es_amazon' | 'sin_asin';
export type EntradaAmazon = { ok: true; asin: string; origen: 'asin' | 'url' } | { ok: false; codigo: EntradaAmazonCodigo; mensaje: string };

const HOST_AMAZON_ES = /^(www\.)?amazon\.es$/;
const HOST_ENLACE_CORTO = /^(amzn\.(to|eu|com|asia)|a\.co)$/;
const HOST_OTRO_MARKETPLACE = /^(www\.)?amazon\.(com|co\.uk|de|fr|it|nl|pt|se|pl|ie|be|ca|com\.mx|com\.br|com\.tr|com\.au|co\.jp|sg|in|sa|ae|eg|cn)$/;
const ASIN_EN_RUTA = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/asin)\/([A-Z0-9]{10})(?=[\/?#]|$)/i;

export function analizarEntradaAmazon(input: unknown): EntradaAmazon {
  const texto = String(input ?? '').trim();
  const no = (codigo: EntradaAmazonCodigo, mensaje: string): EntradaAmazon => ({ ok: false, codigo, mensaje });
  if (!texto) return no('vacia', 'Escribe un ASIN (10 caracteres) o pega la URL del producto de Amazon.');
  const compacto = texto.replace(/[\s-]+/g, '');
  if (/^[A-Za-z0-9]{10}$/.test(compacto)) return { ok: true, asin: compacto.toUpperCase(), origen: 'asin' };
  const conEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(texto) ? texto : /^(www\.)?[a-z0-9.-]+\.[a-z]{2,}\//i.test(texto) ? `https://${texto}` : '';
  if (!conEsquema) return no('formato_no_valido', 'Formato no válido: un ASIN tiene 10 letras o números (ej. B01EXDG2MO), o pega la URL completa del producto en amazon.es.');
  let url: URL;
  try { url = new URL(conEsquema); } catch { return no('url_malformada', 'La URL no es válida. Pega la URL completa del producto, por ejemplo https://www.amazon.es/dp/B01EXDG2MO.'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return no('protocolo_no_admitido', 'Sólo se admiten URL http o https.');
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (HOST_ENLACE_CORTO.test(host)) return no('enlace_corto', 'Los enlaces cortos (amzn.to, amzn.eu, a.co) no incluyen el ASIN y no se resuelven aquí. Ábrelo en el navegador y pega la URL completa de amazon.es, o escribe el ASIN.');
  if (!HOST_AMAZON_ES.test(host)) {
    if (HOST_OTRO_MARKETPLACE.test(host)) return no('marketplace_no_admitido', 'Sólo se admiten productos de amazon.es: la etiqueta de afiliado de Treidilor es de Amazon España.');
    return no('no_es_amazon', 'La URL no es de Amazon. Debe ser de amazon.es, por ejemplo https://www.amazon.es/dp/B01EXDG2MO.');
  }
  const enRuta = ASIN_EN_RUTA.exec(url.pathname);
  if (enRuta) return { ok: true, asin: enRuta[1].toUpperCase(), origen: 'url' };
  let enParametro = '';
  for (const [clave, valor] of url.searchParams) if (clave.toLowerCase() === 'asin' && /^[A-Za-z0-9]{10}$/.test(valor)) { enParametro = valor; break; }
  if (enParametro) return { ok: true, asin: enParametro.toUpperCase(), origen: 'url' };
  return no('sin_asin', 'No se encontró un ASIN en esa URL. Debe parecerse a …/dp/B01EXDG2MO.');
}

/** Lo escrito en el buscador: uno o varios ASIN o URL de producto (separados por espacios, comas o líneas) o, si no, palabras de búsqueda. */
export function leerEntradaAmazon(texto: string): { asins: string[] } | { palabras: string } {
  const trozos = texto.split(/[\s,;]+/).filter(Boolean);
  const leidos = trozos.map((t) => (/\d/.test(t) ? analizarEntradaAmazon(t) : null)); // «smartwatch» tiene 10 letras y no es un ASIN
  const asins = leidos.flatMap((r) => (r?.ok ? [r.asin] : []));
  if (trozos.length && asins.length === trozos.length) return { asins: [...new Set(asins)] };
  const url = trozos.find((t) => /^https?:\/\//i.test(t) && !(analizarEntradaAmazon(t).ok));
  if (url) { const r = analizarEntradaAmazon(url); if (!r.ok) throw new Error(r.mensaje); }
  if (/https?:\/\//i.test(texto)) throw new Error('Escribe sólo direcciones o ASIN, o sólo palabras de búsqueda: no se pueden mezclar.');
  return { palabras: texto.trim() };
}

/**
 * Extrae el ASIN de una URL de Amazon O valida un ASIN recibido directamente.
 * Devuelve el ASIN normalizado (10 caracteres alfanuméricos, mayúsculas) o
 * lanza un error descriptivo si no se puede obtener uno válido.
 *
 * @param input  URL completa de Amazon o un ASIN directo (10 chars).
 * @returns      ASIN normalizado y validado.
 */
export function extractOrValidateAsin(input: string): string {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) throw new Error('No se proporcionó una URL ni un ASIN de Amazon.');
  if (isValidAsin(trimmed)) return sanitizeAsin(trimmed);
  const extracted = extractAsinFromUrl(trimmed);
  if (extracted) return extracted;
  throw new Error(`No se pudo extraer un ASIN válido de: ${trimmed}`);
}

