/**
 * ==============================================================================
 * TREIDILOR — ENDPOINT DE SALIDA / TRANSICIÓN DE COMPRA DELEGADA
 * ==============================================================================
 *
 * GET /api/redirect?id=<slug|id>&src=<origen>
 *
 * FUNCIONAMIENTO:
 *  1. Resuelve el producto por slug canónico o id legado.
 *  2. Registra el clic de salida (analítica interna + webhook opcional de n8n).
 *  3. Devuelve HTTP 302 hacia la URL de compra directa (buildPurchaseUrl):
 *     ficha del producto de Amazon con el tag de afiliado (/dp/<ASIN>?tag=…) cuando se detecta ASIN, buyNowUrl del
 *     producto si existe o, en su defecto, el affiliateUrl real.
 *
 * CRO / SEGURIDAD:
 *  ✓ El enlace de afiliado NUNCA se expone en el HTML ni en el JS del cliente:
 *    sólo viaja en la cabecera Location de la respuesta del servidor.
 *  ✓ 302 (temporal) permite rotar affiliateUrl sin problemas de caché.
 *  ✓ Cache-Control: no-store + X-Robots-Tag: noindex evitan que proxies o
 *    rastreadores archiven la URL de destino.
 *  ✓ El botón de la pantalla puente muestra la animación de conexión
 *    ("Conectando con el almacén oficial…") y luego navega a esta ruta.
 * ==============================================================================
 */
export const prerender = false;

import type { APIRoute } from 'astro';
import { findCatalogProductInterno, getCatalogProductsInterno, productKey } from '../../lib/catalog';
import { esAmazonRestringido, precioOculto } from '../../lib/amazonCumplimiento';
import { asinDe } from '../../lib/imagenesAmazon';
import { enlaceOficial } from '../../lib/networks/amazon/enlaces';
import { puertaAmazon, usaApi } from '../../lib/networks/amazon/puertas';
import { dudaDe } from '../../lib/comercio/ofertaEnDuda';
import { resolveOfferDestination } from '../../lib/offerRedirect';
import { trackEvent } from '../../lib/analytics';
import { buildPurchaseUrl } from '../../lib/purchaseUrl';
import { clientIpFrom } from '../../lib/analytics';
import { crearDeduplicador, esAgenteAutomatico, sesionAnonima } from '../../lib/analyticsFiltros';

/** Mismo clic repetido (doble pulsación o apertura duplicada) en 10 s: cuenta una vez. */
const clicRepetido = crearDeduplicador(10_000);

