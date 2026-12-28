/**
 * ==============================================================================
 * TREIDILOR - API ADMIN: CATÁLOGO UNIFICADO MULTI-RED
 * ==============================================================================
 * GET  /api/admin/catalog
 *   -> { success, connected, syncedAt, stale, count, products, networks }
 *      Lee el snapshot guardado en el volumen. NO consulta las APIs.
 *
 *      Añade los resultados TEMPORALES (Amazon) que sigan vigentes en memoria.
 *
 * POST /api/admin/catalog
 *   -> { success, ok, syncedAt, stale, count, message, products, networks,
 *        estados, paginacion, claves, recibidos, nuevos, actualizados }
 *      Body opcional { networkId } (sin él, TODAS las redes conectadas) y:
 *       - { query, minPrice, maxPrice, page }  busca ESO en la API de la red
 *       - { destino } id de una subcategoría de TREIDILOR: sin query busca sus
 *         términos (uno por página); con query, acota Amazon a su departamento
 *       - sin query: sincronización general por keywords; { append, page } pide
 *         sólo esa página de cada una («Cargar más»). Amazon no se sincroniza
 *         entero: explora unas pocas subcategorías y cada petición continúa
 *         donde quedó la anterior; { ambito } (id de categoría) la limita a ella.
 *      Los candidatos quedan en la tabla: aquí no se crea ninguna ficha.
 *
 * DELETE /api/admin/catalog
 *      { claves: ['red:id'] } quita esos, de cualquier red. Sin body, vacía todo.
 *
 * Ambas protegidas por sesión de administrador.
 * ==============================================================================
 */

import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../../lib/adminAuth';
import {
  ALI_CATALOG_STALE_MS,
  clearAliCatalog,
  readAliCatalog,
  syncAliCatalog,
  writeAliCatalog,
} from '../../../../lib/aliexpressCatalog';
import { quitarDelCatalogoAfiliados, readAffiliateCatalog as readAffiliateCatalogFromLib } from '../../../../lib/affiliateCatalog';
import { getConnectedNetworkIds } from '../../../../lib/networks/credentials';
import { getConnector } from '../../../../lib/networks';
import { canonicalToUnified } from '../../../../lib/networks/connectors/base';
import { buscarConEstado, type EstadoConector } from '../../../../lib/networks/estado';
import { explorarAMano, propuestosPara } from '../../../../lib/networks/amazon/descubrimiento';
import { puertaAmazon } from '../../../../lib/networks/amazon/puertas';
import { cupoAmazon } from '../../../../lib/networks/amazon/cupo';
import { DEPARTAMENTOS, departamentoAmazon } from '../../../../lib/networks/amazon/categorias';
import { idEnArbol } from '../../../../lib/categoriasComerciales';
import { TAXONOMIA, nodoPorId } from '../../../../lib/taxonomia/arbol';
import { terminosPara } from '../../../../lib/taxonomia/busquedas';
import { storeTierOf } from '../../../../utils/aliCatalogFilters';
import { CATALOG_KEYWORDS } from '../../../../lib/networks/connectors/aliexpress';
import { fusionarEnCatalogoAfiliados } from '../../../../lib/affiliateCatalog';
import type { CanonicalAffiliateProduct, UnifiedProduct, UnifiedSearchParams } from '../../../../lib/networks/types';
import fs from 'node:fs';
import { dataFile } from '../../../../lib/paths';

export const prerender = false;

const jsonHeaders = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const CATALOG_FILE = dataFile('affiliate-catalog.json');

/** Snapshot persistido en el volumen: SIEMPRE en el contrato canónico (PASO 6). */
export interface AffiliateCatalogSnapshot {
  syncedAt: string;
  products: CanonicalAffiliateProduct[];
}

/**
 * Lee el snapshot del volumen. Las cachés escritas antes del PASO 6 guardan
 * `UnifiedProduct[]`: se migran a canónico en memoria (la próxima
 * sincronización las reconsolida en disco).
 */
export function readAffiliateCatalog(): AffiliateCatalogSnapshot | null {
  return readAffiliateCatalogFromLib() as AffiliateCatalogSnapshot | null;
}

interface CatalogCacheEntry {
  mtimeMs: number;
  size: number;
  jsonString: string;
  etag: string;
}

/**
 * Aplica los filtros de tienda a un array de productos canónicos. Devuelve
 * sólo los que coinciden con el nivel de tienda y/o la tienda oficial
 * seleccionada. Si ambos filtros están vacíos, devuelve el array intacto.
 */
