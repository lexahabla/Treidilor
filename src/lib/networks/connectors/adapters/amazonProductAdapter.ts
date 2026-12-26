/**
 * ==============================================================================
 * TREIDILOR - ADAPTADOR AMAZON CREATORS API → CANONICALAFFILIATEPRODUCT
 * ==============================================================================
 * Convierte un producto ya leído (`networks/amazon/items.ts`) al contrato canónico del pipeline. No inventa: sin dato de existencias la
 * disponibilidad es `unknown` (nunca «en stock»), sin importe el precio es 0, y las valoraciones van a 0 (no se leen: Políticas §6(t)).
 * El enlace de afiliado es el que da Amazon, sin tocar sus parámetros.
 * ==============================================================================
 */
import type { CanonicalAffiliateProduct } from '../../types';
import type { ItemAmazon } from '../../amazon/items';

const CONDICION: Record<string, string> = { New: 'Nuevo', Used: 'Usado', Refurbished: 'Reacondicionado' };

export class AmazonProductAdapter {
  constructor(private readonly partnerTag: string) {}

  adapt(items: ItemAmazon[]): CanonicalAffiliateProduct[] {
    return items.map((i) => this.adaptSingle(i)).filter((p): p is CanonicalAffiliateProduct => p !== null);
  }

  adaptSingle(i: ItemAmazon): CanonicalAffiliateProduct | null {
    // Un enlace con la etiqueta de otro no se acepta: la comisión iría a esa cuenta.
    let etiqueta = '';
    try { etiqueta = new URL(i.enlace).searchParams.get('tag') ?? ''; } catch { return null; }
    if (etiqueta !== this.partnerTag) return null;
    const precio = i.precio ?? 0;
    const original = precio && i.precioAnterior && i.precioAnterior > precio ? i.precioAnterior : precio;
    const specs: Record<string, string> = {};
    if (i.grupo) specs['Grupo de producto'] = i.grupo;
    if (i.condicion && i.condicion !== 'Unknown') specs['Estado'] = CONDICION[i.condicion] ?? i.condicion;
    i.caracteristicas.slice(0, 5).forEach((c, n) => { specs[`Característica ${n + 1}`] = c; });
    return {
      network: 'amazon', externalId: i.asin, affiliateUrl: i.enlace, directUrl: `https://www.amazon.es/dp/${i.asin}`,
      title: i.titulo, description: i.caracteristicas.slice(0, 5).join(' · '),
      price: precio, originalPrice: original, currency: i.moneda ?? 'EUR', discountPercentage: original > precio ? Math.round(((original - precio) / original) * 10_000) / 100 : 0,
      inStock: i.disponibilidad === 'in_stock', availability: i.disponibilidad,
      commissionRate: 0, estimatedCommission: 0, // la API no informa de la comisión
      category: i.grupo ?? 'Amazon', brand: i.marca, merchantName: i.vendedor ?? 'Amazon', merchantId: i.vendedorId,
      rating: 0, reviewCount: 0,
      mainImage: i.imagen ?? '', extraImages: i.imagenes,
      technicalSpecs: Object.keys(specs).length ? specs : undefined,
      syncedAt: new Date().toISOString(),
    };
  }
}
