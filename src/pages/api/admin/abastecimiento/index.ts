/**
 * ==============================================================================
 * TREIDILOR - API ADMIN: ABASTECIMIENTO · RESUMEN (sólo lectura)
 * ==============================================================================
 * GET /api/admin/abastecimiento[?recalcular=1]
 *   → { success, resumen } con los contadores descubiertos / válidos / revisión /
 *     descartados / importados / publicados por categoría, mercado y proveedor,
 *     motivos, política efectiva (con el interruptor global), lotes recientes,
 *     errores y estado de «Construir catálogo». No escribe nada.
 *   `recalcular=1` recalcula los candidatos desde la caché (sin guardarlos).
 * Autenticación: sesión de admin O Bearer TRADYLOR_API_TOKEN.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { requireAdminAuth } from '../../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../../lib/apiAuth';
import { resumenAbastecimiento } from '../../../../lib/abastecimiento/resumen';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ request, url }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  try {
    const resumen = await resumenAbastecimiento({ recalcular: url.searchParams.get('recalcular') === '1' });
    return json({ success: true, resumen });
  } catch (error) {
    console.error('[Abastecimiento] Error al resumir:', error);
    return json({ success: false, message: 'No se pudo calcular el resumen del abastecimiento.' }, 500);
  }
};
