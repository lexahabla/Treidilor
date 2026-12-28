/**
 * ==============================================================================
 * TREIDILOR - TIPOS DEL MÓDULO MULTI-CATÁLOGO DE AFILIACIÓN
 * ==============================================================================
 */

/** Campos de credencial que admite una red */
export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
  required: boolean;
  placeholder?: string;
  /** Lista cerrada de valores (no secretos). El primero es el valor por defecto. */
  options?: Array<{ value: string; label: string }>;
}

/** Definición estática de una red de afiliación */
export interface NetworkDefinition {
  id: string;
  name: string;
  region: string;
  color: string;
  description: string;
  docUrl: string;
  fields: CredentialField[];
}

/** Estado de conexión de una red */
/** `limited`: las credenciales valen, pero la red todavía no da acceso (Amazon: faltan ventas cualificadas). */
export type NetworkStatus = 'connected' | 'pending' | 'limited' | 'error';

/** Vista pública de una red (sin secretos) */
export interface NetworkView {
  id: string;
  name: string;
  region: string;
  color: string;
  description: string;
  docUrl: string;
  fields: Array<CredentialField & { hasValue: boolean; value?: string }>;
  status: NetworkStatus;
  statusDetail?: string;
  validatedAt?: string;
}

/**
 * Comisión que CABRÍA esperar cuando la red no la da por producto (Amazon). Es una estimación con la tarifa pública: ni la confirma la red
 * ni sustituye a la comisión de los informes (`ventasAfiliados`). Con varias tarifas posibles se da el intervalo, no un punto medio.
 */
export interface ComisionEstimada {
  estado: 'estimada' | 'intervalo' | 'no_disponible';
  pctMin?: number;
  pctMax?: number;
  /** Sobre el precio sin IVA. Sin precio vigente no hay importe. */
  eurMin?: number;
  eurMax?: number;
  /** Tipos de IVA que pueden corresponder a esa categoría (nunca un 21 % supuesto para todo). */
  ivaMin?: number;
  ivaMax?: number;
  /** Filas de la tarifa oficial que se han considerado, con su nombre literal. */
  categorias: string[];
  /** «Alta» no existe a propósito: la categoría que paga la decide la red al liquidar. */
  confianza?: 'media' | 'baja';
  motivo: string;
  fuente: string;
  /** Día en que se leyó la tarifa (AAAA-MM-DD). */
  consultada: string;
}

/** Datos comerciales con su procedencia. En un contenido temporal caducan con la oferta (`ofertaCaducaEn`). */
export interface DatosComerciales {
  /** `referencia`: con qué precio se compara, tal como lo llama la red. */
  descuento?: { pct: number; origen: 'oficial' | 'calculado'; referencia: string };
  comision?: ComisionEstimada;
  /** Puesto en los más vendidos de la red (1 = el que más). No son unidades ni ventas de TREIDILOR. */
  puesto?: { general?: number; categoria?: { nombre: string; puesto: number } };
}

/** Producto normalizado devuelto por cualquier conector */
export interface UnifiedProduct {
  network: string;
  externalId: string;
  title: string;
  description: string;
  price: number;
  originalPrice?: number;
  currency: string;
  image: string;
  /** Galería completa de imágenes del producto (todas las fotos disponibles de la red). */
  gallery?: string[];
  category: string;
  productUrl: string;
  /** Marca/fabricante cuando la red la declara. */
  brand?: string;
  commissionRate?: number;
  commissionAmount?: number;
  rating?: number;
  reviewsCount?: number;
  popularity?: number;
  /** Visitas del producto cuando la red las facilita (AliExpress no las da). */
  visits?: number;
  inStock: boolean;
  /** Disponibilidad declarada; `unknown` = la fuente no la informa (ni «en stock» ni «agotado»). */
  availability?: 'in_stock' | 'out_of_stock' | 'unknown';
  /** Contenido temporal (ver `CanonicalAffiliateProduct.caducaEn`): sólo para enseñarlo en el panel, nunca se guarda. */
  caducaEn?: string;
  /** Hasta cuándo valen el precio, la disponibilidad y el vendedor de un contenido temporal (Amazon: 1 h). */
  ofertaCaducaEn?: string;
  shippingInfo?: string;
  /** Días de envío declarados por la red (cuando no vienen en `extra`). */
  shippingDays?: number;
  /**
   * Fecha ISO en que el producto entró por primera vez en la caché del catálogo.
   * La fija `syncAliCatalog` (ver `lib/aliCatalogMerge.ts`); los conectores no la
   * rellenan. Permite ordenar el catálogo por novedad («Fecha de alta»).
   */
  firstSeenAt?: string;
  estimated: boolean;
  comercial?: DatosComerciales;
  /** Datos extra de la red (tienda, ventas, alcance, descuento, enlace de afiliado…). */
  extra?: Record<string, string | number | boolean | null>;
}

/**
 * Contrato de datos único de producto de afiliación.
 * Todas las redes (AliExpress, eBay, Amazon…) normalizan su entrada a esta
 * interfaz antes de entrar en el pipeline de catálogo.
 */
export interface CanonicalAffiliateProduct {
  network: 'aliexpress' | 'ebay' | 'amazon' | string;
  externalId: string;
  affiliateUrl: string;
  directUrl: string;

