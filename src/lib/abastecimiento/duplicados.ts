/**
 * ==============================================================================
 * TREIDILOR — ABASTECIMIENTO · DUPLICADOS HISTÓRICOS (análisis de solo lectura)
 * ==============================================================================
 * Agrupa las fichas del catálogo que comparten identidad y clasifica cada grupo
 * en UNA de cuatro clases, con la evidencia que lo justifica:
 *
 *   1 · misma publicación de la misma tienda importada varias veces
 *   2 · mismo producto vendido por tiendas (o redes) diferentes
 *   3 · variantes legítimas (mismo anuncio, SKU/atributos de variante distintos)
 *   4 · productos parecidos que NO deben fusionarse (sólo coincidencia débil:
 *       título igual o imagen igual con anuncios distintos)
 *
 * Claves FUERTES (agrupan): id externo normalizado (`normalizeSourceId`, sin el
 * prefijo `AE-`, independiente de la red) y URL canónica del anuncio (sin
 * parámetros de seguimiento). URLs genéricas que comparten muchos productos
 * (carrito de Amazon, acortadores de afiliado) se DESCARTAN como identidad.
 * Claves DÉBILES (sólo informan, clase 4): título normalizado e imagen principal.
 *
 * Nada se escribe aquí. `simularCorreccion` devuelve una COPIA con las marcas
 * propuestas y el parche inverso en el formato de `catalogRepair.applyRollback`.
 * Las fichas PROTEGIDAS (p. ej. las creadas por un lote de abastecimiento) nunca
 * se proponen para cambio.
 * ==============================================================================
 */

import { normalizeSourceId } from '../offerIdentity';
import { detectNetworkId } from '../productNetwork';
import { resolveSeller, sameSeller, type ResolvedSeller } from '../comparableOffers';
import { ABSENT, type RollbackEntry } from '../catalogRepair';

type Any = Record<string, any>;

export type ClaseDuplicado = 1 | 2 | 3 | 4;
export const NOMBRE_CLASE: Record<ClaseDuplicado, string> = {
  1: 'misma publicación de la misma tienda importada varias veces',
  2: 'mismo producto vendido por diferentes tiendas',
  3: 'variantes legítimas',
  4: 'productos similares que no deben fusionarse',
};

/** Campo (dentro de `extra`) que marcaría una ficha como duplicado de otra. HOY la web NO lo interpreta (ver propuesta). */
export const CAMPO_DUPLICADO_DE = 'duplicadoDe';

/** Datos de la caché del proveedor (aliexpress-catalog / affiliate-catalog) por id externo normalizado. Opcional. */
export interface DatosProveedor { merchantId?: string; merchantName?: string }

export interface OpcionesAnalisis {
  /** Ids de ficha que nunca se proponen para cambio (p. ej. fichas de lotes de abastecimiento). */
  protegidos?: Iterable<string>;
  /** Tienda del anuncio según la caché del proveedor, por id externo normalizado. */
  proveedor?: Map<string, DatosProveedor>;
}

export interface EvidenciaFicha {
  id: string;
  urlPublica: string;
  titulo: string;
  sourceId: string;
  sourceIdNormalizado: string;
  red: string;
  tienda: { nombre: string | null; id: string | null; fuente: string };
  urlCanonica: string;
  sku: string | null;
  variante: Record<string, string>;
  precio: number | null;
  precioOriginal: number | null;
  moneda: string;
  categoria: string | null;
  subcategoria: string | null;
  /** Huella corta del enlace de afiliado (nunca se imprime el enlace completo). */
  afiliado: string;
  imagen: string;
  historial: { puntos: number; primera: string | null; ultima: string | null };
  conversionScore: number | null;
  ventas30d: number | null;
  valoracion: number | null;
  opiniones: number | null;
  numEspecificaciones: number;
  /** Fichas del catálogo que la enlazan en `alternative_product_ids`. */
  enlazadaDesde: string[];
  protegida: boolean;
}

export interface PropuestaGrupo {
  accion: 'redirigir-a-canonica' | 'ofertas-vinculadas' | 'grupo-de-variantes' | 'ninguna';
  canonica: string | null;
  /** Fichas que se marcarían (nunca se borran). */
  secundarias: string[];
  /** Redirecciones 301 propuestas (`/producto/<id>` → `/producto/<canónica>`). */
  redirecciones: Array<{ desde: string; hacia: string }>;
  conserva: string[];
  /** Cambio mínimo que necesitaría la web si el mecanismo no existe. */
  requiereCambioWeb: string | null;
  motivoCanonica: string | null;
}

