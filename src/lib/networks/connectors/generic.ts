/**
 * ==============================================================================
 * TREIDILOR - CONECTOR GENÉRICO
 * ==============================================================================
 * Conector para las redes registradas SIN API oficial cableada (Tradedoubler,
 * Kwanko, Etsy, Webgains, Partnerize, Rakuten y afiliados creados en el panel).
 * Comprueba que los campos obligatorios tengan valor, pero NO busca productos:
 *  - `searchCanonical()` devuelve SIEMPRE `[]` + estado `sin_conector`
 *    (antes devolvía muestras que build-catalog podía ingerir).
 *  - `search()` sólo devuelve filas de muestra (`estimated: true`) si la UI las
 *    pide con `muestrasUI: true`; por defecto, `[]`.
 * CJ y Admitad ya tienen conector real (connectors/cj.ts, connectors/admitad.ts).
 *
 * Para promover una red a conector real: crea connectors/<id>.ts con su clase
 * y sustitúyela en CONNECTORS (src/lib/networks/index.ts).
 * ==============================================================================
 */

import { ConnectorError, canonicalToUnified, sampleProducts, type NetworkConnector } from './base';
import { registrarEstado } from '../estado';
import { getCredentialValues, setNetworkStatus } from '../credentials';
import { getNetworkDefinition } from '../registry';
import type { CanonicalAffiliateProduct, UnifiedProduct, UnifiedSearchParams } from '../types';

function seedOf(networkId: string): number {
  return networkId.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) % 97;
}

/** Último recurso si la muestra venía sin URL: nunca un enlace vacío. */
const DEMO_FALLBACK_URL = 'https://example.com/';

function extraText(extra: UnifiedProduct['extra'], key: string): string {
  const value = extra?.[key];
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

/**
 * Convierte una entrada de muestra en un `CanonicalAffiliateProduct` estricto:
 * todos los campos obligatorios reciben un valor seguro (0, '' o el de la
 * muestra) para que ningún consumidor del contrato reciba `undefined`.
 */
function sampleToCanonical(sample: UnifiedProduct): CanonicalAffiliateProduct {
  const price = Number.isFinite(sample.price) && sample.price > 0 ? sample.price : 0;
  const originalPrice = sample.originalPrice && sample.originalPrice > price ? sample.originalPrice : price;
  const discountPercentage = originalPrice > price
    ? Math.round(((originalPrice - price) / originalPrice) * 10000) / 100
    : 0;

  const commissionRate = sample.commissionRate ?? 0;
  const estimatedCommission = sample.commissionAmount
    ?? (price > 0 && commissionRate > 0 ? Math.round(price * (commissionRate / 100) * 100) / 100 : 0);

  const directUrl = sample.productUrl || '';
  const affiliateUrl = extraText(sample.extra, 'Enlace de afiliado') || directUrl;

  const shippingDays = sample.shippingDays
    ?? (extraText(sample.extra, 'Días de envío') ? Number(extraText(sample.extra, 'Días de envío')) : undefined);
  const technicalSpecs: Record<string, string> = {};
  if (shippingDays != null && Number.isFinite(shippingDays)) technicalSpecs['Días de envío'] = String(shippingDays);
  else if (sample.shippingInfo) technicalSpecs['Envío'] = sample.shippingInfo;

  return {
    network: sample.network,
    externalId: sample.externalId || `${sample.network}-demo`,
    affiliateUrl: affiliateUrl || directUrl || DEMO_FALLBACK_URL,
    directUrl: directUrl || affiliateUrl,
    title: sample.title || 'Producto de muestra',
    description: sample.description || sample.title || 'Entrada de prueba pendiente de conectar con la API oficial.',
    price,
    originalPrice,
    currency: sample.currency || 'EUR',
    discountPercentage,
    inStock: sample.inStock !== false,
    commissionRate,
    estimatedCommission,
    category: sample.category || 'General',
    brand: extraText(sample.extra, 'Marca') || undefined,
    merchantName: extraText(sample.extra, 'Tienda') || sample.network,
    merchantId: extraText(sample.extra, 'ID tienda') || undefined,
    rating: Number.isFinite(sample.rating) ? (sample.rating ?? 0) : 0,
    reviewCount: Number.isFinite(sample.reviewsCount) ? (sample.reviewsCount ?? 0) : 0,
    sales: sample.popularity ?? undefined,
    mainImage: sample.image || '',
    extraImages: sample.gallery ?? [],
    technicalSpecs: Object.keys(technicalSpecs).length ? technicalSpecs : undefined,
    estimated: sample.estimated === true,
    syncedAt: new Date().toISOString(),
  };
}

export class GenericConnector implements NetworkConnector {
  constructor(public readonly networkId: string) {}

  async validate(): Promise<{ ok: boolean; message: string }> {
    const definition = getNetworkDefinition(this.networkId);
    const creds = getCredentialValues(this.networkId);
    if (!definition || !creds) {
      const message = 'La red no tiene credenciales almacenadas.';
      setNetworkStatus(this.networkId, 'error', message);
      return { ok: false, message };
    }

    const missing = definition.fields.filter((f) => f.required && !creds[f.key]).map((f) => f.label);
    if (missing.length > 0) {
      const message = `Faltan campos obligatorios: ${missing.join(', ')}.`;
      setNetworkStatus(this.networkId, 'error', message);
      return { ok: false, message };
    }

    // Sin API oficial cableada no se puede verificar nada: se dice tal cual.
    const message = 'Credenciales guardadas, pero esta red no tiene conector oficial: no se validan contra su API ni se importan productos.';
    setNetworkStatus(this.networkId, 'pending', message);
    registrarEstado(this.networkId, 'sin_conector', message);
    return { ok: false, message };
  }

  async search(params: UnifiedSearchParams): Promise<UnifiedProduct[]> {
    const canonical = await this.searchCanonical(params);
    if (canonical.length) return canonical.map(canonicalToUnified);
    // SOLO UI: muestras marcadas `estimated` si el llamante las pide explícitamente
    return params.muestrasUI ? sampleProducts(this.networkId, params, seedOf(this.networkId)) : [];
  }

  /** Muestras canónicas para maquetar (SOLO UI, `estimated: true`). Nunca en catálogo. */
  muestrasCanonicasUI(params: UnifiedSearchParams): CanonicalAffiliateProduct[] {
    return sampleProducts(this.networkId, params, seedOf(this.networkId)).map(sampleToCanonical);
  }

  /**
   * Ruta de catálogo: sin API oficial NO hay productos reales → `[]` + estado.
   * Falta de credenciales → ConnectorError (como antes).
   */
  async searchCanonical(params: UnifiedSearchParams): Promise<CanonicalAffiliateProduct[]> {
    const creds = getCredentialValues(this.networkId);
    if (!creds) {
      registrarEstado(this.networkId, 'sin_configurar', 'La red no tiene credenciales.', { mercado: params.mercado });
      throw new ConnectorError(this.networkId, `${this.networkId} no está conectado. Añade sus credenciales primero.`);
    }
    registrarEstado(this.networkId, 'sin_conector', 'Red sin conector oficial: no se importan productos.', { mercado: params.mercado, total: 0 });
    return [];
  }
}
