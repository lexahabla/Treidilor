/**
 * ==============================================================================
 * TREIDILOR - CONECTOR eBAY PARTNER NETWORK
 * ==============================================================================
 * Documentación oficial: https://developer.ebay.com/api-docs/buy/browse/resources/item_summary/methods/search
 *
 * Flujo OAuth client-credentials implementado en validate(): intercambia
 * Client ID/Secret por un token de aplicación.
 * Búsqueda Browse API (/item_summary/search) por MERCADO (país del comprador):
 *   - `X-EBAY-C-MARKETPLACE-ID` con el id oficial (`EBAY_ES`, `EBAY_DE`…). El
 *     valor histórico `EBAY-ES` (con guion) NO es un id válido de la Browse API
 *     y eBay cae al marketplace por defecto (EBAY_US): probable causa de los
 *     resultados foráneos (eBay.de) que aparecían en la caché.
 *     https://developer.ebay.com/api-docs/buy/ref-marketplace-supported.html
 *   - filtro `deliveryCountry:<país>`: sólo anuncios que envían al comprador;
 *     `itemLocationCountry:<país>` opcional (params.paisOrigen).
 *     https://developer.ebay.com/api-docs/buy/ref-buy-browse-filters.html
 *   - `X-EBAY-C-ENDUSERCTX`: contextualLocation codificado + affiliateCampaignId
 *     (eBay devuelve entonces `itemAffiliateWebUrl` con el tracking EPN).
 * Cada producto conserva mercado, marketplace de origen, país del artículo,
 * moneda y vendedor. Sin mercado → ES (comportamiento por defecto).
 * Usa EbayProductAdapter para normalizar la respuesta al contrato canónico
 * (CanonicalAffiliateProduct → UnifiedProduct vía canonicalToUnified).
 * ==============================================================================
 */

import { ConnectorError, canonicalToUnified, fetchWithTimeout, sampleProducts, type NetworkConnector } from './base';
import { getMergedCredentialValues, setNetworkStatus } from '../credentials';

/** Panel de Redes y, para lo que falte, variables de entorno. Sin ningún dato = null (no configurada). */
function credencialesEbay(networkId: string): Record<string, string> | null {
  const v = getMergedCredentialValues(networkId);
  return Object.keys(v).length ? v : null;
}
import { MERCADO_POR_DEFECTO, mercadoEbay, normalizarMercado, type MercadoEbay } from '../mercados';
import { registrarEstado } from '../estado';
import type { CanonicalAffiliateProduct, UnifiedProduct, UnifiedSearchParams } from '../types';
import { EbayProductAdapter, type EbayItemSummary, type EbaySearchResponse } from './adapters/ebayProductAdapter';

const EBAY_OAUTH_URL = 'https://api.ebay.com/identity/v1/oauth2/token';
const EBAY_BROWSE_SEARCH_URL = 'https://api.ebay.com/buy/browse/v1/item_summary/search';

/**
 * Cabeceras oficiales de la Browse API para un mercado. Exportada para pruebas.
 * `X-EBAY-C-ENDUSERCTX` admite varios pares separados por coma; el valor de
 * contextualLocation va codificado (`country%3DES`), como en la documentación.
 */
export function cabecerasEbay(token: string, mercado: MercadoEbay, campaignId?: string): Record<string, string> {
  const contexto = [`contextualLocation=${encodeURIComponent(`country=${mercado.pais}`)}`];
  if (campaignId) contexto.push(`affiliateCampaignId=${campaignId}`);
  return {
    Authorization: `Bearer ${token}`,
    'Content-Language': mercado.idioma,
    'Accept-Language': mercado.idioma,
    'X-EBAY-C-MARKETPLACE-ID': mercado.marketplaceId,
    'X-EBAY-C-ENDUSERCTX': contexto.join(','),
  };
}

