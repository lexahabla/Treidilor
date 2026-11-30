/**
 * ==============================================================================
 * TREIDILOR - CONECTOR CJ AFFILIATE (Commission Junction)
 * ==============================================================================
 * Sustituye al conector genérico (que devolvía muestras). Sólo datos reales:
 * sin credenciales, con error o sin resultados → `[]` + estado explícito.
 *
 * APIs usadas (documentación oficial: https://developers.cj.com/):
 *  - Product Search (GraphQL): POST https://ads.api.cj.com/query
 *    Authorization: Bearer <Personal Access Token>
 *    Consulta `products(companyId, keywords, limit, offset)` con
 *    `linkCode(pid)` → `clickUrl` (enlace de afiliado con el PID del sitio).
 *    https://developers.cj.com/graphql/reference/Product%20Search
 *  - Advertiser Lookup (REST, XML):
 *    GET https://advertiser-lookup.api.cj.com/v2/advertiser-lookup?requestor-cid=<CID>&advertiser-ids=joined
 *    https://developers.cj.com/docs/rest-apis/advertiser-lookup
 *  - Deep links: formato «Deep Link Automation»
 *    https://www.anrdoezrs.net/links/<PID>/type/dlg/<URL destino>
 *    (sólo funciona con anunciantes que lo tengan habilitado).
 *
 * ⚠ NO VERIFICADO con la documentación en vivo: el portal de CJ no se pudo
 * leer de forma automática (página dinámica / 403). Los nombres de campos y
 * argumentos GraphQL proceden del esquema público conocido y están marcados
 * con `CJ_ESQUEMA_VERIFICADO = false`. Si CJ responde con `errors`, el
 * conector lo informa tal cual (sin inventar productos) para corregir la
 * consulta en un único punto: `CJ_CAMPOS_PRODUCTO`.
 *
 * Credenciales: Website ID (PID), Personal Access Token y Company ID (CID)
 * del publisher. Variables de respaldo: CJ_WEBSITE_ID, CJ_API_TOKEN, CJ_COMPANY_ID.
 * ==============================================================================
 */

import { ConnectorError, canonicalToUnified, fetchWithTimeout, type NetworkConnector } from './base';
import { getMergedCredentialValues, setNetworkStatus } from '../credentials';
import { MERCADO_POR_DEFECTO, normalizarMercado } from '../mercados';
import { registrarEstado, sinSecretos } from '../estado';
import type { CanonicalAffiliateProduct, UnifiedProduct, UnifiedSearchParams } from '../types';

export const CJ_GRAPHQL_URL = 'https://ads.api.cj.com/query';
export const CJ_ADVERTISER_LOOKUP_URL = 'https://advertiser-lookup.api.cj.com/v2/advertiser-lookup';
/** Bandera explícita: el esquema GraphQL no se ha podido contrastar en vivo. */
export const CJ_ESQUEMA_VERIFICADO = false;

/** Selección de campos de producto (punto único a corregir si CJ cambia el esquema). */
export const CJ_CAMPOS_PRODUCTO = `
      id
      title
      description
      brand
      gtin
      link
      imageLink
      advertiserId
      advertiserName
      advertiserCountry
      targetCountry
      availability
      condition
      price { amount currency }
      salePrice { amount currency }`;

interface CjCreds {
  websiteId: string;
  apiToken: string;
  companyId: string;
}

function resolveCreds(): CjCreds | null {
  const values = getMergedCredentialValues('cj');
  const creds = {
    websiteId: String(values.websiteId ?? '').trim(),
    apiToken: String(values.apiToken ?? '').trim(),
    companyId: String(values.companyId ?? '').trim(),
  };
  return creds.websiteId && creds.apiToken && creds.companyId ? creds : null;
}

/** Literal GraphQL seguro (las cadenas JSON son literales GraphQL válidos). */
function gql(value: string): string {
  return JSON.stringify(value);
}

