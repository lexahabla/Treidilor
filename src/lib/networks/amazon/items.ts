/**
 * TREIDILOR — AMAZON CREATORS API · LECTURA DE UN PRODUCTO (`Item`)
 * Única lectura del formato oficial (camelCase + OffersV2). Un dato ausente queda ausente: no se supone precio, existencias ni vendedor. No
 * se leen reseñas ni estrellas (Políticas §6(t)). Las imágenes son ENLACES de Amazon: aquí no se descarga nada.
 */
type Any = Record<string, any>;

export type DisponibilidadAmazon = 'in_stock' | 'out_of_stock' | 'unknown';
/** Con qué precio compara Amazon (`price.savingBasis`): recomendado (LIST_PRICE), anterior (WAS_PRICE) o el más bajo (LOWEST_PRICE…). */
export interface ReferenciaAmazon { tipo?: string; etiqueta?: string }
/** Categoría de Amazon en la que está el producto, de la raíz a la más concreta, y su puesto de ventas en ella si lo da. */
export interface NodoAmazon { ruta: string[]; puesto?: number }

/** Una oferta recibida (`offersV2.listings[]`). La API no da ni el coste de envío ni quién lo gestiona: no se deducen de «Prime». */
export interface OfertaAmazon {
  /** Oferta destacada (`isBuyBoxWinner`): la que recomienda Amazon, que no tiene por qué ser la más barata. */
  destacada: boolean;
  precio?: number;
  moneda?: string;
  precioAnterior?: number;
  /** `price.savings.percentage`: el ahorro que declara Amazon (entero). */
  ahorroPct?: number;
  referencia?: ReferenciaAmazon;
  disponibilidad: DisponibilidadAmazon;
  /** Tipo oficial tal cual (PREORDER, LEADTIME…): matiza un «unknown». */
  tipoDisponibilidad?: string;
  condicion?: string;
  subcondicion?: string;
  vendedor?: string;
  vendedorId?: string;
  /** Precio que no paga cualquiera: suscripción, exclusivo Prime o con precio mínimo anunciado (MAP). */
  restringida?: 'suscripcion' | 'prime' | 'map';
  /** Texto de disponibilidad, nota del vendedor sobre el estado y límites de unidades por pedido, tal como los da Amazon. */
  aviso?: string;
  nota?: string;
  pedidoMin?: number;
  pedidoMax?: number;
}

/** Un dato técnico tal como lo escribe Amazon. `calculado`: su conversión a unidades métricas, hecha aquí. */
export interface DatoAmazon { id: string; nombre: string; valor: string; calculado?: string }
export interface FotoAmazon { url: string; ancho?: number; alto?: number }

export interface ItemAmazon {
  asin: string;
  /** ASIN del grupo de variantes, si se pide `parentASIN` y Amazon lo da. */
  asinPadre?: string;
  titulo: string;
  /** `detailPageURL` tal cual: Amazon atribuye las ventas a la API por sus parámetros. */
  enlace: string;
  marca?: string;
  /** Color y talla de ESTE ASIN, tal como los da Amazon. */
  variante?: string;
  caracteristicas: string[];
  grupo?: string;
  imagen?: string;
  imagenes: string[];
  /** Todas las fotos con su tamaño, la principal primero. */
  fotos: FotoAmazon[];
  /** Fabricante, modelo, medidas, códigos… Sólo lo que Amazon da (`RECURSOS.completa` lo pide todo). */
  datos: DatoAmazon[];
  precio?: number;
  moneda?: string;
  precioAnterior?: number;
  ahorroPct?: number;
  referencia?: ReferenciaAmazon;
  disponibilidad: DisponibilidadAmazon;
  condicion?: string;
  vendedor?: string;
  vendedorId?: string;
  /** `websiteSalesRank`: puesto en los más vendidos de Amazon.es. Es un ORDEN, no unidades vendidas. */
  posicionVentas?: number;
  /** Categorías reales de Amazon (sin sus nodos promocionales). Sólo si se piden (`RECURSOS.comercial`). */
  nodos: NodoAmazon[];
  /** Todas las ofertas recibidas. Los campos sueltos de arriba son los de la destacada o, si no hay, los de la primera. */
  ofertas: OfertaAmazon[];
}

