/**
 * ==============================================================================
 * TREIDILOR - API ADMIN: ABASTECIMIENTO · AUTOMATIZACIÓN (estado, parada, escalones)
 * ==============================================================================
 * GET  /api/admin/abastecimiento/automatizacion
 *   → { success, vista } : programador (encendido/apagado y por qué), parada y
 *     motivos, escalón y criterios del siguiente, límites, presupuesto de API,
 *     lotes con su verificación de integridad, alertas de supervisión y
 *     autopublicación. Sólo lectura.
 * POST /api/admin/abastecimiento/automatizacion
 *   { "accion": "reanudar", "confirmar": true, "nota"?: string }
 *       Levanta la PARADA automática (única forma de hacerlo). No enciende nada:
 *       el circuito sigue exigiendo interruptor global + política.
 *   { "accion": "detener", "nota"?: string }      Parada manual inmediata.
 *   { "accion": "promover" }                       Sube UN escalón sólo si se
 *       cumplen todos los criterios y la política lo permite (`escalonMaximo`).
 *   { "accion": "supervisar" }                     Recalcula las alertas de los
 *       productos incorporados (sólo lectura del catálogo).
 * La importación REAL no se expone por HTTP: la ejecuta el programador diario.
 * Autenticación: sesión de admin O Bearer TRADYLOR_API_TOKEN (Director/n8n).
 * Con sesión de cookie, sólo desde el propio sitio (CSRF), como el resto de rutas admin.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../../lib/apiAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { vistaAutomatizacion } from '../../../../lib/abastecimiento/vistaAutomatizacion';
import { detener, reanudar } from '../../../../lib/abastecimiento/estado';
import { promoverEscalon } from '../../../../lib/abastecimiento/escalones';
import { supervisarIncorporados } from '../../../../lib/abastecimiento/supervision';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export const GET: APIRoute = async ({ request }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  try {
    return json({ success: true, vista: vistaAutomatizacion() });
  } catch (error) {
    console.error('[Abastecimiento] Error al leer la automatización:', error);
    return json({ success: false, message: 'No se pudo leer el estado de la automatización.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  const usuario = getSessionUser(request);
  if (usuario && !sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 5_000) return json({ success: false, message: 'Petición demasiado grande.' }, 413);
    if (text.trim()) body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return json({ success: false, message: 'Cuerpo JSON inválido.' }, 400);
  }
  const actor = usuario ? `admin:${usuario.username ?? 'sesion'}` : 'api-token';
  const nota = typeof body.nota === 'string' ? body.nota.trim().slice(0, 500) : '';
  try {
    switch (body.accion) {
      case 'reanudar': {
        if (body.confirmar !== true) return json({ success: false, message: 'Reanudar exige "confirmar": true.' }, 400);
        const r = reanudar(actor, nota);
        return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 409);
      }
      case 'detener': {
        detener([{ codigo: 'manual', detalle: nota || `Parada manual de ${actor}.` }]);
        return json({ success: true, message: 'Automatización parada.' });
      }
      case 'promover': {
        const r = promoverEscalon(actor);
        return json({ success: r.ok, message: r.mensaje, evaluacion: r.evaluacion }, r.ok ? 200 : 409);
      }
      case 'supervisar': {
        const r = supervisarIncorporados();
        return json({ success: true, message: `${r.revisados} ficha(s) revisadas; ${r.alertas.length} alerta(s).` });
      }
      default:
        return json({ success: false, message: 'accion debe ser reanudar, detener, promover o supervisar.' }, 400);
    }
  } catch (error) {
    console.error('[Abastecimiento] Error en la acción de automatización:', error);
    return json({ success: false, message: 'No se pudo completar la acción.' }, 500);
  }
};
