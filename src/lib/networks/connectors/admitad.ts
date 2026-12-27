/**
 * ==============================================================================
 * TREIDILOR - CONECTOR ADMITAD
 * ==============================================================================
 * Sustituye al conector genérico (que devolvía muestras). Sólo datos reales:
 * sin credenciales, con error o sin resultados → `[]` + estado explícito.
 *
 * API oficial (base https://api.admitad.com; el portal de desarrolladores se ha
 * movido a https://developers.mitgo.com/):
 *  - Token: POST https://api.admitad.com/token/
 *      Authorization: Basic base64(client_id:client_secret)
 *      body: grant_type=client_credentials&client_id=…&scope=…
 *    («Client authorization»; las páginas actuales del portal devolvieron 403
 *    a la lectura automática → flujo client_credentials marcado como NO
 *    VERIFICADO en vivo, `ADMITAD_AUTH_VERIFICADA = false`).
 *    Alternativa: un access token ya emitido en el campo «API Token».
 *  - Campañas del espacio publicitario (scope advcampaigns_for_website):
 *      GET /advcampaigns/website/{w_id}/?connection_status=active&limit=&offset=
 *    → { results: [{ id, name, currency, site_url, regions, categories,
 *        connection_status, feeds_info: [{ name, csv_link, xml_link }] }], _meta }
 *  - Deeplinks (scope deeplink_generator):
 *      GET /deeplink/{w_id}/advcampaign/{c_id}/?ulp=<url>[&subid=]
 *    → [{ link, is_affiliate_product }]
 *  - Feeds de producto: `feeds_info[].csv_link` (CSV/«;»), descargados y
 *    normalizados con el mismo lector de feeds que Awin.
 *
 * Credenciales: Website ID (w_id), Client ID y Client Secret. Variables de
 * respaldo: ADMITAD_WEBSITE_ID, ADMITAD_CLIENT_ID, ADMITAD_CLIENT_SECRET,
 * ADMITAD_API_TOKEN.
 * ==============================================================================
 */

import { ConnectorError, canonicalToUnified, fetchWithTimeout, type NetworkConnector } from './base';
import { parseFeedText, readFeedText } from './awin';
import { getMergedCredentialValues, setNetworkStatus } from '../credentials';
import { MERCADO_POR_DEFECTO, normalizarMercado } from '../mercados';
import { registrarEstado, sinSecretos } from '../estado';
import type { CanonicalAffiliateProduct, UnifiedProduct, UnifiedSearchParams } from '../types';

export const ADMITAD_API_BASE = 'https://api.admitad.com';
export const ADMITAD_SCOPES = 'advcampaigns_for_website deeplink_generator websites';
export const ADMITAD_AUTH_VERIFICADA = false;

const FEED_MAX_BYTES = 3 * 1024 * 1024;
const MAX_FEEDS_POR_BUSQUEDA = 3;
const FEED_CACHE_TTL_MS = 15 * 60 * 1000;

interface AdmitadCreds {
  websiteId: string;
  clientId: string;
  clientSecret: string;
  apiToken: string;
}

function resolveCreds(): AdmitadCreds | null {
  const v = getMergedCredentialValues('admitad');
  const creds = {
    websiteId: String(v.websiteId ?? '').trim(),
    clientId: String(v.clientId ?? '').trim(),
    clientSecret: String(v.clientSecret ?? '').trim(),
    apiToken: String(v.apiToken ?? '').trim(),
  };
  if (!creds.websiteId) return null;
  if (!creds.apiToken && !(creds.clientId && creds.clientSecret)) return null;
  return creds;
}

/* ---------------------------------- Token ---------------------------------- */

let tokenCache: { clave: string; token: string; caduca: number } | null = null;

/** Sólo para pruebas. */
export function reiniciarTokenAdmitad(): void {
  tokenCache = null;
}

