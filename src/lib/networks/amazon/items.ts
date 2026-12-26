/**
 * TREIDILOR — AMAZON CREATORS API · LECTURA DE UN PRODUCTO (`Item`)
 * Única lectura del formato oficial (camelCase + OffersV2). Un dato ausente queda ausente: no se supone precio, existencias ni vendedor. No
 * se leen reseñas ni estrellas (Políticas §6(t)). Las imágenes son ENLACES de Amazon: aquí no se descarga nada.
 */
type Any = Record<string, any>;

export type DisponibilidadAmazon = 'in_stock' | 'out_of_stock' | 'unknown';
export interface ItemAmazon {
  asin: string;
  titulo: string;
  /** `detailPageURL` tal cual: Amazon atribuye las ventas a la API por sus parámetros. */
  enlace: string;
  marca?: string;
  caracteristicas: string[];
  grupo?: string;
  imagen?: string;
  imagenes: string[];
  precio?: number;
  moneda?: string;
  precioAnterior?: number;
  disponibilidad: DisponibilidadAmazon;
  condicion?: string;
  vendedor?: string;
  vendedorId?: string;
  posicionVentas?: number;
}

/** Recursos mínimos por uso (pedir menos es más rápido y evita guardar lo que no hace falta). */
export const RECURSOS = {
  comprobacion: ['itemInfo.title'],
  /** Ficha SIN precio (política M1). */
  ficha: ['itemInfo.title', 'itemInfo.byLineInfo', 'itemInfo.features', 'itemInfo.classifications', 'images.primary.large', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner', 'offersV2.listings.merchantInfo'],
  oferta: ['itemInfo.title', 'offersV2.listings.price', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner', 'offersV2.listings.merchantInfo'],
  /** Los que ya pedía el ciclo comercial, más la oferta destacada (la usaba para elegir, sin pedirla). */
  ciclo: ['itemInfo.title', 'itemInfo.byLineInfo', 'itemInfo.features', 'images.primary.large', 'offersV2.listings.price', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner', 'offersV2.listings.merchantInfo', 'browseNodeInfo.websiteSalesRank'],
} as const;

const texto = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const https = (v: unknown): string | undefined => (/^https:\/\//.test(texto(v)) ? texto(v) : undefined);
const positivo = (v: unknown): number | undefined => { const n = typeof v === 'number' ? v : NaN; return Number.isFinite(n) && n > 0 ? n : undefined; };

export function leerItem(x: Any): ItemAmazon | null {
  const asin = texto(x?.asin);
  const titulo = texto(x?.itemInfo?.title?.displayValue);
  const enlace = texto(x?.detailPageURL);
  if (!/^[A-Z0-9]{10}$/.test(asin) || !titulo || !/^https:\/\/www\.amazon\.es\//.test(enlace)) return null;
  const ofertas: Any[] = Array.isArray(x?.offersV2?.listings) ? x.offersV2.listings : [];
  const l = ofertas.find((o) => o?.isBuyBoxWinner) ?? ofertas[0];
  const tipo = texto(l?.availability?.type).replace(/ /g, '_');
  const imagen = https(x?.images?.primary?.large?.url) ?? https(x?.images?.primary?.medium?.url);
  const variantes = (Array.isArray(x?.images?.variants) ? x.images.variants : []).map((v: Any) => https(v?.large?.url) ?? https(v?.medium?.url)).filter((u: string | undefined): u is string => Boolean(u) && u !== imagen);
  return {
    asin, titulo, enlace,
    marca: texto(x?.itemInfo?.byLineInfo?.brand?.displayValue) || texto(x?.itemInfo?.byLineInfo?.manufacturer?.displayValue) || undefined,
    caracteristicas: (Array.isArray(x?.itemInfo?.features?.displayValues) ? x.itemInfo.features.displayValues : []).map(texto).filter(Boolean),
    grupo: texto(x?.itemInfo?.classifications?.productGroup?.displayValue) || undefined,
    imagen, imagenes: [...new Set<string>(variantes)],
    precio: positivo(l?.price?.money?.amount), moneda: texto(l?.price?.money?.currency) || undefined, precioAnterior: positivo(l?.price?.savingBasis?.money?.amount),
    disponibilidad: tipo === 'IN_STOCK' || tipo === 'IN_STOCK_SCARCE' ? 'in_stock' : tipo === 'OUT_OF_STOCK' || tipo === 'UNAVAILABLE' ? 'out_of_stock' : 'unknown',
    condicion: texto(l?.condition?.value) || undefined,
    vendedor: texto(l?.merchantInfo?.name) || undefined, vendedorId: texto(l?.merchantInfo?.id) || undefined,
    posicionVentas: positivo(x?.browseNodeInfo?.websiteSalesRank?.salesRank),
  };
}