/**
 * Coste del envío a la península en euros; null = eBay no lo indica. Un anuncio puede declarar sólo «Envío estándar a las islas Canarias» y
 * «a Ceuta/Melilla» (visto en una respuesta real, 27/12/2026): sus importes no valen para la península, ni el primero ni el más barato.
 */
const FUERA_DE_LA_PENINSULA = /canarias|ceuta|melilla|baleares|canary|balearic|internacional|international/i;
export function costeEnvioPeninsular(opciones: unknown): number | null {
  const costes = (Array.isArray(opciones) ? opciones : []).flatMap((o: { shippingServiceCode?: unknown; shippingCost?: { value?: unknown; currency?: unknown } }) => {
    const v = String(o?.shippingCost?.value ?? '').trim(), n = Number(v);
    return v && Number.isFinite(n) && n >= 0 && (o.shippingCost?.currency ?? 'EUR') === 'EUR' && !FUERA_DE_LA_PENINSULA.test(String(o.shippingServiceCode ?? '')) ? [n] : [];
  });
  return costes.length ? Math.min(...costes) : null;
}

/** Filtros Browse API del mercado (deliveryCountry siempre; itemLocationCountry y FIXED_PRICE opcionales). */
export function filtrosEbay(params: UnifiedSearchParams, mercado: MercadoEbay): string {
  const filtros = [`deliveryCountry:${mercado.pais}`];
  if (params.paisOrigen) filtros.push(`itemLocationCountry:${normalizarMercado(params.paisOrigen)}`);
  if (params.inStockOnly) filtros.push('buyingOptions:{FIXED_PRICE}');
  // Sólo el descubrimiento, y sólo si la política enciende los filtros del proveedor.
  if (params.uso === 'descubrimiento' && params.minPrice && params.minPrice > 0) filtros.push(`price:[${params.minPrice}..]`, `priceCurrency:${mercado.moneda}`);
  return filtros.join(',');
}

export class EbayConnector implements NetworkConnector {
  readonly networkId = 'ebay';