/** Construye la consulta `products` (exportada para pruebas). */
export function consultaProductosCJ(opciones: { companyId: string; pid: string; keywords?: string[]; limit: number; offset?: number }): string {
  const args = [`companyId: ${gql(opciones.companyId)}`];
  const palabras = (opciones.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  if (palabras.length) args.push(`keywords: [${palabras.map(gql).join(', ')}]`);
  args.push(`limit: ${Math.max(1, Math.min(opciones.limit, 1000))}`);
  if (opciones.offset) args.push(`offset: ${Math.max(0, opciones.offset)}`);
  return `{ products(${args.join(', ')}) { totalCount count resultList {${CJ_CAMPOS_PRODUCTO}
      linkCode(pid: ${gql(opciones.pid)}) { clickUrl }
    } } }`;
}

interface CjDinero {
  amount?: string | number | null;
  currency?: string | null;
}

export interface CjProducto {
  id?: string | number;
  title?: string;
  description?: string;
  brand?: string;
  gtin?: string;
  link?: string;
  imageLink?: string;
  advertiserId?: string | number;
  advertiserName?: string;
  advertiserCountry?: string;
  targetCountry?: string;
  availability?: string;
  condition?: string;
  price?: CjDinero | null;
  salePrice?: CjDinero | null;
  linkCode?: { clickUrl?: string } | null;
}

function numero(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(String(value).replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

function texto(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

/**
 * Normaliza un producto CJ al contrato canónico. Devuelve `null` si falta
 * título, precio o enlace de afiliado (`linkCode.clickUrl`): sin tracking no
 * se publica nada (un enlace directo no genera comisión).
 */
export function normalizarProductoCJ(item: CjProducto, mercado: string = MERCADO_POR_DEFECTO): CanonicalAffiliateProduct | null {
  const title = texto(item.title);
  const affiliateUrl = texto(item.linkCode?.clickUrl);
  const precioLista = numero(item.price?.amount);
  const precioOferta = numero(item.salePrice?.amount);
  const price = precioOferta && precioOferta > 0 ? precioOferta : precioLista ?? 0;
  if (!title || !affiliateUrl || !(price > 0)) return null;
  const originalPrice = precioLista && precioLista > price ? precioLista : price;
  const currency = (texto(item.salePrice?.currency) || texto(item.price?.currency) || 'EUR').toUpperCase();
  const disponibilidad = texto(item.availability).toLowerCase().replace(/[\s-]+/g, '_');
  const availability: CanonicalAffiliateProduct['availability'] = disponibilidad === 'in_stock'
    ? 'in_stock'
    : disponibilidad === 'out_of_stock'
      ? 'out_of_stock'
      : 'unknown';
  const paisDestino = texto(item.targetCountry).toUpperCase();
  const condicion = texto(item.condition).toLowerCase();
  const technicalSpecs: Record<string, string> = {};
  if (condicion) technicalSpecs['Estado'] = condicion === 'new' ? 'Nuevo' : condicion === 'used' ? 'Usado' : condicion === 'refurbished' ? 'Reacondicionado' : texto(item.condition);
  const anunciante = texto(item.advertiserName) || 'Anunciante CJ';

  return {
    network: 'cj',
    externalId: texto(item.id) || affiliateUrl,
    affiliateUrl,
    directUrl: texto(item.link),
    title,
    description: texto(item.description) || title,
    price,
    originalPrice,
    currency,
    discountPercentage: originalPrice > price ? Math.round(((originalPrice - price) / originalPrice) * 10000) / 100 : 0,
    inStock: availability !== 'out_of_stock',
    availability,
    // La API de productos no publica la comisión por producto: desconocida (0)
    commissionRate: 0,
    estimatedCommission: 0,
    category: 'Sin categoría',
    brand: texto(item.brand) || undefined,
    merchantName: anunciante,
    merchantId: texto(item.advertiserId) || undefined,
    rating: 0,
    reviewCount: 0,
    mainImage: texto(item.imageLink),
    extraImages: [],
    technicalSpecs: Object.keys(technicalSpecs).length ? technicalSpecs : undefined,
    extra: {
      GTIN: texto(item.gtin) || null,
      'País del anunciante': texto(item.advertiserCountry).toUpperCase() || null,
      'País destino': paisDestino || null,
    },
    mercado,
    marketplaceOrigen: 'cj',
    paisOrigen: texto(item.advertiserCountry).toUpperCase() || undefined,
    envioAMercado: paisDestino ? paisDestino === mercado : null,
    anunciante,
    // La consulta mínima no pide categoría: el clasificador usará título/marca
    categoriaOrigen: null,
    syncedAt: new Date().toISOString(),
  };
}

async function llamarGraphQL(creds: CjCreds, query: string, timeoutMs = 15000): Promise<Record<string, unknown>> {
  const response = await fetchWithTimeout(CJ_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.apiToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query }),
  }, timeoutMs);
  if (response.status === 401 || response.status === 403) {
    throw new ConnectorError('cj', `CJ rechazó el Personal Access Token o el Company ID (HTTP ${response.status}). Si es 403 en productos, puede que aún no estés unido a ningún anunciante.`);
  }
  const raw = await response.text().catch(() => '');
  let payload: Record<string, unknown> | null = null;
  try {
    payload = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    payload = null;
  }
  if (!response.ok || !payload) {
    throw new ConnectorError('cj', `CJ GraphQL respondió HTTP ${response.status}: ${sinSecretos(raw.slice(0, 160))}`);
  }
  const errores = payload.errors as Array<{ message?: string }> | undefined;
  if (Array.isArray(errores) && errores.length) {
    throw new ConnectorError('cj', `CJ GraphQL: ${sinSecretos(errores.map((e) => e?.message ?? 'error').join(' · ').slice(0, 300))}`);
  }
  return (payload.data ?? {}) as Record<string, unknown>;
}

/* ---------------------------- Anunciantes (REST) ---------------------------- */

export interface AnuncianteCJ {
  id: string;
  nombre: string;
  estadoCuenta: string;
  relacion: string;
  categoria: string;
  web: string;
  epc7Dias: number | null;
}

function etiquetaXml(bloque: string, nombre: string): string {
  const m = new RegExp(`<${nombre}>([\\s\\S]*?)</${nombre}>`, 'i').exec(bloque);
  return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

/** Parser mínimo del XML de Advertiser Lookup (exportado para pruebas). */
export function parsearAnunciantesCJ(xml: string): AnuncianteCJ[] {
  const bloques = xml.match(/<advertiser>[\s\S]*?<\/advertiser>/gi) ?? [];
  return bloques.map((b) => ({
    id: etiquetaXml(b, 'advertiser-id'),
    nombre: etiquetaXml(b, 'advertiser-name'),
    estadoCuenta: etiquetaXml(b, 'account-status'),
    relacion: etiquetaXml(b, 'relationship-status'),
    categoria: etiquetaXml(b, 'child') || etiquetaXml(b, 'parent') || etiquetaXml(b, 'primary-category'),
    web: etiquetaXml(b, 'program-url'),
    epc7Dias: numero(etiquetaXml(b, 'seven-day-epc')) ?? null,
  })).filter((a) => a.id && a.nombre);
}

/** Anunciantes unidos del publisher (información de programa y categoría). */
export async function listarAnunciantesCJ(): Promise<{ ok: boolean; motivo: string; anunciantes: AnuncianteCJ[] }> {
  const creds = resolveCreds();
  if (!creds) return { ok: false, motivo: 'Faltan Website ID, Personal Access Token o Company ID de CJ.', anunciantes: [] };
  const url = `${CJ_ADVERTISER_LOOKUP_URL}?requestor-cid=${encodeURIComponent(creds.companyId)}&advertiser-ids=joined`;
  try {
    const response = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${creds.apiToken}`, Accept: 'application/xml' } }, 15000);
    if (!response.ok) return { ok: false, motivo: `CJ Advertiser Lookup respondió HTTP ${response.status}.`, anunciantes: [] };
    const anunciantes = parsearAnunciantesCJ(await response.text());
    return { ok: true, motivo: `${anunciantes.length} anunciantes unidos.`, anunciantes };
  } catch (error) {
    return { ok: false, motivo: `No se pudo contactar con CJ: ${sinSecretos(error instanceof Error ? error.message : error)}`, anunciantes: [] };
  }
}

/**
 * Deep link de CJ («Deep Link Automation»). Sólo es válido para anunciantes
 * que lo tengan habilitado; si no, CJ redirige a su página por defecto.
 * NO VERIFICADO en vivo (ver cabecera).
 */
export function enlaceProfundoCJ(pid: string, urlDestino: string, sid?: string): string | null {
  const destino = texto(urlDestino);
  if (!/^\d+$/.test(texto(pid)) || !/^https?:\/\//i.test(destino)) return null;
  const sidParte = sid ? `/sid/${encodeURIComponent(sid)}` : '';
  return `https://www.anrdoezrs.net/links/${pid}/type/dlg${sidParte}/${destino}`;
}

/* --------------------------------- Conector -------------------------------- */

export class CjConnector implements NetworkConnector {
  readonly networkId = 'cj';

  async validate(): Promise<{ ok: boolean; message: string }> {
    const creds = resolveCreds();
    if (!creds) {
      const message = 'Faltan credenciales obligatorias de CJ (Website ID/PID, Personal Access Token y Company ID/CID).';
      setNetworkStatus(this.networkId, 'error', message);
      registrarEstado(this.networkId, 'sin_configurar', message);
      return { ok: false, message };
    }
    try {
      await llamarGraphQL(creds, `{ products(companyId: ${gql(creds.companyId)}, limit: 1) { totalCount } }`, 10000);
      const message = 'CJ verificado: la API de productos aceptó el token y el Company ID.';
      setNetworkStatus(this.networkId, 'connected', message);
      registrarEstado(this.networkId, 'ok', message);
      return { ok: true, message };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo validar CJ.';
      setNetworkStatus(this.networkId, 'error', message);
      registrarEstado(this.networkId, /rechaz/i.test(message) ? 'credenciales_rechazadas' : 'error', message);
      return { ok: false, message };
    }
  }

  async searchCanonical(params: UnifiedSearchParams): Promise<CanonicalAffiliateProduct[]> {
    const mercado = normalizarMercado(params.mercado ?? MERCADO_POR_DEFECTO);
    const creds = resolveCreds();
    if (!creds) {
      registrarEstado(this.networkId, 'sin_configurar', 'Faltan Website ID, Personal Access Token o Company ID de CJ.', { mercado });
      throw new ConnectorError(this.networkId, 'CJ no está conectado. Añade sus credenciales primero.');
    }
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
    const query = consultaProductosCJ({
      companyId: creds.companyId,
      pid: creds.websiteId,
      keywords: params.query ? params.query.split(/\s+/) : [],
      limit,
      offset: params.page && params.page > 1 ? (params.page - 1) * limit : 0,
    });
    let data: Record<string, unknown>;
    try {
      data = await llamarGraphQL(creds, query);
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'Error de CJ.';
      registrarEstado(this.networkId, /rechaz/i.test(motivo) ? 'credenciales_rechazadas' : 'error', motivo, { mercado });
      throw error;
    }
    const lista = ((data.products as { resultList?: CjProducto[] } | undefined)?.resultList ?? []);
    let sinEnlace = 0;
    let otroPais = 0;
    const productos: CanonicalAffiliateProduct[] = [];
    for (const item of lista) {
      const producto = normalizarProductoCJ(item, mercado);
      if (!producto) {
        sinEnlace += 1;
        continue;
      }
      // Sólo productos dirigidos al mercado pedido (o sin país declarado)
      if (producto.envioAMercado === false) {
        otroPais += 1;
        continue;
      }
      if (params.minPrice != null && producto.price < params.minPrice) continue;
      if (params.maxPrice != null && producto.price > params.maxPrice) continue;
      productos.push(producto);
    }
    const detalle = [`${productos.length} productos para ${mercado}`];
    if (sinEnlace) detalle.push(`${sinEnlace} descartados sin enlace/precio`);
    if (otroPais) detalle.push(`${otroPais} de otro país`);
    registrarEstado(this.networkId, productos.length ? 'ok' : 'sin_resultados', `${detalle.join('; ')}.`, { mercado, total: productos.length });
    return productos;
  }

  /** Nunca devuelve muestras: sin datos reales → lista vacía. */
  async search(params: UnifiedSearchParams): Promise<UnifiedProduct[]> {
    const canonical = await this.searchCanonical(params);
    return canonical.map(canonicalToUnified);
  }
}