function filterProductsByStore(products: CanonicalAffiliateProduct[], storeTier?: string, storeOfficial?: string): CanonicalAffiliateProduct[] {
  if (!storeTier && !storeOfficial) return products;
  const wantTier = storeTier && storeTier !== 'all' ? storeTier : null;
  return products.filter((product) => {
    if (wantTier) {
      const tier = storeTierOf(canonicalToUnified(product));
      if (wantTier === 'verified') {
        if (tier !== 'official' && tier !== 'authorized') return false;
      } else if (tier !== wantTier) {
        return false;
      }
    }
    if (storeOfficial) {
      const shop = String(product.merchantName || product.extra?.['Tienda'] || '');
      if (shop !== storeOfficial) return false;
    }
    return true;
  });
}

let catalogMemoryCache: CatalogCacheEntry | null = null;

export function invalidateCatalogMemoryCache() {
  catalogMemoryCache = null;
}

const claveDe = (p: { network: string; externalId: string }): string => `${p.network}:${p.externalId}`;

/** Resultados consultados a mano que no se pueden guardar en disco (hoy, Amazon). */
const temporales = (): CanonicalAffiliateProduct[] => getConnectedNetworkIds().flatMap((id) => getConnector(id)?.temporales?.() ?? []);

function currentStatePayload() {
  const snapshot = readAffiliateCatalog();
  const connected = getConnectedNetworkIds();
  const syncedAt = snapshot?.syncedAt || null;
  const syncedAtDate = syncedAt ? new Date(syncedAt) : null;
  const stale = !syncedAtDate || Number.isNaN(syncedAtDate.getTime()) || Date.now() - syncedAtDate.getTime() > ALI_CATALOG_STALE_MS;
  const porClave = new Map((snapshot?.products ?? []).map((p) => [claveDe(p), p] as const));
  for (const p of temporales()) porClave.set(claveDe(p), p);
  const products: UnifiedProduct[] = [...porClave.values()].map(canonicalToUnified);
  return {
    success: true,
    connected,
    staleMs: ALI_CATALOG_STALE_MS,
    syncedAt,
    stale,
    count: products.length,
    products,
    networks: connected,
  };
}

export const GET: APIRoute = async ({ request }) => {
  const unauthorizedResponse = requireAdminAuth(request);
  if (unauthorizedResponse) return unauthorizedResponse;

  try {
    // Con resultados temporales a la vista nada se cachea, ni aquí ni en el navegador: caducan.
    if (fs.existsSync(CATALOG_FILE) && !temporales().length) {
      const stat = fs.statSync(CATALOG_FILE);
      if (catalogMemoryCache && catalogMemoryCache.mtimeMs === stat.mtimeMs && catalogMemoryCache.size === stat.size) {
        const clientEtag = request.headers.get('if-none-match');
        if (clientEtag && clientEtag === catalogMemoryCache.etag) {
          return new Response(null, {
            status: 304,
            headers: {
              'ETag': catalogMemoryCache.etag,
              'Cache-Control': 'private, no-cache',
            },
          });
        }
        return new Response(catalogMemoryCache.jsonString, {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'ETag': catalogMemoryCache.etag,
            'Cache-Control': 'private, no-cache',
          },
        });
      }

      const payload = currentStatePayload();
      const jsonString = JSON.stringify(payload);
      const etag = `W/"cat-${stat.mtimeMs.toString(36)}-${stat.size.toString(36)}"`;
      catalogMemoryCache = {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        jsonString,
        etag,
      };

      return new Response(jsonString, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'ETag': etag,
          'Cache-Control': 'private, no-cache',
        },
      });
    }
  } catch (error) {
    console.warn('[API admin/catalog] Error leyendo caché rápida:', error);
  }

  return new Response(JSON.stringify(currentStatePayload()), { status: 200, headers: jsonHeaders });
};