  async validate(): Promise<{ ok: boolean; message: string }> {
    const creds = credencialesEbay(this.networkId);
    if (!creds?.clientId || !creds?.clientSecret || !creds?.campaignId) {
      const message = 'Faltan credenciales obligatorias (Client ID, Client Secret o Campaign ID).';
      setNetworkStatus(this.networkId, 'error', message);
      return { ok: false, message };
    }

    try {
      const basicAuth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
      const response = await fetchWithTimeout(
        EBAY_OAUTH_URL,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
        },
        8000,
      );
      if (response.ok) {
        const message = 'OAuth de eBay verificado: token de aplicación obtenido correctamente.';
        setNetworkStatus(this.networkId, 'connected', message);
        return { ok: true, message };
      }
      const message = `eBay rechazó las credenciales (HTTP ${response.status}). Revisa Client ID y Secret.`;
      setNetworkStatus(this.networkId, 'error', message);
      return { ok: false, message };
    } catch {
      const message = 'No se pudo contactar con api.ebay.com. Revisa la red del servidor.';
      setNetworkStatus(this.networkId, 'error', message);
      return { ok: false, message };
    }
  }

  private async getAccessToken(): Promise<string> {
    const creds = credencialesEbay(this.networkId);
    if (!creds?.clientId || !creds?.clientSecret) {
      throw new ConnectorError(this.networkId, 'Faltan credenciales de eBay (Client ID o Client Secret).');
    }
    const basicAuth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
    const response = await fetchWithTimeout(
      EBAY_OAUTH_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
      },
      10000,
    );
    if (!response.ok) {
      throw new ConnectorError(this.networkId, `eBay OAuth falló (HTTP ${response.status}).`);
    }
    const data = (await response.json()) as { access_token?: string };
    if (!data.access_token) {
      throw new ConnectorError(this.networkId, 'eBay no devolvió access_token.');
    }
    return data.access_token;
  }

  /**
   * Precio y disponibilidad actuales de UN artículo (Browse API `getItem` / `get_item_by_legacy_id`). Lo usa el servicio de actualización de
   * ofertas (opt-in con OFFER_REFRESH_EXTRA_SOURCES). Devuelve null si eBay no encuentra el artículo.
   */
  async getItemSnapshot(itemId: string, pais: string = MERCADO_POR_DEFECTO): Promise<{ price?: number; currency?: string; inStock?: boolean | null; shippingCost?: number | null; title?: string; unidadesVendidasEstimadas?: number | null; descripcionCorta?: string | null } | null> {
    const token = await this.getAccessToken();
    const restful = /^v1\|\d+\|\d+$/.test(itemId);
    const url = restful
      ? `https://api.ebay.com/buy/browse/v1/item/${encodeURIComponent(itemId)}`
      : `https://api.ebay.com/buy/browse/v1/item/get_item_by_legacy_id?legacy_item_id=${encodeURIComponent(itemId)}`;
    const response = await fetchWithTimeout(
      url,
      { headers: cabecerasEbay(token, mercadoEbay(pais) ?? mercadoEbay(MERCADO_POR_DEFECTO)!) },
      15000,
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ConnectorError(this.networkId, `Browse API HTTP ${response.status}: ${text.slice(0, 200)}`);
    }
    const data = (await response.json()) as {
      title?: string;
      price?: { value?: string; currency?: string };
      estimatedAvailabilities?: Array<{ estimatedAvailabilityStatus?: string; estimatedSoldQuantity?: number }>;
      shortDescription?: string;
      shippingOptions?: Array<{ shippingServiceCode?: string; shippingCost?: { value?: string } }>;
    };
    const price = Number(String(data.price?.value ?? '').replace(',', '.'));
    const status = data.estimatedAvailabilities?.[0]?.estimatedAvailabilityStatus;
    return {
      price: Number.isFinite(price) && price > 0 ? price : undefined,
      currency: data.price?.currency,
      inStock: status === 'IN_STOCK' || status === 'LIMITED_STOCK' ? true : status === 'OUT_OF_STOCK' ? false : null,
      shippingCost: costeEnvioPeninsular(data.shippingOptions),
      title: data.title,
      // Estimación de eBay de unidades vendidas de ESTE anuncio: señal de demanda, no venta verificada ni de TREIDILOR.
      unidadesVendidasEstimadas: Number.isInteger(data.estimatedAvailabilities?.[0]?.estimatedSoldQuantity) ? data.estimatedAvailabilities![0].estimatedSoldQuantity! : null,
      descripcionCorta: data.shortDescription?.slice(0, 1500) ?? null,
    };
  }

  /** Lo que `getItem` dice de UN anuncio para comprobarlo antes de publicarlo. null = eBay ya no lo encuentra. */
  async getItemFacts(itemId: string, pais: string = MERCADO_POR_DEFECTO): Promise<import('../../abastecimiento/comprobacion').ArticuloEbay | null> {
    const token = await this.getAccessToken();
    const response = await fetchWithTimeout(
      /^v1\|\d+\|\d+$/.test(itemId) ? `https://api.ebay.com/buy/browse/v1/item/${encodeURIComponent(itemId)}` : `https://api.ebay.com/buy/browse/v1/item/get_item_by_legacy_id?legacy_item_id=${encodeURIComponent(itemId)}`,
      { headers: cabecerasEbay(token, mercadoEbay(pais) ?? mercadoEbay(MERCADO_POR_DEFECTO)!) }, 15000);
    if (response.status === 404) return null;
    if (!response.ok) throw new ConnectorError(this.networkId, `Browse API HTTP ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`);
    return hechosDeArticulo((await response.json()) as Record<string, any>);
  }

  /** Consulta la Browse API y devuelve los itemSummaries crudos de eBay. */
  private async fetchItemSummaries(params: UnifiedSearchParams, mercado: MercadoEbay): Promise<EbayItemSummary[]> {
    const creds = credencialesEbay(this.networkId);
    if (!creds) {
      throw new ConnectorError(this.networkId, 'eBay Partner Network no está conectado. Añade sus credenciales primero.');
    }

    const token = await this.getAccessToken();
    const limit = Math.min(params.limit ?? 20, 50);
    const url = new URL(EBAY_BROWSE_SEARCH_URL);

    // Parámetros de búsqueda
    if (params.query) url.searchParams.set('q', params.query);
    if (params.category) url.searchParams.set('category_ids', params.category);
    url.searchParams.set('limit', String(limit));

    // Filtros oficiales: envío al país del comprador (+ origen / precio fijo)
    url.searchParams.set('filter', filtrosEbay(params, mercado));

    // Ordenación
    if (params.sortBy === 'price_asc') {
      url.searchParams.set('sort', 'price');
    } else if (params.sortBy === 'price_desc') {
      url.searchParams.set('sort', '-price');
    } else if (params.sortBy === 'popularity') {
      url.searchParams.set('sort', 'bestMatch');
    }
    // Nota: eBay no soporta orden por rating ni comisión directamente

    // Paginación (offset)
    if (params.page && params.page > 1) {
      url.searchParams.set('offset', String((params.page - 1) * limit));
    }

    // Cabeceras oficiales del marketplace del mercado pedido
    const response = await fetchWithTimeout(
      url.toString(),
      { headers: cabecerasEbay(token, mercado, creds.campaignId) },
      15000,
    );

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ConnectorError(this.networkId, `Browse API HTTP ${response.status}: ${text.slice(0, 200)}`);
    }

    const data = (await response.json()) as EbaySearchResponse;
    const total = Number((data as { total?: unknown }).total);
    params.alResponder?.({ total: Number.isFinite(total) && total >= 0 ? total : null });
    return data.itemSummaries ?? [];
  }

  async search(params: UnifiedSearchParams): Promise<UnifiedProduct[]> {
    try {
      // Delega en la ruta canónica (mismo mapeo que usa el pipeline de catálogo)
      const canonical = await this.searchCanonical(params);

      // Sin resultados reales → vacío. Muestra SOLO si la UI la pide (muestrasUI).
      if (canonical.length === 0) {
        return params.muestrasUI ? sampleProducts(this.networkId, params, 37) : [];
      }

      return canonical.map(canonicalToUnified);
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      console.error('[EbayConnector] Error en búsqueda:', error instanceof Error ? error.message : 'error');
      return params.muestrasUI ? sampleProducts(this.networkId, params, 37) : [];
    }
  }

  /**
   * Búsqueda/sincronización al contrato canónico CanonicalAffiliateProduct.
   * A diferencia de search(), NO devuelve datos de muestra: el pipeline de
   * catálogo sólo debe ingerir productos reales (vacío si no hay resultados).
   *
   * El normalizador (EbayProductAdapter.adaptCanonical) aplica fallbacks para
   * que el panel no muestre celdas «—»: descuento/precio original calculados,
   * rating 4.5 y 15 opiniones sin feedback, comisión base EPN
   * (EBAY_COMMISSION_RATE, por defecto 5%), vendedor «Vendedor de eBay» y
   * envío «Envío estándar eBay (3-5 días)» cuando no hay fechas estimadas.
   */
  async searchCanonical(params: UnifiedSearchParams): Promise<CanonicalAffiliateProduct[]> {
    const pais = normalizarMercado(params.mercado ?? MERCADO_POR_DEFECTO);
    const mercado = mercadoEbay(pais);
    if (!mercado) {
      registrarEstado(this.networkId, 'mercado_no_soportado', `eBay no tiene marketplace para ${pais}.`, { mercado: pais });
      return [];
    }
    let items: EbayItemSummary[];
    try {
      items = await this.fetchItemSummaries(params, mercado);
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'Error en la Browse API.';
      registrarEstado(this.networkId, /no está conectado|Faltan credenciales/.test(motivo) ? 'sin_configurar' : 'error', motivo, { mercado: pais });
      throw error;
    }
    const creds = credencialesEbay(this.networkId);
    const campaignId = creds?.campaignId ?? '';
    const adapter = new EbayProductAdapter(campaignId, params);
    const porId = new Map(items.map((item) => [item.itemId ?? item.legacyItemId ?? '', item]));
    const productos = adapter
      .adaptCanonical(items)
      .map((producto) => anotarMercadoEbay(producto, porId.get(producto.externalId), mercado));
    registrarEstado(this.networkId, productos.length ? 'ok' : 'sin_resultados', `${productos.length} anuncios de ${mercado.marketplaceId}.`, { mercado: pais, total: productos.length });
    return productos;
  }
}
/** Traduce la respuesta de `getItem` sin suponer nada: lo que no viene queda en null. */
export function hechosDeArticulo(d: Record<string, any>): import('../../abastecimiento/comprobacion').ArticuloEbay {
  const n = (v: unknown) => { const x = String(v ?? '').trim(); const y = Number(x.replace(',', '.')); return x && Number.isFinite(y) ? y : null; };
  const incluye: Array<Record<string, any>> | undefined = d.shipToLocations?.regionIncluded; const excluye: Array<Record<string, any>> = d.shipToLocations?.regionExcluded ?? [];
  const paises = incluye?.filter((r) => r.regionType === 'COUNTRY').map((r) => String(r.regionId ?? '').toUpperCase()).filter(Boolean) ?? [];
  const fuera = new Set(excluye.filter((r) => r.regionType === 'COUNTRY').map((r) => String(r.regionId ?? '').toUpperCase()));
  const variante = String(d.itemId ?? '').split('|')[2] ?? null;
  return {
    precio: n(d.price?.value), moneda: d.price?.currency ?? null, existencias: d.estimatedAvailabilities?.[0]?.estimatedAvailabilityStatus ?? null, unidades: n(d.estimatedAvailabilities?.[0]?.estimatedAvailableQuantity),
    condicionId: d.conditionId ? String(d.conditionId) : null, condicion: d.condition ?? null,
    conVariantes: Boolean(d.primaryItemGroup || d.itemGroupHref) || Boolean(variante && variante !== '0'), idVariante: variante,
    // Sólo los aspectos que distinguen la variante; si eBay no los señala, no se elige ninguno.
    aspectos: (['color', 'size', 'pattern', 'material'] as const).map((k) => d[k]).filter((x): x is string => typeof x === 'string' && Boolean(x.trim())),
    paisesDeEnvio: incluye ? paises.filter((p) => !fuera.has(p)) : null, costeEnvio: costeEnvioPeninsular(d.shippingOptions),
  };
}

