/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · CANDIDATOS (caché de afiliados → `Candidato`)
 * ==============================================================================
 * Convierte los productos DESCUBIERTOS de `affiliate-catalog.json` en candidatos
 * del contrato, SIN llamadas de red ni IA:
 *   - identificador de fuente (formato por red, coherente con su URL), GTIN con
 *     dígito de control (si lo hay);
 *   - enlace de afiliado presente y con seguimiento reconocible para su red
 *     (`hasAffiliateTracking` de purchaseUrl.ts), del dominio de su red;
 *   - imagen https, precio > 0 y moneda coherente con el mercado;
 *   - MERCADO = país de VENTA derivado del propio dato (dominio del anuncio o
 *     campo explícito del conector). Nunca se reasigna: un anuncio de ebay.de es
 *     DE; un vendedor alemán en ebay.es se vende en ES pero su ubicación (DE) se
 *     conserva en `atributos.paisArticulo` y su envío a ES queda «no verificado»;
 *   - disponibilidad; segunda mano/abierto → descartado;
 *   - productos de muestra (`estimated`) → descartados SIEMPRE;
 *   - duplicados: dentro de la caché (misma clave) y frente al catálogo por
 *     identidad FUERTE (red + `normalizeSourceId`, ofertas guardadas incluidas);
 *     lo eliminado por el administrador nunca se reofrece (`deletedIdentity`).
 *     Nunca se fusionan productos por parecido de título: las ofertas de la
 *     misma referencia en otras redes/comercios son candidatos SEPARADOS.
 * Estados: descartado (dato inválido o prohibido) · revision (dato válido pero
 * no verificable: decide una persona) · valido · publicado (ya está en el
 * catálogo público, products.json).
 * ==============================================================================
 */
import { anuncianteExcluido } from '../comercio/anunciantes';
import type { CanonicalAffiliateProduct } from '../networks/types';
import type { Product } from '../productStore';
import { normalizeSourceId, parseEbayItemId } from '../offerIdentity';
import { extractSourceId, canonicalProductUrl } from '../curation';
import { contradictionOfOffer } from '../comparableOffers';
import { hasAffiliateTracking } from '../purchaseUrl';
import { validGtin, cleanText } from '../jsonImport/normalize';
import { getOffers } from '../jsonImport/engine';
import { detectNetworkId } from '../productNetwork';
import { isSecondHand } from '../../utils/aliCatalogFilters';
import type { DeletedSnapshot } from '../deletedIdentity';
import { matchDeletedProduct } from '../deletedIdentity';
import type { Candidato, ResultadoClasificacion } from './tipos';
import type { Clasificador } from './clasificacion';
import type { Correccion } from './memoria';
import { comprobarFeed } from './comprobacion';

type Any = Record<string, any>;

/* ───────────────────────────── MERCADO ───────────────────────────── */

const TLD_PAIS: Record<string, string> = {
  es: 'ES', de: 'DE', fr: 'FR', it: 'IT', nl: 'NL', be: 'BE', at: 'AT', ie: 'IE', pt: 'PT', pl: 'PL', ch: 'CH',
  uk: 'GB', 'co.uk': 'GB', com: 'US', ca: 'CA', 'com.au': 'AU', 'co.jp': 'JP', se: 'SE', 'com.mx': 'MX', 'com.br': 'BR',
};
const MONEDA_PAIS: Record<string, string> = {
  ES: 'EUR', DE: 'EUR', FR: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', IE: 'EUR', PT: 'EUR',
  GB: 'GBP', US: 'USD', PL: 'PLN', CH: 'CHF', CA: 'CAD', AU: 'AUD', JP: 'JPY', SE: 'SEK', MX: 'MXN', BR: 'BRL',
};

/** País de venta derivado de la URL del anuncio (null si la URL no lo dice). */
export function mercadoDeUrl(url: string | null | undefined): string | null {
  let host = '';
  try { host = new URL(String(url ?? '')).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; }
  const market = host.match(/(?:^|\.)(?:ebay|amazon)\.([a-z.]+)$/);
  if (market) return TLD_PAIS[market[1]] ?? null;
  const ali = host.match(/^([a-z]{2})\.aliexpress\.com$/);
  if (ali) return TLD_PAIS[ali[1]] ?? ali[1].toUpperCase();
  if (/aliexpress\.com$|awin1?\.com$|s\.click\./.test(host)) return null; // dominios globales o de seguimiento
  const tld = host.match(/\.([a-z]{2})$/);
  return tld ? (TLD_PAIS[tld[1]] ?? tld[1].toUpperCase()) : null;
}

