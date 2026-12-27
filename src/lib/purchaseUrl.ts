import type { Product } from '../data/products';
import { amazonCartToProductUrl, appendAmazonTag } from '../utils/amazon';
import { getMergedCredentialValues } from './networks/credentials';
import { parseEbayItemId } from './offerIdentity';

const FALLBACK_ASSOCIATE_TAG = 'tradylor-21';
const AMAZON_HOST_RE = /(^|\.)amazon\.[a-z]{2,3}(\.[a-z]{2})?$/i;
const AMAZON_ASIN_RE = /\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?]|$)/i;

function associateTag(): string {
  const fromEnv = process.env.AMAZON_ASSOCIATE_TAG ?? import.meta.env?.AMAZON_ASSOCIATE_TAG;
  return typeof fromEnv === 'string' && fromEnv.trim() ? fromEnv.trim() : FALLBACK_ASSOCIATE_TAG;
}

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function extractAmazonAsin(url: URL): string | null {
  const fromQuery = url.searchParams.get('asin');
  if (fromQuery && /^[A-Z0-9]{10}$/i.test(fromQuery)) return fromQuery.toUpperCase();
  const match = AMAZON_ASIN_RE.exec(url.pathname);
  return match ? match[1].toUpperCase() : null;
}

/** Lo que Amazon usa para atribuir la venta en los enlaces oficiales (API y SiteStripe): se conserva si viene. */
const ATRIBUCION_AMAZON = ['linkCode', 'linkId', 'ascsubtag', 'camp', 'creative', 'creativeASIN'];

/** Ficha del producto de Amazon con el tag de afiliado (https://<dominio>/dp/<ASIN>?tag=…). */
function amazonProductUrl(affiliateUrl: string): string | null {
  const url = parseHttpUrl(affiliateUrl);
  if (!url || !AMAZON_HOST_RE.test(url.hostname)) return null;

  const asin = extractAmazonAsin(url);
  if (!asin) return null;

  const tag = url.searchParams.get('tag')?.trim() || url.searchParams.get('AssociateTag')?.trim() || associateTag();
  const product = new URL(`https://${url.hostname}/dp/${asin}`);
  product.searchParams.set('tag', tag);
  for (const k of ATRIBUCION_AMAZON) { const v = url.searchParams.get(k); if (v) product.searchParams.set(k, v); }
  return product.toString();
}

/**
 * Parámetros de eBay Partner Network (enlace de campaña) por dominio: rotación (mkrid) y sitio (siteid). Sin dominio conocido se usa solo la
 * campaña. Fuente: formato de enlace de EPN (mkcid=1 · mkrid · siteid · campid · toolid=10001 · mkevt=1).
 */
const EBAY_SITIOS: Record<string, { mkrid: string; siteid: string }> = {
  'ebay.es': { mkrid: '1185-53479-19255-0', siteid: '186' },
  'ebay.com': { mkrid: '711-53200-19255-0', siteid: '0' },
  'ebay.co.uk': { mkrid: '710-53481-19255-0', siteid: '3' },
  'ebay.de': { mkrid: '707-53477-19255-0', siteid: '77' },
  'ebay.fr': { mkrid: '709-53476-19255-0', siteid: '71' },
  'ebay.it': { mkrid: '724-53478-19255-0', siteid: '101' },
};
/** Dominios OFICIALES. Un parecido (ebay.otracosa.com, amazon.xyz…) no recibe campaña ni cuenta como afiliado. */
const DOMINIOS_EBAY = ['ebay.com', 'ebay.es', 'ebay.co.uk', 'ebay.de', 'ebay.fr', 'ebay.it', 'ebay.nl', 'ebay.be', 'ebay.at', 'ebay.ch', 'ebay.ie', 'ebay.pl', 'ebay.com.au', 'ebay.ca', 'ebay.com.hk', 'ebay.com.sg', 'ebay.com.my', 'ebay.ph'];
const DOMINIOS_AMAZON = ['amazon.es', 'amazon.com', 'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.co.uk', 'amazon.nl', 'amazon.se', 'amazon.pl', 'amazon.com.be', 'amazon.ie', 'amazon.com.tr', 'amazon.ca', 'amazon.com.mx', 'amazon.com.br', 'amazon.co.jp', 'amazon.in', 'amazon.com.au', 'amazon.ae', 'amazon.sa', 'amazon.sg', 'amazon.eg', 'amazon.co.za'];
const DOMINIOS_ALIEXPRESS = ['aliexpress.com', 'aliexpress.us', 'aliexpress.ru'];
const deDominio = (host: string, lista: string[]): boolean => { const h = host.toLowerCase().replace(/\.$/, ''); return lista.some((d) => h === d || h.endsWith(`.${d}`)); };

