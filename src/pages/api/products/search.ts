/**
 * ==============================================================================
 * TREIDILOR - ENDPOINT SSR: BÚSQUEDA UNIFICADA MULTI-RED (ejemplo para eBay)
 * ==============================================================================
 * GET /api/products/search?q=&networks=ebay&limit=&category=&sortBy=&page=
 *
 * Ejemplo de endpoint que usa el motor de búsqueda unificado (unifiedSearch)
 * o directamente el conector de eBay con parámetros y headers correctos.
 *
 * Autenticación OBLIGATORIA: sesión de administrador o header
 * Authorization: Bearer <TRADYLOR_API_TOKEN> (cada búsqueda consume cuota de
 * los proveedores). La respuesta nunca se guarda en cachés compartidas.
 *
 * CSRF: con sesión de cookie sólo se atiende un `fetch` del propio sitio que
 * lleve `X-Product-Search: 1` (una imagen, un enlace o una navegación no pueden
 * ponerla, y otro origen necesitaría un preflight CORS que no se concede).
 * Abrir la URL a mano en el navegador ya no busca. El token no usa cookie.
 * ==============================================================================
 */

import type { APIRoute } from 'astro';
import { unifiedSearch } from '../../../lib/networks';
import { requireAdminAuth } from '../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../lib/apiAuth';
import { origenPropio } from '../../../lib/alertsHttp';
import type { UnifiedSearchParams } from '../../../lib/networks/types';

export const prerender = false;

const SIN_CACHE = 'private, no-store';
const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': SIN_CACHE };

/** Petición lanzada a propósito por una página del propio sitio (no por una web ajena que aprovecha la cookie). */
function lanzadaPorElSitio(request: Request): boolean {
  if (request.headers.get('x-product-search') !== '1') return false;
  const sitio = request.headers.get('sec-fetch-site');
  return sitio ? sitio === 'same-origin' : origenPropio(request);
}

/** Respuesta de rechazo, o null si puede buscar. */
function denegacion(request: Request): Response | null {
  if (isValidApiToken(request)) return null;
  if (requireAdminAuth(request)) {
    const sinAcceso = unauthorizedApiResponse();
    sinAcceso.headers.set('Cache-Control', SIN_CACHE);
    return sinAcceso;
  }
  if (lanzadaPorElSitio(request)) return null;
  return new Response(JSON.stringify({ success: false, message: 'Origen de la petición no permitido.' }), { status: 403, headers: jsonHeaders });
}

export const GET: APIRoute = async ({ request, url }) => {
  // Se comprueba antes de leer parámetros o tocar ninguna red.
  const denegada = denegacion(request);
  if (denegada) return denegada;

  try {
    // Parámetros de búsqueda unificados
    const params: UnifiedSearchParams = {
      query: url.searchParams.get('q')?.trim() || undefined,
      category: url.searchParams.get('category')?.trim() || undefined,
      minPrice: url.searchParams.get('minPrice') ? Number(url.searchParams.get('minPrice')) : undefined,
      maxPrice: url.searchParams.get('maxPrice') ? Number(url.searchParams.get('maxPrice')) : undefined,
      minCommission: url.searchParams.get('minCommission') ? Number(url.searchParams.get('minCommission')) : undefined,
      minRating: url.searchParams.get('minRating') ? Number(url.searchParams.get('minRating')) : undefined,
      inStockOnly: ['1', 'true', 'yes'].includes((url.searchParams.get('inStockOnly') ?? '').toLowerCase()),
      networks: url.searchParams.get('networks')?.split(',').map((n) => n.trim()).filter(Boolean),
      sortBy: (url.searchParams.get('sortBy') as UnifiedSearchParams['sortBy']) ?? 'commission',
      limit: Math.min(Math.max(Number(url.searchParams.get('limit')) || 20, 1), 50),
      page: Math.max(Number(url.searchParams.get('page')) || 1, 1),
    };

    // Si se pide solo eBay, forzar networks=['ebay']
    if (url.searchParams.get('network') === 'ebay' || params.networks?.includes('ebay')) {
      params.networks = ['ebay'];
    }

    // Ejecutar búsqueda unificada (paralelo en todas las redes conectadas)
    const result = await unifiedSearch(params);

    // Respuesta estandarizada
    return new Response(
      JSON.stringify({
        success: true,
        authenticated: true,
        query: params,
        total: result.total,
        products: result.results,
        byNetwork: result.byNetwork,
        searchedAt: result.searchedAt,
      }),
      { status: 200, headers: jsonHeaders },
    );
  } catch (error) {
    console.error('[API Products Search] Error:', error);
    return new Response(
      JSON.stringify({ success: false, message: 'Error al buscar productos.' }),
      { status: 500, headers: jsonHeaders },
    );
  }
};