/** Recursos mínimos por uso (pedir menos es más rápido y evita guardar lo que no hace falta). */
const COMERCIAL = ['browseNodeInfo.browseNodes', 'browseNodeInfo.browseNodes.ancestor', 'browseNodeInfo.browseNodes.salesRank', 'browseNodeInfo.websiteSalesRank'] as const;
export const RECURSOS = {
  comprobacion: ['itemInfo.title'],
  /** Comprobar la conexión: además de responder, ¿llegan los datos que usa la tienda? */
  diagnostico: ['itemInfo.title', 'itemInfo.productInfo', 'parentASIN', 'images.primary.large', 'offersV2.listings.price', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner', 'offersV2.listings.merchantInfo'],
  /** Ficha SIN precio (política M1). */
  ficha: ['itemInfo.title', 'itemInfo.byLineInfo', 'itemInfo.features', 'itemInfo.classifications', 'images.primary.large', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner', 'offersV2.listings.merchantInfo'],
  oferta: ['itemInfo.title', 'itemInfo.productInfo', 'offersV2.listings.price', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner', 'offersV2.listings.merchantInfo', 'offersV2.listings.type', 'offersV2.listings.dealDetails'],
  /** Categoría de Amazon (para estimar la comisión) y puesto en los más vendidos: sólo para la consulta a mano. */
  comercial: COMERCIAL,
  /** Todo lo que la API da de un producto (menos reseñas, que no se leen): al añadirlo o al abrir su ficha en el editor. */
  completa: [
    ...['title', 'byLineInfo', 'classifications', 'contentInfo', 'contentRating', 'externalIds', 'features', 'manufactureInfo', 'productInfo', 'technicalInfo', 'tradeInInfo'].map((r) => `itemInfo.${r}`),
    'parentASIN', 'images.primary.large', 'images.variants.large',
    ...['price', 'availability', 'condition', 'isBuyBoxWinner', 'merchantInfo', 'type', 'dealDetails', 'loyaltyPoints'].map((r) => `offersV2.listings.${r}`),
    ...COMERCIAL,
  ],
  /** Sólo los enlaces a las fotos (presentación temporal, `imagenes.ts`). */
  imagenes: ['itemInfo.title', 'images.primary.large', 'images.variants.large'],
  /** Búsqueda automática: lo justo para saber que se vende; se conserva sólo el ASIN. */
  descubrimiento: ['itemInfo.title', 'offersV2.listings.availability', 'offersV2.listings.condition', 'offersV2.listings.isBuyBoxWinner'],
} as const;

const texto = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const https = (v: unknown): string | undefined => (/^https:\/\//.test(texto(v)) ? texto(v) : undefined);
const positivo = (v: unknown): number | undefined => { const n = typeof v === 'number' ? v : NaN; return Number.isFinite(n) && n > 0 ? n : undefined; };

/** Nodos con los que Amazon agrupa promociones: no son la categoría del producto. */
const PROMOCIONAL = /Merchandising Root|Self Service|Special Features/i;
/** Segundo nivel sin significado propio («Hogar y cocina > Categorías > …»). */
const GENERICO = /^(Categorías|Materias|Productos|Departamentos)$/i;

function leerNodos(info: Any): NodoAmazon[] {
  const nodos: NodoAmazon[] = (Array.isArray(info?.browseNodes) ? info.browseNodes : []).map((n: Any) => {
    const ruta: string[] = [];
    for (let x = n, i = 0; x && i < 20; x = x.ancestor, i++) ruta.unshift(texto(x.displayName) || texto(x.contextFreeName));
    return { ruta: ruta.filter(Boolean), puesto: positivo(n?.salesRank) };
  }).filter((n: NodoAmazon) => n.ruta.length && !n.ruta.some((r) => PROMOCIONAL.test(r)));
  const deCategoria = nodos.filter((n) => GENERICO.test(n.ruta[1] ?? ''));
  return (deCategoria.length ? deCategoria : nodos).map((n) => ({ ...n, ruta: n.ruta.filter((r, i) => i !== 1 || !GENERICO.test(r)) }));
}

/** Las medidas llegan en pulgadas y libras aunque la tienda sea la española: se enseñan como vienen y, aparte, en métrico. */
const UNIDADES: Array<[RegExp, number, string]> = [[/^(pulgadas?|inch(es)?)$/i, 2.54, 'cm'], [/^(libras?|pounds?)$/i, 0.45359237, 'kg'], [/^(onzas?|ounces?)$/i, 28.349523125, 'g'], [/^(pies|foot|feet)$/i, 30.48, 'cm']];
const cifra = (n: number): string => new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(n);
const ETIQUETAS: Record<string, string> = {
  marca: 'Marca', fabricante: 'Fabricante', creditos: 'Autoría', tipo: 'Tipo de producto', grupo: 'Grupo de producto', modelo: 'Modelo', referencia: 'Referencia del fabricante', garantia: 'Garantía',
  color: 'Color', talla: 'Talla o tamaño', unidades: 'Unidades', largo: 'Largo', ancho: 'Ancho', alto: 'Alto', peso: 'Peso', lanzamiento: 'Fecha de lanzamiento', edicion: 'Edición', idiomas: 'Idiomas', paginas: 'Páginas', publicacion: 'Fecha de publicación',
  edad: 'Clasificación por edades', adultos: 'Producto para adultos', formatos: 'Formatos', energia: 'Eficiencia energética', ean: 'EAN', upc: 'UPC', isbn: 'ISBN',
};

function leerDatos(info: Any): DatoAmazon[] {
  const datos: DatoAmazon[] = [];
  const pon = (id: string, v: unknown, calculado?: string) => {
    const valor = Array.isArray(v) ? [...new Set(v.map((x) => texto(typeof x === 'number' ? cifra(x) : x)).filter(Boolean))].join(', ') : typeof v === 'number' ? cifra(v) : texto(v);
    if (valor) datos.push({ id, nombre: ETIQUETAS[id], valor, ...(calculado ? { calculado } : {}) });
  };
  const medida = (id: string, m: Any) => {
    if (typeof m?.displayValue !== 'number') return;
    const u = UNIDADES.find(([re]) => re.test(texto(m.unit)));
    pon(id, `${cifra(m.displayValue)} ${texto(m.unit)}`, u ? `${cifra(m.displayValue * u[1])} ${u[2]}` : undefined);
  };
  const fecha = (v: unknown) => texto(v).slice(0, 10);
  const p = info?.productInfo, f = info?.manufactureInfo, c = info?.contentInfo, l = info?.byLineInfo, k = info?.classifications, t = info?.technicalInfo, e = info?.externalIds, d = p?.itemDimensions;
  pon('marca', l?.brand?.displayValue); pon('fabricante', l?.manufacturer?.displayValue);
  pon('creditos', (Array.isArray(l?.contributors) ? l.contributors : []).map((x: Any) => [texto(x?.name), texto(x?.role)].filter(Boolean).join(' · ')));
  pon('modelo', f?.model?.displayValue); pon('referencia', f?.itemPartNumber?.displayValue);
  pon('tipo', k?.binding?.displayValue); pon('grupo', k?.productGroup?.displayValue);
  pon('color', p?.color?.displayValue); pon('talla', p?.size?.displayValue); pon('unidades', p?.unitCount?.displayValue);
  medida('largo', d?.length); medida('ancho', d?.width); medida('alto', d?.height); medida('peso', d?.weight);
  pon('garantia', f?.warranty?.displayValue); pon('energia', t?.energyEfficiencyClass?.displayValue); pon('formatos', t?.formats?.displayValues);
  pon('edicion', c?.edition?.displayValue); pon('idiomas', (Array.isArray(c?.languages?.displayValues) ? c.languages.displayValues : []).map((x: Any) => x?.displayValue)); pon('paginas', c?.pagesCount?.displayValue);
  pon('publicacion', fecha(c?.publicationDate?.displayValue)); pon('lanzamiento', fecha(p?.releaseDate?.displayValue));
  pon('edad', info?.contentRating?.audienceRating?.displayValue); if (p?.isAdultProduct?.displayValue === true) pon('adultos', 'Sí');
  pon('ean', e?.eans?.displayValues); pon('upc', e?.upcs?.displayValues); pon('isbn', e?.isbns?.displayValues);
  return datos;
}

function leerFotos(imagenes: Any): FotoAmazon[] {
  const fotos = [imagenes?.primary, ...(Array.isArray(imagenes?.variants) ? imagenes.variants : [])].flatMap((v: Any): FotoAmazon[] => {
    const f = https(v?.large?.url) ? v.large : v?.medium, url = https(f?.url);
    return url ? [{ url, ancho: positivo(f.width), alto: positivo(f.height) }] : [];
  });
  return fotos.filter((f, i) => fotos.findIndex((x) => x.url === f.url) === i);
}

function leerOferta(l: Any): OfertaAmazon {
  const tipo = texto(l?.availability?.type).replace(/ /g, '_');
  const acceso = texto(l?.dealDetails?.accessType);
  const conocido = (v: unknown) => { const t = texto(v); return t && t !== 'Unknown' ? t : undefined; };
  const map = l?.violatesMAP === true; // el fabricante no deja enseñar el importe fuera de Amazon
  return {
    destacada: l?.isBuyBoxWinner === true,
    precio: map ? undefined : positivo(l?.price?.money?.amount), moneda: texto(l?.price?.money?.currency) || undefined, precioAnterior: positivo(l?.price?.savingBasis?.money?.amount),
    ahorroPct: map ? undefined : positivo(l?.price?.savings?.percentage),
    referencia: l?.price?.savingBasis ? { tipo: texto(l.price.savingBasis.savingBasisType) || undefined, etiqueta: texto(l.price.savingBasis.savingBasisTypeLabel).replace(/\s*:$/, '') || undefined } : undefined,
    disponibilidad: tipo === 'IN_STOCK' || tipo === 'IN_STOCK_SCARCE' ? 'in_stock' : tipo === 'OUT_OF_STOCK' || tipo === 'UNAVAILABLE' ? 'out_of_stock' : 'unknown',
    tipoDisponibilidad: tipo && tipo !== 'UNKNOWN' ? tipo : undefined,
    condicion: conocido(l?.condition?.value), subcondicion: conocido(l?.condition?.subCondition),
    vendedor: texto(l?.merchantInfo?.name) || undefined, vendedorId: texto(l?.merchantInfo?.id) || undefined,
    restringida: map ? 'map' : /SUBSCRIBE/.test(texto(l?.type)) ? 'suscripcion' : /PRIME/.test(acceso) ? 'prime' : undefined,
    aviso: texto(l?.availability?.message) || undefined, nota: texto(l?.condition?.conditionNote) || undefined,
    pedidoMin: positivo(l?.availability?.minOrderQuantity), pedidoMax: positivo(l?.availability?.maxOrderQuantity),
  };
}

/**
 * La más barata de esa condición ENTRE LAS RECIBIDAS. La API no da el mínimo del producto (OffersV2 no tiene el resumen de la versión
 * anterior), así que esto nunca es «el precio más bajo de Amazon»: quien lo enseñe tiene que decirlo.
 */
export function masBarataRecibida(ofertas: OfertaAmazon[], condicion: 'New' | 'Used'): OfertaAmazon | undefined {
  const validas = ofertas.filter((o) => o.condicion === condicion && o.precio !== undefined && !o.restringida && o.disponibilidad !== 'out_of_stock');
  if (new Set(validas.map((o) => o.moneda)).size > 1) return undefined; // importes en monedas distintas no se comparan
  return validas.reduce<OfertaAmazon | undefined>((m, o) => (!m || o.precio! < m.precio! ? o : m), undefined);
}

export function leerItem(x: Any): ItemAmazon | null {
  const asin = texto(x?.asin);
  const titulo = texto(x?.itemInfo?.title?.displayValue);
  const enlace = texto(x?.detailPageURL);
  if (!/^[A-Z0-9]{10}$/.test(asin) || !titulo || !/^https:\/\/www\.amazon\.es\//.test(enlace)) return null;
  const ofertas: OfertaAmazon[] = (Array.isArray(x?.offersV2?.listings) ? x.offersV2.listings : []).map(leerOferta);
  const principal = ofertas.find((o) => o.destacada) ?? ofertas[0];
  const imagen = https(x?.images?.primary?.large?.url) ?? https(x?.images?.primary?.medium?.url);
  const fotos = leerFotos(x?.images);
  return {
    asin, titulo, enlace,
    asinPadre: /^[A-Z0-9]{10}$/.test(texto(x?.parentASIN)) ? texto(x.parentASIN) : undefined,
    marca: texto(x?.itemInfo?.byLineInfo?.brand?.displayValue) || texto(x?.itemInfo?.byLineInfo?.manufacturer?.displayValue) || undefined,
    variante: [x?.itemInfo?.productInfo?.color, x?.itemInfo?.productInfo?.size].map((v) => texto(v?.displayValue)).filter(Boolean).join(' · ') || undefined,
    caracteristicas: (Array.isArray(x?.itemInfo?.features?.displayValues) ? x.itemInfo.features.displayValues : []).map(texto).filter(Boolean),
    grupo: texto(x?.itemInfo?.classifications?.productGroup?.displayValue) || undefined,
    imagen, imagenes: fotos.map((f) => f.url).filter((u) => u !== imagen), fotos,
    datos: leerDatos(x?.itemInfo),
    precio: principal?.precio, moneda: principal?.moneda, precioAnterior: principal?.precioAnterior,
    ahorroPct: principal?.ahorroPct, referencia: principal?.referencia,
    disponibilidad: principal?.disponibilidad ?? 'unknown', condicion: principal?.condicion,
    vendedor: principal?.vendedor, vendedorId: principal?.vendedorId,
    ofertas,
    nodos: leerNodos(x?.browseNodeInfo),
    posicionVentas: positivo(x?.browseNodeInfo?.websiteSalesRank?.salesRank),
  };
}