const campanaValida = (v: unknown): string => (typeof v === 'string' && /^\d{6,12}$/.test(v.trim()) ? v.trim() : '');
/** Campaña propia de eBay: la variable de entorno y, si no está, la guardada en el panel de Redes. */
export function ebayCampaignId(): string {
  const deEntorno = campanaValida(process.env.EBAY_CAMPAIGN_ID ?? import.meta.env?.EBAY_CAMPAIGN_ID);
  if (deEntorno) return deEntorno;
  try { return campanaValida(getMergedCredentialValues('ebay').campaignId); } catch { return ''; }
}
/**
 * Enlace de eBay con la campaña de afiliado (si hay campaña configurada y el enlace no la trae ya: una cuenta puede usar varias).
 * Fuera de los dominios oficiales de eBay no se toca. Una campaña distinta de la configurada no verifica la atribución (politica.ts).
 */
export function withEbayCampaign(value: string): string {
  const url = parseHttpUrl(value);
  if (!url || !deDominio(url.hostname, DOMINIOS_EBAY) || url.searchParams.has('campid')) return value;
  const campid = ebayCampaignId(); // sólo si es de eBay: consultarla lee la configuración de Redes
  if (!campid) return value;
  const sitio = EBAY_SITIOS[url.hostname.replace(/^www\./, '')];
  url.searchParams.set('mkcid', '1'); if (sitio) { url.searchParams.set('mkrid', sitio.mkrid); url.searchParams.set('siteid', sitio.siteid); }
  url.searchParams.set('campid', campid); url.searchParams.set('toolid', '10001'); url.searchParams.set('mkevt', '1');
  return url.toString();
}

/** ¿El enlace lleva seguimiento de afiliado reconocible? (Amazon tag, AliExpress s.click o aff_*, eBay campid, Awin). */
export function hasAffiliateTracking(value: string): boolean {
  const url = parseHttpUrl(value); if (!url) return false;
  const h = url.hostname.toLowerCase(); const q = url.searchParams;
  if (deDominio(h, DOMINIOS_AMAZON)) return q.has('tag') || q.has('AssociateTag');
  if (/(^|\.)s\.click\.aliexpress\.com$/.test(h)) return true;
  if (deDominio(h, DOMINIOS_ALIEXPRESS)) return ['aff_fcid', 'aff_trace_key', 'aff_platform', 'aff_short_key', 'sk'].some((k) => q.has(k));
  if (deDominio(h, DOMINIOS_EBAY)) return q.has('campid');
  if (/(^|\.)awin1?\.com$/.test(h)) return true;
  return false;
}

/** ¿Es un enlace de una tienda oficial de eBay? (un dominio parecido no cuenta). */
export function esEnlaceEbay(value: string): boolean {
  const url = parseHttpUrl(value);
  return Boolean(url && deDominio(url.hostname, DOMINIOS_EBAY));
}

/** ¿La venta de este enlace de SALIDA de eBay se atribuye a NUESTRA campaña y sólo a ella? Sin campaña configurada, nunca. */
export function campanaEbayPropia(salida: string): boolean {
  const propia = ebayCampaignId(); const url = parseHttpUrl(salida);
  if (!propia || !url || !deDominio(url.hostname, DOMINIOS_EBAY)) return false;
  const campids = url.searchParams.getAll('campid');
  return campids.length > 0 && campids.every((v) => v === propia);
}