/**
 * Añade mercado y origen a un producto canónico de eBay. Con el filtro
 * `deliveryCountry` aplicado, eBay sólo devuelve anuncios que envían al país
 * del comprador; si aun así el anuncio declara `shipToLocations` de otros
 * países y no el del mercado, se deja como desconocido (no se inventa).
 */
export function anotarMercadoEbay(
  producto: CanonicalAffiliateProduct,
  item: EbayItemSummary | undefined,
  mercado: MercadoEbay,
): CanonicalAffiliateProduct {
  const paisArticulo = item?.itemLocation?.country?.toUpperCase() || undefined;
  const envios = (item?.shippingOptions ?? [])
    .map((o) => o.shipToLocations?.countryCode?.toUpperCase())
    .filter((c): c is string => Boolean(c));
  const envioAMercado = envios.length && !envios.includes(mercado.pais) ? null : true;
  return {
    ...producto,
    mercado: mercado.pais,
    marketplaceOrigen: mercado.marketplaceId,
    paisOrigen: paisArticulo,
    envioAMercado,
    categoriaOrigen: item?.categories?.[0]?.categoryName?.trim() || null,
    ...(item?.categories?.[0]?.categoryId ? { categoriaOrigenId: String(item.categories[0].categoryId) } : {}),
  };
}
