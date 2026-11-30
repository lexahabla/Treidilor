/**
 * ==============================================================================
 * TREIDILOR - MERCADOS (PAÍS DE VENTA) POR PROVEEDOR
 * ==============================================================================
 * El «mercado» es el país ISO-3166 alfa-2 del comprador/tienda (ES, DE, FR…).
 * Cada proveedor lo traduce a sus propios parámetros oficiales:
 *
 *  - eBay Browse API: cabecera `X-EBAY-C-MARKETPLACE-ID` con el id oficial
 *    (`EBAY_ES`, `EBAY_DE`…; formato con GUION BAJO) y filtro
 *    `deliveryCountry:<país>` para quedarse sólo con anuncios que envían al
 *    país del comprador. Docs:
 *      https://developer.ebay.com/api-docs/buy/ref-marketplace-supported.html
 *      https://developer.ebay.com/api-docs/buy/ref-buy-browse-filters.html
 *      https://developer.ebay.com/api-docs/buy/browse/resources/item_summary/methods/search
 *  - AliExpress (aliexpress.affiliate.product.query): `ship_to_country`,
 *    `target_currency`, `target_language`. Docs: https://openservice.aliexpress.com/
 *    (portal de Open Platform; parámetros ya en uso en producción para ES).
 *  - Amazon: PA-API 5.0 usa un host y una región por tienda
 *    (https://webservices.amazon.com/paapi5/documentation/common-request-parameters.html#host-and-region).
 *    Treidilor SOLO opera Amazon.es: el resto de tiendas se documenta aquí
 *    pero NO se habilita (cada tienda exige su propia cuenta de Afiliados y
 *    revisar sus condiciones; el scraper ScraperAPI tampoco se amplía).
 *
 * Por defecto (sin `mercado`) todo sigue siendo España/EUR, como hasta ahora.
 * ==============================================================================
 */

/** Mercado por defecto de Treidilor (comportamiento histórico). */
export const MERCADO_POR_DEFECTO = 'ES';

/** Normaliza un código de país (`es`, ` ES `, `uk`) a ISO alfa-2 en mayúsculas. */
export function normalizarMercado(valor: unknown): string {
  const raw = String(valor ?? '').trim().toUpperCase();
  if (raw === 'UK') return 'GB';
  return /^[A-Z]{2}$/.test(raw) ? raw : MERCADO_POR_DEFECTO;
}

/* ---------------------------------- eBay ---------------------------------- */

export interface MercadoEbay {
  pais: string;
  /** Valor oficial de `X-EBAY-C-MARKETPLACE-ID`. */
  marketplaceId: string;
  moneda: string;
  /** Cabecera `Content-Language` (idioma de títulos/aspectos). */
  idioma: string;
  /** Dominio público del marketplace (para enlaces y auditoría). */
  dominio: string;
}

/**
 * Marketplaces de la Browse API que encajan con la operación europea + GB/US.
 * Fuente: tabla «Buy API Support by Marketplace» (ref-marketplace-supported).
 */
export const MERCADOS_EBAY: Record<string, MercadoEbay> = {
  ES: { pais: 'ES', marketplaceId: 'EBAY_ES', moneda: 'EUR', idioma: 'es-ES', dominio: 'www.ebay.es' },
  DE: { pais: 'DE', marketplaceId: 'EBAY_DE', moneda: 'EUR', idioma: 'de-DE', dominio: 'www.ebay.de' },
  FR: { pais: 'FR', marketplaceId: 'EBAY_FR', moneda: 'EUR', idioma: 'fr-FR', dominio: 'www.ebay.fr' },
  IT: { pais: 'IT', marketplaceId: 'EBAY_IT', moneda: 'EUR', idioma: 'it-IT', dominio: 'www.ebay.it' },
  GB: { pais: 'GB', marketplaceId: 'EBAY_GB', moneda: 'GBP', idioma: 'en-GB', dominio: 'www.ebay.co.uk' },
  US: { pais: 'US', marketplaceId: 'EBAY_US', moneda: 'USD', idioma: 'en-US', dominio: 'www.ebay.com' },
  AT: { pais: 'AT', marketplaceId: 'EBAY_AT', moneda: 'EUR', idioma: 'de-AT', dominio: 'www.ebay.at' },
  NL: { pais: 'NL', marketplaceId: 'EBAY_NL', moneda: 'EUR', idioma: 'nl-NL', dominio: 'www.ebay.nl' },
  IE: { pais: 'IE', marketplaceId: 'EBAY_IE', moneda: 'EUR', idioma: 'en-IE', dominio: 'www.ebay.ie' },
  CH: { pais: 'CH', marketplaceId: 'EBAY_CH', moneda: 'CHF', idioma: 'de-CH', dominio: 'www.ebay.ch' },
  PL: { pais: 'PL', marketplaceId: 'EBAY_PL', moneda: 'PLN', idioma: 'pl-PL', dominio: 'www.ebay.pl' },
};