export type FalloSalida = 'enlace_no_afiliado' | 'enlace_atribucion_incompleta' | 'enlace_no_corresponde';

/**
 * Lo que impide que una ficha genere comisión con el enlace por el que SALE el comprador (null = correcto).
 * eBay: se juzga la salida real (`buildPurchaseUrl`), porque la campaña se añade ahí y no se guarda en la ficha. Se exige nuestra campaña
 * y ninguna otra, los parámetros de EPN del mercado del enlace, y que el anuncio (y su variación, si la hay) sea el de la ficha.
 * Resto de redes: el enlace de afiliado guardado, igual que siempre.
 */
export function falloDeSalida(product: { affiliateUrl?: unknown; buyNowUrl?: unknown; sourceId?: unknown }): FalloSalida | null {
  const guardado = String(product.affiliateUrl ?? '').trim();
  const directa = typeof product.buyNowUrl === 'string' ? product.buyNowUrl.trim() : '';
  if (!esEnlaceEbay(guardado) && !esEnlaceEbay(directa)) return hasAffiliateTracking(guardado) ? null : 'enlace_no_afiliado';
  const salida = buildPurchaseUrl({ affiliateUrl: guardado, buyNowUrl: directa || undefined });
  if (!campanaEbayPropia(salida)) return 'enlace_no_afiliado';
  const url = new URL(salida); const q = url.searchParams;
  const sitio = EBAY_SITIOS[url.hostname.toLowerCase().replace(/^www\./, '')];
  const esperado: Array<[string, string | undefined]> = [['mkcid', '1'], ['mkevt', '1'], ['toolid', '10001'], ['mkrid', sitio?.mkrid], ['siteid', sitio?.siteid]];
  if (esperado.some(([k, v]) => !v || q.getAll(k).length !== 1 || q.get(k) !== v)) return 'enlace_atribucion_incompleta';
  const anuncio = /^\/itm\/(?:[^/]+\/)?(\d{9,15})\/?$/.exec(url.pathname)?.[1];
  const ficha = parseEbayItemId(String(product.sourceId ?? ''));
  if (!anuncio || anuncio !== ficha.itemId) return 'enlace_no_corresponde';
  if ((q.get('var') ?? '') !== (ficha.variationId ?? '')) return 'enlace_no_corresponde';
  return null;
}

export function buildPurchaseUrl(product: Pick<Product, 'affiliateUrl' | 'buyNowUrl'>): string {
  const affiliateUrl = (product.affiliateUrl ?? '').trim();
  const afiliado = affiliateUrl && parseHttpUrl(affiliateUrl) ? withEbayCampaign(amazonProductUrl(affiliateUrl) ?? affiliateUrl) : affiliateUrl;

  const override = product.buyNowUrl?.trim();
  if (override && parseHttpUrl(override)) {
    // Compra directa configurada en el admin: si es de Amazon y no trae el tag de afiliado, se añade (best effort). Un enlace de
    // CESTA de Amazon (fichas antiguas) se convierte en el de la ficha del producto. A eBay se le añade la campaña configurada.
    const directa = withEbayCampaign(appendAmazonTag(amazonCartToProductUrl(override)));
    // 27/11/2026: las 87 fichas de AliExpress tenían como compra directa la ficha normal del artículo (sin afiliado) y su enlace de afiliado
    // (s.click) quedaba sin usar: esas compras no podían generar comisión. Si la compra directa NO lleva seguimiento de afiliado y el
    // enlace de afiliado SÍ, se sale por el de afiliado (mismo producto).
    if (!hasAffiliateTracking(directa) && afiliado && hasAffiliateTracking(afiliado)) return afiliado;
    return directa;
  }

  if (!affiliateUrl) return '';
  return afiliado;
}