function redirectHeaders(location: string): Headers {
  return new Headers({
    Location: location,
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
}

/** Payload de telemetría hacia n8n (mismo contrato JSON que el catálogo). */
function buildClickPayload(
  product: NonNullable<ReturnType<typeof findCatalogProductInterno>>,
  source: string,
  purchaseUrl: string,
) {
  const base = { event: 'delegated_checkout_exit', id: product.id, slug: productKey(product), source: source || 'direct', clickedAt: new Date().toISOString() };
  // De Amazon sólo sale el clic: ni importe, ni textos, ni enlace de afiliado viajan a un servicio externo.
  if (precioOculto(product) || dudaDe(product)) return base;
  return {
    ...base,
    title: product.title,
    category: product.category,
    referencePrice: product.price,
    specs: product.specs ?? {},
    analystVerdict: product.verdict ?? '',
    pros: product.pros,
    cons: product.cons,
    fulfillmentProvider: product.fulfillmentProvider ?? product.merchant,
    affiliateDeepLink: product.affiliateUrl,
    purchaseUrl,
  };
}

async function forwardClickToWebhook(webhookUrl: string, payload: unknown): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (error) {
    console.warn('[Redirect] No se pudo notificar al webhook de n8n:', error);
  } finally {
    clearTimeout(timer);
  }
}

export const GET: APIRoute = async ({ url, request }) => {
  const key = url.searchParams.get('id') ?? url.searchParams.get('slug');
  const source = (url.searchParams.get('src') ?? '').slice(0, 60);
  const network = (url.searchParams.get('network') ?? '').trim().toLowerCase();

  const product = findCatalogProductInterno(key);

  // Producto desconocido o sin enlace de afiliado → retorno limpio al inicio.
  if (!product || !product.affiliateUrl) {
    return new Response(null, { status: 302, headers: redirectHeaders('/') });
  }

  // Comparativa multitienda: salida a OTRA red detectada automáticamente por
  // «Construir Catálogo» (extra.crossMerchant.affiliateUrls). Sin match válido,
  // se usa el comportamiento normal (comprar en la tienda principal).
  const crossMerchantUrls = (product as { extra?: { crossMerchant?: { affiliateUrls?: Record<string, string> } } })
    .extra?.crossMerchant?.affiliateUrls;
  const crossMerchantUrl = network && crossMerchantUrls ? crossMerchantUrls[network] : undefined;

  // Salida a UNA oferta concreta del comparador: sólo entre las ofertas de ESTA ficha; si no existe, vuelve a #ofertas (nunca a otro vendedor).
  const offerId = (url.searchParams.get('offer') ?? '').trim().slice(0, 40);
  let offerInfo: ReturnType<typeof resolveOfferDestination> = null;
  if (offerId) {
    offerInfo = resolveOfferDestination(product, offerId, getCatalogProductsInterno());
    if (!offerInfo) {
      return new Response(null, { status: 302, headers: redirectHeaders(`/producto/${encodeURIComponent(productKey(product))}#ofertas`) });
    }
  }

  // Amazon: el enlace oficial de la API, tal cual y vigente; si no lo hay, el propio de la ficha. Un rastreador no gasta llamadas.
  const asin = !offerInfo && !crossMerchantUrl && puertaAmazon('enlaces').abierta && esAmazonRestringido(product) && usaApi(product) && !esAgenteAutomatico(request?.headers?.get?.('user-agent')) ? asinDe(product) : undefined;
  const destination = offerInfo?.destination || crossMerchantUrl || (asin && await enlaceOficial(asin)) || buildPurchaseUrl(product) || product.affiliateUrl;

  // 1. Registro del clic de salida (cola en memoria, se persiste en segundo plano). Medición corregida (27/11/2026, lib/analyticsFiltros.ts):
  //    · rastreadores, vistas previas y comprobadores de enlaces no cuentan como clics (la redirección se hace igual);
  //    · la IP se pasa para respetar ANALYTICS_IGNORE_IPS (antes los clics del propio equipo contaban);
  //    · el clic lleva la sesión anónima del servidor (la misma que sus visitas): así la conversión es «sesiones con clic / sesiones»;
  //    · el mismo clic repetido en 10 s cuenta una vez.
  const ip = request ? clientIpFrom(request) : undefined;
  const userAgent = request?.headers?.get?.('user-agent'); const sessionId = sesionAnonima(ip, userAgent);
  const claveClic = `${sessionId ?? ip ?? '-'}|${product.id}|${offerInfo?.offer.offerId ?? network ?? ''}`;
  if (!esAgenteAutomatico(userAgent) && !clicRepetido(claveClic)) {
    trackEvent({
      type: 'outbound_click',
      productId: product.id,
      path: offerInfo ? `/${source || 'ofertas'}/offer:${offerInfo.offer.offerId}` : source ? `/${source}` : undefined,
      source: 'redirect',
      ...(sessionId ? { sessionId } : {}),
    }, { ip });
  }

  // 2. Telemetría opcional hacia n8n (fire-and-forget, no bloquea la salida).
  const webhookUrl = process.env.N8N_CLICK_WEBHOOK_URL ?? import.meta.env.N8N_CLICK_WEBHOOK_URL;
  if (typeof webhookUrl === 'string' && webhookUrl.startsWith('http')) {
    void forwardClickToWebhook(webhookUrl, buildClickPayload(product, source, destination));
  }

  // 3. Redirección 302 hacia la tienda de destino (compra directa).
  return new Response(null, { status: 302, headers: redirectHeaders(destination) });
};