/** Marketplace de eBay para un país; `null` si eBay no tiene sitio para él. */
export function mercadoEbay(pais?: string | null): MercadoEbay | null {
  return MERCADOS_EBAY[normalizarMercado(pais ?? MERCADO_POR_DEFECTO)] ?? null;
}

/** País a partir del id de marketplace (`EBAY_DE` → `DE`; admite el formato legado `EBAY-DE`). */
export function paisDeMarketplaceEbay(marketplaceId: string | null | undefined): string | null {
  const m = /^EBAY[_-]([A-Z]{2})$/i.exec(String(marketplaceId ?? '').trim());
  if (!m) return null;
  const pais = m[1].toUpperCase();
  return pais === 'UK' ? 'GB' : pais;
}

/* -------------------------------- AliExpress ------------------------------- */

export interface MercadoAliExpress {
  pais: string;
  /** `ship_to_country` (ISO alfa-2). */
  shipToCountry: string;
  /** `target_currency`. */
  moneda: string;
  /** `target_language`. */
  idioma: string;
}

export const MERCADOS_ALIEXPRESS: Record<string, MercadoAliExpress> = {
  ES: { pais: 'ES', shipToCountry: 'ES', moneda: 'EUR', idioma: 'ES' },
  PT: { pais: 'PT', shipToCountry: 'PT', moneda: 'EUR', idioma: 'PT' },
  FR: { pais: 'FR', shipToCountry: 'FR', moneda: 'EUR', idioma: 'FR' },
  DE: { pais: 'DE', shipToCountry: 'DE', moneda: 'EUR', idioma: 'DE' },
  IT: { pais: 'IT', shipToCountry: 'IT', moneda: 'EUR', idioma: 'IT' },
  NL: { pais: 'NL', shipToCountry: 'NL', moneda: 'EUR', idioma: 'NL' },
  PL: { pais: 'PL', shipToCountry: 'PL', moneda: 'PLN', idioma: 'PL' },
  GB: { pais: 'GB', shipToCountry: 'UK', moneda: 'GBP', idioma: 'EN' },
  US: { pais: 'US', shipToCountry: 'US', moneda: 'USD', idioma: 'EN' },
};

/**
 * Parámetros de mercado para AliExpress. Para países no listados se usa el
 * propio país con EUR/EN (la API admite cualquier ISO en ship_to_country).
 * NOTA (no verificado con llamada real): AliExpress usa «UK» para Reino Unido
 * en `ship_to_country`, por eso GB → UK.
 */
export function mercadoAliExpress(pais?: string | null): MercadoAliExpress {
  const iso = normalizarMercado(pais ?? MERCADO_POR_DEFECTO);
  return MERCADOS_ALIEXPRESS[iso] ?? { pais: iso, shipToCountry: iso, moneda: 'EUR', idioma: 'EN' };
}

/* ---------------------------------- Amazon --------------------------------- */

