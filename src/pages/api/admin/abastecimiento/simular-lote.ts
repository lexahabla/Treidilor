/**
 * ==============================================================================
 * TREIDILOR - API ADMIN: ABASTECIMIENTO · SIMULAR EL LOTE DEL DÍA (dry run)
 * ==============================================================================
 * POST /api/admin/abastecimiento/simular-lote   { "limite"?: number }
 *   → { success, plan } : selección según la política, cupo diario y resultado
 *     del motor de importación JSON en SIMULACIÓN (`dryRun`). NUNCA escribe:
 *     ni catálogo, ni lotes, ni candidatos, ni cola de revisión. La importación
 *     real no se expone por HTTP (la ejecuta el lote diario con sus
 *     interruptores: CATALOG_AUTOIMPORT_ENABLED + política).
 * Autenticación: sesión de admin O Bearer TRADYLOR_API_TOKEN. Con sesión de
 * cookie, sólo desde el propio sitio (CSRF), como el resto de rutas admin.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../../lib/apiAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { ejecutarLote } from '../../../../lib/abastecimiento/lotes';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  if (getSessionUser(request) && !sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 10_000) return json({ success: false, message: 'Petición demasiado grande.' }, 413);
    if (text.trim()) body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return json({ success: false, message: 'Cuerpo JSON inválido.' }, 400);
  }
  const limite = body.limite === undefined ? undefined : Number(body.limite);
  if (limite !== undefined && (!Number.isInteger(limite) || limite < 0 || limite > 500)) {
    return json({ success: false, message: 'limite debe ser un entero entre 0 y 500.' }, 400);
  }
  try {
    const plan = await ejecutarLote('simulacion', { limite });
    return json({ success: true, plan });
  } catch (error) {
    console.error('[Abastecimiento] Error al simular el lote:', error);
    return json({ success: false, message: 'No se pudo simular el lote; no se ha modificado nada.' }, 500);
  }
};
