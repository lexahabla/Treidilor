/**
 * ==============================================================================
 * TREIDILOR - ADAPTADOR AMAZON CREATORS API → CANONICALAFFILIATEPRODUCT
 * ==============================================================================
 * Convierte un producto ya leído (`networks/amazon/items.ts`) al contrato canónico del pipeline. No inventa: sin dato de existencias la
 * disponibilidad es `unknown` (nunca «en stock»), sin importe el precio es 0 («no indicado» en todo el panel), sin vendedor declarado no se
 * atribuye a Amazon, y las valoraciones van a 0 (no se leen: Políticas §6(t)). Plataforma (`marketplaceOrigen`), vendedor
 * (`merchantName`/`merchantId`) y quien envía son datos distintos: el último no lo da la API.
 * El enlace de afiliado es el que da Amazon, sin tocar sus parámetros.
 * ==============================================================================
 */
import type { CanonicalAffiliateProduct } from '../../types';
import { masBarataRecibida, type ItemAmazon, type OfertaAmazon } from '../../amazon/items';

const CONDICION: Record<string, string> = { New: 'Nuevo', Used: 'Usado', Refurbished: 'Reacondicionado' };
const RESTRICCION = { suscripcion: 'sólo con suscripción', prime: 'sólo clientes Prime', map: 'precio visible sólo en Amazon' } as const;
const PLAZO: Record<string, string> = { PREORDER: 'reserva', LEADTIME: 'bajo pedido', AVAILABLE_DATE: 'disponible más adelante', IN_STOCK_SCARCE: 'quedan pocas unidades' };

const importe = (o: OfertaAmazon): string => (o.precio === undefined ? 'precio no indicado' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: o.moneda ?? 'EUR' }).format(o.precio));
const describir = (o: OfertaAmazon): string => [
  importe(o), CONDICION[o.condicion ?? ''] ?? 'condición no indicada', `vendedor: ${o.vendedor ?? 'no indicado'}`,
  o.disponibilidad === 'out_of_stock' ? 'agotada' : PLAZO[o.tipoDisponibilidad ?? ''], o.restringida && RESTRICCION[o.restringida],
].filter(Boolean).join(' · ');

/** Filas de detalle de las ofertas. Caducan con el precio: sus nombres están en `EXTRA_DE_OFERTA` (utils/aliCatalogFilters.ts). */
function filasDeOfertas(ofertas: OfertaAmazon[]): Record<string, string> {
  if (!ofertas.length) return {};
  const destacada = ofertas.find((o) => o.destacada);
  const nueva = masBarataRecibida(ofertas, 'New');
  const usada = masBarataRecibida(ofertas, 'Used');
  return {
    ...(destacada ? { 'Oferta destacada': describir(destacada) } : { 'Oferta mostrada': `${describir(ofertas[0])} (Amazon no ha señalado ninguna como destacada)` }),
    ...(nueva && ofertas.length > 1 ? { 'Nueva más barata recibida': describir(nueva) } : {}),
    ...(usada ? { 'Usada más barata recibida': describir(usada) } : {}),
    'Ofertas recibidas': `${ofertas.length} (la API no garantiza que estén todas: no es el mínimo de Amazon)`,
    'Envío y operador logístico': 'No los indica la API',
  };
}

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
    i.caracteristicas.slice(0, 5).forEach((c, n) => { specs[`Característica ${n + 1}`] = c; });
    return {
      network: 'amazon', externalId: i.asin, affiliateUrl: i.enlace, directUrl: `https://www.amazon.es/dp/${i.asin}`,
      title: i.titulo, description: i.caracteristicas.slice(0, 5).join(' · '),
      price: precio, originalPrice: original, currency: i.moneda ?? 'EUR', discountPercentage: original > precio ? Math.round(((original - precio) / original) * 10_000) / 100 : 0,
      inStock: i.disponibilidad === 'in_stock', availability: i.disponibilidad,
      commissionRate: 0, estimatedCommission: 0, // 0 = no informada (la API no la da); `canonicalToUnified` la deja sin valor
      category: i.grupo ?? 'Amazon', brand: i.marca, merchantName: i.vendedor ?? '', merchantId: i.vendedorId,
      rating: 0, reviewCount: 0,
      mainImage: i.imagen ?? '', extraImages: i.imagenes,
      technicalSpecs: Object.keys(specs).length ? specs : undefined,
      extra: { ...(i.condicion ? { Estado: CONDICION[i.condicion] ?? i.condicion } : {}), ...filasDeOfertas(i.ofertas) },
      syncedAt: new Date().toISOString(),
    };
  }
}
