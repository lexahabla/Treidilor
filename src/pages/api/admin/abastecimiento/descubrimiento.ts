/**
 * ==============================================================================
 * TREIDILOR — API ADMIN: ABASTECIMIENTO · DESCUBRIMIENTO
 * ==============================================================================
 * GET  /api/admin/abastecimiento/descubrimiento                 → estado, cobertura, rondas, revisión y rechazados (sólo lectura)
 * GET  …?formato=importacion                                    → candidatos admisibles en el formato del importador JSON (no importa)
 * POST { "accion": "rechazar", "clave", "motivo"? } | { "accion": "restaurar", "clave" } | { "accion": "reanudar_red", "red" }
 *      | { "accion": "objetivo", "subcategoria"?, "validos", "vendedores" }  (validos null = quitar el objetivo propio)
 * Ninguna acción lanza búsquedas: las hace el programador. Autenticación: sesión de administrador (en POST, sólo desde el propio
 * sitio) o Authorization: Bearer TRADYLOR_API_TOKEN.
 * ==============================================================================
 */
import type { APIRoute } from 'astro';
import { getSessionUser, requireAdminAuth } from '../../../../lib/adminAuth';
import { isValidApiToken, unauthorizedApiResponse } from '../../../../lib/apiAuth';
import { sameOrigin } from '../../../../lib/alertsHttp';
import { paqueteImportacion, reanudarRed, vistaDescubrimiento } from '../../../../lib/abastecimiento/descubrimiento';
import { leerCandidatosGuardados } from '../../../../lib/abastecimiento/lotes';
import { rechazar, restaurar } from '../../../../lib/abastecimiento/memoria';
import { guardarObjetivo } from '../../../../lib/abastecimiento/cobertura';
import { cargarPolitica } from '../../../../lib/abastecimiento/politica';

export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });

export const GET: APIRoute = async ({ request, url }) => {
  if (requireAdminAuth(request) && !isValidApiToken(request)) return unauthorizedApiResponse();
  try {
    if (url.searchParams.get('formato') === 'importacion') return json({ success: true, paquete: await paqueteImportacion() });
    return json({ success: true, descubrimiento: vistaDescubrimiento() });
  } catch (error) {
    console.error('[Descubrimiento] Error al leer:', error);
    return json({ success: false, message: 'No se pudo leer el estado del descubrimiento.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const porToken = isValidApiToken(request);
  if (!porToken && requireAdminAuth(request)) return unauthorizedApiResponse();
  if (!porToken && !sameOrigin(request)) return json({ success: false, message: 'Origen de la petición no permitido.' }, 403);
  let body: Record<string, unknown>;
  try {
    const texto = await request.text();
    if (texto.length > 2_000) return json({ success: false, message: 'Petición demasiado grande.' }, 413);
    body = JSON.parse(texto) as Record<string, unknown>;
  } catch {
    return json({ success: false, message: 'Cuerpo JSON inválido.' }, 400);
  }
  const actor = porToken ? 'api' : getSessionUser(request)?.username ?? 'admin';
  const clave = String(body?.clave ?? '');
  try {
    if (body?.accion === 'rechazar') {
      const r = rechazar(clave, String(body.motivo ?? ''), actor, leerCandidatosGuardados()?.candidatos.find((c) => c.clave === clave)?.titulo);
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 400);
    }
    if (body?.accion === 'restaurar') {
      const r = restaurar(clave);
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 404);
    }
    if (body?.accion === 'reanudar_red') {
      const r = reanudarRed(String(body.red ?? ''));
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 404);
    }
    if (body?.accion === 'objetivo') {
      const numero = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
      const r = guardarObjetivo(cargarPolitica().politica, String(body.subcategoria ?? ''), numero(body.validos), numero(body.vendedores));
      return json({ success: r.ok, message: r.mensaje }, r.ok ? 200 : 400);
    }
    return json({ success: false, message: 'Acción no reconocida.' }, 400);
  } catch (error) {
    console.error('[Descubrimiento] Error al aplicar la acción:', error);
    return json({ success: false, message: 'No se pudo completar la acción.' }, 500);
  }
};