export interface MercadoAmazon {
  pais: string;
  /** Tienda (campo `Marketplace` de PA-API). */
  marketplace: string;
  /** Host de PA-API 5.0. */
  paapiHost: string;
  /** Región AWS de la firma SigV4. */
  paapiRegion: string;
  moneda: string;
  /** TLD que usa el scraper de ScraperAPI (`lib/scraperMarket.ts`). */
  tldScraper: string;
  /** Habilitado en Treidilor. Sólo España: el resto requiere revisar condiciones. */
  habilitado: boolean;
}

/**
 * Tiendas de Amazon documentadas (PA-API «Locale reference»). SOLO `ES` está
 * habilitado: la cuenta de Afiliados/PA-API y el Associate Tag son de
 * Amazon.es, y las condiciones del programa son por tienda. No se amplía el
 * scraping a nuevos mercados: cualquier otro país queda `habilitado: false`
 * y requiere revisión de términos antes de activarlo.
 */
export const MERCADOS_AMAZON: Record<string, MercadoAmazon> = {
  ES: { pais: 'ES', marketplace: 'www.amazon.es', paapiHost: 'webservices.amazon.es', paapiRegion: 'eu-west-1', moneda: 'EUR', tldScraper: 'es', habilitado: true },
  DE: { pais: 'DE', marketplace: 'www.amazon.de', paapiHost: 'webservices.amazon.de', paapiRegion: 'eu-west-1', moneda: 'EUR', tldScraper: 'de', habilitado: false },
  FR: { pais: 'FR', marketplace: 'www.amazon.fr', paapiHost: 'webservices.amazon.fr', paapiRegion: 'eu-west-1', moneda: 'EUR', tldScraper: 'fr', habilitado: false },
  IT: { pais: 'IT', marketplace: 'www.amazon.it', paapiHost: 'webservices.amazon.it', paapiRegion: 'eu-west-1', moneda: 'EUR', tldScraper: 'it', habilitado: false },
  GB: { pais: 'GB', marketplace: 'www.amazon.co.uk', paapiHost: 'webservices.amazon.co.uk', paapiRegion: 'eu-west-1', moneda: 'GBP', tldScraper: 'co.uk', habilitado: false },
  US: { pais: 'US', marketplace: 'www.amazon.com', paapiHost: 'webservices.amazon.com', paapiRegion: 'us-east-1', moneda: 'USD', tldScraper: 'com', habilitado: false },
};

/** Tienda Amazon del mercado (o `null` si no está documentada). */
export function mercadoAmazon(pais?: string | null): MercadoAmazon | null {
  return MERCADOS_AMAZON[normalizarMercado(pais ?? MERCADO_POR_DEFECTO)] ?? null;
}

/* --------------------------- Resumen para el panel -------------------------- */

export interface ResumenMercadosProveedor {
  red: string;
  mercados: string[];
  porDefecto: string;
  notas: string;
}

/** Mercados admitidos por proveedor (lo consume el panel / Grupo 4). */
export function resumenMercados(): ResumenMercadosProveedor[] {
  return [
    { red: 'ebay', mercados: Object.keys(MERCADOS_EBAY), porDefecto: 'ES', notas: 'X-EBAY-C-MARKETPLACE-ID + filtro deliveryCountry (sólo anuncios que envían al país).' },
    { red: 'aliexpress', mercados: Object.keys(MERCADOS_ALIEXPRESS), porDefecto: 'ES', notas: 'ship_to_country / target_currency / target_language.' },
    { red: 'amazon', mercados: Object.entries(MERCADOS_AMAZON).filter(([, m]) => m.habilitado).map(([p]) => p), porDefecto: 'ES', notas: 'Sólo Amazon.es. Otras tiendas documentadas pero deshabilitadas hasta revisar condiciones del programa de cada país.' },
    { red: 'awin', mercados: ['(por anunciante)'], porDefecto: 'ES', notas: 'El país lo fija cada programa (primaryRegion.countryCode). Filtro countryCode en /programmes.' },
    { red: 'cj', mercados: ['(por anunciante)'], porDefecto: 'ES', notas: 'targetCountry de cada producto; se filtra en cliente.' },
    { red: 'admitad', mercados: ['(por campaña)'], porDefecto: 'ES', notas: 'regions de cada campaña; se filtra en cliente.' },
  ];
}