export const DELETE: APIRoute = async ({ request }) => {
  const unauthorizedResponse = requireAdminAuth(request);
  if (unauthorizedResponse) return unauthorizedResponse;

  const body = (await request.json().catch(() => null)) as { claves?: unknown } | null;
  // Una lista mal formada no puede acabar vaciando el catálogo entero.
  if (body && 'claves' in body && (!Array.isArray(body.claves) || !body.claves.length)) {
    return new Response(JSON.stringify({ success: false, message: 'Indica al menos un producto que quitar.' }), { status: 400, headers: jsonHeaders });
  }
  const claves = body?.claves ? new Set((body.claves as unknown[]).map(String)) : undefined;

  try {
    let deleted = temporales().filter((p) => !claves || claves.has(claveDe(p))).length;
    for (const id of getConnectedNetworkIds()) {
      getConnector(id)?.olvidar?.(claves ? [...claves].filter((k) => k.startsWith(`${id}:`)).map((k) => k.slice(id.length + 1)) : undefined);
    }
    const { quitados } = quitarDelCatalogoAfiliados(claves);
    deleted += quitados;
    invalidateCatalogMemoryCache();
    // También la caché propia de AliExpress: con sus productos de antes, la siguiente sincronización los devolvía a la unificada.
    if (!claves) clearAliCatalog();
    else {
      const ali = readAliCatalog();
      const quedan = ali?.products.filter((p) => !claves.has(claveDe(p)));
      if (ali && quedan && quedan.length !== ali.products.length) writeAliCatalog({ syncedAt: ali.syncedAt, products: quedan });
    }
    return new Response(
      JSON.stringify({
        ...currentStatePayload(),
        deleted,
        message: claves
          ? `${deleted} producto(s) quitados de la lista de afiliados. Las fichas de TREIDILOR no se tocan.`
          : deleted ? `Catálogo de afiliados vaciado: ${deleted} producto(s) eliminados.` : 'El catálogo de afiliados ya estaba vacío.',
      }),
      { status: 200, headers: jsonHeaders },
    );
  } catch (error: any) {
    return new Response(
      JSON.stringify({ success: false, message: error?.message || 'Error al borrar el catálogo de afiliados.' }),
      { status: 500, headers: jsonHeaders },
    );
  }
};

interface CuerpoSync { append?: boolean; page?: number; networkId?: string; query?: string; destino?: string; ambito?: string; minPrice?: number; maxPrice?: number; storeTier?: string; storeOfficial?: string }

/** Con uno de estos estados, repetir la petición con otra palabra daría lo mismo (y gastaría cupo). */
const SIN_REMEDIO = new Set(['desactivada', 'sin_configurar', 'credenciales_rechazadas', 'no_elegible', 'mercado_no_soportado', 'sin_conector', 'bloqueado']);
const POR_PAGINA = 50;

interface ResultadoRed { estado: EstadoConector; productos: CanonicalAffiliateProduct[]; hayMas: boolean; temporal: boolean; /** Lo que se ha buscado en esta red. */ texto?: string; /** Subcategorías exploradas (Amazon, sin texto). */ explorado?: string[] }

/** Busca UN texto en UNA red. */
async function buscarEnRed(networkId: string, params: UnifiedSearchParams): Promise<ResultadoRed> {
  const connector = getConnector(networkId);
  const limit = connector?.porPagina ?? POR_PAGINA;
  const { productos, estado } = await buscarConEstado(connector, { ...params, limit, uso: 'manual' });
  // Media página o menos es la última: evita ofrecer «Cargar más» para recibir un vacío.
  const hayMas = productos.length > limit / 2 && (params.page ?? 1) < (connector?.maxPaginas ?? Infinity);
  return { estado, productos, hayMas, temporal: Boolean(connector?.temporales), texto: params.query };
}

/** Busca los términos ya preparados de una subcategoría: cada «Cargar más» pide el siguiente y, al acabarlos, su página 2. */
async function buscarSubcategoria(networkId: string, params: UnifiedSearchParams & { subcategoria: string }): Promise<ResultadoRed> {
  const terminos = terminosPara(networkId, params.subcategoria);
  // Amazon: lo primero, los ASIN que la búsqueda nocturna dejó propuestos (sólo identificadores; los datos se piden ahora).
  if (networkId === 'amazon') terminos.unshift(...[propuestosPara(params.subcategoria).join(' ')].filter(Boolean));
  if (!terminos.length) {
    return { estado: { red: networkId, estado: 'sin_resultados', motivo: 'Esta subcategoría no tiene términos preparados para la red: escribe palabras en «Buscar».', en: new Date().toISOString() }, productos: [], hayMas: false, temporal: false };
  }
  const n = (params.page ?? 1) - 1;
  const r = await buscarEnRed(networkId, { ...params, query: terminos[n % terminos.length], page: Math.floor(n / terminos.length) + 1 });
  return { ...r, hayMas: r.hayMas || (n + 1 < terminos.length && !SIN_REMEDIO.has(r.estado.estado)) };
}