async function obtenerToken(creds: AdmitadCreds): Promise<string> {
  if (creds.apiToken) return creds.apiToken;
  const clave = `${creds.clientId}:${creds.websiteId}`;
  if (tokenCache && tokenCache.clave === clave && tokenCache.caduca > Date.now()) return tokenCache.token;

  const basic = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString('base64');
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: creds.clientId, scope: ADMITAD_SCOPES });
  const response = await fetchWithTimeout(`${ADMITAD_API_BASE}/token/`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  }, 10000);
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new ConnectorError('admitad', `Admitad rechazó Client ID/Secret (HTTP ${response.status}).`);
  }
  if (!response.ok) throw new ConnectorError('admitad', `Admitad /token/ respondió HTTP ${response.status}.`);
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new ConnectorError('admitad', 'Admitad no devolvió access_token.');
  const vida = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600;
  tokenCache = { clave, token: data.access_token, caduca: Date.now() + Math.max(60, vida - 60) * 1000 };
  return data.access_token;
}

async function getJson(creds: AdmitadCreds, ruta: string, timeoutMs = 12000): Promise<unknown> {
  const token = await obtenerToken(creds);
  const response = await fetchWithTimeout(`${ADMITAD_API_BASE}${ruta}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  }, timeoutMs);
  if (response.status === 401 || response.status === 403) {
    tokenCache = null;
    throw new ConnectorError('admitad', `Admitad denegó el acceso (HTTP ${response.status}): revisa los scopes del token y el Website ID.`);
  }
  if (!response.ok) throw new ConnectorError('admitad', `Admitad ${ruta.split('?')[0]} respondió HTTP ${response.status}.`);
  return response.json();
}

/* --------------------------------- Campañas -------------------------------- */

export interface FeedAdmitad {
  nombre: string;
  /** URL de descarga (incluye el código del publisher): SOLO uso en servidor. */
  csv: string;
}

export interface CampanaAdmitad {
  id: string;
  nombre: string;
  moneda: string | null;
  web: string | null;
  estadoConexion: string | null;
  regiones: string[];
  categorias: string[];
  feeds: FeedAdmitad[];
}

function txt(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Normaliza una campaña de /advcampaigns/website/{w_id}/ (exportado para pruebas). */
export function normalizarCampanaAdmitad(raw: Record<string, unknown>): CampanaAdmitad {
  const regiones = Array.isArray(raw.regions)
    ? (raw.regions as Array<{ region?: unknown } | string>).map((r) => (typeof r === 'string' ? r : txt(r?.region)).toUpperCase()).filter(Boolean)
    : [];
  const categorias = Array.isArray(raw.categories)
    ? (raw.categories as Array<{ name?: unknown }>).map((c) => txt(c?.name)).filter(Boolean)
    : [];
  const feeds: FeedAdmitad[] = [];
  if (Array.isArray(raw.feeds_info)) {
    for (const f of raw.feeds_info as Array<Record<string, unknown>>) {
      const csv = txt(f?.csv_link);
      if (/^https?:\/\//i.test(csv)) feeds.push({ nombre: txt(f?.name) || 'Feed', csv });
    }
  }
  const csvGeneral = txt(raw.products_csv_link);
  if (!feeds.length && /^https?:\/\//i.test(csvGeneral)) feeds.push({ nombre: 'Feed de productos', csv: csvGeneral });
  return {
    id: txt(raw.id),
    nombre: txt(raw.name),
    moneda: txt(raw.currency).toUpperCase() || null,
    web: txt(raw.site_url) || null,
    estadoConexion: txt(raw.connection_status) || null,
    regiones,
    categorias,
    feeds,
  };
}

/** ¿La campaña opera en el mercado? Sin regiones declaradas → se admite (desconocido). */
export function campanaEnMercado(campana: CampanaAdmitad, mercado: string): boolean {
  if (!campana.regiones.length) return true;
  return campana.regiones.includes(mercado) || campana.regiones.includes('00') || campana.regiones.includes('WW');
}

export async function listarCampanasAdmitad(opciones: { pais?: string } = {}): Promise<{ ok: boolean; motivo: string; campanas: CampanaAdmitad[] }> {
  const creds = resolveCreds();
  if (!creds) return { ok: false, motivo: 'Faltan Website ID y Client ID/Secret (o API Token) de Admitad.', campanas: [] };
  try {
    const campanas: CampanaAdmitad[] = [];
    for (let offset = 0; offset < 500; offset += 100) {
      const data = (await getJson(creds, `/advcampaigns/website/${encodeURIComponent(creds.websiteId)}/?connection_status=active&limit=100&offset=${offset}`)) as {
        results?: Array<Record<string, unknown>>;
        _meta?: { count?: number };
      };
      const lote = (data.results ?? []).map(normalizarCampanaAdmitad).filter((c) => c.id && c.nombre);
      campanas.push(...lote);
      const total = Number(data._meta?.count ?? 0);
      if (lote.length < 100 || campanas.length >= total) break;
    }
    const pais = opciones.pais ? normalizarMercado(opciones.pais) : null;
    const filtradas = pais ? campanas.filter((c) => campanaEnMercado(c, pais)) : campanas;
    return { ok: true, motivo: `${filtradas.length} campañas activas${pais ? ` en ${pais}` : ''}.`, campanas: filtradas };
  } catch (error) {
    return { ok: false, motivo: sinSecretos(error instanceof Error ? error.message : error), campanas: [] };
  }
}

/** Genera un deeplink de afiliado para una URL del anunciante. */
export async function generarDeeplinkAdmitad(campanaId: string, urlDestino: string, subid?: string): Promise<string | null> {
  const creds = resolveCreds();
  if (!creds) throw new ConnectorError('admitad', 'Admitad no está conectado. Añade sus credenciales primero.');
  if (!/^https?:\/\//i.test(urlDestino) || !/^\d+$/.test(String(campanaId))) return null;
  const query = new URLSearchParams({ ulp: urlDestino });
  if (subid) query.set('subid', subid);
  const data = await getJson(creds, `/deeplink/${encodeURIComponent(creds.websiteId)}/advcampaign/${encodeURIComponent(campanaId)}/?${query.toString()}`);
  const primero = Array.isArray(data) ? data[0] : null;
  const link = typeof primero === 'string' ? primero : txt((primero as { link?: unknown } | null)?.link);
  return /^https?:\/\//i.test(link) ? link : null;
}

/* ------------------------------ Feeds → canónico ----------------------------- */

const ALIAS = {
  id: ['id', 'offer_id', 'product_id', 'sku'],
  titulo: ['name', 'title', 'model', 'product_name'],
  descripcion: ['description', 'short_description'],
  url: ['url', 'link', 'deeplink', 'product_url'],
  precio: ['price', 'sale_price'],
  precioAntiguo: ['oldprice', 'old_price', 'price_old', 'original_price'],
  moneda: ['currencyid', 'currency_id', 'currency'],
  imagen: ['picture', 'image', 'image_url', 'picture_url'],
  marca: ['vendor', 'brand', 'manufacturer'],
  categoria: ['category', 'category_name', 'categoryname', 'category_path', 'categoryid'],
  disponible: ['available', 'availability', 'in_stock'],
  gtin: ['barcode', 'ean', 'gtin'],
} as const;

function campo(row: Record<string, string>, claves: readonly string[]): string {
  for (const k of claves) {
    const v = (row[k] ?? '').trim();
    if (v && v.toLowerCase() !== 'null') return v;
  }
  return '';
}

function precio(valor: string): number | undefined {
  if (!valor) return undefined;
  const limpio = valor.replace(/[^\d.,-]/g, '');
  const n = Number(limpio.includes(',') && !limpio.includes('.') ? limpio.replace(',', '.') : limpio.replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

/** Normaliza una fila del feed CSV de Admitad (exportado para pruebas). */
export function normalizarFilaAdmitad(
  row: Record<string, string>,
  campana: Pick<CampanaAdmitad, 'id' | 'nombre' | 'moneda'>,
  mercado: string = MERCADO_POR_DEFECTO,
): CanonicalAffiliateProduct | null {
  const title = campo(row, ALIAS.titulo);
  const url = campo(row, ALIAS.url);
  const price = precio(campo(row, ALIAS.precio)) ?? 0;
  if (!title || !/^https?:\/\//i.test(url) || !(price > 0)) return null;
  const antiguo = precio(campo(row, ALIAS.precioAntiguo));
  const originalPrice = antiguo && antiguo > price ? antiguo : price;
  const monedaFila = campo(row, ALIAS.moneda).toUpperCase();
  const currency = /^[A-Z]{3}$/.test(monedaFila) ? (monedaFila === 'RUR' ? 'RUB' : monedaFila) : campana.moneda || 'EUR';
  const disponible = campo(row, ALIAS.disponible).toLowerCase();
  const availability: CanonicalAffiliateProduct['availability'] = !disponible
    ? 'unknown'
    : /^(true|1|yes|in_stock|si|sí)$/.test(disponible) ? 'in_stock' : /^(false|0|no|out_of_stock)$/.test(disponible) ? 'out_of_stock' : 'unknown';
  // Categoría: si sólo viene el id numérico, no es una categoría legible
  const categoriaCruda = campo(row, ALIAS.categoria);
  const categoriaOrigen = categoriaCruda && !/^\d+$/.test(categoriaCruda) ? categoriaCruda : null;
  const jerarquia = categoriaOrigen ? categoriaOrigen.split(/\s*[|>»/]\s*/).filter(Boolean) : [];
  return {
    network: 'admitad',
    externalId: campo(row, ALIAS.id) ? `${campana.id}-${campo(row, ALIAS.id)}` : url,
    // Los feeds de Admitad entregan el enlace ya trackeado (ad.admitad.com/g/…)
    affiliateUrl: url,
    directUrl: '',
    title,
    description: campo(row, ALIAS.descripcion) || title,
    price,
    originalPrice,
    currency,
    discountPercentage: originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 10000) / 100 : 0,
    inStock: availability !== 'out_of_stock',
    availability,
    commissionRate: 0,
    estimatedCommission: 0,
    category: jerarquia[0] || 'Sin categoría',
    subCategory: jerarquia.length > 1 ? jerarquia[jerarquia.length - 1] : undefined,
    brand: campo(row, ALIAS.marca) || undefined,
    merchantName: campana.nombre,
    merchantId: campana.id,
    rating: 0,
    reviewCount: 0,
    mainImage: campo(row, ALIAS.imagen),
    extraImages: [],
    extra: { GTIN: campo(row, ALIAS.gtin) || null, 'ID campaña Admitad': campana.id },
    mercado,
    marketplaceOrigen: 'admitad',
    envioAMercado: null,
    anunciante: campana.nombre,
    categoriaOrigen,
    syncedAt: new Date().toISOString(),
  };
}

const feedCache = new Map<string, { en: number; filas: Array<Record<string, string>> }>();

async function filasFeed(feed: FeedAdmitad): Promise<Array<Record<string, string>>> {
  const cache = feedCache.get(feed.csv);
  if (cache && Date.now() - cache.en < FEED_CACHE_TTL_MS) return cache.filas;
  const response = await fetchWithTimeout(feed.csv, {}, 20000);
  if (!response.ok) throw new ConnectorError('admitad', `Feed «${feed.nombre}»: HTTP ${response.status}.`);
  const filas = parseFeedText(await readFeedText(response, FEED_MAX_BYTES));
  if (feedCache.size > 8) feedCache.delete(feedCache.keys().next().value as string);
  feedCache.set(feed.csv, { en: Date.now(), filas });
  return filas;
}

/* --------------------------------- Conector -------------------------------- */

export class AdmitadConnector implements NetworkConnector {
  readonly networkId = 'admitad';

  async validate(): Promise<{ ok: boolean; message: string }> {
    const creds = resolveCreds();
    if (!creds) {
      const message = 'Faltan credenciales de Admitad: Website ID y Client ID + Client Secret (o un API Token ya emitido).';
      setNetworkStatus(this.networkId, 'error', message);
      registrarEstado(this.networkId, 'sin_configurar', message);
      return { ok: false, message };
    }
    try {
      await getJson(creds, `/advcampaigns/website/${encodeURIComponent(creds.websiteId)}/?limit=1`, 10000);
      const message = 'Admitad verificado: token obtenido y espacio publicitario accesible.';
      setNetworkStatus(this.networkId, 'connected', message);
      registrarEstado(this.networkId, 'ok', message);
      return { ok: true, message };
    } catch (error) {
      const message = sinSecretos(error instanceof Error ? error.message : 'No se pudo validar Admitad.');
      setNetworkStatus(this.networkId, 'error', message);
      registrarEstado(this.networkId, /rechaz|deneg/i.test(message) ? 'credenciales_rechazadas' : 'error', message);
      return { ok: false, message };
    }
  }

  async searchCanonical(params: UnifiedSearchParams): Promise<CanonicalAffiliateProduct[]> {
    const mercado = normalizarMercado(params.mercado ?? MERCADO_POR_DEFECTO);
    if (!resolveCreds()) {
      registrarEstado(this.networkId, 'sin_configurar', 'Faltan Website ID y Client ID/Secret de Admitad.', { mercado });
      throw new ConnectorError(this.networkId, 'Admitad no está conectado. Añade sus credenciales primero.');
    }
    const campanas = await listarCampanasAdmitad({ pais: mercado });
    if (!campanas.ok) {
      registrarEstado(this.networkId, /rechaz|deneg/i.test(campanas.motivo) ? 'credenciales_rechazadas' : 'error', campanas.motivo, { mercado });
      throw new ConnectorError(this.networkId, campanas.motivo);
    }
    const conFeed = campanas.campanas.filter((c) => c.feeds.length);
    if (!conFeed.length) {
      registrarEstado(this.networkId, 'sin_resultados', `Ninguna campaña activa con feed de productos en ${mercado}.`, { mercado, total: 0 });
      return [];
    }
    const limit = params.query ? Math.min(Math.max(params.limit ?? 20, 1), 100) : Math.min(Math.max(params.limit ?? 200, 1), 1000);
    // El feed no se pagina: se recorre hasta el final de la página pedida y se devuelve sólo ese tramo.
    const desde = (Math.max(1, Math.floor(params.page ?? 1)) - 1) * limit;
    const aguja = (params.query ?? '').toLowerCase();
    const productos: CanonicalAffiliateProduct[] = [];
    const vistos = new Set<string>();
    const avisos: string[] = [];
    let feedsLeidos = 0;
    for (const campana of conFeed) {
      for (const feed of campana.feeds) {
        if (feedsLeidos >= MAX_FEEDS_POR_BUSQUEDA || productos.length >= limit) break;
        feedsLeidos += 1;
        let filas: Array<Record<string, string>>;
        try {
          filas = await filasFeed(feed);
        } catch (error) {
          avisos.push(sinSecretos(error instanceof Error ? error.message : error));
          continue;
        }
        for (const fila of filas) {
          if (productos.length >= limit) break;
          const p = normalizarFilaAdmitad(fila, campana, mercado);
          if (!p || vistos.has(p.externalId)) continue;
          if (aguja && ![p.title, p.brand, p.categoriaOrigen].filter(Boolean).join(' ').toLowerCase().includes(aguja)) continue;
          if (params.minPrice != null && p.price < params.minPrice) continue;
          if (params.maxPrice != null && p.price > params.maxPrice) continue;
          vistos.add(p.externalId);
          if (vistos.size > desde) productos.push(p);
        }
      }
    }
    registrarEstado(
      this.networkId,
      productos.length ? 'ok' : avisos.length ? 'error' : 'sin_resultados',
      `${productos.length} productos de ${feedsLeidos} feed(s).${avisos.length ? ` Avisos: ${avisos.join(' · ')}` : ''}`,
      { mercado, total: productos.length },
    );
    return productos;
  }

  /** Nunca devuelve muestras: sin datos reales → lista vacía. */
  async search(params: UnifiedSearchParams): Promise<UnifiedProduct[]> {
    const canonical = await this.searchCanonical(params);
    return canonical.map(canonicalToUnified);
  }
}