/** Mercado de un producto de la caché: campo explícito del conector (Grupo 2) → URL directa → URL de afiliado. */
export function mercadoDe(p: Any): { mercado: string | null; fuente: 'campo' | 'url' | 'ninguna' } {
  const explicito = String(p.market ?? p.mercado ?? p.country ?? '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(explicito)) return { mercado: explicito === 'UK' ? 'GB' : explicito, fuente: 'campo' };
  const m = mercadoDeUrl(p.directUrl) ?? mercadoDeUrl(p.affiliateUrl);
  return m ? { mercado: m, fuente: 'url' } : { mercado: null, fuente: 'ninguna' };
}

/* ───────────────────────────── VALIDACIONES ───────────────────────────── */

const FORMATO_ID: Record<string, RegExp> = {
  aliexpress: /^\d{8,20}$/,
  ebay: /^\d{9,14}$/,
  amazon: /^[A-Z0-9]{10}$/,
  awin: /^\d{1,20}$/,
};
const DOMINIO_RED: Record<string, RegExp> = {
  aliexpress: /(^|\.)aliexpress\.[a-z.]+$/,
  ebay: /(^|\.)ebay\.[a-z.]+$/,
  amazon: /(^|\.)amazon\.[a-z.]+$|(^|\.)amzn\.to$/,
  awin: /(^|\.)awin1?\.com$/,
};

function hostDe(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}
function httpsUrl(url: unknown): string {
  try {
    const u = new URL(String(url ?? '').trim());
    return u.protocol === 'https:' ? u.toString() : '';
  } catch { return ''; }
}

/** Valida el enlace de afiliado para su red (sin llamadas de red). */
export function validarEnlaceAfiliado(red: string, url: string | null | undefined): { valido: boolean; motivo?: string; aviso?: string } {
  const raw = String(url ?? '').trim();
  if (!raw) return { valido: false, motivo: 'sin_enlace_afiliado' };
  let u: URL;
  try { u = new URL(raw); } catch { return { valido: false, motivo: 'enlace_afiliado_no_valido' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { valido: false, motivo: 'enlace_afiliado_no_valido' };
  const dominio = DOMINIO_RED[red];
  if (dominio && !dominio.test(u.hostname.toLowerCase())) return { valido: false, motivo: 'enlace_de_otro_dominio' };
  if (hasAffiliateTracking(raw)) return { valido: true };
  // eBay: el conector inyecta la campaña como `mkmk=<id>`; el formato EPN (campid…) lo añade `withEbayCampaign` en la SALIDA si
  // EBAY_CAMPAIGN_ID está configurado. Se acepta, con aviso.
  if (red === 'ebay' && /^\d{6,12}$/.test(u.searchParams.get('mkmk') ?? '')) return { valido: true, aviso: 'aviso:ebay_campana_aplicada_en_salida' };
  return { valido: false, motivo: 'enlace_sin_seguimiento_afiliado' };
}

const CONDICION_DESCARTE = /(abierto|aperto|ouvert|opened|open\s*box|gebraucht|occasion|usato|usado|used|pre-owned|ricondizionat|reacondicionad|refurbished|defect|desguace|for parts|segunda mano)/i;
const CONDICION_DUDOSA = /(otro \(ver detalles\)|sonstige|other \(see details\)|altro)/i;

function condicionDe(p: Any): string {
  return String(p.technicalSpecs?.Estado ?? p.extra?.Estado ?? p.extra?.Condition ?? p.condition ?? '').trim();
}

function gtinDe(p: Any): { gtin: string | null; aviso?: string } {
  const raw = [p.gtin, p.ean, p.extra?.GTIN, p.extra?.EAN, p.extra?.UPC, p.technicalSpecs?.EAN, p.technicalSpecs?.GTIN]
    .map((v) => (v === null || v === undefined ? '' : String(v).trim())).find((v) => v && v !== 'null');
  if (!raw) return { gtin: null };
  const ok = validGtin(raw);
  return ok ? { gtin: ok } : { gtin: null, aviso: 'aviso:gtin_invalido_descartado' };
}

/* ───────────────────────────── CATÁLOGO ───────────────────────────── */

/** Índice de identidades FUERTES del catálogo: `red:sourceId` (ficha y ofertas guardadas). */
export function indiceCatalogo(catalogo: Product[]): Map<string, string> {
  const idx = new Map<string, string>();
  const add = (red: string, id: string, productId: string) => {
    const sid = normalizeSourceId(id);
    if (sid && red && !idx.has(`${red}:${sid}`)) idx.set(`${red}:${sid}`, productId);
  };
  for (const p of catalogo) {
    const red = String((p as Any).network || detectNetworkId(p) || '').toLowerCase();
    add(red, extractSourceId(p as never), p.id);
    try {
      for (const o of getOffers(p as never)) add(String(o.platform || '').toLowerCase(), String(o.externalId || ''), p.id);
    } catch { /* ficha sin ofertas legibles */ }
  }
  return idx;
}

/* ───────────────────────────── CONSTRUCCIÓN ───────────────────────────── */

export interface OpcionesCandidatos {
  clasificar: Clasificador;
  archivo?: string;
  sincronizadoEn?: string | null;
  eliminados?: DeletedSnapshot;
  /** Claves rechazadas por una persona (memoria.ts): nunca se vuelven a proponer. */
  rechazados?: Record<string, unknown>;
  /** Subcategoría corregida por una persona (memoria.ts): manda sobre el clasificador, salvo en lo que está fuera de la taxonomía. */
  correcciones?: Record<string, Correccion>;
  /** Precio anterior distinto y reciente de la misma clave (para detectar precios no fiables). */
  precioDeReferencia?: (clave: string, precio: number | null) => number | undefined;
}

export interface ResultadoCandidatos {
  candidatos: Candidato[];
  resumen: ResumenCandidatos;
}

export interface ResumenCandidatos {
  total: number;
  porEstado: Record<string, number>;
  porMotivo: Record<string, number>;
  porRed: Record<string, Record<string, number>>;
  porMercado: Record<string, Record<string, number>>;
  porCategoria: Record<string, Record<string, number>>;
}

const ADORNOS = /(?![©®™])\p{Extended_Pictographic}|[\uFE0F\u200D★☆✔✓➤►◆◇■□●○]/gu;

/** Texto comercial sin emojis ni adornos, con los espacios y la puntuación repetida normalizados. No añade ni inventa nada. */
export function limpiarTexto(texto: string): string {
  return String(texto ?? '')
    .replace(ADORNOS, ' ')
    .replace(/[【】「」『』]/g, ' ')
    .replace(/([!¡?¿])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Título: además, sin separadores colgando en los extremos. */
export function limpiarTitulo(titulo: string): string {
  return limpiarTexto(titulo).replace(/^[\s\-–—|,;:·*]+|[\s\-–—|,;:·*]+$/g, '');
}

/** Aplica la corrección de una persona a lo que dice el clasificador. */
export function conCorreccion(c: Correccion | undefined, r: ResultadoClasificacion): ResultadoClasificacion {
  if (!c || r.motivo?.startsWith('fuera_de_taxonomia')) return r;
  return { categoriaId: c.subcategoriaId.split('--')[0], subcategoriaId: c.subcategoriaId, familiaId: null, confianza: 'segura', motivo: `correccion_manual:${c.actor}; el clasificador decía ${r.subcategoriaId ?? 'nada'} (${r.confianza})` };
}

/** Clave del contrato: `red:sourceId:mercado`. */
export const claveCandidato = (red: string, sourceId: string, mercado: string | null) => `${red}:${sourceId}:${mercado ?? 'XX'}`;

export function construirCandidato(p: Any, opts: OpcionesCandidatos, ctx: { catalogo: Map<string, string>; vistos: Set<string>; variantes?: Map<string, number> }): Candidato {
  const motivos: string[] = [];
  const descartar = (m: string) => motivos.push(m);
  const revisar = (m: string) => motivos.push(`revision:${m}`);
  const red = String(p.network ?? '').trim().toLowerCase();
  const sourceId = normalizeSourceId(String(p.externalId ?? ''));
  const { mercado, fuente } = mercadoDe(p);
  const moneda = /^[A-Za-z]{3}$/.test(String(p.currency ?? '')) ? String(p.currency).toUpperCase() : null;
  const titulo = limpiarTitulo(cleanText(p.title, 300));
  const precio = typeof p.price === 'number' && Number.isFinite(p.price) && p.price > 0 ? p.price : null;
  const precioOriginal = typeof p.originalPrice === 'number' && precio !== null && p.originalPrice > precio ? p.originalPrice : null;
  const imagen = httpsUrl(p.mainImage) || null;
  const enlace = String(p.affiliateUrl ?? '').trim() || null;
  const { gtin, aviso: avisoGtin } = gtinDe(p);
  const condicion = condicionDe(p);
  const paisArticulo = String(p.extra?.['País del artículo'] ?? p.technicalSpecs?.['Ubicación'] ?? '').trim().toUpperCase();

  const atributos: Record<string, string> = {};
  if (condicion) atributos.condicion = condicion;
  if (paisArticulo) atributos.paisArticulo = paisArticulo;
  if (p.brand) atributos.marca = String(p.brand);
  atributos.fuenteMercado = fuente;
  if (String(p.externalId ?? '') !== sourceId) atributos.externalIdOriginal = String(p.externalId ?? '');
  if (p.merchantId) atributos.comercioId = String(p.merchantId);

  // 1. Muestras/estimados: nunca.
  if (p.estimated === true || /(^|[-_:])(demo|sample|muestra|mock)([-_:]|$)/i.test(String(p.externalId ?? ''))) descartar('producto_demo_o_estimado');
  if (anuncianteExcluido(String(p.merchantName ?? ''))) descartar('anunciante_excluido');
  // 2. Identificador.
  if (!red) descartar('sin_red');
  if (!sourceId) descartar('sin_identificador');
  else if (FORMATO_ID[red] ? !FORMATO_ID[red].test(sourceId) : !/^[\w.-]{1,80}$/.test(sourceId)) descartar('identificador_no_valido');
  else if (contradictionOfOffer({ platform: red, externalId: sourceId, url: p.directUrl }) || contradictionOfOffer({ platform: red, externalId: sourceId, url: p.affiliateUrl })) descartar('identificador_contradice_url');
  if (avisoGtin) motivos.push(avisoGtin);
  // 3. Datos comerciales.
  if (titulo.length < 5) descartar('titulo_no_valido');
  if (precio === null) descartar('precio_no_valido');
  if (!moneda) descartar('sin_moneda');
  if (!imagen) descartar('sin_imagen_valida');
  const enlaceOk = validarEnlaceAfiliado(red, enlace);
  if (!enlaceOk.valido) (enlaceOk.motivo === 'enlace_sin_seguimiento_afiliado' ? revisar : descartar)(enlaceOk.motivo!);
  if (enlaceOk.aviso) motivos.push(enlaceOk.aviso);
  // 4. Condición: sólo nuevo.
  if ((condicion && CONDICION_DESCARTE.test(condicion)) || isSecondHand({ ...p, extra: p.extra ?? {} } as never)) descartar('segunda_mano_o_abierto');
  else if (condicion && CONDICION_DUDOSA.test(condicion)) revisar('condicion_no_verificable');
  // 5. Disponibilidad.
  const disponible = p.inStock === false || p.availability === 'out_of_stock' ? false : p.availability === 'unknown' ? null : p.inStock === true ? true : null;
  if (disponible === false) descartar('sin_stock');
  if (disponible === null) motivos.push('aviso:disponibilidad_desconocida');
  // 6. Mercado y envío (nunca se reasigna el mercado).
  if (!mercado) revisar('mercado_no_determinado');
  else if (moneda && MONEDA_PAIS[mercado] && MONEDA_PAIS[mercado] !== moneda) revisar('moneda_no_corresponde_al_mercado');
  let envioAMercado: boolean | null = null;
  if (mercado) {
    if (red === 'aliexpress' && mercado === 'ES') envioAMercado = true; // consulta con ship_to_country=ES (conector)
    else if (paisArticulo && paisArticulo === mercado) envioAMercado = true;
    else if (p.envioVerificado === true) envioAMercado = true; // la ficha del comercio declara el envío a ese mercado (motor comercial)
    if (envioAMercado === null) revisar(paisArticulo ? `envio_al_mercado_no_verificado:${paisArticulo}->${mercado}` : 'envio_al_mercado_no_verificado');
  }
  // 7. Fuente verificable.
  const sincronizadoEn = typeof p.syncedAt === 'string' && p.syncedAt ? p.syncedAt : (opts.sincronizadoEn ?? null);
  if (!sincronizadoEn) revisar('fuente_sin_fecha_de_sincronizacion');

  // Variantes de un mismo anuncio de eBay (`v1|<id>|<variación>`): el id fuerte identifica el ANUNCIO, no la variante → revisión
  // (misma regla que el motor JSON) y la variación entra en la clave para no confundir dos variantes con un duplicado.
  const variacion = red === 'ebay' ? parseEbayItemId(String(p.externalId ?? '')).variationId : undefined;
  const nVariantes = sourceId ? (ctx.variantes?.get(`${red}:${sourceId}:${mercado ?? 'XX'}`) ?? 1) : 1;
  if (variacion && nVariantes > 1) { atributos.variacion = variacion; revisar(`anuncio_con_variantes:${nVariantes}`); }
  const clave = claveCandidato(red || 'desconocida', `${sourceId || 'sin-id'}${variacion && nVariantes > 1 ? `~${variacion}` : ''}`, mercado);
  // 8. Memoria: rechazos de una persona y cambios de precio.
  if (sourceId && opts.rechazados?.[clave]) descartar('rechazado_por_el_administrador');
  const anterior = opts.precioDeReferencia?.(clave, precio);
  if (anterior) atributos.precioAnterior = String(anterior);
  // 9. Duplicados (identidad fuerte; nunca por parecido de título).
  if (sourceId && ctx.vistos.has(clave)) descartar('duplicado_en_cache');
  if (sourceId) ctx.vistos.add(clave);
  const enCatalogo = sourceId ? ctx.catalogo.get(`${red}:${sourceId}`) : undefined;
  if (!enCatalogo && sourceId && opts.eliminados && matchDeletedProduct({ platform: red, sourceId, urls: [p.directUrl, p.affiliateUrl, canonicalProductUrl(p.directUrl ?? '')] }, { includeGtin: false, snapshot: opts.eliminados })) {
    descartar('eliminado_por_el_administrador');
  }
  if (enCatalogo) atributos.productoCatalogo = enCatalogo;

  const clasificacion: ResultadoClasificacion = conCorreccion(opts.correcciones?.[clave], opts.clasificar({
    titulo,
    categoriaOrigen: p.category ?? null,
    subcategoriaOrigen: p.subCategory ?? null,
    red,
    marca: p.brand ?? null,
    atributos: { ...atributos },
  }));

  const duros = motivos.filter((m) => !m.startsWith('aviso:') && !m.startsWith('revision:'));
  const estado: Candidato['estado'] = enCatalogo && !duros.includes('duplicado_en_cache')
    ? 'publicado'
    : duros.length ? 'descartado' : motivos.some((m) => m.startsWith('revision:')) ? 'revision' : 'valido';

  // Awin entrega el catálogo de la tienda: lo que ésta declara (existencias, estado) vale como dato suyo.
  const delFeed = red === 'awin' && sincronizadoEn ? comprobarFeed({ precio, moneda, mercado }, { red, existencias: p.availability ?? null, condicion: condicion || null, leidoEn: sincronizadoEn }) : null;
  return {
    clave,
    red,
    mercado,
    moneda,
    comercio: cleanText(p.merchantName, 120) || red,
    anunciante: p.merchantId ? String(p.merchantId) : null,
    sourceId,
    gtin,
    titulo,
    precio,
    precioOriginal,
    enlaceAfiliado: enlace,
    imagen,
    atributos,
    categoriaOrigen: [p.category, p.subCategory].filter(Boolean).join(' > ') || null,
    clasificacion,
    envioAMercado,
    disponible,
    verificacion: p.verificacion && typeof p.verificacion === 'object' ? p.verificacion : null,
    ...(p.comprobacion && typeof p.comprobacion === 'object' ? { comprobacion: p.comprobacion } : delFeed ? { comprobacion: delFeed } : {}),
    origen: { archivo: opts.archivo ?? 'affiliate-catalog.json', sincronizadoEn },
    estado,
    motivos: motivos.map((m) => m.replace(/^revision:/, '')),
  };
}

export function construirCandidatos(cache: CanonicalAffiliateProduct[] | Any[], catalogo: Product[], opts: OpcionesCandidatos): ResultadoCandidatos {
  // Cuántas variantes distintas trae cada anuncio (misma red + id + mercado).
  const variantes = new Map<string, Set<string>>();
  for (const p of cache as Any[]) {
    const red = String(p.network ?? '').trim().toLowerCase();
    const sid = normalizeSourceId(String(p.externalId ?? ''));
    if (!sid) continue;
    const k = `${red}:${sid}:${mercadoDe(p).mercado ?? 'XX'}`;
    (variantes.get(k) ?? variantes.set(k, new Set()).get(k)!).add(String(p.externalId));
  }
  const ctx = { catalogo: indiceCatalogo(catalogo), vistos: new Set<string>(), variantes: new Map([...variantes].map(([k, v]) => [k, v.size])) };
  const candidatos = (cache as Any[]).map((p) => construirCandidato(p, opts, ctx));
  return { candidatos, resumen: resumirCandidatos(candidatos) };
}

export function resumirCandidatos(candidatos: Candidato[]): ResumenCandidatos {
  const r: ResumenCandidatos = { total: candidatos.length, porEstado: {}, porMotivo: {}, porRed: {}, porMercado: {}, porCategoria: {} };
  const inc = (o: Record<string, number>, k: string) => { o[k] = (o[k] ?? 0) + 1; };
  for (const c of candidatos) {
    inc(r.porEstado, c.estado);
    for (const m of c.motivos) inc(r.porMotivo, `${c.estado}:${m.replace(/:[A-Z]{2}->[A-Z]{2}$|:\d+$/, '')}`);
    inc((r.porRed[c.red] ??= {}), c.estado);
    inc((r.porMercado[c.mercado ?? 'sin_mercado'] ??= {}), c.estado);
    inc((r.porCategoria[c.clasificacion?.categoriaId ?? `origen:${(c.categoriaOrigen ?? 'sin_categoria').split(' > ')[0]}`] ??= {}), c.estado);
  }
  return r;
}

/**
 * Registro para el motor JSON (`jsonImport/service.processChunk`) a partir del
 * producto ORIGINAL de la caché: el motor valida de nuevo identidad, URL,
 * moneda, condición… y decide crear / vincular oferta / revisión.
 */
export function registroDeImportacion(c: Candidato, p: Any): Record<string, unknown> {
  return {
    title: c.titulo,
    description: limpiarTexto(cleanText(c.verificacion?.descripcion ?? p.description, 5000)) || undefined,
    brand: p.brand || undefined,
    gtin: c.gtin || undefined,
    images: [c.imagen, ...(Array.isArray(p.extraImages) ? p.extraImages : [])].filter(Boolean),
    platform: c.red,
    externalId: String(p.externalId ?? c.sourceId),
    sellerName: c.comercio,
    sellerId: c.anunciante || undefined,
    url: p.directUrl || c.enlaceAfiliado,
    affiliateUrl: c.enlaceAfiliado,
    price: c.precio,
    originalPrice: c.precioOriginal ?? undefined,
    currency: c.moneda,
    availability: c.verificacion?.disponibilidad ?? (c.disponible === true ? 'in_stock' : c.disponible === false ? 'out_of_stock' : 'unknown'),
    condition: 'new',
    category: c.categoriaOrigen ?? undefined,
    capturedAt: c.origen.sincronizadoEn ?? undefined,
    rating: typeof p.rating === 'number' && p.rating > 0 ? p.rating : undefined,
    reviewsCount: typeof p.reviewCount === 'number' && p.reviewCount > 0 ? p.reviewCount : undefined,
  };
}