/** Amazon sin texto: unas pocas búsquedas repartidas por las subcategorías (todas, o las de `ambito`). */
async function explorarAmazon(params: Pick<UnifiedSearchParams, 'minPrice' | 'maxPrice'>, ambito?: ReadonlySet<string>): Promise<ResultadoRed> {
  const estadoDe = (estado: EstadoConector['estado'], motivo: string): EstadoConector => ({ red: 'amazon', estado, motivo, en: new Date().toISOString() });
  const productos: CanonicalAffiliateProduct[] = [];
  let fallo: EstadoConector | null = null;
  const { hechas, hayMas } = await explorarAMano(async (c, pagina) => {
    const r = await buscarEnRed('amazon', { ...params, query: c.termino, subcategoria: c.sub, page: pagina });
    if (r.estado.estado !== 'ok' && r.estado.estado !== 'sin_resultados') { fallo = r.estado; return null; }
    productos.push(...r.productos);
    return r.productos.map((p) => p.externalId);
  }, { ambito });
  const explorado = hechas.map((h) => `${nodoPorId(h.sub)?.nombre ?? h.sub}${h.pagina > 1 ? ` (página ${h.pagina})` : ''}`);
  const estado = productos.length ? estadoDe('ok', `${productos.length} productos.`)
    : fallo ?? estadoDe('sin_resultados', hechas.length ? 'Amazon no ha devuelto productos para estas búsquedas.' : 'No quedan búsquedas preparadas que explorar aquí por ahora: escribe palabras, un ASIN o una URL de Amazon.es en «Buscar».');
  return { estado, productos, hayMas: hayMas && !fallo, temporal: true, explorado };
}

/** Sincronización general (sin texto): lo mismo de siempre, una página de cada keyword del catálogo. Amazon, si se puede consultar, se explora. */
async function sincronizarRed(networkId: string, append: boolean, page: number | undefined, o: Pick<UnifiedSearchParams, 'minPrice' | 'maxPrice'> & { ambito?: ReadonlySet<string> }): Promise<ResultadoRed> {
  if (networkId === 'amazon' && puertaAmazon('consulta_manual').abierta) return explorarAmazon({ minPrice: o.minPrice, maxPrice: o.maxPrice }, o.ambito);
  const connector = getConnector(networkId);
  const estadoDe = (estado: EstadoConector['estado'], motivo: string): EstadoConector => ({ red: networkId, estado, motivo, en: new Date().toISOString() });
  if (networkId === 'aliexpress') {
    const result = await syncAliCatalog({ append, pagina: page });
    return { estado: estadoDe(result.ok ? 'ok' : 'error', result.message), productos: result.ok ? readAliCatalog()?.products ?? [] : [], hayMas: result.ok, temporal: false };
  }
  // Awin se lee de un feed: una sola llamada sin palabras (las keywords de AliExpress no coinciden con sus productos).
  if (networkId === 'awin') {
    const { productos, estado } = await buscarConEstado(connector, { limit: 1000, page });
    return { estado, productos, hayMas: productos.length === 1000, temporal: false };
  }
  const productos: CanonicalAffiliateProduct[] = [];
  let estado = estadoDe('sin_resultados', 'La red no ha devuelto productos.');
  let fallo: EstadoConector | null = null;
  for (const pagina of page ? [page] : append ? [1, 2, 3] : [1]) {
    for (const query of CATALOG_KEYWORDS) {
      const r = await buscarConEstado(connector, { query, limit: connector?.porPagina ?? 20, page: pagina });
      productos.push(...r.productos);
      if (SIN_REMEDIO.has(r.estado.estado)) return { estado: r.estado, productos, hayMas: false, temporal: false };
      if (r.estado.estado === 'error') fallo = r.estado; else if (r.productos.length) estado = r.estado;
    }
  }
  return { estado: productos.length ? estadoDe('ok', `${productos.length} productos.`) : fallo ?? estado, productos, hayMas: productos.length > 0, temporal: Boolean(connector?.temporales) };
}

const numero = (v: unknown): number | undefined => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) && n >= 0 ? n : undefined; };
const plural = (n: number, uno: string, varios: string): string => `${n} ${n === 1 ? uno : varios}`;