export interface GrupoDuplicado {
  clave: string;
  criterio: 'source-id' | 'url-canonica' | 'titulo' | 'imagen';
  ids: string[];
  clase: ClaseDuplicado;
  nombreClase: string;
  justificacion: string[];
  propuesta: PropuestaGrupo;
  riesgos: string[];
  fichas: EvidenciaFicha[];
}

export interface InformeDuplicados {
  totalFichas: number;
  grupos: GrupoDuplicado[];
  /** Claves descartadas como identidad por ser genéricas (falsos positivos evitados). */
  clavesDescartadas: Array<{ clave: string; criterio: string; fichas: number; motivo: string }>;
  resumen: Record<'clase1' | 'clase2' | 'clase3' | 'clase4' | 'fichasAfectadas' | 'fichasSecundarias', number>;
}

/* ───────────────────────────── Evidencias ───────────────────────────── */

/** Parámetros de seguimiento o de sesión que no forman parte de la identidad del anuncio. */
const URL_GENERICA = [/amazon\.[a-z.]+\/gp\/aws\/cart\/add\.html$/i, /^s\.click\.aliexpress\.com/i, /^click\.aliexpress\.com/i, /^rover\.ebay\./i, /^amzn\.to\//i];

/** URL canónica comparable: host sin `www.`/`es.`/`m.` + ruta, sin consulta ni fragmento. '' si no es una URL. */
export function urlCanonica(raw: unknown): string {
  try {
    const u = new URL(String(raw ?? '').trim());
    const host = u.hostname.toLowerCase().replace(/^(www|es|m|de|fr|it|pt)\./, '');
    return `${host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return '';
  }
}

/** ¿La URL canónica es genérica (la comparten anuncios distintos)? */
export function esUrlGenerica(canon: string): boolean {
  return URL_GENERICA.some((re) => re.test(canon));
}

/** SKU del anuncio que lleva la URL de compra (AliExpress `pdp_npi` / `sku_id`; variación de eBay `v1|id|var`). */
export function skuDeFicha(product: Any): string | null {
  const sid = String(product.sourceId ?? '');
  const ebay = sid.match(/^v\d+\|[^|]+\|([^|]+)$/i);
  if (ebay && ebay[1] !== '0') return `ebay-var:${ebay[1]}`;
  const ids = (product.extra?.identifiers ?? {}) as Any;
  if (ids && typeof ids === 'object' && (ids.sku || ids.skuId)) return `sku:${String(ids.sku ?? ids.skuId)}`;
  for (const raw of [product.buyNowUrl, product.extra?.sourceUrl, product.extra?.['URL del producto']]) {
    try {
      const u = new URL(String(raw ?? ''));
      const direct = u.searchParams.get('sku_id') ?? u.searchParams.get('skuId');
      if (direct) return `ae-sku:${direct}`;
      const npi = u.searchParams.get('pdp_npi');
      const m = npi?.match(/!(\d{14,20})!/);
      if (m) return `ae-sku:${m[1]}`;
    } catch { /* URL no válida: sin SKU */ }
  }
  return null;
}

/** Atributos de variante declarados (`extra.variantAttributes`, `variantGroup`/`variantFeature`). */
export function varianteDeFicha(product: Any): Record<string, string> {
  const out: Record<string, string> = {};
  const attrs = product.extra?.variantAttributes;
  if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
    for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && typeof v !== 'object' && String(v).trim()) out[k] = String(v).trim();
  }
  if (String(product.variantFeature ?? '').trim()) out.variantFeature = String(product.variantFeature).trim();
  return out;
}

/** Huella corta (no reversible a efectos prácticos) para comparar enlaces sin imprimirlos. */
function huella(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return text ? `${text.length}:${h.toString(16)}` : '';
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function tiendaDe(product: Any, sid: string, proveedor?: Map<string, DatosProveedor>): { seller: ResolvedSeller; nombre: string | null; id: string | null; fuente: string } {
  const seller = resolveSeller(product as never);
  const extraId = product.extra?.['ID tienda'] ?? product.extra?.offerSeller?.id;
  const prov = proveedor?.get(sid);
  const id = (seller.id ?? (extraId !== undefined && extraId !== null && String(extraId).trim() ? String(extraId).trim() : null)) ?? (prov?.merchantId ? String(prov.merchantId) : null);
  const nombre = seller.name ?? prov?.merchantName ?? null;
  const fuente = seller.known ? seller.source : prov?.merchantName ? 'cache-proveedor' : 'ninguna';
  const resolved: ResolvedSeller = seller.known ? { ...seller, id: seller.id ?? id ?? undefined } : prov?.merchantName ? { name: prov.merchantName, id: prov.merchantId, source: 'Tienda', known: true, rejected: [] } : seller;
  return { seller: resolved, nombre, id, fuente };
}

export function evidenciaDe(product: Any, catalogo: Any[], opciones: OpcionesAnalisis = {}): EvidenciaFicha & { _seller: ResolvedSeller } {
  const protegidos = new Set(opciones.protegidos ?? []);
  const sidRaw = String(product.sourceId || product.asin || '');
  const sid = normalizeSourceId(sidRaw);
  const t = tiendaDe(product, sid, opciones.proveedor);
  const canon = [product.buyNowUrl, product.extra?.sourceUrl, product.extra?.['URL del producto'], product.extra?.['URL directa'], product.affiliateUrl]
    .map(urlCanonica).find((c) => c && !esUrlGenerica(c)) ?? '';
  const ph = Array.isArray(product.priceHistory) ? product.priceHistory.filter((p: Any) => p && p.date) : [];
  const fechas = ph.map((p: Any) => String(p.date)).sort();
  const id = String(product.id);
  return {
    id,
    urlPublica: `/producto/${String(product.slug ?? '').trim() || id}`,
    titulo: String(product.title ?? ''),
    sourceId: sidRaw,
    sourceIdNormalizado: sid,
    red: detectNetworkId(product as never) || 'desconocida',
    tienda: { nombre: t.nombre, id: t.id, fuente: t.fuente },
    urlCanonica: canon,
    sku: skuDeFicha(product),
    variante: varianteDeFicha(product),
    precio: num(product.price),
    precioOriginal: num(product.originalPrice),
    moneda: String(product.currency || 'EUR').toUpperCase(),
    categoria: product.category_id ?? product.category ?? null,
    subcategoria: product.subcategory_id ?? null,
    afiliado: huella(String(product.affiliateUrl ?? '')),
    imagen: String(product.image ?? ''),
    historial: { puntos: ph.length, primera: fechas[0] ?? null, ultima: fechas.at(-1) ?? null },
    conversionScore: num(product.conversion_score),
    ventas30d: num(product.sales30d),
    valoracion: num(product.rating),
    opiniones: num(product.reviewsCount),
    numEspecificaciones: product.specs && typeof product.specs === 'object' ? Object.keys(product.specs).length : 0,
    enlazadaDesde: catalogo.filter((o) => o.id !== product.id && Array.isArray(o.alternative_product_ids) && o.alternative_product_ids.includes(product.id)).map((o) => String(o.id)),
    protegida: protegidos.has(id),
    _seller: t.seller,
  };
}

/* ───────────────────────────── Clasificación ───────────────────────────── */

const firmaVariante = (e: EvidenciaFicha) => JSON.stringify(Object.keys(e.variante).sort().map((k) => [k, e.variante[k]]));

/** Clasifica un grupo de evidencias que comparten una clave FUERTE. PURA. */
export function clasificarGrupoFuerte(fichas: Array<EvidenciaFicha & { _seller: ResolvedSeller }>): { clase: ClaseDuplicado; justificacion: string[] } {
  const j: string[] = [];
  const redes = [...new Set(fichas.map((f) => f.red))];
  const sids = [...new Set(fichas.map((f) => f.sourceIdNormalizado).filter(Boolean))];
  j.push(`id externo normalizado: ${sids.join(', ') || '(sin id)'}; redes: ${redes.join(', ')}`);

  // ¿Tiendas distintas? Sólo con evidencia (nombres o ids de tienda distintos).
  const conocidas = fichas.filter((f) => f._seller.known);
  let tiendasDistintas = false;
  for (let i = 0; i < conocidas.length; i++) for (let k = i + 1; k < conocidas.length; k++) if (!sameSeller(conocidas[i]._seller, conocidas[k]._seller)) tiendasDistintas = true;
  const nombresTienda = [...new Set(fichas.map((f) => `${f.tienda.nombre ?? '¿?'}${f.tienda.id ? ` (id ${f.tienda.id})` : ''}`))];
  if (redes.filter((r) => r !== 'desconocida').length > 1 || tiendasDistintas) {
    j.push(redes.length > 1 ? `redes distintas (${redes.join(' / ')})` : `tiendas distintas: ${nombresTienda.join(' / ')}`);
    j.push('cada ficha es una OFERTA de otro comercio: fusionarlas perdería el enlace y el precio de cada tienda');
    return { clase: 2, justificacion: j };
  }
  j.push(`tienda: ${nombresTienda.join(' / ')}${conocidas.length < fichas.length ? ` (sin tienda en ${fichas.length - conocidas.length} ficha(s))` : ''}`);

  // ¿Variantes distintas? SKU distinto o atributos de variante distintos (sólo si ambos lo declaran).
  const skus = [...new Set(fichas.map((f) => f.sku).filter(Boolean))];
  const conVariante = fichas.filter((f) => Object.keys(f.variante).length);
  const firmas = [...new Set(conVariante.map(firmaVariante))];
  if (skus.length > 1 || firmas.length > 1) {
    if (skus.length > 1) j.push(`SKU distintos en la URL de compra: ${skus.join(', ')}`);
    if (firmas.length > 1) j.push(`atributos de variante distintos: ${conVariante.map((f) => `${f.id}=${firmaVariante(f)}`).join('; ')}`);
    j.push('mismo anuncio y tienda pero distinta variante: se agrupan, no se fusionan');
    return { clase: 3, justificacion: j };
  }

  // Misma publicación: mismo anuncio, misma tienda (o sin tienda contradictoria) y misma variante/SKU.
  if (skus.length === 1 && fichas.every((f) => f.sku === skus[0])) j.push(`mismo SKU en todas: ${skus[0]}`);
  else if (skus.length === 1) j.push(`SKU ${skus[0]} en ${fichas.filter((f) => f.sku).length} de ${fichas.length} fichas; ninguna declara otro`);
  else j.push('ninguna ficha declara SKU ni atributos de variante');
  const afiliados = new Set(fichas.map((f) => f.afiliado));
  j.push(afiliados.size === 1 ? 'enlace de afiliado idéntico en todas' : `enlaces de afiliado distintos (${afiliados.size}) para el mismo anuncio`);
  if (new Set(fichas.map((f) => f.imagen)).size === 1) j.push('imagen principal idéntica');
  const precios = new Set(fichas.map((f) => `${f.precio} ${f.moneda}`));
  j.push(precios.size === 1 ? `mismo precio (${[...precios][0]})` : `precios distintos: ${[...precios].join(' / ')} (lecturas en fechas distintas del mismo anuncio)`);
  const titulos = new Set(fichas.map((f) => f.titulo));
  if (titulos.size > 1) j.push(`${titulos.size} títulos/descripciones distintos: textos regenerados, no productos distintos`);
  const packs = fichas.filter((f) => /\bpack\b|\bunidades\b|\d+\s*\/\s*\d+/i.test(f.titulo));
  if (packs.length) j.push(`el título de ${packs.map((f) => f.id).join(', ')} menciona opciones de pack, pero apunta al MISMO SKU: no es una variante distinta`);
  return { clase: 1, justificacion: j };
}

/** Elige la ficha canónica de un grupo de clase 1 (determinista y justificado). */
export function elegirCanonica(fichas: EvidenciaFicha[]): { id: string; motivo: string } {
  const protegida = fichas.find((f) => f.protegida);
  if (protegida) return { id: protegida.id, motivo: 'ficha protegida (lote de abastecimiento): se conserva como canónica' };
  const orden = [...fichas].sort((a, b) =>
    b.enlazadaDesde.length - a.enlazadaDesde.length
    || b.historial.puntos - a.historial.puntos
    || b.numEspecificaciones - a.numEspecificaciones
    || a.id.length - b.id.length
    || a.id.localeCompare(b.id));
  const c = orden[0];
  return { id: c.id, motivo: `más enlaces entrantes (${c.enlazadaDesde.length}), historial de precios más largo (${c.historial.puntos} puntos), más especificaciones (${c.numEspecificaciones}); desempate por id` };
}

function propuestaPara(clase: ClaseDuplicado, fichas: EvidenciaFicha[]): { propuesta: PropuestaGrupo; riesgos: string[] } {
  const riesgos: string[] = [];
  if (clase === 1) {
    const c = elegirCanonica(fichas);
    const secundarias = fichas.filter((f) => f.id !== c.id && !f.protegida).map((f) => f.id);
    const protegidasNoCanonicas = fichas.filter((f) => f.id !== c.id && f.protegida).map((f) => f.id);
    if (protegidasNoCanonicas.length) riesgos.push(`fichas protegidas en el grupo (${protegidasNoCanonicas.join(', ')}): no se tocan`);
    const conEnlaces = fichas.filter((f) => secundarias.includes(f.id) && f.enlazadaDesde.length);
    if (conEnlaces.length) riesgos.push(`${conEnlaces.length} secundaria(s) enlazadas desde otras fichas (alternative_product_ids): reapuntar a la canónica`);
    riesgos.push('las URLs /producto/<secundaria> pueden estar indexadas o compartidas: sin la 301 se perderían (hoy la web redirige a la portada con 302 si una ficha no existe)');
    riesgos.push('las estadísticas de visitas/clics (analytics.json, no copiado) se registran por id: deben atribuirse a la canónica por alias al leer, sin reescribir el histórico');
    return {
      propuesta: {
        accion: 'redirigir-a-canonica',
        canonica: c.id,
        secundarias,
        redirecciones: secundarias.map((id) => ({ desde: `/producto/${id}`, hacia: `/producto/${c.id}` })),
        conserva: ['ids y fichas secundarias (no se borran ni se usan tombstones)', 'enlace de afiliado (idéntico)', 'historial de precios (unión por fecha en la canónica; las secundarias conservan el suyo)', 'categoría y subcategoría (iguales)', 'textos propios de cada secundaria (quedan en su ficha, ocultos)'],
        requiereCambioWeb: `la web NO tiene ocultación ni 301 por ficha: cambio mínimo = (1) getCatalogProducts excluye de listados, sitemap y alternativas las fichas con extra.${CAMPO_DUPLICADO_DE}; (2) /producto/[slug] y /checkout/[id] responden 301 a la canónica si existe y no es a su vez secundaria (sin cadenas); (3) /api/redirect?id=<secundaria> sigue funcionando (mismo enlace)`,
        motivoCanonica: c.motivo,
      },
      riesgos,
    };
  }
  if (clase === 2) {
    riesgos.push('no fusionar: cada tienda tiene su enlace de afiliado, precio y condiciones');
    return { propuesta: { accion: 'ofertas-vinculadas', canonica: null, secundarias: [], redirecciones: [], conserva: ['todas las fichas y enlaces'], requiereCambioWeb: 'ninguno: comparableOffers ya presenta el mismo anuncio con otro vendedor como oferta adicional o «revisión» (anuncio_en_varias_fichas); vincular con extra.offers si se desea una sola ficha', motivoCanonica: null }, riesgos };
  }
  if (clase === 3) {
    riesgos.push('variantGroup no está en las fichas actuales: asignarlo es una edición de datos (reversible)');
    return { propuesta: { accion: 'grupo-de-variantes', canonica: null, secundarias: [], redirecciones: [], conserva: ['todas las fichas'], requiereCambioWeb: 'ninguno: /producto/[slug] ya muestra «variantes del mismo modelo» con variantGroup/variantFeature', motivoCanonica: null }, riesgos };
  }
  return { propuesta: { accion: 'ninguna', canonica: null, secundarias: [], redirecciones: [], conserva: ['todo'], requiereCambioWeb: null, motivoCanonica: null }, riesgos: ['coincidencia débil (título o imagen): no es evidencia de identidad'] };
}

/* ───────────────────────────── Análisis completo ───────────────────────────── */

/** Analiza el catálogo completo. PURA (no lee ni escribe ficheros). */
export function analizarDuplicados(products: Any[], opciones: OpcionesAnalisis = {}): InformeDuplicados {
  const lista = products.filter((p) => p && typeof p === 'object' && p.id);
  const ev = lista.map((p) => evidenciaDe(p, lista, opciones));
  const byId = new Map(ev.map((e) => [e.id, e]));

  // Unión de fichas por claves fuertes (id externo o URL canónica no genérica).
  const padre = new Map<string, string>(ev.map((e) => [e.id, e.id]));
  const raiz = (x: string): string => { while (padre.get(x) !== x) x = padre.get(x)!; return x; };
  const unir = (a: string, b: string) => { const ra = raiz(a); const rb = raiz(b); if (ra !== rb) padre.set(rb, ra); };
  const indexar = (clave: (e: EvidenciaFicha) => string) => {
    const m = new Map<string, string[]>();
    for (const e of ev) { const k = clave(e); if (k) (m.get(k) ?? m.set(k, []).get(k)!).push(e.id); }
    return m;
  };
  const porSid = indexar((e) => e.sourceIdNormalizado);
  const porUrl = indexar((e) => e.urlCanonica);
  for (const ids of [...porSid.values(), ...porUrl.values()]) for (const id of ids.slice(1)) unir(ids[0], id);

  const clavesDescartadas: InformeDuplicados['clavesDescartadas'] = [];
  const genericas = new Map<string, number>();
  for (const p of lista) for (const u of [p.buyNowUrl, p.extra?.['URL del producto'], p.extra?.sourceUrl]) {
    const c = urlCanonica(u);
    if (c && esUrlGenerica(c)) genericas.set(c, (genericas.get(c) ?? 0) + 1);
  }
  for (const [c, n] of genericas) if (n > 1) clavesDescartadas.push({ clave: c, criterio: 'url-canonica', fichas: n, motivo: 'URL genérica (carrito/acortador) compartida por anuncios distintos: no identifica un anuncio' });

  const componentes = new Map<string, string[]>();
  for (const e of ev) (componentes.get(raiz(e.id)) ?? componentes.set(raiz(e.id), []).get(raiz(e.id))!).push(e.id);

  const grupos: GrupoDuplicado[] = [];
  const enGrupoFuerte = new Set<string>();
  for (const ids of componentes.values()) {
    if (ids.length < 2) continue;
    ids.forEach((id) => enGrupoFuerte.add(id));
    const fichas = ids.map((id) => byId.get(id)!);
    const sid = [...new Set(fichas.map((f) => f.sourceIdNormalizado).filter(Boolean))];
    const { clase, justificacion } = clasificarGrupoFuerte(fichas);
    const { propuesta, riesgos } = propuestaPara(clase, fichas);
    grupos.push({ clave: sid.length ? `sid:${sid.join('+')}` : `url:${fichas[0].urlCanonica}`, criterio: sid.length ? 'source-id' : 'url-canonica', ids, clase, nombreClase: NOMBRE_CLASE[clase], justificacion, propuesta, riesgos, fichas: fichas.map(({ _seller, ...f }) => f) });
  }

  // Coincidencias DÉBILES entre fichas de anuncios distintos (clase 4, sólo informe).
  const tituloNorm = (e: EvidenciaFicha) => e.titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const [criterio, clave] of [['titulo', tituloNorm], ['imagen', (e: EvidenciaFicha) => e.imagen]] as const) {
    for (const [k, ids] of indexar(clave)) {
      const distintos = [...new Set(ids.map(raiz))];
      if (distintos.length < 2) continue; // mismo grupo fuerte: ya informado
      const fichas = ids.map((id) => byId.get(id)!);
      const tiendas = [...new Set(fichas.map((f) => f.tienda.nombre ?? '¿?'))];
      const justificacion = [
        `${criterio} igual («${k.slice(0, 80)}») pero anuncios distintos: ${fichas.map((f) => `${f.id}=${f.sourceIdNormalizado || '(sin id)'}`).join(', ')}`,
        `tiendas: ${tiendas.join(' / ')}; precios: ${fichas.map((f) => f.precio).join(' / ')}; ${new Set(fichas.map((f) => f.imagen)).size > 1 ? 'imágenes distintas' : 'misma imagen'}`,
        'sin id externo, SKU ni URL en común: no hay evidencia de que sean el mismo producto (posible candidato de clase 2 sólo con revisión humana de modelo/EAN)',
      ];
      const { propuesta, riesgos } = propuestaPara(4, fichas);
      grupos.push({ clave: `${criterio}:${k.slice(0, 80)}`, criterio, ids, clase: 4, nombreClase: NOMBRE_CLASE[4], justificacion, propuesta, riesgos, fichas: fichas.map(({ _seller, ...f }) => f) });
    }
  }

  const resumen = { clase1: 0, clase2: 0, clase3: 0, clase4: 0, fichasAfectadas: enGrupoFuerte.size, fichasSecundarias: 0 };
  for (const g of grupos) { resumen[`clase${g.clase}` as 'clase1']++; resumen.fichasSecundarias += g.propuesta.secundarias.length; }
  return { totalFichas: lista.length, grupos, clavesDescartadas, resumen };
}

/* ───────────────────────────── Simulación (sólo sobre una COPIA) ───────────────────────────── */

const clon = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * Aplica en MEMORIA las propuestas de clase 1: marca cada secundaria con `extra.duplicadoDe`, une el historial de
 * precios en la canónica (por fecha; en conflicto manda la canónica) y reapunta `alternative_product_ids` del
 * catálogo. No borra nada. Devuelve la copia y el parche inverso compatible con `catalogRepair.applyRollback`.
 */
export function simularCorreccion(products: Any[], informe: InformeDuplicados): { products: Any[]; rollback: RollbackEntry[]; cambios: Array<{ id: string; campos: string[] }> } {
  const out = products.map((p) => p);
  const idx = new Map(out.map((p, i) => [String(p?.id), i]));
  const rollback = new Map<string, RollbackEntry>();
  const tocar = (id: string, campo: string): Any => {
    const i = idx.get(id)!;
    const entry = rollback.get(id) ?? { id, before: {} };
    if (!(campo in entry.before)) entry.before[campo] = campo in products[i] ? clon(products[i][campo]) : ABSENT;
    rollback.set(id, entry);
    if (out[i] === products[i]) out[i] = { ...products[i] };
    return out[i];
  };
  const alias = new Map<string, string>();
  for (const g of informe.grupos) {
    if (g.clase !== 1 || g.propuesta.accion !== 'redirigir-a-canonica' || !g.propuesta.canonica) continue;
    const canon = g.propuesta.canonica;
    if (!idx.has(canon)) continue;
    for (const sec of g.propuesta.secundarias) {
      if (!idx.has(sec) || g.fichas.find((f) => f.id === sec)?.protegida) continue;
      alias.set(sec, canon);
      const p = tocar(sec, 'extra');
      p.extra = { ...(p.extra ?? {}), [CAMPO_DUPLICADO_DE]: canon };
    }
    // Historial de precios: unión por fecha (nunca en una ficha protegida: queda intacta).
    if (g.fichas.find((f) => f.id === canon)?.protegida) continue;
    const fechas = new Map<string, Any>();
    for (const id of [canon, ...g.propuesta.secundarias]) {
      for (const pt of (products[idx.get(id)!]?.priceHistory ?? []) as Any[]) if (pt?.date && !fechas.has(String(pt.date))) fechas.set(String(pt.date), clon(pt));
    }
    const unido = [...fechas.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (JSON.stringify(unido) !== JSON.stringify(products[idx.get(canon)!].priceHistory ?? [])) tocar(canon, 'priceHistory').priceHistory = unido;
  }
  // Reapuntar alternativas: secundaria → canónica, sin duplicados ni autorreferencias (las fichas protegidas no se tocan).
  const protegidas = new Set(informe.grupos.flatMap((g) => g.fichas.filter((f) => f.protegida).map((f) => f.id)));
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    if (protegidas.has(String(p?.id))) continue;
    const alt = p?.alternative_product_ids;
    if (!Array.isArray(alt) || !alt.some((a: string) => alias.has(a))) continue;
    const nuevo = [...new Set(alt.map((a: string) => alias.get(a) ?? a))].filter((a) => a !== p.id);
    tocar(String(p.id), 'alternative_product_ids').alternative_product_ids = nuevo;
  }
  return { products: out, rollback: [...rollback.values()], cambios: [...rollback.values()].map((r) => ({ id: r.id, campos: Object.keys(r.before) })) };
}

/** Ids de fichas creadas o tocadas por lotes de abastecimiento (`abastecimiento-lotes.json`), para protegerlas. */
export function idsDeLotes(lotes: unknown): string[] {
  if (!Array.isArray(lotes)) return [];
  const ids = new Set<string>();
  for (const l of lotes as Any[]) {
    for (const r of Array.isArray(l?.resultados) ? l.resultados : []) if (r?.productId) ids.add(String(r.productId));
    for (const c of Array.isArray(l?.cambios) ? l.cambios : []) if (c?.productId) ids.add(String(c.productId));
  }
  return [...ids];
}