  title: string;
  description: string;
  editorialSummary?: string;
  price: number;
  originalPrice: number;
  currency: string;
  discountPercentage: number;
  inStock: boolean;
  /**
   * Disponibilidad declarada por la fuente. `unknown` = la fuente NO la informa
   * (no equivale a «agotado» ni a «en stock»). Si falta, se asume el valor de
   * `inStock` como hasta ahora.
   */
  availability?: 'in_stock' | 'out_of_stock' | 'unknown';

  commissionRate: number;
  estimatedCommission: number;
  /** Comisión extra de campaña Hot (%), cuando la red la declara (AliExpress). */
  hotCommissionRate?: number;
  epc?: number;

  category: string;
  subCategory?: string;
  brand?: string;
  merchantName: string;
  merchantId?: string;

  rating: number;
  reviewCount: number;
  /** Ventas o alcance reciente cuando la red lo publica (p. ej. AliExpress `lastest_volume`). */
  sales?: number;

  mainImage: string;
  extraImages: string[];

  technicalSpecs?: Record<string, string>;
  pros?: string[];
  cons?: string[];
  conversionScore?: number;
  historicalLow?: boolean;
  guarantee?: string;

  /** Marca datos de muestra/respaldo (p. ej. fallback anti-503). Nunca se ingieren en el catálogo real. */
  estimated?: boolean;

  /**
   * Datos adicionales de la red que no encajan en el esquema (p. ej. visitas,
   * vídeo, claves legadas de una caché antigua). Se conservan en la persistencia
   * canónica y se vuelcan al `extra` de UnifiedProduct al proyectar para la UI.
   */
  extra?: Record<string, string | number | boolean | null>;

  /**
   * Fecha ISO en que el producto entró por primera vez en la caché del catálogo
   * (equivalente canónico de `UnifiedProduct.firstSeenAt`; lo fija
   * `stampFirstSeen` en cada sync).
   */
  firstSeenAt?: string;

  /* ---- Mercado y origen (opcionales: no rompen cachés ni llamantes) ---- */
  /** País ISO-3166 alfa-2 del mercado de venta consultado (ES por defecto). */
  mercado?: string;
  /** Marketplace/sitio de origen de la oferta (p. ej. `EBAY_DE`, `www.amazon.es`, `aliexpress`). */
  marketplaceOrigen?: string;
  /** País donde está el artículo/vendedor cuando la red lo informa (eBay `itemLocation.country`). */
  paisOrigen?: string;
  /** ¿Envía al país del mercado? `true` confirmado, `false` no, `null` desconocido. */
  envioAMercado?: boolean | null;
  /** Anunciante/programa (Awin, CJ, Admitad) cuando difiere de la tienda. */
  anunciante?: string;
  /** Categoría tal y como la declara el origen (sin inventar). `null` si no la declara. */
  categoriaOrigen?: string | null;
  /** Id oficial de esa categoría en la red de origen (AliExpress: segundo nivel; eBay: categoryId). */
  categoriaOrigenId?: string | null;

  comercial?: DatosComerciales;

  syncedAt: string;
  /** Fecha ISO a partir de la cual el contenido NO se puede conservar (Amazon Creators API: 24 h). La caché de afiliados lo descarta. */
  caducaEn?: string;
  ofertaCaducaEn?: string;
}

/** Parámetros de búsqueda unificada */
export interface UnifiedSearchParams {
  query?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  minCommission?: number;
  minRating?: number;
  inStockOnly?: boolean;
  networks?: string[];
  sortBy?: 'commission' | 'price_asc' | 'price_desc' | 'rating' | 'popularity';
  limit?: number;
  /** Página de resultados, desde 1. */
  page?: number;
  /** Quién pide la búsqueda. Amazon exige un permiso distinto para cada uso (`amazon/puertas.ts`); sin valor = sincronización masiva. */
  uso?: 'manual' | 'descubrimiento';
  /** Subcategoría de TREIDILOR (id de `taxonomia/arbol.ts`) para la que se busca: cada red la traduce a su departamento, si lo conoce. */
  subcategoria?: string;
  /**
   * País ISO-3166 alfa-2 del comprador/mercado de venta. Sin valor = `ES`
   * (comportamiento histórico). Cada conector lo traduce a su parámetro
   * oficial (eBay marketplace + deliveryCountry, AliExpress ship_to_country…).
   */
  mercado?: string;
  /** eBay: filtra por país donde está el artículo (`itemLocationCountry`). */
  paisOrigen?: string;
  /**
   * SOLO UI: si es `true`, `search()` puede devolver filas de muestra
   * (`estimated: true`) cuando la red no tiene datos. Nunca se usa en catálogo
   * ni automatización; por defecto, sin datos reales → lista vacía.
   */
  muestrasUI?: boolean;
  /** El conector comunica aquí el total de resultados que declara la red para la búsqueda, si lo da. */
  alResponder?: (info: { total: number | null }) => void;
}

/** Resultado por red (incluye errores parciales) */
export interface NetworkSearchResult {
  network: string;
  ok: boolean;
  message?: string;
  products: UnifiedProduct[];
}

/** Respuesta agregada del buscador global */
export interface UnifiedSearchResponse {
  success: boolean;
  query: UnifiedSearchParams;
  total: number;
  results: UnifiedProduct[];
  byNetwork: NetworkSearchResult[];
  searchedAt: string;
}