export const POST: APIRoute = async ({ request }) => {
  const unauthorizedResponse = requireAdminAuth(request);
  if (unauthorizedResponse) return unauthorizedResponse;

  const body = (await request.json().catch(() => ({}))) as CuerpoSync;
  const query = String(body?.query ?? '').trim().slice(0, 1000);
  const page = Math.floor(numero(body?.page) ?? 0) || undefined;
  const connected = getConnectedNetworkIds();
  const objetivo = body?.networkId;
  const redes = objetivo ? connected.filter((id) => id === objetivo) : connected;
  const nodo = body?.destino ? nodoPorId(idEnArbol(String(body.destino))) : undefined;
  const destino = nodo?.nivel === 2 ? nodo : undefined;
  if (body?.destino && !query && !destino) {
    return new Response(JSON.stringify({ success: false, message: 'Esta subcategoría no está en la taxonomía de búsqueda: escribe palabras en «Buscar».' }), { status: 400, headers: jsonHeaders });
  }
  const busca = Boolean(query || destino);
  const categoria = !busca && body?.ambito ? nodoPorId(idEnArbol(String(body.ambito))) : undefined;
  const ambito = categoria?.nivel === 1 ? new Set(TAXONOMIA.filter((n) => n.nivel === 2 && n.padre === categoria.id).map((n) => n.id)) : undefined;

  const comun = { page: page ?? 1, minPrice: numero(body?.minPrice), maxPrice: numero(body?.maxPrice), subcategoria: destino?.id };
  const resultados: ResultadoRed[] = await Promise.all(redes.map((id) => (query ? buscarEnRed(id, { ...comun, query })
    : destino ? buscarSubcategoria(id, { ...comun, subcategoria: destino.id })
    : sincronizarRed(id, body?.append === true, page, { minPrice: comun.minPrice, maxPrice: comun.maxPrice, ambito }))));
  if (objetivo && !redes.length) {
    resultados.push({ estado: { red: objetivo, estado: 'sin_configurar', motivo: 'La red no está conectada o no tiene credenciales válidas.', en: new Date().toISOString() }, productos: [], hayMas: false, temporal: false });
  }

  for (const r of resultados) r.productos = filterProductsByStore(r.productos, body?.storeTier, body?.storeOfficial);
  const guardables = resultados.filter((r) => !r.temporal).flatMap((r) => r.productos);
  const fusion = guardables.length ? fusionarEnCatalogoAfiliados(guardables) : null;
  invalidateCatalogMemoryCache();

  const claves = [...new Set(resultados.flatMap((r) => r.productos.map(claveDe)))];
  const fallidas = resultados.filter((r) => r.estado.estado !== 'ok' && r.estado.estado !== 'sin_resultados');
  const guardado = !fusion || fusion.guardado;
  const ok = guardado && resultados.length > 0 && fallidas.length < resultados.length;
  const noGuardados = resultados.filter((r) => r.temporal).reduce((n, r) => n + r.productos.length, 0);
  const explorado = resultados.flatMap((r) => r.explorado ?? []);
  const consultaAmazon = (busca || explorado.length > 0) && resultados.some((r) => r.temporal && r.estado.estado === 'ok');
  const departamento = departamentoAmazon(destino?.id);
  const message = !guardado ? fusion?.mensaje ?? 'No se pudo guardar la caché en el volumen.'
    : !resultados.length ? 'No hay ninguna red conectada.'
    : !claves.length ? (fallidas.length === resultados.length ? '' : busca ? 'La búsqueda no ha devuelto productos.' : 'Las redes no han devuelto productos.')
    : [
        busca ? `${plural(claves.length, 'resultado', 'resultados')} de «${(query || destino!.nombre).slice(0, 80)}»` : `${plural(claves.length, 'producto recibido', 'productos recibidos')}`,
        ...(fusion ? [`${fusion.nuevos} nuevos y ${fusion.actualizados} actualizados en la lista`] : []),
        ...(noGuardados ? [`${noGuardados} de Amazon, sólo en memoria (se borran solos a las 24 h)`] : []),
        ...(explorado.length ? [`Amazon: explorado ${explorado.map((x) => `«${x}»`).join(', ')}${categoria && ambito ? ` de «${categoria.nombre}»` : ''}; es una selección, no todo su catálogo`] : []),
        ...(consultaAmazon && departamento ? [`Amazon: sólo en «${DEPARTAMENTOS[departamento]}»`] : []),
        ...(consultaAmazon ? [`quedan ${cupoAmazon()} llamadas a mano para hoy`] : []),
      ].join(' · ') + '.';

  return new Response(
    JSON.stringify({
      ...currentStatePayload(),
      success: guardado,
      ok,
      message,
      recibidos: claves.length,
      nuevos: fusion?.nuevos ?? 0,
      actualizados: fusion?.actualizados ?? 0,
      claves: busca ? claves : undefined,
      estados: resultados.map((r) => ({ red: r.estado.red, estado: r.estado.estado, motivo: r.estado.motivo, recibidos: r.productos.length, ...(r.texto ? { texto: r.texto } : {}) })),
      paginacion: { pagina: page ?? 1, hayMas: resultados.some((r) => r.hayMas) },
      errors: fallidas.length ? fallidas.map((r) => r.estado.motivo) : undefined,
    }),
    { status: 200, headers: jsonHeaders },
  );
};
